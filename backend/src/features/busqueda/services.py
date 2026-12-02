from __future__ import annotations
import logging
import re

from openai import AsyncOpenAI
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession
from src.core.config import settings
from src.features.busqueda.models import BusquedaEmbeddingModel, DocumentoFragmentoModel
from src.features.busqueda.schemas import ResultadoBusqueda
from src.features.tareas.models import TareaModel
from src.features.documentos.models import DocumentoModel

logger = logging.getLogger(__name__)
client = AsyncOpenAI(api_key=settings.OPENAI_API_KEY)
MODELO_EMBEDDING = "text-embedding-3-small"
UMBRAL_SIMILITUD_MINIMA = 0.25
# El modelo acepta max 8192 tokens; en datos tabulares/numericos un token puede ser ~1.5 caracteres
LIMITE_CARACTERES_EMBEDDING = 12000

# Busqueda dentro del contenido de los documentos
TAMANO_FRAGMENTO = 1000  # caracteres aprox. por fragmento
SOLAPE_FRAGMENTO = 200  # se repite el final del fragmento anterior para no partir una idea en dos
MAX_FRAGMENTOS_POR_DOCUMENTO = 300
LOTE_EMBEDDINGS = 100
UMBRAL_SIMILITUD_FRAGMENTO = 0.3
LARGO_RECORTE = 240


async def generar_embedding(texto: str) -> list[float]:
    """Genera el vector de embedding para un texto usando OpenAI."""
    respuesta = await client.embeddings.create(
        model=MODELO_EMBEDDING,
        input=texto[:LIMITE_CARACTERES_EMBEDDING],
    )
    return respuesta.data[0].embedding


async def indexar_entidad(
    db_session: AsyncSession,
    entidad_tipo: str,
    entidad_id: int,
    texto: str,
) -> None:
    """Genera el embedding de una entidad y lo guarda (o actualiza si ya existía).

    Si la IA no responde (sin creditos, sin red...) solo se avisa en el log: guardar un proyecto,
    una tarea o un archivo no debe fallar porque no se pudo indexar.
    """
    try:
        embedding = await generar_embedding(texto)
    except Exception:
        logger.warning("No se pudo indexar %s %s para el buscador", entidad_tipo, entidad_id, exc_info=True)
        return

    resultado = await db_session.execute(
        select(BusquedaEmbeddingModel).where(
            BusquedaEmbeddingModel.entidad_tipo == entidad_tipo,
            BusquedaEmbeddingModel.entidad_id == entidad_id,
        )
    )
    existente = resultado.scalar_one_or_none()

    if existente:
        existente.texto_indexado = texto
        existente.embedding = embedding
    else:
        db_session.add(
            BusquedaEmbeddingModel(
                entidad_tipo=entidad_tipo,
                entidad_id=entidad_id,
                texto_indexado=texto,
                embedding=embedding,
            )
        )
    await db_session.commit()


async def eliminar_indice(db_session: AsyncSession, entidad_tipo: str, entidad_id: int) -> None:
    """Elimina el embedding de una entidad (ej. cuando se borra el registro original)."""
    resultado = await db_session.execute(
        select(BusquedaEmbeddingModel).where(
            BusquedaEmbeddingModel.entidad_tipo == entidad_tipo,
            BusquedaEmbeddingModel.entidad_id == entidad_id,
        )
    )
    existente = resultado.scalar_one_or_none()
    if existente:
        await db_session.delete(existente)
        await db_session.commit()


async def _proyecto_id_de(db_session: AsyncSession, entidad_tipo: str, entidad_id: int) -> int | None:
    """Resuelve el proyecto_id al que pertenece una tarea o documento, para navegación en frontend."""
    if entidad_tipo == "tarea":
        result = await db_session.execute(select(TareaModel.proyecto_id).where(TareaModel.id == entidad_id))
        return result.scalar_one_or_none()
    if entidad_tipo == "documento":
        result = await db_session.execute(select(DocumentoModel.proyecto_id).where(DocumentoModel.id == entidad_id))
        return result.scalar_one_or_none()
    if entidad_tipo == "proyecto":
        return entidad_id
    return None


def _patron_literal(texto: str) -> str:
    return "%" + texto.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


async def buscar(
    db_session: AsyncSession,
    query: str,
    limite_por_tipo: int = 5,
    documentos_ocultos: set[int] | None = None,
    proyecto_id: int | None = None,
) -> dict[str, list[ResultadoBusqueda]]:
    """Busca proyectos, tareas, documentos y clientes por palabras clave (coincidencia literal) y por significado.

    Con proyecto_id solo busca las tareas y los documentos de ese proyecto. Si la IA no responde
    (sin creditos, sin red) la busqueda sigue funcionando con la coincidencia literal.
    """
    try:
        embedding_query = await generar_embedding(query)
    except Exception:
        logger.warning("Busqueda sin similitud semantica: no se pudo generar el embedding", exc_info=True)
        embedding_query = None

    resultados: dict[str, list[ResultadoBusqueda]] = {"proyectos": [], "tareas": [], "documentos": [], "clientes": []}
    tipos = {"tareas": "tarea", "documentos": "documento"} if proyecto_id is not None else {
        "proyectos": "proyecto", "tareas": "tarea", "documentos": "documento", "clientes": "cliente",
    }
    # Dentro de un proyecto se piden mas candidatos porque despues se descartan los de otros proyectos
    candidatos = limite_por_tipo * (10 if proyecto_id is not None else 1)
    patron = _patron_literal(query)

    for tipo, singular in tipos.items():
        base = select(BusquedaEmbeddingModel).where(BusquedaEmbeddingModel.entidad_tipo == singular)
        if singular == "documento" and documentos_ocultos:
            base = base.where(BusquedaEmbeddingModel.entidad_id.not_in(documentos_ocultos))

        encontradas: list[tuple[BusquedaEmbeddingModel, float]] = [
            (f, 1.0) for f in (await db_session.execute(
                base.where(BusquedaEmbeddingModel.texto_indexado.ilike(patron, escape="\\")).limit(candidatos)
            )).scalars().all()
        ]
        if embedding_query is not None:
            distancia = BusquedaEmbeddingModel.embedding.cosine_distance(embedding_query).label("distancia")
            filas = (await db_session.execute(
                base.add_columns(distancia).order_by(distancia).limit(candidatos)
            )).all()
            encontradas += [(f, round(1 - d, 4)) for f, d in filas if 1 - d >= UMBRAL_SIMILITUD_MINIMA]

        vistos: set[int] = set()
        for fila, similitud in encontradas:
            if fila.id in vistos:
                continue
            vistos.add(fila.id)
            pid = await _proyecto_id_de(db_session, fila.entidad_tipo, fila.entidad_id)
            if proyecto_id is not None and pid != proyecto_id:
                continue
            resultados[tipo].append(ResultadoBusqueda(
                entidad_tipo=fila.entidad_tipo,
                entidad_id=fila.entidad_id,
                titulo=fila.texto_indexado.split("\n")[0][:100],
                subtitulo=None,
                similitud=similitud,
                proyecto_id=pid,
            ))
            if len(resultados[tipo]) >= limite_por_tipo:
                break
    return resultados


# ---------- Busqueda dentro del contenido de los documentos ----------

def fragmentar(texto: str) -> list[str]:
    """Parte el texto en fragmentos de ~TAMANO_FRAGMENTO caracteres que se solapan entre si."""
    fragmentos: list[str] = []
    actual: list[str] = []
    largo = 0
    hay_nuevas = False
    for palabra in texto.split():
        actual.append(palabra)
        largo += len(palabra) + 1
        hay_nuevas = True
        if largo >= TAMANO_FRAGMENTO:
            fragmentos.append(" ".join(actual))
            solape: list[str] = []
            largo_solape = 0
            for p in reversed(actual):
                if largo_solape >= SOLAPE_FRAGMENTO:
                    break
                solape.insert(0, p)
                largo_solape += len(p) + 1
            actual, largo, hay_nuevas = solape, largo_solape, False
    if actual and hay_nuevas:
        fragmentos.append(" ".join(actual))
    return fragmentos


async def indexar_fragmentos(
    db_session: AsyncSession,
    documento_id: int,
    proyecto_id: int,
    nombre: str,
    contenido: str | None,
) -> None:
    """Reemplaza los fragmentos de un documento por los de su contenido actual.

    Si la IA falla no se toca lo que ya habia y la subida sigue; scripts/indexar_fragmentos.py
    genera luego los que falten.
    """
    fragmentos = fragmentar(contenido)[:MAX_FRAGMENTOS_POR_DOCUMENTO] if contenido else []
    nuevos: list[DocumentoFragmentoModel] = []
    try:
        for inicio in range(0, len(fragmentos), LOTE_EMBEDDINGS):
            lote = fragmentos[inicio:inicio + LOTE_EMBEDDINGS]
            # El nombre del archivo da contexto al fragmento ("Contrato prestaciones: ... 30 dias ...")
            respuesta = await client.embeddings.create(model=MODELO_EMBEDDING, input=[f"{nombre}: {f}" for f in lote])
            for i, (texto, dato) in enumerate(zip(lote, respuesta.data)):
                nuevos.append(DocumentoFragmentoModel(
                    documento_id=documento_id,
                    proyecto_id=proyecto_id,
                    orden=inicio + i,
                    texto=texto,
                    embedding=dato.embedding,
                ))
    except Exception:
        logger.warning("No se pudieron indexar los fragmentos del documento %s", documento_id, exc_info=True)
        return
    await db_session.execute(delete(DocumentoFragmentoModel).where(DocumentoFragmentoModel.documento_id == documento_id))
    db_session.add_all(nuevos)
    await db_session.commit()


def _recorte(texto: str, query: str) -> str:
    """Devuelve la parte del fragmento mas cercana a lo buscado, para mostrarla como vista previa."""
    minusculas = texto.lower()
    posicion = minusculas.find(query.lower())
    if posicion < 0:
        palabras = [p for p in re.findall(r"\w+", query.lower()) if len(p) > 3]
        posiciones = [minusculas.find(p) for p in palabras if p in minusculas]
        posicion = min(posiciones) if posiciones else 0
    inicio = max(0, posicion - LARGO_RECORTE // 3)
    if inicio > 0:
        espacio = texto.find(" ", inicio)
        inicio = espacio + 1 if 0 <= espacio < posicion else inicio
    fin = min(len(texto), inicio + LARGO_RECORTE)
    return ("…" if inicio > 0 else "") + texto[inicio:fin].strip() + ("…" if fin < len(texto) else "")


async def buscar_en_documentos(
    db_session: AsyncSession,
    proyecto_id: int,
    query: str,
    documento_ids: list[int] | None = None,
    limite: int = 20,
    documentos_ocultos: set[int] | None = None,
) -> list[dict]:
    """Busca en el contenido de los documentos de un proyecto.

    Combina coincidencia literal (sirve para datos exactos: NIT, numeros, nombres propios)
    con similitud semantica (sirve para preguntas: "cuanto dura el contrato").
    Devuelve un resultado por documento con el fragmento que mejor coincide.
    """
    if documento_ids is not None and not documento_ids:
        return []

    def filtrar(stmt):
        stmt = stmt.where(DocumentoFragmentoModel.proyecto_id == proyecto_id)
        if documento_ids is not None:
            stmt = stmt.where(DocumentoFragmentoModel.documento_id.in_(documento_ids))
        if documentos_ocultos:
            stmt = stmt.where(DocumentoFragmentoModel.documento_id.not_in(documentos_ocultos))
        return stmt

    mejores: dict[int, dict] = {}

    patron = "%" + query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
    literales = (await db_session.execute(filtrar(
        select(DocumentoFragmentoModel.documento_id, DocumentoFragmentoModel.texto)
        .where(DocumentoFragmentoModel.texto.ilike(patron, escape="\\"))
        .order_by(DocumentoFragmentoModel.orden)
        .limit(200)
    ))).all()
    for documento_id, texto in literales:
        if documento_id not in mejores:
            mejores[documento_id] = {"texto": texto, "similitud": 1.0, "coincidencia": "exacta"}

    embedding_query = await generar_embedding(query)
    distancia = DocumentoFragmentoModel.embedding.cosine_distance(embedding_query).label("distancia")
    semanticos = (await db_session.execute(filtrar(
        select(DocumentoFragmentoModel.documento_id, DocumentoFragmentoModel.texto, distancia)
        .order_by(distancia)
        .limit(60)
    ))).all()
    for documento_id, texto, dist in semanticos:
        similitud = round(1 - dist, 4)
        if similitud < UMBRAL_SIMILITUD_FRAGMENTO or documento_id in mejores:
            continue
        mejores[documento_id] = {"texto": texto, "similitud": similitud, "coincidencia": "semantica"}

    resultados = [
        {
            "documento_id": documento_id,
            "fragmento": _recorte(m["texto"], query),
            "similitud": m["similitud"],
            "coincidencia": m["coincidencia"],
        }
        for documento_id, m in mejores.items()
    ]
    resultados.sort(key=lambda r: r["similitud"], reverse=True)
    return resultados[:limite]

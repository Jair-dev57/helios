"""Chat con IA sobre los documentos, pensado para gastar pocos tokens.

1. Se buscan los fragmentos mas parecidos a la pregunta (vectores, sin modelo de lenguaje).
2. Solo esos pocos fragmentos y las ultimas preguntas llegan al modelo; nunca documentos completos.
3. Si no hay fragmentos relevantes, no se llama al modelo.
4. Una misma pregunta sobre los mismos fragmentos se responde desde cache.
"""
from __future__ import annotations

import hashlib
import re
import time
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.config import settings
from src.features.busqueda.models import ConsultaIAModel, DocumentoFragmentoModel
from src.features.busqueda.services import LARGO_RECORTE, _recorte, client, generar_embedding
from src.features.documentos.models import DocumentoModel
from src.features.proyectos.models import ProyectoModel

K_FRAGMENTOS = 6  # fragmentos que llegan al modelo (~1000 caracteres cada uno)
MAX_POR_DOCUMENTO = 2  # para que un solo documento no ocupe todo el contexto
UMBRAL_CHAT = 0.3
MAX_TOKENS_RESPUESTA = 400
TURNOS_HISTORIAL = 4  # ultimos mensajes (2 preguntas con sus respuestas)
LARGO_MAX_HISTORIAL = 600
LARGO_MAX_PREGUNTA = 600
CACHE_SEGUNDOS = 3600
CACHE_MAX = 300

_cache: dict[str, tuple[float, str]] = {}

INSTRUCCIONES = (
    "Eres el asistente de documentos de una empresa. Responde en español, de forma breve y clara, "
    "usando SOLO los fragmentos numerados que se te dan. Cita cada dato con su numero entre corchetes, "
    "por ejemplo [1] o [2][3]. Si los fragmentos no responden la pregunta, dilo sin inventar nada."
)


async def recuperar_fragmentos(
    db: AsyncSession,
    consulta: str,
    *,
    proyecto_id: int | None = None,
    cliente_id: int | None = None,
    documento_ids: list[int] | None = None,
    documentos_ocultos: set[int] | None = None,
    proyectos_excluidos: set[int] | None = None,
    k: int = K_FRAGMENTOS,
    literal: bool = False,
) -> list[dict]:
    """Los k fragmentos mas cercanos a la consulta dentro de lo que el usuario puede ver."""
    if documento_ids is not None and not documento_ids:
        return []

    def filtrar(stmt):
        stmt = stmt.join(DocumentoModel, DocumentoModel.id == DocumentoFragmentoModel.documento_id)
        stmt = stmt.join(ProyectoModel, ProyectoModel.id == DocumentoFragmentoModel.proyecto_id)
        stmt = stmt.where(DocumentoModel.eliminado_at.is_(None))
        if proyecto_id is not None:
            stmt = stmt.where(DocumentoFragmentoModel.proyecto_id == proyecto_id)
        if cliente_id is not None:
            stmt = stmt.where(ProyectoModel.cliente_id == cliente_id)
        if documento_ids is not None:
            stmt = stmt.where(DocumentoFragmentoModel.documento_id.in_(documento_ids))
        if documentos_ocultos:
            stmt = stmt.where(DocumentoFragmentoModel.documento_id.not_in(documentos_ocultos))
        if proyectos_excluidos:
            stmt = stmt.where(DocumentoFragmentoModel.proyecto_id.not_in(proyectos_excluidos))
        return stmt

    columnas = (
        DocumentoFragmentoModel.id, DocumentoFragmentoModel.documento_id, DocumentoFragmentoModel.proyecto_id,
        DocumentoFragmentoModel.texto, DocumentoModel.nombre, DocumentoModel.tipo,
        ProyectoModel.nombre.label("proyecto_nombre"), ProyectoModel.color,
    )
    encontrados: dict[int, dict] = {}

    def agregar(fila, similitud: float, coincidencia: str) -> None:
        if fila.id in encontrados:
            return
        encontrados[fila.id] = {
            "fragmento_id": fila.id,
            "documento_id": fila.documento_id,
            "nombre": fila.nombre,
            "tipo": fila.tipo,
            "proyecto_id": fila.proyecto_id,
            "proyecto_nombre": fila.proyecto_nombre,
            "proyecto_color": fila.color,
            "texto": fila.texto,
            "similitud": similitud,
            "coincidencia": coincidencia,
        }

    if literal:
        patron = "%" + consulta.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        filas = (await db.execute(filtrar(
            select(*columnas).where(DocumentoFragmentoModel.texto.ilike(patron, escape="\\")).limit(k)
        ))).all()
        for fila in filas:
            agregar(fila, 1.0, "exacta")

    embedding = await generar_embedding(consulta)
    distancia = DocumentoFragmentoModel.embedding.cosine_distance(embedding).label("distancia")
    filas = (await db.execute(filtrar(select(*columnas, distancia).order_by(distancia).limit(k * 4)))).all()
    for fila in filas:
        similitud = round(1 - fila.distancia, 4)
        if similitud >= UMBRAL_CHAT:
            agregar(fila, similitud, "semantica")

    por_documento: dict[int, int] = {}
    elegidos: list[dict] = []
    for f in sorted(encontrados.values(), key=lambda f: f["similitud"], reverse=True):
        if por_documento.get(f["documento_id"], 0) >= MAX_POR_DOCUMENTO:
            continue
        por_documento[f["documento_id"]] = por_documento.get(f["documento_id"], 0) + 1
        elegidos.append(f)
        if len(elegidos) >= k:
            break
    return elegidos


def vista_previa(fragmento: dict, consulta: str) -> str:
    return _recorte(fragmento["texto"], consulta)


def _inicio_del_dia() -> datetime:
    return datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0)


async def consultas_hoy(db: AsyncSession, usuario_id: int) -> int:
    return (await db.execute(
        select(func.count(ConsultaIAModel.id)).where(
            ConsultaIAModel.usuario_id == usuario_id, ConsultaIAModel.created_at >= _inicio_del_dia()
        )
    )).scalar_one()


async def registrar_consulta(db: AsyncSession, usuario_id: int) -> None:
    db.add(ConsultaIAModel(usuario_id=usuario_id))
    await db.commit()


def _clave_cache(pregunta: str, fragmentos: list[dict]) -> str:
    base = " ".join(pregunta.lower().split()) + "|" + ",".join(str(f["fragmento_id"]) for f in fragmentos)
    return hashlib.sha1(base.encode()).hexdigest()


def respuesta_en_cache(pregunta: str, fragmentos: list[dict], historial: list[dict]) -> str | None:
    if historial:
        return None  # con historial la respuesta depende de la conversacion
    guardada = _cache.get(_clave_cache(pregunta, fragmentos))
    if guardada and time.time() - guardada[0] < CACHE_SEGUNDOS:
        return guardada[1]
    return None


async def redactar_respuesta(pregunta: str, fragmentos: list[dict], historial: list[dict]) -> str:
    """Llama al modelo con lo minimo: instrucciones, ultimos turnos y los fragmentos."""
    contexto = "\n\n".join(
        f"[{i}] ({f['nombre']} · {f['proyecto_nombre']})\n{f['texto']}" for i, f in enumerate(fragmentos, 1)
    )
    mensajes = [{"role": "system", "content": INSTRUCCIONES}]
    for m in historial[-TURNOS_HISTORIAL:]:
        rol = "assistant" if m.get("rol") == "ia" else "user"
        mensajes.append({"role": rol, "content": str(m.get("texto", ""))[:LARGO_MAX_HISTORIAL]})
    mensajes.append({"role": "user", "content": f"Fragmentos:\n{contexto}\n\nPregunta: {pregunta[:LARGO_MAX_PREGUNTA]}"})

    respuesta = await client.chat.completions.create(
        model=settings.OPENAI_MODELO_CHAT,
        messages=mensajes,
        max_tokens=MAX_TOKENS_RESPUESTA,
        temperature=0.2,
    )
    texto = (respuesta.choices[0].message.content or "").strip()
    if not historial:
        if len(_cache) >= CACHE_MAX:
            _cache.pop(next(iter(_cache)))
        _cache[_clave_cache(pregunta, fragmentos)] = (time.time(), texto)
    return texto


def numeros_citados(texto: str, total: int) -> list[int]:
    """Numeros de fragmento que la respuesta cita ([1], [2][3]); todos si no cita ninguno."""
    citados = sorted({int(n) for n in re.findall(r"\[(\d+)\]", texto) if 1 <= int(n) <= total})
    return citados or list(range(1, total + 1))

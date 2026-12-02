from litestar import Controller, Request, get, post
from litestar.exceptions import ClientException
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.config import settings
from src.core.permisos import id_usuario, requerir_seccion
from src.features.busqueda.chat import (
    consultas_hoy, numeros_citados, recuperar_fragmentos, redactar_respuesta, registrar_consulta,
    respuesta_en_cache, vista_previa,
)
from src.features.busqueda.schemas import CupoIA, FuenteIA, PreguntaIA, RespuestaBusqueda, RespuestaIA
from src.features.busqueda.services import buscar
from src.features.documentos.services import documentos_ocultos, ids_documentos_en_carpeta
from src.features.espacios.services import proyectos_sin_acceso, requerir_acceso


class BusquedaController(Controller):
    path = "/busqueda"
    tags = ["Búsqueda"]  # noqa: RUF012

    @get("/")
    async def buscar_global(self, request: Request, db_session: AsyncSession, q: str) -> RespuestaBusqueda:
        if not q or len(q.strip()) < 2:
            return RespuestaBusqueda(proyectos=[], tareas=[], documentos=[], clientes=[])

        ocultos = await documentos_ocultos(db_session, request)
        try:
            resultados = await buscar(db_session, q.strip(), documentos_ocultos=ocultos)
        except Exception:
            raise ClientException(detail="La búsqueda no está disponible en este momento.", status_code=503) from None
        # Proyectos que no puede ver y sus tareas (sus documentos ya vienen fuera por documentos_ocultos)
        sin_acceso = await proyectos_sin_acceso(db_session, request)
        visibles = lambda lista: [r for r in lista if r.proyecto_id not in sin_acceso]  # noqa: E731
        return RespuestaBusqueda(
            proyectos=[r for r in resultados["proyectos"] if r.entidad_id not in sin_acceso],
            tareas=visibles(resultados["tareas"]),
            documentos=visibles(resultados["documentos"]),
            clientes=resultados["clientes"],
        )


_SIN_IA = "El servicio de IA no está disponible en este momento. Inténtalo más tarde."


def _a_fuente(n: int, f: dict, consulta: str) -> FuenteIA:
    return FuenteIA(
        n=n, documento_id=f["documento_id"], nombre=f["nombre"], tipo=f["tipo"], proyecto_id=f["proyecto_id"],
        proyecto_nombre=f["proyecto_nombre"], proyecto_color=f["proyecto_color"],
        fragmento=vista_previa(f, consulta), similitud=f["similitud"], coincidencia=f["coincidencia"],
    )


async def _alcance(db_session: AsyncSession, request: Request, proyecto_id, carpeta_id) -> dict:
    """Filtros de lo que el usuario puede consultar: su seccion, el proyecto y los documentos/proyectos ocultos."""
    await requerir_seccion(db_session, request, "documentos")
    documento_ids = None
    if proyecto_id is not None:
        await requerir_acceso(db_session, request, proyecto_id)
        if carpeta_id is not None:
            documento_ids = await ids_documentos_en_carpeta(db_session, proyecto_id, carpeta_id)
    return {
        "documento_ids": documento_ids,
        "documentos_ocultos": await documentos_ocultos(db_session, request),
        "proyectos_excluidos": await proyectos_sin_acceso(db_session, request),
    }


class AsistenteController(Controller):
    """Chat con IA sobre el contenido de los documentos (de un proyecto, una carpeta o de toda la empresa)."""

    path = "/asistente"
    tags = ["Asistente IA"]  # noqa: RUF012

    @get("/cupo")
    async def cupo(self, request: Request, db_session: AsyncSession) -> CupoIA:
        return CupoIA(usadas=await consultas_hoy(db_session, id_usuario(request)), limite=settings.IA_CONSULTAS_DIARIAS)

    @get("/contenido")
    async def busqueda_rapida(
        self,
        request: Request,
        db_session: AsyncSession,
        q: str,
        proyecto_id: int | None = None,
        carpeta_id: int | None = None,
        cliente_id: int | None = None,
    ) -> list[FuenteIA]:
        """Busqueda rapida: fragmentos que coinciden, sin llamar al modelo de lenguaje (no gasta cupo)."""
        q = q.strip()
        if len(q) < 3:
            return []
        alcance = await _alcance(db_session, request, proyecto_id, carpeta_id)
        try:
            fragmentos = await recuperar_fragmentos(
                db_session, q, proyecto_id=proyecto_id, cliente_id=cliente_id, literal=True, k=10, **alcance
            )
        except Exception:
            raise ClientException(detail=_SIN_IA, status_code=503) from None
        return [_a_fuente(i, f, q) for i, f in enumerate(fragmentos, 1)]

    @post("/preguntar")
    async def preguntar(self, request: Request, db_session: AsyncSession, data: PreguntaIA) -> RespuestaIA:
        pregunta = data.pregunta.strip()
        if len(pregunta) < 3:
            raise ClientException(detail="Escribe una pregunta")
        usuario_id = id_usuario(request)
        alcance = await _alcance(db_session, request, data.proyecto_id, data.carpeta_id)
        usadas, limite = await consultas_hoy(db_session, usuario_id), settings.IA_CONSULTAS_DIARIAS

        try:
            fragmentos = await recuperar_fragmentos(
                db_session, pregunta, proyecto_id=data.proyecto_id, cliente_id=data.cliente_id, **alcance
            )
        except Exception:
            raise ClientException(detail=_SIN_IA, status_code=503) from None
        if not fragmentos:
            return RespuestaIA(
                respuesta="No encontré información sobre eso en los documentos.",
                fuentes=[], desde_cache=False, usadas=usadas, limite=limite,
            )

        historial = [{"rol": m.rol, "texto": m.texto} for m in data.historial]
        texto = respuesta_en_cache(pregunta, fragmentos, historial)
        desde_cache = texto is not None
        if texto is None:
            if usadas >= limite:
                raise ClientException(detail=f"Llegaste al límite de {limite} consultas de hoy. La búsqueda rápida sigue disponible.", status_code=429)
            try:
                texto = await redactar_respuesta(pregunta, fragmentos, historial)
            except Exception as exc:
                raise ClientException(detail="No se pudo consultar a la IA. Inténtalo de nuevo.", status_code=502) from exc
            await registrar_consulta(db_session, usuario_id)
            usadas += 1

        fuentes = [_a_fuente(n, fragmentos[n - 1], pregunta) for n in numeros_citados(texto, len(fragmentos))]
        return RespuestaIA(respuesta=texto, fuentes=fuentes, desde_cache=desde_cache, usadas=usadas, limite=limite)

import asyncio

from litestar import Controller, Request, get, post
from litestar.exceptions import ClientException, NotFoundException
from litestar.response import File
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.config import settings
from src.core.permisos import requerir_admin
from src.features.respaldos import services
from src.features.respaldos.schemas import ArchivoRespaldo, EstadoRespaldos


def _estado() -> EstadoRespaldos:
    return EstadoRespaldos(
        activo=settings.RESPALDOS_ACTIVOS,
        hora=settings.RESPALDOS_HORA,
        retencion_dias=settings.RESPALDOS_RETENCION_DIAS,
        proximo=services.proxima_ejecucion() if settings.RESPALDOS_ACTIVOS else None,
        pg_dump_disponible=services.pg_dump_disponible(),
        respaldos=[ArchivoRespaldo(**r) for r in services.listar_respaldos()],
    )


class RespaldoController(Controller):
    """Copias de seguridad: solo administradores."""

    path = "/respaldos"
    tags = ["Respaldos"]  # noqa: RUF012

    @get("/")
    async def estado(self, request: Request, db_session: AsyncSession) -> EstadoRespaldos:
        await requerir_admin(db_session, request)
        return _estado()

    @post("/")
    async def crear(self, request: Request, db_session: AsyncSession) -> EstadoRespaldos:
        """Hace una copia ahora, sin esperar a la de la madrugada."""
        await requerir_admin(db_session, request)
        try:
            await asyncio.to_thread(services.crear_respaldo)
        except Exception as exc:
            raise ClientException(detail=str(exc) or "No se pudo crear la copia", status_code=500) from exc
        return _estado()

    @get("/{nombre:str}/descargar")
    async def descargar(self, request: Request, db_session: AsyncSession, nombre: str) -> File:
        await requerir_admin(db_session, request)
        ruta = services.ruta_de(nombre)
        if ruta is None:
            raise NotFoundException(detail="Esa copia no existe")
        return File(path=ruta, filename=nombre)

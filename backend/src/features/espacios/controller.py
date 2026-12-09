import msgspec
from litestar import Controller, Request, get
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.permisos import id_usuario, requerir_seccion
from src.features.espacios import services
from src.features.espacios.schemas import Espacio, Espacios


class EspacioController(Controller):
    """Mis archivos (espacio personal)."""
    path = "/espacios"
    tags = ["Espacios de archivos"]

    @get()
    async def listar(self, request: Request, db_session: AsyncSession) -> Espacios:
        await requerir_seccion(db_session, request, "archivos")
        personal = await services.espacio_personal(db_session, id_usuario(request))
        return Espacios(personal=msgspec.convert(await services.respuesta(db_session, personal), Espacio))

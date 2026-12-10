from litestar import Request
from litestar.exceptions import PermissionDeniedException
from sqlalchemy.ext.asyncio import AsyncSession


def id_usuario(request: Request) -> int | None:
    """Id del usuario autenticado, o None si la peticion no trae sesion."""
    return int(request.user["id"]) if request.user else None


async def usuario_es_admin(db_session: AsyncSession, usuario_id: int | None) -> bool:
    from src.features.auth.models import UsuarioModel

    if usuario_id is None:
        return False
    usuario = await db_session.get(UsuarioModel, usuario_id)
    return bool(usuario and usuario.activo and usuario.es_administrador)


async def es_admin(db_session: AsyncSession, request: Request) -> bool:
    """True si el usuario autenticado es gerente (acceso total)."""
    return await usuario_es_admin(db_session, id_usuario(request))


async def secciones_de(db_session: AsyncSession, usuario_id: int | None) -> list[str]:
    """Lo que puede usar una persona segun su rol: todo si es gerente; si no, lo de desarrollador."""
    from src.core.secciones import SECCIONES_DESARROLLADOR, SECCIONES_DISPONIBLES

    if usuario_id is None:
        return []
    if await usuario_es_admin(db_session, usuario_id):
        return list(SECCIONES_DISPONIBLES)
    return list(SECCIONES_DESARROLLADOR)


async def requerir_admin(db_session: AsyncSession, request: Request) -> None:
    """Lanza 403 si el usuario autenticado no es gerente."""
    if not request.user:
        raise PermissionDeniedException(detail="No autenticado")
    if not await es_admin(db_session, request):
        raise PermissionDeniedException(detail="Solo un gerente puede realizar esta accion")


async def requerir_poder_eliminar(db_session: AsyncSession, request: Request) -> None:
    """Los desarrolladores solo crean y editan: borrar (aunque sea a la papelera) es del gerente."""
    if not request.user:
        raise PermissionDeniedException(detail="No autenticado")
    if not await es_admin(db_session, request):
        raise PermissionDeniedException(detail="Solo un gerente puede eliminar")


async def requerir_seccion(db_session: AsyncSession, request: Request, seccion: str) -> None:
    """Lanza 403 si el usuario no tiene la seccion en su rol."""
    if not request.user:
        raise PermissionDeniedException(detail="No autenticado")
    if seccion not in await secciones_de(db_session, id_usuario(request)):
        raise PermissionDeniedException(detail=f"No tienes acceso a la seccion '{seccion}'")

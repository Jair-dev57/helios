import msgspec
from litestar import Controller, get, post, put, delete, Request
from litestar.exceptions import NotFoundException, PermissionDeniedException, ValidationException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from src.features.clientes.models import ClienteModel
from src.features.clientes.services import ESTADOS_CERRADOS
from src.core.permisos import es_admin, requerir_admin, requerir_seccion, id_usuario
from src.features.espacios.services import proyectos_sin_acceso, requerir_acceso
from src.features.proyectos.models import ProyectoModel
from src.features.proyectos.schemas import Asignable, ProyectoCrear, ProyectoActualizar, ProyectoRespuesta
from src.features.proyectos.services import (
    obtener_proyectos,
    obtener_proyecto,
    crear_proyecto,
    actualizar_proyecto,
    eliminar_proyecto,
    contenido_proyecto,
    miembros_de,
)


async def _respuestas(db: AsyncSession, proyectos: list[ProyectoModel]) -> list[ProyectoRespuesta]:
    miembros = await miembros_de(db, [p.id for p in proyectos])
    respuestas = []
    for p in proyectos:
        r = msgspec.convert(p, ProyectoRespuesta, from_attributes=True)
        r.miembro_ids = miembros[p.id]
        respuestas.append(r)
    return respuestas


async def _validar_cliente(db: AsyncSession, cliente_id: int | None, estado: str) -> None:
    """Un cliente desactivado no recibe proyectos nuevos ni puede tener proyectos en curso."""
    cliente = await db.get(ClienteModel, cliente_id) if cliente_id else None
    if cliente and not cliente.activo and estado not in ESTADOS_CERRADOS:
        raise ValidationException(detail=f"El cliente «{cliente.nombre}» está desactivado: actívalo primero")


async def _solo_proyectos(db: AsyncSession, proyecto_id: int) -> None:
    """Los espacios de archivos se editan desde /espacios, no como proyectos."""
    proyecto = await obtener_proyecto(db, proyecto_id)
    if proyecto and proyecto.tipo != "proyecto":
        raise NotFoundException(detail="Proyecto no encontrado")


class ProyectoController(Controller):
    path = "/proyectos"
    tags = ["Proyectos"]

    @get()
    async def listar(self, request: Request, db_session: AsyncSession) -> list[ProyectoRespuesta]:
        await requerir_seccion(db_session, request, "proyectos")
        sin_acceso = await proyectos_sin_acceso(db_session, request)
        proyectos = [p for p in await obtener_proyectos(db_session) if p.id not in sin_acceso]
        return await _respuestas(db_session, proyectos)

    @get("/{proyecto_id:int}")
    async def obtener(self, request: Request, db_session: AsyncSession, proyecto_id: int) -> ProyectoRespuesta:
        proyecto = await obtener_proyecto(db_session, proyecto_id)
        # Un espacio de archivos se abre con la seccion «archivos» (la pagina redirige a su ruta)
        await requerir_seccion(db_session, request, "archivos" if proyecto and proyecto.tipo != "proyecto" else "proyectos")
        if not proyecto:
            raise NotFoundException(detail="Proyecto no encontrado")
        await requerir_acceso(db_session, request, proyecto_id)
        return (await _respuestas(db_session, [proyecto]))[0]

    @get("/{proyecto_id:int}/asignables")
    async def asignables(self, request: Request, db_session: AsyncSession, proyecto_id: int) -> list[Asignable]:
        """Personas a las que se les pueden asignar tareas del proyecto: las activas que estan en el."""
        from src.features.auth.models import UsuarioModel

        await requerir_seccion(db_session, request, "proyectos")
        await _solo_proyectos(db_session, proyecto_id)
        await requerir_acceso(db_session, request, proyecto_id)
        miembros = (await miembros_de(db_session, [proyecto_id]))[proyecto_id]
        filas = (await db_session.execute(
            select(UsuarioModel).where(UsuarioModel.activo.is_(True), UsuarioModel.id.in_(miembros))
            .order_by(UsuarioModel.nombre)
        )).scalars().all()
        return [Asignable(id=u.id, nombre=u.nombre, avatar_url=u.avatar_url) for u in filas]

    @post()
    async def crear(self, request: Request, db_session: AsyncSession, data: ProyectoCrear) -> ProyectoRespuesta:
        """Solo un gerente crea proyectos."""
        await requerir_admin(db_session, request)
        usuario_id = id_usuario(request)
        # El responsable es quien lo crea, sin importar lo que mande el cliente
        data.usuario_id = usuario_id
        await _validar_cliente(db_session, data.cliente_id, data.estado)
        proyecto = await crear_proyecto(db_session, data, usuario_id)
        return (await _respuestas(db_session, [proyecto]))[0]

    @put("/{proyecto_id:int}")
    async def actualizar(self, request: Request, db_session: AsyncSession, proyecto_id: int, data: ProyectoActualizar) -> ProyectoRespuesta:
        await requerir_seccion(db_session, request, "proyectos")
        await _solo_proyectos(db_session, proyecto_id)
        await requerir_acceso(db_session, request, proyecto_id)
        actual = await obtener_proyecto(db_session, proyecto_id)
        if not actual:
            raise NotFoundException(detail="Proyecto no encontrado")
        usuario_id = id_usuario(request)
        # Quien esta en el proyecto lo decide un gerente
        cambia_personas = data.miembro_ids is not None and set(data.miembro_ids) != set(
            (await miembros_de(db_session, [proyecto_id]))[proyecto_id]
        )
        if cambia_personas and not await es_admin(db_session, request):
            raise PermissionDeniedException(detail="Solo un gerente puede cambiar las personas del proyecto")
        data.usuario_id = None
        cliente_id, estado = data.cliente_id or actual.cliente_id, data.estado or actual.estado
        # Solo al cambiar de cliente o de estado: editar lo demas no se bloquea
        if (cliente_id, estado) != (actual.cliente_id, actual.estado):
            await _validar_cliente(db_session, cliente_id, estado)
        proyecto = await actualizar_proyecto(db_session, proyecto_id, data, usuario_id)
        if not proyecto:
            raise NotFoundException(detail="Proyecto no encontrado")
        return (await _respuestas(db_session, [proyecto]))[0]

    @get("/{proyecto_id:int}/contenido")
    async def contenido(self, request: Request, db_session: AsyncSession, proyecto_id: int) -> dict[str, int]:
        """Cuantas tareas, archivos y carpetas se perderian al eliminarlo (para confirmar)."""
        await requerir_seccion(db_session, request, "proyectos")
        await _solo_proyectos(db_session, proyecto_id)
        await requerir_acceso(db_session, request, proyecto_id)
        return await contenido_proyecto(db_session, proyecto_id)

    @delete("/{proyecto_id:int}")
    async def eliminar(self, request: Request, db_session: AsyncSession, proyecto_id: int) -> None:
        """Elimina para siempre el proyecto y todo lo que tiene. Solo un gerente."""
        await requerir_admin(db_session, request)
        await _solo_proyectos(db_session, proyecto_id)
        usuario_id = id_usuario(request)
        eliminado = await eliminar_proyecto(db_session, proyecto_id, usuario_id)
        if not eliminado:
            raise NotFoundException(detail="Proyecto no encontrado")

from litestar import Request
from litestar.exceptions import ClientException
import msgspec
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from src.features.busqueda.services import indexar_entidad
from src.core.permisos import es_admin
from src.features.clientes.models import ClienteModel
from src.features.espacios.services import proyectos_sin_acceso
from src.features.proyectos.models import ProyectoModel
from src.features.clientes.schemas import ClienteActualizar, ClienteCrear

# Un proyecto en estos estados ya no esta en curso
ESTADOS_CERRADOS = ("completado", "cancelado")


def _texto_indexado(cliente: ClienteModel) -> str:
    partes = [cliente.nombre]
    if cliente.empresa:
        partes.append(cliente.empresa)
    if cliente.email:
        partes.append(cliente.email)
    if cliente.telefono:
        partes.append(cliente.telefono)
    return "\n".join(partes)


async def obtener_clientes(db: AsyncSession) -> list[ClienteModel]:
    result = await db.execute(select(ClienteModel))
    return result.scalars().all()


async def obtener_cliente(db: AsyncSession, cliente_id: int) -> ClienteModel | None:
    result = await db.execute(select(ClienteModel).where(ClienteModel.id == cliente_id))
    return result.scalar_one_or_none()


async def crear_cliente(db: AsyncSession, data: ClienteCrear) -> ClienteModel:
    cliente = ClienteModel(**msgspec.structs.asdict(data))
    db.add(cliente)
    await db.commit()
    await db.refresh(cliente)
    await indexar_entidad(db, "cliente", cliente.id, _texto_indexado(cliente))
    await db.refresh(cliente)
    return cliente


async def actualizar_cliente(db: AsyncSession, cliente_id: int, data: ClienteActualizar) -> ClienteModel | None:
    cliente = await obtener_cliente(db, cliente_id)
    if not cliente:
        return None
    for campo, valor in msgspec.structs.asdict(data).items():
        if valor is not None:
            setattr(cliente, campo, valor)
    await db.commit()
    await db.refresh(cliente)
    await indexar_entidad(db, "cliente", cliente.id, _texto_indexado(cliente))
    await db.refresh(cliente)
    return cliente


async def _sin_proyectos_en_curso(db: AsyncSession, cliente_id: int) -> None:
    """Solo se desactiva un cliente cuyos proyectos estan completados o cancelados (o que no tiene)."""
    nombres = (await db.execute(
        select(ProyectoModel.nombre)
        .where(ProyectoModel.cliente_id == cliente_id, ProyectoModel.estado.not_in(ESTADOS_CERRADOS))
        .order_by(ProyectoModel.nombre)
    )).scalars().all()
    if nombres:
        lista = ", ".join(f"«{n}»" for n in nombres)
        raise ClientException(
            status_code=409,
            detail=f"No se puede desactivar: tiene proyectos en curso ({lista}). Complétalos o cancélalos primero.",
        )


async def desactivar_cliente(db: AsyncSession, cliente_id: int) -> ClienteModel | None:
    cliente = await obtener_cliente(db, cliente_id)
    if not cliente:
        return None
    if cliente.activo:
        await _sin_proyectos_en_curso(db, cliente_id)
    cliente.activo = not cliente.activo
    await db.commit()
    await db.refresh(cliente)
    return cliente


async def clientes_visibles(db: AsyncSession, request: Request) -> set[int] | None:
    """None si es gerente (todos); si no, los clientes de los proyectos que puede ver."""
    if await es_admin(db, request):
        return None
    sin_acceso = await proyectos_sin_acceso(db, request)
    filas = await db.execute(
        select(ProyectoModel.id, ProyectoModel.cliente_id).where(ProyectoModel.cliente_id.is_not(None))
    )
    return {cliente_id for proyecto_id, cliente_id in filas.all() if proyecto_id not in sin_acceso}


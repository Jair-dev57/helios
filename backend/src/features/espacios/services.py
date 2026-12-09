"""Espacios de archivos: el personal de cada usuario.

Por dentro son proyectos con tipo 'personal', asi reutilizan todo lo de documentos.
Los espacios de tipo 'equipo' ya no se usan: sus archivos se conservan, pero nadie los ve.
El acceso a espacios y a proyectos se decide en proyectos_sin_acceso, que documentos_ocultos y los
controladores consultan.
"""
from litestar import Request
from litestar.exceptions import NotFoundException
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.permisos import es_admin, id_usuario
from src.features.documentos.models import DocumentoModel
from src.features.espacios.models import EspacioMiembroModel
from src.features.proyectos.models import ProyectoModel

async def ocultos_para(db: AsyncSession, usuario_id: int | None, admin: bool) -> set[int]:
    """Ids de espacios y proyectos que esa persona no puede ver.

    Espacios: los personales ajenos (tampoco los ve un gerente) y todos los antiguos de equipo.
    Proyectos: un gerente los ve todos; el resto, solo aquellos a los que fue asignado.
    """
    miembro_de = select(EspacioMiembroModel.proyecto_id).where(EspacioMiembroModel.usuario_id == usuario_id)
    filas = (await db.execute(
        select(ProyectoModel.id, ProyectoModel.tipo, ProyectoModel.propietario_id, ProyectoModel.id.in_(miembro_de))
    )).all()
    sin_acceso = set()
    for proyecto_id, tipo, propietario_id, es_miembro in filas:
        if tipo == "personal":
            if propietario_id != usuario_id:
                sin_acceso.add(proyecto_id)
        elif tipo == "equipo" or not (admin or es_miembro):
            sin_acceso.add(proyecto_id)
    return sin_acceso


async def proyectos_sin_acceso(db: AsyncSession, request: Request) -> set[int]:
    """Ids de espacios y proyectos que el usuario autenticado no puede ver (ver ocultos_para)."""
    return await ocultos_para(db, id_usuario(request), await es_admin(db, request))


async def es_asignado(db: AsyncSession, proyecto_id: int, usuario_id: int) -> bool:
    """Si esa persona esta activa y asignada al proyecto (solo a ellas se les dan tareas)."""
    from src.features.auth.models import UsuarioModel

    return (await db.execute(
        select(EspacioMiembroModel.id)
        .join(UsuarioModel, UsuarioModel.id == EspacioMiembroModel.usuario_id)
        .where(EspacioMiembroModel.proyecto_id == proyecto_id, EspacioMiembroModel.usuario_id == usuario_id,
               UsuarioModel.activo.is_(True))
    )).first() is not None


async def requerir_acceso(db: AsyncSession, request: Request, proyecto_id: int | None) -> None:
    """404 si proyecto_id es un espacio que el usuario no puede ver (como si no existiera)."""
    if proyecto_id is not None and proyecto_id in await proyectos_sin_acceso(db, request):
        raise NotFoundException(detail="No encontrado")


async def espacio_personal(db: AsyncSession, usuario_id: int) -> ProyectoModel:
    """El espacio personal del usuario; se crea la primera vez que lo pide."""
    espacio = (await db.execute(
        select(ProyectoModel).where(ProyectoModel.tipo == "personal", ProyectoModel.propietario_id == usuario_id)
    )).scalar_one_or_none()
    if espacio:
        return espacio
    espacio = ProyectoModel(nombre="Mis archivos", tipo="personal", propietario_id=usuario_id, usuario_id=usuario_id, estado="activo")
    db.add(espacio)
    await db.commit()
    await db.refresh(espacio)
    return espacio


async def respuesta(db: AsyncSession, espacio: ProyectoModel) -> dict:
    """Datos para mostrar el espacio: cantidad de archivos y ultima modificacion."""
    cantidad, ultima = (await db.execute(
        select(func.count(DocumentoModel.id), func.max(DocumentoModel.updated_at))
        .where(DocumentoModel.proyecto_id == espacio.id, DocumentoModel.eliminado_at.is_(None))
    )).one()
    return {
        "id": espacio.id, "nombre": espacio.nombre, "tipo": espacio.tipo, "color": espacio.color,
        "archivos": cantidad, "ultima_modificacion": ultima,
    }

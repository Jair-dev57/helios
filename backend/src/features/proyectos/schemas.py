from datetime import datetime
from typing import Annotated

from msgspec import Meta, Struct

# Color del proyecto en #rrggbb (el menu de Archivos lo muestra junto a su nombre)
Color = Annotated[str, Meta(pattern=r"^#[0-9a-fA-F]{6}$")]

class ProyectoCrear(Struct):
    nombre: str
    descripcion: str | None = None
    estado: str = "activo"
    fecha_vencimiento: datetime | None = None
    cliente_id: int | None = None
    usuario_id: int | None = None
    color: Color | None = None
    # Personas del proyecto: ellas (y los gerentes) lo ven, y solo a ellas se les asignan tareas
    miembro_ids: list[int] = []

    def __post_init__(self):
        # Un año a medio escribir en el navegador llega como 0112: no se guarda
        if isinstance(self.fecha_vencimiento, datetime) and self.fecha_vencimiento.year < 1900:
            raise ValueError("La fecha no es válida: revisa el año")

class ProyectoActualizar(Struct):
    nombre: str | None = None
    descripcion: str | None = None
    estado: str | None = None
    fecha_vencimiento: datetime | None = None
    cliente_id: int | None = None
    usuario_id: int | None = None
    color: Color | None = None
    miembro_ids: list[int] | None = None

    def __post_init__(self):
        # Un año a medio escribir en el navegador llega como 0112: no se guarda
        if isinstance(self.fecha_vencimiento, datetime) and self.fecha_vencimiento.year < 1900:
            raise ValueError("La fecha no es válida: revisa el año")

class ProyectoRespuesta(Struct):
    id: int
    nombre: str
    descripcion: str | None
    estado: str
    fecha_vencimiento: datetime | None
    cliente_id: int | None
    usuario_id: int | None
    created_at: datetime
    updated_at: datetime
    tipo: str = "proyecto"
    color: str | None = None
    miembro_ids: list[int] = []

class Asignable(Struct):
    """Persona a la que se le pueden asignar tareas de un proyecto (esta en el proyecto)."""
    id: int
    nombre: str
    avatar_url: str | None = None

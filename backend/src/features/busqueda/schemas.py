import msgspec


class ResultadoBusqueda(msgspec.Struct):
    entidad_tipo: str
    entidad_id: int
    titulo: str
    subtitulo: str | None
    similitud: float
    proyecto_id: int | None = None


class PasajeBusqueda(msgspec.Struct):
    """Un pasaje del contenido de un documento que coincide con la busqueda."""
    documento_id: int
    nombre: str
    tipo: str | None
    proyecto_id: int
    proyecto_nombre: str
    proyecto_color: str | None
    fragmento: str
    similitud: float
    coincidencia: str  # "exacta" (palabra clave) o "semantica"


class RespuestaBusqueda(msgspec.Struct):
    proyectos: list[ResultadoBusqueda]
    tareas: list[ResultadoBusqueda]
    documentos: list[ResultadoBusqueda]
    clientes: list[ResultadoBusqueda]
    contenido: list[PasajeBusqueda] = msgspec.field(default_factory=list)

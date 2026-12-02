import msgspec


class ResultadoBusqueda(msgspec.Struct):
    entidad_tipo: str
    entidad_id: int
    titulo: str
    subtitulo: str | None
    similitud: float
    proyecto_id: int | None = None


class RespuestaBusqueda(msgspec.Struct):
    proyectos: list[ResultadoBusqueda]
    tareas: list[ResultadoBusqueda]
    documentos: list[ResultadoBusqueda]
    clientes: list[ResultadoBusqueda]


class MensajeChat(msgspec.Struct):
    rol: str  # "usuario" o "ia"
    texto: str


class PreguntaIA(msgspec.Struct):
    pregunta: str
    proyecto_id: int | None = None
    carpeta_id: int | None = None
    cliente_id: int | None = None
    historial: list[MensajeChat] = msgspec.field(default_factory=list)


class FuenteIA(msgspec.Struct):
    n: int
    documento_id: int
    nombre: str
    tipo: str | None
    proyecto_id: int
    proyecto_nombre: str
    proyecto_color: str | None
    fragmento: str
    similitud: float
    coincidencia: str = "semantica"


class RespuestaIA(msgspec.Struct):
    respuesta: str
    fuentes: list[FuenteIA]
    desde_cache: bool
    usadas: int
    limite: int


class CupoIA(msgspec.Struct):
    usadas: int
    limite: int

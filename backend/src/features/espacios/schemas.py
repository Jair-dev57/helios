from datetime import datetime

from msgspec import Struct


class Espacio(Struct):
    id: int
    nombre: str
    tipo: str
    color: str | None
    archivos: int
    ultima_modificacion: datetime | None


class Espacios(Struct):
    personal: Espacio

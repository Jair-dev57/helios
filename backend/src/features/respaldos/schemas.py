from datetime import datetime

import msgspec


class ArchivoRespaldo(msgspec.Struct):
    nombre: str
    tamano: int
    fecha: datetime


class EstadoRespaldos(msgspec.Struct):
    activo: bool
    hora: int
    retencion_dias: int
    proximo: datetime | None
    pg_dump_disponible: bool
    respaldos: list[ArchivoRespaldo]

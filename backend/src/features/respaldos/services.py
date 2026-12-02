"""Copias de seguridad automaticas (RNF-08).

Cada dia, a RESPALDOS_HORA, se guarda en RESPALDOS_DIR:
  - helios_AAAAMMDD_HHMMSS.dump           la base de datos (pg_dump, formato custom: se restaura con pg_restore)
  - helios_AAAAMMDD_HHMMSS_archivos.tar.gz  los archivos subidos (uploads/ y publico/)
Se conservan RESPALDOS_RETENCION_DIAS dias. Si el servidor estuvo apagado a esa hora, la copia se hace
poco despues de arrancar cuando la ultima tiene mas de un dia.
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import subprocess
import tarfile
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy.engine import make_url

from src.core.config import BASE_DIR, settings

logger = logging.getLogger(__name__)

PATRON_NOMBRE = re.compile(r"^helios_\d{8}_\d{6}(_archivos\.tar\.gz|\.dump)$")
CARPETAS_ARCHIVOS = ("uploads", "publico")
ESPERA_AL_ARRANCAR = 60  # segundos, si la ultima copia es vieja

_tarea: asyncio.Task | None = None


def carpeta() -> Path:
    ruta = Path(settings.RESPALDOS_DIR)
    ruta.mkdir(parents=True, exist_ok=True)
    return ruta


def pg_dump_disponible() -> bool:
    return shutil.which("pg_dump") is not None


def crear_respaldo() -> list[Path]:
    """Hace la copia ahora (bloquea: llamar con asyncio.to_thread). Devuelve los archivos creados."""
    if not pg_dump_disponible():
        raise RuntimeError("pg_dump no está instalado en el servidor (paquete postgresql-client).")
    destino = carpeta()
    sello = datetime.now().strftime("%Y%m%d_%H%M%S")
    url = make_url(settings.DATABASE_URL)

    base = destino / f"helios_{sello}.dump"
    parcial = base.with_suffix(".dump.parcial")
    comando = ["pg_dump", "-Fc", "-h", url.host or "localhost", "-p", str(url.port or 5432),
               "-U", url.username or "postgres", "-d", url.database, "-f", str(parcial)]
    # La clave va por variable de entorno, no en la linea de comandos
    resultado = subprocess.run(comando, env={**os.environ, "PGPASSWORD": url.password or ""},
                               capture_output=True, text=True, timeout=1800)
    if resultado.returncode != 0:
        parcial.unlink(missing_ok=True)
        raise RuntimeError(f"pg_dump falló: {resultado.stderr.strip()[:300]}")
    parcial.rename(base)
    creados = [base]

    archivos = destino / f"helios_{sello}_archivos.tar.gz"
    parcial_tar = archivos.with_suffix(".gz.parcial")
    with tarfile.open(parcial_tar, "w:gz") as tar:
        for nombre in CARPETAS_ARCHIVOS:
            ruta = BASE_DIR / nombre
            if ruta.is_dir():
                tar.add(ruta, arcname=nombre)
    parcial_tar.rename(archivos)
    creados.append(archivos)

    _limpiar_antiguos(destino)
    logger.info("Copia de seguridad creada: %s", ", ".join(p.name for p in creados))
    return creados


def _limpiar_antiguos(destino: Path) -> None:
    limite = datetime.now() - timedelta(days=settings.RESPALDOS_RETENCION_DIAS)
    for f in destino.iterdir():
        if PATRON_NOMBRE.match(f.name) and datetime.fromtimestamp(f.stat().st_mtime) < limite:
            f.unlink(missing_ok=True)


def listar_respaldos() -> list[dict]:
    destino = carpeta()
    filas = [
        {"nombre": f.name, "tamano": f.stat().st_size, "fecha": datetime.fromtimestamp(f.stat().st_mtime).astimezone()}
        for f in destino.iterdir() if PATRON_NOMBRE.match(f.name)
    ]
    return sorted(filas, key=lambda r: r["fecha"], reverse=True)


def ruta_de(nombre: str) -> Path | None:
    """Ruta de una copia por su nombre, o None si el nombre no es de una copia (evita rutas inventadas)."""
    if not PATRON_NOMBRE.match(nombre):
        return None
    ruta = carpeta() / nombre
    return ruta if ruta.is_file() else None


def proxima_ejecucion(ahora: datetime | None = None) -> datetime:
    ahora = ahora or datetime.now().astimezone()
    hoy = ahora.replace(hour=settings.RESPALDOS_HORA, minute=0, second=0, microsecond=0)
    return hoy if hoy > ahora else hoy + timedelta(days=1)


async def _bucle() -> None:
    if not pg_dump_disponible():
        logger.warning("Copias automáticas desactivadas: pg_dump no está instalado (paquete postgresql-client).")
        return
    ultimas = [r for r in listar_respaldos() if r["nombre"].endswith(".dump")]
    vieja = not ultimas or (datetime.now().astimezone() - ultimas[0]["fecha"]) > timedelta(days=1)
    espera = ESPERA_AL_ARRANCAR if vieja else (proxima_ejecucion() - datetime.now().astimezone()).total_seconds()
    while True:
        await asyncio.sleep(max(espera, 1))
        try:
            await asyncio.to_thread(crear_respaldo)
        except Exception:
            logger.exception("No se pudo crear la copia de seguridad automática")
        espera = (proxima_ejecucion() - datetime.now().astimezone()).total_seconds()


async def iniciar_respaldos(_app=None) -> None:
    global _tarea
    if settings.RESPALDOS_ACTIVOS and _tarea is None:
        _tarea = asyncio.create_task(_bucle())


async def detener_respaldos(_app=None) -> None:
    global _tarea
    if _tarea:
        _tarea.cancel()
        _tarea = None

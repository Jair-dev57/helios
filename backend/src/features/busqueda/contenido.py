"""Busqueda dentro del contenido de los documentos (RF-07 y RF-08).

Combina palabras clave (el texto aparece tal cual en el documento) con similitud por significado.
Es la misma busqueda para toda la empresa y para un proyecto; solo cambia el filtro.
"""
from __future__ import annotations

import logging

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.features.busqueda.models import DocumentoFragmentoModel
from src.features.busqueda.services import UMBRAL_SIMILITUD_FRAGMENTO, _patron_literal, _recorte, generar_embedding
from src.features.documentos.models import DocumentoModel
from src.features.proyectos.models import ProyectoModel

logger = logging.getLogger(__name__)

MAX_POR_DOCUMENTO = 1  # un pasaje por documento: la lista muestra documentos, no repeticiones


async def buscar_pasajes(
    db: AsyncSession,
    consulta: str,
    *,
    proyecto_id: int | None = None,
    documento_ids: list[int] | None = None,
    documentos_ocultos: set[int] | None = None,
    proyectos_excluidos: set[int] | None = None,
    limite: int = 8,
) -> list[dict]:
    """Los pasajes de documentos que mejor coinciden con la consulta, dentro de lo que el usuario puede ver."""
    if documento_ids is not None and not documento_ids:
        return []

    def filtrar(stmt):
        stmt = stmt.join(DocumentoModel, DocumentoModel.id == DocumentoFragmentoModel.documento_id)
        stmt = stmt.join(ProyectoModel, ProyectoModel.id == DocumentoFragmentoModel.proyecto_id)
        stmt = stmt.where(DocumentoModel.eliminado_at.is_(None))
        if proyecto_id is not None:
            stmt = stmt.where(DocumentoFragmentoModel.proyecto_id == proyecto_id)
        if documento_ids is not None:
            stmt = stmt.where(DocumentoFragmentoModel.documento_id.in_(documento_ids))
        if documentos_ocultos:
            stmt = stmt.where(DocumentoFragmentoModel.documento_id.not_in(documentos_ocultos))
        if proyectos_excluidos:
            stmt = stmt.where(DocumentoFragmentoModel.proyecto_id.not_in(proyectos_excluidos))
        return stmt

    columnas = (
        DocumentoFragmentoModel.id, DocumentoFragmentoModel.documento_id, DocumentoFragmentoModel.proyecto_id,
        DocumentoFragmentoModel.texto, DocumentoModel.nombre, DocumentoModel.tipo,
        ProyectoModel.nombre.label("proyecto_nombre"), ProyectoModel.color,
    )
    encontrados: dict[int, dict] = {}

    def agregar(fila, similitud: float, coincidencia: str) -> None:
        if fila.id in encontrados:
            return
        encontrados[fila.id] = {
            "documento_id": fila.documento_id,
            "nombre": fila.nombre,
            "tipo": fila.tipo,
            "proyecto_id": fila.proyecto_id,
            "proyecto_nombre": fila.proyecto_nombre,
            "proyecto_color": fila.color,
            "fragmento": _recorte(fila.texto, consulta),
            "similitud": similitud,
            "coincidencia": coincidencia,
        }

    # Palabras clave: el texto aparece tal cual (sirve para NIT, numeros, nombres propios)
    literales = (await db.execute(filtrar(
        select(*columnas).where(DocumentoFragmentoModel.texto.ilike(_patron_literal(consulta), escape="\\")).limit(limite * 4)
    ))).all()
    for fila in literales:
        agregar(fila, 1.0, "exacta")

    # Por significado; si la IA no responde (sin creditos, sin red) quedan las palabras clave
    try:
        embedding = await generar_embedding(consulta)
        distancia = DocumentoFragmentoModel.embedding.cosine_distance(embedding).label("distancia")
        semanticos = (await db.execute(filtrar(select(*columnas, distancia).order_by(distancia).limit(limite * 4)))).all()
        for fila in semanticos:
            similitud = round(1 - fila.distancia, 4)
            if similitud >= UMBRAL_SIMILITUD_FRAGMENTO:
                agregar(fila, similitud, "semantica")
    except Exception:
        logger.warning("Busqueda en contenido sin similitud semantica", exc_info=True)

    por_documento: dict[int, int] = {}
    elegidos: list[dict] = []
    for f in sorted(encontrados.values(), key=lambda f: f["similitud"], reverse=True):
        if por_documento.get(f["documento_id"], 0) >= MAX_POR_DOCUMENTO:
            continue
        por_documento[f["documento_id"]] = por_documento.get(f["documento_id"], 0) + 1
        elegidos.append(f)
        if len(elegidos) >= limite:
            break
    return elegidos

import hashlib
import uuid
from pathlib import Path
from typing import Annotated

import msgspec
from litestar import Controller, get, post, put, delete, Request
from litestar.enums import RequestEncodingType
from litestar.exceptions import ClientException, NotFoundException, PermissionDeniedException, ValidationException
from litestar.response import File
from litestar.params import Body
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.permisos import es_admin, requerir_admin, requerir_poder_eliminar, requerir_seccion, id_usuario
from src.features.documentos.schemas import (
    DocumentoCrear,
    DocumentoAcceso,
    DocumentoActualizar,
    DocumentoRespuesta,
    DocumentoSubida,
    DocumentoVersionSubida,
    ResultadoContenido,
    VersionDocumento,
    DocumentoEtiquetas,
)
from src.features.documentos.services import (
    obtener_documentos,
    obtener_documento,
    crear_documento,
    actualizar_documento,
    datos_listado,
    ids_documentos_en_carpeta,
    documentos_ocultos,
    obtener_accesos,
    cambiar_acceso,
    obtener_versiones,
    ruta_de_version,
    restaurar_version,
    bloqueo_vigente,
    bloquear,
)
from src.features.busqueda.services import buscar_en_documentos
from src.features.documentos.extraccion import _ruta_local
from src.features.papelera.services import mover_documento as mover_documento_a_papelera
from src.features.espacios.services import requerir_acceso

UPLOAD_DIR = Path("uploads/documentos")

# Los archivos cambian con cada version pero se piden en la misma URL: el navegador no debe guardar copia
# (si no, muestra la version anterior) y, siendo documentos privados, tampoco conviene dejarlos en cache
SIN_CACHE = {"Cache-Control": "no-store"}
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

EXTENSIONES_PERMITIDAS = {
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
    ".txt", ".csv", ".png", ".jpg", ".jpeg",
}


async def _leer_archivo(archivo) -> tuple[bytes, str, str]:
    """Contenido, extension y hash SHA-256 de un archivo subido. Rechaza los tipos no permitidos."""
    extension = Path(archivo.filename).suffix.lower()
    if extension not in EXTENSIONES_PERMITIDAS:
        raise ValidationException(detail=f"Tipo de archivo no permitido: {extension}")
    contenido = await archivo.read()
    return contenido, extension, hashlib.sha256(contenido).hexdigest()


def _guardar_en_disco(contenido: bytes, extension: str) -> str:
    """Guarda el archivo con un nombre unico y devuelve su ruta publica."""
    nombre_archivo = f"{uuid.uuid4()}{extension}"
    (UPLOAD_DIR / nombre_archivo).write_bytes(contenido)
    return f"/uploads/documentos/{nombre_archivo}"


async def _respuestas_listado(db: AsyncSession, documentos) -> list[DocumentoRespuesta]:
    from src.features.comentarios.services import conteo_por_documento

    from src.features.auth.models import UsuarioModel
    from src.features.etiquetas.services import etiquetas_por_documento

    ids = [d.id for d in documentos]
    datos = await datos_listado(db, documentos)
    comentarios = await conteo_por_documento(db, ids)
    etiquetas = await etiquetas_por_documento(db, ids)
    bloqueos = {d.id: bloqueo_vigente(d) for d in documentos}
    quienes = {b for b in bloqueos.values() if b}
    nombres = dict((await db.execute(
        select(UsuarioModel.id, UsuarioModel.nombre).where(UsuarioModel.id.in_(quienes))
    )).all()) if quienes else {}
    respuestas = []
    for d in documentos:
        modificado_por, tamano = datos[d.id]
        respuesta = msgspec.convert(d, DocumentoRespuesta, from_attributes=True)
        bloqueador = bloqueos[d.id]
        respuestas.append(msgspec.structs.replace(
            respuesta, modificado_por=modificado_por, tamano=tamano, comentarios=comentarios.get(d.id, 0),
            etiquetas=etiquetas.get(d.id, []),
            bloqueado_por_id=bloqueador, bloqueado_por=nombres.get(bloqueador),
            bloqueado_at=d.bloqueado_at if bloqueador else None,
        ))
    return respuestas


async def _sin_bloqueo_ajeno(db: AsyncSession, request: Request, documento) -> None:
    """409 si otra persona tiene el documento bloqueado para editar."""
    from src.features.auth.models import UsuarioModel

    bloqueador = bloqueo_vigente(documento)
    if bloqueador and bloqueador != (id_usuario(request)):
        nombre = (await db.execute(select(UsuarioModel.nombre).where(UsuarioModel.id == bloqueador))).scalar_one_or_none()
        raise ClientException(
            status_code=409,
            detail=f"«{documento.nombre}» está bloqueado por {nombre or 'otra persona'} mientras lo edita",
        )


async def _documento_visible(db: AsyncSession, request: Request, documento_id: int):
    """El documento si el usuario puede verlo. Si esta restringido para el, responde 404 como si no existiera."""
    documento = await obtener_documento(db, documento_id)
    if not documento or documento.id in await documentos_ocultos(db, request):
        raise NotFoundException(detail="Documento no encontrado")
    return documento


class DocumentoController(Controller):
    path = "/documentos"
    tags = ["Documentos"]

    @get()
    async def listar(
        self,
        request: Request,
        db_session: AsyncSession,
        proyecto_id: int | None = None,
        carpeta_id: int | None = None,
        sin_carpeta: bool = False,
    ) -> list[DocumentoRespuesta]:
        await requerir_seccion(db_session, request, "documentos")
        await requerir_acceso(db_session, request, proyecto_id)
        ocultos = await documentos_ocultos(db_session, request)
        documentos = await obtener_documentos(db_session, proyecto_id, carpeta_id, sin_carpeta, ocultos)
        return await _respuestas_listado(db_session, documentos)

    @get("/buscar")
    async def buscar_contenido(
        self,
        request: Request,
        db_session: AsyncSession,
        proyecto_id: int,
        q: str,
        carpeta_id: int | None = None,
    ) -> list[ResultadoContenido]:
        """Busca informacion dentro de los archivos del proyecto (o de una carpeta y sus subcarpetas)."""
        await requerir_seccion(db_session, request, "documentos")
        await requerir_acceso(db_session, request, proyecto_id)
        q = q.strip()
        if len(q) < 3:
            return []
        documento_ids = None
        if carpeta_id is not None:
            documento_ids = await ids_documentos_en_carpeta(db_session, proyecto_id, carpeta_id)
        ocultos = await documentos_ocultos(db_session, request)
        resultados = await buscar_en_documentos(db_session, proyecto_id, q, documento_ids, documentos_ocultos=ocultos)
        return [ResultadoContenido(**r) for r in resultados]

    @get("/{documento_id:int}")
    async def obtener(self, request: Request, db_session: AsyncSession, documento_id: int) -> DocumentoRespuesta:
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        return msgspec.convert(documento, DocumentoRespuesta, from_attributes=True)

    @get("/{documento_id:int}/archivo")
    async def archivo(self, request: Request, db_session: AsyncSession, documento_id: int) -> File:
        """Descarga el archivo de la version actual (los archivos no se sirven como estaticos)."""
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        ruta = _ruta_local(documento.ruta)
        if not ruta.is_file():
            raise NotFoundException(detail="El archivo no esta en el servidor")
        nombre = f"{documento.nombre}.{documento.tipo}" if documento.tipo else documento.nombre
        return File(path=ruta, filename=nombre, headers=SIN_CACHE)

    @get("/{documento_id:int}/versiones")
    async def versiones(self, request: Request, db_session: AsyncSession, documento_id: int) -> list[VersionDocumento]:
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        return [VersionDocumento(**v) for v in await obtener_versiones(db_session, documento)]

    @get("/{documento_id:int}/versiones/{numero:int}/archivo")
    async def archivo_version(self, request: Request, db_session: AsyncSession, documento_id: int, numero: int) -> File:
        """Descarga el archivo de una version concreta (para verla o recuperarla sin restaurarla)."""
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        ruta = await ruta_de_version(db_session, documento, numero)
        if not ruta or not _ruta_local(ruta).is_file():
            raise NotFoundException(detail="Esa version ya no esta en el servidor")
        return File(path=_ruta_local(ruta), filename=f"{documento.nombre} (v{numero}){Path(ruta).suffix}", headers=SIN_CACHE)

    @post("/{documento_id:int}/versiones/{numero:int}/restaurar", status_code=200)
    async def restaurar_a_version(
        self, request: Request, db_session: AsyncSession, documento_id: int, numero: int
    ) -> DocumentoRespuesta:
        """Vuelve a una version anterior: se crea una version nueva con ese archivo."""
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        await _sin_bloqueo_ajeno(db_session, request, documento)
        usuario_id = id_usuario(request)
        restaurado = await restaurar_version(db_session, documento, numero, usuario_id)
        if not restaurado:
            raise NotFoundException(detail="Esa version ya no esta en el servidor")
        return msgspec.convert(restaurado, DocumentoRespuesta, from_attributes=True)

    @post("/{documento_id:int}/bloqueo", status_code=204)
    async def bloquear(self, request: Request, db_session: AsyncSession, documento_id: int) -> None:
        """Bloquea el documento para editarlo: nadie mas puede cambiarlo hasta que se desbloquee (o pasen 24 h)."""
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        await _sin_bloqueo_ajeno(db_session, request, documento)
        await bloquear(db_session, documento, int(request.user["id"]))

    @delete("/{documento_id:int}/bloqueo")
    async def desbloquear(self, request: Request, db_session: AsyncSession, documento_id: int) -> None:
        """Lo desbloquea quien lo bloqueo o un gerente."""
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        bloqueador = bloqueo_vigente(documento)
        if bloqueador and bloqueador != int(request.user["id"]) and not await es_admin(db_session, request):
            raise PermissionDeniedException(detail="Solo quien lo bloqueó o un gerente puede desbloquearlo")
        await bloquear(db_session, documento, None)

    @put("/{documento_id:int}/etiquetas")
    async def cambiar_etiquetas(
        self, request: Request, db_session: AsyncSession, documento_id: int, data: DocumentoEtiquetas
    ) -> list[int]:
        """Reemplaza las etiquetas del documento (deben ser de su proyecto)."""
        from src.features.etiquetas.services import asignar

        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        return await asignar(db_session, documento, data.etiqueta_ids)

    @get("/{documento_id:int}/acceso")
    async def obtener_acceso(self, request: Request, db_session: AsyncSession, documento_id: int) -> DocumentoAcceso:
        await requerir_admin(db_session, request)
        documento = await obtener_documento(db_session, documento_id)
        if not documento:
            raise NotFoundException(detail="Documento no encontrado")
        return DocumentoAcceso(restringido=documento.restringido, usuario_ids=await obtener_accesos(db_session, documento_id))

    @put("/{documento_id:int}/acceso")
    async def actualizar_acceso(
        self, request: Request, db_session: AsyncSession, documento_id: int, data: DocumentoAcceso
    ) -> DocumentoAcceso:
        """Solo un gerente puede restringir un documento o elegir con quien compartirlo."""
        await requerir_admin(db_session, request)
        documento = await obtener_documento(db_session, documento_id)
        if not documento:
            raise NotFoundException(detail="Documento no encontrado")
        usuario_id = id_usuario(request)
        usuario_ids = await cambiar_acceso(db_session, documento, data.restringido, data.usuario_ids, usuario_id)
        return DocumentoAcceso(restringido=documento.restringido, usuario_ids=usuario_ids)

    @post("/upload")
    async def subir(
        self,
        request: Request,
        db_session: AsyncSession,
        data: Annotated[DocumentoSubida, Body(media_type=RequestEncodingType.MULTI_PART)],
    ) -> DocumentoRespuesta:
        await requerir_seccion(db_session, request, "documentos")
        await requerir_acceso(db_session, request, data.proyecto_id)
        contenido, extension, hash_archivo = await _leer_archivo(data.archivo)
        usuario_id = id_usuario(request)

        documento_data = DocumentoCrear(
            nombre=data.nombre,
            ruta=_guardar_en_disco(contenido, extension),
            proyecto_id=data.proyecto_id,
            tipo=extension.lstrip("."),
            carpeta_id=data.carpeta_id,
            usuario_id=usuario_id,
            hash=hash_archivo,
        )
        documento = await crear_documento(db_session, documento_data)
        return msgspec.convert(documento, DocumentoRespuesta, from_attributes=True)

    @post("/{documento_id:int}/version")
    async def subir_version(
        self,
        request: Request,
        db_session: AsyncSession,
        documento_id: int,
        data: Annotated[DocumentoVersionSubida, Body(media_type=RequestEncodingType.MULTI_PART)],
    ) -> DocumentoRespuesta:
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        await _sin_bloqueo_ajeno(db_session, request, documento)
        contenido, extension, hash_archivo = await _leer_archivo(data.archivo)
        # Mismo contenido que la version actual: no se crea una version nueva (version_actual no cambia)
        if hash_archivo == documento.hash:
            return msgspec.convert(documento, DocumentoRespuesta, from_attributes=True)

        usuario_id = id_usuario(request)

        update_data = DocumentoActualizar(
            nombre=data.nombre,
            tipo=data.tipo or extension.lstrip("."),
            ruta=_guardar_en_disco(contenido, extension),
            hash=hash_archivo,
        )
        documento_actualizado = await actualizar_documento(
            db_session, documento_id, update_data, notas=data.notas, usuario_id=usuario_id
        )
        return msgspec.convert(documento_actualizado, DocumentoRespuesta, from_attributes=True)

    @post()
    async def crear(self, request: Request, db_session: AsyncSession, data: DocumentoCrear) -> DocumentoRespuesta:
        await requerir_seccion(db_session, request, "documentos")
        await requerir_acceso(db_session, request, data.proyecto_id)
        documento = await crear_documento(db_session, data)
        return msgspec.convert(documento, DocumentoRespuesta, from_attributes=True)

    @put("/{documento_id:int}")
    async def actualizar(self, request: Request, db_session: AsyncSession, documento_id: int, data: DocumentoActualizar) -> DocumentoRespuesta:
        await requerir_seccion(db_session, request, "documentos")
        existente = await _documento_visible(db_session, request, documento_id)
        await _sin_bloqueo_ajeno(db_session, request, existente)
        if data.carpeta_id is not None and data.carpeta_id != existente.carpeta_id:
            # Mover: solo a una carpeta del mismo proyecto o espacio
            from src.features.carpetas.services import obtener_carpeta
            destino = await obtener_carpeta(db_session, data.carpeta_id)
            if not destino or destino.proyecto_id != existente.proyecto_id:
                raise ClientException(detail="Solo se puede mover a una carpeta del mismo lugar.")
        documento = await actualizar_documento(db_session, documento_id, data)
        if not documento:
            raise NotFoundException(detail="Documento no encontrado")
        return msgspec.convert(documento, DocumentoRespuesta, from_attributes=True)

    @delete("/{documento_id:int}")
    async def eliminar(self, request: Request, db_session: AsyncSession, documento_id: int) -> None:
        """Manda el documento a la papelera (se elimina definitivamente desde alli)."""
        await requerir_seccion(db_session, request, "documentos")
        documento = await _documento_visible(db_session, request, documento_id)
        await requerir_poder_eliminar(db_session, request)
        await _sin_bloqueo_ajeno(db_session, request, documento)
        usuario_id = id_usuario(request)
        await mover_documento_a_papelera(db_session, documento, usuario_id)

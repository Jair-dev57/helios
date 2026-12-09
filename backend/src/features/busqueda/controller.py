from litestar import Controller, Request, get
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.permisos import id_usuario, secciones_de
from src.features.busqueda.contenido import buscar_pasajes
from src.features.busqueda.schemas import PasajeBusqueda, RespuestaBusqueda
from src.features.busqueda.services import buscar
from src.features.clientes.services import clientes_visibles
from src.features.documentos.services import documentos_ocultos
from src.features.espacios.services import proyectos_sin_acceso, requerir_acceso


class BusquedaController(Controller):
    path = "/busqueda"
    tags = ["Búsqueda"]  # noqa: RUF012

    @get("/")
    async def buscar_global(
        self, request: Request, db_session: AsyncSession, q: str, proyecto_id: int | None = None
    ) -> RespuestaBusqueda:
        """Busqueda global o, con proyecto_id, solo dentro de ese proyecto.

        Encuentra proyectos, tareas, documentos y clientes por su nombre, y ademas pasajes
        del contenido de los documentos (PDF, Word, Excel, texto) por palabras clave o por significado.
        """
        vacio = RespuestaBusqueda(proyectos=[], tareas=[], documentos=[], clientes=[], contenido=[])
        if not q or len(q.strip()) < 2:
            return vacio
        q = q.strip()
        if proyecto_id is not None:
            await requerir_acceso(db_session, request, proyecto_id)

        ocultos = await documentos_ocultos(db_session, request)
        # Proyectos que no puede ver y sus tareas (sus documentos ya vienen fuera por documentos_ocultos)
        sin_acceso = await proyectos_sin_acceso(db_session, request)
        resultados = await buscar(db_session, q, documentos_ocultos=ocultos, proyecto_id=proyecto_id)
        visibles = lambda lista: [r for r in lista if r.proyecto_id not in sin_acceso]  # noqa: E731

        pasajes: list[PasajeBusqueda] = []
        if "documentos" in await secciones_de(db_session, id_usuario(request)) and len(q) >= 3:
            pasajes = [PasajeBusqueda(**p) for p in await buscar_pasajes(
                db_session, q, proyecto_id=proyecto_id, documentos_ocultos=ocultos, proyectos_excluidos=sin_acceso,
            )]
        de_sus_proyectos = await clientes_visibles(db_session, request)
        return RespuestaBusqueda(
            proyectos=[r for r in resultados["proyectos"] if r.entidad_id not in sin_acceso],
            tareas=visibles(resultados["tareas"]),
            documentos=visibles(resultados["documentos"]),
            clientes=[r for r in resultados["clientes"] if de_sus_proyectos is None or r.entidad_id in de_sus_proyectos],
            contenido=pasajes,
        )

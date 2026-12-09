# Gerente (usuarios.es_administrador): todas. Desarrollador: solo las de SECCIONES_DESARROLLADOR.
SECCIONES_DISPONIBLES = [
    "dashboard",
    "proyectos",
    "documentos",
    "tareas",
    "mis_tareas",
    "calendario",
    "actividad",
    "archivos",
    "clientes",
    "usuarios",
    "historial",
    "busqueda",
    "configuracion",
]

SECCIONES_DESARROLLADOR = [
    s for s in SECCIONES_DISPONIBLES if s not in {"actividad", "usuarios", "historial", "configuracion"}
]

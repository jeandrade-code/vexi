/**
 * Agentes de ejemplo que seed.js crea si no existen.
 * Crear un agente nuevo es una fila en la BD; esto es solo el catálogo
 * de plantillas para el wizard y para "crear desde plantilla" en el panel.
 *
 * Las herramientas Git (git_estado, git_diff, git_rama_crear, git_commit,
 * git_merge) se dejan fuera de los perfiles por defecto: AGENTES_USAR_GIT=0.
 * El administrador puede agregarlas después desde "Ajustes avanzados".
 */
module.exports = [
    {
        id: "revisor",
        nombre: "Revisor de código",
        descripcion: "Lee un proyecto y reporta errores, riesgos y mejoras sin modificar archivos.",
        modo: "solo_lectura",
        max_pasos: 25,
        requiere_aprobacion_nivel: 0,
        permite_datos_sensibles: 0,
        iniciable_por_voz: 0,
        plan_obligatorio: 0,
        herramientas: [
            "listar_carpeta", "leer_archivo", "buscar_texto", "buscar_archivo",
            "mapa_proyecto", "leer_documento", "buscar_en_documentos", "leer_excel",
            "preguntar_agente", "anotar", "terminar_tarea",
        ],
    },
    {
        id: "creador",
        nombre: "Creador de proyectos",
        descripcion: "Crea y modifica archivos de un proyecto, con verificación y copias de seguridad.",
        modo: "escritura",
        max_pasos: 40,
        requiere_aprobacion_nivel: 3,
        permite_datos_sensibles: 0,
        iniciable_por_voz: 0,
        plan_obligatorio: 1,
        herramientas: [
            "listar_carpeta", "leer_archivo", "buscar_texto", "buscar_archivo",
            "mapa_proyecto", "leer_documento", "buscar_en_documentos", "crear_archivo",
            "editar_archivo", "reescribir_archivo", "mover_archivo",
            "ejecutar_comando", "leer_excel", "escribir_excel", "preguntar_agente",
            "pedir_aprobacion", "anotar", "terminar_tarea",
        ],
    },
    {
        id: "excel",
        nombre: "Analista de Excel",
        descripcion: "Lee y analiza hojas de cálculo, detecta fórmulas rotas y propone correcciones.",
        modo: "solo_lectura",
        max_pasos: 20,
        requiere_aprobacion_nivel: 0,
        permite_datos_sensibles: 1,
        iniciable_por_voz: 0,
        plan_obligatorio: 0,
        herramientas: [
            "listar_carpeta", "leer_archivo", "buscar_archivo", "leer_documento",
            "buscar_en_documentos", "leer_excel", "escribir_excel", "anotar", "terminar_tarea",
        ],
    },
];

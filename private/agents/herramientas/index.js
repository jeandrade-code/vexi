/**
 * Registro de herramientas del sistema de agentes.
 * Cada herramienta declara nivel de permiso, esquema de argumentos y handler.
 */
const archivos = require("./archivos");
const busqueda = require("./busqueda");
const documentos = require("./documentos");
const proyecto = require("./proyecto");
const comandos = require("./comandos");
const git = require("./git");
const excel = require("./excel");
const agentes = require("./agentes");
const control = require("./control");
const equipo = require("./equipo");

const HERRAMIENTAS = {
    listar_carpeta: {
        nivel: 0,
        descripcion: { es: "Lista archivos y carpetas de una ruta del workspace.", en: "Lists files and folders in a workspace path." },
        esquema: {
            type: "object",
            properties: {
                ruta: { type: "string", description: "Ruta relativa al workspace." },
                limite: { type: "integer", minimum: 1, maximum: 1000 },
            },
        },
        ejecutar: archivos.listarCarpeta,
    },
    leer_archivo: {
        nivel: 0,
        descripcion: { es: "Lee un archivo de texto o un rango de líneas.", en: "Reads a text file or a line range." },
        esquema: {
            type: "object",
            properties: {
                ruta: { type: "string" },
                desde_linea: { type: "integer", minimum: 1 },
                hasta_linea: { type: "integer", minimum: 1 },
            },
            required: ["ruta"],
        },
        ejecutar: archivos.leerArchivo,
    },
    buscar_texto: {
        nivel: 0,
        descripcion: { es: "Busca un patrón regex en los archivos del workspace.", en: "Searches a regex pattern in workspace files." },
        esquema: {
            type: "object",
            properties: {
                patron: { type: "string" },
                ruta: { type: "string" },
                max_resultados: { type: "integer", minimum: 1, maximum: 200 },
                case_sensitive: { type: "boolean" },
            },
            required: ["patron"],
        },
        ejecutar: busqueda.buscarTexto,
    },
    buscar_archivo: {
        nivel: 0,
        descripcion: { es: "Busca archivos por nombre o patrón.", en: "Searches files by name or pattern." },
        esquema: {
            type: "object",
            properties: {
                patron: { type: "string" },
                ruta: { type: "string" },
                max_resultados: { type: "integer", minimum: 1, maximum: 500 },
            },
            required: ["patron"],
        },
        ejecutar: busqueda.buscarArchivo,
    },
    leer_documento: {
        nivel: 0,
        descripcion: { es: "Lee un documento del workspace y devuelve su texto (PDF, Office, texto plano, etc.).", en: "Reads a workspace document and returns its text (PDF, Office, plain text, etc.)." },
        esquema: {
            type: "object",
            properties: {
                ruta: { type: "string", description: "Ruta relativa al workspace del documento." },
                desde_linea: { type: "integer", minimum: 1 },
                hasta_linea: { type: "integer", minimum: 1 },
                max_bytes: { type: "integer", minimum: 1 },
                tipo_mime: { type: "string" },
            },
            required: ["ruta"],
        },
        ejecutar: documentos.leerDocumento,
    },
    buscar_en_documentos: {
        nivel: 0,
        descripcion: { es: "Busca texto en los documentos indexados del workspace.", en: "Searches text in the workspace's indexed documents." },
        esquema: {
            type: "object",
            properties: {
                patron: { type: "string", description: "Texto o patrón a buscar." },
                texto: { type: "string", description: "Alias de patron." },
                ruta: { type: "string", description: "Ruta relativa opcional para acotar la búsqueda." },
                max_resultados: { type: "integer", minimum: 1, maximum: 200 },
                case_sensitive: { type: "boolean" },
            },
            required: ["patron"],
        },
        ejecutar: documentos.buscarEnDocumentos,
    },
    mapa_proyecto: {
        nivel: 0,
        descripcion: { es: "Devuelve AGENTS.md y un mapa resumido del proyecto.", en: "Returns AGENTS.md and a summarized project map." },
        esquema: { type: "object", properties: {} },
        ejecutar: proyecto.mapa,
    },
    git_estado: {
        nivel: 0,
        descripcion: { es: "Muestra el estado de Git del workspace.", en: "Shows workspace Git status." },
        esquema: { type: "object", properties: {} },
        ejecutar: git.estado,
    },
    git_diff: {
        nivel: 0,
        descripcion: { es: "Muestra el diff contra la base.", en: "Shows the diff against the base." },
        esquema: { type: "object", properties: { base: { type: "string" } } },
        ejecutar: git.diff,
    },
    crear_archivo: {
        nivel: 1,
        descripcion: { es: "Crea un archivo nuevo.", en: "Creates a new file." },
        esquema: {
            type: "object",
            properties: { ruta: { type: "string" }, contenido: { type: "string" } },
            required: ["ruta", "contenido"],
        },
        ejecutar: archivos.crearArchivo,
    },
    editar_archivo: {
        nivel: 1,
        descripcion: { es: "Reemplaza un texto exacto que aparece una sola vez.", en: "Replaces an exact text occurring once." },
        esquema: {
            type: "object",
            properties: {
                ruta: { type: "string" },
                buscar: { type: "string" },
                reemplazar: { type: "string" },
            },
            required: ["ruta", "buscar", "reemplazar"],
        },
        ejecutar: archivos.editarArchivo,
    },
    reescribir_archivo: {
        nivel: 1,
        descripcion: { es: "Sobrescribe un archivo completo (hace copia previa).", en: "Overwrites a whole file (makes a backup)." },
        esquema: {
            type: "object",
            properties: { ruta: { type: "string" }, contenido: { type: "string" } },
            required: ["ruta", "contenido"],
        },
        ejecutar: archivos.reescribirArchivo,
    },
    mover_archivo: {
        nivel: 1,
        descripcion: { es: "Mueve o renombra un archivo dentro del workspace.", en: "Moves or renames a file inside the workspace." },
        esquema: {
            type: "object",
            properties: { origen: { type: "string" }, destino: { type: "string" } },
            required: ["origen", "destino"],
        },
        ejecutar: archivos.moverArchivo,
    },
    git_rama_crear: {
        nivel: 1,
        descripcion: { es: "Crea una rama de Git para la tarea.", en: "Creates a Git branch for the task." },
        esquema: { type: "object", properties: { nombre: { type: "string" } }, required: ["nombre"] },
        ejecutar: git.crearRama,
    },
    git_commit: {
        nivel: 1,
        descripcion: { es: "Crea un commit en la rama de la tarea.", en: "Creates a commit on the task branch." },
        esquema: { type: "object", properties: { mensaje: { type: "string" } }, required: ["mensaje"] },
        ejecutar: git.commit,
    },
    ejecutar_comando: {
        nivel: 2,
        descripcion: { es: "Ejecuta un comando de la lista blanca.", en: "Runs a whitelisted command." },
        esquema: {
            type: "object",
            properties: {
                ejecutable: { type: "string" },
                args: { type: "array", items: { type: "string" } },
            },
            required: ["ejecutable", "args"],
        },
        ejecutar: comandos.ejecutarComando,
    },
    leer_excel: {
        nivel: 0,
        descripcion: { es: "Lee hojas y rangos de un archivo .xlsx.", en: "Reads sheets and ranges from an .xlsx file." },
        esquema: {
            type: "object",
            properties: {
                ruta: { type: "string" },
                hoja: { type: "string" },
                rango: { type: "string" },
                max_filas: { type: "integer" },
                max_columnas: { type: "integer" },
            },
            required: ["ruta"],
        },
        ejecutar: excel.leerExcel,
    },
    escribir_excel: {
        nivel: 1,
        descripcion: { es: "Escribe celdas en un .xlsx (copia previa).", en: "Writes cells in an .xlsx (backup first)." },
        esquema: {
            type: "object",
            properties: {
                ruta: { type: "string" },
                hoja: { type: "string" },
                celdas: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: { celda: { type: "string" }, valor: {} },
                        required: ["celda", "valor"],
                    },
                },
            },
            required: ["ruta", "celdas"],
        },
        ejecutar: excel.escribirExcel,
    },
    borrar_archivo: {
        nivel: 3,
        descripcion: { es: "Borra un archivo (requiere aprobación).", en: "Deletes a file (approval required)." },
        esquema: { type: "object", properties: { ruta: { type: "string" } }, required: ["ruta"] },
        ejecutar: archivos.borrarArchivo,
    },
    git_merge: {
        nivel: 3,
        descripcion: { es: "Fusiona la rama de la tarea en la base (requiere aprobación).", en: "Merges the task branch into base (approval required)." },
        esquema: {
            type: "object",
            properties: { rama: { type: "string" }, base: { type: "string" } },
            required: ["rama"],
        },
        ejecutar: git.merge,
    },
    preguntar_agente: {
        nivel: 0,
        descripcion: { es: "Consulta a otro agente y devuelve su respuesta.", en: "Asks another agent and returns its answer." },
        esquema: {
            type: "object",
            properties: { agente: { type: "string" }, pregunta: { type: "string" } },
            required: ["agente", "pregunta"],
        },
        ejecutar: agentes.preguntarAgente,
    },
    delegar_tarea: {
        nivel: 0,
        descripcion: { es: "Delega una subtarea a otro agente.", en: "Delegates a subtask to another agent." },
        esquema: {
            type: "object",
            properties: { agente: { type: "string" }, objetivo: { type: "string" } },
            required: ["agente", "objetivo"],
        },
        ejecutar: agentes.delegarTarea,
    },
    pedir_aprobacion: {
        nivel: 0,
        descripcion: { es: "Detiene la tarea y pide aprobación al usuario.", en: "Pauses the task and asks the user for approval." },
        esquema: {
            type: "object",
            properties: { accion: { type: "string" }, detalle: { type: "string" } },
            required: ["accion"],
        },
        ejecutar: control.pedirAprobacion,
    },
    anotar: {
        nivel: 0,
        descripcion: { es: "Guarda una nota de trabajo para la tarea.", en: "Saves a working note for the task." },
        esquema: { type: "object", properties: { nota: { type: "string" } }, required: ["nota"] },
        ejecutar: control.anotar,
    },
    terminar_tarea: {
        nivel: 0,
        descripcion: { es: "Declara la tarea terminada y entrega el informe.", en: "Declares the task finished and delivers the report." },
        esquema: { type: "object", properties: { resumen: { type: "string" } }, required: ["resumen"] },
        ejecutar: control.terminarTarea,
    },

    // ── EQUIPO (etapa 3) ──────────────────────────────────────────
    crear_subagente: {
        nivel: 0,
        descripcion: { es: "Crea un subagente efímero con un subconjunto de tus permisos.", en: "Creates an ephemeral subagent with a subset of your permissions." },
        esquema: {
            type: "object",
            properties: {
                objetivo: { type: "string" }, descripcion: { type: "string" },
                herramientas: { type: "array", items: { type: "string" } },
                modo: { type: "string", enum: ["solo_lectura", "escritura"] },
                nivel: { type: "integer", minimum: 0, maximum: 3 },
                datos_sensibles: { type: "boolean" }, autoborrar: { type: "boolean" },
                max_pasos: { type: "integer" }, max_preguntas: { type: "integer" },
            },
            required: ["objetivo"],
        },
        ejecutar: equipo.crearSubagente,
    },
    proponer_tarea: {
        nivel: 0,
        descripcion: { es: "Propone una tarea al dueño; no la ejecutes vos.", en: "Proposes a task to the owner; do not execute it yourself." },
        esquema: {
            type: "object",
            properties: {
                objetivo: { type: "string" }, titulo: { type: "string" },
                descripcion: { type: "string" }, agente_sugerido: { type: "string" },
            },
            required: ["objetivo"],
        },
        ejecutar: equipo.proponerTarea,
    },
    listar_propuestas: {
        nivel: 0,
        descripcion: { es: "Lista las propuestas pendientes del chat.", en: "Lists pending proposals in the chat." },
        esquema: { type: "object", properties: {} },
        ejecutar: equipo.listarPropuestas,
    },
    decidir_propuesta: {
        nivel: 0,
        descripcion: { es: "Acepta o rechaza una propuesta de la que sos dueño.", en: "Accepts or rejects a proposal you own." },
        esquema: {
            type: "object",
            properties: {
                id: { type: "integer" }, aceptar: { type: "boolean" }, motivo: { type: "string" },
            },
            required: ["id", "aceptar"],
        },
        ejecutar: equipo.decidirPropuesta,
    },
    actualizar_plan: {
        nivel: 0,
        descripcion: { es: "Actualiza el checklist de pasos visible para el usuario.", en: "Updates the visible step checklist." },
        esquema: {
            type: "object",
            properties: {
                pasos: {
                    type: "array",
                    items: {
                        type: "object",
                        properties: { texto: { type: "string" }, estado: { type: "string", enum: ["pendiente", "en_curso", "hecho"] } },
                        required: ["texto"],
                    },
                },
            },
            required: ["pasos"],
        },
        ejecutar: equipo.actualizarPlan,
    },
};

function listarNombres() {
    return Object.keys(HERRAMIENTAS);
}

function get(nombre) {
    return HERRAMIENTAS[nombre] || null;
}

/**
 * Esquema para tool calling (formato OpenAI).
 */
function esquemasParaModelo(nombres, idioma = "es") {
    return nombres.map((nombre) => {
        const h = HERRAMIENTAS[nombre];
        if (!h) return null;
        return {
            type: "function",
            function: {
                name: nombre,
                description: h.descripcion?.[idioma] || h.descripcion?.es || nombre,
                parameters: h.esquema || { type: "object", properties: {} },
            },
        };
    }).filter(Boolean);
}

module.exports = { HERRAMIENTAS, listarNombres, get, esquemasParaModelo };

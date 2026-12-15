// ============================================================
// TAREAS — migración aditiva y siembra idempotente
// ------------------------------------------------------------
// CREATE IF NOT EXISTS + INSERT OR IGNORE. Nunca reescribe ni
// borra espacios, tareas, anotaciones ni preferencias del usuario.
// Los comandos del catálogo son SIMBÓLICOS: ninguno es ejecutable
// por shell y todos se resuelven en `acciones-voz.js`.
// ============================================================
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const SQL = fs.readFileSync(path.join(__dirname, "esquema.sql"), "utf8");

const CONFIG = [
  ["TAREAS_NOTIFICACIONES_ACTIVAS", "1", "bool", "tareas", "cfg.desc.TAREAS_NOTIFICACIONES_ACTIVAS"],
  ["TAREAS_ANTICIPACION_HORAS", "24", "int", "tareas", "cfg.desc.TAREAS_ANTICIPACION_HORAS"],
  ["TAREAS_VENCIMIENTO_INTERVALO_MS", "60000", "int", "tareas", "cfg.desc.TAREAS_VENCIMIENTO_INTERVALO_MS"],
  ["TAREAS_ADJUNTO_MAX_MB", "20", "int", "tareas", "cfg.desc.TAREAS_ADJUNTO_MAX_MB"],
  ["TAREAS_INTEGRACION_RECORDATORIOS", "1", "bool", "tareas", "cfg.desc.TAREAS_INTEGRACION_RECORDATORIOS"],
  ["TAREAS_INTEGRACION_AGENDA", "1", "bool", "tareas", "cfg.desc.TAREAS_INTEGRACION_AGENDA"],
];

const CONFIRMACIONES = {
  tar_resumen: { es: "Este es el resumen de tus tareas.", en: "Here is your task summary." },
  tar_crear_espacio: { es: "Espacio creado.", en: "Space created." },
  tar_consultar_espacios: { es: "Estos son tus espacios.", en: "Here are your spaces." },
  tar_actualizar_espacio: { es: "Espacio actualizado.", en: "Space updated." },
  tar_archivar_espacio: { es: "Espacio archivado; no se borró nada.", en: "Space archived; nothing was deleted." },
  tar_eliminar_espacio: { es: "Espacio eliminado.", en: "Space deleted." },
  tar_crear_tarea: { es: "Tarea creada.", en: "Task created." },
  tar_consultar_tareas: { es: "Estas son tus tareas.", en: "Here are your tasks." },
  tar_actualizar_tarea: { es: "Tarea actualizada.", en: "Task updated." },
  tar_completar_tarea: { es: "Tarea completada.", en: "Task completed." },
  tar_eliminar_tarea: { es: "Tarea eliminada.", en: "Task deleted." },
};

// [nombre, etiqueta ES, comando simbólico, frases ES, frases EN, etiqueta EN]
const ACCIONES = [
  ["tar_resumen", "Resumen de tareas", "tareas:resumen",
    ["cómo van mis tareas", "resumen de tareas", "cuántas tareas tengo pendientes"],
    ["how are my tasks", "task summary", "how many pending tasks do I have"], "Task summary"],
  ["tar_crear_espacio", "Crear un espacio de tareas", "espacio:crear",
    ["crea un espacio de tareas llamado proyecto", "nuevo espacio para mis tareas"],
    ["create a task space called project", "new space for my tasks"], "Create a task space"],
  ["tar_consultar_espacios", "Consultar espacios", "espacio:consultar",
    ["qué espacios de tareas tengo", "muestra mis espacios", "list my spaces"],
    ["what task spaces do I have", "show my spaces"], "List spaces"],
  ["tar_actualizar_espacio", "Editar un espacio", "espacio:actualizar",
    ["cambia el nombre del espacio proyecto", "pone otra fecha límite al espacio"],
    ["rename the project space", "change the space deadline"], "Edit a space"],
  ["tar_archivar_espacio", "Archivar un espacio", "espacio:archivar",
    ["archiva el espacio proyecto", "guarda el espacio sin borrarlo"],
    ["archive the project space", "archive without deleting"], "Archive a space"],
  ["tar_eliminar_espacio", "Eliminar un espacio", "espacio:eliminar",
    ["elimina el espacio proyecto", "borra el espacio de tareas"],
    ["delete the project space", "remove the task space"], "Delete a space"],
  ["tar_crear_tarea", "Crear una tarea", "tarea:crear",
    ["crea una tarea para mañana", "añade una tarea en el espacio proyecto", "tengo que llamar a Ana el viernes"],
    ["create a task for tomorrow", "add a task in the project space"], "Create a task"],
  ["tar_consultar_tareas", "Consultar tareas", "tarea:consultar",
    ["qué tareas tengo pendientes", "muéstrame las tareas del espacio proyecto", "qué tareas vencen esta semana"],
    ["what tasks are pending", "show me the tasks in the project space"], "List tasks"],
  ["tar_actualizar_tarea", "Editar una tarea", "tarea:actualizar",
    ["cambia la prioridad de la tarea informe a urgente", "mueve la tarea al espacio personal"],
    ["set the report task priority to urgent", "move the task to the personal space"], "Edit a task"],
  ["tar_completar_tarea", "Completar una tarea", "tarea:completar",
    ["marca la tarea informe como completada", "ya terminé la tarea de llamar a Ana"],
    ["mark the report task as completed", "I finished the call Ana task"], "Complete a task"],
  ["tar_eliminar_tarea", "Eliminar una tarea", "tarea:eliminar",
    ["elimina la tarea informe", "borra esa tarea"],
    ["delete the report task", "remove that task"], "Delete a task"],
];

/** Operaciones que cambian datos y exigen confirmación explícita. */
const ESCRITURA = new Set(ACCIONES
  .filter(([, , comando]) => comando !== "tareas:resumen" && !comando.endsWith(":consultar"))
  .map(([nombre]) => nombre));

/** Siembre de configuración y catálogo. No crea tablas: apto para el engine. */
function asegurarAccionesTareas(db) {
  if (!db || typeof db.prepare !== "function") {
    return { aplicado: false, motivo: "sin_db", accionesAgregadas: 0 };
  }
  const resultado = { aplicado: true, configAgregadas: 0, accionesAgregadas: 0 };
  try {
    const insertarConfig = db.prepare(`
      INSERT OR IGNORE INTO configuracion
        (clave, valor, tipo, categoria, descripcion) VALUES (?, ?, ?, ?, ?)
    `);
    for (const fila of CONFIG) insertarConfig.run(...fila);
    resultado.configAgregadas = CONFIG.length;
  } catch (error) {
    resultado.errorConfig = error.message;
  }
  try {
    const existeAcciones = db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='acciones'"
    ).get();
    if (existeAcciones) {
      const insertar = db.prepare(`
        INSERT OR IGNORE INTO acciones
          (nombre_accion, nombre_accion_i18n, tipo, categoria, comando,
           frases_ejemplo, frases_ejemplo_i18n, confirmacion_voz,
           confirmacion_voz_i18n, activa)
        VALUES (?, ?, 'especial', 'tareas', ?, ?, ?, ?, ?, 1)
      `);
      const motorCatalogo = require(path.join(__dirname, "..", "..", "database", "catalogo", "motor"));
      for (const [nombre, etiqueta, comando, frasesEs, frasesEn, etiquetaEn] of ACCIONES) {
        const completo = motorCatalogo.getAccionCompleta(nombre);
        // La etiqueta visible es la del dominio, no el identificador técnico
        // `tar_*`: es lo que se muestra al usuario en el panel de acciones.
        const nombres = { es: etiqueta, en: etiquetaEn || etiqueta };
        const frases = completo?.frases_i18n || { es: frasesEs, en: frasesEn };
        const confirmacion = completo?.confirm_i18n || CONFIRMACIONES[nombre] || { es: "Listo.", en: "Done." };
        const info = insertar.run(
          nombre, JSON.stringify(nombres), comando,
          JSON.stringify(frases.es || frasesEs), JSON.stringify(frases),
          confirmacion.es || confirmacion, JSON.stringify(confirmacion),
        );
        resultado.accionesAgregadas += info.changes || 0;
      }
    }
  } catch (error) {
    resultado.errorAcciones = error.message;
  }
  return resultado;
}

function asegurarEsquemaTareas(db) {
  if (!db || typeof db.exec !== "function") return { aplicado: false, motivo: "sin_db" };
  // Con el proxy de db.js, `exec` existe aunque la base no esté abierta y
  // lanza DB_NO_DISPONIBLE. El setup arranca sin BD: no debe caerse aquí.
  if (typeof db.dbExiste === "function" && !db.dbExiste()) {
    return { aplicado: false, motivo: "sin_db" };
  }
  const antes = new Set(db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'tareas_%'"
  ).all().map((f) => f.name));

  db.exec(SQL);
  const siembra = asegurarAccionesTareas(db);

  const resultado = {
    aplicado: true, tablasCreadas: [],
    configAgregadas: siembra.configAgregadas || 0,
    accionesAgregadas: siembra.accionesAgregadas || 0,
    errorConfig: siembra.errorConfig,
    errorAcciones: siembra.errorAcciones,
  };
  const despues = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'tareas_%'"
  ).all().map((f) => f.name);
  resultado.tablasCreadas = despues.filter((nombre) => !antes.has(nombre));
  return resultado;
}

module.exports = {
  asegurarEsquemaTareas, asegurarAccionesTareas, SQL, CONFIG,
  ACCIONES, CONFIRMACIONES, ESCRITURA,
};

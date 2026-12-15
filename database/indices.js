// ============================================================
// ÍNDICES TARDÍOS
// ------------------------------------------------------------
// Algunos índices usan columnas que no existían en las primeras
// versiones del esquema (chats.espacio_id, agentes.padre_agente_id,
// rutina_ejecuciones.iniciado_en...). Por eso no pueden vivir en
// schema.sql: en una base antigua el CREATE INDEX fallaría antes de
// que las migraciones añadieran la columna.
//
// Este módulo centraliza la lista para que init.js y seed.js usen el
// mismo pipeline: init.js lo aplica al crear una base nueva y seed.js
// después de todas las migraciones. Todas las sentencias son
// idempotentes (IF NOT EXISTS).
// ============================================================
"use strict";

const INDICES_TARDIOS = [
    // Agentes.
    "CREATE INDEX IF NOT EXISTS idx_agentes_tareas_chat ON agentes_tareas(chat_id)",
    "CREATE INDEX IF NOT EXISTS idx_agentes_tareas_estado ON agentes_tareas(estado)",
    "CREATE INDEX IF NOT EXISTS idx_agentes_tareas_padre ON agentes_tareas(tarea_padre_id)",
    "CREATE INDEX IF NOT EXISTS idx_agentes_pasos_tarea ON agentes_pasos(tarea_id, numero)",
    "CREATE INDEX IF NOT EXISTS idx_agentes_cambios_tarea ON agentes_cambios(tarea_id)",
    "CREATE INDEX IF NOT EXISTS idx_agentes_aprobaciones_tarea ON agentes_aprobaciones(tarea_id, estado)",
    "CREATE INDEX IF NOT EXISTS idx_agentes_herramientas_agente ON agentes_herramientas(agente_id)",
    "CREATE INDEX IF NOT EXISTS idx_agentes_subagentes_padre ON agentes(padre_agente_id)",

    // Chat y documentación.
    "CREATE INDEX IF NOT EXISTS idx_chats_espacio ON chats(espacio_id)",
    "CREATE INDEX IF NOT EXISTS idx_workspaces_defecto ON workspaces(es_defecto)",
    "CREATE INDEX IF NOT EXISTS idx_docs_chunks_doc ON docs_chunks(doc_id, indice)",

    // Organización esencial.
    "CREATE INDEX IF NOT EXISTS idx_notas_actualizado ON notas(actualizado_en DESC)",
    "CREATE INDEX IF NOT EXISTS idx_notas_fijada ON notas(fijada DESC, actualizado_en DESC)",
    "CREATE INDEX IF NOT EXISTS idx_recordatorios_estado_fecha ON recordatorios(estado, fecha_epoch_ms)",
    "CREATE INDEX IF NOT EXISTS idx_recordatorios_nota ON recordatorios(nota_id)",
    "CREATE INDEX IF NOT EXISTS idx_entregas_estado ON recordatorios_entregas(estado, ocurrencia_epoch_ms)",
    "CREATE INDEX IF NOT EXISTS idx_notificaciones_leida_fecha ON notificaciones(leida, creado_en DESC)",
    "CREATE INDEX IF NOT EXISTS idx_notificaciones_tipo_fecha ON notificaciones(tipo, creado_en DESC)",
    "CREATE INDEX IF NOT EXISTS idx_notificaciones_dedup ON notificaciones(clave_dedup)",

    // Inteligencia / memoria.
    "CREATE INDEX IF NOT EXISTS idx_memoria_activo_actualizado ON memoria(activo, actualizado_en DESC)",
    "CREATE INDEX IF NOT EXISTS idx_contactos_nombre ON contactos(nombre COLLATE NOCASE)",
    "CREATE INDEX IF NOT EXISTS idx_historial_canal_fecha ON historial_turnos(canal, fecha_epoch_ms DESC)",

    // Automatizaciones.
    "CREATE INDEX IF NOT EXISTS idx_rutinas_activa ON rutinas(activa, id)",
    "CREATE INDEX IF NOT EXISTS idx_rutina_disparadores_activo ON rutina_disparadores(activo, tipo)",
    "CREATE INDEX IF NOT EXISTS idx_rutina_ejecuciones_estado ON rutina_ejecuciones(estado, ocurrencia_epoch_ms)",
    "CREATE INDEX IF NOT EXISTS idx_rutina_acciones_rutina ON rutina_acciones(rutina_id, orden)",
    "CREATE INDEX IF NOT EXISTS idx_rutina_ejecucion_acciones_ejec ON rutina_ejecucion_acciones(ejecucion_id, orden)",

    // Búsquedas exactas frecuentes. LIKE '%x%' no usa índices B-tree,
    // así que estas consultas concretas sí se benefician de uno.
    "CREATE INDEX IF NOT EXISTS idx_acciones_canonico ON acciones(nombre_accion, activa)",
    "CREATE INDEX IF NOT EXISTS idx_plugins_config_lookup ON plugins_config(plugin_id, clave)",
    "CREATE INDEX IF NOT EXISTS idx_memoria_clave_activo ON memoria(clave, activo)",
];

/**
 * Aplica todos los índices tardíos. Devuelve `sin_bd` cuando el proxy
 * de database/db.js está activo sin base, igual que asegurarEsquema.
 */
function aplicarIndicesTardios(db) {
    if (!db || (typeof db.dbExiste === "function" && !db.dbExiste())) {
        return { aplicado: false, motivo: "sin_bd", total: 0 };
    }
    for (const sql of INDICES_TARDIOS) db.exec(sql + ";");
    return { aplicado: true, total: INDICES_TARDIOS.length };
}

module.exports = { INDICES_TARDIOS, aplicarIndicesTardios };

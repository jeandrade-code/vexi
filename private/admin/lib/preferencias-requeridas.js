// ============================================================
// Preferencias que deben existir aunque la BD se cree después de
// arrancar el panel (el wizard puede crearla en caliente).
// Se llaman al iniciar el servidor Y en cada ruta de configuración:
// así un panel que ya estaba abierto no oculta el selector.
// ============================================================
"use strict";

const REQUERIDAS = [
    ["MICROFONO", "default", "string", "audio", "Micrófono usado por vexi.py"],
    ["ONBOARDING_MODE", "normal", "string", "general", "Tipo de recorrido guiado (normal/avanzado)"],
    // Inicio con Windows. Debe existir en BDs creadas antes de esta opción
    // para que el selector de Preferencias aparezca sin reinstalar.
    ["DESKTOP_START_MODE", "no", "string", "desktop", "cfg.desc.DESKTOP_START_MODE"],
    // Bandeja y recordatorios: existían como fallback en el motor pero no
    // aparecían en Avanzado hasta que se creaba una BD nueva.
    ["BANDEJA_RECORDATORIO_HORAS", "24", "int", "organizacion", "cfg.desc.BANDEJA_RECORDATORIO_HORAS"],
    ["RECORDATORIO_REINTENTOS_MAX", "3", "int", "organizacion", "cfg.desc.RECORDATORIO_REINTENTOS_MAX"],
    ["RECORDATORIO_REINTENTO_MS", "60000", "int", "organizacion", "cfg.desc.RECORDATORIO_REINTENTO_MS"],
    // Tareas: sin estas filas el panel creado en caliente ocultaría los avisos
    // y los límites de adjuntos hasta la siguiente ejecución del wizard.
    ["TAREAS_NOTIFICACIONES_ACTIVAS", "1", "bool", "tareas", "cfg.desc.TAREAS_NOTIFICACIONES_ACTIVAS"],
    ["TAREAS_ANTICIPACION_HORAS", "24", "int", "tareas", "cfg.desc.TAREAS_ANTICIPACION_HORAS"],
    ["TAREAS_VENCIMIENTO_INTERVALO_MS", "60000", "int", "tareas", "cfg.desc.TAREAS_VENCIMIENTO_INTERVALO_MS"],
    ["TAREAS_ADJUNTO_MAX_MB", "20", "int", "tareas", "cfg.desc.TAREAS_ADJUNTO_MAX_MB"],
    ["TAREAS_INTEGRACION_RECORDATORIOS", "1", "bool", "tareas", "cfg.desc.TAREAS_INTEGRACION_RECORDATORIOS"],
    ["TAREAS_INTEGRACION_AGENDA", "1", "bool", "tareas", "cfg.desc.TAREAS_INTEGRACION_AGENDA"],
];

function asegurarPreferenciasRequeridas(db) {
    if (typeof db?.prepare !== "function") return 0;
    if (typeof db.dbExiste === "function" && !db.dbExiste()) return 0;
    let insertadas = 0;
    try {
        const insertar = db.prepare(`INSERT OR IGNORE INTO configuracion
            (clave, valor, tipo, categoria, descripcion) VALUES (?, ?, ?, ?, ?)`);
        for (const fila of REQUERIDAS) {
            const resultado = insertar.run(...fila);
            insertadas += Number(resultado?.changes || 0);
        }
    } catch (e) {
        console.warn("[setup] No se pudieron migrar preferencias:", e.message);
    }
    return insertadas;
}

module.exports = { REQUERIDAS, asegurarPreferenciasRequeridas };

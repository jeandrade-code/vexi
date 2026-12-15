// ============================================================
// Preferencias que deben existir aunque la BD se cree después de
// arrancar el panel (el wizard puede crearla en caliente).
// Se llaman al iniciar el servidor Y en cada ruta de configuración:
// así un panel que ya estaba abierto no oculta el selector.
// ============================================================
"use strict";

const defaults = require("../../../config-defaults");
const { updates } = defaults;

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
    // Agentes: timeouts del health y del proxy. Se crean en BDs anteriores
    // para que aparezcan en Avanzado sin reinstalar.
    ["AGENTES_HEALTH_TIMEOUT_MS", "1200", "int", "agentes", "cfg.desc.AGENTES_HEALTH_TIMEOUT_MS"],
    ["AGENTES_PROXY_TIMEOUT_MS", "30000", "int", "agentes", "cfg.desc.AGENTES_PROXY_TIMEOUT_MS"],
    // Tareas: sin estas filas el panel creado en caliente ocultaría los avisos
    // y los límites de adjuntos hasta la siguiente ejecución del wizard.
    ["TAREAS_NOTIFICACIONES_ACTIVAS", "1", "bool", "tareas", "cfg.desc.TAREAS_NOTIFICACIONES_ACTIVAS"],
    ["TAREAS_ANTICIPACION_HORAS", "24", "int", "tareas", "cfg.desc.TAREAS_ANTICIPACION_HORAS"],
    ["TAREAS_VENCIMIENTO_INTERVALO_MS", "60000", "int", "tareas", "cfg.desc.TAREAS_VENCIMIENTO_INTERVALO_MS"],
    ["TAREAS_ADJUNTO_MAX_MB", "20", "int", "tareas", "cfg.desc.TAREAS_ADJUNTO_MAX_MB"],
    ["TAREAS_INTEGRACION_RECORDATORIOS", "1", "bool", "tareas", "cfg.desc.TAREAS_INTEGRACION_RECORDATORIOS"],
    ["TAREAS_INTEGRACION_AGENDA", "1", "bool", "tareas", "cfg.desc.TAREAS_INTEGRACION_AGENDA"],
    // Ollama: la URL base y el modelo fonético también se editan desde el
    // panel. Sin estas filas, una BD anterior seguía usando los defaults del
    // código y el cambio de endpoint exigía tocar archivos.
    ["OLLAMA_URL", defaults.urls.OLLAMA_BASE_URL, "string", "puertos", "cfg.desc.OLLAMA_URL"],
    ["OLLAMA_MODELO", defaults.models.OLLAMA_MODELO, "string", "vexIA", "cfg.desc.OLLAMA_MODELO"],
    ["OLLAMA_KEEP_ALIVE", "-1", "string", "vexIA", "cfg.desc.OLLAMA_KEEP_ALIVE"],
    // Buscador de actualizaciones: la release oficial queda configurada de
    // fábrica para que el panel no pida escribir el repositorio a mano.
    ["VEXI_UPDATES_REPOSITORY", updates.REPOSITORIO, "string", "general", "cfg.desc.VEXI_UPDATES_REPOSITORY"],
];

function asegurarPreferenciasRequeridas(db) {
    if (typeof db?.prepare !== "function") return 0;
    if (typeof db.dbExiste === "function" && !db.dbExiste()) return 0;
    let insertadas = 0;
    try {
        const insertar = db.prepare(`INSERT OR IGNORE INTO configuracion
            (clave, valor, tipo, categoria, descripcion) VALUES (?, ?, ?, ?, ?)`);

        // `configuracion_defecto` es la fuente de "Restablecer configuración".
        // Si una clave requerida no está ahí, el restablecimiento la ignora y
        // la BD conserva el valor actual para siempre. Se actualiza con el
        // default vigente del código (no con el valor que tenga el usuario).
        const tieneDefectos = Boolean(db.prepare(`
            SELECT 1 AS existe FROM sqlite_master
            WHERE type = 'table' AND name = 'configuracion_defecto'
        `).get());
        const guardarDefecto = tieneDefectos
            ? db.prepare(`INSERT INTO configuracion_defecto
                (clave, valor, tipo, categoria, descripcion) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(clave) DO UPDATE SET
                    valor = excluded.valor,
                    tipo = excluded.tipo,
                    categoria = excluded.categoria,
                    descripcion = excluded.descripcion`)
            : null;

        for (const fila of REQUERIDAS) {
            const resultado = insertar.run(...fila);
            insertadas += Number(resultado?.changes || 0);
            if (guardarDefecto) guardarDefecto.run(...fila);
        }
        // BDs creadas antes de esta opción guardaron el repositorio vacío
        // ("Sin configurar"). Se rellena solo si sigue vacío: nunca se pisa
        // un repositorio propio ni el apagado explícito ("off").
        db.prepare(`UPDATE configuracion SET valor = ?
            WHERE clave = ? AND (valor IS NULL OR TRIM(valor) = '')`)
            .run(updates.REPOSITORIO, "VEXI_UPDATES_REPOSITORY");
    } catch (e) {
        console.warn("[setup] No se pudieron migrar preferencias:", e.message);
    }
    return insertadas;
}

module.exports = { REQUERIDAS, asegurarPreferenciasRequeridas };

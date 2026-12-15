const { urlLocal } = require("../../../rutas");
const defaults = require("../../../config-defaults");
const { esHostLocal } = require("./request-security");

/**
 * Configuración compartida del panel admin.
 *
 * Prioridad: process.env.[X] → DB → default.
 * Esto permite correr tests con puertos alternativos sin tocar la DB.
 */

function crearConfig(db) {
    function getConfig(clave, porDefecto) {
        let fila;
        try {
            fila = db.prepare("SELECT valor, tipo FROM configuracion WHERE clave = ?").get(clave);
        } catch (error) {
            // El panel arranca sin BD para mostrar el wizard. Sin conexión se
            // usan los defaults; un fallo distinto sí debe propagarse.
            if (error?.code === "DB_NO_DISPONIBLE") return porDefecto;
            throw error;
        }
        if (!fila) return porDefecto;
        if (fila.tipo === "int") return parseInt(fila.valor, 10);
        if (fila.tipo === "float") return parseFloat(fila.valor);
        if (fila.tipo === "bool") return ["1", "true"].includes(fila.valor.toLowerCase());
        return fila.valor;
    }

    // El panel no tiene login ni token de sesión: se queda siempre en
    // loopback. Si VEXI_ADMIN_HOST apunta a otra interfaz, se ignora y se
    // avisa; para acceso remoto hace falta un proxy con autenticación.
    const HOST = (() => {
        const solicitado = String(process.env.VEXI_ADMIN_HOST || "").trim();
        if (!solicitado || esHostLocal(solicitado)) return solicitado || "127.0.0.1";
        console.warn(
            `[admin] VEXI_ADMIN_HOST="${solicitado}" no es loopback. ` +
            "El panel no tiene autenticación: se usará 127.0.0.1. " +
            "Para acceso remoto, poné un proxy con autenticación delante."
        );
        return "127.0.0.1";
    })();

    // Los puertos se resuelven una vez para que las URLs por defecto usen el
    // valor de la BD (no sólo el de config-defaults). Así cambiar CHAT_PORT o
    // VOZ_PORT en el panel no deja el proxy apuntando al puerto viejo tras
    // reiniciar. Una fila explícita X_URL o una variable de entorno siguen
    // teniendo prioridad.
    const CHAT_PORT = Number(process.env.CHAT_PORT) || getConfig("CHAT_PORT", defaults.ports.CHAT_PORT);
    const VOZ_PORT = getConfig("VOZ_PORT", defaults.ports.VOZ_PORT);
    const HELPER_PORT = getConfig("HELPER_PORT", defaults.ports.HELPER_PORT);

    return {
        getConfig,
        HOST,
        PORT: Number(process.env.ADMIN_PORT) || getConfig("ADMIN_PORT", defaults.ports.ADMIN_PORT),
        VEXI_AI_URL: process.env.VEXI_AI_URL || getConfig("VEXI_AI_URL", defaults.urls.VEXI_AI_URL),
        VEXI_AI_PORT: Number(process.env.VEXI_AI_PORT) || getConfig("VEXI_AI_PORT", defaults.ports.VEXI_AI_PORT),
        CEREBRO_URL_BASE: (process.env.CEREBRO_URL || getConfig("CEREBRO_URL", defaults.urls.CEREBRO_URL)).replace(/\/orden$/, ""),
        CEREBRO_PORT: Number(process.env.CEREBRO_PORT) || getConfig("CEREBRO_PORT", defaults.ports.CEREBRO_PORT),
        CHAT_PORT,
        CHAT_URL: process.env.VEXI_CHAT_URL || getConfig("CHAT_URL", urlLocal(CHAT_PORT)),
        VOZ_PORT,
        VOZ_URL: process.env.VEXI_VOZ_URL || getConfig("VOZ_URL", urlLocal(VOZ_PORT)),
        HELPER_PORT,
        HELPER_URL: process.env.VEXI_HELPER_URL || getConfig("HELPER_URL", urlLocal(HELPER_PORT)),
        WINDOWS_CHAT_PORT: getConfig("WINDOWS_CHAT_PORT", defaults.ports.WINDOWS_CHAT_PORT),

    };
}

module.exports = { crearConfig };
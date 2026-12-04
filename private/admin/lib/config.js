const { urlLocal } = require("../../../rutas");
const defaults = require("../../../config-defaults");

/**
 * Configuración compartida del panel admin.
 *
 * Prioridad: process.env.[X] → DB → default.
 * Esto permite correr tests con puertos alternativos sin tocar la DB.
 */

function crearConfig(db) {
    function getConfig(clave, porDefecto) {
        const fila = db.prepare("SELECT valor, tipo FROM configuracion WHERE clave = ?").get(clave);
        if (!fila) return porDefecto;
        if (fila.tipo === "int") return parseInt(fila.valor, 10);
        if (fila.tipo === "float") return parseFloat(fila.valor);
        if (fila.tipo === "bool") return ["1", "true"].includes(fila.valor.toLowerCase());
        return fila.valor;
    }

    return {
        getConfig,
        // El panel no tiene login ni token: queda siempre en loopback.
        // VEXI_HOST se reserva para el motor (que sí exige token cuando
        // escucha fuera de loopback). Para un caso excepcional, usar
        // VEXI_ADMIN_HOST de forma explícita.
        HOST: process.env.VEXI_ADMIN_HOST || "127.0.0.1",
        PORT: Number(process.env.ADMIN_PORT) || getConfig("ADMIN_PORT", defaults.ports.ADMIN_PORT),
        VEXI_AI_URL: process.env.VEXI_AI_URL || getConfig("VEXI_AI_URL", defaults.urls.VEXI_AI_URL),
        VEXI_AI_PORT: Number(process.env.VEXI_AI_PORT) || getConfig("VEXI_AI_PORT", defaults.ports.VEXI_AI_PORT),
        CEREBRO_URL_BASE: (process.env.CEREBRO_URL || getConfig("CEREBRO_URL", defaults.urls.CEREBRO_URL)).replace(/\/orden$/, ""),
        CEREBRO_PORT: Number(process.env.CEREBRO_PORT) || getConfig("CEREBRO_PORT", defaults.ports.CEREBRO_PORT),
        CHAT_PORT: Number(process.env.CHAT_PORT) || getConfig("CHAT_PORT", defaults.ports.CHAT_PORT),
        CHAT_URL: process.env.VEXI_CHAT_URL || getConfig("CHAT_URL", defaults.urls.CHAT_URL),
        VOZ_PORT: getConfig("VOZ_PORT", defaults.ports.VOZ_PORT),
        VOZ_URL: process.env.VEXI_VOZ_URL || getConfig("VOZ_URL", defaults.urls.VOZ_URL),
        HELPER_PORT: getConfig("HELPER_PORT", defaults.ports.HELPER_PORT),
        HELPER_URL: process.env.VEXI_HELPER_URL || getConfig("HELPER_URL", defaults.urls.HELPER_URL),
        WINDOWS_CHAT_PORT: getConfig("WINDOWS_CHAT_PORT", defaults.ports.WINDOWS_CHAT_PORT),

    };
}

module.exports = { crearConfig };
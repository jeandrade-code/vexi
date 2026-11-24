// ============================================================
// i18n compartido para servicios Node (logs y errores de API).
//
// Usa el MISMO motor que apps/chat/server.js y los MISMOS
// diccionarios es/en que el panel. El idioma se lee de la BD
// (configuracion.IDIOMA) en cada llamada, así que cambiar el
// idioma desde el panel surte efecto sin reiniciar el servicio.
//
//   const { t } = require("./i18n-servicio");
//   console.error(t("backend.log.indexando", { ruta }));
// ============================================================

const path = require("node:path");

let db = null;
let i18n = null;
try {
    db = require(path.join(__dirname, "db"));
    i18n = require(path.join(__dirname, "i18n-backend"));
} catch { /* entorno sin BD: se usa fallback */ }

function idiomaActivo() {
    try {
        const fila = db?.prepare(
            "SELECT valor FROM configuracion WHERE clave = 'IDIOMA'"
        ).get();
        return fila?.valor === "en" ? "en" : "es";
    } catch { return "es"; }
}

function t(clave, params = {}, lang) {
    const codigo = lang || idiomaActivo();
    if (!i18n) return clave;
    return i18n.t(clave, params, codigo);
}

module.exports = { t, idiomaActivo };

// ============================================================
// Motor i18n para el BACKEND Node.
//
// Lee los MISMOS archivos `lang/*.js` que el frontend (browser).
// Esos archivos son scripts que definen:
//
//   window.LOCALES = window.LOCALES || {};
//   window.LOCALES.es = { "nav.inicio": "Inicio", ... };
//
// En Node no existe `window`, así que usamos `vm.runInNewContext`
// con un sandbox `{window: {}}`. Después extraemos
// `sandbox.window.LOCALES` y lo guardamos.
//
// Los diccionarios se cargan LA PRIMERA VEZ que se llama `t()`
// y se cachean en memoria. Para forzar una recarga (ej: si
// alguien editó un lang/*.js), llamar `invalidar()`.
//
// Uso:
//
//   const i18n = require("./i18n-backend");
//   i18n.t("chat.error.msg_vacio", {}, "en");
//   // → "Message is empty"
//
//   i18n.t("chat.system.fallback", { prov: "Groq", avisos: "timeout" }, "es");
//   // → "Fallback → respondió Groq. timeout"
// ============================================================

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// La carpeta lang/ vive en private/admin/public/lang/, relativa a database/.
const LANG_DIR = path.join(__dirname, "..", "private", "admin", "public", "lang");

let _locales = null;          // { es: {...}, en: {...} }
let _idiomasCargados = [];    // ["es", "en"]

function _cargarTodos() {
    if (_locales) return;
    _locales = {};
    _idiomasCargados = [];

    if (!fs.existsSync(LANG_DIR)) {
        console.warn(`[i18n-backend] no existe ${LANG_DIR}. Los mensajes no se traducirán.`);
        return;
    }

    for (const archivo of fs.readdirSync(LANG_DIR)) {
        const m = archivo.match(/^([a-z]{2,5})\.js$/);
        if (!m) continue;

        try {
            const code = fs.readFileSync(path.join(LANG_DIR, archivo), "utf8");
            const sandbox = { window: {} };
            vm.runInNewContext(code, sandbox, { filename: archivo });

            const loc = sandbox.window.LOCALES;
            if (loc && typeof loc === "object") {
                for (const [code2, dict] of Object.entries(loc)) {
                    if (dict && typeof dict === "object") {
                        _locales[code2] = dict;
                        _idiomasCargados.push(code2);
                    }
                }
            }
        } catch (e) {
            console.error(`[i18n-backend] error cargando ${archivo}: ${e.message}`);
        }
    }

    if (_idiomasCargados.length) {
        console.log(`[i18n-backend] idiomas cargados: ${_idiomasCargados.join(", ")}`);
    } else {
        console.warn("[i18n-backend] no se cargó ningún idioma. Los mensajes no se traducirán.");
    }
}

// Traduce `clave` al `lang` pedido con fallback a es, luego a la clave cruda.
// `params` interpola {key} → value.
function t(clave, params = {}, lang = "es") {
    _cargarTodos();

    let text = _locales?.[lang]?.[clave]
            || _locales?.es?.[clave]
            || clave;

    if (params && typeof params === "object") {
        for (const [k, v] of Object.entries(params)) {
            text = text.split(`{${k}}`).join(String(v ?? ""));
        }
    }
    return text;
}

function invalidar() {
    _locales = null;
    _idiomasCargados = [];
}

function idiomasDisponibles() {
    _cargarTodos();
    return [..._idiomasCargados];
}

module.exports = { t, invalidar, idiomasDisponibles };
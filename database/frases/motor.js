/**
 * Motor de frases de contexto visual. Mismo patrón que prompts/motor.js.
 */
const fs = require("node:fs");
const path = require("node:path");

let _locales = null;

function _cargarTodos() {
    if (_locales) return;
    _locales = {};
    for (const archivo of fs.readdirSync(__dirname)) {
        const m = archivo.match(/^([a-z]{2,5})\.js$/);
        if (!m) continue;
        if (m[1] === "motor") continue;
        try {
            _locales[m[1]] = require(path.join(__dirname, archivo));
        } catch (e) {
            console.error(`[frases] Error cargando ${archivo}:`, e.message);
        }
    }
}

function idiomasSoportados() {
    _cargarTodos();
    return Object.keys(_locales);
}

function idiomasDisponibles(clave) {
    _cargarTodos();
    return Object.keys(_locales).filter(lang => {
        const v = _locales[lang]?.[clave];
        return typeof v === "string" && v.trim().length > 0;
    });
}

function getDefault(clave, idioma = "es") {
    _cargarTodos();
    if (_locales[idioma] && typeof _locales[idioma][clave] === "string") {
        return _locales[idioma][clave];
    }
    if (_locales.es && typeof _locales.es[clave] === "string") {
        return _locales.es[clave];
    }
    return null;
}

function listarClaves() {
    _cargarTodos();
    return Object.keys(_locales.es || {});
}

module.exports = {
    getDefault,
    idiomasSoportados,
    idiomasDisponibles,
    listarClaves,
};
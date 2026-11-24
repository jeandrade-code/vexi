/**
 * Motor de prompts LLM. Paralelo a i18n.js.
 *
 * Carga automáticamente todos los archivos <idioma>.js de esta carpeta.
 * Un prompt está disponible en un idioma si esa clave existe en el
 * archivo de ese idioma. Si falta, cae a "es".
 */
const fs = require("node:fs");
const path = require("node:path");
const META = require("./meta");

let _locales = null;

function _cargarTodos() {
    if (_locales) return;
    _locales = {};
    const dir = __dirname;
    for (const archivo of fs.readdirSync(dir)) {
        const m = archivo.match(/^([a-z]{2,5})\.js$/);
        if (!m) continue;
        if (m[1] === "motor" || m[1] === "meta") continue;
        try {
            _locales[m[1]] = require(path.join(dir, archivo));
        } catch (e) {
            console.error(`[prompts] Error cargando ${archivo}:`, e.message);
        }
    }
}

function idiomasDisponibles(nombre) {
    _cargarTodos();
    return Object.keys(_locales).filter(lang => {
        const v = _locales[lang]?.[nombre];
        return typeof v === "string" && v.trim().length > 0;
    });
}

function idiomasSoportados() {
    _cargarTodos();
    return Object.keys(_locales);
}

function getDefault(nombre, idioma = "es") {
    _cargarTodos();
    // 1. Idioma pedido
    if (_locales[idioma] && typeof _locales[idioma][nombre] === "string") {
        return _locales[idioma][nombre];
    }
    // 2. Fallback a español
    if (_locales.es && typeof _locales.es[nombre] === "string") {
        return _locales.es[nombre];
    }
    return null;
}

function getMeta(nombre) {
    return META[nombre] || { categoria: "general", placeholders: [] };
}

function listarTodos() {
    _cargarTodos();
    const nombres = new Set();
    for (const lang of Object.keys(_locales)) {
        for (const nombre of Object.keys(_locales[lang])) {
            nombres.add(nombre);
        }
    }
    return Array.from(nombres).sort().map(nombre => ({
        nombre,
        categoria: getMeta(nombre).categoria,
        placeholders: getMeta(nombre).placeholders,
        idiomas: idiomasDisponibles(nombre),
    }));
}

module.exports = {
    getDefault,
    getMeta,
    listarTodos,
    idiomasDisponibles,
    idiomasSoportados,
};
/**
 * Motor de plantillas y prompts de agentes.
 * Sigue el patrón de database/prompts/motor.js y catalogo/motor.js.
 */
const fs = require("node:fs");
const path = require("node:path");

const IDIOMAS = ["es", "en"];
let _prompts = null;

function _cargar() {
    if (_prompts) return;
    _prompts = {};
    for (const idioma of IDIOMAS) {
        const archivo = path.join(__dirname, `${idioma}.js`);
        try {
            _prompts[idioma] = require(archivo);
        } catch (e) {
            console.warn(`[agentes/motor] No se pudo cargar ${archivo}:`, e.message);
            _prompts[idioma] = {};
        }
    }
}

function idiomasSoportados() {
    return [...IDIOMAS];
}

function idiomasDisponibles(id) {
    _cargar();
    return IDIOMAS.filter((idioma) => {
        const p = _prompts[idioma]?.[id];
        return p && String(p.prompt || "").trim();
    });
}

function getPlantilla(id) {
    const plantillas = require("./plantillas");
    return plantillas.find((p) => p.id === id) || null;
}

function listarPlantillas() {
    return require("./plantillas").map((p) => ({ ...p }));
}

function getDefault(id, idioma = "es") {
    _cargar();
    const p = _prompts[idioma]?.[id] || _prompts.es?.[id];
    return p?.prompt || null;
}

function getMeta(id) {
    _cargar();
    const p = _prompts.es?.[id] || {};
    return {
        nombre: p.nombre || id,
        descripcion: p.descripcion || "",
        idiomas: IDIOMAS.filter((i) => _prompts[i]?.[id]),
    };
}

module.exports = {
    idiomasSoportados,
    idiomasDisponibles,
    getPlantilla,
    listarPlantillas,
    getDefault,
    getMeta,
};

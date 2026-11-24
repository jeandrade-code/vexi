/**
 * Motor del catálogo de acciones. Paralelo a prompts/motor.js.
 *
 * El nombre_accion CANÓNICO es el de español (abrir_word, cerrar_notas).
 * Cada idioma puede declarar un alias en `nombre_accion` que es el que
 * ve el clasificador y devuelve el modelo cuando ese idioma está activo.
 *
 * Ejemplo:
 *   acciones-es.js: abrir_word: { tipo, categoria, comando, frases, confirm }
 *   acciones-en.js: abrir_word: { nombre_accion: "open_word", frases, confirm }
 *
 * Los campos técnicos (tipo, categoria, comando) viven SOLO en es.
 * El resto (nombre_accion, frases, confirm) puede variar por idioma.
 */
const fs = require("node:fs");
const path = require("node:path");

let _catalogos = null;

function _cargarTodos() {
    if (_catalogos) return;
    _catalogos = {};
    const dir = __dirname;
    for (const archivo of fs.readdirSync(dir)) {
        const m = archivo.match(/^acciones-([a-z]{2,5})\.js$/);
        if (!m) continue;
        try {
            _catalogos[m[1]] = require(path.join(dir, archivo));
        } catch (e) {
            console.error(`[catalogo] Error cargando ${archivo}:`, e.message);
        }
    }
}

function idiomasSoportados() {
    _cargarTodos();
    return Object.keys(_catalogos);
}

/**
 * Devuelve la ficha completa de una acción (todos los idiomas en JSON).
 * Si `nombre` es un alias (ej: "open_word"), se resuelve primero.
 *
 * Retorna:
 *   {
 *     nombre_accion:       "abrir_word",
 *     nombre_accion_i18n:  { es: "abrir_word", en: "open_word" },
 *     tipo:                "abrir",
 *     categoria:           "Word",
 *     comando:             "start winword",
 *     frases_i18n:         { es: [...], en: [...] },
 *     confirm_i18n:        { es: "...", en: "..." },
 *   }
 */
function getAccionCompleta(nombre) {
    _cargarTodos();
    const canonico = getCanonicoPorAlias(nombre);
    if (!canonico) return null;

    const base = _catalogos.es?.[canonico];
    if (!base) return null;

    const nombre_accion_i18n = {};
    const frases_i18n = {};
    const confirm_i18n = {};

    for (const lang of Object.keys(_catalogos)) {
        const trad = _catalogos[lang][canonico] || {};

        // Nombre: si el idioma declara nombre_accion, usarlo; si no, el canónico
        nombre_accion_i18n[lang] = (typeof trad.nombre_accion === "string" && trad.nombre_accion.trim())
            ? trad.nombre_accion.trim()
            : canonico;

        // Frases: si el idioma declara frases, usarlas; si no, las de es
        frases_i18n[lang] = Array.isArray(trad.frases) && trad.frases.length
            ? trad.frases
            : (base.frases || []);

        // Confirm: si el idioma declara confirm, usarla; si no, la de es
        confirm_i18n[lang] = (typeof trad.confirm === "string" && trad.confirm.trim())
            ? trad.confirm
            : (base.confirm || "Listo.");
    }

    return {
        nombre_accion: canonico,
        nombre_accion_i18n,
        tipo: base.tipo,
        categoria: base.categoria,
        comando: base.comando,
        frases_i18n,
        confirm_i18n,
    };
}

/**
 * Devuelve la ficha de una acción en un idioma concreto.
 * Si el alias no existe, cae a es.
 */
function getAccion(nombre, idioma = "es") {
    const completa = getAccionCompleta(nombre);
    if (!completa) return null;
    const lang = completa.frases_i18n[idioma] ? idioma : "es";
    return {
        nombre_accion: completa.nombre_accion,
        nombre_mostrar: completa.nombre_accion_i18n[lang] || completa.nombre_accion,
        tipo: completa.tipo,
        categoria: completa.categoria,
        comando: completa.comando,
        frases: completa.frases_i18n[lang] || [],
        confirm: completa.confirm_i18n[lang] || "Listo.",
    };
}

/**
 * Dado un alias (ej: "open_word") devuelve el canónico (ej: "abrir_word").
 * Si ya es canónico, lo devuelve tal cual. Si no existe, null.
 */
function getCanonicoPorAlias(alias) {
    _cargarTodos();
    if (!alias) return null;

    // 1. Directo en es
    if (_catalogos.es?.[alias]) return alias;

    // 2. Buscar en otros idiomas por nombre_accion
    for (const lang of Object.keys(_catalogos)) {
        if (lang === "es") continue;
        for (const [canonico, trad] of Object.entries(_catalogos[lang])) {
            if (trad && typeof trad.nombre_accion === "string" && trad.nombre_accion === alias) {
                return canonico;
            }
        }
    }
    return null;
}

function listarTodas() {
    _cargarTodos();
    return Object.keys(_catalogos.es || {}).sort();
}

module.exports = {
    getAccion,
    getAccionCompleta,
    getCanonicoPorAlias,
    listarTodas,
    idiomasSoportados,
};
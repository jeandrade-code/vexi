"use strict";
/**
 * Idioma aplicado a las ACCIONES ya instaladas.
 *
 * La tabla `acciones` guarda dos representaciones:
 *   - columnas legacy (`frases_ejemplo`, `confirmacion_voz`): las lee el
 *     motor de ejecución, vexIA, rutinas y el panel de acciones.
 *   - columnas `*_i18n` (JSON con es/en): las lee el clasificador.
 *
 * Cuando el usuario cambia IDIOMA, las columnas legacy deben adoptar el
 * idioma nuevo; si no, la interfaz cambia pero el "llamado a la acción"
 * sigue respondiendo en el idioma anterior. Este módulo hace esa
 * sincronización sin tocar NUNCA el nombre canónico ni el comando.
 */
const IDIOMAS = ["es", "en"];
const ALIASES_PLUGINS_EN = require("./catalogo/aliases-plugins");

function normalizar(idioma) {
  return String(idioma || "").toLowerCase().startsWith("en") ? "en" : "es";
}

function idiomaActivo(db) {
  try {
    const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
    return normalizar(fila?.valor);
  } catch {
    return "es";
  }
}

function parsearObjeto(valor) {
  if (!valor) return null;
  if (typeof valor === "object") return valor;
  try {
    const obj = JSON.parse(String(valor));
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

/** Valor de un campo i18n para el idioma dado, con fallback a español. */
function valorI18n(valorJson, idioma) {
  const obj = parsearObjeto(valorJson);
  if (!obj) return null;
  const lang = normalizar(idioma);
  for (const clave of [lang, "es"]) {
    const v = obj[clave];
    if (Array.isArray(v)) {
      const limpio = v.filter(x => typeof x === "string" && x.trim());
      if (limpio.length) return limpio;
    } else if (typeof v === "string" && v.trim()) {
      return v.trim();
    }
  }
  return null;
}

/** Frases de ejemplo de una acción en el idioma activo. */
function frasesAccion(fila, idioma) {
  const deI18n = valorI18n(fila?.frases_ejemplo_i18n, idioma);
  if (Array.isArray(deI18n)) return deI18n;
  let legacy = parsearObjeto(fila?.frases_ejemplo);
  if (!legacy && typeof fila?.frases_ejemplo === "string") {
    try { legacy = JSON.parse(fila.frases_ejemplo); } catch { legacy = null; }
  }
  if (Array.isArray(legacy)) return legacy.filter(x => typeof x === "string");
  if (deI18n) return [String(deI18n)];
  return [];
}

/** Confirmación de una acción en el idioma activo. */
function textoAccion(fila, campo, idioma) {
  const valor = valorI18n(fila?.[`${campo}_i18n`], idioma);
  if (typeof valor === "string") return valor;
  if (Array.isArray(valor) && valor.length) return valor[0];
  const legacy = fila?.[campo];
  return typeof legacy === "string" && legacy.trim() ? legacy.trim() : null;
}

/** Agrega/actualiza el valor del idioma dado conservando los demás. */
function fusionarI18n(valorJson, idioma, valor) {
  const obj = parsearObjeto(valorJson) || {};
  const lang = normalizar(idioma);
  if (Array.isArray(valor)) {
    obj[lang] = valor.filter(x => typeof x === "string" && x.trim());
  } else {
    obj[lang] = String(valor || "").trim();
  }
  if (!obj.es) obj.es = obj[lang];
  return JSON.stringify(obj);
}

/**
 * Reescribe las columnas legacy de TODAS las acciones con los valores del
 * idioma solicitado. `frases_ejemplo_i18n` y `confirmacion_voz_i18n` quedan
 * intactas; en `nombre_accion_i18n` sólo se agrega un alias ausente. El
 * cambio es reversible y no se pierde ninguna traducción.
 *
 * @returns {number} cantidad de acciones sincronizadas.
 */
function sincronizarAccionesConIdioma(db, idioma) {
  const lang = normalizar(idioma);
  const filas = db.prepare(`
    SELECT id, nombre_accion, frases_ejemplo, confirmacion_voz,
           nombre_accion_i18n, frases_ejemplo_i18n, confirmacion_voz_i18n
    FROM acciones
  `).all();

  // Quien llama decide la transacción: configuracion.js ya abrió una y
  // un BEGIN anidado fallaría. Esta función sólo hace UPDATEs.
  const actualizar = db.prepare(`
    UPDATE acciones
       SET frases_ejemplo = ?, confirmacion_voz = ?, nombre_accion_i18n = ?
     WHERE id = ?
  `);
  for (const fila of filas) {
    const frases = frasesAccion(fila, lang);
    const confirmacion = textoAccion(fila, "confirmacion_voz", lang);
    const nombres = parsearObjeto(fila.nombre_accion_i18n) || {};
    if (!nombres[lang]) {
      nombres[lang] = lang === "en"
        ? (ALIASES_PLUGINS_EN[fila.nombre_accion] || nombres.es || fila.nombre_accion)
        : (nombres.es || fila.nombre_accion);
    }
    actualizar.run(
      JSON.stringify(frases),
      confirmacion || null,
      JSON.stringify(nombres),
      fila.id
    );
  }
  return filas.length;
}

module.exports = {
  IDIOMAS,
  idiomaActivo,
  normalizar,
  valorI18n,
  frasesAccion,
  textoAccion,
  fusionarI18n,
  sincronizarAccionesConIdioma,
};

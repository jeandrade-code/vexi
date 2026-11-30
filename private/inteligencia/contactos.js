// ============================================================
// CONTACTOS — agenda de fábrica compartida por voz y panel.
// ============================================================
"use strict";

const util = require("./util");
const i18n = require("../../database/i18n-backend");

function mapear(fila) {
  if (!fila) return fila;
  let alias = [];
  try { alias = JSON.parse(fila.alias || "[]"); } catch { /* vacío */ }
  return { ...fila, alias: Array.isArray(alias) ? alias : [], favorito: !!fila.favorito };
}

function listarContactos(db, opciones) {
  const opts = opciones || {};
  const partes = [];
  const args = [];
  if (opts.q) {
    const like = "%" + util.escaparLike(opts.q) + "%";
    partes.push(`(nombre LIKE ? ESCAPE '\\' OR alias LIKE ? ESCAPE '\\'
      OR IFNULL(telefono,'') LIKE ? ESCAPE '\\' OR IFNULL(email,'') LIKE ? ESCAPE '\\'
      OR IFNULL(relacion,'') LIKE ? ESCAPE '\\' OR IFNULL(notas,'') LIKE ? ESCAPE '\\')`);
    args.push(like, like, like, like, like, like);
  }
  if (opts.favoritos) partes.push("favorito = 1");
  const sql = "SELECT * FROM contactos" +
    (partes.length ? " WHERE " + partes.join(" AND ") : "") +
    " ORDER BY favorito DESC, nombre COLLATE NOCASE ASC LIMIT ?";
  args.push(Math.min(Number(opts.limite) || 200, 500));
  return db.prepare(sql).all(...args).map(mapear);
}

function validar(datos, idioma) {
  const lang = idioma === "en" ? "en" : "es";
  const nombre = String(datos.nombre || "").trim();
  if (!nombre) {
    return {
      ok: false,
      pregunta: i18n.t("voz.contacto.pregunta.nombre", {}, lang),
    };
  }
  const alias = Array.isArray(datos.alias) ? datos.alias
    : String(datos.alias || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  const email = String(datos.email || "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return {
      ok: false,
      error: i18n.t("voz.contacto.error.email", {}, lang),
    };
  }
  return {
    ok: true,
    valores: {
      nombre: util.limitarTexto(nombre, 120),
      alias: JSON.stringify(alias.slice(0, 20).map((x) => util.limitarTexto(x, 60))),
      telefono: util.limitarTexto(datos.telefono, 60) || null,
      email: util.limitarTexto(email, 160) || null,
      relacion: util.limitarTexto(datos.relacion, 120) || null,
      notas: util.limitarTexto(datos.notas, 2000) || null,
      favorito: datos.favorito ? 1 : 0,
    },
  };
}

function crearContacto(db, datos, idioma) {
  const lang = idioma === "en" ? "en" : "es";
  const valido = validar(datos, lang);
  if (!valido.ok) return valido;
  const v = valido.valores;
  const info = db.prepare(`
    INSERT INTO contactos (nombre, alias, telefono, email, relacion, notas, favorito)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(v.nombre, v.alias, v.telefono, v.email, v.relacion, v.notas, v.favorito);
  return {
    ok: true,
    contacto: mapear(db.prepare("SELECT * FROM contactos WHERE id = ?").get(info.lastInsertRowid)),
    mensaje: i18n.t("voz.contacto.guardado", { nombre: v.nombre, alias: "" }, lang),
  };
}

function actualizarContacto(db, id, datos) {
  const actual = db.prepare("SELECT * FROM contactos WHERE id = ?").get(id);
  if (!actual) return { ok: false, error: "No existe ese contacto" };
  const mezcla = {
    nombre: datos.nombre ?? actual.nombre,
    alias: datos.alias ?? (() => { try { return JSON.parse(actual.alias || "[]"); } catch { return []; } })(),
    telefono: datos.telefono ?? actual.telefono,
    email: datos.email ?? actual.email,
    relacion: datos.relacion ?? actual.relacion,
    notas: datos.notas ?? actual.notas,
    favorito: datos.favorito == null ? actual.favorito : datos.favorito,
  };
  const valido = validar(mezcla, datos.idioma);
  if (!valido.ok) return valido;
  const v = valido.valores;
  db.prepare(`
    UPDATE contactos SET nombre=?, alias=?, telefono=?, email=?, relacion=?, notas=?, favorito=?,
      actualizado_en = ? WHERE id = ?
  `).run(v.nombre, v.alias, v.telefono, v.email, v.relacion, v.notas, v.favorito, util.ahoraMs(db), id);
  return { ok: true, contacto: mapear(db.prepare("SELECT * FROM contactos WHERE id = ?").get(id)) };
}

function eliminarContacto(db, id) {
  const info = db.prepare("DELETE FROM contactos WHERE id = ?").run(id);
  return { ok: info.changes > 0 };
}

function crearDesdeTexto(db, entrada, idioma) {
  const lang = idioma === "en" ? "en" : "es";
  const texto = String(entrada.texto || entrada.comando || "").trim();
  let nombre = entrada.nombre;
  let telefono = entrada.telefono;
  let email = entrada.email;

  let m = /^(?:vexi\s*,?\s*)?(?:guarda|agrega|añade|anota)\s+(?:el\s+)?contacto\s+(?:de\s+|a\s+)?(.+)$/i.exec(texto)
    || /^(?:vexi\s*,?\s*)?(?:add|save)\s+(.+?)\s+as\s+(?:a\s+)?contact$/i.exec(texto);
  if (m) {
    const resto = m[1];
    const partes = resto.split(/[,;]| tel[eé]fono | phone | email | correo /i).map((x) => x.trim()).filter(Boolean);
    nombre = nombre || partes.shift();
    for (const parte of partes) {
      if (/^\+?[\d\s().-]{5,}$/.test(parte)) telefono = telefono || parte;
      else if (/@/.test(parte)) email = email || parte;
    }
  }
  if (!nombre) {
    m = /^(?:llama|contacta|a\s+)(.+)$/i.exec(texto);
    if (m) nombre = m[1];
  }
  if (!nombre) {
    return {
      ok: false,
      pregunta: i18n.t("voz.contacto.pregunta.nombre", {}, lang),
    };
  }
  return crearContacto(db, {
    nombre, telefono, email, origen: entrada.origen,
  }, lang);
}

// ------------------------------------------------------------
// Alta guiada por voz
// ------------------------------------------------------------
// La primera frase puede traer varios datos a la vez. Lo que falte
// se pregunta en orden y se completa en turnos separados. El estado
// vive en el cerebro, no en la BD: no se guarda un contacto a medias.
const SLOTS_CONTACTO = ["nombre", "telefono", "email", "relacion", "alias"];

const AFIRMACION = /^(?:s[ií]|si|ya|claro|vale|de acuerdo|acepto|afirmativo|agrega(?:lo|la)?|pon(?:lo|la)?|yes|yeah|yep|sure|ok|okay|please|go ahead)[.!]?$/i;
// "no tengo teléfono", "no quiero darlo", "sin correo", "no phone",
// "skip", "none"... cuentan como salto del dato; no exigimos que la frase
// termine ahí. `no` cubre ambos idiomas.
const NEGACION = /^(?:no(?:p|pe)?\b|sin\s+(?:tel[eé]fono|correo|email|alias|apodo)\b|skip\b|none\b|without\s+(?:a\s+)?(?:phone|email|nickname)\b|never\s+mind\b|rather\s+not\b|don'?t\s+(?:want|have|need)\b|salta(?:r)?\b|pasar\b|ningun[oa]\b|mejor\s+no\b|deja(?:lo|la)?\b|cancelar\b|olv[ií]dalo\b)/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function limpiarVoz(texto) {
  return String(texto || "")
    .trim()
    .replace(/^(?:que\s+|es\s+|ser[íi]a\s+|sera\s+|is\s+|it'?s\s+|=+\s*)/i, "")
    .replace(/[.!?]+$/, "")
    .trim();
}

function esAfirmacion(texto) {
  return AFIRMACION.test(limpiarVoz(texto));
}

function esNegacion(texto) {
  return NEGACION.test(limpiarVoz(texto));
}

function normalizarSlots(entrada) {
  const datos = entrada || {};
  const salida = {};
  for (const clave of SLOTS_CONTACTO) {
    if (datos[clave] === undefined) continue;
    if (clave === "alias") {
      salida.alias = Array.isArray(datos.alias)
        ? datos.alias.map((x) => limpiarVoz(x)).filter(Boolean)
        : String(datos.alias || "").split(/[,;]/).map((x) => limpiarVoz(x)).filter(Boolean);
    } else {
      salida[clave] = limpiarVoz(datos[clave]);
    }
  }
  return salida;
}

/** Extrae lo que la propia frase dice, sin inventar datos. */
function parsearSlotsContacto(texto) {
  const frase = String(texto || "").trim();
  if (!frase) return {};
  const slots = {};

  const correo = frase.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/);
  if (correo) slots.email = correo[0];

  const telefono = frase.match(/(?:\+?\d[\d\s().-]{5,}\d)/);
  if (telefono) slots.telefono = telefono[0].trim();

  const alias = /\b(?:alias|apodo|nickname)\s*(?:es|is|:)?\s*([\p{L}\p{N}_'-]{1,40})/iu.exec(frase);
  if (alias) slots.alias = [alias[1]];

  const relacion = /\b(?:relaci[oó]n|parentesco|relationship|relation)\s*(?:es|is|:|con|with)?\s*([^,;.]{2,60})/i.exec(frase)
    || /\bes\s+(?:mi\s+)?([\p{L}\s]{3,40})$/iu.exec(frase)
    || /\bis\s+(?:my\s+)?([\p{L}\s]{3,40})$/iu.exec(frase);
  if (relacion) slots.relacion = limpiarVoz(relacion[1]);

  const named = [
    /\b(?:llamad[oa]|llamado|llamada|named|called)\s+([^,;.]{2,80})/i,
    /\b(?:contacto\s+(?:de|a|nuevo|nueva)|contact\s+(?:for|of|named|called)|contacto|contact)\s+([^,;.]{2,80})/i,
    /\bagrega\s+a\s+([^,;.]{2,80})/i,
    /\b(?:add|save)\s+([^,;.]{2,80})\s+as\s+(?:a\s+)?contact/i,
  ];
  for (const patron of named) {
    const m = patron.exec(frase);
    if (!m) continue;
    const nombre = limpiarVoz(m[1]).replace(
      /^(?:con|de|a|el|la|the|for|of)\s+/i, ""
    );
    if (nombre && !nombre.includes("@") && !/^\+?[\d\s().-]+$/.test(nombre)) {
      slots.nombre = nombre;
      break;
    }
  }
  return slots;
}

function respondido(slots, clave) {
  return Object.prototype.hasOwnProperty.call(slots, clave);
}

/** Orden fijo de las preguntas: nombre, teléfono, correo, relación, alias. */
function siguienteFaltante(slots) {
  for (const clave of SLOTS_CONTACTO) {
    if (!respondido(slots, clave)) return clave;
  }
  return null;
}

function preguntaPara(slots, faltante, idioma) {
  const lang = idioma === "en" ? "en" : "es";
  const nombre = String((slots && slots.nombre) || (lang === "en" ? "that person" : "esa persona"));
  const claves = {
    nombre: "voz.contacto.pregunta.nombre",
    telefono: "voz.contacto.pregunta.telefono",
    email: "voz.contacto.pregunta.email",
    relacion: "voz.contacto.pregunta.relacion",
    alias: "voz.contacto.pregunta.alias",
    alias_valor: "voz.contacto.pregunta.alias_valor",
  };
  const clave = claves[faltante] || "voz.contacto.pregunta.dato";
  return i18n.t(clave, { nombre }, lang);
}

/**
 * Interpreta la respuesta a una pregunta concreta. Devuelve los slots
 * actualizados y el siguiente hueco; `repetir` indica que no se entendió
 * y hay que volver a preguntar el mismo dato.
 */
function interpretarRespuesta(slots, faltante, texto) {
  const actuales = normalizarSlots(slots);
  const respuesta = limpiarVoz(texto);
  const salida = { slots: actuales, faltante: null, repetir: false, cancelar: false };

  if (!respuesta) {
    salida.repetir = true;
    salida.faltante = faltante;
    return salida;
  }
  if (faltante === "alias") {
    if (esAfirmacion(respuesta)) {
      salida.faltante = "alias_valor";
      return salida;
    }
    if (esNegacion(respuesta)) {
      actuales.alias = [];
      return salida;
    }
    actuales.alias = [respuesta.slice(0, 60)];
    return salida;
  }
  if (esNegacion(respuesta) && faltante !== "nombre") {
    actuales[faltante] = faltante === "alias_valor" ? [] : "";
    salida.faltante = siguienteFaltante(actuales);
    return salida;
  }
  if (faltante === "telefono") {
    const digitos = (respuesta.match(/\d/g) || []).length;
    if (digitos < 5) {
      salida.repetir = true;
      salida.faltante = faltante;
      return salida;
    }
    actuales.telefono = respuesta;
  } else if (faltante === "email") {
    if (!EMAIL_RE.test(respuesta)) {
      salida.repetir = true;
      salida.faltante = faltante;
      return salida;
    }
    actuales.email = respuesta;
  } else if (faltante === "nombre") {
    actuales.nombre = respuesta.replace(/^(?:se\s+llama|me\s+llama|my name is|it'?s|is)\s+/i, "").slice(0, 120);
    if (!actuales.nombre) {
      salida.repetir = true;
      salida.faltante = faltante;
      return salida;
    }
  } else if (faltante === "alias_valor") {
    actuales.alias = [respuesta.slice(0, 60)];
  } else {
    actuales[faltante] = respuesta.replace(/^(?:mi|es mi|es|my|is my|is)\s+/i, "").slice(0, 120);
  }

  salida.faltante = siguienteFaltante(actuales);
  return salida;
}

module.exports = {
  mapear,
  listarContactos,
  crearContacto,
  actualizarContacto,
  eliminarContacto,
  crearDesdeTexto,
  SLOTS_CONTACTO,
  normalizarSlots,
  parsearSlotsContacto,
  siguienteFaltante,
  preguntaPara,
  interpretarRespuesta,
  esAfirmacion,
  esNegacion,
};

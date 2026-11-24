// ============================================================
// CONTACTOS — agenda de fábrica compartida por voz y panel.
// ============================================================
"use strict";

const util = require("./util");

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

function validar(datos) {
  const nombre = String(datos.nombre || "").trim();
  if (!nombre) return { ok: false, pregunta: "¿Cómo se llama el contacto?" };
  const alias = Array.isArray(datos.alias) ? datos.alias
    : String(datos.alias || "").split(/[,;]/).map((x) => x.trim()).filter(Boolean);
  const email = String(datos.email || "").trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "El correo no tiene un formato válido." };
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

function crearContacto(db, datos) {
  const valido = validar(datos);
  if (!valido.ok) return valido;
  const v = valido.valores;
  const info = db.prepare(`
    INSERT INTO contactos (nombre, alias, telefono, email, relacion, notas, favorito)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(v.nombre, v.alias, v.telefono, v.email, v.relacion, v.notas, v.favorito);
  return {
    ok: true,
    contacto: mapear(db.prepare("SELECT * FROM contactos WHERE id = ?").get(info.lastInsertRowid)),
    mensaje: `Contacto guardado: ${v.nombre}.`,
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
  const valido = validar(mezcla);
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

function crearDesdeTexto(db, entrada) {
  const texto = String(entrada.texto || entrada.comando || "").trim();
  let nombre = entrada.nombre;
  let telefono = entrada.telefono;
  let email = entrada.email;

  let m = /^(?:vexi\s*,?\s*)?(?:guarda|agrega|añade|anota)\s+(?:el\s+)?contacto\s+(?:de\s+|a\s+)?(.+)$/i.exec(texto);
  if (m) {
    const resto = m[1];
    const partes = resto.split(/[,;]| tel[eé]fono | email | correo /i).map((x) => x.trim()).filter(Boolean);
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
  if (!nombre) return { ok: false, pregunta: "¿Cómo se llama el contacto?" };
  return crearContacto(db, { nombre, telefono, email, origen: entrada.origen });
}

module.exports = {
  mapear,
  listarContactos,
  crearContacto,
  actualizarContacto,
  eliminarContacto,
  crearDesdeTexto,
};

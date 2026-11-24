// ============================================================
// Utilidades compartidas de la fase 2 (inteligencia / memoria).
// Sin dependencias nuevas; la BD sigue siendo la misma del panel.
// ============================================================
"use strict";

function leerConfig(db, clave, defecto) {
  try {
    const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
    if (!fila || fila.valor == null || String(fila.valor) === "") return defecto;
    return fila.valor;
  } catch {
    return defecto;
  }
}

function esVerdadero(valor) {
  return valor === true || valor === 1 ||
    ["1", "true", "si", "sí", "on"].includes(String(valor).toLowerCase());
}

function ahoraMs(db) {
  try {
    const fila = db.prepare("SELECT CAST(strftime('%s','now') AS INTEGER) * 1000 AS ahora").get();
    if (fila && fila.ahora) return Number(fila.ahora);
  } catch { /* BD sin reloj */ }
  return Date.now();
}

function numeroConfig(db, clave, defecto) {
  const n = Number(leerConfig(db, clave, defecto));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : defecto;
}

function normalizarClave(texto) {
  return String(texto || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function limitarTexto(texto, max) {
  const s = String(texto == null ? "" : texto);
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

function escaparLike(texto) {
  return String(texto || "").replace(/[\\%_]/g, (m) => "\\" + m);
}

module.exports = {
  leerConfig,
  esVerdadero,
  ahoraMs,
  numeroConfig,
  normalizarClave,
  limitarTexto,
  escaparLike,
};

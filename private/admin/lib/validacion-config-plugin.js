// ============================================================
// VALIDACIÓN DE CONFIGURACIÓN DE PLUGINS
// ------------------------------------------------------------
// Los esquemas antiguos usan "text"/"textarea" para casi todo, así
// que la validación es conservadora: tipo, longitud y, cuando el
// esquema lo declara explícitamente, rango u opciones permitidas.
// ============================================================
"use strict";

const LONGITUD_MAXIMA = 8192;

function validarValorConfig(definicion, clave, valor) {
  if (valor === null || valor === undefined) return null;
  const texto = String(valor);
  if (texto.length > LONGITUD_MAXIMA) {
    return `"${clave}" supera los ${LONGITUD_MAXIMA} caracteres`;
  }
  const tipo = definicion?.type;

  if (tipo === "toggle") {
    const normalizado = texto.trim().toLowerCase();
    if (!["true", "false", "1", "0", "on", "off", "yes", "no"].includes(normalizado)) {
      return `"${clave}" debe ser verdadero o falso`;
    }
    return null;
  }
  if (tipo === "number" || definicion?.min !== undefined || definicion?.max !== undefined) {
    const numero = Number(texto);
    if (!Number.isFinite(numero)) return `"${clave}" debe ser numérico`;
    if (definicion.min !== undefined && numero < Number(definicion.min)) {
      return `"${clave}" debe ser >= ${definicion.min}`;
    }
    if (definicion.max !== undefined && numero > Number(definicion.max)) {
      return `"${clave}" debe ser <= ${definicion.max}`;
    }
  }
  if (tipo === "url" && !/^https?:\/\//i.test(texto.trim())) {
    return `"${clave}" debe ser una URL http(s)`;
  }
  if (tipo === "select" && Array.isArray(definicion.options) && definicion.options.length) {
    const permitidos = definicion.options.map((op) =>
      op && typeof op === "object" ? String(op.value ?? "") : String(op)
    );
    if (!permitidos.includes(texto)) return `"${clave}" no es una opción válida`;
  }
  return null;
}

module.exports = { validarValorConfig, LONGITUD_MAXIMA };

// ============================================================
// Mis Finanzas — coherencia categoría ↔ tipo de operación
// ------------------------------------------------------------
// Un gasto (o pago de deuda) sólo admite categorías de gasto;
// un ingreso, de ingreso. La vista filtra las opciones y aquí se
// aplica la MISMA regla a voz, IA y llamadas directas a la API.
// ============================================================
"use strict";

const CODIGO = "fin.error.categoria_tipo";
const MENSAJE = "La categoría no corresponde al tipo de movimiento.";

/** `null` significa que la operación no admite categoría (transferencias, etc.). */
function tipoEsperado(tipo) {
  if (tipo === "ingreso") return "ingreso";
  if (tipo === "gasto" || tipo === "pago_deuda") return "gasto";
  return null;
}

function errorTipo(mensaje = MENSAJE, codigo = CODIGO) {
  return Object.assign(new Error(mensaje), { codigo });
}

function validarCategoriaParaTipo(db, categoriaId, tipo, opciones = {}) {
  if (categoriaId === null || categoriaId === undefined || categoriaId === "") return null;
  const categoria = db.prepare("SELECT id, tipo FROM fin_categorias WHERE id = ?")
    .get(Number(categoriaId));
  if (!categoria) throw new Error("La categoría no existe");
  const esperado = tipoEsperado(tipo);
  if (esperado && categoria.tipo !== esperado) {
    throw errorTipo(opciones.mensaje || MENSAJE, opciones.codigo || CODIGO);
  }
  return categoria;
}

module.exports = { CODIGO, MENSAJE, tipoEsperado, errorTipo, validarCategoriaParaTipo };

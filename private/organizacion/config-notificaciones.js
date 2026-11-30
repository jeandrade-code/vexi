// ==================================================================
// INTERRUPTORES DE CONFIGURACIÓN DE NOTIFICACIONES
// ------------------------------------------------------------
// Una sola lectura de `configuracion` para todos los módulos que
// necesitan un interruptor booleano (Windows, voz, panel y las fuentes
// de la bandeja).
//
// Antes cada módulo repetía su propia lista de valores válidos y
// algunos no toleraban mayúsculas ni espacios: «Sí», «TRUE» o « 1 »
// se leían como apagados según el archivo que tocara. Ahora la regla
// vive en un único sitio y es la misma para Tareas, Recordatorios,
// Agenda, Plugins, Mis Finanzas, vexIA y el chat.
// ==================================================================
"use strict";

/** Valores textuales que significan «activado» (se comparan en minúsculas). */
const VERDADEROS = new Set(["1", "true", "si", "sí", "on", "yes"]);

/**
 * Normaliza un valor de configuración a texto comparable.
 * Los booleanos y los números se traducen a su forma canónica.
 */
function normalizar(valor) {
  if (valor == null) return "";
  if (typeof valor === "boolean") return valor ? "1" : "0";
  if (typeof valor === "number") return Number.isFinite(valor) ? String(valor) : "";
  return String(valor).trim().toLowerCase();
}

/**
 * ¿El valor representa «activado»?
 * Acepta 1, true, si, sí, on (y variantes de mayúsculas, espacios y
 * booleanos). Cualquier otro valor se considera apagado.
 */
function esVerdadero(valor) {
  if (valor === true) return true;
  if (valor === 1) return true;
  return VERDADEROS.has(normalizar(valor));
}

/** Lee el valor crudo de una clave; devuelve `defecto` si no existe. */
function leerValor(db, clave, defecto) {
  try {
    const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
    if (!fila || fila.valor == null || String(fila.valor).trim() === "") return defecto;
    return fila.valor;
  } catch {
    return defecto;
  }
}

/**
 * Lee un interruptor booleano de `configuracion`.
 * Si la clave no existe (o está vacía) se devuelve el valor por defecto;
 * si existe, se interpreta con `esVerdadero`.
 */
function leerFlag(db, clave, defecto) {
  const valor = leerValor(db, clave, undefined);
  if (valor === undefined) return defecto;
  return esVerdadero(valor);
}

module.exports = { esVerdadero, leerFlag, leerValor, normalizar, VERDADEROS };

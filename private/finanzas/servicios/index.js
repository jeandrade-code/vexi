// ============================================================
// Mis Finanzas — fachada única de servicios
// ============================================================
"use strict";

const ctx = require("./contexto");
const dinero = require("../lib/dinero");
const reglas = require("../lib/reglas");
const amortizacion = require("../lib/amortizacion");
const movimientos = require("./movimientos");
const obligaciones = require("./obligaciones");
const metas = require("./metas");
const presupuestos = require("./presupuestos");
const cuentas = require("./cuentas-categorias");
const reportes = require("./reportes");
const simulador = require("./simulador");
const notificaciones = require("./notificaciones");
const ia = require("./ia");

/** Todos los servicios comparten la MISMA conexión y las MISMAS reglas. */
function crearServicios(db) {
  if (!db) throw new Error("Se necesita la conexión a la BD de Vexi");
  return {
    db,
    ctx, dinero, reglas, amortizacion,
    movimientos, obligaciones, metas, presupuestos, cuentas,
    reportes, simulador, notificaciones, ia,
  };
}

module.exports = { crearServicios, ctx, dinero, reglas, amortizacion };

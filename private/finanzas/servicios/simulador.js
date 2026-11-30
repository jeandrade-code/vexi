// ============================================================
// Mis Finanzas — simulaciones de crédito persistentes
// ============================================================
"use strict";

const ctx = require("./contexto");
const amortizacion = require("../lib/amortizacion");

function simular(db, datos, opciones = {}) {
  const resultado = amortizacion.simular({
    ...datos,
    configuracion: ctx.configuracionMonedas(db),
  });
  const info = db.prepare(`
    INSERT INTO fin_simulaciones (nombre, parametros, resultado, creado_en) VALUES (?, ?, ?, ?)
  `).run(
    datos.nombre || `Simulación ${new Date().toISOString().slice(0, 10)}`,
    JSON.stringify({ ...datos, configuracion: undefined }),
    JSON.stringify(resultado), ctx.ahora(),
  );
  ctx.auditar(db, "simulacion", Number(info.lastInsertRowid), "crear", {
    moneda: resultado.moneda, plazo: resultado.plazo, sistema: resultado.sistema,
  }, opciones.origen || "panel");
  return { id: Number(info.lastInsertRowid), ...resultado };
}

function listar(db, limite = 50) {
  return db.prepare(`
    SELECT id, nombre, parametros, creado_en FROM fin_simulaciones
    ORDER BY creado_en DESC LIMIT ?
  `).all(Math.min(Number(limite), 200)).map((f) => ({ ...f, parametros: JSON.parse(f.parametros) }));
}

function obtener(db, id) {
  const fila = db.prepare("SELECT * FROM fin_simulaciones WHERE id = ?").get(Number(id));
  if (!fila) return null;
  return { ...fila, parametros: JSON.parse(fila.parametros), resultado: JSON.parse(fila.resultado) };
}

function comparar(db, simulaciones, opciones = {}) {
  const resultados = (simulaciones || []).map((s, indice) => {
    if (s.id) {
      const guardada = obtener(db, s.id);
      if (!guardada) throw new Error(`Simulación ${s.id} no encontrada`);
      return { etiqueta: guardada.nombre || `Escenario ${indice + 1}`, ...guardada.resultado };
    }
    return { etiqueta: s.etiqueta || `Escenario ${indice + 1}`, ...amortizacion.simular({ ...s, configuracion: ctx.configuracionMonedas(db) }) };
  });
  return {
    escenarios: amortizacion.comparar(resultados),
    detalles: resultados.map((r) => ({
      etiqueta: r.etiqueta, moneda: r.moneda, sistema: r.sistema, plazo: r.plazo,
      cuota: r.cuotaInicial, totalIntereses: r.totalIntereses, totalPagado: r.totalPagado,
      tabla: r.tabla,
    })),
    aviso: "Comparación informativa. No constituye oferta de crédito ni garantía de aprobación.",
  };
}

module.exports = { simular, listar, obtener, comparar };

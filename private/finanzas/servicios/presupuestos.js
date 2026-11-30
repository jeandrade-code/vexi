// ============================================================
// Mis Finanzas — presupuestos por categoría y alertas
// ============================================================
"use strict";

const ctx = require("./contexto");
const reglas = require("../lib/reglas");
const categoriasTipo = require("../lib/categoria-tipo");

function validarPeriodo(periodo) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(periodo || ""))) {
    throw new Error("Período inválido (use YYYY-MM)");
  }
  return String(periodo);
}

const UMBRALES_POR_DEFECTO = [50, 75, 90, 100];

/** El booleano rollover puede llegar como 1/0, booleano o texto de formulario. */
function rolloverActivo(valor) {
  return valor === true || valor === 1 || String(valor ?? "").trim() === "1"
    || String(valor ?? "").trim().toLowerCase() === "true";
}

/** Valida estrictamente el valor que llega desde la API o un formulario. */
function rolloverSolicitado(valor) {
  if (valor === true || valor === 1) return true;
  if (valor === false || valor === 0) return false;
  const texto = String(valor ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(texto)) return true;
  if (["", "0", "false", "no", "off"].includes(texto)) return false;
  throw new Error("Rollover inválido: usa sí o no");
}

/** Acepta JSON, lista separada por comas o un único porcentaje. */
function umbrales(valor, defecto = UMBRALES_POR_DEFECTO) {
  if (valor === undefined || valor === null || String(valor).trim() === "") {
    return [...defecto].sort((a, b) => a - b);
  }
  let lista = valor;
  if (typeof valor === "string") {
    const texto = valor.trim();
    try {
      lista = texto.startsWith("[") ? JSON.parse(texto) : texto.split(",").map((n) => n.trim()).filter(Boolean);
    } catch {
      throw new Error("Umbrales inválidos");
    }
  }
  if (!Array.isArray(lista)) lista = [lista];
  const normalizados = lista.map((n) => Number(n));
  if (!normalizados.length || normalizados.some((n) => !Number.isInteger(n) || n < 1 || n > 200)) {
    throw new Error("Umbrales inválidos");
  }
  return [...new Set(normalizados)].sort((a, b) => a - b);
}

/** Los umbrales globales son porcentajes enteros de consumo del presupuesto. */
function umbralesGlobales(db) {
  try {
    return umbrales(ctx.configuracion(db, "FIN_UMBRALES_ALERTA", JSON.stringify(UMBRALES_POR_DEFECTO)));
  } catch {
    return [...UMBRALES_POR_DEFECTO];
  }
}

function crear(db, datos, opciones = {}) {
  const periodo = validarPeriodo(datos.periodo);
  const moneda = ctx.dinero.codigoMoneda(datos.moneda || ctx.monedaPrincipal(db));
  const limite = ctx.dinero.aMenores(datos.limite, moneda, ctx.configuracionMonedas(db));
  if (limite <= 0n) throw new Error("El límite debe ser mayor a cero");
  // Un presupuesto siempre limita gastos: nunca admite una categoría de ingreso.
  categoriasTipo.validarCategoriaParaTipo(db, datos.categoria_id, "gasto");
  const categoriaId = datos.categoria_id || null;
  const previo = db.prepare(`
    SELECT id, umbrales, rollover FROM fin_presupuestos WHERE periodo = ? AND categoria_id IS ?
  `).get(periodo, categoriaId);
  const listaUmbrales = datos.umbrales !== undefined
    ? umbrales(datos.umbrales)
    : previo ? umbrales(previo.umbrales) : umbralesGlobales(db);
  const acumula = datos.rollover !== undefined
    ? rolloverSolicitado(datos.rollover)
    : previo ? rolloverActivo(previo.rollover) : false;
  const valores = [
    ctx.dinero.aEnteroSeguro(limite), moneda, acumula ? 1 : 0,
    JSON.stringify(listaUmbrales),
  ];
  return ctx.transaccion(db, () => {
    let id;
    if (previo) {
      db.prepare(`
        UPDATE fin_presupuestos SET limite = ?, moneda = ?, rollover = ?, umbrales = ? WHERE id = ?
      `).run(...valores, previo.id);
      id = previo.id;
    } else {
      const info = db.prepare(`
        INSERT INTO fin_presupuestos (periodo, categoria_id, limite, moneda, rollover, umbrales, creado_en)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(periodo, categoriaId, ...valores, ctx.ahora());
      id = Number(info.lastInsertRowid);
    }
    ctx.auditar(db, "presupuesto", id, previo ? "editar" : "crear", {
      periodo, limite: ctx.dinero.aEnteroSeguro(limite), umbrales: listaUmbrales, rollover: acumula,
    }, opciones.origen || "panel");
    return db.prepare("SELECT * FROM fin_presupuestos WHERE periodo = ? AND categoria_id IS ?")
      .get(periodo, categoriaId);
  });
}

function listar(db, filtros = {}) {
  const where = [];
  const valores = [];
  if (filtros.periodo) { where.push("p.periodo = ?"); valores.push(validarPeriodo(filtros.periodo)); }
  if (filtros.desde) { where.push("p.periodo >= ?"); valores.push(validarPeriodo(filtros.desde)); }
  if (filtros.hasta) { where.push("p.periodo <= ?"); valores.push(validarPeriodo(filtros.hasta)); }
  if (filtros.categoria_id) { where.push("p.categoria_id = ?"); valores.push(Number(filtros.categoria_id)); }
  return db.prepare(`
    SELECT p.*, c.nombre AS categoria_nombre
    FROM fin_presupuestos p LEFT JOIN fin_categorias c ON c.id = p.categoria_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY p.periodo DESC, c.nombre ASC
  `).all(...valores);
}

function rangoMes(periodo) {
  const [anio, mes] = String(periodo).split("-").map(Number);
  const desde = Date.UTC(anio, mes - 1, 1);
  const hasta = Date.UTC(anio, mes, 1) - 1;
  return { desde, hasta };
}

function periodoAnterior(periodo) {
  const [anio, mes] = String(periodo).split("-").map(Number);
  const anterior = new Date(Date.UTC(anio, mes - 2, 1));
  return `${anterior.getUTCFullYear()}-${String(anterior.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Movimientos que consume un presupuesto. Un presupuesto de categoría incluye
 * sus descendientes; el presupuesto general sigue incluyendo todo el gasto.
 */
function movimientosDelPresupuesto(db, presupuesto) {
  const { desde, hasta } = rangoMes(presupuesto.periodo);
  if (!presupuesto.categoria_id) {
    return db.prepare(`
      SELECT importe, moneda, equivalente, moneda_principal, fecha FROM fin_movimientos
      WHERE tipo IN ('gasto','pago_deuda') AND estado IN ('pagado','recibido')
        AND fecha BETWEEN ? AND ?
    `).all(desde, hasta);
  }
  return db.prepare(`
    WITH RECURSIVE descendientes(id) AS (
      SELECT id FROM fin_categorias WHERE id = ?
      UNION
      SELECT c.id FROM fin_categorias c JOIN descendientes d ON c.padre_id = d.id
    )
    SELECT m.importe, m.moneda, m.equivalente, m.moneda_principal, m.fecha
    FROM fin_movimientos m
    WHERE m.tipo IN ('gasto','pago_deuda') AND m.estado IN ('pagado','recibido')
      AND m.fecha BETWEEN ? AND ?
      AND m.categoria_id IN (SELECT id FROM descendientes)
  `).all(presupuesto.categoria_id, desde, hasta);
}

function claveCadena(presupuesto) {
  return `${presupuesto.categoria_id ?? "null"}|${presupuesto.moneda}`;
}

/**
 * Calcula todos los estados mensuales. `rollover=1` en un mes permite que su
 * saldo disponible (positivo o negativo) forme parte del límite efectivo del
 * mes siguiente. La cadena sólo continúa entre meses consecutivos, con la
 * misma categoría y la misma moneda; nunca se hacen conversiones implícitas.
 */
function estados(db, filtros = {}) {
  const todos = db.prepare(`
    SELECT p.*, c.nombre AS categoria_nombre
    FROM fin_presupuestos p LEFT JOIN fin_categorias c ON c.id = p.categoria_id
    ORDER BY p.periodo ASC, p.id ASC
  `).all();
  const grupos = new Map();
  for (const presupuesto of todos) {
    const clave = claveCadena(presupuesto);
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(presupuesto);
  }

  const estadosPorId = new Map();
  for (const grupo of grupos.values()) {
    let anterior = null;
    for (const presupuesto of grupo) {
      const limiteBase = BigInt(presupuesto.limite);
      const consecutive = anterior && anterior.periodo === periodoAnterior(presupuesto.periodo);
      const saldoAnterior = consecutive && rolloverActivo(anterior.rollover)
        ? BigInt(anterior.disponible)
        : 0n;
      const limiteEfectivo = limiteBase + saldoAnterior;
      const principal = ctx.monedaPrincipal(db);
      let gastosSinConversion = 0;
      const gastos = movimientosDelPresupuesto(db, presupuesto).map((movimiento) => {
        const convertido = ctx.importeEnMoneda(db, {
          importe: movimiento.importe,
          moneda: movimiento.moneda,
          equivalente: movimiento.equivalente,
          monedaPrincipal: movimiento.moneda_principal || principal,
          fecha: movimiento.fecha,
          destino: presupuesto.moneda,
        });
        if (convertido.requiereTasa) {
          gastosSinConversion += 1;
          return null;
        }
        return { importePresupuesto: convertido.importe };
      }).filter(Boolean);
      const gastado = gastos.reduce((total, gasto) => total + BigInt(gasto.importePresupuesto), 0n);
      const disponible = limiteEfectivo - gastado;
      const porcentaje = limiteEfectivo > 0n
        ? Number((gastado * 10000n) / limiteEfectivo) / 100
        : (gastado > 0n || saldoAnterior < 0n ? 100 : 0);
      const guardados = umbrales(presupuesto.umbrales);
      const alcanzados = guardados.filter((umbral) => porcentaje >= umbral);
      const saldoSiguiente = rolloverActivo(presupuesto.rollover) ? disponible : 0n;
      const { desde, hasta } = rangoMes(presupuesto.periodo);
      estadosPorId.set(presupuesto.id, {
        ...presupuesto,
        limite: reglas.enteroJson(limiteEfectivo),
        limiteBase: reglas.enteroJson(limiteBase),
        limiteEfectivo: reglas.enteroJson(limiteEfectivo),
        gastado: reglas.enteroJson(gastado),
        disponible: reglas.enteroJson(disponible),
        saldoAnterior: reglas.enteroJson(saldoAnterior),
        saldoSiguiente: reglas.enteroJson(saldoSiguiente),
        porcentaje,
        excedido: disponible < 0n,
        alertas: alcanzados,
        umbralesGuardados: guardados,
        umbralesAlcanzados: alcanzados,
        acumula: rolloverActivo(presupuesto.rollover),
        desde,
        hasta,
        gastosSinConversion,
      });
      anterior = { periodo: presupuesto.periodo, rollover: presupuesto.rollover, disponible };
    }
  }

  const seleccionados = listar(db, filtros);
  return seleccionados.map((presupuesto) => estadosPorId.get(presupuesto.id)).filter(Boolean);
}

/** Genera avisos por umbral con dedupe por período+categoría+umbra. */
function generarAlertas(db) {
  const creados = [];
  const insertar = db.prepare(`
    INSERT OR IGNORE INTO fin_avisos
      (tipo, referencia, clave_dedup, titulo, mensaje, nivel, estado, creado_en)
    VALUES ('presupuesto', ?, ?, ?, ?, ?, 'pendiente', ?)
  `);
  for (const estado of estados(db)) {
    for (const umbral of estado.alertas) {
      const clave = `fin:presupuesto:${estado.id}:${estado.periodo}:${umbral}`;
      const info = insertar.run(
        String(estado.id), clave,
        `${estado.categoria_nombre || "Presupuesto"}: ${umbral}% del límite`,
        `Gasto ${estado.porcentaje.toFixed(1)}% del presupuesto de ${estado.periodo}.`,
        umbral >= 100 ? "error" : "aviso", ctx.ahora(),
      );
      if (info.changes) creados.push({ id: Number(info.lastInsertRowid), clave });
    }
  }
  return creados;
}

function actualizar(db, id, cambios, opciones = {}) {
  const actual = db.prepare("SELECT * FROM fin_presupuestos WHERE id = ?").get(Number(id));
  if (!actual) throw new Error("Presupuesto no encontrado");
  const fusion = { ...actual, ...cambios };
  const monedas = ctx.configuracionMonedas(db);
  const moneda = ctx.dinero.codigoMoneda(fusion.moneda);
  const cambiaMoneda = moneda !== actual.moneda;
  if (cambiaMoneda && cambios.limite === undefined) {
    throw new Error(
      "Al cambiar la moneda de un presupuesto debes indicar el nuevo límite; " +
      "el límite anterior no puede reinterpretarse",
    );
  }
  const limite = cambios.limite !== undefined
    ? ctx.dinero.aMenores(cambios.limite, moneda, monedas)
    : BigInt(actual.limite);
  if (limite <= 0n) throw new Error("El límite debe ser mayor a cero");
  const listaUmbrales = cambios.umbrales !== undefined
    ? umbrales(cambios.umbrales)
    : umbrales(actual.umbrales);
  const acumula = cambios.rollover !== undefined
    ? rolloverSolicitado(cambios.rollover)
    : rolloverActivo(actual.rollover);
  const periodo = validarPeriodo(fusion.periodo);
  const categoriaId = fusion.categoria_id || null;
  const conflicto = db.prepare(`
    SELECT id FROM fin_presupuestos
    WHERE periodo = ? AND categoria_id IS ? AND id != ?
  `).get(periodo, categoriaId, Number(id));
  if (conflicto) {
    const error = new Error("Ya existe un presupuesto para ese período y categoría");
    error.status = 409;
    throw error;
  }
  categoriasTipo.validarCategoriaParaTipo(db, categoriaId, "gasto");
  return ctx.transaccion(db, () => {
    db.prepare(`
      UPDATE fin_presupuestos SET periodo = ?, categoria_id = ?, limite = ?, moneda = ?,
        rollover = ?, umbrales = ? WHERE id = ?
    `).run(
      periodo, categoriaId,
      ctx.dinero.aEnteroSeguro(limite), moneda, acumula ? 1 : 0,
      JSON.stringify(listaUmbrales), Number(id),
    );
    ctx.auditar(db, "presupuesto", id, "editar", cambios, opciones.origen || "panel");
    return db.prepare("SELECT * FROM fin_presupuestos WHERE id = ?").get(Number(id));
  });
}

function eliminar(db, id, opciones = {}) {
  if (opciones.confirmar !== true) throw new Error("Confirmación requerida");
  db.prepare("DELETE FROM fin_presupuestos WHERE id = ?").run(Number(id));
  ctx.auditar(db, "presupuesto", id, "eliminar", {}, opciones.origen || "panel");
  return { id, eliminado: true };
}

module.exports = {
  crear, listar, estados, generarAlertas, actualizar, eliminar, validarPeriodo,
  periodoAnterior, umbrales, umbralesGlobales, UMBRALES_POR_DEFECTO,
};

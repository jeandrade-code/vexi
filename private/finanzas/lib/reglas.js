// ============================================================
// Mis Finanzas — reglas de negocio puras y deterministas
// ------------------------------------------------------------
// Separa estrictamente dinero REAL (movimientos efectivizados) de
// proyecciones (esperados/pendientes). Las transferencias propias y
// los aportes a metas nunca cambian el dinero disponible real.
// ============================================================
"use strict";

const dinero = require("./dinero");

const DIAS_POR_MES = 30.436875;
const DIAS_POR_SEMANA = 7;
const MS_DIA = 86400000;
const LIMITE_JSON_SEGURO = BigInt(Number.MAX_SAFE_INTEGER);

/** BigInt exacto internamente; JSON conserva número cuando es seguro. */
function enteroJson(valor) {
  const numero = BigInt(valor ?? 0);
  if (numero <= LIMITE_JSON_SEGURO && numero >= -LIMITE_JSON_SEGURO) return Number(numero);
  return numero.toString();
}

/**
 * Valida un límite de consulta. Un valor ausente usa el defecto; uno
 * negativo, cero o fraccionario se rechaza para que SQLite no lo interprete
 * como «sin límite».
 */
function limitePositivo(valor, defecto, maximo, nombre = "límite") {
  const max = Number.isInteger(maximo) && maximo > 0 ? maximo : Number.MAX_SAFE_INTEGER;
  if (valor === undefined || valor === null || String(valor).trim() === "") {
    return { solicitado: defecto, efectivo: Math.min(defecto, max), truncadoPorTope: false };
  }
  const solicitado = Number(valor);
  if (!Number.isInteger(solicitado) || solicitado <= 0) {
    throw new Error(`El ${nombre} debe ser un entero positivo`);
  }
  return { solicitado, efectivo: Math.min(solicitado, max), truncadoPorTope: solicitado > max };
}

function big(valor) {
  if (valor === null || valor === undefined || valor === "") return 0n;
  return BigInt(valor);
}

function iso(fecha) {
  const d = new Date(Number(fecha));
  if (Number.isNaN(d.getTime())) throw new Error("Fecha inválida");
  return d.toISOString().slice(0, 10);
}

function periodoDe(fecha) {
  return iso(fecha).slice(0, 7);
}

function inicioMes(anio, mes) {
  return Date.UTC(anio, mes, 1, 0, 0, 0, 0);
}

function rango(periodo, ahora = Date.now(), personalizado = null) {
  const hoy = new Date(Number(ahora));
  const anio = hoy.getUTCFullYear();
  const mes = hoy.getUTCMonth();
  const inicio = (delta) => inicioMes(anio, mes + delta);
  const fin = (delta) => inicioMes(anio, mes + delta + 1) - 1;
  switch (periodo) {
    case "hoy": {
      const dia = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate());
      return { desde: dia, hasta: dia + MS_DIA - 1 };
    }
    case "ayer": {
      const dia = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate()) - MS_DIA;
      return { desde: dia, hasta: dia + MS_DIA - 1 };
    }
    case "ultimos_7_dias": {
      const dia = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate());
      return { desde: dia - 6 * MS_DIA, hasta: dia + MS_DIA - 1 };
    }
    case "ultimos_30_dias": {
      const dia = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate());
      return { desde: dia - 29 * MS_DIA, hasta: dia + MS_DIA - 1 };
    }
    case "este_mes": return { desde: inicio(0), hasta: fin(0) };
    case "mes_anterior": return { desde: inicio(-1), hasta: fin(-1) };
    case "ultimos_3_meses": return { desde: inicio(-2), hasta: fin(0) };
    case "ultimos_6_meses": return { desde: inicio(-5), hasta: fin(0) };
    case "ultimos_12_meses": return { desde: inicio(-11), hasta: fin(0) };
    case "este_anio": return { desde: Date.UTC(anio, 0, 1), hasta: Date.UTC(anio + 1, 0, 1) - 1 };
    case "anio_anterior": return { desde: Date.UTC(anio - 1, 0, 1), hasta: Date.UTC(anio, 0, 1) - 1 };
    case "personalizado": {
      if (!personalizado || !personalizado.desde || !personalizado.hasta) {
        throw new Error("El rango personalizado necesita desde y hasta");
      }
      const desde = new Date(`${personalizado.desde}T00:00:00.000Z`).getTime();
      const hasta = new Date(`${personalizado.hasta}T23:59:59.999Z`).getTime();
      if (Number.isNaN(desde) || Number.isNaN(hasta) || desde > hasta) {
        throw new Error("Rango personalizado inválido");
      }
      return { desde, hasta };
    }
    default: throw new Error("Período desconocido");
  }
}

/** Filtro SQL-amenable: se aplica en la consulta, nunca en JavaScript. */
function clausulaPeriodo(periodo, ahora, personalizado) {
  const r = rango(periodo, ahora, personalizado);
  return { sql: "fecha BETWEEN ? AND ?", parametros: [r.desde, r.hasta], ...r };
}

const MOVMIENTOS_REALES = new Set(["ingreso", "gasto", "pago_deuda"]);
const MOVMIENTOS_INTERNOS = new Set(["transferencia", "conversion", "aporte_meta", "retiro_meta"]);

/**
 * Saldos reales por cuenta. `equivalente` ya está en la moneda principal
 * con la tasa histórica de cada operación: nunca se recalcula aquí.
 * Los movimientos esperados/pendientes NO tocan el saldo real.
 */
function calcularSaldos(cuentas, movimientos, monedaPrincipal) {
  const principal = monedaPrincipal || "COP";
  const porCuenta = new Map();
  const porCuentaNativo = new Map();
  const monedaPorCuenta = new Map();
  for (const cuenta of cuentas || []) {
    const id = Number(cuenta.id);
    porCuenta.set(id, 0n);
    porCuentaNativo.set(id, big(cuenta.saldo_inicial));
    monedaPorCuenta.set(id, cuenta.moneda || principal);
    const monedaCuenta = cuenta.moneda || principal;
    const inicialPrincipal = cuenta.saldo_inicial_equivalente !== null
      && cuenta.saldo_inicial_equivalente !== undefined
      ? big(cuenta.saldo_inicial_equivalente)
      : monedaCuenta === principal ? big(cuenta.saldo_inicial) : 0n;
    porCuenta.set(id, inicialPrincipal);
  }
  const sinCuentaKey = "__sin_cuenta__";
  let sinCuenta = 0n;
  let reservado = 0n;
  let comprometido = 0n;
  let esperado = 0n;
  let ingresosReales = 0n;
  let gastosReales = 0n;

  const aplicarPrincipal = (cuentaId, valor) => {
    if (porCuenta.has(cuentaId)) porCuenta.set(cuentaId, porCuenta.get(cuentaId) + valor);
  };
  const aplicarNativo = (cuentaId, valor, monedaMovimiento) => {
    if (!porCuentaNativo.has(cuentaId)) return;
    if (monedaPorCuenta.get(cuentaId) !== monedaMovimiento) return;
    porCuentaNativo.set(cuentaId, porCuentaNativo.get(cuentaId) + valor);
  };

  for (const mov of movimientos || []) {
    const valor = big(mov.equivalente ?? (mov.moneda === principal ? mov.importe : 0));
    const valorNativo = big(mov.importe);
    const estado = mov.estado;
    if (estado === "cancelado" || estado === "anulado") continue;

    if (mov.tipo === "aporte_meta") { reservado += valor; continue; }
    if (mov.tipo === "retiro_meta") {
      // Un retiro libera la reserva de la meta. Si se indicó una cuenta de
      // destino, el dinero vuelve a esa cuenta: la operación interna no crea
      // dinero, sólo deja de estar reservado.
      reservado -= valor;
      const destino = Number(mov.cuenta_destino_id || mov.cuenta_id);
      if (porCuenta.has(destino)) {
        aplicarPrincipal(destino, valor);
        const monedaCuenta = monedaPorCuenta.get(destino);
        if (monedaCuenta === mov.moneda) {
          aplicarNativo(destino, valorNativo, mov.moneda);
        } else if (monedaCuenta === principal) {
          aplicarNativo(destino, valor, principal);
        }
      }
      continue;
    }
    if (mov.tipo === "transferencia") {
      const origen = Number(mov.cuenta_id);
      const destino = Number(mov.cuenta_destino_id);
      aplicarPrincipal(origen, -valor);
      aplicarNativo(origen, -valorNativo, mov.moneda);
      aplicarPrincipal(destino, valor);
      if (monedaPorCuenta.get(origen) === monedaPorCuenta.get(destino)
        && monedaPorCuenta.get(origen) === mov.moneda) {
        aplicarNativo(destino, valorNativo, mov.moneda);
      }
      if (!porCuenta.has(origen)) sinCuenta -= valor;
      if (!porCuenta.has(destino)) sinCuenta += valor;
      continue;
    }
    if (mov.tipo === "conversion") {
      // Las conversiones nuevas llevan `sentido`; las antiguas se infieren por
      // la recepción y por su clave de idempotencia, sin sumar dos veces la
      // pata inversa.
      const entrada = mov.sentido === "entrada"
        || (mov.sentido !== "salida" && (
          String(mov.descripcion || "").toLowerCase().startsWith("recepción")
          || String(mov.clave_idempotencia || "").startsWith("transfer-entrada:")
        ));
      const signo = entrada ? 1n : -1n;
      const cuentaId = Number(mov.cuenta_id);
      aplicarPrincipal(cuentaId, signo * valor);
      aplicarNativo(cuentaId, signo * valorNativo, mov.moneda);
      continue;
    }
    if (!MOVMIENTOS_REALES.has(mov.tipo)) continue;

    const positivo = mov.tipo === "ingreso";
    if (estado === "esperado") {
      esperado += positivo ? valor : -valor;
      continue;
    }
    if (estado === "pendiente") {
      comprometido += valor;
      continue;
    }
    // recibido / pagado = dinero efectivamente movido
    const firmado = positivo ? valor : -valor;
    const cuentaId = Number(mov.cuenta_id);
    aplicarPrincipal(cuentaId, firmado);
    aplicarNativo(cuentaId, positivo ? valorNativo : -valorNativo, mov.moneda);
    if (!porCuenta.has(cuentaId)) sinCuenta += firmado;
    if (positivo) ingresosReales += valor;
    else gastosReales += valor;
  }

  const totalCuentas = [...porCuenta.values()].reduce((a, b) => a + b, 0n);
  return {
    moneda: principal,
    porCuenta: Object.fromEntries([...porCuenta.entries()].map(([id, valor]) => [id, enteroJson(valor)])),
    porCuentaNativo: Object.fromEntries([...porCuentaNativo.entries()].map(([id, valor]) => [id, enteroJson(valor)])),
    monedaPorCuenta: Object.fromEntries([...monedaPorCuenta.entries()]),
    [sinCuentaKey]: enteroJson(sinCuenta),
    sinCuenta: enteroJson(sinCuenta),
    disponible: enteroJson(totalCuentas + sinCuenta - reservado),
    reservado: enteroJson(reservado),
    comprometido: enteroJson(comprometido),
    esperado: enteroJson(esperado),
    ingresosReales: enteroJson(ingresosReales),
    gastosReales: enteroJson(gastosReales),
    proyectado: enteroJson(totalCuentas + sinCuenta + esperado - comprometido - reservado),
  };
}

/**capacity = ingresos recibidos − gastos pagados − obligaciones pendientes.*/
function capacidadAhorro(saldos, obligacionesPendientes = [], metaMensual = null) {
  const ingresos = big(saldos.ingresosReales);
  const gastos = big(saldos.gastosReales);
  const obligaciones = (obligacionesPendientes || []).reduce(
    (total, o) => total + big(o.restante_equivalente ?? o.importe_equivalente ?? o.importe_real ?? o.importe_estimado), 0n,
  );
  const base = ingresos - gastos - obligaciones;
  const capacidad = base > 0n ? base : 0n;
  return {
    ingresos: enteroJson(ingresos),
    gastos: enteroJson(gastos),
    obligaciones: enteroJson(obligaciones),
    capacidad: enteroJson(capacidad),
    deficit: base < 0n ? enteroJson(-base) : 0,
    constante: metaMensual === null
      ? null
      : capacidad >= big(metaMensual),
  };
}

/** Cálculos automáticos de una meta de ahorro. */
function calcularMeta(meta, aportes, ahora = Date.now(), configuracion = null) {
  const objetivo = big(meta.objetivo);
  if (objetivo <= 0n) throw new Error("La meta necesita un objetivo mayor a cero");
  const aportado = (aportes || []).reduce((total, a) => {
    const valor = big(a.equivalente_meta ?? ((a.moneda || meta.moneda) === meta.moneda ? a.importe : 0));
    return a.tipo === "retiro" ? total - valor : total + valor;
  }, 0n);
  const aportadoPrincipal = (aportes || []).reduce((total, a) => {
    const valor = big(a.equivalente);
    return a.tipo === "retiro" ? total - valor : total + valor;
  }, 0n);
  const objetivoPrincipal = big(meta.objetivo_equivalente ?? objetivo);
  const restante = objetivo - aportado > 0n ? objetivo - aportado : 0n;
  const progreso = Number((aportado * 10000n) / objetivo) / 100;
  const dias = meta.fecha_objetivo
    ? Math.ceil((Number(meta.fecha_objetivo) - Number(ahora)) / MS_DIA)
    : null;
  const meses = dias === null ? null : dias / DIAS_POR_MES;
  const semanas = dias === null ? null : dias / DIAS_POR_SEMANA;
  const dividirArriba = (numerador, denominador) =>
    denominador > 0n ? (numerador + denominador - 1n) / denominador : null;
  const mensual = dias !== null && dias > 0
    ? dividirArriba(restante * BigInt(Math.round(DIAS_POR_MES * 1000)), BigInt(dias * 1000))
    : null;
  const semanal = dias !== null && dias > 0
    ? dividirArriba(restante * 7n, BigInt(dias)) : null;
  const diario = dias !== null && dias > 0
    ? dividirArriba(restante, BigInt(dias)) : null;
  const seguro = (valor) => valor === null ? null : enteroJson(valor);
  return {
    id: meta.id,
    objetivo: enteroJson(objetivo),
    ahorrado: enteroJson(aportado),
    objetivoPrincipal: enteroJson(objetivoPrincipal),
    ahorradoPrincipal: enteroJson(aportadoPrincipal),
    restante: enteroJson(restante),
    progreso: Math.max(0, Math.min(100, progreso)),
    diasRestantes: dias,
    mesesRestantes: meses === null ? null : Math.round(meses * 10) / 10,
    mensualNecesario: seguro(mensual),
    semanalNecesario: seguro(semanal),
    diarioNecesario: seguro(diario),
    completada: restante === 0n,
    vencida: dias !== null && dias < 0,
    moneda: meta.moneda,
  };
}

/** Estado de un presupuesto frente a los gastos reales del período. */
function estadoPresupuesto(presupuesto, gastos, umbrales = [50, 75, 90, 100]) {
  const limite = big(presupuesto.limite);
  const gastado = (gastos || []).reduce(
    (t, g) => t + big(g.importePresupuesto ?? g.importe ?? g.equivalente), 0n,
  );
  const disponible = limite - gastado;
  const porcentaje = limite > 0n ? Number((gastado * 10000n) / limite) / 100 : 0;
  const alcanzados = umbrales.filter((u) => porcentaje >= u);
  return {
    id: presupuesto.id,
    periodo: presupuesto.periodo,
    limite: enteroJson(limite),
    gastado: enteroJson(gastado),
    disponible: enteroJson(disponible),
    porcentaje,
    excedido: disponible < 0n,
    alertas: alcanzados,
    moneda: presupuesto.moneda,
  };
}

function normalizar(texto) {
  return String(texto || "").toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

/** Posibles duplicados: mismo día, importe, moneda y descripción normalizada. */
function detectarDuplicados(movimientos) {
  const grupos = new Map();
  for (const mov of movimientos || []) {
    if (mov.estado === "cancelado" || mov.estado === "anulado") continue;
    const clave = [
      iso(mov.fecha), mov.importe, mov.moneda, normalizar(mov.descripcion), mov.tipo,
    ].join("|");
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(mov.id);
  }
  return [...grupos.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([clave, ids]) => ({ clave, ids, motivo: "mismo día, importe, moneda y descripción" }));
}

/** Devuelve la siguiente ocurrencia de una frecuencia (día clampado a fin de mes). */
function siguienteFecha(fecha, frecuencia, personalizadaDias = null) {
  const d = new Date(Number(fecha));
  if (Number.isNaN(d.getTime())) throw new Error("Fecha inválida");
  const anio = d.getUTCFullYear();
  const mes = d.getUTCMonth();
  const dia = d.getUTCDate();
  const clave = (incrementoMeses) => {
    const ultimo = new Date(Date.UTC(anio, mes + incrementoMeses + 1, 0)).getUTCDate();
    return Date.UTC(anio, mes + incrementoMeses, Math.min(dia, ultimo));
  };
  switch (frecuencia) {
    case "semanal": return Number(fecha) + 7 * MS_DIA;
    case "quincenal": return Number(fecha) + 15 * MS_DIA;
    case "mensual": return clave(1);
    case "bimestral": return clave(2);
    case "trimestral": return clave(3);
    case "semestral": return clave(6);
    case "anual": return Date.UTC(anio + 1, mes, Math.min(dia, new Date(Date.UTC(anio + 1, mes + 1, 0)).getUTCDate()));
    case "personalizada": {
      const dias = Number(personalizadaDias);
      if (!Number.isInteger(dias) || dias <= 0) throw new Error("Frecuencia personalizada inválida");
      return Number(fecha) + dias * MS_DIA;
    }
    default: throw new Error("Frecuencia desconocida");
  }
}

/** Análisis 50/30/20 configurable y no obligatorio. */
function regla5020(ingresos, gastosPorCategoria, porcentajes = { necesidades: 50, deseos: 30, ahorro: 20 }) {
  const total = big(ingresos);
  if (total <= 0n) return { activa: false, motivo: "sin ingresos recibidos" };
  const partes = {
    necesidades: (total * BigInt(porcentajes.necesidades)) / 100n,
    deseos: (total * BigInt(porcentajes.deseos)) / 100n,
    ahorro: (total * BigInt(porcentajes.ahorro)) / 100n,
  };
  const gastoPorGrupo = { necesidades: 0n, deseos: 0n, ahorro: 0n };
  for (const fila of gastosPorCategoria || []) {
    const grupo = fila.grupo === "ahorro" ? "ahorro"
      : fila.grupo === "deseos" ? "deseos" : "necesidades";
    gastoPorGrupo[grupo] += big(fila.total);
  }
  return {
    activa: true,
    porcentajes,
    ingresos: enteroJson(total),
    objetivos: Object.fromEntries(Object.entries(partes).map(([k, v]) => [k, enteroJson(v)])),
    observado: Object.fromEntries(Object.entries(gastoPorGrupo).map(([k, v]) => [k, enteroJson(v)])),
    desviacion: Object.fromEntries(Object.entries(gastoPorGrupo).map(([k, v]) => [k, enteroJson(v - partes[k])])),
  };
}

function variacion(anterior, actual) {
  const a = big(anterior);
  const b = big(actual);
  if (a === 0n) return { absoluta: enteroJson(b), porcentaje: null };
  return {
    absoluta: enteroJson(b - a),
    porcentaje: Number(((b - a) * 10000n) / a) / 100,
  };
}

module.exports = {
  big, enteroJson, limitePositivo, iso, periodoDe, rango, clausulaPeriodo,
  calcularSaldos, capacidadAhorro, calcularMeta, estadoPresupuesto, normalizar,
  detectarDuplicados, siguienteFecha, regla5020, variacion, MS_DIA,
};

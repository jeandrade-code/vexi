// ============================================================
// Mis Finanzas — simulador de créditos determinista
// ------------------------------------------------------------
// Todas las tasas se convierten a una tasa efectiva por período con
// aritmética de coma fija BigInt (escala 10^12). No se usa Math.pow ni
// punto flotante en ningún cálculo monetario. La tabla de amortización
// es verificable: cada fila cuadra capital + intereses = saldo anterior.
// ============================================================
"use strict";

const dinero = require("./dinero");

const ESCALA = 10n ** 12n; // 12 decimales de precisión intermedia

// La tasa se introduce SIEMPRE como porcentaje ("18" = 18 % anual,
// "1.5" = 1.5 % mensual). Cero es válido para créditos sin intereses.
function escalar(texto) {
  const bruto = String(texto ?? "0").trim();
  if (/^[+-]?0+(?:[.,]0+)?$/.test(bruto)) return 0n;
  const t = dinero.tasa(bruto);
  return (t.numerador * ESCALA) / (t.denominador * 100n);
}

function potenciaEntera(base, exponente) {
  let resultado = ESCALA;
  let b = base;
  let n = BigInt(exponente);
  while (n > 0n) {
    if (n & 1n) resultado = (resultado * b) / ESCALA;
    b = (b * b) / ESCALA;
    n >>= 1n;
  }
  return resultado;
}

/** Raíz enésima de un número en coma fija, por búsqueda binaria exacta. */
function raiz(valor, n) {
  if (n === 1) return valor;
  if (n <= 0 || valor <= 0n) throw new Error("Tasa inválida");
  let bajo = 0n;
  let alto = valor > ESCALA ? valor : ESCALA;
  // 80 iteraciones bastan para agotar la precisión de 10^12.
  for (let i = 0; i < 80; i++) {
    const medio = (bajo + alto) / 2n;
    if (potenciaEntera(medio, n) <= valor) bajo = medio;
    else alto = medio;
    if (bajo + 1n >= alto) break;
  }
  return bajo;
}

/**
 * Convierte una tasa a efectiva por período.
 *.modalidad:
 *  - efectiva_anual: i_periodo = (1+IA)^(1/f) - 1
 *  - efectiva_mensual: i_periodo = (1+IM)^(f/12) - 1
 *  - nominal_anual: i_periodo = IN/f (capitalizable)
 */
function tasaPorPeriodo(tasaTexto, modalidad, frecuencia) {
  const f = Number(frecuencia);
  if (!Number.isInteger(f) || f <= 0 || f > 366) throw new Error("Frecuencia de pago inválida");
  const t = escalar(tasaTexto);
  if (t < 0n) throw new Error("La tasa no puede ser negativa");
  let factor;
  if (modalidad === "nominal_anual") {
    factor = ESCALA + t / BigInt(f);
  } else if (modalidad === "efectiva_anual") {
    factor = raiz(ESCALA + t, f);
  } else if (modalidad === "efectiva_mensual") {
    factor = potenciaEntera(raiz(ESCALA + t, 12), f);
  } else {
    throw new Error("Modalidad de tasa desconocida");
  }
  return factor - ESCALA;
}

function redondear(valor) {
  return dinero.dividirRedondeando(valor, ESCALA);
}

/**
 * @param {object} opciones
 *  importe: texto con imprenta original (p. ej. "5000000")
 *  moneda, tasa, modalidad, frecuencia, plazo, sistema ('frances'|'aleman')
 *  comisionInicial, segurosPorPeriodo: importes en la misma moneda
 *  extraordinarios: [{ periodo, importe, modo: 'reducir_cuota'|'reducir_plazo' }]
 *  configuracion: override de decimales por moneda
 */
function simular(opciones) {
  const o = opciones || {};
  const codigo = dinero.codigoMoneda(o.moneda || "COP");
  const configuracion = o.configuracion;
  const capital = dinero.aMenores(o.importe, codigo, configuracion);
  if (capital <= 0n) throw new Error("El importe debe ser mayor a cero");
  const plazo = Number(o.plazo);
  if (!Number.isInteger(plazo) || plazo <= 0 || plazo > 1200) throw new Error("Plazo inválido");
  const frecuencia = Number(o.frecuencia || 12);
  const i = tasaPorPeriodo(String(o.tasa ?? "0"), o.modalidad || "nominal_anual", frecuencia);
  const sistema = o.sistema || "frances";
  if (sistema !== "frances" && sistema !== "aleman") throw new Error("Sistema de amortización desconocido");

  const comisionInicial = o.comisionInicial
    ? dinero.aMenores(o.comisionInicial, codigo, configuracion) : 0n;
  const seguro = o.segurosPorPeriodo
    ? dinero.aMenores(o.segurosPorPeriodo, codigo, configuracion) : 0n;

  const extraordinarios = (o.extraordinarios || []).map((x, indice) => {
    const periodo = Number(x.periodo);
    if (!Number.isInteger(periodo) || periodo < 1 || periodo > plazo) {
      throw new Error(`Abono extraordinario ${indice + 1}: período inválido`);
    }
    const importe = dinero.aMenores(x.importe, codigo, configuracion);
    if (importe <= 0n) throw new Error(`Abono extraordinario ${indice + 1}: importe inválido`);
    const modo = x.modo || "reducir_plazo";
    if (modo !== "reducir_plazo" && modo !== "reducir_cuota") {
      throw new Error(`Abono extraordinario ${indice + 1}: modo inválido`);
    }
    return { periodo, importe, modo };
  });

  // Cuota base (sin seguros ni comisión): M = P*i/(1-(1+i)^-n)
  let cuotaBase;
  if (i === 0n) {
    cuotaBase = (capital * ESCALA) / BigInt(plazo);
  } else if (sistema === "aleman") {
    cuotaBase = (capital * ESCALA) / BigInt(plazo) + capital * i;
  } else {
    const crecimiento = potenciaEntera(ESCALA + i, plazo);
    const denominador = ESCALA - (ESCALA * ESCALA) / crecimiento;
    cuotaBase = (capital * ESCALA * i) / denominador;
  }

  let cuota = redondear(cuotaBase);
  let saldo = capital;
  let totalIntereses = 0n;
  let totalPagado = comisionInicial;
  let totalExtraordinarios = 0n;
  const tabla = [];

  for (let periodo = 1; periodo <= plazo && saldo > 0n; periodo++) {
    const interes = redondear(saldo * i);
    let abonoCapital = sistema === "aleman"
      ? redondear((capital * ESCALA) / BigInt(plazo))
      : cuota - interes;
    if (abonoCapital <= 0n) abonoCapital = saldo;
    if (abonoCapital > saldo || periodo === plazo) abonoCapital = saldo;

    const extras = extraordinarios.filter((x) => x.periodo === periodo);
    let extraordinario = 0n;
    for (const extra of extras) {
      const aplicado = extra.importe > saldo - abonoCapital ? saldo - abonoCapital : extra.importe;
      extraordinario += aplicado;
      totalExtraordinarios += aplicado;
      saldo -= aplicado;
      if (extra.modo === "reducir_cuota" && saldo > 0n) {
        const restantes = plazo - periodo;
        const numerador = saldo * ESCALA * i;
        const denominador = i === 0n
          ? ESCALA * BigInt(restantes)
          : ESCALA - (ESCALA * ESCALA) / potenciaEntera(ESCALA + i, restantes);
        cuota = redondear(denominador === 0n ? (saldo * ESCALA) / BigInt(restantes) : numerador / denominador);
      }
    }

    let pago = abonoCapital + interes + seguro + extraordinario;
    saldo -= abonoCapital;
    if (saldo < 0n) {
      pago += saldo; // ajuste del último pago
      abonoCapital += saldo;
      saldo = 0n;
    }
    totalIntereses += interes;
    totalPagado += pago;

    tabla.push({
      periodo,
      pago: dinero.aEnteroSeguro(pago),
      interes: dinero.aEnteroSeguro(interes),
      capital: dinero.aEnteroSeguro(abonoCapital + extraordinario),
      extraordinario: dinero.aEnteroSeguro(extraordinario),
      seguro: dinero.aEnteroSeguro(seguro),
      saldo: dinero.aEnteroSeguro(saldo),
    });
  }

  return {
    moneda: codigo,
    sistema,
    modalidad: o.modalidad || "nominal_anual",
    frecuencia,
    plazo,
    tasaTexto: String(o.tasa ?? "0"),
    tasaPeriodicaTexto: dinero.decimal(i, "COP", { COP: { decimales: 12 } }),
    cuotaInicial: dinero.aEnteroSeguro(cuota + seguro),
    comisionInicial: dinero.aEnteroSeguro(comisionInicial),
    totalIntereses: dinero.aEnteroSeguro(totalIntereses),
    totalExtraordinarios: dinero.aEnteroSeguro(totalExtraordinarios),
    totalPagado: dinero.aEnteroSeguro(totalPagado),
    capitalAmortizado: dinero.aEnteroSeguro(capital),
    tabla,
    supuestos: [
      "Simulación informativa: no es una oferta bancaria ni garantía de aprobación.",
      "Las tasas se convierten a efectiva por período con precisión de 12 decimales.",
      `Seguro por período: ${dinero.formatear(seguro, codigo, configuracion)}.`,
      `Comisión inicial: ${dinero.formatear(comisionInicial, codigo, configuracion)}.`,
      "Los abonos extraordinarios se aplican al final del período indicado.",
    ],
    formulas: {
      frances: "Cuota = Capital × i / (1 − (1+i)^−n)",
      aleman: "Abono capital = Capital / n; Cuota = Abono + Interés del saldo",
      conversionAnual: "i_período = (1 + i_anual)^(1/frecuencia) − 1",
    },
  };
}

function comparar(simulaciones) {
  if (!Array.isArray(simulaciones) || simulaciones.length < 2) {
    throw new Error("Se necesitan al menos dos simulaciones para comparar");
  }
  return simulaciones.map((s, indice) => ({
    indice: indice + 1,
    etiqueta: s.etiqueta || `Escenario ${indice + 1}`,
    cuota: s.cuotaInicial,
    totalIntereses: s.totalIntereses,
    totalPagado: s.totalPagado,
    plazo: s.plazo,
    moneda: s.moneda,
  }));
}

module.exports = { simular, comparar, tasaPorPeriodo, ESCALA };

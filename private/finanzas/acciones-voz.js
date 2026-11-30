// ============================================================
// Mis Finanzas — handler de las 8 acciones `fin_*` del catálogo
// ------------------------------------------------------------
// El clasificador sólo elige la acción; los parámetros se extraen
// AQUÍ con el intérprete local (`ia.interpretar`), sobre datos reales
// y sin SQL libre. Las escrituras exigen confirmación explícita: el
// engine ya valida el token de un solo uso antes de llamarnos.
// ============================================================
"use strict";

const { crearServicios } = require("./servicios");
const reglas = require("./lib/reglas");

const ACCIONES_FINANZAS = new Set([
  "fin_resumen",
  "fin_registrar_gasto",
  "fin_registrar_ingreso",
  "fin_pagar_ocurrencia",
  "fin_consultar_pagos",
  "fin_crear_meta",
  "fin_recomendaciones",
  "fin_capacidad_ahorro",
]);

/** Las operaciones que cambian datos requieren confirmación del usuario. */
const ESCRITURA = new Set([
  "fin_registrar_gasto",
  "fin_registrar_ingreso",
  "fin_pagar_ocurrencia",
  "fin_crear_meta",
]);

function loc(pares, lang) {
  return pares[lang === "en" ? "en" : "es"] || pares.es;
}

function limpiarParametros(parametros) {
  const salida = {};
  for (const [clave, valor] of Object.entries(parametros || {})) {
    if (valor === undefined || valor === null || valor === "") continue;
    if (/^(confirmar|confirmacionToken|agente|texto|origen|ahora)$/.test(clave)) continue;
    salida[clave] = valor;
  }
  return salida;
}

/** Extras de una meta dicha en una sola frase ("meta de ahorro para un viaje de 2.000.000"). */
function extraerMeta(frase, s) {
  const numeros = String(frase).match(/\d[\d.,]*/g) || [];
  const objetivo = numeros.length
    ? numeros.map((n) => Number(n.replace(/[.,\s]/g, ""))).sort((a, b) => b - a)[0]
    : null;
  const nombre = /para\s+(.+?)\s+(?:de|por)\s+\d/.exec(String(frase))?.[1]
    || /meta\s+(?:de\s+ahorro\s+)?(?:para|de)\s+(.+?)(?:\s+(?:de|por)\s+\d|$)/i.exec(String(frase))?.[1]
    || null;
  return {
    objetivo: objetivo ? String(objetivo) : null,
    nombre: nombre ? String(nombre).trim() : null,
    moneda: s.ctx.monedaPrincipal(s.db),
  };
}

/**
 * @param {object} db conexión real de Vexi
 * @param {object} opciones { accion, comando, parametros, texto, origen,
 *   confirmado, confirmacionToken, ahora, lang }
 * @returns {Promise<object>} { ok, respuesta?, pregunta?, requiereConfirmacion?, resumen? }
 */
async function manejar(db, opciones = {}) {
  const {
    accion, parametros = {}, texto = "", origen = "panel",
    confirmado = false, ahora, lang = "es",
  } = opciones;
  if (!ACCIONES_FINANZAS.has(accion)) {
    return { ok: false, error: `Acción financiera desconocida: ${accion}` };
  }
  const s = crearServicios(db);
  const instante = Number(ahora) || Date.now();
  const frase = String(texto || parametros.texto || "");
  const intencion = s.ia.interpretar(frase, db, { ahora: instante });
  const p = { ...(intencion.parametros || {}), ...limpiarParametros(parametros) };
  const moneda = p.moneda || s.ctx.monedaPrincipal(db);
  const f = (valor, codigo) => s.ctx.dinero.formatear(
    valor, codigo || moneda, s.ctx.configuracionMonedas(db),
  );

  const pedirConfirmacion = (resumen, pregunta) => ({
    ok: false,
    requiereConfirmacion: true,
    resumen,
    pregunta: pregunta || loc({
      es: `Voy a ${resumen}. ¿Confirmás?`,
      en: `I'm about to ${resumen}. Confirm?`,
    }, lang),
  });

  switch (accion) {
    case "fin_resumen": {
      const modo = p.modo || intencion.parametros?.modo;
      if (modo === "comparacion") {
        const c = s.reportes.comparar(db, "este_mes", "mes_anterior", instante);
        return {
          ok: true,
          respuesta: loc({
            es: `Este mes recibiste ${f(c.ingresos.actual)} y gastaste ${f(c.gastos.actual)}. El mes anterior fueron ${f(c.ingresos.anterior)} y ${f(c.gastos.anterior)}. Los gastos variaron ${f(c.gastos.absoluta)}.`,
            en: `This month you received ${f(c.ingresos.actual)} and spent ${f(c.gastos.actual)}. Last month they were ${f(c.ingresos.anterior)} and ${f(c.gastos.anterior)}. Expenses changed by ${f(c.gastos.absoluta)}.`,
          }, lang),
          datos: { comparacion: c },
        };
      }
      if (modo === "ranking_gastos") {
        const filas = s.reportes.evolucion(db, { periodo: p.periodo || "ultimos_12_meses", ahora: instante })
          .filter((m) => m.gastos > 0).sort((a, b) => b.gastos - a.gastos);
        if (!filas.length) {
          return {
            ok: true,
            respuesta: loc({
              es: "Todavía no hay gastos pagados en los últimos 12 meses.",
              en: "There are no paid expenses in the last 12 months yet.",
            }, lang),
            datos: { ranking: [] },
          };
        }
        const max = filas[0];
        return {
          ok: true,
          respuesta: loc({
            es: `El mes con más gastos pagados fue ${max.periodo}, con ${f(max.gastos)}.`,
            en: `The month with the most paid expenses was ${max.periodo}, at ${f(max.gastos)}.`,
          }, lang),
          datos: { ranking: filas },
        };
      }
      if (modo === "detalle") {
        const r = s.reportes.resumen(db, { periodo: p.periodo || "hoy", tipo: p.tipo, ahora: instante }, instante);
        const esIngreso = p.tipo === "ingreso";
        const total = esIngreso ? r.totales.ingresosRecibidos : r.totales.gastosPagados;
        return {
          ok: true,
          respuesta: loc({
            es: `${esIngreso ? "Recibiste" : "Gastaste"} ${f(total)} hoy, con ${r.totales.cantidadMovimientos} movimiento(s) confirmado(s).`,
            en: `${esIngreso ? "You received" : "You spent"} ${f(total)} today, across ${r.totales.cantidadMovimientos} confirmed transaction(s).`,
          }, lang),
          datos: { resumen: r, tipo: p.tipo, periodo: p.periodo },
        };
      }
      const r = s.reportes.resumen(db, { periodo: "este_mes", ahora: instante }, instante);
      return {
        ok: true,
        respuesta: loc({
          es: `Disponible ${f(r.saldos.disponible)}. Ingresos recibidos ${f(r.totales.ingresosRecibidos)}; gastos pagados ${f(r.totales.gastosPagados)}. Saldo proyectado ${f(r.saldos.proyectado)}.`,
          en: `Available ${f(r.saldos.disponible)}. Income received ${f(r.totales.ingresosRecibidos)}; expenses paid ${f(r.totales.gastosPagados)}. Projected balance ${f(r.saldos.proyectado)}.`,
        }, lang),
        datos: { resumen: r },
      };
    }

    case "fin_registrar_gasto":
    case "fin_registrar_ingreso": {
      const esGasto = accion === "fin_registrar_gasto";
      if (!p.importe) {
        return {
          ok: false,
          pregunta: loc({
            es: esGasto ? "¿Cuánto gastaste?" : "¿Cuánto recibiste?",
            en: esGasto ? "How much did you spend?" : "How much did you receive?",
          }, lang),
        };
      }
      const datos = {
        tipo: esGasto ? "gasto" : "ingreso",
        descripcion: p.descripcion || frase || (esGasto ? "Gasto" : "Ingreso"),
        importe: p.importe,
        moneda,
        fecha: p.fecha || new Date(instante).toISOString().slice(0, 10),
        categoria_id: p.categoria_id || null,
        cuenta_id: p.cuenta_id || null,
        estado: p.estado || (esGasto ? "pagado" : "recibido"),
        origen,
      };
      const resumen = `${datos.importe} ${moneda} · ${datos.descripcion} · ${datos.fecha}`;
      if (!confirmado) {
        return pedirConfirmacion(resumen, loc({
          es: esGasto
            ? `Voy a registrar un gasto de ${resumen}. ¿Confirmás?`
            : `Voy a registrar un ingreso de ${resumen}. ¿Confirmás?`,
          en: esGasto
            ? `Record an expense of ${resumen}. Confirm?`
            : `Record income of ${resumen}. Confirm?`,
        }, lang));
      }
      const creado = s.movimientos.crear(db, datos, { origen });
      if (creado.requiereTasa) return { ok: false, pregunta: creado.mensaje };
      if (creado.duplicado) {
        return { ok: true, respuesta: loc({
          es: "Ese movimiento ya estaba registrado.",
          en: "That transaction was already recorded.",
        }, lang) };
      }
      return {
        ok: true,
        respuesta: loc({
          es: `Registrado: ${f(creado.importe, creado.moneda)} el ${creado.fecha}.`,
          en: `Recorded: ${f(creado.importe, creado.moneda)} on ${creado.fecha}.`,
        }, lang),
        datos: { movimiento_id: creado.id },
      };
    }

    case "fin_pagar_ocurrencia": {
      let id = p.ocurrencia_id;
      if (!id && intencion.candidatos?.length === 1) id = intencion.candidatos[0].id;
      if (!id) {
        return {
          ok: false,
          pregunta: loc({
            es: intencion.ambiguedades?.length
              ? intencion.ambiguedades.join(" ")
              : "¿Qué obligación quieres marcar como pagada?",
            en: "Which recurring payment should I mark as paid?",
          }, lang),
          candidatos: intencion.candidatos || [],
        };
      }
      const oc = s.obligaciones.obtenerOcurrencia(db, id);
      if (!oc) return { ok: false, pregunta: "No encontré esa obligación." };
      if (oc.estado === "pagado") {
        return { ok: true, respuesta: `${oc.nombre} ya estaba pagada (${oc.periodo}).` };
      }
      const resumen = `${oc.nombre} — ${oc.periodo}`;
      if (!confirmado) return pedirConfirmacion(resumen, loc({
        es: `Voy a marcar ${resumen} como pagada. ¿Confirmás?`,
        en: `Mark ${resumen} as paid. Confirm?`,
      }, lang));
      const pagado = s.obligaciones.pagar(db, id, {}, { origen });
      if (pagado.requiereTasa) return { ok: false, pregunta: pagado.mensaje };
      if (pagado.duplicado) {
        return { ok: true, respuesta: "Ese pago ya estaba registrado." };
      }
      return {
        ok: true,
        respuesta: loc({
          es: `Pagada ${resumen}.`, en: `Paid ${resumen}.`,
        }, lang),
        datos: { ocurrencia_id: Number(id) },
      };
    }

    case "fin_consultar_pagos": {
      let ocurrencias = s.obligaciones.listarOcurrencias(db, {}, instante)
        .filter((o) => o.estado !== "cancelado" && o.estado !== "pagado");
      if (p.periodo === "este_mes") {
        const mes = reglas.periodoDe(instante);
        ocurrencias = ocurrencias.filter((o) => reglas.periodoDe(o.vencimiento) === mes);
      }
      const pendientes = ocurrencias.filter((o) => o.estado_calculado === "pendiente");
      const vencidas = ocurrencias.filter((o) => o.estado_calculado === "vencido");
      const total = ocurrencias.reduce(
        (suma, o) => suma + Number(o.importe_real ?? o.importe_estimado), 0,
      );
      const lista = ocurrencias.slice(0, 8).map((o) => {
        const importe = Number(o.importe_real ?? o.importe_estimado);
        return `${o.nombre} (${o.periodo}) ${f(importe, o.moneda)}`;
      });
      const detalle = lista.length ? ` ${lista.join("; ")}.` : "";
      return {
        ok: true,
        respuesta: loc({
          es: `Tienes ${pendientes.length} pago(s) pendiente(s) y ${vencidas.length} vencido(s), por ${f(total)}.${detalle}`,
          en: `You have ${pendientes.length} pending and ${vencidas.length} overdue payments, for ${f(total)}.${detalle}`,
        }, lang),
        datos: {
          pendientes: pendientes.length, vencidas: vencidas.length, comprometido: total,
          detalle: ocurrencias.map((o) => ({
            id: o.id, nombre: o.nombre, periodo: o.periodo,
            importe: Number(o.importe_real ?? o.importe_estimado), moneda: o.moneda,
            estado: o.estado_calculado, vencimiento: reglas.iso(o.vencimiento),
          })),
        },
      };
    }

    case "fin_crear_meta": {
      const extra = extraerMeta(frase, s);
      const nombre = p.nombre || extra.nombre;
      const objetivo = p.objetivo || extra.objetivo;
      if (!nombre || !objetivo || Number(objetivo) <= 0) {
        return {
          ok: false,
          pregunta: loc({
            es: "Dime el nombre de la meta y cuánto necesitas. Por ejemplo: «meta de ahorro para un viaje de 2.000.000».",
            en: "Tell me the goal name and how much you need. For example: 'savings goal for a trip of 2,000,000'.",
          }, lang),
          faltan: { nombre: !nombre, objetivo: !objetivo || Number(objetivo) <= 0 },
        };
      }
      const ahorrado = p.ahorrado && Number(p.ahorrado) > 0 ? p.ahorrado : 0;
      const datos = {
        nombre, objetivo, moneda,
        ahorrado,
        fecha_objetivo: p.fecha_objetivo || null,
        prioridad: p.prioridad || "media",
      };
      const resumen = `${nombre} · ${f(objetivo, moneda)}`;
      if (!confirmado) return pedirConfirmacion(resumen, loc({
        es: `Voy a crear la meta ${resumen}. ¿Confirmás?`,
        en: `Create the goal ${resumen}. Confirm?`,
      }, lang));
      const meta = s.metas.crear(db, datos, { origen });
      return {
        ok: true,
        respuesta: loc({
          es: `Meta creada: ${resumen}.`, en: `Goal created: ${resumen}.`,
        }, lang),
        datos: { meta_id: meta.id },
      };
    }

    case "fin_recomendaciones": {
      const primeras = s.ia.recomendaciones(db, instante).recomendaciones.slice(0, 3);
      if (!primeras.length) {
        return { ok: true, respuesta: loc({
          es: "Aún no hay datos suficientes para darte una recomendación.",
          en: "There isn't enough data for a recommendation yet.",
        }, lang) };
      }
      return {
        ok: true,
        respuesta: primeras.map((r) => `${r.titulo}: ${r.texto}`).join(" "),
        datos: { recomendaciones: primeras },
      };
    }

    case "fin_capacidad_ahorro": {
      const r = s.reportes.resumen(db, { periodo: "este_mes", ahora: instante }, instante);
      return {
        ok: true,
        respuesta: loc({
          es: `Con datos confirmados te quedan ${f(r.capacidad.capacidad)} después de gastos pagados y obligaciones pendientes.`,
          en: `With confirmed data you have ${f(r.capacidad.capacidad)} left after paid expenses and pending bills.`,
        }, lang),
        datos: { capacidad: r.capacidad.capacidad },
      };
    }

    default:
      return { ok: false, error: `Acción financiera no soportada: ${accion}` };
  }
}

module.exports = { manejar, ACCIONES_FINANZAS, ESCRITURA };

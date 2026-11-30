// ============================================================
// Mis Finanzas — IA con datos reales, sin credenciales y sin SQL libre
// ------------------------------------------------------------
// La capa local siempre funciona. Si se inyecta un proveedor, sólo
// recibe un resumen agregado y sanitizado: nunca claves, notas largas
// ni acceso a la base de datos. Las operaciones se proponen como
// acciones tipadas, nunca como SQL.
// ============================================================
"use strict";

const ctx = require("./contexto");
const reglas = require("../lib/reglas");
const reportes = require("./reportes");
const movimientos = require("./movimientos");
const obligaciones = require("./obligaciones");
const metasServicio = require("./metas");

/** Sólo normaliza acentos y espacios: conserva separadores de importe y fechas. */
function plano(texto) {
  return String(texto || "").toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ").trim();
}

/**
 * Extrae la fecha dicha ANTES del importe. Sin esto, "hace 5 días gasté
 * 500.000" interpretaba el 5 como el gasto. Devuelve también una copia
 * del texto sin la expresión temporal para que el importe sea inequívoco.
 */
function fechaDicha(texto, ahora) {
  const normal = plano(texto);
  const dia = new Date(Number(ahora));
  const inicio = Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth(), dia.getUTCDate());
  const sumarDias = (n) => new Date(inicio + n * reglas.MS_DIA).toISOString().slice(0, 10);
  const sumarMeses = (n) => new Date(Date.UTC(
    dia.getUTCFullYear(), dia.getUTCMonth() + n, dia.getUTCDate(),
  )).toISOString().slice(0, 10);
  const patrones = [
    [/\bpasado manana\b/, () => sumarDias(2)],
    [/\bmanana\b/, () => sumarDias(1)],
    [/\banteayer\b/, () => sumarDias(-2)],
    [/\bayer\b/, () => sumarDias(-1)],
    [/\bhoy\b/, () => sumarDias(0)],
    [/\bhace\s+(\d+)\s+(dia|dias|semana|semanas|mes|meses)\b/, (n, unidad) => {
      const cantidad = Number(n);
      if (/^semana/.test(unidad)) return sumarDias(-7 * cantidad);
      if (/^mes/.test(unidad)) return sumarMeses(-cantidad);
      return sumarDias(-cantidad);
    }],
    [/\ben\s+(\d+)\s+(dia|dias|semana|semanas|mes|meses)\b/, (n, unidad) => {
      const cantidad = Number(n);
      if (/^semana/.test(unidad)) return sumarDias(7 * cantidad);
      if (/^mes/.test(unidad)) return sumarMeses(cantidad);
      return sumarDias(cantidad);
    }],
    [/\b(\d{4}-\d{2}-\d{2})\b/, (iso) => iso],
  ];
  for (const [patron, resolver] of patrones) {
    const hallazgo = patron.exec(normal);
    if (!hallazgo) continue;
    const fecha = resolver(hallazgo[1], hallazgo[2]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) continue;
    const futuro = fecha > new Date(inicio).toISOString().slice(0, 10);
    return {
      fecha, futuro,
      textoLimpio: normal.replace(hallazgo[0], " ").replace(/\s+/g, " ").trim(),
    };
  }
  return { fecha: null, futuro: false, textoLimpio: normal };
}

/**
 * Importe escrito en el texto, buscando sólo después de quitar la fecha.
 * Si el usuario dice cuántas cosas compró y después el total («compré 10
 * muñecos y en total se me fueron 123,000»), manda el total explícito: el
 * número de unidades no es el importe.
 */
function numero(textoLimpio) {
  const texto = String(textoLimpio || "");
  const total = /\b(?:en\s+total|total|se\s+me\s+fueron|se\s+me\s+fue|por\s+un\s+total\s+de|un\s+total\s+de|me\s+costaron|me\s+costo|costaron)\b[^0-9]{0,40}(\d[\d.,\s]*\d|\d)/i.exec(texto);
  const coincidencia = total || texto.match(/\d[\d.,\s]*\d|\d/);
  if (!coincidencia) return null;
  return (total ? coincidencia[1] : coincidencia[0]).trim();
}

function monedaDicha(textoLimpio, principal) {
  const normal = String(textoLimpio || "");
  if (/\b(usd|dolar|dolares)\b/.test(normal)) return "USD";
  if (/\b(eur|euro|euros)\b/.test(normal)) return "EUR";
  if (/\b(mxn|peso mexicano)\b/.test(normal)) return "MXN";
  if (/\b(gbp|libra|libras)\b/.test(normal)) return "GBP";
  if (/\b(cop|peso|pesos)\b/.test(normal)) return "COP";
  return principal;
}

/** Alias hablados de categorías sembradas. */
function categoriaDicha(textoLimpio, categorias) {
  const alias = [
    [/alquiler|arriendo|renta/, "Arriendo"],
    [/internet|wifi|servicio/, "Servicios"],
    [/taxi|uber|bus|metro|gasolina/, "Transporte"],
    [/mercado|supermercado|almuerzo|comida|restaurante/, "Alimentación"],
    [/juguete|munec/, "Compras"],
    [/netflix|spotify|suscripcion/, "Suscripciones"],
  ];
  for (const [patron, nombre] of alias) {
    if (patron.test(String(textoLimpio || ""))) {
      const encontrada = categorias.find((c) => plano(c.nombre) === plano(nombre));
      if (encontrada) return encontrada;
    }
  }
  return categorias.find((c) => String(textoLimpio || "").includes(plano(c.nombre))) || null;
}

function quitarAcentos(texto) {
  return reglas.normalizar(texto);
}

/** Instantánea AGREGADA y sanitizada: suficiente para responder, sin secretos. */
function datosParaIA(db, filtros = {}, ahora = ctx.ahora()) {
  const resumen = reportes.resumen(db, { periodo: "este_mes", ahora }, ahora);
  const comparacion = reportes.comparar(db, "este_mes", "mes_anterior", ahora);
  const liquidos = reportes.filasFiltradas(db, { desde: ahora - 90 * reglas.MS_DIA, hasta: ahora, limite: 5000 });
  return {
    moneda: resumen.moneda,
    periodo: "este_mes",
    generado_en: new Date(ahora).toISOString(),
    datos_confirmados: {
      dinero_disponible: resumen.saldos.disponible,
      dinero_reservado_metas: resumen.saldos.reservado,
      ingresos_recibidos: resumen.totales.ingresosRecibidos,
      gastos_pagados: resumen.totales.gastosPagados,
      balance_neto: resumen.totales.balanceNeto,
      por_categoria: resumen.graficos.porCategoria.map((c) => ({
        categoria: c.categoria, total: c.total,
      })),
      obligaciones_pendientes: resumen.obligaciones.pendientes,
      obligaciones_vencidas: resumen.obligaciones.vencidas,
      comprometido: resumen.obligaciones.comprometido,
      metas: resumen.metas,
      capacidad_ahorro: resumen.capacidad.capacidad,
    },
    datos_estimados: {
      ingresos_esperados: resumen.totales.ingresosEsperados,
      proyeccion_dinero: resumen.saldos.proyectado,
      variacion_gastos_vs_mes_anterior: comparacion.gastos,
    },
    informacion_faltante: [
      resumen.totales.ingresosEsperados === 0 ? "No hay ingresos esperados registrados." : null,
      resumen.obligaciones.pendientes === 0 && resumen.obligaciones.vencidas === 0
        ? "No hay obligaciones pendientes registradas." : null,
      resumen.metas.activas === 0 ? "No hay metas activas." : null,
    ].filter(Boolean),
    contexto_reciente: liquidos.slice(0, 40).map((m) => ({
      fecha: new Date(m.fecha).toISOString().slice(0, 10),
      tipo: m.tipo, descripcion: m.descripcion.slice(0, 80),
      importe: m.importe, moneda: m.moneda, equivalente: m.equivalente, estado: m.estado,
    })),
    reglas_usadas: [
      "Los ingresos esperados no suman al saldo real.",
      "Las obligaciones pendientes no descuentan el saldo real hasta su pago.",
      "Las transferencias y aportes entre cuentas propias no son gastos de consumo.",
      "Las conversiones usan la tasa histórica guardada en cada operación.",
    ],
  };
}

/** Recomendaciones deterministas: cada cifra dice de dónde sale. */
function recomendaciones(db, ahora = ctx.ahora()) {
  const resumen = reportes.resumen(db, { periodo: "este_mes", ahora }, ahora);
  const comparacion = reportes.comparar(db, "este_mes", "mes_anterior", ahora);
  const salida = [];

  const aumentos = comparacion.porCategoria.filter((c) => c.variacion.absoluta > 0);
  if (aumentos.length) {
    const mayor = aumentos[0];
    salida.push({
      tipo: "aumento_categoria",
      titulo: "Gasto en aumento",
      texto: `Esta mes esa categoría aumentó ${mayor.actual - mayor.anterior} ${resumen.moneda} frente al mes anterior (${mayor.variacion.porcentaje ?? "n/d"} %).`,
      cifras: { actual: mayor.actual, anterior: mayor.anterior, variacion: mayor.variacion },
      origen: "SUM(equivalente) de movimientos pagados agrupados por categoría, este mes vs mes anterior.",
      categoria_id: mayor.categoria_id,
    });
  }

  const suscripciones = obligaciones.listarOcurrencias(db, { recurrente_id: 0 }, ahora);
  const activas = db.prepare(`
    SELECT r.id, r.nombre, r.importe_estimado, r.moneda,
      (SELECT COUNT(*) FROM fin_ocurrencias o WHERE o.recurrente_id = r.id AND o.estado = 'pagado') AS pagos
    FROM fin_recurrentes r
    WHERE r.estado = 'activa' AND r.nombre LIKE '%uscrip%' OR r.estado = 'activa' AND r.categoria_id IN
      (SELECT id FROM fin_categorias WHERE nombre = 'Suscripciones')
  `).all();
  for (const s of activas) {
    salida.push({
      tipo: "suscripcion_activa",
      titulo: `Suscripción activa: ${s.nombre}`,
      texto: `Sigue generando pagos (${s.pagos} registrados). Importe estimado ${s.importe_estimado} ${s.moneda}.`,
      cifras: { pagos: s.pagos, importe: s.importe_estimado },
      origen: "fin_recurrentes activas + conteo de fin_ocurrencias pagadas.",
    });
  }

  const deficit = resumen.graficos.evolucion.filter((m) => m.balance < 0);
  if (deficit.length) {
    salida.push({
      tipo: "meses_deficit",
      titulo: "Meses con déficit",
      texto: `${deficit.length} período(s) con gastos pagados superiores a ingresos recibidos.`,
      cifras: deficit.map((m) => ({ periodo: m.periodo, balance: m.balance })),
      origen: "Agregación mensual de ingresos recibidos menos gastos pagados.",
    });
  }

  const duplicados = reglas.detectarDuplicados(
    reportes.filasFiltradas(db, { desde: ahora - 90 * reglas.MS_DIA, hasta: ahora, limite: 5000 }),
  );
  if (duplicados.length) {
    salida.push({
      tipo: "posibles_duplicados",
      titulo: "Posibles movimientos duplicados",
      texto: `${duplicados.length} grupo(s) con misma fecha, importe, moneda y descripción. Revísalos antes de anular.`,
      cifras: duplicados.map((d) => d.ids),
      origen: "Comparación de fecha/importe/moneda/descripción normalizada en los últimos 90 días.",
    });
  }

  salida.push({
    tipo: "capacidad_ahorro",
    titulo: "Capacidad estimada de ahorro",
    texto: `Con los datos confirmados del período quedan ${resumen.capacidad.capacidad} ${resumen.moneda} después de gastos pagados y obligaciones pendientes.`,
    cifras: {
      ingresos: resumen.capacidad.ingresos, gastos: resumen.capacidad.gastos,
      obligaciones: resumen.capacidad.obligaciones, capacidad: resumen.capacidad.capacidad,
    },
    origen: "Ingresos recibidos − gastos pagados − ocurrencias pendientes/vencidas.",
  });

  const metas = metasServicio.listar(db, { estado: "activa" });
  for (const meta of metas) {
    const calculo = metasServicio.calcular(db, meta.id, ahora);
    if (calculo.mensualNecesario !== null && resumen.capacidad.capacidad < calculo.mensualNecesario) {
      salida.push({
        tipo: "meta_inviable",
        titulo: `Meta con esfuerzo alto: ${meta.nombre}`,
        texto: `Necesitas ${calculo.mensualNecesario} ${meta.moneda}/mes y la capacidad confirmada es ${resumen.capacidad.capacidad}. Ajusta fecha u objetivo.`,
        cifras: calculo,
        origen: "Objetivo − ahorrado, repartido en los días restantes frente a capacidad de ahorro real.",
      });
    }
  }

  return {
    generadasEn: new Date(ahora).toISOString(),
    moneda: resumen.moneda,
    recomendaciones: salida,
    aviso: "Análisis basado en tus datos locales. No es asesoramiento financiero profesional ni garantía de resultados.",
  };
}

/** Intenciones en lenguaje natural → acciones tipadas con parámetros validados. */
function interpretar(texto, db, opciones = {}) {
  const normal = quitarAcentos(texto);
  const ahora = opciones.ahora || ctx.ahora();
  const esConsulta = /\?$/.test(String(texto).trim()) || /^(cuanto|cuantos|que|como|cual|muestra|dime|necesito saber|estoy|puedo|me alcanza)/.test(normal);

  const mencionaGasto = /(gasto|gaste|gastar|gastare|pague|compre|comprar|almuerzo|transporte|mercado)/.test(normal);
  const pideRegistro = /(registra|anota|guarda|apunta|anotame|registrame)/.test(normal);
  const gastoImplicito = /(gaste|gasto|gastar|gastare|pague|compre|comprar|pagu[ée]|gast[ée]|compr[ée])/.test(normal) && !!numero(normal);
  if (mencionaGasto && (pideRegistro || gastoImplicito)) {
    const temporal = fechaDicha(texto, ahora);
    const importe = numero(temporal.textoLimpio);
    const categorias = db.prepare("SELECT id, nombre FROM fin_categorias WHERE tipo = 'gasto'").all();
    const mencionada = categoriaDicha(temporal.textoLimpio, categorias);
    const ambiguedades = [];
    if (!importe) ambiguedades.push("No se identificó el importe.");
    if (!mencionada) ambiguedades.push("No se identificó la categoría.");
    // Sin fecha explícita la orden se refiere a hoy; una fecha futura es una
    // obligación esperada, no un gasto ya pagado.
    const fechaRelativa = temporal.fecha || new Date(ahora).toISOString().slice(0, 10);
    const moneda = monedaDicha(temporal.textoLimpio, ctx.monedaPrincipal(db));
    return {
      tipo: ambiguedades.length ? "ambiguo" : "operacion",
      accion: "fin_registrar_gasto",
      parametros: {
        importe, moneda, categoria_id: mencionada?.id || null,
        descripcion: String(texto).trim(), fecha: fechaRelativa,
        estado: temporal.futuro ? "pendiente" : "pagado",
      },
      requiereConfirmacion: true,
      ambiguedades,
      resumen: importe && mencionada
        ? `${importe} ${moneda} en ${mencionada.nombre} (${fechaRelativa}${temporal.futuro ? ", pendiente" : ""})`
        : null,
    };
  }

  const mencionaIngreso = /(recibi|recibe|recibire|recibir|ingreso|salario|pago recibido)/.test(normal);
  const pideRegistroIngreso = /(registra|anota|guarda|apunta|registrame|anotame)/.test(normal)
    || (/(recibi|recibire|recibir)/.test(normal) && !!numero(fechaDicha(texto, ahora).textoLimpio));
  if (mencionaIngreso && pideRegistroIngreso) {
    const temporal = fechaDicha(texto, ahora);
    const importe = numero(temporal.textoLimpio);
    const moneda = monedaDicha(temporal.textoLimpio, ctx.monedaPrincipal(db));
    const fecha = temporal.fecha || new Date(ahora).toISOString().slice(0, 10);
    // Igual que en gastos: la voz sólo puede proponer categorías de ingreso.
    const categorias = db.prepare("SELECT id, nombre FROM fin_categorias WHERE tipo = 'ingreso'").all();
    const mencionada = categoriaDicha(temporal.textoLimpio, categorias);
    return {
      tipo: importe ? "operacion" : "ambiguo",
      accion: "fin_registrar_ingreso",
      parametros: {
        importe, descripcion: String(texto).trim(), fecha, moneda,
        categoria_id: mencionada?.id || null,
        // Un ingreso futuro es esperado: nunca entra al saldo real.
        estado: temporal.futuro ? "esperado" : "recibido",
      },
      requiereConfirmacion: true,
      ambiguedades: importe ? [] : ["Falta el importe recibido."],
      resumen: importe
        ? `${importe} ${moneda}${mencionada ? ` en ${mencionada.nombre}` : ""} (${fecha}${temporal.futuro ? ", esperado" : ""})`
        : null,
    };
  }

  if (/(marca|pagar|pague|ya pago|pago)/.test(normal)
      && /(pagad|vencid|obligacion|cuenta|internet|arriendo|alquiler|renta)/.test(normal)) {
    const ocurrencias = obligaciones.listarOcurrencias(db, {}, ahora);
    const gruposAlias = [
      ["alquiler", "arriendo", "renta"],
      ["internet", "wifi"],
    ];
    const coincide = (o) => {
      const nombre = quitarAcentos(o.nombre).toLowerCase();
      return nombre.split(" ").some((palabra) => {
        if (palabra.length <= 3) return false;
        const grupo = gruposAlias.find((g) => g.includes(palabra)) || [palabra];
        return grupo.some((termino) => normal.includes(termino));
      });
    };
    let coincidencias = ocurrencias.filter(coincide);
    // Una plantilla mensual genera muchas ocurrencias futuras. Si el usuario
    // no dio el período, se queda con la más urgente; la confirmación muestra
    // siempre el período elegido para poder rechazarla.
    const isoDicha = /\b(\d{4}-\d{2}-\d{2})\b/.exec(plano(texto))?.[1];
    if (isoDicha && coincidencias.length > 1) {
      const porFecha = coincidencias.filter((o) => reglas.iso(o.vencimiento) === isoDicha);
      if (porFecha.length) coincidencias = porFecha;
    }
    if (coincidencias.length > 1) {
      const urgentes = coincidencias.filter(
        (o) => o.estado_calculado === "vencido" || o.estado_calculado === "pendiente",
      );
      const candidatas = urgentes.length ? urgentes : coincidencias;
      // "Ya pagué el alquiler" significa el período actual, no el último
      // vencimiento de una plantilla que genera cuotas futuras.
      const mesActual = reglas.periodoDe(ahora);
      const delMes = candidatas.filter((o) => reglas.periodoDe(o.vencimiento) === mesActual);
      const elegidas = delMes.length ? delMes : candidatas;
      coincidencias = [elegidas.slice().sort((a, b) => a.vencimiento - b.vencimiento)[0]];
    }
    if (coincidencias.length !== 1) {
      return {
        tipo: "ambiguo", accion: "fin_pagar_ocurrencia", parametros: {},
        requiereConfirmacion: true,
        ambiguedades: coincidencias.length === 0
          ? ["No encontré una obligación con ese nombre."]
          : [`Hay ${coincidencias.length} obligaciones que coinciden; dime cuál.`,
             ...coincidencias.map((c) => `${c.nombre} (${c.periodo})`)],
        candidatos: coincidencias.map((c) => ({ id: c.id, nombre: c.nombre, periodo: c.periodo, importe: c.importe_estimado })),
      };
    }
    return {
      tipo: "operacion", accion: "fin_pagar_ocurrencia",
      parametros: { ocurrencia_id: coincidencias[0].id },
      requiereConfirmacion: true,
      ambiguedades: [],
      resumen: `${coincidencias[0].nombre} — ${coincidencias[0].importe_estimado} ${coincidencias[0].moneda}`,
    };
  }

  if (/(crear|crea|hacer|haz).*(meta|ahorrar)/.test(normal) || /meta de ahorro/.test(normal)) {
    return {
      tipo: "conversacion", accion: "fin_crear_meta", parametros: {},
      requiereConfirmacion: true,
      preguntas: [
        "¿Para qué quieres ahorrar?",
        "¿Cuánto dinero necesitas aproximadamente?",
        "¿Para cuándo lo necesitas?",
        "¿Ya tienes algo ahorrado?",
      ],
      ambiguedades: ["La meta no se crea hasta confirmar los datos."],
    };
  }

  // Comparación del mes actual contra el anterior: el usuario pide una
  // lectura, no un movimiento. Se resuelve con reportes reales.
  if (/(respecto al anterior|respecto del anterior|comparad[oa]? con|vs\.?\s*mes anterior|contra el mes anterior|este mes.*anterior)/.test(normal)
      && /(finanza|gasto|ingreso|balance|manejad)/.test(normal)) {
    return {
      tipo: "consulta", accion: "fin_resumen",
      parametros: { modo: "comparacion", periodo: "este_mes", comparar: "mes_anterior" },
      requiereConfirmacion: false, ambiguedades: [],
    };
  }
  // Ranking histórico de gasto por mes.
  if (/(que| cual|cuando).*(mes).*(gasto|gastado|gaste|mas dinero|más dinero)/.test(normal)
      || /mes con mas gastos|mes en que gaste mas/.test(normal)) {
    return {
      tipo: "consulta", accion: "fin_resumen",
      parametros: { modo: "ranking_gastos", periodo: "ultimos_12_meses" },
      requiereConfirmacion: false, ambiguedades: [],
    };
  }
  // Consultas de today: el importe debe salir de movimientos confirmados.
  if (/\bhoy\b/.test(normal) && /(recibi|recibido|ingreso|ingresos)/.test(normal)) {
    return {
      tipo: "consulta", accion: "fin_resumen",
      parametros: { modo: "detalle", periodo: "hoy", tipo: "ingreso" },
      requiereConfirmacion: false, ambiguedades: [],
    };
  }
  if (/\bhoy\b/.test(normal) && /(gaste|gasto|gastado|gastos)/.test(normal)) {
    return {
      tipo: "consulta", accion: "fin_resumen",
      parametros: { modo: "detalle", periodo: "hoy", tipo: "gasto" },
      requiereConfirmacion: false, ambiguedades: [],
    };
  }
  if (/(cuanto|cuanta).*(ahorrar|ahorro|disponible|queda)/.test(normal) || /capacidad.*ahorro/.test(normal)) {
    return { tipo: "consulta", accion: "fin_capacidad_ahorro", parametros: {}, requiereConfirmacion: false, ambiguedades: [] };
  }
  if (/(pendiente|vencen|vencida|obligacion|gasto fijo|que tengo que pagar|que me falta|falta por pagar)/.test(normal)) {
    return {
      tipo: "consulta", accion: "fin_consultar_pagos",
      parametros: { modo: "pendientes", periodo: /este mes|este ano/.test(normal) ? "este_mes" : "actual" },
      requiereConfirmacion: false, ambiguedades: [],
    };
  }
  if (/(recomend|consejo|gastando mas|ahorrar)/.test(normal)) {
    return { tipo: "consulta", accion: "fin_recomendaciones", parametros: {}, requiereConfirmacion: false, ambiguedades: [] };
  }
  if (esConsulta || /(balance|gaste|gasto|finanzas)/.test(normal)) {
    return { tipo: "consulta", accion: "fin_resumen", parametros: {}, requiereConfirmacion: false, ambiguedades: [] };
  }
  return { tipo: "no_reconocido", accion: null, parametros: {}, requiereConfirmacion: false, ambiguedades: [] };
}

/** Prompt listo para un proveedor inyectado; sin claves ni SQL. */
function construirPrompt(db, pregunta, datos) {
  const snapshot = datos || datosParaIA(db);
  return [
    "Eres el asesor financiero local de Vexi. Usa SOLO los datos siguientes.",
    "Diferencia datos confirmados, estimados y faltantes. No inventes cifras.",
    "No des consejos genéricos; explica de dónde sale cada número.",
    "No eres asesor financiero profesional y no garantizas resultados.",
    "Nunca reveles credenciales ni sugieras ejecutar SQL.",
    JSON.stringify({ pregunta: String(pregunta).slice(0, 1000), datos: snapshot }, null, 2),
  ].join("\n");
}

/** Respuesta local enriquecida, construida sólo con agregaciones reales. */
function respuestaLocal(db, intencion, ahora) {
  const moneda = ctx.monedaInformes(db);
  const configuracion = ctx.configuracionMonedas(db);
  const f = (valor) => ctx.dinero.formatear(valor, moneda, configuracion);
  const p = intencion.parametros || {};
  if (intencion.accion === "fin_resumen" && p.modo === "comparacion") {
    const c = reportes.comparar(db, "este_mes", "mes_anterior", ahora);
    return {
      texto: `Este mes recibiste ${f(c.ingresos.actual)} y gastaste ${f(c.gastos.actual)}. El mes anterior fueron ${f(c.ingresos.anterior)} y ${f(c.gastos.anterior)}. Variación: ${f(c.gastos.absoluta)} en gastos.`,
      datos: { comparacion: c },
    };
  }
  if (intencion.accion === "fin_resumen" && p.modo === "ranking_gastos") {
    const filas = reportes.evolucion(db, { periodo: p.periodo || "ultimos_12_meses", ahora })
      .filter((m) => m.gastos > 0).sort((a, b) => b.gastos - a.gastos);
    if (!filas.length) return { texto: "Todavía no hay gastos pagados en los últimos 12 meses.", datos: {} };
    const max = filas[0];
    return {
      texto: `El mes con más gastos pagados fue ${max.periodo}, con ${f(max.gastos)}.`,
      datos: { ranking: filas },
    };
  }
  if (intencion.accion === "fin_resumen" && p.modo === "detalle") {
    const r = reportes.resumen(db, { periodo: p.periodo || "hoy", tipo: p.tipo, ahora }, ahora);
    const esIngreso = p.tipo === "ingreso";
    const total = esIngreso ? r.totales.ingresosRecibidos : r.totales.gastosPagados;
    return {
      texto: `${esIngreso ? "Recibiste" : "Gastaste"} ${f(total)} hoy, con ${r.totales.cantidadMovimientos} movimiento(s) confirmado(s).`,
      datos: { resumen: r },
    };
  }
  if (intencion.accion === "fin_capacidad_ahorro") {
    const r = reportes.resumen(db, { periodo: "este_mes", ahora }, ahora);
    return {
      texto: `Con datos confirmados te quedan ${f(r.capacidad.capacidad)} después de gastos y obligaciones pendientes.`,
      datos: { capacidad: r.capacidad.capacidad },
    };
  }
  if (intencion.accion === "fin_consultar_pagos") {
    const r = reportes.resumen(db, { periodo: "este_mes", ahora }, ahora);
    return {
      texto: `Tienes ${r.obligaciones.pendientes} pago(s) pendiente(s) y ${r.obligaciones.vencidas} vencido(s), por ${f(r.obligaciones.comprometido)}.`,
      datos: { obligaciones: r.obligaciones },
    };
  }
  if (intencion.accion === "fin_recomendaciones") {
    const rec = recomendaciones(db, ahora).recomendaciones[0];
    return {
      texto: rec ? `${rec.titulo}: ${rec.texto}` : "No hay suficientes datos para una recomendación.",
      datos: { recomendacion: rec || null },
    };
  }
  const r = reportes.resumen(db, { periodo: "este_mes", ahora }, ahora);
  return {
    texto: `Disponible ${f(r.saldos.disponible)}. Ingresos recibidos ${f(r.totales.ingresosRecibidos)}, gastos pagados ${f(r.totales.gastosPagados)}, balance ${f(r.totales.balanceNeto)}.`,
    datos: { resumen: r },
  };
}

/**
 * Respuesta local determinista. Si se inyecta `opciones.llm`, se le pasa
 * UNICAMENTE el prompt sanitizado; si falla, se cae a la respuesta local.
 */
async function responder(db, pregunta, opciones = {}) {
  const ahora = opciones.ahora || ctx.ahora();
  const snapshot = datosParaIA(db, {}, ahora);
  if (typeof opciones.llm === "function") {
    try {
      const texto = await opciones.llm(construirPrompt(db, pregunta, snapshot));
      if (texto && String(texto).trim()) {
        return { texto: String(texto).trim(), origen: "proveedor_ia", datos: snapshot };
      }
    } catch { /* caer a la respuesta local */ }
  }
  const intencion = interpretar(pregunta, db, { ahora });
  const respuesta = respuestaLocal(db, intencion, ahora);
  return {
    texto: `${respuesta.texto} Datos: confirmados y estimados. No es asesoramiento financiero.`,
    origen: "local", datos: { ...snapshot, ...respuesta.datos }, intencion,
  };
}

module.exports = {
  datosParaIA, recomendaciones, interpretar, responder, construirPrompt,
};

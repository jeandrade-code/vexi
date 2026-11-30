// ============================================================
// Mis Finanzas — informes, comparaciones y exportaciones
// ------------------------------------------------------------
// SQL filtra y JavaScript agrega con BigInt, con la moneda de
// visualización elegida. Nunca se suman importes de monedas distintas
// sin conversión: se usa `equivalente` (tasa histórica de cada operación).
// ============================================================
"use strict";

const ctx = require("./contexto");
const reglas = require("../lib/reglas");
const movimientos = require("./movimientos");
const metasServicio = require("./metas");
const obligaciones = require("./obligaciones");
const presupuestos = require("./presupuestos");
const cuentasServicio = require("./cuentas-categorias");

const ENCABEZADOS = [
  "id", "fecha", "tipo", "descripcion", "categoria_id", "importe", "moneda",
  "equivalente", "moneda_principal", "tasa_id", "tasa_texto",
  "tasa_operacion_texto", "grupo_id", "sentido", "cuenta_id",
  "cuenta_destino_id", "metodo_pago", "estado", "etiquetas", "notas", "origen",
];

function enteroSeguro(valor) {
  return reglas.enteroJson(BigInt(valor ?? 0));
}

function csv(valor) {
  if (valor === null || valor === undefined) return "";
  // Las cadenas que una hoja de cálculo podría ejecutar se fuerzan a texto.
  // Los IDs y las fechas numéricas conservan su tipo y su valor.
  const texto = typeof valor === "string" && /^\s*[=+\-@]/.test(valor)
    ? `'${valor}` : String(valor);
  const escapado = texto.replace(/"/g, '""');
  return /[",\r\n]/.test(escapado) ? `"${escapado}"` : escapado;
}

function filasFiltradas(db, filtros, opciones = {}) {
  const { sqlWhere, valores } = movimientos.construirFiltros(filtros);
  const solicitado = Number(filtros.limite || 20000);
  const limite = opciones.completo === true ? null
    : Math.min(Number.isFinite(solicitado) && solicitado > 0 ? solicitado : 20000, 50000);
  const total = BigInt(db.prepare(`
    SELECT COUNT(*) AS n FROM fin_movimientos ${sqlWhere}
  `).get(...valores).n || 0);
  const consulta = `
    SELECT ${ENCABEZADOS.join(",")} FROM fin_movimientos ${sqlWhere}
    ORDER BY fecha DESC, id DESC${limite === null ? "" : " LIMIT ?"}
  `;
  const filas = limite === null
    ? db.prepare(consulta).all(...valores)
    : db.prepare(consulta).all(...valores, limite);
  Object.defineProperties(filas, {
    total: { value: reglas.enteroJson(total), enumerable: false },
    limite: { value: limite === null ? reglas.enteroJson(total) : limite, enumerable: false },
    truncado: { value: limite !== null && total > BigInt(filas.length), enumerable: false },
  });
  return filas;
}

function totales(db, filtros) {
  const { sqlWhere, valores } = movimientos.construirFiltros(filtros);
  const filas = db.prepare(`
    SELECT tipo, estado, CAST(equivalente AS TEXT) AS equivalente
    FROM fin_movimientos ${sqlWhere}
  `).all(...valores);
  let ingresosRecibidos = 0n;
  let ingresosEsperados = 0n;
  let gastosPagados = 0n;
  let gastosPendientes = 0n;
  let movimientosInternos = 0n;
  for (const fila of filas) {
    const equivalente = BigInt(fila.equivalente);
    if (fila.tipo === "ingreso" && ["recibido", "pagado"].includes(fila.estado)) {
      ingresosRecibidos += equivalente;
    } else if (fila.tipo === "ingreso" && fila.estado === "esperado") {
      ingresosEsperados += equivalente;
    } else if (["gasto", "pago_deuda"].includes(fila.tipo)
      && ["pagado", "recibido"].includes(fila.estado)) {
      gastosPagados += equivalente;
    } else if (["gasto", "pago_deuda"].includes(fila.tipo) && fila.estado === "pendiente") {
      gastosPendientes += equivalente;
    } else if (["transferencia", "conversion", "aporte_meta", "retiro_meta"].includes(fila.tipo)) {
      movimientosInternos += equivalente;
    }
  }
  return {
    movimientos: reglas.enteroJson(BigInt(filas.length)),
    ingresos_recibidos: reglas.enteroJson(ingresosRecibidos),
    ingresos_esperados: reglas.enteroJson(ingresosEsperados),
    gastos_pagados: reglas.enteroJson(gastosPagados),
    gastos_pendientes: reglas.enteroJson(gastosPendientes),
    movimientos_internos: reglas.enteroJson(movimientosInternos),
  };
}

function porCategoria(db, filtros = {}) {
  // La distribución de gasto usa sólo operaciones efectivas; los pagos de
  // deuda forman parte del gasto real y no se excluyen por usar otro tipo.
  // Cada movimiento se imputa una sola vez a la categoría raíz: los gastos
  // de una categoría hija forman parte del total de su categoría padre.
  const { sqlWhere, valores } = movimientos.construirFiltros({
    ...filtros,
    tipos: ["gasto", "pago_deuda"],
    estados: ["pagado", "recibido"],
  }, "m");
  const filas = db.prepare(`
    WITH RECURSIVE ascendientes(categoria_id, ancestro_id) AS (
      SELECT id, id FROM fin_categorias
      UNION
      SELECT a.categoria_id, p.id
      FROM ascendientes a
      JOIN fin_categorias actual ON actual.id = a.ancestro_id
      JOIN fin_categorias p ON p.id = actual.padre_id
    )
    SELECT a.ancestro_id AS categoria_id, c.nombre AS categoria, c.padre_id,
           CAST(m.equivalente AS TEXT) AS equivalente,
           CASE WHEN m.moneda = ? THEN 1 ELSE 0 END AS en_moneda_principal
    FROM fin_movimientos m
    LEFT JOIN ascendientes a ON a.categoria_id = m.categoria_id
    LEFT JOIN fin_categorias c ON c.id = a.ancestro_id
    ${sqlWhere ? `${sqlWhere} AND` : "WHERE"} (a.ancestro_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM fin_categorias padre
      WHERE padre.id = a.ancestro_id AND padre.padre_id IS NOT NULL
    ))
  `).all(ctx.monedaInformes(db), ...valores);
  const categorias = new Map();
  for (const fila of filas) {
    const actual = categorias.get(fila.categoria_id) || {
      categoria_id: fila.categoria_id,
      categoria: fila.categoria,
      padre_id: fila.padre_id,
      movimientos: 0n,
      total: 0n,
      en_moneda_principal: 0n,
    };
    actual.movimientos += 1n;
    actual.total += BigInt(fila.equivalente);
    actual.en_moneda_principal += BigInt(fila.en_moneda_principal);
    categorias.set(fila.categoria_id, actual);
  }
  return [...categorias.values()]
    .sort((a, b) => a.total === b.total ? 0 : a.total > b.total ? -1 : 1)
    .map((f) => ({
      categoria_id: f.categoria_id,
      categoria: f.categoria,
      padre_id: f.padre_id,
      movimientos: reglas.enteroJson(f.movimientos),
      total: reglas.enteroJson(f.total),
      en_moneda_principal: reglas.enteroJson(f.en_moneda_principal),
    }));
}

function evolucion(db, filtros = {}) {
  const { sqlWhere, valores } = movimientos.construirFiltros(filtros);
  const filas = db.prepare(`
    SELECT strftime('%Y-%m', fecha / 1000, 'unixepoch') AS periodo,
           tipo, estado, CAST(equivalente AS TEXT) AS equivalente
    FROM fin_movimientos ${sqlWhere}
  `).all(...valores);
  const periodos = new Map();
  for (const fila of filas) {
    const actual = periodos.get(fila.periodo) || { ingresos: 0n, gastos: 0n };
    const equivalente = BigInt(fila.equivalente);
    if (fila.tipo === "ingreso" && ["recibido", "pagado"].includes(fila.estado)) {
      actual.ingresos += equivalente;
    } else if (["gasto", "pago_deuda"].includes(fila.tipo)
      && ["pagado", "recibido"].includes(fila.estado)) {
      actual.gastos += equivalente;
    }
    periodos.set(fila.periodo, actual);
  }
  return [...periodos.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([periodo, f]) => ({
    periodo,
    ingresos: reglas.enteroJson(f.ingresos),
    gastos: reglas.enteroJson(f.gastos),
    balance: reglas.enteroJson(f.ingresos - f.gastos),
  }));
}

function porMoneda(db, filtros = {}) {
  const { sqlWhere, valores } = movimientos.construirFiltros(filtros);
  const filas = db.prepare(`
    SELECT moneda, CAST(importe AS TEXT) AS importe,
           CAST(equivalente AS TEXT) AS equivalente
    FROM fin_movimientos ${sqlWhere}
  `).all(...valores);
  const monedas = new Map();
  for (const fila of filas) {
    const actual = monedas.get(fila.moneda) || {
      moneda: fila.moneda,
      movimientos: 0n,
      importe_original: 0n,
      equivalente_principal: 0n,
    };
    actual.movimientos += 1n;
    actual.importe_original += BigInt(fila.importe);
    actual.equivalente_principal += BigInt(fila.equivalente);
    monedas.set(fila.moneda, actual);
  }
  return [...monedas.values()]
    .sort((a, b) => a.equivalente_principal === b.equivalente_principal
      ? 0 : a.equivalente_principal > b.equivalente_principal ? -1 : 1)
    .map((f) => ({
      moneda: f.moneda,
      movimientos: reglas.enteroJson(f.movimientos),
      importe_original: reglas.enteroJson(f.importe_original),
      equivalente_principal: reglas.enteroJson(f.equivalente_principal),
    }));
}

/** Rango mensual de presupuestos para un filtro que puede abarcar varios meses. */
function rangoPresupuestos(filtros, ahora) {
  if (filtros.desde && filtros.hasta) {
    const desde = Date.parse(String(filtros.desde).length === 7
      ? `${filtros.desde}-01T00:00:00Z` : String(filtros.desde));
    const hasta = Date.parse(String(filtros.hasta).length === 7
      ? `${filtros.hasta}-01T00:00:00Z` : String(filtros.hasta));
    if (!Number.isNaN(desde) && !Number.isNaN(hasta)) {
      return { desde: reglas.periodoDe(desde), hasta: reglas.periodoDe(hasta) };
    }
  }
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(filtros.periodo || ""))) {
    return { desde: filtros.periodo, hasta: filtros.periodo };
  }
  if (filtros.periodo && filtros.periodo !== "personalizado") {
    const rango = reglas.rango(filtros.periodo, ahora, filtros.personalizado);
    return { desde: reglas.periodoDe(rango.desde), hasta: reglas.periodoDe(rango.hasta) };
  }
  const periodo = reglas.periodoDe(ahora);
  return { desde: periodo, hasta: periodo };
}

function resumen(db, filtros = {}, ahora = ctx.ahora()) {
  const rangoFiltros = { ...filtros };
  if (rangoFiltros.periodo && !rangoFiltros.desde) {
    const r = reglas.rango(rangoFiltros.periodo, ahora, rangoFiltros.personalizado);
    rangoFiltros.desde = r.desde;
    rangoFiltros.hasta = r.hasta;
    delete rangoFiltros.periodo;
  }
  // Las fechas ISO nunca se convierten con Number(): el filtro y las
  // obligaciones comparan el mismo epoch, incluyendo todo el día final.
  if (rangoFiltros.desde !== undefined && rangoFiltros.desde !== null) {
    rangoFiltros.desde = movimientos.fechaValida(rangoFiltros.desde);
  }
  if (rangoFiltros.hasta !== undefined && rangoFiltros.hasta !== null) {
    rangoFiltros.hasta = movimientos.fechaFinDia(rangoFiltros.hasta);
  }
  const t = totales(db, rangoFiltros);
  const cuentas = cuentasServicio.prepararCuentas(
    db, db.prepare("SELECT * FROM fin_cuentas WHERE activa = 1").all(),
  );
  const todos = db.prepare("SELECT * FROM fin_movimientos WHERE estado NOT IN ('anulado','cancelado')").all();
  const saldos = reglas.calcularSaldos(cuentas, todos, ctx.monedaPrincipal(db));
  let ocurrencias = obligaciones.listarTodasOcurrencias(db, {}, ahora)
    .filter((o) => o.estado !== "pagado" && o.estado !== "cancelado"
      && !["pagado", "cancelado"].includes(o.estado_calculado));
  if (rangoFiltros.desde !== undefined && rangoFiltros.hasta !== undefined) {
    const desde = rangoFiltros.desde;
    const hasta = rangoFiltros.hasta;
    ocurrencias = ocurrencias.filter((o) => Number(o.vencimiento) >= desde && Number(o.vencimiento) <= hasta);
  }
  const principal = ctx.monedaPrincipal(db);
  const obligacionesPendientes = ocurrencias.map((ocurrencia) => {
    const estimadoPrincipal = ocurrencia.importe_equivalente !== null
      && ocurrencia.importe_equivalente !== undefined
      ? reglas.big(ocurrencia.importe_equivalente)
      : reglas.big(ctx.importeEnMoneda(db, {
        importe: ocurrencia.importe_estimado,
        moneda: ocurrencia.moneda,
        fecha: ocurrencia.vencimiento,
        destino: principal,
      }).importe || 0);
    const pagadoPrincipal = reglas.big(ocurrencia.importe_pagado_equivalente || 0);
    const restante = estimadoPrincipal > pagadoPrincipal
      ? estimadoPrincipal - pagadoPrincipal : 0n;
    return {
      ...ocurrencia,
      importe_equivalente: reglas.enteroJson(estimadoPrincipal),
      restante_equivalente: reglas.enteroJson(restante),
    };
  });
  const capacidad = reglas.capacidadAhorro(saldos, obligacionesPendientes);
  const metas = metasServicio.listar(db, { estado: "activa" }).map((meta) => ({
    ...meta, ...metasServicio.calcular(db, meta.id, ahora),
  }));
  return {
    periodo: filtros.periodo || "personalizado",
    moneda: ctx.monedaPrincipal(db),
    monedaInformes: ctx.monedaInformes(db),
    generadoEn: ahora,
    totales: {
      ingresosRecibidos: t.ingresos_recibidos,
      ingresosEsperados: t.ingresos_esperados,
      gastosPagados: t.gastos_pagados,
      gastosPendientes: t.gastos_pendientes,
      balanceNeto: reglas.enteroJson(
        reglas.big(t.ingresos_recibidos) - reglas.big(t.gastos_pagados),
      ),
      movimientosInternos: t.movimientos_internos,
      cantidadMovimientos: t.movimientos,
    },
    saldos,
    capacidad,
    obligaciones: {
      pendientes: obligacionesPendientes.filter((o) => o.estado_calculado === "pendiente").length,
      proximas: obligacionesPendientes.filter((o) => o.estado_calculado === "proximo").length,
      vencidas: obligacionesPendientes.filter((o) => o.estado_calculado === "vencido").length,
      comprometido: reglas.enteroJson(obligacionesPendientes.reduce(
        (suma, o) => suma + reglas.big(o.restante_equivalente), 0n,
      )),
    },
    metas: {
      activas: metas.length,
      totalAhorrado: reglas.enteroJson(metas.reduce(
        (suma, m) => suma + reglas.big(m.ahorradoPrincipal ?? m.ahorrado), 0n,
      )),
      totalObjetivo: reglas.enteroJson(metas.reduce(
        (suma, m) => suma + reglas.big(m.objetivoPrincipal ?? m.objetivo), 0n,
      )),
      progresoPromedio: metas.length
        ? Math.round(metas.reduce((suma, m) => suma + m.progreso, 0) / metas.length * 10) / 10 : 0,
    },
    presupuestos: presupuestos.estados(db, rangoPresupuestos(filtros, ahora)),
    graficos: {
      evolucion: evolucion(db, rangoFiltros),
      porCategoria: porCategoria(db, rangoFiltros),
      porMoneda: porMoneda(db, rangoFiltros),
    },
  };
}

/** La variación conserva su forma; el informe necesita además los extremos. */
function metricaComparada(anterior, actual) {
  return {
    actual: Number(actual),
    anterior: Number(anterior),
    ...reglas.variacion(anterior, actual),
  };
}

function comparar(db, periodoActual, periodoAnterior, ahora = ctx.ahora()) {
  const uno = totales(db, { periodo: periodoActual, ahora });
  const dos = totales(db, { periodo: periodoAnterior, ahora });
  const catActual = Object.fromEntries(porCategoria(db, { periodo: periodoActual, ahora }).map((f) => [f.categoria_id, f.total]));
  const catAnterior = Object.fromEntries(porCategoria(db, { periodo: periodoAnterior, ahora }).map((f) => [f.categoria_id, f.total]));
  const ids = [...new Set([...Object.keys(catActual), ...Object.keys(catAnterior)])];
  const porCategoriaComparada = ids.map((id) => ({
    categoria_id: id === "null" ? null : Number(id),
    actual: catActual[id] || 0,
    anterior: catAnterior[id] || 0,
    variacion: reglas.variacion(catAnterior[id] || 0, catActual[id] || 0),
  })).sort((a, b) => Math.abs(b.variacion.absoluta) - Math.abs(a.variacion.absoluta));
  return {
    periodos: { actual: periodoActual, anterior: periodoAnterior },
    ingresos: metricaComparada(dos.ingresos_recibidos, uno.ingresos_recibidos),
    gastos: metricaComparada(dos.gastos_pagados, uno.gastos_pagados),
    balance: metricaComparada(
      Number(dos.ingresos_recibidos) - Number(dos.gastos_pagados),
      Number(uno.ingresos_recibidos) - Number(uno.gastos_pagados),
    ),
    porCategoria: porCategoriaComparada,
    nota: "Los períodos pueden tener distinta duración; la variación es absoluta y porcentual.",
  };
}

function regla5020(db, filtros = {}, ahora = ctx.ahora()) {
  const activa = ctx.configuracion(db, "FIN_REGLA_5020", "1") === "1";
  if (!activa) return { activa: false, motivo: "Análisis desactivado en configuración" };
  let grupos = {};
  try { grupos = JSON.parse(ctx.configuracion(db, "FIN_GRUPOS_5020", "{}")); } catch { grupos = {}; }
  const porDefecto = {
    necesidades: ["Alimentación", "Transporte", "Vivienda", "Servicios", "Salud", "Educación", "Deudas"],
    deseos: ["Entretenimiento", "Compras", "Viajes", "Mascotas", "Suscripciones", "Tecnología"],
    ahorro: [],
  };
  const mapa = {};
  for (const [grupo, nombres] of Object.entries({ ...porDefecto, ...grupos })) {
    for (const nombre of nombres) mapa[nombre] = grupo;
  }
  const filas = porCategoria(db, { ...filtros, tipo: "gasto" }).map((f) => ({
    total: f.total, grupo: mapa[f.categoria] || "deseos",
  }));
  const t = totales(db, filtros);
  return reglas.regla5020(t.ingresos_recibidos, filas, {
    necesidades: Number(ctx.configuracion(db, "FIN_5020_NECESIDADES", 50)),
    deseos: Number(ctx.configuracion(db, "FIN_5020_DESEOS", 30)),
    ahorro: Number(ctx.configuracion(db, "FIN_5020_AHORRO", 20)),
  });
}

/** Librerías ya instaladas para el chat: se cargan por ruta, sin arrancar ese servicio. */
function libreriaChat(nombre) {
  const { createRequire } = require("node:module");
  const path = require("node:path");
  const req = createRequire(path.join(__dirname, "..", "..", "..", "apps", "chat", "generarArchivo.js"));
  return req(nombre);
}

function textoPlano(valor) {
  return String(valor ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "-");
}

function fechaLegible(valor) {
  if (!valor) return "";
  return new Date(Number(valor)).toISOString().slice(0, 10);
}

async function exportarExcel(filas, meta) {
  const ExcelJS = libreriaChat("exceljs");
  const libro = new ExcelJS.Workbook();
  libro.creator = "Vexi — Mis Finanzas";
  libro.created = new Date();
  const hoja = libro.addWorksheet("Movimientos");
  hoja.columns = ENCABEZADOS.map((clave) => ({ header: clave, key: clave, width: clave === "descripcion" || clave === "notas" ? 34 : 16 }));
  hoja.getCell("A1").value = meta.titulo;
  hoja.getCell("A2").value = "Generado";
  hoja.getCell("B2").value = meta.generado;
  hoja.getCell("A3").value = "Período";
  hoja.getCell("B3").value = meta.periodo;
  hoja.getCell("A4").value = "Moneda de visualización";
  hoja.getCell("B4").value = meta.moneda;
  hoja.getCell("A5").value = "Criterios";
  hoja.getCell("B5").value = meta.criterios;
  hoja.getRow(1).font = { bold: true, size: 14 };
  hoja.getRow(7).font = { bold: true };
  for (const fila of filas) {
    hoja.addRow(Object.fromEntries(ENCABEZADOS.map((clave) => [
      clave, ["fecha"].includes(clave) ? fechaLegible(fila[clave]) : fila[clave],
    ])));
  }
  return Buffer.from(await libro.xlsx.writeBuffer());
}

async function exportarPdf(filas, meta) {
  const PDFDocument = libreriaChat("pdfkit");
  const doc = new PDFDocument({ size: "A4", margin: 36 });
  const chunks = [];
  const listo = new Promise((resolver, rechazar) => {
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolver(Buffer.concat(chunks)));
    doc.on("error", rechazar);
  });
  const columnas = [
    { clave: "fecha", ancho: 70, titulo: "Fecha" },
    { clave: "tipo", ancho: 62, titulo: "Tipo" },
    { clave: "descripcion", ancho: 190, titulo: "Descripcion" },
    { clave: "estado", ancho: 60, titulo: "Estado" },
    { clave: "importe", ancho: 70, titulo: "Importe" },
    { clave: "moneda", ancho: 40, titulo: "Moneda" },
    { clave: "equivalente", ancho: 70, titulo: "Equiv." },
  ];
  doc.fontSize(14).text("Vexi - Mis Finanzas");
  doc.fontSize(9).text(`Generado: ${meta.generado}  |  Periodo: ${meta.periodo}  |  Moneda: ${meta.moneda}`);
  doc.moveDown(0.5).text(`Criterios: ${meta.criterios.slice(0, 300)}`, { width: 520 });
  doc.moveDown(0.5);
  const cabeceraY = doc.y;
  let x = doc.page.margins.left;
  for (const columna of columnas) {
    doc.font("Helvetica-Bold").text(columna.titulo, x, cabeceraY, { width: columna.ancho, lineBreak: false });
    x += columna.ancho;
  }
  doc.y = cabeceraY + 16;
  let anterior = "";
  for (const fila of filas) {
    if (doc.y > doc.page.height - 60) {
      doc.addPage();
      let px = doc.page.margins.left;
      for (const columna of columnas) {
        doc.font("Helvetica-Bold").text(columna.titulo, px, doc.y, { width: columna.ancho, lineBreak: false });
        px += columna.ancho;
      }
      doc.y += 16;
    }
    const y = doc.y;
    x = doc.page.margins.left;
    const valores = {
      ...fila, fecha: fechaLegible(fila.fecha),
      descripcion: textoPlano(fila.descripcion).slice(0, 48),
      estado: textoPlano(fila.estado),
    };
    for (const columna of columnas) {
      doc.font("Helvetica").text(String(valores[columna.clave] ?? ""), x, y, { width: columna.ancho, lineBreak: false });
      x += columna.ancho;
    }
    doc.y = y + 13;
    anterior = valores.descripcion;
  }
  if (!filas.length) doc.font("Helvetica").text("Sin movimientos para los filtros indicados.");
  doc.moveDown().fontSize(8).text(
    `Movimientos: ${filas.length}. Importes en unidades menores de cada moneda; equivalente en ${meta.moneda}.`,
    { width: 520 },
  );
  doc.end();
  return listo;
}

/** CSV, Excel y PDF reales: el archivo se genera, no se simula. */
async function exportar(db, filtros = {}, formato = "csv") {
  const limpios = { ...filtros };
  delete limpios.formato;
  delete limpios.limite;
  const filas = filasFiltradas(db, { ...limpios, limite: filtros.limite });
  const moneda = ctx.monedaInformes(db);
  const periodo = limpios.periodo || "personalizado";
  const meta = {
    titulo: "Mis Finanzas — Vexi",
    generado: new Date().toISOString(),
    periodo,
    moneda,
    criterios: JSON.stringify(limpios),
  };
  const nombre = `finanzas-${String(periodo).replace(/[^a-zA-Z0-9_-]/g, "_")}-${Date.now()}`;
  if (formato === "csv") {
    const lineas = [
      [meta.titulo], ["Generado", meta.generado], ["Período", periodo],
      ["Moneda de visualización", moneda], ["Criterios", meta.criterios], [],
      ENCABEZADOS, ...filas.map((f) => ENCABEZADOS.map((c) => f[c])),
    ];
    const contenido = lineas.map((fila) => fila.map(csv).join(",")).join("\r\n");
    return {
      nombre: `${nombre}.csv`, mime: "text/csv; charset=utf-8", filas: filas.length,
      total: filas.total, truncado: filas.truncado,
      contenido,
      // La API entrega un binario real; `contenido` se conserva para los
      // consumidores internos que necesitan inspeccionar el CSV sin descargarlo.
      archivo: Buffer.from(contenido, "utf8"),
    };
  }
  if (formato === "excel" || formato === "xlsx") {
    return {
      nombre: `${nombre}.xlsx`, filas: filas.length,
      mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      archivo: await exportarExcel(filas, meta),
    };
  }
  if (formato === "pdf") {
    return {
      nombre: `${nombre}.pdf`, mime: "application/pdf", filas: filas.length,
      archivo: await exportarPdf(filas, meta),
    };
  }
  throw new Error("Formato de exportación no soportado (csv, excel, pdf)");
}

module.exports = {
  resumen, comparar, exportar, totales, porCategoria, evolucion, porMoneda,
  regla5020, filasFiltradas, ENCABEZADOS,
};

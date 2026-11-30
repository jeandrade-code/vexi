// ============================================================
// Mis Finanzas — gastos fijos, ocurrencias y pagos
// ------------------------------------------------------------
// La plantilla recurrente y cada ocurrencia son entidades distintas:
// editar la plantilla NUNCA reescribe el historial de pagos.
// ============================================================
"use strict";

const ctx = require("./contexto");
const movimientos = require("./movimientos");
const reglas = require("../lib/reglas");
const categoriasTipo = require("../lib/categoria-tipo");
const fechasGlobales = require("../../organizacion/fechas");
const crearTraductor = require("../../../database/i18n-db");

const FRECUENCIAS = ["semanal", "quincenal", "mensual", "bimestral", "trimestral", "semestral", "anual", "personalizada"];
const ESTADOS = ["activa", "pausada", "cancelada", "finalizada"];

function fecha(valor, nombre = "fecha") {
  if (valor === null || valor === undefined || valor === "") throw new Error(`${nombre} requerida`);
  const f = new Date(valor);
  if (Number.isNaN(f.getTime())) throw new Error(`${nombre} inválida`);
  return f.getTime();
}

function validar(db, datos, parcial = false) {
  if (!parcial || datos.nombre !== undefined) {
    if (!String(datos.nombre || "").trim()) throw new Error("Nombre requerido");
  }
  if (!parcial || datos.frecuencia !== undefined) {
    if (!FRECUENCIAS.includes(datos.frecuencia)) throw new Error("Frecuencia inválida");
    if (datos.frecuencia === "personalizada") {
      const dias = Number(datos.dias_personalizada);
      if (!Number.isInteger(dias) || dias <= 0) throw new Error("La frecuencia personalizada necesita un intervalo entero de días");
    }
  }
  if (!parcial || datos.tipo !== undefined) {
    if (!["gasto", "ingreso"].includes(datos.tipo)) throw new Error("Tipo inválido");
  }
  if (datos.importe_estimado !== undefined && !ctx.dinero.aMenores(datos.importe_estimado, datos.moneda || ctx.monedaPrincipal(db))) {
    throw new Error("El importe debe ser mayor a cero");
  }
  categoriasTipo.validarCategoriaParaTipo(db, datos.categoria_id, datos.tipo);
  if (datos.cuenta_id) {
    if (!db.prepare("SELECT 1 FROM fin_cuentas WHERE id = ?").get(Number(datos.cuenta_id))) {
      throw new Error("Cuenta inexistente");
    }
  }
  const recordatorios = datos.recordatorios === undefined
    ? [1, 3, 7] : (Array.isArray(datos.recordatorios) ? datos.recordatorios : JSON.parse(datos.recordatorios));
  if (!Array.isArray(recordatorios) || recordatorios.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) {
    throw new Error("Recordatorios inválidos");
  }
  return recordatorios;
}

function crear(db, datos, opciones = {}) {
  const recordatorios = validar(db, datos);
  const monedas = ctx.configuracionMonedas(db);
  const moneda = ctx.dinero.codigoMoneda(datos.moneda || ctx.monedaPrincipal(db));
  const importe = ctx.dinero.aMenores(datos.importe_estimado, moneda, monedas);
  if (importe <= 0n) throw new Error("El importe debe ser mayor a cero");
  const inicio = fecha(datos.fecha_inicio, "fecha_inicio");
  const fin = datos.fecha_fin ? fecha(datos.fecha_fin, "fecha_fin") : null;
  if (fin !== null && fin < inicio) throw new Error("La fecha de finalización es anterior al inicio");
  const principal = ctx.monedaPrincipal(db);
  let tasaTexto = "1";
  if (moneda !== principal) {
    const preparado = ctx.prepararImporte(db, {
      importe: ctx.dinero.decimal(importe, moneda, monedas),
      moneda,
      fecha: inicio,
      tasa: datos.tasa,
    });
    if (preparado.requiereTasa) throw new Error(preparado.mensaje);
    tasaTexto = preparado.tasaTexto;
  }
  const dia = datos.dia === undefined || datos.dia === null ? new Date(inicio).getUTCDate() : Number(datos.dia);
  if (!Number.isInteger(dia) || dia < 1 || dia > 31) throw new Error("Día de vencimiento inválido");
  return ctx.transaccion(db, () => {
    const info = db.prepare(`
      INSERT INTO fin_recurrentes
        (nombre, tipo, importe_estimado, moneda, moneda_principal, tasa_texto,
         categoria_id, frecuencia, dias_personalizada,
         dia, fecha_inicio, fecha_fin, recordatorios, metodo_pago, cuenta_id, variable,
         estado, notas, creado_en, actualizado_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(datos.nombre).trim(), datos.tipo, ctx.dinero.aEnteroSeguro(importe), moneda,
      principal, tasaTexto,
      datos.categoria_id || null, datos.frecuencia, datos.dias_personalizada || null,
      dia, inicio, fin, JSON.stringify(recordatorios), datos.metodo_pago || null,
      datos.cuenta_id || null, datos.variable ? 1 : 0, datos.estado || "activa",
      datos.notas || null, ctx.ahora(), ctx.ahora(),
    );
    const id = Number(info.lastInsertRowid);
    ctx.auditar(db, "recurrente", id, "crear", { nombre: datos.nombre, importe: ctx.dinero.aEnteroSeguro(importe) }, opciones.origen || "panel");
    const ocurrencias = generarOcurrencias(db, id);
    return { id, ocurrencias: ocurrencias.creadas };
  });
}

/** Sólo cambia la plantilla; las ocurrencias ya pagadas quedan intactas. */
function actualizar(db, id, cambios, opciones = {}) {
  const actual = db.prepare("SELECT * FROM fin_recurrentes WHERE id = ?").get(Number(id));
  if (!actual) throw new Error("Gasto fijo no encontrado");
  const fusion = { ...actual, ...cambios };
  validar(db, fusion, true);
  const monedas = ctx.configuracionMonedas(db);
  const moneda = ctx.dinero.codigoMoneda(fusion.moneda);
  const cambiaMoneda = moneda !== actual.moneda;
  if (cambiaMoneda && cambios.importe_estimado === undefined) {
    throw new Error(
      "Al cambiar la moneda de un gasto fijo debes indicar el nuevo importe estimado; " +
      "el importe anterior no puede reinterpretarse en otra moneda",
    );
  }
  const importe = cambios.importe_estimado !== undefined
    ? ctx.dinero.aMenores(cambios.importe_estimado, moneda, monedas)
    : BigInt(actual.importe_estimado);
  if (importe <= 0n) throw new Error("El importe debe ser mayor a cero");
  const principal = ctx.monedaPrincipal(db);
  let tasaTexto = actual.tasa_texto || "1";
  if (cambiaMoneda || (cambios.tasa !== undefined && String(cambios.tasa).trim() !== "")) {
    if (moneda !== principal) {
      const preparado = ctx.prepararImporte(db, {
        importe: ctx.dinero.decimal(importe, moneda, monedas),
        moneda,
        fecha: fusion.fecha_inicio || actual.fecha_inicio,
        tasa: cambios.tasa,
      });
      if (preparado.requiereTasa) throw new Error(preparado.mensaje);
      tasaTexto = preparado.tasaTexto;
    } else {
      tasaTexto = "1";
    }
  }
  const recordatorios = Array.isArray(fusion.recordatorios)
    ? fusion.recordatorios : JSON.parse(fusion.recordatorios || "[]");
  return ctx.transaccion(db, () => {
    db.prepare(`
      UPDATE fin_recurrentes SET nombre = ?, importe_estimado = ?, moneda = ?,
        moneda_principal = ?, tasa_texto = ?, categoria_id = ?,
        frecuencia = ?, dias_personalizada = ?, dia = ?, fecha_inicio = ?, fecha_fin = ?,
        recordatorios = ?, metodo_pago = ?, cuenta_id = ?,
        variable = ?, estado = ?, notas = ?, actualizado_en = ? WHERE id = ?
    `).run(
      fusion.nombre, ctx.dinero.aEnteroSeguro(importe), moneda, principal, tasaTexto,
      fusion.categoria_id || null,
      fusion.frecuencia, fusion.dias_personalizada || null,
      fusion.dia, fusion.fecha_inicio || actual.fecha_inicio, fusion.fecha_fin || null,
      JSON.stringify(recordatorios), fusion.metodo_pago || null, fusion.cuenta_id || null,
      fusion.variable ? 1 : 0, fusion.estado, fusion.notas || null, ctx.ahora(), Number(id),
    );
    ctx.auditar(db, "recurrente", id, "editar", cambios, opciones.origen || "panel");
    const cambiaCalendario = cambios.frecuencia !== undefined || cambios.dias_personalizada !== undefined
      || cambios.fecha_inicio !== undefined;
    if (cambiaCalendario || cambiaMoneda) {
      // Sólo se regeneran cuotas futuras que aún no tienen movimiento vivo.
      // Una cuota pagada o parcialmente pagada conserva su snapshot nativo.
      db.prepare(`
        DELETE FROM fin_ocurrencias
        WHERE recurrente_id = ? AND estado = 'proximo' AND vencimiento >= ?
          AND NOT EXISTS (
            SELECT 1 FROM fin_movimientos m
            WHERE m.ocurrencia_id = fin_ocurrencias.id
              AND m.estado NOT IN ('anulado','cancelado')
          )
      `).run(Number(id), ctx.ahora());
    }
    generarOcurrencias(db, id);
    return db.prepare("SELECT * FROM fin_recurrentes WHERE id = ?").get(Number(id));
  });
}

function cambiarEstado(db, id, estado, opciones = {}) {
  if (!ESTADOS.includes(estado)) throw new Error("Estado inválido");
  const fila = db.prepare("SELECT estado FROM fin_recurrentes WHERE id = ?").get(Number(id));
  if (!fila) throw new Error("Gasto fijo no encontrado");
  db.prepare("UPDATE fin_recurrentes SET estado = ?, actualizado_en = ? WHERE id = ?")
    .run(estado, ctx.ahora(), Number(id));
  ctx.auditar(db, "recurrente", id, "estado", { desde: fila.estado, hasta: estado }, opciones.origen || "panel");
  return { id, estado };
}

/** Genera ocurrencias desde la fecha de inicio hasta `hasta` (o 12 meses). */
function generarOcurrencias(db, id, hasta = null) {
  const rec = db.prepare("SELECT * FROM fin_recurrentes WHERE id = ?").get(Number(id));
  if (!rec) throw new Error("Gasto fijo no encontrado");
  const limite = hasta ? fecha(hasta) : Date.UTC(
    new Date(ctx.ahora()).getUTCFullYear(), new Date(ctx.ahora()).getUTCMonth() + 12, 1,
  ) - 1;
  const fin = rec.fecha_fin ? Math.min(Number(rec.fecha_fin), limite) : limite;
  const principal = rec.moneda_principal || ctx.monedaPrincipal(db);
  const insertar = db.prepare(`
    INSERT INTO fin_ocurrencias
      (recurrente_id, periodo, vencimiento, importe_estimado, moneda,
       importe_equivalente, moneda_principal, tasa_texto, estado, creado_en)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'proximo', ?)
    ON CONFLICT(recurrente_id, periodo) DO UPDATE SET
      importe_estimado = excluded.importe_estimado,
      importe_equivalente = excluded.importe_equivalente,
      moneda_principal = excluded.moneda_principal,
      tasa_texto = excluded.tasa_texto
    WHERE fin_ocurrencias.estado = 'proximo'
      AND fin_ocurrencias.moneda = excluded.moneda
      AND NOT EXISTS (
        SELECT 1 FROM fin_movimientos m
        WHERE m.ocurrencia_id = fin_ocurrencias.id
          AND m.estado NOT IN ('anulado','cancelado')
      )
  `);
  let actual = Number(rec.fecha_inicio);
  let creadas = 0;
  let guardas = 0;
  while (actual <= fin && guardas++ < 600) {
    const siguiente = reglas.siguienteFecha(actual, rec.frecuencia, rec.dias_personalizada);
    if (siguiente <= actual) throw new Error("La frecuencia no avanza");
    // YYYY-MM-DD: semanales y quincenales pueden caer varias veces en un mes.
    // La tasa de una cuota es una instantánea de SU fecha. No se copia la
    // tasa de la plantilla: una deuda en USD valuada en meses distintos puede
    // quedar en COP con equivalentes históricos diferentes. Las obligaciones
    // en la moneda principal siguen siendo fijas (tasa 1).
    let tasaOcurrencia = "1";
    if (rec.moneda !== principal) {
      const tasa = ctx.resolverTasa(db, rec.moneda, principal, actual, null);
      if (!tasa) throw new Error(`Se necesita una tasa ${rec.moneda}/${principal} para la ocurrencia`);
      tasaOcurrencia = tasa.texto || tasa.tasa;
    }
    const equivalente = rec.moneda === principal
      ? BigInt(rec.importe_estimado)
      : ctx.dinero.convertir(
        rec.importe_estimado, rec.moneda, principal, tasaOcurrencia,
        ctx.configuracionMonedas(db),
      );
    const info = insertar.run(
      Number(id), reglas.iso(actual), actual, rec.importe_estimado, rec.moneda,
      ctx.dinero.aEnteroSeguro(equivalente), principal, tasaOcurrencia, ctx.ahora(),
    );
    if (info.changes) creadas += 1;
    actual = siguiente;
  }
  return { creadas, totales: db.prepare("SELECT COUNT(*) AS n FROM fin_ocurrencias WHERE recurrente_id = ?").get(Number(id)).n };
}

function estadoCalculado(oc, ahora) {
  if (["pagado", "cancelado"].includes(oc.estado)) return oc.estado;
  const hoy = new Date(Number(ahora));
  const inicioHoy = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate());
  if (Number(oc.vencimiento) < inicioHoy) return "vencido";
  if (Number(oc.vencimiento) <= inicioHoy + 3 * reglas.MS_DIA) return "pendiente";
  return "proximo";
}

/** Normaliza el snapshot de una cuota sin depender de la moneda actual de la plantilla. */
function enriquecerOcurrencia(fila, ahora) {
  if (!fila) return null;
  const { moneda_ocurrencia, ...resto } = fila;
  return {
    ...resto,
    moneda: moneda_ocurrencia || fila.moneda || fila.moneda_recurrente,
    estado_calculado: estadoCalculado(fila, ahora),
  };
}

function obtenerOcurrencia(db, id, ahora = ctx.ahora()) {
  const oc = db.prepare(`
    SELECT o.*, r.nombre, r.tipo AS tipo_recurrente, r.moneda AS moneda_recurrente,
           COALESCE(o.moneda, r.moneda) AS moneda_ocurrencia, r.categoria_id,
           r.metodo_pago, r.cuenta_id, r.variable
    FROM fin_ocurrencias o JOIN fin_recurrentes r ON r.id = o.recurrente_id
    WHERE o.id = ?
  `).get(Number(id));
  return enriquecerOcurrencia(oc, ahora);
}

/**
 * Página de ocurrencias con metadatos serializables. La API devuelve este
 * objeto; los consumidores internos que necesitan un array pueden seguir
 * usando `listarOcurrencias`.
 */
function listarOcurrenciasPagina(db, filtros = {}, ahora = ctx.ahora()) {
  const where = [];
  const valores = [];
  if (filtros.recurrente_id) { where.push("o.recurrente_id = ?"); valores.push(Number(filtros.recurrente_id)); }
  if (filtros.desde) { where.push("o.vencimiento >= ?"); valores.push(fecha(filtros.desde)); }
  if (filtros.hasta) { where.push("o.vencimiento <= ?"); valores.push(fecha(filtros.hasta)); }
  if (filtros.estado) { where.push("o.estado = ?"); valores.push(String(filtros.estado)); }
  if (filtros.solo_activas !== false) { where.push("r.estado = 'activa'"); }
  const limite = reglas.limitePositivo(filtros.tamano, 100, 500, "tamaño");
  const paginaSolicitada = Number(filtros.pagina || 1);
  if (!Number.isInteger(paginaSolicitada) || paginaSolicitada < 1) {
    throw new Error("La página debe ser un entero positivo");
  }
  const offset = filtros.offset !== undefined && filtros.offset !== null && filtros.offset !== ""
    ? Number(filtros.offset)
    : (paginaSolicitada - 1) * limite.efectivo;
  if (!Number.isInteger(offset) || offset < 0) throw new Error("El desplazamiento debe ser un entero no negativo");
  const total = Number(db.prepare(`
    SELECT COUNT(*) AS n FROM fin_ocurrencias o JOIN fin_recurrentes r ON r.id = o.recurrente_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
  `).get(...valores).n || 0);
  const filas = db.prepare(`
    SELECT o.*, r.nombre, r.tipo AS tipo_recurrente, r.moneda AS moneda_recurrente,
           COALESCE(o.moneda, r.moneda) AS moneda_ocurrencia, r.categoria_id,
           r.metodo_pago, r.cuenta_id, r.variable
    FROM fin_ocurrencias o JOIN fin_recurrentes r ON r.id = o.recurrente_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY o.vencimiento ASC, o.id ASC
    LIMIT ? OFFSET ?
  `).all(...valores, limite.efectivo, offset);
  const resultado = filas.map((f) => enriquecerOcurrencia(f, ahora));
  return {
    filas: resultado,
    total,
    solicitados: limite.solicitado,
    truncado: total > resultado.length,
    limite: limite.efectivo,
    offset,
    pagina: Math.floor(offset / limite.efectivo) + 1,
    paginas: Math.ceil(total / limite.efectivo),
  };
}

/** Array histórico completo para voz, IA y servicios que no necesitan paginación. */
function listarOcurrencias(db, filtros = {}, ahora = ctx.ahora()) {
  return listarTodasOcurrencias(db, filtros, ahora);
}

/** Recorre todas las páginas para que un informe no dependa del tope de UI. */
function listarTodasOcurrencias(db, filtros = {}, ahora = ctx.ahora()) {
  const resultado = [];
  let offset = 0;
  for (;;) {
    const pagina = listarOcurrenciasPagina(db, { ...filtros, offset, tamano: 500 }, ahora);
    resultado.push(...pagina.filas);
    offset += pagina.filas.length;
    if (!pagina.filas.length || offset >= pagina.total) break;
  }
  return resultado;
}

function pagosDeOcurrencia(db, ocurrenciaId) {
  return db.prepare(`
    SELECT id, importe, moneda, equivalente, moneda_principal, tasa_texto,
           estado, fecha, descripcion
    FROM fin_movimientos
    WHERE ocurrencia_id = ? AND estado NOT IN ('anulado','cancelado')
    ORDER BY id DESC
  `).all(Number(ocurrenciaId));
}

function tasaInversa(texto) {
  try {
    const tasa = ctx.dinero.tasa(texto);
    return `${tasa.denominador}/${tasa.numerador}`;
  } catch {
    return null;
  }
}

/** Multiplica dos tasas racionales y conserva una fracción exacta. */
function multiplicarTasas(primera, segunda) {
  const a = ctx.dinero.tasa(primera);
  const b = ctx.dinero.tasa(segunda);
  let numerador = a.numerador * b.numerador;
  let denominador = a.denominador * b.denominador;
  const comun = (function gcd(x, y) {
    while (y) [x, y] = [y, x % y];
    return x;
  })(numerador, denominador);
  if (comun > 1n) {
    numerador /= comun;
    denominador /= comun;
  }
  return `${numerador}/${denominador}`;
}

/**
 * Convierte origen→intermedio→destino redondeando una sola vez. Así el
 * equivalente principal de un pago conserva exactamente el snapshot de la
 * ocurrencia, sin perder un centavo por dos redondeos intermedios.
 */
function convertirTasasCompuestas(menores, origen, intermedio, destino, primera, segunda, monedas) {
  const de = ctx.dinero.moneda(origen, monedas);
  const a = ctx.dinero.moneda(destino, monedas);
  const t1 = ctx.dinero.tasa(primera);
  const t2 = ctx.dinero.tasa(segunda);
  return ctx.dinero.dividirRedondeando(
    BigInt(menores) * t1.numerador * t2.numerador * ctx.dinero.potencia10(a.decimales),
    ctx.dinero.potencia10(de.decimales) * t1.denominador * t2.denominador,
  );
}

/**
 * Suma pagos en la moneda de la obligación y en la principal. Los pagos
 * nuevos conservan la tasa de operación que permite convertirlos a la moneda
 * de la cuota y el snapshot histórico de esa cuota. Los pagos anteriores sin
 * esa tasa usan el camino de compatibilidad, sin reescribir su historial.
 */
function totalPagosOcurrencia(db, ocurrencia) {
  let nativo = 0n;
  let principal = 0n;
  const principalOcurrencia = ocurrencia.moneda_principal || ctx.monedaPrincipal(db);
  const monedas = ctx.configuracionMonedas(db);
  for (const pago of pagosDeOcurrencia(db, ocurrencia.id)) {
    let importeOcurrencia;
    if (pago.moneda === ocurrencia.moneda) {
      importeOcurrencia = BigInt(pago.importe);
    } else if (pago.tasa_operacion_texto) {
      importeOcurrencia = ctx.dinero.convertir(
        pago.importe, pago.moneda, ocurrencia.moneda, pago.tasa_operacion_texto, monedas,
      );
    } else {
      const equivalentePago = pago.equivalente === null || pago.equivalente === undefined
        ? null : BigInt(pago.equivalente);
      const principalPago = pago.moneda_principal || ctx.monedaPrincipal(db);
      const inversa = tasaInversa(ocurrencia.tasa_texto);
      if (equivalentePago !== null && principalPago === principalOcurrencia && inversa) {
        importeOcurrencia = ctx.dinero.convertir(
          equivalentePago, principalOcurrencia, ocurrencia.moneda, inversa, monedas,
        );
      } else {
        const convertido = ctx.importeEnMoneda(db, {
          importe: pago.importe,
          moneda: pago.moneda,
          equivalente: pago.equivalente,
          monedaPrincipal: principalPago,
          fecha: pago.fecha,
          destino: ocurrencia.moneda,
        });
        if (convertido.requiereTasa) throw new Error(convertido.mensaje);
        importeOcurrencia = BigInt(convertido.importe);
      }
    }
    nativo += importeOcurrencia;
    principal += BigInt(pago.equivalente || 0);
  }
  return { nativo, principal, monedaPrincipal: principalOcurrencia };
}

/**
 * Reconcilia una ocurrencia con los pagos que siguen vigentes. No toca el
 * snapshot esperado (importe_equivalente/moneda/tasa): sólo recalcula lo
 * pagado y deja un único movimiento representativo (el más reciente).
 */
function reconciliarOcurrencia(db, ocurrencia, opciones = {}) {
  const pagos = pagosDeOcurrencia(db, ocurrencia.id);
  const total = totalPagosOcurrencia(db, ocurrencia);
  const esperado = BigInt(ocurrencia.importe_estimado || 0);
  const completo = total.nativo >= esperado;
  const movimientoId = pagos.length ? Number(pagos[0].id) : null;
  const pagadoEn = completo
    ? (opciones.pagadoEn || ocurrencia.pagado_en || ctx.ahora())
    : null;
  db.prepare(`
    UPDATE fin_ocurrencias SET
      estado = ?, importe_real = ?, importe_pagado_equivalente = ?,
      pagado_en = ?, movimiento_id = ?,
      importe_equivalente = ?, moneda_principal = ?, tasa_texto = ?
    WHERE id = ?
  `).run(
    completo ? "pagado" : "pendiente",
    ctx.dinero.aEnteroSeguro(total.nativo),
    ctx.dinero.aEnteroSeguro(total.principal),
    pagadoEn,
    movimientoId,
    ocurrencia.importe_equivalente,
    ocurrencia.moneda_principal,
    ocurrencia.tasa_texto,
    Number(ocurrencia.id),
  );
  return {
    estado: completo ? "pagado" : "pendiente",
    completo,
    importeReal: ctx.dinero.aEnteroSeguro(total.nativo),
    importePagadoEquivalente: ctx.dinero.aEnteroSeguro(total.principal),
    movimientoId,
    pagadoEn,
    pagos: pagos.length,
  };
}

/** Restante de una ocurrencia expresado siempre en la moneda principal. */
function restantePrincipal(db, ocurrencia) {
  const principal = ocurrencia.moneda_principal || ctx.monedaPrincipal(db);
  let esperado = null;
  if (ocurrencia.importe_equivalente !== null && ocurrencia.importe_equivalente !== undefined) {
    esperado = BigInt(ocurrencia.importe_equivalente);
  } else if ((ocurrencia.moneda || principal) === principal) {
    esperado = BigInt(ocurrencia.importe_estimado || 0);
  } else {
    const convertido = ctx.importeEnMoneda(db, {
      importe: ocurrencia.importe_estimado,
      moneda: ocurrencia.moneda,
      fecha: ocurrencia.vencimiento,
      destino: principal,
    });
    if (!convertido.requiereTasa) esperado = BigInt(convertido.importe);
  }
  if (esperado === null) return { restante: 0n, principal, requiereTasa: true };
  const pagado = ocurrencia.importe_pagado_equivalente === null
    || ocurrencia.importe_pagado_equivalente === undefined
    ? totalPagosOcurrencia(db, ocurrencia).principal
    : BigInt(ocurrencia.importe_pagado_equivalente);
  const restante = esperado - pagado;
  return { restante: restante > 0n ? restante : 0n, principal, requiereTasa: false };
}

/**
 * Marca una ocurrencia como pagada. Acepta pagos parciales: el estado sólo
 * cambia a 'pagado' cuando la suma de pagos cubre el importe esperado.
 * La clave de idempotencia impide registrar dos veces el mismo pago.
 */
function pagar(db, ocurrenciaId, datos = {}, opciones = {}) {
  return ctx.transaccion(db, () => {
    const oc = obtenerOcurrencia(db, ocurrenciaId);
    if (!oc) throw new Error("Ocurrencia no encontrada");
    if (oc.estado === "cancelado") throw new Error("La obligación está cancelada");
    const origen = opciones.origen || datos.origen || "panel";
    const monedas = ctx.configuracionMonedas(db);
    const principal = oc.moneda_principal || ctx.monedaPrincipal(db);
    const monedaPago = ctx.monedaRegistrada(db, datos.moneda || oc.moneda);
    const hayImporte = datos.importe !== undefined && datos.importe !== null && datos.importe !== "";
    let importeOriginal;
    if (hayImporte) {
      importeOriginal = datos.importe;
    } else if (datos.importe_real !== undefined && datos.importe_real !== null && datos.importe_real !== "") {
      if (monedaPago !== oc.moneda) {
        throw new Error(
          "importe_real pertenece a la moneda de la cuota; para pagar en otra moneda indica el importe del pago",
        );
      }
      let nativo;
      try { nativo = BigInt(String(datos.importe_real)); } catch { throw new Error("Importe inválido"); }
      if (nativo <= 0n) throw new Error("El importe debe ser mayor a cero");
      importeOriginal = ctx.dinero.decimal(nativo, oc.moneda, monedas);
    } else {
      // `importe_estimado` está en unidades menores. Se vuelve a su forma
      // decimal humana antes de interpretarlo como importe nativo.
      importeOriginal = ctx.dinero.decimal(oc.importe_estimado, oc.moneda, monedas);
    }
    const importePago = ctx.dinero.aMenores(importeOriginal, monedaPago, monedas);
    if (importePago <= 0n) throw new Error("El importe debe ser mayor a cero");
    const fechaPago = ctx.fechaEpoch(datos.fecha_pago, ctx.ahora());

    const cuentaId = datos.cuenta_id !== undefined && datos.cuenta_id !== null && datos.cuenta_id !== ""
      ? Number(datos.cuenta_id)
      : oc.cuenta_id || null;
    if (cuentaId) {
      const cuenta = db.prepare("SELECT id, moneda FROM fin_cuentas WHERE id = ?").get(cuentaId);
      if (!cuenta) throw new Error("La cuenta no existe");
      if (cuenta.moneda !== monedaPago) {
        throw new Error("La cuenta del pago debe usar la misma moneda que el pago");
      }
    }

    let tasaSnapshot = oc.tasa_texto || "1";
    let tasaSnapshotId = null;
    if (oc.moneda !== principal) {
      if (!oc.tasa_texto) {
        const encontrada = ctx.resolverTasa(db, oc.moneda, principal, oc.vencimiento, null);
        if (!encontrada) {
          return {
            requiereTasa: true,
            mensaje: `Se necesita una tasa ${oc.moneda}/${principal} para valorar la cuota ${oc.periodo}.`,
          };
        }
        tasaSnapshot = encontrada.texto || encontrada.tasa || "1";
        const equivalenteOcurrencia = ctx.dinero.aEnteroSeguro(ctx.dinero.convertir(
          oc.importe_estimado, oc.moneda, principal, tasaSnapshot, monedas,
        ));
        db.prepare(`
          UPDATE fin_ocurrencias SET importe_equivalente = ?, moneda_principal = ?, tasa_texto = ?
          WHERE id = ?
        `).run(equivalenteOcurrencia, principal, tasaSnapshot, oc.id);
        oc.importe_equivalente = equivalenteOcurrencia;
        oc.moneda_principal = principal;
        oc.tasa_texto = tasaSnapshot;
      }
      const consultada = ctx.consultarTasa(db, oc.moneda, principal, oc.vencimiento);
      if (consultada && (consultada.texto === tasaSnapshot || consultada.tasa === tasaSnapshot)) {
        tasaSnapshotId = consultada.id || null;
      }
    } else {
      tasaSnapshot = "1";
    }

    let equivalentePrincipal;
    let tasaTextoPrincipal;
    let tasaOperacionTexto = null;
    if (monedaPago === oc.moneda) {
      equivalentePrincipal = ctx.dinero.convertir(
        importePago, oc.moneda, principal, tasaSnapshot, monedas,
      );
      tasaTextoPrincipal = tasaSnapshot;
    } else {
      // En un pago entre monedas distintas, `tasa` expresa unidades de la
      // moneda de la cuota por una unidad pagada. La equivalencia principal se
      // compone con el snapshot de la cuota, no con una tasa nueva del pago.
      const operacion = ctx.resolverTasa(db, monedaPago, oc.moneda, fechaPago, datos.tasa);
      if (!operacion) {
        return {
          requiereTasa: true,
          mensaje: `Se necesita una tasa ${monedaPago}/${oc.moneda} para pagar esta cuota.`,
        };
      }
      tasaOperacionTexto = operacion.texto || operacion.tasa || String(operacion);
      equivalentePrincipal = convertirTasasCompuestas(
        importePago, monedaPago, oc.moneda, principal,
        tasaOperacionTexto, tasaSnapshot, monedas,
      );
      tasaTextoPrincipal = multiplicarTasas(tasaOperacionTexto, tasaSnapshot);
    }

    const claveBase = datos.clave_idempotencia
      ? String(datos.clave_idempotencia)
      : `${monedaPago}:${importePago}:${fechaPago}:${cuentaId || "sin-cuenta"}`;
    const clave = `pago:${oc.id}:${claveBase}`;
    const resultado = movimientos.crear(db, {
      tipo: oc.tipo_recurrente === "ingreso" ? "ingreso" : "pago_deuda",
      descripcion: `${oc.nombre} (${oc.periodo})`,
      fecha: fechaPago,
      importe: importeOriginal,
      moneda: monedaPago,
      categoria_id: oc.categoria_id,
      cuenta_id: cuentaId,
      metodo_pago: datos.metodo_pago || oc.metodo_pago,
      estado: "pagado",
      recurrente_id: oc.recurrente_id,
      ocurrencia_id: oc.id,
      notas: datos.notas || null,
      clave_idempotencia: clave,
    }, {
      origen,
      equivalentePrincipal: ctx.dinero.aEnteroSeguro(equivalentePrincipal),
      tasaId: monedaPago === oc.moneda ? tasaSnapshotId : null,
      tasaTexto: tasaTextoPrincipal,
      tasaOperacionTexto,
      fuenteTasa: "operacion",
    });

    const conciliacion = reconciliarOcurrencia(db, oc, { pagadoEn: fechaPago });
    ctx.auditar(db, "ocurrencia", oc.id, "pagar", {
      movimiento_id: resultado.id,
      importe: ctx.dinero.aEnteroSeguro(importePago),
      completo: conciliacion.completo,
      tasaOcurrencia: tasaSnapshot,
    }, origen);
    return {
      ...resultado,
      completo: conciliacion.completo,
      totalPagado: conciliacion.importeReal,
      totalPagadoEquivalente: conciliacion.importePagadoEquivalente,
      estado: conciliacion.estado,
      movimiento_id: conciliacion.movimientoId,
      fechaPago,
    };
  });
}

/**
 * Anula uno o todos los pagos y reconcilia la cuota con los pagos que
 * sobreviven. Si se indica `movimiento_id` sólo se anula ese pago; sin
 * selector se conserva el comportamiento histórico de anular todos.
 */
function corregirPago(db, ocurrenciaId, datos = {}, opciones = {}) {
  const oc = obtenerOcurrencia(db, ocurrenciaId);
  if (!oc) throw new Error("Ocurrencia no encontrada");
  const pagos = pagosDeOcurrencia(db, oc.id);
  if (!pagos.length) throw new Error("Esa obligación no tiene pagos registrados");
  const selector = datos.movimiento_id ?? datos.pago_id;
  const aAnular = selector === undefined || selector === null || selector === ""
    ? pagos
    : pagos.filter((pago) => Number(pago.id) === Number(selector));
  if (!aAnular.length) throw new Error("El pago indicado no pertenece a la obligación");
  return ctx.transaccion(db, () => {
    for (const pago of aAnular) {
      movimientos.anular(db, pago.id, "corrección de pago", { origen: opciones.origen || "panel" });
    }
    // `movimientos.anular` actualiza la ocurrencia para conservar su API;
    // esta reconciliación restaura el snapshot esperado y recalcula el resto.
    const conciliacion = reconciliarOcurrencia(db, oc);
    ctx.auditar(db, "ocurrencia", oc.id, "corregir_pago", {
      pagosAnulados: aAnular.map((p) => p.id),
      pagosSurvivientes: conciliacion.pagos,
    }, opciones.origen || "panel");
    if (datos.importe || datos.importe_real) {
      const reemplazo = {
        ...datos,
        // La corrección tiene su propia clave: así puede volver a registrar
        // el mismo importe y fecha después de anular el pago anterior.
        clave_idempotencia: datos.clave_idempotencia
          || `reemplazo:${aAnular.map((pago) => pago.id).join("-")}`,
      };
      return pagar(db, oc.id, reemplazo, opciones);
    }
    return {
      id: oc.id,
      corregido: true,
      ...conciliacion,
      pagosAnulados: aAnular.map((p) => p.id),
    };
  });
}

function cancelarOcurrencia(db, ocurrenciaId, opciones = {}) {
  const oc = obtenerOcurrencia(db, ocurrenciaId);
  if (!oc) throw new Error("Ocurrencia no encontrada");
  if (oc.estado === "pagado") throw new Error("Para anular un pago usa corregirPago");
  if (pagosDeOcurrencia(db, oc.id).length) {
    const error = new Error("No se puede cancelar una cuota con pagos; corrige o anula sus pagos primero");
    error.status = 409;
    throw error;
  }
  db.prepare("UPDATE fin_ocurrencias SET estado = 'cancelado' WHERE id = ?").run(Number(oc.id));
  ctx.auditar(db, "ocurrencia", oc.id, "cancelar", {}, opciones.origen || "panel");
  return { id: oc.id, cancelado: true };
}

/** Avisos con dedupe: se pueden ejecutar cada minuto sin duplicar. */
function generarAvisos(db, ahora = ctx.ahora()) {
  const t = crearTraductor(db);
  // El idioma se fija una vez para todo el lote: el título, el mensaje y
  // la fecha relativa deben hablar el mismo idioma, también en los avisos
  // que se generan sin petición HTTP (servicio en segundo plano).
  let idioma = "es";
  try {
    const filaIdioma = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
    if (filaIdioma?.valor === "en") idioma = "en";
  } catch { /* BD sin tabla de configuración: se mantiene el español */ }
  const octavos = new Set([0, 1, 3, 7]);
  const filas = db.prepare(`
    SELECT o.*, r.nombre, r.moneda, r.recordatorios, r.estado AS estado_recurrente
    FROM fin_ocurrencias o JOIN fin_recurrentes r ON r.id = o.recurrente_id
    WHERE o.estado IN ('proximo','pendiente','vencido') AND r.estado = 'activa'
  `).all();
  const creados = [];
  const insertar = db.prepare(`
    INSERT OR IGNORE INTO fin_avisos
      (tipo, referencia, clave_dedup, titulo, mensaje, nivel, estado, creado_en)
    VALUES ('vencimiento', ?, ?, ?, ?, ?, 'pendiente', ?)
  `);
  for (const fila of filas) {
    const estado = estadoCalculado(fila, ahora);
    const dias = Math.ceil((Number(fila.vencimiento) - Number(ahora)) / reglas.MS_DIA);
    const recordatorios = Array.isArray(fila.recordatorios)
      ? fila.recordatorios : JSON.parse(fila.recordatorios || "[]");
    const aplica = estado === "vencido" || (
      octavos.has(dias) && (recordatorios.includes(dias) || recordatorios.includes(0) && dias === 0)
    );
    if (!aplica) continue;
    const clave = `fin:vencimiento:${fila.id}:${estado}:${dias}`;
    // El título dice qué ocurrió; el mensaje dice qué obligación es,
    // cuándo vence y por cuánto. El importe lleva SIEMPRE su moneda:
    // un «100.000» a secas es ambiguo.
    const titulo = t(
      estado === "vencido" ? "fin.notif.vencido" : "fin.notif.proximo", {}, idioma
    );
    const pendiente = restantePrincipal(db, fila);
    const monedas = ctx.configuracionMonedas(db);
    const importe = `${ctx.dinero.formatear(
      pendiente.restante, pendiente.principal, monedas, { simbolo: false }
    )} ${pendiente.principal}`;
    const cuando = estado === "vencido"
      ? fechasGlobales.describirInstante(fila.vencimiento, ahora, idioma)
      : t("fin.notif.cuando", { dias }, idioma);
    const mensaje = t(
      estado === "vencido" ? "fin.notif.mensaje.vencido" : "fin.notif.mensaje.proximo",
      { nombre: fila.nombre, cuando, importe }, idioma
    );
    const info = insertar.run(
      String(fila.id), clave, titulo, mensaje, estado === "vencido" ? "error" : "aviso", ahora,
    );
    if (info.changes) creados.push({ id: Number(info.lastInsertRowid), clave, titulo, mensaje, estado });
  }
  return creados;
}

module.exports = {
  crear, actualizar, cambiarEstado, generarOcurrencias, obtenerOcurrencia,
  listarOcurrencias, listarOcurrenciasPagina, listarTodasOcurrencias,
  reconciliarOcurrencia, pagar, corregirPago, cancelarOcurrencia, generarAvisos,
  estadoCalculado, FRECUENCIAS,
};

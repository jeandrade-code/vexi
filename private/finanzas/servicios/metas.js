// ============================================================
// Mis Finanzas — metas de ahorro, aportes y retiros
// ============================================================
"use strict";

const crypto = require("node:crypto");
const ctx = require("./contexto");
const reglas = require("../lib/reglas");
const movimientos = require("./movimientos");

const ESTADOS = ["activa", "pausada", "completada", "cancelada"];
const PRIORIDADES = ["alta", "media", "baja"];

function fecha(valor, defecto) {
  if (valor === undefined || valor === null || valor === "") return defecto ?? ctx.ahora();
  const f = new Date(valor);
  if (Number.isNaN(f.getTime())) throw new Error("Fecha inválida");
  return f.getTime();
}

function importe(db, valor, moneda, nombre = "importe") {
  const resultado = ctx.dinero.aMenores(valor, moneda, ctx.configuracionMonedas(db));
  if (resultado <= 0n) throw new Error(`${nombre} debe ser mayor a cero`);
  return resultado;
}

function crear(db, datos, opciones = {}) {
  const principal = ctx.monedaPrincipal(db);
  const moneda = ctx.dinero.codigoMoneda(datos.moneda || principal);
  const objetivo = importe(db, datos.objetivo, moneda, "El objetivo");
  const ahorrado = datos.ahorrado ? importe(db, datos.ahorrado, moneda, "El ahorrado") : 0n;
  const estado = datos.estado || "activa";
  if (!ESTADOS.includes(estado)) throw new Error("Estado inválido");
  if (datos.prioridad && !PRIORIDADES.includes(datos.prioridad)) throw new Error("Prioridad inválida");
  if (!String(datos.nombre || "").trim()) throw new Error("Nombre requerido");
  const fechaObjetivo = datos.fecha_objetivo ? fecha(datos.fecha_objetivo) : null;
  const fechaCreacion = fecha(datos.fecha_creacion, ctx.ahora());
  const preparadoObjetivo = ctx.prepararImporte(db, {
    importe: ctx.dinero.decimal(objetivo, moneda, ctx.configuracionMonedas(db)),
    moneda,
    fecha: fechaCreacion,
    tasa: datos.tasa,
  });
  if (preparadoObjetivo.requiereTasa) throw new Error(preparadoObjetivo.mensaje);
  let preparadoAhorrado = null;
  if (ahorrado > 0n) {
    preparadoAhorrado = ctx.prepararImporte(db, {
      importe: ctx.dinero.decimal(ahorrado, moneda, ctx.configuracionMonedas(db)),
      moneda,
      fecha: fechaCreacion,
      tasa: datos.tasa,
    });
    if (preparadoAhorrado.requiereTasa) throw new Error(preparadoAhorrado.mensaje);
  }
  return ctx.transaccion(db, () => {
    const info = db.prepare(`
      INSERT INTO fin_metas
        (nombre, descripcion, objetivo, ahorrado, moneda, objetivo_equivalente,
         moneda_principal, objetivo_tasa_texto, fecha_creacion, fecha_objetivo,
         prioridad, categoria, estado, notas, creado_en, actualizado_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(datos.nombre).trim(), datos.descripcion || null,
      ctx.dinero.aEnteroSeguro(objetivo), ctx.dinero.aEnteroSeguro(ahorrado), moneda,
      preparadoObjetivo.equivalente, principal, preparadoObjetivo.tasaTexto,
      fechaCreacion, fechaObjetivo,
      datos.prioridad || "media", datos.categoria || null, estado, datos.notas || null,
      ctx.ahora(), ctx.ahora(),
    );
    const id = Number(info.lastInsertRowid);
    if (ahorrado > 0n) {
      // El saldo inicial también entra al ledger: si no, los informes verían
      // el ahorro en la meta pero no el dinero reservado en `fin_movimientos`.
      const movimiento = movimientos.crear(db, {
        tipo: "aporte_meta",
        descripcion: `Saldo inicial de meta: ${String(datos.nombre).trim()}`,
        fecha: fechaCreacion,
        importe: ctx.dinero.decimal(ahorrado, moneda, ctx.configuracionMonedas(db)),
        moneda, meta_id: id, estado: "pagado",
        clave_idempotencia: `saldo-inicial:${id}`,
      }, {
        origen: opciones.origen || "panel",
        equivalentePrincipal: preparadoAhorrado.equivalente,
        tasaId: preparadoAhorrado.tasaId,
        tasaTexto: preparadoAhorrado.tasaTexto,
      });
      db.prepare(`
        INSERT INTO fin_aportes (
          meta_id, tipo, importe, moneda, equivalente, moneda_principal,
          equivalente_meta, tasa_texto, estado, fecha, movimiento_id, notas,
          clave_idempotencia, creado_en
        ) VALUES (?, 'aporte', ?, ?, ?, ?, ?, ?, 'activo', ?, ?, ?, ?, ?)
      `).run(
        id, ctx.dinero.aEnteroSeguro(ahorrado), moneda, preparadoAhorrado.equivalente,
        principal, ctx.dinero.aEnteroSeguro(ahorrado), preparadoAhorrado.tasaTexto,
        fechaCreacion, movimiento.id, "Saldo inicial de la meta",
        `saldo-inicial:${id}`, ctx.ahora(),
      );
    }
    ctx.auditar(db, "meta", id, "crear", {
      objetivo: ctx.dinero.aEnteroSeguro(objetivo), moneda,
      equivalente: preparadoObjetivo.equivalente,
    }, opciones.origen || "panel");
    return { id, ...obtener(db, id) };
  });
}

function obtener(db, id) {
  return db.prepare("SELECT * FROM fin_metas WHERE id = ?").get(Number(id)) || null;
}

function listar(db, filtros = {}) {
  const where = [];
  const valores = [];
  if (filtros.estado) { where.push("estado = ?"); valores.push(String(filtros.estado)); }
  if (filtros.moneda) { where.push("moneda = ?"); valores.push(String(filtros.moneda).toUpperCase()); }
  return db.prepare(`
    SELECT * FROM fin_metas ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY
      CASE prioridad WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END,
      fecha_objetivo IS NULL, fecha_objetivo ASC, id ASC
  `).all(...valores);
}

function aportes(db, metaId) {
  const meta = obtener(db, metaId);
  const filas = db.prepare("SELECT * FROM fin_aportes WHERE meta_id = ? AND estado = 'activo' ORDER BY fecha, id")
    .all(Number(metaId));
  if (!meta) return filas;
  return filas.map((aporte) => {
    if (aporte.equivalente_meta !== null && aporte.equivalente_meta !== undefined) return aporte;
    if (aporte.moneda === meta.moneda) return { ...aporte, equivalente_meta: Number(aporte.importe) };
    if (aporte.equivalente === null || aporte.equivalente === undefined) return aporte;
    const convertido = ctx.convertirPrincipalAMoneda(
      db, aporte.equivalente, meta.moneda, aporte.fecha,
      aporte.moneda_principal || ctx.monedaPrincipal(db),
    );
    return convertido.requiereTasa ? aporte : { ...aporte, equivalente_meta: convertido.importe };
  });
}

function calcular(db, id, ahora = ctx.ahora()) {
  const meta = obtener(db, id);
  if (!meta) throw new Error("Meta no encontrada");
  return reglas.calcularMeta(meta, aportes(db, id), ahora, ctx.configuracionMonedas(db));
}

/**
 * Aportes y retiros son movimientos INTERNOS: no crean dinero nuevo ni se
 * cuentan como gasto de consumo. `fin_ahorrado` separa el dinero reservado.
 */
function registrarAporte(db, metaId, datos = {}, opciones = {}) {
  const meta = obtener(db, metaId);
  if (!meta) throw new Error("Meta no encontrada");
  const tipo = datos.tipo || "aporte";
  if (!["aporte", "retiro"].includes(tipo)) throw new Error("Tipo de aporte inválido");
  const moneda = ctx.dinero.codigoMoneda(datos.moneda || meta.moneda);
  const valor = importe(db, datos.importe, moneda);
  const fechaAporte = fecha(datos.fecha, ctx.ahora());
  const claveBruta = datos.clave_idempotencia
    ? String(datos.clave_idempotencia)
    : `${moneda}:${valor}:${fechaAporte}`;
  const hash = crypto.createHash("sha256").update(claveBruta).digest("hex").slice(0, 24);
  // La idempotencia queda acotada a la meta y al tipo de operación: la misma
  // clave de negocio puede reutilizarse en otra meta sin colisionar globalmente.
  const clave = `meta:${Number(metaId)}:${tipo}:${hash}`;
  const previo = db.prepare("SELECT id FROM fin_aportes WHERE clave_idempotencia = ?").get(clave);
  if (previo) return { duplicado: true, id: previo.id };

  if (meta.estado === "cancelada" || meta.estado === "completada") {
    if (tipo === "aporte") {
      throw new Error("La meta no admite aportes en su estado actual; sólo admite retirar la reserva");
    }
  }
  const cuentaId = datos.cuenta_id || null;
  if (cuentaId) {
    const cuenta = db.prepare("SELECT id, moneda FROM fin_cuentas WHERE id = ?").get(Number(cuentaId));
    if (!cuenta) throw new Error("La cuenta no existe");
    if (cuenta.moneda !== moneda) {
      throw new Error("La cuenta del aporte o retiro debe usar la misma moneda de la operación");
    }
  }
  const preparado = ctx.prepararImporte(db, {
    importe: ctx.dinero.decimal(valor, moneda, ctx.configuracionMonedas(db)),
    moneda,
    fecha: fechaAporte,
    tasa: datos.tasa,
  });
  if (preparado.requiereTasa) return { requiereTasa: true, mensaje: preparado.mensaje };
  let equivalenteMeta = valor;
  if (moneda !== meta.moneda) {
    const convertido = ctx.convertirPrincipalAMoneda(
      db, preparado.equivalente, meta.moneda, fechaAporte, preparado.principal,
    );
    if (convertido.requiereTasa) return { requiereTasa: true, mensaje: convertido.mensaje };
    equivalenteMeta = BigInt(convertido.importe);
  }
  if (tipo === "retiro") {
    const actual = calcular(db, metaId, fechaAporte);
    if (equivalenteMeta > BigInt(actual.ahorrado)) {
      throw new Error("El retiro no puede superar el saldo ahorrado en la meta");
    }
  }

  return ctx.transaccion(db, () => {
    let movimientoId = null;
    // `crearMovimiento:false` es exclusivamente interno. La API pública no
    // puede crear una reserva sin su movimiento correspondiente.
    if (opciones.crearMovimiento !== false) {
      const creado = movimientos.crear(db, {
        tipo: tipo === "aporte" ? "aporte_meta" : "retiro_meta",
        descripcion: `${tipo === "aporte" ? "Aporte a" : "Retiro de"} meta: ${meta.nombre}`,
        fecha: fechaAporte,
        importe: ctx.dinero.decimal(valor, moneda, ctx.configuracionMonedas(db)),
        moneda,
        cuenta_id: cuentaId,
        meta_id: Number(metaId),
        estado: "pagado",
        clave_idempotencia: `mov-${clave}`,
      }, {
        origen: opciones.origen || "panel",
        equivalentePrincipal: preparado.equivalente,
        tasaId: preparado.tasaId,
        tasaTexto: preparado.tasaTexto,
      });
      if (creado.duplicado) {
        const error = new Error("El movimiento de este aporte ya existe, pero su reserva no está registrada");
        error.status = 409;
        throw error;
      }
      movimientoId = creado.id;
    }
    const info = db.prepare(`
      INSERT INTO fin_aportes (
        meta_id, tipo, importe, moneda, equivalente, moneda_principal,
        equivalente_meta, tasa_texto, estado, fecha, cuenta_id, movimiento_id,
        notas, clave_idempotencia, creado_en
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'activo', ?, ?, ?, ?, ?, ?)
    `).run(
      Number(metaId), tipo, ctx.dinero.aEnteroSeguro(valor), moneda,
      preparado.equivalente, preparado.principal, ctx.dinero.aEnteroSeguro(equivalenteMeta),
      preparado.tasaTexto, fechaAporte, cuentaId, movimientoId,
      datos.notas || null, clave, ctx.ahora(),
    );
    const calculo = calcular(db, metaId);
    let estado = meta.estado;
    if (tipo === "aporte" && calculo.completada) estado = "completada";
    if (tipo === "retiro" && meta.estado === "completada" && !calculo.completada) estado = "activa";
    db.prepare("UPDATE fin_metas SET ahorrado = ?, estado = ?, actualizado_en = ? WHERE id = ?")
      .run(calculo.ahorrado, estado, ctx.ahora(), Number(metaId));
    ctx.auditar(db, "meta", metaId, tipo, {
      aporteId: Number(info.lastInsertRowid), importe: ctx.dinero.aEnteroSeguro(valor),
      moneda, equivalenteMeta: ctx.dinero.aEnteroSeguro(equivalenteMeta),
      movimientoId,
    }, opciones.origen || "panel");
    return { ...calculo, id: Number(info.lastInsertRowid), metaId: Number(metaId), duplicado: false, estado };
  });
}

function actualizar(db, id, cambios, opciones = {}) {
  const meta = obtener(db, id);
  if (!meta) throw new Error("Meta no encontrada");
  const fusion = { ...meta, ...cambios };
  const monedas = ctx.configuracionMonedas(db);
  const moneda = ctx.dinero.codigoMoneda(fusion.moneda);
  const cambiaMoneda = moneda !== meta.moneda;
  const cambiaObjetivo = cambios.objetivo !== undefined;
  if (cambiaMoneda) {
    const historial = Number(db.prepare("SELECT COUNT(*) AS n FROM fin_aportes WHERE meta_id = ?")
      .get(Number(id)).n || 0);
    if (historial || BigInt(meta.ahorrado || 0) !== 0n) {
      const error = new Error(
        "No se puede cambiar la moneda de una meta con aportes o saldo histórico; crea una meta nueva",
      );
      error.status = 409;
      throw error;
    }
    if (!cambiaObjetivo) {
      throw new Error(
        "Al cambiar la moneda de una meta debes indicar el nuevo objetivo; " +
        "el objetivo anterior no puede reinterpretarse",
      );
    }
  }
  if (fusion.estado && !ESTADOS.includes(fusion.estado)) throw new Error("Estado inválido");
  if (fusion.prioridad && !PRIORIDADES.includes(fusion.prioridad)) throw new Error("Prioridad inválida");

  const principal = ctx.monedaPrincipal(db);
  let objetivo;
  let equivalente;
  let tasaObjetivo;
  if (!cambiaMoneda && !cambiaObjetivo) {
    // Editar nombre, fecha o prioridad no revalúa el objetivo con una tasa
    // posterior: se conserva exactamente el snapshot ya guardado.
    objetivo = BigInt(meta.objetivo);
    equivalente = meta.objetivo_equivalente;
    tasaObjetivo = meta.objetivo_tasa_texto || null;
  } else {
    objetivo = importe(db, cambios.objetivo, moneda, "El objetivo");
    const preparado = ctx.prepararImporte(db, {
      importe: ctx.dinero.decimal(objetivo, moneda, monedas),
      moneda,
      fecha: ctx.ahora(),
      tasa: cambios.tasa,
    });
    if (preparado.requiereTasa) throw new Error(preparado.mensaje);
    equivalente = preparado.equivalente;
    tasaObjetivo = preparado.tasaTexto;
  }

  db.prepare(`
    UPDATE fin_metas SET nombre = ?, descripcion = ?, objetivo = ?, moneda = ?,
      objetivo_equivalente = ?, moneda_principal = ?, objetivo_tasa_texto = ?,
      fecha_objetivo = ?, prioridad = ?, categoria = ?, estado = ?, notas = ?, actualizado_en = ?
    WHERE id = ?
  `).run(
    fusion.nombre, fusion.descripcion || null, ctx.dinero.aEnteroSeguro(objetivo), moneda,
    equivalente, principal, tasaObjetivo,
    fusion.fecha_objetivo || null, fusion.prioridad, fusion.categoria || null,
    fusion.estado, fusion.notas || null, ctx.ahora(), Number(id),
  );
  ctx.auditar(db, "meta", id, "editar", cambios, opciones.origen || "panel");
  return { ...obtener(db, id), calculo: calcular(db, id) };
}

function cambiarEstado(db, id, estado, opciones = {}) {
  if (!ESTADOS.includes(estado)) throw new Error("Estado inválido");
  const meta = obtener(db, id);
  if (!meta) throw new Error("Meta no encontrada");
  db.prepare("UPDATE fin_metas SET estado = ?, actualizado_en = ? WHERE id = ?")
    .run(estado, ctx.ahora(), Number(id));
  ctx.auditar(db, "meta", id, "estado", { desde: meta.estado, hasta: estado }, opciones.origen || "panel");
  return { id, estado };
}

/** Distribuye un importe entre metas activas según lo que falta a cada una. */
function distribuir(db, importeTexto, opciones = {}) {
  const monedas = ctx.configuracionMonedas(db);
  const moneda = ctx.dinero.codigoMoneda(opciones.moneda || ctx.monedaPrincipal(db));
  const total = importe(db, importeTexto, moneda);
  const fechaDistribucion = fecha(opciones.fecha, ctx.ahora());
  return ctx.transaccion(db, () => {
    const activos = listar(db, { estado: "activa" }).filter((m) => m.moneda === moneda);
    const restantes = activos.map((m) => ({
      meta: m,
      restante: BigInt(calcular(db, m.id, fechaDistribucion).restante),
    })).filter((item) => item.restante > 0n);
    const sumaRestantes = restantes.reduce((total, item) => total + item.restante, 0n);
    if (sumaRestantes === 0n) throw new Error("No hay metas con saldo pendiente");
    if (total > sumaRestantes) {
      throw new Error("El importe a distribuir no puede superar el saldo pendiente total de las metas");
    }

    // Primero se asignan partes enteras proporcionales. El resto se reparte
    // una unidad menor a una meta cada vez: así 2 unidades nunca desaparecen
    // cuando hay más metas que unidades disponibles.
    const partes = new Map(restantes.map((item) => [item.meta.id, {
      ...item,
      parte: (total * item.restante) / sumaRestantes,
    }]));
    let asignado = [...partes.values()].reduce((suma, item) => suma + item.parte, 0n);
    let residuo = total - asignado;
    for (const item of partes.values()) {
      if (residuo <= 0n) break;
      if (item.parte < item.restante) {
        item.parte += 1n;
        residuo -= 1n;
        asignado += 1n;
      }
    }

    const firma = crypto.createHash("sha256").update(
      `${total}:${moneda}:${fechaDistribucion}:${[...partes.keys()].join(",")}`,
    ).digest("hex").slice(0, 20);
    const resultados = [];
    for (const item of partes.values()) {
      if (item.parte <= 0n) continue;
      const r = registrarAporte(db, item.meta.id, {
        tipo: "aporte",
        importe: ctx.dinero.decimal(item.parte, moneda, monedas),
        moneda,
        fecha: fechaDistribucion,
        clave_idempotencia: `distribucion:${firma}:${item.meta.id}`,
      }, { origen: opciones.origen || "panel" });
      resultados.push({
        metaId: item.meta.id,
        importe: ctx.dinero.aEnteroSeguro(item.parte),
        ...r,
      });
    }
    if (asignado !== total) throw new Error("No se pudo distribuir el importe completo");
    return resultados;
  });
}

module.exports = {
  crear, obtener, listar, aportes, calcular, registrarAporte, actualizar,
  cambiarEstado, distribuir, ESTADOS,
};

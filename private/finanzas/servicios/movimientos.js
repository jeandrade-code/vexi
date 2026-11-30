// ============================================================
// Mis Finanzas — centro unificado de movimientos
// ------------------------------------------------------------
// Los filtros se traducen a SQL parametrizado: nunca se descarga
// todo el ledger para filtrar en JavaScript. Todo escrito es
// transaccional, auditable e idempotente.
// ============================================================
"use strict";

const crypto = require("node:crypto");
const ctx = require("./contexto");
const categoriasTipo = require("../lib/categoria-tipo");

const TIPOS = ["ingreso", "gasto", "transferencia", "aporte_meta", "retiro_meta", "pago_deuda", "conversion"];
const TIPOS_PUBLICOS = ["ingreso", "gasto"];
const CAMPOS_LEDGER_PROHIBIDOS = [
  "sentido", "grupo_id", "tasa_operacion_texto", "cuenta_destino_id",
  "recurrente_id", "ocurrencia_id", "meta_id", "equivalente",
  "moneda_principal", "tasa_id",
];
const ESTADOS = ["esperado", "recibido", "pendiente", "pagado", "cancelado", "anulado"];
const ORDENES = {
  fecha: "fecha", importe: "equivalente", descripcion: "descripcion",
  tipo: "tipo", categoria: "categoria_id", estado: "estado", id: "id",
};

function fechaValida(valor) {
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) throw new Error("Fecha inválida");
  return fecha.getTime();
}

/** Un «YYYY-MM-DD» final es todo el día, no sólo las 00:00. */
function fechaFinDia(valor) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(valor || ""))) {
    const fecha = new Date(`${valor}T23:59:59.999Z`);
    if (!Number.isNaN(fecha.getTime())) return fecha.getTime();
  }
  return fechaValida(valor);
}

function claveIdempotencia(datos, origen) {
  if (datos.clave_idempotencia) return String(datos.clave_idempotencia);
  const base = [
    origen || datos.origen || "panel", datos.tipo, datos.descripcion,
    datos.fecha, datos.importe, datos.moneda, datos.cuenta_id || "",
    datos.cuenta_destino_id || "",
  ].join("|");
  return crypto.createHash("sha256").update(base).digest("hex").slice(0, 32);
}

function validar(db, datos, parcial = false) {
  if (!parcial || datos.tipo !== undefined) {
    if (!TIPOS.includes(datos.tipo)) throw new Error("Tipo de movimiento inválido");
  }
  if (!parcial || datos.descripcion !== undefined) {
    const descripcion = String(datos.descripcion || "").trim();
    if (!descripcion || descripcion.length > 300) throw new Error("Descripción inválida");
  }
  const fecha = datos.fecha !== undefined ? fechaValida(datos.fecha) : ctx.ahora();
  const estado = datos.estado || (datos.tipo === "ingreso" ? "recibido" : "pagado");
  if (!ESTADOS.includes(estado)) throw new Error("Estado inválido");
  categoriasTipo.validarCategoriaParaTipo(db, datos.categoria_id, datos.tipo);
  for (const clave of ["cuenta_id", "cuenta_destino_id"]) {
    if (datos[clave]) {
      const fila = db.prepare("SELECT id FROM fin_cuentas WHERE id = ?").get(Number(datos[clave]));
      if (!fila) throw new Error("La cuenta no existe");
    }
  }
  return { fecha, estado };
}

/**
 * El endpoint genérico sólo admite operaciones externas de una sola pata.
 * Las conversiones, transferencias, aportes a metas y pagos de deuda tienen
 * servicios dedicados que construyen sus invariantes y relaciones internas.
 */
function validarEntradaPublica(db, datos, actual = null) {
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) {
    throw new Error("Datos de movimiento inválidos");
  }
  const prohibidos = CAMPOS_LEDGER_PROHIBIDOS.filter((campo) =>
    Object.prototype.hasOwnProperty.call(datos, campo));
  if (prohibidos.length) {
    throw new Error(`No se permiten campos internos en una operación pública: ${prohibidos.join(", ")}`);
  }

  const relacionInterna = actual && (
    actual.grupo_id || actual.sentido || actual.ocurrencia_id || actual.meta_id
  );
  const actualEsInterno = actual && (!TIPOS_PUBLICOS.includes(actual.tipo) || relacionInterna);
  if (actualEsInterno) {
    const estructurales = [
      "tipo", "importe", "moneda", "tasa", "cuenta_id", "cuenta_destino_id",
      "estado", "fecha", "categoria_id",
    ].filter((campo) => Object.prototype.hasOwnProperty.call(datos, campo));
    if (estructurales.length) {
      throw new Error(
        "Los movimientos internos sólo admiten cambios descriptivos; " +
        "usa su servicio dedicado para cambiar su estructura",
      );
    }
    return actual.tipo;
  }

  const tipo = datos.tipo !== undefined ? datos.tipo : actual?.tipo;
  if (!TIPOS_PUBLICOS.includes(tipo)) {
    if (TIPOS.includes(tipo)) {
      throw new Error(`El tipo ${tipo} debe registrarse mediante su servicio dedicado`);
    }
    throw new Error("Tipo de movimiento inválido");
  }

  const categoriaId = datos.categoria_id !== undefined
    ? datos.categoria_id : actual?.categoria_id;
  categoriasTipo.validarCategoriaParaTipo(db, categoriaId, tipo);
  const cuentaId = datos.cuenta_id !== undefined ? datos.cuenta_id : actual?.cuenta_id;
  if (cuentaId !== null && cuentaId !== undefined && cuentaId !== "") {
    const cuenta = db.prepare("SELECT id FROM fin_cuentas WHERE id = ?").get(Number(cuentaId));
    if (!cuenta) throw new Error("La cuenta no existe");
  }
  return tipo;
}

function crear(db, datos, opciones = {}) {
  const origen = opciones.origen || datos.origen || "panel";
  if (opciones.entradaPublica) validarEntradaPublica(db, datos);
  const { fecha, estado } = validar(db, datos);
  const clave = claveIdempotencia(datos, origen);
  const existente = db.prepare("SELECT id FROM fin_movimientos WHERE clave_idempotencia = ?").get(clave);
  if (existente) {
    return { duplicado: true, id: existente.id, mensaje: "Ese movimiento ya estaba registrado." };
  }
  let preparado;
  if (opciones.equivalentePrincipal !== undefined) {
    const nativo = ctx.prepararNativo(db, { ...datos, fecha });
    preparado = {
      ...nativo,
      equivalente: Number(opciones.equivalentePrincipal),
      tasaId: opciones.tasaId ?? null,
      tasaTexto: opciones.tasaTexto || "1",
      fuenteTasa: opciones.fuenteTasa || "operacion",
    };
  } else {
    preparado = ctx.prepararImporte(db, { ...datos, fecha });
  }
  if (preparado.requiereTasa) {
    return { requiereTasa: true, mensaje: preparado.mensaje, ...preparado };
  }
  const etiquetas = Array.isArray(datos.etiquetas)
    ? JSON.stringify(datos.etiquetas) : datos.etiquetas || "[]";
  const sentido = opciones.sentido || datos.sentido || null;
  if (sentido && !["entrada", "salida"].includes(sentido)) throw new Error("Sentido de movimiento inválido");
  return ctx.transaccion(db, () => {
    const info = db.prepare(`
      INSERT INTO fin_movimientos
        (fecha, tipo, descripcion, categoria_id, importe, moneda, equivalente,
         moneda_principal, tasa_id, tasa_texto, tasa_operacion_texto, grupo_id, sentido,
         cuenta_id, cuenta_destino_id, metodo_pago,
         estado, etiquetas, notas, recurrente_id, ocurrencia_id, meta_id,
         origen, clave_idempotencia, creado_en, actualizado_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      fecha, datos.tipo, String(datos.descripcion).trim(), datos.categoria_id || null,
      preparado.importe, preparado.moneda, preparado.equivalente, preparado.principal,
      preparado.tasaId, preparado.tasaTexto, opciones.tasaOperacionTexto || datos.tasa_operacion_texto || null,
      opciones.grupoId || datos.grupo_id || null, sentido,
      datos.cuenta_id || null, datos.cuenta_destino_id || null,
      datos.metodo_pago || null, estado, etiquetas, datos.notas || null,
      datos.recurrente_id || null, datos.ocurrencia_id || null, datos.meta_id || null,
      origen, clave, ctx.ahora(), ctx.ahora(),
    );
    const id = Number(info.lastInsertRowid);
    ctx.auditar(db, "movimiento", id, "crear", {
      tipo: datos.tipo, importe: preparado.importe, moneda: preparado.moneda,
      equivalente: preparado.equivalente, tasa: preparado.tasaTexto, estado, origen,
    }, origen);
    return {
      id, duplicado: false, importe: preparado.importe, moneda: preparado.moneda,
      equivalente: preparado.equivalente, tasa: preparado.tasaTexto,
      fuenteTasa: preparado.fuenteTasa, estado, fecha,
    };
  });
}

function obtener(db, id) {
  return db.prepare("SELECT * FROM fin_movimientos WHERE id = ?").get(Number(id)) || null;
}

function actualizar(db, id, cambios, opciones = {}) {
  const actual = obtener(db, id);
  if (!actual) throw new Error("Movimiento no encontrado");
  if (opciones.entradaPublica) validarEntradaPublica(db, cambios, actual);
  const fusion = { ...actual, ...cambios };
  validar(db, fusion);
  const monedas = ctx.configuracionMonedas(db);
  const principal = ctx.monedaPrincipal(db);
  const cambiaMoneda = cambios.moneda !== undefined && ctx.dinero.codigoMoneda(cambios.moneda) !== actual.moneda;
  const cambiaTasa = cambios.tasa !== undefined && String(cambios.tasa).trim() !== "";
  const cambiaImporte = cambios.importe !== undefined;
  let preparado;

  if (!cambiaMoneda && !cambiaTasa) {
    // Editar descripción, categoría, fecha o cuenta no puede recalcular la
    // equivalencia con una tasa nueva. Si cambia el importe, se reutiliza la
    // tasa histórica original.
    const importe = cambiaImporte
      ? ctx.dinero.aMenores(cambios.importe, fusion.moneda, monedas)
      : BigInt(actual.importe);
    let tasaTexto = actual.tasa_texto || "1";
    let tasaId = actual.tasa_id ?? null;
    if (actual.moneda !== principal) {
      if (!actual.tasa_texto && actual.tasa_id) {
        const tasa = db.prepare("SELECT tasa FROM fin_tasas WHERE id = ?").get(actual.tasa_id);
        if (tasa) tasaTexto = tasa.tasa;
      }
      if (!tasaTexto || tasaTexto === "1") {
        return { requiereTasa: true, mensaje: "El movimiento no conserva una tasa histórica utilizable." };
      }
    } else {
      tasaTexto = "1";
      tasaId = null;
    }
    const equivalente = ctx.dinero.convertir(importe, fusion.moneda, principal, tasaTexto, monedas);
    preparado = {
      importe: ctx.dinero.aEnteroSeguro(importe),
      moneda: fusion.moneda,
      principal,
      equivalente: ctx.dinero.aEnteroSeguro(equivalente),
      tasaId,
      tasaTexto,
      fuenteTasa: "historica",
    };
  } else {
    const importe = cambiaImporte
      ? cambios.importe
      : ctx.dinero.decimal(actual.importe, actual.moneda, monedas);
    preparado = ctx.prepararImporte(db, {
      ...fusion,
      importe,
      fecha: fusion.fecha,
    });
  }
  if (preparado.requiereTasa) return { requiereTasa: true, mensaje: preparado.mensaje };
  return ctx.transaccion(db, () => {
    db.prepare(`
      UPDATE fin_movimientos SET
        fecha = ?, tipo = ?, descripcion = ?, categoria_id = ?, importe = ?, moneda = ?,
        equivalente = ?, moneda_principal = ?, tasa_id = ?, tasa_texto = ?,
        cuenta_id = ?, cuenta_destino_id = ?,
        metodo_pago = ?, estado = ?, etiquetas = ?, notas = ?, actualizado_en = ?
      WHERE id = ?
    `).run(
      fusion.fecha, fusion.tipo, fusion.descripcion, fusion.categoria_id || null,
      preparado.importe, preparado.moneda, preparado.equivalente, preparado.principal,
      preparado.tasaId, preparado.tasaTexto,
      fusion.cuenta_id || null, fusion.cuenta_destino_id || null,
      fusion.metodo_pago || null, fusion.estado,
      Array.isArray(fusion.etiquetas) ? JSON.stringify(fusion.etiquetas) : fusion.etiquetas || "[]",
      fusion.notas || null, ctx.ahora(), Number(id),
    );
    ctx.auditar(db, "movimiento", id, "editar", cambios, opciones.origen || "panel");
    return obtener(db, id);
  });
}

/** Anular preserva el historial: es la operación segura por defecto. */
function anular(db, id, motivo, opciones = {}) {
  const actual = obtener(db, id);
  if (!actual) throw new Error("Movimiento no encontrado");
  if (actual.estado === "anulado") return { id, yaAnulado: true };
  return ctx.transaccion(db, () => {
    let ids = [];
    if (actual.grupo_id) {
      ids = db.prepare("SELECT id FROM fin_movimientos WHERE grupo_id = ? AND estado != 'anulado'")
        .all(actual.grupo_id).map((f) => Number(f.id));
    } else if (actual.tipo === "conversion") {
      // Compatibilidad con conversiones anteriores a `grupo_id`.
      ids = db.prepare(`
        SELECT id FROM fin_movimientos
        WHERE tipo = 'conversion' AND estado != 'anulado'
          AND (cuenta_id = ? OR cuenta_destino_id = ?)
          AND ABS(fecha - ?) < 1
      `).all(actual.cuenta_id, actual.cuenta_destino_id, actual.fecha).map((f) => Number(f.id));
      if (!ids.includes(Number(id))) ids.push(Number(id));
    } else {
      ids = [Number(id)];
    }
    ids = [...new Set(ids)];
    const marca = db.prepare("UPDATE fin_movimientos SET estado = 'anulado', actualizado_en = ? WHERE id = ?");
    for (const movimientoId of ids) marca.run(ctx.ahora(), movimientoId);

    if (actual.ocurrencia_id) {
      // La anulación no puede sobrescribir el snapshot esperado de la cuota.
      // El servicio de obligaciones lo reconcilia con los pagos vivos; aquí
      // sólo se marca que ya no está pagada.
      db.prepare(`
        UPDATE fin_ocurrencias SET estado = 'pendiente', movimiento_id = NULL, pagado_en = NULL
        WHERE id = ?
      `).run(actual.ocurrencia_id);
    }

    for (const movimientoId of ids) {
      const aporte = db.prepare("SELECT meta_id FROM fin_aportes WHERE movimiento_id = ?").get(movimientoId);
      if (!aporte) continue;
      db.prepare("UPDATE fin_aportes SET estado = 'anulado' WHERE movimiento_id = ?").run(movimientoId);
      const total = db.prepare(`
        SELECT COALESCE(SUM(CASE WHEN tipo = 'retiro' THEN -equivalente_meta ELSE equivalente_meta END), 0) AS total
        FROM fin_aportes WHERE meta_id = ? AND estado = 'activo'
      `).get(aporte.meta_id).total;
      db.prepare("UPDATE fin_metas SET ahorrado = ?, actualizado_en = ? WHERE id = ?")
        .run(Number(total || 0), ctx.ahora(), aporte.meta_id);
    }
    ctx.auditar(db, "movimiento", id, "anular", { motivo, movimientos: ids }, opciones.origen || "panel");
    return { id, anulado: true, movimientos: ids, ocurrencia_id: actual.ocurrencia_id || null };
  });
}

function eliminar(db, id, opciones = {}) {
  if (opciones.confirmar !== true) {
    throw new Error("Confirmación requerida para borrar un movimiento definitivamente");
  }
  const actual = obtener(db, id);
  if (!actual) throw new Error("Movimiento no encontrado");
  if (actual.ocurrencia_id) throw new Error("No se puede borrar un pago ligado a una obligación; anúlalo");
  if (["transferencia", "conversion", "aporte_meta", "retiro_meta"].includes(actual.tipo) || actual.grupo_id) {
    throw new Error("Los movimientos internos no se borran; anúlos para conservar el libro mayor");
  }
  return ctx.transaccion(db, () => {
    ctx.auditar(db, "movimiento", id, "eliminar", actual, opciones.origen || "panel");
    db.prepare("DELETE FROM fin_movimientos WHERE id = ?").run(Number(id));
    return { id, eliminado: true };
  });
}

function construirFiltros(filtros = {}, alias = "") {
  // Los valores se apilan en el MISMO orden en que se emiten los marcadores.
  const where = [];
  const valores = [];
  const col = (nombre) => (alias ? `${alias}.${nombre}` : nombre);
  const agregar = (clausula, ...args) => { where.push(clausula); valores.push(...args); };
  // Los tipos son texto ("ingreso", "gasto"); el resto de filtros son ids.
  // Convertir TODO a Number descartaba silenciosamente `tipo=ingreso`.
  const lista = (valor) => (Array.isArray(valor) ? valor : valor ? [valor] : [])
    .map((x) => (x && typeof x === "object" ? x.id : x))
    .filter((x) => x !== null && x !== undefined && x !== "")
    .map((x) => (typeof x === "string" && TIPOS.includes(x) ? x : Number(x)))
    .filter((x) => typeof x === "string" || Number.isFinite(x));
  if (filtros.desde !== undefined && filtros.desde !== null) agregar(`${col("fecha")} >= ?`, fechaValida(filtros.desde));
  if (filtros.hasta !== undefined && filtros.hasta !== null) agregar(`${col("fecha")} <= ?`, fechaFinDia(filtros.hasta));
  if (filtros.periodo) {
    const r = ctx.reglas.rango(filtros.periodo, filtros.ahora || Date.now(), filtros.personalizado);
    agregar(`${col("fecha")} BETWEEN ? AND ?`, r.desde, r.hasta);
  }
  const tipos = lista(filtros.tipos || filtros.tipo);
  if (tipos.length) agregar(`${col("tipo")} IN (${tipos.map(() => "?").join(",")})`, ...tipos);
  const estados = (Array.isArray(filtros.estados) ? filtros.estados : filtros.estado ? [filtros.estado] : [])
    .filter((e) => ESTADOS.includes(e));
  if (estados.length) agregar(`${col("estado")} IN (${estados.map(() => "?").join(",")})`, ...estados);
  const categorias = lista(filtros.categorias || filtros.categoria_id);
  if (categorias.length) agregar(`${col("categoria_id")} IN (${categorias.map(() => "?").join(",")})`, ...categorias);
  const monedas = (Array.isArray(filtros.monedas) ? filtros.monedas : filtros.moneda ? [filtros.moneda] : [])
    .map((m) => String(m).toUpperCase());
  if (monedas.length) agregar(`${col("moneda")} IN (${monedas.map(() => "?").join(",")})`, ...monedas);
  if (filtros.cuenta_id) {
    agregar(`(${col("cuenta_id")} = ? OR ${col("cuenta_destino_id")} = ?)`, Number(filtros.cuenta_id), Number(filtros.cuenta_id));
  }
  if (filtros.metodo_pago) agregar(`${col("metodo_pago")} = ?`, String(filtros.metodo_pago));
  if (filtros.recurrente_id) agregar(`${col("recurrente_id")} = ?`, Number(filtros.recurrente_id));
  if (filtros.meta_id) agregar(`${col("meta_id")} = ?`, Number(filtros.meta_id));
  if (filtros.origen) agregar(`${col("origen")} = ?`, String(filtros.origen));
  if (filtros.importe_min !== undefined) agregar(`${col("equivalente")} >= ?`, Number(filtros.importe_min));
  if (filtros.importe_max !== undefined) agregar(`${col("equivalente")} <= ?`, Number(filtros.importe_max));
  if (filtros.texto) {
    const buscar = `%${String(filtros.texto).toLowerCase()}%`;
    agregar(`(LOWER(${col("descripcion")}) LIKE ? OR LOWER(COALESCE(${col("notas")},'')) LIKE ? OR LOWER(${col("etiquetas")}) LIKE ?)`,
      buscar, buscar, buscar);
  }
  if (filtros.sin_categoria === true) where.push(`${col("categoria_id")} IS NULL`);
  if (filtros.solo_recurrentes === true) where.push(`${col("recurrente_id")} IS NOT NULL`);
  if (filtros.solo_manuales === true) where.push(`${col("recurrente_id")} IS NULL`);
  if (filtros.estado_pago) agregar(`${col("estado")} = ?`, String(filtros.estado_pago));

  return { sqlWhere: where.length ? `WHERE ${where.join(" AND ")}` : "", valores };
}

function listar(db, filtros = {}) {
  const { sqlWhere, valores } = construirFiltros(filtros);
  const campo = ORDENES[filtros.ordenar || "fecha"] || "fecha";
  const direccion = String(filtros.direccion || "desc").toLowerCase() === "asc" ? "ASC" : "DESC";
  const pagina = Math.max(1, Number(filtros.pagina || 1));
  const tamano = Math.min(500, Math.max(1, Number(filtros.tamano || 50)));
  const total = db.prepare(`SELECT COUNT(*) AS n FROM fin_movimientos ${sqlWhere}`).get(...valores).n;
  const totales = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN tipo = 'ingreso' AND estado IN ('recibido','pagado') THEN equivalente ELSE 0 END),0) AS ingresos,
      COALESCE(SUM(CASE WHEN tipo IN ('gasto','pago_deuda') AND estado IN ('pagado','recibido') THEN equivalente ELSE 0 END),0) AS gastos,
      COALESCE(SUM(CASE WHEN estado = 'pendiente' THEN equivalente ELSE 0 END),0) AS pendientes,
      COALESCE(SUM(CASE WHEN estado = 'esperado' THEN equivalente ELSE 0 END),0) AS esperados
    FROM fin_movimientos ${sqlWhere}
  `).get(...valores);
  const filas = db.prepare(`
    SELECT * FROM fin_movimientos ${sqlWhere}
    ORDER BY ${campo} ${direccion}, id ${direccion}
    LIMIT ? OFFSET ?
  `).all(...valores, tamano, (pagina - 1) * tamano);
  return {
    filas,
    total,
    pagina,
    paginas: Math.ceil(total / tamano),
    totales: {
      ingresos: Number(totales.ingresos),
      gastos: Number(totales.gastos),
      neto: Number(totales.ingresos) - Number(totales.gastos),
      pendientes: Number(totales.pendientes),
      esperados: Number(totales.esperados),
    },
  };
}

module.exports = {
  crear, obtener, actualizar, anular, eliminar, listar, validar,
  validarEntradaPublica, construirFiltros, fechaValida, fechaFinDia,
  TIPOS, TIPOS_PUBLICOS, CAMPOS_LEDGER_PROHIBIDOS, ESTADOS,
};

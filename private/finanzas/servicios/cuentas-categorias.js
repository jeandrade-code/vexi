// ============================================================
// Mis Finanzas — cuentas, transferencias, conversiones y categorías
// ============================================================
"use strict";

const crypto = require("node:crypto");
const ctx = require("./contexto");
const reglas = require("../lib/reglas");
const categoriasTipo = require("../lib/categoria-tipo");
const movimientos = require("./movimientos");

const TIPOS_CUENTA = ["efectivo", "banco", "digital", "inversion", "otro"];

function crearCuenta(db, datos, opciones = {}) {
  const moneda = ctx.dinero.codigoMoneda(datos.moneda || ctx.monedaPrincipal(db));
  if (!String(datos.nombre || "").trim()) throw new Error("Nombre requerido");
  if (!TIPOS_CUENTA.includes(datos.tipo || "otro")) throw new Error("Tipo de cuenta inválido");
  const saldo = ctx.dinero.aMenores(datos.saldo_inicial || "0", moneda, ctx.configuracionMonedas(db));
  const fecha = ctx.ahora();
  const preparado = ctx.prepararImporte(db, {
    importe: ctx.dinero.decimal(saldo, moneda, ctx.configuracionMonedas(db)),
    moneda,
    fecha,
    tasa: datos.tasa,
  });
  if (preparado.requiereTasa) throw new Error(preparado.mensaje);
  const info = db.prepare(`
    INSERT INTO fin_cuentas (
      nombre, tipo, moneda, saldo_inicial, saldo_inicial_equivalente,
      saldo_inicial_moneda_principal, saldo_inicial_tasa_texto,
      activa, notas, creado_en, actualizado_en
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(datos.nombre).trim(), datos.tipo || "otro", moneda,
    ctx.dinero.aEnteroSeguro(saldo), preparado.equivalente,
    preparado.principal, preparado.tasaTexto,
    datos.activa === false ? 0 : 1,
    datos.notas || null, fecha, fecha,
  );
  ctx.auditar(db, "cuenta", Number(info.lastInsertRowid), "crear", {
    nombre: datos.nombre, moneda, equivalente: preparado.equivalente,
  }, opciones.origen || "panel");
  return db.prepare("SELECT * FROM fin_cuentas WHERE id = ?").get(Number(info.lastInsertRowid));
}

/** Añade el snapshot principal de cuentas antiguas sin modificar sus filas. */
function prepararCuentas(db, cuentas) {
  return (cuentas || []).map((cuenta) => {
    const inicial = ctx.saldoInicialPrincipal(db, cuenta);
    return {
      ...cuenta,
      saldo_inicial_equivalente: inicial.convertible ? inicial.equivalente : null,
      saldo_inicial_moneda_principal: inicial.monedaPrincipal,
      saldo_inicial_tasa_texto: inicial.tasaTexto,
      saldo_inicial_convertible: inicial.convertible,
    };
  });
}

function listarCuentas(db) {
  const cuentas = db.prepare("SELECT * FROM fin_cuentas ORDER BY activa DESC, nombre").all();
  const preparadas = prepararCuentas(db, cuentas);
  const mov = db.prepare("SELECT * FROM fin_movimientos WHERE estado NOT IN ('anulado','cancelado')").all();
  const saldos = reglas.calcularSaldos(preparadas, mov, ctx.monedaPrincipal(db));
  return preparadas.map((c) => ({
    ...c,
    saldo_actual: saldos.porCuentaNativo[c.id] ?? Number(c.saldo_inicial),
    saldo_actual_equivalente: saldos.porCuenta[c.id] ?? 0,
    saldo_inicial_mostrable: Number(c.saldo_inicial),
  }));
}

function actualizarCuenta(db, id, cambios, opciones = {}) {
  const actual = db.prepare("SELECT * FROM fin_cuentas WHERE id = ?").get(Number(id));
  if (!actual) throw new Error("Cuenta no encontrada");
  const fusion = { ...actual, ...cambios };
  if (!String(fusion.nombre || "").trim()) throw new Error("Nombre requerido");
  if (!TIPOS_CUENTA.includes(fusion.tipo)) throw new Error("Tipo de cuenta inválido");
  const monedas = ctx.configuracionMonedas(db);
  const moneda = ctx.dinero.codigoMoneda(fusion.moneda);
  const cambiaMoneda = moneda !== actual.moneda;
  if (cambiaMoneda) {
    const movimientos = Number(db.prepare("SELECT COUNT(*) AS n FROM fin_movimientos WHERE cuenta_id = ? OR cuenta_destino_id = ?")
      .get(Number(id), Number(id)).n);
    if (movimientos) throw new Error("No se puede cambiar la moneda de una cuenta con movimientos");
  }
  const cambiaSaldo = cambios.saldo_inicial !== undefined;
  const cambiaTasa = cambios.tasa !== undefined && cambios.tasa !== null
    && String(cambios.tasa).trim() !== "";
  let saldo;
  let equivalente;
  let monedaPrincipal;
  let tasaTexto;

  if (!cambiaSaldo && !cambiaMoneda && !cambiaTasa) {
    // Editar nombre, notas o estado no redefine el snapshot monetario que ya
    // conserva la cuenta. La tasa histórica se mantiene exactamente como se
    // guardó, incluso si hoy existe otra referencia más reciente.
    saldo = BigInt(actual.saldo_inicial);
    equivalente = actual.saldo_inicial_equivalente;
    monedaPrincipal = actual.saldo_inicial_moneda_principal;
    tasaTexto = actual.saldo_inicial_tasa_texto;
  } else {
    saldo = cambios.saldo_inicial !== undefined
      ? ctx.dinero.aMenores(cambios.saldo_inicial, moneda, monedas)
      : moneda === actual.moneda
        ? BigInt(actual.saldo_inicial)
        : ctx.dinero.aMenores(
          ctx.dinero.decimal(actual.saldo_inicial, actual.moneda, monedas),
          moneda, monedas,
        );
    const preparado = ctx.prepararImporte(db, {
      importe: ctx.dinero.decimal(saldo, moneda, monedas),
      moneda,
      fecha: actual.creado_en || ctx.ahora(),
      tasa: cambiaTasa ? cambios.tasa : undefined,
    });
    if (preparado.requiereTasa) throw new Error(preparado.mensaje);
    equivalente = preparado.equivalente;
    monedaPrincipal = preparado.principal;
    tasaTexto = preparado.tasaTexto;
  }

  db.prepare(`
    UPDATE fin_cuentas SET nombre = ?, tipo = ?, moneda = ?, saldo_inicial = ?,
      saldo_inicial_equivalente = ?, saldo_inicial_moneda_principal = ?,
      saldo_inicial_tasa_texto = ?, activa = ?, notas = ?, actualizado_en = ? WHERE id = ?
  `).run(
    String(fusion.nombre).trim(), fusion.tipo, moneda, ctx.dinero.aEnteroSeguro(saldo),
    equivalente, monedaPrincipal, tasaTexto,
    fusion.activa === false || fusion.activa === 0 ? 0 : 1,
    fusion.notas || null, ctx.ahora(), Number(id),
  );
  ctx.auditar(db, "cuenta", id, "editar", cambios, opciones.origen || "panel");
  return db.prepare("SELECT * FROM fin_cuentas WHERE id = ?").get(Number(id));
}

/**
 * Transferencia entre cuentas propias: neto cero en el dinero disponible.
 * Con monedas distintas se registra una conversión con su tasa histórica
 * en ambas partes y, si aplica, una comisión como gasto separado.
 */
function transferir(db, datos, opciones = {}) {
  const origen = db.prepare("SELECT * FROM fin_cuentas WHERE id = ?").get(Number(datos.cuenta_id));
  const destino = db.prepare("SELECT * FROM fin_cuentas WHERE id = ?").get(Number(datos.cuenta_destino_id));
  if (!origen || !destino) throw new Error("Cuentas inexistente");
  if (origen.id === destino.id) throw new Error("La cuenta de origen y destino debe ser distinta");
  const fecha = movimientos.fechaValida(datos.fecha === undefined ? ctx.ahora() : datos.fecha);
  const monedas = ctx.configuracionMonedas(db);
  const principal = ctx.monedaPrincipal(db);
  if (datos.moneda && ctx.dinero.codigoMoneda(datos.moneda) !== origen.moneda) {
    throw new Error("La moneda debe coincidir con la cuenta de origen; la conversión se define con `tasa`");
  }
  const importeOrigen = ctx.dinero.aMenores(datos.importe, origen.moneda, monedas);
  if (importeOrigen <= 0n) throw new Error("El importe debe ser mayor a cero");
  const clave = datos.clave_idempotencia
    || `transfer:${origen.id}:${destino.id}:${importeOrigen}:${fecha}`;
  const procedencia = opciones.origen || "panel";

  // La tasa de la cuenta origen→destino define el importe nativo recibido.
  // La tasa hacia la moneda principal es independiente y se conserva en las
  // dos patas para que sus equivalentes representen el mismo valor.
  const tasaPrincipalOrigen = origen.moneda === principal
    ? { id: null, texto: "1", tasa: "1", fuente: "identica" }
    : ctx.resolverTasa(db, origen.moneda, principal, fecha, datos.tasa_principal || null);
  if (!tasaPrincipalOrigen) {
    return {
      requiereTasa: true,
      mensaje: `Se necesita una tasa ${origen.moneda}/${principal} para esa fecha.`,
    };
  }
  const equivalenteOrigen = ctx.dinero.aEnteroSeguro(ctx.dinero.convertir(
    importeOrigen, origen.moneda, principal, tasaPrincipalOrigen.tasa, monedas,
  ));
  const origenTexto = ctx.dinero.decimal(importeOrigen, origen.moneda, monedas);

  let tasaOrigenDestino = null;
  let idTasaOperacion = null;
  let importeDestino = null;
  let tasaDestinoPrincipal = null;
  if (origen.moneda !== destino.moneda) {
    // `tasa` se expresa como origen → destino (cuántas unidades de destino
    // vale una de origen). Sin tasa explícita se busca una guardada/inversa.
    let encontrada = null;
    if (datos.tasa) {
      const t = ctx.dinero.tasa(datos.tasa);
      idTasaOperacion = ctx.registrarTasa(db, {
        origen: origen.moneda, destino: destino.moneda, tasa: t.texto, fecha, fuente: "manual",
      });
      encontrada = { id: idTasaOperacion, texto: t.texto, tasa: t.texto, fuente: "manual" };
    } else {
      encontrada = ctx.resolverTasa(db, origen.moneda, destino.moneda, fecha, null);
    }
    if (!encontrada) {
      return {
        requiereTasa: true,
        mensaje: `Se necesita una tasa ${origen.moneda}/${destino.moneda} para esa fecha.`,
      };
    }
    tasaOrigenDestino = encontrada.texto || encontrada.tasa || String(encontrada);
    idTasaOperacion = encontrada.id || idTasaOperacion;
    importeDestino = ctx.dinero.convertir(
      importeOrigen, origen.moneda, destino.moneda, tasaOrigenDestino, monedas,
    );
    if (importeDestino <= 0n) throw new Error("La conversión produce un importe inválido");
    const infoPrincipal = ctx.dinero.moneda(principal, monedas);
    const infoDestino = ctx.dinero.moneda(destino.moneda, monedas);
    let numerador = BigInt(equivalenteOrigen) * (10n ** BigInt(infoDestino.decimales));
    let denominador = BigInt(importeDestino) * (10n ** BigInt(infoPrincipal.decimales));
    const comun = (function gcd(a, b) {
      while (b) [a, b] = [b, a % b];
      return a;
    })(numerador, denominador);
    if (comun > 1n) { numerador /= comun; denominador /= comun; }
    tasaDestinoPrincipal = `${numerador}/${denominador}`;
  }

  return ctx.transaccion(db, () => {
    // Cada operación tiene su propio grupo: dos transferencias coincidentes
    // nunca deben anularse o editarse como si fueran la misma pata.
    const grupoId = crypto.randomUUID();
    const salida = movimientos.crear(db, {
      tipo: origen.moneda === destino.moneda ? "transferencia" : "conversion",
      descripcion: datos.descripcion || `Transferencia a ${destino.nombre}`,
      fecha,
      importe: origenTexto, moneda: origen.moneda,
      cuenta_id: origen.id, cuenta_destino_id: destino.id,
      estado: "pagado", notas: datos.notas || null,
      clave_idempotencia: clave,
    }, {
      origen: procedencia,
      equivalentePrincipal: equivalenteOrigen,
      tasaId: tasaPrincipalOrigen.id || null,
      tasaTexto: tasaPrincipalOrigen.texto || "1",
      tasaOperacionTexto: tasaOrigenDestino,
      sentido: "salida",
      grupoId,
    });
    if (salida.duplicado) return { duplicado: true, id: salida.id };

    let entrada = null;
    if (importeDestino !== null) {
      const idTasaDestino = ctx.registrarTasa(db, {
        origen: destino.moneda, destino: principal, tasa: tasaDestinoPrincipal,
        fecha, fuente: "operacion", referencia: `equivalente de conversión ${grupoId}`,
      });
      entrada = movimientos.crear(db, {
        tipo: "conversion",
        descripcion: `Recepción desde ${origen.nombre}`,
        fecha,
        importe: ctx.dinero.decimal(importeDestino, destino.moneda, monedas),
        moneda: destino.moneda,
        cuenta_id: destino.id, cuenta_destino_id: origen.id,
        estado: "pagado",
        clave_idempotencia: `transfer-entrada:${salida.id}`,
      }, {
        origen: procedencia,
        equivalentePrincipal: equivalenteOrigen,
        tasaId: idTasaDestino,
        tasaTexto: tasaDestinoPrincipal,
        tasaOperacionTexto: tasaOrigenDestino,
        sentido: "entrada",
        grupoId,
      });
      if (entrada.requiereTasa || entrada.duplicado) {
        throw new Error("No se pudo registrar la recepción de la conversión");
      }
    }
    if (datos.comision) {
      const comision = ctx.dinero.aMenores(datos.comision, origen.moneda, monedas);
      const equivalenteComision = ctx.dinero.aEnteroSeguro(ctx.dinero.convertir(
        comision, origen.moneda, principal, tasaPrincipalOrigen.tasa, monedas,
      ));
      movimientos.crear(db, {
        tipo: "gasto",
        descripcion: `Comisión de conversión ${origen.moneda}/${destino.moneda}`,
        fecha,
        importe: datos.comision, moneda: origen.moneda,
        cuenta_id: origen.id, estado: "pagado",
        clave_idempotencia: `comision:${salida.id}`,
      }, {
        origen: procedencia,
        equivalentePrincipal: equivalenteComision,
        tasaId: tasaPrincipalOrigen.id || null,
        tasaTexto: tasaPrincipalOrigen.texto || "1",
      });
    }
    ctx.auditar(db, "cuenta", origen.id, "transferir", {
      destino: destino.id, importe: ctx.dinero.aEnteroSeguro(importeOrigen),
      equivalente: equivalenteOrigen,
      tasa: tasaOrigenDestino || tasaPrincipalOrigen.texto,
      idEntrada: entrada ? entrada.id : null,
      grupoId,
    }, procedencia);
    return {
      ...salida, idEntrada: entrada ? entrada.id : null,
      importeDestino: importeDestino === null ? null : ctx.dinero.aEnteroSeguro(importeDestino),
      monedaDestino: destino.moneda,
      equivalente: equivalenteOrigen,
      tasa: tasaOrigenDestino || tasaPrincipalOrigen.texto,
      grupoId,
    };
  });
}

function listarCategorias(db, filtros = {}) {
  const where = [];
  const valores = [];
  if (filtros.tipo) { where.push("c.tipo = ?"); valores.push(String(filtros.tipo)); }
  if (filtros.estado) { where.push("c.estado = ?"); valores.push(String(filtros.estado)); }
  if (String(filtros.activas) === "1" || filtros.activas === true) where.push("c.estado = 'activa'");
  return db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM fin_movimientos m WHERE m.categoria_id = c.id) AS usos,
           p.nombre AS padre_nombre
    FROM fin_categorias c LEFT JOIN fin_categorias p ON p.id = c.padre_id
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY c.tipo, c.padre_id IS NOT NULL, c.orden, c.nombre
  `).all(...valores);
}

function crearCategoria(db, datos, opciones = {}) {
  if (!["ingreso", "gasto"].includes(datos.tipo)) throw new Error("Tipo de categoría inválido");
  if (!String(datos.nombre || "").trim()) throw new Error("Nombre requerido");
  const duplicada = db.prepare("SELECT id FROM fin_categorias WHERE nombre = ? AND tipo = ?")
    .get(String(datos.nombre).trim(), datos.tipo);
  if (duplicada) throw new Error("Ya existe una categoría con ese nombre y tipo");
  if (datos.padre_id) {
    const padre = db.prepare("SELECT id, tipo FROM fin_categorias WHERE id = ?").get(Number(datos.padre_id));
    if (!padre || padre.tipo !== datos.tipo) throw new Error("La categoría padre no es válida");
  }
  const info = db.prepare(`
    INSERT INTO fin_categorias (nombre, tipo, padre_id, icono, color, descripcion, estado, orden, creado_en)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(datos.nombre).trim(), datos.tipo, datos.padre_id || null, datos.icono || "dots",
    datos.color || "#8A8A96", datos.descripcion || null, datos.estado || "activa",
    Number(datos.orden || 0), ctx.ahora(),
  );
  ctx.auditar(db, "categoria", Number(info.lastInsertRowid), "crear", datos, opciones.origen || "panel");
  return db.prepare("SELECT * FROM fin_categorias WHERE id = ?").get(Number(info.lastInsertRowid));
}

/** Conflicto de dominio: la API lo traduce a HTTP 409. */
function errorDominio409(mensaje, codigo, detalles) {
  const error = Object.assign(new Error(mensaje), {
    status: 409,
    statusCode: 409,
    codigo,
  });
  if (detalles !== undefined) error.detalles = detalles;
  return error;
}

/** Historial attached directly to a category or to any of its descendants. */
function historialRamaCategoria(db, categoriaId) {
  return db.prepare(`
    WITH RECURSIVE rama(id) AS (
      SELECT id FROM fin_categorias WHERE id = ?
      UNION
      SELECT c.id FROM fin_categorias c JOIN rama r ON c.padre_id = r.id
    )
    SELECT
      (SELECT COUNT(*) FROM rama) AS categorias,
      (SELECT COUNT(*) FROM fin_movimientos m
        WHERE m.categoria_id IN (SELECT id FROM rama)) AS movimientos,
      (SELECT COUNT(*) FROM fin_recurrentes r
        WHERE r.categoria_id IN (SELECT id FROM rama)) AS recurrentes,
      (SELECT COUNT(*) FROM fin_presupuestos p
        WHERE p.categoria_id IN (SELECT id FROM rama)) AS presupuestos
  `).get(Number(categoriaId));
}

/** A proposed parent is cyclic when it already belongs to the category's subtree. */
function esDescendiente(db, categoriaId, descendienteId) {
  return !!db.prepare(`
    WITH RECURSIVE descendientes(id) AS (
      SELECT id FROM fin_categorias WHERE id = ?
      UNION
      SELECT c.id FROM fin_categorias c JOIN descendientes d ON c.padre_id = d.id
    )
    SELECT 1 AS existe FROM descendientes WHERE id = ? LIMIT 1
  `).get(Number(categoriaId), Number(descendienteId));
}

function conflictosPresupuestosFusion(db, origenId, destinoId) {
  return db.prepare(`
    SELECT o.periodo, o.id AS presupuesto_origen_id, d.id AS presupuesto_destino_id
    FROM fin_presupuestos o
    JOIN fin_presupuestos d ON d.periodo = o.periodo AND d.categoria_id = ?
    WHERE o.categoria_id = ?
    ORDER BY o.periodo
  `).all(Number(destinoId), Number(origenId));
}

/** Categorías de la rama, incluida la propia. */
function idsDeRama(db, id) {
  return db.prepare(`
    WITH RECURSIVE rama(id) AS (
      SELECT id FROM fin_categorias WHERE id = ?
      UNION
      SELECT c.id FROM fin_categorias c JOIN rama r ON c.padre_id = r.id
    )
    SELECT id FROM rama
  `).all(Number(id)).map((fila) => Number(fila.id));
}

function ramaTieneHistorial(db, id) {
  const ids = idsDeRama(db, id);
  if (!ids.length) return false;
  const marcadores = ids.map(() => "?").join(",");
  const usos = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM fin_movimientos WHERE categoria_id IN (${marcadores})) AS movimientos,
      (SELECT COUNT(*) FROM fin_recurrentes WHERE categoria_id IN (${marcadores})) AS recurrentes,
      (SELECT COUNT(*) FROM fin_presupuestos WHERE categoria_id IN (${marcadores})) AS presupuestos
  `).get(...ids);
  return Number(usos.movimientos || 0) > 0
    || Number(usos.recurrentes || 0) > 0
    || Number(usos.presupuestos || 0) > 0;
}

/** Un padre propuesto no puede estar dentro de la propia rama. */
function categoriaProvocariaCiclo(db, id, padreId) {
  if (!padreId) return false;
  return Boolean(db.prepare(`
    WITH RECURSIVE ascendientes(id, padre_id) AS (
      SELECT id, padre_id FROM fin_categorias WHERE id = ?
      UNION
      SELECT c.id, c.padre_id
      FROM fin_categorias c JOIN ascendientes a ON c.id = a.padre_id
    )
    SELECT 1 FROM ascendientes WHERE id = ? LIMIT 1
  `).get(Number(padreId), Number(id)));
}

function actualizarCategoria(db, id, cambios, opciones = {}) {
  const actual = db.prepare("SELECT * FROM fin_categorias WHERE id = ?").get(Number(id));
  if (!actual) throw new Error("Categoría no encontrada");
  const fusion = { ...actual, ...cambios };
  if (!["ingreso", "gasto"].includes(fusion.tipo)) throw new Error("Tipo de categoría inválido");
  const cambiaTipo = cambios.tipo !== undefined && cambios.tipo !== actual.tipo;
  const padreAnterior = actual.padre_id || null;
  const padreNuevo = fusion.padre_id || null;
  const cambiaPadre = Number(padreAnterior || 0) !== Number(padreNuevo || 0);
  if (cambiaTipo || cambiaPadre) {
    if (ramaTieneHistorial(db, id)) {
      const error = new Error(
        "No se puede cambiar el tipo o la jerarquía de una categoría con historial; " +
        "crea otra categoría y reasigna los movimientos explícitamente",
      );
      error.status = 409;
      // La ruta y la vista traducen este código; sin él el error llegaba como
      // texto suelto y la UI en inglés mostraba el mensaje en español.
      error.codigo = "fin.error.categoria_tipo_bloqueado";
      throw error;
    }
  }
  if (fusion.padre_id === Number(id)) throw new Error("Una categoría no puede ser su propia padre");
  if (categoriaProvocariaCiclo(db, id, fusion.padre_id)) {
    const error = new Error("Ese padre crearía un ciclo de categorías");
    error.status = 409;
    throw error;
  }
  if (fusion.padre_id) {
    const padre = db.prepare("SELECT id, tipo FROM fin_categorias WHERE id = ?").get(Number(fusion.padre_id));
    if (!padre || padre.tipo !== fusion.tipo) throw new Error("La categoría padre no es válida");
  }
  db.prepare(`
    UPDATE fin_categorias SET nombre = ?, tipo = ?, icono = ?, color = ?, descripcion = ?,
      estado = ?, orden = ?, padre_id = ? WHERE id = ?
  `).run(
    fusion.nombre, fusion.tipo, fusion.icono, fusion.color, fusion.descripcion || null,
    fusion.estado, fusion.orden, fusion.padre_id || null, Number(id),
  );
  // Las categorías hijas conservan el mismo tipo para no dejar movimientos
  // de gasto bajo una categoría de ingreso (o viceversa).
  db.prepare("UPDATE fin_categorias SET tipo = ? WHERE padre_id = ?").run(fusion.tipo, Number(id));
  ctx.auditar(db, "categoria", id, "editar", cambios, opciones.origen || "panel");
  return db.prepare("SELECT * FROM fin_categorias WHERE id = ?").get(Number(id));
}

/** Archivar conserva todos los movimientos históricos. */
function archivarCategoria(db, id, archivar = true, opciones = {}) {
  db.prepare("UPDATE fin_categorias SET estado = ? WHERE id = ?")
    .run(archivar ? "archivada" : "activa", Number(id));
  ctx.auditar(db, "categoria", id, archivar ? "archivar" : "reactivar", {}, opciones.origen || "panel");
  return db.prepare("SELECT * FROM fin_categorias WHERE id = ?").get(Number(id));
}

/**
 * Borrar una categoría en uso exige reasignación explícita; nunca se
 * pierden movimientos ni se recalculan sus importes históricos.
 */
function eliminarCategoria(db, id, opciones = {}) {
  const usos = db.prepare("SELECT COUNT(*) AS n FROM fin_movimientos WHERE categoria_id = ?").get(Number(id)).n;
  if (usos) {
    const categoria = db.prepare("SELECT id, tipo FROM fin_categorias WHERE id = ?").get(Number(id));
    if (!categoria) throw new Error("Categoría no encontrada");
    if (!opciones.reasignar_a) {
      return { requiereReasignacion: true, usos, mensaje: "La categoría tiene movimientos; indícales otra categoría." };
    }
    // Reasignar gastos a una categoría de ingreso (o viceversa) dejaría el
    // ledger incoherente; se aplica la misma regla que al crear movimientos.
    categoriasTipo.validarCategoriaParaTipo(db, opciones.reasignar_a, categoria.tipo);
  }
  return ctx.transaccion(db, () => {
    if (usos) {
      db.prepare("UPDATE fin_movimientos SET categoria_id = ? WHERE categoria_id = ?")
        .run(Number(opciones.reasignar_a), Number(id));
    }
    db.prepare("UPDATE fin_categorias SET padre_id = NULL WHERE padre_id = ?").run(Number(id));
    db.prepare("DELETE FROM fin_categorias WHERE id = ?").run(Number(id));
    ctx.auditar(db, "categoria", id, "eliminar", { reasignar_a: opciones.reasignar_a || null }, opciones.origen || "panel");
    return { id, eliminada: true, reasignados: usos };
  });
}

function fusionarCategorias(db, id, destinoId, opciones = {}) {
  if (Number(id) === Number(destinoId)) throw new Error("No se puede fusionar una categoría consigo misma");
  const origen = db.prepare("SELECT * FROM fin_categorias WHERE id = ?").get(Number(id));
  const destino = db.prepare("SELECT * FROM fin_categorias WHERE id = ?").get(Number(destinoId));
  if (!origen || !destino || origen.tipo !== destino.tipo) throw new Error("Categorías incompatibles");
  const conflictos = db.prepare(`
    SELECT p.periodo
    FROM fin_presupuestos p
    WHERE p.categoria_id = ?
      AND EXISTS (
        SELECT 1 FROM fin_presupuestos destino
        WHERE destino.categoria_id = ? AND destino.periodo = p.periodo
      )
    ORDER BY p.periodo
  `).all(origen.id, destino.id);
  if (conflictos.length) {
    const error = new Error(
      `No se puede fusionar: el destino ya tiene presupuestos para ${conflictos.map((c) => c.periodo).join(", ")}`,
    );
    error.status = 409;
    throw error;
  }
  return ctx.transaccion(db, () => {
    const movimientos = db.prepare("UPDATE fin_movimientos SET categoria_id = ? WHERE categoria_id = ?")
      .run(destino.id, origen.id).changes;
    const recurrentes = db.prepare("UPDATE fin_recurrentes SET categoria_id = ? WHERE categoria_id = ?")
      .run(destino.id, origen.id).changes;
    const presupuestos = db.prepare("UPDATE fin_presupuestos SET categoria_id = ? WHERE categoria_id = ?")
      .run(destino.id, origen.id).changes;
    db.prepare("UPDATE fin_categorias SET padre_id = NULL WHERE padre_id = ?").run(origen.id);
    db.prepare("DELETE FROM fin_categorias WHERE id = ?").run(origen.id);
    ctx.auditar(db, "categoria", id, "fusionar", {
      destino: destino.id, movimientos, recurrentes, presupuestos,
    }, opciones.origen || "panel");
    return {
      fusionada: true,
      movimientosReasignados: movimientos,
      recurrentesReasignados: recurrentes,
      presupuestosReasignados: presupuestos,
      destino: destino.id,
    };
  });
}

module.exports = {
  crearCuenta, listarCuentas, prepararCuentas, actualizarCuenta, transferir,
  listarCategorias, crearCategoria, actualizarCategoria, archivarCategoria,
  eliminarCategoria, fusionarCategorias,
};

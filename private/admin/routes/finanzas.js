// ============================================================
// Rutas de Mis Finanzas — API REST del panel
// ------------------------------------------------------------
// Toda operación pasa por servicios validados. La IA y la voz no
// ejecutan SQL: llaman a estas mismas funciones con parámetros
// tipados. Errores de validación => 400; fallos reales => 500.
// ============================================================
"use strict";

const path = require("node:path");
const { asegurarEsquemaFinanzas } = require(path.join(__dirname, "..", "..", "finanzas", "esquema"));
const { crearServicios } = require(path.join(__dirname, "..", "..", "finanzas", "servicios"));
const notificacionesWindows = require(path.join(__dirname, "..", "..", "organizacion", "notificaciones"));

/** Traduce errores de dominio a un contrato HTTP estable y seguro. */
function estadoHttpError(error) {
  const explicito = Number(error?.status || error?.statusCode);
  if ([400, 404, 409].includes(explicito)) return explicito;
  if (explicito === 500) return 500;

  const nombre = String(error?.name || "");
  if (["TypeError", "RangeError", "ReferenceError", "SyntaxError", "SqliteError"].includes(nombre)) {
    return 500;
  }
  if (String(error?.codigo || "").startsWith("fin.error.")) return 400;

  const mensaje = String(error?.message || "");
  if (/no (?:se )?(?:encontr[oó]|encontrada|existe)\b/i.test(mensaje)
    || /inexistente/i.test(mensaje)) {
    return 404;
  }
  if (/ya existe/i.test(mensaje)
    || /duplicad/i.test(mensaje)
    || /no se puede cambiar la moneda de una cuenta con movimientos/i.test(mensaje)
    || /no se puede (?:borrar|eliminar)/i.test(mensaje)
    || /no se borran/i.test(mensaje)
    || /no admite/i.test(mensaje)
    || /no puede superar/i.test(mensaje)
    || /est[aá] cancelada/i.test(mensaje)
    || /no se pudo registrar la recepci[oó]n/i.test(mensaje)
    || /categor[ií]as incompatibles/i.test(mensaje)
    || /frecuencia no avanza/i.test(mensaje)) {
    return 409;
  }
  if (/inv[aá]lid/i.test(mensaje)
    || /v[aá]lid/i.test(mensaje)
    || /requerid/i.test(mensaje)
    || /necesita(?:n)?\b/i.test(mensaje)
    || /\bdebe\b/i.test(mensaje)
    || /no se permit/i.test(mensaje)
    || /servicio dedicado/i.test(mensaje)
    || /s[oó]lo admiten cambios/i.test(mensaje)
    || /no corresponde/i.test(mensaje)
    || /moneda principal/i.test(mensaje)
    || /moneda no disponible/i.test(mensaje)
    || /fuera del rango/i.test(mensaje)
    || /admite hasta/i.test(mensaje)
    || /no soportado/i.test(mensaje)
    || /per[ií]odo desconocido/i.test(mensaje)
    || /frecuencia desconocida/i.test(mensaje)
    || /modalidad.*desconocida/i.test(mensaje)
    || /sistema.*desconocido/i.test(mensaje)
    || /rango personalizado/i.test(mensaje)
    || /confirmaci[oó]n requerida/i.test(mensaje)
    || /no hay\b/i.test(mensaje)
    || /no puede ser/i.test(mensaje)
    || /para anular/i.test(mensaje)
    || /importe (?:vac[ií]o|inv[aá]lid)/i.test(mensaje)
    || /tasa vac[ií]a/i.test(mensaje)
    || /regla 50\/30\/20|porcentajes?|sumar 100/i.test(mensaje)) {
    return 400;
  }
  return 500;
}

function responderError(res, error) {
  if (res.headersSent) return;
  const estado = estadoHttpError(error);
  const mensaje = estado === 500
    ? "Error interno de Mis Finanzas"
    : String(error?.message || "Solicitud inválida");
  const cuerpo = { error: mensaje };
  if (estado !== 500 && error?.codigo) cuerpo.codigo = String(error.codigo);
  res.status(estado).json(cuerpo);
}

function registrar(app, { db, bandeja, notificarWindows }) {
  // El panel puede arrancar antes del wizard. LaBD puede aparecer después,
  // así que este estado se consulta por petición y no se congela al montar
  // las rutas; de lo contrario Mis Finanzas quedaría en 503 hasta reiniciar.
  let migracion = null;
  function prepararBase() {
    if (typeof db.dbExiste === "function" && !db.dbExiste()) return null;
    if (!migracion) migracion = asegurarEsquemaFinanzas(db);
    return migracion;
  }
  const s = crearServicios(db);
  const notificar = typeof notificarWindows === "function"
    ? notificarWindows : notificacionesWindows.notificar;

  function envolver(fn) {
    return async (req, res) => {
      try {
        // La preparación de la BD forma parte del mismo límite protegido que
        // los handlers: un fallo de esquema nunca se confunde con un 400.
        if (!prepararBase()) {
          res.status(503).json({ error: "La base de datos todavía no fue creada por el asistente inicial" });
          return;
        }
        const resultado = await fn(req, res);
        if (res.headersSent) return;
        if (resultado === null || resultado === undefined) {
          res.status(404).json({ error: "Recurso no encontrado" });
          return;
        }
        if (Buffer.isBuffer(resultado.archivo)) {
          const nombre = String(resultado.nombre || "finanzas").replace(/["\r\n]/g, "_");
          res.setHeader("Content-Type", resultado.mime || "application/octet-stream");
          res.setHeader("Content-Disposition", `attachment; filename="${nombre}"`);
          res.end(resultado.archivo);
          return;
        }
        res.json(resultado);
      } catch (error) {
        responderError(res, error);
      }
    };
  }

  function origenDe(req) {
    return String(req.body?.origen || req.query?.origen || "panel");
  }

  /** Impide que el API público active atajos reservados a flujos internos. */
  function rechazarOpcionesInternas(cuerpo, campos) {
    const encontrados = campos.filter((campo) =>
      Object.prototype.hasOwnProperty.call(cuerpo || {}, campo));
    if (encontrados.length) {
      const error = new Error(`La API pública no admite opciones internas: ${encontrados.join(", ")}`);
      error.status = 400;
      throw error;
    }
  }

  const PORCENTAJES_5020 = {
    FIN_5020_NECESIDADES: 50,
    FIN_5020_DESEOS: 30,
    FIN_5020_AHORRO: 20,
  };

  /** Referencias mensuales: números no negativos, jamás texto libre. */
  function validarReferencias(cambios) {
    for (const clave of ["FIN_INGRESO_MENSUAL_REFERENCIA", "FIN_GASTO_MENSUAL_REFERENCIA"]) {
      if (!Object.prototype.hasOwnProperty.call(cambios, clave)) continue;
      const texto = String(cambios[clave] ?? "").trim();
      if (!/^\d{1,15}(\.\d{1,2})?$/.test(texto)) {
        throw new Error(`${clave} debe ser un número no negativo`);
      }
    }
  }

  /** Normaliza la configuración antes de escribir: una sola moneda para todo. */
  function normalizarConfig(cambios) {
    validarConfig5020(cambios);
    validarReferencias(cambios);
    const salida = { ...cambios };
    if (Object.prototype.hasOwnProperty.call(salida, "FIN_WIZARD")
      && !["pendiente", "completado", "omitido"].includes(String(salida.FIN_WIZARD))) {
      throw new Error("Estado de configuración inicial inválido");
    }
    const informes = Object.prototype.hasOwnProperty.call(salida, "FIN_MONEDA_INFORMES");
    const principal = Object.prototype.hasOwnProperty.call(salida, "FIN_MONEDA_PRINCIPAL");
    if (informes) {
      // El catálogo crece con la API real. Si el wizard eligió una divisa que
      // todavía no estaba sembrada, se registra antes de validarla: «Ahora no»
      // debe funcionar aunque las tasas externas no hayan cargado todavía.
      s.ctx.asegurarMonedaElegible(db, salida.FIN_MONEDA_INFORMES);
      const deseada = s.ctx.monedaRegistrada(db, salida.FIN_MONEDA_INFORMES);
      if (principal) s.ctx.asegurarMonedaElegible(db, salida.FIN_MONEDA_PRINCIPAL);
      const principalActual = principal
        ? s.ctx.monedaRegistrada(db, salida.FIN_MONEDA_PRINCIPAL)
        : s.ctx.monedaPrincipal(db);
      if (deseada !== principalActual) {
        throw new Error("La moneda de informes es siempre la moneda principal");
      }
      delete salida.FIN_MONEDA_INFORMES;
    }
    if (principal) {
      s.ctx.asegurarMonedaElegible(db, salida.FIN_MONEDA_PRINCIPAL);
      salida.FIN_MONEDA_PRINCIPAL = s.ctx.monedaRegistrada(db, salida.FIN_MONEDA_PRINCIPAL);
      salida.FIN_MONEDA_INFORMES = salida.FIN_MONEDA_PRINCIPAL;
    }
    return salida;
  }

  /** La regla es opcional, pero si se configura debe ser entera y sumar 100. */
  function validarConfig5020(cambios) {
    if (Object.prototype.hasOwnProperty.call(cambios, "FIN_REGLA_5020")
      && !["0", "1"].includes(String(cambios.FIN_REGLA_5020))) {
      throw new Error("La regla 50/30/20 sólo puede activarse o desactivarse");
    }
    const claves = Object.keys(PORCENTAJES_5020);
    if (!claves.some((clave) => Object.prototype.hasOwnProperty.call(cambios, clave))) return;
    const valores = {};
    for (const clave of claves) {
      const crudo = Object.prototype.hasOwnProperty.call(cambios, clave)
        ? cambios[clave] : s.ctx.configuracion(db, clave, PORCENTAJES_5020[clave]);
      const texto = String(crudo ?? "").trim();
      if (!/^\d{1,3}$/.test(texto) || Number(texto) > 100) {
        throw new Error(`${clave} debe ser un entero entre 0 y 100`);
      }
      valores[clave] = Number(texto);
    }
    const suma = claves.reduce((total, clave) => total + valores[clave], 0);
    if (suma !== 100) {
      throw new Error("Necesidades, ocio y ahorro deben sumar 100 %");
    }
  }

  app.get("/api/finanzas/estado", envolver(() => ({
    ok: true, modulo: "Mis Finanzas", migracion,
    monedaPrincipal: s.ctx.monedaPrincipal(db),
    monedaInformes: s.ctx.monedaInformes(db),
    monedas: s.ctx.listarMonedas(db),
    moneda: s.ctx.monedaPrincipal(db),
    proveedorTasas: s.ctx.estadoTasasExternas(db, s.ctx.monedaPrincipal(db))?.proveedor || null,
    configuracion: Object.fromEntries(db.prepare("SELECT clave, valor FROM fin_config").all().map((f) => [f.clave, f.valor])),
  })));

  app.get("/api/finanzas/config", envolver(() => Object.fromEntries(
    db.prepare("SELECT clave, valor FROM fin_config ORDER BY clave").all().map((f) => [f.clave, f.valor]),
  )));
  app.put("/api/finanzas/config", envolver((req) => {
    const cambios = normalizarConfig(req.body || {});
    const salida = {};
    s.ctx.transaccion(db, () => {
      for (const [clave, valor] of Object.entries(cambios)) {
        if (!/^FIN_[A-Z0-9_]+$/.test(clave)) throw new Error(`Clave no permitida: ${clave}`);
        salida[clave] = s.ctx.fijarConfiguracion(db, clave, valor);
      }
    });
    return salida;
  }));

  /** Catálogo real: proveedor público sin clave, con caché local y respaldo. */
  app.get("/api/finanzas/monedas", envolver(async (req) => {
    const tasas = await s.ctx.asegurarTasasExternas(db, { forzar: req.query.forzar === "1" });
    return {
      ok: true,
      principal: s.ctx.monedaPrincipal(db),
      monedas: s.ctx.listarMonedas(db, { fecha: req.query.fecha }),
      proveedorTasas: tasas.proveedor || null,
      fechaTasas: tasas.fecha || null,
      tasasEnVivo: !!tasas.enVivo,
      avisoTasas: tasas.aviso || null,
      referenciaLocal: !tasas.proveedor,
    };
  }));
  app.post("/api/finanzas/monedas/actualizar", envolver(() => s.ctx.asegurarTasasExternas(db, { forzar: true })));
  app.post("/api/finanzas/monedas/convertir", envolver(async (req) => {
    await s.ctx.asegurarTasasExternas(db);
    return s.ctx.convertirMoneda(db, req.body || {});
  }));

  app.get("/api/finanzas/tasas", envolver((req) => db.prepare(`
    SELECT * FROM fin_tasas WHERE (? IS NULL OR origen = ?) AND (? IS NULL OR destino = ?)
    ORDER BY fecha DESC, id DESC LIMIT 200
  `).all(req.query.origen || null, req.query.origen || null, req.query.destino || null, req.query.destino || null)));
  app.post("/api/finanzas/tasas", envolver((req) => {
    const id = s.ctx.registrarTasa(db, req.body || {});
    return { id, ...db.prepare("SELECT * FROM fin_tasas WHERE id = ?").get(id) };
  }));
  app.post("/api/finanzas/convertir", envolver(async (req) => {
    await s.ctx.asegurarTasasExternas(db);
    return s.ctx.prepararImporte(db, req.body || {});
  }));

  // ---------- Cuentas y categorías ----------
  app.get("/api/finanzas/cuentas", envolver(() => s.cuentas.listarCuentas(db)));
  app.post("/api/finanzas/cuentas", envolver((req) => s.cuentas.crearCuenta(db, req.body || {}, { origen: origenDe(req) })));
  app.put("/api/finanzas/cuentas/:id", envolver((req) => s.cuentas.actualizarCuenta(db, req.params.id, req.body || {}, { origen: origenDe(req) })));
  app.post("/api/finanzas/cuentas/transferir", envolver((req) => s.cuentas.transferir(db, req.body || {}, { origen: origenDe(req) })));

  app.get("/api/finanzas/categorias", envolver((req) => s.cuentas.listarCategorias(db, req.query)));
  app.post("/api/finanzas/categorias", envolver((req) => s.cuentas.crearCategoria(db, req.body || {}, { origen: origenDe(req) })));
  app.put("/api/finanzas/categorias/:id", envolver((req) => s.cuentas.actualizarCategoria(db, req.params.id, req.body || {}, { origen: origenDe(req) })));
  app.post("/api/finanzas/categorias/:id/archivar", envolver((req) => s.cuentas.archivarCategoria(db, req.params.id, req.body?.archivar !== false, { origen: origenDe(req) })));
  app.delete("/api/finanzas/categorias/:id", envolver((req) => s.cuentas.eliminarCategoria(db, req.params.id, {
    reasignar_a: req.body?.reasignar_a || req.query.reasignar_a, origen: origenDe(req),
  })));
  app.post("/api/finanzas/categorias/fusionar", envolver((req) => s.cuentas.fusionarCategorias(
    db, req.body?.id, req.body?.destino_id, { origen: origenDe(req) },
  )));

  // ---------- Movimientos ----------
  // El endpoint genérico sólo crea y edita operaciones externas de una pata.
  // Transferencias/conversiones, aportes a metas y pagos de deuda se registran
  // exclusivamente mediante sus servicios dedicados.
  app.get("/api/finanzas/movimientos", envolver((req) => s.movimientos.listar(db, { ...req.query,
    pagina: req.query.pagina, tamano: req.query.tamano,
  })));
  app.post("/api/finanzas/movimientos", envolver((req) => s.movimientos.crear(db, req.body || {}, {
    origen: origenDe(req), entradaPublica: true,
  })));
  app.get("/api/finanzas/movimientos/:id", envolver((req) => s.movimientos.obtener(db, req.params.id)));
  app.put("/api/finanzas/movimientos/:id", envolver((req) => s.movimientos.actualizar(db, req.params.id, req.body || {}, {
    origen: origenDe(req), entradaPublica: true,
  })));
  app.post("/api/finanzas/movimientos/:id/anular", envolver((req) => {
    const resultado = s.movimientos.anular(db, req.params.id, req.body?.motivo, { origen: origenDe(req) });
    if (resultado.ocurrencia_id) {
      const ocurrencia = s.obligaciones.obtenerOcurrencia(db, resultado.ocurrencia_id);
      if (ocurrencia) s.obligaciones.reconciliarOcurrencia(db, ocurrencia, { origen: origenDe(req) });
    }
    return resultado;
  }));
  app.delete("/api/finanzas/movimientos/:id", envolver((req) => s.movimientos.eliminar(db, req.params.id, {
    confirmar: req.body?.confirmar === true || req.query.confirmar === "true", origen: origenDe(req),
  })));

  // ---------- Obligaciones recurrentes ----------
  app.get("/api/finanzas/recurrentes", envolver(() => db.prepare("SELECT * FROM fin_recurrentes ORDER BY estado, nombre").all()));
  app.post("/api/finanzas/recurrentes", envolver((req) => s.obligaciones.crear(db, req.body || {}, { origen: origenDe(req) })));
  app.put("/api/finanzas/recurrentes/:id", envolver((req) => s.obligaciones.actualizar(db, req.params.id, req.body || {}, { origen: origenDe(req) })));
  app.post("/api/finanzas/recurrentes/:id/estado", envolver((req) => s.obligaciones.cambiarEstado(db, req.params.id, req.body?.estado, { origen: origenDe(req) })));
  app.post("/api/finanzas/recurrentes/:id/generar", envolver((req) => s.obligaciones.generarOcurrencias(db, req.params.id, req.body?.hasta)));
  app.get("/api/finanzas/ocurrencias", envolver((req) => s.obligaciones.listarOcurrenciasPagina(db, req.query)));
  app.post("/api/finanzas/ocurrencias/:id/pagar", envolver((req) => s.obligaciones.pagar(db, req.params.id, req.body || {}, { origen: origenDe(req) })));
  app.post("/api/finanzas/ocurrencias/:id/corregir", envolver((req) => s.obligaciones.corregirPago(db, req.params.id, req.body || {}, { origen: origenDe(req) })));
  app.post("/api/finanzas/ocurrencias/:id/cancelar", envolver((req) => s.obligaciones.cancelarOcurrencia(db, req.params.id, { origen: origenDe(req) })));

  // ---------- Metas ----------
  app.get("/api/finanzas/metas", envolver((req) => s.metas.listar(db, req.query).map((m) => ({
    ...m, calculo: s.metas.calcular(db, m.id),
  }))));
  app.post("/api/finanzas/metas", envolver((req) => s.metas.crear(db, req.body || {}, { origen: origenDe(req) })));
  app.put("/api/finanzas/metas/:id", envolver((req) => s.metas.actualizar(db, req.params.id, req.body || {}, { origen: origenDe(req) })));
  app.post("/api/finanzas/metas/:id/estado", envolver((req) => s.metas.cambiarEstado(db, req.params.id, req.body?.estado, { origen: origenDe(req) })));
  app.post("/api/finanzas/metas/:id/aportes", envolver((req) => {
    rechazarOpcionesInternas(req.body, ["con_movimiento", "crearMovimiento"]);
    return s.metas.registrarAporte(db, req.params.id, req.body || {}, { origen: origenDe(req) });
  }));
  app.get("/api/finanzas/metas/:id/aportes", envolver((req) => s.metas.aportes(db, req.params.id)));
  app.post("/api/finanzas/metas/distribuir", envolver((req) => {
    rechazarOpcionesInternas(req.body, ["con_movimiento", "crearMovimiento"]);
    return s.metas.distribuir(db, req.body?.importe, req.body || {});
  }));

  // ---------- Presupuestos ----------
  app.get("/api/finanzas/presupuestos", envolver((req) => s.presupuestos.estados(db, req.query)));
  app.post("/api/finanzas/presupuestos", envolver((req) => s.presupuestos.crear(db, req.body || {}, { origen: origenDe(req) })));
  app.put("/api/finanzas/presupuestos/:id", envolver((req) => s.presupuestos.actualizar(db, req.params.id, req.body || {}, { origen: origenDe(req) })));
  app.delete("/api/finanzas/presupuestos/:id", envolver((req) => s.presupuestos.eliminar(db, req.params.id, {
    confirmar: req.body?.confirmar === true, origen: origenDe(req),
  })));

  // ---------- Resúmenes, informes e IA ----------
  app.get("/api/finanzas/resumen", envolver((req) => s.reportes.resumen(db, req.query)));
  app.get("/api/finanzas/informes", envolver((req) => ({
    resumen: s.reportes.resumen(db, req.query),
    porCategoria: s.reportes.porCategoria(db, req.query),
    evolucion: s.reportes.evolucion(db, req.query),
    porMoneda: s.reportes.porMoneda(db, req.query),
    regla5020: s.reportes.regla5020(db, req.query),
  })));
  app.get("/api/finanzas/informes/comparar", envolver((req) => s.reportes.comparar(
    db, req.query.actual || "este_mes", req.query.anterior || "mes_anterior",
  )));
  app.get("/api/finanzas/exportar", envolver((req) => s.reportes.exportar(db, req.query, String(req.query.formato || "csv"))));
  app.get("/api/finanzas/recomendaciones", envolver(() => s.ia.recomendaciones(db)));

  app.post("/api/finanzas/simular", envolver((req) => s.simulador.simular(db, req.body || {}, { origen: origenDe(req) })));
  app.get("/api/finanzas/simulaciones", envolver((req) => s.simulador.listar(db, req.query.limite)));
  app.get("/api/finanzas/simulaciones/:id", envolver((req) => s.simulador.obtener(db, req.params.id)));
  app.post("/api/finanzas/simulaciones/comparar", envolver((req) => s.simulador.comparar(db, req.body?.escenarios || [])));
  app.post("/api/finanzas/interpretar", envolver((req) => s.ia.interpretar(req.body?.texto || "", db, req.body || {})));
  app.post("/api/finanzas/preguntar", envolver((req) => s.ia.responder(db, req.body?.pregunta || "", { origen: origenDe(req) })));

  app.get("/api/finanzas/avisos", envolver((req) => s.notificaciones.listar(db, req.query)));
  app.post("/api/finanzas/avisos/procesar", envolver(() => s.notificaciones.procesar(db, { bandeja, notificarWindows: notificar })));
  app.post("/api/finanzas/avisos/:id/leido", envolver((req) => s.notificaciones.marcar(db, req.params.id, "leido")));

  return { ok: true, migracion };
}

module.exports = registrar;

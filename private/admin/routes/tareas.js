// ============================================================
// TAREAS (Productividad) — API HTTP
// Todas las escrituras delegan en `private/tareas/servicios.js`.
// Las rutas fijas van antes que las parametrizadas. Los archivos
// se suben a memoria y se validan antes de tocar el disco.
// ============================================================
"use strict";

const path = require("node:path");
const multer = require("multer");
const crearTraductor = require(path.join(__dirname, "..", "..", "..", "database", "i18n-db"));
const { crearServicios } = require(path.join(__dirname, "..", "..", "tareas", "servicios"));

function registrar(app, { db, bandeja } = {}) {
  const t = crearTraductor(db);
  const svc = crearServicios(db);

  function idiomaDe(req) {
    const explicito = String(req?.body?.idioma || req?.query?.idioma || "");
    if (explicito === "es" || explicito === "en") return explicito;
    try {
      const guardado = db?.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get()?.valor;
      return guardado === "en" ? "en" : "es";
    } catch { return "es"; }
  }

  function ahoraDe(req) {
    const crudo = req?.query?.ahora;
    if (crudo == null || crudo === "") return undefined;
    const n = Number(crudo);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }

  function responder(resultado, res, codigo = 200) {
    if (!resultado || resultado.ok === false) {
      return res.status(resultado?.status || 400).json({
        error: resultado?.error || t("backend.err.tareas.operacion"),
        ...(resultado?.requiereTraslado ? {
          requiereTraslado: true,
          tareas: resultado.tareas,
          adjuntos: resultado.adjuntos,
        } : {}),
      });
    }
    return res.status(codigo).json(resultado);
  }

  function envolver(fn) {
    return (req, res) => {
      try {
        return fn(req, res);
      } catch (error) {
        console.error("[tareas]", error);
        return res.status(500).json({ error: t("backend.err.tareas.operacion") });
      }
    };
  }

  function asyncEnvolver(fn) {
    return (req, res, next) => {
      Promise.resolve(fn(req, res, next)).catch((error) => {
        console.error("[tareas]", error);
        if (!res.headersSent) res.status(500).json({ error: t("backend.err.tareas.operacion") });
      });
    };
  }

  // --------------------------------------------------------
  // ESPACIOS
  // --------------------------------------------------------
  app.get("/api/tareas/espacios", envolver((req, res) => {
    res.json({
      espacios: svc.listarEspacios({
        q: req.query.q,
        archivadas: req.query.archivadas === "1" || req.query.archivadas === "true",
        soloArchivadas: req.query.soloArchivadas === "1" || req.query.soloArchivadas === "true",
        ahora: ahoraDe(req),
      }),
    });
  }));

  app.post("/api/tareas/espacios", envolver((req, res) => {
    responder(svc.crearEspacio(req.body || {}), res, 201);
  }));

  app.get("/api/tareas/espacios/:id", envolver((req, res) => {
    const espacio = svc.listarEspacios({ archivadas: true, ahora: ahoraDe(req) })
      .find((x) => Number(x.id) === Number(req.params.id));
    if (!espacio) return res.status(404).json({ error: t("backend.err.tareas.no_existe_espacio") });
    res.json({ espacio, tareas: svc.listarTareas({ espacio_id:req.params.id, incluir_archivadas:true, ahora: ahoraDe(req) }) });
  }));

  app.put("/api/tareas/espacios/:id", envolver((req, res) => {
    responder(svc.actualizarEspacio(req.params.id, req.body || {}), res);
  }));
  app.patch("/api/tareas/espacios/:id", envolver((req, res) => {
    responder(svc.actualizarEspacio(req.params.id, req.body || {}), res);
  }));
  app.delete("/api/tareas/espacios/:id", envolver((req, res) => {
    responder(svc.eliminarEspacio(req.params.id, {
      trasladarA: req.query.trasladarA || req.body?.trasladarA,
    }), res);
  }));

  // --------------------------------------------------------
  // RESUMEN Y TAREAS
  // --------------------------------------------------------
  app.get("/api/tareas/resumen", envolver((req, res) => {
    res.json(svc.resumen());
  }));

  app.post("/api/tareas/procesar", envolver((req, res) => {
    res.json(svc.procesarVencimientos({
      ahora: ahoraDe(req),
      bandeja,
      idioma: idiomaDe(req),
    }));
  }));

  app.get("/api/tareas/tareas", envolver((req, res) => {
    res.json({
      tareas: svc.listarTareas({
        espacio_id: req.query.espacio_id,
        estado: req.query.estado,
        prioridad: req.query.prioridad,
        q: req.query.q,
        fecha: req.query.fecha,
        desde: req.query.desde,
        hasta: req.query.hasta,
        incluir_archivadas: req.query.incluir_archivadas === "1",
        ahora: ahoraDe(req),
      }),
    });
  }));

  app.post("/api/tareas/tareas", envolver((req, res) => {
    responder(svc.crearTarea(req.body || {}), res, 201);
  }));

  app.get("/api/tareas/tareas/:id", envolver((req, res) => {
    const tarea = svc.detalleTarea(req.params.id);
    if (!tarea) return res.status(404).json({ error: t("backend.err.tareas.no_existe_tarea") });
    res.json({ tarea });
  }));

  app.put("/api/tareas/tareas/:id", envolver((req, res) => {
    responder(svc.actualizarTarea(req.params.id, req.body || {}), res);
  }));
  app.patch("/api/tareas/tareas/:id", envolver((req, res) => {
    responder(svc.actualizarTarea(req.params.id, req.body || {}), res);
  }));
  app.post("/api/tareas/tareas/:id/completar", envolver((req, res) => {
    responder(svc.actualizarTarea(req.params.id, { completar: true }), res);
  }));
  app.post("/api/tareas/tareas/:id/reabrir", envolver((req, res) => {
    responder(svc.actualizarTarea(req.params.id, { estado: "pendiente" }), res);
  }));
  app.delete("/api/tareas/tareas/:id", envolver((req, res) => {
    responder(svc.eliminarTarea(req.params.id), res);
  }));

  // --------------------------------------------------------
  // CHECKLIST
  // --------------------------------------------------------
  app.get("/api/tareas/tareas/:id/checklist", envolver((req, res) => {
    if (!svc.obtenerTarea(req.params.id)) return res.status(404).json({ error: t("backend.err.tareas.no_existe_tarea") });
    res.json({ items: svc.listarChecklist(req.params.id) });
  }));
  app.post("/api/tareas/tareas/:id/checklist", envolver((req, res) => {
    responder(svc.crearChecklistItem(req.params.id, req.body || {}), res, 201);
  }));
  app.post("/api/tareas/tareas/:id/checklist/reordenar", envolver((req, res) => {
    responder(svc.reordenarChecklist(req.params.id, req.body?.ids), res);
  }));
  app.put("/api/tareas/tareas/:id/checklist/:itemId", envolver((req, res) => {
    responder(svc.actualizarChecklistItem(req.params.id, req.params.itemId, req.body || {}), res);
  }));
  app.patch("/api/tareas/tareas/:id/checklist/:itemId", envolver((req, res) => {
    responder(svc.actualizarChecklistItem(req.params.id, req.params.itemId, req.body || {}), res);
  }));
  app.delete("/api/tareas/tareas/:id/checklist/:itemId", envolver((req, res) => {
    responder(svc.eliminarChecklistItem(req.params.id, req.params.itemId), res);
  }));

  // --------------------------------------------------------
  // ANOTACIONES
  // --------------------------------------------------------
  app.get("/api/tareas/tareas/:id/anotaciones", envolver((req, res) => {
    if (!svc.obtenerTarea(req.params.id)) return res.status(404).json({ error: t("backend.err.tareas.no_existe_tarea") });
    res.json({ anotaciones: svc.listarAnotaciones(req.params.id) });
  }));
  app.post("/api/tareas/tareas/:id/anotaciones", envolver((req, res) => {
    responder(svc.crearAnotacion(req.params.id, req.body || {}), res, 201);
  }));
  app.put("/api/tareas/tareas/:id/anotaciones/:anotacionId", envolver((req, res) => {
    responder(svc.actualizarAnotacion(req.params.id, req.params.anotacionId, req.body || {}), res);
  }));
  app.patch("/api/tareas/tareas/:id/anotaciones/:anotacionId", envolver((req, res) => {
    responder(svc.actualizarAnotacion(req.params.id, req.params.anotacionId, req.body || {}), res);
  }));
  app.delete("/api/tareas/tareas/:id/anotaciones/:anotacionId", envolver((req, res) => {
    responder(svc.eliminarAnotacion(req.params.id, req.params.anotacionId), res);
  }));

  // --------------------------------------------------------
  // ADJUNTOS
  // --------------------------------------------------------
  // El límite real lo define TAREAS_ADJUNTO_MAX_MB y puede cambiar desde
  // Configuración. multer se configura con ese mismo valor para no aceptar
  // en memoria archivos que luego el servicio va a rechazar.
  const MAX_ADJUNTOS = 20;
  const subidoresAdjuntos = new Map();

  function subidorAdjuntos() {
    const maxMb = svc.limiteAdjuntoMb();
    if (!subidoresAdjuntos.has(maxMb)) {
      subidoresAdjuntos.set(maxMb, multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: maxMb * 1024 * 1024, files: MAX_ADJUNTOS },
      }).array("archivos", MAX_ADJUNTOS));
    }
    return subidoresAdjuntos.get(maxMb);
  }

  function conAdjuntos(req, res, next) {
    subidorAdjuntos()(req, res, (error) => {
      if (error) {
        const maxMb = svc.limiteAdjuntoMb();
        const mensaje = error.code === "LIMIT_FILE_SIZE"
          ? t("backend.err.tareas.archivo_grande", { mb: maxMb })
          : t("backend.err.tareas.archivo_invalido");
        return res.status(400).json({ error: mensaje });
      }
      return next();
    });
  }

  app.post("/api/tareas/tareas/:id/adjuntos", conAdjuntos, asyncEnvolver((req, res) => {
    if (!svc.obtenerTarea(req.params.id)) return res.status(404).json({ error: t("backend.err.tareas.no_existe_tarea") });
    const archivos = req.files || [];
    if (!archivos.length) return res.status(400).json({ error: t("backend.err.tareas.sin_archivos") });
    const guardados = [];
    const errores = [];
    for (const archivo of archivos) {
      const resultado = svc.guardarAdjunto(req.params.id, archivo);
      if (resultado.ok) guardados.push(resultado.adjunto);
      else errores.push({ nombre: archivo.originalname, error: resultado.error });
    }
    res.status(guardados.length ? 201 : 400).json({ ok: guardados.length > 0, guardados, errores });
  }));

  app.get("/api/tareas/tareas/:id/adjuntos", envolver((req, res) => {
    if (!svc.obtenerTarea(req.params.id)) return res.status(404).json({ error: t("backend.err.tareas.no_existe_tarea") });
    const filas = db.prepare(
      "SELECT id, nombre, tipo_mime, tamano, creado_en FROM tareas_adjuntos WHERE tarea_id = ? ORDER BY creado_en DESC, id DESC"
    ).all(req.params.id);
    res.json({ adjuntos: filas });
  }));

  function servirAdjunto(req, res, modo) {
    const adjunto = svc.obtenerAdjunto(req.params.adjuntoId);
    if (!adjunto || Number(adjunto.tarea_id) !== Number(req.params.id)) {
      return res.status(404).json({ error: t("backend.err.tareas.no_existe_archivo") });
    }
    // `nosniff` ya está puesto por el middleware de seguridad del panel.
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (modo === "preview" && typeof res.sendFile === "function") {
      res.type(adjunto.tipo_mime);
      return res.sendFile(adjunto.ruta_absoluta);
    }
    if (typeof res.download === "function") {
      return res.download(adjunto.ruta_absoluta, adjunto.nombre);
    }
    return res.json({ nombre: adjunto.nombre, tipo_mime: adjunto.tipo_mime, ruta: adjunto.ruta_absoluta, modo });
  }

  app.get("/api/tareas/tareas/:id/adjuntos/:adjuntoId/descargar", envolver((req, res) => servirAdjunto(req, res, "descargar")));
  app.get("/api/tareas/tareas/:id/adjuntos/:adjuntoId/preview", envolver((req, res) => servirAdjunto(req, res, "preview")));
  app.delete("/api/tareas/tareas/:id/adjuntos/:adjuntoId", envolver((req, res) => {
    const adjunto = svc.obtenerAdjunto(req.params.adjuntoId);
    if (!adjunto || Number(adjunto.tarea_id) !== Number(req.params.id)) {
      return res.status(404).json({ error: t("backend.err.tareas.no_existe_archivo") });
    }
    responder(svc.eliminarAdjunto(req.params.adjuntoId), res);
  }));
}

module.exports = registrar;
module.exports.registrar = registrar;

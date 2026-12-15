// ============================================================
// Rutas de automatizaciones / rutinas.
// El panel y la voz comparten el motor y la BD; no hay caché propia.
// ============================================================
"use strict";

const path = require("node:path");
const motor = require(path.join(__dirname, "..", "..", "automatizacion", "rutinas"));

const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
function registrar(app, { db, ejecutarAccion }) {
    const tr = crearTraductor(db);
  function configuracion(clave, defecto) {
    try {
      const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
      return fila?.valor ?? defecto;
    } catch {
      return defecto;
    }
  }

  app.get("/api/rutinas", (_req, res) => {
    res.json({ ok: true, rutinas: motor.listarRutinas(db) });
  });

  app.get("/api/rutinas/estado", (_req, res) => {
    const intervalo = Number(configuracion("RUTINAS_INTERVALO_MS", 60000));
    res.json({
      ok: true,
      activas: String(configuracion("RUTINAS_ACTIVAS", "1")) !== "0",
      // Mismo rango que el scheduler: el panel muestra el valor efectivo.
      intervalo_ms: Number.isFinite(intervalo)
        ? Math.min(Math.max(Math.trunc(intervalo), 5000), 3600000)
        : 60000,
      max_ejecuciones: Number(configuracion("RUTINAS_MAX_EJECUCIONES", 50)),
    });
  });

  app.get("/api/rutinas/ejecuciones", (req, res) => {
    // SQLite interpreta LIMIT -1 como "sin límite". El parámetro sólo
    // puede reducir la ventana, nunca abrirla entera ni ser negativo.
    const pedido = Number.parseInt(req.query?.limite, 10);
    const limite = Number.isInteger(pedido) && pedido > 0
      ? Math.min(pedido, 200)
      : 50;
    res.json({ ok: true, ejecuciones: motor.listarEjecuciones(db, limite) });
  });

  // Catálogo real para el constructor de rutinas. No filtramos las
  // acciones no disponibles: se devuelven con un código de motivo para
  // que el panel explique por qué una acción heredada ya no se puede
  // ejecutar, sin borrarla de la rutina.
  app.get("/api/rutinas/catalogo", (_req, res) => {
    try {
      res.json({ ok: true, acciones: motor.listarCatalogoAcciones(db) });
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message });
    }
  });

  app.post("/api/rutinas", (req, res) => {
    const creada = motor.crearRutina(db, req.body || {});
    if (!creada.ok) return res.status(400).json({ ok: false, error: creada.error });
    res.status(201).json({ ok: true, rutina: creada.rutina });
  });

  app.put("/api/rutinas/:id", (req, res) => {
    const actualizada = motor.actualizarRutina(db, req.params.id, req.body || {});
    if (!actualizada.ok) return res.status(400).json({ ok: false, error: actualizada.error });
    res.json({ ok: true, rutina: actualizada.rutina });
  });

  app.delete("/api/rutinas/:id", (req, res) => {
    const borrada = motor.eliminarRutina(db, req.params.id);
    if (!borrada.ok) return res.status(404).json({ ok: false, error: tr("err.rutina_no_existe") });
    res.json({ ok: true });
  });

  app.post("/api/rutinas/:id/ejecutar", async (req, res) => {
    if (typeof ejecutarAccion !== "function") {
      return res.status(503).json({ ok: false, error: tr("err.ejecutor_no_disponible") });
    }
    const encolada = motor.ejecutarAhora(db, req.params.id);
    if (!encolada.ok) return res.status(400).json({ ok: false, error: encolada.error });
    const stats = await motor.procesarPendientes(db, { ejecutarAccion });
    res.json({ ok: true, ejecucion: encolada, stats });
  });

  app.post("/api/rutinas/procesar", async (_req, res) => {
    if (typeof ejecutarAccion !== "function") {
      return res.status(503).json({ ok: false, error: tr("err.ejecutor_no_disponible") });
    }
    const stats = await motor.procesar(db, { ejecutarAccion });
    res.json({ ok: true, stats });
  });
}

module.exports = registrar;

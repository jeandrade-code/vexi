// ============================================================
// BANDEJA DE NOTIFICACIONES DEL PANEL
// Historial persistente, filtros, lectura y borrado. Los toasts
// efímeros y las notificaciones de Windows siguen en sus módulos.
// ============================================================
"use strict";

const { emitirNotificacionPlugin } = require(require("node:path").join(
  __dirname, "..", "..", "organizacion", "api-plugins"
));

function entero(valor, defecto, minimo, maximo) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return defecto;
  return Math.min(maximo, Math.max(minimo, Math.trunc(n)));
}

module.exports = function registrar(app, { db, bandeja, opciones = {} }) {
  const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
  const t = crearTraductor(db);

  function sinBandeja(res) {
    res.status(503).json({ error: t("backend.err.notificaciones.sin_bandeja") });
  }

  function sinTabla(res) {
    res.status(503).json({ error: t("backend.err.notificaciones.sin_tabla") });
  }

  function requiereBandeja(res) {
    if (!bandeja) { sinBandeja(res); return false; }
    if (!bandeja.tieneTabla()) { sinTabla(res); return false; }
    return true;
  }

  // Rutas fijas antes de /:id para que "/conteo" o "/leidas" nunca
  // sean interpretados como un identificador numérico.
  app.get("/api/notificaciones", (req, res) => {
    if (!requiereBandeja(res)) return;
    res.json(bandeja.listar({
      estado: req.query.estado,
      tipo: req.query.tipo,
      nivel: req.query.nivel,
      q: req.query.q,
      limite: entero(req.query.limite, 50, 1, 1000),
      offset: entero(req.query.offset, 0, 0, 1000000),
    }));
  });

  app.get("/api/notificaciones/conteo", (req, res) => {
    if (!requiereBandeja(res)) return;
    res.json(bandeja.conteo());
  });

  app.get("/api/notificaciones/opciones", (req, res) => {
    if (!bandeja) return sinBandeja(res);
    res.json(bandeja.configuracion());
  });

  app.get("/api/notificaciones/stream", (req, res) => {
    if (!requiereBandeja(res)) return;
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    let abierta = true;
    const enviar = (evento, datos) => {
      if (abierta) res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
    };
    enviar("conteo", bandeja.conteo());

    // La bandeja también puede escribir desde vexIA (plugins de voz) en otro
    // proceso: su evento `nueva` no llega aquí. Comparamos el último id de la
    // BD en cada latido y avisamos al panel cuando cambia.
    function ultimoId() {
      try {
        return bandeja.listar({ limite: 1 }).items[0]?.id ?? 0;
      } catch {
        return 0;
      }
    }
    let visto = ultimoId();
    const cancelar = bandeja.on("nueva", (notificacion) => {
      visto = notificacion.id ?? visto;
      enviar("nueva", notificacion);
      enviar("conteo", bandeja.conteo());
    });
    const latido = setInterval(() => {
      if (!abierta) return;
      const actual = ultimoId();
      if (actual !== visto) {
        visto = actual;
        enviar("cambio", { ultimo_id: actual, conteo: bandeja.conteo() });
      }
      res.write(": keep-alive\n\n");
    }, Math.max(100, entero(opciones.intervaloStreamMs, 5000, 100, 60000)));

    req.on?.("close", () => {
      abierta = false;
      clearInterval(latido);
      cancelar();
    });
  });

  app.post("/api/notificaciones/leer-todas", (req, res) => {
    if (!requiereBandeja(res)) return;
    res.json({ ok: true, cambiadas: bandeja.marcarTodas() });
  });

  app.post("/api/notificaciones/borrar-varias", (req, res) => {
    if (!requiereBandeja(res)) return;
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
    if (!ids) return res.status(400).json({ error: t("backend.err.notificaciones.ids") });
    res.json({ ok: true, borradas: bandeja.borrarVarias(ids) });
  });

  app.delete("/api/notificaciones/leidas", (req, res) => {
    if (!requiereBandeja(res)) return;
    res.json({ ok: true, borradas: bandeja.borrarLeidas() });
  });

  app.delete("/api/notificaciones/todas", (req, res) => {
    if (!requiereBandeja(res)) return;
    res.json({ ok: true, borradas: bandeja.borrarTodo() });
  });

  // Los plugins con permiso `notificaciones` pueden enviar avisos al panel
  // desde su iframe (postMessage), desde una orden de voz o desde una
  // rutina. Los tres caminos comparten el mismo validador y dedupe.
  app.post("/api/notificaciones/plugin", (req, res) => {
    if (!requiereBandeja(res)) return;
    try {
      const resultado = emitirNotificacionPlugin(db, bandeja, req.body?.plugin_id, {
        titulo: req.body?.titulo,
        mensaje: req.body?.mensaje,
        nivel: req.body?.nivel,
        destino: req.body?.destino,
      });
      res.status(resultado.emitida ? 201 : 200).json(resultado);
    } catch (error) {
      const codigo = error.code === "PLUGIN_INACTIVO" ? 404
        : error.code === "PERMISO_DENEGADO" ? 403 : 400;
      res.status(codigo).json({ error: error.message, code: error.code });
    }
  });

  app.patch("/api/notificaciones/:id/leida", (req, res) => {
    if (!requiereBandeja(res)) return;
    const id = entero(req.params.id, null, 1, 2147483647);
    if (!id) return res.status(400).json({ error: t("backend.err.notificaciones.id") });
    const leida = req.body?.leida === false ? false : true;
    if (!leida) {
      // El borrado de la marca de lectura no está expuesto: se conserva
      // el histórico y sólo se puede eliminar el aviso completo.
      return res.status(400).json({ error: t("backend.err.notificaciones.id") });
    }
    const cambiadas = bandeja.marcarLeida(id);
    if (!cambiadas) {
      // Marcar dos veces es idempotente: al abrir un aviso desde Windows
      // no sabemos si ya estaba leído y un 404 ensuciaría la consola.
      const existe = db.prepare("SELECT 1 FROM notificaciones WHERE id = ?").get(id);
      if (!existe) return res.status(404).json({ error: t("backend.err.notificaciones.no_existe") });
    }
    res.json({ ok: true, id, leida: true });
  });

  app.delete("/api/notificaciones/:id", (req, res) => {
    if (!requiereBandeja(res)) return;
    const id = entero(req.params.id, null, 1, 2147483647);
    if (!id) return res.status(400).json({ error: t("backend.err.notificaciones.id") });
    const borradas = bandeja.borrar(id);
    if (!borradas) return res.status(404).json({ error: t("backend.err.notificaciones.no_existe") });
    res.json({ ok: true, id });
  });
};

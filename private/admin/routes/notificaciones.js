// ============================================================
// BANDEJA DE NOTIFICACIONES DEL PANEL
// Historial persistente, filtros, lectura y borrado. Los toasts
// efímeros y las notificaciones de Windows siguen en sus módulos.
// ============================================================
"use strict";

const permisosPlugins = require("../lib/permisos-plugins");

function entero(valor, defecto, minimo, maximo) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return defecto;
  return Math.min(maximo, Math.max(minimo, Math.trunc(n)));
}

function hash(texto) {
  let valor = 2166136261;
  for (let i = 0; i < texto.length; i++) {
    valor ^= texto.charCodeAt(i);
    valor = Math.imul(valor, 16777619);
  }
  return (valor >>> 0).toString(36);
}

module.exports = function registrar(app, { db, bandeja }) {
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

    const enviar = (evento, datos) => {
      res.write(`event: ${evento}\ndata: ${JSON.stringify(datos)}\n\n`);
    };
    enviar("conteo", bandeja.conteo());

    const cancelar = bandeja.on("nueva", (notificacion) => {
      enviar("nueva", notificacion);
      enviar("conteo", bandeja.conteo());
    });
    const latido = setInterval(() => res.write(": keep-alive\n\n"), 25000);

    req.on?.("close", () => {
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
  // desde su iframe de configuración mediante postMessage.
  app.post("/api/notificaciones/plugin", (req, res) => {
    if (!requiereBandeja(res)) return;
    const id = String(req.body?.plugin_id || "").trim();
    const titulo = String(req.body?.titulo || "").trim();
    const mensaje = String(req.body?.mensaje || "").trim();
    if (!id || !titulo || titulo.length > 300 || mensaje.length > 2000) {
      return res.status(400).json({ error: t("backend.err.notificaciones.datos") });
    }

    const plugin = db.prepare("SELECT id, activo, permisos FROM plugins WHERE id = ?").get(id);
    if (!plugin || !plugin.activo) {
      return res.status(404).json({ error: t("backend.err.notificaciones.plugin_inactivo") });
    }
    let permisos = plugin.permisos;
    if (typeof permisos === "string") {
      try { permisos = JSON.parse(permisos); } catch { permisos = []; }
    }
    const permitido = permisosPlugins.clasificar(permisos).validas
      .some((permiso) => String(permiso).toLowerCase().startsWith("notificaciones"));
    if (!permitido) {
      return res.status(403).json({ error: t("backend.err.notificaciones.plugin_permiso") });
    }

    const nivel = ["info", "aviso", "error"].includes(req.body?.nivel) ? req.body.nivel : "info";
    const destino = /^[a-z][a-z0-9-]{0,39}$/.test(String(req.body?.destino || ""))
      ? String(req.body.destino)
      : null;
    const minuto = Math.floor(Date.now() / 60000);
    const resultado = bandeja.emitir({
      tipo: "plugin",
      origen_id: id,
      clave_dedup: `plugin:${id}:${hash(titulo + "|" + mensaje)}:${minuto}`,
      titulo,
      mensaje,
      nivel,
      destino,
    });
    res.status(resultado.emitida ? 201 : 200).json(resultado);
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
    if (!cambiadas) return res.status(404).json({ error: t("backend.err.notificaciones.no_existe") });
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

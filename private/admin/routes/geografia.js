// ============================================================
// Zona horaria y ubicación para el panel.
// ============================================================
"use strict";

const geografia = require(pathJoin("organizacion", "geografia"));
const fechas = require(pathJoin("organizacion", "fechas"));
const crearTraductor = require(pathJoin("..", "database", "i18n-db"));

function pathJoin(...partes) {
  return require("node:path").join(__dirname, "..", "..", ...partes);
}

function registrar(app, { db }) {
  const t = crearTraductor(db);

  app.get("/api/geografia/config", (req, res) => {
    res.json(geografia.leerConfig(db));
  });

  app.get("/api/geografia/hora", (req, res) => {
    const config = geografia.leerConfig(db);
    const zona = req.query.zona != null ? String(req.query.zona) : config.zona;
    if (!geografia.zonaValida(zona)) {
      return res.status(400).json({ error: t("backend.err.zona_iana") });
    }
    res.json(geografia.horaEnZona(zona, req.query.ahora));
  });

  app.post("/api/geografia/detectar", (req, res) => {
    const cambios = {};
    ["zona", "latitud", "longitud", "nombre"].forEach((clave) => {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, clave)) cambios[clave] = req.body[clave];
    });
    const resultado = geografia.guardarConfig(db, cambios);
    if (!resultado.ok) {
      return res.status(400).json({
        error: t(resultado.error, { detalle: resultado.detalle || "" }),
      });
    }
    fechas.configurarZona(resultado.config.zona);
    res.json({ ok: true, config: resultado.config });
  });
}

module.exports = registrar;

const path = require("node:path");
const i18nAcciones = require(path.join(__dirname, "..", "..", "..", "..", "database", "i18n-acciones"));

function registerConfigRoutes(app, { db, obtenerPrompt }) {
  app.get("/config/prompt/:nombre", (req, res) => {
    try {
      res.json({ contenido: obtenerPrompt(req.params.nombre) });
    } catch (error) {
      res.status(404).json({ error: error.message });
    }
  });

  app.get("/config/acciones", (req, res) => {
    const filas = db.prepare(`
      SELECT nombre_accion, confirmacion_voz, confirmacion_voz_i18n
      FROM acciones WHERE activa = 1
    `).all();

    const idioma = i18nAcciones.idiomaActivo(db);
    const confirmaciones = {};
    for (const fila of filas) {
      confirmaciones[fila.nombre_accion] =
        i18nAcciones.textoAccion(fila, "confirmacion_voz", idioma) || fila.confirmacion_voz;
    }
    res.json(confirmaciones);
  });

  app.get("/config/acciones/lista", (req, res) => {
    const filas = db.prepare(`
      SELECT nombre_accion, tipo, frases_ejemplo, frases_ejemplo_i18n
      FROM acciones WHERE activa = 1
    `).all();

    const idioma = i18nAcciones.idiomaActivo(db);
    res.json(filas.map((f) => ({
      ...f,
      frases_ejemplo: i18nAcciones.frasesAccion(f, idioma),
    })));
  });
}

module.exports = { registerConfigRoutes };

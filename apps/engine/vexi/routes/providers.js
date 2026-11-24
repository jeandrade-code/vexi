function registerProviderRoutes(app, { db, llamarProveedor, obtenerPrompt }) {
  app.post("/config/proveedores/:id/probar", async (req, res) => {
    const proveedor = db.prepare("SELECT * FROM proveedores_ia WHERE id = ?").get(req.params.id);

    if (!proveedor) {
      return res.status(404).json({ ok: false, error: "No existe ese proveedor" });
    }

    if (proveedor.tipo === "cloud" && !proveedor.api_key) {
      return res.status(400).json({ ok: false, error: "Este proveedor no tiene API key configurada todavía" });
    }

    const pregunta = (req.body?.pregunta || "").trim()
      || "Decime en una frase corta quién sos y con qué modelo estás respondiendo.";

    try {
      const promptSistema = obtenerPrompt("conversacional");
      const r = await llamarProveedor(proveedor, pregunta, promptSistema, []);
      const respuesta = r?.texto || "";

      if (!respuesta) {
        return res.status(502).json({
          ok: false,
          error: "El proveedor respondió, pero sin texto (revisá el código o el formato esperado)",
        });
      }

      res.json({ ok: true, respuesta });
    } catch (error) {
      res.status(502).json({ ok: false, error: error.message });
    }
  });
}

module.exports = { registerProviderRoutes };

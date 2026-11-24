function registerVexiRoutes(app, { responder, db }) {
  // ============================================================
  // CONVERSACIÓN
  // ============================================================
  // Alias temporal: /jarvis se mantiene hasta que se actualice
  // cerebro.js para llamar a /vexi. Después se puede quitar.
  app.post(["/vexi", "/jarvis"], async (req, res) => {
    try {
      const pregunta = req.body?.texto || req.body?.pregunta || req.body?.userText;
      const historial = req.body?.historial || [];

      if (!pregunta) {
        return res.status(400).json({ ok: false, error: "Falta el campo texto" });
      }

      // Nombre dinámico para el log (mismo criterio que prompts.js).
      let nombreAsistente = "Vexi";
      try {
        const cfg = db.prepare(
          "SELECT valor FROM configuracion WHERE clave = 'WAKEWORD_ACTIVA'"
        ).get();
        if (cfg?.valor) {
          const fila = db.prepare(
            "SELECT nombre FROM wakewords WHERE frase_config = ?"
          ).get(cfg.valor);
          if (fila?.nombre?.trim()) {
            nombreAsistente = fila.nombre.trim();
          } else {
            const limpio = cfg.valor
              .replace(/^(hey|oye|ok|okay|hi|hello|ey|hola)[\s_]+/i, "")
              .replace(/_/g, " ")
              .trim();
            if (limpio) {
              nombreAsistente = limpio
                .split(/\s+/)
                .map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
                .join(" ");
            }
          }
        }
      } catch { /* fallback Vexi */ }

      console.log("");
      console.log("================================");
      console.log(`Usuario: ${pregunta}`);
      if (historial.length > 0) {
        console.log(`(Con ${historial.length} mensajes previos en contexto)`);
      }

      const resultado = await responder(pregunta, historial);
      console.log(`${nombreAsistente}: ${resultado.respuesta}`);
      console.log(`Proveedor: ${resultado.proveedor}`);
      console.log("================================");
      console.log("");

      res.json({
        ok: true,
        respuesta: resultado.respuesta,
        proveedor: resultado.proveedor,
      });
    } catch (error) {
      console.error("ERROR:", error.message);
      res.status(500).json({
        ok: false,
        respuesta: "Tuve un problema para conectarme. Intentá de nuevo.",
        error: error.message,
      });
    }
  });
}

module.exports = { registerVexiRoutes };
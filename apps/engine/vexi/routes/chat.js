function registerChatRoutes(app, { responderChat, responderChatStream, generarTitulo }) {
  // ============================================================
  // ENDPOINT NO-STREAMING
  // ============================================================
  // Alias temporal: /jarvis/chat se mantiene hasta que se actualice
  // apps/chat/server.js y el panel admin para llamar a /vexi/chat.
  app.post(["/vexi/chat", "/jarvis/chat"], async (req, res) => {
    try {
      const pregunta = req.body?.texto || req.body?.pregunta;
      const historial = req.body?.historial || [];
      const proveedorPreferidoId = req.body?.proveedorId || null;
      const adjuntos = Array.isArray(req.body?.adjuntos) ? req.body.adjuntos : [];
      const promptExtra = typeof req.body?.promptSistema === "string" ? req.body.promptSistema : null;
      const modoPensamiento = req.body?.modoPensamiento === true;

      if (!pregunta) {
        return res.status(400).json({ ok: false, error: "Falta el campo texto" });
      }

      const resultado = await responderChat(pregunta, historial, proveedorPreferidoId, adjuntos, promptExtra, modoPensamiento);
      res.json({ ok: true, ...resultado });
    } catch (error) {
      res.status(502).json({ ok: false, error: error.message, avisos: error.avisos || [] });
    }
  });

  // ============================================================
  // ENDPOINT STREAMING (SSE)
  // ============================================================
  app.post(["/vexi/chat/stream", "/jarvis/chat/stream"], async (req, res) => {
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (res.socket) res.socket.setNoDelay(true);
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    const enviar = (obj) => {
      try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { /* cerrada */ }
    };

    const pregunta = req.body?.texto || req.body?.pregunta;
    const historial = req.body?.historial || [];
    const proveedorPreferidoId = req.body?.proveedorId || null;
    const adjuntos = Array.isArray(req.body?.adjuntos) ? req.body.adjuntos : [];
    const promptExtra = typeof req.body?.promptSistema === "string" ? req.body.promptSistema : null;
    const modoPensamiento = req.body?.modoPensamiento === true;
    if (!pregunta) {
      enviar({ type: "error", avisos: ["Falta el campo texto"] });
      res.end();
      return;
    }

    // OJO: es res.on("close"), no req.on("close"). Con POST y express.json(),
    // req.on("close") se dispara apenas se termina de leer el body (mucho
    // antes de que arranque el fetch a los proveedores) y abortaría todo.
    let cancelado = false;
    res.on("close", () => {
      if (!res.writableEnded) cancelado = true;
    });

    try {
      for await (const evento of responderChatStream(pregunta, historial, proveedorPreferidoId, adjuntos, promptExtra, modoPensamiento)) {
        if (cancelado) break;
        enviar(evento);
        if (evento.type === "fin" || evento.type === "error") break;
      }
    } catch (error) {
      enviar({ type: "error", avisos: [error.message] });
    } finally {
      try { res.end(); } catch { /* ya cerrada */ }
    }
  });

  // ============================================================
  // GENERAR TÍTULO CORTO
  // ============================================================
  app.post(["/vexi/titulo", "/jarvis/titulo"], async (req, res) => {
    try {
      const texto = (req.body?.texto || "").toString().trim();
      const proveedorPreferidoId = req.body?.proveedorId || null;
      if (!texto) return res.status(400).json({ ok: false, error: "Falta el campo texto" });

      const titulo = await generarTitulo(texto, proveedorPreferidoId);
      if (!titulo) return res.status(502).json({ ok: false, error: "Ningún proveedor pudo generar un título" });

      res.json({ ok: true, titulo });
    } catch (error) {
      res.status(502).json({ ok: false, error: error.message });
    }
  });
}

module.exports = { registerChatRoutes };
/**
 * Actividad en vivo y prueba escrita contra cerebro.
 */

function registrar(app, { config, ping, actividad }) {
    const i18nServicio = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-servicio"));
    app.post("/api/actividad", (req, res) => {
        actividad.emitirActividad({ origen: "voz", ...(req.body || {}) });
        res.json({ ok: true });
    });

    app.delete("/api/actividad", (req, res) => {
        actividad.limpiar();
        res.json({ ok: true });
    });

    app.get("/api/actividad/stream", (req, res) => {
        actividad.conectarStream(req, res);
    });

    app.post("/api/probar", async (req, res) => {
        const texto = (req.body?.texto || "").trim();
        if (!texto) return res.status(400).json({ error: i18nServicio.t("err.falta_texto") });

        const inicio = Date.now();
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 30000);
            const r = await fetch(config.CEREBRO_URL_BASE + "/orden", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: texto }),
                signal: controller.signal,
            });
            clearTimeout(timer);
            const data = await r.json().catch(() => ({}));

            actividad.emitirActividad({
                origen: "escrito",
                texto,
                accion: data.accion,
                respuesta: data.respuesta,
                proveedor: data.proveedor,
                ok: r.ok && data.ok !== false,
                ms: Date.now() - inicio,
            });

            res.status(r.status).json({
                ...data,
                error: data.error || (!r.ok ? data.respuesta : undefined),
            });
        } catch (error) {
            actividad.emitirActividad({ origen: "escrito", texto, ok: false, error: error.message });
            res.status(502).json({
                error: i18nServicio.t("err.cerebro_no_contacto", { url: config.CEREBRO_URL_BASE, detalle: error.message }),
            });
        }
    });
}

module.exports = registrar;

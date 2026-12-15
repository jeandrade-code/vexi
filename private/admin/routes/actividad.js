/**
 * Actividad en vivo y prueba escrita contra cerebro.
 */

const CAMPOS_TEXTO = {
    texto: 2000,
    accion: 120,
    respuesta: 2000,
    proveedor: 120,
    error: 500,
};

function registrar(app, { config, ping, actividad }) {
    const i18nServicio = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-servicio"));

    // El endpoint lo consumen cerebro y el panel. Un cliente local no puede
    // inundar el log ni cambiar el origen de los eventos: el origen siempre
    // es «voz» y sólo se copian los campos conocidos, con topes de longitud.
    const MAX_EVENTOS_MINUTO = 120;
    let ventana = { inicio: Date.now(), cuenta: 0 };

    function permitido() {
        const ahora = Date.now();
        if (ahora - ventana.inicio >= 60000) ventana = { inicio: ahora, cuenta: 0 };
        ventana.cuenta += 1;
        return ventana.cuenta <= MAX_EVENTOS_MINUTO;
    }

    app.post("/api/actividad", (req, res) => {
        if (!permitido()) {
            return res.status(429).json({ error: i18nServicio.t("err.actividad_rate") });
        }

        const body = req.body && typeof req.body === "object" ? req.body : {};
        const entrada = { origen: "voz" };
        for (const [campo, maximo] of Object.entries(CAMPOS_TEXTO)) {
            if (typeof body[campo] === "string") entrada[campo] = body[campo].slice(0, maximo);
        }
        if (typeof body.ok === "boolean") entrada.ok = body.ok;
        if (Number.isFinite(body.ms)) {
            entrada.ms = Math.max(0, Math.min(Math.trunc(body.ms), 3600000));
        }

        actividad.emitirActividad(entrada);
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
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30000);
        try {
            const r = await fetch(config.CEREBRO_URL_BASE + "/orden", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text: texto }),
                signal: controller.signal,
            });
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
            console.error("[admin/actividad] error contactando cerebro:", error.message);
            res.status(502).json({ error: i18nServicio.t("err.no_contactar_cerebro") });
        } finally {
            clearTimeout(timer);
        }
    });
}

module.exports = registrar;

/**
 * CHAT IA independiente y proxy hacia chat/server.js.
 *
 * PROXY (28/09/2026): el proxy ahora distingue dos casos:
 *   1. Respuesta JSON normal -> bufferea y devuelve como antes.
 *   2. Respuesta SSE (Content-Type: text/event-stream) -> retransmite
 *      los chunks en vivo, sin esperar a que la respuesta termine.
 *      Esto es lo que hacía falta para el endpoint
 *      /api/chats/:id/mensajes/stream.
 *
 * BÚSQUEDA (28/09/2026): se preserva el query string al reenviar a
 * chat/server.js. Sin esto, GET /api/chat/chats/buscar?q=... llegaba
 * como /api/chats/buscar sin "?q=..." y la búsqueda era imposible.
 */

const path = require("node:path");
const i18nServicio = require(path.join(__dirname, "..", "..", "..", "database", "i18n-servicio"));

// Un stream SSE puede ser largo, pero no infinito. El motor ya aborta tras
// 60 s sin chunks; esta guardia cubre además un chat colgado y una duración
// total anormal sin cortar generaciones normales.
const STREAM_INACTIVIDAD_MS = 5 * 60 * 1000;
const STREAM_MAX_MS = 30 * 60 * 1000;

function crearGuardiaStream(controller) {
    let inactividad = null;
    const total = setTimeout(() => controller.abort(), STREAM_MAX_MS);
    total.unref?.();
    const tocar = () => {
        if (inactividad) clearTimeout(inactividad);
        inactividad = setTimeout(() => controller.abort(), STREAM_INACTIVIDAD_MS);
        inactividad.unref?.();
    };
    const detener = () => {
        if (inactividad) clearTimeout(inactividad);
        clearTimeout(total);
    };
    tocar();
    return { tocar, detener };
}

function registrar(app, { config, ping, processManager }) {
    app.post("/api/chatia/iniciar", async (req, res) => {
        const [vexIACorre, cerebroCorre] = await Promise.all([
            ping(config.VEXI_AI_URL + "/"),
            ping(config.CEREBRO_URL_BASE + "/"),
        ]);

        if (vexIACorre && cerebroCorre) {
            const chat = await processManager.asegurarChatServer();
            if (chat.error) return res.status(500).json({ error: chat.error });
            return res.json({
                ok: true,
                ya_corria: !chat.lanzado,
                motivo: "El motor completo ya está corriendo; el chat ya funciona.",
            });
        }

        if (!vexIACorre) {
            const resultado = await processManager.iniciarvexIAStandalone();
            if (resultado.error) return res.status(500).json({ error: resultado.error });
        }

        const chat = await processManager.asegurarChatServer();
        if (chat.error) return res.status(500).json({ error: chat.error });

        res.json({ ok: true, ya_corria: false });
    });

    app.post("/api/chatia/detener", async (req, res) => {
        const [vexIACorre, cerebroCorre] = await Promise.all([
            ping(config.VEXI_AI_URL + "/"),
            ping(config.CEREBRO_URL_BASE + "/"),
        ]);

        if (vexIACorre && cerebroCorre) {
            return res.status(400).json({
                error: i18nServicio.t("backend.err.motor_encendido"),
            });
        }

        const pidChat = processManager.pidChatActivo();
        const pidvexIA = processManager.pidvexIAStandaloneActivo();
        if (!pidChat && !pidvexIA) {
            return res.status(400).json({ error: i18nServicio.t("backend.err.chat_no_panel") });
        }

        await processManager.apagarChatServer();
        await processManager.apagarvexIAStandalone();

        res.json({ ok: true });
    });

    // ============================================================
    // PROXY /api/chat/* -> chat/server.js
    // ============================================================
    // Express 5 (path-to-regexp v8) ya no acepta "*" suelto: el comodín debe
    // llevar nombre y llega como array de segmentos.
    const METODOS_PROXY = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
    app.all(["/api/chat", "/api/chat/{*splat}"], async (req, res) => {
        // app.all deja pasar cualquier verbo (TRACE, CONNECT...). El proxy
        // sólo reenvía los que el chat entiende.
        if (!METODOS_PROXY.has(req.method)) {
            res.setHeader("Allow", [...METODOS_PROXY].join(", "));
            return res.status(405).json({ error: "Método no permitido." });
        }

        // Contrato explícito: este proxy sólo transporta JSON. Un multipart
        // o un binario se rechaza aquí en vez de reenviarse con un
        // Content-Type mentiroso y llegar al chat como cuerpo vacío.
        if (["POST", "PUT", "PATCH"].includes(req.method)) {
            const tipo = String(req.headers?.["content-type"] || "").toLowerCase();
            if (!tipo.includes("application/json")) {
                return res.status(415).json({ error: i18nServicio.t("err.chat_solo_json") });
            }
        }

        const resto = Array.isArray(req.params.splat)
            ? req.params.splat.join("/")
            : (req.params.splat || "");
        // FIX: preservar el query string. Sin esto, GET /api/chat/chats/buscar?q=x
        // llegaba al chat como /api/chats/buscar sin "?q=x" y la búsqueda era imposible.
        const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
        const url = `${config.CHAT_URL}/api/${resto}${qs}`;

        const bodyEnviar = ["GET", "HEAD"].includes(req.method)
            ? undefined
            : JSON.stringify(req.body || {});

        const headersEnviar = { "Content-Type": "application/json" };
        if (req.headers.accept) headersEnviar["Accept"] = req.headers.accept;

        const controller = new AbortController();
        res.on("close", () => {
            if (!res.writableEnded) controller.abort();
        });

        // Timeout de CONEXIÓN, no de stream: en cuanto llegan los headers
        // se cancela, para que una respuesta SSE larga siga viva.
        let agotadoConexion = false;
        const temporizadorConexion = setTimeout(() => {
            agotadoConexion = true;
            controller.abort();
        }, 10000);
        temporizadorConexion.unref?.();

        let resp;
        try {
            resp = await fetch(url, {
                method: req.method,
                headers: headersEnviar,
                body: bodyEnviar,
                signal: controller.signal,
            });
        } catch (error) {
            if (agotadoConexion && !res.headersSent) {
                return res.status(504).json({ error: i18nServicio.t("err.chat_timeout") });
            }
            if (error.name === "AbortError") return;
            console.error("[proxy chat] no responde:", error.message);
            return res.status(502).json({
                error: i18nServicio.t("backend.err.chat_no_responde_simple"),
            });
        } finally {
            clearTimeout(temporizadorConexion);
        }

        const contentType = resp.headers.get("content-type") || "";

        // ---- Caso 1: SSE (streaming) ----
        if (contentType.includes("text/event-stream")) {
            // El status debe copiarse ANTES de flushHeaders: una vez enviadas
            // las cabeceras, Express ya no puede cambiarlo y un 4xx/5xx del
            // chat llegaría al navegador como 200.
            res.status(resp.status);
            res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache, no-transform");
            res.setHeader("Connection", "keep-alive");
            res.setHeader("X-Accel-Buffering", "no");
            if (res.socket) res.socket.setNoDelay(true);
            if (typeof res.flushHeaders === "function") res.flushHeaders();

            const guardia = crearGuardiaStream(controller);
            try {
                const reader = resp.body.getReader();
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    guardia.tocar();
                    res.write(Buffer.from(value));
                }
            } catch (error) {
                if (error.name !== "AbortError") {
                    console.error("[proxy chat SSE]", error.message);
                }
            } finally {
                guardia.detener();
                try { res.end(); } catch { /* ya cerrada */ }
            }
            return;
        }

        // ---- Caso 2: JSON normal ----
        if (contentType.includes("application/json")) {
            try {
                const data = await resp.json().catch(() => ({}));
                res.status(resp.status).json(data);
            } catch (error) {
                if (error.name === "AbortError") return;
                console.error("[proxy chat] leer respuesta:", error.message);
                res.status(502).json({
                    error: i18nServicio.t("backend.err.chat_leer_respuesta_simple"),
                });
            }
            return;
        }

        // ---- Caso 3: passthrough (markdown, binarios, etc.) ----
        const contentDisposition = resp.headers.get("content-disposition");
        if (contentDisposition) res.setHeader("Content-Disposition", contentDisposition);
        const cacheControl = resp.headers.get("cache-control");
        if (cacheControl) res.setHeader("Cache-Control", cacheControl);
        res.status(resp.status);
        res.setHeader("Content-Type", contentType || "application/octet-stream");

        const guardia = crearGuardiaStream(controller);
        try {
            const reader = resp.body.getReader();
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                guardia.tocar();
                res.write(Buffer.from(value));
            }
        } catch (error) {
            if (error.name !== "AbortError") {
                console.error("[proxy chat passthrough]", error.message);
            }
        } finally {
            guardia.detener();
            try { res.end(); } catch { /* ya cerrada */ }
        }
    });

}

module.exports = registrar;
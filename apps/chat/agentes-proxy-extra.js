"use strict";
/**
 * Proxies adicionales del chat hacia el servicio de agentes.
 * Todas las URL se construyen desde AGENTES_URL (configuración/entorno),
 * nunca desde una ruta escrita a mano por el cliente.
 *
 * Endurecimiento: IDs validados, timeout, consulta reenviada, errores
 * genéricos (sin stack ni mensajes internos) y Content-Type correcto.
 */

function registrarProxiesAgenteExtra(app, { AGENTES_URL, leerToken = () => null, t = (s) => s }) {
    const TIMEOUT_MS = 15000;

    function _id(req) {
        const id = Number(req.params?.id);
        if (!Number.isInteger(id) || id <= 0) {
            const e = new Error(t("chat.error.id_invalido"));
            e.status = 400;
            throw e;
        }
        return id;
    }

    async function reenviar(req, res, ruta, metodo, { conId = true } = {}) {
        try {
            const id = conId ? _id(req) : null;
            const destino = new URL(ruta, AGENTES_URL);
            // Reenviar la query (p. ej. ?estado=... en /capacidades).
            for (const [k, v] of Object.entries(req.query || {})) {
                if (typeof v === "string" || typeof v === "number") destino.searchParams.set(k, String(v));
            }
            const method = metodo || req.method;
            const body = (method !== "GET" && method !== "HEAD" && method !== "DELETE")
                ? JSON.stringify(req.body || {})
                : undefined;
            // El token se lee en cada intento: el servicio lo regenera al
            // arrancar, así que un 401 significa "token viejo", no "acceso
            // denegado". Releer y reintentar una vez evita dejar estas rutas
            // caídas hasta que se reinicie el chat.
            const hacerFetch = () => {
                const token = leerToken();
                const headers = token ? { "x-vexi-token": token } : {};
                const init = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
                if (body !== undefined) {
                    headers["Content-Type"] = "application/json";
                    init.body = body;
                }
                return fetch(destino, init);
            };
            let r = await hacerFetch();
            if (r.status === 401) {
                await r.arrayBuffer().catch(() => {});
                r = await hacerFetch();
            }
            const texto = await r.text();
            const tipo = r.headers.get("content-type") || "application/json";
            res.status(r.status).type(tipo).send(texto);
        } catch (e) {
            const status = e.status || (e.name === "TimeoutError" ? 504 : 502);
            res.status(status).json({
                error: status === 400 ? e.message : t("chat.error.agente_no_contacto"),
            });
        }
    }

    // Rutas públicas del chat.
    app.get("/api/cambios/:id/diff", (req, res) => reenviar(req, res, `/cambios/${_seguroParam(req)}/diff`));
    app.get("/api/chats/:id/propuestas", (req, res) => reenviar(req, res, `/chats/${_seguroParam(req)}/propuestas`));
    app.post("/api/equipo/saneador", (req, res) => reenviar(req, res, "/equipo/saneador", "POST", { conId: false }));

    // Rutas usadas por la ventana flotante a través de api('/chat/...').
    app.get("/api/chat/chats/:id/propuestas", (req, res) => reenviar(req, res, `/chats/${_seguroParam(req)}/propuestas`));
    app.get("/api/chat/cambios/:id/diff", (req, res) => reenviar(req, res, `/cambios/${_seguroParam(req)}/diff`));
    app.post("/api/chat/propuestas/:id/decidir", (req, res) => reenviar(req, res, `/propuestas/${_seguroParam(req)}/decidir`, "POST"));
    app.post("/api/chat/equipo/saneador", (req, res) => reenviar(req, res, "/equipo/saneador", "POST", { conId: false }));
    app.get("/api/chat/chats/:id/cambios", (req, res) => reenviar(req, res, `/chats/${_seguroParam(req)}/cambios`));
    app.get("/api/chat/chats/:id/equipo", (req, res) => reenviar(req, res, `/chats/${_seguroParam(req)}/equipo`));
    app.post("/api/chat/chats/:id/equipo/limpiar", (req, res) => reenviar(req, res, `/chats/${_seguroParam(req)}/equipo/limpiar`, "POST"));
    app.post("/api/chat/cambios/:id/deshacer", (req, res) => reenviar(req, res, `/cambios/${_seguroParam(req)}/deshacer`, "POST"));
    app.post("/api/chat/tareas/:id/deshacer", (req, res) => reenviar(req, res, `/tareas/${_seguroParam(req)}/deshacer`, "POST"));
    app.post("/api/chat/tareas/:id/cancelar", (req, res) => reenviar(req, res, `/tareas/${_seguroParam(req)}/cancelar`, "POST"));
    app.delete("/api/chat/subagentes/:id", (req, res) => reenviar(req, res, `/subagentes/${_seguroParam(req)}`));
    app.get("/api/chat/capacidades", (req, res) => reenviar(req, res, "/capacidades", "GET", { conId: false }));
    app.post("/api/chat/capacidades/sondear", (req, res) => reenviar(req, res, "/capacidades/sondear", "POST", { conId: false }));

    return { ok: true };
}

// El ID se valida dos veces: aquí al construir la ruta y dentro de reenviar.
// Si es inválido, devolver 400 sin llegar a llamar al servicio de agentes.
function _seguroParam(req) {
    const id = Number(req.params?.id);
    if (!Number.isInteger(id) || id <= 0) return "0";
    return id;
}

module.exports = { registrarProxiesAgenteExtra };

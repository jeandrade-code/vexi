"use strict";

// ------------------------------------------------------------
// Utils
// ------------------------------------------------------------

// Normaliza un string para comparación fuzzy:
// "Rutina de Noche" -> "rutina-de-noche"
function normalizar(s) {
    return String(s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
}

function normalizeBaseUrl(url) {
    return String(url || "").replace(/\/+$/, "");
}

function parseEndpoints(raw) {
    if (!raw) return [];
    let parsed;
    try {
        parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed
        .filter(e => e && typeof e === "object" && e.id && e.path)
        .map(e => ({
            id: String(e.id).trim(),
            path: String(e.path).trim(),
            method: (e.method || "POST").toUpperCase(),
            descripcion: String(e.descripcion || "").trim(),
        }));
}

function buscarEndpoint(endpoints, solicitado) {
    if (!solicitado) return null;
    const s = normalizar(solicitado);
    if (!s) return null;

    // 1. Exacto por id o path normalizado
    let match = endpoints.find(e =>
        normalizar(e.id) === s || normalizar(e.path) === s
    );
    if (match) return match;

    // 2. Substring en cualquier dirección (id contiene s, o s contiene id)
    match = endpoints.find(e => {
        const nid = normalizar(e.id);
        const npath = normalizar(e.path);
        return (nid && (nid.includes(s) || s.includes(nid)))
            || (npath && (npath.includes(s) || s.includes(npath)));
    });
    return match || null;
}

// ------------------------------------------------------------
// HTTP
// ------------------------------------------------------------
// Claves internas que NUNCA deben salir hacia el endpoint de Node-RED.
// `params` trae la config del plugin (token) y las API keys de los
// proveedores de IA; mandarlas fuera es una fuga.
const CLAVES_INTERNAS = new Set([
    "config", "proveedores_ia", "proveedor_intencion", "texto_crudo", "lang",
]);

function _parametrosPublicos(params) {
    const out = {};
    for (const [k, v] of Object.entries(params || {})) {
        if (!CLAVES_INTERNAS.has(k)) out[k] = v;
    }
    return out;
}

async function dispararEndpoint(baseUrl, token, endpoint, contexto) {
    const path = endpoint.path.startsWith("/") ? endpoint.path : "/" + endpoint.path;
    const url = baseUrl + path;

    const headers = { "Content-Type": "application/json" };
    if (token) headers.Authorization = "Bearer " + token;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    try {
        const body = endpoint.method === "GET"
            ? undefined
            : JSON.stringify({
                origen: "vexi",
                ts: Date.now(),
                texto: contexto.texto || "",
                parametros: contexto.parametros || {},
            });

        const r = await fetch(url, {
            method: endpoint.method,
            headers,
            body,
            signal: controller.signal,
        });
        clearTimeout(timer);
        return { ok: r.ok, status: r.status };
    } catch (e) {
        clearTimeout(timer);
        return {
            ok: false,
            error: e.name === "AbortError" ? "timeout" : e.message,
        };
    }
}

async function ping(baseUrl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
        const r = await fetch(baseUrl, { signal: controller.signal });
        clearTimeout(timer);
        return { ok: true, status: r.status };
    } catch (e) {
        clearTimeout(timer);
        return { ok: false, error: e.name === "AbortError" ? "timeout" : e.message };
    }
}

// ------------------------------------------------------------
// Módulo
// ------------------------------------------------------------
module.exports = {
    id: "node-red",

    acciones: [
        {
            nombre_accion: "nodered_trigger",
            frases_ejemplo: {
                es: [
                    "disparar rutina de noche",
                    "activá el modo cine",
                    "ejecutá el flujo de la mañana",
                    "decile a node-red que active las luces",
                    "disparar flujo",
                ],
                en: [
                    "trigger night routine",
                    "activate cinema mode",
                    "run the morning flow",
                    "trigger a flow",
                ],
            },
            confirmacion_voz: {
                es: "Disparando flujo.",
                en: "Triggering flow.",
            },
            categoria: "node-red",
        },
        {
            nombre_accion: "nodered_status",
            frases_ejemplo: {
                es: ["está node-red arriba", "estado de node-red", "chequeá node-red"],
                en: ["is node-red up", "node-red status", "check node-red"],
            },
            confirmacion_voz: {
                es: "Consultando Node-RED.",
                en: "Checking Node-RED.",
            },
            categoria: "node-red",
        },
    ],

    async ejecutar(nombreAccion, params = {}) {
        const config = params.config || {};
        const lang = params.lang || "es";
        const esEN = lang === "en";

        const baseUrl = normalizeBaseUrl(config.base_url);
        const token = config.token || "";
        const endpoints = parseEndpoints(config.endpoints);

        if (!baseUrl) {
            return esEN
                ? "Node-RED URL is not configured."
                : "Falta configurar la URL de Node-RED. Andá a Plugins → Node-RED → Configurar.";
        }

        // ---------- nodered_trigger ----------
        if (nombreAccion === "nodered_trigger") {
            if (!endpoints.length) {
                return esEN
                    ? "No flows configured yet. Add them in the plugin settings."
                    : "No hay flujos configurados. Agregalos en la configuración del plugin.";
            }

            const solicitado = params.endpoint || params.flujo || params.nombre;

            if (!solicitado) {
                const nombres = endpoints.map(e => e.id).join(", ");
                return esEN
                    ? `Which flow do you want to trigger? Available: ${nombres}.`
                    : `¿Qué flujo querés disparar? Disponibles: ${nombres}.`;
            }

            const endpoint = buscarEndpoint(endpoints, solicitado);

            if (!endpoint) {
                const nombres = endpoints.map(e => e.id).join(", ");
                return esEN
                    ? `No flow called "${solicitado}". Available: ${nombres}.`
                    : `No hay ningún flujo "${solicitado}". Disponibles: ${nombres}.`;
            }

            const r = await dispararEndpoint(baseUrl, token, endpoint, {
                texto: params.texto || "",
                parametros: _parametrosPublicos(params),
            });

            // if (r.ok) {
            //     return esEN
            //         ? `Flow "${endpoint.id}" triggered (HTTP ${r.status}).`
            //         : `Flujo "${endpoint.id}" disparado (HTTP ${r.status}).`;
            // }
            if (r.ok) {
                return esEN
                    ? `Flow "${endpoint.id}" triggered.`
                    : `Flujo "${endpoint.id}" disparado.`;
            }

            if (r.error === "timeout") {
                return esEN
                    ? "Node-RED didn't respond in time."
                    : "Node-RED no respondió a tiempo.";
            }
            return esEN
                ? `Could not trigger the flow (HTTP ${r.status || "?"}).`
                : `No pude disparar el flujo (HTTP ${r.status || "?"}).`;
        }

        // ---------- nodered_status ----------
        if (nombreAccion === "nodered_status") {
            const r = await ping(baseUrl);
            if (r.ok) {
                return esEN
                    ? `Node-RED responds (HTTP ${r.status}).`
                    : `Node-RED responde (HTTP ${r.status}).`;
            }
            if (r.error === "timeout") {
                return esEN
                    ? "Node-RED didn't respond in time."
                    : "Node-RED no respondió a tiempo.";
            }
            return esEN
                ? "Node-RED is not reachable."
                : "Node-RED no está accesible.";
        }

        return esEN
            ? `Unknown action: ${nombreAccion}`
            : `Acción desconocida: ${nombreAccion}`;
    },
};
"use strict";

// ------------------------------------------------------------
// Utils
// ------------------------------------------------------------

function normalizar(s) {
    return String(s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
}

// Destinos n8n que pueden recibir credenciales. La lista es explícita:
// no se usa "same host", comodines ni sufijos de URL construidos a mano.
const ORIGEN_N8N_LOCAL = "http://localhost:5678";
const SUFIJO_N8N_CLOUD = ".app.n8n.cloud";
const METODOS_N8N_PERMITIDOS = new Set(["GET", "POST"]);
const MAX_WORKFLOWS = 100;
const MAX_ORIGENES_EXPLICITOS = 50;
const CLAVE_ORIGENES_EXPLICITOS = "allowed_origins";
const ENV_ORIGENES_EXPLICITOS = "VEXI_N8N_ALLOWED_ORIGINS";

function _subdominioN8nCloud(hostname) {
    if (!hostname.endsWith(SUFIJO_N8N_CLOUD)) return false;
    const subdominio = hostname.slice(0, -SUFIJO_N8N_CLOUD.length);
    // n8n Cloud documenta un subdominioWorkspace: un único label DNS.
    return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdominio);
}

function _extraerValoresOrigenes(raw) {
    if (raw === undefined || raw === null) return [];
    if (Array.isArray(raw)) {
        return raw.map((valor) => String(valor ?? "").trim()).filter(Boolean);
    }

    const texto = String(raw).trim();
    if (!texto) return [];
    if (texto.startsWith("[")) {
        try {
            const parsed = JSON.parse(texto);
            if (Array.isArray(parsed)) {
                return parsed.map((valor) => String(valor ?? "").trim()).filter(Boolean);
            }
        } catch {
            // La configuración inválida se rechaza más abajo; nunca se
            // interpreta parcialmente como una allowlist.
        }
    }
    return texto.split(/[\n,;]+/).map((valor) => valor.trim()).filter(Boolean);
}

function _analizarOrigenExplicito(raw) {
    const texto = String(raw ?? "").trim();
    if (!texto || texto.length > 2048) return null;

    let url;
    try {
        url = new URL(texto);
    } catch {
        return null;
    }
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    // La allowlist contiene orígenes exactos, no paths que puedan cambiar el
    // destino final al resolver un workflow.
    if (url.pathname !== "/") return null;
    return url.origin;
}

function _origenesPermitidosExplicitos(config = {}) {
    const permitidos = new Set();
    let invalido = false;
    const configuracion = config && typeof config === "object" && !Array.isArray(config)
        ? config
        : {};

    const valores = _extraerValoresOrigenes(
        configuracion[CLAVE_ORIGENES_EXPLICITOS] ?? configuracion.allowedOrigins
    );
    if (valores.length > MAX_ORIGENES_EXPLICITOS) invalido = true;

    for (const valor of valores.slice(0, MAX_ORIGENES_EXPLICITOS)) {
        const origen = _analizarOrigenExplicito(valor);
        if (!origen) {
            invalido = true;
            continue;
        }
        permitidos.add(origen);
    }

    // La configuración local del proceso complementa la allowlist persistida.
    // Un valor local inválido nunca amplía el conjunto confiable.
    const valoresLocales = _extraerValoresOrigenes(process.env[ENV_ORIGENES_EXPLICITOS]);
    for (const valor of valoresLocales.slice(0, MAX_ORIGENES_EXPLICITOS)) {
        const origen = _analizarOrigenExplicito(valor);
        if (origen) permitidos.add(origen);
    }

    return { permitidos, invalido };
}

function _rutaCruda(texto) {
    const sinConsulta = String(texto || "").split(/[?#]/, 1)[0];
    const absoluta = sinConsulta.match(/^[a-z][a-z0-9+.-]*:\/\/[^/]+(.*)$/i);
    if (!absoluta) return sinConsulta;
    return absoluta[1] || "/";
}

function _rutaSegura(ruta) {
    let decodificada = String(ruta || "");
    // Decodificamos hasta estabilizar la ruta. Así también se detectan
    // segmentos ".." ocultos con varias capas de percent-encoding.
    for (let i = 0; i < 8; i += 1) {
        if (decodificada.startsWith("//") || decodificada.includes("\\")) return false;
        if (/[\u0000-\u001f\u007f]/.test(decodificada)) return false;
        if (decodificada.split("/").some((segmento) => segmento === "." || segmento === "..")) {
            return false;
        }

        let siguiente;
        try {
            siguiente = decodeURIComponent(decodificada);
        } catch {
            return false;
        }
        if (siguiente === decodificada) {
            return !decodificada.startsWith("//")
                && !decodificada.includes("\\")
                && !/[\u0000-\u001f\u007f]/.test(decodificada)
                && !decodificada.split("/").some((segmento) => segmento === "." || segmento === "..");
        }
        decodificada = siguiente;
    }
    // Una cadena que sigue cambiando necesita otra capa de decoding: la
    // rechazamos en vez de adivinar qué interpretará el destino final.
    return false;
}

function _analizarBaseN8n(raw, opciones = {}) {
    const texto = String(raw || "").trim();
    if (!texto || texto.length > 2048) return { ok: false, code: "invalidBase" };
    if (texto.includes("\\") || /[\u0000-\u001f\u007f]/.test(texto)) {
        return { ok: false, code: "invalidBase" };
    }
    if (!_rutaSegura(_rutaCruda(texto))) {
        return { ok: false, code: "invalidBase" };
    }

    let url;
    try {
        url = new URL(texto);
    } catch {
        return { ok: false, code: "invalidBase" };
    }

    if (!["http:", "https:"].includes(url.protocol)) {
        return { ok: false, code: "invalidBase" };
    }
    if (url.username || url.password || url.search || url.hash) {
        return { ok: false, code: "invalidBase" };
    }

    const esLocal = url.origin === ORIGEN_N8N_LOCAL;
    const esCloud = url.protocol === "https:"
        && !url.port
        && _subdominioN8nCloud(url.hostname);
    const permitidos = opciones.permitidos instanceof Set
        ? opciones.permitidos
        : _origenesPermitidosExplicitos(opciones.config || {}).permitidos;
    const esExplicito = permitidos.has(url.origin);

    // Fuera de localhost:5678 y n8n Cloud sólo entra un origen exacto que
    // el administrador configuró localmente. Así loopback, redes privadas y
    // link-local no son alcanzables por accidente.
    if (!esLocal && !esCloud && !esExplicito) {
        return { ok: false, code: "invalidBase" };
    }

    const basePath = url.pathname.replace(/\/+$/, "");
    return {
        ok: true,
        origin: url.origin,
        baseUrl: `${url.origin}${basePath}`,
    };
}

function _analizarPathWorkflow(path) {
    const texto = String(path || "").trim();
    if (!texto || texto.length > 2048) return { ok: false, code: "invalidPath" };
    if (texto.startsWith("//") || texto.includes("\\")) return { ok: false, code: "invalidPath" };
    if (/[\u0000-\u001f\u007f]/.test(texto) || texto.includes("#")) {
        return { ok: false, code: "invalidPath" };
    }

    // Los workflows siempre usan paths relativos al destino configurado.
    // Una URL absoluta se rechaza aunque apunte al mismo origen: evita que
    // un cambio de configuración pueda mover credenciales a otro host.
    if (/^[a-z][a-z0-9+.-]*:/i.test(texto)) {
        return { ok: false, code: "invalidPath" };
    }

    if (!_rutaSegura(texto)) return { ok: false, code: "invalidPath" };
    // El path debe contener una ruta, no sólo una query.
    if (!texto.split("?", 1)[0]) return { ok: false, code: "invalidPath" };
    return { ok: true, absoluta: false };
}

function _pathWorkflowSeguro(path) {
    return _analizarPathWorkflow(path).ok;
}

function _resolverDestinoN8n(base, path, method = "POST") {
    const bruto = String(path || "").trim();
    const analisis = _analizarPathWorkflow(bruto);
    if (!analisis.ok) return { ok: false, code: analisis.code };
    if (!METODOS_N8N_PERMITIDOS.has(String(method || "POST").toUpperCase())) {
        return { ok: false, code: "invalidPath" };
    }

    let destino;
    try {
        const baseResolucion = `${base.baseUrl.replace(/\/+$/, "")}/`;
        destino = new URL(bruto, baseResolucion);
    } catch {
        return { ok: false, code: "invalidPath" };
    }

    if (!["http:", "https:"].includes(destino.protocol)) {
        return { ok: false, code: "invalidPath" };
    }
    if (destino.username || destino.password || destino.hash) {
        return { ok: false, code: "invalidPath" };
    }
    // La URL resuelta siempre debe pertenecer al destino n8n configurado.
    if (destino.origin !== base.origin) {
        return { ok: false, code: "destinationMismatch" };
    }
    return { ok: true, url: destino };
}

function _parseWorkflowsEstricto(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === "") {
        return { ok: true, workflows: [] };
    }

    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return { ok: false, code: "invalidConfig" };
        }
    }
    if (!Array.isArray(parsed)) return { ok: false, code: "invalidConfig" };
    if (parsed.length > MAX_WORKFLOWS) return { ok: false, code: "invalidConfig" };

    const workflows = [];
    for (const workflow of parsed) {
        if (!workflow || typeof workflow !== "object" || Array.isArray(workflow)) {
            return { ok: false, code: "invalidConfig" };
        }
        const id = String(workflow.id ?? "").trim();
        const path = String(workflow.path ?? "").trim();
        const method = String(workflow.method || "POST").trim().toUpperCase();
        const descripcion = String(workflow.descripcion || workflow.description || "").trim();
        if (!id || !path || id.length > 200 || descripcion.length > 2000) {
            return { ok: false, code: "invalidConfig" };
        }
        if (!METODOS_N8N_PERMITIDOS.has(method)) {
            return { ok: false, code: "invalidPath" };
        }
        if (!_pathWorkflowSeguro(path)) {
            return { ok: false, code: "invalidPath" };
        }
        workflows.push({ id, path, method, descripcion });
    }
    return { ok: true, workflows };
}

function parseWorkflows(raw) {
    const resultado = _parseWorkflowsEstricto(raw);
    return resultado.ok ? resultado.workflows : [];
}

function _resolverDestinoWorkflow(base, workflow) {
    return _resolverDestinoN8n(base, workflow?.path, workflow?.method || "POST");
}

/**
 * Valida la configuración n8n con la misma política que usa la ejecución.
 * Devuelve sólo errores estructurados y nunca incluye valores secretos.
 */
function validarConfiguracionN8n(config = {}) {
    const configuracion = config && typeof config === "object" && !Array.isArray(config) ? config : {};
    const errores = [];

    const allowlist = _origenesPermitidosExplicitos(configuracion);
    if (allowlist.invalido) {
        errores.push({ field: CLAVE_ORIGENES_EXPLICITOS, code: "invalidAllowedOrigins" });
    }

    const base = _analizarBaseN8n(configuracion.base_url, {
        permitidos: allowlist.permitidos,
    });
    if (!base.ok) {
        errores.push({ field: "base_url", code: base.code });
    }

    const workflowsResult = _parseWorkflowsEstricto(configuracion.workflows);
    if (!workflowsResult.ok) {
        errores.push({ field: "workflows", code: workflowsResult.code });
    } else if (base.ok) {
        for (const workflow of workflowsResult.workflows) {
            const destino = _resolverDestinoWorkflow(base, workflow);
            if (!destino.ok) {
                errores.push({ field: "workflows", code: destino.code });
                break;
            }
        }
    }

    return {
        ok: errores.length === 0,
        errores,
        base: base.ok ? base : null,
        workflows: workflowsResult.ok ? workflowsResult.workflows : [],
    };
}

function _mensajeN8n(code, lang) {
    const en = lang === "en";
    if (code === "invalidPath") {
        return en
            ? "The workflow path is invalid. Use a relative path."
            : "El path del workflow no es válido. Usá una ruta relativa.";
    }
    if (code === "destinationMismatch") {
        return en
            ? "The workflow URL must use the same n8n destination configured in the plugin settings."
            : "La URL del workflow debe usar el mismo destino n8n configurado en el plugin.";
    }
    if (code === "invalidAllowedOrigins") {
        return en
            ? "The n8n allowed-origins list is invalid."
            : "La lista de destinos permitidos de n8n no es válida.";
    }
    if (code === "invalidConfig") {
        return en
            ? "The n8n workflow configuration is invalid."
            : "La configuración de workflows de n8n no es válida.";
    }
    return en
        ? "The n8n URL is not allowed. Use http://localhost:5678, an n8n Cloud URL, or an explicitly allowed origin."
        : "La URL de n8n no está permitida. Usá http://localhost:5678, una URL de n8n Cloud o un origen permitido explícitamente.";
}

function buscarWorkflow(workflows, solicitado) {
    if (!solicitado) return null;
    const s = normalizar(solicitado);
    if (!s) return null;

    // 1. Exacto por id o path normalizado
    let match = workflows.find(w =>
        normalizar(w.id) === s || normalizar(w.path) === s
    );
    if (match) return match;

    // 2. Substring en cualquier dirección
    match = workflows.find(w => {
        const nid = normalizar(w.id);
        const npath = normalizar(w.path);
        return (nid && (nid.includes(s) || s.includes(nid)))
            || (npath && (npath.includes(s) || s.includes(npath)));
    });
    return match || null;
}

// ------------------------------------------------------------
// HTTP
// ------------------------------------------------------------
// Claves internas que NUNCA deben salir hacia el webhook de n8n.
// `params` trae la config del plugin (token) y las API keys de los
// proveedores de IA; mandarlas a una URL (posiblemente cloud) es una fuga.
const CLAVES_INTERNAS = new Set([
    "config", "proveedores_ia", "proveedor_intencion", "texto_crudo", "lang",
]);

function _claveSensible(clave) {
    const normalizada = String(clave || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!normalizada) return false;
    if (["authorization", "password", "passwd", "secret", "privatekey"].includes(normalizada)) {
        return true;
    }
    return normalizada.endsWith("token") || normalizada.endsWith("apikey");
}

function _valorPublico(valor, profundidad = 0, vistos = new WeakSet()) {
    if (valor === null || valor === undefined) return valor;
    if (typeof valor !== "object") return valor;
    if (profundidad >= 8) return null;

    if (Array.isArray(valor)) {
        return valor
            .map((item) => _valorPublico(item, profundidad + 1, vistos))
            .filter((item) => item !== undefined);
    }
    if (vistos.has(valor)) return null;
    vistos.add(valor);

    const out = {};
    for (const [clave, item] of Object.entries(valor)) {
        if (_claveSensible(clave)) continue;
        const limpio = _valorPublico(item, profundidad + 1, vistos);
        if (limpio !== undefined) out[clave] = limpio;
    }
    return out;
}

function _parametrosPublicos(params) {
    const out = {};
    for (const [clave, valor] of Object.entries(params || {})) {
        if (CLAVES_INTERNAS.has(clave) || _claveSensible(clave)) continue;
        out[clave] = _valorPublico(valor);
    }
    return out;
}

function _credencialUtilizable(token) {
    return typeof token === "string"
        && token.length > 0
        && !token.startsWith("••••");
}

async function dispararWorkflow(url, token, workflow, contexto) {
    const headers = { "Content-Type": "application/json" };
    if (token) {
        // La URL ya fue validada contra la allowlist y contra el origen
        // configurado antes de construir estos headers.
        headers["X-N8N-API-KEY"] = token;
        headers["Authorization"] = "Bearer " + token;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    try {
        const body = workflow.method === "GET"
            ? undefined
            : JSON.stringify({
                origen: "vexi",
                ts: Date.now(),
                texto: contexto.texto || "",
                parametros: contexto.parametros || {},
            });

        const r = await fetch(url, {
            method: workflow.method,
            headers,
            body,
            signal: controller.signal,
            credentials: "omit",
            // Un redirect podría cambiar el destino después de validar la URL.
            redirect: "manual",
        });
        return { ok: r.ok, status: r.status };
    } catch (e) {
        // No devolvemos e.message: puede incluir la URL o datos del runtime.
        return {
            ok: false,
            error: e.name === "AbortError" ? "timeout" : "networkError",
        };
    } finally {
        clearTimeout(timer);
    }
}

async function ping(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
        // Cualquier respuesta HTTP cuenta como "el servidor está vivo".
        // En cloud, /healthz puede dar 404 pero el host responde igual.
        const r = await fetch(url, {
            signal: controller.signal,
            credentials: "omit",
            redirect: "manual",
        });
        return { ok: true, status: r.status };
    } catch (e) {
        return { ok: false, error: e.name === "AbortError" ? "timeout" : "networkError" };
    } finally {
        clearTimeout(timer);
    }
}

// ------------------------------------------------------------
// Módulo
// ------------------------------------------------------------
module.exports = {
    id: "n8n",

    acciones: [
        {
            nombre_accion: "n8n_trigger",
            frases_ejemplo: {
                es: [
                    "disparar workflow de ventas",
                    "ejecutá el flujo de mails",
                    "activar workflow",
                    "corré el workflow de reportes",
                    "decile a n8n que ejecute el flujo",
                ],
                en: [
                    "trigger sales workflow",
                    "run the emails flow",
                    "activate workflow",
                    "trigger a workflow",
                ],
            },
            confirmacion_voz: {
                es: "Disparando workflow.",
                en: "Triggering workflow.",
            },
            categoria: "n8n",
        },
        {
            nombre_accion: "n8n_status",
            frases_ejemplo: {
                es: ["está n8n arriba", "estado de n8n", "chequeá n8n"],
                en: ["is n8n up", "n8n status", "check n8n"],
            },
            confirmacion_voz: {
                es: "Consultando n8n.",
                en: "Checking n8n.",
            },
            categoria: "n8n",
        },
    ],

    // La misma validación se reutiliza en el panel admin antes de guardar.
    validarConfiguracionN8n,

    async ejecutar(nombreAccion, params = {}) {
        const config = params.config && typeof params.config === "object" && !Array.isArray(params.config)
            ? params.config
            : {};
        const lang = params.lang || "es";
        const esEN = lang === "en";

        if (!String(config.base_url || "").trim()) {
            return esEN
                ? "n8n URL is not configured."
                : "Falta configurar la URL de n8n. Andá a Plugins → n8n → Configurar.";
        }

        const validacion = validarConfiguracionN8n(config);
        if (!validacion.ok) {
            return _mensajeN8n(validacion.errores[0]?.code || "invalidConfig", lang);
        }

        const base = validacion.base;
        const tokenBruto = typeof config.token === "string" ? config.token : "";
        const token = _credencialUtilizable(tokenBruto) ? tokenBruto : "";
        const workflows = validacion.workflows;

        // ---------- n8n_trigger ----------
        if (nombreAccion === "n8n_trigger") {
            if (!workflows.length) {
                return esEN
                    ? "No workflows configured yet. Add them in the plugin settings."
                    : "No hay workflows configurados. Agregalos en la configuración del plugin.";
            }

            const solicitado = params.workflow || params.flujo || params.nombre;

            if (!solicitado) {
                const nombres = workflows.map(w => w.id).join(", ");
                return esEN
                    ? `Which workflow do you want to trigger? Available: ${nombres}.`
                    : `¿Qué workflow querés disparar? Disponibles: ${nombres}.`;
            }

            const workflow = buscarWorkflow(workflows, solicitado);

            if (!workflow) {
                const nombres = workflows.map(w => w.id).join(", ");
                return esEN
                    ? `No workflow called "${solicitado}". Available: ${nombres}.`
                    : `No hay ningún workflow "${solicitado}". Disponibles: ${nombres}.`;
            }

            const destino = _resolverDestinoWorkflow(base, workflow);
            if (!destino.ok) {
                return _mensajeN8n(destino.code, lang);
            }

            const r = await dispararWorkflow(destino.url.href, token, workflow, {
                texto: params.texto || "",
                parametros: _parametrosPublicos(params),
            });

            if (r.ok) {
                return esEN
                    ? `Workflow "${workflow.id}" triggered.`
                    : `Workflow "${workflow.id}" disparado.`;
            }
            if (r.error === "timeout") {
                return esEN
                    ? "n8n didn't respond in time."
                    : "n8n no respondió a tiempo.";
            }
            return esEN
                ? `Could not trigger the workflow (HTTP ${r.status || "?"}).`
                : `No pude disparar el workflow (HTTP ${r.status || "?"}).`;
        }

        // ---------- n8n_status ----------
        if (nombreAccion === "n8n_status") {
            const r = await ping(base.baseUrl || base.origin);
            if (r.ok) {
                return esEN
                    ? `n8n responds (HTTP ${r.status}).`
                    : `n8n responde (HTTP ${r.status}).`;
            }
            if (r.error === "timeout") {
                return esEN
                    ? "n8n didn't respond in time."
                    : "n8n no respondió a tiempo.";
            }
            return esEN
                ? "n8n is not reachable."
                : "n8n no está accesible.";
        }

        return esEN
            ? `Unknown action: ${nombreAccion}`
            : `Acción desconocida: ${nombreAccion}`;
    },
};

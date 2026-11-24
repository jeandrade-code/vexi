/**
 * Cadena de proveedores para agentes.
 *
 * Reutiliza la tabla proveedores_ia y su gestión de claves. El agente
 * puede tener su propia cadena en agentes_proveedores; si no tiene,
 * se usan todos los proveedores activos en orden.
 *
 * Enfriamiento: cuando un proveedor falla (red, timeout, 404 de modelo
 * retirado, 401, cuota...), queda "enfriado" un tiempo y la cadena lo
 * salta, para no repetir 30 s de espera en cada paso de cada tarea.
 */
const path = require("node:path");
const i18nServicio = require(path.join(__dirname, "..", "..", "database", "i18n-servicio"));

/**
 * Los clientes de HTTP suelen incluir la URL completa en `e.message`.
 * Gemini lleva la clave en `?key=...`: redactarla ANTES de loguearla o
 * devolverla al panel (los errores se guardan en logs y en agentes_pasos).
 */
function sanitizarError(mensaje) {
    return String(mensaje ?? "")
        .replace(/([?&](?:key|api_key|apikey|token)=)[^&\s"']+/gi, "$1***")
        .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1***");
}

// Mapa module-level: vivo mientras el servicio esté levantado.
// clave: proveedor.id, valor: { hasta: timestamp, motivo }
const enfriados = new Map();

function enfriar(proveedorId, ms, motivo) {
    if (!proveedorId) return;
    enfriados.set(Number(proveedorId), {
        hasta: Date.now() + Math.max(0, Number(ms) || 60000),
        motivo: String(motivo || "").slice(0, 200),
    });
}

function estaEnfriado(proveedorId) {
    if (!proveedorId) return null;
    const e = enfriados.get(Number(proveedorId));
    if (!e) return null;
    if (Date.now() >= e.hasta) {
        enfriados.delete(Number(proveedorId));
        return null;
    }
    return e;
}

function limpiarEnfriamiento() {
    enfriados.clear();
}

function _extraerJSON(texto) {
    if (!texto) return null;
    const limpio = String(texto).trim();
    const candidatos = [];
    const fence = limpio.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) candidatos.push(fence[1]);
    candidatos.push(limpio);
    const llave = limpio.indexOf("{");
    const fin = limpio.lastIndexOf("}");
    if (llave >= 0 && fin > llave) candidatos.push(limpio.slice(llave, fin + 1));

    for (const c of candidatos) {
        try {
            const obj = JSON.parse(c);
            if (obj && typeof obj === "object") {
                if (obj.herramienta || obj.tool || obj.name) {
                    return {
                        herramienta: obj.herramienta || obj.tool || obj.name,
                        args: obj.args || obj.argumentos || obj.arguments || {},
                    };
                }
            }
        } catch { /* siguiente */ }
    }
    return null;
}

function _normalizarToolCalls(data, formato) {
    if (formato === "openai") {
        const msg = data?.choices?.[0]?.message;
        const calls = msg?.tool_calls || [];
        return calls.map((c) => ({
            id: c.id,
            nombre: c.function?.name,
            args: (() => {
                try { return JSON.parse(c.function?.arguments || "{}"); }
                catch { return {}; }
            })(),
        })).filter((c) => c.nombre);
    }
    if (formato === "gemini") {
        const parts = data?.candidates?.[0]?.content?.parts || [];
        return parts
            .filter((p) => p.functionCall)
            .map((p) => ({ nombre: p.functionCall.name, args: p.functionCall.args || {} }));
    }
    if (formato === "ollama") {
        const calls = data?.message?.tool_calls || [];
        return calls.map((c) => ({
            nombre: c.function?.name,
            args: (() => {
                const crudos = c.function?.arguments;
                if (!crudos) return {};
                if (typeof crudos === "object") return crudos;
                try { return JSON.parse(crudos); } catch { return {}; }
            })(),
        })).filter((c) => c.nombre);
    }
    return [];
}

function _textoRespuesta(data, formato) {
    if (formato === "openai") return data?.choices?.[0]?.message?.content?.trim() || "";
    if (formato === "gemini") {
        const parts = data?.candidates?.[0]?.content?.parts || [];
        return parts.map((p) => p.text || "").join("").trim();
    }
    if (formato === "ollama") return data?.message?.content?.trim() || data?.response?.trim() || "";
    return "";
}

function _uso(data, formato) {
    if (formato === "openai") {
        const u = data?.usage;
        return u ? { entrada: u.prompt_tokens ?? null, salida: u.completion_tokens ?? null } : null;
    }
    if (formato === "gemini") {
        const u = data?.usageMetadata;
        return u ? { entrada: u.promptTokenCount ?? null, salida: u.candidatesTokenCount ?? null } : null;
    }
    if (formato === "ollama") {
        return {
            entrada: data?.prompt_eval_count ?? null,
            salida: data?.eval_count ?? null,
        };
    }
    return null;
}

async function _fetchJSON(url, opciones, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const r = await fetch(url, { ...opciones, signal: ctrl.signal });
        const texto = await r.text();
        let data;
        try { data = JSON.parse(texto); } catch { data = { raw: texto }; }
        if (!r.ok) {
            const detalle = data?.error?.message || data?.error || data?.raw || r.statusText;
            const e = new Error(`HTTP ${r.status}: ${String(detalle).slice(0, 500)}`);
            e.status = r.status;
            throw e;
        }
        return data;
    } finally {
        clearTimeout(timer);
    }
}

function _mensajesPara(formato, sistema, mensajes) {
    return [
        { role: "system", content: sistema },
        ...mensajes.map((m) => ({
            role: m.role === "assistant" ? "assistant" : "user",
            content: String(m.content || ""),
        })),
    ];
}

async function _llamarNativo({ proveedor, modelo, sistema, mensajes, herramientas, timeoutMs }) {
    const formato = proveedor.formato;
    const modeloFinal = modelo || proveedor.modelo;
    const headers = { "Content-Type": "application/json" };

    if (formato === "openai") {
        if (proveedor.api_key) headers.Authorization = `Bearer ${proveedor.api_key}`;
        const body = {
            model: modeloFinal,
            messages: _mensajesPara(formato, sistema, mensajes),
        };
        if (herramientas.length) {
            body.tools = herramientas;
            body.tool_choice = "auto";
        }
        const data = await _fetchJSON(proveedor.url, { method: "POST", headers, body: JSON.stringify(body) }, timeoutMs);
        return { data, formato };
    }

    if (formato === "gemini") {
        const url = `${proveedor.url}?key=${encodeURIComponent(proveedor.api_key || "")}`;
        const body = {
            systemInstruction: { parts: [{ text: sistema }] },
            contents: mensajes.map((m) => ({
                role: m.role === "assistant" ? "model" : "user",
                parts: [{ text: String(m.content || "") }],
            })),
        };
        if (herramientas.length) {
            const functionDeclarations = herramientas.map((t) => ({
                name: t.function.name,
                description: t.function.description,
                parameters: t.function.parameters,
            }));
            body.tools = [{ functionDeclarations }];
        }
        const data = await _fetchJSON(url, { method: "POST", headers, body: JSON.stringify(body) }, timeoutMs);
        return { data, formato };
    }

    if (formato === "ollama") {
        const body = {
            model: modeloFinal,
            messages: _mensajesPara(formato, sistema, mensajes),
            stream: false,
        };
        if (herramientas.length) body.tools = herramientas;
        const data = await _fetchJSON(proveedor.url.replace(/\/api\/generate$/, "/api/chat"), {
            method: "POST",
            headers,
            body: JSON.stringify(body),
        }, timeoutMs);
        return { data, formato };
    }

    throw new Error(`Formato no soportado para agentes: ${formato}`);
}

async function _llamarTexto({ proveedor, modelo, sistema, mensajes, timeoutMs }) {
    const formato = proveedor.formato;
    const modeloFinal = modelo || proveedor.modelo;
    const headers = { "Content-Type": "application/json" };
    const textoUsuario = mensajes.map((m) => `${m.role}: ${m.content}`).join("\n\n");

    if (formato === "openai") {
        if (proveedor.api_key) headers.Authorization = `Bearer ${proveedor.api_key}`;
        const body = {
            model: modeloFinal,
            messages: [
                { role: "system", content: sistema },
                { role: "user", content: textoUsuario },
            ],
        };
        const data = await _fetchJSON(proveedor.url, { method: "POST", headers, body: JSON.stringify(body) }, timeoutMs);
        return { texto: _textoRespuesta(data, formato), uso: _uso(data, formato), data, formato };
    }

    if (formato === "gemini") {
        const url = `${proveedor.url}?key=${encodeURIComponent(proveedor.api_key || "")}`;
        const body = {
            systemInstruction: { parts: [{ text: sistema }] },
            contents: [{ role: "user", parts: [{ text: textoUsuario }] }],
        };
        const data = await _fetchJSON(url, { method: "POST", headers, body: JSON.stringify(body) }, timeoutMs);
        return { texto: _textoRespuesta(data, formato), uso: _uso(data, formato), data, formato };
    }

    if (formato === "ollama") {
        const body = { model: modeloFinal, prompt: textoUsuario, system: sistema, stream: false };
        const data = await _fetchJSON(proveedor.url, { method: "POST", headers, body: JSON.stringify(body) }, timeoutMs);
        return { texto: _textoRespuesta(data, formato), uso: _uso(data, formato), data, formato };
    }

    if (formato === "custom") {
        const { ejecutarProveedorCustom } = require(path.join(__dirname, "..", "..", "apps", "engine", "vexi", "lib", "custom-provider"));
        const texto = await ejecutarProveedorCustom(proveedor, textoUsuario, sistema, [], timeoutMs);
        return { texto, uso: null, data: null, formato };
    }

    throw new Error(`Formato no soportado: ${formato}`);
}

/**
 * Llama a un proveedor con tool calling nativo. Si falla, reintenta en
 * modo texto pidiendo un JSON con la herramienta.
 */
async function llamarProveedor({ proveedor, modelo, sistema, mensajes, herramientas, timeoutMs = 90000 }) {
    const herramientasTxt = JSON.stringify(herramientas, null, 2);
    const sistemaConHerramientas = `${sistema}

HERRAMIENTAS DISPONIBLES (JSON Schema):
${herramientasTxt}

Si necesitás usar una herramienta, respondé ÚNICAMENTE con este JSON:
{"herramienta":"nombre","args":{...}}
Si ya terminaste, llamá a terminar_tarea.`;

    try {
        const { data, formato } = await _llamarNativo({
            proveedor, modelo, sistema: sistemaConHerramientas, mensajes, herramientas, timeoutMs,
        });
        const toolCalls = _normalizarToolCalls(data, formato);
        const texto = _textoRespuesta(data, formato);
        return {
            texto,
            toolCalls,
            uso: _uso(data, formato),
            proveedorNombre: proveedor.nombre,
            modelo: modelo || proveedor.modelo,
            nativo: true,
        };
    } catch (e) {
        console.warn("[agentes/proveedor]", i18nServicio.t("backend.log.tool_calling", { proveedor: proveedor.nombre }), sanitizarError(e.message));
        // Errores de autenticación, cuota o modelo inexistente no se
        // arreglan reintentando en modo texto: pasar al siguiente.
        if ([401, 403, 404, 429].includes(Number(e.status))) {
            throw e;
        }
        const r = await _llamarTexto({ proveedor, modelo, sistema: sistemaConHerramientas, mensajes, timeoutMs });
        const parsed = _extraerJSON(r.texto);
        return {
            texto: r.texto,
            toolCalls: parsed ? [{ nombre: parsed.herramienta, args: parsed.args || {} }] : [],
            uso: r.uso,
            proveedorNombre: proveedor.nombre,
            modelo: modelo || proveedor.modelo,
            nativo: false,
            aviso: sanitizarError(e.message),
        };
    }
}

function obtenerCadena(db, agenteId) {
    let filas = [];
    try {
        filas = db.prepare(`
            SELECT p.*, ap.modelo AS modelo_agente, ap.orden AS orden_agente, ap.rol
            FROM agentes_proveedores ap
            JOIN proveedores_ia p ON p.id = ap.proveedor_id
            WHERE ap.agente_id = ? AND p.activo = 1
            ORDER BY ap.orden ASC, p.orden ASC
        `).all(agenteId);
    } catch { /* tabla puede no existir todavía */ }

    if (!filas.length) {
        try {
            filas = db.prepare(`
                SELECT *, NULL AS modelo_agente, orden AS orden_agente, 'respaldo' AS rol
                FROM proveedores_ia
                WHERE activo = 1
                ORDER BY orden ASC
            `).all();
        } catch { filas = []; }
    }

    // Capacidades desde la BD (sin red): los proveedores con tool calling
    // nativo van primero para no gastar turnos en el fallback por JSON.
    let capacidades = new Map();
    try {
        const { detectarTodos } = require("./capacidades");
        detectarTodos(db);
        for (const c of require("./capacidades").listar(db)) {
            capacidades.set(`${c.proveedor_id}:${c.modelo}`, c);
        }
    } catch { /* BD sin tabla de capacidades todavía */ }

    return filas.map((f) => {
        const modelo = f.modelo_agente || f.modelo;
        const cap = capacidades.get(`${f.id}:${modelo}`);
        return {
            ...f,
            modelo,
            soporta_herramientas: cap?.soporta_herramientas ?? (["openai", "gemini", "ollama"].includes(f.formato) ? 1 : 0),
            soporta_vision: cap?.soporta_vision ?? 0,
        };
    }).sort((a, b) =>
        (Number(b.soporta_herramientas) - Number(a.soporta_herramientas))
        || ((Number(a.orden_agente) || 0) - (Number(b.orden_agente) || 0))
    );
}

module.exports = { llamarProveedor, obtenerCadena, _extraerJSON, enfriar, estaEnfriado, limpiarEnfriamiento, sanitizarError };

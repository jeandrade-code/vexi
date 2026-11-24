"use strict";
/**
 * Capacidades de proveedores/modelos usadas por el agente.
 *
 * La detección base es local (sin red): se deriva del formato del
 * proveedor y se persiste en `proveedores_capacidades`. El sondeo en vivo
 * es OPT-IN (`AGENTES_SONDEO_CAPACIDADES=1`) porque consume cuota y varios
 * proveedores gratuitos devuelven 404/429; nunca se ejecuta por defecto.
 */

const FORMATOS_CON_TOOLS = new Set(["openai", "gemini", "ollama"]);
const FORMATOS_CON_VISION = new Set(["openai", "gemini"]);

function _cfg(db, clave, defecto) {
    try {
        const v = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave)?.valor;
        return v === undefined ? defecto : v;
    } catch { return defecto; }
}

function ensureTabla(db) {
    // La tabla existe en schema.sql; este guardia permite BDs antiguas.
    try { db.prepare("SELECT 1 FROM proveedores_capacidades LIMIT 1").get(); return true; }
    catch { return false; }
}

/** Registra (o actualiza) la capacidad conocida de un proveedor/modelo. */
function registrar(db, proveedorId, modelo, { herramientas = 0, vision = 0, maxTokens = null, verificado = false, soloHerramientas = false } = {}) {
    if (!ensureTabla(db)) return null;
    // El sondeo solo prueba tool-calls: sobrescribir `soporta_vision` con 0
    // borraba capacidades verificadas previamente por otro medio.
    if (soloHerramientas) {
        db.prepare(`
            INSERT INTO proveedores_capacidades
                (proveedor_id, modelo, soporta_herramientas, soporta_vision, verificado_en)
            VALUES (?, ?, ?, 0, ?)
            ON CONFLICT(proveedor_id, modelo) DO UPDATE SET
                soporta_herramientas = excluded.soporta_herramientas,
                verificado_en = COALESCE(excluded.verificado_en, proveedores_capacidades.verificado_en)
        `).run(
            Number(proveedorId), String(modelo || ""), herramientas ? 1 : 0,
            verificado ? new Date().toISOString() : null
        );
        return obtener(db, proveedorId, modelo);
    }
    db.prepare(`
        INSERT INTO proveedores_capacidades
            (proveedor_id, modelo, soporta_herramientas, soporta_vision, max_tokens, verificado_en)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(proveedor_id, modelo) DO UPDATE SET
            soporta_herramientas = excluded.soporta_herramientas,
            soporta_vision = excluded.soporta_vision,
            max_tokens = excluded.max_tokens,
            verificado_en = COALESCE(excluded.verificado_en, proveedores_capacidades.verificado_en)
    `).run(
        Number(proveedorId), String(modelo || ""), herramientas ? 1 : 0, vision ? 1 : 0,
        maxTokens === null ? null : Number(maxTokens), verificado ? new Date().toISOString() : null
    );
    return obtener(db, proveedorId, modelo);
}

function obtener(db, proveedorId, modelo) {
    if (!ensureTabla(db)) return null;
    return db.prepare(`
        SELECT proveedor_id, modelo, soporta_herramientas, soporta_vision, max_tokens, verificado_en
        FROM proveedores_capacidades WHERE proveedor_id = ? AND modelo = ?
    `).get(Number(proveedorId), String(modelo || "")) || null;
}

/** Asegura que todos los proveedores activos tengan una fila de capacidad. */
function detectarTodos(db) {
    if (!ensureTabla(db)) return [];
    let proveedores = [];
    try {
        proveedores = db.prepare("SELECT id, modelo, formato FROM proveedores_ia WHERE activo = 1").all();
    } catch { return []; }
    for (const p of proveedores) {
        const modelo = String(p.modelo || "");
        if (!obtener(db, p.id, modelo)) {
            registrar(db, p.id, modelo, {
                herramientas: FORMATOS_CON_TOOLS.has(p.formato) ? 1 : 0,
                vision: FORMATOS_CON_VISION.has(p.formato) ? 1 : 0,
            });
        }
    }
    return listar(db);
}

function listar(db) {
    if (!ensureTabla(db)) return [];
    return db.prepare(`
        SELECT pc.*, p.nombre AS proveedor_nombre
        FROM proveedores_capacidades pc
        LEFT JOIN proveedores_ia p ON p.id = pc.proveedor_id
        ORDER BY p.orden ASC, pc.proveedor_id ASC
    `).all();
}

/** INDEPENDIENTE de la cadena normal: sondeo explícito, deshabilitado por defecto. */
async function sondear(db, proveedorId, modelo, { timeoutMs = 5000 } = {}) {
    if (String(_cfg(db, "AGENTES_SONDEO_CAPACIDADES", "0")) !== "1") {
        const e = new Error("El sondeo de capacidades está desactivado (AGENTES_SONDEO_CAPACIDADES=0).");
        e.codigo = "SONDEO_DESACTIVADO";
        throw e;
    }
    const p = db.prepare("SELECT * FROM proveedores_ia WHERE id = ?").get(Number(proveedorId));
    if (!p) throw new Error("Proveedor no encontrado.");
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
        const headers = { "Content-Type": "application/json" };
        let url = String(p.url || "");
        const modeloFinal = modelo || p.modelo;
        let cuerpo = {};
        if (p.formato === "gemini") {
            url = `${url}?key=${encodeURIComponent(p.api_key || "")}`;
            cuerpo = { tools: [{ functionDeclarations: [{ name: "ping", description: "noop" }] }] };
        } else if (p.formato === "openai") {
            if (p.api_key) headers.Authorization = `Bearer ${p.api_key}`;
            cuerpo = { model: modeloFinal, tools: [{ type: "function", function: { name: "ping", description: "noop" } }], messages: [{ role: "user", content: "ping" }] };
        } else {
            cuerpo = { model: modeloFinal, tools: [{ type: "function", function: { name: "ping", description: "noop" } }], messages: [{ role: "user", content: "ping" }] };
        }
        const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(cuerpo), signal: ctrl.signal });
        const texto = await r.text();
        let datos = {};
        try { datos = JSON.parse(texto); } catch { /* texto libre */ }
        const herramientas = r.ok ? (
            !!(datos?.choices?.[0]?.message?.tool_calls?.length
                || datos?.candidates?.[0]?.content?.parts?.some?.((x) => x.functionCall)
                || datos?.message?.tool_calls?.length)
            || !/tool|function/i.test(String(datos?.error?.message || ""))
        ) : false;
        return registrar(db, p.id, modeloFinal, { herramientas, verificado: true, soloHerramientas: true });
    } finally { clearTimeout(t); }
}

module.exports = { detectarTodos, listar, obtener, registrar, sondear, FORMATOS_CON_TOOLS, FORMATOS_CON_VISION };

// ============================================================
// GUARDIA DE RED DEL MOTOR DE IA
// ------------------------------------------------------------
// Por defecto vexIA escucha en 127.0.0.1 y no necesita token.
// Si se levanta con VEXI_HOST=0.0.0.0 (o cualquier IP no loopback),
// ejecuta órdenes del sistema: exigimos un token para no dejar la
// API abierta a cualquiera que alcance el puerto.
// ============================================================
"use strict";

const crypto = require("node:crypto");

function esHostPublico(host) {
    const valor = String(host || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
    if (!valor || valor === "localhost" || valor === "127.0.0.1" || valor === "::1"
        || valor === "ip6-localhost" || valor === "ip6-loopback") {
        return false;
    }
    // 0.0.0.0 y :: no son direcciones concretas: enlazan TODAS las interfaces.
    return true;
}

function mismoToken(recibido, esperado) {
    const a = String(recibido || "");
    const b = String(esperado || "");
    if (!a || !b || a.length !== b.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
    } catch {
        return false;
    }
}

function crearGuardiaHost({ host, env = process.env, fs, path, rutaToken }) {
    if (!esHostPublico(host)) {
        return { publico: false, requiereToken: false, error: null, middleware: null };
    }

    let token = String(env.VEXI_ENGINE_TOKEN || "").trim();
    if (!token && fs && path && rutaToken) {
        try {
            token = fs.readFileSync(rutaToken, "utf8").trim();
        } catch {
            token = "";
        }
    }
    if (!token) {
        return {
            publico: true,
            requiereToken: true,
            error: `VEXI_HOST=${host} expone el motor de IA. Definí VEXI_ENGINE_TOKEN o creá ${rutaToken} antes de arrancar.`,
            middleware: null,
        };
    }

    return {
        publico: true,
        requiereToken: true,
        error: null,
        middleware(req, res, next) {
            const cabecera = String(req.get?.("authorization") || req.headers?.authorization || "");
            const bearer = /^Bearer\s+(.+)$/i.exec(cabecera)?.[1];
            const recibido = bearer || req.get?.("x-vexi-token") || req.headers?.["x-vexi-token"];
            if (!mismoToken(recibido, token)) {
                return res.status(401).json({ ok: false, error: "Token de motor inválido" });
            }
            return next();
        },
    };
}

module.exports = { esHostPublico, mismoToken, crearGuardiaHost };

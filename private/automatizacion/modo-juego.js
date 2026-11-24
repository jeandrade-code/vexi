// ============================================================
// MODO JUEGO / XBOX
// ------------------------------------------------------------
// Estado compartido entre voz, panel y rutinas. No cierra ni
// mata procesos: sólo guarda una preferencia y hace que los
// recordatorios no interrumpan con voz mientras está activo.
// ============================================================
"use strict";

const path = require("node:path");
const i18n = require(path.join(__dirname, "..", "..", "database", "i18n-backend"));

const CLAVE_ACTIVO = "MODO_XBOX_ACTIVO";
const CLAVE_DESDE = "MODO_XBOX_DESDE";

function t(clave, idioma) {
    return i18n.t(clave, {}, idioma === "en" ? "en" : "es");
}

function activo(db) {
    try {
        const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(CLAVE_ACTIVO);
        return ["1", "true", "si", "sí"].includes(String(fila?.valor ?? "").toLowerCase());
    } catch {
        return false;
    }
}

function escribir(db, valor, ahora = Date.now()) {
    const upsert = db.prepare(`
        INSERT INTO configuracion (clave, valor, tipo, categoria, descripcion)
        VALUES (?, ?, 'bool', 'general', 'Modo juego (Xbox)')
        ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor
    `);
    upsert.run(CLAVE_ACTIVO, valor ? "1" : "0");
    upsert.run(CLAVE_DESDE, valor ? String(ahora) : "");
}

function activar(db, idioma = "es", ahora = Date.now()) {
    try {
        const yaActivo = activo(db);
        if (!yaActivo) escribir(db, true, ahora);
        return {
            ok: true,
            activo: true,
            respuesta: t(yaActivo ? "voz.modo.ya_activo" : "voz.modo.activado", idioma),
        };
    } catch (error) {
        return { ok: false, error: `No se pudo activar el modo juego: ${error.message}` };
    }
}

function desactivar(db, idioma = "es") {
    try {
        const yaInactivo = !activo(db);
        if (!yaInactivo) escribir(db, false);
        return {
            ok: true,
            activo: false,
            respuesta: t(yaInactivo ? "voz.modo.ya_inactivo" : "voz.modo.desactivado", idioma),
        };
    } catch (error) {
        return { ok: false, error: `No se pudo desactivar el modo juego: ${error.message}` };
    }
}

function estado(db, idioma = "es") {
    const estaActivo = activo(db);
    return {
        ok: true,
        activo: estaActivo,
        respuesta: estaActivo
            ? t("voz.modo.activado", idioma)
            : t("voz.modo.desactivado", idioma),
    };
}

module.exports = { activo, activar, desactivar, estado, CLAVE_ACTIVO };

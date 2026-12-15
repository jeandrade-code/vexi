// ============================================================
// GUARDIA DE ÓRDENES DEL SISTEMA (sin módulo de Windows)
// ------------------------------------------------------------
// Las acciones heredadas del catálogo siguen ejecutándose por
// `exec`. Antes de hacerlo, se bloquean las órdenes destructivas
// sin aprobación explícita. Este módulo no lanza nada: sólo
// detecta riesgo, reconoce la confirmación del usuario y emite
// tokens de un solo uso para que un "sí" por voz no se convierta
// en una autoaprobación del modelo.
// ============================================================
"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const i18n = require(path.join(__dirname, "..", "..", "database", "i18n-backend"));

const PELIGROSOS = /(^|[\s&|;()\[\]{}])(shutdown\s+\/[srt]\b|taskkill\b|format\b|del\s|erase\b|rmdir\b|rd\s|reg\s+delete\b|stop-computer\b|restart-computer\b|remove-item\b)/i;
const CONFIRMACIONES = new Map();
const CONFIRMACION_TTL_MS = 3 * 60 * 1000;

function t(clave, idioma) {
    return i18n.t(clave, {}, idioma === "en" ? "en" : "es");
}

function comandoPeligroso(comando) {
    return PELIGROSOS.test(String(comando || ""));
}

/**
 * Valida la forma mínima de un comando heredado antes de pasarlo a `exec`.
 * El catálogo necesita `start`, rutas `.bat` y secuencias `&` de taskkill,
 * así que no se prohíbe el shell; sí se rechazan saltos de línea, NUL y
 * expansiones que permitirían inyectar una orden distinta a la guardada.
 */
function validarComandoLegacy(comando) {
    const texto = String(comando || "");
    if (!texto.trim()) return "La acción no tiene ningún comando configurado.";
    if (texto.length > 500) return "El comando es demasiado largo.";
    if (/[\r\n\0]/.test(texto)) return "El comando contiene caracteres de control.";
    if (/`|\$\(/.test(texto)) return "El comando contiene una expansión no permitida.";
    return null;
}

function verificarLegacy(comando, confirmado, idioma = "es") {
    if (!comandoPeligroso(comando)) return null;
    if (confirmado === true) return null;
    return t("seguridad.confirmar", idioma);
}

function esConfirmacion(texto) {
    return /^(?:s[ií]|si|yes|confirmo|confirmar|adelante|ok|vale|do it|confirmed)(?:[\s,]+(?:hazlo|hacelo|adelante|por favor|please|now))?[.!]?$/i
        .test(String(texto || "").trim());
}

function esCancelacion(texto) {
    return /^(?:no|nada|cancelar|cancela|olvidalo|olv[ií]dalo|deja(?:l[áa])?|mejor no|no lo hagas|cancel|nevermind|forget it)[.!]?$/i
        .test(String(texto || "").trim());
}

function limpiarConfirmaciones(ahora = Date.now()) {
    for (const [token, entrada] of CONFIRMACIONES) {
        if (entrada.expira <= ahora) CONFIRMACIONES.delete(token);
    }
}

/** Invalida un token cuando la UI cancela, expira o reemplaza la petición. */
function invalidarConfirmacion(token) {
    if (!token) return false;
    return CONFIRMACIONES.delete(String(token));
}

function registrarConfirmacion({ accion, comando, ahora = Date.now(), ttlMs = CONFIRMACION_TTL_MS }) {
    limpiarConfirmaciones(ahora);
    const token = typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${ahora}-${Math.random().toString(36).slice(2)}`;
    CONFIRMACIONES.set(token, {
        accion: String(accion || ""),
        comando: String(comando || ""),
        expira: ahora + ttlMs,
    });
    return token;
}

function validarConfirmacion(token, { accion, comando, ahora = Date.now() } = {}) {
    if (!token) return false;
    const entrada = CONFIRMACIONES.get(String(token));
    if (!entrada) return false;
    // Sólo se gasta si coincide con la misma orden: un token para "apagar_pc"
    // no habilita "cerrar_word".
    if (entrada.expira <= ahora
        || (accion && entrada.accion !== String(accion))
        || (comando && entrada.comando !== String(comando))) {
        CONFIRMACIONES.delete(String(token));
        return false;
    }
    CONFIRMACIONES.delete(String(token));
    return true;
}

function _sanitizarProveedor(proveedor) {
    if (!proveedor || typeof proveedor !== "object" || Array.isArray(proveedor)) {
        return proveedor;
    }
    const copia = { ...proveedor };
    delete copia.api_key;
    delete copia.apiKey;
    delete copia.token;
    copia.tiene_api_key = Boolean(proveedor.api_key || proveedor.apiKey);
    return copia;
}

/** Los plugins reciben metadatos de proveedores, nunca sus credenciales. */
function sanitizarProveedoresParaPlugin(proveedores) {
    if (Array.isArray(proveedores)) return proveedores.map(_sanitizarProveedor);
    return _sanitizarProveedor(proveedores);
}

module.exports = {
    comandoPeligroso,
    validarComandoLegacy,
    verificarLegacy,
    esConfirmacion,
    esCancelacion,
    registrarConfirmacion,
    validarConfirmacion,
    invalidarConfirmacion,
    limpiarConfirmaciones,
    sanitizarProveedoresParaPlugin,
};

// ============================================================
// Modos del "Chat con IA" compartidos por el servicio de agentes.
//
// requiere_aprobacion_nivel es un UMBRAL: toda herramienta con
// nivel >= umbral pide aprobación (0 = nunca, los niveles 3 siempre
// la piden). Por eso "preguntar" usa 1: así las escrituras (nivel 1)
// se confirman antes de ejecutarse. Usar 2 aquí permitía escribir sin
// preguntar, rompiendo la semántica del modo.
// ============================================================
"use strict";

const MODOS = Object.freeze(["solo_lectura", "preguntar", "auto"]);

function normalizarModo(recibido, defecto = "preguntar") {
    if (typeof recibido === "string" && MODOS.includes(recibido.toLowerCase())) {
        return recibido.toLowerCase();
    }
    // Valores heredados de la versión booleana del ajuste.
    if (recibido === 1 || recibido === true || recibido === "1" || recibido === "escritura") return "auto";
    if (recibido === 0 || recibido === false || recibido === "0") return "preguntar";
    return MODOS.includes(defecto) ? defecto : "preguntar";
}

function configuracionModo(modo) {
    const normalizado = normalizarModo(modo);
    return {
        modo: normalizado,
        modoEjecucion: normalizado === "solo_lectura" ? "solo_lectura" : "escritura",
        // En solo_lectura no se ejecutan herramientas de nivel >= 1, así que
        // el umbral alto es sólo una defensa en profundidad.
        nivelAprobacion: normalizado === "auto" ? 2 : normalizado === "solo_lectura" ? 3 : 1,
    };
}

// Acepta los vocablos usados por ambas UIs y por el historial.
function normalizarDecision(valor) {
    if (valor === true || ["aprobada", "permitir", "permitida", "aceptar", "aceptada", "si", "sí"].includes(String(valor).toLowerCase())) return "aprobada";
    if (valor === false || ["rechazada", "rechazar", "denegar", "denegada", "no"].includes(String(valor).toLowerCase())) return "rechazada";
    return null;
}

module.exports = { MODOS, normalizarModo, configuracionModo, normalizarDecision };

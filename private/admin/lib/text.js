/**
 * Utilidades de texto usadas por el TTS de Piper.
 */

function limpiarTextoParaVoz(texto) {
    if (!texto) return "";
    return texto
        // 1. Quitar bloques de código, enlaces y formato Markdown
        .replace(/```[\s\S]*?```/g, "")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")

        // 2. ELIMINAR TOTALMENTE los signos de exclamación (¡ y !)
        .replace(/[¡!]/g, "")

        // 3. El signo de apertura no es una pausa; el de cierre sí.
        .replace(/¿/g, "")
        .replace(/\?/g, ".")

        // 4. Eliminar cualquier símbolo especial de Markdown o teclado (*, _, #, ~, @, $, %, etc.)
        .replace(/[*_~#><|\\/@$%&=+^"{}:;()_]/g, " ")

        // 5. Filtrar cualquier carácter raro conservando letras en español, números y comas/puntos
        .replace(/[^\w\s\dÁÉÍÓÚáéíóúÑñ,.']/g, " ")

        // 6. Normalizar puntos repetidos, comas y saltos de línea
        .replace(/[\r\n]+/g, ". ")
        .replace(/\.{2,}/g, ".")
        .replace(/\,{2,}/g, ",")
        .replace(/\s+([.,])/g, "$1")
        .replace(/\.([^\s\d])/g, ". $1")
        .replace(/\s+/g, " ")
        .trim();
}

function slugify(texto) {
    return texto
        .toString()
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
}

module.exports = { limpiarTextoParaVoz, slugify };

/**
 * Servicio de prompts del sistema de agentes.
 *
 * Todos los textos que el modelo recibe viven en la tabla `prompts` (editables
 * desde el panel). Los defaults de `database/prompts/` se usan SOLO como red
 * de seguridad si la BD aún no tiene la fila (instalaciones antiguas).
 */
const path = require("node:path");

function crearServicioPrompts(db, rutas) {
    const motor = require(path.join(rutas.DB_DIR, "prompts", "motor"));

    function idiomaActivo() {
        try {
            const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
            return fila?.valor === "en" ? "en" : "es";
        } catch {
            return "es";
        }
    }

    function obtener(nombre, idioma = idiomaActivo()) {
        try {
            let fila = db.prepare(
                "SELECT contenido FROM prompts WHERE nombre = ? AND idioma = ?"
            ).get(nombre, idioma);
            if (!fila) {
                fila = db.prepare(
                    "SELECT contenido FROM prompts WHERE nombre = ? AND idioma = 'es'"
                ).get(nombre);
            }
            if (fila?.contenido?.trim()) return fila.contenido;
        } catch { /* tabla aún no existe */ }
        return motor.getDefault(nombre, idioma) || motor.getDefault(nombre, "es") || "";
    }

    /** Reemplaza {marcador} por valores, sin tocar los desconocidos. */
    function aplicar(texto, valores = {}) {
        return String(texto || "").replace(/\{(\w+)\}/g, (todo, clave) =>
            Object.prototype.hasOwnProperty.call(valores, clave) ? String(valores[clave]) : todo
        );
    }

    function obtenerAplicado(nombre, valores = {}, idioma) {
        return aplicar(obtener(nombre, idioma), valores);
    }

    return { idiomaActivo, obtener, aplicar, obtenerAplicado };
}

module.exports = { crearServicioPrompts };

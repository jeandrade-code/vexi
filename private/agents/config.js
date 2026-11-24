/**
 * Lectura de configuración del sistema de agentes desde la tabla
 * `configuracion`, con valores por defecto seguros.
 */
function obtener(db, clave, defecto) {
    try {
        const fila = db.prepare("SELECT valor, tipo FROM configuracion WHERE clave = ?").get(clave);
        if (!fila) return defecto;
        if (fila.tipo === "int") return Number(fila.valor);
        if (fila.tipo === "float") return Number(fila.valor);
        if (fila.tipo === "bool") return fila.valor === "1" || fila.valor === "true";
        return fila.valor;
    } catch {
        return defecto;
    }
}

function entero(db, clave, defecto) {
    const n = Number(obtener(db, clave, defecto));
    return Number.isFinite(n) ? n : defecto;
}

function texto(db, clave, defecto) {
    const v = obtener(db, clave, defecto);
    return v == null ? defecto : String(v);
}

module.exports = { obtener, entero, texto };

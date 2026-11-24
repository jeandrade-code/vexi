/**
 * Herramientas de Git para el sistema de agentes.
 *
 * Handlers finos (nivel 0/1/3) que delegan en el módulo Git del sistema
 * de agentes (`../git.js`). Ese módulo ya:
 *  - valida las revisiones con regex estricta (rechaza `--output`,
 *    `--no-index`, `..` mal formado, flags, espacios, etc.),
 *  - usa `--end-of-options` para que el modelo no pueda colar flags,
 *  - corre git sin shell y con timeout.
 *
 * Los handlers devuelven texto para el modelo y lanzan error si el
 * comando falla, para que el bucle registre el paso como `ok = 0`.
 */
const git = require("../git");

// Nombre de rama válido: sin flags, sin espacios, sin "..".
const RE_RAMA = /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,120}$/;

function _fmt(r, tope = 20000) {
    const salida = String(r.stdout || "");
    const cortada = salida.length > tope
        ? `${salida.slice(0, tope)}\n[...${salida.length - tope} caracteres omitidos]`
        : salida;
    return [
        cortada ? `stdout:\n${cortada}` : "",
        r.stderr ? `stderr:\n${String(r.stderr).slice(0, 4000)}` : "",
        r.error ? `error: ${r.error}` : "",
    ].filter(Boolean).join("\n") || "(sin salida)";
}

function _asegurar(r, que) {
    if (!r) throw new Error(`git ${que}: sin resultado.`);
    if (r.error) throw new Error(`git ${que}: ${r.error}`);
    if (!r.ok) throw new Error(`git ${que} falló (código ${r.codigo}).\n${_fmt(r)}`);
    return _fmt(r);
}

/** Nivel 0 — estado del repositorio. */
function estado(ctx) {
    return _asegurar(git.estado(ctx.rutaTrabajo), "status");
}

/** Nivel 0 — diff contra una base validada (HEAD por defecto). */
function diff(ctx, args) {
    const base = args && args.base != null ? String(args.base) : "HEAD";
    return _asegurar(git.diff(ctx.rutaTrabajo, base), `diff ${base}`);
}

/** Nivel 1 — crea una rama de trabajo. */
function crearRama(ctx, args) {
    const nombre = String((args && args.nombre) || "").trim();
    if (!RE_RAMA.test(nombre)) {
        throw new Error(`Nombre de rama inválido: "${nombre.slice(0, 60)}".`);
    }
    return _asegurar(git.crearRama(ctx.rutaTrabajo, nombre), `checkout -b ${nombre}`);
}

/** Nivel 1 — agrega todo y hace commit. */
function commit(ctx, args) {
    const mensaje = String((args && args.mensaje) || "").trim();
    if (!mensaje) throw new Error("Falta 'mensaje'.");
    if (mensaje.length > 2000) throw new Error("Mensaje de commit demasiado largo (máx. 2000).");
    return _asegurar(git.commit(ctx.rutaTrabajo, mensaje), "commit");
}

/** Nivel 3 — fusiona una rama de la tarea en la base (requiere aprobación). */
function merge(ctx, args) {
    const rama = String((args && args.rama) || "").trim();
    if (!rama) throw new Error("Falta 'rama'.");
    const base = String((args && args.base) || "").trim() || git.ramaBase(ctx.rutaTrabajo);
    return _asegurar(git.fusionar(ctx.rutaTrabajo, rama, base), `merge ${rama} -> ${base}`);
}

module.exports = {
    estado,
    diff,
    crearRama,
    commit,
    merge,
    // Alias de compatibilidad con la versión anterior del módulo.
    gitStatus: estado,
    gitDiffSeguro: diff,
};

/**
 * Ejecutor de herramientas.
 *
 * Es el único punto que decide si una petición del modelo se ejecuta.
 * Nunca confía en el modelo: valida herramienta, nivel, modo del agente
 * y aprobación humana.
 */
const herramientas = require("./herramientas");

const HERRAMIENTAS_CONTROL = ["anotar", "terminar_tarea", "pedir_aprobacion"];

// `delegar_tarea` no se otorga por defecto en ningún modo: las
// subagentes se crean desde el panel de Equipo con el techo de permiso
// del padre, nunca como herramienta automática del modelo.
const HERRAMIENTAS_SIN_DEFAULT = ["delegar_tarea"];

function nivelDe(nombre) {
    return herramientas.get(nombre)?.nivel ?? null;
}

function permitidasPorDefecto(modo) {
    const max = modo === "escritura" ? 1 : 0;
    return herramientas.listarNombres().filter((n) => {
        const h = herramientas.get(n);
        return (
            h &&
            (h.nivel <= max || HERRAMIENTAS_CONTROL.includes(n)) &&
            !HERRAMIENTAS_SIN_DEFAULT.includes(n)
        );
    });
}

function cargarPermitidas(db, agente) {
    let nombres = [];
    try {
        nombres = db.prepare(
            "SELECT herramienta FROM agentes_herramientas WHERE agente_id = ?"
        ).all(agente.id).map((r) => r.herramienta);
    } catch { /* tabla aún no existe */ }

    if (!nombres.length) nombres = permitidasPorDefecto(agente.modo);

    // Filtro de seguridad adicional: un agente de solo lectura no puede
    // tener herramientas de escritura/ejecución aunque la BD lo diga.
    return nombres.filter((n) => {
        const h = herramientas.get(n);
        if (!h) return false;
        if (agente.modo === "solo_lectura" && h.nivel > 0) return false;
        return true;
    });
}

function cargarComandos(db, agente) {
    const filas = [];
    try {
        filas.push(...db.prepare(
            "SELECT * FROM agentes_comandos_permitidos WHERE agente_id IS NULL AND activo = 1"
        ).all());
        filas.push(...db.prepare(
            "SELECT * FROM agentes_comandos_permitidos WHERE agente_id = ? AND activo = 1"
        ).all(agente.id));
    } catch { /* tabla aún no existe */ }

    // Si el agente no tiene comandos propios, se usan los globales.
    if (!filas.length) {
        const comandos = require("./comandos");
        return comandos.PERMITIDOS_POR_DEFECTO;
    }
    return filas;
}

function requiereAprobacion(agente, nombre, nivel) {
    if (nivel === null) return true;
    if (nivel >= 3) return true;
    const desde = Number(agente.requiere_aprobacion_nivel) || 0;
    return desde > 0 && nivel >= desde;
}

/**
 * Ejecuta una herramienta.
 *
 * ctx: {
 *   db, agente, tarea, workspace, rutaTrabajo,
 *   maxBytesLectura, maxResultadoChars, timeoutComandoMs,
 *   pedirAprobacion(accion, detalle) -> Promise<boolean>,
 *   ...
 * }
 */
async function ejecutar({ ctx, nombre, args }) {
    const herramienta = herramientas.get(nombre);
    if (!herramienta) {
        throw new Error(`Herramienta desconocida: ${nombre}`);
    }

    const permitidas = ctx.herramientasPermitidas || cargarPermitidas(ctx.db, ctx.agente);
    if (!permitidas.includes(nombre)) {
        throw new Error(`El agente no tiene permiso para usar '${nombre}'.`);
    }

    if (ctx.agente.modo === "solo_lectura" && herramienta.nivel > 0) {
        throw new Error(`El agente está en modo solo lectura y '${nombre}' escribe.`);
    }

    if (requiereAprobacion(ctx.agente, nombre, herramienta.nivel)) {
        if (typeof ctx.pedirAprobacion !== "function") {
            throw new Error(`'${nombre}' requiere aprobación, pero no hay canal de aprobación.`);
        }
        const detalle = JSON.stringify(args ?? {});
        const aprobado = await ctx.pedirAprobacion(nombre, detalle);
        if (!aprobado) {
            throw new Error(`El usuario rechazó '${nombre}'.`);
        }
    }

    const argumentos = args && typeof args === "object" && !Array.isArray(args) ? args : {};
    const resultado = await herramienta.ejecutar(ctx, argumentos);
    const texto = typeof resultado === "string" ? resultado : JSON.stringify(resultado, null, 2);
    const max = ctx.maxResultadoChars || 12000;
    return texto.length > max
        ? `${texto.slice(0, max)}\n\n[Resultado truncado: ${texto.length - max} caracteres omitidos]`
        : texto;
}

module.exports = {
    ejecutar,
    cargarPermitidas,
    cargarComandos,
    permitidasPorDefecto,
    nivelDe,
    requiereAprobacion,
    HERRAMIENTAS_CONTROL,
};

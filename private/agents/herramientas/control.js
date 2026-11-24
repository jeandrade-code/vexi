async function pedirAprobacion(ctx, args) {
    const accion = String(args.accion || "").trim();
    const detalle = args.detalle ? String(args.detalle) : "";
    if (!accion) throw new Error("Falta 'accion'.");
    if (!ctx.pedirAprobacion) throw new Error("Las aprobaciones no están disponibles.");
    const ok = await ctx.pedirAprobacion(accion, detalle);
    return ok ? "Aprobado por el usuario." : "Rechazado por el usuario.";
}

function anotar(ctx, args) {
    const nota = String(args.nota || "").trim();
    if (!nota) throw new Error("Falta 'nota'.");
    ctx.notas = ctx.notas || [];
    ctx.notas.push(nota);
    return "Nota guardada.";
}

function terminarTarea(ctx, args) {
    const resumen = String(args.resumen || "").trim();
    if (!resumen) throw new Error("Falta 'resumen'.");
    ctx.terminado = true;
    ctx.resumenFinal = resumen;
    return "Tarea marcada como terminada.";
}

module.exports = { pedirAprobacion, anotar, terminarTarea };

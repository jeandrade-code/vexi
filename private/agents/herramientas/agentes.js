async function preguntarAgente(ctx, args) {
    const destino = String(args.agente || "").trim();
    const pregunta = String(args.pregunta || "").trim();
    if (!destino || !pregunta) throw new Error("Faltan 'agente' y 'pregunta'.");
    if (!ctx.preguntarAgente) throw new Error("La colaboración entre agentes no está disponible.");
    const respuesta = await ctx.preguntarAgente(destino, pregunta);
    return respuesta;
}

async function delegarTarea(ctx, args) {
    const destino = String(args.agente || "").trim();
    const objetivo = String(args.objetivo || "").trim();
    if (!destino || !objetivo) throw new Error("Faltan 'agente' y 'objetivo'.");
    if (!ctx.delegarTarea) throw new Error("La delegación entre agentes no está disponible.");
    return await ctx.delegarTarea(destino, objetivo);
}

module.exports = { preguntarAgente, delegarTarea };

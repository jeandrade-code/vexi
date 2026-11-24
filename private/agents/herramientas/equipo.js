/**
 * Herramientas de equipo: crear subagentes, proponer tareas, decidir propuestas.
 * El ejecutor es el único que las expone según el nivel del agente.
 */
function servicio(ctx) {
    const eq = ctx?.equipo;
    if (!eq) throw new Error("La gestión de equipo no está disponible en esta tarea.");
    return eq;
}

function crearSubagente(ctx, args) {
    return servicio(ctx).crearSubagente(ctx, args);
}

function proponerTarea(ctx, args) {
    return servicio(ctx).proponerTarea(ctx, args);
}

function listarPropuestas(ctx, args) {
    return servicio(ctx).listarPropuestas(ctx?.tarea?.chat_id || ctx?.agente?.chat_id || null);
}

function decidirPropuesta(ctx, args) {
    const id = Number(args?.id || args?.propuesta_id);
    if (!id) throw new Error("Falta el id de la propuesta.");
    // Un subagente solo puede decidir sobre propuestas de las que es dueño.
    const p = ctx?.db?.prepare("SELECT * FROM agentes_propuestas WHERE id = ?").get(id);
    if (!p) throw new Error("Propuesta no encontrada.");
    // Las propuestas sin dueño son del agente principal: las decide el
    // usuario desde el panel, nunca un subagente.
    if (p.agente_dueno_id == null) {
        if (ctx?.agente?.padre_agente_id != null || !ctx?.agente?.id) {
            throw new Error("Esta propuesta solo puede decidirla el dueño o el usuario.");
        }
    } else if (Number(p.agente_dueno_id) !== Number(ctx?.agente?.id)) {
        throw new Error("No sos el dueño de esta propuesta: no podés decidir sobre ella.");
    }
    return servicio(ctx).decidirPropuesta(id, {
        aceptar: args.aceptar,
        motivo: args.motivo || "",
        decididoPor: `agente:${ctx?.agente?.id}`,
    });
}

function actualizarPlan(ctx, args) {
    const pasos = Array.isArray(args?.pasos) ? args.pasos.slice(0, 20) : [];
    if (!pasos.length) throw new Error("El plan debe tener al menos un paso.");
    const items = pasos.map((p, i) => {
        const item = p && typeof p === "object" ? p : {};
        return {
            numero: i + 1,
            texto: String(typeof p === "string" ? p : (item.texto || item.descripcion || "")).slice(0, 300),
            estado: ["pendiente", "en_curso", "hecho"].includes(item.estado) ? item.estado : "pendiente",
        };
    }).filter((p) => p.texto);
    ctx?.registro?.publicar?.("agente_plan", {
        tareaId: ctx?.tarea?.id,
        items,
        resumen: `Plan actualizado (${items.length} pasos)`,
    });
    return `Plan actualizado: ${items.map((p) => `${p.numero}. ${p.texto}`).join(" | ")}`;
}

module.exports = { crearSubagente, proponerTarea, listarPropuestas, decidirPropuesta, actualizarPlan };

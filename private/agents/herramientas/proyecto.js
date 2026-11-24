const { mapaProyecto, leerAgentsMd } = require("../contexto");

function mapa(ctx) {
    const mapa = mapaProyecto(ctx.rutaTrabajo);
    const agents = leerAgentsMd(ctx.rutaTrabajo);
    const partes = [];
    if (agents) partes.push("=== AGENTS.md ===\n" + agents);
    partes.push("=== MAPA DEL PROYECTO ===\n" + (mapa || "(vacío)"));
    return partes.join("\n\n");
}

module.exports = { mapa };

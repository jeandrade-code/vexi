/**
 * Contexto del proyecto para el agente:
 *  - AGENTS.md del workspace (si existe)
 *  - mapa de proyecto resumido
 *  - resumen del historial cuando crece
 */
const fs = require("node:fs");
const path = require("node:path");

const IGNORAR = new Set([
    ".git", "node_modules", "vendor", "dist", "build", ".next", ".nuxt",
    "target", "__pycache__", ".venv", "venv", ".idea", ".vscode",
]);

function leerAgentsMd(workspace) {
    const archivo = path.join(workspace, "AGENTS.md");
    try {
        if (fs.existsSync(archivo)) {
            return fs.readFileSync(archivo, "utf8").slice(0, 20000);
        }
    } catch { /* ignore */ }
    return "";
}

function mapaProyecto(workspace, { maxArchivos = 300, maxProfundidad = 3 } = {}) {
    const lineas = [];
    let contador = 0;

    function recorrer(dir, profundidad) {
        if (profundidad > maxProfundidad || contador >= maxArchivos) return;
        let entradas;
        try {
            entradas = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
            return;
        }
        entradas.sort((a, b) => a.name.localeCompare(b.name));
        for (const e of entradas) {
            if (contador >= maxArchivos) break;
            if (IGNORAR.has(e.name)) continue;
            const rel = path.relative(workspace, path.join(dir, e.name)).split(path.sep).join("/");
            if (e.isDirectory()) {
                lineas.push(`${"  ".repeat(profundidad)}${e.name}/`);
                recorrer(path.join(dir, e.name), profundidad + 1);
            } else {
                lineas.push(`${"  ".repeat(profundidad)}${e.name}`);
                contador++;
            }
        }
    }

    recorrer(workspace, 0);
    return lineas.join("\n");
}

function resumirHistorial(mensajes, maxChars = 12000) {
    if (!Array.isArray(mensajes)) return [];
    let total = mensajes.reduce((n, m) => n + String(m.content || "").length, 0);
    if (total <= maxChars) return mensajes;

    // Conservar el primer mensaje (objetivo) y los últimos N, resumiendo el medio.
    const inicio = mensajes.slice(0, 1);
    const resto = mensajes.slice(1);
    const conservar = [];
    let usado = inicio[0]?.content?.length || 0;
    for (let i = resto.length - 1; i >= 0; i--) {
        const largo = String(resto[i].content || "").length;
        if (usado + largo > maxChars) break;
        conservar.unshift(resto[i]);
        usado += largo;
    }
    const omitidos = resto.length - conservar.length;
    return [
        ...inicio,
        { role: "system", content: `[Historial resumido: ${omitidos} mensajes intermedios omitidos por límite de contexto.]` },
        ...conservar,
    ];
}

module.exports = { leerAgentsMd, mapaProyecto, resumirHistorial };

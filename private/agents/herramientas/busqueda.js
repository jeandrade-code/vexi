const fs = require("node:fs");
const path = require("node:path");
const jaula = require("../jaula");
const secretos = require("../secretos");
const regexSegura = require("../regex-segura");

const IGNORAR = new Set([".git", "node_modules", "vendor", "dist", "build", "target", "__pycache__", ".venv", "venv", ".vexi-worktrees"]);
const MAX_BYTES_BUSQUEDA = 2 * 1024 * 1024; // 2 MB por archivo

function _recorrer(raiz, fn, limite = 5000) {
    let n = 0;
    function walk(dir) {
        if (n >= limite) return;
        let entradas;
        try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entradas) {
            if (n >= limite) return;
            if (IGNORAR.has(e.name)) continue;
            // Symlinks y junctions NO se siguen: son la vía clásica de
            // escape de la jaula (link dentro → target fuera).
            if (e.isSymbolicLink()) continue;
            const abs = path.join(dir, e.name);
            if (e.isDirectory()) walk(abs);
            else {
                n++;
                fn(abs);
            }
        }
    }
    walk(raiz);
}

/**
 * Búsqueda de texto en el workspace.
 * - Los patrones del modelo se evalúan en un worker con timeout
 *   (protección contra ReDoS).
 * - Los symlinks no se siguen.
 * - Los archivos con secretos (.env, *.pem, auth.json...) se saltan
 *   salvo que el agente tenga permite_datos_sensibles=1.
 */
async function buscarTexto(ctx, args) {
    const patron = String(args.patron || "");
    if (!patron) throw new Error("Falta 'patron'.");

    const base = jaula.resolver(ctx.rutaTrabajo, args.ruta || ".");
    const max = Math.min(Number(args.max_resultados) || 50, 200);
    const timeoutMs = Math.max(500, Number(ctx.timeoutRegexMs) || 3000);
    const flags = args.case_sensitive ? "g" : "gi";

    // Pre-chequeo de sintaxis para dar un error claro sin arrancar worker.
    try { new RegExp(patron, flags); } catch (e) {
        throw new Error("Regex inválida: " + e.message);
    }

    const permiteSensibles = !!ctx.agente?.permite_datos_sensibles;
    const items = [];

    _recorrer(base, (abs) => {
        if (items.length >= 800) return;
        const rel = path.relative(base, abs).split(path.sep).join("/");
        if (secretos.esNombreSensible(rel) && !permiteSensibles) return;
        let texto;
        try {
            const stat = fs.statSync(abs);
            if (!stat.isFile() || stat.size > MAX_BYTES_BUSQUEDA) return;
            const buf = fs.readFileSync(abs);
            if (buf.includes(0)) return;
            texto = buf.toString("utf8");
        } catch { return; }
        // Contenido con claves privadas embebidas tampoco se escanea
        // (y así nunca se manda al modelo).
        if (!permiteSensibles && secretos.contenidoTieneSecreto(texto.slice(0, 4096))) return;
        items.push({ ruta: rel, lineas: texto.split(/\r?\n/), maxPorArchivo: max });
    });

    const { resultados } = await regexSegura.buscarConRegex(items, patron, flags, timeoutMs);
    const recortados = resultados.slice(0, max);

    return recortados.length
        ? JSON.stringify(recortados, null, 2)
        : "Sin resultados.";
}

function buscarArchivo(ctx, args) {
    const patron = String(args.patron || "");
    if (!patron) throw new Error("Falta 'patron'.");
    const base = jaula.resolver(ctx.rutaTrabajo, args.ruta || ".");
    const max = Math.min(Number(args.max_resultados) || 100, 500);
    const encontrados = [];
    let regex;
    try { regex = new RegExp(patron, "i"); }
    catch { regex = new RegExp(patron.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"); }

    _recorrer(base, (abs) => {
        if (encontrados.length >= max) return;
        const rel = path.relative(base, abs).split(path.sep).join("/");
        if (regex.test(rel)) encontrados.push(rel);
    });

    return encontrados.length ? encontrados.join("\n") : "Sin resultados.";
}

module.exports = { buscarTexto, buscarArchivo };

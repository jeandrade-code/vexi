/**
 * Auditoría del sistema de agentes.
 */
const fs = require("node:fs");
const path = require("node:path");

function crearRegistro({ db, rutas }) {
    const logDir = path.join(rutas.AGENTS_DATA_DIR, "logs");
    try { fs.mkdirSync(logDir, { recursive: true }); } catch {}

    // Bus en memoria para eventos enriquecidos (plan, subagentes, propuestas,
    // cambios). El stream SSE del chat se suscribe aquí; el archivo de log
    // sigue recibiendo el mismo contenido legible de siempre.
    const suscriptores = new Set();

    function publicar(tipo, datos = {}) {
        const evento = { type: tipo, ...datos, ts: Date.now() };
        for (const fn of [...suscriptores]) {
            try { fn(evento); } catch { /* un suscriptor roto no detiene la tarea */ }
        }
        return evento;
    }

    function suscribir(fn) {
        suscriptores.add(fn);
        return () => suscriptores.delete(fn);
    }

    function _logArchivo(linea) {
        try {
            const archivo = path.join(logDir, `agentes-${new Date().toISOString().slice(0, 10)}.log`);
            fs.appendFileSync(archivo, `[${new Date().toISOString()}] ${linea}\n`, "utf8");
        } catch {
            /* si falla el log a disco, no romper la tarea */
        }
    }

    function paso({ tareaId, numero, proveedor, modelo, tokensEntrada, tokensSalida, duracionMs, respuesta, herramienta, args, resultado, ok, error }) {
        try {
            const r = db.prepare(`
                INSERT INTO agentes_pasos
                    (tarea_id, numero, proveedor_usado, modelo, tokens_entrada,
                     tokens_salida, duracion_ms, respuesta_modelo, herramienta,
                     args, resultado, ok, error)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                tareaId,
                numero,
                proveedor || null,
                modelo || null,
                tokensEntrada ?? null,
                tokensSalida ?? null,
                duracionMs ?? null,
                respuesta ?? null,
                herramienta ?? null,
                args ? JSON.stringify(args) : null,
                resultado ?? null,
                ok == null ? null : (ok ? 1 : 0),
                error ?? null
            );
            return Number(r.lastInsertRowid);
        } catch (e) {
            _logArchivo(`ERROR registro paso: ${e.message}`);
            return null;
        }
    }

    function evento(tareaId, texto) {
        _logArchivo(`tarea=${tareaId} ${texto}`);
        publicar("agente_estado", { tareaId, estado: texto });
    }

    return { paso, evento, publicar, suscribir };
}

module.exports = { crearRegistro };

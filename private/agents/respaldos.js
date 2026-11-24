/**
 * Respaldo y "deshacer" de cambios de los agentes (reemplazo de Git).
 *
 * Antes de cada escritura se guarda una copia EXACTA de los bytes previos en
 * data/agentes/respaldos/<workspace>/<tarea>/, fuera de la jaula del agente.
 * La fila en agentes_cambios es la fuente de verdad para la UI.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const jaula = require("./jaula");
const config = require("./config");

function crearServicioRespaldos(db, rutas, registro) {
    const BASE = rutas.AGENTS_RESPALDOS_DIR;
    let secuencia = 0;

    function _cfgInt(clave, defecto) {
        return config.entero(db, clave, defecto);
    }

    function _hora(ms = Date.now()) {
        return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
    }

    function _hash(contenido) {
        return crypto.createHash("sha256").update(contenido || Buffer.alloc(0)).digest("hex");
    }

    /** Raíz efectiva de la tarea: worktree si existe, workspace si no. */
    function _raizDe(cambio, ws) {
        try {
            const tarea = db.prepare("SELECT ruta_trabajo FROM agentes_tareas WHERE id = ?").get(cambio.tarea_id);
            const portable = tarea?.ruta_trabajo && rutas.resolverRutaPortable
                ? rutas.resolverRutaPortable(tarea.ruta_trabajo)
                : tarea?.ruta_trabajo;
            if (portable && fs.existsSync(portable)) return portable;
        } catch { /* tabla puede no existir */ }
        return ws.ruta_absoluta;
    }

    /** Ruta relativa estable: usa la entrada del modelo, NO el realpath. */
    function _relDe(ctx, ruta) {
        const entrada = String(ruta || "");
        if (path.isAbsolute(entrada)) {
            return path.relative(ctx.rutaTrabajo, path.resolve(entrada)).split(path.sep).join("/");
        }
        return entrada.replace(/\\/g, "/").replace(/^\.\/+/, "") || "archivo";
    }

    function _slug(texto) {
        return String(texto || "archivo")
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "archivo";
    }

    function _rutaAbs(ctx, rutaRel) {
        return jaula.resolver(ctx.rutaTrabajo, rutaRel);
    }

    /** Guarda el estado previo. Devuelve el id del cambio o null si está desactivado. */
    function registrar(ctx, { ruta, accion, metadatos = {}, bytesAntes = undefined }) {
        if (!_cfgInt("AGENTES_CHECKPOINTS", 1)) return null;
        const tarea = ctx?.tarea;
        const ws = ctx?.workspace;
        if (!tarea?.id || !ws?.id || !ctx?.rutaTrabajo) return null;

        const absoluta = _rutaAbs(ctx, ruta);
        let antes = bytesAntes;
        if (antes === undefined) {
            antes = fs.existsSync(absoluta) && fs.statSync(absoluta).isFile()
                ? fs.readFileSync(absoluta)
                : null;
        }

        const carpeta = path.join(BASE, String(ws.id), String(tarea.id));
        fs.mkdirSync(carpeta, { recursive: true });
        secuencia++;
        const nombre = `${Date.now()}-${String(secuencia).padStart(4, "0")}-${_slug(ruta)}.bak`;
        const rutaRespaldo = path.join(carpeta, nombre);

        // Un archivo vacío marca "no existía": el deshacer debe borrar el creado.
        fs.writeFileSync(rutaRespaldo, antes || Buffer.alloc(0));

        // Defensa en profundidad: el respaldo jamás puede quedar inside del espacio.
        if (jaula.estaDentro(ctx.rutaTrabajo, rutaRespaldo)) {
            throw new Error("El respaldo intentó escribirse dentro del workspace.");
        }

        const rel = _relDe(ctx, ruta);
        const r = db.prepare(`
            INSERT INTO agentes_cambios
                (tarea_id, workspace_id, accion, ruta, ruta_respaldo, hash_antes, metadatos)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(tarea.id, ws.id, String(accion), rel, rutaRespaldo,
            antes === null ? null : _hash(antes), JSON.stringify(metadatos || {}));

        const id = Number(r.lastInsertRowid);
        registro?.publicar?.("agente_cambio", {
            cambioId: id, tareaId: tarea.id, ruta: rel, accion: String(accion),
            resumen: antes === null ? "archivo nuevo" : "copia previa guardada",
        });
        return id;
    }

    /** Registra los bytes posteriores a la escritura para detectar cambios externos. */
    function confirmar(cambioId, ctx) {
        if (!cambioId) return;
        try {
            const cambio = db.prepare("SELECT * FROM agentes_cambios WHERE id = ?").get(cambioId);
            if (!cambio || cambio.deshecho) return;
            const ws = db.prepare("SELECT * FROM workspaces WHERE id = ?").get(cambio.workspace_id);
            if (!ws) return;
            const raiz = ctx?.rutaTrabajo || _raizDe(cambio, ws);
            const destino = jaula.resolver(raiz, cambio.ruta);
            const actual = fs.existsSync(destino) && fs.statSync(destino).isFile()
                ? fs.readFileSync(destino) : null;
            db.prepare("UPDATE agentes_cambios SET hash_despues = ? WHERE id = ?")
                .run(actual === null ? null : _hash(actual), cambioId);
        } catch { /* no romper la tarea por fallar el registro */ }
    }

    function descartar(cambioId) {
        if (!cambioId) return;
        try {
            const cambio = db.prepare("SELECT * FROM agentes_cambios WHERE id = ?").get(cambioId);
            if (!cambio) return;
            if (cambio.ruta_respaldo) { try { fs.unlinkSync(cambio.ruta_respaldo); } catch {} }
            db.prepare("DELETE FROM agentes_cambios WHERE id = ?").run(cambioId);
        } catch { /* ignore */ }
    }

    /**
     * Envuelve una mutación: respalda antes, confirma después y descarta el
     * registro si la operación falló. Funciona con handlers sync y async.
     */
    async function conResp(ctx, spec, fn) {
        const id = registrar(ctx, spec);
        try {
            const resultado = await fn();
            confirmar(id, ctx);
            return resultado;
        } catch (e) {
            descartar(id);
            throw e;
        }
    }

    function _validar(cambio) {
        const ws = db.prepare("SELECT * FROM workspaces WHERE id = ?").get(cambio.workspace_id);
        if (!ws) {
            const tarea = db.prepare("SELECT workspace_id FROM agentes_tareas WHERE id = ?").get(cambio.tarea_id);
            if (tarea) {
                const alterna = db.prepare("SELECT * FROM workspaces WHERE id = ?").get(tarea.workspace_id);
                if (alterna) return alterna;
            }
            throw new Error("No se puede resolver el workspace de este cambio.");
        }
        return ws;
    }

    function _rutasDe(cambio, ws) {
        const raiz = _raizDe(cambio, ws);
        const destino = jaula.resolver(raiz, cambio.ruta);
        const respaldo = path.resolve(String(cambio.ruta_respaldo || ""));
        const permitido = jaula.estaDentro(BASE, respaldo) || jaula.estaDentro(raiz, respaldo);
        if (!permitido) throw new Error("El respaldo está fuera de una ubicación permitida.");
        let meta = {};
        try { meta = JSON.parse(cambio.metadatos || "{}"); } catch { /* ignore */ }
        return { destino, respaldo, meta, raiz };
    }

    function _comprobarHash(cambio, destino, forzar) {
        if (forzar) return;
        const existe = fs.existsSync(destino) && fs.statSync(destino).isFile();
        if (cambio.hash_despues) {
            const actual = existe ? _hash(fs.readFileSync(destino)) : null;
            if (actual !== cambio.hash_despues) {
                const e = new Error("El archivo cambió después de la edición. Confirmá que querés sobrescribirlo.");
                e.codigo = "CAMBIO_POSTERIOR";
                e.requiereConfirmacion = true;
                throw e;
            }
        } else if (cambio.accion === "borrar_archivo" && existe) {
            // El agente borró el archivo; si el usuario lo recreó, avisar.
            const e = new Error("El archivo fue recreado después de borrarlo. Confirmá que querés sobrescribirlo.");
            e.codigo = "CAMBIO_POSTERIOR";
            e.requiereConfirmacion = true;
            throw e;
        }
    }

    function _aplicar(cambio, ws, forzar) {
        const { destino, respaldo, meta, raiz } = _rutasDe(cambio, ws);
        _comprobarHash(cambio, destino, forzar);

        // hash_antes === null significa que el archivo NO existía, cualquiera
        // sea la acción registrada (crear_archivo o reescribir_archivo).
        if (cambio.hash_antes === null) {
            if (fs.existsSync(destino)) fs.unlinkSync(destino);
        } else if (cambio.accion === "borrar_archivo") {
            fs.mkdirSync(path.dirname(destino), { recursive: true });
            fs.copyFileSync(respaldo, destino);
        } else if (cambio.accion === "mover_archivo") {
            if (fs.existsSync(destino)) fs.unlinkSync(destino);
            const origen = meta.origen ? jaula.resolver(raiz, meta.origen) : null;
            if (origen) {
                fs.mkdirSync(path.dirname(origen), { recursive: true });
                fs.copyFileSync(respaldo, origen);
            }
        } else {
            fs.mkdirSync(path.dirname(destino), { recursive: true });
            fs.copyFileSync(respaldo, destino);
        }
        db.prepare("UPDATE agentes_cambios SET deshecho = 1, deshecho_en = ? WHERE id = ?")
            .run(_hora(), cambio.id);
        registro?.publicar?.("agente_cambio", {
            cambioId: cambio.id, tareaId: cambio.tarea_id, ruta: cambio.ruta,
            accion: "deshacer", resumen: "cambio revertido",
        });
        return { id: cambio.id, ruta: cambio.ruta };
    }

    function deshacer(id, { forzar = false } = {}) {
        const cambio = db.prepare("SELECT * FROM agentes_cambios WHERE id = ?").get(id);
        if (!cambio) throw new Error("Cambio no encontrado.");
        if (cambio.deshecho) return { ok: true, id, ya_deshecho: true };
        const ws = _validar(cambio);
        _aplicar(cambio, ws, forzar);
        return { ok: true, id, ruta: cambio.ruta };
    }

    function deshacerTarea(tareaId, { forzar = false } = {}) {
        const cambios = db.prepare(
            "SELECT * FROM agentes_cambios WHERE tarea_id = ? AND deshecho = 0 ORDER BY id DESC"
        ).all(tareaId);
        const hechos = [];
        const errores = [];
        // Pre-validación: si cualquier cambio requiere confirmación (o su
        // ruta/respaldo es inválida), no se aplica NINGUNO. Evita dejar el
        // workspace parcialmente revertido y marcado como deshecho.
        const preparados = [];
        for (const cambio of cambios) {
            try {
                const ws = _validar(cambio);
                const rutas = _rutasDe(cambio, ws);
                _comprobarHash(cambio, rutas.destino, forzar);
                preparados.push({ cambio, ws });
            } catch (e) {
                return {
                    ok: false, deshechos: 0,
                    errores: cambios.map((c) => ({
                        id: c.id, ruta: c.ruta, error: e.message,
                        requiereConfirmacion: !!e.requiereConfirmacion,
                    })),
                };
            }
        }
        for (const { cambio, ws } of preparados) {
            try {
                _aplicar(cambio, ws, forzar);
                hechos.push(cambio.id);
            } catch (e) {
                errores.push({ id: cambio.id, ruta: cambio.ruta, error: e.message, requiereConfirmacion: !!e.requiereConfirmacion });
            }
        }
        return { ok: errores.length === 0, deshechos: hechos.length, errores };
    }

    /** Diff legible contra el respaldo (sin Git). */
    function diff(id) {
        const cambio = db.prepare("SELECT * FROM agentes_cambios WHERE id = ?").get(id);
        if (!cambio) throw new Error("Cambio no encontrado.");
        const ws = _validar(cambio);
        const { destino, respaldo } = _rutasDe(cambio, ws);
        const antes = fs.existsSync(respaldo) ? fs.readFileSync(respaldo, "utf8") : "";
        const despues = fs.existsSync(destino) ? fs.readFileSync(destino, "utf8") : "";
        const antesLineas = antes.split(/\r?\n/);
        const despuesLineas = despues.split(/\r?\n/);
        const lineas = [];
        const max = Math.max(antesLineas.length, despuesLineas.length);
        for (let i = 0; i < max && lineas.length < 400; i++) {
            if (antesLineas[i] !== despuesLineas[i]) {
                if (antesLineas[i] !== undefined) lineas.push(`- ${antesLineas[i]}`);
                if (despuesLineas[i] !== undefined) lineas.push(`+ ${despuesLineas[i]}`);
            }
        }
        return { ruta: cambio.ruta, accion: cambio.accion, diff: lineas.join("\n") || "(sin cambios de texto)" };
    }

    /** Limpieza por retención. Nunca toca archivos del workspace. */
    function purgar() {
        const dias = Math.max(1, _cfgInt("AGENTES_RETENCION_RESPALDOS_DIAS", 14));
        const corte = Date.now() - dias * 24 * 3600 * 1000;
        let borrados = 0;
        try {
            const viejos = db.prepare(
                "SELECT id, ruta_respaldo FROM agentes_cambios WHERE creado_en <= ?"
            ).all(_hora(corte));
            for (const c of viejos) {
                if (c.ruta_respaldo) { try { fs.unlinkSync(c.ruta_respaldo); } catch {} }
                db.prepare("DELETE FROM agentes_cambios WHERE id = ?").run(c.id);
                borrados++;
            }
        } catch { /* tabla puede no existir */ }
        return { borrados };
    }

    /**
     * Borra los archivos de respaldo de un agente y de sus subagentes antes
     * de eliminar la fila: el ON DELETE CASCADE de agentes_tareas borra las
     * filas de agentes_cambios pero NO los .bak en disco.
     */
    function purgarAgente(agenteId) {
        let borrados = 0;
        try {
            const pendientes = [Number(agenteId)];
            const vistosAgentes = new Set();
            const idsTareas = new Set();
            while (pendientes.length) {
                const id = pendientes.pop();
                if (vistosAgentes.has(id)) continue;
                vistosAgentes.add(id);
                for (const t of db.prepare("SELECT id FROM agentes_tareas WHERE agente_id = ?").all(id)) {
                    idsTareas.add(t.id);
                }
                for (const h of db.prepare("SELECT id FROM agentes WHERE padre_agente_id = ?").all(id)) {
                    pendientes.push(h.id);
                }
            }
            const lista = [...idsTareas];
            if (!lista.length) return { borrados: 0 };
            const marks = lista.map(() => "?").join(",");
            const cambios = db.prepare(
                `SELECT id, ruta_respaldo FROM agentes_cambios WHERE tarea_id IN (${marks})`
            ).all(...lista);
            for (const c of cambios) {
                if (c.ruta_respaldo) { try { fs.unlinkSync(c.ruta_respaldo); } catch {} }
                db.prepare("DELETE FROM agentes_cambios WHERE id = ?").run(c.id);
                borrados++;
            }
        } catch { /* tabla puede no existir en BDs antiguas */ }
        return { borrados };
    }

    return { registrar, confirmar, descartar, conResp, deshacer, deshacerTarea, diff, purgar, purgarAgente, _hash };
}

module.exports = { crearServicioRespaldos };

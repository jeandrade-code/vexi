/**
 * Equipo de agentes: subagentes efímeros, propuestas y ciclo de vida.
 *
 * Reglas duras (no negociables):
 *  - Un subagente NUNCA tiene más permisos que su padre.
 *  - Un subagente trabaja en el MISMO workspace y chat que su padre.
 *  - Un subagente NO ejecuta propuestas: solo las propone; el dueño decide.
 *  - El equipo se archiva solo al terminar y puede borrarse manualmente.
 */
const crypto = require("node:crypto");

// Estados que indican que una tarea todavía puede seguir ejecutándose.
// Debe usarse SIEMPRE que se busquen tareas activas de un subagente.
const ESTADOS_ACTIVOS = [
    "en_cola", "planificando", "ejecutando", "esperando_aprobacion",
    "esperando_plan", "esperando_agente",
];
const _hora = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

function crearServicioEquipo({ db, rutas, registro, orquestador }) {
    function cfgInt(clave, defecto) {
        try {
            const f = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
            const n = Number(f?.valor);
            return Number.isFinite(n) ? n : defecto;
        } catch { return defecto; }
    }

    function cfgBool(clave, defecto) {
        const v = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave)?.valor;
        return v === undefined ? defecto : ["1", "true"].includes(String(v).toLowerCase());
    }

    function publicar(tipo, datos) {
        registro?.publicar?.(tipo, datos);
    }

    function _herramientasDe(agenteId) {
        try {
            return db.prepare("SELECT herramienta FROM agentes_herramientas WHERE agente_id = ?").all(agenteId)
                .map((r) => r.herramienta);
        } catch { return []; }
    }

    function _nivelDe(nombre) {
        try {
            return Number(db.prepare("SELECT nivel FROM herramientas WHERE nombre = ?").get(nombre)?.nivel ?? 0);
        } catch { return 0; }
    }

    function _nivelMaximo(agenteId) {
        return _herramientasDe(agenteId).reduce((max, h) => Math.max(max, _nivelDe(h)), 0);
    }

    function _subagentesActivos(padreId) {
        return Number(db.prepare(`
            SELECT COUNT(*) AS n FROM agentes
            WHERE padre_agente_id = ? AND activo = 1 AND estado_vida = 'activo'
        `).get(padreId)?.n || 0);
    }

    function _raiz(agenteId) {
        let actual = db.prepare("SELECT id, padre_agente_id FROM agentes WHERE id = ?").get(agenteId);
        let profundidad = 0;
        const vistos = new Set();
        while (actual?.padre_agente_id && !vistos.has(actual.id) && profundidad < 20) {
            vistos.add(actual.id);
            actual = db.prepare("SELECT id, padre_agente_id FROM agentes WHERE id = ?").get(actual.padre_agente_id);
            profundidad++;
        }
        return actual?.id || agenteId;
    }

    /** Verifica el techo de permisos antes de crear cualquier subagente. */
    function verificarTecho(padre, { modo, nivel, sensibles, herramientas }) {
        const modoPadre = padre.modo === "solo_lectura" ? "solo_lectura" : "escritura";
        const modoHijo = modo === "solo_lectura" ? "solo_lectura" : "escritura";
        if (modoPadre === "solo_lectura" && modoHijo === "escritura") {
            throw new Error("El padre es de solo lectura: no puede crear subagentes que escriban.");
        }
        const nivelPadre = Number(padre.requiere_aprobacion_nivel) || 0;
        // Si no se especifica, hereda el nivel del padre (no es escalada).
        const nivelSolicitado = nivel === undefined || nivel === null
            ? nivelPadre : Number(nivel);
        if (!Number.isFinite(nivelSolicitado) || nivelSolicitado < nivelPadre) {
            throw new Error(`El subagente pide menos aprobaciones (${nivel}) que su padre (${nivelPadre}).`);
        }
        if (sensibles && !Number(padre.permite_datos_sensibles)) {
            throw new Error("El padre no permite datos sensibles: el subagente tampoco.");
        }
        const permitidasPadre = _herramientasDe(padre.id);
        const maxPadre = _nivelMaximo(padre.id);
        // Un array vacío (o ausente) hereda exactamente las del padre.
        // Interpretarlo como "sin restricciones" escalaría privilegios,
        // porque el ejecutor usa los defaults del modo cuando no hay filas.
        const pedidas = Array.isArray(herramientas) && herramientas.length
            ? herramientas : permitidasPadre;
        // Anti-escalada: un subagente nunca decide propuestas.
        const heredadas = pedidas.filter((h) => h !== "decidir_propuesta");
        const excedidas = heredadas.filter((h) => {
            const obj = require("./herramientas").get(h);
            return !obj || !permitidasPadre.includes(h) || (obj.nivel ?? 0) > maxPadre;
        });
        if (excedidas.length) {
            throw new Error(`El padre no puede delegar herramientas que no posee: ${excedidas.join(", ")}.`);
        }
        return heredadas;
    }

    /**
     * Crea un agente efímero hijo y encola su primera tarea.
     * `ctx` es el contexto de la herramienta (padre, tarea, workspace).
     */
    function crearSubagente(ctx, args = {}) {
        // Usar la copia EFECTIVA del padre (ctx.agente), no la fila de la BD:
        // el orquestador aplica el modo/nivel del turno en memoria sin mutar
        // la fila global. Leer la BD aquí permitía evadir un chat en
        // solo_lectura creando un subagente "escritura".
        const padre = ctx?.agente || db.prepare("SELECT * FROM agentes WHERE id = ?").get(ctx?.agente?.id);
        if (!padre) throw new Error("No se pudo identificar el agente padre.");
        const tareaPadre = db.prepare("SELECT * FROM agentes_tareas WHERE id = ?").get(ctx?.tarea?.id);
        if (!tareaPadre) throw new Error("No se pudo identificar la tarea padre.");

        const maxProfundidad = Math.max(0, cfgInt("AGENTES_MAX_PROFUNDIDAD", 2));
        const profundidad = Number(tareaPadre.profundidad) || 0;
        if (profundidad >= maxProfundidad) {
            throw new Error(`Se alcanzó la profundidad máxima de delegación (${maxProfundidad}).`);
        }
        const maxSub = Math.max(1, cfgInt("AGENTES_MAX_SUBAGENTES", 5));
        if (_subagentesActivos(padre.id) >= maxSub) {
            throw new Error(`Se alcanzó el máximo de ${maxSub} subagentes activos.`);
        }

        const objetivo = String(args.objetivo || "").trim();
        if (!objetivo) throw new Error("El objetivo del subagente es obligatorio.");
        const herramientas = verificarTecho(padre, args);

        const sufijo = crypto.randomBytes(4).toString("hex");
        const nombre = `sub-${padre.id}-${Date.now().toString(36)}-${sufijo}`;
        const modo = args.modo === "solo_lectura" ? "solo_lectura" : padre.modo === "solo_lectura" ? "solo_lectura" : "escritura";
        const nivel = Math.max(Number(padre.requiere_aprobacion_nivel) || 0, Number(args.nivel) || 0);
        const sensibles = !!args.datos_sensibles && !!Number(padre.permite_datos_sensibles);
        const autoborrar = args.autoborrar === undefined
            ? cfgBool("AGENTES_AUTOBORRAR_SUBAGENTES", true) : !!args.autoborrar;

        let id;
        db.exec("BEGIN");
        try {
            const r = db.prepare(`
                INSERT INTO agentes
                    (nombre, descripcion, activo, workspace_id, modo, max_pasos, max_preguntas,
                     requiere_aprobacion_nivel, permite_datos_sensibles, iniciable_por_voz,
                     plan_obligatorio, padre_agente_id, chat_id, efimero, autoborrar, estado_vida)
                VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 1, ?, 'activo')
            `).run(
                nombre,
                String(args.descripcion || `Subagente de ${padre.nombre}`),
                tareaPadre.workspace_id || padre.workspace_id,
                modo,
                Math.min(Number(args.max_pasos) || 12, Number(padre.max_pasos) || 25),
                Math.min(Number(args.max_preguntas) || 3, Number(padre.max_preguntas) || 5),
                nivel,
                sensibles ? 1 : 0,
                padre.id,
                tareaPadre.chat_id || padre.chat_id,
                autoborrar ? 1 : 0
            );
            id = Number(r.lastInsertRowid);

            const insPrompt = db.prepare(
                "INSERT OR IGNORE INTO agentes_prompts (agente_id, idioma, prompt_sistema) VALUES (?, ?, ?)"
            );
            for (const p of db.prepare("SELECT idioma, prompt_sistema FROM agentes_prompts WHERE agente_id = ?").all(padre.id)) {
                insPrompt.run(id, p.idioma, p.prompt_sistema);
            }
            const insHerr = db.prepare("INSERT OR IGNORE INTO agentes_herramientas (agente_id, herramienta) VALUES (?, ?)");
            for (const h of herramientas) insHerr.run(id, h);
            for (const prov of db.prepare("SELECT * FROM agentes_proveedores WHERE agente_id = ?").all(padre.id)) {
                try {
                    db.prepare(`INSERT OR IGNORE INTO agentes_proveedores
                        (agente_id, proveedor_id, orden, modelo, rol) VALUES (?, ?, ?, ?, ?)`)
                        .run(id, prov.proveedor_id, prov.orden, prov.modelo, prov.rol);
                } catch { /* proveedor único por rol */ }
            }
            for (const c of db.prepare("SELECT * FROM agentes_comandos_permitidos WHERE agente_id = ?").all(padre.id)) {
                try {
                    db.prepare(`INSERT OR IGNORE INTO agentes_comandos_permitidos
                        (agente_id, ejecutable, patron_args, nivel, activo) VALUES (?, ?, ?, ?, ?)`)
                        .run(id, c.ejecutable, c.patron_args, c.nivel, c.activo);
                } catch { /* ignore */ }
            }
            db.exec("COMMIT");
        } catch (e) {
            try { db.exec("ROLLBACK"); } catch { /* ignore */ }
            throw e;
        }

        const tarea = orquestador.crearTarea({
            agente_id: id,
            objetivo,
            workspace_id: tareaPadre.workspace_id || padre.workspace_id,
            tarea_padre_id: tareaPadre.id,
            profundidad: profundidad + 1,
            chat_id: tareaPadre.chat_id || padre.chat_id,
            mensaje_id: tareaPadre.mensaje_id,
            encolar: true,
        });

        publicar("agente_subagente", {
            tareaId: tareaPadre.id, agenteId: id, nombre, objetivo,
            resumen: `Subagente ${nombre} creado`,
        });
        registro?.evento?.(tareaPadre.id, `Subagente ${nombre} (#${id}) creado → tarea #${tarea.id}`);
        return { id, nombre, tareaId: tarea.id, objetivo, modo, nivel, herramientas };
    }

    /** Un subagente propone; NO ejecuta por su cuenta. */
    function proponerTarea(ctx, args = {}) {
        // Igual que crearSubagente: verificar el techo contra el agente
        // efectivo del turno, no contra la fila persistida.
        const agente = ctx?.agente || db.prepare("SELECT * FROM agentes WHERE id = ?").get(ctx?.agente?.id);
        const tarea = db.prepare("SELECT * FROM agentes_tareas WHERE id = ?").get(ctx?.tarea?.id);
        if (!agente || !tarea) throw new Error("No se pudo identificar el agente o la tarea.");
        const objetivo = String(args.objetivo || "").trim();
        if (!objetivo) throw new Error("El objetivo de la propuesta es obligatorio.");

        const sugerido = args.agente_sugerido ? String(args.agente_sugerido).trim() : null;
        if (sugerido) {
            const candidato = db.prepare("SELECT * FROM agentes WHERE activo = 1 AND (nombre = ? OR CAST(id AS TEXT) = ?)").get(sugerido, sugerido);
            if (!candidato) throw new Error(`El agente sugerido '${sugerido}' no existe o está inactivo.`);
            verificarTecho(agente, {
                modo: candidato.modo,
                nivel: candidato.requiere_aprobacion_nivel,
                sensibles: candidato.permite_datos_sensibles,
                herramientas: _herramientasDe(candidato.id),
            });
        }

        const r = db.prepare(`
            INSERT INTO agentes_propuestas
                (chat_id, tarea_id, tarea_origen_id, autor_id, agente_dueno_id, titulo,
                 descripcion, objetivo, agente_sugerido, estado)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente')
        `).run(
            tarea.chat_id || agente.chat_id,
            tarea.id,
            tarea.tarea_padre_id || tarea.id,
            agente.id,
            agente.padre_agente_id || null,
            String(args.titulo || objetivo.slice(0, 80)),
            String(args.descripcion || ""),
            objetivo,
            sugerido
        );
        const id = Number(r.lastInsertRowid);
        publicar("agente_propuesta", {
            tareaId: tarea.id, propuestaId: id, objetivo,
            resumen: `Propuesta ${id} enviada al dueño`,
        });
        registro?.evento?.(tarea.id, `Propuesta #${id}: ${objetivo.slice(0, 120)}`);
        return { id, objetivo, estado: "pendiente" };
    }

    function listarPropuestas(chatId) {
        return db.prepare(`
            SELECT p.*, a.nombre AS autor_nombre
            FROM agentes_propuestas p
            LEFT JOIN agentes a ON a.id = p.autor_id
            WHERE p.estado = 'pendiente'
              AND (? IS NULL OR p.chat_id = ?)
            ORDER BY p.id DESC LIMIT 100
        `).all(chatId ?? null, chatId ?? null);
    }

    /** Aceptar una propuesta crea la tarea; rechazarla solo registra el motivo. */
    function decidirPropuesta(id, { aceptar, motivo = "", decididoPor = "usuario" } = {}) {
        const p = db.prepare("SELECT * FROM agentes_propuestas WHERE id = ?").get(id);
        if (!p) throw new Error("Propuesta no encontrada.");
        if (p.estado !== "pendiente") throw new Error(`La propuesta ya está ${p.estado}.`);
        const aceptada = aceptar === true || aceptar === 1 || aceptar === "true" || aceptar === "aceptar";
        let tareaCreada = null;

        if (aceptada) {
            const candidato = p.agente_sugerido
                ? db.prepare("SELECT * FROM agentes WHERE activo = 1 AND (nombre = ? OR CAST(id AS TEXT) = ?)").get(p.agente_sugerido, p.agente_sugerido)
                : db.prepare("SELECT * FROM agentes WHERE id = ?").get(p.autor_id);
            if (!candidato) throw new Error("No hay un agente válido para ejecutar la propuesta.");
            const dueno = p.agente_dueno_id ? db.prepare("SELECT * FROM agentes WHERE id = ?").get(p.agente_dueno_id) : null;
            if (dueno) {
                verificarTecho(dueno, {
                    modo: candidato.modo,
                    nivel: candidato.requiere_aprobacion_nivel,
                    sensibles: candidato.permite_datos_sensibles,
                    herramientas: _herramientasDe(candidato.id),
                });
            }
            const origen = p.tarea_origen_id ? db.prepare("SELECT * FROM agentes_tareas WHERE id = ?").get(p.tarea_origen_id) : null;
            tareaCreada = orquestador.crearTarea({
                agente_id: candidato.id,
                objetivo: p.objetivo,
                workspace_id: origen?.workspace_id || candidato.workspace_id,
                tarea_padre_id: origen?.id || null,
                profundidad: (origen?.profundidad || 0) + 1,
                chat_id: p.chat_id || candidato.chat_id,
                mensaje_id: origen?.mensaje_id,
                encolar: true,
            });
        }

        db.prepare(`
            UPDATE agentes_propuestas
            SET estado = ?, motivo = ?, decidido_por = ?, decidido_en = datetime('now'), tarea_creada_id = ?
            WHERE id = ?
        `).run(aceptada ? "aceptada" : "rechazada", String(motivo || ""), String(decididoPor), tareaCreada?.id || null, id);

        publicar("agente_propuesta", {
            propuestaId: id, tareaId: tareaCreada?.id || null,
            resumen: aceptada ? `Propuesta ${id} aceptada` : `Propuesta ${id} rechazada`,
        });
        return { id, estado: aceptada ? "aceptada" : "rechazada", tareaId: tareaCreada?.id || null };
    }

    function listarEquipo(chatId) {
        return db.prepare(`
            SELECT a.id, a.nombre, a.descripcion, a.padre_agente_id, a.efimero, a.estado_vida,
                   a.archivado_en, a.activo, a.workspace_id, a.chat_id,
                   t.id AS tarea_id, t.estado AS tarea_estado, t.objetivo AS tarea_objetivo,
                   (SELECT COUNT(*) FROM agentes_herramientas h WHERE h.agente_id = a.id) AS herramientas
            FROM agentes a
            LEFT JOIN agentes_tareas t ON t.agente_id = a.id
                AND t.estado IN ('en_cola','planificando','ejecutando','esperando_aprobacion','esperando_plan','esperando_agente')
            WHERE a.padre_agente_id IS NOT NULL
              AND a.archivado_en IS NULL
              AND COALESCE(a.estado_vida, 'activo') <> 'purgado'
              AND (? IS NULL OR a.chat_id = ?)
            ORDER BY a.id DESC LIMIT 100
        `).all(chatId ?? null, chatId ?? null);
    }

    function archivarSubagente(id, estadoVida = "archivado") {
        const ag = db.prepare("SELECT * FROM agentes WHERE id = ?").get(id);
        if (!ag) throw new Error("Subagente no encontrado.");
        if (!ag.padre_agente_id) throw new Error("Solo se pueden archivar subagentes.");
        const tareaActiva = db.prepare("SELECT id FROM agentes_tareas WHERE agente_id = ? AND estado IN ('en_cola','planificando','ejecutando','esperando_aprobacion','esperando_plan','esperando_agente') ORDER BY id DESC LIMIT 1").get(id);
        if (tareaActiva) { try { orquestador.cancelarTarea(tareaActiva.id); } catch { /* sin tarea activa */ } }
        db.prepare("UPDATE agentes SET activo = 0, archivado_en = ?, estado_vida = ? WHERE id = ?")
            .run(Date.now(), estadoVida, id);
        publicar("agente_equipo", { agenteId: id, resumen: `Subagente archivado (${estadoVida})` });
        return { ok: true, id, estado_vida: estadoVida };
    }

    function eliminarSubagente(id) {
        const ag = db.prepare("SELECT * FROM agentes WHERE id = ?").get(id);
        if (!ag) throw new Error("Subagente no encontrado.");
        if (!ag.padre_agente_id) throw new Error("Solo se pueden eliminar subagentes.");
        archivarSubagente(id, "purgado");
        // Borrado manual: se eliminan datos auxiliares; el log de auditoría
        // del registro queda intacto en data/agentes/logs.
        db.exec("BEGIN");
        try {
            for (const tabla of ["agentes_prompts", "agentes_herramientas", "agentes_proveedores", "agentes_comandos_permitidos"]) {
                db.prepare(`DELETE FROM ${tabla} WHERE agente_id = ?`).run(id);
            }
            db.prepare("UPDATE agentes SET nombre = ? WHERE id = ?").run(`${ag.nombre}-purgado-${Date.now()}`, id);
            db.exec("COMMIT");
        } catch (e) {
            try { db.exec("ROLLBACK"); } catch { /* ignore */ }
            throw e;
        }
        publicar("agente_equipo", { agenteId: id, resumen: "Subagente eliminado manualmente" });
        return { ok: true, id };
    }

    function limpiarEquipo(chatId) {
        const ids = db.prepare(`
            SELECT a.id FROM agentes a
            WHERE a.chat_id = ? AND a.padre_agente_id IS NOT NULL AND a.efimero = 1
              AND a.archivado_en IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM agentes_tareas t WHERE t.agente_id = a.id
                  AND t.estado IN ('en_cola','planificando','ejecutando','esperando_aprobacion','esperando_plan','esperando_agente')
              )
        `).all(chatId);
        for (const a of ids) archivarSubagente(a.id, "archivado");
        return { archivados: ids.length };
    }

    /** Se llama desde el orquestador cuando una tarea cambia a estado final. */
    function alFinalizarTarea(tarea, estado) {
        const ag = db.prepare("SELECT * FROM agentes WHERE id = ?").get(tarea.agente_id);
        if (!ag || !ag.padre_agente_id || !ag.efimero || !ag.autoborrar || ag.archivado_en) return;
        const estadoVida = ["terminada"].includes(estado.estado) ? "terminado"
            : ["fallida", "limite_alcanzado"].includes(estado.estado) ? "fallido" : "cancelado";
        archivarSubagente(ag.id, estadoVida);
    }

    /** Saneador periódico: archiva huérfanos y purga según retención (BD). */
    function saneador() {
        const dias = Math.max(1, cfgInt("AGENTES_RETENCION_SUBAGENTES_DIAS", 7));
        const corte = _hora(Date.now() - dias * 24 * 3600 * 1000);
        const archivados = db.prepare(`
            SELECT id FROM agentes WHERE padre_agente_id IS NOT NULL AND efimero = 1
              AND estado_vida = 'activo' AND archivado_en IS NULL AND activo = 1
              AND NOT EXISTS (
                  SELECT 1 FROM agentes_tareas t WHERE t.agente_id = agentes.id
                  AND t.estado IN ('en_cola','planificando','ejecutando','esperando_aprobacion','esperando_plan','esperando_agente')
              )
        `).all();
        for (const a of archivados) archivarSubagente(a.id, "archivado");
        const purgados = db.prepare(`
            SELECT id FROM agentes WHERE padre_agente_id IS NOT NULL
              AND archivado_en IS NOT NULL AND archivado_en <= ?
        `).all(corte);
        for (const a of purgados) {
            try {
                db.prepare("UPDATE agentes SET estado_vida = 'purgado' WHERE id = ?").run(a.id);
            } catch { /* ignore */ }
        }
        return { archivados: archivados.length, purgados: purgados.length };
    }

    return {
        crearSubagente, verificarTecho, proponerTarea, decidirPropuesta,
        listarPropuestas, listarEquipo, archivarSubagente, eliminarSubagente,
        limpiarEquipo, alFinalizarTarea, saneador, cfgInt, cfgBool,
    };
}

module.exports = { crearServicioEquipo };

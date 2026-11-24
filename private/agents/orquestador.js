/**
 * Orquestador de tareas de agentes.
 *
 * - Cola con concurrencia limitada.
 * - Crea rama/worktree por tarea que escribe.
 * - Mantiene aprobaciones pendientes en memoria (con fila en la BD).
 * - Permite preguntas y delegación entre agentes con límites.
 */
const fs = require("node:fs");
const path = require("node:path");
const git = require("./git");
const bucle = require("./bucle");
const config = require("./config");
const { crearServicioRespaldos } = require("./respaldos");
const i18nServicio = require(path.join(__dirname, "..", "..", "database", "i18n-servicio"));
const rutas = require(path.join(__dirname, "..", "..", "rutas"));
const _t = (clave, params = {}) => i18nServicio.t(clave, params);
const _rutaPortable = (valor) => (rutas.resolverRutaPortable ? rutas.resolverRutaPortable(valor) : valor);

function slug(texto) {
    return String(texto || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40) || "tarea";
}

function crearOrquestador({ db, rutas, registro }) {
    const enCurso = new Map();
    const cola = [];
    const aprobaciones = new Map();
    const presupuesto = new Map(); // tarea raíz -> { usadas, max }
    const respaldos = crearServicioRespaldos(db, rutas, registro);
    let activas = 0;

    // En modo "rama en la carpeta real" no puede haber dos tareas de
    // escritura simultáneas en el mismo workspace: ambas harían checkout
    // y se pisarían. Los worktrees ya son independientes y no necesitan
    // este cerrojo.
    const colasWorkspace = new Map();
    async function _adquirirWorkspace(id) {
        const anterior = colasWorkspace.get(id) || Promise.resolve();
        let liberar;
        const siguiente = new Promise((r) => { liberar = r; });
        colasWorkspace.set(id, anterior.then(() => siguiente));
        await anterior;
        return () => {
            liberar();
            if (colasWorkspace.get(id) === siguiente) colasWorkspace.delete(id);
        };
    }

    function _cfgInt(clave, defecto) {
        return config.entero(db, clave, defecto);
    }

    function _agente(id) {
        return db.prepare("SELECT * FROM agentes WHERE id = ?").get(id);
    }

    function _workspace(id) {
        const fila = db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id);
        if (fila?.ruta_absoluta) fila.ruta_absoluta = _rutaPortable(fila.ruta_absoluta);
        return fila;
    }

    /** Presupuesto compartido por la tarea raíz y todos sus subagentes. */
    function consumirLlamada(tareaId) {
        let actual = db.prepare("SELECT id, tarea_padre_id FROM agentes_tareas WHERE id = ?").get(tareaId);
        const vistos = new Set();
        while (actual?.tarea_padre_id && !vistos.has(actual.id)) {
            vistos.add(actual.id);
            actual = db.prepare("SELECT id, tarea_padre_id FROM agentes_tareas WHERE id = ?").get(actual.tarea_padre_id);
        }
        const raiz = actual?.id || tareaId;
        const max = Math.max(1, _cfgInt("AGENTES_PRESUPUESTO_LLAMADAS", 150));
        const entrada = presupuesto.get(raiz) || { usadas: 0, max };
        if (entrada.usadas >= entrada.max) return false;
        entrada.usadas++;
        presupuesto.set(raiz, entrada);
        return true;
    }

    function _agentePorNombre(nombre) {
        return db.prepare("SELECT * FROM agentes WHERE nombre = ? AND activo = 1").get(nombre)
            || db.prepare("SELECT * FROM agentes WHERE id = ? AND activo = 1").get(Number(nombre));
    }

    /**
     * Al arrancar el servicio, las tareas que quedaron en estados
     * transitorios (en_cola, ejecutando, esperando_*) son huérfanas:
     * sus promesas y su cola murieron con el proceso. Se marcan
     * canceladas y las aprobaciones pendientes expiran, para que
     * nada se ejecute "mágicamente" después de un reinicio.
     */
    function _recuperarHuerfanas() {
        try {
            const filas = db.prepare(`
                SELECT id FROM agentes_tareas
                WHERE estado IN ('en_cola', 'ejecutando', 'esperando_plan', 'esperando_aprobacion')
            `).all();
            for (const f of filas) {
                db.prepare(`
                    UPDATE agentes_tareas
                    SET estado = 'cancelada',
                        resumen_final = 'El servicio de agentes se reinició y la tarea quedó huérfana.',
                        terminado_en = COALESCE(terminado_en, datetime('now'))
                    WHERE id = ?
                `).run(f.id);
                registro.evento(f.id, "Huérfana tras reinicio del servicio → cancelada.");
            }
            const expiradas = db.prepare(`
                UPDATE agentes_aprobaciones
                SET estado = 'expirada', decidido_en = COALESCE(decidido_en, datetime('now')),
                    decidido_por = 'reinicio-servicio'
                WHERE estado = 'pendiente'
            `).run().changes;
            if (filas.length || expiradas) {
                console.log("[agentes]", _t("backend.log.recuperacion", { n: filas.length, m: expiradas }));
            }
        } catch (e) {
            console.error("[agentes]", _t("backend.log.recuperacion_fallo"), e.message);
        }
    }
    _recuperarHuerfanas();

    function ejecutarTareaDirecta(tarea, opts = {}) {
        return _ejecutarTarea(tarea, opts);
    }

    function crearTarea({ agente_id, objetivo, workspace_id, tarea_padre_id = null, profundidad = 0, encolar = true, chat_id = null, mensaje_id = null }) {
        const agente = _agente(agente_id);
        if (!agente) throw new Error("El agente no existe.");
        if (!agente.activo) throw new Error("El agente está inactivo.");
        if (!String(objetivo || "").trim()) throw new Error("El objetivo es obligatorio.");

        const wsId = workspace_id ?? agente.workspace_id;
        const workspace = wsId ? _workspace(wsId) : null;
        if (!workspace) throw new Error("El agente no tiene un workspace asignado.");

        const r = db.prepare(`
            INSERT INTO agentes_tareas
                (agente_id, workspace_id, objetivo, estado, tarea_padre_id, profundidad, chat_id, mensaje_id)
            VALUES (?, ?, ?, 'en_cola', ?, ?, ?, ?)
        `).run(agente.id, workspace.id, String(objetivo).trim(), tarea_padre_id, profundidad, chat_id, mensaje_id);

        const tarea = db.prepare("SELECT * FROM agentes_tareas WHERE id = ?").get(Number(r.lastInsertRowid));
        if (encolar) {
            cola.push(tarea);
            _procesarCola();
        }
        return tarea;
    }

    function _procesarCola() {
        const max = Math.max(1, _cfgInt("AGENTES_MAX_CONCURRENTES", 1));
        while (activas < max && cola.length) {
            const tarea = cola.shift();
            // Si fue cancelada mientras esperaba en la cola, no lanzarla.
            const estado = db.prepare("SELECT estado FROM agentes_tareas WHERE id = ?").get(tarea.id)?.estado;
            if (estado && estado !== "en_cola") {
                registro.evento(tarea.id, "No se lanza: la tarea ya no está en_cola.");
                continue;
            }
            activas++;
            enCurso.set(tarea.id, tarea);
            _ejecutarTarea(tarea)
                .catch((e) => {
                    console.error("[agentes]", _t("backend.log.tarea", { id: tarea.id }), e);
                    // Última red de seguridad: si _ejecutarTarea reventó
                    // sin registrar el estado, marcarla fallida aquí.
                    try {
                        db.prepare(`
                            UPDATE agentes_tareas
                            SET estado = CASE WHEN estado = 'cancelada' THEN estado ELSE 'fallida' END,
                                resumen_final = CASE WHEN estado = 'cancelada' THEN resumen_final ELSE ? END,
                                terminado_en = COALESCE(terminado_en, datetime('now'))
                            WHERE id = ?
                        `).run(`Error interno: ${e.message}`, tarea.id);
                        registro.evento(tarea.id, `Fin estado=fallida (excepción) ${e.message}`);
                    } catch { /* nada más que hacer */ }
                })
                .finally(() => {
                    activas--;
                    enCurso.delete(tarea.id);
                    _procesarCola();
                });
        }
    }

    function _prepararGit({ tarea, agente, workspace }) {
        if (!fs.existsSync(workspace.ruta_absoluta)) {
            throw new Error(`El workspace no existe: ${workspace.ruta_absoluta}`);
        }

        if (!git.esRepo(workspace.ruta_absoluta)) {
            const init = git.init(workspace.ruta_absoluta);
            if (!init.ok) {
                throw new Error(`No se pudo inicializar Git en el workspace: ${init.stderr || init.error || ""}`);
            }
        }

        const base = workspace.rama_base || git.ramaBase(workspace.ruta_absoluta);
        const rama = `vexi/${slug(agente.nombre)}/${tarea.id}-${slug(tarea.objetivo)}`.slice(0, 120);
        const usarWorktrees = _cfgInt("AGENTES_USAR_WORKTREES", 0) === 1;

        if (usarWorktrees) {
            const worktreesRoot = path.join(path.dirname(workspace.ruta_absoluta), ".vexi-worktrees");
            const rutaTrabajo = path.join(worktreesRoot, slug(workspace.nombre), `tarea-${tarea.id}`);
            fs.mkdirSync(path.dirname(rutaTrabajo), { recursive: true });
            if (fs.existsSync(rutaTrabajo)) {
                throw new Error(`Ya existe la carpeta de trabajo: ${rutaTrabajo}`);
            }
            const r = git.worktreeAdd(workspace.ruta_absoluta, rutaTrabajo, rama, base);
            if (!r.ok) {
                throw new Error(`No se pudo crear el worktree: ${r.stderr || r.error || ""}`);
            }
            return { rama, rutaTrabajo };
        }

        // Modo rama en la carpeta real: recordar la rama del usuario para
        // devolverla al final de la tarea (si el workspace queda limpio).
        const ramaAnterior = git.ramaActual(workspace.ruta_absoluta);
        const r = git.crearRama(workspace.ruta_absoluta, rama);
        if (!r.ok && !r.yaExistia) {
            throw new Error(`No se pudo crear la rama '${rama}': ${r.stderr || r.error || ""}`);
        }
        return { rama, rutaTrabajo: workspace.ruta_absoluta, ramaAnterior };
    }

    async function _ejecutarTarea(tarea, opts = {}) {
        const agente = _agente(tarea.agente_id);
        const workspace = _workspace(tarea.workspace_id);
        const usarWorktrees = _cfgInt("AGENTES_USAR_WORKTREES", 0) === 1;
        const modo = opts.modo || agente?.modo;
        const necesitaCerrojo = !opts.sinRama && modo === "escritura" && !usarWorktrees && workspace;
        if (!necesitaCerrojo) return _ejecutarTareaInterno(tarea, opts);
        const liberar = await _adquirirWorkspace(workspace.id);
        try {
            return await _ejecutarTareaInterno(tarea, opts);
        } finally {
            liberar();
        }
    }

    async function _ejecutarTareaInterno(tarea, { sinRama = false, modo = null, nivelAprobacion = null } = {}) {
        const inicioMs = Date.now();
        const agenteBase = _agente(tarea.agente_id);
        if (!agenteBase) throw new Error("El agente ya no existe.");
        // Modo y nivel por tarea: NO mutar la fila global del agente, o dos
        // turnos concurrentes con modos distintos se pisarían entre sí.
        const agente = { ...agenteBase };
        if (modo === "solo_lectura" || modo === "escritura") agente.modo = modo;
        if (Number.isFinite(nivelAprobacion)) agente.requiere_aprobacion_nivel = nivelAprobacion;
        const workspace = _workspace(tarea.workspace_id);
        if (!workspace) throw new Error("El workspace ya no existe.");

        let rama = null;
        let rutaTrabajo = workspace.ruta_absoluta;
        let ramaAnterior = null;

        // Las subtareas de solo lectura (preguntar_agente) deben ver el
        // MISMO árbol de trabajo que la tarea padre: si la padre corre en
        // un worktree, ahí es donde están los cambios que hay que revisar.
        if (sinRama && tarea.tarea_padre_id) {
            const padre = db.prepare(
                "SELECT ruta_trabajo FROM agentes_tareas WHERE id = ?"
            ).get(tarea.tarea_padre_id);
            if (padre?.ruta_trabajo && fs.existsSync(padre.ruta_trabajo)) {
                rutaTrabajo = padre.ruta_trabajo;
            }
        }

        try {
            if (!sinRama && agente.modo === "escritura") {
                const prep = _prepararGit({ tarea, agente, workspace });
                rama = prep.rama;
                rutaTrabajo = prep.rutaTrabajo;
                // En modo rama (sin worktrees) recordamos dónde estaba
                // el usuario para devolverlo al terminar (si quedó limpio).
                if (prep.rutaTrabajo === workspace.ruta_absoluta && prep.ramaAnterior) {
                    ramaAnterior = prep.ramaAnterior;
                }
            }

            db.prepare(`
                UPDATE agentes_tareas
                SET estado = 'ejecutando', iniciado_en = COALESCE(iniciado_en, datetime('now')),
                    rama_git = ?, ruta_trabajo = ?
                WHERE id = ?
            `).run(rama, rutaTrabajo, tarea.id);

            registro.evento(tarea.id, `Inicio agente=${agente.nombre} modo=${agente.modo} rama=${rama || "-"}`);

            let resultado;
            try {
                resultado = await bucle.ejecutarTarea({
                    db,
                    rutas,
                    registro,
                    orquestador: api,
                    respaldos,
                    agente,
                    tarea,
                    workspace,
                    rutaTrabajo,
                });
            } catch (e) {
                resultado = { estado: "fallida", resumen: e.message };
            }

            // Si el usuario canceló a mitad de camino, el estado
            // 'cancelada' NO se sobreescribe con el resultado del bucle.
            db.prepare(`
                UPDATE agentes_tareas
                SET estado = CASE WHEN estado = 'cancelada' THEN estado ELSE ? END,
                    resumen_final = CASE WHEN estado = 'cancelada' THEN resumen_final ELSE ? END,
                    terminado_en = COALESCE(terminado_en, datetime('now'))
                WHERE id = ?
            `).run(resultado.estado, resultado.resumen, tarea.id);

            const estadoFinal = db.prepare("SELECT estado, resumen_final FROM agentes_tareas WHERE id = ?").get(tarea.id);
            const duracionS = ((Date.now() - inicioMs) / 1000).toFixed(1);
            registro.evento(tarea.id, `Fin estado=${estadoFinal.estado} dur=${duracionS}s`);

            // Ciclo de vida del equipo: archivar subagentes efímeros al terminar.
            try { api.equipo?.alFinalizarTarea?.(tarea, estadoFinal); } catch (e) {
                registro.evento(tarea.id, `No se pudo actualizar el equipo: ${e.message}`);
            }
            console.log("[agentes]", _t("backend.log.fin_tarea", { id: tarea.id, estado: estadoFinal.estado, segundos: duracionS }));

            // Devolver al usuario a su rama si el workspace quedó limpio
            // (solo aplica al modo rama en la carpeta real, no worktrees).
            if (ramaAnterior && rama && ramaAnterior !== rama && rutaTrabajo === workspace.ruta_absoluta) {
                const st = git.estado(rutaTrabajo);
                const limpia = st.ok && !st.stdout.split(/\r?\n/).some((l) => l && !l.startsWith("## "));
                if (limpia) {
                    const volver = git._git(rutaTrabajo, ["checkout", ramaAnterior]);
                    registro.evento(tarea.id, `Rama restaurada a '${ramaAnterior}' (${volver.ok ? "ok" : volver.stderr})`);
                } else {
                    registro.evento(tarea.id, `No se restaura la rama: hay cambios sin confirmar en '${rama}'.`);
                }
            }

            return { ...resultado, estado: estadoFinal.estado, resumen: estadoFinal.resumen_final };
        } catch (e) {
            // Errores ANTES del bucle (p. ej. git init falló): registrar
            // estado y línea de Fin igual, para que nada quede colgado.
            try {
                db.prepare(`
                    UPDATE agentes_tareas
                    SET estado = CASE WHEN estado = 'cancelada' THEN estado ELSE 'fallida' END,
                        resumen_final = CASE WHEN estado = 'cancelada' THEN resumen_final ELSE ? END,
                        terminado_en = COALESCE(terminado_en, datetime('now'))
                    WHERE id = ?
                `).run(e.message, tarea.id);
            } catch { /* ignore */ }
            const duracionS = ((Date.now() - inicioMs) / 1000).toFixed(1);
            registro.evento(tarea.id, `Fin estado=fallida dur=${duracionS}s error=${e.message}`);
            return { estado: "fallida", resumen: e.message };
        }
    }

    function solicitarAprobacion(tareaId, accion, detalle) {
        const timeout = Math.max(1000, _cfgInt("AGENTES_TIMEOUT_APROBACION_MS", 300000));
        const r = db.prepare(`
            INSERT INTO agentes_aprobaciones (tarea_id, accion, detalle, estado)
            VALUES (?, ?, ?, 'pendiente')
        `).run(tareaId, String(accion), String(detalle || ""));

        const aprobacionId = Number(r.lastInsertRowid);
        db.prepare("UPDATE agentes_tareas SET estado = 'esperando_aprobacion' WHERE id = ?").run(tareaId);

        return new Promise((resolve) => {
            const timer = setTimeout(() => {
                aprobaciones.delete(aprobacionId);
                try {
                    db.prepare(
                        "UPDATE agentes_aprobaciones SET estado = 'expirada', decidido_en = datetime('now') WHERE id = ?"
                    ).run(aprobacionId);
                    db.prepare("UPDATE agentes_tareas SET estado = 'ejecutando' WHERE id = ?").run(tareaId);
                } catch { /* ignore */ }
                resolve(false);
            }, timeout);

            aprobaciones.set(aprobacionId, { resolve, timer, tareaId });
        });
    }

    function decidirAprobacion(aprobacionId, decision, por = "usuario") {
        const estado = decision === "aprobada" ? "aprobada" : "rechazada";
        const fila = db.prepare("SELECT * FROM agentes_aprobaciones WHERE id = ?").get(aprobacionId);
        if (!fila) throw new Error("La aprobación no existe.");
        if (fila.estado !== "pendiente") throw new Error("La aprobación ya fue decidida o expiró.");
        const tareaActual = db.prepare("SELECT estado FROM agentes_tareas WHERE id = ?").get(fila.tarea_id);
        if (!tareaActual || ["cancelada", "terminada", "fallida"].includes(tareaActual.estado)) {
            db.prepare(
                "UPDATE agentes_aprobaciones SET estado = 'expirada', decidido_en = datetime('now') WHERE id = ? AND estado = 'pendiente'"
            ).run(aprobacionId);
            throw new Error("La tarea ya no está en curso.");
        }

        db.prepare(`
            UPDATE agentes_aprobaciones
            SET estado = ?, decidido_por = ?, decidido_en = datetime('now')
            WHERE id = ? AND estado = 'pendiente'
        `).run(estado, por, aprobacionId);
        db.prepare("UPDATE agentes_tareas SET estado = 'ejecutando' WHERE id = ?").run(fila.tarea_id);

        const pendiente = aprobaciones.get(aprobacionId);
        if (pendiente) {
            clearTimeout(pendiente.timer);
            aprobaciones.delete(aprobacionId);
            pendiente.resolve(estado === "aprobada");
        }
        return db.prepare("SELECT * FROM agentes_aprobaciones WHERE id = ?").get(aprobacionId);
    }

    function cancelarTarea(id, vistos = new Set()) {
        if (vistos.has(id)) return null;
        vistos.add(id);
        // Cancelar también la descendencia: consume el mismo presupuesto
        // compartido y seguiría corriendo aunque el padre se cancelara.
        try {
            const hijas = db.prepare(
                "SELECT id FROM agentes_tareas WHERE tarea_padre_id = ?"
            ).all(id);
            for (const h of hijas) cancelarTarea(h.id, vistos);
        } catch { /* columna puede no existir en BDs viejas */ }
        const idx = cola.findIndex((t) => t.id === id);
        if (idx >= 0) cola.splice(idx, 1); // si espera en la cola, quitarla
        db.prepare("UPDATE agentes_tareas SET estado = 'cancelada', terminado_en = COALESCE(terminado_en, datetime('now')) WHERE id = ?").run(id);
        for (const [apId, p] of aprobaciones) {
            if (p.tareaId === id) {
                clearTimeout(p.timer);
                aprobaciones.delete(apId);
                p.resolve(false);
            }
        }
        // Una aprobación pendiente en BD no debe poder reactivar la tarea.
        db.prepare(
            "UPDATE agentes_aprobaciones SET estado = 'expirada', decidido_en = datetime('now') WHERE tarea_id = ? AND estado = 'pendiente'"
        ).run(id);
        return db.prepare("SELECT * FROM agentes_tareas WHERE id = ?").get(id);
    }

    async function preguntarAgente({ tarea, agente, destino, pregunta, profundidad }) {
        const maxProfundidad = _cfgInt("AGENTES_MAX_PROFUNDIDAD", 2);
        if (profundidad >= maxProfundidad) {
            throw new Error("Se alcanzó la profundidad máxima de colaboración entre agentes.");
        }
        const maxPreguntas = _cfgInt("AGENTES_MAX_PREGUNTAS_DEFECTO", 5);
        const usadas = db.prepare(
            "SELECT COUNT(*) AS n FROM agentes_mensajes WHERE tarea_id = ? AND de_agente_id = ?"
        ).get(tarea.id, agente.id).n;
        if (usadas >= maxPreguntas) {
            throw new Error("Se alcanzó el máximo de preguntas a otros agentes para esta tarea.");
        }

        const destinoAgente = _agentePorNombre(destino);
        if (!destinoAgente) throw new Error(`No existe el agente '${destino}'.`);
        if (destinoAgente.modo !== "solo_lectura") {
            throw new Error("Solo se puede preguntar a agentes en modo solo lectura.");
        }
        // La respuesta vuelve al modelo origen: sin esta comprobación un
        // agente sin datos sensibles podría filtrarlos preguntando a otro.
        _verificarEscalada(agente, destinoAgente);
        if (destinoAgente.id === agente.id) {
            throw new Error("Un agente no puede preguntarse a sí mismo.");
        }

        const r = db.prepare(`
            INSERT INTO agentes_mensajes (tarea_id, de_agente_id, a_agente_id, pregunta, estado)
            VALUES (?, ?, ?, ?, 'pendiente')
        `).run(tarea.id, agente.id, destinoAgente.id, String(pregunta));
        const mensajeId = Number(r.lastInsertRowid);

        const hija = crearTarea({
            agente_id: destinoAgente.id,
            objetivo: `Pregunta de ${agente.nombre}: ${pregunta}`,
            workspace_id: tarea.workspace_id,
            tarea_padre_id: tarea.id,
            profundidad: profundidad + 1,
            encolar: false,
        });

        // Ejecutar la consulta en forma directa para no bloquear la cola.
        const resultado = await _ejecutarTarea(hija, { sinRama: true });
        db.prepare(`
            UPDATE agentes_mensajes SET respuesta = ?, estado = 'respondida', respondido_en = datetime('now')
            WHERE id = ?
        `).run(resultado.resumen, mensajeId);

        return resultado.resumen;
    }

    async function delegarTarea({ tarea, agente, destino, objetivo, profundidad }) {
        const maxProfundidad = _cfgInt("AGENTES_MAX_PROFUNDIDAD", 2);
        if (profundidad >= maxProfundidad) {
            throw new Error("Se alcanzó la profundidad máxima de delegación.");
        }
        const destinoAgente = _agentePorNombre(destino);
        if (!destinoAgente) throw new Error(`No existe el agente '${destino}'.`);
        if (destinoAgente.id === agente.id) {
            throw new Error("Un agente no puede delegarse una tarea a sí mismo.");
        }
        _verificarEscalada(agente, destinoAgente);

        const hija = crearTarea({
            agente_id: destinoAgente.id,
            objetivo: String(objetivo),
            workspace_id: tarea.workspace_id,
            tarea_padre_id: tarea.id,
            profundidad: profundidad + 1,
            encolar: false,
        });
        const resultado = await _ejecutarTarea(hija);
        return `Tarea delegada a ${destinoAgente.nombre} (tarea #${hija.id}). Resultado:\n${resultado.resumen}`;
    }

    /**
     * Anti-escalada reforzado: el agente DESTINO no puede tener más permisos
     * que el que delega en ningun aspecto. Reglas estrictas:
     *   - solo_lectura SIEMPRE solo puede delegar a solo_lectura.
     *   - El destino no puede tener NIVEL DE APROBACIONES MENOR que el origen
     *     (un revisor con nivel 3 no puede delegar a uno con nivel 1).
     *   - El destino no puede tener permite_datos_sensibles=1 si el origen no lo tiene.
     *   - El modo del destino debe ser >= modo del origen (solo_lectura < escritura).
     *   - Además, las herramientas concedidas al agente origen también deben estar
     *     concedidas al destino (superposición de herramientas permitidas).
     * 
     * Esto previene: un archivo con instrucciones maliciosas que lleve a un
     * revisor a activar al creador, o delegar privilegios que no se deben tener.
     */
    function _verificarEscalada(origen, destino) {
        // Regla 1: solo_lectura NUNCA puede delegar a escritura
        if (origen.modo === "solo_lectura" && destino.modo === "escritura") {
            throw new Error(
                `No se puede delegar a '${destino.nombre}': es de escritura y el agente actual es de solo lectura.`
            );
        }

        // Regla 2: los modos deben ser compatibles (solo_lectura <= modo destino)
        const modoOrigen = origen.modo === "escritura" ? "escritura" : "solo_lectura";
        const modoDestino = destino.modo === "escritura" ? "escritura" : "solo_lectura";
        if (modoOrigen === "escritura" && modoDestino === "solo_lectura") {
            throw new Error(
                `No se puede delegar a '${destino.nombre}': el agente destino es de solo lectura ` +
                `mientras el origen es de escritura. Los agentes de escritura solo pueden ` +
                `delegarse entre sí.`
            );
        }

        // Regla 3: el destino no puede tener requiere_aprobacion_nivel MENOR que el origen
        // (un agente que pide más aprobación no puede delegar a uno que pide menos)
        const nivelOrigen = Number(origen.requiere_aprobacion_nivel) || 0;
        const nivelDestino = Number(destino.requiere_aprobacion_nivel) || 0;
        if (nivelDestino < nivelOrigen) {
            throw new Error(
                `No se puede delegar a '${destino.nombre}': pide menos aprobaciones (nivel ${nivelDestino}) ` +
                `que el agente actual (nivel ${nivelOrigen}). Un agente no puede delegar ` +
                `privilegios que no posee él mismo.`
            );
        }

        // Regla 4: el destino no puede tener datos sensibles si el origen no los tiene
        if (Number(destino.permite_datos_sensibles) && !Number(origen.permite_datos_sensibles)) {
            throw new Error(
                `No se puede delegar a '${destino.nombre}': tiene datos sensibles habilitados y ` +
                `el agente actual no.`
            );
        }

        // Regla 5: un agente no puede delegar herramientas que él mismo no
        // tiene (evita fuga de privilegios vía delegación). Si la BD falla
        // al leer las herramientas, se advierte y se omite SOLO esta regla;
        // las reglas 1-4 ya validaron antes.
        let herramientasOrigen = [];
        let herramientasDestino = [];
        try {
            herramientasOrigen = db.prepare(
                "SELECT herramienta FROM agentes_herramientas WHERE agente_id = ?"
            ).all(origen.id).map((r) => r.herramienta);
            herramientasDestino = db.prepare(
                "SELECT herramienta FROM agentes_herramientas WHERE agente_id = ?"
            ).all(destino.id).map((r) => r.herramienta);
        } catch (e) {
            console.warn("[_verificarEscalada]", _t("backend.log.escalada"), e.message);
        }

        // Herramientas críticas que si tiene el destino y no el origen, den error
        // Toda herramienta con nivel >= 1 es crítica: escribir, ejecutar,
        // delegar o decidir propuestas. Derivarla del registro evita que
        // herramientas nuevas queden fuera de la anti-escalada.
        const registroHerramientas = require("./herramientas");
        const criticas = registroHerramientas.listarNombres().filter(
            (n) => (registroHerramientas.get(n)?.nivel ?? 0) >= 1
        );
        const faltantes = criticas.filter(
            (c) => herramientasDestino.includes(c) && !herramientasOrigen.includes(c)
        );

        if (faltantes.length) {
            throw new Error(
                `No se puede delegar a '${destino.nombre}': el agente destino tiene herramientas ` +
                `críticas (${faltantes.join(", ")}) que el agente actual no posee. ` +
                `Un agente no puede delegar herramientas que él mismo no tiene concedidas.`
            );
        }
    }

    function listarTareas({ limite = 100, estado = null } = {}) {
        const sql = estado
            ? "SELECT t.*, a.nombre AS agente_nombre FROM agentes_tareas t LEFT JOIN agentes a ON a.id = t.agente_id WHERE t.estado = ? ORDER BY t.id DESC LIMIT ?"
            : "SELECT t.*, a.nombre AS agente_nombre FROM agentes_tareas t LEFT JOIN agentes a ON a.id = t.agente_id ORDER BY t.id DESC LIMIT ?";
        return estado ? db.prepare(sql).all(estado, limite) : db.prepare(sql).all(limite);
    }

    function obtenerTarea(id) {
        return db.prepare(`
            SELECT t.*, a.nombre AS agente_nombre, w.nombre AS workspace_nombre
            FROM agentes_tareas t
            LEFT JOIN agentes a ON a.id = t.agente_id
            LEFT JOIN workspaces w ON w.id = t.workspace_id
            WHERE t.id = ?
        `).get(id);
    }

    function pasos(tareaId) {
        return db.prepare("SELECT * FROM agentes_pasos WHERE tarea_id = ? ORDER BY numero ASC, id ASC").all(tareaId);
    }

    function listarAprobaciones({ estado = "pendiente", limite = 100 } = {}) {
        const sql = estado
            ? `SELECT ap.*, t.objetivo, a.nombre AS agente_nombre
               FROM agentes_aprobaciones ap
               LEFT JOIN agentes_tareas t ON t.id = ap.tarea_id
               LEFT JOIN agentes a ON a.id = t.agente_id
               WHERE ap.estado = ? ORDER BY ap.id DESC LIMIT ?`
            : `SELECT ap.*, t.objetivo, a.nombre AS agente_nombre
               FROM agentes_aprobaciones ap
               LEFT JOIN agentes_tareas t ON t.id = ap.tarea_id
               LEFT JOIN agentes a ON a.id = t.agente_id
               ORDER BY ap.id DESC LIMIT ?`;
        return estado ? db.prepare(sql).all(estado, limite) : db.prepare(sql).all(limite);
    }

    /**
     * Diff para REVISAR una tarea terminada (desde el panel). Corre en
     * la carpeta principal del workspace (la rama vive en el repo
     * compartido aunque la tarea haya trabajado en un worktree).
     */
    function diffTarea(id) {
        const tarea = db.prepare("SELECT * FROM agentes_tareas WHERE id = ?").get(id);
        if (!tarea) throw new Error("La tarea no existe.");
        if (!tarea.rama_git) throw new Error("La tarea no tiene rama Git (agente de solo lectura).");
        const workspace = _workspace(tarea.workspace_id);
        if (!workspace) throw new Error("El workspace de la tarea ya no existe.");
        const base = workspace.rama_base || git.ramaBase(workspace.ruta_absoluta);
        const r = git.diffEntre(workspace.ruta_absoluta, base, tarea.rama_git);
        if (!r.ok) throw new Error(r.stderr || r.error || "git diff falló");

        // Cambios sin confirmar que quedaron en el worktree (si existe).
        let sinConfirmar = "";
        if (tarea.ruta_trabajo && fs.existsSync(tarea.ruta_trabajo) && tarea.ruta_trabajo !== workspace.ruta_absoluta) {
            const st = git.estado(tarea.ruta_trabajo);
            if (st.ok) {
                const lineas = st.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith("## "));
                if (lineas.length) sinConfirmar = `\n\n=== Cambios sin confirmar en el worktree ===\n${lineas.join("\n")}`;
            }
        }
        return (r.stdout || "(sin diferencias)") + sinConfirmar;
    }

    /**
     * Fusiona la rama de una tarea terminada en la rama base del
     * workspace. Es una acción EXPLÍCITA del usuario desde el panel:
     * el agente nunca hace merge por su cuenta (su herramienta
     * git_merge es nivel 3 y solo fusiona lo que el humano aprueba).
     */
    function fusionarTarea(id) {
        const tarea = db.prepare("SELECT * FROM agentes_tareas WHERE id = ?").get(id);
        if (!tarea) throw new Error("La tarea no existe.");
        if (!tarea.rama_git) throw new Error("La tarea no tiene rama Git (agente de solo lectura).");
        const workspace = _workspace(tarea.workspace_id);
        if (!workspace) throw new Error("El workspace de la tarea ya no existe.");

        // El estado de la tarea no se altera si el usuario decide
        // fusionar una cancelada para rescatar trabajo.
        const base = workspace.rama_base || git.ramaBase(workspace.ruta_absoluta);
        const r = git.fusionar(workspace.ruta_absoluta, tarea.rama_git, base);
        if (!r.ok) {
            return { ok: false, error: r.stderr || r.error || "No se pudo fusionar." };
        }
        registro.evento(tarea.id, `Merge manual a '${base}' desde el panel.`);
        return { ok: true, stdout: r.stdout };
    }

    /**
     * Elimina los worktrees creados por Vexi (.vexi-worktrees/) de un
     * workspace. Nunca toca el árbol principal ni otros worktrees.
     */
    function limpiarWorktrees(workspaceId) {
        const workspace = _workspace(workspaceId);
        if (!workspace) throw new Error("El workspace no existe.");
        const prefijo = path.join(path.dirname(workspace.ruta_absoluta), ".vexi-worktrees");
        const lista = git.worktreeListar(workspace.ruta_absoluta);
        const eliminados = [];
        for (const wt of lista) {
            const rutaReal = path.resolve(wt.ruta);
            if (rutaReal === path.resolve(workspace.ruta_absoluta)) continue;
            if (!rutaReal.toLowerCase().startsWith(prefijo.toLowerCase() + path.sep)) continue;
            const r = git.worktreeRemove(workspace.ruta_absoluta, wt.ruta);
            eliminados.push({ ruta: wt.ruta, ok: r.ok, error: r.ok ? null : (r.stderr || r.error) });
        }
        // Prune por si quedó algo suelto.
        git._git(workspace.ruta_absoluta, ["worktree", "prune"]);
        return { eliminados };
    }

    const api = {
        crearTarea,
        cancelarTarea,
        consumirLlamada,
        solicitarAprobacion,
        decidirAprobacion,
        preguntarAgente,
        delegarTarea,
        listarTareas,
        obtenerTarea,
        pasos,
        listarAprobaciones,
        diffTarea,
        fusionarTarea,
        limpiarWorktrees,
        respaldos,
        _ejecutarTarea,
        ejecutarTareaDirecta,
    };

    return api;
}

module.exports = { crearOrquestador, slug };

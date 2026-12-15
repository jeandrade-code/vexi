/**
 * SERVICIO DE AGENTES DE VEXI — HTTP 127.0.0.1 (puerto configurable)
 *
 * Hermano de cerebro (:4000) y vexIA (:3000). Es el único lugar donde
 * se ejecutan herramientas de agente. Los proveedores de IA solo
 * proponen; este servicio valida y ejecuta.
 */
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");

function _express() {
    try {
        return require("express");
    } catch {
        return require(path.join(__dirname, "..", "admin", "node_modules", "express"));
    }
}

const express = _express();
const rutas = require(path.join(__dirname, "..", "..", "rutas"));
const defaults = require(path.join(__dirname, "..", "..", "config-defaults"));
const db = require(path.join(rutas.DB_DIR, "db"));
const { crearRegistro } = require("./registro");
const { crearOrquestador } = require("./orquestador");
const { crearServicioEquipo } = require("./equipo");
const { listarNombres, get } = require("./herramientas");
const { listarPlantillas, getDefault } = require(path.join(rutas.DB_DIR, "agentes", "motor"));
const jaula = require("./jaula");
const { normalizarDecision, normalizarModo, configuracionModo } = require("./modos-chat");
const i18nServicio = require(path.join(rutas.DB_DIR, "i18n-servicio"));
const _t = (clave, params = {}) => i18nServicio.t(clave, params);

function puertoAgentes() {
    const configurado = db.prepare(
        "SELECT valor FROM configuracion WHERE clave = 'AGENTES_PORT'"
    ).get()?.valor;
    return Number(
        process.env.AGENTES_PORT || configurado || defaults.ports.AGENTES_PORT
    );
}

const registro = crearRegistro({ db, rutas });
const orquestador = crearOrquestador({ db, rutas, registro });
const equipo = crearServicioEquipo({ db, rutas, registro, orquestador });
orquestador.equipo = equipo;
const app = express();

const HERRAMIENTAS_EQUIPO = [
    "crear_subagente", "proponer_tarea", "listar_propuestas", "decidir_propuesta", "actualizar_plan",
];

function _asegurarHerramientasEquipo(agenteId) {
    const ins = db.prepare("INSERT OR IGNORE INTO agentes_herramientas (agente_id, herramienta) VALUES (?, ?)");
    for (const h of HERRAMIENTAS_EQUIPO) {
        try { ins.run(agenteId, h); } catch { /* herramienta no registrada */ }
    }
}

function _asegurarAgentePrincipal() {
    try {
        const existente = db.prepare("SELECT id FROM agentes WHERE nombre = 'Vexi'").get();
        if (existente) {
            _asegurarHerramientasEquipo(existente.id);
            return existente.id;
        }
        const motor = require(path.join(rutas.DB_DIR, "agentes", "motor"));
        const plantilla = (motor.listarPlantillas() || []).find((p) => p.nombre === "Creador de proyectos") || (motor.listarPlantillas() || [])[0];
        if (!plantilla) return null;
        const r = db.prepare(`
            INSERT OR IGNORE INTO agentes
                (nombre, descripcion, activo, modo, max_pasos, max_preguntas,
                 requiere_aprobacion_nivel, permite_datos_sensibles, iniciable_por_voz, plan_obligatorio)
            VALUES (?, ?, 1, 'escritura', 40, 5, 2, 0, 0, 0)
        `).run("Vexi", plantilla.descripcion || "Agente principal del Chat con IA.");
        const agente = db.prepare("SELECT id FROM agentes WHERE nombre = 'Vexi'").get();
        if (!agente) return null;
        // Prompts
        for (const idioma of (motor.idiomasDisponibles ? motor.idiomasDisponibles(plantilla.id) : ["es"])) {
            const prompt = motor.getDefault(plantilla.id, idioma);
            if (prompt) {
                db.prepare(`
                    INSERT INTO agentes_prompts (agente_id, idioma, prompt_sistema) VALUES (?, ?, ?)
                    ON CONFLICT(agente_id, idioma) DO UPDATE SET prompt_sistema = excluded.prompt_sistema
                `).run(agente.id, idioma, prompt);
            }
        }
        // Herramientas: todas las del creador + documentos + equipo
        const herramientas = (plantilla.herramientas || []).concat([
            "leer_documento", "buscar_en_documentos", ...HERRAMIENTAS_EQUIPO,
        ]);
        const insertH = db.prepare("INSERT OR IGNORE INTO agentes_herramientas (agente_id, herramienta) VALUES (?, ?)");
        for (const h of herramientas) {
            try { insertH.run(agente.id, h); } catch { /* ignore */ }
        }
        return agente.id;
    } catch (e) {
        console.error("[agentes]", _t("backend.log.agente_principal"), e.message);
        return null;
    }
}

app.use(express.json({ limit: "10mb" }));

// ────────────────────────────────────────────────────────────
// TOKEN POR ARRANQUE + VALIDACIÓN DE HOST
//
// El servicio escucha en 127.0.0.1, pero cualquier proceso local (o
// una página del navegador) puede llamarlo si no hay nada más. Con el
// token de un solo uso por arranque, un comando de agente o un script
// malicioso NO puede aprobar sus propias acciones ni crear tareas.
// El panel (proxy) y la acción de voz leen el token del archivo
// data/agentes/agents.token. /health queda abierto (sin secretos).
// ────────────────────────────────────────────────────────────
const TOKEN = process.env.AGENTES_TOKEN || crypto.randomBytes(24).toString("hex");

function _escribirToken() {
    try {
        fs.mkdirSync(rutas.AGENTS_DATA_DIR, { recursive: true });
        fs.writeFileSync(path.join(rutas.AGENTS_DATA_DIR, "agents.token"), TOKEN, "utf8");
    } catch { /* sin archivo de token, el proxy no podrá llamar */ }
}

function _timingSafe(a, b) {
    const ba = Buffer.from(String(a || ""));
    const bb = Buffer.from(String(b || ""));
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
}

app.use((req, res, next) => {
    // 1) Solo Host localhost (evita rebinding DNS desde el navegador).
    const host = String(req.headers.host || "").toLowerCase();
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) {
        return res.status(403).json({ error: _t("chat.error.host_no_permitido") });
    }
    // 2) Token en todo menos /health.
    if (req.path !== "/health") {
        const header = req.headers["x-vexi-token"];
        const bearer = String(req.headers.authorization || "").match(/^Bearer\s+(.+)$/i)?.[1];
        const dado = header || bearer || "";
        if (!dado || !_timingSafe(dado, TOKEN)) {
            return res.status(401).json({ error: _t("backend.err.token") });
        }
    }
    next();
});

function _num(v, defecto = null) {
    const n = Number(v);
    return Number.isFinite(n) ? n : defecto;
}

function _agenteCompleto(id) {
    const agente = db.prepare("SELECT * FROM agentes WHERE id = ?").get(id);
    if (!agente) return null;
    return {
        ...agente,
        prompts: Object.fromEntries(
            db.prepare("SELECT idioma, prompt_sistema FROM agentes_prompts WHERE agente_id = ?").all(id)
                .map((p) => [p.idioma, p.prompt_sistema])
        ),
        herramientas: db.prepare(
            "SELECT herramienta FROM agentes_herramientas WHERE agente_id = ? ORDER BY herramienta"
        ).all(id).map((h) => h.herramienta),
        proveedores: db.prepare(`
            SELECT ap.*, p.nombre AS proveedor_nombre, p.formato, p.modelo AS proveedor_modelo
            FROM agentes_proveedores ap
            JOIN proveedores_ia p ON p.id = ap.proveedor_id
            WHERE ap.agente_id = ?
            ORDER BY ap.orden ASC
        `).all(id),
        comandos: db.prepare(
            "SELECT * FROM agentes_comandos_permitidos WHERE agente_id = ? ORDER BY ejecutable"
        ).all(id),
    };
}

function _validarAgente(body) {
    const nombre = String(body?.nombre || "").trim();
    if (!/^[\p{L}\p{N}._ -]{2,60}$/u.test(nombre)) {
        throw new Error("El nombre debe tener 2-60 caracteres: letras, números, espacio, punto, guion o guion bajo.");
    }
    const modo = body.modo === "escritura" ? "escritura" : "solo_lectura";
    const workspaceId = body.workspace_id == null || body.workspace_id === "" ? null : _num(body.workspace_id);
    if (workspaceId != null) {
        const ws = db.prepare("SELECT id FROM workspaces WHERE id = ?").get(workspaceId);
        if (!ws) throw new Error("El workspace indicado no existe.");
    }
    return { nombre, modo, workspaceId };
}

function _guardarRelaciones(agenteId, body) {
    const prompts = body.prompts && typeof body.prompts === "object" ? body.prompts : {};
    for (const idioma of ["es", "en"]) {
        const texto = String(prompts[idioma] || "").trim();
        if (!texto) continue;
        db.prepare(`
            INSERT INTO agentes_prompts (agente_id, idioma, prompt_sistema) VALUES (?, ?, ?)
            ON CONFLICT(agente_id, idioma) DO UPDATE SET prompt_sistema = excluded.prompt_sistema
        `).run(agenteId, idioma, texto);
    }

    if (Array.isArray(body.herramientas)) {
        db.prepare("DELETE FROM agentes_herramientas WHERE agente_id = ?").run(agenteId);
        const insertar = db.prepare(
            "INSERT OR IGNORE INTO agentes_herramientas (agente_id, herramienta) VALUES (?, ?)"
        );
        for (const h of body.herramientas) {
            if (get(String(h))) insertar.run(agenteId, String(h));
        }
    }

    if (Array.isArray(body.proveedores)) {
        db.prepare("DELETE FROM agentes_proveedores WHERE agente_id = ?").run(agenteId);
        const insertar = db.prepare(`
            INSERT OR IGNORE INTO agentes_proveedores
                (agente_id, proveedor_id, orden, modelo, rol)
            VALUES (?, ?, ?, ?, ?)
        `);
        let orden = 0;
        for (const p of body.proveedores) {
            const proveedorId = _num(p.proveedor_id);
            if (!proveedorId) continue;
            const existe = db.prepare("SELECT id FROM proveedores_ia WHERE id = ?").get(proveedorId);
            if (!existe) continue;
            const rol = ["principal", "respaldo", "local"].includes(p.rol) ? p.rol : "principal";
            insertar.run(agenteId, proveedorId, Number.isFinite(Number(p.orden)) ? Number(p.orden) : orden++, p.modelo || null, rol);
        }
    }

    if (Array.isArray(body.comandos)) {
        db.prepare("DELETE FROM agentes_comandos_permitidos WHERE agente_id = ?").run(agenteId);
        const insertar = db.prepare(`
            INSERT INTO agentes_comandos_permitidos
                (agente_id, ejecutable, patron_args, nivel, activo)
            VALUES (?, ?, ?, ?, 1)
        `);
        for (const c of body.comandos) {
            const ejecutable = String(c.ejecutable || "").trim();
            if (!ejecutable) continue;
            insertar.run(
                agenteId,
                ejecutable,
                String(c.patron_args || "*"),
                Number(c.nivel) === 3 ? 3 : 2
            );
        }
    }
}

// ────────────────────────────────────────────────────────────
// HEALTH / ESTADO
// ────────────────────────────────────────────────────────────
app.get("/health", (req, res) => {
    let agentes = 0, tareas = 0, aprobaciones = 0;
    try {
        if (db.dbExiste && db.dbExiste()) {
            agentes = db.prepare("SELECT COUNT(*) AS n FROM agentes").get()?.n || 0;
            tareas = db.prepare("SELECT COUNT(*) AS n FROM agentes_tareas").get()?.n || 0;
            aprobaciones = db.prepare(
                "SELECT COUNT(*) AS n FROM agentes_aprobaciones WHERE estado = 'pendiente'"
            ).get()?.n || 0;
        }
    } catch { /* BD no disponible */ }
    res.json({
        ok: true,
        servicio: "vexi-agentes",
        puerto: puertoAgentes(),
        db: rutas.DB_PATH,
        dbExiste: db.dbExiste ? db.dbExiste() : false,
        agentes,
        tareas,
        aprobaciones_pendientes: aprobaciones,
    });
});

// ────────────────────────────────────────────────────────────
// HERRAMIENTAS Y PROVEEDORES
// ────────────────────────────────────────────────────────────
app.get("/herramientas", (req, res) => {
    let filas = [];
    try {
        filas = db.prepare("SELECT * FROM herramientas ORDER BY nivel ASC, nombre ASC").all();
    } catch { /* tabla no existe */ }

    if (!filas.length) {
        filas = listarNombres().map((nombre) => {
            const h = get(nombre);
            return {
                nombre,
                nivel: h.nivel,
                descripcion_i18n: JSON.stringify(h.descripcion),
                esquema_args: JSON.stringify(h.esquema),
            };
        });
    }

    res.json({
        herramientas: filas.map((f) => ({
            ...f,
            descripcion_i18n: (() => {
                try { return JSON.parse(f.descripcion_i18n || "{}"); }
                catch { return { es: f.nombre, en: f.nombre }; }
            })(),
        })),
    });
});

app.get("/proveedores", (req, res) => {
    const filas = db.prepare(`
        SELECT id, nombre, tipo, formato, modelo, activo, orden, timeout_ms
        FROM proveedores_ia ORDER BY orden ASC, id ASC
    `).all();
    res.json({ proveedores: filas });
});

app.get("/capacidades", (req, res) => {
    try {
        const capacidades = require("./capacidades");
        capacidades.detectarTodos(db);
        res.json({ capacidades: capacidades.listar(db) });
    } catch (e) { res.status(400).json({ error: e.message }); }
});

app.post("/capacidades/sondear", async (req, res) => {
    try {
        const r = await require("./capacidades").sondear(db, req.body?.proveedor_id, req.body?.modelo, {
            timeoutMs: Number(req.body?.timeout_ms) || 5000,
        });
        res.json({ ok: true, capacidad: r });
    } catch (e) { res.status(400).json({ error: e.message, codigo: e.codigo }); }
});

app.get("/plantillas", (req, res) => {
    const idioma = req.query.idioma === "en" ? "en" : "es";
    res.json({
        plantillas: listarPlantillas().map((p) => ({
            ...p,
            prompt: getDefault(p.id, idioma),
        })),
    });
});

// ────────────────────────────────────────────────────────────
// WORKSPACES
// ────────────────────────────────────────────────────────────

/**
 * Un workspace tiene que estar FUERA de la instalación de Vexi y no
 * puede CONTENER carpetas protegidas. Solo bloquear "dentro de data\"
 * no alcanza: un workspace en la raíz de Vexi (o en C:\) contiene data\ y podría
 * tocar la BD, y un workspace en C:\ dispararía git init + add -A
 * sobre media unidad.
 */
function _validarRutaWorkspace(absoluta) {
    return jaula.validarWorkspace(absoluta, {
        dataDir: rutas.DATA_DIR,
        vexiRoot: rutas.ROOT,
    });
}

app.get("/workspaces", (req, res) => {
    res.json({ workspaces: db.prepare("SELECT * FROM workspaces ORDER BY nombre").all() });
});

app.post("/workspaces", (req, res) => {
    try {
        const nombre = String(req.body?.nombre || "").trim();
        const ruta = String(req.body?.ruta_absoluta || "").trim();
        if (!/^[a-zA-Z0-9._-]{2,60}$/.test(nombre)) throw new Error("Nombre de workspace inválido.");
        if (!ruta) throw new Error("Falta ruta_absoluta.");
        const absoluta = path.resolve(ruta);
        _validarRutaWorkspace(absoluta);
        fs.mkdirSync(absoluta, { recursive: true });

        const esRepo = require("./git").esRepo(absoluta);
        const base = req.body?.rama_base || (esRepo ? require("./git").ramaBase(absoluta) : "main");
        const r = db.prepare(`
            INSERT INTO workspaces (nombre, ruta_absoluta, es_repo_git, rama_base, activo)
            VALUES (?, ?, ?, ?, 1)
        `).run(nombre, absoluta, esRepo ? 1 : 0, String(base));
        res.status(201).json({
            workspace: db.prepare("SELECT * FROM workspaces WHERE id = ?").get(Number(r.lastInsertRowid)),
        });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

app.put("/workspaces/:id", (req, res) => {
    try {
        const id = Number(req.params.id);
        const actual = db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id);
        if (!actual) return res.status(404).json({ error: _t("backend.err.workspace_faltante") });
        const nombre = String(req.body?.nombre || actual.nombre).trim();
        const ruta = String(req.body?.ruta_absoluta || actual.ruta_absoluta).trim();
        const absoluta = path.resolve(ruta);
        _validarRutaWorkspace(absoluta);
        const esRepo = require("./git").esRepo(absoluta);
        db.prepare(`
            UPDATE workspaces SET nombre = ?, ruta_absoluta = ?, es_repo_git = ?, rama_base = ?, activo = ?
            WHERE id = ?
        `).run(
            nombre,
            absoluta,
            esRepo ? 1 : 0,
            String(req.body?.rama_base || actual.rama_base),
            req.body?.activo === 0 ? 0 : 1,
            id
        );
        res.json({ workspace: db.prepare("SELECT * FROM workspaces WHERE id = ?").get(id) });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

app.delete("/workspaces/:id", (req, res) => {
    try {
        const id = Number(req.params.id);
        const usados = db.prepare("SELECT COUNT(*) AS n FROM agentes WHERE workspace_id = ?").get(id).n;
        if (usados) return res.status(409).json({ error: _t("backend.err.workspace_en_uso") });
        db.prepare("DELETE FROM workspaces WHERE id = ?").run(id);
        res.json({ ok: true });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// Limpieza de worktrees creados por Vexi para este workspace.
app.post("/workspaces/:id/limpiar-worktrees", (req, res) => {
    try {
        const r = orquestador.limpiarWorktrees(Number(req.params.id));
        res.json({ ok: true, ...r });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// ────────────────────────────────────────────────────────────
// AGENTES (CRUD)
// ────────────────────────────────────────────────────────────
app.get("/agentes", (req, res) => {
    const filas = db.prepare(`
        SELECT a.*, w.nombre AS workspace_nombre,
               (SELECT COUNT(*) FROM agentes_herramientas h WHERE h.agente_id = a.id) AS total_herramientas
        FROM agentes a
        LEFT JOIN workspaces w ON w.id = a.workspace_id
        ORDER BY a.nombre
    `).all();
    res.json({ agentes: filas });
});

app.get("/agentes/:id", (req, res) => {
    const agente = _agenteCompleto(Number(req.params.id));
    if (!agente) return res.status(404).json({ error: _t("backend.err.agente_faltante") });
    res.json({ agente });
});

app.post("/agentes", (req, res) => {
    try {
        const { nombre, modo, workspaceId } = _validarAgente(req.body);
        let id;
        db.exec("BEGIN");
        try {
            const r = db.prepare(`
                INSERT INTO agentes
                    (nombre, descripcion, activo, workspace_id, modo, max_pasos, max_preguntas,
                     requiere_aprobacion_nivel, permite_datos_sensibles, iniciable_por_voz, plan_obligatorio)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                nombre,
                String(req.body?.descripcion || ""),
                req.body?.activo === 0 ? 0 : 1,
                workspaceId,
                modo,
                Math.max(1, _num(req.body?.max_pasos, 25)),
                Math.max(0, _num(req.body?.max_preguntas, 5)),
                Math.max(0, _num(req.body?.requiere_aprobacion_nivel, 3)),
                req.body?.permite_datos_sensibles ? 1 : 0,
                req.body?.iniciable_por_voz ? 1 : 0,
                req.body?.plan_obligatorio ? 1 : 0
            );
            id = Number(r.lastInsertRowid);
            _guardarRelaciones(id, req.body || {});
            db.exec("COMMIT");
        } catch (e) {
            db.exec("ROLLBACK");
            throw e;
        }
        res.status(201).json({ agente: _agenteCompleto(id) });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

app.put("/agentes/:id", (req, res) => {
    try {
        const id = Number(req.params.id);
        const actual = db.prepare("SELECT * FROM agentes WHERE id = ?").get(id);
        if (!actual) return res.status(404).json({ error: _t("backend.err.agente_faltante") });

        // PUT PARCIAL: los campos que no vienen en el body conservan su
        // valor actual. Así un PUT que solo cambia el prompt no
        // reactiva el agente ni resetea límites.
        const fusion = { ...actual };
        const body = req.body || {};
        for (const clave of [
            "nombre", "descripcion", "activo", "workspace_id", "modo",
            "max_pasos", "max_preguntas", "requiere_aprobacion_nivel",
            "permite_datos_sensibles", "iniciable_por_voz", "plan_obligatorio",
        ]) {
            if (clave in body) fusion[clave] = body[clave];
        }
        const { nombre, modo, workspaceId } = _validarAgente(fusion);

        db.exec("BEGIN");
        try {
            db.prepare(`
                UPDATE agentes SET
                    nombre = ?, descripcion = ?, activo = ?, workspace_id = ?, modo = ?,
                    max_pasos = ?, max_preguntas = ?, requiere_aprobacion_nivel = ?,
                    permite_datos_sensibles = ?, iniciable_por_voz = ?, plan_obligatorio = ?,
                    actualizado_en = datetime('now')
                WHERE id = ?
            `).run(
                nombre,
                String(fusion.descripcion ?? ""),
                fusion.activo === 0 ? 0 : 1,
                workspaceId,
                modo,
                Math.max(1, _num(fusion.max_pasos, 25)),
                Math.max(0, _num(fusion.max_preguntas, 5)),
                Math.max(0, _num(fusion.requiere_aprobacion_nivel, 3)),
                fusion.permite_datos_sensibles ? 1 : 0,
                fusion.iniciable_por_voz ? 1 : 0,
                fusion.plan_obligatorio ? 1 : 0,
                id
            );
            // Las relaciones (prompts/herramientas/proveedores/comandos)
            // solo se reemplazan si el grupo viene en el body.
            _guardarRelaciones(id, body);
            db.exec("COMMIT");
        } catch (e) {
            db.exec("ROLLBACK");
            throw e;
        }
        res.json({ agente: _agenteCompleto(id) });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

app.delete("/agentes/:id", (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            res.status(400).json({ error: _t("backend.err.id_agente") });
            return;
        }
        // Los cascades de BD no borran los archivos .bak en disco.
        orquestador.respaldos.purgarAgente(id);
        db.prepare("DELETE FROM agentes WHERE id = ?").run(id);
        res.json({ ok: true });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// ────────────────────────────────────────────────────────────
// TAREAS
// ────────────────────────────────────────────────────────────
app.get("/tareas", (req, res) => {
    const estado = req.query.estado || null;
    const limite = Math.min(Math.max(_num(req.query.limite, 100), 1), 500);
    res.json({ tareas: orquestador.listarTareas({ limite, estado }) });
});

app.post("/tareas", (req, res) => {
    try {
        let agenteId = _num(req.body?.agente_id);
        if (!agenteId && req.body?.agente) {
            const pedido = String(req.body.agente);
            const fila = db.prepare("SELECT id FROM agentes WHERE nombre = ?").get(pedido)
                || db.prepare("SELECT id FROM agentes WHERE id = ?").get(Number(pedido));
            agenteId = fila?.id || null;
        }
        if (!agenteId) throw new Error("Falta agente_id o agente.");
        const tarea = orquestador.crearTarea({
            agente_id: agenteId,
            objetivo: String(req.body?.objetivo || ""),
            workspace_id: req.body?.workspace_id ? _num(req.body.workspace_id) : null,
        });
        res.status(202).json({ tarea });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

app.get("/tareas/:id", (req, res) => {
    const tarea = orquestador.obtenerTarea(Number(req.params.id));
    if (!tarea) return res.status(404).json({ error: _t("backend.err.tarea_faltante") });
    res.json({ tarea, pasos: orquestador.pasos(Number(req.params.id)) });
});

app.get("/tareas/:id/pasos", (req, res) => {
    res.json({ pasos: orquestador.pasos(Number(req.params.id)) });
});

app.post("/tareas/:id/cancelar", (req, res) => {
    const tarea = orquestador.cancelarTarea(Number(req.params.id));
    if (!tarea) return res.status(404).json({ error: _t("backend.err.tarea_faltante") });
    res.json({ tarea });
});

// Revisión del trabajo: diff de la rama de la tarea contra la base.
app.get("/tareas/:id/diff", (req, res) => {
    try {
        const diff = orquestador.diffTarea(Number(req.params.id));
        res.json({ diff });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// Fusionar la rama de la tarea en la base (decisión humana del panel).
app.post("/tareas/:id/fusionar", (req, res) => {
    try {
        const r = orquestador.fusionarTarea(Number(req.params.id));
        if (!r.ok) return res.status(400).json({ error: r.error });
        res.json({ ok: true, salida: r.stdout || "" });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// ────────────────────────────────────────────────────────────
// APROBACIONES
// ────────────────────────────────────────────────────────────
// normalizarDecision viene de ./modos-chat: las dos UIs envían
// "permitir"/"rechazar" y el historial usa "aprobada"/"rechazada".

app.get("/aprobaciones", (req, res) => {
    const estado = req.query.estado === "todas" ? null : (req.query.estado || "pendiente");
    res.json({ aprobaciones: orquestador.listarAprobaciones({ estado }) });
});

app.post("/aprobaciones/:id/decidir", (req, res) => {
    try {
        const decision = normalizarDecision(req.body?.decision);
        if (!decision) return res.status(400).json({ error: _t("backend.err.decision") });
        const aprobacion = orquestador.decidirAprobacion(
            Number(req.params.id),
            decision,
            String(req.body?.por || "usuario")
        );
        res.json({ aprobacion });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// ============================================================
// CHAT CON IA: turno del agente principal (SSE)
// ============================================================
app.post("/chat/turno", async (req, res) => {
    const texto = String(req.body?.texto || "").trim();
    const espacioId = Number(req.body?.espacio_id);
    const cfgModo = String(
        db.prepare("SELECT valor FROM configuracion WHERE clave = 'AGENTES_MODO_DEFECTO'").get()?.valor || "preguntar"
    ).toLowerCase();
    const modoAgente = normalizarModo(req.body?.modo_agente, cfgModo);

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    if (res.socket) res.socket.setNoDelay(true);
    if (typeof res.flushHeaders === "function") res.flushHeaders();
    const enviar = (obj) => { try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { /* cerrada */ } };

    if (!texto) { enviar({ type: "error", error: _t("backend.err.mensaje_vacio") }); res.end(); return; }

    const espacio = db.prepare("SELECT * FROM workspaces WHERE id = ?").get(espacioId);
    if (!espacio) { enviar({ type: "error", error: _t("backend.err.espacio_faltante") }); res.end(); return; }

    const agenteId = _asegurarAgentePrincipal();
    if (!agenteId) { enviar({ type: "error", error: _t("backend.err.sin_agente") }); res.end(); return; }

    // El modo se aplica SOLO a esta tarea (ver orquestador._ejecutarTarea):
    // antes se UPDATEaba el agente global y dos turnos concurrentes con
    // modos distintos se pisaban, además de cambiar la configuración del
    // agente principal para siempre.
    const { modoEjecucion, nivelAprobacion } = configuracionModo(modoAgente);

    let tarea;

    // Eventos enriquecidos del registro (plan, cambios, equipo, propuestas).
    const cancelarSuscripcion = registro.suscribir((ev) => {
        if (ev.tareaId !== undefined && ev.tareaId !== tarea?.id) return;
        enviar(ev);
    });
    try {
        tarea = orquestador.crearTarea({
            agente_id: agenteId, objetivo: texto, workspace_id: espacio.id, encolar: false,
            chat_id: Number(req.body?.chat_id) || null,
        });
    } catch (e) {
        cancelarSuscripcion();
        enviar({ type: "error", error: e.message }); res.end(); return;
    }

    enviar({ type: "agente_estado", tareaId: tarea.id, estado: "en_cola" });

    const promesa = orquestador.ejecutarTareaDirecta(tarea, {
        modo: modoEjecucion, nivelAprobacion,
    }).catch((e) => ({ estado: "fallida", resumen: e.message }));

    let ultimoPasoId = 0;
    let terminado = false;
    while (!terminado) {
        try {
            const pasos = db.prepare("SELECT * FROM agentes_pasos WHERE tarea_id = ? AND id > ? ORDER BY id ASC").all(tarea.id, ultimoPasoId);
            for (const p of pasos) {
                ultimoPasoId = p.id;
                enviar({
                    type: "agente_paso",
                    tareaId: tarea.id,
                    numero: p.numero,
                    herramienta: p.herramienta,
                    resumen: (p.resultado || p.error || "").slice(0, 500),
                    ok: p.ok === 1,
                });
            }
        } catch { /* ignore */ }

        const t = db.prepare("SELECT estado, resumen_final FROM agentes_tareas WHERE id = ?").get(tarea.id);
        if (t && t.estado === "esperando_aprobacion") {
            try {
                const apr = db.prepare("SELECT * FROM agentes_aprobaciones WHERE tarea_id = ? AND estado = 'pendiente' ORDER BY id DESC LIMIT 1").get(tarea.id);
                if (apr) enviar({ type: "agente_aprobacion", aprobacionId: apr.id, accion: apr.accion, detalle: apr.detalle });
            } catch { /* ignore */ }
        }

        if (t && (t.estado === "terminada" || t.estado === "fallida" || t.estado === "cancelada" || t.estado === "limite_alcanzado")) {
            terminado = true;
            if (t.estado === "terminada") {
                const resumen = t.resumen_final || "";
                if (resumen) enviar({ type: "chunk", text: resumen });
                enviar({ type: "fin", proveedor: null, respuesta: resumen, archivos: [] });
            } else {
                enviar({ type: "error", error: t.resumen_final || "La tarea falló." });
            }
            break;
        }
        await new Promise((r) => setTimeout(r, 400));
    }
    try { await promesa; } catch { /* ignore */ }
    cancelarSuscripcion();
    try { res.end(); } catch { /* ignore */ }
});

// ============================================================
// CHAT CON IA: cambios/deshacer, equipo y propuestas
// ============================================================
app.get("/chats/:id/cambios", (req, res) => {
    try {
        const filas = db.prepare(`
            SELECT c.* FROM agentes_cambios c
            JOIN agentes_tareas t ON t.id = c.tarea_id
            WHERE t.chat_id = ? AND c.deshecho = 0
            ORDER BY c.id DESC LIMIT 200
        `).all(req.params.id);
        res.json({ cambios: filas });
    } catch (e) { res.status(400).json({ error: e.message }); }
});

app.get("/cambios/:id/diff", (req, res) => {
    try { res.json(orquestador.respaldos.diff(Number(req.params.id))); }
    catch (e) { res.status(400).json({ error: e.message, requiereConfirmacion: !!e.requiereConfirmacion }); }
});

app.post("/cambios/:id/deshacer", (req, res) => {
    try {
        const r = orquestador.respaldos.deshacer(Number(req.params.id), { forzar: !!req.body?.forzar });
        res.json(r);
    } catch (e) {
        res.status(e.requiereConfirmacion ? 409 : 400).json({
            error: e.message, requiereConfirmacion: !!e.requiereConfirmacion,
        });
    }
});

app.post("/tareas/:id/deshacer", (req, res) => {
    try {
        res.json(orquestador.respaldos.deshacerTarea(Number(req.params.id), { forzar: !!req.body?.forzar }));
    } catch (e) { res.status(400).json({ error: e.message }); }
});

app.get("/chats/:id/equipo", (req, res) => {
    try {
        const principal = db.prepare(`
            SELECT a.id, a.nombre, a.estado_vida AS estado
            FROM agentes a WHERE a.nombre = 'Vexi' LIMIT 1
        `).get() || { id: null, nombre: "Vexi", estado: "activo" };

        const subagentes = db.prepare(`
            SELECT a.id, a.nombre, a.estado_vida AS estado, t.objetivo AS tarea
            FROM agentes a
            LEFT JOIN agentes_tareas t ON t.agente_id = a.id
                AND t.estado IN ('en_cola','planificando','ejecutando','esperando_aprobacion','esperando_plan','esperando_agente')
            WHERE a.padre_agente_id IS NOT NULL AND a.chat_id = ? AND a.archivado_en IS NULL
              AND COALESCE(a.estado_vida, 'activo') <> 'purgado'
            ORDER BY a.id DESC LIMIT 50
        `).all(req.params.id);

        res.json({
            principal,
            subagentes,
            propuestas: equipo.listarPropuestas(Number(req.params.id)),
            tarea_actual: null,
        });
    } catch (e) { res.status(400).json({ error: e.message }); }
});

app.delete("/subagentes/:id", (req, res) => {
    try { res.json(equipo.eliminarSubagente(Number(req.params.id))); }
    catch (e) { res.status(400).json({ error: e.message }); }
});

app.post("/chats/:id/equipo/limpiar", (req, res) => {
    try { res.json({ ok: true, ...equipo.limpiarEquipo(Number(req.params.id)) }); }
    catch (e) { res.status(400).json({ error: e.message }); }
});

app.get("/chats/:id/propuestas", (req, res) => {
    try { res.json({ propuestas: equipo.listarPropuestas(Number(req.params.id)) }); }
    catch (e) { res.status(400).json({ error: e.message }); }
});

app.post("/propuestas/:id/decidir", (req, res) => {
    const prop = db.prepare("SELECT * FROM agentes_propuestas WHERE id = ?").get(req.params.id);
    if (!prop) return res.status(404).json({ error: _t("backend.err.propuesta_faltante") });
    if (prop.estado !== "pendiente") return res.json({ ok: true, ya_decidida: true });
    try {
        const decision = normalizarDecision(req.body?.decision ?? req.body?.aceptar);
        if (!decision) return res.status(400).json({ error: _t("backend.err.decision") });
        const r = equipo.decidirPropuesta(Number(req.params.id), {
            aceptar: decision === "aprobada",
            motivo: req.body?.motivo || "",
            decididoPor: req.body?.decididoPor || "usuario",
        });
        res.json({ ok: true, ...r });
    } catch (e) { res.status(400).json({ error: e.message }); }
});

app.post("/equipo/saneador", (req, res) => {
    try { res.json({ ok: true, ...equipo.saneador(), respaldos: orquestador.respaldos.purgar() }); }
    catch (e) { res.status(400).json({ error: e.message }); }
});

// Manejador global: Express por defecto devuelve el stack trace en HTML
// cuando falla el parseo del body (o cualquier middleware). Nunca exponer
// rutas internas ni arquitectura del servicio a quien llama al puerto local.
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (res.headersSent) return next(err);
    const parseo = err.type === "entity.parse.failed" || err instanceof SyntaxError;
    const status = err.status || err.statusCode || (parseo ? 400 : 500);
    res.status(status).json({
        error: status === 400 ? "Solicitud inválida (JSON mal formado)." : "Error interno del servicio.",
    });
});

// ────────────────────────────────────────────────────────────
// ARRANQUE
// ────────────────────────────────────────────────────────────
function iniciar() {
    const puerto = puertoAgentes();
    fs.mkdirSync(path.join(rutas.AGENTS_DATA_DIR, "logs"), { recursive: true });
    try {
        fs.writeFileSync(path.join(rutas.AGENTS_DATA_DIR, "agents.pid"), String(process.pid), "utf8");
    } catch { /* ignore */ }
    _escribirToken();

    const servidor = app.listen(puerto, "127.0.0.1", () => {
        console.log("[agentes]", _t("backend.log.escuchando", { puerto }));
        console.log(`[agentes] DB: ${rutas.DB_PATH}`);
    });

    // Saneador de equipo + retención de respaldos, intervalo configurable en BD.
    const intervalo = Math.max(30000, equipo.cfgInt("AGENTES_SANEADOR_INTERVALO_MS", 300000));
    const timerSaneador = setInterval(() => {
        try {
            const r = equipo.saneador();
            const b = orquestador.respaldos.purgar();
            if (r.archivados || r.purgados || b.borrados) {
                registro.evento(null, `Saneador: ${r.archivados} archivados, ${r.purgados} purgados, ${b.borrados} respaldos borrados`);
            }
        } catch (e) { console.warn("[agentes]", _t("backend.log.saneador"), e.message); }
    }, intervalo);
    timerSaneador.unref?.();

    let cerrando = false;
    function cerrar() {
        if (cerrando) return;
        cerrando = true;
        clearInterval(timerSaneador);
        try { fs.unlinkSync(path.join(rutas.AGENTS_DATA_DIR, "agents.pid")); } catch {}
        // Cancelar primero: server.close() espera a que cierren las SSE, y
        // éstas pueden estar en una tarea de 15 min. Al cancelar, el bucle
        // ve el estado 'cancelada', envía el evento final y cierra el flujo.
        try {
            const ids = db.prepare(
                "SELECT id FROM agentes_tareas WHERE estado IN ('en_cola','ejecutando','esperando_aprobacion')"
            ).all().map((r) => r.id);
            for (const id of ids) { try { orquestador.cancelarTarea(id); } catch { /* ya terminó */ } }
        } catch { /* BD no disponible */ }
        servidor.close(() => process.exit(0));
        // Red de seguridad: si una conexión no cierra, no dejar el proceso
        // colgado hasta que el supervisor lo mate a los 30 s.
        setTimeout(() => process.exit(0), 8000).unref?.();
    }
    process.on("SIGINT", cerrar);
    process.on("SIGTERM", cerrar);
    return servidor;
}

if (require.main === module) {
    iniciar();
}

module.exports = { app, iniciar, orquestador, registro };

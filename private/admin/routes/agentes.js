/**
 * Rutas del panel para el sistema de agentes.
 *
 * El servicio de agentes corre en un proceso aparte (puerto configurable). El panel
 * solo hace de proxy y ofrece botones para iniciarlo/detenerlo.
 */
const path = require("node:path");
const fs = require("node:fs");
const { spawn, spawnSync } = require("node:child_process");
const { detenerProcesoValidado } = require(path.join(__dirname, "..", "lib", "proc-identity"));
const i18nServicio = require(path.join(__dirname, "..", "..", "..", "database", "i18n-servicio"));
const defaults = require(path.join(__dirname, "..", "..", "..", "config-defaults"));

function registrarAgentes(app, deps) {
    const { db, rutas, config } = deps;

    function puerto() {
        try {
            const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'AGENTES_PORT'").get();
            return Number(fila?.valor) || defaults.ports.AGENTES_PORT;
        } catch {
            return defaults.ports.AGENTES_PORT;
        }
    }

    function urlBase() {
        return rutas.urlLocal(puerto());
    }

    /**
     * El servicio exige un token por arranque (data/agentes/agents.token).
     * Se lee en cada request: es un archivo local minúsculo y así el
     * proxy sobrevive a reinicios del servicio sin cachear token viejos.
     */
    function tokenServicio() {
        try {
            return fs.readFileSync(path.join(rutas.AGENTS_DATA_DIR, "agents.token"), "utf8").trim();
        } catch {
            return null;
        }
    }

    function headersServicio() {
        const token = tokenServicio();
        return {
            "content-type": "application/json",
            ...(token ? { "x-vexi-token": token } : {}),
        };
    }

    function timeoutHealthMs() {
        const valor = Number(config?.getConfig?.("AGENTES_HEALTH_TIMEOUT_MS", 1200)) || 1200;
        return Math.min(10000, Math.max(500, Math.trunc(valor)));
    }

    function timeoutProxyMs() {
        const valor = Number(config?.getConfig?.("AGENTES_PROXY_TIMEOUT_MS", 30000)) || 30000;
        return Math.min(120000, Math.max(1000, Math.trunc(valor)));
    }

    async function health() {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutHealthMs());
        try {
            const r = await fetch(`${urlBase()}/health`, { signal: ctrl.signal, headers: headersServicio() });
            if (!r.ok) return { activo: false, error: i18nServicio.t("err.http_status", { status: r.status }) };
            return { activo: true, ...(await r.json()) };
        } catch (e) {
            // Un timeout no es un error del panel: el servicio simplemente
            // no está levantado todavía.
            return { activo: false, error: e.name === "AbortError" ? undefined : i18nServicio.t("backend.err.servicio_no_disponible") };
        } finally {
            clearTimeout(timer);
        }
    }

    function _logPath() {
        const dir = path.join(rutas.AGENTS_DATA_DIR, "logs");
        fs.mkdirSync(dir, { recursive: true });
        return path.join(dir, "servicio.log");
    }

    // ────────────────────────────────────────────────────────
    // ESTADO / ARRANQUE / PARADA DEL SERVICIO
    // ────────────────────────────────────────────────────────
    app.get("/api/agentes/servicio", async (req, res) => {
        res.json({ puerto: puerto(), url: urlBase(), ...(await health()) });
    });

    let inicioEnCurso = null;

    app.post("/api/agentes/servicio/iniciar", async (req, res) => {
        // Dos clics (o dos pestañas) no deben lanzar dos servidores en el
        // mismo puerto: la segunda petición espera el resultado de la primera.
        if (inicioEnCurso) {
            const previo = await inicioEnCurso;
            return res.status(previo.status).json(previo.body);
        }
        inicioEnCurso = iniciarServicio();
        try {
            const resultado = await inicioEnCurso;
            return res.status(resultado.status).json(resultado.body);
        } finally {
            inicioEnCurso = null;
        }
    });

    async function iniciarServicio() {
        const estado = await health();
        if (estado.activo) {
            return { status: 200, body: { ok: true, yaEstaba: true, ...estado } };
        }

        if (!db.dbExiste()) {
            return { status: 400, body: { error: i18nServicio.t("backend.err.sin_bd_agentes") } };
        }

        // Aplicar esquema (crea tablas nuevas si faltan) y sembrar
        // herramientas/plantillas de agentes. Idempotente.
        try {
            const init = spawnSync(process.execPath, [path.join(rutas.DB_DIR, "init.js")], {
                cwd: rutas.DB_DIR,
                encoding: "utf8",
                timeout: 30000,
                env: { ...process.env, VEXI_HOME: rutas.ROOT, VEXI_DATA_DIR: rutas.DATA_DIR },
            });
            if (init.status !== 0) {
                console.error("[admin/agentes] init:", (init.stderr || init.stdout || "").slice(0, 2000));
                return { status: 500, body: { error: i18nServicio.t("backend.err.esquema_agentes") } };
            }
            const inst = spawnSync(process.execPath, ["-e", `
                const db = require('./database/db');
                const { instalar } = require('./database/agentes/instalar');
                instalar(db);
            `], {
                cwd: rutas.ROOT,
                encoding: "utf8",
                timeout: 30000,
                env: { ...process.env, VEXI_HOME: rutas.ROOT, VEXI_DATA_DIR: rutas.DATA_DIR },
            });
            if (inst.status !== 0) {
                console.error("[admin/agentes] siembra:", (inst.stderr || inst.stdout || "").slice(0, 2000));
                return { status: 500, body: { error: i18nServicio.t("backend.err.siembra_agentes") } };
            }
        } catch (e) {
            console.error("[admin/agentes] preparar servicio:", e.message);
            return { status: 500, body: { error: i18nServicio.t("backend.err.siembra_agentes") } };
        }

        let out;
        try {
            out = fs.openSync(_logPath(), "a");
        } catch {
            out = "ignore";
        }

        const scriptAgentes = path.join(rutas.AGENTS_DIR, "server.js");
        let errorSpawn = null;
        const hijo = spawn(process.execPath, [scriptAgentes], {
            cwd: rutas.ROOT,
            detached: true,
            windowsHide: true,
            stdio: ["ignore", out, out],
            env: {
                ...process.env,
                VEXI_HOME: rutas.ROOT,
                VEXI_DATA_DIR: rutas.DATA_DIR,
                AGENTES_PORT: String(puerto()),
            },
        });
        hijo.on("error", (err) => { errorSpawn = err; });
        hijo.unref();
        try { if (typeof out === "number") fs.closeSync(out); } catch {}

        // Esperar a que levante (máx. 10 s). Un error de spawn corta la espera:
        // no se declara activo por la respuesta de otro proceso.
        for (let i = 0; i < 20; i++) {
            if (errorSpawn) break;
            await new Promise((r) => setTimeout(r, 500));
            const h = await health();
            if (h.activo) return { status: 200, body: { ok: true, ...h } };
        }

        if (errorSpawn) console.error("[admin/agentes] spawn:", errorSpawn.message);
        return {
            status: 500,
            body: {
                ok: false,
                error: i18nServicio.t("backend.err.inicio_agentes"),
                log: _logPath(),
            },
        };
    }

    app.post("/api/agentes/servicio/detener", async (req, res) => {
        const pidPath = path.join(rutas.AGENTS_DATA_DIR, "agents.pid");
        let pid = null;
        try {
            if (fs.existsSync(pidPath)) pid = Number(fs.readFileSync(pidPath, "utf8").trim());
        } catch { /* ignore */ }

        if (!pid) {
            return res.status(400).json({ error: i18nServicio.t("backend.err.pid_agentes") });
        }

        // Sólo se detiene si el PID sigue siendo el servidor de agentes.
        // Un PID obsoleto o reutilizado por otro proceso nunca se toca.
        const resultado = await detenerProcesoValidado(pid, {
            script: path.join(rutas.AGENTS_DIR, "server.js"),
            runtime: "node",
        });
        if (!resultado.ok) {
            if (resultado.code === "PROCESO_NO_VALIDADO") {
                try { fs.unlinkSync(pidPath); } catch {}
                return res.status(409).json({
                    ok: false,
                    code: "servicio_no_gestionado",
                    error: i18nServicio.t("err.pid_agente"),
                });
            }
            return res.status(500).json({
                ok: false,
                code: resultado.code,
                error: i18nServicio.t("err.parada_agentes"),
            });
        }

        try { fs.unlinkSync(pidPath); } catch {}
        res.json({ ok: true, pid, detenido: resultado.changed });
    });

    // ────────────────────────────────────────────────────────
    // PROXY AL SERVICIO
    // ────────────────────────────────────────────────────────
    app.use("/api/agentes", async (req, res) => {
        const destino = urlBase() + req.originalUrl.replace(/^\/api\/agentes/, "");
        const opciones = {
            method: req.method,
            headers: headersServicio(),
        };
        if (["POST", "PUT", "PATCH"].includes(req.method)) {
            opciones.body = JSON.stringify(req.body || {});
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutProxyMs());
        try {
            let r = await fetch(destino, { ...opciones, signal: controller.signal });
            // Token caducado (el servicio se reinició): reintentar una
            // vez con el archivo de token recién leído.
            if (r.status === 401) {
                opciones.headers = headersServicio();
                r = await fetch(destino, { ...opciones, signal: controller.signal });
            }
            const texto = await r.text();
            res.status(r.status);
            res.type(r.headers.get("content-type") || "application/json");
            res.send(texto);
        } catch (e) {
            console.error("[admin/agentes] proxy:", e.message);
            res.status(503).json({
                error: i18nServicio.t("backend.err.servicio_no_disponible"),
            });
        } finally {
            clearTimeout(timer);
        }
    });

    console.log("[admin]", i18nServicio.t("backend.log.rutas_agentes", { url: urlBase() }));
}

module.exports = registrarAgentes;

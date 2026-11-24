/**
 * Estado y control del motor principal de Vexi.
 *
 * Modelo nuevo:
 *   CORE  = cerebro + vexIA + chat  → automatizaciones, plugins, chat con IA.
 *   VOZ   = vexi.py                  → consume el core; opcional.
 *
 * Endpoints:
 *   GET  /api/estado              → { core: {...}, voz: {...}, chatIA: {...} }
 *   POST /api/sistema/core/iniciar   → solo core
 *   POST /api/sistema/core/detener   → solo core (mata voz también, porque depende)
 *   POST /api/sistema/voz/iniciar    → solo vexi.py (asume core vivo)
 *   POST /api/sistema/voz/detener    → solo vexi.py
 *   POST /api/sistema/iniciar        → [compat] core + voz
 *   POST /api/sistema/detener        → [compat] core + voz
 *   GET  /api/sistema/log            → log de vexi-py.log
 *   DELETE /api/sistema/log          → limpiar log
 */

const path = require("node:path");
const fs = require("node:fs");
const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));

function registrar(app, { db, rutas, config, ping, processManager, gestorCsrf }) {
    const tr = crearTraductor(db);
    const { LOGS_DIR } = processManager.obtenerPaths();

    // OPT-01: /api/estado se consulta desde varias vistas del panel (y desde
    // más de un timer) en la misma ventana de tiempo. Cache corta de 1s para
    // no repetir sondas HTTP locales y deduplicación de la petición en vuelo.
    const CACHE_ESTADO_MS = Math.max(0, Number(config.getConfig("PANEL_ESTADO_CACHE_MS", 1000)) || 0);
    let cacheEstado = { hasta: 0, datos: null };
    let estadoEnVuelo = null;

    async function calcularEstado() {
        const ahora = Date.now();
        if (cacheEstado.datos && ahora < cacheEstado.hasta) return cacheEstado.datos;
        if (estadoEnVuelo) return estadoEnVuelo;

        estadoEnVuelo = (async () => {
            // Las tres sondas son independientes: antes la de voz esperaba a
            // las dos del core, sumando su latencia al total.
            const [core, chatResponde, vozResponde] = await Promise.all([
                processManager.coreEstaVivo(),
                ping(rutas.urlLocal(config.CHAT_PORT, "/")),
                ping(String(config.VOZ_URL).replace(/\/+$/, "") + "/"),
            ]);
            const pidCore = processManager.pidCerebroActivo() || processManager.pidvexIAStandaloneActivo();
            const pidVoz = processManager.pidVozActiva();

            const datos = {
                core: {
                    corriendo: core.vivo,
                    cerebro: core.cerebro,
                    vexIA: core.vexIA,
                    chatIA: chatResponde,
                    pid: pidCore || null,
                    gestionadoPorAdmin: !!pidCore,
                },
                voz: {
                    corriendo: !!pidVoz || vozResponde,
                    pid: pidVoz || null,
                    gestionadoPorAdmin: !!pidVoz,
                },
                // Compat: campos viejos que el frontend pueda estar usando
                vexIA: core.vexIA,
                cerebro: core.cerebro,
                gestionadoPorAdmin: !!pidCore || !!pidVoz,
                pid: pidVoz || pidCore || null,
                chatIA: {
                    corriendo: chatResponde && core.vexIA,
                    dependeDelMotor: core.vivo,
                    gestionadoPorAdmin: !!(processManager.pidChatActivo() || processManager.pidvexIAStandaloneActivo()),
                },
            };
            cacheEstado = { hasta: Date.now() + CACHE_ESTADO_MS, datos };
            return datos;
        })().finally(() => { estadoEnVuelo = null; });

        return estadoEnVuelo;
    }

    app.get("/api/estado", async (req, res) => {
        try {
            res.json(await calcularEstado());
        } catch (error) {
            // Ante un fallo inesperado, no envenenamos la caché.
            console.error("[estado] Error:", error.message);
            res.status(500).json({ error: "No se pudo obtener el estado" });
        }
    });

    // Cualquier acción de servicios cambia el estado: la caché de 1s debe
    // descartarse para que el refresco inmediato del frontend vea el dato real.
    app.use("/api/sistema", (req, res, next) => {
        if (req.method !== "GET") cacheEstado = { hasta: 0, datos: null };
        next();
    });

    // ============================================================
    // SERVICIOS — contrato estable del panel
    // GET  /api/sistema/servicios
    // POST /api/sistema/servicios/:id/:accion
    // ============================================================
    app.get("/api/sistema/servicios", async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        if (gestorCsrf) gestorCsrf.emitir(req, res);
        try {
            const servicios = await processManager.obtenerEstadoServicios();
            res.json({ servicios });
        } catch (error) {
            console.error("[admin/system] error consultando servicios:", error.message);
            res.status(500).json({
                servicios: [],
                error: tr("err.estado_servicios"),
            });
        }
    });

    app.post("/api/sistema/servicios/:id/:accion", async (req, res) => {
        res.setHeader("Cache-Control", "no-store");

        // El CSRF se valida antes de mirar id/acción: una petición sin token
        // no debe poder sondear el catálogo de acciones.
        if (!gestorCsrf || !gestorCsrf.validar(req)) {
            return res.status(403).json({
                ok: false,
                code: "csrf_invalido",
                error: tr("err.csrf"),
            });
        }

        const { id, accion } = req.params;
        try {
            const resultado = await processManager.ejecutarAccionServicio(id, accion);
            if (!resultado.ok) {
                return res.status(resultado.status || 500).json({
                    ok: false,
                    id,
                    accion,
                    code: resultado.code,
                    error: resultado.error,
                    servicio: resultado.servicio || null,
                });
            }
            return res.json({
                ok: true,
                id,
                accion,
                resultado: resultado.resultado,
                servicio: resultado.servicio || null,
            });
        } catch (error) {
            console.error("[admin/system] error ejecutando acción de servicio:", error.message);
            return res.status(500).json({
                ok: false,
                id,
                accion,
                code: "error_interno",
                error: tr("err.accion_no_ejecutada"),
            });
        }
    });

    // ============================================================
    // LIMPIAR LOG DE VEXI.PY
    // ============================================================
    app.delete("/api/sistema/log", (req, res) => {
        try {
            const logPath = require("node:path").join(rutas.LOGS_DIR, "vexi-py.log");
            if (require("node:fs").existsSync(logPath)) {
                require("node:fs").writeFileSync(logPath, "", "utf8");
            }
            res.json({ ok: true });
        } catch (e) {
            console.error("[admin/system] error limpiando log:", e.message);
            res.status(500).json({ ok: false, error: e.message });
        }
    });

    // ------------------------------------------------------------
    // Endpoint de Identidad Dinámica
    // ------------------------------------------------------------
    app.get("/api/identidad", (req, res) => {
        try {
            const usarDinamico = db.prepare("SELECT valor FROM configuracion WHERE clave = 'USAR_NOMBRE_WAKEWORD'").get()?.valor === "1";
            let nombreFinal = "Vexi";

            if (usarDinamico) {
                const activa = db.prepare("SELECT valor FROM configuracion WHERE clave = 'WAKEWORD_ACTIVA'").get()?.valor;
                if (activa) {
                    const fila = db.prepare("SELECT nombre FROM wakewords WHERE frase_config = ?").get(activa);
                    if (fila && fila.nombre) nombreFinal = fila.nombre;
                }
            }
            res.json({ nombre: nombreFinal, usar_dinamico: usarDinamico });
        } catch (error) {
            console.error("[identidad] Error:", error.message);
            res.json({ nombre: "Vexi", usar_dinamico: false });
        }
    });

    // ---------- CORE ----------
    app.post("/api/sistema/core/iniciar", async (req, res) => {
        const core = await processManager.coreEstaVivo();
        if (core.vivo) {
            return res.json({ ok: true, ya_corria: true });
        }

        const resultado = await processManager.iniciarCore();
        if (resultado.busy) return res.status(409).json({ error: resultado.error });
        const errores = Object.entries(resultado)
            .filter(([, r]) => r && r.error)
            .map(([k, r]) => `${k}: ${r.error}`);
        if (errores.length) {
            return res.status(500).json({ error: errores.join(" | ") });
        }
        return res.json({ ok: true, detalle: resultado });
    });

    app.post("/api/sistema/core/detener", async (req, res) => {
        const core = await processManager.coreEstaVivo();
        if (!core.vivo) {
            return res.status(400).json({ error: tr("err.core_apagado_punto") });
        }
        // detenerVexi baja voz y core bajo el mismo candado de ciclo de vida.
        const resultado = await processManager.detenerVexi();
        if (resultado.busy) return res.status(409).json({ error: resultado.error });
        return res.json({ ok: true });
    });

    // ---------- VOZ ----------
    app.post("/api/sistema/voz/iniciar", async (req, res) => {
        const core = await processManager.coreEstaVivo();
        if (!core.vivo) {
            return res.status(409).json({
                error: tr("err.core_apagado_inicia_auto"),
            });
        }

        if (processManager.pidVozActiva()) {
            return res.json({ ok: true, ya_corria: true });
        }

        const pythonBin = config.getConfig("PYTHON_PATH", process.env.VEXI_PYTHON_PATH || process.env.PYTHON_PATH || "python");
        const script = config.getConfig("VEXI_PY_SCRIPT", "apps/voice/vexi.py");
        const scriptPath = rutas.resolverRuta(script);
        if (!fs.existsSync(scriptPath)) {
            return res.status(400).json({
                error: tr("err.script_no_encontrado", { script, raiz: rutas.ROOT }),
            });
        }

        const resultado = await processManager.iniciarVoz(pythonBin);
        if (resultado.error) return res.status(500).json({ error: resultado.error });
        return res.json({ ok: true, pid: resultado.pid });
    });

    app.post("/api/sistema/voz/detener", async (req, res) => {
        const pid = processManager.pidVozActiva();
        if (!pid) {
            return res.status(400).json({ error: tr("err.voz_apagada_punto") });
        }
        const resultado = await processManager.detenerVoz();
        if (resultado.error) return res.status(400).json({ error: resultado.error });
        return res.json({ ok: true });
    });

    // ---------- Compat con la API vieja ----------
    app.post("/api/sistema/iniciar", async (req, res) => {
        const core = await processManager.coreEstaVivo();
        if (core.vivo && processManager.pidVozActiva()) {
            return res.json({ ok: true, ya_corria: true });
        }

        const pythonBin = config.getConfig("PYTHON_PATH", process.env.VEXI_PYTHON_PATH || process.env.PYTHON_PATH || "python");
        const script = config.getConfig("VEXI_PY_SCRIPT", "apps/voice/vexi.py");
        const scriptPath = rutas.resolverRuta(script);
        if (!fs.existsSync(scriptPath)) {
            return res.status(400).json({ error: tr("err.script_no_encontrado_simple", { script }) });
        }

        const resultado = await processManager.iniciarVexi(pythonBin);
        if (resultado.busy) return res.status(409).json({ error: resultado.error });
        if (resultado.error) return res.status(500).json({ error: resultado.error });
        return res.json({ ok: true, pid: resultado.pid });
    });

    app.post("/api/sistema/detener", async (req, res) => {
        const pidVoz = processManager.pidVozActiva();
        const core = await processManager.coreEstaVivo();
        if (!pidVoz && !core.vivo) {
            return res.status(400).json({ error: tr("err.nada_corriendo") });
        }
        const resultado = await processManager.detenerVexi();
        if (resultado.busy) return res.status(409).json({ error: resultado.error });
        return res.json({ ok: true });
    });

    // ---------- Log ----------
    app.get("/api/sistema/log", (req, res) => {
        const logPath = path.join(LOGS_DIR, "vexi-py.log");
        if (!fs.existsSync(logPath)) return res.json({ contenido: "" });

        try {
            const MAX_BYTES = 150000;
            const stat = fs.statSync(logPath);
            const inicio = Math.max(0, stat.size - MAX_BYTES);
            const fd = fs.openSync(logPath, "r");
            const buffer = Buffer.alloc(stat.size - inicio);
            fs.readSync(fd, buffer, 0, buffer.length, inicio);
            fs.closeSync(fd);
            let contenido = buffer.toString("utf8");
            if (inicio > 0) contenido = "… (registro recortado, mostrando el final)\n" + contenido;
            res.json({ contenido, tamano: stat.size });
        } catch (error) {
            res.status(500).json({ error: tr("err.leer_log", { detalle: error.message }) });
        }
    });

    app.delete("/api/sistema/log", (req, res) => {
        const logPath = path.join(LOGS_DIR, "vexi-py.log");
        try {
            fs.writeFileSync(logPath, "");
            res.json({ ok: true });
        } catch (error) {
            res.status(500).json({ error: tr("err.limpiar_registro", { detalle: error.message }) });
        }
    });
}

module.exports = registrar;
/**
 * Micrófonos disponibles para la detección de voz.
 *
 * La lista sale de sounddevice/PortAudio (la misma librería que usa vexi.py),
 * no de enumerateDevices() del navegador: así el selector y la captura real
 * apuntan exactamente al mismo dispositivo. Se consulta con un proceso Python
 * corto para que funcione aunque el servicio de voz esté detenido.
 */
const { spawn } = require("node:child_process");
const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));

// Cada candidato se abre y se cierra para descartar dispositivos desconectados;
// eso puede tardar varios segundos con muchas APIs de host instaladas.
const CACHE_MS = 15000;
const TIMEOUT_MS = 20000;
let cache = null;

function registrar(app, { db, rutas, config }) {
    const tr = crearTraductor(db);

    function valorActual() {
        try {
            const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'MICROFONO'").get();
            return fila?.valor || "default";
        } catch {
            return "default";
        }
    }

    app.get("/api/microfonos", (req, res) => {
        if (req.query.actualizar === "1") cache = null;
        if (cache && Date.now() - cache.hora < CACHE_MS) {
            return res.json({ ...cache.datos, actual: valorActual() });
        }

        const sinDatos = (detalle) => ({
            ok: true,
            disponible: false,
            dispositivos: [],
            actual: valorActual(),
            error: detalle || tr("cfg.mic.error_listado"),
        });
        const pythonBin = config.getConfig(
            "PYTHON_PATH",
            process.env.VEXI_PYTHON_PATH || process.env.PYTHON_PATH || "python"
        );
        const script = rutas.resolverRuta("apps/voice/listar_microfonos.py");

        let hijo;
        try {
            hijo = spawn(pythonBin, [script], { cwd: rutas.ROOT, windowsHide: true });
        } catch (error) {
            return res.json(sinDatos(error.message));
        }

        let finalizado = false;
        let stdout = "";
        let stderr = "";
        const responder = (cuerpo) => {
            if (finalizado || res.headersSent) return;
            finalizado = true;
            clearTimeout(temporizador);
            cache = { hora: Date.now(), datos: cuerpo };
            res.json(cuerpo);
        };

        const temporizador = setTimeout(() => {
            try { hijo.kill(); } catch { /* ya terminó */ }
            responder(sinDatos(tr("cfg.mic.timeout")));
        }, TIMEOUT_MS);
        temporizador.unref?.();

        hijo.stdout.on("data", (d) => { stdout += d.toString(); });
        hijo.stderr.on("data", (d) => { stderr += d.toString(); });
        hijo.on("error", (error) => responder(sinDatos(error.message)));
        hijo.on("close", () => {
            if (finalizado) return;
            let datos;
            try {
                datos = JSON.parse(stdout.trim());
            } catch {
                return responder(sinDatos(stderr.trim().slice(0, 200)));
            }
            if (!datos?.ok || !Array.isArray(datos.dispositivos)) {
                return responder(sinDatos(datos?.error));
            }
            responder({
                ok: true,
                disponible: true,
                dispositivos: datos.dispositivos,
                actual: valorActual(),
            });
        });
    });
}

module.exports = registrar;

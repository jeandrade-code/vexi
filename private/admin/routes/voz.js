/**
 * Generación de audio con Piper para probar la voz activa.
 */

const path = require("node:path");
const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
const os = require("node:os");
const crypto = require("node:crypto");
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");
const { spawn } = require("node:child_process");

function registrar(app, { db, rutas, config, limpiarTextoParaVoz }) {
    const tr = crearTraductor(db);
    app.post("/api/hablar", async (req, res) => {
        const textoRaw = (req.body?.texto || "").trim();
        if (!textoRaw) return res.status(400).json({ error: tr("err.falta_texto") });

        const textoLimpio = limpiarTextoParaVoz(textoRaw);

        const voz = db.prepare("SELECT ruta_onnx FROM voces WHERE activa = 1").get();
        if (!voz || !voz.ruta_onnx) {
            return res.status(400).json({ error: tr("err.no_voz_activa") });
        }

        const rutaVoz = rutas.resolverRuta(voz.ruta_onnx);
        if (!fs.existsSync(rutaVoz)) {
            console.error("[admin/voz] no existe el modelo:", rutaVoz);
            return res.status(400).json({ error: tr("err.no_existe_voz") });
        }

        const wavTmp = path.join(os.tmpdir(), `vexi_admin_${crypto.randomUUID()}.wav`);
        const PIPER_BIN = config.getConfig("PIPER_PATH", rutas.binario("piper"));
        const piper = spawn(PIPER_BIN, ["--model", rutaVoz, "--output_file", wavTmp], {
            windowsHide: true,
        });

        let stderrTexto = "";
        let finalizado = false;
        let temporizador;

        // En Windows el WAV puede seguir abierto unos milisegundos después
        // de matar a Piper. Se reintenta el borrado en vez de rendirse al
        // primer EBUSY/EPERM (antes quedaban WAV huérfanos en %TEMP%).
        async function limpiarTemporal() {
            for (let intento = 0; intento < 6; intento++) {
                try {
                    await fsPromises.unlink(wavTmp);
                    return;
                } catch (error) {
                    if (error.code === "ENOENT") return;
                    await new Promise((r) => setTimeout(r, 100));
                }
            }
        }

        const responder = (codigo, cuerpo) => {
            if (finalizado || res.headersSent) return;
            finalizado = true;
            clearTimeout(temporizador);
            res.status(codigo).json(cuerpo);
        };

        piper.stderr.on("data", (d) => { stderrTexto += d.toString(); });

        // Un modelo corrupto puede dejar el proceso colgado para siempre.
        temporizador = setTimeout(() => {
            try { piper.kill(); } catch { /* ya terminó */ }
            responder(504, { error: tr("err.piper_timeout") });
            // El close limpia cuando el proceso suelta el archivo; este
            // temporizador es la red de seguridad si nunca llega.
            setTimeout(() => { limpiarTemporal(); }, 2000).unref?.();
        }, 30000);
        temporizador.unref?.();

        piper.on("error", (err) => {
            console.error("[admin/voz] no se pudo lanzar Piper:", err.message);
            responder(501, { error: tr("err.no_piper") });
            limpiarTemporal();
        });

        piper.on("close", async (code) => {
            clearTimeout(temporizador);
            try {
                if (finalizado || res.headersSent) return;
                finalizado = true;
                if (code !== 0) {
                    console.error("[admin/voz] Piper terminó con error:", stderrTexto.trim().slice(0, 300) || code);
                    return res.status(500).json({ error: tr("err.piper_error") });
                }
                const wav = await fsPromises.readFile(wavTmp);
                res.set("Content-Type", "audio/wav");
                res.send(wav);
            } catch (error) {
                console.error("[admin/voz] no se pudo leer el WAV:", error.message);
                if (!res.headersSent) res.status(500).json({ error: tr("err.audio_no_leido") });
            } finally {
                await limpiarTemporal();
            }
        });

        piper.stdin.on("error", () => { /* piper ya cerró; el close limpia */ });
        piper.stdin.write(textoLimpio + "\n");
        piper.stdin.end();
    });
}

module.exports = registrar;
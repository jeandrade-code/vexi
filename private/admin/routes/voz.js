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
            return res.status(400).json({ error: tr("err.no_existe_voz") + ": " + rutaVoz });
        }

        const wavTmp = path.join(os.tmpdir(), `vexi_admin_${crypto.randomUUID()}.wav`);
        const PIPER_BIN = config.getConfig("PIPER_PATH", rutas.binario("piper"));
        const piper = spawn(PIPER_BIN, ["--model", rutaVoz, "--output_file", wavTmp], {
            windowsHide: true,
        });

        let stderrTexto = "";
        let finalizado = false;
        let temporizador;
        const limpiarTemporal = () => fsPromises.unlink(wavTmp).catch(() => {});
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
            limpiarTemporal();
            responder(504, { error: tr("err.piper_timeout") });
        }, 30000);
        temporizador.unref?.();

        piper.on("error", (err) => {
            limpiarTemporal();
            responder(501, { error: tr("err.no_piper") + ": " + err.message });
        });

        piper.on("close", async (code) => {
            clearTimeout(temporizador);
            if (finalizado || res.headersSent) return;
            finalizado = true;
            try {
                if (code !== 0) {
                    return res.status(500).json({
                        error: tr("err.piper_error") + ": " + (stderrTexto.trim().slice(0, 300) || `código ${code}`),
                    });
                }
                const wav = await fsPromises.readFile(wavTmp);
                res.set("Content-Type", "audio/wav");
                res.send(wav);
            } catch (error) {
                res.status(500).json({ error: tr("err.audio_no_leido") + ": " + error.message });
            } finally {
                limpiarTemporal();
            }
        });

        piper.stdin.on("error", () => { /* piper ya cerró; el close limpia */ });
        piper.stdin.write(textoLimpio + "\n");
        piper.stdin.end();
    });
}

module.exports = registrar;
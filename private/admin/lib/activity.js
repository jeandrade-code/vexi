/**
 * Actividad en vivo + persistencia JSONL + endpoint de prueba contra cerebro.
 */

const path = require("node:path");
const fs = require("node:fs");

function crearActividad({ rutas }) {
    const MAX_EVENTOS_ACTIVIDAD = 300;
    // El JSONL es un log de diagnóstico, no la fuente de verdad: se recorta
    // al superar 1 MB para que no crezca sin límite durante meses.
    const MAX_BYTES_ACTIVIDAD = 1024 * 1024;
    let actividadLog = [];
    const clientesActividad = new Set();

    const dirLogsActividad = rutas.LOGS_DIR;
    const rutaLogActividad = path.join(dirLogsActividad, "actividad.jsonl");
    fs.mkdirSync(dirLogsActividad, { recursive: true });

    // El panel puede reiniciarse muchas veces al día. Sin esto, la vista
    // «Actividad» nace vacía aunque el JSONL tenga las frases que acaba de
    // decir el usuario: parecía que Vexi no las había oído.
    function cargarHistorial() {
        try {
            const lineas = fs.readFileSync(rutaLogActividad, "utf8").split(/\r?\n/);
            actividadLog = lineas
                .slice(-MAX_EVENTOS_ACTIVIDAD)
                .map((linea) => {
                    try { return JSON.parse(linea); } catch { return null; }
                })
                .filter((entrada) => entrada && typeof entrada === "object" && Number.isFinite(entrada.ts));
        } catch {
            actividadLog = [];
        }
    }
    cargarHistorial();

    function rotarLogSiHaceFalta() {
        try {
            if (fs.statSync(rutaLogActividad).size <= MAX_BYTES_ACTIVIDAD) return;
            const lineas = fs.readFileSync(rutaLogActividad, "utf8")
                .split(/\r?\n/)
                .filter(Boolean)
                .slice(-MAX_EVENTOS_ACTIVIDAD);
            fs.writeFileSync(
                rutaLogActividad,
                lineas.length ? lineas.join("\n") + "\n" : "",
                "utf8",
            );
        } catch {
            // Si el archivo no existe o está bloqueado, el próximo evento
            // vuelve a intentar la rotación sin interrumpir la actividad.
        }
    }

    function emitirActividad(evento) {
        const entrada = { ts: Date.now(), ...evento };
        actividadLog.push(entrada);
        if (actividadLog.length > MAX_EVENTOS_ACTIVIDAD) actividadLog.shift();

        // Sync para que «limpiar» no pueda ser pisado por una escritura
        // pendiente y para que el historial y el archivo siempre coincidan.
        try {
            rotarLogSiHaceFalta();
            fs.appendFileSync(rutaLogActividad, JSON.stringify(entrada) + "\n");
        } catch (err) {
            console.error("No se pudo escribir el log de actividad:", err.message);
        }

        for (const res of clientesActividad) {
            res.write(`event: evento\ndata: ${JSON.stringify(entrada)}\n\n`);
        }
        return entrada;
    }

    function limpiar() {
        actividadLog = [];
        try { fs.writeFileSync(rutaLogActividad, ""); } catch (error) {
            console.error("No se pudo limpiar el log de actividad:", error.message);
        }
        for (const cliente of clientesActividad) {
            cliente.write(`event: limpiado\ndata: {}\n\n`);
        }
    }

    function conectarStream(req, res) {
        res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
        });
        res.write(`event: historial\ndata: ${JSON.stringify(actividadLog)}\n\n`);
        clientesActividad.add(res);
        req.on("close", () => clientesActividad.delete(res));
    }

    return { emitirActividad, limpiar, conectarStream };
}

module.exports = { crearActividad };

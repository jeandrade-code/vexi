/**
 * Actividad en vivo + persistencia JSONL + endpoint de prueba contra cerebro.
 */

const path = require("node:path");
const fs = require("node:fs");

function crearActividad({ rutas }) {
    const MAX_EVENTOS_ACTIVIDAD = 300;
    let actividadLog = [];
    const clientesActividad = new Set();

    const dirLogsActividad = rutas.LOGS_DIR;
    const rutaLogActividad = path.join(dirLogsActividad, "actividad.jsonl");
    fs.mkdirSync(dirLogsActividad, { recursive: true });

    function emitirActividad(evento) {
        const entrada = { ts: Date.now(), ...evento };
        actividadLog.push(entrada);
        if (actividadLog.length > MAX_EVENTOS_ACTIVIDAD) actividadLog.shift();

        fs.appendFile(rutaLogActividad, JSON.stringify(entrada) + "\n", (err) => {
            if (err) console.error("No se pudo escribir el log de actividad:", err.message);
        });

        for (const res of clientesActividad) {
            res.write(`event: evento\ndata: ${JSON.stringify(entrada)}\n\n`);
        }
        return entrada;
    }

    function limpiar() {
        actividadLog = [];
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

/**
 * Evaluación de regex del MODELO sin riesgo de ReDoS.
 *
 * Un patrón como /(a+)+$/ de 32 caracteres puede congelar el proceso
 * 26 segundos o más: mientras corre, TODO el servicio queda bloqueado
 * porque node es single-thread. La solución es evaluar el regex en un
 * worker_thread con timeout: si excede el límite, el worker se mata y
 * se le devuelve un error al modelo.
 */
const { Worker } = require("node:worker_threads");
const path = require("node:path");
const i18nServicio = require(path.join(__dirname, "..", "..", "database", "i18n-servicio"));

const CODIGO_WORKER = `
const { parentPort, workerData } = require("node:worker_threads");
const { items, patron, flags } = workerData;
let regex;
try { regex = new RegExp(patron, flags); } catch (e) {
    parentPort.postMessage({ error: "INVALID_REGEX: " + e.message });
    process.exit(0);
}
const resultados = [];
outer:
for (const item of items) {
    const { ruta, lineas, maxPorArchivo } = item;
    let porArchivo = 0;
    for (let i = 0; i < lineas.length && porArchivo < maxPorArchivo; i++) {
        regex.lastIndex = 0;
        try {
            if (regex.test(lineas[i])) {
                resultados.push({ archivo: ruta, linea: i + 1, texto: lineas[i].slice(0, 300) });
                porArchivo++;
            }
        } catch { break outer; }
    }
}
parentPort.postMessage({ resultados });
`;

const MAX_PATRON = 500;

/**
 * Evalúa el patrón sobre muchos archivos en un worker con timeout.
 *
 * items: [{ ruta, lineas: string[] }]
 * Devuelve { resultados, timeout?: true } o lanza si el patrón es
 * sintácticamente inválido o excede el tiempo.
 */
function buscarConRegex(items, patron, flags, timeoutMs = 3000) {
    if (typeof patron !== "string" || !patron.trim()) {
        throw new Error(i18nServicio.t("backend.err.patron_faltante"));
    }
    if (patron.length > MAX_PATRON) {
        throw new Error(i18nServicio.t("backend.err.patron_largo", { max: MAX_PATRON }));
    }

    return new Promise((resolve, reject) => {
        let worker;
        try {
            worker = new Worker(CODIGO_WORKER, {
                eval: true,
                workerData: { items, patron, flags: flags || "g" },
            });
        } catch (e) {
            return reject(new Error(i18nServicio.t("backend.err.regex", { err: e.message })));
        }

        const timer = setTimeout(() => {
            try { worker.terminate(); } catch {}
            reject(new Error(
                `El patrón es demasiado complejo y superó el límite de ${(timeoutMs / 1000).toFixed(1)} s ` +
                `(protección contra ReDoS). Simplificá el patrón.`
            ));
        }, timeoutMs);

        worker.on("message", (msg) => {
            clearTimeout(timer);
            if (msg && msg.error) return reject(new Error(msg.error));
            resolve({ resultados: (msg && msg.resultados) || [] });
        });
        worker.on("error", (e) => {
            clearTimeout(timer);
            reject(new Error("Regex inválida: " + e.message));
        });
        worker.on("exit", (code) => {
            if (code !== 0) { clearTimeout(timer); }
        });
    });
}

module.exports = { buscarConRegex, MAX_PATRON };

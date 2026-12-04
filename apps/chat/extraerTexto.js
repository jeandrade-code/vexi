"use strict";
/**
 * FILTRO UNIVERSAL DE DOCUMENTOS — apps\chat\extraerTexto.js
 *
 * A CUALQUIER adjunto de un formato conocido (texto plano, código, oficina,
 * PDF, OpenDocument, RTF) se le saca el texto acá mismo, en el servicio de
 * chat, y se le manda a VexIA ya como contenidoTexto. Así cualquier
 * proveedor, tenga o no soporta_documentos, puede "leer" el documento.
 *
 * Cada formato prueba primero la librería más específica y, si falla o no
 * está instalada, cae a la siguiente (todas son opcionales: si falta una, el
 * motivo dice exactamente cuál instalar).
 *
 *   .pdf                    pdf-parse  ->  officeparser
 *   .docx                   mammoth    ->  officeparser
 *   .doc (Word viejo)       word-extractor
 *   .xlsx .xls .ods         xlsx (0.20.3+)  ->  officeparser
 *   .pptx .odt .odp         officeparser
 *   .rtf                    (sin librería, se limpia acá mismo)
 *
 * Instalación (en apps\chat):
 *   npm install
 *
 * `xlsx` se instala desde el CDN oficial de SheetJS fijado en package.json
 * (0.20.3+). La versión del registro npm (0.18.5) tiene advisories de
 * prototype pollution y ReDoS sin parche en npm.
 */
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const i18nServicio = require(path.join(__dirname, "..", "..", "database", "i18n-servicio"));

// require "suave": si la librería no está, devuelve null y se avisa una vez.
const faltantes = [];
function cargarOpcional(nombre) {
    try {
        return require(nombre);
    } catch (e) {
        faltantes.push(nombre);
        return null;
    }
}

const officeParser = cargarOpcional("officeparser");
const mammoth = cargarOpcional("mammoth");
const SheetJS = cargarOpcional("xlsx");
const pdfParse = cargarOpcional("pdf-parse");
const WordExtractor = cargarOpcional("word-extractor");

if (faltantes.length) {
    console.error("⚠️", i18nServicio.t("backend.log.faltan_librerias_extraer", {
        libs: faltantes.join(", "),
        paquetes: faltantes.join(" "),
    }));
}

// Todo lo que se puede leer directamente como texto UTF-8, tal cual.
const EXTENSIONES_TEXTO_PLANO = [
    ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".log", ".tex",
    ".js", ".mjs", ".cjs", ".ts", ".jsx", ".tsx", ".vue", ".svelte",
    ".py", ".php", ".rb", ".go", ".rs", ".java", ".kt", ".swift", ".dart",
    ".c", ".cpp", ".h", ".hpp", ".cs", ".vb", ".lua", ".r", ".pl", ".asm",
    ".html", ".htm", ".css", ".scss", ".sass", ".less", ".xml", ".svg",
    ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf", ".properties", ".env",
    ".sql", ".sh", ".bat", ".cmd", ".ps1", ".gradle", ".gitignore", ".srt", ".vtt",
];

// Formatos de oficina / binarios que se abren con las librerías de arriba.
const EXTENSIONES_OFFICE = [
    ".pdf", ".docx", ".doc", ".xlsx", ".xls", ".ods", ".pptx", ".odt", ".odp", ".rtf",
];

function esTextoPlano(tipoMime, nombre) {
    if (tipoMime && (tipoMime.startsWith("text/") || tipoMime === "application/json")) return true;
    return EXTENSIONES_TEXTO_PLANO.includes(path.extname(nombre || "").toLowerCase());
}

function esOffice(nombre) {
    return EXTENSIONES_OFFICE.includes(path.extname(nombre || "").toLowerCase());
}

function esExtraible(tipoMime, nombre) {
    return esTextoPlano(tipoMime, nombre) || esOffice(nombre);
}

// ---------- Extractores individuales ----------

// officeparser trabaja más confiable contra una ruta real en disco que
// contra un buffer en memoria, así que se vuelca a un temporal descartable.
async function conOfficeParser(buffer, ext) {
    if (!officeParser) throw new Error("falta la librería officeparser");
    const tmpPath = path.join(os.tmpdir(), `vexi-doc-${crypto.randomUUID()}${ext}`);
    fs.writeFileSync(tmpPath, buffer);
    try {
        // Compatible con las dos APIs de officeparser: la clásica
        // (parseOfficeAsync -> string) y la nueva (OfficeParser.parseOffice
        // -> objeto con .toText()).
        // officeparser v8: top-level parseOffice() devuelve un AST; el
        // texto se obtiene con await ast.to("text") -> { value }.
        // v7 y anteriores: parseOfficeAsync() devuelve string.
        if (typeof officeParser.parseOffice === "function") {
            const ast = await officeParser.parseOffice(tmpPath);
            if (typeof ast === "string") return ast;
            if (ast && typeof ast.to === "function") {
                const r = await ast.to("text");
                if (typeof r === "string") return r;
                if (r && typeof r.value === "string") return r.value;
            }
            if (ast && typeof ast.toText === "function") return ast.toText();
        }
        if (typeof officeParser.parseOfficeAsync === "function") {
            return await officeParser.parseOfficeAsync(tmpPath);
        }
        throw new Error("la versión instalada de officeparser tiene una API que no reconozco");
    } finally {
        fs.unlink(tmpPath, () => {});
    }
}

async function conMammoth(buffer) {
    if (!mammoth) throw new Error("falta la librería mammoth");
    const r = await mammoth.extractRawText({ buffer });
    return r.value;
}

async function conPdfParse(buffer) {
    if (!pdfParse) throw new Error("falta la librería pdf-parse");
    const fn = typeof pdfParse === "function" ? pdfParse : pdfParse.default;
    if (typeof fn !== "function") throw new Error("pdf-parse instalada es incompatible: usá npm install pdf-parse@1.1.1");
    const r = await fn(buffer);
    return r.text;
}

async function conWordExtractor(buffer) {
    if (!WordExtractor) throw new Error("falta la librería word-extractor");
    const doc = await new WordExtractor().extract(buffer);
    return doc.getBody();
}

async function conSheetJS(buffer) {
    if (!SheetJS) throw new Error("falta la librería xlsx");
    const libro = SheetJS.read(buffer, { type: "buffer" });
    return libro.SheetNames.map((hoja) => {
        const csv = SheetJS.utils.sheet_to_csv(libro.Sheets[hoja]);
        return `## Hoja: ${hoja}\n${csv}`;
    }).join("\n\n");
}

// RTF sin librería: quita grupos de control, comandos y deja el texto.
function rtfATexto(buffer) {
    let t = buffer.toString("latin1");
    t = t.replace(/\\'([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    t = t.replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(n < 0 ? Number(n) + 65536 : Number(n)));
    t = t.replace(/\{\\\*[^{}]*\}/g, "");              // destinos opcionales
    t = t.replace(/\{\\(fonttbl|colortbl|stylesheet|info)[^]*?\}\s*\}/g, "");
    t = t.replace(/\\(par|line)\b ?/g, "\n").replace(/\\tab\b ?/g, "\t");
    t = t.replace(/\\[a-zA-Z]+-?\d* ?/g, "").replace(/[{}]/g, "");
    return t.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n");
}

// Para cada extensión: lista ordenada de intentos (el primero que dé texto gana).
function intentosPara(ext) {
    switch (ext) {
        case ".pdf": return [["pdf-parse", (b) => conPdfParse(b)], ["officeparser", (b) => conOfficeParser(b, ext)]];
        case ".docx": return [["mammoth", (b) => conMammoth(b)], ["officeparser", (b) => conOfficeParser(b, ext)]];
        case ".doc": return [["word-extractor", (b) => conWordExtractor(b)]];
        case ".xlsx":
        case ".xls":
        case ".ods": return [["xlsx", (b) => conSheetJS(b)], ["officeparser", (b) => conOfficeParser(b, ext)]];
        case ".rtf": return [["rtf", (b) => Promise.resolve(rtfATexto(b))]];
        default: return [["officeparser", (b) => conOfficeParser(b, ext)]]; // .pptx .odt .odp
    }
}

/**
 * Intenta sacarle el texto a un adjunto, sea cual sea su formato.
 *
 * @param {Buffer} buffer       contenido crudo del archivo
 * @param {string} nombre       nombre original (para mirar la extensión)
 * @param {string} tipoMime     mime-type reportado por el navegador
 * @returns {Promise<{textoOk:true,texto:string}|{textoOk:false,motivo:string}>}
 */
async function _extraerTextoDeAdjuntoEnProceso(buffer, nombre, tipoMime) {
    if (esTextoPlano(tipoMime, nombre)) {
        return { textoOk: true, texto: buffer.toString("utf8") };
    }

    if (esOffice(nombre)) {
        const ext = path.extname(nombre).toLowerCase();
        const errores = [];
        let algunoLeyo = false;
        for (const [libreria, extraer] of intentosPara(ext)) {
            try {
                const texto = await extraer(buffer);
                algunoLeyo = true;
                if (texto && String(texto).trim()) return { textoOk: true, texto: String(texto) };
                errores.push(`${libreria}: no encontró texto`);
            } catch (error) {
                errores.push(`${libreria}: ${String(error.message).split("\n")[0]}`);
            }
        }
        if (algunoLeyo && errores.every((e) => e.includes("no encontró texto"))) {
            return { textoOk: false, motivo: "El documento no tiene texto extraíble (¿está escaneado como imagen, o vacío?)." };
        }
        return { textoOk: false, motivo: `No se pudo leer el documento (${errores.join(" | ")}).` };
    }

    return {
        textoOk: false,
        motivo: `El formato "${path.extname(nombre) || "desconocido"}" todavía no está soportado.`,
    };
}

// Los formatos de oficina se procesan en un worker aparte: xlsx y varios
// parsers son síncronos y un archivo malicioso podía bloquear el event loop
// del chat. El worker se termina si supera el timeout.
const TIMEOUT_EXTRACCION_MS = Math.max(
    1000,
    Number(process.env.VEXI_EXTRACCION_TIMEOUT_MS) || 15000,
);

function _extraerEnWorker(buffer, nombre, tipoMime) {
    return new Promise((resolve) => {
        let terminado = false;
        let worker;
        const finalizar = (resultado) => {
            if (terminado) return;
            terminado = true;
            clearTimeout(timer);
            try { worker.terminate(); } catch { /* ya terminó */ }
            resolve(resultado);
        };
        const timer = setTimeout(() => {
            finalizar({
                textoOk: false,
                motivo: `La extracción tardó más de ${TIMEOUT_EXTRACCION_MS / 1000}s y se canceló.`,
            });
        }, TIMEOUT_EXTRACCION_MS);

        try {
            worker = new Worker(__filename, {
                workerData: { buffer, nombre, tipoMime },
            });
        } catch (error) {
            clearTimeout(timer);
            resolve({ textoOk: false, motivo: `No se pudo iniciar la extracción: ${error.message}` });
            return;
        }

        worker.once("message", (resultado) => finalizar(resultado));
        worker.once("error", (error) => finalizar({
            textoOk: false,
            motivo: `No se pudo leer el documento: ${error.message}`,
        }));
        worker.once("exit", (codigo) => {
            if (codigo !== 0) {
                finalizar({
                    textoOk: false,
                    motivo: `La extracción terminó con código ${codigo}.`,
                });
            }
        });
    });
}

async function extraerTextoDeAdjunto(buffer, nombre, tipoMime) {
    if (esTextoPlano(tipoMime, nombre)) {
        return { textoOk: true, texto: buffer.toString("utf8") };
    }
    if (esOffice(nombre)) {
        return _extraerEnWorker(buffer, nombre, tipoMime);
    }
    return _extraerTextoDeAdjuntoEnProceso(buffer, nombre, tipoMime);
}

if (!isMainThread && parentPort) {
    // Los Buffers llegan al worker como Uint8Array: las librerías de
    // oficina esperan Buffer, así que se reconstruye antes de parsear.
    _extraerTextoDeAdjuntoEnProceso(
        Buffer.isBuffer(workerData?.buffer)
            ? workerData.buffer
            : Buffer.from(workerData?.buffer || []),
        workerData?.nombre,
        workerData?.tipoMime,
    )
        .then((resultado) => parentPort.postMessage(resultado))
        .catch((error) => parentPort.postMessage({
            textoOk: false,
            motivo: String(error?.message || error),
        }));
}

module.exports = {
    extraerTextoDeAdjunto,
    esTextoPlano,
    esOffice,
    esExtraible,
    EXTENSIONES_TEXTO_PLANO,
    EXTENSIONES_OFFICE,
};
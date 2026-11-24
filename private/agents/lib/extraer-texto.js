"use strict";
/**
 * shared-extractor — private/agents/lib/extraer-texto.js
 *
 * Extractor universal de documentos usado por el servicio de agentes
 * (Etapa 1). Es la misma lógica que apps/chat/extraerTexto.js, reubicada
 * para que ambos servicios (chat y agentes) compartan un solo punto de
 * extracción sin duplicar código.
 *
 * Soporta: txt/md/csv/json/pdf/docx/doc/xlsx/xls/ods/pptx/odt/odp/rtf
 * (mammoth, pdf-parse, xlsx, officeparser; todas opcionales).
 *
 * Instalación sugerida (en apps/chat, donde ya viven las dependencias):
 *   npm install officeparser mammoth xlsx pdf-parse@1.1.1 word-extractor
 *
 * El agente solo lee archivos dentro de su workspace (jaula validada),
 * nunca sigue symlinks, y nunca lee fuera de data/ ni de la raíz de Vexi.
 */

const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const crypto = require("node:crypto");
const i18nServicio = require(path.join(__dirname, "..", "..", "..", "database", "i18n-servicio"));

// require "suave": si la librería no está, devuelve null y se avisa una vez.
const faltantes = [];
function cargarOpcional(nombre) {
    // Intentar primero resolución normal y luego los node_modules de apps/chat
    // (donde viven las dependencias de oficina en este repo).
    const candidatos = [nombre];
    try {
        const path = require("node:path");
        candidatos.push(path.join(__dirname, "..", "..", "..", "apps", "chat", "node_modules", nombre));
    } catch { /* noop */ }
    for (const c of candidatos) {
        try {
            return require(c);
        } catch (e) { /* probar siguiente */ }
    }
    faltantes.push(nombre);
    return null;
}

const officeParser = cargarOpcional("officeparser");
const mammoth = cargarOpcional("mammoth");
const SheetJS = cargarOpcional("xlsx");
const pdfParse = cargarOpcional("pdf-parse");
const WordExtractor = cargarOpcional("word-extractor");

if (faltantes.length) {
    console.error("⚠️", i18nServicio.t("backend.log.faltan_librerias", {
        modulo: "extraer-texto.js",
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

async function conOfficeParser(buffer, ext) {
    if (!officeParser) throw new Error("falta la librería officeparser");
    const tmpPath = path.join(os.tmpdir(), `vexi-doc-${crypto.randomUUID()}${ext}`);
    fs.writeFileSync(tmpPath, buffer);
    try {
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
        throw new Error("la versión instalada de officeparser tiene una API que no reconocemos");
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
    t = t.replace(/\{\\\*[^{}]*\}/g, "");
    t = t.replace(/\{\\(fonttbl|colortbl|stylesheet|info)[^]*?\}\s*\}/g, "");
    t = t.replace(/\\(par|line)\b ?/g, "\n").replace(/\\tab\b ?/g, "\t");
    t = t.replace(/\\[a-zA-Z]+-?\d* ?/g, "").replace(/[{}]/g, "");
    return t.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n");
}

function intentosPara(ext) {
    switch (ext) {
        case ".pdf": return [["pdf-parse", (b) => conPdfParse(b)], ["officeparser", (b) => conOfficeParser(b, ext)]];
        case ".docx": return [["mammoth", (b) => conMammoth(b)], ["officeparser", (b) => conOfficeParser(b, ext)]];
        case ".doc": return [["word-extractor", (b) => conWordExtractor(b)]];
        case ".xlsx":
        case ".xls":
        case ".ods": return [["xlsx", (b) => conSheetJS(b)], ["officeparser", (b) => conOfficeParser(b, ext)]];
        case ".rtf": return [["rtf", (b) => Promise.resolve(rtfATexto(b))]];
        default: return [["officeparser", (b) => conOfficeParser(b, ext)]];
    }
}

/**
 * Extrae texto de un documento.
 *
 * @param {Buffer} buffer   contenido crudo del archivo
 * @param {string} nombre   nombre original (para mirar la extensión)
 * @param {string} tipoMime mime-type reportado por el llamador
 * @returns {Promise<{textoOk:true,texto:string}|{textoOk:false,motivo:string}>}
 */
async function extraerTextoDeDocumento(buffer, nombre, tipoMime) {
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

module.exports = {
    extraerTextoDeDocumento,
    esTextoPlano,
    esOffice,
    esExtraible,
    EXTENSIONES_TEXTO_PLANO,
    EXTENSIONES_OFFICE,
};

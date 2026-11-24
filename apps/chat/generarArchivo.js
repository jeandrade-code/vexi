"use strict";
/**
 * GENERADOR DE ARCHIVOS BINARIOS REALES — apps\chat\generarArchivo.js
 *
 * PROBLEMA QUE RESUELVE:
 * El modelo de IA solo puede devolver texto (no puede escribir los bytes
 * reales de un .docx/.xlsx/.pptx/.pdf). Este módulo toma ese texto y arma
 * un binario válido de verdad con una librería específica por formato.
 * Los formatos de texto plano (.txt, .md, .csv, .json, código, etc.) no
 * pasan por acá.
 *
 * CAMBIOS EN ESTA VERSIÓN (por los "archivos corruptos" que seguían apareciendo):
 *   1. Detecta cuando el modelo devolvió base64 o una "cabecera ZIP" escrita
 *      a mano ("PK...") en vez de texto. Eso NO se puede convertir en un
 *      documento (el base64 que inventa un modelo nunca es un .docx válido),
 *      así que ya no se guarda un archivo roto: se devuelve un aviso claro.
 *   2. Después de generar, verifica la firma del archivo (PK / %PDF). Si la
 *      librería falló o no está instalada, ya NO se guarda texto plano con
 *      extensión .docx (eso es lo que Word marcaba como corrupto): se guarda
 *      con la extensión honesta (.txt / .csv) y se devuelve un aviso.
 *   3. Soporta **negrita** dentro de párrafos en Word y limpia los
 *      marcadores markdown en PDF/PowerPoint.
 *   4. .xls se genera como .xlsx (ExcelJS escribe formato xlsx; con
 *      extensión .xls Excel mostraba una advertencia de formato).
 *   5. Al cargar, avisa en consola qué librerías faltan.
 *
 * Requiere (npm install en apps\chat):
 *   npm install docx exceljs pdfkit pptxgenjs
 */
const path = require("node:path");
const i18nServicio = require(path.join(__dirname, "..", "..", "database", "i18n-servicio"));

const EXTENSIONES_BINARIAS = [".docx", ".xlsx", ".xls", ".pptx", ".pdf"];
const LIBRERIAS = { ".docx": "docx", ".xlsx": "exceljs", ".pptx": "pptxgenjs", ".pdf": "pdfkit" };

function esBinarioGenerable(nombre) {
    return EXTENSIONES_BINARIAS.includes(path.extname(nombre || "").toLowerCase());
}

// Aviso temprano en consola si falta alguna librería (causa típica de que
// el archivo termine siendo texto plano con extensión de Word/Excel).
(function avisarLibreriasFaltantes() {
    const faltan = [...new Set(Object.values(LIBRERIAS))].filter((lib) => {
        try { require.resolve(lib); return false; } catch { return true; }
    });
    if (faltan.length) {
        console.error("⚠️", i18nServicio.t("backend.log.faltan_librerias_generar", {
            libs: faltan.join(", "),
            paquetes: faltan.join(" "),
        }));
    }
})();

// ---------- Limpieza y detección de contenido inservible ----------

// XML 1.0 solo permite: #x9 | #xA | #xD | [#x20-#xD7FF] | [#xE000-#xFFFD]
// | [#x10000-#x10FFFF]. Todo lo demás es basura que Word/Excel/PowerPoint
// rechazan con "contenido no legible" aunque el ZIP esté bien armado.
// Los saltos de línea y tabulaciones NO se tocan (son válidos).
function sanitizarParaOffice(texto) {
    if (texto == null) return "";
    const original = String(texto);
    const limpio = original
        // C0 controls (excepto \t \n \r) y DEL
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
        // No-caracteres Unicode
        .replace(/[\uFFFE\uFFFF]/g, "")
        // Surrogates sueltos: high sin low detrás, low sin high delante
        .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "")
        .replace(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
    if (limpio.length !== original.length) {
        console.warn("⚠️", i18nServicio.t("backend.log.sanitizados", { n: original.length - limpio.length }));
    }
    return limpio;
}

// Si el modelo dejó las cercas ``` dentro del contenido, se sacan.
function limpiarContenidoModelo(texto) {
    let t = String(texto ?? "").replace(/^\uFEFF/, "").trim();
    t = t.replace(/^```[^\n]*\n/, "").replace(/\n```$/, "");
    return sanitizarParaOffice(t);
}

// ¿Esto es base64 / una cabecera de ZIP escrita a mano en vez de texto?
function pareceBase64OBinario(texto) {
    const t = String(texto ?? "").trim();
    if (!t) return false;
    // "PK" + caracteres de control/espacios: el modelo imitando la cabecera de un .docx
    if (/^PK[\s\u0000-\u001f]{3,}/.test(t)) return true;
    const compacto = t.replace(/\s+/g, "");
    if (compacto.length < 200) return false;
    // Base64 empieza típicamente con "UEsDB" (= "PK\x03\x04") si era un zip/docx/xlsx/pptx
    if (/^UEsDB/.test(compacto)) return true;
    // Texto normal tiene espacios entre palabras; base64 no.
    const lineasConEspacios = t.split(/\r?\n/).filter((l) => /\s/.test(l.trim())).length;
    return lineasConEspacios === 0 && /^[A-Za-z0-9+/=]+$/.test(compacto);
}

// Marcadores markdown en línea (**negrita**, __negrita__, `código`) fuera de Word.
function sinMarcasInline(texto) {
    return String(texto).replace(/\*\*(.+?)\*\*/g, "$1").replace(/__(.+?)__/g, "$1").replace(/`([^`]+)`/g, "$1");
}

// Le da algo de estructura al texto plano del modelo: reconoce
// encabezados markdown (#, ##, ###) y viñetas (-, *), útil para
// docx/pptx. Un "---" en línea propia separa diapositivas (pptx).
function analizarLineas(texto) {
    return String(texto || "")
        .split(/\r?\n/)
        .map((linea) => {
            const t = linea.trim();
            const encabezado = t.match(/^(#{1,3})\s+(.*)/);
            if (encabezado) return { tipo: "encabezado", nivel: encabezado[1].length, texto: encabezado[2] };
            const vinieta = t.match(/^[-*]\s+(.*)/);
            if (vinieta) return { tipo: "vinieta", texto: vinieta[1] };
            if (!t) return { tipo: "vacio" };
            return { tipo: "parrafo", texto: t };
        });
}

// ---------- Generadores por formato ----------

async function generarDocx(texto) {
    const { Document, Packer, Paragraph, TextRun, HeadingLevel } = require("docx");
    const lineas = analizarLineas(texto);
    const niveles = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];

    // Convierte **negrita** en TextRun con bold; el resto va normal.
    const runs = (t) => String(t).split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((parte) => {
        const m = parte.match(/^\*\*([^*]+)\*\*$/);
        return m ? new TextRun({ text: m[1], bold: true }) : new TextRun({ text: sinMarcasInline(parte) });
    });

    const parrafos = lineas.map((l) => {
        if (l.tipo === "encabezado") {
            return new Paragraph({ text: sinMarcasInline(l.texto), heading: niveles[l.nivel - 1] || HeadingLevel.HEADING_3 });
        }
        if (l.tipo === "vinieta") return new Paragraph({ children: runs(l.texto), bullet: { level: 0 } });
        if (l.tipo === "vacio") return new Paragraph({ text: "" });
        return new Paragraph({ children: runs(l.texto), spacing: { after: 120 } });
    });

    const doc = new Document({ sections: [{ children: parrafos }] });
    return Buffer.from(await Packer.toBuffer(doc));
}

async function generarPdf(texto) {
    const PDFDocument = require("pdfkit");
    const doc = new PDFDocument({ margin: 50 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    const listo = new Promise((resolve, reject) => {
        doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.on("error", reject);
    });

    for (const l of analizarLineas(texto)) {
        if (l.tipo === "encabezado") {
            doc.moveDown(0.5).fontSize(20 - l.nivel * 2).text(sinMarcasInline(l.texto), { underline: l.nivel === 1 });
            doc.fontSize(12);
        } else if (l.tipo === "vinieta") {
            doc.text(`•  ${sinMarcasInline(l.texto)}`, { indent: 15 });
        } else if (l.tipo === "vacio") {
            doc.moveDown(0.5);
        } else {
            doc.text(sinMarcasInline(l.texto));
        }
    }
    doc.end();
    return listo;
}

async function generarXlsx(texto) {
    const ExcelJS = require("exceljs");
    const wb = new ExcelJS.Workbook();
    const hoja = wb.addWorksheet("Datos");

    const lineas = String(texto || "").split(/\r?\n/).filter((l) => l.trim() !== "");
    for (const linea of lineas) {
        // Soporta filas separadas por tab, ; o , — lo más común en lo
        // que devuelva el modelo cuando arma una tabla en texto plano.
        // También tolera tablas markdown con "|".
        if (/^\s*\|?[\s:|-]+\|?\s*$/.test(linea) && linea.includes("-")) continue; // fila "|---|---|"
        const separador = linea.includes("\t") ? "\t" : linea.includes("|") ? "|" : linea.includes(";") ? ";" : ",";
        let celdas = linea.split(separador).map((c) => c.trim());
        if (separador === "|") celdas = celdas.filter((c, i, a) => !((i === 0 || i === a.length - 1) && c === ""));
        hoja.addRow(celdas);
    }
    hoja.columns.forEach((col) => { col.width = 22; });
    return Buffer.from(await wb.xlsx.writeBuffer());
}

async function generarPptx(texto) {
    const PptxGenJS = require("pptxgenjs");
    const pres = new PptxGenJS();

    // Cada bloque separado por una línea "---" es una diapositiva nueva.
    const bloques = String(texto || "").split(/\r?\n---\r?\n/);
    for (const bloque of bloques) {
        const slide = pres.addSlide();
        let y = 0.4;
        for (const l of analizarLineas(bloque)) {
            if (l.tipo === "vacio") continue;
            const esTitulo = l.tipo === "encabezado" && l.nivel === 1;
            const contenido = sinMarcasInline(l.texto);
            slide.addText(l.tipo === "vinieta" ? `•  ${contenido}` : contenido, {
                x: 0.5, y, w: 9, fontSize: esTitulo ? 28 : 16, bold: esTitulo,
            });
            y += esTitulo ? 0.9 : 0.5;
        }
    }
    return Buffer.from(await pres.write("nodebuffer"));
}

// ---------- Verificación de firma ----------
function firmaValida(ext, buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 8) return false;
    if (ext === ".pdf") return buffer.slice(0, 5).toString("latin1") === "%PDF-";
    return buffer[0] === 0x50 && buffer[1] === 0x4b; // "PK": docx/xlsx/pptx son ZIP
}

function cambiarExtension(nombre, nuevaExt) {
    const ext = path.extname(nombre);
    return (ext ? nombre.slice(0, -ext.length) : nombre) + nuevaExt;
}

/**
 * Punto de entrada. Recibe el texto que devolvió el modelo y el nombre de
 * archivo pedido. Devuelve SIEMPRE un objeto:
 *   { buffer, nombre, aviso? }
 *   - buffer: Buffer listo para escribir a disco, o null si no hay nada
 *             útil que guardar (contenido inservible).
 *   - nombre: nombre final (puede cambiar de extensión: .xls -> .xlsx, o
 *             .docx -> .txt si no se pudo armar el binario real).
 *   - aviso:  texto para mostrarle al usuario en el chat, si pasó algo.
 */
async function generarBufferDeArchivo(nombre, contenidoTexto) {
    let ext = path.extname(nombre || "").toLowerCase();
    const texto = limpiarContenidoModelo(contenidoTexto);

    if (!EXTENSIONES_BINARIAS.includes(ext)) {
        return { buffer: Buffer.from(String(contenidoTexto ?? ""), "utf8"), nombre };
    }

    if (pareceBase64OBinario(texto)) {
        return {
            buffer: null,
            nombre,
            aviso:
                `No pude crear "${nombre}": la IA devolvió base64/bytes en vez del texto del documento, ` +
                `y eso no se puede convertir en un archivo válido. Pedile de nuevo el documento ` +
                `(ejemplo: "escribí el contenido como texto normal, con títulos y viñetas").`,
        };
    }

    if (!texto) {
        return { buffer: null, nombre, aviso: `No pude crear "${nombre}": la IA no devolvió contenido para el archivo.` };
    }

    let nombreFinal = nombre;
    if (ext === ".xls") { nombreFinal = cambiarExtension(nombre, ".xlsx"); ext = ".xlsx"; }

    try {
        let buffer;
        if (ext === ".docx") buffer = await generarDocx(texto);
        else if (ext === ".pdf") buffer = await generarPdf(texto);
        else if (ext === ".xlsx") buffer = await generarXlsx(texto);
        else if (ext === ".pptx") buffer = await generarPptx(texto);

        if (!firmaValida(ext, buffer)) throw new Error("el archivo generado no tiene una firma válida");
        return { buffer, nombre: nombreFinal };
    } catch (error) {
        const motivo = String(error.message).split("\n")[0];
        console.error("⚠️", i18nServicio.t("backend.log.generar", { nombre: nombreFinal, ext }), motivo);
        const lib = LIBRERIAS[ext];
        const extTexto = ext === ".xlsx" ? ".csv" : ".txt";
        return {
            buffer: Buffer.from(texto, "utf8"),
            nombre: cambiarExtension(nombreFinal, extTexto),
            aviso:
                `No pude armar "${nombreFinal}" como ${ext} real (${motivo}). ` +
                `Te guardé el contenido como ${extTexto} para que no se pierda. ` +
                (lib ? `Falta o falló la librería "${lib}": instalala con "npm install ${lib}" en apps\\chat y reiniciá el chat.` : ""),
        };
    }
}

module.exports = { generarBufferDeArchivo, esBinarioGenerable, pareceBase64OBinario };
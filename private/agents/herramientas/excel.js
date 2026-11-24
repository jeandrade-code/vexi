const fs = require("node:fs");
const path = require("node:path");
const jaula = require("../jaula");

function _exceljs(rutas) {
    try {
        return require("exceljs");
    } catch {
        return require(path.join(rutas.CHAT_DIR, "node_modules", "exceljs"));
    }
}

// Tope duro de celdas por lectura (rango enorme o hoja gigante).
const MAX_CELDAS = 20000;
const MAX_FILAS_DEFECTO = 50;
const MAX_COLS_DEFECTO = 20;
const MAX_FILAS = 500;
const MAX_COLS = 100;

function _rangoABounds(rango) {
    if (!rango) return null;
    const m = String(rango).match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/i);
    if (!m) return null;
    function col(n) {
        let x = 0;
        for (const c of n.toUpperCase()) x = x * 26 + (c.charCodeAt(0) - 64);
        return x;
    }
    const left = col(m[1]), top = Number(m[2]);
    const right = col(m[3]), bottom = Number(m[4]);
    if (right < left || bottom < top) return null;
    return { left, top, right, bottom };
}

/**
 * Convierte el valor de una celda ExcelJS en texto plano útil.
 * Cubre: fórmulas (incl. compartidas), resultados de error (#REF!...),
 * rich text, hipervínculos y comentarios.
 */
function _celdaATexto(valor) {
    if (valor == null) return "";
    if (typeof valor !== "object") return String(valor);

    if ("formula" in valor || "sharedFormula" in valor) {
        const formula = valor.formula ?? (valor.sharedFormula ? `=compartida(${valor.sharedFormula})` : "");
        const resultado = valor.result;
        const resultadoTxt = (resultado && typeof resultado === "object" && resultado.error)
            ? `ERROR ${resultado.error}`
            : String(resultado ?? "");
        return `${formula ? String(formula) : "(fórmula)"} (valor: ${resultadoTxt})`;
    }
    if (Array.isArray(valor.richText)) {
        return valor.richText.map((p) => String(p?.text ?? "")).join("");
    }
    if (valor.text != null) {
        // Hipervínculo: mostrar el texto visible.
        return String(valor.text);
    }
    if (valor.error != null) {
        return `ERROR ${valor.error}`;
    }
    if (valor.comment) {
        return String(valor.comment.text ?? "(comentario)");
    }
    return String(valor);
}

async function leerExcel(ctx, args) {
    const ExcelJS = _exceljs(ctx.rutas);
    const absoluta = jaula.resolver(ctx.rutaTrabajo, args.ruta);
    if (!fs.existsSync(absoluta)) throw new Error("El archivo no existe.");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(absoluta);

    const nombreHoja = args.hoja;
    const hoja = nombreHoja ? wb.getWorksheet(nombreHoja) : wb.worksheets[0];
    if (!hoja) throw new Error("No se encontró la hoja.");

    const bounds = _rangoABounds(args.rango);
    const _tope = (valor, defecto, limite) => {
        const n = Number(valor);
        if (valor === undefined || valor === null || valor === "") return defecto;
        if (!Number.isInteger(n) || n <= 0) {
            throw new Error(`max_filas/max_columnas deben ser enteros positivos.`);
        }
        return Math.min(n, limite);
    };
    const maxFilas = bounds ? Math.min(bounds.bottom, MAX_FILAS)
        : Math.min(hoja.rowCount, _tope(args.max_filas, MAX_FILAS_DEFECTO, MAX_FILAS));
    const maxCols = bounds ? Math.min(bounds.right, MAX_COLS)
        : Math.min(hoja.columnCount, _tope(args.max_columnas, MAX_COLS_DEFECTO, MAX_COLS));
    const inicioFila = bounds ? bounds.top : 1;
    const inicioCol = bounds ? bounds.left : 1;
    if ((maxFilas - inicioFila + 1) * (maxCols - inicioCol + 1) > MAX_CELDAS) {
        throw new Error(`El rango pedido supera el límite de ${MAX_CELDAS} celdas. Usá max_filas/max_columnas o un rango menor.`);
    }

    const filas = [];
    for (let r = inicioFila; r <= maxFilas; r++) {
        const fila = [];
        for (let c = inicioCol; c <= maxCols; c++) {
            fila.push(_celdaATexto(hoja.getCell(r, c).value));
        }
        filas.push(fila.join("\t"));
    }

    return [
        `Hoja: ${hoja.name} (${hoja.rowCount} filas x ${hoja.columnCount} columnas)`,
        "```tsv",
        filas.join("\n"),
        "```",
    ].join("\n");
}

async function escribirExcel(ctx, args) {
    const absoluta = jaula.resolver(ctx.rutaTrabajo, args.ruta);
    if (!fs.existsSync(absoluta)) throw new Error("El archivo no existe.");
    const bytesAntes = fs.readFileSync(absoluta);

    const conResp = ctx?.respaldos?.conResp
        ? (fn) => ctx.respaldos.conResp(ctx, { ruta: args.ruta, accion: "escribir_excel", bytesAntes }, fn)
        : (fn) => fn();

    return conResp(async () => {
    const ExcelJS = _exceljs(ctx.rutas);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(absoluta);
    const hoja = args.hoja ? wb.getWorksheet(args.hoja) : wb.worksheets[0];
    if (!hoja) throw new Error("No se encontró la hoja.");

    const celdas = Array.isArray(args.celdas) ? args.celdas : [];
    if (!celdas.length) throw new Error("Falta 'celdas' (array de {celda, valor}).");
    if (celdas.length > MAX_CELDAS) {
        throw new Error(`Demasiadas celdas (${celdas.length}). El límite es ${MAX_CELDAS}.`);
    }
    for (const c of celdas) {
        const ref = String(c.celda || "").toUpperCase();
        const m = ref.match(/^([A-Z]+)(\d+)$/);
        if (!m) throw new Error(`Celda inválida: ${c.celda}`);
        let col = 0;
        for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
        const fila = Number(m[2]);
        if (col < 1 || col > 2000 || fila < 1 || fila > 10000) {
            throw new Error(`Celda fuera de rango: ${c.celda} (máx. ${m[1]}≤BFD, fila≤10000).`);
        }
        hoja.getCell(ref).value = c.valor;
    }

    await wb.xlsx.writeFile(absoluta);
    return `Excel actualizado: ${args.ruta}`;
    });
}

module.exports = { leerExcel, escribirExcel, _celdaATexto };

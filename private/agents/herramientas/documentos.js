"use strict";
/**
 * Herramientas de documentos para el sistema de agentes (Etapa 1).
 *
 * - leer_documento: lee un archivo del workspace, extrae su texto
 *   (plano u oficina) y lo devuelve con citas de ruta.
 * - buscar_en_documentos: busca un patrón (texto o regex) sobre el índice
 *   FTS5 de documentos del workspace, o hace búsqueda por contenido
 *   directo si el índice no está disponible.
 *
 * Ambas respaldan la jaula (rutas relativas al workspace, sin seguir
 * symlinks, sin salir del workspace, sin tocar data\ ni rutas del sistema).
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { extraerTextoDeDocumento } = require("../lib/extraer-texto");
const jaula = require("../jaula");

const MAX_BYTES_LECTURA_DEFECTO = 200000;
const CHUNK_TAMANIO = 1500;
const CHUNK_SOLAPAMIENTO = 200;

/**
 * Resuelve y valida una ruta relativa dentro del workspace.
 */
function _rutaValida(ctx, rutaRelativa) {
    if (!rutaRelativa || typeof rutaRelativa !== "string") {
        throw new Error("Falta 'ruta'.");
    }
    return jaula.resolver(ctx.rutaTrabajo, rutaRelativa);
}

/**
 * Handlers de herramientas.
 */
async function leerDocumento(ctx, args) {
    const absoluta = _rutaValida(ctx, args.ruta);
    const maxBytes = Number(args.max_bytes || ctx.maxBytesLectura || MAX_BYTES_LECTURA_DEFECTO);

    let stats;
    try {
        stats = fs.statSync(absoluta);
    } catch {
        throw new Error(`No se encontró el archivo: ${args.ruta}`);
    }
    if (!stats.isFile()) {
        throw new Error(`"${args.ruta}" no es un archivo.`);
    }
    if (stats.size > maxBytes) {
        throw new Error(
            `El archivo excede el límite de lectura (${Math.round(maxBytes / 1024 / 1024)} MB).`
        );
    }

    const buffer = fs.readFileSync(absoluta);
    const tipoMime = args.tipo_mime || "";
    const extraccion = await extraerTextoDeDocumento(buffer, args.ruta, tipoMime);
    if (!extraccion.textoOk) {
        throw new Error(extraccion.motivo || "No se pudo extraer texto del documento.");
    }

    const texto = extraccion.texto;
    const lineas = texto.split(/\r?\n/);
    const totalLineas = lineas.length;

    let desde = 1;
    let hasta = totalLineas;
    if (Number.isInteger(args.desde_linea) && args.desde_linea >= 1) {
        desde = Math.min(args.desde_linea, totalLineas);
    }
    if (Number.isInteger(args.hasta_linea) && args.hasta_linea >= desde) {
        hasta = Math.min(args.hasta_linea, totalLineas);
    }

    const fragmento = lineas.slice(desde - 1, hasta).join("\n");
    const preview = fragmento.length > 4000 ? fragmento.slice(0, 4000) + "\n…[truncado]" : fragmento;

    const rutaRelativa = path.relative(ctx.rutaTrabajo, absoluta).split(path.sep).join("/");
    return [
        `Documento: ${rutaRelativa}`,
        `Tamaño: ${stats.size} bytes · Líneas: ${desde}-${hasta} de ${totalLineas}`,
        `Tipo: ${tipoMime || "detectado por extensión"}`,
        "",
        "```",
        preview,
        "```",
    ].filter(Boolean).join("\n");
}

async function buscarEnDocumentos(ctx, args) {
    const patron = args.patron || args.texto || "";
    if (!patron) throw new Error("Falta 'patron' (o 'texto').");
    const casoSensible = !!args.case_sensitive;
    const maxResultados = Math.min(Math.max(1, Number(args.max_resultados || 50)), 200);
    const rutaFiltro = args.ruta || ""; // ruta relativa opcional para acotar

    const { db } = ctx;
    const espacioId = ctx.agente?.workspace_id;
    if (!espacioId) {
        throw new Error("El agente no tiene un workspace asignado.");
    }

    // Intentar usar el índice FTS5 si existe.
    let indiceDisponible = false;
    try {
        const check = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='docs_fts'").get();
        indiceDisponible = !!check;
    } catch { /* índice no disponible */ }

    let resultados = [];

    if (indiceDisponible) {
        try {
            // FTS5 con unicode61 remove_diacritics 2: búsqueda sin tildes.
            // Usar fts5 MATCH para filtrar por el patrón real.
            const ftsQuery = '"' + String(patron).replace(/"/g, '""') + '"';
            const sql = `
                SELECT dc.id AS chunk_id, dc.contenido, di.ruta_relativa, di.nombre, dc.inicio, dc.fin
                FROM docs_fts fts
                JOIN docs_chunks dc ON dc.id = fts.rowid
                JOIN docs_indice di ON di.id = dc.doc_id
                WHERE docs_fts MATCH ?
                  AND di.espacio_id = ?
                  ${rutaFiltro ? "AND di.ruta_relativa LIKE ?" : ""}
                ORDER BY dc.indice ASC
                LIMIT ?
            `;
            const params = [ftsQuery, espacioId];
            if (rutaFiltro) params.push(`${rutaFiltro}%`);
            params.push(maxResultados);

            const filas = db.prepare(sql).all(params);
            for (const f of filas) {
                resultados.push({
                    ruta: f.ruta_relativa,
                    nombre: f.nombre,
                    fragmento: f.contenido.slice(0, 300),
                    inicio: f.inicio,
                    fin: f.fin,
                });
            }
        } catch (e) {
            // Si falla FTS5, caemos a búsqueda directa.
            indiceDisponible = false;
        }
    }

    if (!indiceDisponible || resultados.length === 0) {
        // Búsqueda directa por archivos del workspace (fallback).
        const rels = _listarArchivosIndexables(ctx.rutaTrabajo, rutaFiltro);
        const flags = casoSensible ? "g" : "gi";
        let regex;
        try {
            regex = new RegExp(patron.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
        } catch {
            throw new Error("Patrón de búsqueda inválido.");
        }

        const encontrados = [];
        for (const rel of rels) {
            if (encontrados.length >= maxResultados) break;
            const abs = path.join(ctx.rutaTrabajo, rel.split("/").join(path.sep));
            try {
                const st = fs.statSync(abs);
                if (!st.isFile() || st.size > MAX_BYTES_LECTURA_DEFECTO) continue;
            } catch { continue; }
            let buffer;
            try { buffer = fs.readFileSync(abs); } catch { continue; }
            const tipoMime = "";
            const ex = await extraerTextoDeDocumento(buffer, rel, tipoMime);
            if (!ex.textoOk) continue;
            const texto = ex.texto;
            let match;
            regex.lastIndex = 0;
            while ((match = regex.exec(texto)) !== null) {
                const inicio = match.index;
                const fin = inicio + match[0].length;
                const inicioLinea = texto.slice(0, inicio).split(/\r?\n/).length;
                const finLinea = texto.slice(0, fin).split(/\r?\n/).length;
                const inicioLineaTexto = texto.slice(0, inicio).lastIndexOf("\n") + 1;
                const finLineaTexto = texto.indexOf("\n", fin);
                const lineaTexto = finLineaTexto === -1
                    ? texto.slice(inicioLineaTexto)
                    : texto.slice(inicioLineaTexto, finLineaTexto);
                encontrados.push({
                    ruta: rel,
                    nombre: path.basename(rel),
                    fragmento: `...${lineaTexto.slice(Math.max(0, inicioLineaTexto - 60), inicioLineaTexto + 200)}...`,
                    inicio: inicioLinea,
                    fin: finLinea,
                });
                if (encontrados.length >= maxResultados) break;
            }
        }
        resultados = resultados.length ? resultados : encontrados;
    }

    if (resultados.length === 0) return "Sin resultados en los documentos del workspace.";

    const lineas = ["Resultados de búsqueda en documentos:"];
    for (const r of resultados.slice(0, maxResultados)) {
        lineas.push(
            `- ${r.ruta} (líneas ${r.inicio}-${r.fin}):\n` +
            `  "${r.fragmento}"`
        );
    }
    return lineas.join("\n");
}

function _listarArchivosIndexables(raiz, filtroRelativo) {
    const resultados = [];
    const max = 5000;

    function recorrer(dir, profundidad) {
        if (profundidad > 10 || resultados.length >= max) return;
        let entradas;
        try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entradas) {
            if (resultados.length >= max) break;
            const nombre = e.name;
            if (nombre.startsWith(".") && nombre !== ".gitignore") continue;
            const ignorar = [".git", "node_modules", "vendor", "dist", "build", "target", "__pycache__", ".venv", "venv", ".vexi-worktrees"];
            if (ignorar.includes(nombre)) continue;
            const full = path.join(dir, nombre);
            let st;
            try { st = fs.statSync(full); } catch { continue; }
            if (st.isSymbolicLink()) continue;
            if (st.isDirectory()) {
                recorrer(full, profundidad + 1);
            } else if (st.isFile()) {
                const rel = path.relative(raiz, full).split(path.sep).join("/");
                if (!filtroRelativo || rel.startsWith(filtroRelativo)) {
                    resultados.push(rel);
                }
            }
        }
    }

    recorrer(raiz, 0);
    return resultados;
}

module.exports = { leerDocumento, buscarEnDocumentos };

"use strict";
/**
 * Índice de documentos FTS5 incremental (Etapa 1).
 *
 * Indexa los documentos de un workspace bajo data/agentes/indice/<espacio>/
 * y mantiene una tabla FTS5 (docs_fts) para búsqueda rápida sin tildes
 * (tokenize='unicode61 remove_diacritics 2').
 *
 * Incremental: solo (re)indexa archivos cuyo mtime/size/hash cambiaron.
 * El índice vive bajo data\ (fuera del workspace), así que los agentes
 * nunca pueden alcanzarlo con sus herramientas de lectura.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const i18nServicio = require(path.join(__dirname, "..", "..", "database", "i18n-servicio"));

const CHUNK_TAMANIO = 1500;
const CHUNK_SOLAPAMIENTO = 200;
const MAX_MB_ARCHIVO = 25;

function _hashSha256(buffer) {
    return crypto.createHash("sha256").update(buffer).digest("hex");
}

function _textoEnChunks(texto, { tamano = CHUNK_TAMANIO, solapamiento = CHUNK_SOLAPAMIENTO } = {}) {
    const chunks = [];
    let i = 0;
    while (i < texto.length) {
        const fin = Math.min(i + tamano, texto.length);
        chunks.push({ indice: chunks.length, contenido: texto.slice(i, fin), inicio: i, fin });
        if (fin >= texto.length) break;
        i = fin - solapamiento;
        if (i < 0) i = 0;
    }
    return chunks;
}

function _extensionesIndexables() {
    return new Set([
        ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".log", ".tex",
        ".js", ".mjs", ".cjs", ".ts", ".jsx", ".tsx", ".vue", ".svelte",
        ".py", ".php", ".rb", ".go", ".rs", ".java", ".kt", ".swift", ".dart",
        ".c", ".cpp", ".h", ".hpp", ".cs", ".vb", ".lua", ".r", ".pl", ".asm",
        ".html", ".htm", ".css", ".scss", ".sass", ".less", ".xml", ".svg",
        ".yml", ".yaml", ".toml", ".ini", ".cfg", ".conf", ".properties", ".env",
        ".sql", ".sh", ".bat", ".cmd", ".ps1", ".gradle", ".gitignore", ".srt", ".vtt",
        ".pdf", ".docx", ".doc", ".xlsx", ".xls", ".ods", ".pptx", ".odt", ".odp", ".rtf",
    ]);
}

const IGNORAR = new Set([
    ".git", "node_modules", "vendor", "dist", "build", "target", ".next", ".nuxt",
    "__pycache__", ".venv", "venv", ".idea", ".vscode", ".vexi-worktrees",
]);

function _debeIgnorar(nombre) {
    if (IGNORAR.has(nombre)) return true;
    if (nombre.startsWith(".")) return true;
    return false;
}

function _listarArchivos(raiz, filtroRelativo) {
    const resultados = [];
    let contador = 0;
    const MAX_ARCHIVOS = 10000;

    function recorrer(dir, profundidad) {
        if (profundidad > 20 || contador >= MAX_ARCHIVOS) return;
        let entradas;
        try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        entradas.sort((a, b) => a.name.localeCompare(b.name));
        for (const e of entradas) {
            if (contador >= MAX_ARCHIVOS) break;
            if (_debeIgnorar(e.name)) continue;
            const full = path.join(dir, e.name);
            let st;
            try { st = fs.lstatSync(full); } catch { continue; }
            if (st.isSymbolicLink()) continue;
            if (st.isDirectory()) {
                recorrer(full, profundidad + 1);
            } else if (st.isFile()) {
                const rel = path.relative(raiz, full).split(path.sep).join("/");
                if (!filtroRelativo || rel.startsWith(filtroRelativo) || filtroRelativo.startsWith(rel)) {
                    resultados.push({ rutaRelativa: rel, rutaAbsoluta: full });
                    contador++;
                }
            }
        }
    }

    recorrer(raiz, 0);
    return resultados;
}

/**
 * Crea (si no existe) el esquema de índice en la BD.
 * Todas las tablas son STRICT; docs_fts es virtual FTS5.
 */
function asegurarEsquema(db) {
    db.exec(`PRAGMA foreign_keys = ON;`);

    db.exec(`
        CREATE TABLE IF NOT EXISTS docs_indice (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            espacio_id      INTEGER NOT NULL,
            ruta_relativa   TEXT NOT NULL,
            nombre          TEXT NOT NULL,
            tipo_mime       TEXT,
            tamaño_bytes    INTEGER NOT NULL DEFAULT 0,
            hash_sha256     TEXT NOT NULL DEFAULT '',
            mtime_ms        INTEGER NOT NULL DEFAULT 0,
            ultima_indexada_en TEXT,
            chunks          INTEGER NOT NULL DEFAULT 0,
            UNIQUE (espacio_id, ruta_relativa)
        ) STRICT;
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS docs_chunks (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            doc_id      INTEGER NOT NULL,
            indice      INTEGER NOT NULL,
            contenido   TEXT NOT NULL,
            inicio      INTEGER NOT NULL DEFAULT 0,
            fin         INTEGER NOT NULL DEFAULT 0,
            UNIQUE (doc_id, indice)
        ) STRICT;
    `);

    try {
        db.exec(`
            CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
                contenido,
                content='docs_chunks',
                content_rowid='id',
                tokenize='unicode61 remove_diacritics 2'
            );
        `);
    } catch (e) {
        console.warn("[indice]", i18nServicio.t("backend.log.fts"), e.message);
    }
}

/**
 * Indexa (o reindexa incrementalmente) todos los documentos de un espacio.
 *
 * @param {Object} db        conexión node:sqlite
 * @param {number} espacioId id del workspace
 * @param {string} raiz      ruta absoluta del workspace
 * @returns {Promise<{indexados:number, omitidos:number, errores:number}>}
 */
async function indexarEspacio(db, espacioId, raiz) {
    asegurarEsquema(db);

    const extensiones = _extensionesIndexables();
    const archivos = _listarArchivos(raiz).filter((a) => extensiones.has(path.extname(a.rutaRelativa).toLowerCase()));

    let indexados = 0;
    let omitidos = 0;
    let errores = 0;

    const nowIso = new Date().toISOString();

    for (const archivo of archivos) {
        try {
            const st = fs.statSync(archivo.rutaAbsoluta);
            if (!st.isFile()) continue;
            if (st.size > MAX_MB_ARCHIVO * 1024 * 1024) {
                omitidos++;
                continue;
            }

            const buffer = fs.readFileSync(archivo.rutaAbsoluta);
            const hash = _hashSha256(buffer);
            const mtimeMs = Number(st.mtimeMs) || 0;
            const tipoMime = "";

            const existente = db.prepare(
                "SELECT id, hash_sha256, mtime_ms FROM docs_indice WHERE espacio_id = ? AND ruta_relativa = ?"
            ).get(espacioId, archivo.rutaRelativa);

            if (existente && existente.hash_sha256 === hash && Number(existente.mtime_ms) === mtimeMs) {
                omitidos++;
                continue;
            }

            // Borrar versión anterior si existe.
            if (existente) {
                db.prepare("DELETE FROM docs_chunks WHERE doc_id = ?").run(existente.id);
                db.prepare("DELETE FROM docs_indice WHERE id = ?").run(existente.id);
            }

            const { extraerTextoDeDocumento } = require("./lib/extraer-texto");
            const ex = await extraerTextoDeDocumento(buffer, archivo.rutaRelativa, tipoMime);
            if (!ex.textoOk || !ex.texto.trim()) {
                omitidos++;
                continue;
            }

            const chunks = _textoEnChunks(ex.texto);
            const info = db.prepare(
                `INSERT INTO docs_indice (espacio_id, ruta_relativa, nombre, tipo_mime, tamaño_bytes,
                       hash_sha256, mtime_ms, ultima_indexada_en, chunks)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
                espacioId,
                archivo.rutaRelativa,
                path.basename(archivo.rutaRelativa),
                tipoMime,
                st.size,
                hash,
                mtimeMs,
                nowIso,
                chunks.length
            );
            const docId = Number(info.lastInsertRowid);

            const insertChunk = db.prepare(
                `INSERT INTO docs_chunks (doc_id, indice, contenido, inicio, fin) VALUES (?, ?, ?, ?, ?)`
            );
            const chunkRowids = [];
            for (const c of chunks) {
                const r = insertChunk.run(docId, c.indice, c.contenido, c.inicio, c.fin);
                chunkRowids.push({ rowid: Number(r.lastInsertRowid), contenido: c.contenido });
            }

            // Sincronizar FTS5 (content='docs_chunks' externo: insertar manualmente
            // usando el rowid real de cada chunk en docs_chunks).
            try {
                const insertFts = db.prepare(
                    `INSERT INTO docs_fts (rowid, contenido) VALUES (?, ?)`
                );
                for (const cr of chunkRowids) {
                    insertFts.run(cr.rowid, cr.contenido);
                }
            } catch (e) {
                // FTS5 puede no estar disponible; no es crítico para el índice base.
            }

            indexados++;
        } catch (e) {
            errores++;
            console.warn("[indice]", i18nServicio.t("backend.log.indexando", { ruta: archivo.rutaRelativa }), e.message);
        }
    }

    // Actualizar marca de tiempo del espacio.
    try {
        db.prepare(
            `UPDATE workspaces SET ultimo_indexado = ? WHERE id = ?`
        ).run(nowIso, espacioId);
    } catch { /* tabla puede no tener la columna aún */ }

    return { indexados, omitidos, errores };
}

/**
 * Busca en el índice FTS5 de un espacio.
 *
 * @param {Object} db
 * @param {number} espacioId
 * @param {string} patron
 * @param {Object} opts { case_sensitive, max_resultados, ruta_filtro }
 * @returns {Promise<Array<{ruta,nombre,fragmento,inicio,fin}>>}
 */
async function buscarEnIndice(db, espacioId, patron, opts = {}) {
    const casoSensible = !!opts.case_sensitive;
    const maxResultados = Math.min(Math.max(1, Number(opts.max_resultados || 50)), 200);
    const rutaFiltro = opts.ruta_filtro || "";

    let ftsQuery = patron;
    try {
        // Escapar caracteres especiales de FTS5 envolviendo en comillas.
        ftsQuery = '"' + String(patron).replace(/"/g, '""') + '"';
    } catch { /* noop */ }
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
    return filas.map((f) => ({
        ruta: f.ruta_relativa,
        nombre: f.nombre,
        fragmento: f.contenido.slice(0, 300),
        inicio: f.inicio,
        fin: f.fin,
    }));
}

/**
 * Elimina la indexación de un espacio completo.
 */
function borrarIndiceEspacio(db, espacioId) {
    try {
        const docs = db.prepare("SELECT id FROM docs_indice WHERE espacio_id = ?").all(espacioId);
        for (const d of docs) {
            db.prepare("DELETE FROM docs_chunks WHERE doc_id = ?").run(d.id);
        }
        db.prepare("DELETE FROM docs_indice WHERE espacio_id = ?").run(espacioId);
        try {
            db.prepare("DELETE FROM docs_fts").run();
        } catch { /* FTS5 puede no existir */ }
    } catch { /* tabla puede no existir */ }
}

module.exports = {
    asegurarEsquema,
    indexarEspacio,
    buscarEnIndice,
    borrarIndiceEspacio,
    CHUNK_TAMANIO,
    CHUNK_SOLAPAMIENTO,
};

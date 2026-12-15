// ============================================================
// seed.js — Puebla vexi.db.
//
// v4 (30/10/2026): multiidioma real, incluidas frases de contexto.
//  - Prompts: database/prompts/{es,en}.js vía motor.js.
//  - Acciones: database/catalogo/{acciones-es,acciones-en}.js.
//  - Frases de contexto: database/frases/{es,en}.js vía motor.js.
//  - nombre_accion_i18n permite abrir_word → open_word en inglés.
//  - frases_ejemplo_i18n y confirmacion_voz_i18n guardan ambos idiomas.
//  - frases_contexto_visual con PK (clave, idioma).
//
// Idempotente.
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const defaults = require("../config-defaults");
const rutas = require("../rutas");

// Hay que saber si la base ya existía ANTES de abrirla: en una instalación
// nueva no tiene sentido generar un respaldo, y en una actualización sí.
const baseExistiaAntes = (() => {
    try {
        return fs.existsSync(rutas.DB_PATH) && fs.statSync(rutas.DB_PATH).size > 0;
    } catch {
        return false;
    }
})();

const db = require("./db");

const promptsMotor  = require("./prompts/motor");
const catalogoMotor = require("./catalogo/motor");
const frasesMotor   = require("./frases/motor");
const agentesMotor  = require("./agentes/motor");
const { aplicarIndicesTardios } = require("./indices");

// Los fallos de migración NO pueden quedar invisibles: el wizard y el
// instalador miran el exit code para decidir si la BD quedó usable.
const erroresSemilla = [];
function falloSemilla(etiqueta, e) {
    erroresSemilla.push(`${etiqueta}: ${e.message}`);
    console.error(`[seed] ${etiqueta}:`, e.message);
}

// Agrupa varias sentencias DDL para que una migración no quede a medias.
// SQLite permite DDL dentro de transacciones; el ROLLBACK revierte tanto
// los cambios de esquema como los datos copiados.
function enTransaccion(etiqueta, fn) {
    db.exec("BEGIN IMMEDIATE;");
    try {
        const resultado = fn();
        db.exec("COMMIT;");
        return resultado;
    } catch (error) {
        try { db.exec("ROLLBACK;"); } catch { /* la transacción ya no existe */ }
        throw new Error(`${etiqueta}: ${error.message}`);
    }
}

function limpiarRespaldos(directorio, conservar) {
    try {
        const archivos = fs.readdirSync(directorio)
            .filter((nombre) => /^vexi-pre-migracion-.*\.db$/.test(nombre))
            .sort()
            .reverse();
        for (const nombre of archivos.slice(conservar)) {
            try { fs.rmSync(path.join(directorio, nombre), { force: true }); } catch { /* en uso */ }
        }
    } catch { /* la limpieza es best-effort */ }
}

// Respaldo consistente antes de tocar el esquema. `VACUUM INTO` incluye lo
// que todavía vive en el WAL; el copiado directo queda como último recurso.
function respaldarBaseDeDatos() {
    const directorio = rutas.RESPALDOS_DIR || path.join(rutas.DATA_DIR, "respaldos");
    fs.mkdirSync(directorio, { recursive: true });
    const sello = new Date().toISOString().replace(/[:.]/g, "-");
    const destino = path.join(directorio, `vexi-pre-migracion-${sello}.db`);
    const temporal = `${destino}.tmp`;
    try { fs.rmSync(temporal, { force: true }); } catch { /* resto de una corrida anterior */ }

    try {
        const escapado = temporal.replace(/'/g, "''");
        db.exec(`VACUUM INTO '${escapado}';`);
    } catch (error) {
        try { db.exec("PRAGMA wal_checkpoint(TRUNCATE);"); } catch { /* WAL no disponible */ }
        fs.copyFileSync(rutas.DB_PATH, temporal);
    }
    fs.renameSync(temporal, destino);
    limpiarRespaldos(directorio, 5);
    return destino;
}

// Respaldo previo: sólo en bases existentes (actualización), no en la
// creación inicial. Si falla se avisa y se sigue; bloquear el arranque por
// un respaldo sería peor que migrar sin copia.
if (baseExistiaAntes) {
    try {
        const respaldo = respaldarBaseDeDatos();
        console.log("[seed] Respaldo previo:", respaldo);
    } catch (e) {
        console.warn("[seed] No se pudo crear el respaldo previo:", e.message);
    }
}

// ────────────────────────────────────────────────────────────
// ESQUEMA (crea tablas nuevas en bases existentes)
// ────────────────────────────────────────────────────────────
// schema.sql es idempotente (CREATE TABLE IF NOT EXISTS + INSERT OR
// IGNORE), así que se puede aplicar sobre una BD ya creada para
// incorporar las tablas del sistema de agentes.
//
try {
    const schemaPath = path.join(__dirname, "schema.sql");
    if (fs.existsSync(schemaPath)) {
        db.exec(fs.readFileSync(schemaPath, "utf8"));
    }
} catch (e) {
    falloSemilla("No se pudo aplicar schema.sql", e);
}

// ────────────────────────────────────────────────────────────
// MIGRACIONES DE ESQUEMA
// ────────────────────────────────────────────────────────────
try {
    const cols = db.prepare("PRAGMA table_info(frases_contexto_visual)").all();
    const nombres = new Set(cols.map(c => c.name));

    if (!nombres.has("idioma")) {
        console.log("[seed] Migrando frases_contexto_visual a multiidioma…");
        // ALTER TABLE RENAME reescribe las FK de otras tablas si
        // foreign_keys está activo, así que se apaga ANTES de BEGIN
        // (dentro de una transacción el PRAGMA no tiene efecto).
        db.exec("PRAGMA foreign_keys = OFF");
        try {
            enTransaccion("migración multiidioma de frases", () => {
                db.exec(`
                    DROP TABLE IF EXISTS frases_contexto_visual_v2;
                    ALTER TABLE frases_contexto_visual RENAME TO frases_contexto_visual_v2;
                    CREATE TABLE frases_contexto_visual (
                        clave           TEXT NOT NULL,
                        idioma          TEXT NOT NULL DEFAULT 'es'
                                        CHECK (idioma IN ('es','en')),
                        contenido       TEXT NOT NULL DEFAULT '',
                        descripcion     TEXT,
                        actualizado_en  TEXT NOT NULL DEFAULT (datetime('now')),
                        PRIMARY KEY (clave, idioma)
                    ) STRICT;
                    INSERT INTO frases_contexto_visual (clave, idioma, contenido, descripcion, actualizado_en)
                    SELECT clave, 'es', contenido, descripcion, actualizado_en
                    FROM frases_contexto_visual_v2;
                    DROP TABLE frases_contexto_visual_v2;
                `);
            });
        } finally {
            db.exec("PRAGMA foreign_keys = ON");
        }
        console.log("[seed] Migración multiidioma de frases completada.");
    }
} catch (e) { falloSemilla("migración frases", e); }

try {
    const cols = db.prepare("PRAGMA table_info(agenda_eventos)").all();
    if (cols.length && !cols.some(c => c.name === "recurrencia")) {
        db.exec("ALTER TABLE agenda_eventos ADD COLUMN recurrencia TEXT NOT NULL DEFAULT 'ninguna'");
        console.log("[seed] Migración: recurrencia en agenda_eventos");
    }
} catch (e) { falloSemilla("migración agenda_eventos", e); }

try {
    const cols = db.prepare("PRAGMA table_info(wakewords)").all();
    if (!cols.some(c => c.name === "dataset_usado")) {
        db.exec("ALTER TABLE wakewords ADD COLUMN dataset_usado TEXT DEFAULT NULL");
        console.log("[seed] Migración: dataset_usado en wakewords");
    }
} catch (e) { falloSemilla("migración wakewords", e); }

try {
    const cols = db.prepare("PRAGMA table_info(prompts)").all();
    const nombres = new Set(cols.map(c => c.name));

    if (!nombres.has("categoria") || !nombres.has("placeholders")) {
        enTransaccion("columnas nuevas de prompts", () => {
            if (!nombres.has("categoria")) {
                db.exec("ALTER TABLE prompts ADD COLUMN categoria TEXT NOT NULL DEFAULT 'general'");
                console.log("[seed] Migración: categoria en prompts");
            }
            if (!nombres.has("placeholders")) {
                db.exec("ALTER TABLE prompts ADD COLUMN placeholders TEXT NOT NULL DEFAULT ''");
                console.log("[seed] Migración: placeholders en prompts");
            }
        });
    }

    if (!nombres.has("idioma")) {
        console.log("[seed] Migrando prompts a multiidioma…");
        db.exec("PRAGMA foreign_keys = OFF");
        try {
            enTransaccion("migración multiidioma de prompts", () => {
                db.exec(`
                    DROP TABLE IF EXISTS prompts_v1;
                    ALTER TABLE prompts RENAME TO prompts_v1;
                    CREATE TABLE prompts (
                        id              INTEGER PRIMARY KEY AUTOINCREMENT,
                        nombre          TEXT NOT NULL,
                        idioma          TEXT NOT NULL DEFAULT 'es'
                                        CHECK (idioma IN ('es','en')),
                        contenido       TEXT NOT NULL,
                        categoria       TEXT NOT NULL DEFAULT 'general'
                                        CHECK (categoria IN ('general','clasificador','chat','titulos','wakeword','ollama')),
                        placeholders    TEXT NOT NULL DEFAULT '',
                        actualizado_en  TEXT NOT NULL DEFAULT (datetime('now')),
                        UNIQUE (nombre, idioma)
                    ) STRICT;
                    INSERT INTO prompts (nombre, idioma, contenido, categoria, placeholders, actualizado_en)
                    SELECT nombre, 'es', contenido, categoria, placeholders, actualizado_en
                    FROM prompts_v1;
                    DROP TABLE prompts_v1;
                `);
            });
        } finally {
            db.exec("PRAGMA foreign_keys = ON");
        }
        console.log("[seed] Migración multiidioma de prompts completada.");
    }
} catch (e) { falloSemilla("migración prompts", e); }

try {
    const cols = db.prepare("PRAGMA table_info(acciones)").all();
    const nombres = new Set(cols.map(c => c.name));
    enTransaccion("columnas i18n de acciones", () => {
        if (!nombres.has("nombre_accion_i18n"))    db.exec("ALTER TABLE acciones ADD COLUMN nombre_accion_i18n TEXT");
        if (!nombres.has("frases_ejemplo_i18n"))   db.exec("ALTER TABLE acciones ADD COLUMN frases_ejemplo_i18n TEXT");
        if (!nombres.has("confirmacion_voz_i18n")) db.exec("ALTER TABLE acciones ADD COLUMN confirmacion_voz_i18n TEXT");
    });
} catch (e) { falloSemilla("migración acciones", e); }

// ────────────────────────────────────────────────────────────
// MIGRACIÓN: ESPACIOS DE TRABAJO Y CHATS (ETAPA 1)
// workspaces: es_defecto, indexar, ultimo_indexado
// chats: espacio_id, modo_agente
// agentes: padre_agente_id, chat_id, efimero, autoborrar, estado_vida, archivado_en
// agentes_tareas: chat_id, mensaje_id
// (las tablas nuevas docs_indice, docs_chunks, docs_fts,
//  agentes_cambios, agentes_propuestas, proveedores_capacidades
//  ya se crean con CREATE TABLE IF NOT EXISTS en schema.sql)
try {
    const colsWs = db.prepare("PRAGMA table_info(workspaces)").all();
    const nombresWs = new Set(colsWs.map(c => c.name));
    if (!nombresWs.has("es_defecto") || !nombresWs.has("indexar") || !nombresWs.has("ultimo_indexado")) {
        enTransaccion("columnas de workspaces", () => {
            if (!nombresWs.has("es_defecto"))      db.exec("ALTER TABLE workspaces ADD COLUMN es_defecto INTEGER NOT NULL DEFAULT 0 CHECK (es_defecto IN (0,1))");
            if (!nombresWs.has("indexar"))         db.exec("ALTER TABLE workspaces ADD COLUMN indexar INTEGER NOT NULL DEFAULT 1 CHECK (indexar IN (0,1))");
            if (!nombresWs.has("ultimo_indexado")) db.exec("ALTER TABLE workspaces ADD COLUMN ultimo_indexado TEXT");
        });
        console.log("[seed] Migración: columnas de workspaces (etapa 1)");
    }
} catch (e) { falloSemilla("migración workspaces", e); }

/**
 * Reconstruye una tabla para poder cambiar un CHECK o el tipo de una columna
 * (SQLite no permite ALTER COLUMN en esos casos). Se ejecuta con FK apagadas
 * y copia explícitamente las columnas compartidas, conservando los ids.
 */
function _reconstruirTabla(db, nombre, sqlCreacion, columnas, seleccion, transformar) {
    const temporal = `${nombre}_v2_migracion`;
    db.exec(`DROP TABLE IF EXISTS ${temporal}`);
    db.exec("PRAGMA foreign_keys = OFF");
    try {
        db.exec("BEGIN");
        db.exec(sqlCreacion.replace(/CREATE TABLE IF NOT EXISTS\s+`?\w+`?/, `CREATE TABLE ${temporal}`));
        const cols = columnas.join(", ");
        const sel = (seleccion || columnas).join(", ");
        db.exec(`INSERT INTO ${temporal} (${cols}) SELECT ${sel} FROM ${nombre}`);
        if (typeof transformar === "function") transformar(db, temporal);
        db.exec(`DROP TABLE ${nombre}`);
        db.exec(`ALTER TABLE ${temporal} RENAME TO ${nombre}`);
        db.exec("COMMIT");
    } catch (e) {
        try { db.exec("ROLLBACK"); } catch { /* ignore */ }
        throw e;
    } finally {
        db.exec("PRAGMA foreign_keys = ON");
        try { db.exec(`DROP TABLE IF EXISTS ${temporal}`); } catch { /* ignore */ }
    }
}

const SQL_CHATS_NUEVA = `CREATE TABLE IF NOT EXISTS chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo TEXT,
    proveedor_preferido_id INTEGER,
    espacio_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
    modo_agente TEXT NOT NULL DEFAULT 'preguntar'
        CHECK (modo_agente IN ('solo_lectura','preguntar','auto')),
    creado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    fijado_en INTEGER,
    prompt_sistema TEXT,
    modo_pensamiento INTEGER NOT NULL DEFAULT 0 CHECK (modo_pensamiento IN (0,1))
) STRICT`;

const COLS_CHATS = ["id", "titulo", "proveedor_preferido_id", "espacio_id", "modo_agente",
    "creado_en", "actualizado_en", "fijado_en", "prompt_sistema", "modo_pensamiento"];

// Columnas que una BD muy antigua puede no tener. Se agregan con sus
// defaults ANTES de reconstruir: si falta alguna, el INSERT SELECT de
// _reconstruirTabla fallaría y dejaría modo_agente como INTEGER en silencio.
const MIGRACIONES_CHATS = [
    ["espacio_id", "ALTER TABLE chats ADD COLUMN espacio_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL"],
    ["prompt_sistema", "ALTER TABLE chats ADD COLUMN prompt_sistema TEXT"],
    ["modo_pensamiento", "ALTER TABLE chats ADD COLUMN modo_pensamiento INTEGER NOT NULL DEFAULT 0 CHECK (modo_pensamiento IN (0,1))"],
    ["fijado_en", "ALTER TABLE chats ADD COLUMN fijado_en INTEGER"],
    ["modo_agente", "ALTER TABLE chats ADD COLUMN modo_agente TEXT NOT NULL DEFAULT 'preguntar'"],
];
try {
    const columnasChats = new Set(
        db.prepare("PRAGMA table_info(chats)").all().map(c => c.name)
    );
    const faltantesChats = MIGRACIONES_CHATS.filter(([nombre]) => !columnasChats.has(nombre));
    if (faltantesChats.length) {
        enTransaccion("columnas de chats", () => {
            for (const [, sql] of faltantesChats) db.exec(sql);
        });
    }
    const colModo = db.prepare("PRAGMA table_info(chats)").all().find(c => c.name === "modo_agente");
    const sqlTabla = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='chats'").get()?.sql || "";
    // No basta con buscar cualquier CHECK: una BD puede tener CHECK en
    // modo_pensamiento y todavía carecer del de modo_agente.
    const sinCheck = !/CHECK\s*\(\s*modo_agente\s+IN\s*\(/i.test(sqlTabla);
    if (String(colModo?.type || "").toUpperCase() !== "TEXT" || sinCheck) {
        // 0 = preguntar (valor histórico), 1 = automático. La conversión
        // se aplica a la tabla temporal, que ya es TEXT y tiene CHECK.
        const seleccionChats = COLS_CHATS.map((c) => c === "modo_agente"
            ? "CASE WHEN CAST(modo_agente AS INTEGER) = 1 THEN 'auto' ELSE 'preguntar' END"
            : c);
        _reconstruirTabla(db, "chats", SQL_CHATS_NUEVA, COLS_CHATS, seleccionChats);
    }
    console.log("[seed] Migración: chats.espacio_id + chats.modo_agente (TEXT con CHECK)");
} catch (e) { falloSemilla("migración chats", e); }

const SQL_AGENTES_NUEVA = `CREATE TABLE IF NOT EXISTS agentes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT UNIQUE NOT NULL,
    descripcion TEXT,
    activo INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0,1)),
    workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
    modo TEXT NOT NULL DEFAULT 'solo_lectura' CHECK (modo IN ('solo_lectura','escritura')),
    max_pasos INTEGER NOT NULL DEFAULT 25,
    max_preguntas INTEGER NOT NULL DEFAULT 5,
    requiere_aprobacion_nivel INTEGER NOT NULL DEFAULT 3,
    permite_datos_sensibles INTEGER NOT NULL DEFAULT 0 CHECK (permite_datos_sensibles IN (0,1)),
    iniciable_por_voz INTEGER NOT NULL DEFAULT 0 CHECK (iniciable_por_voz IN (0,1)),
    plan_obligatorio INTEGER NOT NULL DEFAULT 0 CHECK (plan_obligatorio IN (0,1)),
    padre_agente_id INTEGER REFERENCES agentes(id) ON DELETE SET NULL,
    chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL,
    efimero INTEGER NOT NULL DEFAULT 0 CHECK (efimero IN (0,1)),
    autoborrar INTEGER NOT NULL DEFAULT 1 CHECK (autoborrar IN (0,1)),
    estado_vida TEXT NOT NULL DEFAULT 'activo'
        CHECK (estado_vida IN ('activo','terminado','fallido','cancelado','archivado','purgado')),
    archivado_en TEXT,
    creado_en TEXT NOT NULL DEFAULT (datetime('now')),
    actualizado_en TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT`;

const COLS_AGENTES = ["id", "nombre", "descripcion", "activo", "workspace_id", "modo",
    "max_pasos", "max_preguntas", "requiere_aprobacion_nivel", "permite_datos_sensibles",
    "iniciable_por_voz", "plan_obligatorio", "padre_agente_id", "chat_id", "efimero",
    "autoborrar", "estado_vida", "archivado_en", "creado_en", "actualizado_en"];

try {
    const colsAg = db.prepare("PRAGMA table_info(agentes)").all();
    const nombresAg = new Set(colsAg.map(c => c.name));
    const columnasAgentes = [
        ["padre_agente_id", "ALTER TABLE agentes ADD COLUMN padre_agente_id INTEGER REFERENCES agentes(id) ON DELETE SET NULL"],
        ["chat_id", "ALTER TABLE agentes ADD COLUMN chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL"],
        ["efimero", "ALTER TABLE agentes ADD COLUMN efimero INTEGER NOT NULL DEFAULT 0 CHECK (efimero IN (0,1))"],
        ["autoborrar", "ALTER TABLE agentes ADD COLUMN autoborrar INTEGER NOT NULL DEFAULT 1 CHECK (autoborrar IN (0,1))"],
        ["estado_vida", "ALTER TABLE agentes ADD COLUMN estado_vida TEXT NOT NULL DEFAULT 'activo'"],
        ["archivado_en", "ALTER TABLE agentes ADD COLUMN archivado_en TEXT"],
    ].filter(([nombre]) => !nombresAg.has(nombre));
    if (columnasAgentes.length) {
        enTransaccion("columnas de agentes", () => {
            for (const [, sql] of columnasAgentes) db.exec(sql);
        });
    }
    const sqlAg = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='agentes'").get()?.sql || "";
    if (!String(sqlAg).includes("'terminado'")) {
        _reconstruirTabla(db, "agentes", SQL_AGENTES_NUEVA, COLS_AGENTES);
    }
    console.log("[seed] Migración: columnas y estados de agentes (etapa 3)");
} catch (e) { falloSemilla("migración agentes", e); }

// Columnas nuevas de cambios/propuestas (etapas 2 y 3).
for (const [tabla, columna, sql] of [
    ["agentes_cambios", "workspace_id", "ALTER TABLE agentes_cambios ADD COLUMN workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL"],
    ["agentes_cambios", "metadatos", "ALTER TABLE agentes_cambios ADD COLUMN metadatos TEXT NOT NULL DEFAULT '{}'"],
    ["agentes_propuestas", "chat_id", "ALTER TABLE agentes_propuestas ADD COLUMN chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL"],
    ["agentes_propuestas", "tarea_origen_id", "ALTER TABLE agentes_propuestas ADD COLUMN tarea_origen_id INTEGER REFERENCES agentes_tareas(id) ON DELETE SET NULL"],
    ["agentes_propuestas", "agente_dueno_id", "ALTER TABLE agentes_propuestas ADD COLUMN agente_dueno_id INTEGER REFERENCES agentes(id) ON DELETE SET NULL"],
    ["agentes_propuestas", "titulo", "ALTER TABLE agentes_propuestas ADD COLUMN titulo TEXT"],
    ["agentes_propuestas", "descripcion", "ALTER TABLE agentes_propuestas ADD COLUMN descripcion TEXT"],
    ["agentes_propuestas", "agente_sugerido", "ALTER TABLE agentes_propuestas ADD COLUMN agente_sugerido TEXT"],
    ["agentes_propuestas", "motivo", "ALTER TABLE agentes_propuestas ADD COLUMN motivo TEXT"],
    ["agentes_propuestas", "tarea_creada_id", "ALTER TABLE agentes_propuestas ADD COLUMN tarea_creada_id INTEGER REFERENCES agentes_tareas(id) ON DELETE SET NULL"],
]) {
    try {
        const cols = db.prepare(`PRAGMA table_info(${tabla})`).all();
        if (!cols.some(c => c.name === columna)) db.exec(sql);
    } catch (e) { falloSemilla(`migración ${tabla}.${columna}`, e); }
}

try {
    const colsTareas = db.prepare("PRAGMA table_info(agentes_tareas)").all();
    const nombresTareas = new Set(colsTareas.map(c => c.name));
    if (!nombresTareas.has("chat_id"))    db.exec("ALTER TABLE agentes_tareas ADD COLUMN chat_id INTEGER REFERENCES chats(id) ON DELETE SET NULL");
    if (!nombresTareas.has("mensaje_id")) db.exec("ALTER TABLE agentes_tareas ADD COLUMN mensaje_id INTEGER REFERENCES chat_mensajes(id) ON DELETE SET NULL");
    console.log("[seed] Migración: columnas de agentes_tareas (etapa 1)");
} catch (e) { falloSemilla("migración agentes_tareas", e); }

// Si falló una migración estructural no se siembran datos sobre un esquema
// incompleto: el wizard debe abortar y restaurar la copia previa.
if (erroresSemilla.length) {
    console.error("");
    console.error(`Seed abortado: ${erroresSemilla.length} migración(es) fallaron.`);
    process.exit(1);
}

// ────────────────────────────────────────────────────────────
// LECTURA DE _setup_config.json
// ────────────────────────────────────────────────────────────
const CONFIG_PATH = path.join(__dirname, "_setup_config.json");
const CATALOGO_WIZARD_PATH = path.join(__dirname, "setup-catalogo.json");

let seleccion = null;
try {
    if (fs.existsSync(CONFIG_PATH)) {
        seleccion = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
        console.log("[seed] Configuración personalizada detectada.");
        console.log(`[seed]   Acciones: ${seleccion.acciones?.length ?? "todas"}`);
        console.log(`[seed]   Plugins: ${seleccion.plugins?.length ?? "todos"}`);
        console.log(`[seed]   Prompts: ${seleccion.prompts?.length ?? "todos"}`);
        console.log(`[seed]   Idioma: ${seleccion.idioma || "es"}`);
        console.log(`[seed]   Autostart: ${seleccion.autostart || "core"}`);
        console.log(`[seed]   Onboarding: ${seleccion.onboardingMode || "normal"}`);
    } else {
        console.log("[seed] Sin configuración personalizada. Usando valores por defecto.");
    }
} catch (e) {
    console.warn("[seed] No se pudo leer _setup_config.json:", e.message);
}

// Los valores visibles por defecto siguen el idioma elegido en el asistente.
const idiomaSemilla = seleccion?.idioma === "en" ? "en" : "es";
const textoSemilla = (es, en) => idiomaSemilla === "en" ? en : es;

// ────────────────────────────────────────────────────────────
// CONFIGURACIÓN
// ────────────────────────────────────────────────────────────
const configuracion = [
    ["RATE", "16000", "int", "audio", "cfg.desc.RATE"],
    // "default" = micrófono predeterminado de Windows/PortAudio. Si se elige
    // otro se guarda su NOMBRE (no el índice, que cambia al conectar hardware).
    ["MICROFONO", "default", "string", "audio", "cfg.desc.MICROFONO"],
    ["WAKEWORD_CHUNK", "1280", "int", "wakeword", "cfg.desc.WAKEWORD_CHUNK"],
    ["VAD_CHUNK", "512", "int", "vad", "cfg.desc.VAD_CHUNK"],
    ["WAKEWORD_THRESHOLD", "0.1", "float", "wakeword", "cfg.desc.WAKEWORD_THRESHOLD"],
    ["VAD_THRESHOLD", "0.3", "float", "vad", "cfg.desc.VAD_THRESHOLD"],
    ["COOLDOWN_SEGUNDOS", "3", "float", "wakeword", "cfg.desc.COOLDOWN_SEGUNDOS"],
    ["SILENCIO_MAX_SEGUNDOS", "1.5", "float", "vad", "cfg.desc.SILENCIO_MAX_SEGUNDOS"],
    // Tope de la orden en sí, contado desde la primera voz detectada. Antes
    // eran 10 s y una frase larga se cortaba a mitad.
    ["GRABACION_MAX_SEGUNDOS", "15", "float", "vad", "cfg.desc.GRABACION_MAX_SEGUNDOS"],
    // Pausa permitida entre el wakeword y la primera palabra. No es lo mismo
    // que SILENCIO_MAX_SEGUNDOS: ese sólo cuenta después de haber oído voz.
    ["ESPERA_VOZ_MAX_SEGUNDOS", "6", "float", "vad", "cfg.desc.ESPERA_VOZ_MAX_SEGUNDOS"],

    ["WHISPER_DEVICE", "cuda", "string", "whisper", "cfg.desc.WHISPER_DEVICE"],
    ["WHISPER_COMPUTE_TYPE", "float16", "string", "whisper", "cfg.desc.WHISPER_COMPUTE_TYPE"],
    ["WHISPER_MODEL", "large-v3-turbo", "string", "whisper", "cfg.desc.WHISPER_MODEL"],
    // La voz debe transcribir en el idioma elegido en el asistente. Antes
    // quedaba fijo en "es" aunque el wizard instalara Vexi en inglés.
    ["WHISPER_LANGUAGE", idiomaSemilla, "string", "whisper", "cfg.desc.WHISPER_LANGUAGE"],

    ["VEXI_AI_DIR", "apps/engine", "string", "rutas", "cfg.desc.VEXI_AI_DIR"],
    ["VEXI_AI_JS", "vexi.js", "string", "rutas", "cfg.desc.VEXI_AI_JS"],
    ["CEREBRO_DIR", "private/brain", "string", "rutas", "cfg.desc.CEREBRO_DIR"],
    ["CEREBRO_JS", "cerebro.js", "string", "rutas", "cfg.desc.CEREBRO_JS"],

    ["VEXI_AI_PORT", String(defaults.ports.VEXI_AI_PORT), "int", "puertos", "cfg.desc.VEXI_AI_PORT"],
    ["TIMEOUT_CLOUD", "10000", "int", "vexIA", "cfg.desc.TIMEOUT_CLOUD"],
    ["TIMEOUT_OLLAMA", "20000", "int", "vexIA", "cfg.desc.TIMEOUT_OLLAMA"],
    // Ollama es un servicio externo: se configura su URL base (host y puerto)
    // desde el panel. No se expone el puerto por separado para no prometer un
    // cambio que el daemon de Ollama no aplicaría por sí solo.
    ["OLLAMA_URL", defaults.urls.OLLAMA_BASE_URL, "string", "puertos", "cfg.desc.OLLAMA_URL"],
    ["OLLAMA_MODELO", defaults.models.OLLAMA_MODELO, "string", "vexIA", "cfg.desc.OLLAMA_MODELO"],
    ["OLLAMA_KEEP_ALIVE", "-1", "string", "vexIA", "cfg.desc.OLLAMA_KEEP_ALIVE"],

    ["CEREBRO_PORT", String(defaults.ports.CEREBRO_PORT), "int", "puertos", "cfg.desc.CEREBRO_PORT"],
    ["CEREBRO_URL", defaults.urls.CEREBRO_URL, "string", "puertos", "cfg.desc.CEREBRO_URL"],
    ["CEREBRO_TIMEOUT", "45", "int", "red", "cfg.desc.CEREBRO_TIMEOUT"],
    ["VEXI_AI_URL", defaults.urls.VEXI_AI_URL, "string", "puertos", "cfg.desc.VEXI_AI_URL"],
    ["TIMEOUT_CLASIFICADOR", "15000", "int", "cerebro", "cfg.desc.TIMEOUT_CLASIFICADOR"],
    ["TIMEOUT_VEXI_AI", "70000", "int", "cerebro", "cfg.desc.TIMEOUT_VEXI_AI"],
    ["CONTEXTO_VISUAL_SEGUNDOS", "60", "int", "cerebro", "cfg.desc.CONTEXTO_VISUAL_SEGUNDOS"],

    ["ADMIN_PORT", String(defaults.ports.ADMIN_PORT), "int", "puertos", "cfg.desc.ADMIN_PORT"],
    ["MINUTOS_MEMORIA", "2", "int", "general", "cfg.desc.MINUTOS_MEMORIA"],
    ["USAR_NOMBRE_WAKEWORD", "1", "bool", "general", "cfg.desc.USAR_NOMBRE_WAKEWORD"],
    ["IDIOMA", (seleccion?.idioma || "es"), "string", "general", "cfg.desc.IDIOMA"],
    ["ACCION_CONFIRMACION_DEFAULT", textoSemilla("Listo.", "Done."), "string", "general", "cfg.desc.ACCION_CONFIRMACION_DEFAULT"],

    ["CHAT_PORT", String(defaults.ports.CHAT_PORT), "int", "puertos", "cfg.desc.CHAT_PORT"],
    ["CHAT_AUTOSTART", "true", "bool", "chat", "cfg.desc.CHAT_AUTOSTART"],

    // Voz: una orden por wakeword, con guardias anti-eco. La escucha
    // activa multi-turno queda como opción explícita, no como default.
    ["REARMAR_SOLO_CON_WAKEWORD", "1", "bool", "voz", "cfg.desc.REARMAR_SOLO_CON_WAKEWORD"],
    ["ECO_GUARDA_SEGUNDOS", "0.6", "float", "voz", "cfg.desc.ECO_GUARDA_SEGUNDOS"],
    ["ECO_CORRELACION_MIN", "0.70", "float", "voz", "cfg.desc.ECO_CORRELACION_MIN"],
    // 800 ms cubre altavoces Bluetooth y Echo Dot. Con 400 ms el eco llegaba
    // tarde, no se reconocía y el barge-in cortaba la respuesta de Vexi.
    ["ECO_RETARDO_MAX_MS", "800", "int", "voz", "cfg.desc.ECO_RETARDO_MAX_MS"],
    ["ESCUCHA_ACTIVA_SEGUNDOS", "15", "int", "voz", "cfg.desc.ESCUCHA_ACTIVA_SEGUNDOS"],
    // Barge-in: interrumpir a Vexi hablando encima. Antes bastaban 3 tramas y
    // -36 dBFS; ahora exige VAD de voz sostenida durante varias tramas.
    ["BARGEIN_ACTIVO", "1", "bool", "voz", "cfg.desc.BARGEIN_ACTIVO"],
    ["BARGEIN_FRAMES", "8", "int", "voz", "cfg.desc.BARGEIN_FRAMES"],
    ["BARGEIN_ENERGIA_MIN", "0.03", "float", "voz", "cfg.desc.BARGEIN_ENERGIA_MIN"],
    ["BARGEIN_VAD_THRESHOLD", "0.55", "float", "voz", "cfg.desc.BARGEIN_VAD_THRESHOLD"],

    ["CORE_AUTOSTART_MODE", (seleccion?.autostart || "core"), "string", "desktop", "cfg.desc.CORE_AUTOSTART_MODE"],
    // Preferencia de recorrido guiado. El espejo en localStorage del panel
    // permite al motor de tours leerlo antes de que llegue esta respuesta.
    ["ONBOARDING_MODE", (seleccion?.onboardingMode === "avanzado" ? "avanzado" : "normal"), "string", "general", "cfg.desc.ONBOARDING_MODE"],
    ["DESKTOP_MINIMIZE_TO_TRAY", "0", "bool", "desktop", "cfg.desc.DESKTOP_MINIMIZE_TO_TRAY"],
    // Inicio automático de Windows: no | panel | fondo. Lo elige el usuario
    // en Preferencias; el valor "fondo" añade --background al arranque.
    ["DESKTOP_START_MODE", "no", "string", "desktop", "cfg.desc.DESKTOP_START_MODE"],
    ["WAKEWORD_ACTIVA", "hey_vexi", "string", "wakeword", "cfg.desc.WAKEWORD_ACTIVA"],

    ["VOZ_PORT", String(defaults.ports.VOZ_PORT), "int", "puertos", "cfg.desc.VOZ_PORT"],
    ["HELPER_PORT", String(defaults.ports.HELPER_PORT), "int", "puertos", "cfg.desc.HELPER_PORT"],
    ["WINDOWS_CHAT_PORT", String(defaults.ports.WINDOWS_CHAT_PORT), "int", "puertos", "cfg.desc.WINDOWS_CHAT_PORT"],

    // ── AGENTES DENTRO DE CHAT CON IA (tunables en BD, sin tocar código) ──
    ["AGENTES_PORT", String(defaults.ports.AGENTES_PORT), "int", "puertos", "cfg.desc.AGENTES_PORT"],
    ["AGENTES_MODO_DEFECTO", "preguntar", "string", "agentes", "cfg.desc.AGENTES_MODO_DEFECTO"],
    ["AGENTES_ESPACIO_DEFECTO_RUTA", "%USERPROFILE%/Documents/Vexi/Espacio", "string", "agentes", "cfg.desc.AGENTES_ESPACIO_DEFECTO_RUTA"],
    ["AGENTES_ESPACIO_DEFECTO_NOMBRE", textoSemilla("Mi espacio", "My workspace"), "string", "agentes", "cfg.desc.AGENTES_ESPACIO_DEFECTO_NOMBRE"],
    ["AGENTES_USAR_GIT", "0", "bool", "agentes", "cfg.desc.AGENTES_USAR_GIT"],
    ["AGENTES_USAR_WORKTREES", "0", "bool", "agentes", "cfg.desc.AGENTES_USAR_WORKTREES"],
    ["AGENTES_CHECKPOINTS", "1", "bool", "agentes", "cfg.desc.AGENTES_CHECKPOINTS"],
    ["AGENTES_RETENCION_RESPALDOS_DIAS", "14", "int", "agentes", "cfg.desc.AGENTES_RETENCION_RESPALDOS_DIAS"],
    ["AGENTES_MAX_PASOS_DEFECTO", "25", "int", "agentes", "cfg.desc.AGENTES_MAX_PASOS_DEFECTO"],
    ["AGENTES_MAX_PASOS_PRINCIPAL", "40", "int", "agentes", "cfg.desc.AGENTES_MAX_PASOS_PRINCIPAL"],
    ["AGENTES_MAX_SUBAGENTES", "5", "int", "agentes", "cfg.desc.AGENTES_MAX_SUBAGENTES"],
    ["AGENTES_MAX_PROFUNDIDAD", "2", "int", "agentes", "cfg.desc.AGENTES_MAX_PROFUNDIDAD"],
    ["AGENTES_MAX_CONCURRENTES", "2", "int", "agentes", "cfg.desc.AGENTES_MAX_CONCURRENTES"],
    ["AGENTES_PRESUPUESTO_LLAMADAS", "150", "int", "agentes", "cfg.desc.AGENTES_PRESUPUESTO_LLAMADAS"],
    ["AGENTES_AUTOBORRAR_SUBAGENTES", "1", "bool", "agentes", "cfg.desc.AGENTES_AUTOBORRAR_SUBAGENTES"],
    ["AGENTES_RETENCION_SUBAGENTES_DIAS", "7", "int", "agentes", "cfg.desc.AGENTES_RETENCION_SUBAGENTES_DIAS"],
    ["AGENTES_INDEXAR_MAX_MB_ARCHIVO", "25", "int", "agentes", "cfg.desc.AGENTES_INDEXAR_MAX_MB_ARCHIVO"],
    ["AGENTES_INDICE_MAX_MB", "500", "int", "agentes", "cfg.desc.AGENTES_INDICE_MAX_MB"],
    ["AGENTES_TIMEOUT_APROBACION_MS", "300000", "int", "agentes", "cfg.desc.AGENTES_TIMEOUT_APROBACION_MS"],
    ["AGENTES_TIMEOUT_PASO_MS", "90000", "int", "agentes", "cfg.desc.AGENTES_TIMEOUT_PASO_MS"],
    ["AGENTES_TIMEOUT_TAREA_MS", "900000", "int", "agentes", "cfg.desc.AGENTES_TIMEOUT_TAREA_MS"],
    ["AGENTES_HEALTH_TIMEOUT_MS", "1200", "int", "agentes", "cfg.desc.AGENTES_HEALTH_TIMEOUT_MS"],
    ["AGENTES_PROXY_TIMEOUT_MS", "30000", "int", "agentes", "cfg.desc.AGENTES_PROXY_TIMEOUT_MS"],
    ["AGENTES_MAX_BYTES_LECTURA", "200000", "int", "agentes", "cfg.desc.AGENTES_MAX_BYTES_LECTURA"],
    ["AGENTES_MAX_RESULTADO_CHARS", "12000", "int", "agentes", "cfg.desc.AGENTES_MAX_RESULTADO_CHARS"],
    ["AGENTES_BUSCAR_TIMEOUT_MS", "3000", "int", "agentes", "cfg.desc.AGENTES_BUSCAR_TIMEOUT_MS"],
    ["AGENTES_PROVEEDOR_ENFRIAMIENTO_MS", "60000", "int", "agentes", "cfg.desc.AGENTES_PROVEEDOR_ENFRIAMIENTO_MS"],
    // Opt-in: el sondeo gasta cuota y puede dar 404/429 con modelos retirados.
    // Esta es la clave que lee capacidades.js; AGENTES_PROBAR_CAPACIDADES
    // nunca fue consultada y se eliminó para evitar configuración muerta.
    ["AGENTES_SONDEO_CAPACIDADES", "0", "bool", "agentes", "cfg.desc.AGENTES_SONDEO_CAPACIDADES"],
    ["AGENTES_SANEADOR_INTERVALO_MS", "300000", "int", "agentes", "cfg.desc.AGENTES_SANEADOR_INTERVALO_MS"],

    // ── ORGANIZACIÓN ESENCIAL (notas, recordatorios, «Mi día») ──
    ["NOTIFICACIONES_WINDOWS", "1", "bool", "organizacion", "cfg.desc.NOTIFICACIONES_WINDOWS"],
    ["NOTIFICACIONES_VOZ", "0", "bool", "organizacion", "cfg.desc.NOTIFICACIONES_VOZ"],
    ["NOTIFICACIONES_PANEL", "1", "bool", "organizacion", "cfg.desc.NOTIFICACIONES_PANEL"],
    ["RECORDATORIO_HORA_DEFAULT", "09:00", "string", "organizacion", "cfg.desc.RECORDATORIO_HORA_DEFAULT"],
    ["RECORDATORIO_VENCIMIENTO_MAX_DIAS", "30", "int", "organizacion", "cfg.desc.RECORDATORIO_VENCIMIENTO_MAX_DIAS"],
    ["ORGANIZACION_SONDEO_MS", "10000", "int", "organizacion", "cfg.desc.ORGANIZACION_SONDEO_MS"],

    // Bandeja de notificaciones: fuentes, horizonte y retención ajustables
    // desde Configuración → Avanzado, sin valores quemados en el motor.
    ["BANDEJA_RECORDATORIOS_ACTIVOS", "1", "bool", "organizacion", "cfg.desc.BANDEJA_RECORDATORIOS_ACTIVOS"],
    ["BANDEJA_AGENDA_ACTIVOS", "1", "bool", "organizacion", "cfg.desc.BANDEJA_AGENDA_ACTIVOS"],
    ["BANDEJA_PLUGINS_ACTIVOS", "1", "bool", "organizacion", "cfg.desc.BANDEJA_PLUGINS_ACTIVOS"],
    ["BANDEJA_AGENDA_HORAS", "24", "int", "organizacion", "cfg.desc.BANDEJA_AGENDA_HORAS"],
    ["BANDEJA_RECORDATORIO_HORAS", "24", "int", "organizacion", "cfg.desc.BANDEJA_RECORDATORIO_HORAS"],
    ["RECORDATORIO_REINTENTOS_MAX", "3", "int", "organizacion", "cfg.desc.RECORDATORIO_REINTENTOS_MAX"],
    ["RECORDATORIO_REINTENTO_MS", "60000", "int", "organizacion", "cfg.desc.RECORDATORIO_REINTENTO_MS"],
    ["BANDEJA_AGENDA_INTERVALO_MS", "60000", "int", "organizacion", "cfg.desc.BANDEJA_AGENDA_INTERVALO_MS"],
    ["BANDEJA_RETENCION_DIAS", "30", "int", "organizacion", "cfg.desc.BANDEJA_RETENCION_DIAS"],
    ["BANDEJA_MAX_ITEMS", "200", "int", "organizacion", "cfg.desc.BANDEJA_MAX_ITEMS"],
    ["BANDEJA_SONDEO_MS", "30000", "int", "organizacion", "cfg.desc.BANDEJA_SONDEO_MS"],

    // ── FASE 2: INTELIGENCIA / MEMORIA ──
    ["MEMORIA_ACTIVA", "1", "bool", "inteligencia", "cfg.desc.MEMORIA_ACTIVA"],
    ["MEMORIA_MAX_RECUERDOS", "200", "int", "inteligencia", "cfg.desc.MEMORIA_MAX_RECUERDOS"],
    ["MEMORIA_MAX_PARA_PROMPT", "5", "int", "inteligencia", "cfg.desc.MEMORIA_MAX_PARA_PROMPT"],
    ["HISTORIAL_VOZ_ACTIVO", "1", "bool", "inteligencia", "cfg.desc.HISTORIAL_VOZ_ACTIVO"],
    ["HISTORIAL_VOZ_MAX_TURNOS", "500", "int", "inteligencia", "cfg.desc.HISTORIAL_VOZ_MAX_TURNOS"],
    ["BUSCADOR_MAX_RESULTADOS", "50", "int", "inteligencia", "cfg.desc.BUSCADOR_MAX_RESULTADOS"],

    // ── FASE 4: AUTOMATIZACIONES ──
    ["RUTINAS_ACTIVAS", "1", "bool", "automatizacion", "cfg.desc.RUTINAS_ACTIVAS"],
    ["RUTINAS_INTERVALO_MS", "60000", "int", "automatizacion", "cfg.desc.RUTINAS_INTERVALO_MS"],
    ["RUTINAS_MAX_EJECUCIONES", "50", "int", "automatizacion", "cfg.desc.RUTINAS_MAX_EJECUCIONES"],

    // Geografía: "auto" se resuelve con la zona del equipo (Windows vía Intl).
    // La ubicación permanece vacía hasta que el usuario la detecta o la introduce.
    ["ZONA_HORARIA", "auto", "string", "organizacion", "cfg.desc.ZONA_HORARIA"],
    ["UBICACION_LATITUD", "", "string", "organizacion", "cfg.desc.UBICACION_LATITUD"],
    ["UBICACION_LONGITUD", "", "string", "organizacion", "cfg.desc.UBICACION_LONGITUD"],
    ["UBICACION_NOMBRE", "", "string", "organizacion", "cfg.desc.UBICACION_NOMBRE"],

    // Calendario: la vista inicial y el respaldo local son ajustables desde
    // Configuración → Avanzado. El respaldo mantiene la cuadrícula visible
    // aunque el servicio de agenda no esté disponible.
    ["CALENDARIO_VISTA_DEFAULT", "mes", "string", "organizacion", "cfg.desc.CALENDARIO_VISTA_DEFAULT"],
    ["CALENDARIO_FALLBACK_LOCAL", "1", "bool", "organizacion", "cfg.desc.CALENDARIO_FALLBACK_LOCAL"],

    // ── TAREAS (Productividad) ──
    // Ajustes del propio dominio: anticipación de avisos, tamaño máximo de
    // adjuntos y vínculos opcionales con Recordatorios/Agenda.
    ["TAREAS_NOTIFICACIONES_ACTIVAS", "1", "bool", "tareas", "cfg.desc.TAREAS_NOTIFICACIONES_ACTIVAS"],
    ["TAREAS_ANTICIPACION_HORAS", "24", "int", "tareas", "cfg.desc.TAREAS_ANTICIPACION_HORAS"],
    ["TAREAS_VENCIMIENTO_INTERVALO_MS", "60000", "int", "tareas", "cfg.desc.TAREAS_VENCIMIENTO_INTERVALO_MS"],
    ["TAREAS_ADJUNTO_MAX_MB", "20", "int", "tareas", "cfg.desc.TAREAS_ADJUNTO_MAX_MB"],
    ["TAREAS_INTEGRACION_RECORDATORIOS", "1", "bool", "tareas", "cfg.desc.TAREAS_INTEGRACION_RECORDATORIOS"],
    ["TAREAS_INTEGRACION_AGENDA", "1", "bool", "tareas", "cfg.desc.TAREAS_INTEGRACION_AGENDA"],

    // Buscador de actualizaciones (botón del pie del menú lateral).
    // Repositorio oficial: github.com/jeandrade-code/vexi. Si la BD conserva
    // un valor vacío, el panel usa este default sin pedir configuración.
    ["VEXI_UPDATES_REPOSITORY", defaults.updates.REPOSITORIO, "string", "general", "cfg.desc.VEXI_UPDATES_REPOSITORY"],
    ["VEXI_UPDATES_INTERVALO_MS", "1800000", "int", "general", "cfg.desc.VEXI_UPDATES_INTERVALO_MS"],
    ["VEXI_UPDATES_CACHE_MS", "900000", "int", "general", "cfg.desc.VEXI_UPDATES_CACHE_MS"],
    ["VEXI_UPDATES_TIMEOUT_MS", "8000", "int", "general", "cfg.desc.VEXI_UPDATES_TIMEOUT_MS"],
];

const insertConfig = db.prepare(`
    INSERT INTO configuracion (clave, valor, tipo, categoria, descripcion)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(clave) DO NOTHING
`);
const updateConfigPorDefecto = db.prepare(`
    UPDATE configuracion SET valor = ?, tipo = ?, categoria = ?, descripcion = ? WHERE clave = ?
`);
for (const [clave, valor, tipo, categoria, descripcion] of configuracion) {
    const actual = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
    if (!actual) {
        insertConfig.run(clave, valor, tipo, categoria, descripcion);
        continue;
    }
    // Solo actualizar si el valor sigue siendo el default conocido: un
    // valor editado desde el panel NUNCA debe pisarse al reejecutar seed.
    const def = db.prepare("SELECT valor FROM configuracion_defecto WHERE clave = ?").get(clave);
    if (!def || String(def.valor) === String(actual.valor)) {
        updateConfigPorDefecto.run(valor, tipo, categoria, descripcion, clave);
    }
}

const insertConfigDef = db.prepare(`
    INSERT INTO configuracion_defecto (clave, valor, tipo, categoria, descripcion)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(clave) DO UPDATE SET
        valor = excluded.valor, tipo = excluded.tipo,
        categoria = excluded.categoria, descripcion = excluded.descripcion
`);
for (const fila of configuracion) insertConfigDef.run(...fila);

// El puente `windows:*` se retiró el 24/11/2026. En instalaciones que ya
// tenían el catálogo anterior, quitamos sus filas para que no reaparezcan
// en el panel ni en el clasificador al reejecutar el seed.
for (const tabla of ["configuracion", "configuracion_defecto"]) {
    db.prepare(`DELETE FROM ${tabla} WHERE clave LIKE 'CONTROL_WINDOWS_%'`).run();
}
db.prepare(`
    DELETE FROM acciones
    WHERE substr(nombre_accion, 1, 8) = 'windows_'
       OR substr(comando, 1, 8) = 'windows:'
`).run();


// ────────────────────────────────────────────────────────────
// RUTAS PORTABLES — reubicar valores absolutos de otra PC sin borrarlos
// ────────────────────────────────────────────────────────────
// Los token `%VEXI_HOME%` ya son portables. Estas columnas guardaban rutas
// absolutas en versiones anteriores. Sólo se reescribe la fila si la ruta
// original YA NO EXISTE y encontramos un equivalente en la instalación actual.
function migrarRutaColumna(tabla, columna, where = "") {
    try {
        const filas = db.prepare(`SELECT rowid AS rid, ${columna} AS valor FROM ${tabla} WHERE ${columna} IS NOT NULL AND ${columna} != '' ${where}`).all();
        const actualizar = db.prepare(`UPDATE ${tabla} SET ${columna} = ? WHERE rowid = ?`);
        for (const fila of filas) {
            const texto = String(fila.valor);
            if (/^%VEXI_HOME%/i.test(texto) || /^%USERPROFILE%/i.test(texto)) continue;
            if (fs.existsSync(texto)) continue;
            const destino = rutas.resolverRutaPortable(texto);
            if (destino && destino !== texto && fs.existsSync(destino)) {
                actualizar.run(destino, fila.rid);
                console.log(`[seed] Ruta migrada: ${tabla}.${columna} -> ${destino}`);
            }
        }
    } catch (e) {
        // Es una mejora de portabilidad, no parte del esquema: un fallo aquí
        // no debe hacer que la instalación se considere rota.
        console.warn(`[seed] Migrando ${tabla}.${columna}: ${e.message}`);
    }
}
migrarRutaColumna("wakeword_config", "valor", "AND clave IN ('WAKEWORD_TRAINER_PATH','WAKEWORD_OUTPUT_DIR')");
migrarRutaColumna("workspaces", "ruta_absoluta");
migrarRutaColumna("agentes_tareas", "ruta_trabajo");

// ────────────────────────────────────────────────────────────
// PROMPTS — multiidioma
// ────────────────────────────────────────────────────────────
const insertPrompt = db.prepare(`
    INSERT INTO prompts (nombre, idioma, contenido, categoria, placeholders)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(nombre, idioma) DO NOTHING
`);

let promptsElegidos;
if (seleccion?.prompts && Array.isArray(seleccion.prompts)) {
    promptsElegidos = new Set(seleccion.prompts);
    promptsElegidos.add("sistema_clasificador");
    promptsElegidos.add("conversacional");
    promptsElegidos.add("chat_texto");
    promptsElegidos.add("instruccion_archivos");
} else {
    try {
        const cat = JSON.parse(fs.readFileSync(CATALOGO_WIZARD_PATH, "utf8"));
        promptsElegidos = new Set((cat.prompts || []).filter(p => p.default).map(p => p.id));
    } catch {
        promptsElegidos = new Set(promptsMotor.listarTodos().map(p => p.nombre));
    }
}

const SIEMPRE = [
    "sistema_clasificador", "conversacional", "chat_texto", "instruccion_archivos",
    "instruccion_imagen", "instruccion_pensamiento", "titulo_conversacion",
    "wakeword_fonetico",
    "clasificador.acciones_header", "clasificador.accion_formato",
    "clasificador.accion_sufijo_ejemplos", "clasificador.ninguna_accion",
    "clasificador.plugins_header", "clasificador.plugin_formato",
    "chat.instrucciones_usuario_wrapper",
    "chat.skill_wrapper", "chat.skill_wrapper_con_desc",
    "chat.adjunto_texto_wrapper", "chat.adjunto_no_leible",
    "ollama.historial_header", "ollama.historial_linea",
    "agente.reglas_sistema", "agente.planificador", "agente.empujon",
    "agente.pregunta_post_tarea", "agente.informe_vacio",
    "proveedor.fallback_json", "agente.simulacro_herramienta",
];
for (const clave of SIEMPRE) promptsElegidos.add(clave);

const promptsCustom = (seleccion?.promptsContenido && typeof seleccion.promptsContenido === "object")
    ? seleccion.promptsContenido
    : {};

console.log(`[seed] Cargando prompts (multiidioma)…`);
let totalPromptFilas = 0;

for (const nombre of promptsElegidos) {
    const meta = promptsMotor.getMeta(nombre);
    const idiomas = promptsMotor.idiomasDisponibles(nombre);
    if (!idiomas.length) continue;

    for (const idioma of idiomas) {
        let contenido = promptsMotor.getDefault(nombre, idioma);

        const custom = promptsCustom[nombre];
        if (custom && typeof custom === "object" && !Array.isArray(custom)) {
            if (custom[idioma] && String(custom[idioma]).trim()) {
                contenido = custom[idioma];
            }
        } else if (typeof custom === "string" && idioma === "es" && custom.trim()) {
            contenido = custom;
        }

        if (!contenido || !String(contenido).trim()) continue;
        insertPrompt.run(nombre, idioma, contenido, meta.categoria, meta.placeholders.join(","));
        totalPromptFilas++;
    }
}
console.log(`[seed]   ${totalPromptFilas} filas insertadas (${promptsMotor.idiomasSoportados().join("/")})`);

// ────────────────────────────────────────────────────────────
// VOZ POR DEFECTO
// ────────────────────────────────────────────────────────────
// El instalador deja la voz de bootstrap en resources/voice y el panel
// permite subir o activar otras. Sólo sembramos si la tabla está vacía para
// no reactivar una voz que el usuario ya eligió en una BD existente.
const totalVoces = db.prepare("SELECT COUNT(*) AS n FROM voces").get().n;
if (totalVoces === 0) {
    let archivoVoz = null;
    try {
        archivoVoz = fs.readdirSync(rutas.VOICE_RESOURCES_DIR, { withFileTypes: true })
            .filter((entrada) => entrada.isFile() && /\.onnx$/i.test(entrada.name))
            .map((entrada) => entrada.name)
            .sort()[0] || null;
    } catch {
        /* sin resources/voice: la voz se sube desde el panel */
    }
    if (archivoVoz) {
        const nombreVoz = archivoVoz.replace(/\.onnx$/i, "");
        const locale = nombreVoz.split("-")[0] || "";
        const idiomaVoz = locale.includes("_") ? locale.replace("_", "-") : "es-MX";
        db.prepare(`
            INSERT INTO voces (nombre, ruta_onnx, idioma, activa)
            VALUES (?, ?, ?, 1)
        `).run(nombreVoz, `%VEXI_HOME%/resources/voice/${archivoVoz}`, idiomaVoz);
        console.log(`[seed]   Voz por defecto: ${nombreVoz}`);
    } else {
        console.log("[seed]   Sin .onnx en resources/voice; cargá una voz desde el panel.");
    }
}

// ────────────────────────────────────────────────────────────
// PROVEEDORES IA
// ────────────────────────────────────────────────────────────
const insertProveedor = db.prepare(`
    INSERT INTO proveedores_ia (nombre, tipo, formato, modelo, url, api_key, orden, activo, timeout_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(nombre) DO UPDATE SET
        tipo = excluded.tipo, formato = excluded.formato, modelo = excluded.modelo,
        url = excluded.url, orden = excluded.orden, activo = excluded.activo,
        timeout_ms = excluded.timeout_ms
`);
insertProveedor.run("Groq",       "cloud", "openai", "openai/gpt-oss-20b",                   "https://api.groq.com/openai/v1/chat/completions",                                          null, 1, 1, 10000);
insertProveedor.run("OpenRouter", "cloud", "openai", "inclusionai/ling-3.0-flash-vl:free",   "https://openrouter.ai/api/v1/chat/completions",                                              null, 2, 1, 10000);
insertProveedor.run("Gemini",     "cloud", "gemini", "gemini-2.5-flash",                     "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",  null, 3, 1, 10000);

// El proveedor local arranca con la URL y el modelo guardados en
// `configuracion` (sembrados arriba), no con literales duplicados.
const configOllama = (clave) => db.prepare(
    "SELECT valor FROM configuracion WHERE clave = ?"
).get(clave)?.valor;
const baseOllama = String(configOllama("OLLAMA_URL") || defaults.urls.OLLAMA_BASE_URL)
    .replace(/\/+$/, "");
const urlOllama = /\/api\/(generate|chat)$/.test(baseOllama)
    ? baseOllama.replace(/\/api\/chat$/, "/api/generate")
    : `${baseOllama}/api/generate`;
insertProveedor.run("Ollama",     "local", "ollama", String(configOllama("OLLAMA_MODELO") || defaults.models.OLLAMA_MODELO), urlOllama, null, 4, 1, 20000);

// ────────────────────────────────────────────────────────────
// ACCIONES — multiidioma desde catálogo
// ────────────────────────────────────────────────────────────
const insertAccion = db.prepare(`
    INSERT INTO acciones (
        nombre_accion, nombre_accion_i18n, tipo, categoria, comando,
        frases_ejemplo, confirmacion_voz,
        frases_ejemplo_i18n, confirmacion_voz_i18n, activa
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(nombre_accion) DO UPDATE SET
        nombre_accion_i18n = excluded.nombre_accion_i18n,
        tipo = excluded.tipo,
        categoria = excluded.categoria,
        comando = excluded.comando,
        frases_ejemplo = excluded.frases_ejemplo,
        confirmacion_voz = excluded.confirmacion_voz,
        frases_ejemplo_i18n = excluded.frases_ejemplo_i18n,
        confirmacion_voz_i18n = excluded.confirmacion_voz_i18n
`);

let accionesElegidas;
if (seleccion?.acciones && Array.isArray(seleccion.acciones)) {
    accionesElegidas = seleccion.acciones;
} else {
    try {
        const cat = JSON.parse(fs.readFileSync(CATALOGO_WIZARD_PATH, "utf8"));
        accionesElegidas = [];
        for (const grupo of cat.acciones) {
            for (const item of grupo.items) {
                if (item.default) accionesElegidas.push(item.id);
            }
        }
    } catch {
        accionesElegidas = catalogoMotor.listarTodas();
    }
}

const accionesACargar = new Set();
for (const id of accionesElegidas) {
    accionesACargar.add(id);
    if (id.startsWith("abrir_")) {
        const cerrarId = id.replace("abrir_", "cerrar_");
        if (catalogoMotor.getAccionCompleta(cerrarId)) accionesACargar.add(cerrarId);
    }
}

console.log(`[seed] Cargando ${accionesACargar.size} acciones (multiidioma)…`);
let totalAcciones = 0;

for (const nombre of accionesACargar) {
    const acc = catalogoMotor.getAccionCompleta(nombre);
    if (!acc) {
        console.warn(`[seed] Acción desconocida: ${nombre}`);
        continue;
    }

    insertAccion.run(
        acc.nombre_accion,
        JSON.stringify(acc.nombre_accion_i18n),
        acc.tipo,
        acc.categoria,
        acc.comando,
        // Las columnas legacy las leen vexIA, rutinas y el panel: deben
        // nacer en el idioma elegido, no siempre en español.
        JSON.stringify(acc.frases_i18n[idiomaSemilla] || acc.frases_i18n.es || []),
        acc.confirm_i18n[idiomaSemilla] || acc.confirm_i18n.es || "Listo.",
        JSON.stringify(acc.frases_i18n),
        JSON.stringify(acc.confirm_i18n)
    );
    totalAcciones++;
}
console.log(`[seed]   ${totalAcciones} acciones insertadas`);

// ────────────────────────────────────────────────────────────
// ACCIONES PERSONALIZADAS (del wizard, en el idioma elegido)
// ────────────────────────────────────────────────────────────
const accionesCustom = Array.isArray(seleccion?.accionesCustom) ? seleccion.accionesCustom : [];
if (accionesCustom.length > 0) {
    console.log(`[seed] Insertando ${accionesCustom.length} acciones personalizadas…`);
}
for (const acc of accionesCustom) {
    if (!acc || typeof acc !== "object") continue;
    const nombre = String(acc.nombre_accion || "").trim().toLowerCase();
    if (!nombre || !/^[a-z][a-z0-9_]{1,60}$/.test(nombre)) {
        console.warn(`[seed] nombre inválido: "${nombre}"`);
        continue;
    }
    if (catalogoMotor.getAccionCompleta(nombre)) {
        console.warn(`[seed] "${nombre}" colisiona con el catálogo, se saltea.`);
        continue;
    }
    const tipo = ["abrir", "cerrar", "especial"].includes(acc.tipo) ? acc.tipo : "especial";
    const categoria = String(acc.categoria || "Personalizadas").trim() || "Personalizadas";
    const comando = String(acc.comando || "").trim();
    const confirmacion = String(acc.confirmacion_voz || "Listo.").trim();
    const frases = Array.isArray(acc.frases_ejemplo)
        ? acc.frases_ejemplo.filter(f => typeof f === "string" && f.trim())
        : [];
    if (!comando || !frases.length) {
        console.warn(`[seed] "${nombre}" sin comando o frases, se saltea.`);
        continue;
    }

    // Las acciones personalizadas se escriben en el idioma activo del wizard.
    // Se guardan también bajo "es" como compatibilidad con instalaciones
    // anteriores y con el fallback del clasificador.
    const i18nCustom = idiomaSemilla === "en"
        ? { es: frases, en: frases }
        : { es: frases };
    const confirmCustom = idiomaSemilla === "en"
        ? { es: confirmacion, en: confirmacion }
        : { es: confirmacion };

    insertAccion.run(
        nombre,
        JSON.stringify({ es: nombre, en: nombre }),
        tipo,
        categoria,
        comando,
        JSON.stringify(frases),
        confirmacion,
        JSON.stringify(i18nCustom),
        JSON.stringify(confirmCustom)
    );
    console.log(`  ✔ "${nombre}" agregada.`);
}

// ────────────────────────────────────────────────────────────
// FRASES ALUCINADAS
// ────────────────────────────────────────────────────────────
const insertFrase = db.prepare(`INSERT OR IGNORE INTO frases_alucinadas (frase) VALUES (?)`);
const frasesAlucinadas = [
    "subtítulos realizados por la comunidad de amara.org",
    "subtítulos por la comunidad de amara.org",
    "gracias por ver el video",
    "suscríbete", "¡suscríbete!",
    "www.mooji.org", "adiós", "¡adiós!",
    "thanks for watching", "thank you for watching",
    "please subscribe", "subscribe",
    "bye", "goodbye", "thank you",
];
for (const frase of frasesAlucinadas) insertFrase.run(frase);

// ────────────────────────────────────────────────────────────
// FRASES DE CONTEXTO VISUAL — multiidioma
// ────────────────────────────────────────────────────────────
// Las usa cerebro.js (referenciales, seguimiento) y vexi.py (salida_voz).
// Ahora hay una fila por (clave, idioma). Si el usuario pisa una, se
// respeta; si no, se llena con el default del idioma.
const insertFraseCtx = db.prepare(`
    INSERT INTO frases_contexto_visual (clave, idioma, contenido, descripcion, actualizado_en)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(clave, idioma) DO UPDATE SET
        contenido = excluded.contenido,
        actualizado_en = datetime('now')
`);

const FRASES_CTX_DESC = {
    referenciales: "Palabras que sugieren que el usuario se refiere a algo ya visto en pantalla. Una por línea.",
    seguimiento:   "Frases que indican seguimiento sobre algo mostrado. Una por línea.",
    salida_voz:    "Frases que cortan la escucha activa por voz. Una por línea.",
};

console.log(`[seed] Cargando frases de contexto visual (multiidioma)…`);
let totalFrasesCtx = 0;

for (const clave of frasesMotor.listarClaves()) {
    for (const idioma of frasesMotor.idiomasDisponibles(clave)) {
        const contenido = frasesMotor.getDefault(clave, idioma);
        if (!contenido) continue;
        insertFraseCtx.run(clave, idioma, contenido, FRASES_CTX_DESC[clave] || null);
        totalFrasesCtx++;
    }
}
console.log(`[seed]   ${totalFrasesCtx} filas insertadas (${frasesMotor.idiomasSoportados().join("/")})`);

// ────────────────────────────────────────────────────────────
// PLUGINS OFICIALES
// ────────────────────────────────────────────────────────────
// Estrategia:
//   1) Si el wizard eligió algunos, registramos SOLO esos.
//   2) Si no hay selección, escaneamos TODA la carpeta plugins/
//      y registramos los que tengan manifest válido (campo
//      vexiPlugin en package.json). Así nunca más se queda
//      afuera un plugin nuevo por no estar en el wizard.
//   3) Si la carpeta plugins/ está vacía (raro), caemos a los
//      defaults históricos.
let pluginsElegidos;
if (seleccion?.plugins && Array.isArray(seleccion.plugins)) {
    pluginsElegidos = seleccion.plugins;
} else {
    // Escaneo completo
    const pluginsDir = path.join(__dirname, "..", "plugins");
    pluginsElegidos = [];
    if (fs.existsSync(pluginsDir)) {
        for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            const pkgPath = path.join(pluginsDir, entry.name, "package.json");
            if (!fs.existsSync(pkgPath)) continue;
            try {
                const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
                if (pkg.vexiPlugin || pkg.jarvisPlugin) {
                    pluginsElegidos.push(entry.name);
                }
            } catch { /* manifest inválido, se saltea */ }
        }
    }
    // Fallback histórico si el escaneo no encontró nada.
    if (pluginsElegidos.length === 0) {
        pluginsElegidos = ["media-player", "volume"];
    }
}

console.log("");
console.log(`[seed] Registrando ${pluginsElegidos.length} plugins oficiales…`);
for (const id of pluginsElegidos) {
    const carpeta = path.join(__dirname, "..", "plugins", id);
    if (!fs.existsSync(carpeta)) {
        console.log(`  ⚠ Plugin "${id}" no encontrado, se saltea.`);
        continue;
    }
    // Detección de nombre de carpeta vs. nombre del paquete:
    // registrar_plugin.js acepta el id como carpeta, así que
    // no hace falta pasar el "name" del package.json.
    const r = spawnSync(process.execPath, ["registrar_plugin.js", id, "--oficial"], {
        cwd: __dirname, encoding: "utf-8",
    });
    if (r.status === 0) {
        console.log(`  ✔ Plugin "${id}" registrado.`);
    } else {
        // Log más útil: muestra stderr Y stdout para que se vea
        // el motivo real (manifest inválido, name mismatch, etc.)
        const err = ((r.stderr || "").trim() || (r.stdout || "").trim() || "sin salida");
        console.log(`  ✗ Plugin "${id}" falló:`);
        console.log(`      ${err.split("\n").slice(0, 3).join("\n      ")}`);
    }
}
// ────────────────────────────────────────────────────────────
// WAKEWORD TRAINER
// ────────────────────────────────────────────────────────────
// NUNCA guardar rutas absolutas: al mover la carpeta o cambiar de PC
// quedarían apuntando a la ubicación anterior. `rutas.resolverRuta()`
// convierte estos tokens cuando el panel los lee. El ON CONFLICT de más
// abajo migra automáticamente las filas escritas por versiones anteriores.
const configTrainer = [
    ["WAKEWORD_TRAINER_PATH", "%VEXI_HOME%/apps/wakeword-trainer", "Ruta al trainer"],
    ["WAKEWORD_OUTPUT_DIR", "%VEXI_HOME%/resources/wakewords", "Ruta de .onnx"],
    ["WAKEWORD_SAMPLES", "500", "Ejemplos positivos"],
    ["WAKEWORD_STEPS", "10000", "Pasos de entrenamiento"],
    ["WAKEWORD_PENALTY", "1500", "Penalización FP"],
    ["WAKEWORD_DATASET", "local", "Dataset (local/light/full)"],
    ["WAKEWORD_NEGATIVES", JSON.stringify(["hello", "yes", "no", "okay", "hey there", "computer", "the", "and", "what", "where", "how", "this", "that", "one", "two", "three", "ok", "right", "well", "now", "next"]), "Negativas (JSON)"]
];
const insertConfigTrainer = db.prepare(`
    INSERT INTO wakeword_config (clave, valor, descripcion)
    VALUES (?, ?, ?)
    ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor
`);
for (const [clave, valor, desc] of configTrainer) insertConfigTrainer.run(clave, valor, desc);

// ────────────────────────────────────────────────────────────
// SISTEMA DE AGENTES — catálogo de herramientas y plantillas
// ────────────────────────────────────────────────────────────
// Las herramientas se siembran desde el registro del servicio de
// agentes. Los prompts de rol y las plantillas viven en
// database/agentes/. Crear un agente nuevo es una fila en la BD.
try {
    const { instalar } = require("./agentes/instalar");
    const resumen = instalar(db);
    console.log(`[seed] Sistema de agentes: ${resumen.herramientas} herramientas, ${resumen.agentes} agentes de plantilla.`);
} catch (e) {
    console.warn("[seed] No se pudo instalar el sistema de agentes:", e.message);
}

// ────────────────────────────────────────────────────────────
// LIMPIAR _setup_config.json
// ────────────────────────────────────────────────────────────
if (fs.existsSync(CONFIG_PATH)) {
    try {
        fs.unlinkSync(CONFIG_PATH);
        console.log("[seed] Configuración del wizard eliminada.");
    } catch { /* nada */ }
}

// ────────────────────────────────────────────────────────────
// ÍNDICES — después de TODAS las migraciones. En una BD antigua
// las columnas (chats.espacio_id, agentes.padre_agente_id, ...)
// no existen mientras se aplica schema.sql.
// ────────────────────────────────────────────────────────────
try {
    aplicarIndicesTardios(db);
} catch (e) { falloSemilla("creación de índices", e); }

if (erroresSemilla.length) {
    console.error("");
    console.error(`Base de datos inicializada con ${erroresSemilla.length} error(es) de migración.`);
    process.exitCode = 1;
} else {
    console.log("");
    console.log("Base de datos inicializada correctamente.");
}
// ============================================================
// Conexión a la base de datos de Vexi (SQLite, node:sqlite)
// ============================================================
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");
const { DB_PATH } = require("../rutas");

function _vieneDeInitOSeed() {
    if (!require.main || !require.main.filename) return false;
    const base = path.basename(require.main.filename).toLowerCase();
    return base === "init.js" || base === "seed.js" || base === "migrar_vexi.js";
}

let _db = null;
let _existe = false;

function _configurarConexion(conexion) {
    // WAL + synchronous=NORMAL: escrituras concurrentes sin perder
    // durabilidad frente a un corte de energía. busy_timeout evita
    // "database is locked" cuando panel, voz y rutinas escriben a la vez.
    conexion.exec("PRAGMA journal_mode = WAL;");
    conexion.exec("PRAGMA foreign_keys = ON;");
    conexion.exec("PRAGMA busy_timeout = 5000;");
    conexion.exec("PRAGMA synchronous = NORMAL;");
    // OPT-05: checkpoint automático explícito. 1000 páginas es el default de
    // SQLite; VEXI_WAL_AUTOCHECKPOINT permite bajarlo (p. ej. 100) cuando el
    // WAL crece demasiado, a costa de checkpoints más frecuentes.
    const autocheckpoint = Number(process.env.VEXI_WAL_AUTOCHECKPOINT || 1000);
    if (Number.isInteger(autocheckpoint) && autocheckpoint > 0) {
        conexion.exec(`PRAGMA wal_autocheckpoint = ${autocheckpoint};`);
    }
}

function _abrir() {
    const desdeInit = _vieneDeInitOSeed();

    if (desdeInit) {
        _db = new DatabaseSync(DB_PATH);
        _configurarConexion(_db);
        _existe = true;
        console.log(`[db] (init/seed) Base de datos abierta/creada: ${DB_PATH}`);
        return;
    }

    if (fs.existsSync(DB_PATH)) {
        _db = new DatabaseSync(DB_PATH);
        _configurarConexion(_db);
        _existe = true;
        console.log(`[db] Base de datos abierta: ${DB_PATH}`);
        return;
    }

    _db = null;
    _existe = false;
    console.log(`[db] Base de datos no encontrada en ${DB_PATH}`);
    console.log(`[db] El panel va a mostrar la pantalla de setup.`);
}

_abrir();

function reconectar() {
    if (_db) {
        try { _db.close(); } catch { /* nada */ }
    }
    _db = null;
    _existe = false;
    _abrir();
    return _existe;
}

function dbExiste() {
    return _existe;
}

/**
 * Cierra la conexión activa. Pensado para el apagado ordenado de los
 * servidores: sin esto, SQLite deja -wal/-shm y el archivo queda lockeado.
 */
function cerrar() {
    if (_db) {
        try { _db.close(); } catch { /* ya estaba cerrada */ }
    }
    _db = null;
    _existe = false;
}

// Sin BD no se inventan lecturas vacías ni escrituras "exitosas": eso
// ocultaba fallos y hacía creer que una operación se había guardado. El
// panel bloquea /api hasta que exista la BD; si algo interno intenta usarla
// antes, recibe un error explícito y el manejador central responde 503.
function _errorSinDb(operacion) {
    const error = new Error(
        `La base de datos no está disponible (${operacion}). Completá el setup o revisá data/vexi.db.`
    );
    error.code = "DB_NO_DISPONIBLE";
    error.status = 503;
    return error;
}

function _stubPrepare() {
    const fallar = () => { throw _errorSinDb("prepare"); };
    return {
        get: fallar,
        all: fallar,
        run: fallar,
        iterate: fallar,
        sourceSQL: "",
    };
}

// Propiedades extras que el Proxy debe devolver SIEMPRE tal cual.
const EXTRAS = {
    DB_PATH: DB_PATH,
    dbExiste: dbExiste,
    reconectar: reconectar,
    cerrar: cerrar,
    requerir: requerir,
};

// Proxy: primero chequea EXTRAS, después la BD real, después stubs.
const dbProxy = new Proxy({}, {
    get(_target, prop) {
        // 1. Propiedades extras del módulo
        if (Object.prototype.hasOwnProperty.call(EXTRAS, prop)) {
            return EXTRAS[prop];
        }

        // 2. BD real (si existe)
        if (_db) {
            const val = _db[prop];
            return typeof val === "function" ? val.bind(_db) : val;
        }

        // 3. Sin BD: cualquier uso real falla con un código estable.
        if (prop === "prepare") return _stubPrepare;
        if (prop === "exec") return () => { throw _errorSinDb("exec"); };
        if (prop === "close") return () => {};
        if (prop === "open") return () => {};
        if (prop === "function") return () => {};
        if (prop === "aggregate") return () => {};
        if (prop === "createFunction") return () => {};
        if (prop === "createSession") return () => {};
        if (prop === "loadExtension") return () => {};
        if (prop === "applyChangeset") return () => {};
        if (prop === "enableLoadExtension") return () => {};
        if (prop === "location") return () => null;
        if (prop === "isTransaction") return false;
        return () => {};
    },
});

/** Devuelve la conexión o lanza DB_NO_DISPONIBLE. Para código nuevo que no
 *  quiera depender de los stubs del Proxy. */
function requerir() {
    if (!_existe || !_db) throw _errorSinDb("requerir");
    return dbProxy;
}

module.exports = dbProxy;
module.exports.DB_PATH = DB_PATH;
module.exports.dbExiste = dbExiste;
module.exports.reconectar = reconectar;
module.exports.cerrar = cerrar;
module.exports.requerir = requerir;
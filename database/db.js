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

function _stubPrepare() {
    return {
        get: () => undefined,
        all: () => [],
        run: () => ({ changes: 0, lastInsertRowid: 0 }),
        iterate: () => [][Symbol.iterator](),
        sourceSQL: "",
    };
}

// Propiedades extras que el Proxy debe devolver SIEMPRE tal cual.
const EXTRAS = {
    DB_PATH: DB_PATH,
    dbExiste: dbExiste,
    reconectar: reconectar,
    cerrar: cerrar,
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

        // 3. Sin BD: stubs silenciosos
        if (prop === "prepare") return _stubPrepare;
        if (prop === "exec") return () => {};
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

module.exports = dbProxy;
module.exports.DB_PATH = DB_PATH;
module.exports.dbExiste = dbExiste;
module.exports.reconectar = reconectar;
module.exports.cerrar = cerrar;
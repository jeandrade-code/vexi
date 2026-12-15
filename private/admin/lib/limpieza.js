"use strict";

/**
 * Inventario y acciones de Configuración > Limpieza.
 *
 * Este módulo es deliberadamente allowlist: el cliente nunca envía rutas. Los
 * IDs se resuelven contra un inventario generado en el servidor y toda ruta
 * de borrado se vuelve a validar contra su directorio raíz permitido.
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MAX_IDS = 250;
const ID_VALIDO = /^[a-z0-9][a-z0-9:_-]{0,127}$/;
const ESPERA_RECURSO_MS = 5 * 1000;
const VIGENCIA_DESAFIO_MS = 5 * 60 * 1000;

// El mantenimiento de SQLite se ejecuta únicamente por una acción
// allowlist. Estas sentencias son explícitas: no se encadena un checkpoint ni
// un VACUUM implícito al inventariar, optimizar o limpiar otro elemento.
const SQL_CHECKPOINT_WAL = "PRAGMA wal_checkpoint(TRUNCATE)";
const SQL_VACUUM = "VACUUM";
const SQL_OPTIMIZE = "PRAGMA optimize";

// DatabaseSync es síncrono. El busy_timeout de SQLite acota la espera por un
// lock para que un escritor activo no deje el request bloqueado de forma
// indefinida. El valor se restaura al terminar cada mantenimiento.
const TIMEOUT_BLOQUEO_MANTENIMIENTO_MS = 1000;

/* Los desafíos se mantienen sólo en memoria y son de un solo uso. El servidor
   los emite al abrir la confirmación; así la espera de 5 s no depende de que
   el reloj del navegador sea correcto ni de que el cliente envíe una marca
   temporal manipulable. */
const DESAFIOS_RECURSO = new Map();
const EXCLUIDOS_AL_RECORRER = new Set([
    "node_modules",
    ".git",
    ".venv",
    "venv",
    "venv-original",
    "openWakeWord",
    "target",
]);

class LimpiezaError extends Error {
    constructor(message, { status = 400, codigo = "PAYLOAD_INVALID", detalles = null } = {}) {
        super(message);
        this.name = "LimpiezaError";
        this.status = status;
        this.codigo = codigo;
        this.detalles = detalles;
    }
}

function esErrorDeBloqueo(error) {
    // node:sqlite expone los códigos SQLite extendidos en `errcode`. Los
    // códigos base 5 (BUSY) y 6 (LOCKED) también pueden venir con bits
    // adicionales (por ejemplo SQLITE_BUSY_SNAPSHOT).
    const errcode = Number(error?.errcode);
    if (Number.isInteger(errcode)) {
        const codigoBase = errcode & 0xff;
        if (codigoBase === 5 || codigoBase === 6) return true;
    }

    const texto = [
        error?.code,
        error?.errcode,
        error?.errstr,
        error?.message,
    ].filter(Boolean).join(" ");
    return /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked|busy/i.test(texto);
}

function dentroDe(base, destino, permitirIgual = false) {
    const rel = path.relative(path.resolve(base), path.resolve(destino));
    if (rel === "") return permitirIgual;
    return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function rutaReal(ruta) {
    try {
        return fs.realpathSync.native(ruta);
    } catch {
        return fs.realpathSync(ruta);
    }
}

function asegurarContencion(base, destino, permitirIgual = false) {
    if (!dentroDe(base, destino, permitirIgual)) {
        throw new LimpiezaError("La ruta del elemento escapó de su directorio permitido.", {
            status: 409,
            codigo: "CONTENCION_INVALIDA",
        });
    }

    const baseReal = rutaReal(base);
    const destinoReal = rutaReal(destino);
    if (!dentroDe(baseReal, destinoReal, permitirIgual)) {
        throw new LimpiezaError("El elemento contiene un enlace fuera del directorio permitido.", {
            status: 409,
            codigo: "ENLACE_NO_PERMITIDO",
        });
    }
    return { baseReal, destinoReal };
}

function lstatSeguro(ruta) {
    try {
        return fs.lstatSync(ruta);
    } catch (error) {
        if (error?.code === "ENOENT") return null;
        throw error;
    }
}

function esDirectorioReal(ruta) {
    const stat = lstatSeguro(ruta);
    return Boolean(stat && stat.isDirectory() && !stat.isSymbolicLink());
}

/**
 * Mide un árbol sin seguir enlaces simbólicos. Los enlaces se omiten (no se
 * cuenta su tamaño ni se recorren), tanto en archivos como en directorios.
 */
function medirArbol(directorio) {
    let bytes = 0;
    let archivos = 0;
    const pila = [directorio];

    while (pila.length) {
        const actual = pila.pop();
        let entradas;
        try {
            entradas = fs.readdirSync(actual, { withFileTypes: true });
        } catch (error) {
            if (error?.code === "ENOENT") continue;
            throw error;
        }

        for (const entrada of entradas) {
            const ruta = path.join(actual, entrada.name);
            const stat = lstatSeguro(ruta);
            if (!stat || stat.isSymbolicLink()) continue;

            if (stat.isDirectory()) {
                pila.push(ruta);
            } else if (stat.isFile()) {
                bytes += stat.size;
                archivos += 1;
            }
        }
    }

    return { bytes, archivos };
}

/**
 * Recorre directorios reales sin seguir symlinks/junctions. `visitar` puede
 * devolver false para no descender dentro del directorio encontrado.
 */
function recorrerDirectorios(base, visitar, opciones = {}) {
    const excluidos = opciones.excluidos || EXCLUIDOS_AL_RECORRER;
    const profundidadMaxima = Number.isInteger(opciones.profundidadMaxima)
        ? opciones.profundidadMaxima
        : 40;
    const pila = [{ directorio: base, relativo: "", profundidad: 0 }];

    while (pila.length) {
        const actual = pila.pop();
        let entradas;
        try {
            entradas = fs.readdirSync(actual.directorio, { withFileTypes: true });
        } catch (error) {
            if (error?.code === "ENOENT") continue;
            throw error;
        }

        for (const entrada of entradas) {
            if (!entrada.isDirectory() || entrada.isSymbolicLink()) continue;
            if (excluidos.has(entrada.name)) continue;

            const ruta = path.join(actual.directorio, entrada.name);
            const stat = lstatSeguro(ruta);
            if (!stat || !stat.isDirectory() || stat.isSymbolicLink()) continue;

            const relativo = actual.relativo
                ? path.join(actual.relativo, entrada.name)
                : entrada.name;
            const siguienteProfundidad = actual.profundidad + 1;
            if (siguienteProfundidad > profundidadMaxima) continue;

            const seguir = visitar(relativo, ruta);
            if (seguir !== false) {
                pila.push({
                    directorio: ruta,
                    relativo,
                    profundidad: siguienteProfundidad,
                });
            }
        }
    }
}

function idOpaque(prefijo, ...partes) {
    const digest = crypto
        .createHash("sha256")
        .update(partes.join("\u0000"))
        .digest("hex")
        .slice(0, 32);
    return `${prefijo}:${digest}`;
}

function normalizarRelativo(relativo) {
    return String(relativo).split(path.sep).join("/");
}

function normalizarIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
        throw new LimpiezaError("ids debe ser un arreglo no vacío.", {
            status: 400,
            codigo: "PAYLOAD_INVALID",
        });
    }
    if (ids.length > MAX_IDS) {
        throw new LimpiezaError(`Se pueden confirmar como máximo ${MAX_IDS} recursos por solicitud.`, {
            status: 400,
            codigo: "PAYLOAD_INVALID",
        });
    }

    const unicos = [];
    const vistos = new Set();
    for (const id of ids) {
        if (typeof id !== "string" || !ID_VALIDO.test(id) || id.includes("..")) {
            throw new LimpiezaError("Uno de los IDs no tiene un formato válido.", {
                status: 400,
                codigo: "ID_INVALIDO",
            });
        }
        if (vistos.has(id)) continue;
        vistos.add(id);
        unicos.push(id);
    }
    if (!unicos.length) {
        throw new LimpiezaError("ids debe contener al menos un recurso.", {
            status: 400,
            codigo: "PAYLOAD_INVALID",
        });
    }
    return unicos.sort();
}

function limpiarDesafiosVencidos(ahora = Date.now()) {
    for (const [token, desafio] of DESAFIOS_RECURSO) {
        if (!desafio || desafio.expiresAt <= ahora) DESAFIOS_RECURSO.delete(token);
    }
}

/**
 * Emite un desafío de un solo uso para confirmar recursos irreversibles.
 * `notBefore` impede que el servidor acepte la eliminación antes de que
 * hayan transcurrido cinco segundos desde la emisión del desafío.
 */
function crearDesafioRecurso({ db, rutas, ids }) {
    const idsNormales = normalizarIds(ids);
    const inventario = construirInventario(db, rutas);
    const items = idsNormales.map((id) => inventario.mapa.get(id));
    if (items.some((item) => !item)) {
        throw new LimpiezaError("Uno de los recursos ya no existe en el inventario actual.", {
            status: 404,
            codigo: "ID_NO_EXISTENTE",
        });
    }
    if (items.some((item) => item.tipo !== "resource" || item.accion !== "resource")) {
        throw new LimpiezaError("El desafío sólo puede confirmar recursos irreversibles.", {
            status: 400,
            codigo: "DESAFIO_INVALIDO",
        });
    }

    const ahora = Date.now();
    limpiarDesafiosVencidos(ahora);
    const token = crypto.randomBytes(32).toString("base64url");
    const notBefore = ahora + ESPERA_RECURSO_MS;
    DESAFIOS_RECURSO.set(token, {
        ids: idsNormales,
        notBefore,
        expiresAt: notBefore + VIGENCIA_DESAFIO_MS,
    });

    return {
        token,
        notBefore,
        expiresAt: notBefore + VIGENCIA_DESAFIO_MS,
        esperaSegundos: ESPERA_RECURSO_MS / 1000,
    };
}

/** Valida y consume el desafío asociado a una eliminación irreversible. */
function validarDesafioRecurso({ token, ids, ahora = Date.now() }) {
    if (typeof token !== "string" || !token) {
        throw new LimpiezaError("La confirmación irreversible requiere un desafío válido.", {
            status: 400,
            codigo: "CONFIRMACION_IRREVERSIBLE",
        });
    }

    limpiarDesafiosVencidos(ahora);
    const desafio = DESAFIOS_RECURSO.get(token);
    if (!desafio) {
        throw new LimpiezaError("La confirmación irreversible expiró. Volvé a intentarlo.", {
            status: 409,
            codigo: "CONFIRMACION_EXPIRADA",
        });
    }
    if (ahora < desafio.notBefore) {
        throw new LimpiezaError("La confirmación irreversible todavía está en espera.", {
            status: 409,
            codigo: "CONFIRMACION_EN_ESPERA",
        });
    }

    const idsNormales = normalizarIds(ids);
    if (JSON.stringify(idsNormales) !== JSON.stringify(desafio.ids)) {
        throw new LimpiezaError("La confirmación irreversible no corresponde a estos recursos.", {
            status: 409,
            codigo: "CONFIRMACION_INVALIDA",
        });
    }

    DESAFIOS_RECURSO.delete(token);
    return true;
}

function quitarEnlace(ruta) {
    try {
        fs.unlinkSync(ruta);
    } catch (error) {
        // En Windows, un junction puede requerir rmdir. Sólo se usa sobre una
        // entrada que lstat confirmó como enlace; nunca se sigue su destino.
        if (error?.code === "EPERM" || error?.code === "EISDIR") {
            fs.rmdirSync(ruta);
        } else {
            throw error;
        }
    }
}

/**
 * Elimina el contenido de un directorio seguro. Los symlinks se eliminan
 * como enlaces, sin seguir el destino. Cada subdirectorio se valida de nuevo
 * mediante realpath antes de la recursión.
 */
function borrarContenidoSeguro(directorio, directorioReal) {
    let bytes = 0;
    let archivos = 0;
    let entradas;
    const statRaiz = lstatSeguro(directorio);
    if (!statRaiz || !statRaiz.isDirectory() || statRaiz.isSymbolicLink()) {
        throw new LimpiezaError("El directorio de caché cambió durante la limpieza.", {
            status: 409,
            codigo: "ELEMENTO_CAMBIADO",
        });
    }
    const realRaiz = rutaReal(directorio);
    if (path.relative(directorioReal, realRaiz) !== "") {
        throw new LimpiezaError("El directorio de caché cambió durante la limpieza.", {
            status: 409,
            codigo: "ELEMENTO_CAMBIADO",
        });
    }

    try {
        entradas = fs.readdirSync(directorio, { withFileTypes: true });
    } catch (error) {
        if (error?.code === "ENOENT") return { bytes, archivos };
        throw error;
    }

    for (const entrada of entradas) {
        const ruta = path.join(directorio, entrada.name);
        const stat = lstatSeguro(ruta);
        if (!stat) continue;

        if (stat.isSymbolicLink()) {
            quitarEnlace(ruta);
            continue;
        }

        if (stat.isDirectory()) {
            const real = rutaReal(ruta);
            if (!dentroDe(directorioReal, real)) {
                throw new LimpiezaError("Un subdirectorio enlazó fuera de la caché seleccionada.", {
                    status: 409,
                    codigo: "ENLACE_NO_PERMITIDO",
                });
            }
            const interno = borrarContenidoSeguro(ruta, real);
            bytes += interno.bytes;
            archivos += interno.archivos;
            fs.rmdirSync(ruta);
            continue;
        }

        if (stat.isFile()) {
            bytes += stat.size;
            archivos += 1;
            fs.unlinkSync(ruta);
        }
    }

    return { bytes, archivos };
}

function borrarCache(item) {
    const stat = lstatSeguro(item.destino);
    if (!stat) {
        throw new LimpiezaError("El elemento de caché ya no existe.", {
            status: 404,
            codigo: "ID_NO_EXISTENTE",
        });
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new LimpiezaError("El elemento de caché cambió o dejó de ser un directorio real.", {
            status: 409,
            codigo: "ELEMENTO_CAMBIADO",
        });
    }

    const { destinoReal } = asegurarContencion(item.base, item.destino);
    const resultado = borrarContenidoSeguro(item.destino, destinoReal);

    if (item.modo === "arbol") {
        fs.rmdirSync(item.destino);
    }

    return {
        eliminados: resultado.archivos,
        bytes: resultado.bytes,
        archivos: resultado.archivos,
    };
}

function borrarArchivo(item) {
    const stat = lstatSeguro(item.destino);
    if (!stat) {
        throw new LimpiezaError("El archivo ya no existe.", {
            status: 404,
            codigo: "ID_NO_EXISTENTE",
        });
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new LimpiezaError("El archivo cambió o dejó de ser un archivo real.", {
            status: 409,
            codigo: "ELEMENTO_CAMBIADO",
        });
    }

    asegurarContencion(item.base, item.destino);
    fs.unlinkSync(item.destino);
    return {
        eliminados: 1,
        bytes: stat.size,
        archivos: 1,
    };
}

function borrarRecurso(item) {
    const stat = lstatSeguro(item.destino);
    if (!stat) {
        throw new LimpiezaError("El recurso ya no existe.", {
            status: 404,
            codigo: "ID_NO_EXISTENTE",
        });
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
        throw new LimpiezaError("El recurso cambió o dejó de ser un archivo real.", {
            status: 409,
            codigo: "ELEMENTO_CAMBIADO",
        });
    }

    asegurarContencion(item.base, item.destino);
    fs.unlinkSync(item.destino);
    return {
        eliminados: 1,
        bytes: stat.size,
        archivos: 1,
    };
}

function existeTabla(db, tabla) {
    const fila = db
        .prepare("SELECT 1 AS existe FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(tabla);
    return Boolean(fila?.existe);
}

function estaEnTransaccion(db) {
    const estado = db?.isTransaction;
    if (typeof estado === "function") return Boolean(estado.call(db));
    return Boolean(estado);
}

function asegurarMantenimientoSinTransaccion(db, accion) {
    if (!estaEnTransaccion(db)) return;
    throw new LimpiezaError(`No se puede ${accion} dentro de otra transacción.`, {
        status: 409,
        codigo: "TRANSACCION_ACTIVA",
        detalles: {
            operacion: accion,
            reintentable: true,
        },
    });
}

function timeoutBusyActual(db) {
    try {
        const fila = db.prepare("PRAGMA busy_timeout").get();
        const timeout = Number(fila?.timeout);
        return Number.isInteger(timeout) && timeout >= 0 ? timeout : null;
    } catch {
        return null;
    }
}

/**
 * Ejecuta una operación de mantenimiento con una espera acotada por lock.
 * El timeout es por conexión y sólo existe durante la operación; al salir se
 * restaura el valor anterior. Los errores BUSY/LOCKED se convierten en un 409
 * reintentable en lugar de escapar como errores SQLite opacos.
 */
function ejecutarMantenimientoConEspera(db, operacion, etiqueta) {
    const timeoutAnterior = timeoutBusyActual(db);
    try {
        db.exec(`PRAGMA busy_timeout = ${TIMEOUT_BLOQUEO_MANTENIMIENTO_MS}`);
        return operacion();
    } catch (error) {
        if (esErrorDeBloqueo(error)) {
            throw new LimpiezaError(
                "SQLite está bloqueada por otra operación. Reintentá cuando no haya lecturas o escrituras activas.",
                {
                    status: 409,
                    codigo: "BD_BLOQUEADA",
                    detalles: {
                        operacion: etiqueta,
                        timeoutMs: TIMEOUT_BLOQUEO_MANTENIMIENTO_MS,
                        reintentable: true,
                    },
                },
            );
        }
        throw error;
    } finally {
        if (timeoutAnterior !== null) {
            try {
                db.exec(`PRAGMA busy_timeout = ${timeoutAnterior}`);
            } catch {
                // Ante una conexión cerrada no se puede restaurar el valor.
                // La conexión queda inutilizable de todas formas y el error
                // real de mantenimiento debe conservarse.
            }
        }
    }
}

function ejecutarEnTransaccion(db, operacion) {
    // node:sqlite no expone una API transaction() en todas las versiones.
    // BEGIN/COMMIT explícitos funcionan con DatabaseSync y permiten rollback.
    if (estaEnTransaccion(db)) return operacion();

    db.exec("BEGIN IMMEDIATE");
    try {
        const resultado = operacion();
        db.exec("COMMIT");
        return resultado;
    } catch (error) {
        try { db.exec("ROLLBACK"); } catch { /* la transacción ya pudo cerrarse */ }
        throw error;
    }
}

function estadisticasHistorial(db) {
    const stats = db.prepare(`
        SELECT
            COUNT(*) AS filas,
            COALESCE(SUM(
                length(CAST(contenido AS BLOB)) +
                length(CAST(COALESCE(accion, '') AS BLOB))
            ), 0) AS bytes
        FROM historial_turnos
    `).get();
    return {
        filas: Number(stats?.filas || 0),
        bytes: Number(stats?.bytes || 0),
    };
}

function borrarHistorial(db) {
    if (!existeTabla(db, "historial_turnos")) {
        throw new LimpiezaError("La tabla historial_turnos ya no existe.", {
            status: 404,
            codigo: "ID_NO_EXISTENTE",
        });
    }

    const resultado = ejecutarEnTransaccion(db, () => {
        const antes = estadisticasHistorial(db);
        // DELETE parametrizado: no se concatena ningún valor del cliente al SQL.
        const info = db
            .prepare("DELETE FROM historial_turnos WHERE CAST(? AS INTEGER) = 1")
            .run(1);
        return {
            filas: Number(info?.changes || 0),
            bytes: antes.bytes,
        };
    });

    return {
        eliminados: resultado.filas,
        bytes: resultado.bytes,
        archivos: 0,
    };
}

function metricasPaginas(db) {
    const tamano = Number(db.prepare("PRAGMA page_size").get()?.page_size || 0);
    const paginas = Number(db.prepare("PRAGMA page_count").get()?.page_count || 0);
    const libres = Number(db.prepare("PRAGMA freelist_count").get()?.freelist_count || 0);
    return {
        tamanoPagina: tamano,
        paginas,
        paginasLibres: libres,
        bytesLibres: libres * tamano,
    };
}

function rutaBaseDatos(rutas) {
    const baseDatos = rutas.DB_PATH || path.join(rutas.DATA_DIR, "vexi.db");
    if (!dentroDe(rutas.DATA_DIR, baseDatos)) {
        return path.join(rutas.DATA_DIR, "vexi.db");
    }
    return baseDatos;
}

function tamanoArchivo(ruta) {
    const stat = lstatSeguro(ruta);
    return stat && stat.isFile() && !stat.isSymbolicLink() ? stat.size : 0;
}

function ejecutarCheckpointWal(db, item) {
    asegurarMantenimientoSinTransaccion(db, "truncar el WAL");

    const rutaWal = `${rutaBaseDatos(item.rutas)}-wal`;
    const antes = tamanoArchivo(rutaWal);
    const resultado = ejecutarMantenimientoConEspera(
        db,
        () => db.prepare(SQL_CHECKPOINT_WAL).get(),
        "checkpoint-wal",
    );

    if (!resultado || typeof resultado !== "object") {
        throw new LimpiezaError("SQLite no devolvió el estado del checkpoint del WAL.", {
            status: 500,
            codigo: "MANTENIMIENTO_FALLIDO",
            detalles: {
                operacion: "checkpoint-wal",
            },
        });
    }

    const busy = Number(resultado.busy ?? 0);
    const log = Number(resultado.log ?? 0);
    const checkpointed = Number(resultado.checkpointed ?? 0);
    if (busy !== 0) {
        throw new LimpiezaError(
            "SQLite tiene lecturas o escrituras activas y no pudo truncar el WAL.",
            {
                status: 409,
                codigo: "BD_BLOQUEADA",
                detalles: {
                    operacion: "checkpoint-wal",
                    busy,
                    log,
                    checkpointed,
                    reintentable: true,
                },
            },
        );
    }

    const despues = tamanoArchivo(rutaWal);
    return {
        eliminados: 0,
        bytes: Math.max(antes - despues, 0),
        archivos: 0,
        estado: {
            operacion: "checkpoint-wal",
            busy,
            log,
            checkpointed,
        },
    };
}

function ejecutarVacuum(db, item) {
    asegurarMantenimientoSinTransaccion(db, "compactar la base de datos");

    const rutaDb = rutaBaseDatos(item.rutas);
    const antes = tamanoArchivo(rutaDb);
    ejecutarMantenimientoConEspera(
        db,
        () => db.exec(SQL_VACUUM),
        "vacuum",
    );
    const despues = tamanoArchivo(rutaDb);

    return {
        eliminados: 0,
        bytes: Math.max(antes - despues, 0),
        archivos: 0,
        estado: {
            operacion: "vacuum",
        },
    };
}

function ejecutarOptimize(db) {
    asegurarMantenimientoSinTransaccion(db, "optimizar la base de datos");

    ejecutarMantenimientoConEspera(
        db,
        () => db.exec(SQL_OPTIMIZE),
        "optimize",
    );
    return {
        eliminados: 0,
        bytes: 0,
        archivos: 0,
        estado: {
            operacion: "optimize",
        },
    };
}

function ejecutarElemento(db, item) {
    if (item.accion === "cache") return borrarCache(item);
    if (item.accion === "archivo") return borrarArchivo(item);
    if (item.accion === "resource") return borrarRecurso(item);
    if (item.accion === "history") return borrarHistorial(db);
    if (item.accion === "database-wal") return ejecutarCheckpointWal(db, item);
    if (item.accion === "database-vacuum") return ejecutarVacuum(db, item);
    if (item.accion === "database-optimize") return ejecutarOptimize(db);
    throw new LimpiezaError("La acción solicitada no está allowlisted.", {
        status: 400,
        codigo: "ACCION_NO_PERMITIDA",
    });
}

function crearElemento(tipo, id, nombre, bytes, archivos, regenerable, interno = {}) {
    return {
        elemento: {
            id,
            tipo,
            nombre,
            bytes,
            archivos,
            regenerable,
        },
        interno: {
            id,
            tipo,
            nombre,
            bytes,
            archivos,
            regenerable,
            ...interno,
        },
    };
}

function inventariarCache(rutas, registrar) {
    const estaticos = [
        {
            id: "cache:logs-data",
            nombre: "Registros de data/logs",
            destino: path.join(rutas.DATA_DIR, "logs"),
            base: rutas.DATA_DIR,
            modo: "contenido",
        },
        {
            id: "cache:logs-agentes",
            nombre: "Registros de data/agentes/logs",
            destino: path.join(rutas.DATA_DIR, "agentes", "logs"),
            base: rutas.DATA_DIR,
            modo: "contenido",
        },
        {
            id: "cache:indice-agentes",
            nombre: "Índice regenerable de data/agentes/indice",
            destino: path.join(rutas.DATA_DIR, "agentes", "indice"),
            base: rutas.DATA_DIR,
            modo: "contenido",
        },
        {
            // Restos de subidas de voces canceladas o interrumpidas.
            id: "cache:voice-tmp",
            nombre: "Subidas temporales de voces",
            destino: path.join(rutas.VOICES_DIR || path.join(rutas.DATA_DIR, "voice"), ".tmp"),
            base: rutas.DATA_DIR,
            modo: "contenido",
        },
        {
            // Entorno pesado del entrenador de wakewords. Se regenera con
            // "Instalar entorno" en Wakewords; borrarlo no toca los .onnx ya
            // entrenados ni la configuración del entrenador.
            id: "cache:trainer-venv",
            nombre: "Entorno del entrenador de wakewords (venv)",
            destino: path.join(rutas.ROOT, "apps", "wakeword-trainer", "venv"),
            base: path.join(rutas.ROOT, "apps", "wakeword-trainer"),
            modo: "arbol",
        },
    ];

    for (const item of estaticos) {
        if (!esDirectorioReal(item.destino)) continue;
        const { bytes, archivos } = medirArbol(item.destino);
        registrar(crearElemento(
            "cache",
            item.id,
            item.nombre,
            bytes,
            archivos,
            true,
            {
                accion: "cache",
                destino: item.destino,
                base: item.base,
                modo: item.modo,
            },
        ));
    }

    // Cada __pycache__ real es un elemento individual. El recorrido queda
    // acotado a código conocido y excluye entornos virtuales/builds pesados;
    // nunca se sigue un symlink ni se entra en node_modules.
    const raicesCodigo = [
        path.join(rutas.ROOT, "apps"),
        path.join(rutas.ROOT, "private"),
        path.join(rutas.ROOT, "database"),
        path.join(rutas.ROOT, "plugins"),
    ].filter((raiz) => esDirectorioReal(raiz));

    for (const raiz of raicesCodigo) {
        recorrerDirectorios(raiz, (_relativo, destino) => {
            if (path.basename(destino) !== "__pycache__") return true;
            const { bytes, archivos } = medirArbol(destino);
            const relativoRaiz = normalizarRelativo(path.relative(rutas.ROOT, destino));
            registrar(crearElemento(
                "cache",
                idOpaque("cache-python", relativoRaiz),
                `Caché Python: ${relativoRaiz}`,
                bytes,
                archivos,
                true,
                {
                    accion: "cache",
                    destino,
                    base: rutas.ROOT,
                    modo: "arbol",
                },
            ));
            return false;
        });
    }

    const perfilChrome = path.join(rutas.DATA_DIR, "chrome-profile");
    if (esDirectorioReal(perfilChrome)) {
        const nombresPermitidos = new Set(["Cache", "Code Cache", "GPUCache"]);
        recorrerDirectorios(perfilChrome, (relativo, destino) => {
            const nombre = path.basename(relativo);
            if (!nombresPermitidos.has(nombre)) return true;
            const { bytes, archivos } = medirArbol(destino);
            registrar(crearElemento(
                "cache",
                idOpaque("cache-browser", normalizarRelativo(relativo)),
                `Caché del navegador: ${normalizarRelativo(relativo)}`,
                bytes,
                archivos,
                true,
                {
                    accion: "cache",
                    destino,
                    base: perfilChrome,
                    modo: "contenido",
                },
            ));
            return false;
        });
    }

    // El entrenador de wakewords guarda una matriz de características grande
    // que se reconstruye al volver a entrenar. Es un archivo suelto, no un
    // directorio: se limpia con la acción "archivo".
    const trainerNpy = path.join(rutas.ROOT, "apps", "wakeword-trainer", "validation_set_features.npy");
    const statNpy = lstatSeguro(trainerNpy);
    if (statNpy && statNpy.isFile() && !statNpy.isSymbolicLink()) {
        registrar(crearElemento(
            "cache",
            "cache:wakeword-validation",
            "Matriz de validación del entrenador de wakewords",
            statNpy.size,
            1,
            true,
            {
                accion: "archivo",
                destino: trainerNpy,
                base: path.join(rutas.ROOT, "apps", "wakeword-trainer"),
            },
        ));
    }

    // Restos de auditorías o instalaciones de plugins interrumpidas. Sólo se
    // consideran directorios reales con el prefijo que crea plugins-routes.js.
    const pluginsDir = path.join(rutas.ROOT, "plugins");
    if (esDirectorioReal(pluginsDir)) {
        let entradas = [];
        try {
            entradas = fs.readdirSync(pluginsDir, { withFileTypes: true });
        } catch { /* sin permisos: se omite */ }
        for (const entrada of entradas) {
            if (!entrada.isDirectory() || entrada.isSymbolicLink()) continue;
            if (!/^\.(audit|subir)-tmp-/.test(entrada.name)) continue;
            const destino = path.join(pluginsDir, entrada.name);
            if (!esDirectorioReal(destino)) continue;
            const { bytes, archivos } = medirArbol(destino);
            registrar(crearElemento(
                "cache",
                idOpaque("cache-plugin-tmp", entrada.name),
                `Restos temporales de plugins: ${entrada.name}`,
                bytes,
                archivos,
                true,
                {
                    accion: "cache",
                    destino,
                    base: pluginsDir,
                    modo: "arbol",
                },
            ));
        }
    }
}

/**
 * Respaldos de la base de datos previos a una migración. Son archivos
 * individuales sin fila en SQLite: se exponen como recursos irreversibles
 * para que sólo se borren con el desafío de cinco segundos.
 */
function inventariarRespaldos(rutas, registrar) {
    const base = rutas.RESPALDOS_DIR || path.join(rutas.DATA_DIR, "respaldos");
    if (!esDirectorioReal(base)) return;

    let entradas = [];
    try {
        entradas = fs.readdirSync(base, { withFileTypes: true });
    } catch (error) {
        if (error?.code === "ENOENT") return;
        throw error;
    }

    for (const entrada of entradas) {
        if (!entrada.isFile()) continue;
        if (!/^vexi-pre-migracion-.*\.db$/.test(entrada.name)) continue;
        const destino = path.join(base, entrada.name);
        const stat = lstatSeguro(destino);
        if (!stat || !stat.isFile() || stat.isSymbolicLink()) continue;
        registrar(crearElemento(
            "resource",
            idOpaque("resource", `respaldos/${entrada.name}`),
            `Respaldos/${entrada.name}`,
            stat.size,
            1,
            false,
            {
                accion: "resource",
                destino,
                base,
            },
        ));
    }
}

function inventariarRecursos(rutas, registrar) {
    const recursos = rutas.RESOURCES_DIR;
    if (!esDirectorioReal(recursos)) return;

    const bases = rutas.VOICE_RESOURCES_DIR && rutas.WAKEWORDS_RESOURCES_DIR
        ? [rutas.VOICE_RESOURCES_DIR, rutas.WAKEWORDS_RESOURCES_DIR]
        : [
            path.join(recursos, "voice"),
            path.join(recursos, "wakewords"),
        ];

    // Algunos instaladores guardan datasets como subcarpetas de resources.
    // Sólo entran si existen y siempre siguen siendo subdirectorios de
    // resources; no se acepta ninguna ruta enviada por el cliente.
    for (const nombreDataset of ["dataset", "datasets"]) {
        bases.push(path.join(recursos, nombreDataset));
    }

    const basesUnicas = [...new Set(bases.map((base) => path.resolve(base)))];
    const archivosVistos = new Set();
    for (const base of basesUnicas) {
        if (!dentroDe(recursos, base) || !esDirectorioReal(base)) continue;

        // Se enumeran exclusivamente directorios reales; un symlink a un
        // archivo o directorio externo no forma parte del inventario.
        const pila = [{ directorio: base, relativo: "" }];
        while (pila.length) {
            const actual = pila.pop();
            let entradas;
            try {
                entradas = fs.readdirSync(actual.directorio, { withFileTypes: true });
            } catch (error) {
                if (error?.code === "ENOENT") continue;
                throw error;
            }

            for (const entrada of entradas) {
                const ruta = path.join(actual.directorio, entrada.name);
                const stat = lstatSeguro(ruta);
                if (!stat || stat.isSymbolicLink()) continue;

                if (stat.isDirectory()) {
                    pila.push({
                        directorio: ruta,
                        relativo: actual.relativo
                            ? path.join(actual.relativo, entrada.name)
                            : entrada.name,
                    });
                    continue;
                }
                if (!stat.isFile()) continue;

                const claveArchivo = path.resolve(ruta);
                if (archivosVistos.has(claveArchivo)) continue;
                archivosVistos.add(claveArchivo);

                const relativoRecursos = path.relative(recursos, ruta);
                if (!dentroDe(recursos, ruta)) continue;
                const id = idOpaque("resource", normalizarRelativo(relativoRecursos));
                registrar(crearElemento(
                    "resource",
                    id,
                    normalizarRelativo(relativoRecursos),
                    stat.size,
                    1,
                    false,
                    {
                        accion: "resource",
                        destino: ruta,
                        base: recursos,
                    },
                ));
            }
        }
    }
}

function inventariarBaseDatos(db, rutas, registrar) {
    const metricas = metricasPaginas(db);
    const rutaWal = `${rutaBaseDatos(rutas)}-wal`;
    const bytesWal = tamanoArchivo(rutaWal);

    registrar(crearElemento(
        "database",
        "database:wal-checkpoint",
        "Truncar el WAL de SQLite (checkpoint)",
        bytesWal,
        bytesWal > 0 ? 1 : 0,
        true,
        {
            accion: "database-wal",
            rutas,
        },
    ));

    registrar(crearElemento(
        "database",
        "database:vacuum",
        `Compactar SQLite (${metricas.paginasLibres} de ${metricas.paginas} páginas libres)`,
        metricas.bytesLibres,
        1,
        false,
        {
            accion: "database-vacuum",
            rutas,
        },
    ));

    registrar(crearElemento(
        "database",
        "database:optimize",
        "Optimizar SQLite (PRAGMA optimize)",
        0,
        0,
        false,
        {
            accion: "database-optimize",
            rutas,
        },
    ));
}

function inventariarHistorial(db, registrar) {
    if (!existeTabla(db, "historial_turnos")) return;
    const stats = estadisticasHistorial(db);
    const filas = stats.filas;
    const bytes = stats.bytes;
    registrar(crearElemento(
        "history",
        "history:turnos",
        `Historial de turnos (${filas} registros)`,
        bytes,
        0,
        false,
        {
            accion: "history",
        },
    ));
}

function construirInventario(db, rutas) {
    const mapa = new Map();
    const grupos = {
        cache: { id: "cache", tipo: "cache", irreversible: false, elementos: [] },
        history: { id: "history", tipo: "history", irreversible: false, elementos: [] },
        database: { id: "database", tipo: "database", irreversible: false, elementos: [] },
        resource: { id: "resource", tipo: "resource", irreversible: true, elementos: [] },
    };

    function registrar(creado) {
        if (mapa.has(creado.interno.id)) {
            throw new LimpiezaError("Se generó un ID de limpieza duplicado.", {
                status: 500,
                codigo: "INVENTARIO_INVALIDO",
            });
        }
        mapa.set(creado.interno.id, creado.interno);
        grupos[creado.elemento.tipo].elementos.push(creado.elemento);
    }

    inventariarCache(rutas, registrar);
    inventariarHistorial(db, registrar);
    inventariarBaseDatos(db, rutas, registrar);
    inventariarRecursos(rutas, registrar);
    inventariarRespaldos(rutas, registrar);

    const elementos = [...grupos.cache.elementos, ...grupos.history.elementos,
        ...grupos.database.elementos, ...grupos.resource.elementos];
    const bytes = elementos.reduce((total, elemento) => total + Number(elemento.bytes || 0), 0);

    return {
        mapa,
        respuesta: {
            ok: true,
            resumen: {
                bytes,
                items: elementos.length,
            },
            grupos: [
                grupos.cache,
                grupos.history,
                grupos.database,
                grupos.resource,
            ],
        },
    };
}

function inventariar({ db, rutas }) {
    if (!db || !rutas?.DATA_DIR || !rutas?.ROOT || !rutas?.RESOURCES_DIR) {
        throw new LimpiezaError("No se pudo preparar el inventario de limpieza.", {
            status: 500,
            codigo: "DEPENDENCIAS_INVALIDAS",
        });
    }
    return construirInventario(db, rutas).respuesta;
}

function limpiar({ db, rutas, ids, confirmar, irreversible, confirmacion, ahora = Date.now() }) {
    if (confirmar !== true) {
        throw new LimpiezaError("La limpieza requiere confirmar=true.", {
            status: 400,
            codigo: "CONFIRMACION_REQUERIDA",
        });
    }
    if (!Array.isArray(ids) || ids.length === 0) {
        throw new LimpiezaError("ids debe ser un arreglo no vacío.", {
            status: 400,
            codigo: "PAYLOAD_INVALID",
        });
    }
    if (ids.length > MAX_IDS) {
        throw new LimpiezaError(`Se pueden limpiar como máximo ${MAX_IDS} elementos por solicitud.`, {
            status: 400,
            codigo: "PAYLOAD_INVALID",
        });
    }

    const idsUnicos = normalizarIds(ids);

    const inventario = construirInventario(db, rutas);
    const plan = [];
    for (const id of idsUnicos) {
        const item = inventario.mapa.get(id);
        if (!item) {
            throw new LimpiezaError(`El elemento de limpieza ${id} no existe en el inventario actual.`, {
                status: 404,
                codigo: "ID_NO_EXISTENTE",
            });
        }
        plan.push(item);
    }

    const idsRecurso = plan
        .filter((item) => item.tipo === "resource")
        .map((item) => item.id);
    if (idsRecurso.length) {
        if (irreversible !== true) {
            throw new LimpiezaError("Los recursos irreversibles requieren irreversible=true.", {
                status: 400,
                codigo: "CONFIRMACION_IRREVERSIBLE",
            });
        }
        // El desafío se consume sólo después de validar el inventario y los
        // IDs. Una reutilización o una lista distinta se rechazan en servidor.
        validarDesafioRecurso({
            token: confirmacion,
            ids: idsRecurso,
            ahora,
        });
    }

    const detalles = [];
    let bytes = 0;
    for (const item of plan) {
        try {
            const resultado = ejecutarElemento(db, item);
            bytes += Number(resultado.bytes || 0);
            detalles.push({
                id: item.id,
                tipo: item.tipo,
                nombre: item.nombre,
                eliminados: Number(resultado.eliminados || 0),
                bytes: Number(resultado.bytes || 0),
                ...(resultado.estado ? { estado: resultado.estado } : {}),
            });
        } catch (error) {
            if (error instanceof LimpiezaError) {
                error.detalles = detalles.length ? detalles : error.detalles;
                throw error;
            }
            if (esErrorDeBloqueo(error)) {
                const bloqueado = new LimpiezaError("SQLite está bloqueada por otra operación.", {
                    status: 409,
                    codigo: "BD_BLOQUEADA",
                    detalles: detalles.length ? detalles : null,
                });
                throw bloqueado;
            }
            if (error?.code === "ENOENT") {
                const desaparecido = new LimpiezaError("El elemento de limpieza ya no existe.", {
                    status: 404,
                    codigo: "ID_NO_EXISTENTE",
                    detalles: detalles.length ? detalles : null,
                });
                throw desaparecido;
            }
            const fallo = new LimpiezaError(`No se pudo limpiar ${item.nombre}: ${error.message}`, {
                status: 500,
                codigo: "ERROR_LIMPIEZA",
                detalles: detalles.length ? detalles : null,
            });
            throw fallo;
        }
    }

    return {
        ok: true,
        eliminados: detalles.reduce((total, detalle) => total + detalle.eliminados, 0),
        bytes,
        detalles,
    };
}

module.exports = {
    LimpiezaError,
    esErrorDeBloqueo,
    crearDesafioRecurso,
    validarDesafioRecurso,
    inventariar,
    limpiar,
};

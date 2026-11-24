/**
 * Jaula de rutas del sistema de agentes.
 *
 * Toda ruta que llega de un modelo es RELATIVA al workspace. Este módulo
 * la valida y la resuelve contra la raíz real del workspace. Si la ruta
 * resultante sale de la raíz (por "..", absoluta, symlink, junction,
 * UNC, ADS, nombre reservado de Windows, etc.) se rechaza.
 *
 * Es la pieza más crítica de seguridad: no aceptar atajos.
 */
const fs = require("node:fs");
const path = require("node:path");

const RESERVADOS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const CARACTERES_CONTROL = /[\x00-\x1f]/;
const ADS = /:[^\\/]+$/;

// Carpetas del sistema que nunca pueden ser workspace de un agente.
// Se rechazan como prefijo (startsWith): el workspace no puede estar dentro.
// Se rechazan como igualdad exacta (se marcan con _exacto: true): solo la
// carpeta misma está prohibida, no sus subcarpetas (p. ej. el perfil de
// usuario: C:\Users\<usuario> no puede ser workspace, pero
// C:\Users\<usuario>\Documents\Vexi\Espacio sí puede).
const CARPETAS_PROHIBIDAS = [
    { p: path.parse(process.env.SystemRoot || "C:\\Windows").root || "C:\\", exacto: false },
    { p: process.env.SystemRoot ? path.resolve(process.env.SystemRoot) : "C:\\Windows", exacto: false },
    { p: process.env.WINDIR ? path.resolve(process.env.WINDIR) : "C:\\Windows", exacto: false },
    { p: path.resolve(process.env.PROGRAMFILES || "C:\\Program Files"), exacto: false },
    { p: path.resolve(process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)"), exacto: false },
    { p: path.resolve(process.env.PROGRAMDATA || "C:\\ProgramData"), exacto: false },
    { p: process.env.USERPROFILE ? path.resolve(process.env.USERPROFILE) : "C:\\Users\\Default", exacto: true },
];

function _terminadoEnPuntosEspacios(s) {
    return /\s|\.$/.test(s.slice(-1)) || /\.\s*$/.test(s);
}

function _error(msg) {
    const e = new Error(msg);
    e.code = "JAULA";
    return e;
}

/**
 * Valida que una ruta absoluta sea una raíz de workspace válida para un
 * agente. Rechaza:
 *   - rutas vacías o relativas,
 *   - rutas UNC,
 *   - la raíz de unidad (C:\ , D:\) ,
 *   - la carpeta de datos de Vexi (data\) y sus subcarpetas,
 *   - la raíz del programa Vexi (la carpeta que contiene rutas.js),
 *   - carpetas del sistema (Windows, Program Files, ProgramData, perfil de usuario),
 *   - nombres reservados, 8.3, flujos ADS, terminales con puntos/espacios,
 *   - symlinks o junctions en la raíz.
 *
 * Devuelve la ruta absoluta normalizada y verificada.
 */
function validarWorkspace(raiz, { dataDir = null, vexiRoot = null } = {}) {
    if (!raiz || typeof raiz !== "string" || !raiz.trim()) {
        throw _error("El workspace debe ser una ruta absoluta válida.");
    }

    const abs = path.resolve(raiz);

    // Debe ser absoluta.
    if (!path.isAbsolute(abs)) {
        throw _error("El workspace debe ser una ruta absoluta.");
    }

    // No rutas UNC.
    if (/^\\\\/.test(abs)) {
        throw _error("No se permiten rutas UNC como workspace.");
    }

    // No letra de unidad pelada (C:\).
    const info = path.parse(abs);
    if (info.dir === abs && info.name === "" && info.ext === "") {
        throw _error("La raíz de una unidad no es un workspace válido.");
    }

    // No carpetas del sistema ni perfil de usuario.
    const lower = abs.toLowerCase();
    for (const entrada of CARPETAS_PROHIBIDAS) {
        const p = path.resolve(entrada.p);
        const pl = p.toLowerCase();
        if (entrada.exacto) {
            if (lower === pl) {
                throw _error(`No se puede usar una carpeta del sistema como workspace: ${p}`);
            }
        } else {
            if (lower === pl || lower.startsWith(pl + path.sep)) {
                throw _error(`No se puede usar una carpeta del sistema como workspace: ${p}`);
            }
        }
    }

    // No la raíz del programa Vexi ni su carpeta de datos.
    const raizVexi = vexiRoot ? path.resolve(vexiRoot) : path.resolve(process.env.VEXI_HOME || __dirname);
    const raizVexiL = raizVexi.toLowerCase();
    if (lower === raizVexiL || lower.startsWith(raizVexiL + path.sep)) {
        throw _error("El workspace no puede ser la carpeta del programa Vexi.");
    }

    if (dataDir) {
        const d = path.resolve(dataDir);
        const dl = d.toLowerCase();
        if (lower === dl || lower.startsWith(dl + path.sep)) {
            throw _error("El workspace no puede estar dentro de la carpeta de datos de Vexi (data\\).");
        }
    }

    // Nombre de la carpeta: no reservado, no 8.3, no ADS, no termina en punto/espacio.
    const nombre = info.name || info.base;
    if (RESERVADOS.test(nombre)) {
        throw _error(`Nombre reservado de Windows: ${nombre}`);
    }
    if (/~\d/.test(nombre)) {
        throw _error(`Nombre corto 8.3 no permitido: ${nombre}`);
    }
    if (ADS.test(nombre)) {
        throw _error(`Flujo alterno de datos no permitido: ${nombre}`);
    }
    if (_terminadoEnPuntosEspacios(nombre)) {
        throw _error("El nombre del workspace no puede terminar en punto o espacio.");
    }

    // La carpeta debe existir y no ser un symlink/junction en la raíz.
    let stats;
    try {
        stats = fs.lstatSync(abs);
    } catch {
        throw _error("La carpeta del workspace no existe.");
    }
    if (!stats.isDirectory()) {
        throw _error("El workspace debe ser una carpeta.");
    }
    if (stats.isSymbolicLink()) {
        throw _error("El workspace no puede ser un symlink.");
    }

    // Si existe, validar con realpath para detectar junctions encubiertas.
    const real = raizReal(abs);
    const realL = real.toLowerCase();
    for (const entrada of CARPETAS_PROHIBIDAS) {
        const p = path.resolve(entrada.p);
        const pl = p.toLowerCase();
        if (entrada.exacto) {
            if (realL === pl) {
                throw _error("El workspace resuelve a una carpeta del sistema.");
            }
        } else {
            if (realL === pl || realL.startsWith(pl + path.sep)) {
                throw _error("El workspace resuelve a una carpeta del sistema.");
            }
        }
    }
    if (dataDir) {
        const d = path.resolve(dataDir);
        const dl = d.toLowerCase();
        if (realL === dl || realL.startsWith(dl + path.sep)) {
            throw _error("El workspace resuelve a la carpeta de datos de Vexi (data\\).");
        }
    }
    const raizVexiReal = raizReal(raizVexi).toLowerCase();
    if (realL === raizVexiReal || realL.startsWith(raizVexiReal + path.sep)) {
        throw _error("El workspace resuelve a la carpeta del programa Vexi.");
    }

    return abs;
}

function validarRelativa(ruta) {
    if (typeof ruta !== "string" || !ruta.trim()) {
        throw _error("La ruta debe ser un texto no vacío.");
    }
    if (ruta.includes("\0") || CARACTERES_CONTROL.test(ruta)) {
        throw _error("La ruta contiene caracteres de control.");
    }

    const normalizada = ruta.replace(/\//g, "\\");
    if (normalizada.startsWith("\\\\")) {
        throw _error("No se permiten rutas UNC.");
    }
    if (/^[a-zA-Z]:/.test(normalizada)) {
        throw _error("No se permiten rutas absolutas con letra de unidad.");
    }
    if (path.isAbsolute(ruta)) {
        throw _error("No se permiten rutas absolutas.");
    }

    const segmentos = normalizada.split("\\").filter(Boolean);
    for (const segmento of segmentos) {
        if (segmento === ".") continue;
        if (segmento === "..") {
            throw _error("No se permite navegar con '..'.");
        }
        if (RESERVADOS.test(segmento)) {
            throw _error(`Nombre reservado de Windows: ${segmento}`);
        }
        // Nombres cortos 8.3 (PROGRA~1)
        if (/~\d+$/.test(segmento)) {
            throw _error(`No se permiten nombres cortos 8.3: ${segmento}`);
        }
        // Flujos alternos de datos (archivo.txt:stream)
        if (ADS.test(segmento)) {
            throw _error(`No se permiten flujos alternos de datos: ${segmento}`);
        }
    }

    return normalizada;
}

function _realpathExistente(absoluta) {
    // Resuelve symlinks/junctions del tramo que exista. Si el archivo
    // todavía no existe (crear_archivo), resuelve el padre.
    let actual = path.resolve(absoluta);
    const resto = [];
    for (;;) {
        try {
            const real = fs.realpathSync.native
                ? fs.realpathSync.native(actual)
                : fs.realpathSync(actual);
            return resto.length ? path.join(real, ...resto.reverse()) : real;
        } catch {
            const padre = path.dirname(actual);
            if (padre === actual) return path.resolve(absoluta);
            resto.push(path.basename(actual));
            actual = padre;
        }
    }
}

function raizReal(raiz) {
    try {
        return fs.realpathSync.native ? fs.realpathSync.native(raiz) : fs.realpathSync(raiz);
    } catch {
        return path.resolve(raiz);
    }
}

/**
 * Rechaza rutas que atraviesan un symlink/junction que sale del workspace.
 * `_dentroDe` no detecta un link colgante en un directorio intermedio:
 * resuelve el padre existente y vuelve a unir el resto, con lo que una
 * escritura posterior seguiría el link hacia fuera de la jaula.
 */
function _rechazarSymlinksSalientes(raiz, absoluta) {
    const root = raizReal(raiz);
    let actual = path.resolve(raiz);
    const relativa = path.relative(raiz, path.resolve(absoluta));
    for (const segmento of relativa.split(path.sep).filter(Boolean)) {
        actual = path.join(actual, segmento);
        let st;
        try { st = fs.lstatSync(actual); } catch { continue; }
        if (!st.isSymbolicLink()) continue;
        let destino;
        try {
            destino = fs.realpathSync.native
                ? fs.realpathSync.native(actual) : fs.realpathSync(actual);
        } catch {
            throw _error("La ruta atraviesa un enlace roto.");
        }
        if (!_dentroDe(root, destino)) {
            throw _error("La ruta atraviesa un enlace que sale del workspace.");
        }
    }
}

function _dentroDe(raiz, absoluta) {
    const root = raizReal(raiz);
    const real = _realpathExistente(absoluta);
    const prefijo = root.endsWith(path.sep) ? root : root + path.sep;
    const a = process.platform === "win32" ? real.toLowerCase() : real;
    const b = process.platform === "win32" ? prefijo.toLowerCase() : prefijo;
    const rootCmp = process.platform === "win32" ? root.toLowerCase() : root;
    return a === rootCmp || a.startsWith(b);
}

/**
 * Resuelve una ruta relativa contra el workspace y devuelve la ruta
 * absoluta real. Lanza un error con code="JAULA" si no es segura.
 */
function resolver(raiz, ruta) {
    if (!raiz) throw _error("El workspace no tiene raíz.");
    const relativa = validarRelativa(ruta);
    const absoluta = path.resolve(raiz, relativa);
    if (!_dentroDe(raiz, absoluta)) {
        throw _error("La ruta sale del workspace.");
    }
    _rechazarSymlinksSalientes(raiz, absoluta);
    return _realpathExistente(absoluta);
}

/**
 * Comprueba si una ruta absoluta está dentro de la raíz, sin lanzar.
 */
function estaDentro(raiz, absoluta) {
    try {
        return _dentroDe(raiz, path.resolve(absoluta));
    } catch {
        return false;
    }
}

/**
 * Comprueba si una ruta absoluta es un symlink real (no sigue el link).
 */
function esSymlink(absoluta) {
    try {
        return fs.lstatSync(absoluta).isSymbolicLink();
    } catch {
        return false;
    }
}

/**
 * Comprueba que una ruta no esté dentro de los datos privados de Vexi.
 */
function esRutaDatos(dataDir, absoluta) {
    return estaDentro(dataDir, absoluta);
}

module.exports = {
    validarRelativa,
    validarWorkspace,
    resolver,
    estaDentro,
    esRutaDatos,
    esSymlink,
    raizReal,
    _dentroDe,
};

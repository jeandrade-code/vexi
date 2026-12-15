"use strict";
/**
 * RUTAS CENTRALES DE VEXI (Node.js)  —  <raíz>\rutas.js
 *
 * Es la ÚNICA fuente de verdad de dónde vive cada cosa. Ningún otro archivo
 * debería armar rutas con "..", ni escribir una letra de unidad a mano.
 *
 * Si cambias algo aquí, cambialo también en rutas.py.
 *
 * Variables de entorno opcionales (para el instalador / otra ubicación):
 *   VEXI_HOME      -> raíz del programa (por defecto, la carpeta de este archivo)
 *   VEXI_DATA_DIR  -> carpeta de datos del usuario (por defecto <raíz>\data)
 *   VEXI_HOST      -> host de las URLs locales (por defecto 127.0.0.1)
 *   VEXI_*_PATH    -> binarios externos; se ignoran si el archivo no existe
 */
const path = require("node:path");
const fs = require("node:fs");

// Un VEXI_HOME heredado de otra ubicación NO puede ganarle a la carpeta
// donde realmente vive este archivo (la que se movió/COPIÓ). Si no contiene
// rutas.js, se ignora junto con su VEXI_DATA_DIR para no abrir la BD vieja.
const home = process.env.VEXI_HOME;
const homeInvalido = Boolean(home && !fs.existsSync(path.join(home, "rutas.js")));
const ROOT = (!home || homeInvalido) ? __dirname : path.resolve(home);
const DATA_DIR = homeInvalido
    ? path.join(ROOT, "data")
    : path.resolve(process.env.VEXI_DATA_DIR || path.join(ROOT, "data"));

// Los procesos hijos (node, python, y los comandos de la tabla `acciones`) heredan estas.
process.env.VEXI_HOME = ROOT;
process.env.VEXI_DATA_DIR = DATA_DIR;

// ────────────────────────────────────────────────────────────
// SELECCIÓN DEL ARCHIVO DE BASE DE DATOS
// ────────────────────────────────────────────────────────────
// Transición Jarvis → Vexi. Reglas, en orden:
//   1. Si existe `vexi.db`            → usar `vexi.db`.
//   2. Si NO existe `vexi.db` pero
//      SÍ existe `jarvis.db`          → usar `jarvis.db` (instalación
//                                        vieja, pendiente de migrar).
//   3. Si NINGUNO existe              → usar `vexi.db` (instalación
//                                        nueva; `db.js` lo crea con
//                                        schema.sql + seed.js).
//
// El bug anterior era: `existsSync(vexi.db) ? "vexi.db" : "jarvis.db"`,
// que en instalación nueva caía a `jarvis.db`. Este bloque corrige eso.
const _dbVexiPath = path.join(DATA_DIR, "vexi.db");
const _dbJarvisPath = path.join(DATA_DIR, "jarvis.db");

let _dbFileName;
if (fs.existsSync(_dbVexiPath)) {
    _dbFileName = "vexi.db";
} else if (fs.existsSync(_dbJarvisPath)) {
    _dbFileName = "jarvis.db";
    console.log(
        `[rutas] ADVERTENCIA: encontré ${_dbJarvisPath} pero no ${_dbVexiPath}.\n` +
        `[rutas] Se usará jarvis.db (instalación vieja sin migrar).\n` +
        `[rutas] Para migrar: cerrá todo y renombrá el archivo a vexi.db ` +
        `(junto con -wal y -shm).`
    );
} else {
    _dbFileName = "vexi.db";
    // Instalación nueva: no existe ninguno. El panel mostrará el wizard
    // y `db.js` creará `vexi.db` con schema.sql + seed.js.
}

const rutas = {
    ROOT,
    DATA_DIR,

    // Código
    DB_DIR: path.join(ROOT, "database"),
    PLUGINS_DIR: path.join(ROOT, "plugins"),
    ENGINE_DIR: path.join(ROOT, "apps", "engine"),
    VOICE_APP_DIR: path.join(ROOT, "apps", "voice"),
    CHAT_DIR: path.join(ROOT, "apps", "chat"),
    BRAIN_DIR: path.join(ROOT, "private", "brain"),
    ADMIN_DIR: path.join(ROOT, "private", "admin"),
    AGENTS_DIR: path.join(ROOT, "private", "agents"),

    // Datos del usuario (nunca van al repositorio)
    DB_PATH: path.join(DATA_DIR, _dbFileName),
    VOICES_DIR: path.join(DATA_DIR, "voice"),
    ARCHIVOS_DIR: path.join(DATA_DIR, "archives"),
    TAREAS_DIR: path.join(DATA_DIR, "tareas"),
    TAREAS_ADJUNTOS_DIR: path.join(DATA_DIR, "tareas", "adjuntos"),
    LOGS_DIR: path.join(DATA_DIR, "logs"),
    RESPALDOS_DIR: path.join(DATA_DIR, "respaldos"),
    OLLAMA_DIR: path.join(DATA_DIR, "ollama"),
    // Ollama espera que OLLAMA_MODELS apunte al directorio que contiene
    // blobs\ y manifests\, no a su padre.
    OLLAMA_MODELS_DIR: path.join(DATA_DIR, "ollama", "models"),
    AGENTS_DATA_DIR: path.join(DATA_DIR, "agentes"),
    AGENTS_RESPALDOS_DIR: path.join(DATA_DIR, "agentes", "respaldos"),
    AGENTS_INDICE_DIR: path.join(DATA_DIR, "agentes", "indice"),

    // Recursos versionables
    RESOURCES_DIR: path.join(ROOT, "resources"),
    VOICE_RESOURCES_DIR: path.join(ROOT, "resources", "voice"),
    WAKEWORDS_RESOURCES_DIR: path.join(ROOT, "resources", "wakewords"),
};

// Las carpetas de datos se crean solas si faltan.
for (const dir of [
    rutas.DATA_DIR,
    rutas.VOICES_DIR,
    rutas.ARCHIVOS_DIR,
    rutas.TAREAS_DIR,
    rutas.TAREAS_ADJUNTOS_DIR,
    rutas.LOGS_DIR,
    rutas.RESPALDOS_DIR,
    rutas.OLLAMA_DIR,
    rutas.OLLAMA_MODELS_DIR,
    rutas.AGENTS_DATA_DIR,
    path.join(rutas.AGENTS_DATA_DIR, "logs"),
    rutas.AGENTS_RESPALDOS_DIR,
    rutas.AGENTS_INDICE_DIR,
]) {
    try {
        fs.mkdirSync(dir, { recursive: true });
    } catch {
        /* si falla, el módulo que la use lo dirá */
    }
}

/**
 * Convierte una ruta guardada en la BD (o en la configuración) a una ruta absoluta.
 *   - Acepta los tokens %VEXI_HOME% y %VEXI_DATA_DIR%.
 *   - Una ruta relativa se interpreta desde la raíz del programa.
 *   - Una ruta absoluta se respeta tal cual.
 *   - Si la ruta es null/undefined, devuelve null/undefined tal cual.
 */
function resolverRuta(valor) {
    if (!valor) return valor;
    const perfil = process.env.USERPROFILE || process.env.HOME || "";
    const v = String(valor)
        .replace(/%VEXI_HOME%/gi, ROOT)
        .replace(/%VEXI_DATA_DIR%/gi, DATA_DIR)
        .replace(/%USERPROFILE%/gi, perfil)
        .replace(/%HOME%/gi, perfil);
    return path.isAbsolute(v) ? path.normalize(v) : path.resolve(ROOT, v);
}

/**
 * Como resolverRuta, pero además reubica rutas absolutas escritas por
 * versiones anteriores o por otra PC. Sólo interviene si la ruta original
 * NO existe: los datos del usuario nunca se reescriben ni se pierden.
 */
function resolverRutaPortable(valor, fallback) {
    const textoOriginal = String(valor || "");
    const resuelto = resolverRuta(valor);
    if (!resuelto) return resuelto;
    if (fs.existsSync(resuelto)) return resuelto;

    const perfil = process.env.USERPROFILE || process.env.HOME || "";

    // C:\Users\<otro>\... -> perfil actual de quien ejecuta Vexi.
    const migrateUsuario = /^([A-Za-z]:[\\/])Users[\\/]([^\\/]+)([\\/].*)$/i.exec(textoOriginal);
    if (perfil && migrateUsuario) {
        const candidato = path.join(perfil, migrateUsuario[3].replace(/^[\\/]+/, ""));
        if (fs.existsSync(candidato)) return candidato;
    }

    // <raíz anterior>\<carpeta>\... -> raíz actual (mismo nombre de carpeta).
    // El sufijo se decide por el nombre de la carpeta raíz guardada, no por
    // la actual: soporta mover VEXI_HOME a una carpeta con otro nombre.
    const partes = textoOriginal.split(/[\\/]+/).filter(Boolean);
    const marca = /^[A-Za-z]:$/.test(partes[0]) ? partes[1] : partes[0];
    if (marca) {
        const indice = partes.findIndex((p, i) => i > 0 && p.toLowerCase() === marca.toLowerCase());
        if (indice >= 0) {
            const candidato = path.join(ROOT, ...partes.slice(indice + 1));
            if (fs.existsSync(candidato)) return candidato;
        }
    }

    // No hay equivalente: NO inventar una ruta. Los workspaces pueden pasar
    // una raíz navegable como fallback; las tareas conservan su valor.
    return fallback || resuelto;
}

/**
 * Inversa de resolverRuta: cómo guardar una ruta en la BD para que siga
 * valiendo aunque el programa o los datos cambien de lugar.
 */
function rutaParaGuardar(absoluta) {
    const abs = path.resolve(absoluta);
    const dentro = (base) => {
        const rel = path.relative(base, abs);
        return rel && !rel.startsWith("..") && !path.isAbsolute(rel)
            ? rel.split(path.sep).join("/")
            : null;
    };
    const enDatos = dentro(DATA_DIR);
    if (enDatos) return `%VEXI_DATA_DIR%/${enDatos}`;
    const enRaiz = dentro(ROOT);
    if (enRaiz) return enRaiz;
    return abs;
}

/**
 * URL local construida desde el host/puerto configurados. Ningún módulo
 * debería escribir "http://127.0.0.1:<puerto>" a mano.
 */
function urlLocal(puerto, ruta) {
  const host = process.env.VEXI_HOST || "127.0.0.1";
  const p = String(puerto == null ? "" : puerto).replace(/^\/+/, "");
  const sufijo = ruta ? "/" + String(ruta).replace(/^\/+/, "") : "";
  return `http://${host}:${p}${sufijo}`;
}

/**
 * Resuelve un ejecutable externo desde el entorno (el instalador lo fija)
 * antes de caer al nombre por PATH. Así mover la carpeta no depende de que
 * node/python estén en el PATH de la sesión.
 */
function binario(nombre) {
  const claves = {
    node: ["VEXI_NODE_PATH"],
    python: ["VEXI_PYTHON_PATH", "PYTHON_PATH"],
    piper: ["VEXI_PIPER_PATH", "PIPER_PATH"],
    ollama: ["VEXI_OLLAMA_PATH"],
  }[nombre] || [];
  for (const clave of claves) {
    const valor = process.env[clave];
    // Un VEXI_*_PATH persistido en otro equipo puede quedar huérfano al
    // mover la carpeta. Sólo se usa si el archivo sigue existiendo.
    if (valor && fs.existsSync(valor)) return valor;
  }
  return nombre;
}

rutas.urlLocal = urlLocal;
rutas.binario = binario;
rutas.nodeBin = () => binario("node");
rutas.pythonBin = () => binario("python");

// Los modelos viven dentro de la carpeta que se mueve. Respetar un override
// explícito y también una instalación previa que ya tenga modelos en el
// perfil, para no dejar a Ollama "sin modelos" al arrancar un daemon nuevo.
if (!process.env.OLLAMA_MODELS) {
    const hogar = process.env.USERPROFILE || process.env.HOME || "";
    const anterior = hogar ? path.join(hogar, ".ollama", "models") : "";
    const anteriorTiene = anterior && fs.existsSync(path.join(anterior, "manifests"));
    const portableTiene = fs.existsSync(path.join(rutas.OLLAMA_MODELS_DIR, "manifests"));
    if (!anteriorTiene || portableTiene) {
        process.env.OLLAMA_MODELS = rutas.OLLAMA_MODELS_DIR;
    }
}

rutas.resolverRuta = resolverRuta;
rutas.resolverRutaPortable = resolverRutaPortable;
rutas.rutaParaGuardar = rutaParaGuardar;

module.exports = rutas;
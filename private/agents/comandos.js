/**
 * Ejecución de comandos con lista blanca.
 *
 * Reglas (endurecidas tras la auditoría):
 *  - Nunca se ejecuta texto libre en una shell.
 *  - Se usa spawn con shell:false, ejecutable + array de argumentos.
 *  - El MODELO solo puede pasar el NOMBRE del ejecutable, sin rutas.
 *    La ruta real se resuelve desde configuración (AGENTES_BIN_*).
 *  - Tokens prohibidos siempre: --output, --exec, -c, --force, -f,
 *    --amend, --no-verify, --no-index, etc. (independiente del patrón).
 *  - cwd fijo al workspace/worktree; timeout y límite de salida.
 *  - El entorno se filtra: no se heredan claves de Vexi.
 */
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const i18nServicio = require(path.join(__dirname, "..", "..", "database", "i18n-servicio"));

const ENV_PERMITIDO = [
    "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC",
    "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA",
    "LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA",
    "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "OS",
];

function _entornoLimpio() {
    const env = {};
    for (const clave of ENV_PERMITIDO) {
        if (process.env[clave] != null) env[clave] = process.env[clave];
    }
    env.VEXI_AGENT = "1";
    return env;
}

// Tokens que un comando de la lista blanca NUNCA puede llevar, sea
// cual sea el patrón que lo autorizó. Cubre escrituras fuera del
// workspace (--output), ejecución de hooks (--no-verify), fuerza
// (--force, -f), borrados (-d, -D), configuración inyectada (-c,
// --git-dir, --work-tree) y túneles de ejecución (--exec, --upload-pack).
const TOKENS_PROHIBIDOS = new Set([
    "--output", "-o", "--output-dir", "--output-directory",
    "--no-index", "--amend", "--no-verify", "--force", "-f",
    "-d", "-D", "--prune", "--exec", "--upload-pack", "--receive-pack",
    "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix",
    "--exec-path", "--config-env", "--stdin", "-x", "--init", "--set-upstream",
    "--recurse-submodules", "--remote", "--mirror", "--bare", "--hard", "--soft",
    "--mixed", "--keep", "--merge", "--rebase", "--autostash",
]);

function _tokenProhibido(arg) {
    const a = String(arg || "").toLowerCase();
    if (TOKENS_PROHIBIDOS.has(a)) return true;
    // Bandera con valor: --output=ruta, --upload-pack=cmd, etc.
    const m = a.match(/^(--[a-z][a-z0-9-]*)=/);
    if (m && TOKENS_PROHIBIDOS.has(m[1])) return true;
    return false;
}

function _coincidePatron(args, patron) {
    if (!patron || patron === "*") return true;
    const texto = args.join(" ");
    if (patron.startsWith("/") && patron.endsWith("/")) {
        try {
            return new RegExp(patron.slice(1, -1)).test(texto);
        } catch {
            return false;
        }
    }
    // Patrón simple tipo "artisan *" o "install"
    const esc = patron
        .split("*")
        .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*");
    return new RegExp(`^${esc}$`, "i").test(texto);
}

/**
 * Comprueba si un comando está permitido para un agente.
 * `permitidos` es una lista de filas {ejecutable, patron_args, nivel}.
 * Además del patrón, ningún argumento puede ser un token prohibido.
 */
function estaPermitido(permitidos, ejecutable, args) {
    return obtenerPermiso(permitidos, ejecutable, args) !== null;
}

/**
 * Devuelve la fila de permiso que autoriza el comando, o null.
 * El ejecutable del modelo debe ser SOLO el nombre (sin rutas ni
 * separadores): la ruta real se resuelve aparte con resolverEjecutable.
 */
function obtenerPermiso(permitidos, ejecutable, args) {
    const nombre = String(ejecutable || "");
    if (!nombre || /[\\/:]/.test(nombre) || nombre.includes("..")) return null;
    const base = nombre.toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
    const lista = args || [];
    if (lista.some((a) => _tokenProhibido(a))) return null;
    return (permitidos || []).find((p) => {
        const pBase = String(p.ejecutable || "").toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
        return pBase === base && _coincidePatron(lista, p.patron_args);
    }) || null;
}

/**
 * Resuelve el ejecutable a una ruta segura.
 *
 * 1. Lee configuración AGENTES_BIN_<NOMBRE> (valor admin-controlled).
 *    Si trae separadores, debe existir como archivo (ruta absoluta).
 * 2. Si es un nombre pelado, en Windows busca nombre.exe/.cmd/.bat en
 *    los directorios del PATH del servicio (el modelo no controla el
 *    PATH). En otros sistemas se usa el nombre tal cual.
 * 3. Si no se encuentra, se rechaza el comando.
 */
function resolverEjecutable(db, nombre) {
    const base = String(nombre || "").trim();
    if (!base || /[\\/:]/.test(base) || base.includes("..")) {
        return { ok: false, error: i18nServicio.t("backend.err.ejecutable_rutas") };
    }
    let cfg = base;
    try {
        const config = require("./config");
        const fila = config.texto(db, `AGENTES_BIN_${base.toUpperCase()}`, null);
        if (fila && String(fila).trim()) cfg = String(fila).trim();
    } catch { /* sin config: seguir con el nombre */ }

    // Valor de configuración con ruta: tiene que ser un archivo existente.
    if (/[\\/:]/.test(cfg)) {
        if (!fs.existsSync(cfg)) {
            return { ok: false, error: i18nServicio.t("backend.err.ejecutable_faltante_cfg", { cfg }) };
        }
        return { ok: true, ruta: cfg };
    }

    // Nombre pelado: en Windows los comandos npm/composer son .cmd/.bat
    // y spawn sin shell no los encuentra por nombre.
    if (process.platform === "win32" && !/\.(exe|cmd|bat)$/i.test(cfg)) {
        const dirs = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
        const extensiones = String(process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD")
            .split(";").map((e) => e.toLowerCase()).filter(Boolean);
        for (const dir of dirs) {
            for (const ext of extensiones) {
                const candidato = path.join(dir, cfg + ext);
                try {
                    if (fs.existsSync(candidato) && fs.statSync(candidato).isFile()) {
                        return { ok: true, ruta: candidato };
                    }
                } catch { /* siguiente */ }
            }
        }
        return { ok: false, error: i18nServicio.t("backend.err.ejecutable_no_path", { base, variable: `AGENTES_BIN_${base.toUpperCase()}` }) };
    }

    return { ok: true, ruta: cfg };
}

/**
 * Ejecuta un comando permitido.
 * Devuelve { ok, codigo, stdout, stderr, duracion_ms }.
 */
function ejecutar({ db, ejecutable, args, cwd, timeoutMs = 60000, maxSalida = 20000 }) {
    return new Promise((resolve) => {
        if (!ejecutable || typeof ejecutable !== "string") {
            return resolve({ ok: false, error: i18nServicio.t("backend.err.sin_ejecutable") });
        }
        if (!Array.isArray(args)) {
            return resolve({ ok: false, error: i18nServicio.t("backend.err.args_array") });
        }
        if (args.some((a) => _tokenProhibido(a))) {
            return resolve({ ok: false, error: i18nServicio.t("backend.err.argumento_prohibido") });
        }
        if (!cwd || !fs.existsSync(cwd)) {
            return resolve({ ok: false, error: i18nServicio.t("backend.err.cwd_faltante") });
        }

        const resolucion = resolverEjecutable(db, ejecutable);
        if (!resolucion.ok) {
            return resolve({ ok: false, error: resolucion.error });
        }

        const inicio = Date.now();
        let stdout = "";
        let stderr = "";
        let truncado = false;

        let proceso;
        try {
            proceso = spawn(resolucion.ruta, args, {
                cwd,
                shell: false,
                windowsHide: true,
                env: _entornoLimpio(),
            });
        } catch (e) {
            return resolve({ ok: false, error: e.message });
        }

        const timer = setTimeout(() => {
            try { proceso.kill("SIGKILL"); } catch {}
            truncado = true;
        }, timeoutMs);

        proceso.stdout?.on("data", (d) => {
            if (stdout.length < maxSalida) stdout += d.toString();
            else truncado = true;
        });
        proceso.stderr?.on("data", (d) => {
            if (stderr.length < maxSalida) stderr += d.toString();
            else truncado = true;
        });

        proceso.on("error", (e) => {
            clearTimeout(timer);
            resolve({ ok: false, error: e.message, duracion_ms: Date.now() - inicio });
        });

        proceso.on("close", (codigo) => {
            clearTimeout(timer);
            resolve({
                ok: codigo === 0,
                codigo,
                stdout: stdout.slice(0, maxSalida),
                stderr: stderr.slice(0, maxSalida),
                truncado,
                duracion_ms: Date.now() - inicio,
            });
        });
    });
}

/**
 * Lista blanca por defecto (global), versión 2.
 *
 * Endurecida tras la auditoría:
 *  - Solo patrones concretos por subcomando (nada de "diff*" pelado).
 *  - Todo lo que EJECUTA código escrito por el agente (node --test,
 *    npm run, artisan test/route:list, composer) pasa a nivel 3:
 *    siempre pide aprobación humana.
 */
const COMANDOS_VERSION = 2;
const PERMITIDOS_POR_DEFECTO = [
    // Git de solo lectura (los flags peligrosos ya los bloquea el
    // filtro de tokens prohibidos por encima del patrón).
    { ejecutable: "git", patron_args: "status", nivel: 2 },
    { ejecutable: "git", patron_args: "status -b", nivel: 2 },
    { ejecutable: "git", patron_args: "status --porcelain*", nivel: 2 },
    { ejecutable: "git", patron_args: "status --short", nivel: 2 },
    { ejecutable: "git", patron_args: "diff", nivel: 2 },
    { ejecutable: "git", patron_args: "diff --stat*", nivel: 2 },
    { ejecutable: "git", patron_args: "diff --cached*", nivel: 2 },
    { ejecutable: "git", patron_args: "diff HEAD*", nivel: 2 },
    { ejecutable: "git", patron_args: "log --oneline*", nivel: 2 },
    { ejecutable: "git", patron_args: "log -*", nivel: 2 },
    { ejecutable: "git", patron_args: "show", nivel: 2 },
    { ejecutable: "git", patron_args: "show HEAD*", nivel: 2 },
    { ejecutable: "git", patron_args: "branch", nivel: 2 },
    { ejecutable: "git", patron_args: "branch --list*", nivel: 2 },
    { ejecutable: "git", patron_args: "branch -a", nivel: 2 },
    // Git que escribe: solo dentro de la rama de la tarea.
    { ejecutable: "git", patron_args: "add -A", nivel: 2 },
    { ejecutable: "git", patron_args: "add *", nivel: 2 },
    { ejecutable: "git", patron_args: "commit -m *", nivel: 2 },
    // Verificación de sintaxis (no ejecuta el archivo).
    { ejecutable: "node", patron_args: "--check *", nivel: 2 },
    // Ejecución de código escrito por el propio agente: SIEMPRE nivel 3.
    { ejecutable: "node", patron_args: "--test*", nivel: 3 },
    { ejecutable: "npm", patron_args: "test*", nivel: 3 },
    { ejecutable: "npm", patron_args: "run *", nivel: 3 },
    { ejecutable: "php", patron_args: "artisan test*", nivel: 3 },
    { ejecutable: "php", patron_args: "artisan route:list*", nivel: 3 },
    { ejecutable: "php", patron_args: "artisan migrate*", nivel: 3 },
    { ejecutable: "composer", patron_args: "install*", nivel: 3 },
    { ejecutable: "composer", patron_args: "require*", nivel: 3 },
];

module.exports = {
    PERMITIDOS_POR_DEFECTO,
    COMANDOS_VERSION,
    estaPermitido,
    obtenerPermiso,
    resolverEjecutable,
    ejecutar,
    _coincidePatron,
    _tokenProhibido,
    _entornoLimpio,
};

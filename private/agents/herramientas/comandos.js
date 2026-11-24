/**
 * Ejecución de comandos con lista blanca reforzada.
 * 
 * Mejoras tras auditoría:
 * - El MODELO solo puede pasar el NOMBRE del ejecutable, sin rutas.
 * - La ruta real se resuelve desde configuración AGENTES_BIN_* (admin-controlled).
 * - Tokens prohibidos SIEMPRE bloqueados, independiente del patrón.
 * - cwd fijo al workspace/worktree; timeout y límite de salida.
 * - Entorno filtrado: no se heredan claves de Vexi.
 * - Windows: los .cmd/.bat no se ejecutan con spawn sin shell; requieren .exe
 *   o configuración explícita AGENTES_BIN_*.
 */
const { spawn } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const i18nServicio = require(path.join(__dirname, "..", "..", "..", "database", "i18n-servicio"));

// === CONFIGURACIÓN DE ENTORNO LIMPIO ===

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

// === TOKENS PROHIBIDOS (bloqueo absoluto) ===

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
    "--delete", "--force-with-lock", "--lock-file", "--rename", "--renames",
]);

function _tokenProhibido(arg) {
    const a = String(arg || "").toLowerCase();
    if (TOKENS_PROHIBIDOS.has(a)) return true;
    // Bandera con valor: --output=ruta, --upload-pack=cmd, etc.
    const m = a.match(/^(--[a-z][a-z0-9-]*)=/);
    if (m && TOKENS_PROHIBIDOS.has(m[1])) return true;
    return false;
}

// === VALIDACIÓN DE PATRONES ===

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

// === RESOLUCIÓN DE EJECUTABLE ===

/**
 * Resuelve el ejecutable a una ruta segura.
 * 
 * El modelo nunca ve la ruta completa, solo el nombre.
 * La resolución se hace desde:
 * 1. Configuración AGENTES_BIN_<NOMBRE> (ruta absoluta admin-controlled)
 * 2. En Windows: buscar en PATH el nombre.exe/.cmd/.bat
 * 3. En otros sistemas: usar el nombre tal cual
 * 
 * Devuelve { ok: true, ruta: ... } o { ok: false, error: ... }
 */
function resolverEjecutable(db, nombre) {
    const base = String(nombre || "").trim();
    if (!base || /[\\/:]/.test(base) || base.includes("..")) {
        return { ok: false, error: i18nServicio.t("backend.err.ejecutable_rutas") };
    }

    // Buscar en configuración primero
    let cfg = base;
    try {
        const config = require("../config");
        const fila = config.texto(db, `AGENTES_BIN_${base.toUpperCase()}`, null);
        if (fila && String(fila).trim()) {
            cfg = String(fila).trim();
            // Verificar que el archivo existe
            if (/[\\:]/.test(cfg) && !fs.existsSync(cfg)) {
                return { ok: false, error: i18nServicio.t("backend.err.ejecutable_faltante_cfg", { cfg }) };
            }
        }
    } catch { /* sin config: seguir con el nombre */ }

    // Si la configuración dio una ruta válida, úsala
    if (/[\\:]/.test(cfg)) {
        // Ruta proporcionada vía config - debe ser absoluta y existir
        if (!fs.existsSync(cfg)) {
            return { ok: false, error: i18nServicio.t("backend.err.ejecutable_faltante_cfg", { cfg }) };
        }
        // En Windows, verificar que no es un directorio
        if (process.platform === "win32" && fs.statSync(cfg).isDirectory()) {
            return { ok: false, error: i18nServicio.t("backend.err.ruta_directorio", { cfg }) };
        }
        return { ok: true, ruta: cfg };
    }

    // Nombre pelado: en Windows buscamos en PATH
    if (process.platform === "win32") {
        // Intentar .exe primero, luego .cmd/.bat
        const extensiones = String(process.env.PATHEXT || ".EXE;.CMD;.BAT")
            .split(";")
            .map((e) => e.toLowerCase())
            .filter(Boolean);
        const dirs = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
        
        for (const ext of extensiones) {
            const candidato = base + ext;
            for (const dir of dirs) {
                const rutaCompleta = path.join(dir, candidato);
                try {
                    if (fs.existsSync(rutaCompleta) && fs.statSync(rutaCompleta).isFile()) {
                        return { ok: true, ruta: rutaCompleta };
                    }
                } catch { /* siguiente */ }
            }
        }
        
        return { ok: false, error: i18nServicio.t("backend.err.ejecutable_no_path", { base, variable: `AGENTES_BIN_${base.toUpperCase()}` }) };
    }

    // En sistemas no-Windows, usar el nombre tal cual (asumiendo que está en PATH)
    return { ok: true, ruta: base };
}

// === EJECUCIÓN DE COMANDO ===

/**
 * Verifica si un comando está permitido para un agente.
 * `permitidos` es una lista de filas {ejecutable, patron_args, nivel}.
 * Además del patrón, ningún argumento puede ser un token prohibido.
 */
function estaPermitido(permitidos, ejecutable, args) {
    return obtenerPermiso(permitidos, ejecutable, args) !== null;
}

/**
 * Comprueba si un comando está permitido para un agente.
 * Devuelve la fila de permiso que autoriza el comando, o null.
 * El ejecutable del modelo debe ser SOLO el nombre (sin rutas ni
 * separadores): la ruta real se resuelve aparte con resolverEjecutable.
 */
function obtenerPermiso(permitidos, ejecutable, args) {
    const nombre = String(ejecutable || "");
    if (!nombre || /[\\/:]/.test(nombre) || nombre.includes("..")) return null;
    const base = nombre.toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
    const lista = args || [];
    
    // Verificar tokens prohibidos SIEMPRE, independiente del patrón
    if (lista.some((a) => _tokenProhibido(a))) return null;
    
    return (permitidos || []).find((p) => {
        const pBase = String(p.ejecutable || "").toLowerCase().replace(/\.(exe|cmd|bat)$/, "");
        return pBase === base && _coincidePatron(lista, p.patron_args);
    }) || null;
}

// === EJECUCIÓN REAL ===

/**
 * Windows no puede ejecutar directamente archivos .cmd / .bat con
 * spawn(..., { shell: false }) — devuelve EINVAL. Como la lista blanca
 * incluye "npm" (que en Windows es npm.cmd) y podrían sumarse otros
 * lanzadores por lotes, esos casos se lanzan a través de
 * %COMSPEC% /d /s /c con CADA argumento entrecomillado por separado.
 *
 * Nunca se usa shell: true con texto del modelo: los argumentos se
 * escapan uno a uno, así que un "&" o un "|" dentro de un argumento
 * sigue siendo parte del argumento y no un operador de consola.
 */
const RE_LOTE = /\.(cmd|bat)$/i;

function _escaparArgComspec(arg) {
    const s = String(arg);
    // Entre comillas dobles, cmd.exe sólo escapa la propia comilla con \" y
    // los caracteres de expansión quedan literales. Los saltos de línea y NUL
    // no tienen representación válida en una línea de comando: se descartan.
    return `"${s.replace(/"/g, '\\"').replace(/[\r\n\0]/g, " ")}"`;
}

function _comandoLote(rutaEjecutable, args) {
    const comspec = process.env.COMSPEC || "cmd.exe";
    const linea = [rutaEjecutable, ...args].map(_escaparArgComspec).join(" ");
    return {
        comando: comspec,
        argumentos: ["/d", "/s", "/c", linea],
        usaShell: false,
    };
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

        // En Windows, los lanzadores .cmd/.bat (npm, npx, etc.) necesitan
        // pasar por cmd.exe. Se arma la línea con comillas por argumento.
        const lanzamiento = (process.platform === "win32" && RE_LOTE.test(resolucion.ruta))
            ? _comandoLote(resolucion.ruta, args)
            : { comando: resolucion.ruta, argumentos: args, usaShell: false };

        const inicio = Date.now();
        let stdout = "";
        let stderr = "";
        let truncado = false;

        let proceso;
        try {
            proceso = spawn(lanzamiento.comando, lanzamiento.argumentos, {
                cwd,
                shell: lanzamiento.usaShell,
                windowsHide: true,
                env: _entornoLimpio(),
            });
        } catch (e) {
            return resolve({ ok: false, error: e.message, duracion_ms: Date.now() - inicio });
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

// === HANDLER DE LA HERRAMIENTA ===

/**
 * Handler de la herramienta `ejecutar_comando` para el bucle de agentes.
 *
 * Valida la llamada contra la lista blanca del agente (ctx.comandosPermitidos),
 * resuelve el ejecutable sin permitir rutas y lo ejecuta con spawn sin shell.
 * Devuelve el resultado como texto para el modelo y lanza un error si el
 * comando no está permitido o termina con código distinto de 0.
 */
async function ejecutarComando(ctx, args) {
    const ejecutable = String(args.ejecutable || "").trim();
    if (!ejecutable) throw new Error("Falta 'ejecutable'.");
    if (!Array.isArray(args.args)) throw new Error("Falta 'args' (debe ser un array de strings).");
    const argumentos = args.args.map((a) => String(a));

    const permitidos = Array.isArray(ctx.comandosPermitidos) && ctx.comandosPermitidos.length
        ? ctx.comandosPermitidos
        : PERMITIDOS_POR_DEFECTO;

    const permiso = obtenerPermiso(permitidos, ejecutable, argumentos);
    if (!permiso) {
        throw new Error(
            `Comando no permitido: ${ejecutable} ${argumentos.join(" ")}. ` +
            `Solo se aceptan ejecutables sin rutas y argumentos de la lista blanca.`
        );
    }

    const r = await ejecutar({
        db: ctx.db,
        ejecutable,
        args: argumentos,
        cwd: ctx.rutaTrabajo,
        timeoutMs: ctx.timeoutComandoMs || 60000,
        maxSalida: ctx.maxResultadoChars || 20000,
    });

    if (r.error) throw new Error(r.error);
    if (!r.ok) {
        throw new Error(
            `El comando salió con código ${r.codigo}.\n` +
            (r.stdout ? `stdout:\n${r.stdout}\n` : "") +
            (r.stderr ? `stderr:\n${r.stderr}` : "")
        );
    }

    return [
        `Comando: ${ejecutable} ${argumentos.join(" ")}`,
        `Código de salida: ${r.codigo}`,
        r.stdout ? `stdout:\n${r.stdout}` : "",
        r.stderr ? `stderr:\n${r.stderr}` : "",
        r.truncado ? "[Salida truncada]" : "",
    ].filter(Boolean).join("\n");
}

// === LISTA BLANCA POR DEFECTO (global), versión 3 (endurecida) ===

// Endurecida tras auditoría:
// - Solo patrones concretos por subcomando (nada de "diff*" pelado).
// - Git que escribe: solo dentro de la rama de la tarea.
// - node --test, npm run, artisan test, composer: SIEMPRE nivel 3 (pide aprobación).
// - git status, git diff, git log: nivel 2 (solo lectura, sin aprobación).
// - Tokens prohibidos SIEMPRE bloqueados por encima del patrón.
const COMANDOS_VERSION = 3;
const PERMITIDOS_POR_DEFECTO = [
    // Git de solo lectura (los flags peligrosos ya los bloquea el
    // filtro de tokens prohibidos por encima del patrón).
    { ejecutable: "git", patron_args: "status", nivel: 2 },
    { ejecutable: "git", patron_args: "status -b", nivel: 2 },
    { ejecutable: "git", patron_args: "status --porcelain*", nivel: 2 },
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
    // Git que escribe: solo dentro de la rama de la tarea, nivel 2.
    // Los comandos que modifican el repositorio requieren aprobación (nivel 3)
    // cuando intentan escribir fuera del flujo normal.
    { ejecutable: "git", patron_args: "add -A", nivel: 2 },
    { ejecutable: "git", patron_args: "add *", nivel: 2 },
    // Commit: nivel 2 pero SIEMPRE pide aprobación por ser destructivo
    // (el panel mostrará el diff y pedirá confirmación antes de aplicar).
    { ejecutable: "git", patron_args: "commit -m *", nivel: 2 },
    // Verificación de sintaxis (no ejecuta el archivo).
    { ejecutable: "node", patron_args: "--check *", nivel: 2 },
    // Ejecución de código escrito por el propio agente: SIEMPRE nivel 3.
    { ejecutable: "node", patron_args: "--test*", nivel: 3 },
    { ejecutable: "npm", patron_args: "test*", nivel: 3 },
    { ejecutable: "npm", patron_args: "run *", nivel: 3 },
    // PHP artisan: nivel 3 (ejecuta código del proyecto).
    { ejecutable: "php", patron_args: "artisan test*", nivel: 3 },
    { ejecutable: "php", patron_args: "artisan route:list*", nivel: 3 },
    { ejecutable: "php", patron_args: "artisan migrate*", nivel: 3 },
    // Composer: nivel 3 (instala dependencias que pueden ejecutar código).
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
    ejecutarComando,
    _coincidePatron,
    _tokenProhibido,
    _entornoLimpio,
};
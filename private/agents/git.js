/**
 * Operaciones Git del sistema de agentes.
 * Todo se ejecuta con git + argumentos, sin shell.
 *
 * Endurecimiento (post-auditoría):
 *  - `diff` valida `base` con regex y usa --end-of-options, para que
 *    el modelo no pueda colar flags como --output=ruta\fichero.
 *  - `init` escribe .git/info/exclude con secretos y carpetas técnicas
 *    ANTES del add -A, para no meter credenciales en el primer commit.
 *  - `fusionar` corre en la carpeta PRINCIPAL del workspace (no en un
 *    worktree), porque Git no permite checkout de la base dentro de
 *    otro worktree.
 */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

// Base válida para diff: HEAD, --cached, o nombres/ramas/rangos sin flags.
// Prohíbe explícitamente "-" inicial (salvo --cached), "=", espacios,
// dos puntos y cualquier cosa que Git pueda interpretar como opción.
const RE_BASE = /^(HEAD|--cached|[A-Za-z0-9][A-Za-z0-9._\/-]{0,120}(\.\.[A-Za-z0-9][A-Za-z0-9._\/-]{0,120})?)$/;

function _git(cwd, args, { timeout = 30000 } = {}) {
    const r = spawnSync("git", args, {
        cwd,
        encoding: "utf8",
        timeout,
        windowsHide: true,
        shell: false,
        env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: "0",
            GIT_ASKPASS: "echo",
        },
    });
    return {
        ok: r.status === 0,
        codigo: r.status,
        stdout: (r.stdout || "").trim(),
        stderr: (r.stderr || "").trim(),
        error: r.error?.message || null,
    };
}

/**
 * Valida una "revisión" de Git (base, rama, rango) que llega del modelo.
 * Devuelve la base limpia o lanza. Nunca acepta flags.
 */
function validarRevision(valor, { permitirCached = true } = {}) {
    const base = String(valor || "").trim();
    if (!base) return "HEAD";
    if (!RE_BASE.test(base)) {
        throw new Error(`Revisión de Git inválida: "${base.slice(0, 60)}". Solo se aceptan nombres de rama, HEAD o rangos A..B.`);
    }
    if (base === "--cached" && !permitirCached) {
        throw new Error("Revisión de Git inválida.");
    }
    return base;
}

function esRepo(cwd) {
    if (!cwd || !fs.existsSync(cwd)) return false;
    const r = _git(cwd, ["rev-parse", "--is-inside-work-tree"]);
    return r.ok && r.stdout === "true";
}

function estado(cwd) {
    return _git(cwd, ["status", "--porcelain=v1", "-b"]);
}

function diff(cwd, base = "HEAD") {
    const baseLimpia = validarRevision(base);
    return _git(cwd, ["diff", "--no-color", "--end-of-options", baseLimpia]);
}

/**
 * Diff entre la base y una rama de tarea (para revisar desde el panel).
 * Usa tres puntos para incluir todo lo que la rama aportó.
 */
function diffEntre(cwd, base, rama) {
    const baseLimpia = validarRevision(base, { permitirCached: false });
    const ramaLimpia = validarRevision(rama, { permitirCached: false });
    return _git(cwd, ["diff", "--no-color", "--end-of-options", `${baseLimpia}...${ramaLimpia}`]);
}

function ramaActual(cwd) {
    const r = _git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
    return r.ok ? r.stdout : null;
}

function ramaBase(cwd) {
    for (const nombre of ["main", "master"]) {
        const r = _git(cwd, ["show-ref", "--verify", `refs/heads/${nombre}`]);
        if (r.ok) return nombre;
    }
    return ramaActual(cwd) || "main";
}

function crearRama(cwd, nombre) {
    const existe = _git(cwd, ["show-ref", "--verify", `refs/heads/${nombre}`]);
    if (existe.ok) return { ok: true, yaExistia: true };
    return _git(cwd, ["checkout", "-b", nombre]);
}

function commit(cwd, mensaje) {
    const add = _git(cwd, ["add", "-A"]);
    if (!add.ok) return add;
    return _git(cwd, ["commit", "-m", mensaje], { timeout: 60000 });
}

/**
 * Fusiona la rama de la tarea en `base`. DEBE ejecutarse en la carpeta
 * principal del workspace (no en un worktree): Git rechaza checkout
 * de una rama ya tomada por otro worktree.
 */
function fusionar(cwd, rama, base) {
    const ramaLimpia = validarRevision(rama, { permitirCached: false });
    const baseLimpia = validarRevision(base, { permitirCached: false });
    const checkout = _git(cwd, ["checkout", baseLimpia]);
    if (!checkout.ok) return checkout;
    const m = _git(cwd, ["merge", "--no-ff", "--no-edit", ramaLimpia], { timeout: 60000 });
    if (!m.ok) {
        // Abortar el merge a medio hacer para no dejar la carpeta rota.
        _git(cwd, ["merge", "--abort"]);
    }
    return m;
}

function worktreeAdd(cwd, ruta, rama, base) {
    const baseLimpia = validarRevision(base, { permitirCached: false });
    return _git(cwd, ["worktree", "add", "-b", rama, ruta, baseLimpia], { timeout: 60000 });
}

function worktreeRemove(cwd, ruta) {
    return _git(cwd, ["worktree", "remove", "--force", ruta], { timeout: 60000 });
}

/**
 * Lista los worktrees del repo (formato --porcelain).
 */
function worktreeListar(cwd) {
    const r = _git(cwd, ["worktree", "list", "--porcelain"]);
    if (!r.ok) return [];
    const items = [];
    let actual = {};
    for (const linea of r.stdout.split(/\r?\n/)) {
        if (linea.startsWith("worktree ")) {
            if (actual.ruta) items.push(actual);
            actual = { ruta: linea.slice("worktree ".length) };
        } else if (linea.startsWith("HEAD ")) actual.head = linea.slice(5);
        else if (linea.startsWith("branch ")) actual.rama = linea.slice(7);
        else if (linea === "bare") actual.bare = true;
        else if (linea === "detached") actual.detached = true;
    }
    if (actual.ruta) items.push(actual);
    return items;
}

// Patrones que NO deben entrar al primer commit de un workspace nuevo.
const EXCLUDE_INICIALES = [
    "# Generado por Vexi antes del primer commit (local, no toca .gitignore del usuario).",
    ".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx",
    "auth.json", "credentials*.json", ".npmrc", ".netrc", ".git-credentials",
    "*.kdbx", "id_rsa*", "id_ed25519*", "id_ecdsa*",
    "node_modules/", "vendor/", ".vexi-worktrees/", ".vexi/",
];

function _excluirSecretosEnInit(cwd) {
    try {
        const infoDir = path.join(cwd, ".git", "info");
        fs.mkdirSync(infoDir, { recursive: true });
        const archivo = path.join(infoDir, "exclude");
        let previo = "";
        if (fs.existsSync(archivo)) previo = fs.readFileSync(archivo, "utf8");
        if (previo.includes("Generado por Vexi")) return;
        fs.appendFileSync(archivo, "\n" + EXCLUDE_INICIALES.join("\n") + "\n", "utf8");
    } catch { /* si no se puede escribir, seguir: el add -A normal funciona */ }
}

function init(cwd) {
    const init = _git(cwd, ["init"]);
    if (!init.ok) return init;
    // Los secretos no deben entrar al snapshot inicial del workspace.
    _excluirSecretosEnInit(cwd);
    const add = _git(cwd, ["add", "-A"]);
    if (!add.ok) return add;
    return _git(cwd, ["commit", "-m", "Initial commit"], { timeout: 60000 });
}

module.exports = {
    _git,
    esRepo,
    estado,
    diff,
    diffEntre,
    validarRevision,
    ramaActual,
    ramaBase,
    crearRama,
    commit,
    fusionar,
    worktreeAdd,
    worktreeRemove,
    worktreeListar,
    init,
};

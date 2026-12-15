// ============================================================
// BUSCADOR DE ACTUALIZACIONES DE VEXI
//
// Consulta GitHub Releases (API pública, sin token), compara la versión
// publicada con la instalada y avisa una sola vez por versión mediante
// la bandeja persistente.
//
// Decisiones de diseño:
//  - No se descarga ni se ejecuta nada automáticamente: el botón sólo
//    abre la página de descarga en el navegador.
//  - La notificación reutiliza tipo "sistema" con origen_id
//    "actualizaciones". Así NO hace falta recrear la tabla
//    `notificaciones` (su CHECK de tipo no admite valores nuevos) y
//    ningún dato del usuario se toca.
//  - La deduplicación la garantiza `clave_dedup` con la versión.
//  - Todo fallo de red se degrada a un estado visible; nunca rompe
//    el arranque del panel.
// ============================================================
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crearTraductor = require("../../../database/i18n-db");
const { updates } = require("../../../config-defaults");

const RAIZ = path.join(__dirname, "..", "..", "..");
const ARCHIVO_VERSION = path.join(RAIZ, "version.json");
const REPO_POR_DEFECTO = updates.REPOSITORIO;
// Valores que apagan el sondeo aunque exista un repositorio por defecto.
const REPO_DESHABILITADO = new Set(["off", "none", "ninguno", "desactivado"]);
const REPO_ENV = "VEXI_UPDATES_REPOSITORY";
const CLAVE_REPO = "VEXI_UPDATES_REPOSITORY";
const CLAVE_INTERVALO = "VEXI_UPDATES_INTERVALO_MS";
const CLAVE_CACHE = "VEXI_UPDATES_CACHE_MS";
const CLAVE_TIMEOUT = "VEXI_UPDATES_TIMEOUT_MS";

/** Versión instalada. `version.json` manda; el package.json del panel es el respaldo. */
function versionInstalada() {
    try {
        const datos = JSON.parse(fs.readFileSync(ARCHIVO_VERSION, "utf8"));
        const valor = String(datos?.version || "").trim();
        if (valor) return valor;
    } catch { /* archivo ausente o roto: se usa el respaldo */ }
    try {
        return String(require("../package.json").version || "0.0.0");
    } catch {
        return "0.0.0";
    }
}

/** Acepta "owner/repo", "https://github.com/owner/repo" y ".git" final. */
function normalizarRepositorio(entrada) {
    let valor = String(entrada == null ? "" : entrada).trim();
    if (!valor) return null;
    try {
        if (/^https?:\/\//i.test(valor)) {
            const url = new URL(valor);
            if (!/(^|\.)github\.com$/i.test(url.hostname)) return null;
            const partes = url.pathname.split("/").filter(Boolean);
            if (partes.length < 2) return null;
            valor = `${partes[0]}/${partes[1]}`;
        }
    } catch {
        return null;
    }
    const coincidencia = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(valor);
    if (!coincidencia) return null;
    const segmentos = [coincidencia[1], coincidencia[2].replace(/\.git$/i, "")];
    // '.' y '..' son válidos según el regex de caracteres pero no como
    // segmentos: la URL resultante se normalizaría a otro endpoint.
    if (segmentos.some((s) => !s || s === "." || s === ".." || !/^[A-Za-z0-9]/.test(s))) return null;
    return segmentos.join("/");
}

// Acepta 1, 1.2 y 1.2.3 (con o sin 'v'), prerelease y metadata de build.
const RE_VERSION = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

function partesVersion(valor) {
    const coincidencia = RE_VERSION.exec(String(valor == null ? "" : valor).trim());
    if (!coincidencia) return { numeros: [0, 0, 0], pre: [], valido: false };
    const pre = coincidencia[4]
        ? coincidencia[4].split(".").filter(Boolean).map((id) => (/^\d+$/.test(id) ? Number(id) : id))
        : [];
    return {
        numeros: [1, 2, 3].map((i) => Number(coincidencia[i] || 0)),
        pre,
        valido: true,
    };
}

/** Devuelve 1 si a > b, -1 si a < b, 0 si son iguales (semver 2.0.0). */
function compararVersiones(a, b) {
    const A = partesVersion(a);
    const B = partesVersion(b);
    for (let i = 0; i < 3; i++) {
        if (A.numeros[i] !== B.numeros[i]) return A.numeros[i] > B.numeros[i] ? 1 : -1;
    }
    // Una versión final siempre gana a su pre-release.
    if (!A.pre.length && !B.pre.length) return 0;
    if (!A.pre.length) return 1;
    if (!B.pre.length) return -1;
    for (let i = 0; i < Math.max(A.pre.length, B.pre.length); i++) {
        const ai = A.pre[i];
        const bi = B.pre[i];
        if (ai === undefined) return -1;
        if (bi === undefined) return 1;
        if (typeof ai === "number" && typeof bi === "string") return -1;
        if (typeof ai === "string" && typeof bi === "number") return 1;
        if (ai === bi) continue;
        return ai > bi ? 1 : -1;
    }
    return 0;
}

function señalTimeout(ms) {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
        return AbortSignal.timeout(ms);
    }
    if (typeof AbortController !== "undefined") {
        const control = new AbortController();
        const temporizador = setTimeout(() => control.abort(), ms);
        if (temporizador && typeof temporizador.unref === "function") temporizador.unref();
        return control.signal;
    }
    return undefined;
}

const HOSTS_RELEASE = new Set(["github.com", "www.github.com"]);
const HOSTS_DESCARGA = new Set([
    ...HOSTS_RELEASE, "objects.githubusercontent.com", "releases.githubusercontent.com",
]);

/** Sólo HTTPS en hosts de GitHub: nunca abrimos un esquema del JSON del release. */
function urlSegura(valor, hosts) {
    try {
        const url = new URL(String(valor || ""));
        if (url.protocol !== "https:" || !hosts.has(url.hostname.toLowerCase())) return "";
        return url.toString();
    } catch {
        return "";
    }
}

function crearServicioActualizaciones({ db, config, bandeja, fetchImpl } = {}) {
    const t = crearTraductor(db);
    const fetchReal = fetchImpl || ((...args) => globalThis.fetch(...args));

    let cache = { hasta: 0, datos: null };
    let enVuelo = null;

    function entero(clave, defecto, minimo, maximo) {
        const valor = Number(config?.getConfig ? config.getConfig(clave, defecto) : defecto);
        if (!Number.isFinite(valor)) return defecto;
        return Math.min(maximo, Math.max(minimo, Math.trunc(valor)));
    }

    function repositorio() {
        // Prioridad: entorno > BD > repositorio oficial. Si el valor de la BD
        // está vacío o es inválido se cae al oficial: el usuario nunca tiene
        // que escribir el repositorio a mano para recibir actualizaciones.
        const candidatos = [
            process.env[REPO_ENV],
            config?.getConfig ? config.getConfig(CLAVE_REPO, "") : "",
            REPO_POR_DEFECTO,
        ];
        for (const candidato of candidatos) {
            if (REPO_DESHABILITADO.has(String(candidato ?? "").trim().toLowerCase())) return null;
            const repo = normalizarRepositorio(candidato);
            if (repo) return repo;
        }
        return null;
    }

    function configuracion() {
        return {
            repositorio: repositorio() || "",
            intervalo_ms: entero(CLAVE_INTERVALO, 1800000, 60000, 86400000),
            cache_ms: entero(CLAVE_CACHE, 900000, 0, 86400000),
            timeout_ms: entero(CLAVE_TIMEOUT, 8000, 1000, 60000),
        };
    }

    function estadoBase(repo, estado = "pendiente", error = "") {
        return {
            version_actual: versionInstalada(),
            version_disponible: null,
            hay_actualizacion: false,
            repositorio: repo || "",
            repositorio_configurado: !!repo,
            estado,
            url_release: "",
            url_descarga: "",
            publicado_en: null,
            notas: "",
            verificado_en: null,
            error,
        };
    }

    /** Estado cacheado, sin red. Lo consume el GET del panel. */
    function estadoActual() {
        const repo = repositorio();
        if (!repo) {
            return estadoBase(repo, "sin_repositorio", t("actualizaciones.error.sin_repositorio"));
        }
        if (cache.datos) return cache.datos;
        return estadoBase(repo, "pendiente");
    }

    function assetDescargable(assets) {
        const patron = /\.(exe|msi|zip|dmg|appimage|deb|rpm|tar\.gz)$/i;
        const lista = Array.isArray(assets) ? assets : [];
        const elegido = lista.find((a) => patron.test(String(a?.name || "")) && a?.browser_download_url);
        return urlSegura(elegido?.browser_download_url, HOSTS_DESCARGA);
    }

    async function consultarRelease(repo, timeoutMs) {
        const url = `https://api.github.com/repos/${repo}/releases/latest`;
        const init = {
            headers: {
                Accept: "application/vnd.github+json",
                "User-Agent": "Vexi-Updates/1.0",
                "X-GitHub-Api-Version": "2022-11-28",
            },
        };
        const señal = señalTimeout(timeoutMs);
        if (señal) init.signal = señal;

        let respuesta;
        try {
            respuesta = await fetchReal(url, init);
        } catch (error) {
            return {
                estado: "error",
                error: t("actualizaciones.error.red", { detalle: error?.message || "" }),
            };
        }

        if (respuesta.status === 404) {
            return { estado: "sin_releases", error: t("actualizaciones.error.sin_releases") };
        }
        if (respuesta.status === 403 || respuesta.status === 429) {
            return { estado: "error", error: t("actualizaciones.error.limite") };
        }
        if (!respuesta.ok) {
            return {
                estado: "error",
                error: t("actualizaciones.error.http", { codigo: respuesta.status }),
            };
        }

        try {
            const datos = await respuesta.json();
            const tag = String(datos?.tag_name || "").trim();
            if (!tag) {
                return { estado: "sin_releases", error: t("actualizaciones.error.sin_releases") };
            }
            return {
                estado: "consultado",
                tag,
                url_release: urlSegura(datos.html_url, HOSTS_RELEASE)
                    || `https://github.com/${repo}/releases/latest`,
                url_descarga: assetDescargable(datos.assets),
                publicado_en: datos.published_at || null,
                notas: String(datos.body || "").slice(0, 1000),
            };
        } catch {
            return { estado: "error", error: t("actualizaciones.error.respuesta") };
        }
    }

    function notificar(estado) {
        if (!bandeja || !estado.hay_actualizacion) return { emitida: false, motivo: "no_aplica" };
        return bandeja.emitir({
            tipo: "sistema",
            origen_id: "actualizaciones",
            clave_dedup: `actualizacion:${estado.version_disponible}`,
            titulo_clave: "actualizaciones.notificacion.titulo",
            params: { version: estado.version_disponible },
            mensaje: t("actualizaciones.notificacion.mensaje", {
                version: estado.version_disponible,
                actual: estado.version_actual,
            }),
            nivel: "info",
            // Sin destino: el aviso debe verse en cualquier sección del panel.
        });
    }

    async function verificar({ forzar = false } = {}) {
        const repo = repositorio();
        if (!repo) {
            return estadoBase(repo, "sin_repositorio", t("actualizaciones.error.sin_repositorio"));
        }

        const ahora = Date.now();
        const { cache_ms: ttl, timeout_ms: timeout } = configuracion();
        if (!forzar && cache.datos && ahora < cache.hasta) return cache.datos;
        if (enVuelo) return enVuelo;

        enVuelo = (async () => {
            const consulta = await consultarRelease(repo, timeout);
            if (consulta.estado !== "consultado") {
                const estado = {
                    ...estadoBase(repo, consulta.estado, consulta.error),
                    verificado_en: Date.now(),
                };
                cache = { hasta: Date.now() + Math.min(ttl, 60000), datos: estado };
                return estado;
            }

            const actual = versionInstalada();
            const hay = compararVersiones(consulta.tag, actual) > 0;
            const estado = {
                version_actual: actual,
                version_disponible: consulta.tag,
                hay_actualizacion: hay,
                repositorio: repo,
                repositorio_configurado: true,
                estado: hay ? "disponible" : "actualizado",
                url_release: consulta.url_release,
                url_descarga: consulta.url_descarga || consulta.url_release,
                publicado_en: consulta.publicado_en,
                notas: consulta.notas,
                verificado_en: Date.now(),
                error: "",
            };
            // Un fallo al avisar no debe impedir cachear el resultado ni
            // dejar el botón sin respuesta: la notificación es secundaria.
            let aviso;
            try {
                aviso = notificar(estado);
            } catch (error) {
                aviso = { emitida: false, motivo: "error", error: error?.message || "" };
            }
            cache = { hasta: Date.now() + ttl, datos: estado };
            return { ...estado, notificacion: aviso };
        })().finally(() => { enVuelo = null; });

        return enVuelo;
    }

    function invalidar() {
        cache = { hasta: 0, datos: null };
    }

    return {
        verificar,
        estadoActual,
        configuracion,
        invalidar,
        repositorio,
        notificar,
    };
}

module.exports = {
    crearServicioActualizaciones,
    versionInstalada,
    normalizarRepositorio,
    compararVersiones,
    REPO_POR_DEFECTO,
    CLAVE_REPO,
    CLAVE_INTERVALO,
    CLAVE_CACHE,
    CLAVE_TIMEOUT,
};

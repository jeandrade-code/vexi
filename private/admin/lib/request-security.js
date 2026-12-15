/**
 * Protecciones defensivas para el panel HTTP local.
 *
 * El panel se sirve en loopback, pero sigue necesitando defenderse contra
 * DNS rebinding y peticiones CSRF desde una página web. No hay login ni
 * cookies de sesión: por eso las acciones nuevas usan un token CSRF de
 * doble envío, firmado con una clave que existe solo en este proceso.
 */

const crypto = require("node:crypto");

const COOKIE_CSRF = "vexi_csrf";
const HEADER_CSRF = "x-csrf-token";
const HOSTS_LOCALES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function normalizarHostname(hostname) {
    const limpio = String(hostname || "").trim().toLowerCase();
    if (limpio.startsWith("[") && limpio.endsWith("]")) return limpio;
    return limpio;
}

function esHostnameLocal(hostname) {
    return HOSTS_LOCALES.has(normalizarHostname(hostname));
}

function esHostLocal(host) {
    if (!host) return false;
    const limpio = String(host).trim().toLowerCase();
    if (HOSTS_LOCALES.has(limpio)) return true;
    try {
        const url = new URL(`http://${host}`);
        return esHostnameLocal(url.hostname);
    } catch {
        return false;
    }
}

function esOriginLocal(origin, puerto) {
    if (!origin) return false;
    try {
        const url = new URL(origin);
        if (url.protocol !== "http:" && url.protocol !== "https:") return false;
        if (!esHostnameLocal(url.hostname)) return false;
        const puertoPorDefecto = url.protocol === "https:" ? 443 : 80;
        const puertoOrigin = Number(url.port || puertoPorDefecto);
        return Number(puerto) === puertoOrigin;
    } catch {
        return false;
    }
}

function leerCookies(header) {
    const cookies = {};
    for (const parte of String(header || "").split(";")) {
        const indice = parte.indexOf("=");
        if (indice <= 0) continue;
        const nombre = parte.slice(0, indice).trim();
        const valor = parte.slice(indice + 1).trim();
        if (!nombre) continue;
        try {
            cookies[nombre] = decodeURIComponent(valor);
        } catch {
            cookies[nombre] = valor;
        }
    }
    return cookies;
}

function crearGestorCsrf() {
    const secreto = crypto.randomBytes(32);

    function firmar(token) {
        return crypto.createHmac("sha256", secreto).update(token).digest("base64url");
    }

    function crearToken() {
        const aleatorio = crypto.randomBytes(32).toString("base64url");
        return `${aleatorio}.${firmar(aleatorio)}`;
    }

    function tokenValido(token) {
        if (typeof token !== "string") return false;
        const partes = token.split(".");
        if (partes.length !== 2 || !partes[0] || !partes[1]) return false;
        const esperada = Buffer.from(firmar(partes[0]));
        const recibida = Buffer.from(partes[1]);
        if (esperada.length !== recibida.length) return false;
        return crypto.timingSafeEqual(esperada, recibida);
    }

    function emitir(req, res) {
        const cookies = leerCookies(req.headers.cookie);
        const existente = cookies[COOKIE_CSRF];
        const token = tokenValido(existente) ? existente : crearToken();

        // HttpOnly: el token legible viaja en X-CSRF-Token; la cookie sólo
        // acompaña la petición para demostrar el doble envío.
        res.setHeader("Set-Cookie", `${COOKIE_CSRF}=${encodeURIComponent(token)}; Path=/api; Max-Age=28800; HttpOnly; SameSite=Strict`);
        res.setHeader("X-CSRF-Token", token);
        return token;
    }

    function validar(req) {
        const cookies = leerCookies(req.headers.cookie);
        const cookie = cookies[COOKIE_CSRF];
        const encabezado = req.get(HEADER_CSRF);
        if (!cookie || !encabezado || cookie !== encabezado) return false;
        return tokenValido(encabezado);
    }

    return { emitir, validar };
}

// El panel sirve su propia SPA y sólo habla con su origen. Los iframes de
// configuración de plugins y la vista previa de código también son del mismo
// origen. `script-src 'self'` no lleva 'unsafe-inline': el único script
// embebido (tema inicial) vive en app/nucleo/theme-init.js. Los estilos
// inline sí se permiten porque las vistas generan atributos style dinámicos.
const CSP_PANEL = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
].join("; ");

// La vista previa de código se escribe en un iframe sandbox sin
// allow-same-origin. Necesita su propia política porque el documento
// generado hereda la CSP del padre: si el panel no permite scripts inline,
// la vista previa de JavaScript dejaría de funcionar. Aquí sí se permite
// inline, pero se corta la red y se mantiene el sandbox.
const CSP_PREVIEW = [
    "default-src 'none'",
    "script-src 'unsafe-inline' https: http:",
    "style-src 'unsafe-inline' https: http:",
    "img-src data: blob: https: http:",
    "font-src data: https: http:",
    "media-src data: blob: https: http:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "sandbox allow-scripts",
    "frame-ancestors 'self'",
].join("; ");

/**
 * Middleware global: Host loopback obligatorio y Origin/Fetch-Metadata
 * coherentes para métodos que cambian estado.
 */
function crearMiddlewareSeguridad({ puerto }) {
    return (req, res, next) => {
        const host = req.get("host");
        if (!esHostLocal(host)) {
            return res.status(403).json({ error: "Host no permitido." });
        }

        const metodo = String(req.method || "GET").toUpperCase();
        if (!["GET", "HEAD", "OPTIONS"].includes(metodo)) {
            const origin = req.get("origin");
            if (origin && !esOriginLocal(origin, puerto)) {
                return res.status(403).json({ error: "Origin no permitido." });
            }

            const fetchSite = String(req.get("sec-fetch-site") || "").toLowerCase();
            if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
                return res.status(403).json({ error: "Petición cross-site no permitida." });
            }
        }

        res.setHeader(
            "Content-Security-Policy",
            req.path === "/preview.html" ? CSP_PREVIEW : CSP_PANEL
        );
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "no-referrer");
        return next();
    };
}

module.exports = {
    crearGestorCsrf,
    crearMiddlewareSeguridad,
    esHostLocal,
    esOriginLocal,
    leerCookies,
};

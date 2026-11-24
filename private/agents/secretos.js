/**
 * Detección de archivos con secretos para el sistema de agentes.
 *
 * El modelo no debe poder leer .env, claves privadas, auth.json, etc.:
 * su contenido terminaría en un proveedor externo (Groq, Gemini,
 * OpenRouter...). El bloqueo se aplica en leer_archivo y buscar_texto.
 *
 * La única válvula de escape es el flag del agente
 * `permite_datos_sensibles = 1`, pensado para casos explícitos
 * (p. ej. "analista de datos que audita el .env del proyecto").
 */

const PATRONES_NOMBRE = [
    /^\.env(\..+)?$/i,               // .env, .env.local, .env.production
    /\.env$/i,                        // carpeta/config.env
    /^\.npmrc$/i,                     // tokens de registro npm
    /^\.netrc$/i,
    /^\.git-credentials$/i,
    /^\.htpasswd$/i,
    /^auth\.json$/i,                  // composer (Laravel)
    /^credentials.*\.json$/i,         // gcloud, AWS SDK...
    /^client_secret.*\.json$/i,
    /^service[-_]?account.*\.json$/i,
    /^secrets?\.(ya?ml|json|txt|ini|conf)$/i,
    /\.pem$/i,                        // claves/certificados
    /\.key$/i,
    /\.p12$/i,
    /\.pfx$/i,
    /\.jks$/i,
    /\.kdbx$/i,                       // KeePass
    /^id_(rsa|ed25519|ecdsa|dsa)(\..+)?$/i, // claves SSH
    /^\.ssh(\/|\\)?/i,
    /^known_hosts$/i,
];

// Contenido que delata un secreto aunque el nombre sea inocente
// (p. ej. "config.txt" con una clave privada dentro).
const MARCADOR_CONTENIDO = /-----BEGIN [A-Z ]*PRIVATE KEY-----|AWS_ACCESS_KEY_ID=|AWS_SECRET_ACCESS_KEY=|PRIVATE KEY BLOCK|BEGIN OPENSSH PRIVATE KEY/;

/**
 * Devuelve true si, por el NOMBRE del archivo, debe bloquearse la
 * lectura cuando el agente no tiene datos sensibles permitidos.
 */
function esNombreSensible(nombre) {
    const n = String(nombre || "").split(/[\\/]/).pop() || "";
    return PATRONES_NOMBRE.some((p) => p.test(n));
}

/**
 * Devuelve true si el CONTENIDO parece contener un secreto duro
 * (claves privadas embebidas).
 */
function contenidoTieneSecreto(texto) {
    return MARCADOR_CONTENIDO.test(String(texto || ""));
}

/**
 * Comprueba si un archivo puede leerse dado el agente.
 * `permiteSensibles` viene de agentes.permite_datos_sensibles.
 * Devuelve null si se puede leer, o el motivo del bloqueo.
 */
function motivoBloqueo(rutaRelativa, contenido, permiteSensibles) {
    if (permiteSensibles) return null;
    const nombre = String(rutaRelativa || "").split(/[\\/]/).pop() || "";
    if (esNombreSensible(nombre)) {
        return `El archivo '${nombre}' parece contener secretos (claves, tokens o credenciales). ` +
            `Un agente con permite_datos_sensibles=1 puede leerlo; este agente no los tiene habilitados.`;
    }
    if (contenido != null && contenidoTieneSecreto(contenido)) {
        return "El contenido del archivo parece incluir una clave privada o credencial. Lectura bloqueada para este agente.";
    }
    return null;
}

module.exports = { esNombreSensible, contenidoTieneSecreto, motivoBloqueo, PATRONES_NOMBRE };

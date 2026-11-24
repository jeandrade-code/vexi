"use strict";
const { execFile } = require("node:child_process");

const DEFAULTS = [
    { id: "youtube", url: "https://www.youtube.com/results?search_query={query}", alias: ["yt", "video", "videos"] },
    { id: "spotify", url: "https://open.spotify.com/search/{query}", alias: ["musica"] },
    { id: "netflix", url: "https://www.netflix.com/search?q={query}", alias: ["pelis", "peliculas"] },
];

function cargarPlataformas(config) {
    const raw = config?.plataformas;
    if (!raw) return { defecto: "youtube", lista: DEFAULTS };
    try {
        const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (!parsed || !Array.isArray(parsed.lista)) return { defecto: "youtube", lista: DEFAULTS };
        return {
            defecto: parsed.defecto || "youtube",
            lista: parsed.lista
                .filter(p => p && p.id && p.url)
                .map(p => ({
                    id: p.id,
                    url: p.url,
                    alias: Array.isArray(p.alias) ? p.alias : [],
                })),
        };
    } catch {
        return { defecto: "youtube", lista: DEFAULTS };
    }
}

function encontrarPlataforma(lista, solicitada) {
    if (!solicitada) return null;
    const s = solicitada.toLowerCase().trim();
    return lista.find(p =>
        p.id.toLowerCase() === s ||
        (Array.isArray(p.alias) && p.alias.some(a => a.toLowerCase() === s))
    ) || null;
}

module.exports = {
    id: "media-player",
    acciones: [
        {
            nombre_accion: "play_search",
            frases_ejemplo: {
                es: ["pon música", "reproducí algo", "buscá en youtube", "quiero escuchar música", "poné una peli", "quiero ver algo"],
                en: ["play music", "play something", "search youtube", "put on some music", "play a movie"]
            },
            confirmacion_voz: {
                es: "Buscando...",
                en: "Searching..."
            },
            categoria: "multimedia"
        }
    ],
    async ejecutar(nombreAccion, params = {}) {
        if (nombreAccion !== "play_search") {
            return `Acción desconocida: ${nombreAccion}`;
        }

        const lang = params.lang || "es";
        const busqueda = params.busqueda || params.query || "";

        if (!busqueda) {
            return lang === "en" ? "You didn't say what to search for." : "No especificaste qué buscar.";
        }

        const { defecto, lista } = cargarPlataformas(params.config);
        if (!lista.length) {
            return lang === "en" ? "No search platforms are configured." : "No hay ninguna plataforma configurada.";
        }

        const solicitada = params.plataforma || "";
        const plataforma =
            encontrarPlataforma(lista, solicitada) ||
            encontrarPlataforma(lista, defecto) ||
            lista[0];

        const urlCruda = String(plataforma.url).replace("{query}", encodeURIComponent(busqueda));

        // Validar esquema y abrir SIN shell: la plantilla de URL la edita
        // el usuario y no debe poder inyectar comandos (antes se hacía
        // exec(`start "" "${url}"`)).
        let urlFinal;
        try {
            const u = new URL(urlCruda);
            if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("protocolo");
            urlFinal = u.toString();
        } catch {
            return lang === "en"
                ? `The URL configured for ${plataforma.id} is invalid.`
                : `La URL configurada para ${plataforma.id} no es válida.`;
        }

        const abridor = process.platform === "win32"
            ? ["rundll32", ["url.dll,FileProtocolHandler", urlFinal]]
            : process.platform === "darwin"
                ? ["open", [urlFinal]]
                : ["xdg-open", [urlFinal]];

        const err = await new Promise((resolve) => {
            execFile(abridor[0], abridor[1], (e) => resolve(e));
        });
        if (err) {
            return lang === "en"
                ? "Could not open the browser."
                : "No se pudo abrir el navegador.";
        }

        return lang === "en"
            ? `Searching ${busqueda} on ${plataforma.id}.`
            : `Buscando ${busqueda} en ${plataforma.id}.`;
    }
};
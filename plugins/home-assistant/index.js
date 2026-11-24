"use strict";

// ------------------------------------------------------------
// Utils
// ------------------------------------------------------------

function normalizar(s) {
    return String(s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function normalizeBaseUrl(url) {
    return String(url || "").replace(/\/+$/, "");
}

function parseEntidades(raw) {
    if (!raw) return [];
    let parsed;
    try {
        parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) return [];
    return parsed
        .filter(e => e && typeof e === "object" && e.entity_id)
        .map(e => ({
            entity_id: String(e.entity_id).trim(),
            nombre: String(e.nombre || "").trim(),
            aliases: Array.isArray(e.aliases) ? e.aliases.map(String).filter(Boolean) : [],
        }));
}

// Busca una entidad por entity_id, nombre o alias, con matching flexible.
function buscarEntidad(entidades, solicitado) {
    if (!solicitado) return null;
    const s = normalizar(solicitado);
    if (!s) return null;

    // Coincidencia exacta primero
    for (const e of entidades) {
        if (normalizar(e.entity_id) === s) return e;
        if (normalizar(e.nombre) === s) return e;
        if (e.aliases.some(a => normalizar(a) === s)) return e;
    }

    // Coincidencia parcial (contiene en cualquier dirección)
    for (const e of entidades) {
        const nid = normalizar(e.entity_id);
        const nnom = normalizar(e.nombre);
        const aliases = e.aliases.map(normalizar);

        const coincide = (target) =>
            target && (target.includes(s) || s.includes(target));

        if (coincide(nid) || coincide(nnom) || aliases.some(coincide)) {
            return e;
        }
    }

    return null;
}

// Determina el dominio de HA desde el entity_id (light.xxx -> light)
function dominioDe(entityId) {
    const parts = String(entityId || "").split(".");
    return parts[0] || "";
}

// Detecta si es un dominio que responde a turn_on/turn_off (la mayoría).
function esControlable(dominio) {
    const controlables = [
        "light", "switch", "fan", "climate", "media_player",
        "cover", "input_boolean", "automation", "script",
        "scene", "vacuum", "lock", "humidifier", "water_heater",
    ];
    return controlables.includes(dominio);
}

// Decide qué servicio llamar para "activar" según el dominio.
// Algunos dominios no usan "turn_on" sino un servicio propio.
function servicioParaActivar(dominio) {
    switch (dominio) {
        case "automation":   return "trigger";
        case "scene":        return "turn_on";
        case "script":       return "turn_on";
        case "input_button": return "press";
        case "button":       return "press";
        default:             return "turn_on";
    }
}

// ------------------------------------------------------------
// HTTP contra Home Assistant
// ------------------------------------------------------------
async function llamarServicio(baseUrl, token, dominio, servicio, entityId) {
    const url = `${baseUrl}/api/services/${dominio}/${servicio}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);

    try {
        const r = await fetch(url, {
            method: "POST",
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ entity_id: entityId }),
            signal: controller.signal,
        });
        clearTimeout(timer);
        return { ok: r.ok, status: r.status };
    } catch (e) {
        clearTimeout(timer);
        return { ok: false, error: e.name === "AbortError" ? "timeout" : e.message };
    }
}

async function obtenerEstado(baseUrl, token, entityId) {
    const url = `${baseUrl}/api/states/${entityId}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
        const r = await fetch(url, {
            headers: {
                "Authorization": `Bearer ${token}`,
                "Content-Type": "application/json",
            },
            signal: controller.signal,
        });
        clearTimeout(timer);

        if (!r.ok) return { ok: false, status: r.status };
        const data = await r.json();
        return {
            ok: true,
            state: data.state,
            friendly_name: data.attributes?.friendly_name || entityId,
            attributes: data.attributes || {},
        };
    } catch (e) {
        clearTimeout(timer);
        return { ok: false, error: e.name === "AbortError" ? "timeout" : e.message };
    }
}

// Traduce el state de HA a algo hablable en español
function estadoHablable(state, lang) {
    const esEN = lang === "en";
    switch (state) {
        case "on":          return esEN ? "on"          : "prendido";
        case "off":         return esEN ? "off"         : "apagado";
        case "open":        return esEN ? "open"        : "abierto";
        case "closed":      return esEN ? "closed"      : "cerrado";
        case "locked":      return esEN ? "locked"      : "bloqueado";
        case "unlocked":    return esEN ? "unlocked"    : "desbloqueado";
        case "playing":     return esEN ? "playing"     : "reproduciendo";
        case "paused":      return esEN ? "paused"      : "pausado";
        case "idle":        return esEN ? "idle"        : "en reposo";
        case "home":        return esEN ? "home"        : "en casa";
        case "away":        return esEN ? "away"        : "fuera";
        case "unavailable": return esEN ? "unavailable" : "no disponible";
        default:            return state || (esEN ? "unknown" : "desconocido");
    }
}

// ------------------------------------------------------------
// Módulo
// ------------------------------------------------------------
module.exports = {
    id: "home-assistant",

    acciones: [
        {
            nombre_accion: "ha_turn_on",
            frases_ejemplo: {
                es: ["prende la luz del living", "encendé el ventilador", "prende la luz de la cocina", "encendé el enchufe"],
                en: ["turn on the living room light", "turn on the fan", "activate the plug"],
            },
            confirmacion_voz: { es: "Encendiendo.", en: "Turning on." },
            categoria: "home-assistant",
        },
        {
            nombre_accion: "ha_turn_off",
            frases_ejemplo: {
                es: ["apaga la luz", "apagá el ventilador", "desactivá el enchufe", "cortá las luces"],
                en: ["turn off the light", "turn off the fan", "deactivate the plug"],
            },
            confirmacion_voz: { es: "Apagando.", en: "Turning off." },
            categoria: "home-assistant",
        },
        {
            nombre_accion: "ha_toggle",
            frases_ejemplo: {
                es: ["alterná la luz", "cambia el estado del enchufe", "invertí el interruptor"],
                en: ["toggle the light", "flip the switch"],
            },
            confirmacion_voz: { es: "Alternando.", en: "Toggling." },
            categoria: "home-assistant",
        },
        {
            nombre_accion: "ha_status",
            frases_ejemplo: {
                es: ["está prendida la luz", "cómo está el termostato", "estado del enchufe", "chequeá la luz del living"],
                en: ["is the light on", "status of the thermostat", "check the plug"],
            },
            confirmacion_voz: { es: "Consultando.", en: "Checking." },
            categoria: "home-assistant",
        },
        {
            nombre_accion: "ha_activate",
            frases_ejemplo: {
                es: [
                    "activá modo cine",
                    "corré la rutina de mañana",
                    "ejecutá la escena de noche",
                    "iniciá la rutina de dormir",
                    "poné modo lectura",
                    "activá la escena de bienvenida",
                ],
                en: [
                    "activate cinema mode",
                    "run the morning routine",
                    "start the night scene",
                    "trigger the goodnight routine",
                ],
            },
            confirmacion_voz: { es: "Activando.", en: "Activating." },
            categoria: "home-assistant",
        },
    ],

    async ejecutar(nombreAccion, params = {}) {
        const config = params.config || {};
        const lang = params.lang || "es";
        const esEN = lang === "en";

        const baseUrl = normalizeBaseUrl(config.base_url);
        const token = config.token || "";
        const entidades = parseEntidades(config.entidades);

        if (!baseUrl) {
            return esEN
                ? "Home Assistant URL is not configured."
                : "Falta configurar la URL de Home Assistant. Andá a Plugins → Home Assistant → Configurar.";
        }

        if (!token) {
            return esEN
                ? "Home Assistant token is missing. Generate a Long-Lived Access Token and add it in the plugin settings."
                : "Falta el token de Home Assistant. Generá un Long-Lived Access Token y agregalo en la configuración del plugin.";
        }

        if (!entidades.length) {
            return esEN
                ? "No devices configured yet. Add them in the plugin settings."
                : "No hay dispositivos configurados. Agregalos en la configuración del plugin.";
        }

        // Todas las acciones necesitan un dispositivo
        const solicitado = params.dispositivo || params.entity || params.nombre;

        if (!solicitado) {
            return esEN
                ? "Which device do you mean?"
                : "¿A qué dispositivo te referís?";
        }

        const entidad = buscarEntidad(entidades, solicitado);

        if (!entidad) {
            const nombres = entidades.map(e => e.nombre || e.entity_id).slice(0, 5).join(", ");
            const extra = entidades.length > 5 ? `... (+${entidades.length - 5})` : "";
            return esEN
                ? `No device called "${solicitado}". Configured: ${nombres}${extra}.`
                : `No hay ningún dispositivo "${solicitado}". Configurados: ${nombres}${extra}.`;
        }

        const dominio = dominioDe(entidad.entity_id);
        const nombreCorto = entidad.nombre || entidad.entity_id.split(".")[1] || entidad.entity_id;

        // ---------- ha_turn_on ----------
        if (nombreAccion === "ha_turn_on") {
            if (!esControlable(dominio)) {
                return esEN
                    ? `Device "${nombreCorto}" cannot be turned on.`
                    : `El dispositivo "${nombreCorto}" no se puede encender.`;
            }
            const r = await llamarServicio(baseUrl, token, dominio, "turn_on", entidad.entity_id);
            if (r.ok) {
                return esEN
                    ? `"${nombreCorto}" turned on.`
                    : `"${nombreCorto}" encendido.`;
            }
            return formatearError(r, nombreCorto, esEN);
        }

        // ---------- ha_turn_off ----------
        if (nombreAccion === "ha_turn_off") {
            if (!esControlable(dominio)) {
                return esEN
                    ? `Device "${nombreCorto}" cannot be turned off.`
                    : `El dispositivo "${nombreCorto}" no se puede apagar.`;
            }
            const r = await llamarServicio(baseUrl, token, dominio, "turn_off", entidad.entity_id);
            if (r.ok) {
                return esEN
                    ? `"${nombreCorto}" turned off.`
                    : `"${nombreCorto}" apagado.`;
            }
            return formatearError(r, nombreCorto, esEN);
        }

        // ---------- ha_toggle ----------
        if (nombreAccion === "ha_toggle") {
            if (!esControlable(dominio)) {
                return esEN
                    ? `Device "${nombreCorto}" cannot be toggled.`
                    : `El dispositivo "${nombreCorto}" no se puede alternar.`;
            }
            const r = await llamarServicio(baseUrl, token, dominio, "toggle", entidad.entity_id);
            if (r.ok) {
                return esEN
                    ? `"${nombreCorto}" toggled.`
                    : `"${nombreCorto}" alternado.`;
            }
            return formatearError(r, nombreCorto, esEN);
        }

        // ---------- ha_activate (escenas, scripts, automatizaciones, rutinas) ----------
        if (nombreAccion === "ha_activate") {
            // Scenes, scripts, automations y buttons se "activan" con su servicio propio.
            const dominiosActivables = ["scene", "script", "automation", "input_button", "button", "input_boolean"];
            if (!dominiosActivables.includes(dominio)) {
                return esEN
                    ? `"${nombreCorto}" is not an activatable scene, script or automation.`
                    : `"${nombreCorto}" no es una escena, script o automatización activable.`;
            }

            const servicio = servicioParaActivar(dominio);
            const r = await llamarServicio(baseUrl, token, dominio, servicio, entidad.entity_id);

            if (r.ok) {
                return esEN
                    ? `"${nombreCorto}" activated.`
                    : `"${nombreCorto}" activado.`;
            }
            return formatearError(r, nombreCorto, esEN);
        }

        // ---------- ha_status ----------
        if (nombreAccion === "ha_status") {
            const r = await obtenerEstado(baseUrl, token, entidad.entity_id);
            if (!r.ok) {
                return formatearError(r, nombreCorto, esEN);
            }
            const estado = estadoHablable(r.state, lang);
            return esEN
                ? `"${nombreCorto}" is ${estado}.`
                : `"${nombreCorto}" está ${estado}.`;
        }

        return esEN
            ? `Unknown action: ${nombreAccion}`
            : `Acción desconocida: ${nombreAccion}`;
    },
};

// ------------------------------------------------------------
// Helper de errores
// ------------------------------------------------------------
function formatearError(r, nombreCorto, esEN) {
    if (r.error === "timeout") {
        return esEN
            ? "Home Assistant didn't respond in time."
            : "Home Assistant no respondió a tiempo.";
    }
    if (r.status === 401 || r.status === 403) {
        return esEN
            ? "Invalid or expired Home Assistant token."
            : "Token de Home Assistant inválido o vencido.";
    }
    if (r.status === 404) {
        return esEN
            ? `Device "${nombreCorto}" not found in Home Assistant.`
            : `Dispositivo "${nombreCorto}" no encontrado en Home Assistant.`;
    }
    return esEN
        ? `Could not control "${nombreCorto}" (HTTP ${r.status || "?"}).`
        : `No pude controlar "${nombreCorto}" (HTTP ${r.status || "?"}).`;
}
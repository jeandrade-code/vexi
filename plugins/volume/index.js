"use strict";
const loudness = require("loudness");
const { exec } = require("node:child_process");

function leerConfig(config) {
    const cfg = config || {};
    const max = Math.max(0, Math.min(100, parseInt(cfg.max_level, 10) || 98));
    const def = Math.max(0, Math.min(max, parseInt(cfg.default_level, 10) || 50));
    const unmute = cfg.unmute_on_change === true
        || cfg.unmute_on_change === "true"
        || cfg.unmute_on_change === 1
        || cfg.unmute_on_change === "1"
        || cfg.unmute_on_change === undefined; // default true
    return { max, def, unmute };
}

async function desmutear() {
    try { await loudness.setMuted(false); } catch {
        exec('powershell -Command "(New-Object -ComObject wscript.shell).SendKeys([char]173)"', () => {});
    }
}

async function ajustar(nivel, lang, cfg) {
    try {
        if (cfg.unmute) await desmutear();

        let pct = parseInt(nivel, 10);
        if (isNaN(pct)) pct = cfg.def;
        pct = Math.max(0, Math.min(cfg.max, pct));

        await loudness.setVolume(pct);

        return lang === "en"
            ? `Volume set to ${pct} percent.`
            : `Volumen ajustado al ${pct} por ciento.`;
    } catch {
        return lang === "en"
            ? "I couldn't change the system volume."
            : "No pude cambiar el volumen del sistema.";
    }
}

async function mutear(lang) {
    try {
        await loudness.setMuted(true);
        return lang === "en" ? "Audio muted." : "Audio silenciado.";
    } catch {
        return new Promise(resolve => {
            exec('powershell -Command "(New-Object -ComObject wscript.shell).SendKeys([char]173)"', err => {
                resolve(
                    err
                        ? (lang === "en" ? "Couldn't mute the device." : "No se pudo silenciar el equipo.")
                        : (lang === "en" ? "Audio muted." : "Audio silenciado.")
                );
            });
        });
    }
}

module.exports = {
    id: "volume",
    acciones: [
        {
            nombre_accion: "volume_set",
            frases_ejemplo: {
                es: ["subí el volumen", "poné el volumen al 50", "ajustá el volumen", "bajá el volumen"],
                en: ["turn up the volume", "set volume to 50", "adjust volume", "turn down the volume"]
            },
            confirmacion_voz: {
                es: "Ajustando volumen.",
                en: "Adjusting volume."
            },
            categoria: "sistema"
        },
        {
            nombre_accion: "volume_mute",
            frases_ejemplo: {
                es: ["silenciá", "mutear", "silenciá el audio", "silenciá el equipo"],
                en: ["mute", "mute the audio", "silence the sound", "mute the device"]
            },
            confirmacion_voz: {
                es: "Silenciando.",
                en: "Muting."
            },
            categoria: "sistema"
        }
    ],
    async ejecutar(nombreAccion, params = {}) {
        const lang = params.lang || "es";
        const cfg = leerConfig(params.config);

        switch (nombreAccion) {
            case "volume_set": {
                const nivel = params.nivel ?? params.volumen;
                return await ajustar(nivel, lang, cfg);
            }
            case "volume_mute":
                return await mutear(lang);
            default:
                return lang === "en"
                    ? `Unknown action: ${nombreAccion}`
                    : `Acción desconocida: ${nombreAccion}`;
        }
    }
};
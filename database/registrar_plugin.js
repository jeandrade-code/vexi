"use strict";
/**
 * REGISTRAR_PLUGIN.js — <raíz>\database\registrar_plugin.js
 *
 * v3 (30/10/2026): prompt_clasificador se guarda como JSON completo
 * {es, en} si el manifiesto lo declara así. El clasificador lo parsea
 * y elige por idioma activo. Ya no hay que re-registrar el plugin
 * cuando el usuario cambia de idioma.
 */
const path = require("node:path");
const fs = require("node:fs");
const rutas = require("../rutas");
const db = require("./db");
const ALIASES_PLUGINS_EN = require("./catalogo/aliases-plugins");

const ID_MAX_LEN = 100;
const IDIOMAS_SOPORTADOS = ["es", "en"];
const IDIOMA_DEFECTO = "es";

// ---------- i18n helpers ----------
function leerIdiomaActivo() {
    try {
        const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
        const valor = fila?.valor?.trim().toLowerCase();
        return IDIOMAS_SOPORTADOS.includes(valor) ? valor : IDIOMA_DEFECTO;
    } catch {
        return IDIOMA_DEFECTO;
    }
}

function esObjetoIdiomas(valor) {
    return valor && typeof valor === "object" && !Array.isArray(valor);
}

function resolverTexto(valor, idioma, nombrePlugin, nombreCampo) {
    if (valor === undefined || valor === null) return null;
    if (typeof valor === "string") return valor.trim() || null;
    if (esObjetoIdiomas(valor)) {
        const candidato = valor[idioma] ?? valor[IDIOMA_DEFECTO] ?? Object.values(valor)[0];
        if (typeof candidato === "string") return candidato.trim() || null;
        return null;
    }
    throw new Error(`"${nombreCampo}" inválido en "${nombrePlugin}": debe ser string u objeto {es, en}`);
}

function resolverArrayUnion(valor, nombrePlugin, nombreCampo) {
    if (valor === undefined || valor === null) return [];
    if (Array.isArray(valor)) {
        return valor.filter(v => typeof v === "string").map(s => s.trim()).filter(Boolean);
    }
    if (esObjetoIdiomas(valor)) {
        const unicos = new Set();
        for (const v of Object.values(valor)) {
            if (Array.isArray(v)) {
                for (const s of v) if (typeof s === "string" && s.trim()) unicos.add(s.trim());
            }
        }
        return [...unicos];
    }
    throw new Error(`"${nombreCampo}" inválido en "${nombrePlugin}"`);
}

function resolverSchema(configSchema, idioma, nombrePlugin) {
    if (!Array.isArray(configSchema)) return configSchema;
    return configSchema.map(campo => {
        if (!campo || typeof campo !== "object") return campo;
        const copia = { ...campo };
        if (copia.label !== undefined) {
            copia.label = resolverTexto(copia.label, idioma, nombrePlugin, `configSchema.label(${campo.key})`);
        }
        return copia;
    });
}

function esArrayOIdiomasArray(valor) {
    if (valor === undefined || valor === null) return true;
    if (Array.isArray(valor)) return valor.every(v => typeof v === "string");
    if (esObjetoIdiomas(valor)) {
        return Object.values(valor).every(v => Array.isArray(v) && v.every(s => typeof s === "string"));
    }
    return false;
}

function esStringOIdiomasString(valor) {
    if (valor === undefined || valor === null) return true;
    if (typeof valor === "string") return true;
    if (esObjetoIdiomas(valor)) {
        return Object.values(valor).every(v => typeof v === "string");
    }
    return false;
}

// ---------- helpers ----------
function fallar(mensaje) {
    console.error(`✗ ${mensaje}`);
    process.exitCode = 1;
    return null;
}

function idCarpetaValido(id) {
    return typeof id === "string" && /^[a-z0-9][a-z0-9._-]{0,100}$/i.test(id);
}

function rutaDentroDelPlugin(carpetaPlugin, rutaDeclarada) {
    if (typeof rutaDeclarada !== "string" || !rutaDeclarada.trim()) return null;
    if (path.isAbsolute(rutaDeclarada)) return null;

    const base = path.resolve(carpetaPlugin);
    const candidata = path.resolve(base, rutaDeclarada);
    const relativa = path.relative(base, candidata);

    if (!relativa || relativa.startsWith("..") || path.isAbsolute(relativa)) return null;
    return candidata;
}

function validarConfigSchema(configSchema, nombrePlugin) {
    if (!Array.isArray(configSchema)) {
        return `configSchema debe ser un array en el manifiesto de "${nombrePlugin}"`;
    }
    const claves = new Set();
    for (const campo of configSchema) {
        if (!campo || typeof campo !== "object") return `Cada elemento de configSchema debe ser un objeto en "${nombrePlugin}"`;
        if (typeof campo.key !== "string" || !campo.key.trim()) return `Cada campo de configSchema debe declarar "key" en "${nombrePlugin}"`;
        if (claves.has(campo.key)) return `configSchema contiene la clave duplicada "${campo.key}" en "${nombrePlugin}"`;
        if (campo.label !== undefined && !esStringOIdiomasString(campo.label)) {
            return `configSchema.label inválido en "${campo.key}" de "${nombrePlugin}"`;
        }
        claves.add(campo.key);
    }
    return null;
}

function validarSecretFields(secretFields, nombrePlugin) {
    if (secretFields === undefined || secretFields === null) return null;
    if (!Array.isArray(secretFields)) {
        return `secretFields debe ser un array en el manifiesto de "${nombrePlugin}"`;
    }
    const claves = new Set();
    for (const field of secretFields) {
        if (typeof field !== "string" || !/^[a-zA-Z0-9_.-]{1,100}$/.test(field.trim())) {
            return `secretFields contiene una clave inválida en "${nombrePlugin}"`;
        }
        const clave = field.trim();
        if (claves.has(clave)) return `secretFields contiene la clave duplicada "${clave}" en "${nombrePlugin}"`;
        claves.add(clave);
    }
    return null;
}

// ---------- manifiesto ----------
function leerManifiesto(carpetaPlugin, idioma) {
    const pkgPath = path.join(carpetaPlugin, "package.json");
    if (!fs.existsSync(pkgPath)) return fallar(`No se encontró package.json en ${carpetaPlugin}`);

    let pkg;
    try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    } catch (error) {
        return fallar(`package.json inválido en ${carpetaPlugin}: ${error.message}`);
    }

    const manifiesto = pkg.vexiPlugin || pkg.jarvisPlugin;
    if (!manifiesto || typeof manifiesto !== "object" || Array.isArray(manifiesto)) {
        return fallar(`${pkgPath} no declara el campo "vexiPlugin" (ni el legacy "jarvisPlugin") como objeto`);
    }
    if (manifiesto.manifestVersion !== 1) {
        return fallar(`manifestVersion no soportada (${manifiesto.manifestVersion}); se esperaba 1`);
    }

    if (!esStringOIdiomasString(manifiesto.displayName)) {
        return fallar(`"displayName" inválido en "${pkg.name || "plugin"}"`);
    }
    let displayName;
    try {
        displayName = resolverTexto(manifiesto.displayName, idioma, pkg.name || "plugin", "displayName");
    } catch (error) {
        return fallar(error.message);
    }
    if (!displayName) return fallar(`"displayName" no se pudo resolver para el idioma "${idioma}"`);

    const permisos = Array.isArray(manifiesto.permisos) ? manifiesto.permisos : [];
    if (permisos.some((p) => typeof p !== "string" || !p.trim())) {
        return fallar(`El manifiesto de "${pkg.name || "plugin"}" contiene permisos inválidos`);
    }

    const errorSecretFields = validarSecretFields(manifiesto.secretFields, pkg.name || "plugin");
    if (errorSecretFields) return fallar(errorSecretFields);

    // ─── CAMBIO v3: promptClasificador como JSON completo ───
    let promptClasificador = null;
    if (manifiesto.promptClasificador !== undefined) {
        if (typeof manifiesto.promptClasificador === "string") {
            promptClasificador = manifiesto.promptClasificador.trim() || null;
        } else if (esObjetoIdiomas(manifiesto.promptClasificador)) {
            // Guardar el JSON completo. El clasificador parsea al leer.
            const obj = {};
            for (const [lang, txt] of Object.entries(manifiesto.promptClasificador)) {
                if (typeof txt === "string" && txt.trim()) {
                    obj[lang] = txt.trim();
                }
            }
            promptClasificador = Object.keys(obj).length ? JSON.stringify(obj) : null;
        } else {
            return fallar(`"promptClasificador" inválido en "${pkg.name || "plugin"}"`);
        }
    }

    const tieneSettingsMode = Object.prototype.hasOwnProperty.call(manifiesto, "settingsMode");
    const settingsModeDeclarado = tieneSettingsMode ? manifiesto.settingsMode : null;

    if (settingsModeDeclarado !== null && !["auto", "custom"].includes(settingsModeDeclarado)) {
        return fallar(`settingsMode inválido ("${settingsModeDeclarado}")`);
    }

    let settingsMode = null;
    let configSchema = null;

    if (settingsModeDeclarado === "custom") {
        settingsMode = "custom";
        if (manifiesto.configSchema !== undefined) {
            const errorSchema = validarConfigSchema(manifiesto.configSchema, pkg.name || "plugin");
            if (errorSchema) return fallar(errorSchema);
        }
        if (typeof manifiesto.settingsEntry !== "string" || !manifiesto.settingsEntry.trim()) {
            return fallar(`settingsMode="custom" pero falta "settingsEntry"`);
        }
        const settingsPath = rutaDentroDelPlugin(carpetaPlugin, manifiesto.settingsEntry);
        if (!settingsPath) return fallar(`settingsEntry inválido`);
        if (!fs.existsSync(settingsPath) || !fs.statSync(settingsPath).isFile()) {
            return fallar(`settingsEntry no existe como archivo en ${carpetaPlugin}`);
        }
    } else if (settingsModeDeclarado === "auto") {
        settingsMode = "auto";
        const errorSchema = validarConfigSchema(manifiesto.configSchema, pkg.name || "plugin");
        if (errorSchema) return fallar(errorSchema);
        configSchema = manifiesto.configSchema;
    } else if (Array.isArray(manifiesto.configSchema)) {
        settingsMode = "auto";
        const errorSchema = validarConfigSchema(manifiesto.configSchema, pkg.name || "plugin");
        if (errorSchema) return fallar(errorSchema);
        configSchema = manifiesto.configSchema;
    } else if (manifiesto.configSchema !== undefined && manifiesto.configSchema !== null) {
        return fallar(`configSchema inválido`);
    }

    if (configSchema) {
        try {
            configSchema = resolverSchema(configSchema, idioma, pkg.name || "plugin");
        } catch (error) {
            return fallar(error.message);
        }
    }

    const mainDeclarado = typeof pkg.main === "string" && pkg.main.trim() ? pkg.main : "index.js";
    const mainPath = rutaDentroDelPlugin(carpetaPlugin, mainDeclarado);
    if (!mainPath) return fallar(`El campo "main" apunta fuera del plugin`);
    if (!fs.existsSync(mainPath) || !fs.statSync(mainPath).isFile()) {
        return fallar(`No existe el archivo principal declarado en "main": ${mainDeclarado}`);
    }

    return {
        version: typeof pkg.version === "string" && pkg.version.trim() ? pkg.version : "0.0.0",
        main: mainDeclarado,
        displayName,
        permisos,
        promptClasificador,
        settingsMode,
        configSchema,
        settingsEntry: settingsMode === "custom" ? manifiesto.settingsEntry : null,
    };
}

// ---------- módulo ----------
function cargarModuloPrincipal(carpetaPlugin, archivoMain) {
    const mainPath = rutaDentroDelPlugin(carpetaPlugin, archivoMain);
    if (!mainPath) return fallar(`El módulo principal apunta fuera del plugin`);

    let modulo;
    try {
        modulo = require(mainPath);
    } catch (error) {
        return fallar(`No se pudo cargar el módulo principal (${mainPath}): ${error.message}`);
    }

    if (!modulo || typeof modulo.id !== "string" || !modulo.id.trim()) {
        return fallar(`El módulo principal (${mainPath}) no exporta un "id" válido`);
    }
    if (!Array.isArray(modulo.acciones)) {
        return fallar(`El módulo principal (${mainPath}) no exporta un array "acciones"`);
    }
    if (typeof modulo.ejecutar !== "function") {
        return fallar(`El módulo principal (${mainPath}) no exporta "ejecutar()"`);
    }

    const nombres = new Set();
    for (const accion of modulo.acciones) {
        if (!accion || typeof accion.nombre_accion !== "string" || !accion.nombre_accion.trim()) {
            return fallar(`Una acción del plugin no declara "nombre_accion"`);
        }
        const nombre = accion.nombre_accion.trim();
        if (nombres.has(nombre)) return fallar(`El plugin declara dos veces la acción "${nombre}"`);
        nombres.add(nombre);

        if (!esArrayOIdiomasArray(accion.frases_ejemplo)) {
            return fallar(`La acción "${nombre}" tiene "frases_ejemplo" inválidas`);
        }
        if (!esStringOIdiomasString(accion.confirmacion_voz)) {
            return fallar(`La acción "${nombre}" tiene "confirmacion_voz" inválida`);
        }
        if (accion.categoria !== undefined && accion.categoria !== null && typeof accion.categoria !== "string") {
            return fallar(`La acción "${nombre}" tiene "categoria" inválida`);
        }
    }

    return modulo;
}

// ---------- colisiones ----------
function validarColisionesAcciones(idCarpeta, accionesDeclaradas) {
    for (const accion of accionesDeclaradas) {
        const existente = db.prepare(`
            SELECT nombre_accion, tipo, comando FROM acciones
            WHERE nombre_accion = ? AND (comando IS NULL OR comando NOT LIKE ?)
            LIMIT 1
        `).get(accion.nombre_accion, `plugin:${idCarpeta}:%`);

        if (existente) {
            return `La acción "${accion.nombre_accion}" ya existe (tipo=${existente.tipo})`;
        }
    }
    return null;
}

// ---------- upserts ----------
function registrarPlugin(idCarpeta, manifiesto, origen) {
    db.prepare(`
        INSERT INTO plugins (
            id, nombre, version, origen, activo, permisos,
            prompt_clasificador,
            settings_mode, config_schema, instalado_en, actualizado_en
        )
        VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, datetime('now'), datetime('now'))
        ON CONFLICT(id) DO UPDATE SET
            nombre              = excluded.nombre,
            version             = excluded.version,
            origen              = excluded.origen,
            permisos            = excluded.permisos,
            prompt_clasificador = excluded.prompt_clasificador,
            settings_mode       = excluded.settings_mode,
            config_schema       = excluded.config_schema,
            actualizado_en      = datetime('now')
    `).run(
        idCarpeta,
        manifiesto.displayName,
        manifiesto.version,
        origen,
        JSON.stringify(manifiesto.permisos),
        manifiesto.promptClasificador,
        manifiesto.settingsMode,
        manifiesto.configSchema ? JSON.stringify(manifiesto.configSchema) : null
    );
}

function sincronizarAcciones(idCarpeta, accionesDeclaradas, idioma) {
    const nombresVigentes = accionesDeclaradas.map((a) => a.nombre_accion.trim());

    const upsert = db.prepare(`
        INSERT INTO acciones (
            nombre_accion, nombre_accion_i18n, tipo, categoria, comando,
            frases_ejemplo, confirmacion_voz,
            frases_ejemplo_i18n, confirmacion_voz_i18n, activa
        )
        VALUES (?, ?, 'plugin', ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(nombre_accion) DO UPDATE SET
            nombre_accion_i18n = excluded.nombre_accion_i18n,
            tipo = 'plugin',
            categoria = excluded.categoria,
            comando = excluded.comando,
            frases_ejemplo = excluded.frases_ejemplo,
            confirmacion_voz = excluded.confirmacion_voz,
            frases_ejemplo_i18n = excluded.frases_ejemplo_i18n,
            confirmacion_voz_i18n = excluded.confirmacion_voz_i18n,
            activa = 1
    `);

    const seleccionarPrevias = db.prepare(`SELECT nombre_accion FROM acciones WHERE comando LIKE ?`);
    const desactivar = db.prepare(`UPDATE acciones SET activa = 0 WHERE nombre_accion = ?`);

    for (const accion of accionesDeclaradas) {
        const nombre = accion.nombre_accion.trim();

        // frases: legacy = unión de todos los idiomas; i18n = por idioma
        const frasesUnion = resolverArrayUnion(accion.frases_ejemplo, idCarpeta, `frases_ejemplo(${nombre})`);
        const confirmLegacy = resolverTexto(accion.confirmacion_voz, idioma, idCarpeta, `confirmacion_voz(${nombre})`);

        // i18n: si viene como objeto, guardar como JSON; si es string, mismo para todos
        let frasesI18n = null;
        let confirmI18n = null;
        if (esObjetoIdiomas(accion.frases_ejemplo)) {
            const obj = {};
            for (const [lang, arr] of Object.entries(accion.frases_ejemplo)) {
                if (Array.isArray(arr)) obj[lang] = arr.filter(v => typeof v === "string").map(s => s.trim()).filter(Boolean);
            }
            frasesI18n = Object.keys(obj).length ? JSON.stringify(obj) : null;
        }
        if (esObjetoIdiomas(accion.confirmacion_voz)) {
            const obj = {};
            for (const [lang, txt] of Object.entries(accion.confirmacion_voz)) {
                if (typeof txt === "string" && txt.trim()) obj[lang] = txt.trim();
            }
            confirmI18n = Object.keys(obj).length ? JSON.stringify(obj) : null;
        }

        // El canónico sigue siendo el del plugin; en inglés se expone un
        // alias natural para que el clasificador pueda detectar frases como
        // "turn on the light" -> turn_on_device -> ha_turn_on.
        const aliasEn = ALIASES_PLUGINS_EN[nombre] || nombre;
        const nombreI18n = JSON.stringify({ es: nombre, en: aliasEn });

        upsert.run(
            nombre,
            nombreI18n,
            accion.categoria && accion.categoria.trim() ? accion.categoria.trim() : idCarpeta,
            `plugin:${idCarpeta}:${nombre}`,
            JSON.stringify(frasesUnion),
            confirmLegacy,
            frasesI18n,
            confirmI18n
        );
    }

    const previas = seleccionarPrevias.all(`plugin:${idCarpeta}:%`);
    for (const fila of previas) {
        if (!nombresVigentes.includes(fila.nombre_accion)) {
            desactivar.run(fila.nombre_accion);
        }
    }
}

// ---------- main ----------
function main() {
    const [, , idCarpeta, ...resto] = process.argv;

    if (!idCarpeta) {
        console.error("Uso: node database/registrar_plugin.js <idCarpeta> [--oficial]");
        process.exitCode = 1;
        return;
    }
    if (!idCarpetaValido(idCarpeta) || idCarpeta.length > ID_MAX_LEN) {
        fallar(`idCarpeta inválido: "${idCarpeta}"`);
        return;
    }

    const idioma = leerIdiomaActivo();
    const origen = resto.includes("--oficial") ? "oficial" : "comunidad";
    const carpetaPlugin = path.join(rutas.PLUGINS_DIR, idCarpeta);

    if (!fs.existsSync(carpetaPlugin) || !fs.statSync(carpetaPlugin).isDirectory()) {
        fallar(`No existe la carpeta del plugin: ${carpetaPlugin}`);
        return;
    }

    const manifiesto = leerManifiesto(carpetaPlugin, idioma);
    if (!manifiesto) return;

    const modulo = cargarModuloPrincipal(carpetaPlugin, manifiesto.main);
    if (!modulo) return;

    if (modulo.id !== idCarpeta) {
        console.warn(`⚠️ El "id" del módulo ("${modulo.id}") no coincide con la carpeta ("${idCarpeta}").`);
    }

    const errorColision = validarColisionesAcciones(idCarpeta, modulo.acciones);
    if (errorColision) {
        fallar(errorColision);
        return;
    }

    try {
        db.exec("BEGIN");
        registrarPlugin(idCarpeta, manifiesto, origen);
        sincronizarAcciones(idCarpeta, modulo.acciones, idioma);
        db.exec("COMMIT");
    } catch (error) {
        try { db.exec("ROLLBACK"); } catch {}
        fallar(`No se pudo registrar: ${error.message}`);
        return;
    }

    console.log(
        `✔ Plugin "${manifiesto.displayName}" (${idCarpeta}) registrado — origen: ${origen}, versión: ${manifiesto.version}, acciones: ${modulo.acciones.length}${manifiesto.promptClasificador ? ", con prompt propio" : ""}`
    );
}

main();
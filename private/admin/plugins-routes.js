"use strict";
const path = require("node:path");
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");
const { spawn } = require("node:child_process");
const multer = require("multer");
const permisosPlugins = require("./lib/permisos-plugins");
const { validarValorConfig } = require("./lib/validacion-config-plugin");

// npm se lanza a través de su CLI con Node y `shell:false`. En Windows,
// `spawn("npm.cmd", ..., { shell: true })` obliga a pasar por cmd.exe y
// amplía la superficie de inyección; el CLI evita el shell por completo.
const NPM_CLI = path.join(
    path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"
);

function crearProcesoNpm(args, opciones = {}) {
    if (fs.existsSync(NPM_CLI)) {
        return spawn(process.execPath, [NPM_CLI, ...args], {
            ...opciones, shell: false,
        });
    }
    // Fallback para instalaciones sin el CLI junto a Node (nvm, volta...).
    const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
    return spawn(npmBin, args, {
        ...opciones, shell: process.platform === "win32",
    });
}

// El iframe de configuración sigue siendo sandbox (origen opaco), pero el
// handshake ya no necesita un origen comodín. El iframe crea el MessageChannel
// y transfiere uno de sus puertos al padre mediante postMessage con el origen
// exacto del panel. A partir de ahí, configuración y secretos viajan por el
// MessagePort privado.
const PUENTE_PLUGIN_SEGURO = String.raw`
<script>
(function(global) {
  "use strict";

  function normalizarOrigen(candidato) {
    const texto = String(candidato || "").trim();
    if (!texto) return "";
    try {
      const url = new URL(texto);
      if (url.protocol !== "http:" && url.protocol !== "https:") return "";
      if (url.username || url.password) return "";
      return url.origin;
    } catch {
      return "";
    }
  }

  function crearPuenteSeguro(opciones) {
    const opts = opciones || {};
    const parametros = new URLSearchParams(global.location.search);
    const nonceSolicitado = String(opts.nonce || "");
    const nonceEsperado = String(parametros.get("nonce") || "");
    const parentOrigin = normalizarOrigen(opts.parentOrigin);
    const parentOriginEsperado = normalizarOrigen(parametros.get("parentOrigin"));
    const parentWindow = opts.parentWindow || global.parent;
    const getIdioma = typeof opts.getIdioma === "function" ? opts.getIdioma : () => "es";
    const onMensaje = typeof opts.onMensaje === "function" ? opts.onMensaje : () => {};
    const onConectar = typeof opts.onConectar === "function" ? opts.onConectar : () => {};

    function sinCanal() {
      return Object.freeze({
        enviar() { return false; },
        cerrar() {},
        get conectado() { return false; },
      });
    }

    if (!nonceSolicitado || nonceSolicitado !== nonceEsperado
      || !parentOrigin || parentOrigin !== parentOriginEsperado
      || !parentWindow || parentWindow === global
      || typeof global.MessageChannel !== "function") {
      return sinCanal();
    }

    const canal = new global.MessageChannel();
    const port = canal.port1;
    let cerrado = false;
    let conectado = false;

    function mensajeValido(data) {
      return !!data
        && typeof data === "object"
        && !Array.isArray(data)
        && typeof data.type === "string"
        && data.type.startsWith("vexi:")
        && data.nonce === nonceSolicitado;
    }

    port.onmessage = (event) => {
      if (cerrado || !mensajeValido(event.data)) return;
      if (!conectado) {
        conectado = true;
        try { onConectar(); } catch {}
      }
      try {
        onMensaje(event.data);
      } catch (error) {
        if (typeof opts.onError === "function") opts.onError(error);
      }
    };
    port.onmessageerror = () => {};
    if (typeof port.start === "function") port.start();

    try {
      parentWindow.postMessage({
        type: "vexi:ready",
        nonce: nonceSolicitado,
        lang: getIdioma(),
      }, parentOrigin, [canal.port2]);
    } catch {
      try { port.close(); } catch {}
      return sinCanal();
    }

    return Object.freeze({
      enviar(mensaje) {
        if (cerrado || !mensaje || typeof mensaje !== "object") return false;
        const payload = {
          ...mensaje,
          lang: mensaje.lang ?? getIdioma(),
          nonce: nonceSolicitado,
        };
        if (!mensajeValido(payload)) return false;
        try {
          port.postMessage(payload);
          return true;
        } catch {
          return false;
        }
      },
      cerrar() {
        if (cerrado) return;
        cerrado = true;
        port.onmessage = null;
        port.onmessageerror = null;
        try { port.close(); } catch {}
      },
      get conectado() { return conectado; },
    });
  }

  const base = global.PluginSettingsI18n;
  if (base && typeof base.crearPuenteConfiguracion === "function") {
    global.PluginSettingsI18n = Object.freeze(Object.assign({}, base, {
      crearPuenteConfiguracion: crearPuenteSeguro,
    }));
  }
})(window);
</script>`;

/**
 * Rutas de plugins del panel admin.
 *
 * CACHE-INVALIDATION (01/10/2026):
 *   Todos los handlers que escriben en `plugins`, `plugins_config`
 *   o `acciones` (las que empiezan con "plugin:") llaman a
 *   `invalidacionCaches?.invalidar(...)` al final. Eso notifica a
 *   cerebro (:4000) y vexIA (:3000) para que invaliden sus
 *   caches (TTL 30s) y no sirvan datos viejos.
 *
 *   Firma: (app, db, rutas, invalidacionCaches, bandeja).
 */
module.exports = function registrarRutasPlugins(app, db, rutas, invalidacionCaches, bandeja, gestorCsrf) {
    const PLUGINS_DIR = rutas.PLUGINS_DIR;
    if (!fs.existsSync(PLUGINS_DIR)) fs.mkdirSync(PLUGINS_DIR, { recursive: true });

    // Las mutaciones de plugins pueden instalar paquetes y ejecutar código:
    // exigen el token CSRF de doble envío, no sólo Host/Origin.
    function exigirCsrfPlugin(req, res, next) {
        if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
        if (!gestorCsrf || !gestorCsrf.validar(req)) {
            return res.status(403).json({
                error: "Token CSRF inválido o ausente.",
                code: "csrf_invalido",
            });
        }
        return next();
    }
    app.use("/api/plugins", exigirCsrfPlugin);

    // Los términos también se exigen en el servidor: la comprobación del
    // cliente no protege a quien llame la API directamente.
    function terminosAceptados() {
        try {
            return !!db.prepare(
                "SELECT 1 FROM plugins_terminos WHERE version = ?"
            ).get(TERMINOS_VERSION);
        } catch {
            return false;
        }
    }

    function exigirTerminos(req, res, next) {
        if (!terminosAceptados()) {
            return res.status(403).json({
                error: "Hay que aceptar los términos de plugins antes de instalar.",
                code: "terminos_no_aceptados",
            });
        }
        return next();
    }

    // Los cambios de ciclo de vida también dejan constancia en la bandeja.
    // La clave incluye el minuto para agrupar eventos repetidos del mismo
    // plugin sin perder avisos de acciones distintas.
    function notificarPlugin(id, tituloClave, nombre, nivel) {
        if (!bandeja || typeof bandeja.emitir !== "function") return;
        bandeja.emitir({
            tipo: "plugin",
            origen_id: id,
            clave_dedup: `plugin:${tituloClave}:${id}:${Math.floor(Date.now() / 60000)}`,
            titulo_clave: tituloClave,
            params: { nombre: nombre || id },
            nivel: nivel || "info",
            destino: "plugins",
        });
    }

    const REGISTRAR_SCRIPT = path.join(rutas.DB_DIR, "registrar_plugin.js");

    const TERMINOS_VERSION = "1.0";
    const TERMINOS_PATH = path.join(rutas.ROOT, "DISCLAIMER_PLUGINS.md");

    const uploadZip = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 10 },
    });

    // Un ZIP de plugin se instala y se ejecuta: nunca se extrae directamente
    // sobre la carpeta vigente. Estos límites cortan las bombas de
    // descompresión (muchas entradas o bytes expandidos desproporcionados).
    const ZIP_MAX_ENTRADAS = 5000;
    const ZIP_MAX_BYTES_EXPANDIDOS = 256 * 1024 * 1024;

    // ------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------
    function idCarpetaValido(id) {
        return typeof id === "string" && /^[a-z0-9][a-z0-9._-]{0,100}$/i.test(id);
    }

    // Normaliza el nombre de una entrada del ZIP y rechaza cualquier ruta
    // que pueda escapar del directorio de extracción o crear nombres
    // problemáticos en Windows (unidades, `..`, caracteres reservados).
    function normalizarEntradaZip(nombre) {
        const crudo = String(nombre || "").replace(/\\/g, "/").trim();
        if (!crudo || crudo.startsWith("/") || /^[a-z]:\//i.test(crudo)) return null;
        const partes = crudo.split("/").filter((parte) => parte && parte !== ".");
        if (!partes.length || partes.some((parte) => parte === "..")) return null;
        for (const parte of partes) {
            if (/[<>:"|?*\x00-\x1f]/.test(parte)) return null;
            if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(parte)) return null;
            if (parte.endsWith(".") || parte.endsWith(" ")) return null;
        }
        return partes.join("/");
    }

    // Los ZIP creados en Unix guardan el modo del archivo en los bits altos
    // de los atributos externos. Un symlink dentro del plugin podría apuntar
    // fuera de su carpeta, así que se rechaza antes de escribir nada.
    function esEntradaSymlink(entry) {
        const atributos = Number(entry?.header?.attr || 0);
        const modo = (atributos >>> 16) & 0xffff;
        return (modo & 0o170000) === 0o120000;
    }

    // Extrae entrada por entrada, validando rutas, duplicados y tamaños
    // declarados y reales. Devuelve un resultado uniforme para responder.
    function extraerZipSeguro(zip, destino) {
        let entradas;
        try {
            entradas = zip.getEntries();
        } catch (error) {
            return { ok: false, status: 400, error: "El .zip no se pudo leer: " + error.message };
        }
        if (!entradas.length) {
            return { ok: false, status: 400, error: "El .zip está vacío." };
        }
        if (entradas.length > ZIP_MAX_ENTRADAS) {
            return {
                ok: false,
                status: 413,
                error: `El .zip supera el límite de ${ZIP_MAX_ENTRADAS} entradas.`,
            };
        }

        let totalDeclarado = 0;
        let totalEscrito = 0;
        const vistos = new Set();
        for (const entrada of entradas) {
            if (esEntradaSymlink(entrada)) {
                return { ok: false, status: 400, error: "El .zip contiene enlaces simbólicos, que no están permitidos." };
            }
            const relativa = normalizarEntradaZip(entrada.entryName);
            if (!relativa) {
                return { ok: false, status: 400, error: `Entrada de .zip inválida: "${entrada.entryName}".` };
            }
            const clave = relativa.toLowerCase();
            if (vistos.has(clave)) {
                return { ok: false, status: 400, error: `El .zip repite la entrada "${relativa}".` };
            }
            vistos.add(clave);
            const tamano = Number(entrada.header?.size || 0);
            if (!Number.isFinite(tamano) || tamano < 0) {
                return { ok: false, status: 400, error: "El .zip declara un tamaño inválido." };
            }
            totalDeclarado += tamano;
            if (totalDeclarado > ZIP_MAX_BYTES_EXPANDIDOS) {
                return {
                    ok: false,
                    status: 413,
                    error: "El contenido expandido del .zip supera el límite permitido.",
                };
            }
        }

        try {
            for (const entrada of entradas) {
                const relativa = normalizarEntradaZip(entrada.entryName);
                // Metadatos que agrega macOS al comprimir: no forman parte
                // del plugin y sólo ensuciarían la carpeta instalada.
                if (relativa === ".DS_Store" || relativa.startsWith("__MACOSX/")) continue;
                const absoluta = path.join(destino, ...relativa.split("/"));
                if (entrada.isDirectory) {
                    fs.mkdirSync(absoluta, { recursive: true });
                    continue;
                }
                fs.mkdirSync(path.dirname(absoluta), { recursive: true });
                const datos = entrada.getData();
                totalEscrito += datos.length;
                if (totalEscrito > ZIP_MAX_BYTES_EXPANDIDOS) {
                    return {
                        ok: false,
                        status: 413,
                        error: "El contenido expandido del .zip supera el límite permitido.",
                    };
                }
                // `wx`: si dos entradas normalizan al mismo nombre, falla en
                // lugar de sobrescribir silenciosamente.
                fs.writeFileSync(absoluta, datos, { flag: "wx" });
            }
        } catch (error) {
            return { ok: false, status: 400, error: "No se pudo extraer el .zip: " + error.message };
        }
        return { ok: true };
    }

    // Acepta el formato plano (package.json en la raíz) y también el ZIP
    // con una única carpeta contenedora, que es habitual al comprimir un
    // plugin desde el Explorador de Windows.
    function resolverRaizPlugin(directorio) {
        if (fs.existsSync(path.join(directorio, "package.json"))) return directorio;
        let items;
        try {
            items = fs.readdirSync(directorio, { withFileTypes: true })
                .filter((item) => item.name !== "__MACOSX" && item.name !== ".DS_Store");
        } catch {
            return null;
        }
        if (items.length !== 1 || !items[0].isDirectory()) return null;
        const subcarpeta = path.join(directorio, items[0].name);
        return fs.existsSync(path.join(subcarpeta, "package.json")) ? subcarpeta : null;
    }

    // Reemplaza la carpeta vigente por la ya validada, conservando la
    // anterior como respaldo hasta que el registro termine bien.
    async function reemplazarCarpetaPlugin(origen, destino, idCarpeta) {
        const respaldo = path.join(
            PLUGINS_DIR, `.respaldo-${idCarpeta}-${Date.now()}-${process.pid}`
        );
        const existia = fs.existsSync(destino);
        if (existia) await fsPromises.rename(destino, respaldo);
        try {
            await fsPromises.rename(origen, destino);
            return { ok: true, respaldo: existia ? respaldo : null };
        } catch (error) {
            if (existia) {
                try { await fsPromises.rename(respaldo, destino); } catch { /* se informa abajo */ }
            }
            return { ok: false, error };
        }
    }

    async function restaurarCarpetaPlugin(destino, respaldo) {
        await fsPromises.rm(destino, { recursive: true, force: true });
        if (respaldo && fs.existsSync(respaldo)) {
            await fsPromises.rename(respaldo, destino);
        }
    }

    function correrRegistrarPlugin(idCarpeta, { oficial = false } = {}) {
        if (!idCarpetaValido(idCarpeta)) {
            return Promise.resolve({ ok: false, salida: "Identificador de carpeta de plugin inválido." });
        }
        return new Promise((resolve) => {
            const args = [REGISTRAR_SCRIPT, idCarpeta];
            if (oficial) args.push("--oficial");
            const hijo = spawn(rutas.nodeBin(), args, { cwd: rutas.ROOT, shell: false });
            let salida = "";
            hijo.stdout.on("data", (d) => { salida += d.toString(); });
            hijo.stderr.on("data", (d) => { salida += d.toString(); });
            hijo.on("close", (code) => resolve({ ok: code === 0, salida: salida.trim() }));
            hijo.on("error", (err) => resolve({ ok: false, salida: err.message }));
        });
    }

    // Valida un especificador npm (nombre, opcionalmente con scope y versión).
    // Impide que el texto del usuario llegue con ; & | ` $ > < " ' o .. a un
    // spawn con shell, que era una inyección de comandos.
    function validarEspecificadorNpm(spec) {
        const s = String(spec || "").trim();
        if (!s || s.length > 214) return null;
        if (s.includes("..") || /[\s;&|`$<>"'\\]/.test(s)) return null;
        // @scope/nombre@version  o  nombre@version  o  nombre
        if (!/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)?(@[a-z0-9^~<>=*.+-]+)?$/i.test(s)) {
            return null;
        }
        return s;
    }

    // Los plugins se instalan sin ejecutar lifecycle scripts (postinstall,
    // etc.). Un paquete de npm podía ejecutar código arbitrario durante la
    // instalación; si un plugin legítimo necesita scripts, el usuario puede
    // habilitarlo explícitamente con VEXI_PLUGINS_PERMITIR_SCRIPTS=1.
    function argumentosNpmInstall(extra = []) {
        const args = ["install", ...extra];
        if (process.env.VEXI_PLUGINS_PERMITIR_SCRIPTS !== "1") {
            args.push("--ignore-scripts");
        }
        return args;
    }

    function npmInstall(especificador) {
        const spec = validarEspecificadorNpm(especificador);
        if (!spec) {
            return Promise.resolve({ ok: false, salida: "Nombre de paquete npm inválido." });
        }
        return new Promise((resolve) => {
            const hijo = crearProcesoNpm(argumentosNpmInstall(["--no-save", spec]), {
                cwd: PLUGINS_DIR,
                windowsHide: true,
                timeout: 300000,
            });
            let salida = "";
            hijo.stdout.on("data", (d) => { salida += d.toString(); });
            hijo.stderr.on("data", (d) => { salida += d.toString(); });
            hijo.on("close", (code) => resolve({ ok: code === 0, salida: salida.trim() }));
            hijo.on("error", (err) => resolve({ ok: false, salida: err.message }));
        });
    }

    async function borrarCarpetaPlugin(idCarpeta) {
        const carpeta = path.join(PLUGINS_DIR, idCarpeta);
        const npmTarget = path.join(PLUGINS_DIR, "node_modules", idCarpeta);
        await fsPromises.rm(carpeta, { recursive: true, force: true });
        await fsPromises.rm(npmTarget, { recursive: true, force: true });
    }

    function cargarPlugin(id) {
        return db.prepare("SELECT * FROM plugins WHERE id = ?").get(id) || null;
    }

    function parseJSONSeguro(txt, fallback) {
        if (!txt) return fallback;
        try { return JSON.parse(txt); } catch { return fallback; }
    }

    const MASCARA_SECRETO = "••••••••";

    function enmascararSecreto(valor) {
        if (valor === null || valor === undefined || valor === "") return "";
        // No devolvemos ni los últimos caracteres: una máscara no debe
        // convertir un secreto parcial en otro dato utilizable.
        return MASCARA_SECRETO;
    }

    function esSecretoEnmascarado(valor) {
        if (typeof valor !== "string") return false;
        // Se acepta la máscara nueva y la forma legacy "••••abcd" que
        // todavía pueden enviar clientes antiguos, sin tratar como máscara
        // cualquier otro valor arbitrario.
        return /^••••.{0,4}$/.test(valor);
    }

    function camposSecretosDe(idPlugin, schema) {
        const passwords = new Set(
            (Array.isArray(schema) ? schema : [])
                .filter((campo) => campo?.type === "password")
                .map((campo) => campo.key)
                .filter((clave) => typeof clave === "string")
        );
        return new Set([...passwords, ...leerSecretFields(idPlugin)]);
    }

    function esquemaSinSecretos(schema, secretFields) {
        if (!Array.isArray(schema)) return schema;
        return schema.map((campo) => {
            if (!campo || typeof campo !== "object") return campo;
            if (!secretFields.has(campo.key) || !Object.prototype.hasOwnProperty.call(campo, "default")) {
                return campo;
            }
            const copia = { ...campo };
            delete copia.default;
            return copia;
        });
    }

    // Los plugins con settings.html pueden declarar claves secretas aunque no
    // usen configSchema. Se leen del manifiesto vivo: no hace falta ampliar el
    // esquema de la base ni guardar otra copia que pueda quedar desincronizada.
    function leerSecretFields(idPlugin) {
        if (!idCarpetaValido(idPlugin)) return [];
        try {
            const pkgPath = path.join(PLUGINS_DIR, idPlugin, "package.json");
            if (!fs.existsSync(pkgPath)) return [];
            const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
            const manifiesto = pkg.vexiPlugin || pkg.jarvisPlugin;
            const fields = manifiesto?.secretFields;
            if (!Array.isArray(fields)) return [];

            const claves = new Set();
            for (const field of fields) {
                if (typeof field !== "string") continue;
                const clave = field.trim();
                if (!/^[a-zA-Z0-9_.-]{1,100}$/.test(clave)) continue;
                claves.add(clave);
            }
            return [...claves];
        } catch {
            return [];
        }
    }

    let validadorN8nCache;
    function obtenerValidadorN8n() {
        if (validadorN8nCache !== undefined) return validadorN8nCache;
        try {
            const modulo = require(path.join(PLUGINS_DIR, "n8n", "index.js"));
            validadorN8nCache = typeof modulo.validarConfiguracionN8n === "function"
                ? modulo.validarConfiguracionN8n
                : null;
        } catch {
            validadorN8nCache = null;
        }
        return validadorN8nCache;
    }

    function leerConfiguracionGuardada(idPlugin) {
        const filas = db.prepare(
            "SELECT clave, valor FROM plugins_config WHERE plugin_id = ?"
        ).all(idPlugin);
        const config = {};
        for (const fila of filas) config[fila.clave] = fila.valor;
        return config;
    }

    function normalizarValorConfigN8n(idPlugin, clave, valor) {
        // El motor consume strings desde SQLite. Los arrays admitidos por n8n
        // se serializan de forma explícita para no producir "[object Object]".
        if (idPlugin === "n8n"
            && (clave === "workflows" || clave === "allowed_origins")
            && Array.isArray(valor)) {
            return JSON.stringify(valor);
        }
        return valor;
    }

    function insertarPuenteSeguro(html) {
        // El reemplazo debe quedar después de plugin-settings-i18n.js: en ese
        // momento el plugin conserva las traducciones, pero usa nuestro
        // MessageChannel en lugar del handshake con origen comodín.
        const scriptI18n = /(<script\b[^>]*\bsrc=["']\/plugin-settings-i18n\.js(?:\?[^"']*)?["'][^>]*>\s*<\/script>)/i;
        if (!scriptI18n.test(html)) return html;
        return html.replace(scriptI18n, (match) => `${match}\n${PUENTE_PLUGIN_SEGURO}`);
    }

    // Lee el nombre npm real del package.json local del plugin.
    function obtenerNombreNpm(idCarpeta) {
        try {
            const pkgPath = path.join(PLUGINS_DIR, idCarpeta, "package.json");
            if (fs.existsSync(pkgPath)) {
                const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
                if (pkg.name && typeof pkg.name === "string") return pkg.name;
            }
        } catch {}
        return idCarpeta;
    }

    // ¿Vino este plugin de npm? Se asume que sí si existe el junction
    // plugins/node_modules/<id>.
    function esPluginDeNpm(idPlugin) {
        const target = path.join(PLUGINS_DIR, "node_modules", idPlugin);
        try {
            return fs.existsSync(target) && fs.statSync(target).isDirectory();
        } catch {
            return false;
        }
    }

    // ------------------------------------------------------------
    // Análisis de seguridad de un paquete npm (§7.2)
    // ------------------------------------------------------------

    function obtenerMetadataNpm(paquete) {
        const spec = validarEspecificadorNpm(paquete);
        if (!spec) return Promise.resolve(null);
        return new Promise((resolve) => {
            const hijo = crearProcesoNpm(["view", spec, "--json"], {
                cwd: PLUGINS_DIR,
                windowsHide: true,
                timeout: 60000,
            });
            let salida = "";
            hijo.stdout.on("data", (d) => { salida += d.toString(); });
            hijo.stderr.on("data", (d) => { salida += d.toString(); });
            hijo.on("close", (code) => {
                if (code !== 0) return resolve(null);
                try { resolve(JSON.parse(salida)); }
                catch { resolve(null); }
            });
            hijo.on("error", () => resolve(null));
        });
    }

    // Ejecuta `npm audit` en un directorio con lockfile. El código de salida
    // 1 significa "hay vulnerabilidades", no "el comando falló": se interpreta
    // el JSON y sólo se considera error si no trae el bloque metadata.
    function ejecutarNpmAudit(cwd) {
        return new Promise((resolve) => {
            const audit = crearProcesoNpm(["audit", "--json"], {
                cwd,
                windowsHide: true,
                timeout: 120000,
            });
            let out = "";
            let err = "";
            audit.stdout.on("data", (d) => { out += d.toString(); });
            audit.stderr.on("data", (d) => { err += d.toString(); });
            audit.on("close", (code) => {
                let data;
                try { data = JSON.parse(out); }
                catch {
                    return resolve({
                        ok: false,
                        error: "npm audit no devolvió JSON válido" +
                            (err.trim() ? ": " + err.trim() : ""),
                    });
                }
                if (!data || typeof data !== "object" || !data.metadata?.vulnerabilities) {
                    return resolve({
                        ok: false,
                        error: data?.error?.summary || data?.error?.detail ||
                            "npm audit no pudo analizar el paquete" +
                            (err.trim() ? ": " + err.trim() : ""),
                    });
                }
                const vulns = data.metadata.vulnerabilities;
                resolve({
                    ok: true,
                    exitCode: code,
                    criticas: (vulns.critical || 0) + (vulns.high || 0),
                    moderadas: vulns.moderate || 0,
                    bajas: vulns.low || 0,
                    total: vulns.total || 0,
                    detalle: data.vulnerabilities || {},
                });
            });
            audit.on("error", (e) => resolve({ ok: false, error: e.message }));
        });
    }

    function auditarPaquete(paquete) {
        const spec = validarEspecificadorNpm(paquete);
        if (!spec) {
            return Promise.resolve({ ok: false, error: "Nombre de paquete npm inválido." });
        }
        return new Promise((resolve) => {
            const tmpDir = path.join(PLUGINS_DIR, ".audit-tmp-" + Date.now());
            fs.mkdirSync(tmpDir, { recursive: true });
            // Sin package.json propio, npm puede resolver hacia arriba y
            // auditar otro proyecto (o los propios módulos de npm). El archivo
            // vacío ancla el árbol al paquete que se quiere analizar.
            fs.writeFileSync(
                path.join(tmpDir, "package.json"),
                JSON.stringify({ name: "vexi-audit", version: "1.0.0", private: true }),
                "utf8"
            );

            const cleanup = () => {
                try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
            };

            // --package-lock-only resuelve el árbol completo sin instalar ni
            // ejecutar scripts; el audit posterior analiza ese mismo árbol.
            const install = crearProcesoNpm(argumentosNpmInstall([
                "--package-lock-only", "--no-audit", "--no-fund", spec,
            ]), {
                cwd: tmpDir,
                windowsHide: true,
                timeout: 300000,
            });
            let err = "";
            install.stderr.on("data", (d) => { err += d.toString(); });
            install.on("close", async (code) => {
                if (code !== 0) {
                    cleanup();
                    return resolve({ ok: false, error: "npm install falló: " + err.trim() });
                }
                const resultado = await ejecutarNpmAudit(tmpDir);
                cleanup();
                resolve(resultado);
            });
            install.on("error", (e) => {
                cleanup();
                resolve({ ok: false, error: e.message });
            });
        });
    }

    function auditarDirectorio(dir) {
        if (!fs.existsSync(path.join(dir, "package-lock.json"))) {
            // Sin lockfile no hay árbol resuelto que auditar. Se rechaza en
            // lugar de aceptar un paquete que podría traer dependencias
            // vulnerables sin pasar por la comprobación.
            return Promise.resolve({
                ok: false,
                error: "El paquete no generó package-lock.json; no se puede auditar.",
            });
        }
        return ejecutarNpmAudit(dir);
    }

    // Mensaje uniforme para las rutas que instalan: sin auditoría fiable no
    // se instala, y cualquier vulnerabilidad high/critical bloquea el alta.
    function respuestaAuditoria(auditoria) {
        if (!auditoria.ok) {
            return {
                status: 502,
                body: { error: "No se pudo auditar el paquete antes de instalarlo: " + auditoria.error },
            };
        }
        if (auditoria.criticas > 0) {
            return {
                status: 403,
                body: {
                    error: `El paquete tiene ${auditoria.criticas} vulnerabilidad(es) ` +
                        "alta(s) o crítica(s); la instalación quedó bloqueada.",
                    audit: auditoria,
                },
            };
        }
        return null;
    }

    function detectarPatronesRiesgo(carpetaPlugin) {
        const patrones = [
            { nombre: "eval(", regex: /\beval\s*\(/g, nivel: "alto" },
            { nombre: "new Function(", regex: /new\s+Function\s*\(/g, nivel: "alto" },
            { nombre: "shell: true", regex: /shell\s*:\s*true/g, nivel: "alto" },
            { nombre: "child_process.exec", regex: /child_process.*\bexec\b|require\(['"]child_process['"]\)\.exec/g, nivel: "medio" },
            { nombre: "process.env completo", regex: /JSON\.stringify\s*\(\s*process\.env\s*\)/g, nivel: "medio" },
            { nombre: "Buffer.from base64", regex: /Buffer\.from\([^,]+,\s*['"]base64['"]\)/g, nivel: "medio" },
        ];

        const hallazgos = [];

        function escanear(dir) {
            let items;
            try { items = fs.readdirSync(dir, { withFileTypes: true }); }
            catch { return; }

            for (const item of items) {
                if (item.name === "node_modules" || item.name === ".git") continue;
                const full = path.join(dir, item.name);

                if (item.isDirectory()) {
                    escanear(full);
                    continue;
                }

                if (!/\.(js|cjs|mjs)$/i.test(item.name)) continue;

                let contenido;
                try { contenido = fs.readFileSync(full, "utf8"); }
                catch { continue; }

                for (const p of patrones) {
                    const matches = contenido.match(p.regex);
                    if (matches && matches.length) {
                        hallazgos.push({
                            archivo: path.relative(carpetaPlugin, full).replace(/\\/g, "/"),
                            patron: p.nombre,
                            nivel: p.nivel,
                            ocurrencias: matches.length,
                        });
                    }
                }
            }
        }

        escanear(carpetaPlugin);
        return hallazgos;
    }

    // ------------------------------------------------------------
    // ACTUALIZACIONES — helpers
    // ------------------------------------------------------------
    function obtenerUltimaVersionNpm(paquete) {
        // El nombre puede venir del package.json de un plugin: se valida
        // igual que un especificador que llega por la API para que nunca
        // se cuele en la línea de comandos del fallback con shell.
        const spec = validarEspecificadorNpm(paquete);
        if (!spec) return Promise.resolve({ ok: false, error: "Nombre npm inválido" });
        return new Promise((resolve) => {
            const hijo = crearProcesoNpm(["view", spec, "version"], {
                cwd: PLUGINS_DIR,
                windowsHide: true,
                timeout: 60000,
            });
            let salida = "";
            hijo.stdout.on("data", (d) => { salida += d.toString(); });
            hijo.stderr.on("data", (d) => { salida += d.toString(); });
            hijo.on("close", (code) => {
                if (code !== 0) return resolve({ ok: false, error: salida.trim() });
                const version = salida.trim().split(/\s+/).pop();
                resolve({ ok: true, version });
            });
            hijo.on("error", (err) => resolve({ ok: false, error: err.message }));
        });
    }

    function esVersionMayor(nueva, actual) {
        const parse = (v) => String(v || "0.0.0").split(".").map(n => parseInt(n, 10) || 0);
        const a = parse(actual);
        const b = parse(nueva);
        for (let i = 0; i < 3; i++) {
            if ((b[i] || 0) > (a[i] || 0)) return true;
            if ((b[i] || 0) < (a[i] || 0)) return false;
        }
        return false;
    }

    // ------------------------------------------------------------
    // TÉRMINOS Y CONDICIONES (§7.6)
    // ------------------------------------------------------------
    app.get("/api/plugins/terminos", (req, res) => {
        let texto = "";
        try { texto = fs.readFileSync(TERMINOS_PATH, "utf8"); } catch {}
        const fila = db.prepare(
            "SELECT version, aceptado_en FROM plugins_terminos WHERE version = ?"
        ).get(TERMINOS_VERSION);
        res.json({
            version: TERMINOS_VERSION,
            aceptado: !!fila,
            aceptado_en: fila?.aceptado_en || null,
            texto,
        });
    });

    app.post("/api/plugins/terminos", (req, res) => {
        const version = (req.body?.version || "").toString().trim();
        if (version !== TERMINOS_VERSION) {
            return res.status(400).json({ error: "Versión de términos desactualizada" });
        }
        db.prepare(
            "INSERT OR REPLACE INTO plugins_terminos (version, aceptado_en) VALUES (?, datetime('now'))"
        ).run(version);
        res.json({ ok: true, version });
    });

    // ------------------------------------------------------------
    // LISTA DE BLOQUEADOS (§7.2)
    // ------------------------------------------------------------
    app.get("/api/plugins/bloqueados", (req, res) => {
        const filas = db.prepare("SELECT * FROM plugins_bloqueados ORDER BY bloqueado_en DESC").all();
        res.json(filas);
    });

    app.post("/api/plugins/bloqueados", (req, res) => {
        const paquete = (req.body?.paquete || "").toString().trim();
        const motivo = (req.body?.motivo || "").toString().trim();
        if (!paquete) return res.status(400).json({ error: "Falta el nombre del paquete" });

        db.prepare(`
            INSERT INTO plugins_bloqueados (paquete, motivo, bloqueado_en)
            VALUES (?, ?, datetime('now'))
            ON CONFLICT(paquete) DO UPDATE SET
                motivo = excluded.motivo,
                bloqueado_en = datetime('now')
        `).run(paquete, motivo || null);

        res.json({ ok: true, paquete });
    });

    app.delete("/api/plugins/bloqueados/:paquete", (req, res) => {
        const info = db.prepare("DELETE FROM plugins_bloqueados WHERE paquete = ?").run(req.params.paquete);
        if (info.changes === 0) return res.status(404).json({ error: "No estaba bloqueado" });
        res.json({ ok: true });
    });

    // ------------------------------------------------------------
    // ANÁLISIS PREVIO A INSTALAR
    // ------------------------------------------------------------
    app.post("/api/plugins/analizar", async (req, res) => {
        const paquete = (req.body?.paquete || "").toString().trim();
        if (!paquete) return res.status(400).json({ error: "Falta el nombre del paquete" });

        const bloqueado = db.prepare(
            "SELECT motivo, bloqueado_en FROM plugins_bloqueados WHERE paquete = ?"
        ).get(paquete);

        if (bloqueado) {
            return res.json({
                ok: true,
                paquete,
                bloqueado: true,
                motivo: bloqueado.motivo,
                bloqueado_en: bloqueado.bloqueado_en,
            });
        }

        const meta = await obtenerMetadataNpm(paquete);
        const audit = await auditarPaquete(paquete);

        res.json({
            ok: true,
            paquete,
            bloqueado: false,
            metadata: meta ? {
                version: meta.version,
                description: meta.description,
                author: meta.author,
                license: meta.license,
                homepage: meta.homepage,
                keywords: meta.keywords,
            } : null,
            audit,
        });
    });

    // ------------------------------------------------------------
    // ACTUALIZACIONES
    // ------------------------------------------------------------
    app.post("/api/plugins/check-updates", async (req, res) => {
        const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
        if (!ids.length) return res.json({ updates: {} });

        const updates = {};

        await Promise.all(ids.map(async (id) => {
            const plugin = db.prepare("SELECT version FROM plugins WHERE id = ?").get(id);
            if (!plugin) {
                updates[id] = { esNpm: false };
                return;
            }

            if (!esPluginDeNpm(id)) {
                updates[id] = { esNpm: false };
                return;
            }

            const nombreNpm = obtenerNombreNpm(id);
            const r = await obtenerUltimaVersionNpm(nombreNpm);

            if (!r.ok) {
                updates[id] = {
                    esNpm: true,
                    actual: plugin.version,
                    error: r.error || "No se pudo consultar npm",
                };
                return;
            }

            updates[id] = {
                esNpm: true,
                actual: plugin.version,
                ultima: r.version,
                hayUpdate: esVersionMayor(r.version, plugin.version),
            };
        }));

        res.json({ updates });
    });

    app.post("/api/plugins/:id/actualizar", exigirTerminos, async (req, res) => {
        const id = req.params.id;
        if (!idCarpetaValido(id)) {
            return res.status(400).json({ error: "ID de plugin inválido" });
        }

        const plugin = db.prepare("SELECT id, version, origen FROM plugins WHERE id = ?").get(id);
        if (!plugin) return res.status(404).json({ error: "No existe ese plugin" });

        if (!esPluginDeNpm(id)) {
            return res.status(400).json({
                error: "Este plugin no vino de npm (fue instalado por .zip). Actualizalo subiendo un .zip nuevo.",
            });
        }

        const nombreNpm = validarEspecificadorNpm(obtenerNombreNpm(id));
        if (!nombreNpm) {
            return res.status(400).json({
                error: "El package.json del plugin tiene un nombre npm inválido.",
            });
        }

        const auditoriaPrevia = await auditarPaquete(`${nombreNpm}@latest`);
        const bloqueo = respuestaAuditoria(auditoriaPrevia);
        if (bloqueo) return res.status(bloqueo.status).json(bloqueo.body);

        const installRes = await new Promise((resolve) => {
            const hijo = crearProcesoNpm(argumentosNpmInstall([`${nombreNpm}@latest`, "--no-save"]), {
                cwd: PLUGINS_DIR,
                windowsHide: true,
                timeout: 300000,
            });
            let salida = "";
            hijo.stdout.on("data", (d) => { salida += d.toString(); });
            hijo.stderr.on("data", (d) => { salida += d.toString(); });
            hijo.on("close", (code) => resolve({ ok: code === 0, salida: salida.trim() }));
            hijo.on("error", (err) => resolve({ ok: false, salida: err.message }));
        });

        if (!installRes.ok) {
            return res.status(500).json({
                error: "npm install falló",
                salida: installRes.salida,
            });
        }

        const args = [REGISTRAR_SCRIPT, id];
        if (plugin.origen === "oficial") args.push("--oficial");

        const regRes = await new Promise((resolve) => {
            const hijo = spawn(rutas.nodeBin(), args, { cwd: rutas.ROOT, shell: false });
            let salida = "";
            hijo.stdout.on("data", (d) => { salida += d.toString(); });
            hijo.stderr.on("data", (d) => { salida += d.toString(); });
            hijo.on("close", (code) => resolve({ ok: code === 0, salida: salida.trim() }));
            hijo.on("error", (err) => resolve({ ok: false, salida: err.message }));
        });

        if (!regRes.ok) {
            return res.status(400).json({
                error: "El paquete se actualizó pero no se pudo re-registrar",
                salida: regRes.salida,
            });
        }

        const nuevaVersion = db.prepare("SELECT version FROM plugins WHERE id = ?").get(id)?.version;

        invalidacionCaches?.invalidar("plugin:actualizar");
        notificarPlugin(id, "bandeja.plugin.actualizado", plugin?.nombre || id);

        res.json({
            ok: true,
            id,
            version_anterior: plugin.version,
            version_nueva: nuevaVersion,
            salida: regRes.salida,
        });
    });

    // ------------------------------------------------------------
    // TIENDA
    // ------------------------------------------------------------
    app.get("/api/plugins/tienda/buscar", async (req, res) => {
        const texto = (req.query.q || "").toString().trim();
        const termino = texto ? `${texto} keywords:jarvis-plugin` : "keywords:jarvis-plugin";
        const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(termino)}&size=20`;
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);
            const r = await fetch(url, { signal: controller.signal });
            clearTimeout(timer);
            const data = await r.json();

            const bloqueados = new Set(
                db.prepare("SELECT paquete FROM plugins_bloqueados").all().map(f => f.paquete)
            );

            const resultados = (data.objects || [])
                .filter(o => !bloqueados.has(o.package.name))
                .map((o) => ({
                    nombre: o.package.name,
                    version: o.package.version,
                    descripcion: o.package.description,
                    autor: o.package.author?.name,
                    enlace: o.package.links?.npm,
                }));

            res.json(resultados);
        } catch (error) {
            res.status(502).json({ error: "No se pudo consultar npm: " + error.message });
        }
    });

    app.post("/api/plugins/instalar", exigirTerminos, async (req, res) => {
        const paquete = (req.body?.paquete || "").toString().trim();
        if (!paquete) return res.status(400).json({ error: "Falta el nombre del paquete" });

        const bloqueado = db.prepare("SELECT motivo FROM plugins_bloqueados WHERE paquete = ?").get(paquete);
        if (bloqueado) {
            return res.status(403).json({
                error: `El paquete "${paquete}" está en la lista de bloqueo local${bloqueado.motivo ? ": " + bloqueado.motivo : ""}`,
            });
        }

        const nombreBase = paquete.split("@")[paquete.startsWith("@") ? 1 : 0].split("/").pop();
        if (!idCarpetaValido(nombreBase)) {
            return res.status(400).json({ error: `Nombre de paquete inválido: "${paquete}"` });
        }

        // Auditar el árbol resuelto ANTES de instalar y registrar. npm audit
        // bloquea high/critical; si no se puede auditar, no se instala.
        const auditoriaPrevia = await auditarPaquete(paquete);
        const bloqueo = respuestaAuditoria(auditoriaPrevia);
        if (bloqueo) return res.status(bloqueo.status).json(bloqueo.body);

        const npmRes = await npmInstall(paquete);
        if (!npmRes.ok) {
            return res.status(500).json({ error: "npm install falló", salida: npmRes.salida });
        }

        const origen = path.join(PLUGINS_DIR, "node_modules", nombreBase);
        const destino = path.join(PLUGINS_DIR, nombreBase);
        try {
            if (!fs.existsSync(origen)) {
                return res.status(500).json({ error: `npm install terminó ok pero no se encontró ${origen}` });
            }
            await fsPromises.rm(destino, { recursive: true, force: true });
            try {
                await fsPromises.symlink(origen, destino, "junction");
            } catch {
                await fsPromises.cp(origen, destino, { recursive: true });
            }
        } catch (error) {
            return res.status(500).json({ error: "No se pudo preparar la carpeta del plugin: " + error.message });
        }

        const hallazgos = detectarPatronesRiesgo(destino);

        const reg = await correrRegistrarPlugin(nombreBase, { oficial: !!req.body?.oficial });
        if (!reg.ok) return res.status(400).json({ error: "El plugin se instaló pero no se pudo registrar", salida: reg.salida });

        invalidacionCaches?.invalidar("plugin:instalar");
        notificarPlugin(nombreBase, "bandeja.plugin.instalado", nombreBase);

        res.json({ ok: true, id: nombreBase, salida: reg.salida, hallazgos });
    });

    app.post("/api/plugins/subir", exigirTerminos, uploadZip.single("zip"), async (req, res) => {
        let AdmZip;
        try {
            AdmZip = require("adm-zip");
        } catch {
            return res.status(500).json({ error: 'Falta la dependencia "adm-zip". Corré: npm install adm-zip' });
        }

        if (!req.file) return res.status(400).json({ error: "Falta el archivo .zip" });

        const idCarpeta = (req.body?.idCarpeta || "").toString().trim() || path.basename(req.file.originalname, ".zip");
        if (!idCarpetaValido(idCarpeta)) {
            return res.status(400).json({ error: `Nombre de carpeta inválido: "${idCarpeta}"` });
        }

        const destino = path.join(PLUGINS_DIR, idCarpeta);
        let staging = null;
        let respaldo = null;
        let reemplazado = false;
        try {
            const zip = new AdmZip(req.file.buffer);
            // La extracción ocurre en una carpeta temporal del mismo volumen:
            // el plugin vigente no se toca hasta que todo esté validado.
            staging = await fsPromises.mkdtemp(path.join(PLUGINS_DIR, ".subir-tmp-"));
            const extraccion = extraerZipSeguro(zip, staging);
            if (!extraccion.ok) {
                return res.status(extraccion.status || 400).json({ error: extraccion.error });
            }

            const raiz = resolverRaizPlugin(staging);
            if (!raiz) {
                return res.status(400).json({
                    error: "El .zip debe incluir package.json en la raíz o dentro de una única carpeta contenedora.",
                });
            }

            // El árbol de dependencias del .zip también se instala sin scripts
            // y se audita antes de reemplazar el plugin vigente.
            const install = await new Promise((resolve) => {
                const hijo = crearProcesoNpm(argumentosNpmInstall(["--omit=dev"]), {
                    cwd: raiz,
                    windowsHide: true,
                    timeout: 300000,
                });
                let err = "";
                hijo.stderr.on("data", (d) => { err += d.toString(); });
                hijo.on("close", (code) => resolve({ ok: code === 0, salida: err.trim() }));
                hijo.on("error", (e) => resolve({ ok: false, salida: e.message }));
            });
            if (!install.ok) {
                return res.status(500).json({
                    error: "Falló la instalación de dependencias del .zip",
                    salida: install.salida,
                });
            }

            const auditoria = await auditarDirectorio(raiz);
            const bloqueo = respuestaAuditoria(auditoria);
            if (bloqueo) return res.status(bloqueo.status).json(bloqueo.body);

            const hallazgos = detectarPatronesRiesgo(raiz);

            const reemplazo = await reemplazarCarpetaPlugin(raiz, destino, idCarpeta);
            if (!reemplazo.ok) {
                return res.status(500).json({
                    error: "No se pudo reemplazar la carpeta del plugin: " + reemplazo.error.message,
                });
            }
            reemplazado = true;
            respaldo = reemplazo.respaldo;

            const reg = await correrRegistrarPlugin(idCarpeta, { oficial: !!req.body?.oficial });
            if (!reg.ok) {
                // Si el registro falla, se restaura la versión anterior para
                // no dejar una carpeta nueva que no está dada de alta.
                await restaurarCarpetaPlugin(destino, respaldo);
                respaldo = null;
                reemplazado = false;
                return res.status(400).json({
                    error: "El .zip se validó pero el plugin no se pudo registrar",
                    salida: reg.salida,
                });
            }

            if (respaldo) {
                await fsPromises.rm(respaldo, { recursive: true, force: true }).catch((error) => {
                    console.warn("[plugins] No se pudo borrar el respaldo:", error.message);
                });
                respaldo = null;
            }

            invalidacionCaches?.invalidar("plugin:subir");
            notificarPlugin(idCarpeta, "bandeja.plugin.subido", idCarpeta);

            res.json({ ok: true, id: idCarpeta, salida: reg.salida, hallazgos });
        } catch (error) {
            if (reemplazado) {
                try {
                    await restaurarCarpetaPlugin(destino, respaldo);
                    respaldo = null;
                    reemplazado = false;
                } catch (restauracion) {
                    console.error("[plugins] No se pudo restaurar la carpeta anterior:", restauracion.message);
                }
            }
            return res.status(500).json({ error: "No se pudo instalar el .zip: " + error.message });
        } finally {
            if (staging) {
                await fsPromises.rm(staging, { recursive: true, force: true }).catch(() => {});
            }
        }
    });

    // ------------------------------------------------------------
    // LISTADO / ACCIONES / ACTIVAR / DESACTIVAR / DELETE / RESYNC
    // ------------------------------------------------------------
    app.get("/api/plugins", (req, res) => {
        const filas = db.prepare("SELECT * FROM plugins ORDER BY nombre").all();
        res.json(filas.map((f) => {
            const schema = parseJSONSeguro(f.config_schema, null);
            const secretFields = camposSecretosDe(f.id, schema);
            return {
                ...f,
                permisos: parseJSONSeguro(f.permisos, []),
                config_schema: esquemaSinSecretos(schema, secretFields),
                // Se publican los nombres de campos sensibles, nunca sus
                // valores ni siquiera como default del esquema.
                secretFields: [...secretFields],
            };
        }));
    });

    app.get("/api/plugins/:id/acciones", (req, res) => {
        const filas = db.prepare(`
            SELECT * FROM acciones WHERE comando LIKE ? ORDER BY nombre_accion
        `).all(`plugin:${req.params.id}:%`);
        res.json(filas.map((f) => ({ ...f, frases_ejemplo: parseJSONSeguro(f.frases_ejemplo, []) })));
    });

    app.post("/api/plugins/:id/activar", (req, res) => {
        const plugin = db.prepare("SELECT id, permisos, origen FROM plugins WHERE id = ?").get(req.params.id);
        if (!plugin) return res.status(404).json({ error: "No existe ese plugin" });

        // Los permisos los declara el plugin; Vexi al menos verifica que
        // el contrato sea reconocible y pide confirmación si son sensibles.
        const revision = permisosPlugins.revisarActivacion({
            permisos: parseJSONSeguro(plugin.permisos, []),
            origen: plugin.origen,
        }, {
            confirmarPermisos: req.body?.confirmarPermisos === true,
        });
        if (!revision.ok) {
            const status = revision.requiereConfirmacion ? 400 : 422;
            return res.status(status).json({ ok: false, error: revision.error || revision.pregunta, ...revision });
        }

        const info = db.prepare("UPDATE plugins SET activo = 1, actualizado_en = datetime('now') WHERE id = ?").run(req.params.id);
        if (info.changes === 0) return res.status(404).json({ error: "No existe ese plugin" });
        db.prepare(`UPDATE acciones SET activa = 1 WHERE comando LIKE ?`).run(`plugin:${req.params.id}:%`);

        invalidacionCaches?.invalidar("plugin:activar");
        notificarPlugin(req.params.id, "bandeja.plugin.activado", req.params.id);

        res.json({ ok: true });
    });

    app.post("/api/plugins/:id/desactivar", (req, res) => {
        const info = db.prepare("UPDATE plugins SET activo = 0, actualizado_en = datetime('now') WHERE id = ?").run(req.params.id);
        if (info.changes === 0) return res.status(404).json({ error: "No existe ese plugin" });
        db.prepare(`UPDATE acciones SET activa = 0 WHERE comando LIKE ?`).run(`plugin:${req.params.id}:%`);

        invalidacionCaches?.invalidar("plugin:desactivar");
        notificarPlugin(req.params.id, "bandeja.plugin.desactivado", req.params.id);

        res.json({ ok: true });
    });

    app.delete("/api/plugins/:id", async (req, res) => {
        const id = req.params.id;
        const existe = db.prepare("SELECT id FROM plugins WHERE id = ?").get(id);
        if (!existe) return res.status(404).json({ error: "No existe ese plugin" });
        try {
            db.prepare(`UPDATE acciones SET activa = 0 WHERE comando LIKE ?`).run(`plugin:${id}:%`);
            db.prepare("DELETE FROM plugins WHERE id = ?").run(id);
            await borrarCarpetaPlugin(id);

            invalidacionCaches?.invalidar("plugin:borrar");
            notificarPlugin(id, "bandeja.plugin.borrado", id, "aviso");

            res.json({ ok: true });
        } catch (error) {
            res.status(500).json({ error: "No se pudo desinstalar: " + error.message });
        }
    });

    app.post("/api/plugins/:id/resincronizar", exigirTerminos, async (req, res) => {
        if (!idCarpetaValido(req.params.id)) {
            return res.status(400).json({ error: "Identificador de plugin inválido." });
        }
        const carpeta = path.join(PLUGINS_DIR, req.params.id);
        if (!fs.existsSync(carpeta)) return res.status(404).json({ error: "No existe esa carpeta en plugins/" });
        const hallazgos = detectarPatronesRiesgo(carpeta);
        const reg = await correrRegistrarPlugin(req.params.id);
        if (!reg.ok) return res.status(400).json({ error: "No se pudo resincronizar", salida: reg.salida });

        invalidacionCaches?.invalidar("plugin:resincronizar");
        notificarPlugin(req.params.id, "bandeja.plugin.resincronizado", req.params.id);

        res.json({ ok: true, salida: reg.salida, hallazgos });
    });

    // Abre la carpeta del plugin en el explorador del sistema. La ruta se
    // calcula en el servidor a partir de un id validado: nunca llega una
    // ruta arbitraria desde el navegador.
    app.post("/api/plugins/:id/abrir-carpeta", (req, res) => {
        if (!idCarpetaValido(req.params.id)) {
            return res.status(400).json({ error: "Identificador de plugin inválido." });
        }
        const carpeta = path.join(PLUGINS_DIR, req.params.id);
        try {
            if (!fs.statSync(carpeta).isDirectory()) throw new Error("no es carpeta");
        } catch {
            return res.status(404).json({ error: "No existe esa carpeta en plugins/" });
        }
        const comando = process.platform === "win32"
            ? "explorer.exe"
            : (process.platform === "darwin" ? "open" : "xdg-open");
        try {
            const hijo = spawn(comando, [carpeta], {
                detached: true,
                stdio: "ignore",
                windowsHide: true,
            });
            hijo.on("error", (error) => {
                console.error("[plugins] no se pudo abrir la carpeta:", error.message);
            });
            hijo.unref();
            res.json({ ok: true });
        } catch (error) {
            res.status(500).json({ error: "No se pudo abrir la carpeta: " + error.message });
        }
    });

    // ------------------------------------------------------------
    // §6 — CONFIGURACIÓN DEL PLUGIN
    // ------------------------------------------------------------
    app.get("/api/plugins/:id/config", (req, res) => {
        const plugin = cargarPlugin(req.params.id);
        if (!plugin) return res.status(404).json({ error: "No existe ese plugin" });

        const schema = parseJSONSeguro(plugin.config_schema, null);
        const mode = plugin.settings_mode || null;

        const filas = db.prepare(
            "SELECT clave, valor FROM plugins_config WHERE plugin_id = ?"
        ).all(req.params.id);

        const secretFields = camposSecretosDe(req.params.id, schema);
        const values = {};
        for (const f of filas) {
            values[f.clave] = secretFields.has(f.clave)
                ? enmascararSecreto(f.valor)
                : f.valor;
        }

        res.json({
            settingsMode: mode,
            schema: esquemaSinSecretos(schema, secretFields),
            secretFields: [...secretFields],
            values,
        });
    });

    app.post("/api/plugins/:id/config", (req, res) => {
        const plugin = cargarPlugin(req.params.id);
        if (!plugin) return res.status(404).json({ error: "No existe ese plugin" });

        const body = req.body?.values;
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            return res.status(400).json({
                error: "Se espera { values: { ... } }",
                errorCode: "server.invalidBody",
                errorParams: {},
            });
        }

        const schema = parseJSONSeguro(plugin.config_schema, null);
        const schemaSeguro = Array.isArray(schema) ? schema : [];
        const keysPermitidas = Array.isArray(schema)
            ? new Set(schemaSeguro.map((c) => c.key))
            : null;
        // La allowlist explícita de destinos n8n es parte del contrato de
        // seguridad aunque un esquema legado no la declare.
        if (req.params.id === "n8n" && keysPermitidas) {
            keysPermitidas.add("allowed_origins");
        }
        const definiciones = new Map(schemaSeguro.map((c) => [c.key, c]));
        const secretFields = camposSecretosDe(req.params.id, schema);

        if (Object.keys(body).length > 100) {
            return res.status(400).json({
                error: "Demasiadas claves de configuración (máximo 100)",
                errorCode: "server.tooManyKeys",
                errorParams: {},
            });
        }
        const errores = [];
        for (const [clave, valor] of Object.entries(body)) {
            if (keysPermitidas && !keysPermitidas.has(clave)) continue;
            if (secretFields.has(clave) && esSecretoEnmascarado(valor)) continue;
            const error = validarValorConfig(definiciones.get(clave), clave, valor);
            if (error) errores.push(error);
        }
        if (errores.length) {
            return res.status(400).json({
                error: errores.join(" "),
                errores,
                errorCode: "server.invalidValues",
                errorParams: {},
            });
        }

        // n8n valida en el servidor antes de persistir. La ejecución vuelve a
        // validar, pero así una URL/path inseguro no llega siquiera a quedar
        // guardado como una configuración aparentemente válida.
        if (req.params.id === "n8n") {
            const validador = obtenerValidadorN8n();
            if (!validador) {
                return res.status(503).json({
                    error: "No se pudo validar la configuración de n8n",
                    errorCode: "server.saveFailed",
                    errorParams: {},
                });
            }
            const efectiva = {
                ...leerConfiguracionGuardada(req.params.id),
                ...body,
            };
            const validacion = validador(efectiva);
            if (!validacion.ok) {
                return res.status(400).json({
                    error: "La configuración de n8n no es válida",
                    errores: (validacion.errores || []).map((item) => ({
                        campo: item.field,
                        codigo: item.code,
                    })),
                    errorCode: "server.invalidValues",
                    errorParams: {},
                });
            }
        }

        const upsert = db.prepare(`
            INSERT INTO plugins_config (plugin_id, clave, valor, actualizado_en)
            VALUES (?, ?, ?, datetime('now'))
            ON CONFLICT(plugin_id, clave) DO UPDATE
              SET valor = excluded.valor, actualizado_en = datetime('now')
        `);

        const guardadas = [];
        const ignoradas = [];

        try {
            db.exec("BEGIN");
            for (const [clave, valor] of Object.entries(body)) {
                if (keysPermitidas && !keysPermitidas.has(clave)) {
                    ignoradas.push(clave);
                    continue;
                }
                if (secretFields.has(clave) && esSecretoEnmascarado(valor)) {
                    ignoradas.push(clave);
                    continue;
                }
                const valorNormalizado = normalizarValorConfigN8n(req.params.id, clave, valor);
                const valorTxt = valorNormalizado === null || valorNormalizado === undefined
                    ? null
                    : String(valorNormalizado);
                upsert.run(req.params.id, clave, valorTxt);
                guardadas.push(clave);
            }
            db.exec("COMMIT");
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            return res.status(500).json({
                error: "No se pudo guardar la configuración: " + error.message,
                errorCode: "server.saveFailed",
                errorParams: {},
            });
        }

        invalidacionCaches?.invalidar("plugin:config");
        notificarPlugin(req.params.id, "bandeja.plugin.config", req.params.id);

        res.json({ ok: true, guardadas, ignoradas });
    });

    app.get("/api/plugins/:id/settings", (req, res) => {
        if (!idCarpetaValido(req.params.id)) {
            return res.status(400).send("ID de plugin inválido");
        }
        const plugin = cargarPlugin(req.params.id);
        if (!plugin) return res.status(404).send("Plugin no encontrado");
        if (plugin.settings_mode !== "custom") {
            return res.status(404).send("Este plugin no usa settings.html propio");
        }

        const settingsPath = path.join(PLUGINS_DIR, req.params.id, "settings.html");
        if (!fs.existsSync(settingsPath)) {
            return res.status(404).send("El plugin no incluye settings.html");
        }

        res.setHeader(
            "Content-Security-Policy",
            "default-src 'none'; " +
            "script-src 'self' 'unsafe-inline'; " +
            // Hojas del propio panel: así el plugin usa exactamente los
            // mismos tokens y cambia de tema cuando cambia el panel.
            "style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data:; " +
            "font-src 'self' data:; " +
            "connect-src 'none'; " +
            "form-action 'none'; " +
            "base-uri 'none'; " +
            "frame-ancestors 'self'"
        );
        res.setHeader("X-Content-Type-Options", "nosniff");
        // Cada guardado cambia el HTML del plugin; nunca lo servimos desde caché.
        res.setHeader("Cache-Control", "no-store");

        // Sustituimos los estilos privados de cada plugin por el sistema
        // visual compartido. El HTML del plugin no se modifica en disco; al
        // servirlo, reemplazamos su handshake por un MessageChannel seguro.
        let html = fs.readFileSync(settingsPath, "utf8")
            .replace(/<style[\s\S]*?<\/style>/gi, "")
            .replace("</head>",
                '  <link rel="stylesheet" href="/css/plugin-main.css?v=25">\n' +
                '  <link rel="stylesheet" href="/css/pages/plugin-settings.css?v=26">\n' +
                "</head>");
        html = insertarPuenteSeguro(html);
        res.type("html").send(html);
    });

    // ============================================================
    // DOCUMENTACIÓN DEL PLUGIN — sirve el README.md del plugin
    // ============================================================
    app.get("/api/plugins/:id/readme", (req, res) => {
        const id = req.params.id;
        if (!idCarpetaValido(id)) {
            return res.status(400).json({ error: "ID de plugin inválido" });
        }

        const carpeta = path.join(PLUGINS_DIR, id);
        if (!fs.existsSync(carpeta) || !fs.statSync(carpeta).isDirectory()) {
            return res.status(404).json({ error: "No existe ese plugin" });
        }

        const candidatos = ["README.md", "readme.md", "Readme.md"];
        const readmePath = candidatos
            .map(f => path.join(carpeta, f))
            .find(p => fs.existsSync(p) && fs.statSync(p).isFile());

        if (!readmePath) {
            return res.json({ existe: false, id });
        }

        try {
            const contenido = fs.readFileSync(readmePath, "utf8");
            res.json({
                existe: true,
                id,
                archivo: path.basename(readmePath),
                contenido,
            });
        } catch (e) {
            res.status(500).json({ error: "No se pudo leer el README: " + e.message });
        }
    });
};
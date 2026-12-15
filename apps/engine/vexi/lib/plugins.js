// ============================================================
// PLUGIN SERVICE — carga de plugins + cache de config
//
// Además del require() perezoso de cada plugin, expone:
//   - obtenerConfigPlugin(idPlugin) → { clave: valor } cacheado 30s
//   - obtenerProveedoresConRoles()  → [{...prov, roles: []}] cacheado 30s
//   - obtenerProveedorIntencion()   → proveedor con rol 'intencion' o null
//   - invalidarCache()
//
// Antes actions.js leía plugins_config, proveedores_ia y
// proveedores_roles en CADA llamada a una acción de plugin. Ahora
// se cachean 30s. El cache se invalida solo, no hace falta que el
// panel admin avise.
// ============================================================
const path = require("node:path");
const permisosPlugins = require(path.join(
  __dirname, "..", "..", "..", "..", "private", "admin", "lib", "permisos-plugins"
));
const { crearApiFinanzasParaPlugin } = require(path.join(
  __dirname, "..", "..", "..", "..", "private", "finanzas", "api-plugins"
));
const { crearApiNotificacionesParaPlugin } = require(path.join(
  __dirname, "..", "..", "..", "..", "private", "organizacion", "api-plugins"
));

// `main` viene del package.json del plugin: nunca debe poder escapar de su
// carpeta. Es la misma regla que aplica registrar_plugin.js al registrarlo.
function resolverMainDentroDelPlugin(path, carpeta, main) {
  const declarado = typeof main === "string" && main.trim() ? main.trim() : "index.js";
  if (path.isAbsolute(declarado)) return null;
  const base = path.resolve(carpeta);
  const candidato = path.resolve(base, declarado);
  const relativa = path.relative(base, candidato);
  if (!relativa || relativa.startsWith("..") || path.isAbsolute(relativa)) return null;
  return candidato;
}

function createPluginService({ db, rutas, fs, path, bandeja = null }) {
  const pluginsCache = new Map();

  // ---- Cache de config de plugins ----
  const CACHE_TTL_MS = 30_000;
  const configCache = new Map();   // idPlugin -> { valor, ts }
  const proveedoresCache = { valor: null, ts: 0 };
  const intencionCache = { valor: null, ts: 0 };

  function _expirado(ts) {
    return !ts || (Date.now() - ts) > CACHE_TTL_MS;
  }

  function invalidarCache(idPlugin = null) {
    if (idPlugin) {
      configCache.delete(idPlugin);
      pluginsCache.delete(idPlugin);
    } else {
      configCache.clear();
      pluginsCache.clear();
      proveedoresCache.valor = null;
      proveedoresCache.ts = 0;
      intencionCache.valor = null;
      intencionCache.ts = 0;
    }
    console.log(`[plugins] cache invalidado${idPlugin ? ` (${idPlugin})` : ""}`);
  }

  function parseComandoPlugin(comando) {
    // Un comando del catálogo mal escrito (o editado a mano en la BD) no
    // puede convertirse en una ruta `../` ni en un nombre de acción arbitrario.
    const m = /^plugin:([a-z0-9][a-z0-9_-]{0,63}):([a-zA-Z][a-zA-Z0-9_.:-]{0,79})$/.exec(comando || "");
    return m ? { idPlugin: m[1], nombreAccionPlugin: m[2] } : null;
  }

  /**
   * Fachada financiera derivada SOLO de los permisos válidos del plugin.
   * Los permisos inválidos ya fueron descartados por `clasificar()`.
   */
  function apiFinanzasPara(permisos, opciones = {}) {
    const validas = permisosPlugins.clasificar(permisos).validas;
    return crearApiFinanzasParaPlugin(db, validas, opciones);
  }

  /** Fachada de notificaciones: misma bandeja, sin exponerla al plugin. */
  function apiNotificacionesPara(permisos, opciones = {}) {
    const validas = permisosPlugins.clasificar(permisos).validas;
    return crearApiNotificacionesParaPlugin(db, bandeja, validas, opciones);
  }

  function cargarPlugin(idPlugin) {
    if (pluginsCache.has(idPlugin)) return pluginsCache.get(idPlugin);

    const registrar = (resultado) => {
      pluginsCache.set(idPlugin, resultado);
      return resultado;
    };

    const fila = db.prepare("SELECT id, permisos FROM plugins WHERE id = ? AND activo = 1").get(idPlugin);
    if (!fila) {
      return registrar({ error: `El plugin "${idPlugin}" no está registrado o está desactivado` });
    }

    let declarados;
    try { declarados = JSON.parse(fila.permisos || "[]"); } catch { declarados = null; }
    const permisos = permisosPlugins.clasificar(declarados);
    if (permisos.invalidas.length) {
      return registrar({
        error: `El plugin "${idPlugin}" declara permisos no reconocidos: ${permisos.invalidas.join(", ")}`,
      });
    }

    const carpeta = path.join(rutas.PLUGINS_DIR, idPlugin);
    const pkgPath = path.join(carpeta, "package.json");
    if (!fs.existsSync(pkgPath)) {
      return registrar({ error: `Falta package.json en ${carpeta}` });
    }

    let pkg;
    let modulo;
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const mainPath = resolverMainDentroDelPlugin(path, carpeta, pkg.main);
      if (!mainPath || !fs.existsSync(mainPath) || !fs.statSync(mainPath).isFile()) {
        return registrar({
          error: `El campo "main" de "${idPlugin}" debe apuntar a un archivo dentro de su carpeta`,
        });
      }
      modulo = require(mainPath);
    } catch (e) {
      return registrar({ error: `No se pudo cargar el plugin "${idPlugin}": ${e.message}` });
    }

    if (typeof modulo?.ejecutar !== "function" || !Array.isArray(modulo?.acciones)) {
      return registrar({
        error: `El módulo principal de "${idPlugin}" no cumple el contrato (id/acciones[]/ejecutar())`,
      });
    }
    if (modulo.id && modulo.id !== idPlugin) {
      return registrar({
        error: `El plugin ${idPlugin} declara una identidad distinta (${modulo.id})`,
      });
    }

    // Sólo se entrega la fachada si el plugin declaró alguno de los dos
    // permisos financieros. Los demás siguen recibiendo exactamente
    // `{ modulo }`, como antes.
    const finanzasDeclaradas = permisos.validas.filter((p) =>
      /^finanzas:(lectura|escritura)$/i.test(p));
    const notificacionesDeclaradas = permisos.validas.filter((p) =>
      /^notificaciones(?::[a-z0-9._-]+)?$/i.test(p));
    return registrar({
      modulo,
      ...(finanzasDeclaradas.length
        ? { finanzas: apiFinanzasPara(finanzasDeclaradas, { idPlugin }) }
        : {}),
      ...(notificacionesDeclaradas.length
        ? { notificaciones: apiNotificacionesPara(notificacionesDeclaradas, { idPlugin }) }
        : {}),
    });
  }

  function obtenerConfigPlugin(idPlugin) {
    const entry = configCache.get(idPlugin);
    if (entry && !_expirado(entry.ts)) {
      return entry.valor;
    }

    const config = {};
    try {
      const filas = db.prepare(
        "SELECT clave, valor FROM plugins_config WHERE plugin_id = ?"
      ).all(idPlugin);
      for (const f of filas) config[f.clave] = f.valor;
    } catch (e) {
      console.error(`[plugins] no se pudo leer plugins_config de "${idPlugin}":`, e.message);
    }

    configCache.set(idPlugin, { valor: config, ts: Date.now() });
    return config;
  }

  function obtenerProveedoresConRoles() {
    if (proveedoresCache.valor && !_expirado(proveedoresCache.ts)) {
      return proveedoresCache.valor;
    }

    let proveedores = [];
    try {
      proveedores = db.prepare(`
        SELECT id, nombre, tipo, formato, modelo, url, orden,
               CASE WHEN api_key IS NOT NULL AND api_key <> '' THEN 1 ELSE 0 END AS tiene_api_key
        FROM proveedores_ia
        WHERE activo = 1
        ORDER BY orden ASC
      `).all();

      const rolesStmt = db.prepare(
        "SELECT rol FROM proveedores_roles WHERE proveedor_id = ?"
      );
      for (const p of proveedores) {
        p.roles = rolesStmt.all(p.id).map((r) => r.rol);
      }
    } catch (e) {
      console.error("[plugins] no se pudo leer proveedores_ia/roles:", e.message);
    }

    proveedoresCache.valor = proveedores;
    proveedoresCache.ts = Date.now();
    return proveedores;
  }

  function obtenerProveedorIntencion() {
    if (intencionCache.valor !== null && !_expirado(intencionCache.ts)) {
      return intencionCache.valor;
    }

    let fila = null;
    try {
      fila = db.prepare(`
        SELECT p.id, p.nombre, p.tipo, p.formato, p.modelo, p.url,
               CASE WHEN p.api_key IS NOT NULL AND p.api_key <> '' THEN 1 ELSE 0 END AS tiene_api_key
        FROM proveedores_roles pr
        JOIN proveedores_ia p ON p.id = pr.proveedor_id
        WHERE pr.rol = 'intencion' AND p.activo = 1
        LIMIT 1
      `).get();
    } catch (e) {
      console.error("[plugins] no se pudo leer proveedor de intención:", e.message);
    }

    intencionCache.valor = fila || null;
    intencionCache.ts = Date.now();
    return intencionCache.valor;
  }

  return {
    pluginsCache,
    parseComandoPlugin,
    apiFinanzasPara,
    cargarPlugin,
    obtenerConfigPlugin,
    obtenerProveedoresConRoles,
    obtenerProveedorIntencion,
    invalidarCache,
  };
}

module.exports = { createPluginService };
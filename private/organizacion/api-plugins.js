// ============================================================
// NOTIFICACIONES — fachada estrecha para plugins
// ------------------------------------------------------------
// Los plugins de voz y de rutinas reciben SOLO este objeto cuando
// declaran `notificaciones` en su manifiesto. Nunca ven la BD ni la
// bandeja cruda: `enviar()` valida el texto, comprueba el permiso en
// cada llamada y reutiliza el dedupe de la bandeja persistente.
// El mismo validador lo usa la ruta HTTP de los iframes, para que
// ambos caminos tengan exactamente las mismas reglas.
// ============================================================
"use strict";

const path = require("node:path");
const crearTraductor = require(path.join(__dirname, "..", "..", "database", "i18n-db"));
const defaults = require(path.join(__dirname, "..", "..", "config-defaults"));
const { crearBandeja } = require("./bandeja-notificaciones");
const { crearEntregadorNotificaciones } = require("./entrega-notificaciones");
const enlaces = require("./enlaces-notificaciones");

const PERMISO = "notificaciones";
const MAX_TITULO = 300;
const MAX_MENSAJE = 2000;
const NIVELES = ["info", "aviso", "error"];
const DESTINO = /^[a-z][a-z0-9-]{0,39}$/;

function hash(texto) {
  let valor = 2166136261;
  for (let i = 0; i < texto.length; i++) {
    valor ^= texto.charCodeAt(i);
    valor = Math.imul(valor, 16777619);
  }
  return (valor >>> 0).toString(36);
}

function fallar(code, mensaje) {
  return Object.assign(new Error(mensaje), { code });
}

/** Permiso declarado, con el mismo criterio que la ruta HTTP. */
function tienePermiso(permisos) {
  const lista = Array.isArray(permisos) ? permisos : [];
  return lista.some((permiso) => {
    const texto = String(permiso || "").toLowerCase();
    return texto === PERMISO || texto.startsWith(PERMISO + ":");
  });
}

/**
 * Valida y escribe un aviso de plugin en la bandeja compartida.
 * Lanza errores con `code` estable para que la fachada y la ruta
 * HTTP puedan traducirlos por igual.
 */
function emitirNotificacionPlugin(db, bandeja, idPlugin, datos, opciones = {}) {
  const t = crearTraductor(db);
  const id = String(idPlugin == null ? "" : idPlugin).trim();
  const entrada = datos || {};
  const titulo = String(entrada.titulo == null ? "" : entrada.titulo).trim();
  const mensaje = String(entrada.mensaje == null ? "" : entrada.mensaje).trim();

  if (!id || !titulo || titulo.length > MAX_TITULO || mensaje.length > MAX_MENSAJE) {
    throw fallar("DATOS_INVALIDOS", t("backend.err.notificaciones.datos"));
  }
  if (!bandeja || typeof bandeja.emitir !== "function" || !bandeja.tieneTabla()) {
    throw fallar("SIN_BANDEJA", t("backend.err.notificaciones.sin_bandeja"));
  }

  const fila = db.prepare("SELECT id, activo, permisos FROM plugins WHERE id = ?").get(id);
  if (!fila || !fila.activo) {
    throw fallar("PLUGIN_INACTIVO", t("backend.err.notificaciones.plugin_inactivo"));
  }
  let permisos = fila.permisos;
  if (typeof permisos === "string") {
    try { permisos = JSON.parse(permisos); } catch { permisos = []; }
  }
  if (!tienePermiso(permisos)) {
    throw fallar("PERMISO_DENEGADO", t("backend.err.notificaciones.plugin_permiso"));
  }

  const nivel = NIVELES.includes(entrada.nivel) ? entrada.nivel : "info";
  // Un plugin sin destino propio abre la sección de integraciones: el
  // aviso tiene que llevar a la integración que lo produjo. Un destino
  // explícito sólo se acepta si es un destino reconocido.
  const destinoPedido = DESTINO.test(String(entrada.destino == null ? "" : entrada.destino))
    ? String(entrada.destino)
    : null;
  const destino = enlaces.normalizarDestino(destinoPedido) || "plugins";
  const ahora = Number.isFinite(Number(opciones.ahora)) ? Number(opciones.ahora) : Date.now();
  const minuto = Math.floor(ahora / 60000);
  const resultado = bandeja.emitir({
    tipo: "plugin",
    origen_id: id,
    clave_dedup: `plugin:${id}:${hash(titulo + "|" + mensaje)}:${minuto}`,
    titulo,
    mensaje,
    nivel,
    destino,
  });
  return {
    emitida: resultado.emitida === true,
    motivo: resultado.motivo || null,
    id: resultado.notificacion?.id ?? null,
  };
}

/**
 * Fachada inyectada en `params.notificaciones` a plugins de voz/rutinas.
 * `puedeNotificar` es informativo; `enviar()` vuelve a comprobar el
 * permiso de la BD en cada llamada.
 */
function crearApiNotificacionesParaPlugin(db, bandeja, permisos, opciones = {}) {
  const declarados = Array.isArray(permisos) ? permisos : [];
  const puedeNotificar = tienePermiso(declarados);
  const idPlugin = String(opciones.idPlugin || "").replace(/[^a-zA-Z0-9_-]/g, "");
  // Si el llamador no inyecta bandeja, creamos una propia. Sin entregador
  // el aviso quedaría guardado pero nunca saltaría al escritorio: todo
  // aviso de plugin debe llegar también como notificación nativa.
  const bandejaEfectiva = bandeja || crearBandeja(db);
  if (!bandeja) {
    crearEntregadorNotificaciones(db, bandejaEfectiva, {
      urlPara: (notificacion) => enlaces.urlNotificacion(defaults.urls.ADMIN_URL, notificacion),
      etiquetaAbrir: (notificacion) => enlaces.etiquetaAccion(
        notificacion, crearTraductor(db)
      ),
    });
  }

  return {
    puedeNotificar,
    enviar(datos) {
      if (!puedeNotificar) {
        const t = crearTraductor(db);
        throw fallar("PERMISO_DENEGADO", t("backend.err.notificaciones.plugin_permiso"));
      }
      return emitirNotificacionPlugin(db, bandejaEfectiva, idPlugin, datos);
    },
  };
}

module.exports = {
  crearApiNotificacionesParaPlugin,
  emitirNotificacionPlugin,
  tienePermiso,
  hash,
};

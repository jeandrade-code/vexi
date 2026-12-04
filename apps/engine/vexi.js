// ============================================================
// VEXI AI — servidor modular
//
// Punto de entrada del motor de IA.
// La lógica está separada en módulos dentro de ./vexi/ para que
// este archivo solo se encargue de montar dependencias, rutas y servidor.
// ============================================================

const express = require("express");
const { exec } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const rutas = require(path.join(__dirname, "..", "..", "rutas"));
const db = require(path.join(rutas.DB_DIR, "db"));

const { createConfig } = require("./vexi/lib/config");
const { createPromptService } = require("./vexi/lib/prompts");
const { createProviderService } = require("./vexi/lib/providers");
const { createImageService } = require("./vexi/lib/images");
const { createChatService } = require("./vexi/lib/chat");
const { createPluginService } = require("./vexi/lib/plugins");
const { createChatProcessManager } = require("./vexi/lib/chat-process");
const { registerRoutes } = require("./vexi/routes");
const { ejecutarAccion: ejecutarAccionCompartida } = require(path.join(
  __dirname, "..", "..", "private", "automatizacion", "ejecutar-accion"
));
const { crearGuardiaHost } = require(path.join(
  __dirname, "..", "..", "private", "seguridad", "api-token"
));
const { asegurarAccionesEmbebidas } = require(path.join(rutas.DB_DIR, "asegurar-esquema"));
const { asegurarAccionesTareas } = require(path.join(
  __dirname, "..", "..", "private", "tareas", "esquema"
));
const accionesFinanzas = require(path.join(
  __dirname, "..", "..", "private", "finanzas", "acciones-voz"
));
const accionesTareas = require(path.join(
  __dirname, "..", "..", "private", "tareas", "acciones-voz"
));
const { crearBandeja } = require(path.join(
  __dirname, "..", "..", "private", "organizacion", "bandeja-notificaciones"
));
const { crearEntregadorNotificaciones } = require(path.join(
  __dirname, "..", "..", "private", "organizacion", "entrega-notificaciones"
));
const defaults = require(path.join(__dirname, "..", "..", "config-defaults"));
const crearTraductor = require(path.join(rutas.DB_DIR, "i18n-db"));

// El motor también puede arrancar sin el panel (instalaciones sólo voz).
// Mis Finanzas NO migra desde aquí: el engine puede iniciarse con la BD real
// del usuario. El esquema financiero lo crea el panel, bajo DB_TEST en tests.
asegurarAccionesEmbebidas(db);
// Sólo catálogo y preferencias: el esquema de Tareas lo crea el panel para
// no tocar una BD de voz sin las tablas de Organización/Agenda.
asegurarAccionesTareas(db);

const HOST = process.env.VEXI_HOST || "127.0.0.1";
const guardiaRed = crearGuardiaHost({
  host: HOST,
  env: process.env,
  fs,
  path,
  rutaToken: path.join(rutas.DATA_DIR, "engine", "engine.token"),
});
if (guardiaRed.error) {
  console.error(`✗ ${guardiaRed.error}`);
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "30mb" }));
if (guardiaRed.middleware) app.use(guardiaRed.middleware);

const config = createConfig(db);
const { getConfig, PORT, TIMEOUT_CLOUD, TIMEOUT_OLLAMA } = config;

const prompts = createPromptService(db, getConfig);

const providers = createProviderService({
  db,
  TIMEOUT_CLOUD,
  TIMEOUT_OLLAMA,
  obtenerPrompt: prompts.obtenerPrompt,
});

// CAMBIO: pasar getConfig para que images.js pueda leer
// IMAGEN_MODELO_DEFAULT y IMAGEN_TAMANO_DEFAULT de la BD.
const images = createImageService({
  TIMEOUT_CLOUD,
  getConfig,
});

const chat = createChatService({
  db,
  obtenerPromptChatCompleto: prompts.obtenerPromptChatCompleto,
  obtenerPromptODefault: prompts.obtenerPromptODefault,
  llamarProveedor: providers.llamarProveedor,
  generarImagenParaChat: images.generarImagenParaChat,
  extraerSolicitudesImagen: images.extraerSolicitudesImagen,
});

// vexIA también escribe notificaciones (plugins de voz). Tiene su propia
// bandeja en memoria para el bus local; la fila persistente la ve el panel
// porque ambos procesos comparten la misma BD.
const bandejaVexIA = crearBandeja(db);
const tNotificaciones = crearTraductor(db);
const enlacesNotificaciones = require(path.join(
  __dirname, "..", "..", "private", "organizacion", "enlaces-notificaciones"
));
function urlNotificacionVexIA(notificacion) {
  return enlacesNotificaciones.urlNotificacion(defaults.urls.ADMIN_URL, notificacion);
}
crearEntregadorNotificaciones(db, bandejaVexIA, {
  urlPara: urlNotificacionVexIA,
  // La etiqueta depende del destino: «Abrir integración», «Ver
  // recordatorio»… y no un «Abrir en Vexi» para cualquier aviso.
  etiquetaAbrir: (notificacion) => enlacesNotificaciones.etiquetaAccion(
    notificacion, tNotificaciones
  ),
});
const plugins = createPluginService({
  db,
  rutas,
  fs,
  path,
  bandeja: bandejaVexIA,
});

const chatProcess = createChatProcessManager({
  rutas,
  getConfig,
});

registerRoutes(app, {
  db,
  rutas,
  getConfig,
  obtenerPrompt: prompts.obtenerPrompt,
  obtenerAjusteChat: prompts.obtenerAjusteChat,
  obtenerPromptChatCompleto: prompts.obtenerPromptChatCompleto,
  llamarProveedor: providers.llamarProveedor,
  responder: providers.responder,
  probarProveedor: providers.probarProveedor,
  responderChat: chat.responderChat,
  responderChatStream: chat.responderChatStream,
  generarTitulo: chat.generarTitulo,
  cargarPlugin: plugins.cargarPlugin,
  parseComandoPlugin: plugins.parseComandoPlugin,
  obtenerConfigPlugin: plugins.obtenerConfigPlugin,
  obtenerProveedoresConRoles: plugins.obtenerProveedoresConRoles,
  obtenerProveedorIntencion: plugins.obtenerProveedorIntencion,
  ejecutarAccion: (datos) => ejecutarAccionCompartida(
    db, datos.nombre, datos.parametros || {}, { pluginService: plugins, exec }
  ),
  finanzas: {
    esFinanciera: (nombre) => accionesFinanzas.ACCIONES_FINANZAS.has(nombre),
    manejar: accionesFinanzas.manejar,
  },
  tareas: {
    esTarea: (nombre) => accionesTareas.ACCIONES_TAREAS.has(nombre),
    manejar: accionesTareas.manejar,
  },
  exec,
});

// ============================================================
// REFRESCO DE CACHE — llamado por el panel admin
// ============================================================
// El panel admin escribe en plugins_config, proveedores_ia y
// proveedores_roles. Cuando lo hace, avisa acá para que vexIA
// invalide sus caches (TTL 30s) y no sirva datos viejos.
app.post("/refrescar-cache", (req, res) => {
  try {
    plugins.invalidarCache();
    res.json({ ok: true, servicio: "vexIA" });
  } catch (e) {
    console.error("[vexIA] error invalidando cache:", e.message);
    res.status(500).json({ ok: false, error: e.message });
  }
});

const servidor = app.listen(PORT, HOST, () => {
  console.log("");
  console.log("================================");
  console.log("        VEXI AI ONLINE");
  console.log("================================");
  console.log(rutas.urlLocal(PORT));
  console.log("");
  chatProcess.levantarChat();
});

servidor.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`✗ El puerto ${PORT} ya está en uso: hay otro vexIA (o algo más) corriendo. Cerralo y volvé a iniciar.`);
  } else {
    console.error("✗ vexIA no pudo arrancar:", error.message);
  }
  process.exit(1);
});

let cerrandoMotor = false;
function cerrarMotor(senal) {
  if (cerrandoMotor) return;
  cerrandoMotor = true;
  console.log(`[vexIA] cerrando (${senal})...`);
  try { chatProcess.cerrarChat(); } catch { /* ya cerrado */ }
  servidor.close(() => {
    try { db.cerrar(); } catch { /* ya cerrada */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("exit", chatProcess.cerrarChat);
process.on("SIGINT", () => cerrarMotor("SIGINT"));
process.on("SIGTERM", () => cerrarMotor("SIGTERM"));
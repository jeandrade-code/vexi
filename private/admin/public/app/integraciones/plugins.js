// ==================================================================
// PLUGINS — biblioteca, tienda, bloqueos y flujos de configuración
// ==================================================================
// Las funciones siguen siendo globales porque el panel las invoca
// desde i18n, onboarding y algunos enlaces heredados. El markup nuevo
// usa delegación de eventos y controles nativos; no snake_case nuevo.

var jvpConfigActual = null;
var jvpConfigIframe = null;
var jvpConfigMessageHandler = null;
var jvpThemeHandler = null;
var jvpLanguageHandler = null;
var jvpConfigEnviar = null;
// Canal privado del iframe sandbox. El padre lo propone durante el
// handshake y la configuración sensible viaja por ese canal.
var jvpConfigPort = null;
// Nonce del puente iframe: los mensajes que lo traen deben devolverlo.
var jvpConfigNonce = "";
var jvpConfigOrigenOpaque = null;
// Generación del puente: una respuesta de configuración tardía no puede
// reemplazar el iframe que el usuario abrió después.
var jvpConfigGeneracion = 0;
window.__jvpUpdates = window.__jvpUpdates || {};
window.__jvpStats = window.__jvpStats || { instalados: 0, activos: 0, actualizaciones: 0, bloqueados: 0 };

// La sección Plugins mantiene su propio sub-estado. Cada flujo que antes era
// un modal superpuesto pasa a ser una página dentro de la sección, con
// breadcrumb y botón de retorno al listado.
var jvpVista = "listado";
var jvpTab = "instalados";
var jvpResolutor = null;

var jvpConfirmDialog = null;
var jvpConfirmResolutor = null;
var jvpConfirmAnterior = null;

// Réplica explícita del nivel del catálogo backend. Sólo los namespaces de
// nivel 3 exigen confirmación antes de activar un plugin.
var JVP_NIVELES_PERMISOS = Object.freeze({
  audio: 1,
  notificaciones: 1,
  memoria: 1,
  red: 2,
  screen: 2,
  input: 3,
  shell: 3,
  archivos: 3,
  sistema: 3,
});

function jvpPermisosCriticos(permisos) {
  if (!Array.isArray(permisos)) return [];
  return permisos
    .map((permiso) => String(permiso || "").trim())
    .filter((permiso) => {
      const namespace = permiso.split(":")[0].toLowerCase();
      return (JVP_NIVELES_PERMISOS[namespace] || 0) >= 3;
    });
}

function _jvpTrail(label) {
  // Las páginas de plugins cuelgan de Configuración: Vexi / Configuración /
  // Plugins / <recurso>. Ambos tramos intermedios son navegables.
  return [
    { label: t("nav.configuracion"), configPage: "hub" },
    { label: t("nav.plugins"), section: "plugins" },
    { label },
  ];
}

function jvpAnunciar(mensaje) {
  const vivo = document.getElementById("jvp-live");
  if (vivo) vivo.textContent = mensaje || "";
}

function jvpUrlSegura(url) {
  if (!url) return "";
  try {
    const destino = new URL(String(url), window.location.origin);
    return ["http:", "https:"].includes(destino.protocol) ? destino.href : "";
  } catch (e) {
    return "";
  }
}

function jvpIdiomaActual() {
  const idioma = typeof currentLang === "string" && currentLang
    ? currentLang
    : document.documentElement.lang;
  return idioma === "en" ? "en" : "es";
}

function jvpCrearNonce() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function jvpOrigenRemitenteConfiable(event) {
  // El iframe conserva sandbox sin allow-same-origin: su origen efectivo es
  // opaco. Sin Origin API, source + nonce + origin "null" es el límite seguro;
  // nunca se acepta un origen tuples(S) normal.
  const fallbackSeguro = event.origin === "null";
  if (!("Origin" in globalThis) || typeof globalThis.Origin.from !== "function") {
    return fallbackSeguro;
  }
  try {
    const remitente = globalThis.Origin.from(event);
    if (!remitente || remitente.opaque !== true) return false;
    if (!jvpConfigOrigenOpaque) {
      jvpConfigOrigenOpaque = remitente;
      return true;
    }
    return remitente.isSameOrigin(jvpConfigOrigenOpaque);
  } catch {
    // Los MessageEvent sintéticos de los tests no siempre conservan el
    // Origin interno que usa Origin.from(event).
    return fallbackSeguro;
  }
}

function jvpSecretFieldsActuales() {
  const fields = jvpConfigActual?.secretFields;
  if (!Array.isArray(fields)) return new Set();
  return new Set(fields.filter((field) => typeof field === "string" && field));
}

function jvpEnmascararSecreto(valor) {
  const texto = String(valor ?? "");
  if (!texto) return "";
  // Una máscara nunca revela un sufijo del secreto original.
  return "••••••••";
}

function jvpValoresSinSecretos(values) {
  const out = { ...(values || {}) };
  for (const field of jvpSecretFieldsActuales()) {
    if (Object.prototype.hasOwnProperty.call(out, field)) {
      out[field] = jvpEnmascararSecreto(out[field]);
    }
  }
  return out;
}

const jvpCodigosErrorPlugin = new Set([
  "server.invalidBody",
  "server.tooManyKeys",
  "server.invalidValues",
  "server.saveFailed",
]);

function jvpActualizarStats() {
  const stats = window.__jvpStats || {};
  const poner = (id, valor) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(valor ?? 0);
  };
  poner("jvp-stat-instalados", stats.instalados);
  poner("jvp-stat-activos", stats.activos);
  poner("jvp-stat-updates", stats.actualizaciones);
  poner("tab-count-instalados", stats.instalados);
  poner("tab-count-bloqueados", stats.bloqueados);
  const tarjeta = document.getElementById("jvp-stat-updates-card");
  if (tarjeta) tarjeta.classList.toggle("tiene-updates", Number(stats.actualizaciones) > 0);
}

function jvpCerrarConfirmacion() {
  if (jvpConfirmResolutor) {
    const resolver = jvpConfirmResolutor;
    jvpConfirmResolutor = null;
    resolver(false);
  }
  if (jvpConfirmDialog?.open) jvpConfirmDialog.close("cancel");
}

/* Confirmaciones con <dialog>: conserva foco, cierre con Esc y semántica
   nativa. La severidad define título, icono, tono y botón; el fallback
   central recibe exactamente la misma configuración para no cambiar el
   significado de la acción según el navegador. */
function _jvpConfigConfirmacion(mensaje, opciones) {
  const opts = opciones || {};
  const severidad = String(
    opts.severidad || opts.severity || opts.tono || (opts.peligro === true ? "danger" : "neutral")
  ).trim().toLowerCase();
  const nivel = severidad === "danger" ? "danger" : "neutral";
  const peligro = nivel === "danger";
  return {
    titulo: opts.titulo || t(peligro ? "confirm.titulo_peligro" : "confirm.titulo"),
    mensaje: mensaje || "",
    detalle: opts.detalle || "",
    aceptar: opts.aceptar || opts.confirmar || t("confirm.aceptar"),
    cancelar: opts.cancelar || t("confirm.cancelar"),
    icono: opts.icono || (peligro ? "triangleAlert" : "info"),
    severidad: nivel,
    peligro,
  };
}

function _jvpConfirmacionCentral(config) {
  return confirmarAccion({
    titulo: config.titulo,
    mensaje: config.mensaje,
    detalle: config.detalle,
    confirmar: config.aceptar,
    cancelar: config.cancelar,
    peligro: config.peligro,
    severidad: config.severidad,
    tono: config.severidad,
    icono: config.icono,
  });
}

function jvpConfirm(mensaje, opciones) {
  const config = _jvpConfigConfirmacion(mensaje, opciones);
  if (typeof HTMLDialogElement === "undefined" || !document.body) {
    return _jvpConfirmacionCentral(config);
  }
  jvpCerrarConfirmacion();

  let dialog = document.getElementById("jvp-confirm-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "jvp-confirm-dialog";
    dialog.className = "jvp-dialog";
    dialog.setAttribute("aria-labelledby", "jvp-confirm-titulo");
    dialog.innerHTML = `
      <form method="dialog" class="jvp-dialog-form">
        <span class="jvp-dialog-icon" id="jvp-confirm-icono" aria-hidden="true"></span>
        <h2 id="jvp-confirm-titulo"></h2>
        <p id="jvp-confirm-mensaje"></p>
        <p id="jvp-confirm-detalle" class="jvp-dialog-detalle"></p>
        <div class="jvp-dialog-acciones">
          <button type="submit" class="btn btn-ghost" value="cancel" id="jvp-confirm-cancelar"></button>
          <button type="submit" class="btn btn-primary" value="ok" id="jvp-confirm-aceptar"></button>
        </div>
      </form>`;
    document.body.appendChild(dialog);
    dialog.addEventListener("close", () => {
      const resolver = jvpConfirmResolutor;
      const anterior = jvpConfirmAnterior;
      jvpConfirmResolutor = null;
      jvpConfirmAnterior = null;
      if (resolver) resolver(dialog.returnValue === "ok");
      if (anterior?.isConnected) anterior.focus({ preventScroll: true });
    });
  }

  dialog.className = `jvp-dialog jvp-dialog-severity-${config.severidad}${config.peligro ? " is-danger" : ""}`;
  dialog.dataset.severity = config.severidad;
  const icono = document.getElementById("jvp-confirm-icono");
  const mensajeEl = document.getElementById("jvp-confirm-mensaje");
  const detalle = document.getElementById("jvp-confirm-detalle");
  const cancelar = document.getElementById("jvp-confirm-cancelar");
  const aceptar = document.getElementById("jvp-confirm-aceptar");
  const describedBy = [];
  if (config.mensaje) describedBy.push("jvp-confirm-mensaje");
  if (config.detalle) describedBy.push("jvp-confirm-detalle");
  if (describedBy.length) dialog.setAttribute("aria-describedby", describedBy.join(" "));
  else dialog.removeAttribute("aria-describedby");

  document.getElementById("jvp-confirm-titulo").textContent = config.titulo;
  if (icono) icono.innerHTML = icon(config.icono);
  if (mensajeEl) {
    mensajeEl.textContent = config.mensaje;
    mensajeEl.hidden = !config.mensaje;
  }
  if (detalle) {
    detalle.textContent = config.detalle;
    detalle.hidden = !config.detalle;
  }
  if (cancelar) cancelar.textContent = config.cancelar;
  if (aceptar) {
    aceptar.textContent = config.aceptar;
    aceptar.className = `btn ${config.peligro ? "btn-danger" : "btn-primary"}`;
  }

  jvpConfirmAnterior = document.activeElement;
  jvpConfirmDialog = dialog;
  return new Promise((resolve) => {
    jvpConfirmResolutor = resolve;
    dialog.returnValue = "cancel";
    try {
      dialog.showModal();
      const foco = config.peligro ? cancelar : aceptar;
      requestAnimationFrame(() => {
        if (dialog.open) foco?.focus({ preventScroll: true });
      });
    } catch (e) {
      jvpConfirmResolutor = null;
      _jvpConfirmacionCentral(config).then(resolve);
    }
  });
}

function jvpLimpiarPuente(resolverPendiente) {
  jvpConfigGeneracion += 1;
  if (jvpConfigMessageHandler) {
    window.removeEventListener("message", jvpConfigMessageHandler);
    jvpConfigMessageHandler = null;
  }
  if (jvpConfigPort) {
    jvpConfigPort.onmessage = null;
    jvpConfigPort.onmessageerror = null;
    try { jvpConfigPort.close(); } catch {}
    jvpConfigPort = null;
  }
  if (jvpThemeHandler) {
    window.removeEventListener("storage", jvpThemeHandler);
    window.removeEventListener("vexi:tema", jvpThemeHandler);
    jvpThemeHandler = null;
  }
  if (jvpLanguageHandler) {
    window.removeEventListener("storage", jvpLanguageHandler);
    window.removeEventListener("vexi:idioma", jvpLanguageHandler);
    jvpLanguageHandler = null;
  }
  jvpConfigEnviar = null;
  jvpConfigIframe = null;
  jvpConfigNonce = "";
  jvpConfigOrigenOpaque = null;
  jvpCerrarConfirmacion();
  if (resolverPendiente && jvpResolutor) {
    const resolutor = jvpResolutor;
    jvpResolutor = null;
    resolutor(false);
  }
}

function _jvpPagina(titulo, lede, cuerpoHtml, accionesHtml, trailLabel, pluginId, subpaginaActiva) {
  const subnav = pluginId ? _jvpSubnav(pluginId, subpaginaActiva) : "";
  setView(
    titulo,
    lede,
    `<div class="jvp-shell">
       <div class="plugin-page-panel">
         <div class="jvp-page-top">
           <button type="button" class="btn btn-ghost jvp-back" id="jvp-back"><span aria-hidden="true">${icon("chevronLeft")}</span><span data-jvp-i18n="cfg.back">${t("cfg.back")}</span></button>
           ${subnav}
         </div>
         ${cuerpoHtml}
         ${accionesHtml ? `<div class="plugin-config-actions">${accionesHtml}</div>` : ""}
         <p id="jvp-live" class="sr-only" role="status" aria-live="polite"></p>
       </div>
     </div>`,
    "",
    _jvpTrail(trailLabel || titulo)
  );
  const back = document.getElementById("jvp-back");
  back?.addEventListener("click", jvpVolver);
  _conectarJvpSubnav();
  back?.focus({ preventScroll: true });
}

/* Subpáginas del plugin. Configuración y Documentación son destinos libres;
   Análisis y Términos pertenecen al flujo de instalación y se marcan como
   pasos de ese flujo para no romper su promesa de aceptación. */
function _jvpSubnav(pluginId, activa) {
  const id = esc(pluginId);
  const paginas = [
    { key: "config", label: "plugins.sub.config", icon: "sliders", libre: true },
    { key: "doc", label: "plugins.sub.doc", icon: "document", libre: true },
    { key: "analisis", label: "plugins.sub.analisis", icon: "search", libre: false },
    { key: "terminos", label: "plugins.sub.terminos", icon: "fileText", libre: false },
  ];
  return `
    <nav class="jvp-subnav" role="group" aria-label="${esc(t("plugins.sub.nav"))}" data-jvp-i18n-aria="plugins.sub.nav" data-jvp-plugin="${id}">
      ${paginas.map(p => `
        <button type="button" class="jvp-subnav-link" data-jvp-sub="${p.key}" data-jvp-plugin="${id}"
          aria-pressed="${p.key === activa}" ${p.libre ? "" : 'disabled aria-label="' + esc(t(p.label)) + ": " + esc(t("plugins.sub.flujo")) + '"'}>
          ${icon(p.icon)}<span data-jvp-i18n="${p.label}">${esc(t(p.label))}</span>
        </button>
      `).join("")}
    </nav>`;
}

function _conectarJvpSubnav() {
  document.querySelectorAll("[data-jvp-sub]:not([disabled])").forEach((btn) => {
    btn.addEventListener("click", () => {
      const destino = btn.getAttribute("data-jvp-sub");
      const id = btn.getAttribute("data-jvp-plugin");
      if (destino === "config") abrirConfigPlugin(id);
      else if (destino === "doc") abrirDocPlugin(id);
    });
  });
}

function jvpVolver() {
  jvpLimpiarPuente(true);
  jvpVista = "listado";
  jvpConfigActual = null;
  vistaPlugins();
}

function jvpEstadistica(id, etiqueta, icono, valorId, extraId) {
  return `
    <article class="jvp-stat" ${extraId ? `id="${extraId}"` : ""}>
      <span class="jvp-stat-icon" aria-hidden="true">${icon(icono)}</span>
      <span class="jvp-stat-copy">
        <span class="jvp-stat-valor" id="${valorId}">0</span>
        <span class="jvp-stat-etiqueta">${esc(etiqueta)}</span>
      </span>
    </article>`;
}

function jvpActualizarIdiomaConfig() {
  const id = jvpConfigActual?.id || "";
  const titulo = t("plugins.config.titulo", { id });
  const viewTitle = document.getElementById("view-title");
  const viewLede = document.getElementById("view-lede");
  if (viewTitle) viewTitle.textContent = titulo;
  if (viewLede) viewLede.textContent = t("plugins.config.modo_custom");
  document.title = `${titulo} · ${nombreAsistente || "Vexi"}`;

  setBreadcrumb(_jvpTrail(t("plugins.sub.config")));
  document.querySelectorAll("[data-jvp-i18n]").forEach((elemento) => {
    const clave = elemento.getAttribute("data-jvp-i18n");
    if (clave) elemento.textContent = t(clave);
  });
  document.querySelectorAll("[data-jvp-i18n-aria]").forEach((elemento) => {
    const clave = elemento.getAttribute("data-jvp-i18n-aria");
    if (clave) elemento.setAttribute("aria-label", t(clave));
  });
  document.querySelectorAll(".jvp-subnav-link[disabled]").forEach((boton) => {
    const clave = boton.querySelector("[data-jvp-i18n]")?.getAttribute("data-jvp-i18n");
    if (clave) boton.setAttribute("aria-label", `${t(clave)}: ${t("plugins.sub.flujo")}`);
  });

  const grupo = typeof grupoDeSeccion === "function" ? grupoDeSeccion("plugins") : null;
  const eyebrow = document.getElementById("view-eyebrow");
  if (grupo?.label && eyebrow) eyebrow.textContent = t(grupo.label);
  if (jvpConfigIframe) jvpConfigIframe.title = titulo;
}

async function vistaPlugins() {
  // Un refresco de idioma no debe destruir el iframe ni perder lo que la
  // persona está editando. La vista sigue conectada y recibe el idioma nuevo.
  if (jvpVista === "config" && jvpConfigIframe?.isConnected) {
    const lang = jvpIdiomaActual();
    jvpActualizarIdiomaConfig();
    jvpConfigEnviar?.({ type: "vexi:lang", lang });
    return;
  }
  jvpLimpiarPuente(true);
  jvpVista = "listado";
  setView(t("nav.plugins"), t("plugins.lede", { nombre: nombreAsistente || "Vexi" }), `
    <div class="jvp-shell">
      <section class="jvp-hero" aria-labelledby="jvp-hero-titulo">
        <div class="jvp-hero-copy">
          <p class="jvp-eyebrow">${esc(t("plugins.hero.eyebrow"))}</p>
          <h2 id="jvp-hero-titulo">${esc(t("plugins.hero.titulo"))}</h2>
          <p>${esc(t("plugins.hero.descripcion", { nombre: nombreAsistente || "Vexi" }))}</p>
        </div>
        <div class="jvp-hero-acciones">
          <button type="button" class="btn btn-outline" id="jvp-hero-updates">${icon("refresh")}${t("plugins.btn_buscar_updates")}</button>
          <button type="button" class="btn btn-primary" id="jvp-hero-store">${icon("search")}${t("plugins.ir_tienda")}</button>
        </div>
      </section>

      <section class="jvp-stats" aria-label="${esc(t("plugins.resumen.titulo"))}">
        ${jvpEstadistica("instalados", t("plugins.resumen.instalados"), "blocks", "jvp-stat-instalados")}
        ${jvpEstadistica("activos", t("plugins.resumen.activos"), "circleCheck", "jvp-stat-activos")}
        ${jvpEstadistica("updates", t("plugins.resumen.actualizaciones"), "triangleAlert", "jvp-stat-updates", "jvp-stat-updates-card")}
      </section>

      <div class="plugin-tabs" role="group" aria-label="${esc(t("nav.plugins"))}">
        <button type="button" class="btn" id="btn-tab-instalados" aria-pressed="false">
          ${icon("blocks")}<span>${t("plugins.tab.instalados")}</span><span class="jvp-tab-count" id="tab-count-instalados">0</span>
        </button>
        <button type="button" class="btn" id="btn-tab-tienda" aria-pressed="false">
          ${icon("search")}<span>${t("plugins.tab.tienda")}</span>
        </button>
        <button type="button" class="btn" id="btn-tab-bloqueados" aria-pressed="false">
          ${icon("ban")}<span>${t("plugins.tab.bloqueados")}</span><span class="jvp-tab-count" id="tab-count-bloqueados">0</span>
        </button>
      </div>

      <div id="plugins-panel-instalados"></div>
      <div id="plugins-panel-tienda" hidden></div>
      <div id="plugins-panel-bloqueados" hidden></div>
      <p id="jvp-live" class="sr-only" role="status" aria-live="polite"></p>
    </div>`);

  document.getElementById("btn-tab-instalados").addEventListener("click", () => mostrarTabPlugins("instalados", true));
  document.getElementById("btn-tab-tienda").addEventListener("click", () => mostrarTabPlugins("tienda", true));
  document.getElementById("btn-tab-bloqueados").addEventListener("click", () => mostrarTabPlugins("bloqueados", true));
  document.getElementById("jvp-hero-updates").addEventListener("click", buscarActualizacionesPlugins);
  document.getElementById("jvp-hero-store").addEventListener("click", () => mostrarTabPlugins("tienda", true));

  await renderPluginsInstalados();
  if (jvpVista === "listado") mostrarTabPlugins(jvpTab);
}

function mostrarTabPlugins(tab, conFoco) {
  jvpTab = tab;
  const paneles = { instalados: "plugins-panel-instalados", tienda: "plugins-panel-tienda", bloqueados: "plugins-panel-bloqueados" };
  for (const [tKey, id] of Object.entries(paneles)) {
    const el = document.getElementById(id);
    if (el) el.hidden = tKey !== tab;
  }
  for (const tKey of Object.keys(paneles)) {
    const btn = document.getElementById("btn-tab-" + tKey);
    if (btn) btn.setAttribute("aria-pressed", String(tKey === tab));
  }
  if (tab === "tienda" && !document.getElementById("tienda-buscar")) renderTiendaPlugins();
  if (tab === "bloqueados" && !document.getElementById("bloqueados-body")) renderBloqueados();
  if (conFoco) {
    if (tab === "tienda") document.getElementById("tienda-buscar")?.focus({ preventScroll: true });
    else if (tab === "bloqueados") document.getElementById("bloq-paquete")?.focus({ preventScroll: true });
    else document.getElementById("btn-check-updates")?.focus({ preventScroll: true });
  }
  jvpAnunciar(t(
    tab === "tienda" ? "plugins.tab.tienda" :
    tab === "bloqueados" ? "plugins.tab.bloqueados" :
    "plugins.tab.instalados"
  ));
}

function jvpTextoSeguro(texto, etiquetasPermitidas = ["code"]) {
  // Escapa primero todo el contenido. Después rehabilita únicamente un
  // conjunto cerrado de etiquetas simples; nunca se interpreta HTML libre.
  let html = esc(texto);
  for (const etiqueta of etiquetasPermitidas) {
    if (!["code", "strong"].includes(etiqueta)) continue;
    const aperturaEscapada = "&" + "lt;" + etiqueta + "&" + "gt;";
    const cierreEscapado = "&" + "lt;/" + etiqueta + "&" + "gt;";
    html = html
      .replace(new RegExp(aperturaEscapada, "gi"), "<" + etiqueta + ">")
      .replace(new RegExp(cierreEscapado, "gi"), "</" + etiqueta + ">");
  }
  return html;
}

function jvpVacio(titulo, descripcion, icono, acciones) {
  return `
    <div class="jvp-empty">
      <span class="jvp-empty-icon" aria-hidden="true">${icon(icono)}</span>
      <h3>${jvpTextoSeguro(titulo)}</h3>
      <p>${jvpTextoSeguro(descripcion)}</p>
      ${acciones || ""}
    </div>`;
}

function jvpConectarInstalados() {
  const body = document.getElementById("plugins-body");
  if (!body || body.dataset.jvpDelegado === "1") return;
  body.dataset.jvpDelegado = "1";
  body.addEventListener("click", (evento) => {
    const boton = evento.target.closest("[data-jvp-accion]");
    if (!boton || !body.contains(boton)) return;
    const id = boton.dataset.id || "";
    switch (boton.dataset.jvpAccion) {
      case "actualizar":
        actualizarPlugin(id, boton.dataset.version || "", boton.dataset.ultima || "");
        break;
      case "doc": abrirDocPlugin(id); break;
      case "config": abrirConfigPlugin(id); break;
      case "activar": activarPlugin(id); break;
      case "desactivar": desactivarPlugin(id); break;
      case "desinstalar": desinstalarPlugin(id, boton.dataset.nombre || id); break;
    }
  });
}

async function renderPluginsInstalados() {
  const panel = document.getElementById("plugins-panel-instalados");
  if (!panel) return;
  panel.innerHTML = `
    <section class="jvp-seccion" aria-labelledby="jvp-instalados-titulo">
      <div class="jvp-seccion-cabecera">
        <div>
          <p class="jvp-eyebrow">${esc(t("plugins.tab.instalados"))}</p>
          <h2 id="jvp-instalados-titulo">${esc(t("plugins.instalados.titulo"))}</h2>
          <p>${esc(t("plugins.instalados.descripcion"))}</p>
        </div>
        <div class="jvp-seccion-acciones">
          <span class="count-tag" id="plugins-count"></span>
          <button type="button" class="btn btn-outline" id="btn-check-updates">${icon("refresh")}${t("plugins.btn_buscar_updates")}</button>
        </div>
      </div>

      <div class="jvp-workgrid">
        <section class="jvp-card jvp-listado-card" aria-labelledby="jvp-lista-titulo">
          <header class="jvp-card-cabecera">
            <span class="jvp-card-icon" aria-hidden="true">${icon("blocks")}</span>
            <div>
              <h3 id="jvp-lista-titulo">${esc(t("plugins.instalados.titulo"))}</h3>
              <p class="jvp-card-subtitulo">${esc(t("plugins.instalados.descripcion"))}</p>
            </div>
          </header>
          <div id="plugins-body" class="jvp-card-listado" aria-live="polite" aria-busy="false"></div>
        </section>

        <aside class="jvp-card jvp-zip-card" aria-labelledby="jvp-zip-titulo">
          <header class="jvp-card-cabecera">
            <span class="jvp-card-icon" aria-hidden="true">${icon("plus")}</span>
            <div>
              <h3 id="jvp-zip-titulo">${esc(t("plugins.instalar.titulo"))}</h3>
              <p class="jvp-card-subtitulo">${esc(t("plugins.instalar.descripcion"))}</p>
            </div>
          </header>
          <form id="jvp-zip-form" class="jvp-formulario">
            <div class="jvp-campos">
              <div class="jvp-campo">
                <label for="plugin-zip">${t("plugins.subir_zip")}</label>
                <input type="file" class="input" id="plugin-zip" name="zip" accept=".zip" />
              </div>
              <div class="jvp-campo">
                <label for="plugin-zip-id">${t("plugins.nombre_carpeta")}</label>
                <input type="text" class="input mono" id="plugin-zip-id" name="idCarpeta" placeholder="${esc(t("plugins.nombre_carpeta_placeholder"))}" />
              </div>
            </div>
            <div class="jvp-form-acciones">
              <button type="submit" class="btn btn-primary" id="btn-subir-plugin-zip">${icon("plus")}${t("plugins.btn_subir")}</button>
            </div>
          </form>
        </aside>
      </div>
    </section>`;

  document.getElementById("jvp-zip-form").addEventListener("submit", (evento) => {
    evento.preventDefault();
    subirPluginZip();
  });
  document.getElementById("btn-check-updates").addEventListener("click", buscarActualizacionesPlugins);
  jvpConectarInstalados();
  await recargarPluginsInstalados();
}

function jvpPermisosHtml(permisos) {
  if (!Array.isArray(permisos) || !permisos.length) return `<span class="jvp-sin-dato">${esc(t("plugins.permisos.vacio"))}</span>`;
  return permisos.map(x => `<span class="jvp-permiso mono">${esc(x)}</span>`).join("");
}

function jvpPluginCard(p, indice) {
  const upd = window.__jvpUpdates[p.id];
  const tieneUpdate = Boolean(upd?.hayUpdate);
  const versionHtml = tieneUpdate
    ? `<span class="mono jvp-version-anterior">${esc(p.version)}</span><span class="jvp-version-nueva">→ ${esc(upd.ultima)}</span>`
    : `<span class="mono">${esc(p.version)}</span>`;
  const idTitulo = `jvp-plugin-${indice}-titulo`;
  const actualizado = p.actualizado_en || p.instalado_en || "—";

  return `
    <article class="jvp-plugin-card" aria-labelledby="${idTitulo}">
      <div class="jvp-plugin-cabecera">
        <span class="jvp-plugin-marca" aria-hidden="true">${icon("blocks")}</span>
        <div class="jvp-plugin-identidad">
          <h4 id="${idTitulo}">${esc(p.nombre)}</h4>
          <p class="mono jvp-plugin-id">${esc(p.id)}</p>
        </div>
        <div class="jvp-plugin-insignias">
          <span class="pill ${p.origen === "oficial" ? "pill-sage" : "pill-neutral"}">${esc(p.origen === "oficial" ? t("plugins.oficial") : t("plugins.comunidad"))}</span>
          <span class="pill ${p.activo ? "pill-sage" : "pill-neutral"}">${p.activo ? `<span class="pill-dot"></span>` : ""}${esc(p.activo ? t("plugins.activo") : t("plugins.inactivo"))}</span>
          ${tieneUpdate ? `<span class="pill pill-ochre">${icon("triangleAlert")}${esc(t("plugins.estado.actualizacion"))}</span>` : ""}
        </div>
      </div>

      <dl class="jvp-plugin-meta">
        <div><dt>${esc(t("plugins.table.version"))}</dt><dd>${versionHtml}</dd></div>
        <div><dt>${esc(t("plugins.table.permisos"))}</dt><dd class="jvp-permisos">${jvpPermisosHtml(p.permisos)}</dd></div>
        <div><dt>${esc(t("plugins.table.actualizado"))}</dt><dd class="cell-sub mono">${esc(actualizado)}</dd></div>
      </dl>

      <div class="jvp-plugin-acciones">
        ${tieneUpdate ? `<button type="button" class="btn btn-primary" data-jvp-accion="actualizar" data-id="${esc(p.id)}" data-version="${esc(p.version)}" data-ultima="${esc(upd.ultima)}">${icon("refresh")}${t("prov.btn_actualizar_plugin")}</button>` : ""}
        <button type="button" class="btn btn-ghost" data-jvp-accion="doc" data-id="${esc(p.id)}">${icon("document")}${t("plugins.btn_doc")}</button>
        <button type="button" class="btn btn-ghost" data-jvp-accion="config" data-id="${esc(p.id)}">${icon("sliders")}${t("plugins.config.btn_configurar")}</button>
        ${p.activo
          ? `<button type="button" class="btn btn-ghost" data-jvp-accion="desactivar" data-id="${esc(p.id)}">${t("plugins.btn_desactivar")}</button>`
          : `<button type="button" class="btn btn-ghost" data-jvp-accion="activar" data-id="${esc(p.id)}">${t("plugins.btn_activar")}</button>`}
        <button type="button" class="btn btn-danger jvp-btn-icono" data-jvp-accion="desinstalar" data-id="${esc(p.id)}" data-nombre="${esc(p.nombre)}" aria-label="${esc(t("plugins.btn_desinstalar", { nombre: p.nombre }))}">${icon("trash")}</button>
      </div>
    </article>`;
}

async function recargarPluginsInstalados() {
  const filas = await api("/plugins");
  const body = document.getElementById("plugins-body");
  if (!body) return filas;
  body.setAttribute("aria-busy", "true");

  const activos = filas.filter(p => p.activo).length;
  const conUpdate = filas.filter(p => window.__jvpUpdates[p.id]?.hayUpdate).length;
  window.__jvpStats.instalados = filas.length;
  window.__jvpStats.activos = activos;
  window.__jvpStats.actualizaciones = conUpdate;
  jvpActualizarStats();

  const count = document.getElementById("plugins-count");
  if (count) {
    const extra = conUpdate > 0 ? t("plugins.con_update", { n: conUpdate }) : "";
    count.innerHTML = t("plugins.count_plugins", { n: filas.length, a: activos, extra });
  }

  body.innerHTML = filas.length
    ? filas.map(jvpPluginCard).join("")
    : jvpVacio(t("plugins.lista.vacia.titulo"), t("plugins.lista.vacia.descripcion"), "blocks",
        `<button type="button" class="btn btn-primary" data-jvp-accion="ir-tienda">${icon("search")}${t("plugins.ir_tienda")}</button>`);
  body.setAttribute("aria-busy", "false");

  const irTienda = body.querySelector('[data-jvp-accion="ir-tienda"]');
  irTienda?.addEventListener("click", () => mostrarTabPlugins("tienda", true));
  return filas;
}

function jvpSetUpdatesLoading(cargando, texto) {
  document.querySelectorAll("#btn-check-updates, #jvp-hero-updates").forEach((btn) => {
    if (cargando) {
      if (!btn.dataset.jvpHtmlOriginal) btn.dataset.jvpHtmlOriginal = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = `${icon("refresh")}${texto || t("plugins.btn_buscando")}`;
    } else {
      btn.disabled = false;
      btn.innerHTML = btn.dataset.jvpHtmlOriginal || `${icon("refresh")}${t("plugins.btn_buscar_updates")}`;
      delete btn.dataset.jvpHtmlOriginal;
    }
  });
}

async function activarPlugin(id) {
  try {
    const plugins = await api("/plugins");
    const p = plugins.find((x) => x.id === id);
    if (!p) return toast(t("plugins.no_encontrado"), true);

    const permisos = Array.isArray(p.permisos) ? p.permisos : [];
    const permisosCriticos = jvpPermisosCriticos(permisos);
    if (permisosCriticos.length > 0) {
      const mensaje = t("plugins.confirm_activar", {
        nombre: p.nombre,
        origen: p.origen,
        permisos: permisos.map((x) => "  • " + x).join("\n"),
        asistente: nombreAsistente
      });
      const ok = await jvpConfirm(mensaje, {
        severidad: "danger",
        icono: "triangleAlert",
      });
      if (!ok) return;
    }
    await api(`/plugins/${encodeURIComponent(id)}/activar`, {
      method: "POST",
      body: JSON.stringify({ confirmarPermisos: permisosCriticos.length > 0 }),
    });
    toast(t("plugins.activado"));
    jvpAnunciar(t("plugins.activado"));
    recargarPluginsInstalados();
  } catch (e) { toast(tError(e.message), true); }
}

async function desactivarPlugin(id) {
  try {
    await api(`/plugins/${encodeURIComponent(id)}/desactivar`, { method: "POST" });
    toast(t("plugins.desactivado"));
    jvpAnunciar(t("plugins.desactivado"));
    recargarPluginsInstalados();
  } catch (e) { toast(tError(e.message), true); }
}

async function desinstalarPlugin(id, nombre) {
  const ok = await jvpConfirm(t("plugins.confirm_desinstalar", { nombre }), {
    titulo: t("plugins.btn_desinstalar", { nombre }),
    confirmar: t("plugins.btn_desinstalar", { nombre }),
    severidad: "danger",
    detalle: t("confirm.irreversible"),
    icono: "triangleAlert",
  });
  if (!ok) return;
  try {
    await api(`/plugins/${encodeURIComponent(id)}`, { method: "DELETE" });
    toast(t("plugins.desinstalado"));
    jvpAnunciar(t("plugins.desinstalado"));
    recargarPluginsInstalados();
  } catch (e) { toast(tError(e.message), true); }
}

async function subirPluginZip() {
  const zip = document.getElementById("plugin-zip").files[0];
  const idCarpeta = document.getElementById("plugin-zip-id").value.trim();
  if (!zip) return toast(t("plugins.elegir_zip"), true);
  const aceptado = await verificarTerminosPlugins();
  if (!aceptado) return toast(t("plugins.confirm_terminos"), true);

  const fd = new FormData();
  fd.append("zip", zip);
  if (idCarpeta) fd.append("idCarpeta", idCarpeta);

  const btn = document.getElementById("btn-subir-plugin-zip");
  if (btn) btn.disabled = true;
  try {
    const r = await fetch("/api/plugins/subir", {
      method: "POST",
      body: fd,
      // La subida usa FormData (fetch directo): reenviar el token CSRF que
      // api() mantiene en memoria. Sin él el middleware de plugins la rechaza.
      headers: serviciosCsrfToken ? { "X-CSRF-Token": serviciosCsrfToken } : {},
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || t("err.http", { status: r.status }));
    if (Array.isArray(data.hallazgos) && data.hallazgos.length) {
      await mostrarHallazgos(data.hallazgos, data.id);
    } else {
      toast(t("plugins.instalado", { id: data.id }));
    }
    recargarPluginsInstalados();
  } catch (e) { toast(tError(e.message), true); }
  finally { if (btn) btn.disabled = false; }
}

async function buscarActualizacionesPlugins() {
  jvpSetUpdatesLoading(true, t("plugins.btn_buscando"));
  try {
    const plugins = await api("/plugins");
    if (!plugins.length) return toast(t("plugins.no_plugins_instalados"));
    const ids = plugins.map(p => p.id);
    const r = await api("/plugins/check-updates", { method: "POST", body: JSON.stringify({ ids }) });
    window.__jvpUpdates = r.updates || {};
    const conUpdate = Object.values(window.__jvpUpdates).filter(u => u?.hayUpdate).length;
    if (conUpdate > 0) toast(t("plugins.updates_disponibles", { n: conUpdate }));
    else toast(t("plugins.todo_actualizado"));
    jvpAnunciar(t("plugins.updates_disponibles", { n: conUpdate }));
    await recargarPluginsInstalados();
  } catch (e) {
    toast(t("plugins.error_updates", { err: tError(e.message) }), true);
  } finally {
    jvpSetUpdatesLoading(false);
  }
}

async function actualizarPlugin(id, versionActual, versionNueva) {
  const mensaje = t("plugins.confirm_actualizar", { id, v_actual: versionActual, v_nueva: versionNueva });
  if (!await jvpConfirm(mensaje)) return;

  jvpSetUpdatesLoading(true, t("plugins.btn_actualizando"));
  try {
    const r = await api(`/plugins/${encodeURIComponent(id)}/actualizar`, { method: "POST" });
    toast(t("plugins.actualizado", { v_old: r.version_anterior, v_new: r.version_nueva }));
    if (window.__jvpUpdates) delete window.__jvpUpdates[id];
    await recargarPluginsInstalados();

    if (await jvpConfirm(t("plugins.confirm_reiniciar", { id, v: r.version_nueva, asistente: nombreAsistente }))) {
      try {
        await api("/sistema/detener", { method: "POST" });
        await new Promise(r => setTimeout(r, 1500));
        const init = await api("/sistema/iniciar", { method: "POST" });
        toast(t("plugins.vexI_reiniciado", { pid: init.pid, asistente: nombreAsistente }));
      } catch (e) {
        toast(t("plugins.no_reiniciar", { err: tError(e.message) }), true);
      }
    }
  } catch (e) {
    toast(t("plugins.error_actualizar", { err: tError(e.message) }), true);
  } finally {
    jvpSetUpdatesLoading(false);
  }
}

function jvpConectarTienda() {
  const body = document.getElementById("tienda-body");
  if (!body || body.dataset.jvpDelegado === "1") return;
  body.dataset.jvpDelegado = "1";
  body.addEventListener("click", (evento) => {
    const boton = evento.target.closest("[data-jvp-accion='analizar']");
    if (boton && body.contains(boton)) analizarEInstalar(boton.dataset.paquete || "");
  });
}

function renderTiendaPlugins() {
  const panel = document.getElementById("plugins-panel-tienda");
  if (!panel) return;
  panel.innerHTML = `
    <section class="jvp-seccion" aria-labelledby="jvp-tienda-titulo">
      <div class="jvp-seccion-cabecera">
        <div>
          <p class="jvp-eyebrow">${esc(t("plugins.tab.tienda"))}</p>
          <h2 id="jvp-tienda-titulo">${esc(t("plugins.tienda.vacia.titulo"))}</h2>
          <p>${esc(t("plugins.tienda.descripcion"))}</p>
        </div>
        <span class="count-tag" id="tienda-count"></span>
      </div>
      <form class="jvp-busqueda" id="jvp-tienda-form" role="search" aria-labelledby="jvp-tienda-titulo">
        <label class="sr-only" for="tienda-buscar">${t("plugins.search_placeholder")}</label>
        <input type="search" class="input" id="tienda-buscar" name="q" placeholder="${esc(t("plugins.search_placeholder"))}" autocomplete="off" />
        <button type="submit" class="btn btn-primary" id="btn-tienda-buscar">${icon("search")}${t("prov.search_btn")}</button>
      </form>
      <div id="tienda-body" class="jvp-card-listado" aria-live="polite" aria-busy="false"></div>
    </section>`;

  document.getElementById("jvp-tienda-form").addEventListener("submit", (evento) => {
    evento.preventDefault();
    buscarTienda();
  });
  jvpConectarTienda();
  buscarTienda();
}

async function buscarTienda() {
  const buscador = document.getElementById("tienda-buscar");
  const body = document.getElementById("tienda-body");
  if (!buscador || !body) return;
  const texto = buscador.value.trim();
  body.setAttribute("aria-busy", "true");
  body.innerHTML = `<div class="jvp-estado-carga">${icon("search")}${esc(t("plugins.buscando"))}</div>`;
  try {
    const resultados = await api(`/plugins/tienda/buscar?q=${encodeURIComponent(texto)}`);
    if (seccionActual !== "plugins" || jvpVista !== "listado" || !body.isConnected) return;
    const count = document.getElementById("tienda-count");
    if (count) count.textContent = t("plugins.buscar.resultados", { n: resultados.length });
    const enlaces = resultados.filter(r => r.enlace && jvpUrlSegura(r.enlace));
    if (!resultados.length) {
      body.innerHTML = jvpVacio(t("plugins.sin_resultados"), t("plugins.tienda.descripcion"), "search");
    } else {
      body.innerHTML = resultados.map((r, indice) => {
        const titulo = `jvp-tienda-${indice}-titulo`;
        const enlace = jvpUrlSegura(r.enlace);
        return `
          <article class="jvp-store-card" aria-labelledby="${titulo}">
            <div class="jvp-store-identidad">
              <span class="jvp-plugin-marca" aria-hidden="true">${icon("blocks")}</span>
              <div>
                <h4 id="${titulo}">${esc(r.nombre)}</h4>
                <p class="mono jvp-store-version">${esc(r.version || "")}</p>
                <p class="jvp-store-descripcion">${esc(r.descripcion || "")}</p>
                ${r.autor ? `<p class="cell-sub">${esc(typeof r.autor === "object" ? (r.autor.name || "") : r.autor)}</p>` : ""}
              </div>
            </div>
            <div class="jvp-store-acciones">
              ${enlace ? `<a class="btn btn-ghost" href="${esc(enlace)}" target="_blank" rel="noopener noreferrer">${icon("externalLink")}${t("plugins.tienda.ver_paquete")}</a>` : ""}
              <button type="button" class="btn btn-primary" data-jvp-accion="analizar" data-paquete="${esc(r.nombre)}">${icon("shieldCheck")}${t("plugins.btn_analizar")}</button>
            </div>
          </article>`;
      }).join("");
    }
    body.setAttribute("aria-busy", "false");
    jvpAnunciar(t("plugins.buscar.resultados", { n: resultados.length }));
  } catch (e) {
    if (seccionActual === "plugins" && jvpVista === "listado" && body.isConnected) {
      body.innerHTML = jvpVacio(t("error.generico", { err: tError(e.message) }), t("plugins.tienda.descripcion"), "triangleAlert");
      body.setAttribute("aria-busy", "false");
    }
  }
}

async function analizarEInstalar(paquete) {
  const aceptado = await verificarTerminosPlugins();
  if (!aceptado) return toast(t("plugins.confirm_terminos"), true);
  if (seccionActual !== "plugins") return;
  const modal = crearPaginaAnalisis(paquete);
  try {
    const data = await api("/plugins/analizar", { method: "POST", body: JSON.stringify({ paquete }) });
    if (seccionActual !== "plugins" || jvpVista !== "analisis") return;
    if (data.bloqueado) return pintarAnalisisBloqueado(modal, data);
    pintarAnalisis(modal, data);
  } catch (e) {
    if (seccionActual === "plugins" && jvpVista === "analisis") pintarAnalisisError(modal, tError(e.message));
  }
}

function crearPaginaAnalisis(paquete) {
  jvpVista = "analisis";
  _jvpPagina(
    t("plugins.analisis_titulo"),
    paquete,
    `<div id="jvp-an-body">
       <div class="plugin-empty-hint">
         <div class="jvp-empty-icon" aria-hidden="true">${icon("shieldCheck")}</div>
         <div class="hint">${t("plugins.analisis_sub")}</div>
         <div class="hint jvp-subtexto">${t("plugins.analisis_sub2")}</div>
       </div>
     </div>
     <div class="plugin-config-actions" id="jvp-an-actions">
       <button type="button" class="btn btn-ghost" id="jvp-an-cancel">${t("plugins.config.cancelar")}</button>
     </div>`
  );
  document.getElementById("jvp-an-cancel")?.addEventListener("click", jvpVolver);
  return {
    querySelector: (sel) => document.querySelector(sel),
    remove: jvpVolver,
  };
}

function pintarAnalisisBloqueado(modal, data) {
  const body = document.getElementById("jvp-an-body");
  body.innerHTML = `
    <div class="jvp-sec-box err">
      <span class="lbl">${t("plugins.bloqueado_titulo")}</span>
      ${t("plugins.bloqueado_msg")}
      ${data.motivo ? `<div class="jvp-subtexto">${t("plugins.bloqueado_motivo", { motivo: esc(data.motivo) })}</div>` : ""}
      <div class="jvp-subtexto">${t("plugins.bloqueado_el", { fecha: esc(data.bloqueado_en) })}</div>
    </div>
    <div class="hint">${t("plugins.bloqueado_hint")}</div>`;
  document.getElementById("jvp-an-actions").innerHTML = `<button type="button" class="btn btn-ghost" id="jvp-an-cerrar">${t("plugins.config.cerrar")}</button>`;
  document.getElementById("jvp-an-cerrar")?.addEventListener("click", jvpVolver);
}

function pintarAnalisisError(modal, mensaje) {
  const body = document.getElementById("jvp-an-body");
  body.innerHTML = `<div class="jvp-sec-box err"><span class="lbl">${t("plugins.analisis_error")}</span>${esc(mensaje)}</div>`;
}

function pintarAnalisis(modal, data) {
  const { paquete, metadata, audit } = data;
  const body = document.getElementById("jvp-an-body");
  const actions = document.getElementById("jvp-an-actions");

  let nivel = "ok";
  let titulo = t("plugins.analisis_sin_problemas");
  let detalle = t("plugins.analisis_sin_problemas_desc");

  if (!audit?.ok) {
    nivel = "warn";
    titulo = t("plugins.analisis_no_auditar");
    detalle = audit?.error || t("plugins.analisis_audit_sin_resultado");
  } else if (audit.criticas > 0) {
    nivel = "err";
    titulo = t("plugins.analisis_criticas", { n: audit.criticas });
    detalle = t("plugins.analisis_detalle", { m: audit.moderadas, b: audit.bajas });
  } else if (audit.moderadas > 0 || audit.bajas > 0) {
    nivel = "warn";
    titulo = t("plugins.analisis_menores", { n: audit.total });
    detalle = t("plugins.analisis_detalle", { m: audit.moderadas, b: audit.bajas });
  }

  const metaHtml = metadata ? `
    <dl class="jvp-meta-grid">
      <dt>${t("plugins.analisis_meta_version")}</dt><dd class="mono">${esc(metadata.version || "—")}</dd>
      <dt>${t("plugins.analisis_meta_autor")}</dt><dd>${esc(metadata.author?.name || metadata.author || "—")}</dd>
      <dt>${t("plugins.analisis_meta_licencia")}</dt><dd>${esc(metadata.license || "—")}</dd>
      <dt>${t("plugins.analisis_meta_desc")}</dt><dd>${esc(metadata.description || "—")}</dd>
      <dt>${t("plugins.analisis_meta_homepage")}</dt><dd>${esc(metadata.homepage || "—")}</dd>
    </dl>` : `<div class="hint jvp-hint-bloque">${t("plugins.analisis_no_meta")}</div>`;

  const botonInstalar = nivel === "err"
    ? `<button type="button" class="btn btn-danger" id="jvp-an-forzar">${t("plugins.btn_instalar_forzar")}</button>`
    : `<button type="button" class="btn btn-primary" id="jvp-an-instalar">${t("plugins.btn_instalar")}</button>`;

  body.innerHTML = `
    <div class="jvp-sec-box ${nivel}"><span class="lbl">${esc(titulo)}</span>${jvpTextoSeguro(detalle)}</div>
    ${metaHtml}
    <div class="hint jvp-hint-bloque">${jvpTextoSeguro(t("plugins.analisis_hint"))}</div>`;

  actions.innerHTML = `
    <button type="button" class="btn btn-ghost" id="jvp-an-cancel2">${t("plugins.config.cancelar")}</button>
    ${botonInstalar}`;
  document.getElementById("jvp-an-cancel2")?.addEventListener("click", jvpVolver);

  const instalar = async (forzar) => {
    document.getElementById("jvp-an-instalar")?.setAttribute("disabled", "");
    document.getElementById("jvp-an-forzar")?.setAttribute("disabled", "");
    const btnActivo = forzar ? document.getElementById("jvp-an-forzar") : document.getElementById("jvp-an-instalar");
    if (btnActivo) btnActivo.textContent = t("plugins.btn_instalando");
    try {
      const r = await api("/plugins/instalar", { method: "POST", body: JSON.stringify({ paquete }) });
      toast(t("plugins.instalado", { id: r.id }));
      const entendido = Array.isArray(r.hallazgos) && r.hallazgos.length
        ? await mostrarHallazgos(r.hallazgos, r.id)
        : false;
      jvpTab = "instalados";
      if (!entendido && jvpVista !== "listado") jvpVolver();
      if (seccionActual === "plugins" && jvpVista === "listado") {
        mostrarTabPlugins("instalados");
        recargarPluginsInstalados();
      }
    } catch (e) {
      toast(tError(e.message), true);
      if (btnActivo) {
        btnActivo.disabled = false;
        btnActivo.textContent = forzar ? t("plugins.btn_instalar_forzar") : t("plugins.btn_instalar");
      }
    }
  };

  document.getElementById("jvp-an-instalar")?.addEventListener("click", () => instalar(false));
  document.getElementById("jvp-an-forzar")?.addEventListener("click", async () => {
    const ok = await jvpConfirm(t("plugins.confirm_instalar_forzar"), {
      severidad: "danger",
      icono: "triangleAlert",
    });
    if (ok) instalar(true);
  });
}

async function mostrarHallazgos(hallazgos, idPlugin) {
  if (seccionActual !== "plugins") return true;
  const filas = hallazgos.map(h => `
    <div class="jvp-hallazgo">
      <span class="pill ${h.nivel === "alto" ? "pill-brick" : "pill-neutral"}">${esc(h.nivel)}</span>
      <span class="jvp-hallazgo-detalle"><strong>${esc(h.patron)}</strong><span class="archivo">${esc(h.archivo)}${h.ocurrencias > 1 ? ` (x${h.ocurrencias})` : ""}</span></span>
    </div>`).join("");

  return new Promise((resolve) => {
    jvpVista = "hallazgos";
    jvpResolutor = resolve;
    _jvpPagina(
      t("plugins.hallazgos_titulo"),
      t("plugins.hallazgos_sub", { id: idPlugin }),
      `<div class="jvp-sec-box warn">
         <span class="lbl">${t("plugins.hallazgos_recomendacion")}</span>
         ${t("plugins.hallazgos_desc")}
       </div>
       ${filas}
       <div class="hint jvp-hint-bloque">${jvpTextoSeguro(t("plugins.hallazgos_instalado_no_activo", { id: idPlugin }), ["strong", "code"])}</div>`,
      `<button type="button" class="btn btn-ghost" id="jvp-hall-ver">${t("plugins.btn_abrir_carpeta")}</button>
       <button type="button" class="btn btn-primary" id="jvp-hall-ok">${t("plugins.btn_entendido")}</button>`
    );
    document.getElementById("jvp-hall-ver")?.addEventListener("click", async (evento) => {
      const boton = evento.currentTarget;
      if (boton.disabled) return;
      boton.disabled = true;
      try {
        await api(`/plugins/${encodeURIComponent(idPlugin)}/abrir-carpeta`, { method: "POST", body: "{}" });
      } catch (error) {
        toast(tError(error.message), true);
      } finally {
        boton.disabled = false;
      }
    });
    document.getElementById("jvp-hall-ok")?.addEventListener("click", () => {
      const r = jvpResolutor;
      jvpResolutor = null;
      if (r) r(true);
      jvpVolver();
    });
  });
}

function jvpConectarBloqueados() {
  const body = document.getElementById("bloqueados-body");
  if (!body || body.dataset.jvpDelegado === "1") return;
  body.dataset.jvpDelegado = "1";
  body.addEventListener("click", (evento) => {
    const boton = evento.target.closest("[data-jvp-accion='desbloquear']");
    if (boton && body.contains(boton)) desbloquearPaquete(boton.dataset.paquete || "");
  });
}

async function renderBloqueados() {
  const panel = document.getElementById("plugins-panel-bloqueados");
  if (!panel) return;
  panel.innerHTML = `
    <section class="jvp-seccion" aria-labelledby="jvp-bloqueados-titulo">
      <div class="jvp-seccion-cabecera">
        <div>
          <p class="jvp-eyebrow">${esc(t("plugins.tab.bloqueados"))}</p>
          <h2 id="jvp-bloqueados-titulo">${esc(t("plugins.bloqueados.vacia.titulo"))}</h2>
          <p>${esc(t("plugins.bloqueados.descripcion"))}</p>
        </div>
        <span class="count-tag" id="bloqueados-count"></span>
      </div>

      <form class="jvp-card jvp-bloqueos-form" id="jvp-bloqueos-form" aria-labelledby="jvp-bloqueos-form-titulo">
        <header class="jvp-card-cabecera">
          <span class="jvp-card-icon" aria-hidden="true">${icon("ban")}</span>
          <div>
            <h3 id="jvp-bloqueos-form-titulo">${esc(t("plugins.bloqueados_titulo_paquete"))}</h3>
            <p class="jvp-card-subtitulo">${esc(t("plugins.bloqueados_hint"))}</p>
          </div>
        </header>
        <div class="jvp-campos">
          <div class="jvp-campo">
            <label for="bloq-paquete">${t("plugins.table.paquete")}</label>
            <input type="text" class="input mono" id="bloq-paquete" name="paquete" placeholder="${esc(t("plugins.bloqueados_placeholder_paquete"))}" />
          </div>
          <div class="jvp-campo">
            <label for="bloq-motivo">${t("plugins.bloqueados_motivo")}</label>
            <input type="text" class="input" id="bloq-motivo" name="motivo" placeholder="${esc(t("plugins.bloqueados_placeholder_motivo"))}" />
          </div>
        </div>
        <div class="jvp-form-acciones">
          <button type="submit" class="btn btn-primary" id="btn-bloquear">${icon("ban")}${t("plugins.bloqueados_btn")}</button>
        </div>
      </form>

      <div id="bloqueados-body" class="jvp-card-listado" aria-live="polite" aria-busy="false"></div>
    </section>`;

  document.getElementById("jvp-bloqueos-form").addEventListener("submit", (evento) => {
    evento.preventDefault();
    bloquearPaquete();
  });
  jvpConectarBloqueados();
  await recargarBloqueados();
}

async function recargarBloqueados() {
  const filas = await api("/plugins/bloqueados");
  const body = document.getElementById("bloqueados-body");
  if (!body) return filas;
  body.setAttribute("aria-busy", "true");
  window.__jvpStats.bloqueados = filas.length;
  jvpActualizarStats();

  const count = document.getElementById("bloqueados-count");
  if (count) count.textContent = t("plugins.buscar.resultados", { n: filas.length });

  body.innerHTML = filas.length ? filas.map(f => {
    const paquete = esc(f.paquete);
    return `
      <article class="jvp-blocked-card">
        <div class="jvp-blocked-identidad">
          <span class="jvp-plugin-marca" aria-hidden="true">${icon("ban")}</span>
          <div>
            <h4 class="mono">${paquete}</h4>
            <p>${esc(f.motivo || "—")}</p>
            <p class="cell-sub">${esc(t("plugins.table.bloqueado_el"))}: ${esc(f.bloqueado_en || "—")}</p>
          </div>
        </div>
        <button type="button" class="btn btn-ghost" data-jvp-accion="desbloquear" data-paquete="${paquete}">${t("plugins.bloqueados_desbloquear")}</button>
      </article>`;
  }).join("") : jvpVacio(t("plugins.bloqueados.vacia.titulo"), t("plugins.bloqueados_vacio"), "ban");
  body.setAttribute("aria-busy", "false");
  return filas;
}

async function bloquearPaquete() {
  const paquete = document.getElementById("bloq-paquete").value.trim();
  const motivo = document.getElementById("bloq-motivo").value.trim();
  if (!paquete) return toast(t("plugins.bloqueados_falta_paquete"), true);
  try {
    await api("/plugins/bloqueados", { method: "POST", body: JSON.stringify({ paquete, motivo }) });
    toast(t("plugins.bloqueados_bloqueado", { paquete }));
    jvpAnunciar(t("plugins.bloqueados_bloqueado", { paquete }));
    document.getElementById("bloq-paquete").value = "";
    document.getElementById("bloq-motivo").value = "";
    recargarBloqueados();
  } catch (e) { toast(tError(e.message), true); }
}

async function desbloquearPaquete(paquete) {
  if (!await jvpConfirm(t("plugins.bloqueados_confirm_desbloquear", { paquete }))) return;
  try {
    await api(`/plugins/bloqueados/${encodeURIComponent(paquete)}`, { method: "DELETE" });
    toast(t("plugins.bloqueados_desbloqueado", { paquete }));
    jvpAnunciar(t("plugins.bloqueados_desbloqueado", { paquete }));
    recargarBloqueados();
  } catch (e) { toast(tError(e.message), true); }
}

async function verificarTerminosPlugins() {
  let info;
  try { info = await api("/plugins/terminos"); }
  catch (e) { toast(t("error.verificar_terminos", { err: tError(e.message) }), true); return false; }
  if (info.aceptado) return true;
  return await mostrarModalTerminos(info.texto, info.version);
}

function mostrarModalTerminos(texto, version) {
  if (seccionActual !== "plugins") return Promise.resolve(false);
  const vistaAnterior = jvpVista;
  const tabAnterior = jvpTab;
  return new Promise((resolve) => {
    jvpVista = "terminos";
    jvpResolutor = resolve;
    _jvpPagina(
      t("plugins.terminos_titulo"),
      t("plugins.terminos_sub", { version }),
      `<div class="plugin-terminos-texto">${esc(texto)}</div>`,
      `<button type="button" class="btn btn-ghost" id="jvp-term-cancel">${t("plugins.config.cancelar")}</button>
       <button type="button" class="btn btn-primary" id="jvp-term-accept">${t("plugins.terminos_aceptar")}</button>`
    );
    document.getElementById("jvp-term-cancel")?.addEventListener("click", () => {
      const r = jvpResolutor;
      jvpResolutor = null;
      if (r) r(false);
      jvpVista = vistaAnterior;
      jvpTab = tabAnterior;
      vistaPlugins();
    });
    document.getElementById("jvp-term-accept")?.addEventListener("click", async () => {
      try {
        await api("/plugins/terminos", { method: "POST", body: JSON.stringify({ version }) });
        toast(t("plugins.terminos_aceptados"));
        const r = jvpResolutor;
        jvpResolutor = null;
        if (r) r(true);
        jvpVista = vistaAnterior === "terminos" ? "listado" : vistaAnterior;
        jvpTab = tabAnterior;
        vistaPlugins();
      } catch (e) { toast(tError(e.message), true); }
    });
  });
}

async function abrirConfigPlugin(id) {
  // Nunca reutilizar listeners ni puertos de una configuración anterior.
  jvpLimpiarPuente(false);
  const generacion = jvpConfigGeneracion;
  try {
    const data = await api(`/plugins/${encodeURIComponent(id)}/config`);
    if (seccionActual !== "plugins" || generacion !== jvpConfigGeneracion) return;
    jvpConfigActual = { ...data, id, forzarJson: false };
    renderModalConfig();
  } catch (e) {
    if (generacion === jvpConfigGeneracion) toast(tError(e.message), true);
  }
}

function renderModalConfig() {
  if (!jvpConfigActual) return;
  const modoTxt =
    jvpConfigActual.settingsMode === "auto" ? t("plugins.config.modo_auto") :
    jvpConfigActual.settingsMode === "custom" ? t("plugins.config.modo_custom") :
                                                t("plugins.config.modo_json");

  jvpVista = "config";
  _jvpPagina(
    t("plugins.config.titulo", { id: jvpConfigActual.id }),
    modoTxt,
    `<div class="plugin-config-fields" id="jvp-body"></div>
     <div class="plugin-config-actions" id="jvp-actions"></div>`,
    "",
    t("plugins.sub.config"),
    jvpConfigActual.id,
    "config"
  );

  const body = document.getElementById("jvp-body");
  const actions = document.getElementById("jvp-actions");

  if (jvpConfigActual.settingsMode === "auto" && Array.isArray(jvpConfigActual.schema)) {
    renderConfigAuto(body, actions);
    hidratarSelectsDinamicos();
  } else if (jvpConfigActual.settingsMode === "custom") {
    renderConfigCustom(body, actions);
  } else {
    renderConfigJSON(body, actions);
  }
}

function renderConfigAuto(body, actions) {
  const { schema, values } = jvpConfigActual;
  body.innerHTML = schema.map((campo, indice) => {
    const val = values[campo.key] ?? (campo.default ?? "");
    const key = esc(campo.key);
    const label = esc(campo.label || campo.key);
    const id = `jvp-field-${indice}`;

    if (campo.type === "toggle") {
      const checked = val === true || val === "true" || val === 1 || val === "1";
      return `<div class="jvp-campo"><label class="jvp-toggle" for="${id}"><input type="checkbox" switch class="jvp-switch" id="${id}" name="${key}" data-key="${key}" data-tipo="toggle" ${checked ? "checked" : ""}>${label}</label></div>`;
    }
    if (campo.type === "password") {
      const tieneGuardado = val && String(val).startsWith("••••");
      return `<div class="jvp-campo"><label for="${id}">${label}</label><input type="password" id="${id}" name="${key}" class="input" data-key="${key}" data-tipo="password" ${tieneGuardado ? `placeholder="${esc(String(val))} ${t("plugins.config.valor_guardado")}"` : ""} autocomplete="new-password">${tieneGuardado ? `<div class="hint">${t("plugins.config.password_hint")}</div>` : ""}</div>`;
    }
    if (campo.type === "select") {
      const estaticas = Array.isArray(campo.opciones) ? campo.opciones : [];
      const opcionesHtml = estaticas.map((op) => {
        const valor = typeof op === "object" ? op.valor : op;
        const etiqueta = typeof op === "object" ? op.label : op;
        const sel = String(val) === String(valor) ? "selected" : "";
        return `<option value="${esc(String(valor))}" ${sel}>${esc(String(etiqueta))}</option>`;
      }).join("");
      const necesitaAsync = campo.from ? "1" : "0";
      const valorActual = esc(String(val ?? (campo.default ?? "")));
      return `<div class="jvp-campo"><label for="${id}">${label}</label><select id="${id}" name="${key}" class="input" data-key="${key}" data-tipo="select" data-from="${esc(campo.from || "")}" data-valor-actual="${valorActual}" data-async="${necesitaAsync}">${opcionesHtml}</select><div class="hint" id="jvp-hint-${key}"></div></div>`;
    }
    if (campo.type === "textarea") {
      return `<div class="jvp-campo"><label for="${id}">${label}</label><textarea id="${id}" name="${key}" class="input jvp-textarea-codigo" data-key="${key}" data-tipo="textarea" rows="6">${esc(String(val))}</textarea></div>`;
    }
    return `<div class="jvp-campo"><label for="${id}">${label}</label><input type="text" id="${id}" name="${key}" class="input" data-key="${key}" data-tipo="text" value="${esc(String(val))}"></div>`;
  }).join("");

  actions.innerHTML = `<button type="button" class="btn btn-ghost" id="jvp-cancel">${t("plugins.config.cancelar")}</button><button type="button" class="btn btn-primary" id="jvp-save">${t("plugins.config.guardar")}</button>`;
  document.getElementById("jvp-cancel")?.addEventListener("click", cerrarConfigPlugin);
  document.getElementById("jvp-save")?.addEventListener("click", guardarConfigAuto);
}

async function guardarConfigAuto() {
  const body = document.getElementById("jvp-body");
  const values = {};
  body.querySelectorAll("[data-key]").forEach(el => {
    const key = el.dataset.key;
    const tipo = el.dataset.tipo;
    if (tipo === "toggle") values[key] = el.checked ? "true" : "false";
    else if (tipo === "password") { if (el.value) values[key] = el.value; }
    else values[key] = el.value;
  });
  try {
    const r = await api(`/plugins/${encodeURIComponent(jvpConfigActual.id)}/config`, { method: "POST", body: JSON.stringify({ values }) });
    toast(t("plugins.config.guardada_n", { n: r.guardadas.length }));
    jvpAnunciar(t("plugins.config.guardada"));
    cerrarConfigPlugin();
  } catch (e) { toast(tError(e.message), true); }
}

function renderConfigCustom(body, actions) {
  const id = jvpConfigActual.id;
  const titulo = t("plugins.config.titulo", { id });

  // Recrear el iframe implica retirar primero el bridge anterior completo.
  jvpLimpiarPuente(false);
  jvpConfigNonce = jvpCrearNonce();
  jvpConfigOrigenOpaque = null;
  const settingsUrl = new URL(`/api/plugins/${encodeURIComponent(id)}/settings`, window.location.origin);
  settingsUrl.searchParams.set("lang", jvpIdiomaActual());
  settingsUrl.searchParams.set("nonce", jvpConfigNonce);
  settingsUrl.searchParams.set("parentOrigin", window.location.origin);

  body.innerHTML = `
    <div class="jvp-iframe-wrap">
      <iframe id="jvp-iframe" class="jvp-iframe" title="${esc(titulo)}"
        src="${esc(settingsUrl.href)}"
        sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer"></iframe>
    </div>`;
  actions.innerHTML = `<button type="button" class="btn btn-ghost" id="jvp-cancel" data-jvp-i18n="plugins.config.cerrar">${t("plugins.config.cerrar")}</button>`;
  document.getElementById("jvp-cancel")?.addEventListener("click", cerrarConfigPlugin);

  const iframe = document.getElementById("jvp-iframe");
  jvpConfigIframe = iframe;

  const pendientes = [];
  let canalListo = false;

  const enviar = (mensaje) => {
    if (!iframe.contentWindow || !jvpConfigNonce || jvpConfigIframe !== iframe) return false;
    const payload = {
      ...mensaje,
      lang: mensaje.lang ?? jvpIdiomaActual(),
      nonce: jvpConfigNonce,
    };

    if (!canalListo) {
      const indice = pendientes.findIndex((item) =>
        item.type === payload.type
        && ["vexi:theme", "vexi:lang", "vexi:config"].includes(payload.type)
      );
      if (indice >= 0) pendientes[indice] = payload;
      else {
        if (pendientes.length >= 50) pendientes.shift();
        pendientes.push(payload);
      }
      return false;
    }

    let enviado = false;
    if (jvpConfigPort) {
      try {
        jvpConfigPort.postMessage(payload);
        enviado = true;
      } catch {}
    }

    // El iframe conserva un origen opaco: "*" es el único targetOrigin
    // posible. source + nonce autentican el WindowProxy receptor. Esta copia
    // mantiene clientes legacy; el cliente moderno la ignora cuando ya tiene
    // el MessagePort negociado.
    try {
      iframe.contentWindow.postMessage(payload, "*");
      enviado = true;
    } catch {}

    return enviado;
  };
  jvpConfigEnviar = enviar;

  // El iframe no comparte localStorage: le enviamos el tema ya resuelto
  // ("light" o "dark", nunca "auto") y lo seguimos enviando si cambia.
  const enviarTema = (evento) => {
    const efectivo = evento?.detail?.efectivo;
    const theme = efectivo === "dark" || efectivo === "light" ? efectivo : temaEfectivo();
    enviar({
      type: "vexi:theme",
      theme,
      lang: jvpIdiomaActual(),
    });
  };
  const enviarEstado = () => {
    enviarTema();
    enviar({
      type: "vexi:config",
      lang: jvpIdiomaActual(),
      secretFields: [...jvpSecretFieldsActuales()],
      values: jvpConfigActual.values,
    });
  };

  const manejarMensaje = async (msg) => {
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
    if (!jvpConfigNonce || msg.nonce !== jvpConfigNonce) return;

    if (msg.type === "vexi:getConfig") {
      enviarEstado();
      return;
    }
    if (msg.type === "vexi:setConfig") {
      try {
        const values = msg.values && typeof msg.values === "object" && !Array.isArray(msg.values)
          ? msg.values
          : {};
        const r = await api(`/plugins/${encodeURIComponent(jvpConfigActual.id)}/config`, { method: "POST", body: JSON.stringify({ values }) });
        // El panel conserva sólo una copia enmascarada de los secretos.
        Object.assign(jvpConfigActual.values, jvpValoresSinSecretos(values));
        enviar({ type: "vexi:setConfigOk", lang: jvpIdiomaActual(), guardadas: r.guardadas });
        toast(t("plugins.config.guardada"));
      } catch (e) {
        const data = e?.data || {};
        const errorCode = jvpCodigosErrorPlugin.has(data.errorCode)
          ? data.errorCode
          : "server.saveFailed";
        const errorParams = data.errorParams
          && typeof data.errorParams === "object"
          && !Array.isArray(data.errorParams)
          ? data.errorParams
          : {};
        enviar({
          type: "vexi:setConfigError",
          lang: jvpIdiomaActual(),
          error: tError(e.message),
          errorCode,
          errorParams,
        });
      }
      return;
    }
    if (msg.type === "vexi:notificar") {
      try {
        await api("/notificaciones/plugin", {
          method: "POST",
          body: JSON.stringify({
            plugin_id: jvpConfigActual.id,
            titulo: String(msg.titulo || "").slice(0, 300),
            mensaje: String(msg.mensaje || "").slice(0, 2000),
            nivel: ["info", "aviso", "error"].includes(msg.nivel) ? msg.nivel : "info",
            destino: msg.destino,
          }),
        });
        enviar({ type: "vexi:notificarOk", lang: jvpIdiomaActual() });
        toast(t("notif.nueva"));
      } catch (e) {
        enviar({ type: "vexi:notificarError", lang: jvpIdiomaActual(), error: tError(e.message) });
      }
      return;
    }
  };

  jvpConfigMessageHandler = (event) => {
    // El WindowProxy concreto es la primera frontera: otro iframe sandbox
    // comparte origin === "null", pero no puede ser esta fuente.
    if (event.source !== iframe.contentWindow) return;

    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.type !== "vexi:ready") return;
    if (!jvpConfigNonce || msg.nonce !== jvpConfigNonce) return;
    if (!jvpOrigenRemitenteConfiable(event)) return;
    jvpConfigRemitente = event.source;

    // El primer ready fija el WindowProxy autenticado. No recreamos el
    // iframe ni reenviamos el estado ante un ready duplicado: así no se
    // sobrescribe lo que la persona ya está editando.
    if (jvpConfigPort) return;
    if (typeof globalThis.MessageChannel !== "function") return;

    const canal = new MessageChannel();
    const port = canal.port1;
    jvpConfigPort = port;
    port.onmessage = (messageEvent) => {
      Promise.resolve(manejarMensaje(messageEvent.data)).catch(() => {
        // Los errores del canal no se registran: el payload puede contener secretos.
      });
    };
    port.onmessageerror = () => {};
    port.start();

    // El sandbox tiene origen opaco, por lo que el traspaso inicial del
    // puerto necesita "*". Este es el único postMessage al iframe y no
    // contiene configuración, tema, idioma ni credenciales.
    iframe.contentWindow.postMessage({
      type: "vexi:connect",
      lang: jvpIdiomaActual(),
      nonce: jvpConfigNonce,
    }, "*", [canal.port2]);
    canalListo = true;

    while (pendientes.length) {
      const payload = pendientes.shift();
      try {
        port.postMessage(payload);
      } catch {
        break;
      }
    }
    enviarEstado();
  };
  window.addEventListener("message", jvpConfigMessageHandler);

  jvpThemeHandler = (ev) => {
    if (ev.type === "vexi:tema" || ev.key === null || (ev.key && /tema|theme/i.test(ev.key))) enviarTema(ev);
  };
  window.addEventListener("storage", jvpThemeHandler);
  window.addEventListener("vexi:tema", jvpThemeHandler);

  jvpLanguageHandler = (ev) => {
    const esStorage = ev.type === "storage";
    const esEvento = ev.type === "vexi:idioma";
    if (!esEvento && !(esStorage && ev.key === "vexi-lang")) return;
    const candidato = esStorage ? ev.newValue : ev.detail?.lang;
    const lang = candidato === "en" || candidato === "es" ? candidato : jvpIdiomaActual();
    jvpActualizarIdiomaConfig();
    enviar({ type: "vexi:lang", lang });
  };
  window.addEventListener("storage", jvpLanguageHandler);
  window.addEventListener("vexi:idioma", jvpLanguageHandler);

  // El iframe anuncia `vexi:ready` al terminar su script; reenviar el estado
  // en `load` sobrescribía lo que la persona ya había empezado a escribir.
}

function renderConfigJSON(body, actions) {
  const valores = jvpConfigActual.values || {};
  const vacio = Object.keys(valores).length === 0 && !jvpConfigActual.forzarJson;

  if (vacio) {
    body.innerHTML = jvpVacio(t("plugins.config.sin_config"), t("plugins.config.sin_config_desc"), "sliders",
      `<button type="button" class="btn btn-outline" id="jvp-json-reveal">${t("plugins.config.reveal_json")}</button>`);
    actions.innerHTML = `<button type="button" class="btn btn-ghost" id="jvp-cancel">${t("plugins.config.cerrar")}</button>`;
    document.getElementById("jvp-cancel")?.addEventListener("click", cerrarConfigPlugin);
    document.getElementById("jvp-json-reveal")?.addEventListener("click", () => {
      jvpConfigActual.values = {};
      jvpConfigActual.forzarJson = true;
      renderModalConfig();
    });
    return;
  }

  const json = JSON.stringify(valores, null, 2);
  body.innerHTML = `
    <div class="jvp-campo">
      <label for="jvp-json">${t("plugins.config.json_label")}</label>
      <textarea class="input mono jvp-textarea-codigo" id="jvp-json" rows="14" spellcheck="false">${esc(json)}</textarea>
    </div>
    <div class="hint jvp-hint-bloque">${t("plugins.config.json_hint")}</div>`;
  actions.innerHTML = `<button type="button" class="btn btn-ghost" id="jvp-cancel">${t("plugins.config.cancelar")}</button><button type="button" class="btn btn-primary" id="jvp-save">${t("plugins.config.guardar")}</button>`;
  document.getElementById("jvp-cancel")?.addEventListener("click", cerrarConfigPlugin);
  document.getElementById("jvp-save")?.addEventListener("click", async () => {
    let values;
    try { values = JSON.parse(document.getElementById("jvp-json").value || "{}"); }
    catch (e) { toast(t("plugins.config.json_invalido", { err: e.message }), true); return; }
    try {
      await api(`/plugins/${encodeURIComponent(jvpConfigActual.id)}/config`, { method: "POST", body: JSON.stringify({ values }) });
      toast(t("plugins.config.guardada"));
      jvpAnunciar(t("plugins.config.guardada"));
      cerrarConfigPlugin();
    } catch (e) { toast(tError(e.message), true); }
  });
}

async function hidratarSelectsDinamicos() {
  const body = document.getElementById("jvp-body");
  if (!body) return;
  const selects = body.querySelectorAll("select[data-from]");
  for (const sel of selects) {
    const from = sel.dataset.from;
    const valorActual = sel.dataset.valorActual || "";
    if (!from) continue;
    let opciones = [];
    try {
      if (from === "proveedores_ia") {
        const proveedores = await api("/proveedores");
        opciones.push({ valor: "local", label: t("plugins.config.select_local_ollama") });
        for (const p of proveedores) {
          if (p.tipo === "local" && String(p.nombre).toLowerCase() === "ollama") continue;
          const etiqueta = p.activo
            ? `${p.nombre} (${p.formato})`
            : `${p.nombre} (${p.formato})${t("plugins.config.select_inactivo")}`;
          opciones.push({ valor: p.nombre, label: etiqueta });
        }
        if (opciones.length === 1) {
          const hint = document.getElementById(`jvp-hint-${sel.dataset.key}`);
          if (hint) {
            hint.innerHTML = t("plugins.config.select_hint_proveedores");
            // La CSP del panel bloquea los handlers inline: el enlace usa un
            // data-attribute y este listener para navegar a Proveedores.
            hint.querySelector("[data-vexi-ir]")?.addEventListener("click", (e) => {
              e.preventDefault();
              cerrarConfigPlugin();
              if (typeof irASeccion === "function") irASeccion("proveedores");
            });
          }
        }
      }
    } catch (e) { console.error(t("plugins.opciones_error", { err: e.message })); }
    if (valorActual && !opciones.some(o => String(o.valor) === valorActual)) {
      opciones.unshift({ valor: valorActual, label: `${valorActual}${t("plugins.config.select_no_configurado")}` });
    }
    sel.innerHTML = opciones.map(o => {
      const selAttr = String(o.valor) === valorActual ? "selected" : "";
      return `<option value="${esc(String(o.valor))}" ${selAttr}>${esc(o.label)}</option>`;
    }).join("");
  }
}

function cerrarConfigPlugin() {
  jvpVolver();
}

async function abrirDocPlugin(id) {
  if (seccionActual !== "plugins") return;
  jvpVista = "doc";
  _jvpPagina(
    t("plugins.doc_titulo", { id }),
    t("plugins.doc_sub"),
    `<div class="plugin-doc-content" id="jvp-doc-body">
       ${cargandoSkeleton(t("plugins.doc_cargando"))}
     </div>`,
    "",
    t("plugins.sub.doc"),
    id,
    "doc"
  );

  const body = document.getElementById("jvp-doc-body");
  try {
    const data = await api(`/plugins/${encodeURIComponent(id)}/readme`);
    if (seccionActual !== "plugins" || jvpVista !== "doc") return;
    if (!data.existe) {
      body.innerHTML = jvpVacio(t("plugins.doc_sin_doc"), t("plugins.doc_sin_doc_desc"), "document");
      return;
    }
    body.innerHTML = `<div class="jvp-md-content">${renderizarMarkdown(data.contenido)}</div>`;
  } catch (e) {
    body.innerHTML = `<div class="jvp-sec-box err"><span class="lbl">${t("plugins.doc_error")}</span>${esc(tError(e.message))}</div>`;
  }
}

function renderizarMarkdown(md) {
  if (!md) return "";
  let html = String(md).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  html = html.replace(/```([^\n]*)\n([\s\S]*?)```/g, (_, lang, code) => `<pre class="jvp-md-code"><code>${code.replace(/\n+$/, "")}</code></pre>`);
  html = html.replace(/^###### (.*)$/gm, "<h6>$1</h6>").replace(/^##### (.*)$/gm, "<h5>$1</h5>").replace(/^#### (.*)$/gm, "<h4>$1</h4>").replace(/^### (.*)$/gm, "<h3>$1</h3>").replace(/^## (.*)$/gm, "<h2>$1</h2>").replace(/^# (.*)$/gm, "<h1>$1</h1>");
  html = html.replace(/^---+$/gm, "<hr>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, etiqueta, destino) => {
    const url = String(destino).replace(/&amp;/g, "&").trim();
    if (!jvpUrlSegura(url)) return etiqueta;
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${etiqueta}</a>`;
  });
  html = html.replace(/^&gt; (.*)$/gm, "<blockquote>$1</blockquote>");
  html = html.replace(/(?:^|\n)((?:[-*] .*(?:\n|$))+)/g, (match, items) => {
    const lis = items.trim().split(/\n/).filter(Boolean).map(l => `<li>${l.replace(/^[-*] /, "")}</li>`).join("");
    return `\n<ul>${lis}</ul>\n`;
  });
  html = html.replace(/(?:^|\n)((?:\d+\. .*(?:\n|$))+)/g, (match, items) => {
    const lis = items.trim().split(/\n/).filter(Boolean).map(l => `<li>${l.replace(/^\d+\. /, "")}</li>`).join("");
    return `\n<ol>${lis}</ol>\n`;
  });
  html = html.split(/\n{2,}/).map(bloque => {
    bloque = bloque.trim();
    if (!bloque) return "";
    if (/^<(h[1-6]|ul|ol|pre|blockquote|hr)/.test(bloque)) return bloque;
    return `<p>${bloque.replace(/\n/g, "<br>")}</p>`;
  }).join("\n");
  if (window.DOMPurify?.sanitize) {
    return window.DOMPurify.sanitize(html, { ADD_ATTR: ["target", "rel"] });
  }
  return html;
}

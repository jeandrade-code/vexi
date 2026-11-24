// ==================================================================
// HELPERS GLOBALES PARA LA VENTANA FLOTANTE
// (requiere que i18n.js esté cargado antes)
// ==================================================================

const ICONS = {
  brain: '<path d="M9 4a3 3 0 0 0-3 3v1a3 3 0 0 0 0 6v1a3 3 0 0 0 3 3"/><path d="M15 4a3 3 0 0 1 3 3v1a3 3 0 0 1 0 6v1a3 3 0 0 1-3 3"/><path d="M9 4v16"/><path d="M15 4v16"/><path d="M9 9h6"/><path d="M9 15h6"/>',
  bookmark: '<path d="M6 3h12a1 1 0 011 1v17l-7-4-7 4V4a1 1 0 011-1z"/>',
  download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>',
  pencil: '<path d="M16.5 3.5a2.1 2.1 0 013 3L8 18l-4 1 1-4 11.5-11.5z"/>',
  play: '<path d="M7 4.5v15l13-7.5L7 4.5z"/>',
  terminal: '<path d="M4 5h16v14H4z"/><path d="M7 9l3 3-3 3"/><path d="M12 15h5"/>',
  code: '<path d="M8.5 7.5L4 12l4.5 4.5"/><path d="M15.5 7.5L20 12l-4.5 4.5"/><path d="M13.5 5.5l-3 13"/>',
  braces: '<path d="M8 4.5c-1.8 0-2.7 1-2.7 2.8v2.3c0 1.1-.5 1.9-1.8 2.4 1.3.5 1.8 1.3 1.8 2.4v2.3c0 1.8.9 2.8 2.7 2.8"/><path d="M16 4.5c1.8 0 2.7 1 2.7 2.8v2.3c0 1.1.5 1.9 1.8 2.4-1.3.5-1.8 1.3-1.8 2.4v2.3c0 1.8-.9 2.8-2.7 2.8"/>',
  activity: '<path d="M3 12h4l2 7 4-14 2 7h6"/>',
  message: '<path d="M4 5h16v11H8l-4 4V5z"/>',
  server: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><circle cx="7" cy="7" r="0.8" fill="currentColor" stroke="none"/><circle cx="7" cy="17" r="0.8" fill="currentColor" stroke="none"/>',
  sliders: '<path d="M5 6h14M5 12h14M5 18h14"/><circle cx="9" cy="6" r="1.8" fill="var(--card)"/><circle cx="15" cy="12" r="1.8" fill="var(--card)"/><circle cx="8" cy="18" r="1.8" fill="var(--card)"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0"/><path d="M12 18v3"/>',
  send: '<path d="M4 12l16-8-6 16-3-6-7-2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M5 7h14M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-9 0l1 12a1 1 0 001 1h6a1 1 0 001-1l1-12"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  inbox: '<path d="M4 12h5l1.5 3h3L15 12h5"/><path d="M4 12l1.5-7h13L20 12v7H4v-7z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  refresh: '<path d="M3.5 12a8.5 8.5 0 0114.2-6.3L20 8"/><path d="M20 3.5V8h-4.5"/><path d="M20.5 12a8.5 8.5 0 01-14.2 6.3L4 16"/><path d="M4 20.5V16h4.5"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12" rx="1.6"/><path d="M8.5 20h7M12 16.5V20"/>',
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-6h4v6"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none"/><path d="M21 16.5l-5.6-5.6a1.5 1.5 0 00-2.1 0L4 20"/>',
  document: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 01-1 1H7a1 1 0 01-1-1V4.5a1 1 0 011-1z"/><path d="M13.5 3.5V8H18"/><path d="M9 12.5h6M9 16h6"/>',
  paperclip: '<path d="M20 12.2l-7.8 7.8a4.5 4.5 0 01-6.4-6.4l8-8a3 3 0 014.2 4.2l-7.8 7.8a1.5 1.5 0 01-2.1-2.1l7.1-7.1"/>',
  gear: '<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>',
};

const SVG_OJO_ABIERTO = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
       stroke-linecap="round" stroke-linejoin="round">
    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
    <circle cx="12" cy="12" r="3"/>
  </svg>`;

const SVG_OJO_CERRADO = `
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"
       stroke-linecap="round" stroke-linejoin="round">
    <path d="M3 11c3 3.5 6 5 9 5s6-1.5 9-5"/>
    <path d="M6 13.5l-1 2"/>
    <path d="M10 15l-0.5 2"/>
    <path d="M14 15l0.5 2"/>
    <path d="M18 13.5l1 2"/>
  </svg>`;

function icon(name, extra) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" ${extra || ""}>${ICONS[name] || ""}</svg>`;
}

// ------------------------------------------------------------------
// Utilidades
// ------------------------------------------------------------------
function esc(s) {
  return (s ?? "").toString().replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

/** Localiza los errores del backend cuando el motor i18n expone tError(). */
function mensajeErrorLocalizado(error) {
  const crudo = error && typeof error === "object" && "message" in error
    ? error.message
    : error;
  const texto = String(crudo ?? "").trim();
  if (typeof tError === "function") {
    const localizado = String(tError(texto) || "").trim();
    if (localizado) return localizado;
  }
  if (texto) return texto;
  return typeof t === "function" ? t("toast.error") : "Error";
}

var EXTENSIONES_IMAGEN = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;
function esImagenPorArchivo(a) {
  if (a?.tipo_mime && a.tipo_mime.startsWith("image/")) return true;
  return EXTENSIONES_IMAGEN.test(a?.nombre_archivo || "");
}

function toast(msg, esError) {
  let t_el = document.getElementById("toast");
  if (!t_el) {
    t_el = document.createElement("div");
    t_el.id = "toast";
    t_el.className = "toast";
    document.body.appendChild(t_el);
  }
  t_el.setAttribute("role", esError ? "alert" : "status");
  t_el.setAttribute("aria-live", esError ? "assertive" : "polite");
  t_el.setAttribute("aria-atomic", "true");
  t_el.innerHTML = `<span class="dot" aria-hidden="true"></span><span>${esc(msg)}</span>`;
  t_el.className = "toast show" + (esError ? " err" : "");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t_el.className = "toast"; }, 2600);
}

function emptyState(msg) {
  return `<div class="empty-state">${icon("inbox")}<div>${esc(msg)}</div></div>`;
}

function setView(title, lede, bodyHtml, topActionsHtml) {
  const view = document.getElementById("view");
  if (view) {
    view.innerHTML = bodyHtml;
    view.classList.remove("view-fade");
    void view.offsetWidth;
    view.classList.add("view-fade");
  }
  const ta = document.getElementById("topbar-actions");
  if (ta) ta.innerHTML = topActionsHtml || "";
  const crumb = document.getElementById("crumb-current");
  if (crumb) crumb.textContent = title || "";
  const vt = document.getElementById("view-title");
  if (vt) vt.textContent = title || "";
  const vl = document.getElementById("view-lede");
  if (vl) vl.textContent = lede || "";
}

async function api(path, opts = {}) {
  let url = path;
  if (path.startsWith("/chat/")) {
    url = `/api${path}`;
  } else if (path.startsWith("/vision/")) {
    url = path;
  } else {
    url = `/admin/api${path}`;
  }

  const r = await fetch(url, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json" },
    body: opts.body ? opts.body : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

// ------------------------------------------------------------------
// Estado global
// ------------------------------------------------------------------
var seccionActual = "chat";
var intervaloChatIA = null;

function chatIACardHtml() {
  return `<div id="in-chatia">
    <button id="in-btn-chatia-toggle" type="button"></button>
    <span id="in-chatia-pill"><span id="in-chatia-pill-text"></span></span>
    <div id="in-chatia-sub"></div>
  </div>`;
}

async function actualizarChatIA() { /* no aplica */ }
async function alternarChatIA() { /* no aplica */ }

function iniciarEsperaChat() {}
function detenerEsperaChat() {}
var chatServicioCaido = false;

// ------------------------------------------------------------------
// VISIÓN
// ------------------------------------------------------------------
var ojoActivo = false;
var ultimaCapturaB64 = null;
var primeraConOjoActivo = false;
var monitoresCache = [];
var monitorActual = "principal";

async function cargarInfoVision() {
  try {
    const info = await api("/vision/info");
    monitoresCache = info.monitores || [];
    monitorActual = info.monitor_actual || "principal";
    pintarSelectorMonitor();
  } catch (e) {
    console.warn("No se pudo cargar info de visión:", e);
  }
}

function textoEtiquetaMonitor() {
  const base = typeof t === "function"
    ? t("chat.vision_monitor_changed", { m: "" })
    : "Monitor";
  return String(base).replace(/\s*:\s*$/, "").trim() || "Monitor";
}

function actualizarEtiquetaMonitor() {
  const label = document.getElementById("vision-monitor-label");
  if (label) label.textContent = textoEtiquetaMonitor();
}

function pintarSelectorMonitor() {
  const sel = document.getElementById("selector-monitor");
  actualizarEtiquetaMonitor();
  if (!sel) return;

  let html = "";
  html += `<option value="principal"${monitorActual === "principal" ? " selected" : ""}>${t("chat.vision_monitor_primary")}</option>`;
  html += `<option value="activa"${monitorActual === "activa" ? " selected" : ""}>${t("chat.vision_monitor_active")}</option>`;
  for (const m of monitoresCache) {
    const id = `monitor:${m.id}`;
    const selAttr = monitorActual === id ? " selected" : "";
    html += `<option value="${id}"${selAttr}>${esc(m.nombre || id)}</option>`;
  }
  html += `<option value="todas"${monitorActual === "todas" ? " selected" : ""}>${t("chat.vision_monitor_all")}</option>`;
  sel.innerHTML = html;
}

async function cambiarMonitor(valor) {
  try {
    const r = await fetch("/vision/monitor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ monitor: valor }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    monitorActual = valor;
    toastVision(t("chat.vision_monitor_changed", { m: valor }));
  } catch (e) {
    toastVision(mensajeErrorLocalizado(e));
  }
}

async function identificarMonitores() {
  const btn = document.getElementById("btn-identificar");
  if (btn) btn.disabled = true;
  try {
    await fetch("/vision/identificar-monitores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ duracion_ms: 2000 }),
    });
    toastVision(t("chat.vision_look_monitors"));
  } catch (e) {
    toastVision(mensajeErrorLocalizado(e));
  } finally {
    setTimeout(() => { if (btn) btn.disabled = false; }, 2200);
  }
}

async function capturarPantalla() {
  const r = await fetch("/vision/capturar", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const data = await r.json();
  if (!data.ok || !data.imagen_b64) throw new Error(t("chat.vision_no_screen"));
  ultimaCapturaB64 = data.imagen_b64;
  return data.imagen_b64;
}

async function clasificarIntencion(texto) {
  const r = await fetch("/vision/clasificar-intencion", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ texto }),
  });
  const data = await r.json();
  return (data.intencion || "DUDA").toUpperCase();
}

function toastVision(msg) {
  const el = document.getElementById("vision-estado");
  if (!el) return;
  el.textContent = msg;
  clearTimeout(toastVision._t);
  toastVision._t = setTimeout(() => { el.textContent = ""; }, 3500);
}

function alternarOjo() {
  ojoActivo = !ojoActivo;
  const btn = document.getElementById("btn-ojo");
  if (btn) btn.classList.toggle("activo", ojoActivo);
  pintarIconoOjo();
  pintarEstadoOjo();
  if (ojoActivo) {
    primeraConOjoActivo = true;
    toastVision(t("chat.vision_eye_on_toast"));
  } else {
    toastVision(t("chat.vision_eye_off_toast"));
  }
}

function pintarEstadoOjo() {
  const btn = document.getElementById("btn-ojo");
  if (!btn) return;
  const nombre = typeof t === "function" ? t("chat.vision_eye") : "Ver pantalla";
  const detalle = typeof t === "function"
    ? t(ojoActivo ? "chat.vision_eye_on_toast" : "chat.vision_eye_off_toast")
    : (ojoActivo ? "Activado" : "Desactivado");
  btn.setAttribute("aria-pressed", ojoActivo ? "true" : "false");
  btn.setAttribute("aria-label", `${nombre} — ${detalle}`);
}

function pintarIconoOjo() {
  const el = document.getElementById("ojo-icon");
  if (!el) return;
  el.innerHTML = ojoActivo ? SVG_OJO_ABIERTO : SVG_OJO_CERRADO;
}

function preguntarDuda() {
  return new Promise((resolve) => {
    const dialog = document.getElementById("banner-duda");
    const btnSi = document.getElementById("btn-duda-si");
    const btnNo = document.getElementById("btn-duda-no");
    if (!dialog || !btnSi || !btnNo || typeof dialog.showModal !== "function") {
      resolve(false);
      return;
    }
    if (dialog.open) {
      resolve(false);
      return;
    }

    let resuelto = false;
    const cerrar = (aceptado) => {
      if (resuelto) return;
      dialog.returnValue = aceptado ? "yes" : "no";
      if (dialog.open) dialog.close(dialog.returnValue);
    };
    const alAceptar = () => cerrar(true);
    const alRechazar = () => cerrar(false);
    const alCancelar = (evento) => {
      evento.preventDefault();
      cerrar(false);
    };
    const alCerrar = () => {
      if (resuelto) return;
      resuelto = true;
      btnSi.removeEventListener("click", alAceptar);
      btnNo.removeEventListener("click", alRechazar);
      dialog.removeEventListener("cancel", alCancelar);
      const aceptado = dialog.returnValue === "yes";
      dialog.returnValue = "";
      resolve(aceptado);
    };

    btnSi.addEventListener("click", alAceptar);
    btnNo.addEventListener("click", alRechazar);
    dialog.addEventListener("cancel", alCancelar);
    dialog.addEventListener("close", alCerrar, { once: true });
    dialog.returnValue = "";
    try {
      dialog.showModal();
    } catch {
      btnSi.removeEventListener("click", alAceptar);
      btnNo.removeEventListener("click", alRechazar);
      dialog.removeEventListener("cancel", alCancelar);
      resolve(false);
      return;
    }
    try { btnNo.focus({ preventScroll: true }); } catch { /* autofocus ya es un respaldo */ }
  });
}

async function resolverCapturaParaPregunta(texto) {
  if (!ojoActivo) return null;

  if (primeraConOjoActivo) {
    primeraConOjoActivo = false;
    try { return await capturarPantalla(); }
    catch (e) { toastVision(t("chat.vision_capture_error", { err: mensajeErrorLocalizado(e) })); return null; }
  }

  let intencion;
  try { intencion = await clasificarIntencion(texto); }
  catch (e) {
    toastVision(t("chat.vision_classifier_error", { err: mensajeErrorLocalizado(e) }));
    intencion = "DUDA";
  }

  if (intencion === "NUEVA") {
    try { return await capturarPantalla(); }
    catch (e) { toastVision(t("chat.vision_capture_error", { err: mensajeErrorLocalizado(e) })); return ultimaCapturaB64; }
  }
  if (intencion === "ULTIMA") {
    if (ultimaCapturaB64) { toastVision(t("chat.vision_reusing")); return ultimaCapturaB64; }
    try { return await capturarPantalla(); }
    catch (e) { toastVision(t("chat.vision_capture_error", { err: mensajeErrorLocalizado(e) })); return null; }
  }
  if (intencion === "NO") { toastVision(t("chat.vision_no_screen")); return null; }

  const quiere = await preguntarDuda();
  if (!quiere) return null;
  try { return await capturarPantalla(); }
  catch (e) { toastVision(t("chat.vision_capture_error", { err: mensajeErrorLocalizado(e) })); return null; }
}

// ------------------------------------------------------------------
// CONTROLES DE VENTANA
// ------------------------------------------------------------------
var ventanaMaximizada = false;

function pintarBotonMaximizar() {
  const btn = document.getElementById("btn-max");
  if (!btn) return;
  const nombre = typeof t === "function"
    ? t(ventanaMaximizada ? "ui.restaurar_ventana" : "ui.maximizar_ventana")
    : (ventanaMaximizada ? "Restaurar ventana" : "Maximizar ventana");
  btn.setAttribute("aria-label", nombre);
  btn.setAttribute("aria-pressed", ventanaMaximizada ? "true" : "false");
  const svg = btn.querySelector("svg");
  if (svg) {
    svg.innerHTML = ventanaMaximizada
      ? `<rect x="1.5" y="3.5" width="6" height="6" rx="0.5"/>
         <path d="M4 3.5V2.5a0.5 0.5 0 01.5-0.5h6a0.5 0.5 0 01.5 0.5v6a0.5 0.5 0 01-0.5 0.5h-1"/>`
      : `<rect x="2.5" y="2.5" width="7" height="7" rx="0.5"/>`;
  }
}

async function sincronizarEstadoMaximizado() {
  const apiPy = window.pywebview && window.pywebview.api;
  if (!apiPy || typeof apiPy.esta_maximizado !== "function") return;
  try {
    ventanaMaximizada = !!(await apiPy.esta_maximizado());
    pintarBotonMaximizar();
  } catch { /* el estado visual inicial sigue siendo válido */ }
}

function conectarControlesVentana() {
  const apiPy = () => window.pywebview && window.pywebview.api;

  document.getElementById("btn-cerrar").addEventListener("click", () => apiPy()?.cerrar());
  document.getElementById("btn-min").addEventListener("click", () => apiPy()?.minimizar());
  document.getElementById("btn-max").addEventListener("click", async () => {
    try {
      const r = await apiPy()?.alternar_maximizado();
      if (r && r.ok) {
        ventanaMaximizada = !!r.maximizado;
        pintarBotonMaximizar();
      }
    } catch { /* conservar el estado anterior si pywebview falla */ }
  });
  pintarBotonMaximizar();

  const titlebar = document.getElementById("titlebar");
  let arrastre = null;
  let pendiente = null;
  let enVuelo = false;

  async function enviarMovimiento() {
    if (enVuelo || !pendiente) return;
    enVuelo = true;
    const p = pendiente; pendiente = null;
    try { await window.pywebview.api.mover_ventana(p.x, p.y); } catch {}
    enVuelo = false;
    if (pendiente) enviarMovimiento();
  }

  titlebar.addEventListener("pointerdown", async (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("button") || e.target.closest("select")) return;
    const ref = window.pywebview && window.pywebview.api;
    if (!ref) return;
    e.preventDefault();
    try { titlebar.setPointerCapture(e.pointerId); } catch {}
    arrastre = { sx: e.screenX, sy: e.screenY, x0: null, y0: null, id: e.pointerId };
    const pos = await ref.inicio_arrastre();
    if (arrastre && pos && pos.ok) { arrastre.x0 = pos.x; arrastre.y0 = pos.y; }
  });

  titlebar.addEventListener("pointermove", (e) => {
    if (!arrastre || arrastre.x0 === null) return;
    const dpr = window.devicePixelRatio || 1;
    pendiente = {
      x: arrastre.x0 + (e.screenX - arrastre.sx) * dpr,
      y: arrastre.y0 + (e.screenY - arrastre.sy) * dpr,
    };
    enviarMovimiento();
  });

  const terminar = () => {
    if (!arrastre) return;
    try { titlebar.releasePointerCapture(arrastre.id); } catch {}
    arrastre = null;
  };
  titlebar.addEventListener("pointerup", terminar);
  titlebar.addEventListener("pointercancel", terminar);

  titlebar.addEventListener("dblclick", (e) => {
    if (e.target.closest("button") || e.target.closest("select")) return;
    document.getElementById("btn-max")?.click();
  });
}

// ------------------------------------------------------------------
// INIT VISIÓN
// ------------------------------------------------------------------
async function initVision() {
  document.getElementById("btn-ojo").addEventListener("click", alternarOjo);
  document.getElementById("btn-identificar").addEventListener("click", identificarMonitores);
  document.getElementById("selector-monitor").addEventListener("change", (e) => cambiarMonitor(e.target.value));

  pintarIconoOjo();
  pintarEstadoOjo();

  try {
    const r = await fetch("/vision/info");
    const info = await r.json();
    monitoresCache = info.monitores || [];
    monitorActual = info.monitor_actual || "principal";
    pintarSelectorMonitor();
  } catch (e) {
    console.warn("[ventana] info de visión no disponible:", e);
  }
}

// ------------------------------------------------------------------
// INTERCEPTOR DE DESCARGAS
// ------------------------------------------------------------------
(function interceptarDescargas() {
  const RE_ARCHIVO = /^\/api\/archivos\/\d+\/descargar$/;

  function pathDeArchivo(href) {
    if (!href) return null;
    try {
      const u = new URL(href, location.origin);
      if (RE_ARCHIVO.test(u.pathname)) return u.pathname + u.search;
    } catch { }
    return null;
  }

  async function guardarViaPython(path, nombreSugerido) {
    const apiPy = window.pywebview && window.pywebview.api;
    if (!apiPy || !apiPy.descargar_archivo) {
      toast(t("chat.download_unsupported"), true);
      return;
    }
    try {
      toast(t("chat.download_opening"));
      const r = await apiPy.descargar_archivo(path, nombreSugerido || "");
      if (r && r.ok) toast(t("chat.download_saved", { ruta: r.ruta }));
      else if (r && r.cancelado) toast(t("chat.download_cancelled"));
      else toast(t("chat.download_error", { err: mensajeErrorLocalizado(r && r.error) }), true);
    } catch (e) {
      toast(t("chat.download_error", { err: mensajeErrorLocalizado(e) }), true);
    }
  }

  async function guardarBlobViaPython(blobUrl, nombreSugerido) {
    const apiPy = window.pywebview && window.pywebview.api;
    if (!apiPy || !apiPy.guardar_blob_base64) { toast(t("chat.download_unsupported"), true); return; }
    try {
      const resp = await fetch(blobUrl);
      const blob = await resp.blob();
      const b64 = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(",", 2)[1] || "");
        fr.onerror = rej;
        fr.readAsDataURL(blob);
      });
      const r = await apiPy.guardar_blob_base64(b64, nombreSugerido || "descarga");
      if (r && r.ok) toast(t("chat.download_saved", { ruta: r.ruta }));
      else if (r && r.cancelado) toast(t("chat.download_cancelled"));
      else toast(t("chat.download_error", { err: mensajeErrorLocalizado(r && r.error) }), true);
    } catch (e) {
      toast(t("chat.download_error", { err: mensajeErrorLocalizado(e) }), true);
    }
  }

  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;

    const href = a.getAttribute("href") || "";

    if (href.startsWith("blob:")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      guardarBlobViaPython(href, a.getAttribute("download") || "");
      return;
    }

    const path = pathDeArchivo(href);
    if (!path) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    guardarViaPython(path, a.getAttribute("download") || "");
  }, true);

  const _openOriginal = window.open;
  window.open = function (url, ...resto) {
    if (typeof url === "string") {
      if (url.startsWith("blob:")) { guardarBlobViaPython(url, ""); return null; }
      const path = pathDeArchivo(url);
      if (path) { guardarViaPython(path, ""); return null; }
    }
    return _openOriginal.call(window, url, ...resto);
  };

  window.descargarViaPython = guardarViaPython;
  window.guardarBlobViaPython = guardarBlobViaPython;
})();

// ------------------------------------------------------------------
// OCULTAR VENTANA DE GRABADORES
// ------------------------------------------------------------------
var ocultoGrabacion = false;

function pintarBotonOculto() {
  const btn = document.getElementById("btn-oculto");
  if (!btn) return;
  btn.classList.toggle("activo", !!ocultoGrabacion);
  const estado = typeof t === "function"
    ? t(ocultoGrabacion ? "chat.vision_hidden" : "chat.vision_hide")
    : (ocultoGrabacion ? "Oculto a grabación" : "Ocultar grabación");
  btn.setAttribute("aria-pressed", ocultoGrabacion ? "true" : "false");
  btn.setAttribute("aria-label", estado);
  const txt = btn.querySelector("span");
  if (txt) txt.textContent = estado;
}

async function alternarOcultoGrabacion() {
  const apiPy = window.pywebview && window.pywebview.api;
  if (!apiPy || !apiPy.alternar_oculto_grabacion) {
    toast(t("chat.vision_hide_unsupported"), true);
    return;
  }
  try {
    const r = await apiPy.alternar_oculto_grabacion();
    if (!r || !r.ok) {
      toast(t("chat.vision_hide_error", { err: mensajeErrorLocalizado(r && r.error) }), true);
      return;
    }
    ocultoGrabacion = !!r.oculto;
    pintarBotonOculto();
    toast(ocultoGrabacion ? t("chat.vision_hide_on") : t("chat.vision_hide_off"));
  } catch (e) {
    toast(t("chat.window_error", { err: mensajeErrorLocalizado(e) }), true);
  }
}

async function initPrivacidadVentana() {
  const btn = document.getElementById("btn-oculto");
  if (!btn) return;

  const apiPy = window.pywebview && window.pywebview.api;
  if (apiPy && apiPy.aplicar_preferencias_ventana) {
    for (let intento = 0; intento < 3; intento++) {
      try {
        const r = await apiPy.aplicar_preferencias_ventana();
        if (r && r.ok) { ocultoGrabacion = !!r.oculto; break; }
        if (r && /sin hwnd/i.test(r.error || "")) {
          await new Promise((res) => setTimeout(res, 400));
          continue;
        }
        break;
      } catch { break; }
    }
  } else if (apiPy && apiPy.estado_oculto_grabacion) {
    try {
      const r = await apiPy.estado_oculto_grabacion();
      ocultoGrabacion = !!(r && r.oculto);
    } catch { }
  }

  pintarBotonOculto();
  btn.addEventListener("click", alternarOcultoGrabacion);
}
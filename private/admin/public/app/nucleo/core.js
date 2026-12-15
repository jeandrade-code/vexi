// ============================================================
// Vexi — Panel de control (Lógica principal y Navegación)
// ============================================================

function reproducirSonidoSistema(tipo) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    const ahora = ctx.currentTime;

    if (tipo === "iniciar") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(440, ahora);
      osc.frequency.exponentialRampToValueAtTime(880, ahora + 0.15);
      osc.frequency.exponentialRampToValueAtTime(1320, ahora + 0.3);
      gain.gain.setValueAtTime(0.35, ahora);
      gain.gain.exponentialRampToValueAtTime(0.001, ahora + 0.4);
      osc.start(ahora);
      osc.stop(ahora + 0.4);
    } else if (tipo === "detener") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(880, ahora);
      osc.frequency.exponentialRampToValueAtTime(440, ahora + 0.2);
      osc.frequency.exponentialRampToValueAtTime(220, ahora + 0.35);
      gain.gain.setValueAtTime(0.12, ahora);
      gain.gain.exponentialRampToValueAtTime(0.001, ahora + 0.45);
      osc.start(ahora);
      osc.stop(ahora + 0.45);
    }
  } catch (e) {
    console.warn(t("core.sonido_error", { err: e.message }));
  }
}

// Textos que llegan desde la BD: si existe su clave i18n se traducen; si no,
// se conserva el valor configurado. Así ningún módulo necesita duplicarlos.
function tDB(clave, valor) {
  const traduccion = t(clave);
  return traduccion === clave ? valor : traduccion;
}

var ICONS = {
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0"/><path d="M12 18v3"/>',
  wakeword: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0014 0"/><path d="M12 17v4"/><path d="M8 21h8"/><path d="M19 4v4M17 6h4"/>',
  brain: '<path d="M12 5.5a3 3 0 0 0-5.7 1.35A4 4 0 0 0 4 10.7a4 4 0 0 0 .8 2.4A4 4 0 0 0 6 18.5a3.5 3.5 0 0 0 6 .5Z"/><path d="M12 5.5a3 3 0 0 1 5.7 1.35A4 4 0 0 1 20 10.7a4 4 0 0 1-.8 2.4A4 4 0 0 1 18 18.5a3.5 3.5 0 0 1-6 .5Z"/><path d="M12 6v13M8.5 9.5A2.5 2.5 0 0 0 6 12M15.5 9.5A2.5 2.5 0 0 1 18 12M8.5 15.5A2.5 2.5 0 0 0 6 13M15.5 15.5A2.5 2.5 0 0 1 18 13"/>',
  bookmark: '<path d="M6 3h12a1 1 0 011 1v17l-7-4-7 4V4a1 1 0 011-1z"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M5 20h14"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>',
  pencil: '<path d="M16.5 3.5a2.1 2.1 0 013 3L8 18l-4 1 1-4 11.5-11.5z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  play: '<path d="M7 4.5v15l13-7.5L7 4.5z"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
  code: '<path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5.5l-3 13"/>',
  braces: '<path d="M8 4.5c-1.8 0-2.7 1-2.7 2.8v2.3c0 1.1-.5 1.9-1.8 2.4 1.3.5 1.8 1.3 1.8 2.4v2.3c0 1.8.9 2.8 2.7 2.8M16 4.5c1.8 0 2.7 1 2.7 2.8v2.3c0 1.1.5 1.9 1.8 2.4-1.3.5-1.8 1.3-1.8 2.4v2.3c0 1.8-.9 2.8-2.7 2.8"/>',
  activity: '<path d="M3 12h4l2 7 4-14 2 7h6"/>',
  message: '<path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/>',
  server: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><circle cx="7" cy="7" r=".8" fill="currentColor" stroke="none"/><circle cx="7" cy="17" r=".8" fill="currentColor" stroke="none"/>',
  serverCog: '<path d="M4 5h16M4 12h8M4 19h8"/><circle cx="17" cy="12" r="3"/><path d="M17 9v1M17 14v1M14 12h1M19 12h1M14.9 9.9l.7.7M18.4 13.4l.7.7M19.1 9.9l-.7.7M15.6 13.4l-.7.7"/>',
  aiServer: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><rect x="3" y="15" width="18" height="5" rx="1.5"/><circle cx="6.5" cy="6.5" r=".8" fill="currentColor" stroke="none"/><circle cx="6.5" cy="17.5" r=".8" fill="currentColor" stroke="none"/><path d="M13 10.8l.75 2.05 2.05.75-2.05.75L13 16.4l-.75-2.05-2.05-.75 2.05-.75z"/>',
  robot: '<rect x="3.5" y="7.5" width="17" height="12" rx="3.5"/><path d="M12 4.5v3"/><circle cx="12" cy="3.4" r="1"/><circle cx="8.5" cy="12.5" r="1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="12.5" r="1" fill="currentColor" stroke="none"/><path d="M9 16.5h6M12 16.5v-2.2"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9a4 4 0 010 6M19.5 6.5a8 8 0 010 11"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/>',
  stopCircle: '<circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
  power: '<path d="M12 2v9M18.4 6.6a9 9 0 11-12.8 0"/>',
  send: '<path d="M4 12l16-8-6 16-3-6-7-2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M5 7h14M9 7V5a1 1 0 011-1h4a1 1 0 011 1v2m-9 0l1 12a1 1 0 001 1h6a1 1 0 001-1l1-12"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  chevronDown: '<path d="M6 9l6 6 6-6"/>',
  chevronUp: '<path d="M6 15l6-6 6 6"/>',
  chevronRight: '<path d="M9 18l6-6-6-6"/>',
  chevronLeft: '<path d="M15 6l-6 6 6 6"/>',
  chevronsUpDown: '<path d="M7 9l5-5 5 5"/><path d="M7 15l5 5 5-5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  inbox: '<path d="M4 12h5l1.5 3h3L15 12h5M4 12l1.5-7h13L20 12v7H4z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  refresh: '<path d="M3.5 12a8.5 8.5 0 0114.2-6.3L20 8M20 3.5V8h-4.5M20.5 12a8.5 8.5 0 01-14.2 6.3L4 16M4 20.5V16h4.5"/>',
  repeat: '<path d="M4 8h13l-3-3m3 3l-3 3M20 16H7l3 3m-3-3l3-3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 4 5.7 4 9s-1.5 6.4-4 9c-2.5-2.6-4-5.7-4-9s1.5-6.4 4-9z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2.5 12H5M19 12h2.5M4.2 19.8L6 18M18 6l1.8-1.8"/>',
  moon: '<path d="M20.5 13.4A8.5 8.5 0 1110.6 3.5a7 7 0 009.9 9.9z"/>',
  monitor: '<rect x="3" y="4.5" width="18" height="12" rx="1.6"/><path d="M8.5 20h7M12 16.5V20"/>',
  home: '<path d="M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-6h4v6"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  grip: '<circle cx="9" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="18" r="1.3" fill="currentColor" stroke="none"/>',
  moreVertical: '<circle cx="12" cy="5" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="19" r="1.4" fill="currentColor" stroke="none"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" stroke="none"/><path d="M21 16.5l-5.6-5.6a1.5 1.5 0 00-2.1 0L4 20"/>',
  document: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 01-1 1H7a1 1 0 01-1-1V4.5a1 1 0 011-1zM13.5 3.5V8H18M9 12.5h6M9 16h6"/>',
  fileText: '<path d="M7 3.5h6.5L18 8v11.5a1 1 0 01-1 1H7a1 1 0 01-1-1V4.5a1 1 0 011-1zM13.5 3.5V8H18M9 12h6M9 16h6"/>',
  paperclip: '<path d="M20 12.2l-7.8 7.8a4.5 4.5 0 01-6.4-6.4l8-8a3 3 0 014.2 4.2l-7.8 7.8a1.5 1.5 0 01-2.1-2.1l7.1-7.1"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 00-1.88-.34 1.7 1.7 0 00-1.03 1.56V21h-4v-.08A1.7 1.7 0 008.95 19.4a1.7 1.7 0 00-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 004.58 15 1.7 1.7 0 003 14H3v-4h.08A1.7 1.7 0 004.6 8.95a1.7 1.7 0 00-.34-1.88L4.2 7l2.83-2.83.06.06a1.7 1.7 0 001.88.34H9A1.7 1.7 0 0010 3.08V3h4v.08a1.7 1.7 0 001.05 1.52 1.7 1.7 0 001.88-.34l.06-.06L19.82 7l-.06.06a1.7 1.7 0 00-.34 1.88V9A1.7 1.7 0 0021 10.08h.08v4H21a1.7 1.7 0 00-1.6 1z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.34 1.88l.06.06-2.83 2.83-.06-.06a1.7 1.7 0 00-1.88-.34 1.7 1.7 0 00-1.03 1.56V21h-4v-.08A1.7 1.7 0 008.95 19.4a1.7 1.7 0 00-1.88.34l-.06.06-2.83-2.83.06-.06A1.7 1.7 0 004.58 15 1.7 1.7 0 003 14H3v-4h.08A1.7 1.7 0 004.6 8.95a1.7 1.7 0 00-.34-1.88L4.2 7l2.83-2.83.06.06a1.7 1.7 0 001.88.34H9A1.7 1.7 0 0010 3.08V3h4v.08a1.7 1.7 0 001.05 1.52 1.7 1.7 0 001.88-.34l.06-.06L19.82 7l-.06.06a1.7 1.7 0 00-.34 1.88V9A1.7 1.7 0 0021 10.08h.08v4H21a1.7 1.7 0 00-1.6 1z"/>',
  blocks: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><path d="M17 13v8M13 17h8"/>',
  shieldCheck: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  listChecks: '<path d="M11 6h10M11 12h10M11 18h10"/><path d="M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  rotateCcw: '<path d="M3 12a9 9 0 105.3-8.2L3 8M3 3v5h5"/>',
  bell: '<path d="M18 9a6 6 0 10-12 0c0 6-2 7-2 7h16s-2-1-2-7"/><path d="M10 20h4"/>',
  calendarDays: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 18h2M14 18h2"/>',
  notebook: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 3v18M12 8h4M12 12h4"/>',
  pin: '<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 15v5"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 001 1h12a1 1 0 001-1V8M10 12h4"/>',
  wand: '<path d="M4 20l11-11M14 4l1 2 2 1-2 1-1 2-1-2-2-1 2-1zM19 13l.7 1.3L21 15l-1.3.7L19 17l-.7-1.3L17 15l1.3-.7z"/>',
  languages: '<path d="M5 8h6M8 5v3M7 11c0 4-2 7-4 9M11 11c0 3.5-1.5 6.5-4 8M14 20l4-10 4 10M15.5 16h5"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".8" fill="currentColor" stroke="none"/><circle cx="17.5" cy="10.5" r=".8" fill="currentColor" stroke="none"/><circle cx="8.5" cy="7.5" r=".8" fill="currentColor" stroke="none"/><circle cx="6.5" cy="12.5" r=".8" fill="currentColor" stroke="none"/><path d="M12 3a9 9 0 000 18h1.5a1.5 1.5 0 001-2.6 1.5 1.5 0 011-2.6H18a3 3 0 003-3A9 9 0 0012 3z"/>',
  users: '<path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/>',
  folder: '<path d="M3 6h6l2 2h10v10a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2M3 12h18M10 12v2h4v-2"/>',
  star: '<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
  heart: '<path d="M20.8 5.8a5.5 5.5 0 00-7.8 0L12 6.9l-1.1-1.1a5.5 5.5 0 10-7.8 7.8L12 22l8.8-8.4a5.5 5.5 0 000-7.8z"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 016.5 3H11v16H6.5A2.5 2.5 0 004 21.5zM20 5.5A2.5 2.5 0 0017.5 3H13v16h4.5a2.5 2.5 0 012.5 2.5z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  route: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h3a3 3 0 003-3V8a3 3 0 013-3h1"/>',
  keyRound: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M15 8l3 3M17 6l2 2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  history: '<path d="M3 12a9 9 0 109-9 9 9 0 00-7.8 4.5"/><path d="M3 4v5h5"/><path d="M12 7v5l3.5 2"/>',
  type: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M18 10h.01M7 14h.01M17 14h.01M10 14h5"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/>',
  wallet: '<rect x="3" y="6" width="18" height="14" rx="2.5"/><path d="M3 10h18M16 15h2"/><path d="M6 6V4.5A1.5 1.5 0 017.5 3H17"/>',
  circleCheck: '<circle cx="12" cy="12" r="9"/><path d="M8 12l2.5 2.5L16 9"/>',
  triangleAlert: '<path d="M10.3 3.7L2.4 18a2 2 0 001.7 3h15.8a2 2 0 001.7-3L13.7 3.7a2 2 0 00-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  circle: '<circle cx="12" cy="12" r="8"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.5"/>',
  externalLink: '<path d="M15 3h6v6M10 14L21 3M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/>'
};
function icon(name, extra) {
  const paths = ICONS[name];
  if (!paths) return "";
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" ${extra || ""}>${paths}</svg>`;
}

var EXTENSIONES_IMAGEN = /\.(png|jpe?g|gif|webp|svg|bmp)$/i;
function esImagenPorArchivo(a) {
  if (a?.tipo_mime && a.tipo_mime.startsWith("image/")) return true;
  return EXTENSIONES_IMAGEN.test(a?.nombre_archivo || "");
}

// ---------- Tema (claro/oscuro) ----------
var THEME_KEY = "vexi-theme";

(function migrarTemaViejo() {
  try {
    const viejo = localStorage.getItem("Vexi-theme") || localStorage.getItem("VEXI-theme");
    if (viejo !== null && localStorage.getItem(THEME_KEY) === null) {
      localStorage.setItem(THEME_KEY, viejo);
    }
    localStorage.removeItem("Vexi-theme");
    localStorage.removeItem("VEXI-theme");
  } catch { /* nada */ }
})();

var THEME_OPTIONS = [
  { id: "auto", label: "ui.tema_auto", icon: "monitor" },
  { id: "light", label: "ui.tema_claro", icon: "sun" },
  { id: "dark", label: "ui.tema_oscuro", icon: "moon" },
];

function temaGuardado() {
  try { return localStorage.getItem(THEME_KEY) || "auto"; } catch { return "auto"; }
}

function temaEfectivo() {
  const guardado = temaGuardado();
  if (guardado === "light" || guardado === "dark") return guardado;
  try {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

/* En la barra lateral el tema es una sola acción. El icono muestra el
   destino: luna para pasar a oscuro y sol para pasar a claro. La opción
   Automático permanece disponible en Configuración. */
function renderThemeToggle() {
  const el = document.getElementById("theme-toggle");
  if (!el) return;
  const efectivo = temaEfectivo();
  const siguiente = efectivo === "dark" ? "light" : "dark";
  const etiqueta = siguiente === "dark" ? t("ui.activar_tema_oscuro") : t("ui.activar_tema_claro");
  el.innerHTML = icon(siguiente === "dark" ? "moon" : "sun");
  el.setAttribute("aria-label", etiqueta);
  el.onclick = () => setTema(siguiente);
}

function setTema(tema) {
  if (!THEME_OPTIONS.some(o => o.id === tema)) tema = "auto";
  try { localStorage.setItem(THEME_KEY, tema); } catch {}
  if (tema === "light" || tema === "dark") document.documentElement.setAttribute("data-theme", tema);
  else document.documentElement.removeAttribute("data-theme");
  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  if (metaScheme) metaScheme.setAttribute("content", tema === "auto" ? "light dark" : tema);
  renderThemeToggle();
  if (typeof renderConfigThemeSelector === "function") renderConfigThemeSelector();
  sincronizarColorBarra();
  // `storage` no dispara en la misma pestaña que cambia el valor; este
  // evento permite a los iframes de plugins recibir el tema resuelto.
  window.dispatchEvent(new CustomEvent("vexi:tema", {
    detail: { tema, efectivo: temaEfectivo() },
  }));
}

function sincronizarColorBarra() {
  const meta = document.getElementById("meta-theme-color");
  if (!meta) return;
  const color = getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim();
  if (color) meta.setAttribute("content", color);
}

renderThemeToggle();
sincronizarColorBarra();
if (window.matchMedia) {
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    if (temaGuardado() === "auto") {
      renderThemeToggle();
      sincronizarColorBarra();
      window.dispatchEvent(new CustomEvent("vexi:tema", {
        detail: { tema: "auto", efectivo: temaEfectivo() },
      }));
    }
  });
}

window.addEventListener("storage", (ev) => {
  if (ev.key !== THEME_KEY) return;
  const tema = THEME_OPTIONS.some((opcion) => opcion.id === ev.newValue) ? ev.newValue : "auto";
  if (tema === "light" || tema === "dark") document.documentElement.setAttribute("data-theme", tema);
  else document.documentElement.removeAttribute("data-theme");
  const metaScheme = document.querySelector('meta[name="color-scheme"]');
  if (metaScheme) metaScheme.setAttribute("content", tema === "auto" ? "light dark" : tema);
  renderThemeToggle();
  if (typeof renderConfigThemeSelector === "function") renderConfigThemeSelector();
  sincronizarColorBarra();
  window.dispatchEvent(new CustomEvent("vexi:tema", {
    detail: { tema, efectivo: temaEfectivo() },
  }));
});

// ---------- Estado de la navegación (expandida / compacta) ----------
var NAV_STATE_KEY = "vexi-nav-state";
var NAV_ESTADOS = ["expanded", "compact"];
var navMediaEstrecha = window.matchMedia ? window.matchMedia("(max-width: 880px)") : null;

function navEstadoGuardado() {
  try {
    var e = localStorage.getItem(NAV_STATE_KEY);
    return NAV_ESTADOS.indexOf(e) >= 0 ? e : "expanded";
  } catch (e) { return "expanded"; }
}

/* En ventanas angostas la navegación es un cajón: el estado compacto
   no aplica y la preferencia se conserva para cuando la ventana crezca. */
function navEsEstrecha() {
  return !!(navMediaEstrecha && navMediaEstrecha.matches);
}

function navTextoSeguro(clave, respaldo) {
  try {
    var valor = t(clave);
    return valor && valor !== clave ? valor : respaldo;
  } catch (e) { return respaldo; }
}

function estadoNavActual() {
  try {
    var nodo = document.getElementById("app-shell") || document.documentElement;
    var estado = nodo ? nodo.getAttribute("data-nav-state") : "expanded";
    return NAV_ESTADOS.indexOf(estado) >= 0 ? estado : "expanded";
  } catch (e) { return "expanded"; }
}

/* Nunca deja la navegación a medias: si falla el DOM o el diccionario se
   conserva el último estado válido y se avisa, sin interrumpir la vista. */
function aplicarEstadoNav(estado, persistir) {
  try {
    if (NAV_ESTADOS.indexOf(estado) < 0) estado = "expanded";
    var estrecha = navEsEstrecha();
    if (estrecha) estado = "expanded";

    var shell = document.getElementById("app-shell");
    var root = document.documentElement;
    if (!shell && !root) return;

    var expandido = estado === "expanded";
    var textoContraer = navTextoSeguro("nav.contraer", "Contraer navegación");
    var textoExpandir = navTextoSeguro("nav.expandir", "Expandir navegación");

    if (shell) shell.setAttribute("data-nav-state", estado);
    if (root) root.setAttribute("data-nav-state", estado);

    if (persistir !== false && !estrecha) {
      try { localStorage.setItem(NAV_STATE_KEY, estado); } catch (e) { }
    }

    var btnColapsar = document.getElementById("btn-nav-collapse");
    if (btnColapsar) {
      var textoLateral = estado === "compact" ? textoExpandir : textoContraer;
      btnColapsar.setAttribute("aria-expanded", String(expandido));
      btnColapsar.setAttribute("aria-label", textoLateral);
    }
  } catch (e) {
    try { console.warn(t("core.nav_estado_error"), e); } catch (_) { }
  }
}

/* El botón de la sidebar alterna entre expandida y compacta. */
function ciclarEstadoNav() {
  var actual = estadoNavActual();
  aplicarEstadoNav(actual === "expanded" ? "compact" : "expanded");
}

aplicarEstadoNav(navEstadoGuardado(), false);

document.getElementById("btn-nav-collapse")?.addEventListener("click", ciclarEstadoNav);
document.getElementById("brand-crumb")?.addEventListener("click", () => irASeccion("inicio"));

if (navMediaEstrecha) {
  var alCambiarVentana = function () {
    aplicarEstadoNav(navEsEstrecha() ? "expanded" : navEstadoGuardado(), false);
    if (!navEsEstrecha()) cerrarSidebarMovil(false);
  };
  if (navMediaEstrecha.addEventListener) navMediaEstrecha.addEventListener("change", alCambiarVentana);
  else if (navMediaEstrecha.addListener) navMediaEstrecha.addListener(alCambiarVentana);
}

// ---------- Navegación (agrupada) ----------
var SECCIONES = [
  { id: "inicio", label: "nav.inicio", icon: "home" },
  { id: "mi-dia", label: "nav.mi_dia", icon: "sun" },
  { id: "mis-finanzas", label: "nav.mis_finanzas", icon: "wallet" },
  { id: "productividad", label: "nav.productividad", icon: "notebook" },
  { id: "notificaciones", label: "nav.notificaciones", icon: "bell" },
  { id: "memoria", label: "nav.memoria", icon: "brain" },
  { id: "contactos", label: "nav.contactos", icon: "users" },
  { id: "historial", label: "nav.historial", icon: "history" },
  { id: "buscador", label: "nav.buscador", icon: "search" },
  { id: "consola", label: "nav.consola", icon: "terminal" },
  { id: "chat", label: "nav.chat", icon: "message" },
  { id: "agentes", label: "nav.agentes", icon: "robot" },
  { id: "acciones", label: "nav.acciones", icon: "listChecks" },
  { id: "prompts", label: "nav.prompts", icon: "fileText" },
  { id: "proveedores", label: "nav.proveedores", icon: "aiServer" },
  { id: "voces", label: "nav.voces", icon: "volume" },
  { id: "frases", label: "nav.frases", icon: "type" },
  { id: "plugins", label: "nav.plugins", icon: "blocks" },
  { id: "rutinas", label: "nav.rutinas", icon: "repeat" },
  { id: "wakewords", label: "nav.wakewords", icon: "wakeword" },
  { id: "servicios", label: "nav.servicios", icon: "activity" },
  { id: "configuracion", label: "nav.configuracion", icon: "settings" },
];

// "Contenido" no es un menú: es una página dentro de Configuración.
// Prompts, Voces y Frases se alcanzan desde el hub de Configuración,
// de modo que no aparecen dos veces en la navegación lateral.
var GRUPOS_NAV = [
  { id: "inicio", label: "nav.inicio", items: ["inicio"] },
  { id: "productividad", label: "nav.grupo.productividad", items: ["mi-dia", "mis-finanzas", "productividad", "notificaciones", "historial", "buscador"] },
  { id: "chat", label: "nav.grupo.chat", items: ["chat", "agentes"] },
  { id: "automatizacion", label: "nav.grupo.automatizacion", items: ["acciones", "rutinas"] },
  { id: "integraciones", label: "nav.grupo.integraciones", items: ["plugins", "proveedores"] },
  { id: "inteligencia", label: "nav.grupo.inteligencia", items: ["wakewords", "memoria", "contactos"] },
  { id: "sistema", label: "nav.grupo.sistema", items: ["servicios", "consola"] },
];

// Secciones que aparecen en la subnavegación de cada área. Es navegación de
// página (no un tablist): el estado activo se marca con aria-current="page".
var CONFIG_SUBNAV = {
  inicio: ["inicio"],
  productividad: ["mi-dia", "mis-finanzas", "productividad", "notificaciones", "historial", "buscador"],
  chat: ["chat", "agentes"],
  automatizacion: ["acciones", "rutinas"],
  integraciones: ["plugins", "proveedores"],
  inteligencia: ["wakewords", "memoria", "contactos"],
  sistema: ["servicios", "consola"],
  configuracion: ["configuracion", "prompts", "voces", "frases", "limpieza", "atajos"],
};

/* Subpáginas internas de Configuración que no son secciones independientes.
   Conservan la sección "configuracion" para que la persistencia siga usando
   vexi-last-config-page. */
var CONFIG_SUBNAV_VIEWS = {
  limpieza: { label: "cfg.limpieza.title", page: "limpieza" },
  atajos: { label: "atajos.titulo", page: "atajos" },
};

/* Notas, Recordatorios y Agenda (antes «Calendario») son hoy pestañas de una
   única sección. Los ids antiguos siguen funcionando como alias para no romper
   la última página guardada ni las llamadas internas (Mi día, Inicio, atajos). */
var PRODUCTIVIDAD_ALIAS = {
  notas: { seccion: "productividad", tab: "notas" },
  recordatorios: { seccion: "productividad", tab: "recordatorios" },
  calendario: { seccion: "productividad", tab: "agenda" },
  agenda: { seccion: "productividad", tab: "agenda" },
  tareas: { seccion: "productividad", tab: "tareas" },
};

function seccionCanonica(id) {
  return PRODUCTIVIDAD_ALIAS[id] ? PRODUCTIVIDAD_ALIAS[id].seccion : id;
}

function resolverSeccionAlias(id) {
  var alias = PRODUCTIVIDAD_ALIAS[id];
  if (alias && alias.tab && typeof productividadEstado !== "undefined" && productividadEstado) {
    productividadEstado.tab = alias.tab;
  }
  return { seccion: seccionCanonica(id), tab: alias ? alias.tab : null };
}

function grupoDeSeccion(id) {
  id = seccionCanonica(id);
  for (var i = 0; i < GRUPOS_NAV.length; i++) {
    if (GRUPOS_NAV[i].items.indexOf(id) >= 0) return GRUPOS_NAV[i];
  }
  if (PAGINAS_SOLO_CONFIG.indexOf(id) >= 0 || id === "configuracion") {
    return { id: "configuracion", label: "nav.configuracion", items: CONFIG_SUBNAV.configuracion };
  }
  return GRUPOS_NAV[0];
}

function render_subnav() {
  var subnav = document.getElementById("subnav");
  if (!subnav) return;
  var grupo = grupoDeSeccion(seccionActual);
  var items = CONFIG_SUBNAV[grupo.id] || [];
  if (items.length < 2) {
    subnav.innerHTML = "";
    subnav.hidden = true;
    return;
  }
  subnav.hidden = false;
  subnav.setAttribute("aria-label", navTextoSeguro(grupo.label, t("nav.sub_sections_label")));
  const paginaConfig = typeof configuracionVista !== "undefined" ? configuracionVista : "hub";
  subnav.innerHTML = items.map(function (id) {
    const vistaInterna = CONFIG_SUBNAV_VIEWS[id];
    const s = SECCIONES.find(function (x) { return x.id === id; });
    if (!s && !vistaInterna) return "";

    // Una sola página activa: marcar también "configuracion" aquí dejaría dos
    // aria-current="page" simultáneos en las subpáginas de ajustes.
    let activo = id === seccionActual;
    if (vistaInterna) {
      activo = seccionActual === "configuracion" && paginaConfig === vistaInterna.page;
    } else if (id === "configuracion" && seccionActual === "configuracion"
      && paginaConfig !== "hub" && paginaConfig !== "preferencias" && paginaConfig !== "avanzado") {
      activo = false;
    }

    const etiqueta = vistaInterna
      ? t(vistaInterna.label)
      : t(s.label);
    return '<button type="button" class="subnav-link" data-nav="' + id + '"' +
      (activo ? ' aria-current="page"' : "") + ">" + esc(etiqueta) + "</button>";
  }).join("");
  subnav.querySelectorAll("[data-nav]").forEach(function (btn) {
    btn.onclick = function () {
      var id = btn.getAttribute("data-nav");
      var vistaInterna = CONFIG_SUBNAV_VIEWS[id];
      var destino = SECCIONES.find(function (x) { return x.id === id; });
      if (vistaInterna) {
        irAConfigPagina(vistaInterna.page);
      } else if (PAGINAS_SOLO_CONFIG.indexOf(id) >= 0) {
        irASeccion(id, true, trailConfiguracion(t(destino ? destino.label : id)));
      } else irASeccion(id);
    };
  });
  var activo = subnav.querySelector('[aria-current="page"]');
  if (activo && typeof activo.scrollIntoView === "function") {
    try {
      activo.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
    } catch (e) {
      try { activo.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (_) { /* noop */ }
    }
  }
}

// Señas del origen de la navegación para construir un breadcrumb honesto.
var origenConfiguracion = false;
var trailDesdeConfiguracion = null;
var PAGINAS_SOLO_CONFIG = ["prompts", "voces", "frases"];

var seccionActual = "inicio";
var seccionAnterior = null;
var LAST_SECTION_KEY = "vexi-last-section";
var LAST_CONFIG_PAGE_KEY = "vexi-last-config-page";
var LAST_PROD_TAB_KEY = "vexi-last-productividad-tab";

/* Conserva la última página entre recargas, incluso con Ctrl+Shift+R.
   Se guarda sólo un identificador de sección, la pestaña de Productividad y,
   en Configuración, el nombre de su subpágina; nunca HTML ni datos del usuario. */
function guardarSeccionActual() {
  try {
    if (seccionActual) localStorage.setItem(LAST_SECTION_KEY, seccionActual);
    if (seccionActual === "productividad" &&
        typeof productividadEstado !== "undefined" && productividadEstado &&
        typeof PROD_TABS_VALIDOS !== "undefined" &&
        PROD_TABS_VALIDOS.indexOf(productividadEstado.tab) >= 0) {
      localStorage.setItem(LAST_PROD_TAB_KEY, productividadEstado.tab);
    }
    if (seccionActual === "configuracion") {
      const pagina = typeof configuracionVista !== "undefined" ? configuracionVista : "hub";
      localStorage.setItem(LAST_CONFIG_PAGE_KEY, pagina || "hub");
    }
  } catch (e) { /* el panel sigue funcionando sin persistencia */ }
}

function restaurarSeccionActual() {
  try {
    const guardado = localStorage.getItem(LAST_SECTION_KEY);
    if (!guardado) return "inicio";
    const resuelto = resolverSeccionAlias(guardado);
    const id = seccionCanonica(guardado);
    const existe = SECCIONES.some(function (seccion) { return seccion.id === id; });
    if (!existe) return "inicio";
    seccionActual = id;
    origenConfiguracion = PAGINAS_SOLO_CONFIG.indexOf(id) >= 0;
    trailDesdeConfiguracion = origenConfiguracion
      ? trailConfiguracion(t((SECCIONES.find(function (s) { return s.id === id; }) || {}).label || id))
      : null;
    if (id === "productividad") {
      const tabGuardado = resuelto.tab || localStorage.getItem(LAST_PROD_TAB_KEY);
      if (typeof productividadEstado !== "undefined" && productividadEstado &&
          typeof PROD_TABS_VALIDOS !== "undefined" &&
          PROD_TABS_VALIDOS.indexOf(tabGuardado) >= 0) {
        productividadEstado.tab = tabGuardado;
      }
    }
    if (id === "configuracion" && typeof setConfiguracionVista === "function") {
      const pagina = localStorage.getItem(LAST_CONFIG_PAGE_KEY) || "hub";
      setConfiguracionVista(pagina);
    }
    return seccionActual;
  } catch (e) {
    return "inicio";
  }
}
var intervaloMotor = null;
var intervaloChatIA = null;
var intervaloServicios = null;

var nav = document.getElementById("nav");
var view = document.getElementById("view");
var viewTitle = document.getElementById("view-title");
var mobileTitle = document.getElementById("mobile-title");
var sidebar = document.getElementById("sidebar");
var sidebarOverlay = document.getElementById("sidebar-overlay");

/* El menú principal muestra sólo siete entradas: Inicio y los seis grupos.
   Cada botón lleva a su sección de entrada; el resto de páginas del grupo se
   alcanza desde la subnavegación horizontal. No hay controles de despliegue. */
function render_nav() {
  const focoPrevio = document.activeElement;
  const focoSeccion = focoPrevio?.getAttribute?.("data-nav");

  nav.innerHTML = GRUPOS_NAV.map(g => {
    const primero = SECCIONES.find(function (x) { return x.id === g.items[0]; });
    const activo = g.items.indexOf(seccionActual) >= 0;
    return `
      <button type="button" class="nav-group-label ${activo ? "active" : ""}"
        data-nav-group="${esc(g.id)}" data-nav="${esc(g.items[0])}"
        aria-label="${esc(t(g.label))}">
        <span class="nav-group-icon" aria-hidden="true">${icon(primero ? primero.icon : "list")}</span>
        <span class="nav-group-texto">${esc(t(g.label))}</span>
      </button>
    `;
  }).join("");

  nav.setAttribute("aria-label", t("nav.sections_label"));
  const btnMenuMovil = document.getElementById("btn-menu");
  if (btnMenuMovil) {
    btnMenuMovil.setAttribute("aria-label", t("nav.open"));
    btnMenuMovil.removeAttribute("title");
  }

  nav.querySelectorAll("[data-nav]").forEach(btn => {
    btn.onclick = () => {
      seccionActual = btn.getAttribute("data-nav");
      origenConfiguracion = false;
      trailDesdeConfiguracion = null;
      guardarSeccionActual();
      render_nav();
      cargarSeccion();
      cerrarSidebarMovil();
    };
  });

  render_subnav();

  const btnSidebarConfig = document.getElementById("btn-sidebar-configuracion");
  if (btnSidebarConfig) {
    const configActiva = seccionActual === "configuracion" || PAGINAS_SOLO_CONFIG.includes(seccionActual);
    btnSidebarConfig.classList.toggle("active", configActiva);
    // La página activa se anuncia en la subnavegación; el acceso rápido del
    // pie de sidebar sólo conserva el estilo visual para no duplicar aria-current.
    btnSidebarConfig.removeAttribute("aria-current");
    btnSidebarConfig.onclick = () => {
      irASeccion("configuracion");
      cerrarSidebarMovil();
    };
  }

  const activa = SECCIONES.find(s => s.id === seccionActual);
  if (mobileTitle) mobileTitle.textContent = activa ? t(activa.label) : "";

  // El menú se reconstruye al cambiar de idioma. Conserva el foco para no
  // obligar a volver a recorrer la navegación.
  if (focoSeccion) {
    nav.querySelector(`[data-nav="${focoSeccion}"]`)?.focus({ preventScroll: true });
  }
}

var focoPrevioSidebar = null;

function _focoElementosSidebar() {
  return Array.from(sidebar.querySelectorAll(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((el) => el.offsetWidth > 0 || el.offsetHeight > 0);
}

function abrirSidebarMovil() {
  if (!sidebar || !navEsEstrecha()) return;
  focoPrevioSidebar = document.activeElement;
  sidebar.classList.add("open");
  sidebarOverlay?.classList.add("show");
  document.getElementById("app-main")?.setAttribute("inert", "");
  const btnMenu = document.getElementById("btn-menu");
  btnMenu?.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => {
    _focoElementosSidebar()[0]?.focus({ preventScroll: true });
  });
}

function cerrarSidebarMovil(restaurarFoco = true) {
  if (!sidebar) return;
  const estabaAbierto = sidebar.classList.contains("open");
  sidebar.classList.remove("open");
  sidebarOverlay?.classList.remove("show");
  document.getElementById("app-main")?.removeAttribute("inert");
  const btnMenu = document.getElementById("btn-menu");
  btnMenu?.setAttribute("aria-expanded", "false");
  if (estabaAbierto && restaurarFoco && focoPrevioSidebar?.isConnected) {
    focoPrevioSidebar.focus({ preventScroll: true });
  }
  focoPrevioSidebar = null;
}
document.getElementById("btn-menu")?.addEventListener("click", abrirSidebarMovil);
document.getElementById("btn-sidebar-close")?.addEventListener("click", () => cerrarSidebarMovil());
sidebarOverlay?.addEventListener("click", () => cerrarSidebarMovil());

document.addEventListener("keydown", (ev) => {
  if (!sidebar?.classList.contains("open")) return;

  if (ev.key === "Escape") {
    ev.preventDefault();
    cerrarSidebarMovil();
    return;
  }

  if (ev.key !== "Tab") return;
  const focusables = _focoElementosSidebar();
  if (!focusables.length) return;
  const primero = focusables[0];
  const ultimo = focusables[focusables.length - 1];
  if (ev.shiftKey && document.activeElement === primero) {
    ev.preventDefault();
    ultimo.focus();
  } else if (!ev.shiftKey && document.activeElement === ultimo) {
    ev.preventDefault();
    primero.focus();
  }
});

/* `closedby="any"` es una mejora progresiva. En motores que aún no lo
   soportan, este fallback conserva el clic fuera sin cerrar por accidente
   cuando el usuario termina una selección de texto fuera del diálogo. */
function activarCierreExteriorDialogo(dialog) {
  if (!dialog || dialog.dataset.cierreExterior === "1") return;
  dialog.dataset.cierreExterior = "1";
  if (typeof HTMLDialogElement !== "undefined" && "closedBy" in HTMLDialogElement.prototype) return;

  const fuera = (evento, rect) => (
    evento.clientX < rect.left || evento.clientX > rect.right
    || evento.clientY < rect.top || evento.clientY > rect.bottom
  );
  let presionadoFuera = false;
  dialog.addEventListener("pointerdown", (evento) => {
    presionadoFuera = fuera(evento, dialog.getBoundingClientRect());
  });
  dialog.addEventListener("pointerup", (evento) => {
    if (presionadoFuera && fuera(evento, dialog.getBoundingClientRect())) dialog.close("dismiss");
    presionadoFuera = false;
  });
}

function toast(msg, esError) {
  const t_el = document.getElementById("toast");
  if (!t_el) return;
  clearTimeout(toast._t);
  toast._abort?.abort();
  toast._abort = new AbortController();
  const { signal } = toast._abort;

  // Los errores se anuncian de inmediato (assertive). Los avisos normales
  // esperan a que el lector termine la frase actual (polite).
  t_el.setAttribute("role", esError ? "alert" : "status");
  t_el.setAttribute("aria-live", esError ? "assertive" : "polite");
  t_el.setAttribute("aria-atomic", "true");
  t_el.innerHTML = `<span class="dot" aria-hidden="true"></span><span class="toast-msg">${esc(msg)}</span>` +
    `<button type="button" class="toast-close" aria-label="${esc(t("ui.cerrar"))}">×</button>`;
  t_el.className = "toast show" + (esError ? " err" : "");

  const DURACION = 2600;
  let restante = DURACION;
  let inicio = Date.now();
  const cerrar = () => {
    clearTimeout(toast._t);
    toast._t = null;
    t_el.className = "toast";
  };
  const pausar = () => {
    if (!toast._t) return;
    clearTimeout(toast._t);
    toast._t = null;
    restante = Math.max(0, restante - (Date.now() - inicio));
  };
  const reanudar = () => {
    if (!t_el.classList.contains("show") || toast._t) return;
    inicio = Date.now();
    toast._t = setTimeout(cerrar, restante);
  };

  t_el.querySelector(".toast-close")?.addEventListener("click", cerrar, { once: true, signal });
  // Pausa mientras el usuario lee o interactúa; reanuda al salir.
  t_el.addEventListener("mouseenter", pausar, { signal });
  t_el.addEventListener("mouseleave", reanudar, { signal });
  t_el.addEventListener("focusin", pausar, { signal });
  t_el.addEventListener("focusout", reanudar, { signal });

  inicio = Date.now();
  toast._t = setTimeout(cerrar, restante);
}

// ============================================================
// CONFIRMACIÓN EN LA INTERFAZ
// ------------------------------------------------------------
// Nunca usamos window.confirm(): en la ventana de escritorio eso abre un
// diálogo del navegador con la URL local (127.0.0.1:puerto). Esta capa
// mantiene la decisión dentro del panel, con el mismo lenguaje visual,
// foco seguro y una salida clara (Cancelar/Escape).
//
// Uso:
//   if (!(await confirmarAccion({ mensaje: "¿Borrar?", peligro: true }))) return;
// ============================================================
var _uiConfirmacion = null;
var _uiConfirmacionSeq = 0;

function _uiDetenerEsperaConfirmacion(estado) {
  if (!estado) return;
  if (estado.esperaIntervalo) clearInterval(estado.esperaIntervalo);
  if (estado.esperaTimeout) clearTimeout(estado.esperaTimeout);
  estado.esperaIntervalo = null;
  estado.esperaTimeout = null;
  estado.esperaRestante = 0;
}

function _uiCerrarConfirmacion(valor) {
  const estado = _uiConfirmacion;
  if (!estado || estado.cerrando) return;
  estado.cerrando = true;
  _uiDetenerEsperaConfirmacion(estado);

  const { dialog, backdrop, resolver, focoPrevio } = estado;
  const terminar = () => {
    _uiDetenerEsperaConfirmacion(estado);
    if (_uiConfirmacion === estado) _uiConfirmacion = null;
    try { if (dialog.open) dialog.close(); } catch { /* ya estaba cerrado */ }
    dialog.remove();
    backdrop?.remove();
    if (focoPrevio && focoPrevio.isConnected) {
      try { focoPrevio.focus({ preventScroll: true }); } catch { /* sin foco */ }
    }
    resolver(!!valor);
  };

  const reducido = window.matchMedia
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reducido) { terminar(); return; }

  dialog.classList.add("is-closing");
  setTimeout(terminar, 170);
}

function confirmarAccion(opciones) {
  if (_uiConfirmacion) return Promise.resolve(false);
  if (!document.body) return Promise.resolve(false);

  const op = typeof opciones === "string" ? { mensaje: opciones } : (opciones || {});
  const severidad = String(
    op.severidad || op.severity || op.tono || (op.peligro === true ? "danger" : "neutral")
  ).trim().toLowerCase();
  const peligro = op.peligro === true || severidad === "danger";
  const titulo = op.titulo || t(peligro ? "confirm.titulo_peligro" : "confirm.titulo");
  const mensaje = op.mensaje || "";
  const detalle = op.detalle || "";
  const textoAceptar = op.confirmar || op.aceptar || t("confirm.aceptar");
  const textoCancelar = op.cancelar || t("confirm.cancelar");
  const icono = op.icono || (peligro ? "triangleAlert" : "info");
  const esperaSolicitada = Number(op.esperaSegundos);
  const esperaSegundos = Number.isFinite(esperaSolicitada) && esperaSolicitada > 0
    ? esperaSolicitada
    : 0;

  return new Promise((resolver) => {
    const id = ++_uiConfirmacionSeq;
    const titleId = `ui-confirm-title-${id}`;
    const messageId = `ui-confirm-message-${id}`;
    const detailId = `ui-confirm-detail-${id}`;
    const waitId = `ui-confirm-wait-${id}`;
    const formatEspera = (restante) => {
      let texto = typeof op.textoEspera === "function"
        ? op.textoEspera(restante, esperaSegundos)
        : String(op.textoEspera || `${restante} s`);
      return String(texto)
        .replace(/\{segundos\}/g, String(restante))
        .replace(/\{restante\}/g, String(restante));
    };

    const dialog = document.createElement("dialog");
    dialog.className = "ui-confirm" + (peligro ? " is-danger" : "");
    dialog.setAttribute("aria-labelledby", titleId);
    const describedBy = [];
    if (mensaje) describedBy.push(messageId);
    if (detalle) describedBy.push(detailId);
    if (esperaSegundos) describedBy.push(waitId);
    if (describedBy.length) dialog.setAttribute("aria-describedby", describedBy.join(" "));

    dialog.innerHTML = `
      <div class="ui-confirm-card">
        <div class="ui-confirm-head">
          <span class="ui-confirm-icon" aria-hidden="true">${icon(icono)}</span>
          <div class="ui-confirm-copy">
            <h2 class="ui-confirm-title" id="${titleId}">${esc(titulo)}</h2>
            ${mensaje ? `<p class="ui-confirm-message" id="${messageId}">${esc(mensaje)}</p>` : ""}
            ${detalle ? `<p class="ui-confirm-detail" id="${detailId}">${esc(detalle)}</p>` : ""}
            ${esperaSegundos ? `<p class="ui-confirm-wait" id="${waitId}" data-ui-wait role="timer" aria-live="off">${esc(formatEspera(esperaSegundos))}</p>` : ""}
          </div>
        </div>
        <div class="ui-confirm-actions">
          <button type="button" class="btn btn-ghost" data-ui-cancel>${esc(textoCancelar)}</button>
          <button type="button" class="btn ${peligro ? "btn-danger" : "btn-primary"}" data-ui-accept ${esperaSegundos ? 'disabled aria-disabled="true"' : ""}>${esc(esperaSegundos ? `${textoAceptar} · ${esperaSegundos} s` : textoAceptar)}</button>
        </div>
      </div>`;

    const estado = {
      dialog,
      backdrop: null,
      resolver,
      focoPrevio: document.activeElement,
      cerrando: false,
      esperaIntervalo: null,
      esperaTimeout: null,
      esperaRestante: esperaSegundos,
    };
    _uiConfirmacion = estado;
    document.body.appendChild(dialog);

    let modal = true;
    try {
      dialog.showModal();
    } catch {
      modal = false;
      dialog.classList.add("is-fallback");
      dialog.setAttribute("open", "");
      const backdrop = document.createElement("div");
      backdrop.className = "ui-confirm-backdrop";
      document.body.insertBefore(backdrop, dialog);
      estado.backdrop = backdrop;
    }

    const cerrar = (valor) => _uiCerrarConfirmacion(valor);
    dialog.querySelector("[data-ui-cancel]")?.addEventListener("click", () => cerrar(false));
    dialog.querySelector("[data-ui-accept]")?.addEventListener("click", () => {
      if (estado.esperaRestante > 0) return;
      cerrar(true);
    });

    dialog.addEventListener("cancel", (evento) => {
      evento.preventDefault();
      cerrar(false);
    });
    dialog.addEventListener("close", () => {
      if (_uiConfirmacion === estado && !estado.cerrando) cerrar(false);
    });
    dialog.addEventListener("click", (evento) => {
      if (evento.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      const fuera = evento.clientX < r.left || evento.clientX > r.right
        || evento.clientY < r.top || evento.clientY > r.bottom;
      if (fuera) cerrar(false);
    });

    if (esperaSegundos) {
      const accept = dialog.querySelector("[data-ui-accept]");
      const wait = dialog.querySelector("[data-ui-wait]");
      const deadline = Date.now() + (esperaSegundos * 1000);
      const actualizarEspera = () => {
        const restante = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        estado.esperaRestante = restante;
        if (restante > 0) {
          if (wait) wait.textContent = formatEspera(restante);
          if (accept) accept.textContent = `${textoAceptar} · ${restante} s`;
          return;
        }
        _uiDetenerEsperaConfirmacion(estado);
        if (accept) {
          accept.disabled = false;
          accept.removeAttribute("aria-disabled");
          accept.textContent = textoAceptar;
        }
        if (wait) wait.textContent = formatEspera(0);
      };
      actualizarEspera();
      if (estado.esperaRestante > 0) {
        estado.esperaIntervalo = setInterval(actualizarEspera, 250);
        estado.esperaTimeout = setTimeout(actualizarEspera, Math.max(25, deadline - Date.now() + 25));
      }
    }

    const foco = (peligro || esperaSegundos)
      ? dialog.querySelector("[data-ui-cancel]")
      : dialog.querySelector("[data-ui-accept]");
    requestAnimationFrame(() => {
      if (estado.cerrando) return;
      try { (foco || dialog).focus({ preventScroll: true }); } catch { /* sin foco */ }
    });

    // Un clic en el respaldo (motores sin showModal) también cancela.
    if (!modal) {
      estado.backdrop?.addEventListener("click", () => cerrar(false));
    }
  });
}

// ============================================================
// TOOLTIPS
// ------------------------------------------------------------
// Delegación global: cualquier elemento con data-tooltip (o title, que se
// migra en el primer contacto) obtiene una capa propia. No usamos el
// tooltip nativo del navegador porque rompe la estética y el tema oscuro.
// ============================================================
var _uiTooltip = {
  el: null,
  target: null,
  timer: null,
  hideTimer: null,
  id: "ui-tooltip-global",
};

function _uiTooltipElemento() {
  if (_uiTooltip.el && _uiTooltip.el.isConnected) return _uiTooltip.el;
  const el = document.createElement("div");
  el.className = "ui-tooltip";
  el.id = _uiTooltip.id;
  el.setAttribute("role", "tooltip");
  el.hidden = true;
  document.body.appendChild(el);
  _uiTooltip.el = el;
  return el;
}

function _uiTooltipTexto(el) {
  if (!el || !el.getAttribute) return "";
  return (el.getAttribute("data-tooltip") || el.getAttribute("title") || "").trim();
}

function _uiTooltipPreparar(el) {
  if (!el || el.nodeType !== 1) return false;
  const titulo = el.getAttribute("title");
  if (titulo && !el.hasAttribute("data-tooltip")) {
    el.setAttribute("data-tooltip", titulo);
    el.removeAttribute("title");
    // Si el elemento no tiene nombre accesible propio, el texto del tooltip
    // pasa a ser su etiqueta. Nunca pisamos un aria-label existente.
    if (!el.hasAttribute("aria-label") && !(el.textContent || "").trim()) {
      el.setAttribute("aria-label", titulo);
    }
  }
  return !!_uiTooltipTexto(el);
}

function _uiTooltipOcultar() {
  clearTimeout(_uiTooltip.timer);
  clearTimeout(_uiTooltip.hideTimer);
  _uiTooltip.timer = null;
  const { target, el } = _uiTooltip;
  if (target) {
    if (target.getAttribute("aria-describedby") === _uiTooltip.id) {
      target.removeAttribute("aria-describedby");
    }
  }
  _uiTooltip.target = null;
  if (!el) return;
  el.classList.remove("is-visible");
  _uiTooltip.hideTimer = setTimeout(() => {
    if (!_uiTooltip.target && el) el.hidden = true;
  }, 130);
}

function _uiTooltipMostrar(el) {
  const texto = _uiTooltipTexto(el);
  if (!texto) return;
  clearTimeout(_uiTooltip.hideTimer);
  clearTimeout(_uiTooltip.timer);
  _uiTooltip.timer = null;

  const tip = _uiTooltipElemento();
  _uiTooltip.target = el;
  tip.textContent = texto;
  tip.hidden = false;
  tip.classList.remove("is-visible");

  const r = el.getBoundingClientRect();
  const tr = tip.getBoundingClientRect();
  let pos = "top";
  let top = r.top - tr.height - 9;
  if (top < 8) {
    pos = "bottom";
    top = r.bottom + 9;
  }
  let left = r.left + (r.width / 2) - (tr.width / 2);
  left = Math.max(8, Math.min(window.innerWidth - tr.width - 8, left));

  const arrowX = Math.max(12, Math.min(tr.width - 12, (r.left + r.width / 2) - left));
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
  tip.style.setProperty("--tip-arrow-x", `${Math.round(arrowX)}px`);
  tip.setAttribute("data-pos", pos);
  el.setAttribute("aria-describedby", _uiTooltip.id);

  requestAnimationFrame(() => {
    if (_uiTooltip.target === el) tip.classList.add("is-visible");
  });
}

function _uiTooltipProgramar(el, retardo) {
  if (!el || !_uiTooltipPreparar(el)) return;
  if (_uiTooltip.target === el) return;
  clearTimeout(_uiTooltip.timer);
  clearTimeout(_uiTooltip.hideTimer);
  if (_uiTooltip.target) _uiTooltipOcultar();
  _uiTooltip.timer = setTimeout(() => _uiTooltipMostrar(el), retardo);
}

function iniciarTooltips() {
  if (iniciarTooltips._activo) return;
  iniciarTooltips._activo = true;

  document.addEventListener("pointerover", (evento) => {
    if (evento.pointerType === "touch") return;
    const el = evento.target?.closest?.("[data-tooltip], [title]");
    if (!el) return;
    _uiTooltipProgramar(el, 380);
  });

  document.addEventListener("pointerout", (evento) => {
    const el = evento.target?.closest?.("[data-tooltip], [title]");
    if (!el) return;
    if (_uiTooltip.target === el && !el.contains(evento.relatedTarget)) {
      _uiTooltipOcultar();
    }
  });

  document.addEventListener("focusin", (evento) => {
    const el = evento.target?.closest?.("[data-tooltip], [title]");
    if (el) _uiTooltipProgramar(el, 120);
  });

  document.addEventListener("focusout", () => _uiTooltipOcultar());
  document.addEventListener("pointerdown", () => _uiTooltipOcultar(), true);
  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") _uiTooltipOcultar();
  });
  window.addEventListener("scroll", () => _uiTooltipOcultar(), true);
  window.addEventListener("resize", () => _uiTooltipOcultar());
}

// ============================================================
// ESQUELETOS
// ------------------------------------------------------------
// Helpers mínimos para que cada vista pueda mostrar la forma del contenido
// mientras llega la respuesta. El contenedor real mantiene aria-busy.
// ============================================================
function skLinea(clase) {
  return `<span class="sk sk-line${clase ? " " + clase : ""}" aria-hidden="true"></span>`;
}

function skTitulo(clase) {
  return `<span class="sk sk-title${clase ? " " + clase : ""}" aria-hidden="true"></span>`;
}

function skStack(contenido, clase) {
  return `<div class="sk-stack${clase ? " " + clase : ""}" aria-hidden="true">${contenido}</div>`;
}

function skeletonTarjetas(n, opciones = {}) {
  const total = Math.max(1, Number(n) || 3);
  const conCabecera = opciones.cabecera !== false;
  return `<div class="sk-grid" aria-hidden="true">${Array.from({ length: total }, () => `
    <div class="sk-card">
      ${conCabecera ? `<div class="sk-card-head"><span class="sk sk-circle"></span><div class="sk-stack">${skLinea("is-60")}${skLinea("is-40")}</div></div>` : ""}
      ${skLinea()}${skLinea("is-90")}${skLinea("is-60")}
    </div>`).join("")}</div>`;
}

function skeletonLista(n) {
  const total = Math.max(1, Number(n) || 5);
  return `<div class="sk-table" aria-hidden="true">${Array.from({ length: total }, () => `
    <div class="sk-row">
      <span class="sk sk-circle"></span>
      <div class="sk-stack">${skLinea("is-60")}${skLinea("is-40")}</div>
      <span class="sk sk-pill"></span>
    </div>`).join("")}</div>`;
}

function skeletonTabla(filas, columnas) {
  const totalFilas = Math.max(1, Number(filas) || 6);
  const cols = Math.max(2, Math.min(5, Number(columnas) || 4));
  const cabecera = Array.from({ length: cols }, (_, i) =>
    `<span class="sk sk-line${i === 0 ? "" : " is-60"}" aria-hidden="true"></span>`).join("");
  const fila = Array.from({ length: cols }, (_, i) => i === 0
    ? `<div class="sk-stack">${skLinea("is-60")}${skLinea("is-40")}</div>`
    : `<span class="sk sk-line is-60" aria-hidden="true"></span>`).join("");
  return `<div class="sk-table" data-cols="${cols}" aria-hidden="true">
    <div class="sk-table-head">${cabecera}</div>
    ${Array.from({ length: totalFilas }, () => `<div class="sk-table-row">${fila}</div>`).join("")}
  </div>`;
}

function skeletonHero() {
  return `<div class="sk-hero" aria-hidden="true">
    ${skLinea("is-40")}
    <span class="sk sk-title"></span>
    ${skLinea("is-short")}
  </div>`;
}

function skeletonCalendario() {
  return `<div class="sk-calendario" aria-hidden="true">
    <div class="sk-cal-cab">${Array.from({ length: 7 }, () => `<span class="sk sk-line is-60"></span>`).join("")}</div>
    <div class="sk-cal-grid">${Array.from({ length: 35 }, (_, i) => `<span class="sk sk-cal-celda ${i % 7 === 0 ? "is-muted" : ""}"></span>`).join("")}</div>
  </div>`;
}

function cargandoSkeleton(texto) {
  return `<div class="sk-stack" role="status" aria-live="polite">
    <span class="sk-sr">${esc(texto || t("ui.cargando"))}</span>
    ${skTitulo()}${skLinea()}${skLinea("is-75")}${skLinea("is-40")}
  </div>`;
}

iniciarTooltips();

// Token CSRF de doble envío. GET /api/csrf lo emite en X-CSRF-Token; las
// mutaciones lo reenvían en la cabecera. La cookie HttpOnly correspondiente
// viaja sola con credentials: same-origin.
var serviciosCsrfToken = null;
var csrfEnCurso = null;
var fetchSinCsrf = typeof window.fetch === "function" ? window.fetch.bind(window) : null;

function pedirTokenCsrf() {
  if (serviciosCsrfToken) return Promise.resolve(serviciosCsrfToken);
  if (!csrfEnCurso && fetchSinCsrf) {
    csrfEnCurso = fetchSinCsrf("/api/csrf", {
      cache: "no-store",
      credentials: "same-origin",
    }).then((respuesta) => {
      const emitido = respuesta.headers.get("X-CSRF-Token");
      if (emitido) serviciosCsrfToken = emitido;
      return serviciosCsrfToken;
    }).catch(() => null).finally(() => { csrfEnCurso = null; });
  }
  return csrfEnCurso || Promise.resolve(null);
}

// Cualquier fetch directo del panel (chat en streaming, wakewords, consola)
// también debe llevar el token CSRF en las mutaciones. En vez de repetir el
// encabezado en cada módulo, se envuelve fetch una sola vez.
if (!window.__vexiFetchConCsrf && fetchSinCsrf) {
  window.__vexiFetchConCsrf = true;
  window.fetch = function fetchConCsrf(recurso, opciones) {
    const init = { ...(opciones || {}) };
    const metodo = String(init.method || recurso?.method || "GET").toUpperCase();
    let url = null;
    try {
      url = new URL(typeof recurso === "string" ? recurso : recurso?.url, location.href);
    } catch { /* recurso no convertible: se deja pasar */ }
    const esApiLocal = url && url.origin === location.origin && url.pathname.startsWith("/api/");

    const ejecutar = () => fetchSinCsrf(recurso, init).then((respuesta) => {
      const emitido = respuesta.headers.get("X-CSRF-Token");
      if (emitido) serviciosCsrfToken = emitido;
      return respuesta;
    });

    if (!esApiLocal || ["GET", "HEAD", "OPTIONS"].includes(metodo)) return ejecutar();

    const conToken = (token) => {
      if (!token) return ejecutar();
      const headers = new Headers(
        recurso instanceof Request ? recurso.headers : (init.headers || {})
      );
      if (!headers.has("X-CSRF-Token")) headers.set("X-CSRF-Token", token);
      init.headers = headers;
      return ejecutar();
    };

    return serviciosCsrfToken
      ? conToken(serviciosCsrfToken)
      : pedirTokenCsrf().then(conToken);
  };
}

async function api(path, options = {}) {
  const metodo = String(options.method || "GET").toUpperCase();
  if (!["GET", "HEAD", "OPTIONS"].includes(metodo) && !serviciosCsrfToken) {
    await pedirTokenCsrf();
  }

  const headers = new Headers(options.headers || {});
  if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (serviciosCsrfToken) headers.set("X-CSRF-Token", serviciosCsrfToken);

  const init = { ...options, headers, credentials: "same-origin" };
  // Los módulos pasan bodies como objeto o ya stringificados. Serializar
  // aquí sólo cuando hace falta evita el "[object Object]" y el doble JSON.
  if (init.body != null && typeof init.body === "object" &&
      !(init.body instanceof FormData) &&
      !(init.body instanceof URLSearchParams) &&
      !(typeof Blob !== "undefined" && init.body instanceof Blob) &&
      !ArrayBuffer.isView(init.body)) {
    init.body = JSON.stringify(init.body);
  }

  const r = await fetch("/api" + path, init);

  const emitido = r.headers.get("X-CSRF-Token");
  if (emitido) serviciosCsrfToken = emitido;

  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const error = new Error(data.error || t("error.http", { status: r.status }));
    error.status = r.status;
    error.data = data;
    throw error;
  }
  return data;
}

function esc(s) {
  return (s ?? "").toString().replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Opciones visuales susceptibles de ajuste en Configuración → Avanzado.
// Se leen una sola vez; si el panel aún no expone la clave, cada módulo
// aplica su valor por defecto sin romper la interfaz.
var opcionesUICache = null;
function opcionesUI() {
  if (!opcionesUICache) {
    opcionesUICache = api("/configuracion")
      .then((filas) => {
        const mapa = {};
        (filas || []).forEach((f) => { mapa[f.clave] = f.valor; });
        return mapa;
      })
      .catch(() => ({}));
  }
  return opcionesUICache;
}

async function opcionUI(clave, defecto) {
  const opciones = await opcionesUI();
  const valor = opciones[clave];
  return valor === undefined || valor === null || valor === "" ? defecto : valor;
}

async function opcionUIEntero(clave, defecto, minimo, maximo) {
  const valor = Number(await opcionUI(clave, defecto));
  if (!Number.isFinite(valor)) return defecto;
  return Math.max(minimo, Math.min(maximo, Math.trunc(valor)));
}

async function opcionUIBool(clave, defecto) {
  const valor = await opcionUI(clave, defecto ? "1" : "0");
  return String(valor) === "1" || String(valor).toLowerCase() === "true";
}

async function actualizarPuertos() {
  const elCoreCerebro = document.getElementById("in-core-port-cerebro");
  const elcorevexIA = document.getElementById("in-core-port-vexIA");
  const elCoreChat = document.getElementById("in-core-port-chat");
  if (!elCoreCerebro && !elcorevexIA && !elCoreChat) return;

  try {
    const configs = await api("/configuracion");
    const porClave = {};
    configs.forEach(c => { porClave[c.clave] = c.valor; });

    if (elCoreCerebro) elCoreCerebro.textContent = porClave.CEREBRO_PORT ? ":" + porClave.CEREBRO_PORT : ":—";
    if (elcorevexIA) elcorevexIA.textContent = porClave.VEXI_AI_PORT ? ":" + porClave.VEXI_AI_PORT : ":—";
    if (elCoreChat) elCoreChat.textContent = porClave.CHAT_PORT ? ":" + porClave.CHAT_PORT : ":—";
  } catch {
    if (elCoreCerebro) elCoreCerebro.textContent = ":—";
    if (elcorevexIA) elcorevexIA.textContent = ":—";
    if (elCoreChat) elCoreChat.textContent = ":—";
  }
}

// ============================================================
// ESTADO DEL MOTOR: core + voz
// ============================================================
var estadoMotorAnterior = null;

var estadoMotor = {
  coreCorriendo: false,
  coreGestionadoPorAdmin: false,
  vozCorriendo: false,
  vozGestionadaPorAdmin: false,
};
var motorAccionEnCurso = false;

function _parsearEstado(e) {
  const core = e.core || {};
  const voz = e.voz || {};
  const coreCorriendo = typeof core.corriendo === "boolean"
    ? core.corriendo
    : !!(e.vexIA && e.cerebro);
  const corePid = core.pid != null ? core.pid : (e.pid || null);
  return {
    coreCorriendo,
    corePid,
    coreGestionadoPorAdmin: typeof core.gestionadoPorAdmin === "boolean"
      ? core.gestionadoPorAdmin
      : !!e.gestionadoPorAdmin,
    coreCerebro: typeof core.cerebro === "boolean" ? core.cerebro : !!e.cerebro,
    corevexIA: typeof core.vexIA === "boolean" ? core.vexIA : !!e.vexIA,
    coreChatIA: typeof core.chatIA === "boolean" ? core.chatIA : !!e.chatIA?.corriendo,
    vozCorriendo: !!(voz.corriendo),
    vozPid: voz.pid || null,
    vozGestionadaPorAdmin: !!voz.gestionadoPorAdmin,
  };
}

function pintarBotonMotor(estadoParseado) {
  const btn = document.getElementById("btn-toggle-motor");
  if (!btn) return;

  const st = estadoParseado || estadoMotor;
  const corriendo = !!st.coreCorriendo;
  const vozOn = !!st.vozCorriendo;

  btn.classList.remove("on", "off", "starting", "busy", "voz-on");
  btn.removeAttribute("title");

  if (motorAccionEnCurso) {
    btn.classList.add("busy");
    btn.disabled = true;
    btn.setAttribute("aria-label", t("motor.aplicando"));
    return;
  }

  if (corriendo && vozOn) {
    btn.classList.add("on", "voz-on");
    btn.disabled = false;
    btn.setAttribute("aria-label", t("motor.on_voz"));
  } else if (corriendo) {
    btn.classList.add("on");
    btn.disabled = false;
    btn.setAttribute("aria-label", t("motor.on"));
  } else if (st.coreGestionadoPorAdmin) {
    btn.classList.add("starting");
    btn.disabled = true;
    btn.setAttribute("aria-label", t("motor.iniciando"));
  } else {
    btn.classList.add("off");
    btn.disabled = false;
    btn.setAttribute("aria-label", t("motor.off"));
  }
}

async function toggleMotorVexi() {
  if (motorAccionEnCurso) return;

  let e;
  try { e = _parsearEstado(await api("/estado")); }
  catch (err) { return toast(tError(err.message), true); }

  const corriendo = e.coreCorriendo;
  const vozOn = e.vozCorriendo;

  if (!corriendo) {
    // Encender servicios es una operación reversible: se ejecuta directamente.
    motorAccionEnCurso = true;
    pintarBotonMotor();
    try {
      const r = await api("/sistema/core/iniciar", { method: "POST" });
      if (!r.ya_corria) reproducirSonidoSistema("iniciar");
      toast(r.ya_corria ? t("toast.core_ya_corria") : t("toast.core_iniciado"));
    } catch (err) { toast(tError(err.message), true); }
    finally { motorAccionEnCurso = false; }
  } else if (!vozOn) {
    // El control global completa el estado pendiente encendiendo la voz. No
    // usa «cancelar» como atajo ambiguo para detener el core.
    motorAccionEnCurso = true;
    pintarBotonMotor();
    try {
      const r = await api("/sistema/voz/iniciar", { method: "POST" });
      toast(r.ya_corria ? t("toast.voz_ya_corria") : t("toast.voz_encendida"));
    } catch (err) { toast(tError(err.message), true); }
    finally { motorAccionEnCurso = false; }
  } else {
    const apagarTodo = await confirmarAccion({
      titulo: t("confirm.apagar_todo_titulo"),
      mensaje: t("confirm.apagar_todo"),
      confirmar: t("confirm.apagar_todo_btn"),
      peligro: false,
      icono: "power",
    });
    if (!apagarTodo) return;
    motorAccionEnCurso = true;
    pintarBotonMotor();
    try {
      await api("/sistema/core/detener", { method: "POST" });
      reproducirSonidoSistema("detener");
      toast(t("toast.core_y_voz_apagados"));
    } catch (err) { toast(tError(err.message), true); }
    finally { motorAccionEnCurso = false; }
  }

  await actualizarEstado();
  if (document.getElementById("in-core-sub")) actualizarMotorVexi();
}
document.getElementById("btn-toggle-motor")?.addEventListener("click", toggleMotorVexi);

// OPT-01: tres timers distintos consultaban /estado en la misma ventana.
// Una sola petición en vuelo, reutilizada por todos los llamadores.
let _estadoEnVuelo = null;
function obtenerEstado() {
  if (!_estadoEnVuelo) {
    _estadoEnVuelo = api("/estado").finally(() => { _estadoEnVuelo = null; });
  }
  return _estadoEnVuelo;
}

async function actualizarEstado() {
  const btnRefresh = document.getElementById("btn-refresh-estado");
  btnRefresh?.classList.add("spin");
  const pill = document.getElementById("global-status");
  const pillText = document.getElementById("global-status-text");

  try {
    const raw = await obtenerEstado();
    const e = _parsearEstado(raw);
    const corriendoActual = e.coreCorriendo;

    if (estadoMotorAnterior !== null && estadoMotorAnterior !== corriendoActual) {
      if (corriendoActual) {
        reproducirSonidoSistema("iniciar");
        toast(t("toast.core_iniciado"));
      } else {
        reproducirSonidoSistema("detener");
        toast(t("toast.core_detenido"));
      }
    }
    estadoMotorAnterior = corriendoActual;

    estadoMotor = {
      coreCorriendo: corriendoActual,
      coreGestionadoPorAdmin: e.coreGestionadoPorAdmin,
      vozCorriendo: e.vozCorriendo,
      vozGestionadaPorAdmin: e.vozGestionadaPorAdmin,
    };
    pintarBotonMotor(e);

    const dotAi = document.getElementById("dot-ai");
    const dotCerebro = document.getElementById("dot-cerebro");
    if (dotAi) dotAi.className = "svc-dot" + (e.corevexIA ? " on" : "");
    if (dotCerebro) dotCerebro.className = "svc-dot" + (e.coreCerebro ? " on" : "");

    if (pill) {
      if (e.corevexIA && e.coreCerebro) {
        pill.className = "status-pill";
        pillText.textContent = e.vozCorriendo ? t("status.core_voz") : t("status.core_operativo");
      } else if (!e.corevexIA && !e.coreCerebro) {
        pill.className = "status-pill warn";
        pillText.textContent = t("status.servicios_caidos");
      } else {
        pill.className = "status-pill warn";
        pillText.textContent = e.corevexIA ? t("status.cerebro_caido") : t("status.vexia_caido");
      }
    }
  } catch {
    const dotAi = document.getElementById("dot-ai");
    const dotCerebro = document.getElementById("dot-cerebro");
    if (dotAi) dotAi.className = "svc-dot";
    if (dotCerebro) dotCerebro.className = "svc-dot";
    if (pill) { pill.className = "status-pill warn"; pillText.textContent = t("status.sin_conexion"); }
    estadoMotor = {
      coreCorriendo: false,
      coreGestionadoPorAdmin: false,
      vozCorriendo: false,
      vozGestionadaPorAdmin: false,
    };
    pintarBotonMotor();
  }
  setTimeout(() => btnRefresh?.classList.remove("spin"), 450);
}
document.getElementById("btn-refresh-estado")?.addEventListener("click", () => { actualizarEstado(); actualizarPuertos(); });
actualizarPuertos();
actualizarEstado();
setInterval(actualizarEstado, 8000);

// El main ya tiene tabindex="-1": al cambiar de vista movemos el foco
// ahí para que lectores de pantalla anuncien la sección nueva.
function enfocarRegion() {
  try {
    const region = document.getElementById("view-region");
    if (region && typeof region.focus === "function") {
      region.focus({ preventScroll: true });
    }
  } catch { /* navegadores sin preventScroll */ }
}

// Al abrir un resultado del buscador en otra sección, la consulta viaja con
// la navegación: si la vista destino tiene un campo de búsqueda, se rellena
// y se dispara su filtro en vez de obligar a escribirla otra vez.
function aplicarConsultaPendiente() {
  const pendiente = window.__vexiConsultaPendiente;
  if (!pendiente || !pendiente.q) return;
  if (pendiente.seccion && pendiente.seccion !== seccionActual) return;
  window.__vexiConsultaPendiente = null;
  const input = document.querySelector(
    '#view-region input[type="search"], #view-region input[type="text"][id*="buscar"]'
  );
  if (!input) return;
  input.value = pendiente.q;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus({ preventScroll: true });
}

function cargarSeccion() {
  if (seccionAnterior === "consola" && seccionActual !== "consola") {
    if (streamActividad) { streamActividad.close(); streamActividad = null; }
    if (intervaloLogAvanzado) { clearInterval(intervaloLogAvanzado); intervaloLogAvanzado = null; }
    detenerMicrofono();
  }
  if (seccionAnterior === "inicio" && seccionActual !== "inicio" && intervaloMotor) {
    clearInterval(intervaloMotor);
    intervaloMotor = null;
  }
  if (seccionAnterior === "chat" && seccionActual !== "chat") {
    detenerEsperaChat();
    if (intervaloChatIA) { clearInterval(intervaloChatIA); intervaloChatIA = null; }
  }
  if (seccionAnterior === "agentes" && seccionActual !== "agentes") {
    if (typeof agentesIntervalo !== "undefined" && agentesIntervalo) {
      clearInterval(agentesIntervalo);
      agentesIntervalo = null;
    }
  }
  if (seccionAnterior === "servicios" && seccionActual !== "servicios" && intervaloServicios) {
    clearInterval(intervaloServicios);
    intervaloServicios = null;
  }
  var seccionesOrganizacion = ["mi-dia", "productividad", "notas", "recordatorios", "notificaciones", "calendario", "memoria", "contactos", "historial", "buscador"];
  if (seccionesOrganizacion.indexOf(seccionAnterior) !== -1 &&
      seccionesOrganizacion.indexOf(seccionActual) === -1 &&
      typeof intervaloOrganizacion !== "undefined" && intervaloOrganizacion) {
    clearInterval(intervaloOrganizacion);
    intervaloOrganizacion = null;
  }
  if (seccionAnterior === "rutinas" && seccionActual !== "rutinas" &&
      typeof intervaloRutinasPanel !== "undefined" && intervaloRutinasPanel) {
    clearInterval(intervaloRutinasPanel);
    intervaloRutinasPanel = null;
  }
  seccionAnterior = seccionActual;
  const fns = {
    inicio: typeof vistaInicio !== "undefined" ? vistaInicio : null,
    "mi-dia": typeof vistaMiDia !== "undefined" ? vistaMiDia : null,
    "mis-finanzas": typeof vistaMisFinanzas !== "undefined" ? vistaMisFinanzas : null,
    productividad: typeof vistaProductividad !== "undefined" ? vistaProductividad : null,
    notificaciones: typeof vistaNotificaciones !== "undefined" ? vistaNotificaciones : null,
    memoria: typeof vistaMemoria !== "undefined" ? vistaMemoria : null,
    contactos: typeof vistaContactos !== "undefined" ? vistaContactos : null,
    historial: typeof vistaHistorial !== "undefined" ? vistaHistorial : null,
    buscador: typeof vistaBuscador !== "undefined" ? vistaBuscador : null,
    consola: typeof vistaConsola !== "undefined" ? vistaConsola : null,
    chat: typeof vistaChat !== "undefined" ? vistaChat : null,
    acciones: typeof vistaAcciones !== "undefined" ? vistaAcciones : null,
    prompts: typeof vistaPrompts !== "undefined" ? vistaPrompts : null,
    proveedores: typeof vistaProveedores !== "undefined" ? vistaProveedores : null,
    voces: typeof vistaVoces !== "undefined" ? vistaVoces : null,
    frases: typeof vistaFrases !== "undefined" ? vistaFrases : null,
    plugins: typeof vistaPlugins !== "undefined" ? vistaPlugins : null,
    rutinas: typeof vistaRutinas !== "undefined" ? vistaRutinas : null,
    wakewords: typeof vistaWakewords !== "undefined" ? vistaWakewords : null,
    agentes: typeof vistaAgentes !== "undefined" ? vistaAgentes : null,
    servicios: typeof vistaServicios !== "undefined" ? vistaServicios : null,
    configuracion: typeof vistaConfiguracion !== "undefined" ? vistaConfiguracion : null,
  };
  if (typeof fns[seccionActual] !== "function") {
    // app.js puede terminar de cargar antes de que este listener exista.
    // Si los módulos ya están listos, reintentamos una sola vez.
    if (window.__vexiAppListo === true && !window.__vexiReintentoSeccion) {
      window.__vexiReintentoSeccion = true;
      queueMicrotask(() => cargarSeccion());
      return;
    }
    window.addEventListener("vexi:app-ready", () => {
      cargarSeccion();
      enfocarRegion();
    }, { once: true });
    return;
  }
  const resultado = fns[seccionActual]();
  if (resultado && typeof resultado.then === "function") {
    // Sin catch, un fallo al montar la vista quedaba como rechazo sin
    // manejar y el foco no siempre volvía a la región correcta.
    Promise.resolve(resultado)
      .catch((error) => {
        console.error("[vista]", error);
        toast(tError(error?.message || error), true);
      })
      .finally(() => {
        enfocarRegion();
        aplicarConsultaPendiente();
      });
  } else {
    enfocarRegion();
    aplicarConsultaPendiente();
  }
}

/**
 * Breadcrumb jerárquico: la última miga es la página actual; las anteriores
 * pueden ser enlaces de retorno (por ejemplo Configuración › Proveedores).
 */
function setBreadcrumb(trail) {
  const crumb = document.querySelector(".crumb");
  const root = document.getElementById("brand-crumb");
  if (!crumb || !root) return;

  while (root.nextSibling) root.nextSibling.remove();
  const items = Array.isArray(trail) ? trail.filter(Boolean) : [];

  items.forEach((item, indice) => {
    const sep = document.createElement("span");
    sep.className = "sep";
    sep.setAttribute("aria-hidden", "true");
    sep.textContent = "/";
    crumb.appendChild(sep);

    const esUltimo = indice === items.length - 1;
    if (!esUltimo && (item.section || item.configPage)) {
      const enlace = document.createElement("button");
      enlace.type = "button";
      enlace.className = "crumb-link";
      enlace.textContent = item.label;
      enlace.addEventListener("click", () => {
        if (item.configPage && typeof irAConfigPagina === "function") irAConfigPagina(item.configPage);
        else irASeccion(item.section);
      });
      crumb.appendChild(enlace);
      return;
    }

    const texto = document.createElement("span");
    texto.className = esUltimo ? "current" : "crumb-link is-static";
    if (esUltimo) texto.id = "crumb-current";
    texto.textContent = item.label;
    crumb.appendChild(texto);
  });
}

/* Ruta estándar de las páginas que cuelgan de Configuración. */
function trailConfiguracion(label, paginaIntermedia) {
  const trail = [{ label: t("nav.configuracion"), section: "configuracion" }];
  if (paginaIntermedia) trail.push({ label: paginaIntermedia.label, configPage: paginaIntermedia.page });
  trail.push({ label });
  return trail;
}

/* Navegación directa a una página interna de Configuración desde el breadcrumb. */
function irAConfigPagina(pagina) {
  seccionActual = "configuracion";
  origenConfiguracion = true;
  trailDesdeConfiguracion = null;
  if (typeof setConfiguracionVista === "function") setConfiguracionVista(pagina);
  guardarSeccionActual();
  render_nav();
  cargarSeccion();
}

function setView(title, lede, bodyHtml, topActionsHtml, trail, eyebrowText) {
  const ruta = trail && trail.length ? trail : (trailDesdeConfiguracion || [{ label: title }]);
  setBreadcrumb(ruta);
  viewTitle.textContent = title;
  document.getElementById("view-lede").textContent = lede || "";

  /* Las acciones pertenecen a la página, no al shell global. La topbar queda
     reservada para el estado y la campana; así cada vista puede alinear sus
     acciones con el título sin competir con controles permanentes. */
  const accionesVista = document.getElementById("view-header-actions");
  if (accionesVista) accionesVista.innerHTML = topActionsHtml || "";

  /* La etiqueta superior identifica el área de la vista. Puede sobrescribirse
     desde la llamada cuando una página pertenezca a otro contexto. */
  let eyebrow = eyebrowText;
  if (eyebrow === undefined && seccionActual && seccionActual !== "inicio") {
    const grupo = grupoDeSeccion(seccionActual);
    eyebrow = grupo && grupo.id !== "inicio" ? t(grupo.label) : "";
  }
  const eyebrowEl = document.getElementById("view-eyebrow");
  if (eyebrowEl) {
    eyebrowEl.textContent = eyebrow || "";
    eyebrowEl.hidden = !eyebrow;
  }

  document.title = `${title} · ${nombreAsistente || "Vexi"}`;
  view.innerHTML = bodyHtml;
  render_subnav();
  view.classList.remove("view-fade");
  void view.offsetWidth;
  view.classList.add("view-fade");
}

function emptyState(msg) {
  return `<div class="empty-state">${icon("inbox")}<div>${esc(msg)}</div></div>`;
}

/* Agrupación canónica de acciones. Acciones e Inicio consumen esta misma
   función para que un grupo siempre signifique la misma categoría/app. */
function agruparAccionesPorCategoria(acciones) {
  const SIN_CATEGORIA = "__sin_categoria__";
  const porCategoria = new Map();
  (acciones || []).forEach(accion => {
    const categoria = (accion.categoria || "").trim();
    const clave = categoria || SIN_CATEGORIA;
    if (!porCategoria.has(clave)) porCategoria.set(clave, []);
    porCategoria.get(clave).push(accion);
  });

  const claves = [...porCategoria.keys()]
    .filter(clave => clave !== SIN_CATEGORIA)
    .sort((a, b) => a.localeCompare(b, currentLang === "en" ? "en" : "es"));
  if (porCategoria.has(SIN_CATEGORIA)) claves.push(SIN_CATEGORIA);

  return claves.map(clave => ({
    clave,
    titulo: clave === SIN_CATEGORIA ? t("acciones.sin_categoria") : clave,
    acciones: porCategoria.get(clave)
  }));
}

function irASeccion(id, desdeConfiguracion, trail) {
  seccionActual = resolverSeccionAlias(id).seccion;
  origenConfiguracion = !!desdeConfiguracion;
  trailDesdeConfiguracion = trail || null;
  // Un clic explícito en Configuración siempre vuelve al hub, incluso desde
  // Limpieza o Atajos; conservar la subpágina era una trampa de navegación.
  if (id === "configuracion" && typeof resetConfiguracionVista === "function") {
    resetConfiguracionVista(true);
  }
  guardarSeccionActual();
  render_nav();
  cargarSeccion();
}

async function actualizarMotorVexi() {
  const subCore = document.getElementById("in-core-sub");
  if (!subCore) return;

  actualizarPuertos();

  const corePill = document.getElementById("in-core-pill");
  const corePillText = document.getElementById("in-core-pill-text");
  const btnCoreIni = document.getElementById("in-core-btn-iniciar");
  const btnCoreDet = document.getElementById("in-core-btn-detener");
  const vozPill = document.getElementById("in-voz-pill");
  const vozPillText = document.getElementById("in-voz-pill-text");
  const subVoz = document.getElementById("in-voz-sub");
  const btnVozIni = document.getElementById("in-voz-btn-iniciar");
  const btnVozDet = document.getElementById("in-voz-btn-detener");

  let raw;
  try {
    raw = await obtenerEstado();
  } catch {
    subCore.textContent = t("motor.error_estado");
    if (corePill && corePillText) {
      corePill.classList.remove("pending", "warn");
      corePill.classList.add("error");
      corePillText.textContent = t("motor.error_estado");
    }
    if (subVoz) subVoz.textContent = t("motor.error_estado");
    if (vozPill && vozPillText) {
      vozPill.classList.remove("pending", "warn");
      vozPill.classList.add("error");
      vozPillText.textContent = t("motor.error_estado");
    }
    if (btnCoreIni) btnCoreIni.disabled = true;
    if (btnCoreDet) btnCoreDet.disabled = true;
    if (btnVozIni) btnVozIni.disabled = true;
    if (btnVozDet) btnVozDet.disabled = true;
    return;
  }
  const e = _parsearEstado(raw);

  if (corePill && corePillText) {
    corePill.classList.remove("pending", "error");
    corePill.classList.toggle("warn", !e.coreCorriendo);
    corePillText.textContent = e.coreCorriendo ? t("motor.corriendo") : t("motor.detenido");
  }
  if (e.coreCorriendo) {
    const c = e.coreCerebro ? "✓" : "×";
    const j = e.corevexIA ? "✓" : "×";
    const ch = e.coreChatIA ? "✓" : "×";
    subCore.textContent = e.coreGestionadoPorAdmin
      ? t("motor.sub_core_admin", {c, j, ch})
      : t("motor.sub_core_ext", {c, j, ch});
  } else if (e.coreGestionadoPorAdmin) {
    subCore.textContent = t("motor.sub_iniciando");
  } else {
    subCore.textContent = t("motor.sub_apagado");
  }
  if (btnCoreIni) btnCoreIni.disabled = e.coreCorriendo;
  if (btnCoreDet) btnCoreDet.disabled = !e.coreCorriendo;

  if (vozPill && vozPillText) {
    vozPill.classList.remove("pending", "error");
    vozPill.classList.toggle("warn", !e.vozCorriendo);
    vozPillText.textContent = e.vozCorriendo ? t("motor.encendida") : t("motor.apagada");
  }
  if (subVoz) {
    if (e.vozCorriendo) {
      subVoz.textContent = e.vozPid
        ? t("motor.sub_voz_pid", {pid: e.vozPid})
        : t("motor.sub_voz_activa");
    } else if (!e.coreCorriendo) {
      subVoz.textContent = t("motor.sub_voz_core_apagado");
    } else {
      subVoz.textContent = t("motor.sub_voz_apagada");
    }
  }
  if (btnVozIni) btnVozIni.disabled = e.vozCorriendo || !e.coreCorriendo;
  if (btnVozDet) btnVozDet.disabled = !e.vozCorriendo;

  pintarBotonMotor(e);

  const logPanel = document.getElementById("in-log-panel");
  if (logPanel && logPanel.classList.contains("open")) cargarLogVexi();
}

var chatIAAccionEnCurso = false;

async function actualizarChatIA() {
  const card = document.getElementById("in-chatia");
  if (!card) return;
  try {
    const raw = await obtenerEstado();
    const ci = raw.chatIA || { corriendo: false, dependeDelMotor: false, gestionadoPorAdmin: false };

    if (ci.dependeDelMotor) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    const pill = document.getElementById("in-chatia-pill");
    const pillText = document.getElementById("in-chatia-pill-text");
    const sub = document.getElementById("in-chatia-sub");
    const btn = document.getElementById("in-btn-chatia-toggle");

    if (pill && pillText) {
      pill.className = "status-pill" + (ci.corriendo ? "" : " warn");
      pillText.textContent = ci.corriendo ? t("motor.corriendo") : t("motor.apagado");
    }
    if (sub) {
      sub.textContent = ci.corriendo
        ? t("chat.sub_on")
        : t("chat.sub_off");
    }
    if (btn) {
      btn.disabled = chatIAAccionEnCurso;
      if (chatIAAccionEnCurso) {
        btn.innerHTML = `${icon("refresh")}${t("chat.btn_aplicando")}`;
      } else if (ci.corriendo) {
        btn.className = "btn btn-danger";
        btn.innerHTML = `${icon("stopCircle")}${t("chat.btn_apagar")}`;
      } else {
        btn.className = "btn btn-primary";
        btn.innerHTML = `${icon("power")}${t("chat.btn_encender")}`;
      }
    }
  } catch {
    card.hidden = true;
  }
}

function chatIACardHtml(compacta) {
  if (compacta) {
    return `
      <div class="dash-block" id="in-chatia" hidden>
        <div class="dash-block-body">
          <div class="dash-block-head head-flush">
            <h3>${t("chat.titulo")}</h3>
            <span class="status-pill" id="in-chatia-pill"><span class="d"></span><span id="in-chatia-pill-text">${t("status.verificando")}</span></span>
          </div>
          <p class="hint hint-flush" id="in-chatia-sub">${t("status.verificando")}</p>
          <button class="btn btn-primary" id="in-btn-chatia-toggle">${icon("power")}${t("chat.btn_encender")}</button>
        </div>
      </div>`;
  }
  return `
      <section class="dash-block" id="in-chatia" hidden>
        <header class="dash-block-head">
          <h3>${t("chat.titulo")}</h3>
          <span class="status-pill" id="in-chatia-pill"><span class="d"></span><span id="in-chatia-pill-text">${t("status.verificando")}</span></span>
        </header>
        <div class="dash-block-body">
          <p class="hint hint-flush" id="in-chatia-sub">${t("status.verificando")}</p>
          <p class="hint hint-flush hint-spaced">${t("chat.hint_completo")}</p>
          <button class="btn btn-primary" id="in-btn-chatia-toggle">${icon("power")}${t("chat.btn_encender")}</button>
        </div>
      </section>`;
}

async function alternarChatIA() {
  if (chatIAAccionEnCurso) return;
  let estabaCorriendo = false;
  try {
    estabaCorriendo = !!(await api("/estado")).chatIA?.corriendo;
  } catch {}
  chatIAAccionEnCurso = true;
  actualizarChatIA();
  try {
    if (estabaCorriendo) {
      await api("/chatia/detener", { method: "POST" });
      toast(t("chat.toast_apagado"));
    } else {
      const r = await api("/chatia/iniciar", { method: "POST" });
      toast(r.ya_corria ? t("chat.toast_ya_corria") : t("chat.toast_encendido"));
    }
  } catch (e) {
    toast(tError(e.message), true);
  } finally {
    chatIAAccionEnCurso = false;
    actualizarChatIA();
    if (seccionActual === "chat") recargarListaChats();
  }
}

// El registro de voz se guarda con códigos de color para la terminal. En el
// panel no pintan nada: sin quitarlos se leen como «[93m[1m…» y tapan lo
// importante (lo que el usuario dijo y lo que contestó Vexi).
function quitarAnsi(texto) {
  return String(texto || "").replace(/\x1b\[[0-9;]*m/g, "");
}

async function cargarLogVexi() {
  const pre = document.getElementById("in-log-contenido");
  if (!pre) return;
  try {
    const r = await api("/sistema/log");
    const nuevo = quitarAnsi(r.contenido) || t("log.registro_vacio");
    if (pre.textContent !== nuevo) {
      pre.textContent = nuevo;
      pre.scrollTop = pre.scrollHeight;
    }
  } catch (e) {
    pre.textContent = t("log.no_cargar", { err: e.message });
  }
}
// ==================================================================
// CHAT CON IA — Ventana flotante (con i18n + pywebview)
//
// Diferencias vs. el panel:
// - Descargas usan pywebview (diálogo nativo de Windows).
// - No existe "desplegar a ventana flotante" (ya estamos en ella).
// - Exportar = descargar vía pywebview.
// - Todos los textos usan t() / tError() del i18n.
// ==================================================================
var chatActualId = null;
var chatProveedoresCache = [];
var chatEnviando = false;
var chatsCache = [];
var chatArchivosPendientes = [];
var LIMITE_ADJUNTO_MB = 6;
var chatStreamAbort = null;

// --- Agentes dentro de Chat con IA ---
var chatEspaciosCache = [];
var chatEspacioActual = null;      // { id, nombre, ruta_absoluta }
var chatModoAgente = "preguntar";  // solo_lectura | preguntar | auto
var chatUltimoPlan = [];           // último plan recibido por SSE
var chatTareaActualId = null;
var chatAgentePasos = [];

var intervaloChatEspera = null;
var chatServicioCaido = false;

// --- Búsqueda (Bloque A) ---
var chatBusquedaTexto = "";
var chatBusquedaTimeout = null;
var chatFindQuery = "";
var chatFindMatches = [];
var chatFindIndex = -1;

// Preferencia de sidebar colapsado
var chatSidebarColapsado = (() => {
  try { return localStorage.getItem("vexi-chat-sidebar-colapsado") === "1"; }
  catch { return false; }
})();
// Asegurar que el idioma actual se mantenga al dibujar el chat
if (typeof currentLang === "undefined") {
  window.currentLang = localStorage.getItem("vexi-lang") || "es";
}
// --- Pausa/Continuar ---
var chatPausaPendiente = false;

// ==================================================================
// ACCESIBILIDAD DE LA VENTANA FLOTANTE
// ------------------------------------------------------------------
// Todos los diálogos usan <dialog> modal. El navegador aporta top layer,
// inertie, foco contenido, Escape y retorno de foco; el fallback sólo
// añade light dismiss donde closedby todavía no está soportado.
// ==================================================================
const _chatClickHandlers = new WeakMap();

function asignarClickChat(elemento, handler) {
  if (!elemento || typeof handler !== "function") return;
  const anterior = _chatClickHandlers.get(elemento);
  if (anterior) elemento.removeEventListener("click", anterior);
  _chatClickHandlers.set(elemento, handler);
  elemento.addEventListener("click", handler);
}

function nombreConversacionAccesible(titulo) {
  return String(titulo ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
}

function esChatActual(id) {
  return id != null && chatActualId != null && Number(id) === Number(chatActualId);
}

/** Traduce errores conocidos del backend y conserva el mensaje original. */
function mensajeErrorChat(error) {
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

function localeChatActual() {
  return currentLang === "en" ? "en" : "es";
}

function formatearFechaChat(valor) {
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(localeChatActual(), {
      dateStyle: "short",
      timeStyle: "short",
    }).format(fecha);
  } catch {
    return fecha.toLocaleString(localeChatActual());
  }
}

function activarCierreExteriorDialogo(dialog) {
  if (!dialog || dialog.dataset.cierreExterior === "1") return;
  // El fallback sólo existe para navegadores sin soporte nativo de closedby.
  // Si el diálogo declara otro modo, clicking fuera no debe descartarlo.
  if ((dialog.getAttribute("closedby") || "any") !== "any") return;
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
    if (presionadoFuera && fuera(evento, dialog.getBoundingClientRect())) {
      dialog.close("dismiss");
    }
    presionadoFuera = false;
  });
}

function configurarDialogoChat(dialog, { labelledBy = "", describedBy = "", closedBy = "any" } = {}) {
  if (!dialog) return;
  dialog.setAttribute("closedby", closedBy);
  if (labelledBy) dialog.setAttribute("aria-labelledby", labelledBy);
  else dialog.removeAttribute("aria-labelledby");
  if (describedBy) dialog.setAttribute("aria-describedby", describedBy);
  else dialog.removeAttribute("aria-describedby");
  if (closedBy === "none") {
    // Fallback para motores que todavía no implementan closedby: Escape no
    // descarta el texto escrito. El botón Cancelar sigue siendo la salida.
    dialog.addEventListener("cancel", (evento) => evento.preventDefault());
  }
  activarCierreExteriorDialogo(dialog);
}

function mostrarDialogoChat(dialog) {
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
}

function cerrarDialogoChat(dialog, valor = "dismiss") {
  if (dialog?.open) dialog.close(valor);
}

var chatConfirmDialog = null;
var chatConfirmState = null;

function _textoConfirmacionChat(op, campo, valorDefecto) {
  const clave = op[`${campo}Clave`];
  if (clave) return String(t(clave, op[`${campo}Params`] || {}));
  return String(op[campo] ?? valorDefecto ?? "");
}

function obtenerDialogoConfirmacionChat() {
  if (chatConfirmDialog?.isConnected) return chatConfirmDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "chat-confirm-dialog";
  dialog.className = "ui-confirm";
  configurarDialogoChat(dialog, { labelledBy: "chat-confirm-title" });
  dialog.innerHTML = `
    <div class="ui-confirm-card">
      <div class="ui-confirm-head">
        <span class="ui-confirm-icon" aria-hidden="true"></span>
        <div class="ui-confirm-copy">
          <h2 class="ui-confirm-title" id="chat-confirm-title"></h2>
          <p class="ui-confirm-message" id="chat-confirm-message" hidden></p>
          <p class="ui-confirm-detail" id="chat-confirm-detail" hidden></p>
        </div>
      </div>
      <div class="ui-confirm-actions">
        <button type="button" class="btn btn-ghost" data-chat-confirm-cancel></button>
        <button type="button" class="btn btn-primary" data-chat-confirm-accept></button>
      </div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelector("[data-chat-confirm-cancel]")?.addEventListener("click", () => {
    if (dialog.open) dialog.close("dismiss");
  });
  dialog.querySelector("[data-chat-confirm-accept]")?.addEventListener("click", () => {
    if (dialog.open) dialog.close("confirm");
  });
  dialog.addEventListener("close", () => {
    const state = chatConfirmState;
    chatConfirmState = null;
    const aceptado = dialog.returnValue === "confirm";
    dialog.returnValue = "";
    state?.resolver(aceptado);
  });
  chatConfirmDialog = dialog;
  return dialog;
}

function _actualizarDialogoConfirmacionChat(op) {
  const dialog = chatConfirmDialog;
  if (!dialog || !op) return;

  const peligro = op.peligro === true || op.tono === "danger";
  const titulo = _textoConfirmacionChat(
    op,
    "titulo",
    t(peligro ? "confirm.titulo_peligro" : "confirm.titulo")
  );
  const mensaje = _textoConfirmacionChat(op, "mensaje", "");
  const detalle = _textoConfirmacionChat(op, "detalle", "");
  const textoAceptar = _textoConfirmacionChat(op, "confirmar", t("confirm.aceptar"));
  const textoCancelar = _textoConfirmacionChat(op, "cancelar", t("confirm.cancelar"));
  const nombreIcono = String(op.icono || (peligro ? "trash" : "copy"));

  dialog.classList.toggle("is-danger", peligro);
  const iconWrap = dialog.querySelector(".ui-confirm-icon");
  if (iconWrap) iconWrap.innerHTML = icon(nombreIcono);
  const title = dialog.querySelector("#chat-confirm-title");
  if (title) title.textContent = titulo;
  const message = dialog.querySelector("#chat-confirm-message");
  if (message) {
    message.textContent = mensaje;
    message.hidden = !mensaje;
  }
  const detail = dialog.querySelector("#chat-confirm-detail");
  if (detail) {
    detail.textContent = detalle;
    detail.hidden = !detalle;
  }
  const accept = dialog.querySelector("[data-chat-confirm-accept]");
  const cancel = dialog.querySelector("[data-chat-confirm-cancel]");
  if (accept) {
    accept.textContent = textoAceptar;
    accept.classList.toggle("btn-danger", peligro);
    accept.classList.toggle("btn-primary", !peligro);
  }
  if (cancel) cancel.textContent = textoCancelar;
  if (cancel) cancel.toggleAttribute("autofocus", peligro);
  if (accept) accept.toggleAttribute("autofocus", !peligro);

  const descritos = [];
  if (mensaje) descritos.push("chat-confirm-message");
  if (detalle) descritos.push("chat-confirm-detail");
  if (descritos.length) dialog.setAttribute("aria-describedby", descritos.join(" "));
  else dialog.removeAttribute("aria-describedby");
}

function confirmarAccionChat(opciones = {}) {
  if (!document.body || chatConfirmState) return Promise.resolve(false);
  const op = typeof opciones === "string" ? { mensaje: opciones } : (opciones || {});
  const dialog = obtenerDialogoConfirmacionChat();

  return new Promise((resolver) => {
    chatConfirmState = { resolver, op };
    _actualizarDialogoConfirmacionChat(op);
    dialog.returnValue = "";
    try {
      dialog.showModal();
    } catch {
      chatConfirmState = null;
      resolver(false);
    }
  });
}

var chatTextPromptDialog = null;
var chatTextPromptState = null;

function _textoPromptChat(op, campo, valorDefecto) {
  const clave = op[`${campo}Clave`];
  if (clave) return String(t(clave, op[`${campo}Params`] || {}));
  return String(op[campo] ?? valorDefecto ?? "");
}

function obtenerDialogoTextoPromptChat() {
  if (chatTextPromptDialog?.isConnected) return chatTextPromptDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "chat-text-prompt-dialog";
  dialog.className = "ui-prompt";
  configurarDialogoChat(dialog, {
    labelledBy: "chat-text-prompt-title",
    closedBy: "none",
  });
  dialog.innerHTML = `
    <form method="dialog" class="ui-prompt-card">
      <div class="ui-prompt-copy">
        <h2 class="ui-prompt-title" id="chat-text-prompt-title"></h2>
        <p class="ui-prompt-description" id="chat-text-prompt-description" hidden></p>
      </div>
      <div class="ui-prompt-field">
        <label class="ui-prompt-label" for="chat-text-prompt-input"></label>
        <input class="input" id="chat-text-prompt-input" name="valor" type="text"
          autocomplete="off" inputmode="text" autofocus />
      </div>
      <div class="ui-prompt-actions">
        <button type="button" class="btn btn-ghost" data-chat-text-prompt-cancel></button>
        <button type="submit" class="btn btn-primary" value="confirm" data-chat-text-prompt-accept></button>
      </div>
    </form>`;

  document.body.appendChild(dialog);
  dialog.querySelector("[data-chat-text-prompt-cancel]")?.addEventListener("click", () => {
    if (dialog.open) dialog.close("cancel");
  });
  dialog.addEventListener("close", () => {
    const state = chatTextPromptState;
    chatTextPromptState = null;
    const input = dialog.querySelector("#chat-text-prompt-input");
    const confirmado = dialog.returnValue === "confirm";
    const valor = confirmado ? (input?.value ?? "") : null;
    dialog.returnValue = "";
    state?.resolver(valor);
  });
  chatTextPromptDialog = dialog;
  return dialog;
}

function _actualizarDialogoTextoPromptChat(op) {
  const dialog = chatTextPromptDialog;
  if (!dialog || !op) return;

  const titulo = _textoPromptChat(op, "titulo", t("chat.prompt_nombre"));
  const etiqueta = _textoPromptChat(op, "etiqueta", titulo);
  const descripcion = _textoPromptChat(op, "descripcion", "");
  const placeholder = _textoPromptChat(op, "placeholder", t("chat.prompt_nombre"));
  const title = dialog.querySelector("#chat-text-prompt-title");
  const description = dialog.querySelector("#chat-text-prompt-description");
  const label = dialog.querySelector(".ui-prompt-label");
  const input = dialog.querySelector("#chat-text-prompt-input");
  const cancel = dialog.querySelector("[data-chat-text-prompt-cancel]");
  const accept = dialog.querySelector("[data-chat-text-prompt-accept]");

  if (title) title.textContent = titulo;
  if (description) {
    description.textContent = descripcion;
    description.hidden = !descripcion;
  }
  if (label) label.textContent = etiqueta;
  if (input) {
    input.placeholder = placeholder;
    input.setAttribute("aria-label", etiqueta);
    input.required = op.required === true;
    input.autocomplete = String(op.autocomplete || "off");
    input.inputMode = String(op.inputmode || "text");
  }
  if (cancel) cancel.textContent = _textoPromptChat(op, "cancelar", t("confirm.cancelar"));
  if (accept) accept.textContent = _textoPromptChat(op, "confirmar", t("confirm.aceptar"));

  if (descripcion) dialog.setAttribute("aria-describedby", "chat-text-prompt-description");
  else dialog.removeAttribute("aria-describedby");
}

function pedirTextoChat(opciones = {}) {
  if (!document.body || chatTextPromptState) return Promise.resolve(null);
  const op = { ...(opciones || {}) };
  const dialog = obtenerDialogoTextoPromptChat();

  return new Promise((resolver) => {
    chatTextPromptState = { resolver, op };
    _actualizarDialogoTextoPromptChat(op);
    const input = dialog.querySelector("#chat-text-prompt-input");
    if (input) input.value = String(op.valor ?? "");
    dialog.returnValue = "";
    try {
      dialog.showModal();
    } catch {
      chatTextPromptState = null;
      resolver(null);
    }
  });
}

async function actualizarDialogosChat() {
  document.documentElement.lang = currentLang || "es";

  if (chatConfirmState) _actualizarDialogoConfirmacionChat(chatConfirmState.op);
  if (chatTextPromptState) _actualizarDialogoTextoPromptChat(chatTextPromptState.op);

  const preview = chatPreviewDialog;
  if (preview?.open) {
    const title = preview.querySelector("#preview-title-text");
    const refresh = preview.querySelector("#preview-refresh");
    const close = preview.querySelector("#preview-close");
    const frame = preview.querySelector("#preview-iframe");
    if (title) title.textContent = t("chat.code_preview");
    if (refresh) refresh.setAttribute("aria-label", t("chat.preview_reload"));
    if (close) close.setAttribute("aria-label", t("chat.preview_close"));
    if (frame) {
      frame.setAttribute("aria-label", t("chat.code_preview"));
      if (preview._chatPreviewCodigo != null) {
        frame.srcdoc = construirDocumentoPreview(
          preview._chatPreviewCodigo,
          preview._chatPreviewLenguaje
        );
      }
    }
  }

  const prompt = chatPromptDialog;
  if (prompt?.open) {
    const title = prompt.querySelector("#chat-prompt-title");
    const description = prompt.querySelector("#chat-prompt-description");
    const textarea = prompt.querySelector("#prompt-chat-textarea");
    const label = prompt.querySelector('label[for="prompt-chat-textarea"]');
    const closeButtons = prompt.querySelectorAll('[data-chat-prompt-action="close"]');
    const clear = prompt.querySelector('[data-chat-prompt-action="clear"]');
    const save = prompt.querySelector('[data-chat-prompt-action="save"]');
    if (title) title.textContent = t("chat.prompt_modal_title");
    if (description) description.textContent = t("chat.prompt_modal_sub");
    if (textarea) textarea.placeholder = t("chat.prompt_placeholder");
    if (label) label.textContent = t("chat.prompt_modal_title");
    closeButtons.forEach((button) => {
      if (button.classList.contains("btn-icon")) button.setAttribute("aria-label", t("ui.cerrar"));
      else button.textContent = t("chat.prompt_cancel");
    });
    if (clear) clear.innerHTML = `${icon("trash")}${esc(t("chat.prompt_clear"))}`;
    if (save) save.innerHTML = `${icon("plus")}${esc(t("chat.prompt_save"))}`;
  }

  const settings = chatSettingsDialog;
  if (settings?.open) {
    const title = settings.querySelector("#chat-settings-title");
    const close = settings.querySelector("[data-chat-settings-action='close']");
    if (title) title.textContent = t("chat.settings_title");
    if (close) close.setAttribute("aria-label", t("ui.cerrar"));
    renderAjustesChat();
  }

  if (chatDocumentsDialog?.open && chatDocumentsChatId) {
    await verDocumentosChat(chatDocumentsChatId);
  }

  const agent = chatAgentDialog;
  const context = chatAgentDialogContext;
  if (agent?.open && context) {
    const title = agent.querySelector("#chat-agent-dialog-title");
    if (context.type === "workspace") {
      if (title) title.textContent = t("chat.agente.espacio_titulo");
      if (context.chatId) await abrirSelectorEspacioChat(context.chatId);
    } else if (context.type === "team") {
      if (title) title.textContent = t("chat.agente.equipo_titulo");
      if (context.chatId) await verEquipoChat(context.chatId);
    } else if (context.type === "files") {
      if (title) title.textContent = t("chat.agente.archivos");
      await verArbolEspacioChat();
    }
  }
}

// ==================================================================
// BLOQUES DE CÓDIGO — mapa de lenguajes
// ==================================================================
const EXT_POR_LENGUAJE = {
  javascript: "js", js: "js", jsx: "jsx", tsx: "tsx",
  typescript: "ts", ts: "ts",
  python: "py", py: "py", python3: "py",
  html: "html", htm: "html",
  xml: "xml", css: "css", scss: "scss", sass: "sass", less: "less",
  json: "json", jsonc: "jsonc", json5: "json5",
  yaml: "yml", yml: "yml", toml: "toml",
  ini: "ini", conf: "conf", env: "env",
  php: "php", ruby: "rb", rb: "rb", go: "go", golang: "go",
  rust: "rs", rs: "rs", java: "java", kotlin: "kt", kt: "kt",
  swift: "swift", c: "c", h: "h",
  cpp: "cpp", "c++": "cpp", cxx: "cpp",
  csharp: "cs", "c#": "cs", cs: "cs",
  bash: "sh", sh: "sh", shell: "sh", zsh: "sh", fish: "fish",
  powershell: "ps1", ps1: "ps1", ps: "ps1",
  sql: "sql", mysql: "sql", postgres: "sql", postgresql: "sql", sqlite: "sql",
  markdown: "md", md: "md",
  text: "txt", txt: "txt", plaintext: "txt", plain: "txt",
  diff: "diff", patch: "patch", lua: "lua", perl: "pl", pl: "pl",
  r: "r", scala: "scala", clojure: "clj", clj: "clj",
  elixir: "ex", ex: "ex", erlang: "erl", erl: "erl",
  haskell: "hs", hs: "hs", ocaml: "ml", ml: "ml",
  matlab: "m", "objective-c": "m", objc: "m",
  vue: "vue", svelte: "svelte", astro: "astro",
  graphql: "graphql", gql: "graphql", vim: "vim",
  dart: "dart", zig: "zig", nim: "nim", svg: "svg",
};

const NOMBRE_FIJO_POR_LENGUAJE = {
  dockerfile: "Dockerfile", docker: "Dockerfile",
  makefile: "Makefile", make: "Makefile",
  cmake: "CMakeLists.txt",
};

const EXT_A_LENGUAJE = (() => {
  const map = {};
  for (const [lang, ext] of Object.entries(EXT_POR_LENGUAJE)) {
    if (!map[ext]) map[ext] = lang;
  }
  return map;
})();

const LENGUAJES_CON_PREVIEW = new Set([
  "html", "htm", "svg", "xml",
  "css", "scss", "sass", "less",
  "javascript", "js", "typescript", "ts",
]);

function normalizarLenguaje(langRaw, codigo) {
  const lang = (langRaw || "").trim();
  const m = lang.match(/^archivo:(.+)$/i);
  if (m) {
    const nombre = m[1].trim();
    const ext = (nombre.split(".").pop() || "").toLowerCase();
    const langReal = EXT_A_LENGUAJE[ext] || "";
    return { nombreSugerido: nombre, lenguajeReal: langReal };
  }
  if (lang) return { nombreSugerido: null, lenguajeReal: lang };
  return { nombreSugerido: null, lenguajeReal: detectarLenguajePorContenido(codigo) };
}

function detectarLenguajePorContenido(codigo) {
  const t = (codigo || "").trim();
  if (!t) return "";
  if (/^<!doctype\s+html/i.test(t)) return "html";
  if (/^<html[\s>]/i.test(t)) return "html";
  if (/^<svg[\s>]/i.test(t)) return "svg";
  if (/^<\?xml[\s>]/i.test(t)) return "xml";
  if (/^<[a-z][a-z0-9]*[\s>]/i.test(t) && /<\/[a-z][a-z0-9]*>/i.test(t)) return "html";
  if (/^[.#a-z@][^{}]*\{[^{}]*:[^{}]*;/im.test(t) && !/<\w+/.test(t.slice(0, 100))) return "css";
  if (/^(const|let|var|function|async|class|import|export)\s/m.test(t)) return "javascript";
  if (/=>\s*\{/.test(t) || /console\.(log|error|warn)/.test(t)) return "javascript";
  return "";
}

function detectarNombreDesdePrimeraLinea(codigo) {
  const primera = (codigo.split("\n")[0] || "").trim();
  if (!primera) return null;
  const m = primera.match(
    /^(?:\/\/+|#+|<!--|\/\*+|--+|;+|%+)\s*([A-Za-z0-9_\-\.]+\.[A-Za-z0-9]{1,8})\s*(?:-->|\*\/)?\s*$/
  );
  return m ? m[1] : null;
}

function generarNombreArchivo(codigo, lenguaje, identificador, nombreSugerido) {
  if (nombreSugerido) return nombreSugerido;
  const desdePrimera = detectarNombreDesdePrimeraLinea(codigo);
  if (desdePrimera) return desdePrimera;
  const langLower = (lenguaje || "").toLowerCase();
  if (NOMBRE_FIJO_POR_LENGUAJE[langLower]) return NOMBRE_FIJO_POR_LENGUAJE[langLower];
  const ext = EXT_POR_LENGUAJE[langLower] || "txt";
  return `snippet-${identificador}.${ext}`;
}

function idCortoAleatorio() {
  return Math.random().toString(36).slice(2, 7);
}

// ==================================================================
// DESCARGAR BLOQUE DE CÓDIGO
// ==================================================================
async function descargarBloqueCodigo(codeEl, lenguaje, nombreSugerido) {
  const codigo = codeEl.innerText || codeEl.textContent || "";
  const nombreFinal = generarNombreArchivo(codigo, lenguaje, idCortoAleatorio(), nombreSugerido);
  const blob = new Blob([codigo], { type: "text/plain;charset=utf-8" });

  // 1) pywebview (ventana flotante)
  if (window.pywebview && window.pywebview.api && window.pywebview.api.guardar_blob_base64) {
    try {
      const b64 = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(",", 2)[1] || "");
        fr.onerror = rej;
        fr.readAsDataURL(blob);
      });
      const r = await window.pywebview.api.guardar_blob_base64(b64, nombreFinal);
      if (r && r.ok) toast(t("chat.download_saved", { ruta: r.ruta }));
      else if (r && r.cancelado) toast(t("chat.download_cancelled"));
      else toast(t("chat.download_error", { err: mensajeErrorChat(r && r.error) }), true);
    } catch (e) {
      toast(t("chat.download_error", { err: mensajeErrorChat(e) }), true);
    }
    return;
  }

  // 2) showSaveFilePicker (navegador moderno)
  if (typeof window.showSaveFilePicker === "function") {
    try {
      const ext = nombreFinal.split(".").pop() || "txt";
      const handle = await window.showSaveFilePicker({
        suggestedName: nombreFinal,
        types: [{ description: t("chat.code_download"), accept: { "text/plain": [`.${ext}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      toast(t("chat.code_saved", { nombre: handle.name }));
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }

  // 3) Fallback
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreFinal;
  a.className = "chat-download-fallback";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(t("chat.code_downloaded", { nombre: nombreFinal }));
}

// ==================================================================
// DESCARGAR ARCHIVO DEL CHAT CON DIÁLOGO
// ==================================================================
async function descargarArchivoConDialogo(url, nombreSugerido) {
  // 0) pywebview
  if (window.pywebview && window.pywebview.api && window.pywebview.api.descargar_archivo) {
    try {
      toast(t("chat.download_opening"));
      const r = await window.pywebview.api.descargar_archivo(url, nombreSugerido || "");
      if (r && r.ok) toast(t("chat.download_saved", { ruta: r.ruta }));
      else if (r && r.cancelado) toast(t("chat.download_cancelled"));
      else toast(t("chat.download_error", { err: mensajeErrorChat(r && r.error) }), true);
    } catch (e) {
      toast(t("chat.download_error", { err: mensajeErrorChat(e) }), true);
    }
    return;
  }

  // 1) Tauri
  if (window.__TAURI__) {
    try {
      const ruta = await window.__TAURI__.core.invoke("guardar_exportado", { url, nombreSugerido });
      if (ruta) toast(t("chat.file_saved", { ruta }));
      return;
    } catch (e) {
      toast(t("chat.file_save_error", { err: mensajeErrorChat(e) }), true);
      return;
    }
  }

  // 2) showSaveFilePicker
  if (typeof window.showSaveFilePicker === "function") {
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const blob = await resp.blob();
      const ext = (nombreSugerido.split(".").pop() || "bin").toLowerCase();
      const handle = await window.showSaveFilePicker({
        suggestedName: nombreSugerido,
        types: [{ description: t("chat.code_download"), accept: { [blob.type || "application/octet-stream"]: [`.${ext}`] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      toast(t("chat.file_saved", { ruta: handle.name }));
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
    }
  }

  // 3) Fallback
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreSugerido;
  a.className = "chat-download-fallback";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-descarga-url]");
  if (!btn) return;
  const url = btn.getAttribute("data-descarga-url");
  const nombre = btn.getAttribute("data-descarga-nombre") || t("chat.attach_file");
  descargarArchivoConDialogo(url, nombre);
});

function esLenguajePrevisualizable(lang) {
  return LENGUAJES_CON_PREVIEW.has((lang || "").toLowerCase());
}

function construirDocumentoPreview(codigo, lenguaje) {
  const lang = (lenguaje || "").toLowerCase();

  if (lang === "html" || lang === "htm" || lang === "svg" || lang === "xml") {
    return codigo;
  }

  if (lang === "css" || lang === "scss" || lang === "sass" || lang === "less") {
    return `<!doctype html>
<html lang="${esc(currentLang || "es")}"><head><meta charset="utf-8"><style>${codigo}</style></head>
<body>
  <h1>${esc(t("chat.preview.h1"))}</h1>
  <h2>${esc(t("chat.preview.h2"))}</h2>
  <p>${t("chat.preview.texto")}</p>
  <button>${esc(t("chat.preview.btn"))}</button>
  <ul><li>${esc(t("chat.preview.li1"))}</li><li>${esc(t("chat.preview.li2"))}</li></ul>
  <div class="card">${esc(t("chat.preview.card"))}</div>
</body></html>`;
  }

  if (lang === "javascript" || lang === "js" || lang === "typescript" || lang === "ts") {
    return `<!doctype html>
<html lang="${esc(currentLang || "es")}"><head><meta charset="utf-8">
<style>
  body { font-family: ui-monospace, Menlo, monospace; padding: 12px;
         background: #111; color: #eee; margin: 0; }
  #__out { white-space: pre-wrap; word-break: break-word;
           font-size: 12.5px; line-height: 1.5; margin: 0; }
  #__out .t-log   { color: #cbd5e1; }
  #__out .t-info  { color: #93c5fd; }
  #__out .t-warn  { color: #fbbf24; }
  #__out .t-error { color: #f87171; }
</style></head>
<body>
<pre id="__out"></pre>
<script>
  (function(){
    var out = document.getElementById("__out");
    function esc(s){ return String(s).replace(/[&<>]/g, function(c){
      return c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"; }); }
    function fmt(a){
      try {
        if (typeof a === "object" && a !== null) return JSON.stringify(a, null, 2);
        return String(a);
      } catch(e){ return String(a); }
    }
    function line(tag, cls, args){
      out.innerHTML += '<span class="' + cls + '">[' + tag + ']</span> ' + esc(args.map(fmt).join(" ")) + "\\n";
    }
    console.log   = function(){ line("log",   "t-log",   [].slice.call(arguments)); };
    console.info  = function(){ line("info",  "t-info",  [].slice.call(arguments)); };
    console.warn  = function(){ line("warn",  "t-warn",  [].slice.call(arguments)); };
    console.error = function(){ line("error", "t-error", [].slice.call(arguments)); };
    window.onerror = function(m){
      out.innerHTML += '<span class="t-error">[error]</span> ' + esc(m) + "\\n";
      return true;
    };
    try {
${codigo}
    } catch(e) {
      out.innerHTML += '<span class="t-error">[error]</span> ' + esc(e.message) + "\\n";
    }
  })();
<\/script>
</body></html>`;
  }

  return codigo;
}

var chatPreviewDialog = null;

function obtenerDialogoPreviewCodigo() {
  if (chatPreviewDialog?.isConnected) return chatPreviewDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "modal-preview-overlay";
  dialog.className = "ui-dialog ui-dialog-preview";
  configurarDialogoChat(dialog, { labelledBy: "preview-title" });
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <h2 class="preview-title" id="preview-title">
          <span class="preview-title-icon" aria-hidden="true">${icon("monitor")}</span>
          <span class="preview-title-copy">
            <span id="preview-title-text">${esc(t("chat.code_preview"))}</span>
            <span class="preview-lang" id="preview-language"></span>
          </span>
        </h2>
        <div class="preview-actions">
          <button type="button" class="btn-icon" id="preview-refresh" aria-label="${esc(t("chat.preview_reload"))}">${icon("refresh")}</button>
          <button type="button" class="btn-icon" id="preview-close" aria-label="${esc(t("chat.preview_close"))}" autofocus>${icon("close")}</button>
        </div>
      </div>
      <div class="ui-dialog-body preview-body">
        <iframe id="preview-iframe" aria-label="${esc(t("chat.code_preview"))}" sandbox="allow-scripts"></iframe>
      </div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelector("#preview-close")?.addEventListener("click", cerrarPreviewCodigo);
  dialog.querySelector("#preview-refresh")?.addEventListener("click", () => {
    const frame = dialog.querySelector("#preview-iframe");
    if (frame && dialog._chatPreviewCodigo != null) {
      frame.srcdoc = construirDocumentoPreview(dialog._chatPreviewCodigo, dialog._chatPreviewLenguaje);
    }
  });
  dialog.addEventListener("close", () => {
    dialog.returnValue = "";
  });
  chatPreviewDialog = dialog;
  return dialog;
}

function abrirPreviewCodigo(codigo, lenguaje) {
  const { lenguajeReal, nombreSugerido } = normalizarLenguaje(lenguaje, codigo);
  const langEfectivo = lenguajeReal || lenguaje;
  const doc = construirDocumentoPreview(codigo, langEfectivo);
  const langLabel = nombreSugerido || langEfectivo || t("chat.preview_code");
  const dialog = obtenerDialogoPreviewCodigo();
  const iframe = dialog.querySelector("#preview-iframe");
  const language = dialog.querySelector("#preview-language");
  dialog._chatPreviewCodigo = codigo;
  dialog._chatPreviewLenguaje = langEfectivo;
  if (language) language.textContent = langLabel;
  if (iframe) iframe.srcdoc = doc;

  mostrarDialogoChat(dialog);
}

function cerrarPreviewCodigo() {
  cerrarDialogoChat(chatPreviewDialog, "dismiss");
}

function iniciarEsperaChat() {
  chatServicioCaido = true;
  if (intervaloChatEspera) return;
  intervaloChatEspera = setInterval(() => {
    if (seccionActual === "chat") recargarListaChats();
  }, 3000);
}

function detenerEsperaChat() {
  if (intervaloChatEspera) {
    clearInterval(intervaloChatEspera);
    intervaloChatEspera = null;
  }
}

// ==================================================================
// VISTA PRINCIPAL DEL CHAT
// ==================================================================
async function vistaChat() {
  setView(
    t("chat.titulo"),
    t("chat.lede"),
    `
      ${chatIACardHtml(true)}
      <div class="chat-shell${chatSidebarColapsado ? " sidebar-colapsado" : ""}">
        <div class="chat-sidebar" id="chat-sidebar">
          <button class="btn btn-primary chat-new-button" id="chat-btn-nuevo" type="button">${icon("plus")}${esc(t("chat.nuevo"))}</button>
          <div class="chat-search-wrap">
            <span class="chat-search-icon" aria-hidden="true">${icon("search")}</span>
            <input type="search" class="input chat-search-input" id="chat-search-input"
                   placeholder="${esc(t("chat.buscar_global"))}" aria-label="${esc(t("chat.buscar_global"))}" autocomplete="off" />
            <button class="btn-icon chat-search-clear" id="chat-search-clear"
                    aria-label="${esc(t("chat.search_clear"))}" hidden>${icon("close")}</button>
          </div>
          <div class="chat-list" id="chat-list"></div>
        </div>
        <div class="chat-main panel-card" id="chat-main">
          <div class="empty-state">${icon("message")}<div>${esc(t("chat.elegi_chat"))}</div></div>
        </div>
      </div>
    `,
    `<button class="btn-icon outline" id="chat-btn-ajustes" aria-label="${esc(t("chat.settings_tooltip"))}">${icon("gear")}</button>`
  );

  document.getElementById("chat-btn-nuevo")?.addEventListener("click", crearChat);
  document.getElementById("chat-btn-ajustes")?.addEventListener("click", abrirAjustesChat);
  conectarBusquedaChats();
  configurarDragAndDropChat();

  document.getElementById("in-btn-chatia-toggle")?.addEventListener("click", alternarChatIA);
  actualizarChatIA();
  if (intervaloChatIA) clearInterval(intervaloChatIA);
  intervaloChatIA = setInterval(() => { if (seccionActual === "chat") actualizarChatIA(); }, 4000);

  try {
    chatProveedoresCache = (await api("/proveedores")).filter((p) => p.activo);
  } catch {
    chatProveedoresCache = [];
  }
  // Las capacidades vienen en el propio registro del proveedor (BD), igual
  // que en el panel. No existe /api/chat/capacidades: ese sondeo se eliminó.

  await recargarListaChats();
  await actualizarDialogosChat();
}

function renderChatVacio() {
  const main = document.getElementById("chat-main");
  if (main) main.innerHTML = `<div class="empty-state">${icon("message")}<div>${esc(t("chat.elegi_chat"))}</div></div>`;
}

async function recargarListaChats() {
  const lista = document.getElementById("chat-list");
  if (!lista) return;

  const q = (chatBusquedaTexto || "").trim();

  if (q) {
    let resultados = [];
    try {
      resultados = await api(`/chat/chats/buscar?q=${encodeURIComponent(q)}`);
    } catch (e) {
      lista.innerHTML = `<div class="hint chat-empty-inline">${esc(t("chat.search_failed", { err: mensajeErrorChat(e) }))}</div>`;
      return;
    }
    if (!resultados.length) {
      lista.innerHTML = `<div class="hint chat-empty-inline">${esc(t("chat.no_results", { q }))}</div>`;
      return;
    }
    lista.innerHTML = resultados.map((c) => renderItemBusqueda(c, q)).join("");
    lista.querySelectorAll("[data-chat-open]").forEach((el) => {
      el.addEventListener("click", () =>
        abrirChat(Number(el.getAttribute("data-chat-open")))
      );
    });
    return;
  }

  let chats = [];
  try {
    chats = await api("/chat/chats");
  } catch (e) {
    lista.innerHTML = `<div class="hint chat-empty-inline">${icon("refresh", 'class="spin-hint"')}${esc(t("chat.waiting_service"))}</div>`;
    iniciarEsperaChat();
    return;
  }
  if (chatServicioCaido) {
    chatServicioCaido = false;
    toast(t("chat.service_up"));
  }
  detenerEsperaChat();
  chatsCache = chats;

  lista.innerHTML = chats.length
    ? chats.map((c) => {
        const tituloAccesible = nombreConversacionAccesible(c.titulo);
        const accionFijar = c.fijado_en ? t("chat.unpin_tooltip") : t("chat.pin_tooltip");
        const actual = esChatActual(c.id);
        return `
          <div class="chat-list-item ${actual ? "active" : ""} ${c.fijado_en ? "fijado" : ""}" data-chat-id="${esc(c.id)}">
            <button type="button" class="chat-list-item-open" data-chat-open="${esc(c.id)}"${actual ? ' aria-current="page"' : ""}>
              <span class="chat-list-item-title">${esc(c.titulo)}</span>
              <span class="chat-list-item-fecha">${esc(formatearFechaChat(c.actualizado_en))}</span>
            </button>
            <button type="button" class="btn-icon chat-pin-btn ${c.fijado_en ? "on" : ""}"
                    aria-label="${esc(`${accionFijar}: ${tituloAccesible}`)}"
                    aria-pressed="${c.fijado_en ? "true" : "false"}"
                    data-chat-pin="${esc(c.id)}" data-chat-pinned="${c.fijado_en ? "true" : "false"}">${icon("bookmark")}</button>
            <button type="button" class="btn-icon"
                    aria-label="${esc(`${t("chat.delete_tooltip")}: ${tituloAccesible}`)}"
                    data-chat-delete="${esc(c.id)}">${icon("trash")}</button>
          </div>
        `;
      }).join("")
    : `<div class="hint chat-empty-inline">${esc(t("chat.no_chats"))}</div>`;

  lista.querySelectorAll("[data-chat-open]").forEach((el) => {
    el.addEventListener("click", () => abrirChat(Number(el.getAttribute("data-chat-open"))));
  });
  lista.querySelectorAll("[data-chat-pin]").forEach((el) => {
    el.addEventListener("click", (evento) => {
      evento.stopPropagation();
      toggleFijarChat(
        Number(el.getAttribute("data-chat-pin")),
        el.getAttribute("data-chat-pinned") === "true" ? "false" : "true"
      );
    });
  });
  lista.querySelectorAll("[data-chat-delete]").forEach((el) => {
    el.addEventListener("click", (evento) => {
      evento.stopPropagation();
      borrarChat(Number(el.getAttribute("data-chat-delete")));
    });
  });

  if (chatActualId && !chats.some((c) => c.id === chatActualId)) {
    chatActualId = null;
    renderChatVacio();
  }
}

function renderItemBusqueda(c, q) {
  let fragmentoHtml = "";
  if (c.fragmento) {
    const idx = c.fragmento.toLowerCase().indexOf(q.toLowerCase());
    if (idx >= 0) {
      const ini = Math.max(0, idx - 30);
      const fin = Math.min(c.fragmento.length, idx + q.length + 60);
      const antes = (ini > 0 ? "…" : "") + c.fragmento.slice(ini, idx);
      const match = c.fragmento.slice(idx, idx + q.length);
      const despues = c.fragmento.slice(idx + q.length, fin) + (fin < c.fragmento.length ? "…" : "");
      fragmentoHtml = `<div class="chat-search-frag">${esc(antes)}<mark>${esc(match)}</mark>${esc(despues)}</div>`;
    }
  }
  const badges = c.coincidencias
    ? `<span class="chat-search-badge">${esc(c.coincidencias)}</span>`
    : "";
  const actual = esChatActual(c.id);
  return `
    <div class="chat-list-item ${actual ? "active" : ""} ${c.fijado_en ? "fijado" : ""}" data-chat-id="${esc(c.id)}">
      <button type="button" class="chat-list-item-open" data-chat-open="${esc(c.id)}"${actual ? ' aria-current="page"' : ""}>
        <span class="chat-list-item-title">${esc(c.titulo)}${badges}</span>
        <span class="chat-list-item-fecha">${esc(formatearFechaChat(c.actualizado_en))}</span>
        ${fragmentoHtml}
      </button>
    </div>
  `;
}

// ==================================================================
// BÚSQUEDA GLOBAL DE CHATS (sidebar)
// ==================================================================
function conectarBusquedaChats() {
  const input = document.getElementById("chat-search-input");
  const clear = document.getElementById("chat-search-clear");
  if (!input || !clear) return;

  input.value = chatBusquedaTexto;
  clear.hidden = !chatBusquedaTexto;

  input.addEventListener("input", () => {
    chatBusquedaTexto = input.value;
    clear.hidden = !chatBusquedaTexto;
    clearTimeout(chatBusquedaTimeout);
    chatBusquedaTimeout = setTimeout(() => recargarListaChats(), 180);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      input.value = "";
      chatBusquedaTexto = "";
      clear.hidden = true;
      recargarListaChats();
      input.blur();
    }
  });
  clear.addEventListener("click", () => {
    input.value = "";
    chatBusquedaTexto = "";
    clear.hidden = true;
    recargarListaChats();
    input.focus();
  });
}

// ==================================================================
// BÚSQUEDA DENTRO DEL CHAT (Ctrl+F)
// ==================================================================
function abrirBarraBusquedaChat() {
  const existente = document.getElementById("chat-find-bar");
  if (existente) {
    const input = document.getElementById("chat-find-input");
    if (input) { input.focus(); input.select(); }
    return;
  }
  const cont = document.getElementById("chat-messages");
  if (!cont) return;

  cont.insertAdjacentHTML("beforebegin", `
    <div id="chat-find-bar" role="search">
      <span class="chat-find-icon" aria-hidden="true">${icon("search")}</span>
      <input type="search" class="input" id="chat-find-input"
             placeholder="${esc(t("chat.placeholder_buscar_chat"))}" aria-label="${esc(t("chat.placeholder_buscar_chat"))}" autocomplete="off" />
      <span id="chat-find-count" aria-live="polite">0/0</span>
      <button type="button" class="btn-icon" id="chat-find-prev" aria-label="${esc(t("chat.find_prev"))}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true" focusable="false"><path d="M6 15l6-6 6 6"/></svg>
      </button>
      <button type="button" class="btn-icon" id="chat-find-next" aria-label="${esc(t("chat.find_next"))}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <button type="button" class="btn-icon" id="chat-find-close" aria-label="${esc(t("chat.find_close"))}">${icon("close")}</button>
    </div>
  `);

  const inp = document.getElementById("chat-find-input");
  inp.focus();
  inp.addEventListener("input", (e) => ejecutarBusquedaEnChat(e.target.value));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); navegarBusquedaChat(e.shiftKey ? -1 : 1); }
    if (e.key === "Escape") { e.preventDefault(); cerrarBarraBusquedaChat(); }
  });
  document.getElementById("chat-find-prev")?.addEventListener("click", () => navegarBusquedaChat(-1));
  document.getElementById("chat-find-next")?.addEventListener("click", () => navegarBusquedaChat(1));
  document.getElementById("chat-find-close")?.addEventListener("click", cerrarBarraBusquedaChat);
}

function cerrarBarraBusquedaChat() {
  document.getElementById("chat-find-bar")?.remove();
  limpiarMarcasBusquedaChat();
  chatFindQuery = "";
  chatFindMatches = [];
  chatFindIndex = -1;
}

function limpiarMarcasBusquedaChat() {
  const cont = document.getElementById("chat-messages");
  if (!cont) return;
  cont.querySelectorAll("mark.chat-find-mark").forEach((m) => {
    m.replaceWith(document.createTextNode(m.textContent));
  });
  cont.normalize();
}

function ejecutarBusquedaEnChat(query) {
  limpiarMarcasBusquedaChat();
  chatFindMatches = [];
  chatFindIndex = -1;

  const q = String(query || "").trim();
  chatFindQuery = q;
  if (!q) { actualizarContadorBusqueda(); return; }

  const cont = document.getElementById("chat-messages");
  if (!cont) return;
  const qLower = q.toLowerCase();

  const walker = document.createTreeWalker(cont, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      const p = node.parentElement;
      if (!p) return NodeFilter.FILTER_REJECT;
      if (p.closest(".msg-acciones, .md-code-header, script, style, .chat-find-bar")) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });

  const nodos = [];
  while (walker.nextNode()) nodos.push(walker.currentNode);

  for (const nodo of nodos) {
    const texto = nodo.nodeValue;
    const lower = texto.toLowerCase();
    let idx = lower.indexOf(qLower);
    if (idx < 0) continue;

    const frag = document.createDocumentFragment();
    let ultimo = 0;
    while (idx >= 0) {
      if (idx > ultimo) frag.appendChild(document.createTextNode(texto.slice(ultimo, idx)));
      const mark = document.createElement("mark");
      mark.className = "chat-find-mark";
      mark.textContent = texto.slice(idx, idx + q.length);
      frag.appendChild(mark);
      chatFindMatches.push(mark);
      ultimo = idx + q.length;
      idx = lower.indexOf(qLower, ultimo);
    }
    if (ultimo < texto.length) frag.appendChild(document.createTextNode(texto.slice(ultimo)));
    nodo.parentNode.replaceChild(frag, nodo);
  }

  if (chatFindMatches.length) {
    chatFindIndex = 0;
    resaltarMatchActual();
  } else {
    actualizarContadorBusqueda();
  }
}

function resaltarMatchActual() {
  chatFindMatches.forEach((m, i) => m.classList.toggle("actual", i === chatFindIndex));
  const actual = chatFindMatches[chatFindIndex];
  if (actual) {
    const reducirMovimiento = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    actual.scrollIntoView({
      block: "center",
      behavior: reducirMovimiento ? "auto" : "smooth",
    });
  }
  actualizarContadorBusqueda();
}

function navegarBusquedaChat(dir) {
  if (!chatFindMatches.length) return;
  chatFindIndex = (chatFindIndex + dir + chatFindMatches.length) % chatFindMatches.length;
  resaltarMatchActual();
}

function actualizarContadorBusqueda() {
  const el = document.getElementById("chat-find-count");
  if (!el) return;
  if (!chatFindMatches.length) {
    el.textContent = chatFindQuery ? "0/0" : "";
  } else {
    el.textContent = `${chatFindIndex + 1}/${chatFindMatches.length}`;
  }
}

async function crearChat() {
  try {
    const chat = await api("/chat/chats", { method: "POST", body: JSON.stringify({}) });
    await recargarListaChats();
    await abrirChat(chat.id);
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

async function borrarChat(id) {
  const ok = await confirmarAccionChat({
    tituloClave: "confirm.titulo_peligro",
    mensajeClave: "chat.delete_confirm",
    detalleClave: "confirm.irreversible",
    confirmarClave: "ui.eliminar",
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  try {
    const r = await api(`/chat/chats/${id}`, { method: "DELETE" });
    if (r && r.archivos_no_borrados && r.archivos_no_borrados.length) {
      toast(t("chat.delete_partial", { n: r.archivos_no_borrados.length }), true);
    } else {
      toast(t("chat.delete_ok"));
    }
    if (chatActualId === id) {
      chatActualId = null;
      renderChatVacio();
    }
    await recargarListaChats();
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

async function toggleFijarChat(id, fijar) {
  try {
    await api(`/chat/chats/${id}/fijar`, {
      method: "PATCH",
      body: JSON.stringify({ fijado: fijar }),
    });
    toast(fijar ? t("chat.pinned") : t("chat.unpinned"));
    await recargarListaChats();
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

async function duplicarChat() {
  if (!chatActualId) return;
  const ok = await confirmarAccionChat({
    tituloClave: "confirm.titulo",
    mensajeClave: "chat.duplicate_confirm",
    confirmarClave: "confirm.aceptar",
    icono: "copy",
  });
  if (!ok) return;
  try {
    const nuevo = await api(`/chat/chats/${chatActualId}/duplicar`, { method: "POST" });
    toast(t("chat.duplicated"));
    await recargarListaChats();
    await abrirChat(nuevo.id);
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

// ==================================================================
// PROMPT DE SISTEMA POR CHAT
// ==================================================================
var chatPromptDialog = null;

function obtenerDialogoPromptChat() {
  if (chatPromptDialog?.isConnected) return chatPromptDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "modal-prompt-chat-overlay";
  dialog.className = "ui-dialog";
  configurarDialogoChat(dialog, {
    labelledBy: "chat-prompt-title",
    describedBy: "chat-prompt-description",
    closedBy: "none",
  });
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <h2 class="ui-dialog-title" id="chat-prompt-title">${esc(t("chat.prompt_modal_title"))}</h2>
          <p class="ui-dialog-description" id="chat-prompt-description">${esc(t("chat.prompt_modal_sub"))}</p>
        </div>
        <button type="button" class="btn-icon" data-chat-prompt-action="close" aria-label="${esc(t("ui.cerrar"))}">${icon("close")}</button>
      </div>
      <div class="ui-dialog-body chat-prompt-body">
        <label class="visually-hidden" for="prompt-chat-textarea">${esc(t("chat.prompt_modal_title"))}</label>
        <textarea class="input code chat-prompt-textarea" id="prompt-chat-textarea"
          placeholder="${esc(t("chat.prompt_placeholder"))}" autofocus></textarea>
      </div>
      <div class="ui-dialog-actions ui-dialog-actions-spread">
        <button type="button" class="btn btn-outline" data-chat-prompt-action="clear">${icon("trash")}${esc(t("chat.prompt_clear"))}</button>
        <div class="ui-dialog-actions-group">
          <button type="button" class="btn btn-outline" data-chat-prompt-action="close">${esc(t("chat.prompt_cancel"))}</button>
          <button type="button" class="btn btn-primary" data-chat-prompt-action="save">${icon("plus")}${esc(t("chat.prompt_save"))}</button>
        </div>
      </div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelectorAll("[data-chat-prompt-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const accion = button.getAttribute("data-chat-prompt-action");
      if (accion === "close") cerrarPromptChatModal();
      else if (accion === "clear") limpiarPromptChat();
      else if (accion === "save") guardarPromptChat();
    });
  });
  dialog.querySelector("#prompt-chat-textarea")?.addEventListener("keydown", (evento) => {
    if (evento.key === "Enter" && (evento.ctrlKey || evento.metaKey)) {
      evento.preventDefault();
      guardarPromptChat();
    }
  });
  dialog.addEventListener("close", () => {
    dialog.returnValue = "";
  });
  chatPromptDialog = dialog;
  return dialog;
}

function abrirPromptChatModal() {
  if (!chatActualId) return;
  const chatInfo = chatsCache.find((c) => c.id === chatActualId) || {};
  const dialog = obtenerDialogoPromptChat();
  const textarea = dialog.querySelector("#prompt-chat-textarea");
  if (textarea) textarea.value = chatInfo.prompt_sistema || "";
  mostrarDialogoChat(dialog);
}

function cerrarPromptChatModal() {
  cerrarDialogoChat(chatPromptDialog, "dismiss");
}

async function guardarPromptChat() {
  const ta = document.getElementById("prompt-chat-textarea");
  if (!ta || !chatActualId) return;
  const valor = ta.value.trim() || null;
  try {
    const actualizado = await api(`/chat/chats/${chatActualId}`, {
      method: "PATCH",
      body: JSON.stringify({ promptSistema: valor }),
    });
    const idx = chatsCache.findIndex((c) => c.id === chatActualId);
    if (idx >= 0) chatsCache[idx] = actualizado;
    actualizarBotonPromptChat();
    toast(valor ? t("chat.prompt_saved") : t("chat.prompt_cleared"));
    cerrarPromptChatModal();
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

async function limpiarPromptChat() {
  const ta = document.getElementById("prompt-chat-textarea");
  if (ta) ta.value = "";
  await guardarPromptChat();
}

function actualizarBotonPromptChat() {
  const btn = document.getElementById("chat-btn-prompt");
  if (!btn) return;
  const chatInfo = chatsCache.find((c) => c.id === chatActualId);
  const tiene = !!(chatInfo && chatInfo.prompt_sistema && chatInfo.prompt_sistema.trim());
  btn.classList.toggle("has-custom-prompt", tiene);
  const etiqueta = tiene ? t("chat.prompt_tooltip_custom") : t("chat.prompt_tooltip");
  btn.setAttribute("aria-label", etiqueta);
}

async function abrirChat(id) {
  chatActualId = id;
  cerrarBarraBusquedaChat();
  cerrarPanelPausa();
  document.querySelectorAll(".chat-list-item").forEach((el) => {
    const activo = parseInt(el.getAttribute("data-chat-id"), 10) === id;
    el.classList.toggle("active", activo);
    const abrir = el.querySelector(".chat-list-item-open");
    if (activo) abrir?.setAttribute("aria-current", "page");
    else abrir?.removeAttribute("aria-current");
  });

  chatArchivosPendientes = [];

  const main = document.getElementById("chat-main");
  main.innerHTML = `
    <div class="chat-toolbar">
      <button class="btn-icon outline" id="chat-btn-sidebar" type="button"
              aria-label="${esc(t("chat.sidebar_toggle"))}"
              aria-controls="chat-sidebar" aria-expanded="${chatSidebarColapsado ? "false" : "true"}">${icon("menu")}</button>
      <select class="input chat-provider-select" id="chat-proveedor-select" name="proveedor_preferido_id"
          aria-label="${esc(t("chat.preferred_provider"))}">
        <option value="">${esc(t("chat.provider_auto"))}</option>
        ${chatProveedoresCache.map((p) => `<option value="${esc(p.id)}">${esc(p.nombre)}</option>`).join("")}
      </select>
      <button type="button" class="chat-espacio-chip" id="chat-espacio-chip"
          aria-label="${esc(`${t("chat.agente.espacio_tooltip")}: ${t("chat.agente.sin_espacio")}`)}"
          aria-haspopup="dialog">${esc(t("chat.agente.sin_espacio"))}</button>
      <select class="input chat-agent-mode-select" id="chat-modo-agente" name="modo_agente"
          aria-label="${esc(t("chat.agente.modo"))}">
        <option value="solo_lectura">${esc(t("chat.agente.modo_solo_lectura"))}</option>
        <option value="preguntar">${esc(t("chat.agente.modo_preguntar"))}</option>
        <option value="auto">${esc(t("chat.agente.modo_auto"))}</option>
      </select>
      <div class="cap-badges" id="chat-cap-badges"></div>
      <button class="btn-icon outline" id="chat-btn-equipo" type="button"
          aria-label="${esc(t("chat.agente.equipo"))}">${icon("users")}</button>
      <button class="btn-icon outline" id="chat-btn-archivos" type="button"
          aria-label="${esc(t("chat.agente.archivos"))}">${icon("folder")}</button>
      <button class="btn-icon outline" id="chat-btn-pensamiento" type="button" aria-pressed="false"
          aria-label="${esc(t("chat.thought_tooltip"))}">${icon("brain") || icon("activity")}</button>
      <button class="btn-icon outline" id="chat-btn-prompt" type="button"
          aria-label="${esc(t("chat.prompt_tooltip"))}">${icon("fileText")}</button>
      <button class="btn-icon outline" id="chat-btn-duplicar" type="button" aria-label="${esc(t("chat.duplicate"))}">${icon("copy")}</button>
      <button class="btn-icon outline" id="chat-btn-exportar" type="button" aria-label="${esc(t("chat.export_tooltip"))}">${icon("download")}</button>
      <span class="chat-toolbar-spacer" aria-hidden="true"></span>
      <button class="btn-icon outline" id="chat-btn-documentos" type="button" aria-label="${esc(t("chat.documents_tooltip"))}">${icon("document")}</button>
    </div>
    <div class="chat-messages" id="chat-messages" role="log" aria-live="off"
         aria-label="${esc(t("chat.titulo"))}" aria-relevant="additions text" aria-atomic="false"></div>
    <div class="chat-agente-pasos" id="chat-agente-pasos"></div>
    <div class="chat-adjuntos" id="chat-adjuntos"></div>
    <div class="chat-composer">
      <button class="btn-icon outline" id="chat-btn-mic" type="button" aria-pressed="false"
          aria-label="${esc(t("chat.dictate"))}">${icon("mic")}</button>
      <button class="btn-icon outline" id="chat-btn-adjuntar" type="button"
          aria-label="${esc(t("chat.attach_file"))}">${icon("paperclip")}</button>
      <input type="file" id="chat-file-input" class="visually-hidden" accept="image/*,.pdf,.docx,.doc,.xlsx,.xls,.ods,.pptx,.odt,.odp,.rtf,.txt,.md,.csv,.tsv,.json,.log,.xml,.yml,.yaml,.html,.css,.js,.ts,.py,.php,.sql" multiple aria-label="${esc(t("chat.attach_file"))}" />
      <textarea class="input" id="chat-input" placeholder="${esc(t("chat.placeholder_input"))}" aria-label="${esc(t("chat.placeholder_input"))}" rows="1"></textarea>
      <button class="btn btn-primary" id="chat-btn-enviar">${icon("send")}${t("chat.btn_enviar")}</button>
    </div>
    <p class="visually-hidden" id="chat-stream-status" role="status" aria-live="polite" aria-atomic="true"></p>
  `;

  const selProv = document.getElementById("chat-proveedor-select");
  const chatInfo = chatsCache.find((c) => c.id === id);
  selProv.value = chatInfo && chatInfo.proveedor_preferido_id ? String(chatInfo.proveedor_preferido_id) : "";
  pintarBadgesProveedorChat();
  selProv.addEventListener("change", async () => {
    try {
      await api(`/chat/chats/${id}`, { method: "PATCH", body: JSON.stringify({ proveedorId: selProv.value || null }) });
      if (chatInfo) chatInfo.proveedor_preferido_id = selProv.value ? Number(selProv.value) : null;
      pintarBadgesProveedorChat();
      const nombre = selProv.options[selProv.selectedIndex].text.trim();
      toast(t("chat.provider_label", { nombre }));
    } catch (e) {
      toast(mensajeErrorChat(e), true);
    }
  });

  // --- Agente: espacio de trabajo, modo de permiso, equipo y archivos ---
  (async () => {
    try {
      const [info, lista] = await Promise.all([
        api(`/chat/chats/${id}`),
        api("/chat/espacios"),
      ]);
      chatEspaciosCache = (lista && lista.espacios) || [];
      chatModoAgente = (info && ["solo_lectura", "preguntar", "auto"].includes(info.modo_agente))
        ? info.modo_agente
        : (info && info.modo_agente === 1 ? "auto" : "preguntar");
      const modoSel = document.getElementById("chat-modo-agente");
      if (modoSel) modoSel.value = String(chatModoAgente);
      const chip = document.getElementById("chat-espacio-chip");
      chatEspacioActual = chatEspaciosCache.find((e) => e.id === info?.espacio_id) || null;
      if (chip) {
        const textoEspacio = chatEspacioActual
          ? t("chat.agente.espacio", { esp: chatEspacioActual.nombre })
          : t("chat.agente.sin_espacio");
        chip.textContent = textoEspacio;
        chip.setAttribute("aria-label", `${t("chat.agente.espacio_tooltip")}: ${textoEspacio}`);
        chip.classList.toggle("sin-espacio", !chatEspacioActual);
      }
    } catch (e) { /* el chat sin servicio sigue funcionando igual */ }
  })();

  const modoSel = document.getElementById("chat-modo-agente");
  if (modoSel) modoSel.addEventListener("change", async () => {
    const valor = modoSel.value;
    try {
      await api(`/chat/chats/${id}`, { method: "PATCH", body: JSON.stringify({ modoAgente: valor }) });
      chatModoAgente = valor;
      toast(t("chat.agente.modo_actualizado"));
    } catch (e) { toast(mensajeErrorChat(e), true); }
  });

  const chipBtn = document.getElementById("chat-espacio-chip");
  if (chipBtn) chipBtn.addEventListener("click", () => abrirSelectorEspacioChat(id));
  const btnEquipo = document.getElementById("chat-btn-equipo");
  if (btnEquipo) btnEquipo.addEventListener("click", () => verEquipoChat(id));
  const btnArchivos = document.getElementById("chat-btn-archivos");
  if (btnArchivos) btnArchivos.addEventListener("click", () => verArbolEspacioChat());

  document.getElementById("chat-btn-adjuntar")?.addEventListener("click", () => document.getElementById("chat-file-input")?.click());
  document.getElementById("chat-file-input")?.addEventListener("change", manejarSeleccionArchivos);
  const chatInputPaste = document.getElementById("chat-input");
  if (chatInputPaste) chatInputPaste.addEventListener("paste", procesarPegadoChat);
  document.getElementById("chat-btn-documentos")?.addEventListener("click", () => verDocumentosChat(id));
  document.getElementById("chat-btn-mic")?.addEventListener("click", toggleMicChat);

  asignarClickChat(document.getElementById("chat-btn-enviar"), enviarMensajeChat);
  const chatInput = document.getElementById("chat-input");
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      enviarMensajeChat();
    }
  });

  document.getElementById("chat-btn-exportar")?.addEventListener("click", async () => {
    if (!chatActualId) return;
    const chatInfo = chatsCache.find((c) => c.id === chatActualId);
    const nombreBase = (chatInfo?.titulo || t("chat.titulo"))
      .replace(/[\\/:*?"<>|]/g, "_")
      .slice(0, 60)
      .trim();

    // pywebview: usar diálogo nativo
    if (window.pywebview && window.pywebview.api && window.pywebview.api.descargar_archivo) {
      try {
        toast(t("chat.download_opening"));
        const r = await window.pywebview.api.descargar_archivo(
          `/api/chat/chats/${chatActualId}/exportar`,
          `${nombreBase}.md`
        );
        if (r && r.ok) toast(t("chat.download_saved", { ruta: r.ruta }));
        else if (r && r.cancelado) toast(t("chat.download_cancelled"));
        else toast(t("chat.download_error", { err: mensajeErrorChat(r && r.error) }), true);
      } catch (e) {
        toast(t("chat.download_error", { err: mensajeErrorChat(e) }), true);
      }
      return;
    }

    // Tauri
    if (window.__TAURI__) {
      try {
        const ruta = await window.__TAURI__.core.invoke("guardar_exportado", {
          url: `${window.location.origin}/api/chat/chats/${chatActualId}/exportar`,
          nombreSugerido: `${nombreBase}.md`,
        });
        if (ruta) toast(t("chat.export_ok", { ruta }));
      } catch (e) {
        toast(t("chat.export_error", { err: mensajeErrorChat(e) }), true);
      }
      return;
    }

    // Fallback navegador
    window.location.href = `/api/chat/chats/${chatActualId}/exportar`;
  });

  document.getElementById("chat-btn-duplicar")?.addEventListener("click", duplicarChat);
  document.getElementById("chat-btn-prompt")?.addEventListener("click", abrirPromptChatModal);
  actualizarBotonPromptChat();
  document.getElementById("chat-btn-pensamiento")?.addEventListener("click", alternarModoPensamiento);
  actualizarBotonPensamiento();

  document.getElementById("chat-btn-sidebar")?.addEventListener("click", () => {
    const shell = document.querySelector(".chat-shell");
    if (!shell) return;
    chatSidebarColapsado = !chatSidebarColapsado;
    shell.classList.toggle("sidebar-colapsado", chatSidebarColapsado);
    document.getElementById("chat-btn-sidebar")
      ?.setAttribute("aria-expanded", chatSidebarColapsado ? "false" : "true");
    try {
      localStorage.setItem("vexi-chat-sidebar-colapsado", chatSidebarColapsado ? "1" : "0");
    } catch { /* nada */ }
  });

  chatInput.addEventListener("input", () => autoAjustarAlturaChatInput(chatInput));
  autoAjustarAlturaChatInput(chatInput);

  await cargarMensajesChat();
}

var MAX_FILAS_CHAT_INPUT = 8;

function autoAjustarAlturaChatInput(textarea) {
  const estilos = getComputedStyle(textarea);
  const lineHeight = parseFloat(estilos.lineHeight) || 20;
  const bordes = parseFloat(estilos.borderTopWidth) + parseFloat(estilos.borderBottomWidth);
  const relleno = parseFloat(estilos.paddingTop) + parseFloat(estilos.paddingBottom);
  const alturaMaxima = Math.round(lineHeight * MAX_FILAS_CHAT_INPUT + relleno + bordes);

  textarea.style.height = "auto";
  const alturaContenido = textarea.scrollHeight + bordes;
  textarea.style.height = Math.min(alturaContenido, alturaMaxima) + "px";
  textarea.style.overflowY = alturaContenido > alturaMaxima ? "auto" : "hidden";
}

function pintarBadgesProveedorChat() {
  const cont = document.getElementById("chat-cap-badges");
  const sel = document.getElementById("chat-proveedor-select");
  if (!cont || !sel) return;
  const p = chatProveedoresCache.find((x) => String(x.id) === sel.value);
  if (!p) { cont.innerHTML = ""; return; }
  const badges = [];
  if (p.soporta_herramientas) badges.push(`<span class="chip chip-static">${icon("terminal")}${esc(t("chat.cap.herramientas"))}</span>`);
  if (p.soporta_imagenes) badges.push(`<span class="chip chip-static">${icon("image")}${esc(t("chat.cap.imagenes"))}</span>`);
  cont.innerHTML = badges.join("");
}

// ==================================================================
// AJUSTES DEL CHAT CON IA (globales)
// ==================================================================
var chatSkillsCache = [];
var chatAjustesCache = {};
var chatAgentesConfigCache = {};
var CLAVES_AGENTES_AVANZADAS = [
  "AGENTES_MODO_DEFECTO", "AGENTES_MAX_SUBAGENTES", "AGENTES_MAX_PROFUNDIDAD",
  "AGENTES_AUTOBORRAR_SUBAGENTES", "AGENTES_RETENCION_RESPALDOS_DIAS",
  "AGENTES_SONDEO_CAPACIDADES",
];

var chatSettingsDialog = null;

function obtenerDialogoAjustesChat() {
  if (chatSettingsDialog?.isConnected) return chatSettingsDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "modal-ajustes-chat-overlay";
  dialog.className = "ui-dialog";
  configurarDialogoChat(dialog, {
    labelledBy: "chat-settings-title",
    closedBy: "none",
  });
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <h2 class="ui-dialog-title" id="chat-settings-title">${esc(t("chat.settings_title"))}</h2>
        </div>
        <button type="button" class="btn-icon" data-chat-settings-action="close" aria-label="${esc(t("ui.cerrar"))}">${icon("close")}</button>
      </div>
      <div class="ui-dialog-body" id="ajustes-chat-body"></div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelector("[data-chat-settings-action='close']")?.addEventListener("click", cerrarModalAjustesChat);
  dialog.addEventListener("close", () => {
    dialog.returnValue = "";
  });
  chatSettingsDialog = dialog;
  return dialog;
}

function cerrarModalAjustesChat() {
  cerrarDialogoChat(chatSettingsDialog, "dismiss");
}

async function abrirAjustesChat() {
  let ajustesFilas = [], skills = [], configFilas = [];
  try {
    [ajustesFilas, skills, configFilas] = await Promise.all([
      api("/chat-ajustes"), api("/skills"), api("/configuracion").catch(() => []),
    ]);
    chatSkillsCache = skills;
  } catch (e) {
    toast(mensajeErrorChat(e), true);
    return;
  }
  chatAjustesCache = {};
  ajustesFilas.forEach((a) => { chatAjustesCache[a.clave] = a; });
  chatAgentesConfigCache = {};
  (configFilas || []).filter((c) => CLAVES_AGENTES_AVANZADAS.includes(c.clave))
    .forEach((c) => { chatAgentesConfigCache[c.clave] = c; });

  const dialog = obtenerDialogoAjustesChat();
  renderAjustesChat();
  mostrarDialogoChat(dialog);
}

function renderAjustesChat() {
  const cont = document.getElementById("ajustes-chat-body");
  if (!cont) return;

  const prompt = chatAjustesCache.prompt_personalizado?.valor || "";
  const skillsOn = chatAjustesCache.skills_activadas
    ? ["1", "true"].includes(String(chatAjustesCache.skills_activadas.valor).toLowerCase())
    : true;

  cont.innerHTML = `
    <div class="field">
      <label for="ajuste-prompt-personalizado">${esc(t("chat.settings_custom_prompt_label"))}</label>
      <p class="hint chat-settings-hint">${esc(t("chat.settings_custom_prompt_hint"))}</p>
      <textarea class="input code chat-settings-prompt" id="ajuste-prompt-personalizado" placeholder="${esc(t("chat.settings_custom_prompt_placeholder"))}" autofocus>${esc(prompt)}</textarea>
      <div class="form-actions">
        <button type="button" class="btn btn-primary" data-chat-settings-action="save-prompt">${esc(t("chat.settings_save_prompt"))}</button>
      </div>
    </div>

    <label class="switch-line chat-settings-switch">
      <input type="checkbox" id="ajuste-skills-activadas" data-chat-settings-action="toggle-skills" ${skillsOn ? "checked" : ""} />
      <span class="switch" aria-hidden="true"></span>
      <span class="switch-label">${esc(t("chat.settings_skills_on"))}</span>
    </label>

    <div class="panel-card-head chat-settings-subhead">
      <div class="panel-card-title">${esc(t("chat.settings_skills_title"))}</div>
      <button type="button" class="btn btn-outline" data-chat-settings-action="new-skill">${icon("plus")}${esc(t("chat.settings_new_skill"))}</button>
    </div>
    <input type="file" id="skill-file-input" class="visually-hidden" accept=".md,text/markdown,text/plain" data-chat-settings-action="import-skill" aria-label="${esc(t("chat.settings_new_skill"))}" />
    <label class="md-dropzone" id="skill-dropzone" for="skill-file-input">
      <span class="md-dropzone-icon" aria-hidden="true">${icon("paperclip")}</span>
      <span>${esc(t("chat.settings_dropzone"))}</span>
    </label>
    <p class="hint chat-settings-hint chat-settings-dropzone-hint">${esc(t("chat.settings_dropzone_hint"))}</p>
    <div id="skill-editor-holder"></div>
    <div id="lista-skills">${renderListaSkills()}</div>

    <div class="panel-card-head chat-settings-subhead chat-settings-subhead-spaced">
      <div class="panel-card-title">${esc(t("chat.settings_agentes_avanzado"))}</div>
    </div>
    <p class="hint chat-settings-hint">${esc(t("chat.settings_agentes_avanzado_hint"))}</p>
    <div class="grid-2">
      ${CLAVES_AGENTES_AVANZADAS.map((clave) => {
        const fila = chatAgentesConfigCache[clave];
        return `<label class="field"><span>${esc(clave)}</span>
          <input class="input" id="cfg-${clave}" value="${esc(fila?.valor ?? "")}" />
        </label>`;
      }).join("")}
    </div>
    <div class="form-actions">
      <button type="button" class="btn btn-primary" data-chat-settings-action="save-agents">${esc(t("chat.settings_agentes_guardar"))}</button>
    </div>
  `;
  configurarDragAndDropSkills();
  conectarControlesAjustesChat();
  conectarControlesSkills();
}

function conectarControlesAjustesChat() {
  const cont = document.getElementById("ajustes-chat-body");
  if (!cont) return;
  cont.querySelector("[data-chat-settings-action='save-prompt']")?.addEventListener("click", guardarPromptPersonalizadoChat);
  cont.querySelector("[data-chat-settings-action='toggle-skills']")?.addEventListener("change", guardarSkillsActivadas);
  cont.querySelector("[data-chat-settings-action='new-skill']")?.addEventListener("click", () => abrirEditorSkill(null));
  cont.querySelector("[data-chat-settings-action='import-skill']")?.addEventListener("change", importarSkillDesdeArchivo);
  cont.querySelector("[data-chat-settings-action='save-agents']")?.addEventListener("click", guardarAgentesConfigAvanzada);
}

function renderListaSkills() {
  if (!chatSkillsCache.length) {
    return `<div class="hint chat-empty-inline">${esc(t("chat.skill_empty"))}</div>`;
  }
  return chatSkillsCache.map((s) => {
    const idSkill = encodeURIComponent(String(s.id));
    const estado = s.activa ? t("chat.skill_activated") : t("chat.skill_deactivated");
    return `
      <div class="panel-card chat-skill-row">
        <div class="chat-skill-copy">
          <div class="chat-skill-name">${esc(s.nombre)}</div>
          ${s.descripcion ? `<div class="chat-skill-description">${esc(s.descripcion)}</div>` : ""}
        </div>
        <div class="chat-skill-actions">
          <label class="switch-line chat-skill-switch">
            <input type="checkbox" data-skill-toggle="${esc(s.id)}" ${s.activa ? "checked" : ""} aria-label="${esc(`${estado}: ${s.nombre || s.id}`)}" />
            <span class="switch" aria-hidden="true"></span>
          </label>
          <a class="btn-icon" href="/admin/api/skills/${idSkill}/descargar" target="_blank" rel="noopener noreferrer" aria-label="${esc(t("chat.skill_download_btn"))}">${icon("download")}</a>
          <button type="button" class="btn-icon" data-skill-edit="${esc(s.id)}" aria-label="${esc(t("chat.skill_edit_btn"))}">${icon("code")}</button>
          <button type="button" class="btn-icon" data-skill-delete="${esc(s.id)}" aria-label="${esc(t("chat.skill_delete_btn"))}">${icon("trash")}</button>
        </div>
      </div>
    `;
  }).join("");
}

function conectarControlesSkills() {
  const lista = document.getElementById("lista-skills");
  if (!lista) return;
  lista.querySelectorAll("[data-skill-toggle]").forEach((input) => {
    input.addEventListener("change", () => alternarSkill(Number(input.getAttribute("data-skill-toggle")), input.checked));
  });
  lista.querySelectorAll("[data-skill-edit]").forEach((button) => {
    button.addEventListener("click", () => abrirEditorSkill(Number(button.getAttribute("data-skill-edit"))));
  });
  lista.querySelectorAll("[data-skill-delete]").forEach((button) => {
    button.addEventListener("click", () => borrarSkill(Number(button.getAttribute("data-skill-delete"))));
  });
}

function abrirEditorSkill(id) {
  const s = id ? chatSkillsCache.find((x) => x.id === id) : null;
  const holder = document.getElementById("skill-editor-holder");
  if (!holder) return;
  holder.innerHTML = `
    <div class="panel-card chat-skill-editor">
      <div class="field-row">
        <div class="field">
          <label for="skill-f-nombre">${esc(t("chat.skill_nombre"))}</label>
          <input type="text" class="input" id="skill-f-nombre" value="${esc(s?.nombre || "")}" placeholder="${esc(t("chat.skill_nombre"))}" />
        </div>
        <div class="field">
          <label for="skill-f-descripcion">${esc(t("chat.skill_descripcion"))}</label>
          <input type="text" class="input" id="skill-f-descripcion" value="${esc(s?.descripcion || "")}" placeholder="${esc(t("chat.skill_descripcion"))}" />
        </div>
      </div>
      <div class="field">
        <label for="skill-f-contenido">${esc(t("chat.skill_contenido"))}</label>
        <textarea class="input code chat-skill-content" id="skill-f-contenido" placeholder="${esc(t("chat.skill.placeholder"))}">${esc(s?.contenido_md || "")}</textarea>
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-primary" data-skill-editor-save data-skill-id="${id ?? ""}">${esc(t("chat.skill_save"))}</button>
        <button type="button" class="btn btn-outline" data-skill-editor-cancel>${esc(t("chat.skill_cancel"))}</button>
      </div>
    </div>
  `;
  holder.querySelector("[data-skill-editor-save]")?.addEventListener("click", (evento) => {
    const valor = evento.currentTarget.getAttribute("data-skill-id");
    guardarSkill(valor ? Number(valor) : null);
  });
  holder.querySelector("[data-skill-editor-cancel]")?.addEventListener("click", cerrarEditorSkill);
  holder.querySelector("#skill-f-nombre")?.focus({ preventScroll: true });
}

function cerrarEditorSkill() {
  const holder = document.getElementById("skill-editor-holder");
  if (holder) holder.innerHTML = "";
}

async function guardarSkill(id) {
  const body = {
    nombre: document.getElementById("skill-f-nombre").value.trim(),
    descripcion: document.getElementById("skill-f-descripcion").value.trim(),
    contenido_md: document.getElementById("skill-f-contenido").value,
  };
  if (!body.nombre) return toast(t("chat.skill_name_missing"), true);
  if (!body.contenido_md.trim()) return toast(t("chat.skill_content_empty"), true);
  try {
    if (id) await api(`/skills/${id}`, { method: "PUT", body: JSON.stringify(body) });
    else await api("/skills", { method: "POST", body: JSON.stringify(body) });
    toast(t("chat.skill_saved"));
    chatSkillsCache = await api("/skills");
    cerrarEditorSkill();
    const lista = document.getElementById("lista-skills");
    if (lista) {
      lista.innerHTML = renderListaSkills();
      conectarControlesSkills();
    }
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

async function alternarSkill(id, activa) {
  try {
    await api(`/skills/${id}`, { method: "PATCH", body: JSON.stringify({ activa }) });
    chatSkillsCache = await api("/skills");
    toast(activa ? t("chat.skill_activated") : t("chat.skill_deactivated"));
  } catch (e) {
    toast(mensajeErrorChat(e), true);
    chatSkillsCache = await api("/skills");
    const lista = document.getElementById("lista-skills");
    if (lista) {
      lista.innerHTML = renderListaSkills();
      conectarControlesSkills();
    }
  }
}

async function borrarSkill(id) {
  const ok = await confirmarAccionChat({
    tituloClave: "confirm.titulo_peligro",
    mensajeClave: "chat.skill_delete_confirm",
    detalleClave: "confirm.irreversible",
    confirmarClave: "ui.eliminar",
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  try {
    await api(`/skills/${id}`, { method: "DELETE" });
    toast(t("chat.skill_deleted"));
    chatSkillsCache = await api("/skills");
    const lista = document.getElementById("lista-skills");
    if (lista) {
      lista.innerHTML = renderListaSkills();
      conectarControlesSkills();
    }
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

function archivoATextoBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function importarSkillDesdeArchivo(e) {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (file) await importarArchivoSkill(file);
}

async function importarArchivoSkill(file) {
  const nombreSugerido = file.name.replace(/\.md$/i, "");
  const nombre = await pedirTextoChat({
    tituloClave: "chat.import_skill_title",
    etiquetaClave: "chat.skill_nombre",
    placeholderClave: "chat.skill_nombre",
    valor: nombreSugerido,
    required: true,
  });
  if (nombre === null) return;
  try {
    const contenidoBase64 = await archivoATextoBase64(file);
    await api("/skills/importar", {
      method: "POST",
      body: JSON.stringify({ nombreArchivo: file.name, nombre: nombre.trim(), contenidoBase64 }),
    });
    toast(t("chat.skill_imported"));
    chatSkillsCache = await api("/skills");
    const lista = document.getElementById("lista-skills");
    if (lista) {
      lista.innerHTML = renderListaSkills();
      conectarControlesSkills();
    }
  } catch (err) {
    toast(mensajeErrorChat(err), true);
  }
}

function configurarDragAndDropSkills() {
  const zona = document.getElementById("skill-dropzone");
  if (!zona) return;

  let contadorDrag = 0;
  zona.addEventListener("dragenter", (e) => {
    e.preventDefault();
    contadorDrag++;
    zona.classList.add("drag-over");
  });
  zona.addEventListener("dragover", (e) => e.preventDefault());
  zona.addEventListener("dragleave", (e) => {
    e.preventDefault();
    contadorDrag = Math.max(0, contadorDrag - 1);
    if (contadorDrag === 0) zona.classList.remove("drag-over");
  });
  zona.addEventListener("drop", async (e) => {
    e.preventDefault();
    contadorDrag = 0;
    zona.classList.remove("drag-over");
    const archivos = Array.from(e.dataTransfer?.files || []);
    const archivo = archivos.find((f) => /\.md$/i.test(f.name)) || archivos[0];
    if (!archivo) return;
    if (archivos.length > 1) toast(t("chat.skills_multi_drop"), true);
    await importarArchivoSkill(archivo);
  });
}

async function guardarAgentesConfigAvanzada() {
  try {
    for (const clave of CLAVES_AGENTES_AVANZADAS) {
      const el = document.getElementById(`cfg-${clave}`);
      if (!el) continue;
      await api(`/configuracion/${encodeURIComponent(clave)}`, {
        method: "PUT", body: JSON.stringify({ valor: el.value.trim() }),
      });
    }
    toast(t("chat.settings_agentes_guardado"));
  } catch (e) { toast(mensajeErrorChat(e), true); }
}

async function guardarPromptPersonalizadoChat() {
  const valor = document.getElementById("ajuste-prompt-personalizado").value;
  try {
    await api("/chat-ajustes/prompt_personalizado", { method: "PUT", body: JSON.stringify({ valor }) });
    toast(t("chat.settings_save_prompt"));
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

async function guardarSkillsActivadas() {
  const on = document.getElementById("ajuste-skills-activadas").checked;
  try {
    await api("/chat-ajustes/skills_activadas", { method: "PUT", body: JSON.stringify({ valor: on ? "1" : "0" }) });
    toast(on ? t("chat.skill_activated") : t("chat.skill_deactivated"));
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

var chatDocumentsDialog = null;
var chatDocumentsChatId = null;

function obtenerDialogoDocumentosChat() {
  if (chatDocumentsDialog?.isConnected) return chatDocumentsDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "modal-documentos-overlay";
  dialog.className = "ui-dialog ui-dialog-narrow";
  configurarDialogoChat(dialog, { labelledBy: "chat-documents-title" });
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <h2 class="ui-dialog-title" id="chat-documents-title">${esc(t("chat.docs_title"))}</h2>
        </div>
        <div class="chat-documents-actions">
          <button type="button" class="btn btn-outline" data-chat-documents-action="delete-all">${icon("trash")}${esc(t("chat.docs_delete_btn"))}</button>
          <button type="button" class="btn-icon" data-chat-documents-action="close" aria-label="${esc(t("ui.cerrar"))}" autofocus>${icon("close")}</button>
        </div>
      </div>
      <div class="ui-dialog-body chat-documents-body" id="chat-documents-body"></div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelector("[data-chat-documents-action='close']")?.addEventListener("click", cerrarModalDocumentos);
  dialog.querySelector("[data-chat-documents-action='delete-all']")?.addEventListener("click", () => {
    if (chatDocumentsChatId) borrarTodosArchivosChat(chatDocumentsChatId);
  });
  chatDocumentsDialog = dialog;
  return dialog;
}

function cerrarModalDocumentos() {
  cerrarDialogoChat(chatDocumentsDialog, "dismiss");
}

function renderDocumentosChat(archivos, chatId) {
  const body = document.getElementById("chat-documents-body");
  const title = chatDocumentsDialog?.querySelector("#chat-documents-title");
  const deleteAll = chatDocumentsDialog?.querySelector("[data-chat-documents-action='delete-all']");
  if (title) title.textContent = t("chat.docs_title");
  if (deleteAll) {
    deleteAll.innerHTML = `${icon("trash")}${esc(t("chat.docs_delete_btn"))}`;
    deleteAll.hidden = !archivos.length;
  }
  if (!body) return;

  body.innerHTML = archivos.length
    ? archivos.map((a) => `
        <div class="chat-document-row">
          <span class="chat-document-icon" aria-hidden="true">${icon(a.origen === "user" ? "paperclip" : "document")}</span>
          <div class="chat-document-copy">
            <div class="chat-document-name">${esc(a.nombre_archivo)}</div>
            <div class="chat-document-meta">${a.origen === "user" ? t("chat.docs_user_uploaded") : t("chat.docs_ai_generated")} · ${esc(formatearFechaChat(a.creado_en))}</div>
          </div>
          <button type="button" class="btn btn-outline chat-document-download" data-descarga-url="${esc(a.url)}" data-descarga-nombre="${esc(a.nombre_archivo)}">${icon("download")}${esc(t("chat.docs_download_btn"))}</button>
          <button type="button" class="btn-icon chat-document-delete" data-chat-document-delete="${a.id}" aria-label="${esc(`${t("ui.eliminar")}: ${a.nombre_archivo}`)}">${icon("trash")}</button>
        </div>
      `).join("")
    : `<div class="hint chat-empty-inline">${esc(t("chat.docs_empty"))}</div>`;

  body.querySelectorAll("[data-chat-document-delete]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = Number(button.getAttribute("data-chat-document-delete"));
      borrarArchivoChat(id, chatId);
    });
  });
}

async function verDocumentosChat(chatId) {
  let archivos;
  try {
    archivos = await api(`/chat/chats/${chatId}/archivos`);
  } catch (e) {
    toast(mensajeErrorChat(e), true);
    return;
  }

  chatDocumentsChatId = chatId;
  const dialog = obtenerDialogoDocumentosChat();
  renderDocumentosChat(archivos, chatId);
  mostrarDialogoChat(dialog);
}

async function borrarTodosArchivosChat(chatId) {
  const ok = await confirmarAccionChat({
    tituloClave: "confirm.titulo_peligro",
    mensajeClave: "chat.docs_delete_all",
    detalleClave: "confirm.irreversible",
    confirmarClave: "ui.eliminar",
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  try {
    const r = await api(`/chat/chats/${chatId}/archivos`, { method: "DELETE" });
    if (r.no_borrados && r.no_borrados.length) {
      toast(t("chat.docs_delete_partial", { ok: r.borrados, n: r.no_borrados.length }), true);
    } else {
      toast(t("chat.docs_delete_all_ok", { n: r.borrados }));
    }
    await verDocumentosChat(chatId);
    await cargarMensajesChat();
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

async function borrarArchivoChat(id, chatId) {
  const ok = await confirmarAccionChat({
    tituloClave: "confirm.titulo_peligro",
    mensajeClave: "chat.docs_delete_one",
    detalleClave: "confirm.irreversible",
    confirmarClave: "ui.eliminar",
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  try {
    await api(`/chat/archivos/${id}`, { method: "DELETE" });
    toast(t("chat.docs_delete_ok"));
    await verDocumentosChat(chatId);
    await cargarMensajesChat();
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

function archivoABase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function manejarSeleccionArchivos(e) {
  const archivos = Array.from(e.target.files || []);
  e.target.value = "";
  await procesarArchivosSeleccionados(archivos);
}

async function procesarArchivosSeleccionados(archivos) {
  for (const f of archivos) {
    if (f.size > LIMITE_ADJUNTO_MB * 1024 * 1024) {
      toast(t("chat.attachment_too_big", { nombre: f.name, mb: LIMITE_ADJUNTO_MB }), true);
      continue;
    }
    try {
      const contenidoBase64 = await archivoABase64(f);
      chatArchivosPendientes.push({
        nombre: f.name,
        tipoMime: f.type || "application/octet-stream",
        contenidoBase64,
        esImagen: f.type.startsWith("image/"),
      });
    } catch {
      toast(t("chat.attachment_cant_read", { nombre: f.name }), true);
    }
  }
  pintarAdjuntosPendientes();
}

function nombreParaArchivoPegado(file, idx) {
  const mime = String(file.type || "");
  let ext = "bin";
  if (mime.includes("png")) ext = "png";
  else if (mime.includes("jpeg") || mime.includes("jpg")) ext = "jpg";
  else if (mime.includes("gif")) ext = "gif";
  else if (mime.includes("webp")) ext = "webp";
  else if (mime.includes("pdf")) ext = "pdf";
  else if (mime.includes("word") || mime.includes("document")) ext = "docx";
  else if (mime.includes("sheet") || mime.includes("excel")) ext = "xlsx";
  else if (mime.includes("text")) ext = "txt";
  if (file.name && file.name.trim()) return file.name;
  const fecha = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `pegado-${fecha}-${idx + 1}.${ext}`;
}

function procesarPegadoChat(e) {
  const cd = e.clipboardData || window.clipboardData;
  if (!cd) return;
  const archivos = [];
  const items = cd.items ? Array.from(cd.items) : [];
  for (const item of items) {
    if (item.kind !== "file") continue;
    const f = item.getAsFile && item.getAsFile();
    if (f) archivos.push(f);
  }
  if (!archivos.length && cd.files && cd.files.length) {
    archivos.push(...Array.from(cd.files));
  }
  if (!archivos.length) return; // texto: dejar el pegado nativo del textarea

  e.preventDefault();
  const conNombre = archivos.map((f, i) =>
    (f.name && f.name.trim())
      ? f
      : new File([f], nombreParaArchivoPegado(f, i), { type: f.type || "application/octet-stream" })
  );
  procesarArchivosSeleccionados(conNombre);
  toast(t("chat.paste_added", { n: conNombre.length }));
}

function configurarDragAndDropChat() {
  const zona = document.getElementById("chat-main");
  if (!zona || zona.dataset.dndListo) return;
  zona.dataset.dndListo = "1";

  let contadorDrag = 0;
  zona.addEventListener("dragenter", (e) => {
    e.preventDefault();
    contadorDrag++;
    zona.classList.add("drag-over");
  });
  zona.addEventListener("dragover", (e) => e.preventDefault());
  zona.addEventListener("dragleave", (e) => {
    e.preventDefault();
    contadorDrag = Math.max(0, contadorDrag - 1);
    if (contadorDrag === 0) zona.classList.remove("drag-over");
  });
  zona.addEventListener("drop", async (e) => {
    e.preventDefault();
    contadorDrag = 0;
    zona.classList.remove("drag-over");
    if (!chatActualId) {
      toast(t("chat.drag_first"), true);
      return;
    }
    const archivos = Array.from(e.dataTransfer?.files || []);
    if (archivos.length) await procesarArchivosSeleccionados(archivos);
  });
}

function pintarAdjuntosPendientes() {
  const cont = document.getElementById("chat-adjuntos");
  if (!cont) return;
  cont.innerHTML = chatArchivosPendientes.map((a, i) => `
    <span class="chip">${icon(a.esImagen ? "image" : "document")}${esc(a.nombre)}<button type="button" class="chip-quitar" data-i="${i}" aria-label="${t("chat.attachment_remove")}">${icon("close")}</button></span>
  `).join("");
  cont.querySelectorAll("[data-i]").forEach((btn) => {
    btn.addEventListener("click", () => {
      chatArchivosPendientes.splice(Number(btn.getAttribute("data-i")), 1);
      pintarAdjuntosPendientes();
    });
  });
}

// ==================================================================
// AUTO-SCROLL INTELIGENTE
// ==================================================================
var chatPegadoAbajo = true;
var chatUltimoScrollTop = 0;
const CHAT_UMBRAL_PEGAR = 24;

function chatDistanciaAlFondo(cont) {
  return cont.scrollHeight - cont.scrollTop - cont.clientHeight;
}

function chatForzarAbajo(cont) {
  chatPegadoAbajo = true;
  cont.scrollTop = cont.scrollHeight;
}

function chatBajarSiCorresponde(cont) {
  if (chatPegadoAbajo) cont.scrollTop = cont.scrollHeight;
}

(function configurarScrollInteligente() {
  document.addEventListener("wheel", (e) => {
    if (e.deltaY >= 0) return;
    const cont = e.target.closest?.("#chat-messages");
    if (cont && cont.scrollHeight > cont.clientHeight) chatPegadoAbajo = false;
  }, { passive: true });

  document.addEventListener("touchmove", (e) => {
    const cont = e.target.closest?.("#chat-messages");
    if (cont && chatDistanciaAlFondo(cont) > CHAT_UMBRAL_PEGAR) chatPegadoAbajo = false;
  }, { passive: true });

  document.addEventListener("scroll", (e) => {
    const cont = e.target;
    if (!cont || cont.id !== "chat-messages") return;
    const st = cont.scrollTop;
    if (chatDistanciaAlFondo(cont) <= CHAT_UMBRAL_PEGAR) chatPegadoAbajo = true;
    else if (st < chatUltimoScrollTop - 2) chatPegadoAbajo = false;
    chatUltimoScrollTop = st;
  }, true);
})();

async function cargarMensajesChat({ conservarScroll = false } = {}) {
  if (!chatActualId) return;
  const cont = document.getElementById("chat-messages");
  if (!cont) return;
  try {
    const mensajes = await api(`/chat/chats/${chatActualId}/mensajes`);
    const scrollPrevio = cont.scrollTop;
    const estabaPegado = chatPegadoAbajo;
    if (!mensajes.length) {
      cont.innerHTML = `<div class="hint chat-empty-inline">${esc(t("chat.escribi_primero"))}</div>`;
    } else {
      const ultimoAssistantId = [...mensajes].reverse().find((m) => m.role === "assistant")?.id || null;
      cont.innerHTML = mensajes.map((m) => renderBurbujaChat(m, ultimoAssistantId)).join("");
      conectarBotonesMensaje(mensajes);
    }

    if (conservarScroll && !estabaPegado) {
      cont.scrollTop = scrollPrevio;
      chatUltimoScrollTop = cont.scrollTop;
    } else {
      chatForzarAbajo(cont);
      chatUltimoScrollTop = cont.scrollTop;
    }
  } catch (e) {
    cont.innerHTML = emptyState(t("chat.search_failed", { err: mensajeErrorChat(e) }));
  }
}

// ==================================================================
// AUTO-ENVOLVER CÓDIGO CRUDO
// ==================================================================
function autoEnvolverCodigoCrudo(texto) {
  const t2 = (texto || "").trim();
  if (!t2) return texto;
  if (/```/.test(t2)) return texto;
  if (/^<!doctype\s+html/i.test(t2) || /^<html[\s>]/i.test(t2)) return "```html\n" + t2 + "\n```";
  if (/^<svg[\s>]/i.test(t2)) return "```svg\n" + t2 + "\n```";
  const etiquetas = (t2.match(/<\/?[a-z][a-z0-9]*[\s>]/gi) || []).length;
  if (etiquetas >= 6 && t2.length > 150) return "```html\n" + t2 + "\n```";
  if (/^[\{\[]/.test(t2) && /[\}\]]\s*$/.test(t2)) {
    try { JSON.parse(t2); return "```json\n" + t2 + "\n```"; } catch { /* no es JSON */ }
  }
  const esCSS = /^\s*[.#]?[a-zA-Z@][^{}\n]*\{[\s\S]*:[^{}]*[\s\S]*\}/.test(t2);
  const pareceJS = /^\s*(const|let|var|function|async|class|import|export|return|if|for|while|switch)\b/.test(t2);
  if (esCSS && !pareceJS && t2.length >= 15) return "```css\n" + t2 + "\n```";
  return texto;
}

function renderBurbujaChat(m, ultimoAssistantId) {
  const clase = m.role === "user" ? "user" : m.role === "sistema" ? "sistema" : "assistant";
  const partesMeta = [];
  if (m.role === "assistant" && m.proveedor) partesMeta.push(esc(m.proveedor));
  if (m.role === "assistant" && m.tokens_total != null) {
    const modelo = m.modelo ? ` · ${esc(m.modelo)}` : "";
    partesMeta.push(`~${m.tokens_total} tokens${modelo}`);
  }
  const meta = partesMeta.length ? `<div class="msg-meta">${partesMeta.join(" · ")}</div>` : "";

  const archivos = (m.archivos || []).length
    ? `<div class="msg-archivos">${m.archivos.map((a) => `<button type="button" class="chip" data-descarga-url="${esc(a.url)}" data-descarga-nombre="${esc(a.nombre_archivo)}">${icon(esImagenPorArchivo(a) ? "image" : "document")}${esc(a.nombre_archivo)}</button>`).join("")}</div>`
    : "";

  let contenidoHtml;
  if (m.role === "assistant") {
    contenidoHtml = markdownAHtml(autoEnvolverCodigoCrudo(m.content));
  } else {
    contenidoHtml = esc(m.content).replace(/\n/g, "<br>");
  }

  let acciones = "";
  if (m.role === "assistant") {
    const esUltimo = m.id === ultimoAssistantId;
    acciones = `
      <div class="msg-acciones">
        <button type="button" class="btn-icon" data-accion="copiar" data-id="${m.id}" aria-label="${esc(t("chat.msg_copy"))}">${icon("copy")}</button>
        ${esUltimo ? `<button type="button" class="btn-icon" data-accion="regenerar" data-id="${m.id}" aria-label="${esc(t("chat.msg_regenerate"))}">${icon("refresh")}</button>` : ""}
        ${esUltimo ? `<button type="button" class="btn-icon" data-accion="continuar" data-id="${m.id}" aria-label="${esc(t("chat.msg_continue"))}">${icon("play")}</button>` : ""}
      </div>
    `;
  } else if (m.role === "user") {
    acciones = `
      <div class="msg-acciones">
        <button type="button" class="btn-icon" data-accion="editar" data-id="${m.id}" aria-label="${esc(t("chat.msg_edit"))}">${icon("pencil")}</button>
      </div>
    `;
  }

  return `
    <div class="msg ${clase}" data-msg-id="${m.id}">
      <div class="msg-bubble">${contenidoHtml}</div>
      ${archivos}
      ${meta}
      ${acciones}
    </div>
  `;
}

function conectarBotonesMensaje(mensajes) {
  const cont = document.getElementById("chat-messages");
  if (!cont) return;

  cont.querySelectorAll("[data-accion]").forEach((btn) => {
    const accion = btn.getAttribute("data-accion");
    const id = Number(btn.getAttribute("data-id"));
    const mensaje = mensajes.find((m) => m.id === id);
    if (!mensaje) return;

    if (accion === "copiar") btn.addEventListener("click", () => copiarMensaje(mensaje.content));
    else if (accion === "editar") btn.addEventListener("click", () => abrirEditorMensaje(mensaje));
    else if (accion === "regenerar") btn.addEventListener("click", () => regenerarRespuesta(id));
    else if (accion === "continuar") btn.addEventListener("click", () => continuarDesde(id));
  });
}

async function copiarMensaje(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    toast(t("chat.copied"));
  } catch {
    const ta = document.createElement("textarea");
    ta.value = texto;
    ta.className = "chat-copy-fallback";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); toast(t("chat.copied")); }
    catch { toast(t("chat.copy_error"), true); }
    document.body.removeChild(ta);
  }
}

function abrirEditorMensaje(mensaje) {
  const burbuja = document.querySelector(`.msg[data-msg-id="${mensaje.id}"]`);
  if (!burbuja) return;
  const bubbleDiv = burbuja.querySelector(".msg-bubble");
  if (!bubbleDiv) return;
  if (burbuja.dataset.editando === "1") return;
  burbuja.dataset.editando = "1";

  const htmlOriginal = bubbleDiv.innerHTML;

  bubbleDiv.innerHTML = `
    <textarea class="input chat-message-editor" id="edit-msg-${mensaje.id}">${esc(mensaje.content)}</textarea>
    <div class="form-actions chat-message-editor-actions">
      <button type="button" class="btn btn-primary btn-sm" id="edit-guardar-${mensaje.id}">${esc(t("chat.msg_save_edit"))}</button>
      <button type="button" class="btn btn-outline btn-sm" id="edit-cancelar-${mensaje.id}">${esc(t("chat.msg_cancel_edit"))}</button>
    </div>
  `;

  document.getElementById(`edit-cancelar-${mensaje.id}`).addEventListener("click", () => {
    bubbleDiv.innerHTML = htmlOriginal;
    delete burbuja.dataset.editando;
  });

  document.getElementById(`edit-guardar-${mensaje.id}`).addEventListener("click", async () => {
    const nuevo = document.getElementById(`edit-msg-${mensaje.id}`).value.trim();
    if (!nuevo) { toast(t("chat.msg_empty"), true); return; }
    if (nuevo === mensaje.content.trim()) { toast(t("chat.msg_no_change"), true); return; }
    delete burbuja.dataset.editando;
    await rehacerDesde(mensaje.id, nuevo, false);
  });

  const ta = document.getElementById(`edit-msg-${mensaje.id}`);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

async function regenerarRespuesta(idMensajeAssistant) {
  const cont = document.getElementById("chat-messages");
  if (!cont) return;
  const burbujas = Array.from(cont.querySelectorAll(".msg"));
  const idxAssistant = burbujas.findIndex((b) => Number(b.dataset.msgId) === idMensajeAssistant);
  if (idxAssistant < 0) return;

  let idUserAnterior = null;
  for (let i = idxAssistant - 1; i >= 0; i--) {
    if (burbujas[i].classList.contains("user")) {
      idUserAnterior = Number(burbujas[i].dataset.msgId);
      break;
    }
  }
  if (!idUserAnterior) { toast(t("chat.msg_not_found"), true); return; }
  await rehacerDesde(idUserAnterior, null, false);
}

async function continuarDesde(idMensajeAssistant) {
  await rehacerDesde(idMensajeAssistant, null, true);
}

function anunciarEstadoChat(texto) {
  const estado = document.getElementById("chat-stream-status");
  if (estado) estado.textContent = String(texto || "");
}

function marcarChatOcupado(ocupado) {
  const mensajes = document.getElementById("chat-messages");
  if (mensajes) mensajes.setAttribute("aria-busy", ocupado ? "true" : "false");
}

async function rehacerDesde(desdeMensajeId, nuevoContenido, esContinuar) {
  if (chatEnviando) return;
  if (!chatActualId) return;

  chatEnviando = true;
  anunciarEstadoChat(t("chat.pensando"));
  marcarChatOcupado(true);
  const btn = document.getElementById("chat-btn-enviar");
  const btnEnviarOriginal = btn.innerHTML;
  btn.disabled = true;

  const cont = document.getElementById("chat-messages");

  if (!esContinuar) {
    const burbujas = Array.from(cont.querySelectorAll(".msg"));
    const idx = burbujas.findIndex((b) => Number(b.dataset.msgId) === desdeMensajeId);
    if (idx >= 0) {
      if (nuevoContenido !== null) {
        const bubbleDiv = burbujas[idx].querySelector(".msg-bubble");
        if (bubbleDiv) bubbleDiv.innerHTML = esc(nuevoContenido).replace(/\n/g, "<br>");
      }
      for (let i = idx + 1; i < burbujas.length; i++) {
        burbujas[i].remove();
      }
    }
  }

  cont.insertAdjacentHTML("beforeend", `
    <div class="msg assistant" id="chat-en-curso">
      <div class="msg-bubble" id="chat-en-curso-texto">${t("chat.pensando")}</div>
      <div class="msg-meta" id="chat-en-curso-proveedor"></div>
    </div>
  `);
  chatForzarAbajo(cont);

  btn.innerHTML = `${icon("close")}${t("chat.btn_cortar")}`;
  btn.classList.remove("btn-primary");
  btn.classList.add("btn-danger");
  btn.disabled = false;
  chatStreamAbort = new AbortController();
  asignarClickChat(btn, () => {
    if (chatStreamAbort) {
      chatPausaPendiente = true;
      chatStreamAbort.abort();
    }
  });

  try {
    await streamRehacer({
      chatId: chatActualId,
      desdeMensajeId,
      nuevoContenido,
      continuar: esContinuar,
      signal: chatStreamAbort.signal,
      onEvento: (ev) => {
        if (ev.type === "inicio") {
          const meta = document.getElementById("chat-en-curso-proveedor");
          if (meta) meta.textContent = ev.proveedor;
        } else if (ev.type === "chunk") {
          const tEl = document.getElementById("chat-en-curso-texto");
          if (tEl) {
            if (tEl.textContent === t("chat.pensando")) {
              tEl.textContent = "";
              tEl.dataset.bruto = "";
            }
            tEl.dataset.bruto = (tEl.dataset.bruto || "") + ev.text;
            tEl.innerHTML = markdownAHtml(tEl.dataset.bruto);
            decorarBloquesCodigo(tEl);
            chatBajarSiCorresponde(cont);
          }
        } else if (typeof ev.type === "string" && ev.type.startsWith("agente_")) {
          if (typeof manejarEventoAgente === "function") manejarEventoAgente(ev, cont);
        }
      },
    });
    anunciarEstadoChat(t("chat.notif_title"));
    notificarRespuestaLista(
      t("chat.notif_title"),
      document.getElementById("chat-en-curso-texto")?.dataset.bruto || ""
    );
    await cargarMensajesChat({ conservarScroll: true });
    if (typeof mostrarCambiosSiHay === "function") mostrarCambiosSiHay(chatActualId);
    recargarListaChats();
    setTimeout(() => recargarListaChats(), 3000);
  } catch (e) {
    if (e.name === "AbortError") {
      await cargarMensajesChat({ conservarScroll: true });
      if (chatPausaPendiente) {
        chatPausaPendiente = false;
        anunciarEstadoChat(t("chat.pause_msg"));
        mostrarPanelPausa();
      } else {
        anunciarEstadoChat(t("chat.cut_response"));
        toast(t("chat.cut_response"));
      }
    } else {
      document.getElementById("chat-en-curso")?.remove();
      await cargarMensajesChat({ conservarScroll: true });
      anunciarEstadoChat(t("chat.error.sin_respuesta"));
      toast(mensajeErrorChat(e), true);
    }
  } finally {
    chatStreamAbort = null;
    chatEnviando = false;
    marcarChatOcupado(false);
    btn.innerHTML = btnEnviarOriginal;
    btn.classList.remove("btn-danger");
    btn.classList.add("btn-primary");
    btn.disabled = false;
    asignarClickChat(btn, enviarMensajeChat);
  }
}

async function streamRehacer({ chatId, desdeMensajeId, nuevoContenido, continuar, signal, onEvento }) {
  const resp = await fetch(`/api/chat/chats/${chatId}/rehacer`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({ desdeMensajeId, nuevoContenido, continuar }),
    signal,
  });

  if (!resp.ok || !resp.body) {
    const err = await resp.text().catch(() => "");
    throw new Error(`${t("chat.error.servidor")}: ${resp.status} ${err.slice(0, 200)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const eventos = buffer.split("\n\n");
    buffer = eventos.pop();

    for (const bloque of eventos) {
      const linea = bloque.split("\n").find((l) => l.startsWith("data:"));
      if (!linea) continue;
      let payload;
      try { payload = JSON.parse(linea.slice(5).trim()); } catch { continue; }
      if (onEvento) onEvento(payload);
      if (payload.type === "error") throw new Error(payload.error || t("chat.error.servidor"));
    }
  }
}

function _mensajeSistemaChat(texto) {
  const cont = document.getElementById("chat-messages");
  if (!cont) return;
  cont.insertAdjacentHTML("beforeend",
    `<div class="msg assistant"><div class="msg-bubble">${esc(texto).replace(/\n/g, "<br>")}</div></div>`);
  chatForzarAbajo(cont);
}

/** Las menciones @nombre se convierten en una instrucción para el agente. */
async function aplicarMencionesChat(texto) {
  const nombres = [...texto.matchAll(/@([\p{L}\p{N}_-]+)/gu)].map((m) => m[1]);
  if (!nombres.length) return texto;
  try {
    const equipo = await api(`/chat/chats/${chatActualId}/equipo`);
    const conocidos = new Set((equipo.subagentes || []).map((s) => s.nombre));
    const validos = nombres.filter((n) => conocidos.has(n));
    if (!validos.length) return texto;
    return `${texto}\n\n${t("chat.agente.mencion_prompt", { nombres: validos.map((n) => "@" + n).join(", ") })}`.trim();
  } catch { return texto; }
}

/** Comandos de barra: se ejecutan en el cliente, no consumen tokens. */
async function manejarComandoChat(texto) {
  const crudo = texto.trim();
  if (!crudo.startsWith("/")) return false;
  const [nombre, ...resto] = crudo.slice(1).split(/\s+/);
  const arg = resto.join(" ").trim();
  const cmd = nombre.toLowerCase();

  if (cmd === "ayuda" || cmd === "help" || cmd === "?") {
    _mensajeSistemaChat(t("chat.cmd.ayuda")); return true;
  }
  if (cmd === "plan") {
    _mensajeSistemaChat(chatUltimoPlan.length
      ? `${t("chat.cmd.plan")}\n${chatUltimoPlan.map((p) => `${p.numero || ""}. ${p.texto || ""}`).join("\n")}`
      : t("chat.cmd.plan_vacio"));
    return true;
  }
  if (cmd === "deshacer") {
    try {
      const datos = await api(`/chat/chats/${chatActualId}/cambios`);
      const cambios = (datos && (datos.cambios || datos)) || [];
      const pendiente = cambios.find((c) => !c.deshecho);
      if (!pendiente) { _mensajeSistemaChat(t("chat.cmd.sin_cambios")); return true; }
      await api(`/chat/cambios/${pendiente.id}/deshacer`, { method: "POST", body: JSON.stringify({}) });
      _mensajeSistemaChat(t("chat.cmd.deshacer_ok"));
    } catch (e) { _mensajeSistemaChat(mensajeErrorChat(e)); }
    return true;
  }
  if (cmd === "equipo") {
    try {
      const eq = await api(`/chat/chats/${chatActualId}/equipo`);
      _mensajeSistemaChat(t("chat.cmd.equipo", {
        n: (eq.subagentes || []).length, p: (eq.propuestas || []).length,
      }));
    } catch (e) { _mensajeSistemaChat(mensajeErrorChat(e)); }
    return true;
  }
  if (cmd === "espacio") {
    const id = Number(arg);
    if (!Number.isInteger(id) || id <= 0) { _mensajeSistemaChat(t("chat.cmd.espacio_invalido")); return true; }
    try {
      await api(`/chat/chats/${chatActualId}`, { method: "PATCH", body: JSON.stringify({ espacioId: id }) });
      _mensajeSistemaChat(t("chat.cmd.espacio_ok"));
    } catch (e) { _mensajeSistemaChat(mensajeErrorChat(e)); }
    return true;
  }
  if (cmd === "modo") {
    const modo = arg.toLowerCase();
    if (!["solo_lectura", "preguntar", "auto"].includes(modo)) {
      _mensajeSistemaChat(t("chat.cmd.modo_invalido")); return true;
    }
    try {
      await api(`/chat/chats/${chatActualId}`, { method: "PATCH", body: JSON.stringify({ modoAgente: modo }) });
      chatModoAgente = modo;
      const sel = document.getElementById("chat-modo-agente");
      if (sel) sel.value = modo;
      _mensajeSistemaChat(t("chat.cmd.modo_ok", { modo }));
    } catch (e) { _mensajeSistemaChat(mensajeErrorChat(e)); }
    return true;
  }
  _mensajeSistemaChat(t("chat.cmd.desconocido", { cmd: nombre }));
  return true;
}

async function enviarMensajeChat() {
  if (chatMicEscuchando) cancelarMicChat();
  pedirPermisoNotificacionesSiFalta();
  if (!chatActualId || chatEnviando) return;
  const input = document.getElementById("chat-input");
  let texto = input.value.trim();
  if (!texto && !chatArchivosPendientes.length) return;
  if (await manejarComandoChat(texto)) { input.value = ""; autoAjustarAlturaChatInput(input); return; }
  texto = await aplicarMencionesChat(texto);
  const proveedorId = document.getElementById("chat-proveedor-select").value || null;

  chatEnviando = true;
  anunciarEstadoChat(t("chat.pensando"));
  marcarChatOcupado(true);
  const btn = document.getElementById("chat-btn-enviar");
  btn.disabled = true;
  input.value = "";
  autoAjustarAlturaChatInput(input);

  const adjuntosEnviados = chatArchivosPendientes;
  chatArchivosPendientes = [];
  pintarAdjuntosPendientes();

  const cont = document.getElementById("chat-messages");
  const archivosPendientesHtml = adjuntosEnviados.length
    ? `<div class="msg-archivos">${adjuntosEnviados.map((a) => `<span class="chip chip-static">${icon(a.esImagen ? "image" : "document")}${esc(a.nombre)}</span>`).join("")}</div>`
    : "";
  cont.insertAdjacentHTML("beforeend", `
    <div class="msg user">
      <div class="msg-bubble">${texto ? esc(texto).replace(/\n/g, "<br>") : `<em>${t("chat.only_attachments")}</em>`}</div>
      ${archivosPendientesHtml}
    </div>
  `);
  cont.insertAdjacentHTML("beforeend", `
    <div class="msg assistant" id="chat-en-curso">
      <div class="msg-bubble" id="chat-en-curso-texto">${t("chat.pensando")}</div>
      <div class="msg-meta" id="chat-en-curso-proveedor"></div>
    </div>
  `);
  chatForzarAbajo(cont);

  const btnEnviarOriginal = btn.innerHTML;
  btn.innerHTML = `${icon("close")}${t("chat.btn_cortar")}`;
  btn.classList.remove("btn-primary");
  btn.classList.add("btn-danger");
  btn.disabled = false;
  chatStreamAbort = new AbortController();
  asignarClickChat(btn, () => {
    if (chatStreamAbort) {
      chatPausaPendiente = true;
      chatStreamAbort.abort();
    }
  });

  try {
    await streamMensajeChat({
      chatId: chatActualId,
      texto: texto || t("chat.only_attachments"),
      proveedorId,
      adjuntos: adjuntosEnviados,
      signal: chatStreamAbort.signal,
      onEvento: (ev) => {
        if (ev.type === "inicio") {
          const meta = document.getElementById("chat-en-curso-proveedor");
          if (meta) meta.textContent = ev.proveedor;
        } else if (ev.type === "chunk") {
          const tEl = document.getElementById("chat-en-curso-texto");
          if (tEl) {
            if (tEl.textContent === t("chat.pensando")) {
              tEl.textContent = "";
              tEl.dataset.bruto = "";
            }
            tEl.dataset.bruto = (tEl.dataset.bruto || "") + ev.text;
            tEl.innerHTML = markdownAHtml(tEl.dataset.bruto);
            decorarBloquesCodigo(tEl);
            chatBajarSiCorresponde(cont);
          }
        } else if (typeof ev.type === "string" && ev.type.startsWith("agente_")) {
          if (typeof manejarEventoAgente === "function") manejarEventoAgente(ev, cont);
        }
      },
    });
    anunciarEstadoChat(t("chat.notif_title"));
    notificarRespuestaLista(
      t("chat.notif_title"),
      document.getElementById("chat-en-curso-texto")?.dataset.bruto || ""
    );
    await cargarMensajesChat({ conservarScroll: true });
    if (typeof mostrarCambiosSiHay === "function") mostrarCambiosSiHay(chatActualId);
    recargarListaChats();
    setTimeout(() => recargarListaChats(), 3000);
  } catch (e) {
    if (e.name === "AbortError") {
      await cargarMensajesChat({ conservarScroll: true });
      if (chatPausaPendiente) {
        chatPausaPendiente = false;
        anunciarEstadoChat(t("chat.pause_msg"));
        mostrarPanelPausa();
      } else {
        anunciarEstadoChat(t("chat.cut_response"));
        toast(t("chat.cut_response"));
      }
    } else {
      document.getElementById("chat-en-curso")?.remove();
      await cargarMensajesChat({ conservarScroll: true });
      anunciarEstadoChat(t("chat.error.sin_respuesta"));
      toast(mensajeErrorChat(e), true);
    }
  } finally {
    chatStreamAbort = null;
    chatEnviando = false;
    marcarChatOcupado(false);
    btn.innerHTML = btnEnviarOriginal;
    btn.classList.remove("btn-danger");
    btn.classList.add("btn-primary");
    btn.disabled = false;
    asignarClickChat(btn, enviarMensajeChat);
  }
}

async function streamMensajeChat({ chatId, texto, proveedorId, adjuntos, signal, onEvento }) {
  const resp = await fetch(`/api/chat/chats/${chatId}/mensajes/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
    body: JSON.stringify({
      texto,
      proveedorId,
      adjuntos: adjuntos.map((a) => ({
        nombre: a.nombre,
        tipoMime: a.tipoMime,
        contenidoBase64: a.contenidoBase64,
      })),
    }),
    signal,
  });

  if (!resp.ok || !resp.body) {
    const err = await resp.text().catch(() => "");
    throw new Error(`${t("chat.error.servidor")}: ${resp.status} ${err.slice(0, 200)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const eventos = buffer.split("\n\n");
    buffer = eventos.pop();

    for (const bloque of eventos) {
      const linea = bloque.split("\n").find((l) => l.startsWith("data:"));
      if (!linea) continue;
      let payload;
      try { payload = JSON.parse(linea.slice(5).trim()); } catch { continue; }
      if (onEvento) onEvento(payload);
      if (payload.type === "error") throw new Error(payload.error || t("chat.error.servidor"));
    }
  }
}

// ==================================================================
// MICRÓFONO — dictado por voz
// ==================================================================
var chatMediaRecorder = null;
var chatMicEscuchando = false;
var chatTranscribiendo = false;
var chatMicCancelar = false;

var chatTextoBase = "";
var chatTextoDictado = "";
var chatUltimoTextoTranscrito = "";
var chatChunkEnCurso = false;
var chatChunkPendiente = null;
var chatFinDeDictado = false;

var chatWebmHeader = null;

var chatAudioContext = null;
var chatAnalyser = null;
var chatSilenceInterval = null;
var chatChunkInterval = null;
var chatHuboSonido = false;
var chatUltimoSonido = 0;
var chatInicioGrabacion = 0;

var SILENCIO_AUTOSTOP_MS = 2000;
var SILENCIO_INICIAL_MS = 5000;
var GRABACION_MAXIMA_MS = 60000;
var UMBRAL_SILENCIO_RMS = 0.010;
var INTERVALO_CHEQUEO_MS = 100;
var INTERVALO_CHUNK_MS = 3000;

function tieneGrabacionAudio() {
  return !!(navigator.mediaDevices && typeof MediaRecorder !== "undefined");
}

function toggleMicChat() {
  if (!tieneGrabacionAudio()) {
    toast(t("chat.mic_unsupported"), true);
    return;
  }
  if (chatTranscribiendo) {
    toast(t("chat.mic_transcribing"), true);
    return;
  }
  if (chatMicEscuchando) {
    detenerMicChat();
  } else {
    iniciarMicChat();
  }
}

function extraerHeaderWebm(bytes) {
  for (let i = 0; i < bytes.length - 4; i++) {
    if (bytes[i] === 0x1F && bytes[i+1] === 0x43 && bytes[i+2] === 0xB6 && bytes[i+3] === 0x75) {
      return bytes.slice(0, i);
    }
  }
  return bytes;
}

async function iniciarMicChat() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    let mime = "";
    for (const cand of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]) {
      if (MediaRecorder.isTypeSupported(cand)) { mime = cand; break; }
    }
    if (!mime) mime = "audio/webm";

    chatTextoBase = document.getElementById("chat-input").value;
    chatTextoDictado = "";
    chatUltimoTextoTranscrito = "";
    chatChunkEnCurso = false;
    chatChunkPendiente = null;
    chatFinDeDictado = false;
    chatMicCancelar = false;
    chatWebmHeader = null;

    chatMediaRecorder = new MediaRecorder(stream, { mimeType: mime });

    chatMediaRecorder.ondataavailable = async (e) => {
      if (!e.data || !e.data.size) return;
      if (chatMicCancelar) return;

      const arrayBuffer = await e.data.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);

      let blobProcesar;
      if (!chatWebmHeader) {
        chatWebmHeader = extraerHeaderWebm(bytes);
        blobProcesar = e.data;
      } else {
        blobProcesar = new Blob([chatWebmHeader, bytes], { type: mime.split(";")[0] });
      }

      if (chatChunkEnCurso) {
        chatChunkPendiente = blobProcesar;
        return;
      }
      await procesarChunk(blobProcesar, mime, stream);
    };

    chatMediaRecorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      detenerAnalisisAudio();
      chatMicEscuchando = false;
      actualizarBotonMic();

      if (chatMicCancelar) {
        chatMicCancelar = false;
        chatMediaRecorder = null;
        chatChunkEnCurso = false;
        chatChunkPendiente = null;
        return;
      }

      if (chatChunkPendiente && !chatChunkEnCurso) {
        const ultimo = chatChunkPendiente;
        chatChunkPendiente = null;
        await procesarChunk(ultimo, mime, null);
      }

      let intentos = 0;
      while ((chatChunkEnCurso || chatChunkPendiente) && intentos < 100) {
        await new Promise((r) => setTimeout(r, 100));
        intentos++;
      }

      aplicarTextoDictadoAlInput();

      if (chatTextoDictado.trim()) {
        toast(t("chat.mic_done"));
      } else {
        toast(t("chat.mic_nothing"), true);
      }

      chatMediaRecorder = null;
    };

    iniciarAnalisisAudio(stream);

    chatMediaRecorder.start();
    chatMicEscuchando = true;
    actualizarBotonMic();
    toast(t("chat.mic_listening"));

    chatChunkInterval = setInterval(() => {
      if (!chatMediaRecorder || chatMediaRecorder.state !== "recording") return;
      try { chatMediaRecorder.requestData(); } catch { /* nada */ }
    }, INTERVALO_CHUNK_MS);

  } catch (err) {
    if (err.name === "NotAllowedError" || err.name === "PermissionDeniedError") {
      toast(t("chat.mic_denied"), true);
    } else if (err.name === "NotFoundError") {
      toast(t("chat.mic_not_found"), true);
    } else {
      toast(t("chat.mic_access_error", { err: mensajeErrorChat(err) }), true);
    }
  }
}

async function procesarChunk(blob, tipoMime, stream) {
  chatChunkEnCurso = true;
  chatTranscribiendo = true;
  const btn = document.getElementById("chat-btn-mic");
  if (btn) btn.classList.add("transcribiendo");

  try {
    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    const audioBase64 = btoa(binary);
    const formato = (tipoMime.split("/")[1] || "webm").split(";")[0].trim();

    const r = await api("/chat/transcribir", {
      method: "POST",
      body: JSON.stringify({ audioBase64, formato }),
    });

    const texto = (r.texto || "").trim();

    if (texto && texto !== chatUltimoTextoTranscrito) {
      chatUltimoTextoTranscrito = texto;
      if (chatTextoDictado) {
        chatTextoDictado += " " + texto;
      } else {
        chatTextoDictado = texto;
      }
      aplicarTextoDictadoAlInput();
    }
  } catch (e) {
    console.warn(t("chat.dev.chunk"), e);
  } finally {
    chatChunkEnCurso = false;
    chatTranscribiendo = false;
    if (btn) btn.classList.remove("transcribiendo");

    if (chatChunkPendiente && !chatFinDeDictado) {
      const siguiente = chatChunkPendiente;
      chatChunkPendiente = null;
      await procesarChunk(siguiente, tipoMime, stream);
    }
  }
}

function aplicarTextoDictadoAlInput() {
  const input = document.getElementById("chat-input");
  if (!input) return;
  const separador = chatTextoBase && !chatTextoBase.endsWith(" ") ? " " : "";
  input.value = chatTextoBase + separador + chatTextoDictado;
  autoAjustarAlturaChatInput(input);
  input.scrollTop = input.scrollHeight;
}

function detenerMicChat() {
  chatFinDeDictado = true;
  if (chatChunkInterval) {
    clearInterval(chatChunkInterval);
    chatChunkInterval = null;
  }
  if (chatMediaRecorder && chatMediaRecorder.state !== "inactive") {
    try {
      chatMediaRecorder.requestData();
      chatMediaRecorder.stop();
    } catch { /* nada */ }
  }
  chatMicEscuchando = false;
  actualizarBotonMic();
}

function cancelarMicChat() {
  if (!chatMicEscuchando) return;
  chatMicCancelar = true;
  chatFinDeDictado = true;
  if (chatChunkInterval) {
    clearInterval(chatChunkInterval);
    chatChunkInterval = null;
  }
  if (chatMediaRecorder && chatMediaRecorder.state !== "inactive") {
    try { chatMediaRecorder.stop(); } catch { /* nada */ }
  }
  chatMicEscuchando = false;
  chatChunkPendiente = null;
  actualizarBotonMic();
}

function iniciarAnalisisAudio(stream) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    chatAudioContext = new AudioCtx();
    const source = chatAudioContext.createMediaStreamSource(stream);
    chatAnalyser = chatAudioContext.createAnalyser();
    chatAnalyser.fftSize = 512;
    chatAnalyser.smoothingTimeConstant = 0.4;
    source.connect(chatAnalyser);

    chatHuboSonido = false;
    chatUltimoSonido = Date.now();
    chatInicioGrabacion = Date.now();

    chatSilenceInterval = setInterval(() => {
      if (!chatAnalyser) return;
      const rms = calcularRMS();
      const ahora = Date.now();

      if (rms > UMBRAL_SILENCIO_RMS) {
        chatUltimoSonido = ahora;
        chatHuboSonido = true;
      }

      const silencioMs = ahora - chatUltimoSonido;
      const timeout = chatHuboSonido ? SILENCIO_AUTOSTOP_MS : SILENCIO_INICIAL_MS;

      if (silencioMs > timeout) {
        if (chatHuboSonido) {
          detenerMicChat();
        } else {
          cancelarMicChat();
          toast(t("chat.mic_cancel_silence"));
        }
        return;
      }

      if (ahora - chatInicioGrabacion > GRABACION_MAXIMA_MS) {
        detenerMicChat();
      }
    }, INTERVALO_CHEQUEO_MS);
  } catch (e) {
    console.warn(t("chat.dev.audio"), e);
  }
}

function calcularRMS() {
  if (!chatAnalyser) return 0;
  const data = new Uint8Array(chatAnalyser.fftSize);
  chatAnalyser.getByteTimeDomainData(data);
  let suma = 0;
  for (let i = 0; i < data.length; i++) {
    const v = (data[i] - 128) / 128;
    suma += v * v;
  }
  return Math.sqrt(suma / data.length);
}

function detenerAnalisisAudio() {
  if (chatSilenceInterval) {
    clearInterval(chatSilenceInterval);
    chatSilenceInterval = null;
  }
  if (chatAudioContext) {
    try { chatAudioContext.close(); } catch { /* nada */ }
    chatAudioContext = null;
  }
  chatAnalyser = null;
}

function actualizarBotonMic() {
  const btn = document.getElementById("chat-btn-mic");
  if (!btn) return;
  const etiqueta = chatMicEscuchando ? t("chat.stop_dictation") : t("chat.dictate");
  btn.classList.toggle("listening", chatMicEscuchando);
  btn.setAttribute("aria-label", etiqueta);
  btn.setAttribute("aria-pressed", chatMicEscuchando ? "true" : "false");
}

// ==================================================================
// MARKDOWN
// ==================================================================
var _hardeningMarkedAplicado = false;
function _aplicarHardeningMarked() {
  if (_hardeningMarkedAplicado) return;
  if (typeof marked === "undefined" || typeof marked.use !== "function") return;
  marked.use({
    walkTokens(token) {
      if (token.type === "html" && token.block === true) {
        token.type = "code";
        token.lang = "html";
        token.text = token.raw;
        token.escaped = false;
      }
    },
  });
  _hardeningMarkedAplicado = true;
}

function markdownAHtml(texto) {
  if (typeof marked === "undefined" || typeof DOMPurify === "undefined") {
    return esc(texto).replace(/\n/g, "<br>");
  }
  _aplicarHardeningMarked();
  try {
    const htmlCrudo = marked.parse(texto || "", { breaks: true, gfm: true });
    return DOMPurify.sanitize(htmlCrudo, { ADD_ATTR: ["target", "rel"] });
  } catch (e) {
    console.warn(t("chat.dev.markdown"), e);
    return esc(texto).replace(/\n/g, "<br>");
  }
}

// ==================================================================
// DECORACIÓN DE BLOQUES DE CÓDIGO
// ==================================================================
function decorarBloquesCodigo(container) {
  if (!container) return;
  container.querySelectorAll("pre > code").forEach((code) => {
    const pre = code.parentElement;
    if (pre.parentElement?.classList.contains("md-code-block")) return;

    const langClass = Array.from(code.classList).find((c) => c.startsWith("language-"));
    const langRaw = langClass ? langClass.replace("language-", "") : "";

    const EXT_OFICINA = /\.(docx?|xlsx?|pptx?|pdf|odt|ods|odp|rtf)$/i;
    if (/^archivo:/i.test(langRaw)) {
      const nombre = langRaw.replace(/^archivo:/i, "").trim();
      if (EXT_OFICINA.test(nombre)) {
        pre.remove();
        return;
      }
    }

    const wrapper = document.createElement("div");
    wrapper.className = "md-code-block";
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.appendChild(pre);

    const codigoTexto = code.innerText || code.textContent || "";
    const { nombreSugerido, lenguajeReal } = normalizarLenguaje(langRaw, codigoTexto);

    const labelHeader = nombreSugerido || lenguajeReal || t("chat.preview_code");
    const nombrePreview = generarNombreArchivo(codigoTexto, lenguajeReal, "xxxxx", nombreSugerido);

    const header = document.createElement("div");
    header.className = "md-code-header";

    const span = document.createElement("span");
    span.className = "md-code-lang";
    span.textContent = labelHeader;
    header.appendChild(span);

    const acciones = document.createElement("div");
    acciones.className = "md-code-actions";

    if (esLenguajePrevisualizable(lenguajeReal)) {
      const btnPreview = document.createElement("button");
      btnPreview.type = "button";
      btnPreview.className = "md-code-preview";
      btnPreview.innerHTML = `${icon("monitor")}${t("chat.code_preview")}`;
      acciones.appendChild(btnPreview);
    }

    const btnCopiar = document.createElement("button");
    btnCopiar.type = "button";
    btnCopiar.className = "md-code-copy";
    btnCopiar.innerHTML = `${icon("copy")}${t("chat.code_copy")}`;
    acciones.appendChild(btnCopiar);

    const btnDescargar = document.createElement("button");
    btnDescargar.type = "button";
    btnDescargar.className = "md-code-download";
    btnDescargar.innerHTML = `${icon("download")}${t("chat.code_download")}`;
    btnDescargar.setAttribute("aria-label", `${t("chat.code_download")}: ${nombrePreview}`);
    acciones.appendChild(btnDescargar);

    header.appendChild(acciones);
    wrapper.insertBefore(header, pre);

    wrapper.dataset.lang = lenguajeReal || "";
    wrapper.dataset.nombre = nombreSugerido || "";
  });
}

document.addEventListener("click", async (e) => {
  const btnPreview = e.target.closest(".md-code-preview");
  if (btnPreview) {
    const wrapper = btnPreview.closest(".md-code-block");
    const code = wrapper?.querySelector("code");
    if (!code) return;
    const lenguaje = wrapper.dataset.lang || "";
    const codigo = code.innerText || code.textContent || "";
    abrirPreviewCodigo(codigo, lenguaje);
    return;
  }

  const btnCopiar = e.target.closest(".md-code-copy");
  if (btnCopiar) {
    const wrapper = btnCopiar.closest(".md-code-block");
    const code = wrapper?.querySelector("code");
    if (!code) return;
    const texto = code.innerText || code.textContent || "";
    try {
      await navigator.clipboard.writeText(texto);
      btnCopiar.classList.add("copiado");
      const original = btnCopiar.innerHTML;
      btnCopiar.innerHTML = `${icon("copy")}${t("chat.code_copied")}`;
      setTimeout(() => {
        btnCopiar.innerHTML = original || `${icon("copy")}${t("chat.code_copy")}`;
        btnCopiar.classList.remove("copiado");
      }, 1200);
    } catch {
      toast(t("chat.code_copy_error"), true);
    }
    return;
  }

  const btnDescargar = e.target.closest(".md-code-download");
  if (btnDescargar) {
    const wrapper = btnDescargar.closest(".md-code-block");
    const code = wrapper?.querySelector("code");
    if (!code) return;
    const lenguaje = wrapper.dataset.lang || "";
    const nombreSugerido = wrapper.dataset.nombre || null;
    await descargarBloqueCodigo(code, lenguaje, nombreSugerido);
    return;
  }
});

(function configurarDecoradorCodigo() {
  const observer = new MutationObserver(() => {
    const cont = document.getElementById("chat-messages");
    if (cont) decorarBloquesCodigo(cont);
  });
  document.addEventListener("DOMContentLoaded", () => {
    observer.observe(document.body, { childList: true, subtree: true });
  });
  if (document.readyState !== "loading") {
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();

// ==================================================================
// ATAJOS DE TECLADO
// ==================================================================
document.addEventListener("keydown", (e) => {
  if (typeof seccionActual === "undefined" || seccionActual !== "chat") return;

  // Los diálogos nativos gestionan Escape, foco contenido y retorno de foco.
  // Los atajos globales del chat no deben interferir mientras uno esté abierto.
  if (document.querySelector("dialog[open]")) return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    e.preventDefault();
    if (chatActualId) abrirBarraBusquedaChat();
    return;
  }

  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    if (chatActualId && !chatEnviando) {
      e.preventDefault();
      enviarMensajeChat();
    }
    return;
  }

  if (e.key === "Escape") {
    if (document.getElementById("chat-pausa-panel")) { e.preventDefault(); cerrarPanelPausa(); return; }
    if (document.getElementById("chat-find-bar")) { e.preventDefault(); cerrarBarraBusquedaChat(); return; }
    if (chatStreamAbort) { e.preventDefault(); chatStreamAbort.abort(); }
    else if (chatMicEscuchando) { e.preventDefault(); cancelarMicChat(); }
    return;
  }

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
    e.preventDefault();
    crearChat();
    return;
  }

  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
    e.preventDefault();
    copiarUltimaRespuesta();
    return;
  }

  const input = document.getElementById("chat-input");
  if (e.key === "ArrowUp" && input && document.activeElement === input && !input.value.trim()) {
    const cont = document.getElementById("chat-messages");
    if (!cont) return;
    const burbujas = Array.from(cont.querySelectorAll(".msg.user"));
    const ultimo = burbujas[burbujas.length - 1];
    if (!ultimo) return;
    e.preventDefault();
    const id = Number(ultimo.dataset.msgId);
    const mensaje = { id, content: "" };
    const bubbleDiv = ultimo.querySelector(".msg-bubble");
    mensaje.content = (bubbleDiv?.innerText || "").trim();
    abrirEditorMensaje(mensaje);
  }
});

async function copiarUltimaRespuesta() {
  const cont = document.getElementById("chat-messages");
  if (!cont) return;
  const respuestas = Array.from(cont.querySelectorAll(".msg.assistant .msg-bubble"));
  const ultima = respuestas[respuestas.length - 1];
  if (!ultima) {
    toast(t("chat.code_copy_error"), true);
    return;
  }
  await copiarMensaje(ultima.innerText || ultima.textContent || "");
}

// ==================================================================
// NOTIFICACIÓN DEL NAVEGADOR
// ==================================================================
function pedirPermisoNotificaciones() {
  if (!("Notification" in window)) return;
}

async function notificarRespuestaLista(titulo, cuerpo) {
  if (document.visibilityState === "visible") return;
  const tituloFinal = titulo || "Vexi";
  const mensaje = String(cuerpo || "").slice(0, 120);
  // 1) Toast nativo de Windows: el mismo transporte de Tareas, Finanzas,
  //    agenda y plugins, con el interruptor NOTIFICACIONES_WINDOWS.
  try {
    const respuesta = await fetch("/api/notificaciones/nativa", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ titulo: tituloFinal, mensaje }),
    });
    if (respuesta.ok) {
      const datos = await respuesta.json().catch(() => ({}));
      // Si el usuario apagó los avisos de Windows, no se usa el respaldo.
      if (datos.entregada === true || datos.motivo === "desactivada") return;
    }
  } catch { /* sin servicio: se usa el respaldo del navegador */ }

  // 2) Respaldo Web Notification para instalaciones sin servicio de chat.
  if (!("Notification" in window)) return;
  try {
    if (Notification.permission === "default") {
      const r = await Notification.requestPermission();
      if (r !== "granted") return;
    }
    if (Notification.permission !== "granted") return;
    new Notification(tituloFinal, {
      body: mensaje,
      icon: "/favicon.ico",
      silent: false,
    });
  } catch { /* nada */ }
}

async function pedirPermisoNotificacionesSiFalta() {
  if (!("Notification" in window)) return;
  if (Notification.permission !== "default") return;
  try { await Notification.requestPermission(); } catch { /* nada */ }
}

// ==================================================================
// PANEL DE PAUSA
// ==================================================================
function cerrarPanelPausa() {
  document.getElementById("chat-pausa-panel")?.remove();
}

function mostrarPanelPausa() {
  cerrarPanelPausa();

  const composer = document.querySelector(".chat-composer");
  const cont = document.getElementById("chat-messages");
  if (!composer || !cont) return;

  const burbujas = Array.from(cont.querySelectorAll(".msg"));
  let idAssistant = null;
  let idUser = null;

  for (let i = burbujas.length - 1; i >= 0; i--) {
    const b = burbujas[i];
    if (!idAssistant && b.classList.contains("assistant")) {
      idAssistant = Number(b.dataset.msgId);
      continue;
    }
    if (idAssistant && b.classList.contains("user")) {
      idUser = Number(b.dataset.msgId);
      break;
    }
  }

  if (!idAssistant) return;

  const panel = document.createElement("div");
  panel.id = "chat-pausa-panel";
  panel.innerHTML = `
    <span class="chat-pausa-msg">${t("chat.pause_msg")}</span>
    <button class="btn btn-outline btn-sm" id="chat-pausa-editar" ${idUser ? "" : "disabled"}>
      ${icon("pencil")}${t("chat.pause_edit")}
    </button>
    <button class="btn btn-primary btn-sm" id="chat-pausa-continuar">
      ${icon("play")}${t("chat.pause_continue")}
    </button>
    <button type="button" class="btn-icon" id="chat-pausa-cerrar" aria-label="${esc(t("chat.pause_discard"))}">${icon("close")}</button>
  `;
  composer.parentNode.insertBefore(panel, composer);

  document.getElementById("chat-pausa-cerrar").addEventListener("click", () => cerrarPanelPausa());

  document.getElementById("chat-pausa-editar").addEventListener("click", () => {
    cerrarPanelPausa();
    if (!idUser) return;
    const burbujaUser = cont.querySelector(`.msg.user[data-msg-id="${idUser}"] .msg-bubble`);
    const contenido = (burbujaUser?.innerText || "").trim();
    if (!contenido) {
      toast(t("chat.pause_no_recover"), true);
      return;
    }
    abrirEditorMensaje({ id: idUser, content: contenido });
  });

  document.getElementById("chat-pausa-continuar").addEventListener("click", () => {
    cerrarPanelPausa();
    continuarDesde(idAssistant);
  });
}

// ==================================================================
// MODO PENSAMIENTO PROFUNDO
// ==================================================================
async function alternarModoPensamiento() {
  if (!chatActualId) return;
  const chatInfo = chatsCache.find((c) => c.id === chatActualId);
  if (!chatInfo) return;
  const nuevo = chatInfo.modo_pensamiento === 1 ? 0 : 1;
  try {
    const actualizado = await api(`/chat/chats/${chatActualId}`, {
      method: "PATCH",
      body: JSON.stringify({ modoPensamiento: nuevo === 1 }),
    });
    const idx = chatsCache.findIndex((c) => c.id === chatActualId);
    if (idx >= 0) chatsCache[idx] = actualizado;
    actualizarBotonPensamiento();
    toast(nuevo ? t("chat.thought_on") : t("chat.thought_off"));
  } catch (e) {
    toast(mensajeErrorChat(e), true);
  }
}

function actualizarBotonPensamiento() {
  const btn = document.getElementById("chat-btn-pensamiento");
  if (!btn) return;
  const chatInfo = chatsCache.find((c) => c.id === chatActualId);
  const activo = chatInfo && chatInfo.modo_pensamiento === 1;
  btn.classList.toggle("mode-active", activo);
  const etiqueta = activo ? t("chat.thought_active") : t("chat.thought_inactive");
  btn.setAttribute("aria-label", etiqueta);
  btn.setAttribute("aria-pressed", activo ? "true" : "false");
}

// ==================================================================
// AGENTES DENTRO DE CHAT CON IA — eventos SSE, pasos, aprobaciones,
// equipo, cambios/deshacer y árbol de archivos.
// ==================================================================

function _pasosContainer() {
  let el = document.getElementById("chat-agente-pasos");
  if (!el) {
    el = document.createElement("div");
    el.id = "chat-agente-pasos";
    el.className = "chat-agente-pasos";
    const main = document.getElementById("chat-main");
    const adj = document.getElementById("chat-adjuntos");
    if (main && adj) main.insertBefore(el, adj);
    else if (main) main.appendChild(el);
  }
  return el;
}

function manejarEventoAgente(ev, cont) {
  if (!ev || !ev.type) return;
  const box = _pasosContainer();

  if (ev.type === "agente_estado") {
    if (chatTareaActualId !== ev.tareaId) {
      chatTareaActualId = ev.tareaId;
      chatAgentePasos = [];
      box.innerHTML = "";
      const head = document.createElement("div");
      head.className = "agente-cabecera";
      head.textContent = t("chat.agente.iniciando");
      box.appendChild(head);
    }
  } else if (ev.type === "agente_plan") {
    chatUltimoPlan = Array.isArray(ev.items) ? ev.items : [];
    let ul = box.querySelector(".agente-plan");
    if (!ul) {
      ul = document.createElement("ul");
      ul.className = "agente-plan";
      box.appendChild(ul);
    }
    ul.innerHTML = "";
    (ev.items || []).forEach((it) => {
      const li = document.createElement("li");
      const hecho = it.estado === "hecho";
      li.className = hecho ? "hecho" : "pendiente";
      li.textContent = (hecho ? "✓ " : "• ") + (it.texto || "");
      ul.appendChild(li);
    });
  } else if (ev.type === "agente_paso") {
    chatAgentePasos.push(ev);
    const card = document.createElement("div");
    card.className = "agente-paso" + (ev.ok ? "" : " agente-paso-error");
    const titulo = document.createElement("div");
    titulo.className = "agente-paso-titulo";
    titulo.textContent = (ev.numero ? `#${ev.numero} · ` : "") +
      (ev.herramienta ? String(ev.herramienta).replace(/_/g, " ") : t("chat.agente.razonamiento")) +
      (ev.ok ? "" : " · " + t("chat.agente.paso_error"));
    const detalle = document.createElement("div");
    detalle.className = "agente-paso-detalle";
    detalle.textContent = String(ev.resumen || "").slice(0, 500);
    card.appendChild(titulo);
    card.appendChild(detalle);
    box.appendChild(card);
  } else if (ev.type === "agente_aprobacion") {
    // El id viene del SSE: nunca se interpola en atributos HTML.
    const id = Number(ev.aprobacionId);
    const idValido = Number.isInteger(id) && id > 0;
    const card = document.createElement("div");
    card.className = "agente-aprobacion";
    if (idValido) card.id = "agente-aprobacion-" + id;
    const txt = document.createElement("div");
    txt.textContent = t("chat.agente.aprobacion", { accion: ev.accion || "" }) +
      (ev.detalle ? " — " + String(ev.detalle).slice(0, 300) : "");
    const btns = document.createElement("div");
    btns.className = "agente-aprobacion-btns";
    if (idValido) {
      for (const [decision, clave, clase] of [
        ["permitir", "chat.agente.permitir", "btn-primary"],
        ["rechazar", "chat.agente.rechazar", "btn-outline"],
      ]) {
        const b = document.createElement("button");
        b.className = "btn " + clase + " btn-sm";
        b.textContent = t(clave);
        b.addEventListener("click", () => decidirAprobacionChat(id, decision));
        btns.appendChild(b);
      }
    }
    card.appendChild(txt);
    card.appendChild(btns);
    box.appendChild(card);
  } else if (ev.type === "agente_subagente") {
    const card = document.createElement("div");
    card.className = "agente-subagente";
    card.textContent = t("chat.agente.subagente", { sub: ev.nombre || "?" }) +
      (ev.estado ? " · " + ev.estado : "") + (ev.tarea ? " · " + String(ev.tarea).slice(0, 120) : "");
    box.appendChild(card);
  } else if (ev.type === "agente_propuesta") {
    const id = Number(ev.propuestaId);
    const idValido = Number.isInteger(id) && id > 0;
    const card = document.createElement("div");
    card.className = "agente-propuesta";
    const txt = document.createElement("div");
    txt.textContent = t("chat.agente.propuesta", { titulo: ev.titulo || "?" }) +
      (ev.descripcion ? " — " + String(ev.descripcion).slice(0, 200) : "");
    const btns = document.createElement("div");
    btns.className = "agente-aprobacion-btns";
    if (idValido) {
      for (const [decision, clave, clase] of [
        ["aceptar", "chat.agente.aceptar", "btn-primary"],
        ["rechazar", "chat.agente.rechazar", "btn-outline"],
      ]) {
        const b = document.createElement("button");
        b.className = "btn " + clase + " btn-sm";
        b.textContent = t(clave);
        b.addEventListener("click", () => decidirPropuestaChat(id, decision));
        btns.appendChild(b);
      }
    }
    card.appendChild(txt);
    card.appendChild(btns);
    box.appendChild(card);
  } else if (ev.type === "agente_cambio" || ev.type === "agente_equipo") {
    const card = document.createElement("div");
    card.className = "agente-cambio";
    card.textContent = t("chat.agente.cambio", { accion: ev.accion || ev.resumen || "" }) +
      (ev.ruta ? " · " + String(ev.ruta).slice(0, 160) : "");
    box.appendChild(card);
  } else if (ev.type === "agente_indexando") {
    const card = document.createElement("div");
    card.className = "agente-indexando";
    card.textContent = t("chat.agente.indexando", { hechos: ev.hechos || 0, total: ev.total || 0 });
    box.appendChild(card);
  }

  requestAnimationFrame(() => {
    if (cont) cont.scrollTop = cont.scrollHeight;
    const boxEl = document.getElementById("chat-agente-pasos");
    if (boxEl) boxEl.scrollTop = boxEl.scrollHeight;
  });
}

async function decidirAprobacionChat(id, decision) {
  try {
    await api(`/chat/aprobaciones/${id}/decidir`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
    document.getElementById("agente-aprobacion-" + id)?.remove();
    toast(t(decision === "permitir" ? "chat.agente.permitido" : "chat.agente.rechazado"));
  } catch (e) { toast(mensajeErrorChat(e), true); }
}

var chatAgentDialog = null;
var chatAgentDialogContext = null;

function obtenerDialogoAgenteChat() {
  if (chatAgentDialog?.isConnected) return chatAgentDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "modal-agente-overlay";
  dialog.className = "ui-dialog";
  configurarDialogoChat(dialog, {
    labelledBy: "chat-agent-dialog-title",
    closedBy: "none",
  });
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <h2 class="ui-dialog-title" id="chat-agent-dialog-title"></h2>
        </div>
        <button type="button" class="btn-icon" data-chat-agent-close aria-label="${esc(t("ui.cerrar"))}" autofocus>${icon("close")}</button>
      </div>
      <div class="ui-dialog-body agente-modal-body" id="chat-agent-dialog-body"></div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelector("[data-chat-agent-close]")?.addEventListener("click", _cerrarPanelAgente);
  chatAgentDialog = dialog;
  return dialog;
}

function _cerrarPanelAgente() {
  cerrarDialogoChat(chatAgentDialog, "dismiss");
}

function _panelAgente(titulo, cuerpo, contexto = null) {
  const dialog = obtenerDialogoAgenteChat();
  const title = dialog.querySelector("#chat-agent-dialog-title");
  const body = dialog.querySelector("#chat-agent-dialog-body");
  chatAgentDialogContext = contexto;
  if (title) title.textContent = titulo;
  if (body) body.innerHTML = cuerpo;
  mostrarDialogoChat(dialog);
  return body;
}

async function abrirSelectorEspacioChat(chatId) {
  let lista;
  try {
    const r = await api("/chat/espacios");
    lista = (r && r.espacios) || [];
  } catch (e) { toast(mensajeErrorChat(e), true); return; }
  chatEspaciosCache = lista;

  const opciones = lista.map((e) =>
    `<option value="${esc(e.id)}" ${e.id === chatEspacioActual?.id ? "selected" : ""}>${esc(e.nombre)} — ${esc(e.ruta_absoluta)}</option>`
  ).join("");

  const cuerpo = `
    <div class="agente-form">
      <label class="agente-label" for="agente-espacio-select">${esc(t("chat.agente.espacio_selector"))}</label>
      <select class="input" id="agente-espacio-select">
        <option value="">— ${esc(t("chat.agente.sin_espacio"))} —</option>
        ${opciones}
      </select>
      <details class="agente-crear">
        <summary>${esc(t("chat.agente.espacio_crear"))}</summary>
        <label class="agente-label" for="agente-espacio-nombre">${esc(t("chat.agente.espacio_nombre"))}</label>
        <input class="input" id="agente-espacio-nombre" placeholder="${esc(t("chat.agente.espacio_nombre"))}" />
        <label class="agente-label" for="agente-espacio-ruta">${esc(t("chat.agente.espacio_ruta"))}</label>
        <input class="input" id="agente-espacio-ruta" placeholder="${esc(t("chat.agente.espacio_ruta"))}" />
      </details>
      <div class="agente-modal-actions">
        <button type="button" class="btn btn-primary" data-chat-agent-link>${esc(t("chat.agente.espacio_vincular"))}</button>
      </div>
    </div>`;
  const body = _panelAgente(t("chat.agente.espacio_titulo"), cuerpo, { type: "workspace", chatId });
  body?.querySelector("[data-chat-agent-link]")?.addEventListener("click", () => vincularEspacioChat(chatId));
}

async function vincularEspacioChat(chatId) {
  const sel = document.getElementById("agente-espacio-select");
  let espacioId = sel && sel.value ? Number(sel.value) : null;

  const nombre = document.getElementById("agente-espacio-nombre")?.value.trim();
  const ruta = document.getElementById("agente-espacio-ruta")?.value.trim();
  if (nombre && ruta) {
    try {
      const r = await api("/chat/espacios", { method: "POST", body: JSON.stringify({ nombre, ruta_absoluta: ruta }) });
      espacioId = r.espacio.id;
    } catch (e) { toast(mensajeErrorChat(e), true); return; }
  }

  try {
    await api(`/chat/chats/${chatId}`, { method: "PATCH", body: JSON.stringify({ espacioId }) });
    _cerrarPanelAgente();
    toast(t("chat.agente.espacio_actualizado"));
    await abrirChat(chatId);
  } catch (e) { toast(mensajeErrorChat(e), true); }
}

async function verEquipoChat(chatId) {
  const body = _panelAgente(
    t("chat.agente.equipo_titulo"),
    `<div class="hint chat-empty-inline">${esc(t("chat.cargando"))}</div>`,
    { type: "team", chatId }
  );

  let datos = null;
  try { datos = await api(`/chat/chats/${chatId}/equipo`); } catch { /* fallback */ }
  if (!chatAgentDialog?.open || !body) return;
  body.replaceChildren();

  const titulo = document.createElement("div");
  titulo.className = "agente-seccion-titulo";
  titulo.textContent = t("chat.agente.equipo_principal");
  body.appendChild(titulo);

  const principal = datos?.principal || { nombre: "Vexi", estado: t("chat.agente.activo") };
  const filaP = document.createElement("div");
  filaP.className = "agente-fila";
  const infoP = document.createElement("div");
  infoP.className = "agente-info";
  const nomP = document.createElement("div");
  nomP.className = "agente-nombre";
  nomP.textContent = principal.nombre || "Vexi";
  const estP = document.createElement("div");
  estP.className = "agente-sub";
  estP.textContent = principal.estado || t("chat.agente.activo");
  infoP.append(nomP, estP);
  filaP.appendChild(infoP);
  body.appendChild(filaP);

  const titulo2 = document.createElement("div");
  titulo2.className = "agente-seccion-titulo";
  titulo2.textContent = t("chat.agente.equipo_subagentes");
  body.appendChild(titulo2);

  const subs = datos?.subagentes || [];
  if (!subs.length) {
    const vacio = document.createElement("div");
    vacio.className = "hint chat-empty-inline";
    vacio.textContent = t("chat.agente.equipo_vacio");
    body.appendChild(vacio);
  }
  for (const s of subs) {
    const id = Number(s.id);
    const fila = document.createElement("div");
    fila.className = "agente-fila";
    const info = document.createElement("div");
    info.className = "agente-info";
    const nom = document.createElement("div");
    nom.className = "agente-nombre";
    nom.textContent = s.nombre || t("chat.agente.sin_nombre", { id: s.id });
    const sub = document.createElement("div");
    sub.className = "agente-sub";
    sub.textContent = [s.estado, s.tarea ? String(s.tarea).slice(0, 100) : null].filter(Boolean).join(" · ");
    info.append(nom, sub);
    fila.appendChild(info);
    if (Number.isInteger(id) && id > 0) {
      for (const [accion, clave] of [
        ["detener", "chat.agente.detener"],
        ["eliminar", "chat.agente.eliminar"],
      ]) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "btn btn-outline btn-sm";
        b.textContent = t(clave);
        b.addEventListener("click", () => accion === "detener"
          ? detenerSubagenteChat(id) : eliminarSubagenteChat(id));
        fila.appendChild(b);
      }
    }
    body.appendChild(fila);
  }
}

async function detenerSubagenteChat(id) {
  try {
    await api(`/chat/tareas/${id}/cancelar`, { method: "POST" });
    toast(t("chat.agente.detener") + " ✓");
    await verEquipoChat(chatActualId);
  } catch (e) { toast(mensajeErrorChat(e), true); }
}

async function eliminarSubagenteChat(id) {
  try {
    await api(`/chat/subagentes/${id}`, { method: "DELETE" });
    await verEquipoChat(chatActualId);
  } catch (e) { toast(mensajeErrorChat(e), true); }
}

async function verArbolEspacioChat() {
  if (!chatEspacioActual) {
    toast(t("chat.agente.sin_espacio"), true);
    return;
  }
  const body = _panelAgente(
    t("chat.agente.archivos"),
    `<div class="hint chat-empty-inline">${esc(t("chat.cargando"))}</div>`,
    { type: "files" }
  );
  let datos;
  try { datos = await api(`/chat/espacios/${chatEspacioActual.id}/arbol`); }
  catch (e) {
    if (body) body.innerHTML = `<div class="hint">${esc(mensajeErrorChat(e))}</div>`;
    return;
  }
  if (!chatAgentDialog?.open) return;
  const entradas = datos.entradas || [];
  const html = entradas.length
    ? entradas.map((e) => `
        <div class="agente-archivo-fila ${e.tipo === "directo" ? "carpeta" : ""}">
          <span aria-hidden="true">${e.tipo === "directo" ? "📁" : "📄"}</span>
          <span>${esc(e.ruta)}</span>
        </div>`).join("")
    : `<div class="hint chat-empty-inline">${esc(t("chat.agente.archivos_vacio"))}</div>`;
  if (body) body.innerHTML = html;
}

async function mostrarCambiosSiHay(chatId) {
  let datos;
  try { datos = await api(`/chat/chats/${chatId}/cambios`); } catch { return; }
  const cambios = (datos && (datos.cambios || datos)) || [];
  if (!Array.isArray(cambios) || !cambios.length) return;
  const box = _pasosContainer();
  const card = document.createElement("div");
  card.className = "agente-cambios";
  const titulo = document.createElement("div");
  titulo.className = "agente-cambios-titulo";
  titulo.textContent = t("chat.agente.cambios", { n: cambios.length });
  card.appendChild(titulo);
  for (const c of cambios) {
    const id = Number(c.id);
    const fila = document.createElement("div");
    fila.className = "agente-fila";
    const ruta = document.createElement("div");
    ruta.className = "agente-info";
    ruta.textContent = c.ruta || c.archivo || "?";
    fila.appendChild(ruta);
    if (Number.isInteger(id) && id > 0) {
      const b = document.createElement("button");
      b.className = "btn btn-outline btn-sm";
      b.textContent = t("chat.agente.deshacer");
      b.addEventListener("click", () => deshacerCambioChat(id));
      fila.appendChild(b);
    }
    card.appendChild(fila);
  }
  box.appendChild(card);
}

async function deshacerCambioChat(id) {
  try {
    await api(`/chat/cambios/${id}/deshacer`, { method: "POST", body: JSON.stringify({}) });
    toast(t("chat.agente.deshecho"));
  } catch (e) { toast(mensajeErrorChat(e), true); }
}

async function decidirPropuestaChat(id, decision) {
  try {
    await api(`/chat/propuestas/${id}/decidir`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
    toast(t(decision === "aceptar" ? "chat.agente.aceptar" : "chat.agente.rechazar") + " ✓");
  } catch (e) { toast(mensajeErrorChat(e), true); }
}

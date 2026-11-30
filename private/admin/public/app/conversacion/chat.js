// ==================================================================
// CHAT CON IA — texto puro, separado de la voz.
//
// BLOQUES DE CÓDIGO:
//   - Header con lenguaje, "Vista previa" / "Copiar" / "Descargar".
//   - Detección normalizada: "archivo:ejemplo.html" → "ejemplo.html".
//   - Detección por contenido si la IA se olvida del lenguaje.
//   - Descarga con "Guardar como…" (showSaveFilePicker) cuando el
//     navegador lo soporta; si no, cae a descarga directa.
//   - Vista previa en iframe sandbox (HTML/CSS/JS/SVG/XML).
//
// AUTO-SCROLL INTELIGENTE:
//   - Mientras la IA responde, el chat solo te sigue hacia abajo si
//     estás al final. Si subís, te deja leer tranquilo.
// ==================================================================
var chatActualId = null;
var chatProveedoresCache = [];
var chatUltimoPlan = [];
var chatModoAgente = "preguntar";
var chatEspacioActualId = null;
var chatAgentesConfigCache = {};
var CLAVES_AGENTES_AVANZADAS = [
  "AGENTES_MODO_DEFECTO", "AGENTES_MAX_SUBAGENTES", "AGENTES_MAX_PROFUNDIDAD",
  "AGENTES_AUTOBORRAR_SUBAGENTES", "AGENTES_RETENCION_RESPALDOS_DIAS",
  "AGENTES_SONDEO_CAPACIDADES",
];
var chatEnviando = false;
var chatsCache = [];
var chatArchivosPendientes = [];
var LIMITE_ADJUNTO_MB = 6;
var chatStreamAbort = null;

var intervaloChatEspera = null;
var chatServicioCaido = false;

// --- Búsqueda (Bloque A) ---
var chatBusquedaTexto = "";
var chatBusquedaTimeout = null;
var chatFindQuery = "";
var chatFindMatches = [];
var chatFindIndex = -1;

// Preferencia de sidebar colapsado (persiste entre sesiones).
var chatSidebarColapsado = (() => {
  try {
    const viejo = localStorage.getItem("jarvis-chat-sidebar-colapsado");
    if (viejo !== null && localStorage.getItem("vexi-chat-sidebar-colapsado") === null) {
      localStorage.setItem("vexi-chat-sidebar-colapsado", viejo);
      localStorage.removeItem("jarvis-chat-sidebar-colapsado");
    }
    return localStorage.getItem("vexi-chat-sidebar-colapsado") === "1";
  } catch { return false; }
})();

// --- Pausa/Continuar (Bloque C) ---
var chatPausaPendiente = false;
// --- Ventana flotante (Etapa 5) ---
var chatDesplegado = false;
var chatPollDesplegado = null;

// --- Ctrl+V para pegar contenido del portapapeles ---
var chatCtrlVPendiente = false;

// --- Pregunta posterior a tarea y control de escucha ---
var chatEsperandoRespuestaUsuario = false;
var chatUltimaPregunta = null;
var chatPostQuestionCheckTimeout = null;

// Detectamos la pregunta posterior en cualquiera de los dos idiomas: la IA
// puede responder en inglés aunque el panel esté en español (y al revés).
function esPreguntaPostTarea(texto) {
    const bajo = String(texto || "").toLowerCase();
    const patrones = [];
    for (const idioma of ["es", "en"]) {
        for (let n = 1; n <= 3; n++) patrones.push(t(`chat.post.patron_${idioma}_${n}`));
    }
    return patrones.some(patron => patron && bajo.includes(patron.toLowerCase()));
}

// Verificar si el último mensaje de la IA es la pregunta posterior
function hayPreguntaPostTareaEnHistorial() {
    const mensajes = document.querySelectorAll('.msg.assistant');
    if (mensajes.length === 0) return false;
    
    const ultimo = mensajes[mensajes.length - 1];
    const texto = (ultimo.textContent || ultimo.innerText || "").trim();
    
    if (texto && esPreguntaPostTarea(texto)) {
        // No volver a preguntar mientras esté abierto el UI
        if (document.getElementById("vi-exui-pregunta")) return false;
        return true;
    }
    return false;
}

// Mostrar la interfaz de pregunta después de la tarea
function mostrarUIPreguntaPostTarea() {
    if (!hayPreguntaPostTareaEnHistorial()) return;
    if (chatEsperandoRespuestaUsuario) return;
    chatEsperandoRespuestaUsuario = true;

    const ui = document.createElement("dialog");
    ui.id = "vi-exui-pregunta";
    ui.className = "chat-post-question";
    ui.setAttribute("aria-labelledby", "vi-exui-pregunta-titulo");
    ui.innerHTML = `
        <h2 class="chat-post-question-text" id="vi-exui-pregunta-titulo">${esc(t("chat.post.pregunta"))}</h2>
        <div class="chat-post-question-actions">
            <button type="button" class="btn btn-outline" data-chat-post-answer="yes" autofocus>${esc(t("chat.post.btn_si"))}</button>
            <button type="button" class="btn btn-primary" data-chat-post-answer="no">${esc(t("chat.post.btn_no"))}</button>
        </div>
    `;

    ui.querySelector("[data-chat-post-answer='no']")?.addEventListener("click", responderNoMasPregunta);
    ui.querySelector("[data-chat-post-answer='yes']")?.addEventListener("click", responderSiPregunta);
    ui.addEventListener("cancel", (evento) => {
        evento.preventDefault();
        responderNoMasPregunta();
    });
    document.body.appendChild(ui);
    try {
        ui.showModal();
    } catch {
        // Un navegador sin diálogos modales conserva un banner operable; no
        // se instala un focus trap manual ni se bloquea el resto del panel.
        ui.setAttribute("open", "");
    }
}

function cerrarPreguntaPostTarea() {
    const ui = document.getElementById("vi-exui-pregunta");
    if (!ui) return;
    // close() conserva el retorno nativo de foco al control invocador; la
    // eliminación posterior evita conservar un diálogo cerrado en el DOM.
    if (ui.open && typeof ui.close === "function") {
        try { ui.close("dismiss"); } catch { /* ya cerrado */ }
    }
    ui.remove();
}

// Responder "No, detener"
function responderNoMasPregunta() {
    cerrarPreguntaPostTarea();
    
    chatEsperandoRespuestaUsuario = false;
    chatUltimaPregunta = null;
    
    // Apagar la escucha activa
    if (window.VexiApagaEscucha) {
        window.VexiApagaEscucha();
    }
    
    console.log(t("chat.dev.usuario_no"));
}

// Responder "Sí, continuar"
function responderSiPregunta() {
    cerrarPreguntaPostTarea();
    
    chatEsperandoRespuestaUsuario = false;
    chatUltimaPregunta = null;
    
    console.log(t("chat.dev.usuario_si"));
}

// Verificar cada vez que se añade un nuevo mensaje
function chequearNuevoMensaje() {
    if (hayPreguntaPostTareaEnHistorial() && !chatEsperandoRespuestaUsuario) {
        setTimeout(mostrarUIPreguntaPostTarea, 200);
    }
}

function programarChequeoNuevoMensaje() {
    if (chatPostQuestionCheckTimeout) clearTimeout(chatPostQuestionCheckTimeout);
    chatPostQuestionCheckTimeout = setTimeout(() => {
        chatPostQuestionCheckTimeout = null;
        chequearNuevoMensaje();
    }, 120);
}

// ==================================================================
// BLOQUES DE CÓDIGO — mapa de lenguajes, detección, copiar y descargar
// ==================================================================
const EXT_POR_LENGUAJE = {
  javascript: "js", js: "js",
  jsx: "jsx", tsx: "tsx",
  typescript: "ts", ts: "ts",
  python: "py", py: "py", python3: "py",
  html: "html", htm: "html",
  xml: "xml",
  css: "css",
  scss: "scss", sass: "sass", less: "less",
  json: "json", jsonc: "jsonc", json5: "json5",
  yaml: "yml", yml: "yml",
  toml: "toml",
  ini: "ini", conf: "conf", env: "env",
  php: "php",
  ruby: "rb", rb: "rb",
  go: "go", golang: "go",
  rust: "rs", rs: "rs",
  java: "java",
  kotlin: "kt", kt: "kt",
  swift: "swift",
  c: "c", h: "h",
  cpp: "cpp", "c++": "cpp", cxx: "cpp",
  csharp: "cs", "c#": "cs", cs: "cs",
  bash: "sh", sh: "sh", shell: "sh", zsh: "sh", fish: "fish",
  powershell: "ps1", ps1: "ps1", ps: "ps1",
  sql: "sql", mysql: "sql", postgres: "sql", postgresql: "sql", sqlite: "sql",
  markdown: "md", md: "md",
  text: "txt", txt: "txt", plaintext: "txt", plain: "txt",
  diff: "diff", patch: "patch",
  lua: "lua",
  perl: "pl", pl: "pl",
  r: "r",
  scala: "scala",
  clojure: "clj", clj: "clj",
  elixir: "ex", ex: "ex",
  erlang: "erl", erl: "erl",
  haskell: "hs", hs: "hs",
  ocaml: "ml", ml: "ml",
  matlab: "m",
  "objective-c": "m", objc: "m",
  vue: "vue", svelte: "svelte", astro: "astro",
  graphql: "graphql", gql: "graphql",
  vim: "vim",
  dart: "dart", zig: "zig", nim: "nim",
  svg: "svg",
};

const NOMBRE_FIJO_POR_LENGUAJE = {
  dockerfile: "Dockerfile",
  docker: "Dockerfile",
  makefile: "Makefile",
  make: "Makefile",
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
  "html", "htm",
  "svg",
  "xml",
  "css", "scss", "sass", "less",
  "javascript", "js",
  "typescript", "ts",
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

async function descargarBloqueCodigo(codeEl, lenguaje, nombreSugerido) {
  const codigo = codeEl.innerText || codeEl.textContent || "";
  const nombreFinal = generarNombreArchivo(codigo, lenguaje, idCortoAleatorio(), nombreSugerido);

  const blob = new Blob([codigo], { type: "text/plain;charset=utf-8" });

  if (typeof window.showSaveFilePicker === "function") {
    try {
      const ext = nombreFinal.split(".").pop() || "txt";
      const handle = await window.showSaveFilePicker({
        suggestedName: nombreFinal,
        types: [{
          description: t("chat.code_download"),
          accept: { "text/plain": [`.${ext}`] },
        }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      toast(t("chat.code_saved", { nombre: handle.name }));
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
      console.warn(t("chat.dev.save_picker"), err);
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = nombreFinal;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(t("chat.code_downloaded", { nombre: nombreFinal }));
}

async function descargarArchivoConDialogo(url, nombreSugerido) {
  if (window.__TAURI__) {
    try {
      const ruta = await window.__TAURI__.core.invoke("guardar_exportado", {
        url,
        nombreSugerido,
      });
      if (ruta) toast(t("chat.file_saved", { ruta }));
      return;
    } catch (e) {
      toast(t("chat.file_save_error", { err: e }), true);
      return;
    }
  }

  if (typeof window.showSaveFilePicker === "function") {
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error("HTTP " + resp.status);
      const blob = await resp.blob();
      const ext = (nombreSugerido.split(".").pop() || "bin").toLowerCase();
      const handle = await window.showSaveFilePicker({
        suggestedName: nombreSugerido,
        types: [{
          description: t("chat.code_download"),
          accept: { [blob.type || "application/octet-stream"]: [`.${ext}`] },
        }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      toast(t("chat.file_saved", { ruta: handle.name }));
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
      console.warn(t("chat.dev.save_picker"), err);
    }
  }

  const a = document.createElement("a");
  a.href = url;
  a.download = nombreSugerido;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-descarga-url]");
  if (!btn) return;
  const url = btn.getAttribute("data-descarga-url");
  const nombre = btn.getAttribute("data-descarga-nombre") || "archivo";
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
<html><head><meta charset="utf-8"><style>${codigo}</style></head>
<body>
  <h1>${t("chat.preview.h1")}</h1>
  <h2>${t("chat.preview.h2")}</h2>
  <p>${t("chat.preview.texto")}</p>
  <button>${t("chat.preview.btn")}</button>
  <ul><li>${t("chat.preview.li1")}</li><li>${t("chat.preview.li2")}</li></ul>
  <div class="card">${t("chat.preview.card")}</div>
</body></html>`;
  }

  if (lang === "javascript" || lang === "js" || lang === "typescript" || lang === "ts") {
    return `<!doctype html>
<html><head><meta charset="utf-8">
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
var chatPreviewCodigo = "";
var chatPreviewLenguaje = "";

function obtenerDialogoPreviewChat() {
  if (chatPreviewDialog?.isConnected) return chatPreviewDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "chat-preview-dialog";
  dialog.className = "ui-dialog ui-dialog-wide ui-dialog-preview";
  dialog.setAttribute("closedby", "any");
  dialog.setAttribute("aria-labelledby", "chat-preview-title");
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy preview-title">
          <span class="preview-title-icon" aria-hidden="true">${icon("monitor")}</span>
          <div class="preview-title-copy">
            <h2 class="ui-dialog-title" id="chat-preview-title">${esc(t("chat.code_preview"))}</h2>
            <span class="preview-lang" id="chat-preview-language"></span>
          </div>
        </div>
        <div class="preview-actions">
          <button type="button" class="btn-icon" id="chat-preview-refresh" aria-label="${esc(t("chat.preview_reload"))}">${icon("refresh")}</button>
          <button type="button" class="btn-icon" id="chat-preview-close" aria-label="${esc(t("chat.preview_close"))}" autofocus>${icon("close")}</button>
        </div>
      </div>
      <div class="ui-dialog-body preview-body">
        <iframe id="chat-preview-iframe" sandbox="allow-scripts" title="${esc(t("chat.code_preview"))}"></iframe>
      </div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelector("#chat-preview-close")?.addEventListener("click", cerrarPreviewCodigo);
  dialog.querySelector("#chat-preview-refresh")?.addEventListener("click", actualizarPreviewChat);
  activarCierreExteriorDialogo(dialog);
  chatPreviewDialog = dialog;
  return dialog;
}

function actualizarPreviewChat() {
  const dialog = chatPreviewDialog;
  if (!dialog?.isConnected || !dialog.open) return;
  const { lenguajeReal, nombreSugerido } = normalizarLenguaje(chatPreviewLenguaje, chatPreviewCodigo);
  const langEfectivo = lenguajeReal || chatPreviewLenguaje;
  const label = nombreSugerido || langEfectivo || t("chat.preview_code");
  const title = dialog.querySelector("#chat-preview-title");
  const language = dialog.querySelector("#chat-preview-language");
  const iframe = dialog.querySelector("#chat-preview-iframe");
  if (title) title.textContent = t("chat.code_preview");
  if (language) language.textContent = label;
  if (iframe) iframe.srcdoc = construirDocumentoPreview(chatPreviewCodigo, langEfectivo);
}

function abrirPreviewCodigo(codigo, lenguaje) {
  chatPreviewCodigo = String(codigo || "");
  chatPreviewLenguaje = String(lenguaje || "");
  const dialog = obtenerDialogoPreviewChat();
  actualizarPreviewChat();
  if (!dialog.open) dialog.showModal();
}

function cerrarPreviewCodigo() {
  if (chatPreviewDialog?.open) chatPreviewDialog.close("dismiss");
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

async function vistaChat() {
  await cargarOpcionesGrabacionChat();
  setView(
    t("chat.titulo"),
    t("chat.lede"),
    `
      ${chatIACardHtml(true)}
      <div class="chat-shell${chatSidebarColapsado ? " sidebar-colapsado" : ""}">
        <div class="chat-sidebar" id="chat-sidebar">
          <button class="btn btn-primary chat-new-button" id="chat-btn-nuevo">${icon("plus")}${t("chat.nuevo")}</button>
          <div class="chat-search-wrap" role="search" aria-label="${esc(t("chat.buscar_global"))}">
            <span class="chat-search-icon">${icon("search")}</span>
            <input type="search" class="input chat-search-input" id="chat-search-input"
                   placeholder="${t("chat.buscar_global")}" aria-label="${t("chat.buscar_global")}" autocomplete="off" />
            <button class="btn-icon chat-search-clear" id="chat-search-clear"
                    aria-label="${t("chat.search_clear")}" hidden>${icon("close")}</button>
          </div>
          <div class="chat-list" id="chat-list"></div>
        </div>
        <div class="chat-main panel-card" id="chat-main">
          <div class="empty-state">${icon("message")}<div>${t("chat.elegi_chat")}</div></div>
        </div>
      </div>
    `,
    `<button class="btn-icon outline" id="chat-btn-ajustes" aria-label="${t("chat.settings_tooltip")}">${icon("gear")}</button>`
  );

  document.getElementById("chat-btn-nuevo").onclick = crearChat;
  document.getElementById("chat-btn-ajustes").onclick = abrirAjustesChat;
  conectarBusquedaChats();
  configurarDragAndDropChat();

  document.getElementById("in-btn-chatia-toggle").onclick = alternarChatIA;
  actualizarChatIA();
  if (intervaloChatIA) clearInterval(intervaloChatIA);
  intervaloChatIA = setInterval(() => { if (seccionActual === "chat") actualizarChatIA(); }, 4000);

  try {
    chatProveedoresCache = (await api("/proveedores")).filter((p) => p.activo);
  } catch {
    chatProveedoresCache = [];
  }
  // No se inventan capacidades: los badges sólo aparecen si el proveedor
  // declara explícitamente soporte. No existe /api/chat/capacidades.

  await recargarListaChats();
}

function renderChatVacio() {
  const main = document.getElementById("chat-main");
  if (main) main.innerHTML = `<div class="empty-state">${icon("message")}<div>${t("chat.elegi_chat")}</div></div>`;
  detenerPollDesplegado();
  chatDesplegado = false;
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
      lista.innerHTML = `<div class="hint chat-empty-inline">${t("chat.search_failed", { err: esc(tError(e.message)) })}</div>`;
      return;
    }
    if (!resultados.length) {
      lista.innerHTML = `<div class="hint chat-empty-inline">${t("chat.no_results", { q: esc(q) })}</div>`;
      return;
    }
    lista.innerHTML = resultados.map((c) => renderItemBusqueda(c, q)).join("");
    lista.querySelectorAll("[data-chat-open]").forEach((el) => {
      el.addEventListener("click", () =>
        abrirChat(parseInt(el.getAttribute("data-chat-open"), 10))
      );
    });
    return;
  }

  let chats = [];
  try {
    chats = await api("/chat/chats");
  } catch (e) {
    lista.innerHTML = `<div class="hint chat-empty-inline">${icon("refresh", 'class="spin-hint"')}${t("chat.waiting_service")}</div>`;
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
    ? chats.map((c) => `
        <div class="chat-list-item ${c.id === chatActualId ? "active" : ""} ${c.fijado_en ? "fijado" : ""}" data-chat-id="${c.id}">
          <button type="button" class="chat-list-item-open" data-chat-open="${c.id}"
                  ${c.id === chatActualId ? 'aria-current="page"' : ""}>
            <span class="chat-list-item-title">${esc(c.titulo)}</span>
            <span class="chat-list-item-fecha">${new Date(c.actualizado_en).toLocaleString(currentLang === "en" ? "en" : "es")}</span>
          </button>
          <button type="button" class="btn-icon chat-pin-btn ${c.fijado_en ? "on" : ""}"
                  aria-pressed="${c.fijado_en ? "true" : "false"}"
                  aria-label="${esc((c.fijado_en ? t("chat.unpin_tooltip") : t("chat.pin_tooltip")) + ": " + c.titulo)}"
                  data-chat-pin="${c.id}" data-chat-pinned="${c.fijado_en ? "true" : "false"}">${icon("bookmark")}</button>
          <button type="button" class="btn-icon" aria-label="${esc(t("chat.delete_tooltip") + ": " + c.titulo)}" data-chat-delete="${c.id}">${icon("trash")}</button>
        </div>
      `).join("")
    : `<div class="hint chat-empty-inline">${t("chat.no_chats")}</div>`;

  lista.querySelectorAll("[data-chat-open]").forEach((el) => {
    el.addEventListener("click", () => abrirChat(parseInt(el.getAttribute("data-chat-open"), 10)));
  });
  lista.querySelectorAll("[data-chat-pin]").forEach((el) => {
    el.addEventListener("click", (evento) => {
      evento.stopPropagation();
      toggleFijarChat(Number(el.getAttribute("data-chat-pin")), el.getAttribute("data-chat-pinned") === "true" ? "false" : "true");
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
    ? `<span class="chat-search-badge">${c.coincidencias}</span>`
    : "";
  return `
    <div class="chat-list-item ${c.id === chatActualId ? "active" : ""} ${c.fijado_en ? "fijado" : ""}" data-chat-id="${c.id}">
      <button type="button" class="chat-list-item-open" data-chat-open="${c.id}"
              ${c.id === chatActualId ? 'aria-current="page"' : ""}>
        <span class="chat-list-item-title">${esc(c.titulo)}${badges}</span>
        <span class="chat-list-item-fecha">${new Date(c.actualizado_en).toLocaleString(currentLang === "en" ? "en" : "es")}</span>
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

  input.oninput = () => {
    chatBusquedaTexto = input.value;
    clear.hidden = !chatBusquedaTexto;
    clearTimeout(chatBusquedaTimeout);
    chatBusquedaTimeout = setTimeout(() => recargarListaChats(), 180);
  };
  input.onkeydown = (e) => {
    if (e.key === "Escape") {
      input.value = "";
      chatBusquedaTexto = "";
      clear.hidden = true;
      recargarListaChats();
      input.blur();
    }
  };
  clear.onclick = () => {
    input.value = "";
    chatBusquedaTexto = "";
    clear.hidden = true;
    recargarListaChats();
    input.focus();
  };
}

// ==================================================================
// BÚSQUEDA DENTRO DEL CHAT ABIERTO (Ctrl+F)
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
    <div id="chat-find-bar" role="search" aria-label="${esc(t("chat.placeholder_buscar_chat"))}">
      <span class="chat-find-icon">${icon("search")}</span>
      <input type="search" class="input" id="chat-find-input"
             placeholder="${t("chat.placeholder_buscar_chat")}" aria-label="${esc(t("chat.placeholder_buscar_chat"))}" autocomplete="off" />
      <span id="chat-find-count" role="status" aria-live="polite" aria-atomic="true">0/0</span>
      <button class="btn-icon" id="chat-find-prev" aria-label="${t("chat.find_prev")}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true" focusable="false"><path d="M6 15l6-6 6 6"/></svg>
      </button>
      <button class="btn-icon" id="chat-find-next" aria-label="${t("chat.find_next")}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg>
      </button>
      <button class="btn-icon" id="chat-find-close" aria-label="${t("chat.find_close")}">${icon("close")}</button>
    </div>
  `);

  const inp = document.getElementById("chat-find-input");
  inp.focus();
  inp.addEventListener("input", (e) => ejecutarBusquedaEnChat(e.target.value));
  inp.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); navegarBusquedaChat(e.shiftKey ? -1 : 1); }
    if (e.key === "Escape") { e.preventDefault(); cerrarBarraBusquedaChat(); }
  });
  document.getElementById("chat-find-prev").onclick = () => navegarBusquedaChat(-1);
  document.getElementById("chat-find-next").onclick = () => navegarBusquedaChat(1);
  document.getElementById("chat-find-close").onclick = cerrarBarraBusquedaChat;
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
  if (actual) actual.scrollIntoView({ block: "center", behavior: "smooth" });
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
    toast(tError(e.message), true);
  }
}

async function borrarChat(id) {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("chat.delete_confirm"),
    detalle: t("confirm.irreversible"),
    confirmar: t("ui.eliminar"),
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
    toast(tError(e.message), true);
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
    toast(tError(e.message), true);
  }
}

async function duplicarChat() {
  if (!chatActualId) return;
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo"),
    mensaje: t("chat.duplicate_confirm"),
    confirmar: t("confirm.aceptar"),
    icono: "copy",
  });
  if (!ok) return;
  try {
    const nuevo = await api(`/chat/chats/${chatActualId}/duplicar`, { method: "POST" });
    toast(t("chat.duplicated"));
    await recargarListaChats();
    await abrirChat(nuevo.id);
  } catch (e) {
    toast(tError(e.message), true);
  }
}

// ==================================================================
// PROMPT DE SISTEMA POR CHAT
// ==================================================================
var chatPromptDialog = null;

function obtenerDialogoPromptChat() {
  if (chatPromptDialog?.isConnected) return chatPromptDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "chat-prompt-dialog";
  dialog.className = "ui-dialog";
  dialog.setAttribute("closedby", "any");
  dialog.setAttribute("aria-labelledby", "chat-prompt-title");
  dialog.setAttribute("aria-describedby", "chat-prompt-description");
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <h2 class="ui-dialog-title" id="chat-prompt-title">${esc(t("chat.prompt_modal_title"))}</h2>
          <p class="ui-dialog-description" id="chat-prompt-description">${esc(t("chat.prompt_modal_sub"))}</p>
        </div>
        <button type="button" class="btn-icon" data-chat-prompt-action="close" aria-label="${esc(t("chat.prompt_cancel"))}">${icon("close")}</button>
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
          <button type="button" class="btn btn-primary" data-chat-prompt-action="save">${icon("circleCheck")}${esc(t("chat.prompt_save"))}</button>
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
  activarCierreExteriorDialogo(dialog);
  chatPromptDialog = dialog;
  return dialog;
}

function abrirPromptChatModal() {
  if (!chatActualId) return;
  const chatInfo = chatsCache.find((c) => c.id === chatActualId) || {};
  const dialog = obtenerDialogoPromptChat();
  const textarea = dialog.querySelector("#prompt-chat-textarea");
  if (textarea) textarea.value = chatInfo.prompt_sistema || "";
  if (!dialog.open) dialog.showModal();
  requestAnimationFrame(() => textarea?.focus({ preventScroll: true }));
}

function cerrarPromptChatModal() {
  if (chatPromptDialog?.open) chatPromptDialog.close("dismiss");
}

function actualizarDialogoPromptChat() {
  const dialog = chatPromptDialog;
  if (!dialog?.open) return;
  const title = dialog.querySelector("#chat-prompt-title");
  const description = dialog.querySelector("#chat-prompt-description");
  const textarea = dialog.querySelector("#prompt-chat-textarea");
  const closeButtons = dialog.querySelectorAll("[data-chat-prompt-action='close']");
  const clear = dialog.querySelector("[data-chat-prompt-action='clear']");
  const save = dialog.querySelector("[data-chat-prompt-action='save']");
  if (title) title.textContent = t("chat.prompt_modal_title");
  if (description) description.textContent = t("chat.prompt_modal_sub");
  if (textarea) textarea.placeholder = t("chat.prompt_placeholder");
  closeButtons.forEach((button) => {
    button.setAttribute("aria-label", t("chat.prompt_cancel"));
    if (!button.classList.contains("btn-icon")) button.textContent = t("chat.prompt_cancel");
  });
  if (clear) clear.innerHTML = `${icon("trash")}${esc(t("chat.prompt_clear"))}`;
  if (save) save.innerHTML = `${icon("circleCheck")}${esc(t("chat.prompt_save"))}`;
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
    toast(tError(e.message), true);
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
  btn.setAttribute("aria-label", tiene ? t("chat.prompt_tooltip_custom") : t("chat.prompt_tooltip"));
}

function actualizarBotonSidebar() {
  const btn = document.getElementById("chat-btn-sidebar");
  if (!btn) return;
  btn.setAttribute("aria-expanded", chatSidebarColapsado ? "false" : "true");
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
              aria-label="${t("chat.sidebar_toggle")}"
              aria-controls="chat-sidebar" aria-expanded="${chatSidebarColapsado ? "false" : "true"}">${icon("menu")}</button>
      <select class="input chat-provider-select" id="chat-proveedor-select" name="proveedor_preferido_id"
          aria-label="${t("chat.preferred_provider")}">
        <option value="">${t("chat.provider_auto")}</option>
        ${chatProveedoresCache.map((p) => `<option value="${p.id}">${esc(p.nombre)}</option>`).join("")}
      </select>
      <button type="button" class="chat-espacio-chip" id="chat-espacio-chip"
          aria-label="${t("ui.cambiar_workspace")}"
          aria-haspopup="dialog"></button>
      <select class="input chat-agent-mode-select" id="chat-modo-agente" name="modo_agente"
          aria-label="${t("chat.agente.modo")}">
        <option value="solo_lectura">${t("chat.agente.modo_solo_lectura")}</option>
        <option value="preguntar">${t("chat.agente.modo_preguntar")}</option>
        <option value="auto">${t("chat.agente.modo_auto")}</option>
      </select>
      <div class="cap-badges" id="chat-cap-badges"></div>
      <button class="btn-icon outline" id="chat-btn-equipo" type="button"
          aria-label="${t("chat.agente.equipo")}">${icon("users")}</button>
      <button class="btn-icon outline" id="chat-btn-archivos" type="button"
          aria-label="${t("chat.agente.archivos")}">${icon("folder")}</button>
      <button class="btn-icon outline" id="chat-btn-pensamiento" type="button" aria-pressed="false"
          aria-label="${t("chat.thought_tooltip")}">${icon("brain") || icon("activity")}</button>
      <button class="btn-icon outline" id="chat-btn-prompt" type="button"
          aria-label="${t("chat.prompt_tooltip")}">${icon("fileText")}</button>
      <button class="btn-icon outline" id="chat-btn-duplicar" type="button" aria-label="${t("chat.duplicate")}">${icon("copy")}</button>
      <button class="btn-icon outline" id="chat-btn-exportar" type="button" aria-label="${t("chat.export_tooltip")}">${icon("download")}</button>
      <button class="btn-icon outline" id="chat-btn-desplegar" type="button" aria-label="${t("chat.deploy_tooltip")}">${icon("monitor")}</button>
      <span class="chat-toolbar-spacer" aria-hidden="true"></span>
      <button class="btn-icon outline" id="chat-btn-documentos" type="button" aria-label="${t("chat.documents_tooltip")}">${icon("document")}</button>
    </div>
    <div class="chat-messages" id="chat-messages" role="log" aria-live="off" aria-label="${esc(t("chat.titulo"))}"></div>
    <div class="chat-adjuntos" id="chat-adjuntos"></div>
    <div class="chat-composer">
      <button class="btn-icon outline" id="chat-btn-mic" type="button" aria-pressed="false"
          aria-label="${t("chat.dictate")}">${icon("mic")}</button>
      <button class="btn-icon outline" id="chat-btn-adjuntar" type="button" aria-label="${t("chat.attach_file")}">${icon("paperclip")}</button>
      <input type="file" id="chat-file-input" class="visually-hidden" accept="image/*,.pdf,.docx,.doc,.xlsx,.xls,.ods,.pptx,.odt,.odp,.rtf,.txt,.md,.csv,.tsv,.json,.log,.xml,.yml,.yaml,.html,.css,.js,.ts,.py,.php,.sql" multiple aria-label="${esc(t("chat.attach_file"))}" />
      <textarea class="input" id="chat-input" placeholder="${t("chat.placeholder_input")}" aria-label="${esc(t("chat.placeholder_input"))}" rows="1"></textarea>
      <button class="btn btn-primary" id="chat-btn-enviar">${icon("send")}${t("chat.btn_enviar")}</button>
    </div>
    <p class="visually-hidden" id="chat-stream-status" role="status" aria-live="polite" aria-atomic="true"></p>
  `;

  const selProv = document.getElementById("chat-proveedor-select");
  const chatInfo = chatsCache.find((c) => c.id === id);
  selProv.value = chatInfo && chatInfo.proveedor_preferido_id ? String(chatInfo.proveedor_preferido_id) : "";
  pintarBadgesProveedorChat();
  selProv.onchange = async () => {
    try {
      await api(`/chat/chats/${id}`, { method: "PATCH", body: JSON.stringify({ proveedorId: selProv.value || null }) });
      if (chatInfo) chatInfo.proveedor_preferido_id = selProv.value ? Number(selProv.value) : null;
      pintarBadgesProveedorChat();
      const nombre = selProv.options[selProv.selectedIndex].text.trim();
      toast(t("chat.provider_label", { nombre }));
    } catch (e) {
      toast(tError(e.message), true);
    }
  };

  // --- Espacio de trabajo y modo de permiso del agente ---
  (async () => {
    try {
      const chatInfo2 = await api(`/chat/chats/${id}`);
      const chip = document.getElementById("chat-espacio-chip");
      const modoSel = document.getElementById("chat-modo-agente");
      chatEspacioActualId = chatInfo2?.espacio_id || null;
      if (chatEspacioActualId) {
        try {
          const esp = await api(`/chat/espacios/${chatEspacioActualId}`);
          if (chip) chip.textContent = t("chat.agente.espacio", {
            esp: esp?.espacio?.nombre || chatEspacioActualId,
          });
        } catch {
          if (chip) chip.textContent = t("chat.agente.espacio", { esp: "#" + chatEspacioActualId });
        }
      } else {
        if (chip) chip.textContent = t("chat.agente.sin_espacio");
      }
      if (modoSel) modoSel.value = ["solo_lectura", "preguntar", "auto"].includes(chatInfo2?.modo_agente)
        ? chatInfo2.modo_agente : (chatInfo2?.modo_agente === 1 ? "auto" : "preguntar");
      if (modoSel) modoSel.onchange = async () => {
        try {
          await api(`/chat/chats/${id}`, { method: "PATCH", body: JSON.stringify({ modoAgente: modoSel.value }) });
          toast(t("chat.agente.modo_actualizado"));
        } catch (e) { toast(tError(e.message), true); }
      };
      if (chip) chip.onclick = async () => {
        const nuevo = await pedirTextoChat({
          titulo: t("chat.agente.espacio_titulo"),
          etiqueta: t("chat.agente.espacio_id_prompt"),
          valor: chatEspacioActualId == null ? "" : String(chatEspacioActualId),
          inputmode: "numeric",
        });
        if (nuevo === null) return;
        const texto = nuevo.trim();
        const val = texto === "" ? null : Number(texto);
        if (texto !== "" && (!Number.isInteger(val) || val <= 0)) {
          toast(t("chat.cmd.espacio_invalido"), true);
          return;
        }
        try {
          await api(`/chat/chats/${id}`, { method: "PATCH", body: JSON.stringify({ espacioId: val }) });
          toast(t("chat.agente.espacio_actualizado"));
          abrirChat(id);
        } catch (e) { toast(tError(e.message), true); }
      };
    } catch (e) { /* ignore */ }
  })();

  document.getElementById("chat-btn-adjuntar").onclick = () => document.getElementById("chat-file-input").click();
  document.getElementById("chat-file-input").addEventListener("change", manejarSeleccionArchivos);
  const chatInputPaste = document.getElementById("chat-input");
  if (chatInputPaste) chatInputPaste.addEventListener("paste", procesarPegadoChat);
  document.getElementById("chat-btn-documentos").onclick = () => verDocumentosChat(id);
  document.getElementById("chat-btn-equipo").onclick = () => verEquipoChatPanel(id);
  document.getElementById("chat-btn-archivos").onclick = () => verArbolEspacioChatPanel();
  document.getElementById("chat-btn-mic").onclick = toggleMicChat;

  document.getElementById("chat-btn-enviar").onclick = enviarMensajeChat;
  const chatInput = document.getElementById("chat-input");
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      enviarMensajeChat();
    }
  });

  document.getElementById("chat-btn-exportar").onclick = async () => {
    if (!chatActualId) return;
    const chatInfo = chatsCache.find((c) => c.id === chatActualId);
    const nombreBase = (chatInfo?.titulo || "conversacion")
      .replace(/[\\/:*?"<>|]/g, "_")
      .slice(0, 60)
      .trim();

    if (window.__TAURI__) {
      try {
        const ruta = await window.__TAURI__.core.invoke("guardar_exportado", {
          url: `${window.location.origin}/api/chat/chats/${chatActualId}/exportar`,
          nombreSugerido: `${nombreBase}.md`,
        });
        if (ruta) toast(t("chat.export_ok", { ruta }));
      } catch (e) {
        toast(t("chat.export_error", { err: tError(String(e)) }), true);
      }
      return;
    }

    window.location.href = `/api/chat/chats/${chatActualId}/exportar`;
  };
  document.getElementById("chat-btn-desplegar").onclick = desplegarChat;
  document.getElementById("chat-btn-duplicar").onclick = duplicarChat;
  document.getElementById("chat-btn-prompt").onclick = abrirPromptChatModal;
  actualizarBotonPromptChat();
  document.getElementById("chat-btn-pensamiento").onclick = alternarModoPensamiento;
  actualizarBotonPensamiento();

  document.getElementById("chat-btn-sidebar").onclick = () => {
    const shell = document.querySelector(".chat-shell");
    if (!shell) return;
    chatSidebarColapsado = !chatSidebarColapsado;
    shell.classList.toggle("sidebar-colapsado", chatSidebarColapsado);
    actualizarBotonSidebar();
    try {
      localStorage.setItem("vexi-chat-sidebar-colapsado", chatSidebarColapsado ? "1" : "0");
    } catch { /* nada */ }
  };

  chatInput.addEventListener("input", () => autoAjustarAlturaChatInput(chatInput));
  autoAjustarAlturaChatInput(chatInput);

  await refrescarEstadoDesplegado();
  iniciarPollDesplegado();

  await cargarMensajesChat();
}

var MAX_FILAS_CHAT_INPUT = 8;

/* Entrada de texto modal para los dos casos que antes usaban window.prompt().
   El diálogo nativo conserva foco, Escape y lectura de pantalla, sin exponer
   la URL local ni mezclar el flujo del chat con un prompt del navegador. */
function pedirTextoChat(opciones = {}) {
  if (!document.body) return Promise.resolve(null);
  const titulo = String(opciones.titulo || t("chat.prompt_nombre"));
  const etiqueta = String(opciones.etiqueta || titulo);
  const descripcion = String(opciones.descripcion || "");
  const id = `chat-prompt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tituloId = `${id}-title`;
  const etiquetaId = `${id}-label`;
  const descripcionId = `${id}-description`;
  const inputId = `${id}-input`;

  return new Promise((resolver) => {
    const dialog = document.createElement("dialog");
    dialog.className = "ui-prompt";
    dialog.setAttribute("aria-labelledby", tituloId);
    if (descripcion) dialog.setAttribute("aria-describedby", descripcionId);
    dialog.innerHTML = `
      <form method="dialog" class="ui-prompt-card">
        <div class="ui-prompt-copy">
          <h2 class="ui-prompt-title" id="${tituloId}">${esc(titulo)}</h2>
          ${descripcion ? `<p class="ui-prompt-description" id="${descripcionId}">${esc(descripcion)}</p>` : ""}
        </div>
        <div class="ui-prompt-field">
          <label class="ui-prompt-label" for="${inputId}">${esc(etiqueta)}</label>
          <input class="input" id="${inputId}" name="valor" type="text"
            value="${esc(opciones.valor ?? "")}" placeholder="${esc(opciones.placeholder || "")}"
            autocomplete="${esc(opciones.autocomplete || "off")}" inputmode="${esc(opciones.inputmode || "text")}"
            ${opciones.required ? "required" : ""} autofocus />
        </div>
        <div class="ui-prompt-actions">
          <button type="submit" class="btn btn-ghost" value="cancel" formnovalidate>${esc(t("confirm.cancelar"))}</button>
          <button type="submit" class="btn btn-primary" value="confirm">${esc(t("confirm.aceptar"))}</button>
        </div>
      </form>`;

    document.body.appendChild(dialog);
    const input = dialog.querySelector(`#${inputId}`);
    input?.addEventListener("keydown", (evento) => {
      if (evento.key !== "Enter" || evento.shiftKey) return;
      evento.preventDefault();
      dialog.querySelector('button[value="confirm"]')?.click();
    });
    let resuelto = false;
    const finalizar = () => {
      if (resuelto) return;
      resuelto = true;
      const confirmado = dialog.returnValue === "confirm";
      const valor = confirmado ? input.value : null;
      dialog.remove();
      resolver(valor);
    };

    dialog.addEventListener("close", finalizar, { once: true });
    dialog.returnValue = "";
    dialog.showModal();
    requestAnimationFrame(() => {
      input?.focus({ preventScroll: true });
      input?.select?.();
    });
  });
}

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
  if (p.soporta_herramientas) badges.push(`<span class="chip chip-static">${icon("terminal")}${t("chat.cap.herramientas")}</span>`);
  if (p.soporta_imagenes) badges.push(`<span class="chip chip-static">${icon("image")}${t("chat.cap.imagenes")}</span>`);
  cont.innerHTML = badges.join("");
}

// ==================================================================
// AJUSTES DEL CHAT CON IA (globales)
// ==================================================================
var chatSkillsCache = [];
var chatAjustesCache = {};
var chatSettingsDialog = null;

function obtenerDialogoAjustesChat() {
  if (chatSettingsDialog?.isConnected) return chatSettingsDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "chat-settings-dialog";
  dialog.className = "ui-dialog";
  dialog.setAttribute("closedby", "any");
  dialog.setAttribute("aria-labelledby", "chat-settings-title");
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <h2 class="ui-dialog-title" id="chat-settings-title">${esc(t("chat.settings_title"))}</h2>
        </div>
        <button type="button" class="btn-icon" data-chat-settings-action="close" aria-label="${esc(t("chat.skill_cancel"))}" autofocus>${icon("close")}</button>
      </div>
      <div class="ui-dialog-body chat-settings-body" id="ajustes-chat-body"></div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelector("[data-chat-settings-action='close']")?.addEventListener("click", cerrarModalAjustesChat);
  activarCierreExteriorDialogo(dialog);
  chatSettingsDialog = dialog;
  return dialog;
}

function cerrarModalAjustesChat() {
  if (chatSettingsDialog?.open) chatSettingsDialog.close("dismiss");
}

async function abrirAjustesChat() {
  let ajustesFilas = [], skills = [], configFilas = [];
  try {
    [ajustesFilas, skills, configFilas] = await Promise.all([
      api("/chat-ajustes"), api("/skills"), api("/configuracion").catch(() => []),
    ]);
    chatSkillsCache = skills;
  } catch (e) {
    toast(tError(e.message), true);
    return;
  }
  chatAjustesCache = {};
  ajustesFilas.forEach((a) => { chatAjustesCache[a.clave] = a; });
  chatAgentesConfigCache = {};
  (configFilas || []).filter((c) => CLAVES_AGENTES_AVANZADAS.includes(c.clave))
    .forEach((c) => { chatAgentesConfigCache[c.clave] = c; });

  const dialog = obtenerDialogoAjustesChat();
  renderAjustesChat();
  if (!dialog.open) dialog.showModal();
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
      <textarea class="input code chat-settings-prompt" id="ajuste-prompt-personalizado" placeholder="${esc(t("chat.settings_custom_prompt_placeholder"))}">${esc(prompt)}</textarea>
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
    <input type="file" id="skill-file-input" class="visually-hidden" accept=".md,text/markdown,text/plain" data-chat-settings-action="import-skill" />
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

function actualizarDialogoAjustesChat() {
  const dialog = chatSettingsDialog;
  if (!dialog?.open) return;
  const title = dialog.querySelector("#chat-settings-title");
  const close = dialog.querySelector("[data-chat-settings-action='close']");
  if (title) title.textContent = t("chat.settings_title");
  if (close) close.setAttribute("aria-label", t("chat.skill_cancel"));
  renderAjustesChat();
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
  return chatSkillsCache.map((s) => `
    <div class="panel-card chat-skill-row">
      <div class="chat-skill-copy">
        <div class="chat-skill-name">${esc(s.nombre)}</div>
        ${s.descripcion ? `<div class="chat-skill-description">${esc(s.descripcion)}</div>` : ""}
      </div>
      <div class="chat-skill-actions">
        <label class="switch-line chat-skill-switch">
          <input type="checkbox" data-skill-toggle="${s.id}" ${s.activa ? "checked" : ""} aria-label="${s.activa ? esc(t("chat.skill_activated")) : esc(t("chat.skill_deactivated"))}" />
          <span class="switch" aria-hidden="true"></span>
        </label>
        <a class="btn-icon" href="/api/skills/${s.id}/descargar" aria-label="${esc(t("chat.skill_download_btn"))}">${icon("download")}</a>
        <button type="button" class="btn-icon" data-skill-edit="${s.id}" aria-label="${esc(t("chat.skill_edit_btn"))}">${icon("pencil")}</button>
        <button type="button" class="btn-icon" data-skill-delete="${s.id}" aria-label="${esc(t("chat.skill_delete_btn"))}">${icon("trash")}</button>
      </div>
    </div>
  `).join("");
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
    toast(tError(e.message), true);
  }
}

async function alternarSkill(id, activa) {
  try {
    await api(`/skills/${id}`, { method: "PATCH", body: JSON.stringify({ activa }) });
    chatSkillsCache = await api("/skills");
    toast(activa ? t("chat.skill_activated") : t("chat.skill_deactivated"));
  } catch (e) {
    toast(tError(e.message), true);
    chatSkillsCache = await api("/skills");
    const lista = document.getElementById("lista-skills");
    if (lista) {
      lista.innerHTML = renderListaSkills();
      conectarControlesSkills();
    }
  }
}

async function borrarSkill(id) {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("chat.skill_delete_confirm"),
    detalle: t("confirm.irreversible"),
    confirmar: t("ui.eliminar"),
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
    toast(tError(e.message), true);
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
    titulo: t("chat.import_skill_title"),
    etiqueta: t("chat.skill_nombre"),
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
    toast(tError(err.message), true);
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
  } catch (e) { toast(tError(e.message), true); }
}

async function guardarPromptPersonalizadoChat() {
  const valor = document.getElementById("ajuste-prompt-personalizado").value;
  try {
    await api("/chat-ajustes/prompt_personalizado", { method: "PUT", body: JSON.stringify({ valor }) });
    toast(t("chat.settings_save_prompt"));
  } catch (e) {
    toast(tError(e.message), true);
  }
}

async function guardarSkillsActivadas() {
  const on = document.getElementById("ajuste-skills-activadas").checked;
  try {
    await api("/chat-ajustes/skills_activadas", { method: "PUT", body: JSON.stringify({ valor: on ? "1" : "0" }) });
    toast(on ? t("chat.skill_activated") : t("chat.skill_deactivated"));
  } catch (e) {
    toast(tError(e.message), true);
  }
}

var chatDocumentsDialog = null;
var chatDocumentsChatId = null;

function obtenerDialogoDocumentosChat() {
  if (chatDocumentsDialog?.isConnected) return chatDocumentsDialog;

  const dialog = document.createElement("dialog");
  dialog.id = "chat-documents-dialog";
  dialog.className = "ui-dialog ui-dialog-narrow";
  dialog.setAttribute("closedby", "any");
  dialog.setAttribute("aria-labelledby", "chat-documents-title");
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <h2 class="ui-dialog-title" id="chat-documents-title">${esc(t("chat.docs_title"))}</h2>
        </div>
        <div class="chat-documents-actions">
          <button type="button" class="btn btn-outline" data-chat-documents-action="delete-all">${icon("trash")}${esc(t("chat.docs_delete_btn"))}</button>
          <button type="button" class="btn-icon" data-chat-documents-action="close" aria-label="${esc(t("chat.prompt_cancel"))}" autofocus>${icon("close")}</button>
        </div>
      </div>
      <div class="ui-dialog-body chat-documents-body" id="chat-documents-body"></div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.querySelector("[data-chat-documents-action='close']")?.addEventListener("click", cerrarModalDocumentos);
  dialog.querySelector("[data-chat-documents-action='delete-all']")?.addEventListener("click", () => {
    if (chatDocumentsChatId) borrarTodosArchivosChat(chatDocumentsChatId);
  });
  activarCierreExteriorDialogo(dialog);
  chatDocumentsDialog = dialog;
  return dialog;
}

function cerrarModalDocumentos() {
  if (chatDocumentsDialog?.open) chatDocumentsDialog.close("dismiss");
}

function actualizarDialogoDocumentosChat() {
  const dialog = chatDocumentsDialog;
  if (!dialog?.open) return;
  const title = dialog.querySelector("#chat-documents-title");
  const close = dialog.querySelector("[data-chat-documents-action='close']");
  const deleteAll = dialog.querySelector("[data-chat-documents-action='delete-all']");
  if (title) title.textContent = t("chat.docs_title");
  if (close) close.setAttribute("aria-label", t("chat.prompt_cancel"));
  if (deleteAll) deleteAll.innerHTML = `${icon("trash")}${esc(t("chat.docs_delete_btn"))}`;
}

function renderDocumentosChat(archivos, chatId) {
  const body = document.getElementById("chat-documents-body");
  const deleteAll = chatDocumentsDialog?.querySelector("[data-chat-documents-action='delete-all']");
  if (deleteAll) deleteAll.hidden = !archivos.length;
  if (!body) return;

  body.innerHTML = archivos.length
    ? archivos.map((a) => `
        <div class="chat-document-row">
          <span class="chat-document-icon" aria-hidden="true">${icon(a.origen === "user" ? "paperclip" : "document")}</span>
          <div class="chat-document-copy">
            <div class="chat-document-name">${esc(a.nombre_archivo)}</div>
            <div class="chat-document-meta">${a.origen === "user" ? t("chat.docs_user_uploaded") : t("chat.docs_ai_generated")} · ${new Date(a.creado_en).toLocaleString()}</div>
          </div>
          <button type="button" class="btn btn-outline chat-document-download" data-descarga-url="${esc(a.url)}" data-descarga-nombre="${esc(a.nombre_archivo)}">${icon("download")}${t("chat.docs_download_btn")}</button>
          <button type="button" class="btn-icon chat-document-delete" data-chat-document-delete="${a.id}" aria-label="${esc(t("chat.docs_delete_btn"))}">${icon("trash")}</button>
        </div>
      `).join("")
    : `<div class="hint chat-empty-inline">${esc(t("chat.docs_empty"))}</div>`;

  body.querySelectorAll("[data-chat-document-delete]").forEach((button) => {
    button.addEventListener("click", () => borrarArchivoChat(Number(button.getAttribute("data-chat-document-delete")), chatId));
  });
}

async function verDocumentosChat(chatId) {
  let archivos;
  try {
    archivos = await api(`/chat/chats/${chatId}/archivos`);
  } catch (e) {
    toast(tError(e.message), true);
    return;
  }

  chatDocumentsChatId = chatId;
  const dialog = obtenerDialogoDocumentosChat();
  renderDocumentosChat(archivos, chatId);
  if (!dialog.open) dialog.showModal();
}

async function borrarTodosArchivosChat(chatId) {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("chat.docs_delete_all"),
    detalle: t("confirm.irreversible"),
    confirmar: t("ui.eliminar"),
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
    toast(tError(e.message), true);
  }
}

async function borrarArchivoChat(id, chatId) {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("chat.docs_delete_one"),
    detalle: t("confirm.irreversible"),
    confirmar: t("ui.eliminar"),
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
    toast(tError(e.message), true);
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
    btn.onclick = () => {
      chatArchivosPendientes.splice(Number(btn.getAttribute("data-i")), 1);
      pintarAdjuntosPendientes();
    };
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
      cont.innerHTML = `<div class="hint chat-empty-inline">${t("chat.escribi_primero")}</div>`;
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
    cont.innerHTML = emptyState(t("chat.search_failed", { err: e.message }));
  }
}

function autoEnvolverCodigoCrudo(texto) {
  const t = (texto || "").trim();
  if (!t) return texto;
  if (/```/.test(t)) return texto;
  if (/^<!doctype\s+html/i.test(t) || /^<html[\s>]/i.test(t)) {
    return "```html\n" + t + "\n```";
  }
  if (/^<svg[\s>]/i.test(t)) {
    return "```svg\n" + t + "\n```";
  }
  const etiquetas = (t.match(/<\/?[a-z][a-z0-9]*[\s>]/gi) || []).length;
  if (etiquetas >= 6 && t.length > 150) {
    return "```html\n" + t + "\n```";
  }
  if (/^[\{\[]/.test(t) && /[\}\]]\s*$/.test(t)) {
    try {
      JSON.parse(t);
      return "```json\n" + t + "\n```";
    } catch { /* no es JSON válido */ }
  }
  const esCSS = /^\s*[.#]?[a-zA-Z@][^{}\n]*\{[\s\S]*:[^{}]*[\s\S]*\}/.test(t);
  const pareceJS = /^\s*(const|let|var|function|async|class|import|export|return|if|for|while|switch)\b/.test(t);
  if (esCSS && !pareceJS && t.length >= 15) {
    return "```css\n" + t + "\n```";
  }
  return texto;
}

function renderBurbujaChat(m, ultimoAssistantId) {
  const clase = m.role === "user" ? "user" : m.role === "sistema" ? "sistema" : "assistant";
  const partesMeta = [];
  if (m.role === "assistant" && m.proveedor) {
    partesMeta.push(esc(m.proveedor));
  }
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
        <button class="btn-icon" data-accion="copiar" data-id="${m.id}" aria-label="${t("chat.msg_copy")}">${icon("copy")}</button>
        ${esUltimo ? `<button class="btn-icon" data-accion="regenerar" data-id="${m.id}" aria-label="${t("chat.msg_regenerate")}">${icon("refresh")}</button>` : ""}
        ${esUltimo ? `<button class="btn-icon" data-accion="continuar" data-id="${m.id}" aria-label="${t("chat.msg_continue")}">${icon("play")}</button>` : ""}
      </div>
    `;
  } else if (m.role === "user") {
    acciones = `
      <div class="msg-acciones">
        <button class="btn-icon" data-accion="editar" data-id="${m.id}" aria-label="${t("chat.msg_edit")}">${icon("pencil")}</button>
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

    if (accion === "copiar") {
      btn.onclick = () => copiarMensaje(mensaje.content);
    } else if (accion === "editar") {
      btn.onclick = () => abrirEditorMensaje(mensaje);
    } else if (accion === "regenerar") {
      btn.onclick = () => regenerarRespuesta(id);
    } else if (accion === "continuar") {
      btn.onclick = () => continuarDesde(id);
    }
  });
}

async function copiarMensaje(texto) {
  try {
    await navigator.clipboard.writeText(texto);
    toast(t("chat.copied"));
  } catch {
    const ta = document.createElement("textarea");
    ta.value = texto;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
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
    <textarea class="input chat-message-editor" id="edit-msg-${mensaje.id}" aria-label="${esc(t("chat.msg_edit"))}">${esc(mensaje.content)}</textarea>
    <div class="form-actions chat-message-editor-actions">
      <button type="button" class="btn btn-primary btn-sm" id="edit-guardar-${mensaje.id}">${esc(t("chat.msg_save_edit"))}</button>
      <button type="button" class="btn btn-outline btn-sm" id="edit-cancelar-${mensaje.id}">${esc(t("chat.msg_cancel_edit"))}</button>
    </div>
  `;

  document.getElementById(`edit-cancelar-${mensaje.id}`).onclick = () => {
    bubbleDiv.innerHTML = htmlOriginal;
    delete burbuja.dataset.editando;
  };

  document.getElementById(`edit-guardar-${mensaje.id}`).onclick = async () => {
    const nuevo = document.getElementById(`edit-msg-${mensaje.id}`).value.trim();
    if (!nuevo) { toast(t("chat.msg_empty"), true); return; }
    if (nuevo === mensaje.content.trim()) {
      toast(t("chat.msg_no_change"), true);
      return;
    }
    delete burbuja.dataset.editando;
    await rehacerDesde(mensaje.id, nuevo, false);
  };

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

async function rehacerDesde(desdeMensajeId, nuevoContenido, esContinuar) {
  if (chatEnviando) return;
  if (!chatActualId) return;

  chatEnviando = true;
  anunciarEstadoChat(t("chat.pensando"));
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

  btn.innerHTML = `${icon("stopCircle")}${t("chat.btn_cortar")}`;
  btn.classList.remove("btn-primary");
  btn.classList.add("btn-danger");
  btn.disabled = false;
  chatStreamAbort = new AbortController();
  btn.onclick = () => {
    if (chatStreamAbort) {
      chatPausaPendiente = true;
      chatStreamAbort.abort();
    }
  };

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
        } else if (ev.type && ev.type.startsWith("agente_")) {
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
      toast(tError(e.message), true);
    }
  } finally {
    chatStreamAbort = null;
    chatEnviando = false;
    btn.innerHTML = btnEnviarOriginal;
    btn.classList.remove("btn-danger");
    btn.classList.add("btn-primary");
    btn.disabled = false;
    btn.onclick = enviarMensajeChat;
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
    } catch (e) { _mensajeSistemaChat(tError(e.message)); }
    return true;
  }
  if (cmd === "equipo") {
    try {
      const eq = await api(`/chat/chats/${chatActualId}/equipo`);
      _mensajeSistemaChat(t("chat.cmd.equipo", {
        n: (eq.subagentes || []).length, p: (eq.propuestas || []).length,
      }));
    } catch (e) { _mensajeSistemaChat(tError(e.message)); }
    return true;
  }
  if (cmd === "espacio") {
    const id = Number(arg);
    if (!Number.isInteger(id) || id <= 0) { _mensajeSistemaChat(t("chat.cmd.espacio_invalido")); return true; }
    try {
      await api(`/chat/chats/${chatActualId}`, { method: "PATCH", body: JSON.stringify({ espacioId: id }) });
      _mensajeSistemaChat(t("chat.cmd.espacio_ok"));
    } catch (e) { _mensajeSistemaChat(tError(e.message)); }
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
    } catch (e) { _mensajeSistemaChat(tError(e.message)); }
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
  btn.innerHTML = `${icon("stopCircle")}${t("chat.btn_cortar")}`;
  btn.classList.remove("btn-primary");
  btn.classList.add("btn-danger");
  btn.disabled = false;
  chatStreamAbort = new AbortController();
  btn.onclick = () => {
    if (chatStreamAbort) {
      chatPausaPendiente = true;
      chatStreamAbort.abort();
    }
  };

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
        } else if (ev.type && ev.type.startsWith("agente_")) {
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
      toast(tError(e.message), true);
    }
  } finally {
    chatStreamAbort = null;
    chatEnviando = false;
    btn.innerHTML = btnEnviarOriginal;
    btn.classList.remove("btn-danger");
    btn.classList.add("btn-primary");
    btn.disabled = false;
    btn.onclick = enviarMensajeChat;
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
// MICRÓFONO — dictado por voz en vivo con MediaRecorder + Whisper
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
async function cargarOpcionesGrabacionChat() {
  const [silencio, grabacion] = await Promise.all([
    opcionUI("SILENCIO_MAX_SEGUNDOS", "2"),
    opcionUI("GRABACION_MAX_SEGUNDOS", "60"),
  ]);
  const segundosSilencio = Number(silencio);
  const segundosGrabacion = Number(grabacion);
  if (Number.isFinite(segundosSilencio)) {
    SILENCIO_AUTOSTOP_MS = Math.max(0.5, Math.min(60, segundosSilencio)) * 1000;
  }
  if (Number.isFinite(segundosGrabacion)) {
    GRABACION_MAXIMA_MS = Math.max(1, Math.min(600, segundosGrabacion)) * 1000;
  }
}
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
      toast(t("chat.mic_access_error", { err: err.message }), true);
    }
  }
}

async function procesarChunk(blob, tipoMime, stream) {
  chatChunkEnCurso = true;
  chatTranscribiendo = true;
  const btn = document.getElementById("chat-btn-mic");
  if (btn) btn.classList.add("transcribiendo");
  actualizarBotonMic();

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
    toast(tError(e.message), true);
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
    const htmlCrudo = marked.parse(texto || "", {
      breaks: true,
      gfm: true,
    });
    return DOMPurify.sanitize(htmlCrudo, {
      ADD_ATTR: ["target", "rel"],
    });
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

    const nombrePreview = generarNombreArchivo(
      codigoTexto, lenguajeReal, "xxxxx", nombreSugerido
    );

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
    btnDescargar.innerHTML = `${icon("download")}${t("chat.code_download")} <span class="visually-hidden">${esc(nombrePreview)}</span>`;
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
  const observer = new MutationObserver((mutaciones) => {
    const cont = document.getElementById("chat-messages");
    if (cont) decorarBloquesCodigo(cont);
    const cambioEnChat = mutaciones.some((mutacion) => {
      const nodo = mutacion.target?.nodeType === 1 ? mutacion.target : mutacion.target?.parentElement;
      return nodo?.closest?.("#chat-messages");
    });
    if (cambioEnChat) programarChequeoNuevoMensaje();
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

  // Los diálogos nativos gestionan Escape, foco contenido y retorno al
  // invocador. No se duplica ese comportamiento con atajos globales.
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
    if (document.getElementById("chat-pausa-panel")) {
      e.preventDefault();
      cerrarPanelPausa();
      return;
    }
    if (document.getElementById("chat-find-bar")) {
      e.preventDefault();
      cerrarBarraBusquedaChat();
      return;
    }
    if (chatStreamAbort) {
      e.preventDefault();
      chatStreamAbort.abort();
    } else if (chatMicEscuchando) {
      e.preventDefault();
      cancelarMicChat();
    }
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
  if (!("Notification" in window)) return;
  if (document.visibilityState === "visible") return;
  try {
    if (Notification.permission === "default") {
      const r = await Notification.requestPermission();
      if (r !== "granted") return;
    }
    if (Notification.permission !== "granted") return;
    new Notification(titulo || "Vexi", {
      body: (cuerpo || "").slice(0, 120),
      icon: "/images/logo.svg",
      silent: false,
    });
  } catch { /* nada */ }
}

async function pedirPermisoNotificacionesSiFalta() {
  if (!("Notification" in window)) return;
  if (Notification.permission !== "default") return;
  try {
    await Notification.requestPermission();
  } catch { /* nada */ }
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
    <button class="btn-icon" id="chat-pausa-cerrar" aria-label="${t("chat.pause_discard")}">${icon("close")}</button>
  `;
  composer.parentNode.insertBefore(panel, composer);

  document.getElementById("chat-pausa-cerrar").onclick = () => cerrarPanelPausa();

  document.getElementById("chat-pausa-editar").onclick = () => {
    cerrarPanelPausa();
    if (!idUser) return;
    const burbujaUser = cont.querySelector(`.msg.user[data-msg-id="${idUser}"] .msg-bubble`);
    const contenido = (burbujaUser?.innerText || "").trim();
    if (!contenido) {
      toast(t("chat.pause_no_recover"), true);
      return;
    }
    abrirEditorMensaje({ id: idUser, content: contenido });
  };

  document.getElementById("chat-pausa-continuar").onclick = () => {
    cerrarPanelPausa();
    continuarDesde(idAssistant);
  };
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
    toast(tError(e.message), true);
  }
}

function actualizarBotonPensamiento() {
  const btn = document.getElementById("chat-btn-pensamiento");
  if (!btn) return;
  const chatInfo = chatsCache.find((c) => c.id === chatActualId);
  const activo = chatInfo && chatInfo.modo_pensamiento === 1;
  btn.classList.toggle("mode-active", activo);
  btn.setAttribute("aria-label", activo ? t("chat.thought_active") : t("chat.thought_inactive"));
  btn.setAttribute("aria-pressed", activo ? "true" : "false");
}

// ==================================================================
// VENTANA FLOTANTE
// ==================================================================
async function desplegarChat() {
  if (!chatActualId) return;
  try {
    const r = await api("/windows-chat/abrir", {
      method: "POST",
      body: JSON.stringify({ chatId: chatActualId }),
    });
    if (r.yaViva) {
      toast(t("chat.deploy_already"));
    } else {
      toast(t("chat.deploy_opening"));
    }
    setTimeout(refrescarEstadoDesplegado, 1200);
    iniciarPollDesplegado();
  } catch (e) {
    toast(t("chat.deploy_error", { err: tError(e.message) }), true);
  }
}

async function volverAlChatComun() {
  try {
    await api("/windows-chat/cerrar", { method: "POST", body: JSON.stringify({}) });
  } catch (e) {
    console.warn(t("chat.dev.cerrar"), e);
  }
  chatDesplegado = false;
  detenerPollDesplegado();
  if (chatActualId) {
    await abrirChat(chatActualId);
  } else {
    renderChatVacio();
  }
}

async function refrescarEstadoDesplegado() {
  try {
    const r = await api("/windows-chat/estado");
    const estabaDesplegado = chatDesplegado;
    chatDesplegado = !!r.viva;

    if (chatDesplegado && !estabaDesplegado) {
      pintarCartelDesplegado();
    } else if (!chatDesplegado && estabaDesplegado) {
      detenerPollDesplegado();
      if (chatActualId) await abrirChat(chatActualId);
    }
  } catch {
    // Si el endpoint falla, no hacemos nada.
  }
}

function iniciarPollDesplegado() {
  detenerPollDesplegado();
  chatPollDesplegado = setInterval(refrescarEstadoDesplegado, 3000);
}

function detenerPollDesplegado() {
  if (chatPollDesplegado) {
    clearInterval(chatPollDesplegado);
    chatPollDesplegado = null;
  }
}

function pintarCartelDesplegado() {
  const main = document.getElementById("chat-main");
  if (!main) return;
  main.innerHTML = `
    <div class="empty-state chat-deployed-state">
      ${icon("monitor")}
      <div class="chat-deployed-title">${esc(t("chat.deployed_title"))}</div>
      <div class="chat-deployed-description">${esc(t("chat.deployed_desc"))}</div>
      <button type="button" class="btn btn-primary" id="chat-deployed-back">
        ${icon("home")}${esc(t("chat.deployed_back"))}
      </button>
    </div>
  `;
  main.querySelector("#chat-deployed-back")?.addEventListener("click", volverAlChatComun);
}
// ============================================================
// AGENTES EN EL CHAT — renderizado de eventos (manejarEventoAgente)
// ============================================================
var chatAgentePasos = [];
var chatAgenteTareaActual = null;

// ── Modales del agente (paridad con la ventana flotante) ──────────
var chatAgentDialog = null;
var chatAgentDialogTitle = "";

function _panelAgenteChat(titulo) {
  if (!chatAgentDialog?.isConnected) {
    const dialog = document.createElement("dialog");
    dialog.id = "chat-agent-dialog";
    dialog.className = "ui-dialog";
    dialog.setAttribute("closedby", "any");
    dialog.setAttribute("aria-labelledby", "chat-agent-dialog-title");
    dialog.innerHTML = `
      <div class="ui-dialog-card">
        <div class="ui-dialog-head">
          <div class="ui-dialog-copy">
            <h2 class="ui-dialog-title" id="chat-agent-dialog-title"></h2>
          </div>
          <button type="button" class="btn-icon" data-chat-agent-close aria-label="${esc(t("chat.agente.cerrar"))}" autofocus>${icon("close")}</button>
        </div>
        <div class="ui-dialog-body agente-modal-body" id="chat-agent-dialog-body"></div>
      </div>`;
    document.body.appendChild(dialog);
    dialog.querySelector("[data-chat-agent-close]")?.addEventListener("click", () => dialog.close("dismiss"));
    activarCierreExteriorDialogo(dialog);
    chatAgentDialog = dialog;
  }

  const title = chatAgentDialog.querySelector("#chat-agent-dialog-title");
  const body = chatAgentDialog.querySelector("#chat-agent-dialog-body");
  chatAgentDialogTitle = titulo;
  if (title) title.textContent = titulo;
  if (body) body.replaceChildren();
  if (!chatAgentDialog.open) chatAgentDialog.showModal();
  return body;
}

function actualizarDialogoAgenteChat() {
  const dialog = chatAgentDialog;
  if (!dialog?.open) return;
  const title = dialog.querySelector("#chat-agent-dialog-title");
  const close = dialog.querySelector("[data-chat-agent-close]");
  if (title && chatAgentDialogTitle) title.textContent = chatAgentDialogTitle;
  if (close) close.setAttribute("aria-label", t("chat.agente.cerrar"));
}

async function verEquipoChatPanel(chatId) {
  const body = _panelAgenteChat(t("chat.agente.equipo_titulo"));
  body.innerHTML = cargandoSkeleton();
  try {
    const datos = await api(`/chat/chats/${chatId}/equipo`);
    if (!chatAgentDialog?.open) return;
    body.replaceChildren();
    const titulo = document.createElement("div");
    titulo.className = "agente-seccion-titulo";
    titulo.textContent = t("chat.agente.equipo_principal");
    body.appendChild(titulo);
    const principal = datos?.principal || { nombre: "Vexi", estado: "activo" };
    const filaP = document.createElement("div");
    filaP.className = "agente-fila";
    filaP.textContent = `${principal.nombre || "Vexi"} · ${principal.estado || t("chat.agente.activo")}`;
    body.appendChild(filaP);
    const titulo2 = document.createElement("div");
    titulo2.className = "agente-seccion-titulo";
    titulo2.textContent = t("chat.agente.equipo_subagentes");
    body.appendChild(titulo2);
    const subs = datos?.subagentes || [];
    if (!subs.length) {
      const vacio = document.createElement("div");
      vacio.className = "hint";
      vacio.textContent = t("chat.agente.equipo_vacio");
      body.appendChild(vacio);
    }
    for (const s of subs) {
      const id = Number(s.id);
      const fila = document.createElement("div");
      fila.className = "agente-fila";
      const info = document.createElement("div");
      info.style.cssText = "flex:1;min-width:0";
      const nombre = document.createElement("div");
      nombre.style.fontWeight = "600";
      nombre.textContent = s.nombre || t("chat.agente.sin_nombre", { id: s.id });
      const sub = document.createElement("div");
      sub.className = "agente-sub";
      sub.textContent = [s.estado, s.tarea ? String(s.tarea).slice(0, 100) : null].filter(Boolean).join(" · ");
      info.append(nombre, sub);
      fila.appendChild(info);
      if (Number.isInteger(id) && id > 0) {
        for (const [accion, clave, ruta, metodo] of [
          ["detener", "chat.agente.detener", `/chat/tareas/${id}/cancelar`, "POST"],
          ["eliminar", "chat.agente.eliminar", `/chat/subagentes/${id}`, "DELETE"],
        ]) {
          const b = document.createElement("button");
          b.className = "btn btn-outline btn-sm";
          b.textContent = t(clave);
          b.addEventListener("click", async () => {
            try {
              await api(ruta, { method: metodo, body: metodo === "POST" ? "{}" : undefined });
              toast(t(clave));
              verEquipoChatPanel(chatId);
            } catch (e) { toast(tError(e.message), true); }
          });
          fila.appendChild(b);
        }
      }
      body.appendChild(fila);
    }
  } catch (e) {
    body.textContent = e.message;
  }
}

async function verArbolEspacioChatPanel() {
  if (!chatEspacioActualId) {
    toast(t("chat.agente.sin_espacio"), true);
    return;
  }
  const body = _panelAgenteChat(t("chat.agente.archivos"));
  body.innerHTML = cargandoSkeleton();
  try {
    const datos = await api(`/chat/espacios/${chatEspacioActualId}/arbol`);
    if (!chatAgentDialog?.open) return;
    body.replaceChildren();
    const entradas = datos.entradas || [];
    if (!entradas.length) {
      body.textContent = t("chat.agente.archivos_vacio");
      return;
    }
    for (const e of entradas) {
      const fila = document.createElement("div");
      fila.className = "agente-archivo-fila" + (e.tipo === "directo" ? " carpeta" : "");
      const icono = document.createElement("span");
      icono.className = "agente-archivo-icon";
      icono.innerHTML = icon(e.tipo === "directo" ? "folder" : "document");
      const ruta = document.createElement("span");
      ruta.textContent = e.ruta;
      fila.append(icono, ruta);
      body.appendChild(fila);
    }
  } catch (e) {
    body.textContent = e.message;
  }
}

function _agenteContenedorPasos(cont) {
  let el = document.getElementById("chat-agente-pasos");
  if (el) return el;
  el = document.createElement("div");
  el.id = "chat-agente-pasos";
  el.className = "chat-agente-pasos";
  if (cont) cont.appendChild(el);
  else {
    const msgs = document.getElementById("chat-messages");
    if (msgs) msgs.appendChild(el);
  }
  return el;
}

function manejarEventoAgente(ev, cont) {
  if (!ev || !ev.type) return;
  const c = cont || document.getElementById("chat-messages");
  if (ev.type === "agente_estado") {
    chatAgenteTareaActual = ev.tareaId;
    chatAgentePasos = [];
    const box = _agenteContenedorPasos(c);
    box.innerHTML = "";
    const h = document.createElement("div");
    h.className = "chat-agente-estado";
    h.textContent = t(ev.estado === "en_cola" ? "chat.agente.iniciando" : "chat.agente.estado");
    box.appendChild(h);
  } else if (ev.type === "agente_plan") {
    chatUltimoPlan = Array.isArray(ev.items) ? ev.items : [];
    const box = _agenteContenedorPasos(c);
    // Reutilizar la lista: el plan se reenvía en cada paso y appending
    // una <ul> nueva duplicaba el plan en pantalla.
    let ul = box.querySelector("ul.chat-agente-plan");
    if (!ul) {
      ul = document.createElement("ul");
      ul.className = "chat-agente-plan";
      box.appendChild(ul);
    }
    ul.replaceChildren();
    (ev.items || []).forEach((it) => {
      const li = document.createElement("li");
      const hecho = it.estado === "hecho";
      li.className = hecho ? "hecho" : "pendiente";

      const estado = document.createElement("span");
      estado.className = "sr-only";
      estado.textContent = t(hecho ? "chat.agente.hecho" : "chat.agente.pendiente");
      li.appendChild(estado);

      const marcador = document.createElement("span");
      marcador.className = "chat-agente-plan-marker";
      marcador.innerHTML = icon(hecho ? "circleCheck" : "circle");
      li.appendChild(marcador);

      li.appendChild(document.createTextNode(it.texto || ""));
      ul.appendChild(li);
    });
  } else if (ev.type === "agente_paso") {
    const box = _agenteContenedorPasos(c);
    const card = document.createElement("div");
    card.className = "chat-agente-paso" + (ev.ok ? "" : " chat-agente-paso-error");
    const titulo = document.createElement("div");
    titulo.className = "chat-agente-paso-titulo";
    titulo.textContent = (ev.numero ? `#${ev.numero} · ` : "") +
      (ev.herramienta ? String(ev.herramienta).replace(/_/g, " ") : t("chat.agente.razonamiento")) +
      (ev.ok ? "" : " · " + t("chat.agente.paso_error"));
    const detalle = document.createElement("div");
    detalle.className = "chat-agente-paso-detalle";
    detalle.textContent = String(ev.resumen || "").slice(0, 400);
    card.appendChild(titulo);
    card.appendChild(detalle);
    box.appendChild(card);
    if (c && typeof c.scrollTop === "number") c.scrollTop = c.scrollHeight;
  } else if (ev.type === "agente_aprobacion") {
    const box = _agenteContenedorPasos(c);
    const id = Number(ev.aprobacionId);
    if (!Number.isInteger(id) || id <= 0) return;
    const card = document.createElement("div");
    card.className = "chat-agente-aprobacion";
    const txt = document.createElement("div");
    txt.textContent = t("chat.agente.aprobacion", { accion: ev.accion || "" }) +
      (ev.detalle ? " — " + String(ev.detalle).slice(0, 300) : "");
    card.appendChild(txt);
    const btns = document.createElement("div");
    btns.className = "chat-agente-aprobacion-btns";
    for (const [decision, clave, clase, toastClave] of [
      ["permitir", "chat.agente.permitir", "btn-primary", "chat.agente.permitido"],
      ["rechazar", "chat.agente.rechazar", "btn-outline", "chat.agente.rechazado"],
    ]) {
      const b = document.createElement("button");
      b.className = "btn " + clase + " btn-sm";
      b.textContent = t(clave);
      b.addEventListener("click", async () => {
        try {
          await api(`/chat/aprobaciones/${id}/decidir`, { method: "POST", body: JSON.stringify({ decision }) });
          card.remove();
          toast(t(toastClave));
        } catch (e) { toast(tError(e.message), true); }
      });
      btns.appendChild(b);
    }
    card.appendChild(btns);
    box.appendChild(card);
  } else if (ev.type === "agente_subagente") {
    const box = _agenteContenedorPasos(c);
    const card = document.createElement("div");
    card.className = "chat-agente-subagente";
    card.textContent = t("chat.agente.subagente", { sub: ev.nombre || "?" }) +
      (ev.estado ? " · " + ev.estado : "") + (ev.tarea ? " · " + String(ev.tarea).slice(0, 120) : "");
    box.appendChild(card);
  } else if (ev.type === "agente_propuesta") {
    const box = _agenteContenedorPasos(c);
    const id = Number(ev.propuestaId);
    if (!Number.isInteger(id) || id <= 0) return;
    const card = document.createElement("div");
    card.className = "chat-agente-propuesta";
    const txt = document.createElement("div");
    txt.textContent = t("chat.agente.propuesta", { titulo: ev.titulo || "?" }) +
      (ev.descripcion ? " — " + String(ev.descripcion).slice(0, 200) : "");
    card.appendChild(txt);
    const btns = document.createElement("div");
    btns.className = "chat-agente-aprobacion-btns";
    for (const [decision, clave, clase] of [
      ["aceptar", "chat.agente.aceptar", "btn-primary"],
      ["rechazar", "chat.agente.rechazar", "btn-outline"],
    ]) {
      const b = document.createElement("button");
      b.className = "btn " + clase + " btn-sm";
      b.textContent = t(clave);
      b.addEventListener("click", async () => {
        try {
          await api(`/chat/propuestas/${id}/decidir`, { method: "POST", body: JSON.stringify({ decision }) });
          card.remove();
          toast(t(clave));
        } catch (e) { toast(tError(e.message), true); }
      });
      btns.appendChild(b);
    }
    card.appendChild(btns);
    box.appendChild(card);
  } else if (ev.type === "agente_cambio" || ev.type === "agente_equipo") {
    const box = _agenteContenedorPasos(c);
    const card = document.createElement("div");
    card.className = "chat-agente-cambio";
    card.textContent = t("chat.agente.cambio", { accion: ev.accion || ev.resumen || "cambio" }) +
      (ev.ruta ? " · " + String(ev.ruta).slice(0, 160) : "");
    box.appendChild(card);
  } else if (ev.type === "agente_indexando") {
    const box = _agenteContenedorPasos(c);
    const card = document.createElement("div");
    card.className = "chat-agente-indexando";
    card.textContent = t("chat.agente.indexando", { hechos: ev.hechos || 0, total: ev.total || 0 });
    box.appendChild(card);
  }
}

/* Los diálogos viven fuera de la vista para conservar foco y contenido al
   cambiar de sección. Al cambiar de idioma se actualizan sin perder el
   trabajo que el usuario ya escribió. */
(function conectarChatAlCambioDeIdioma() {
  const anterior = window.onLanguageChange;
  window.onLanguageChange = function () {
    if (typeof anterior === "function") anterior();
    actualizarPreviewChat();
    actualizarDialogoPromptChat();
    actualizarDialogoAjustesChat();
    actualizarDialogoDocumentosChat();
    actualizarDialogoAgenteChat();
  };
})();

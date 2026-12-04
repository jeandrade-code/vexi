// ==================================================================
// CHAT COMPARTIDO — panel y ventana flotante
//
// Funciones compartidas que usaban chat.js y chat-core.js. Vive en el
// panel para que la ventana flotante la cargue por el proxy de window.py
// (/admin/app/conversacion/chat-comun.js). Si una función necesita
// comportamiento distinto en cada host, NO va acá: queda en su archivo
// (por ejemplo, abrirChat, que difiere entre panel y ventana).
//
// Se carga antes de chat.js / chat-core.js; las dependencias (t, api,
// esc, toast, constantes del chat) las define cada host.
// ==================================================================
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

function esLenguajePrevisualizable(lang) {
  return LENGUAJES_CON_PREVIEW.has((lang || "").toLowerCase());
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

async function limpiarPromptChat() {
  const ta = document.getElementById("prompt-chat-textarea");
  if (ta) ta.value = "";
  await guardarPromptChat();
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

function conectarControlesAjustesChat() {
  const cont = document.getElementById("ajustes-chat-body");
  if (!cont) return;
  cont.querySelector("[data-chat-settings-action='save-prompt']")?.addEventListener("click", guardarPromptPersonalizadoChat);
  cont.querySelector("[data-chat-settings-action='toggle-skills']")?.addEventListener("change", guardarSkillsActivadas);
  cont.querySelector("[data-chat-settings-action='new-skill']")?.addEventListener("click", () => abrirEditorSkill(null));
  cont.querySelector("[data-chat-settings-action='import-skill']")?.addEventListener("change", importarSkillDesdeArchivo);
  cont.querySelector("[data-chat-settings-action='save-agents']")?.addEventListener("click", guardarAgentesConfigAvanzada);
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

function pedirPermisoNotificaciones() {
  if (!("Notification" in window)) return;
}

async function pedirPermisoNotificacionesSiFalta() {
  if (!("Notification" in window)) return;
  if (Notification.permission !== "default") return;
  try { await Notification.requestPermission(); } catch { /* nada */ }
}

function cerrarPanelPausa() {
  document.getElementById("chat-pausa-panel")?.remove();
}

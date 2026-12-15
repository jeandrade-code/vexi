// ==================================================================
// CONSOLA — actividad en vivo + micrófono web con vúmetro y señal
// ==================================================================
var streamActividad = null;
var temporizadorReconexionActividad = null;
var intentosReconexionActividad = 0;
var generacionStreamActividad = 0;
var audioContext = null;
var analyser = null;
var microphoneStream = null;
var isListeningMic = false;
var micSolicitando = false;
var solicitudMicId = 0;
var speechRecognition = null;
var timerSenal = null;
var actividadRaw = [];
var modoVista = "normal"; // "normal" | "json" | "raw"
var cargaLogAvanzadoEnCurso = false;
var logAvanzadoCargado = false;
var envioPruebaEnCurso = false;
var accionReintentarPanel = null;
// El feed puede pausarse: los eventos se acumulan en actividadRaw y se
// pintan al reanudar, así no se pierde actividad mientras se lee.
var feedPausado = false;

function consolaTraducir(es, en) {
  return currentLang === "en" ? en : es;
}

function consolaEstadoSemantico(estado) {
  const id = String(estado || "").toLowerCase();
  if (id === "connected" || id === "success" || id === "ok") return "success";
  if (id === "offline" || id === "warn" || id === "warning") return "warn";
  if (id === "error" || id === "failed" || id === "failure") return "error";
  return "pending";
}

function consolaEstadoVisual(elemento, estado) {
  if (elemento) elemento.dataset.state = consolaEstadoSemantico(estado);
}

let wakewordsConsola = [];
let usarNombreWakeword = true;

async function cargarPalabrasWake() {
  try {
    const [wakewords, usarNombre] = await Promise.all([
      opcionUI("WAKEWORD_ACTIVA", "vexi"),
      opcionUIBool("USAR_NOMBRE_WAKEWORD", true),
    ]);
    wakewordsConsola = String(wakewords || "vexi")
      .split(/[|,]/)
      .map((x) => x.trim().toLowerCase().replace(/[_-]+/g, " "))
      .filter(Boolean);
    usarNombreWakeword = usarNombre;
  } catch {
    wakewordsConsola = ["vexi"];
    usarNombreWakeword = true;
  }
  if (!wakewordsConsola.length) wakewordsConsola = ["vexi"];
}

function mencionaWake(texto) {
  const lower = String(texto || "").toLowerCase();
  if (wakewordsConsola.some((w) => lower.includes(w))) return true;
  return usarNombreWakeword && nombreAsistente && lower.includes(String(nombreAsistente).toLowerCase());
}

async function vistaConsola() {
  await cargarPalabrasWake();
  setView(t("consola.title"), t("consola.lede"), `
    <div class="console-grid">
      <div class="signal-panel" id="panel-actividad" data-state="pending">
        <div class="panel-toolbar">
          <div class="panel-heading">
            <div class="title">${t("consola.actividad_title")}</div>
            <div class="console-connection" id="consola-conexion" data-state="pending">
              <span class="console-connection-dot" aria-hidden="true"></span>
              <span class="status-line" id="consola-conexion-texto" data-state="pending" role="status" aria-live="polite" aria-atomic="true">${esc(consolaTraducir("Conectando…", "Connecting…"))}</span>
              <button type="button" class="btn btn-ghost btn-xs" id="btn-reintentar-stream" hidden>${esc(t("cal.reintentar"))}</button>
            </div>
            <span class="status-line console-signal-status" id="consola-senal-actividad" data-state="pending" role="status" aria-live="polite" aria-atomic="true" hidden></span>
          </div>
          <div class="panel-toolbar-actions">
            <button type="button" class="btn-icon" id="btn-modo-json" aria-label="${esc(t("consola.tooltip_json"))}" aria-pressed="false">${icon("braces")}</button>
            <button type="button" class="btn-icon" id="btn-modo-avanzado" aria-label="${esc(t("consola.tooltip_raw"))}" aria-pressed="false">${icon("code")}</button>
            <button type="button" class="btn-icon" id="btn-pausar-feed" aria-label="${esc(t("consola.pausar_feed"))}" aria-pressed="false">${icon("pause")}</button>
            <button type="button" class="btn-icon" id="btn-limpiar-actividad" aria-label="${esc(t("ui.limpiar_actividad"))}">${icon("trash")}</button>
          </div>
        </div>
        <div class="console-panel-feedback" id="consola-panel-feedback" data-state="pending" hidden>
          <span id="consola-panel-estado" data-state="pending" role="status" aria-live="polite" aria-atomic="true"></span>
          <button type="button" class="btn btn-ghost btn-xs" id="btn-reintentar-panel" hidden>${esc(t("cal.reintentar"))}</button>
        </div>
        <div id="actividad-log" class="log-feed" role="log" aria-live="polite" aria-relevant="additions" aria-busy="true">${cargandoSkeleton(t("ui.cargando"))}</div>
      </div>

      <div class="signal-panel" id="panel-probar" data-state="pending">
        <div class="panel-toolbar">
          <div>
            <div class="title">${t("consola.entrada_title")}</div>
            <div class="status-line" id="status-mic-text" data-state="warn" role="status" aria-live="polite" aria-atomic="true">${t("consola.mic_inactivo")}</div>
            <span class="status-line console-signal-status" id="consola-senal-entrada" data-state="pending" aria-live="off" hidden></span>
          </div>
          <label class="voice-toggle">
            <input type="checkbox" id="voz-toggle" checked /> ${t("consola.voz_respuesta")}
          </label>
        </div>

        <div class="vu-meter">
          <div class="vu-meter-box">
            <div class="vu-label"><span>${t("consola.fuerza_voz")}</span><output id="vu-percent" for="vu-bar-fill">0%</output></div>
            <div class="vu-track">
              <progress id="vu-bar-fill" class="vu-fill" max="100" value="0" aria-label="${esc(t("consola.fuerza_voz"))}"></progress>
            </div>
          </div>
        </div>
        <div class="speaking-line" id="speaking-line" role="status" aria-live="polite"><span class="d" aria-hidden="true"></span>${t("consola.hablando")}</div>

        <div id="probar-log" class="log-feed short" role="log" aria-live="polite" aria-relevant="additions" aria-busy="false"></div>

        <form class="console-input-row" id="consola-form" aria-busy="false">
          <div class="input-line">
            <input type="text" id="probar-input" class="input" placeholder="${t("consola.input_placeholder")}" aria-label="${t("consola.input_label")}" />
            <button type="submit" class="btn btn-primary" id="probar-enviar">${icon("send")}${t("consola.btn_enviar")}</button>
          </div>
          <button type="button" class="btn btn-mic" id="btn-mic" data-state="warn" aria-pressed="false" aria-controls="status-mic-text">
            <span class="rec-dot" aria-hidden="true"></span><span id="btn-mic-text">${t("consola.btn_activar_mic")}</span>
          </button>
          <p class="console-operation-status" id="consola-envio-estado" data-state="pending" role="status" aria-live="polite" aria-atomic="true"></p>
        </form>
      </div>
    </div>
  `);

  document.getElementById("btn-modo-json").addEventListener("click", toggleModoJson);
  document.getElementById("btn-modo-avanzado").addEventListener("click", toggleModoAvanzado);
  document.getElementById("btn-pausar-feed").addEventListener("click", (evento) => {
    feedPausado = !feedPausado;
    const boton = evento.currentTarget;
    boton.setAttribute("aria-pressed", String(feedPausado));
    boton.setAttribute("aria-label", t(feedPausado ? "consola.reanudar_feed" : "consola.pausar_feed"));
    boton.innerHTML = icon(feedPausado ? "play" : "pause");
    if (!feedPausado) renderActividadCompleta();
  });
  document.getElementById("btn-limpiar-actividad").addEventListener("click", limpiarActividad);
  document.getElementById("btn-reintentar-stream").addEventListener("click", reintentarActividad);
  document.getElementById("btn-reintentar-panel").addEventListener("click", reintentarAccionPanel);
  document.getElementById("consola-form").addEventListener("submit", (event) => {
    event.preventDefault();
    enviarPrueba();
  });

  actualizarBotonesModo();
  if (modoVista === "raw") iniciarModoRaw();

  conectarActividad();
}

function activarSenal(modo) {
  const box1 = document.getElementById("panel-actividad");
  const box2 = document.getElementById("panel-probar");
  const estado1 = document.getElementById("consola-senal-actividad");
  const estado2 = document.getElementById("consola-senal-entrada");
  if (!box1 || !box2) return;

  if (timerSenal) clearTimeout(timerSenal);
  const paneles = [box1, box2];
  paneles.forEach((panel) => {
    panel.classList.remove("signal-wake", "signal-listening");
    panel.dataset.state = "pending";
  });
  [estado1, estado2].forEach((estado) => {
    if (!estado) return;
    estado.hidden = true;
    estado.textContent = "";
    estado.dataset.state = "pending";
  });

  if (modo === "wake") {
    paneles.forEach((panel) => {
      panel.classList.add("signal-wake");
      panel.dataset.state = "warn";
    });
    const mensaje = consolaTraducir("Palabra de activación detectada", "Activation word detected");
    [estado1, estado2].forEach((estado) => {
      if (!estado) return;
      estado.hidden = false;
      estado.dataset.state = "warn";
      estado.textContent = mensaje;
    });
    timerSenal = setTimeout(() => activarSenal(isListeningMic ? "listening" : "off"), 3200);
  } else if (modo === "listening") {
    paneles.forEach((panel) => {
      panel.classList.add("signal-listening");
      panel.dataset.state = "success";
    });
    const mensaje = consolaTraducir("Escuchando", "Listening");
    [estado1, estado2].forEach((estado) => {
      if (!estado) return;
      estado.hidden = false;
      estado.dataset.state = "success";
      estado.textContent = mensaje;
    });
  }
}

async function toggleMicrofono() {
  if (isListeningMic) { detenerMicrofono(); return; }
  if (micSolicitando) return;

  const id = ++solicitudMicId;
  let stream = null;
  micSolicitando = true;
  const btn = document.getElementById("btn-mic");
  const btnText = document.getElementById("btn-mic-text");
  const statusText = document.getElementById("status-mic-text");
  if (btn) {
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    btn.setAttribute("aria-pressed", "false");
    consolaEstadoVisual(btn, "pending");
  }
  if (statusText) {
    consolaEstadoVisual(statusText, "pending");
    statusText.textContent = consolaTraducir("Solicitando acceso al micrófono…", "Requesting microphone access…");
  }

  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(consolaTraducir("El navegador no permite acceder al micrófono.", "The browser cannot access the microphone."));
    }
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (id !== solicitudMicId || (typeof seccionActual !== "undefined" && seccionActual !== "consola")) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }

    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    analyser = audioContext.createAnalyser();
    microphoneStream = audioContext.createMediaStreamSource(stream);
    analyser.fftSize = 256;
    microphoneStream.connect(analyser);

    isListeningMic = true;
    if (btn) {
      btn.classList.add("listening");
      btn.setAttribute("aria-pressed", "true");
      consolaEstadoVisual(btn, "success");
    }
    if (btnText) btnText.textContent = t("consola.btn_detener_mic");
    if (statusText) {
      consolaEstadoVisual(statusText, "success");
      statusText.textContent = t("consola.mic_escuchando");
    }

    activarSenal("listening");
    iniciarVuMeter();
    iniciarReconocimientoVoz();
    toast(t("consola.mic_activado"));
  } catch (err) {
    if (stream) stream.getTracks().forEach(track => track.stop());
    if (id === solicitudMicId && statusText) {
      consolaEstadoVisual(statusText, "error");
      statusText.textContent = t("consola.mic_inactivo");
    }
    if (id === solicitudMicId && btn) consolaEstadoVisual(btn, "error");
    toast(t("consola.mic_error", { err: err.message }), true);
  } finally {
    if (id === solicitudMicId) {
      micSolicitando = false;
      if (btn) {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
      }
    }
  }
}

function detenerMicrofono() {
  solicitudMicId++;
  micSolicitando = false;
  if (speechRecognition) {
    speechRecognition.onend = null;
    try { speechRecognition.stop(); } catch { /* ya estaba detenido */ }
    speechRecognition = null;
  }
  if (microphoneStream) {
    microphoneStream.mediaStream?.getTracks().forEach(track => track.stop());
    microphoneStream = null;
  }
  if (audioContext) {
    try { audioContext.close(); } catch { /* ya estaba cerrado */ }
    audioContext = null;
  }
  analyser = null;
  isListeningMic = false;

  const btn = document.getElementById("btn-mic");
  const btnText = document.getElementById("btn-mic-text");
  const statusText = document.getElementById("status-mic-text");
  const fill = document.getElementById("vu-bar-fill");
  const percent = document.getElementById("vu-percent");

  if (btn) {
    btn.classList.remove("listening");
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    btn.setAttribute("aria-pressed", "false");
    consolaEstadoVisual(btn, "warn");
  }
  if (btnText) btnText.textContent = t("consola.btn_activar_mic");
  if (statusText) {
    consolaEstadoVisual(statusText, "warn");
    statusText.textContent = t("consola.mic_inactivo");
  }
  if (fill) {
    fill.value = 0;
    fill.setAttribute("aria-valuetext", "0%");
  }
  if (percent) percent.textContent = "0%";

  activarSenal("off");
}

// ==================================================================
// CONTROL GLOBAL DE LA ESCUCHA ACTIVA
// Lo expone como window.VexiApagaEscucha para que la UI del chat
// (pregunta post-tarea → "No, detener") pueda apagar la escucha.
// ==================================================================
function apagarEscuchaActiva() {
  try { detenerMicrofono(); } catch (e) { /* noop */ }
  try { if (typeof cancelarMicChat === "function") cancelarMicChat(); } catch (e) { /* noop */ }
}

window.VexiApagaEscucha = apagarEscuchaActiva;

function iniciarVuMeter() {
  const dataArray = new Uint8Array(analyser.frequencyBinCount);
  function loop() {
    if (!isListeningMic || !analyser) return;
    analyser.getByteFrequencyData(dataArray);
    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) sum += dataArray[i];
    const avg = sum / dataArray.length;
    const pct = Math.min(100, Math.round((avg / 128) * 100));
    const fill = document.getElementById("vu-bar-fill");
    const percent = document.getElementById("vu-percent");
    if (fill) {
      fill.value = pct;
      fill.setAttribute("aria-valuetext", `${pct}%`);
    }
    if (percent) percent.textContent = pct + "%";
    requestAnimationFrame(loop);
  }
  loop();
}

function iniciarReconocimientoVoz() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) { toast(t("consola.speech_no_soportada"), true); return; }

  speechRecognition = new SpeechRec();
  speechRecognition.continuous = true;
  speechRecognition.interimResults = true;
  speechRecognition.lang = currentLang === "es" ? "es-ES" : "en-US";

  speechRecognition.onresult = (ev) => {
    for (let i = ev.resultIndex; i < ev.results.length; ++i) {
      const trans = ev.results[i][0].transcript.trim();
      const lower = trans.toLowerCase();
      if (mencionaWake(lower)) activarSenal("wake");
      if (ev.results[i].isFinal) {
        const input = document.getElementById("probar-input");
        if (input) { input.value = trans; enviarPrueba(); }
      }
    }
  };
  speechRecognition.onend = () => {
    if (!isListeningMic || !speechRecognition) return;
    try { speechRecognition.start(); } catch { /* el motor ya está activo */ }
  };
  speechRecognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      const statusText = document.getElementById("status-mic-text");
      if (statusText) {
        consolaEstadoVisual(statusText, "error");
        statusText.textContent = t("consola.mic_inactivo");
      }
    }
  };
  try {
    speechRecognition.start();
  } catch {
    toast(t("consola.speech_no_soportada"), true);
  }
}

function actualizarEstadoConexion(estado, mensaje) {
  const conexion = document.getElementById("consola-conexion");
  const texto = document.getElementById("consola-conexion-texto");
  const reintentar = document.getElementById("btn-reintentar-stream");
  if (conexion) {
    conexion.dataset.state = consolaEstadoSemantico(estado);
  }
  if (texto) {
    consolaEstadoVisual(texto, estado);
    if (texto.textContent !== mensaje) texto.textContent = mensaje;
  }
  if (reintentar) reintentar.hidden = !["reconnecting", "offline", "error"].includes(estado);
}

function mostrarEstadoPanel(mensaje, esError = false, accion = null, estado = "pending") {
  const feedback = document.getElementById("consola-panel-feedback");
  const texto = document.getElementById("consola-panel-estado");
  const reintentar = document.getElementById("btn-reintentar-panel");
  if (!feedback || !texto) return;
  const estadoSemantico = esError
    ? "error"
    : (["pending", "warn", "error", "success"].includes(estado) ? estado : "pending");
  feedback.hidden = false;
  feedback.dataset.state = estadoSemantico;
  texto.dataset.state = estadoSemantico;
  if (texto.textContent !== mensaje) texto.textContent = mensaje;
  accionReintentarPanel = typeof accion === "function" ? accion : null;
  if (reintentar) reintentar.hidden = !accionReintentarPanel;
}

function ocultarEstadoPanel() {
  const feedback = document.getElementById("consola-panel-feedback");
  const texto = document.getElementById("consola-panel-estado");
  const reintentar = document.getElementById("btn-reintentar-panel");
  if (feedback) {
    feedback.hidden = true;
    feedback.dataset.state = "pending";
  }
  if (texto) {
    texto.dataset.state = "pending";
    texto.textContent = "";
  }
  if (reintentar) reintentar.hidden = true;
  accionReintentarPanel = null;
}

function reintentarAccionPanel() {
  const accion = accionReintentarPanel;
  accionReintentarPanel = null;
  if (accion) accion();
}

function programarReconexionActividad() {
  if (temporizadorReconexionActividad) clearTimeout(temporizadorReconexionActividad);
  const espera = Math.min(15000, 1000 * (2 ** Math.min(intentosReconexionActividad, 4)));
  intentosReconexionActividad++;
  actualizarEstadoConexion("reconnecting", consolaTraducir("Reconectando…", "Reconnecting…"));
  temporizadorReconexionActividad = setTimeout(() => {
    temporizadorReconexionActividad = null;
    if (typeof seccionActual !== "undefined" && seccionActual !== "consola") return;
    if (!document.getElementById("panel-actividad")) return;
    abrirStreamActividad();
  }, espera);
}

function abrirStreamActividad() {
  if (typeof seccionActual !== "undefined" && seccionActual !== "consola") return;
  if (!document.getElementById("panel-actividad")) return;
  if (temporizadorReconexionActividad) {
    clearTimeout(temporizadorReconexionActividad);
    temporizadorReconexionActividad = null;
  }
  if (streamActividad) {
    streamActividad.close();
    streamActividad = null;
  }

  const generacion = ++generacionStreamActividad;
  actualizarEstadoConexion("connecting", consolaTraducir("Conectando…", "Connecting…"));
  const es = new EventSource("/api/actividad/stream");
  streamActividad = es;

  es.addEventListener("open", () => {
    if (generacion !== generacionStreamActividad) return;
    actualizarEstadoConexion("connected", consolaTraducir("Conectado", "Connected"));
  });

  es.addEventListener("historial", (evento) => {
    if (generacion !== generacionStreamActividad) return;
    try {
      const datos = JSON.parse(evento.data);
      if (!Array.isArray(datos)) throw new Error("historial inválido");
      actividadRaw = datos;
      intentosReconexionActividad = 0;
      renderActividadCompleta();
      const log = document.getElementById("actividad-log");
      if (log) log.setAttribute("aria-busy", "false");
      if (modoVista !== "raw") ocultarEstadoPanel();
    } catch {
      mostrarEstadoPanel(
        consolaTraducir("No se pudo leer la actividad recibida.", "Could not read the received activity."),
        true,
        reintentarActividad,
      );
    }
  });

  es.addEventListener("evento", (evento) => {
    if (generacion !== generacionStreamActividad) return;
    try {
      const data = JSON.parse(evento.data);
      actividadRaw.push(data);
      pintarEventoActividad(data);
      const log = document.getElementById("actividad-log");
      if (log) log.setAttribute("aria-busy", "false");
      if (data.texto && mencionaWake(data.texto)) activarSenal("wake");
    } catch {
      mostrarEstadoPanel(
        consolaTraducir("Se recibió un evento de actividad que no se pudo leer.", "An activity event could not be read."),
        true,
        reintentarActividad,
      );
    }
  });

  es.addEventListener("limpiado", () => {
    if (generacion !== generacionStreamActividad) return;
    actividadRaw = [];
    renderActividadCompleta();
    const log = document.getElementById("actividad-log");
    if (log) log.setAttribute("aria-busy", "false");
  });

  es.addEventListener("error", () => {
    if (generacion !== generacionStreamActividad) return;
    try { es.close(); } catch { /* ya estaba cerrado */ }
    if (streamActividad === es) streamActividad = null;
    const log = document.getElementById("actividad-log");
    if (log) log.setAttribute("aria-busy", "false");
    if (navigator.onLine === false) {
      actualizarEstadoConexion("offline", consolaTraducir("Sin conexión", "No connection"));
      return;
    }
    programarReconexionActividad();
  });
}

function conectarActividad() {
  if (temporizadorReconexionActividad) {
    clearTimeout(temporizadorReconexionActividad);
    temporizadorReconexionActividad = null;
  }
  intentosReconexionActividad = 0;
  if (streamActividad) {
    streamActividad.close();
    streamActividad = null;
  }
  const log = document.getElementById("actividad-log");
  if (log && modoVista !== "raw") {
    log.setAttribute("aria-busy", "true");
    log.innerHTML = actividadRaw.length ? "" : cargandoSkeleton(t("ui.cargando"));
    if (actividadRaw.length) renderActividadCompleta();
  }
  abrirStreamActividad();
}

function reintentarActividad() {
  if (typeof seccionActual !== "undefined" && seccionActual !== "consola") return;
  if (!document.getElementById("panel-actividad")) return;
  if (navigator.onLine === false) {
    actualizarEstadoConexion("offline", consolaTraducir("Sin conexión", "No connection"));
    return;
  }
  intentosReconexionActividad = 0;
  abrirStreamActividad();
}

window.addEventListener("offline", () => {
  if (typeof seccionActual === "undefined" || seccionActual !== "consola") return;
  if (temporizadorReconexionActividad) {
    clearTimeout(temporizadorReconexionActividad);
    temporizadorReconexionActividad = null;
  }
  generacionStreamActividad++;
  if (streamActividad) {
    streamActividad.close();
    streamActividad = null;
  }
  actualizarEstadoConexion("offline", consolaTraducir("Sin conexión", "No connection"));
});

window.addEventListener("online", () => {
  if (typeof seccionActual === "undefined" || seccionActual !== "consola") return;
  reintentarActividad();
});

function renderActividadCompleta() {
  if (modoVista === "raw") return;
  const cont = document.getElementById("actividad-log");
  if (!cont) return;
  cont.setAttribute("aria-busy", "true");
  cont.innerHTML = actividadRaw.length ? "" : emptyState(t("consola.empty_actividad"));
  actividadRaw.forEach((evento) => pintarEventoActividad(evento, true));
  cont.setAttribute("aria-busy", "false");
}

function actualizarBotonesModo() {
  const btnJson = document.getElementById("btn-modo-json");
  const btnAvanzado = document.getElementById("btn-modo-avanzado");
  btnJson?.classList.toggle("active", modoVista === "json");
  btnAvanzado?.classList.toggle("active", modoVista === "raw");
  btnJson?.setAttribute("aria-pressed", modoVista === "json" ? "true" : "false");
  btnAvanzado?.setAttribute("aria-pressed", modoVista === "raw" ? "true" : "false");
}

function toggleModoJson() {
  if (modoVista === "raw") salirModoRaw();
  modoVista = modoVista === "json" ? "normal" : "json";
  actualizarBotonesModo();
  renderActividadCompleta();
}

function pintarEventoActividad(e, forzar = false) {
  if (modoVista === "raw") return;
  if (feedPausado && !forzar) return;
  const cont = document.getElementById("actividad-log");
  if (!cont) return;
  if (cont.querySelector(".empty-state")) cont.innerHTML = "";
  const hora = new Date(e.ts).toLocaleTimeString(currentLang === "en" ? "en-US" : "es-ES");
  const bloque = document.createElement("div");
  bloque.className = "log-entry";

  if (modoVista === "json") {
    bloque.innerHTML = `
      <div class="log-meta">[${hora}]</div>
      <pre class="consola-json">${esc(JSON.stringify(e, null, 2))}</pre>
    `;
  } else {
    const origenLabel = e.origen === "voz" ? t("consola.origen_voz") : t("consola.origen_texto");
    const okClass = e.ok === false ? "log-error" : "log-ok";
    const okLabel = e.ok === false ? t("consola.error") : t("consola.ok");
    bloque.innerHTML = `
      <div class="log-meta">[${hora}] ${origenLabel} · <span class="${okClass}" data-state="${e.ok === false ? "error" : "success"}">${okLabel}</span>${e.ms ? ` · ${e.ms}ms` : ""}</div>
      ${e.texto ? `<div>${t("consola.log_said")} ${esc(e.texto)}</div>` : ""}
      ${e.accion ? `<div>${t("consola.log_action")} <span class="pill pill-neutral log-action-badge">${esc(e.accion)}</span></div>` : ""}
      ${e.respuesta ? `<div><span class="log-VEXI-label">${t("consola.log_responded")}</span> ${esc(e.respuesta)}</div>` : ""}
      ${e.proveedor ? `<div class="log-meta">${t("consola.log_provider")} ${esc(e.proveedor)}</div>` : ""}
      ${e.error ? `<div class="log-error">${esc(tError(e.error))}</div>` : ""}
    `;
  }
  cont.appendChild(bloque);
  cont.scrollTop = cont.scrollHeight;
}

var intervaloLogAvanzado = null;

function stripAnsi(s) {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

function detenerPollingLogAvanzado() {
  if (intervaloLogAvanzado) { clearInterval(intervaloLogAvanzado); intervaloLogAvanzado = null; }
}

function iniciarModoRaw() {
  const cont = document.getElementById("actividad-log");
  if (!cont) return;
  detenerPollingLogAvanzado();
  logAvanzadoCargado = false;
  cont.classList.add("raw-log");
  cont.setAttribute("aria-busy", "true");
  cont.innerHTML = cargandoSkeleton(t("consola.log_cargando"));
  mostrarEstadoPanel(t("consola.log_cargando"), false, null, "pending");
  cargarLogAvanzado();
  intervaloLogAvanzado = setInterval(() => cargarLogAvanzado(), 1500);
}

function salirModoRaw() {
  detenerPollingLogAvanzado();
  document.getElementById("actividad-log")?.classList.remove("raw-log");
  ocultarEstadoPanel();
}

function toggleModoAvanzado() {
  if (modoVista === "raw") {
    salirModoRaw();
    modoVista = "normal";
    actualizarBotonesModo();
    renderActividadCompleta();
    return;
  }
  modoVista = "raw";
  actualizarBotonesModo();
  iniciarModoRaw();
}

async function cargarLogAvanzado(forzar = false) {
  const cont = document.getElementById("actividad-log");
  if (!cont || modoVista !== "raw") return;
  if (cargaLogAvanzadoEnCurso && !forzar) return;
  cargaLogAvanzadoEnCurso = true;
  if (!logAvanzadoCargado) cont.setAttribute("aria-busy", "true");
  try {
    const respuesta = await fetch("/api/sistema/log", { cache: "no-store" });
    if (!respuesta.ok) throw new Error(`HTTP ${respuesta.status}`);
    const data = await respuesta.json();
    if (modoVista !== "raw") return;
    const cercaDelFinal = cont.scrollHeight - cont.scrollTop - cont.clientHeight < 60;
    const nuevo = stripAnsi(data.contenido || "") || t("consola.log_vacio");
    if (cont.textContent !== nuevo) {
      cont.textContent = nuevo;
      if (cercaDelFinal) cont.scrollTop = cont.scrollHeight;
    }
    logAvanzadoCargado = true;
    cont.setAttribute("aria-busy", "false");
    ocultarEstadoPanel();
  } catch (error) {
    cont.setAttribute("aria-busy", "false");
    const mensaje = t("consola.log_cargar_error", { err: error.message });
    if (!logAvanzadoCargado) cont.innerHTML = emptyState(mensaje);
    mostrarEstadoPanel(mensaje, true, () => cargarLogAvanzado(true));
  } finally {
    cargaLogAvanzadoEnCurso = false;
  }
}

async function limpiarActividad() {
  const ok = await confirmarAccion({
    titulo: t("consola.confirm_limpiar_titulo"),
    mensaje: t("consola.confirm_limpiar"),
    detalle: t("confirm.irreversible"),
    confirmar: t("ui.limpiar_actividad"),
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  const cont = document.getElementById("actividad-log");
  const boton = document.getElementById("btn-limpiar-actividad");
  if (boton?.disabled) return;
  if (boton) {
    boton.disabled = true;
    boton.setAttribute("aria-busy", "true");
  }
  if (cont) cont.setAttribute("aria-busy", "true");
  mostrarEstadoPanel(consolaTraducir("Limpiando…", "Clearing…"), false, null, "pending");

  try {
    const [rActividad, rLog] = await Promise.all([
      fetch("/api/actividad", { method: "DELETE" }),
      fetch("/api/sistema/log", { method: "DELETE" }),
    ]);
    if (!rActividad.ok || !rLog.ok) throw new Error(t("consola.servidor_no_confirma"));
    actividadRaw = [];
    if (modoVista === "raw") {
      if (cont) cont.textContent = t("consola.log_vacio");
      logAvanzadoCargado = true;
    } else {
      renderActividadCompleta();
    }
    mostrarEstadoPanel(t("consola.consola_limpiada"), false, null, "success");
    toast(t("consola.consola_limpiada"));
  } catch (error) {
    mostrarEstadoPanel(
      t("consola.limpiar_error", { err: error.message }),
      true,
      limpiarActividad,
    );
    toast(t("consola.limpiar_error", { err: error.message }), true);
  } finally {
    if (cont) cont.setAttribute("aria-busy", "false");
    if (boton) {
      boton.disabled = false;
      boton.removeAttribute("aria-busy");
    }
  }
}

// El audio lo duele un solo control compartido (audio-voz.js). Así una
// muestra del Inicio no corta la respuesta de la consola ni al revés.
function liberarAudioActual() {
  if (window.VexiAudio) window.VexiAudio.cancelar();
}

async function hablarRespuesta(texto) {
  const toggle = document.getElementById("voz-toggle");
  if (toggle && !toggle.checked) return;
  const audio = window.VexiAudio;
  if (!audio) return;
  audio.cancelar();

  const pill = document.getElementById("speaking-line");
  const alTerminar = () => { if (pill) pill.classList.remove("show"); };
  try {
    const r = await fetch("/api/hablar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texto }),
    });
    if (!r.ok) throw new Error(t("consola.piper_no_disponible"));
    const blob = await r.blob();
    if (pill) pill.classList.add("show");
    await audio.reproducirBlob(blob, alTerminar);
  } catch {
    audio.hablarConSintesis(
      texto, currentLang === "es" ? "es-MX" : "en-US",
      () => { if (pill) pill.classList.remove("show"); }
    );
  }
}

async function enviarPrueba() {
  if (envioPruebaEnCurso) return;
  const input = document.getElementById("probar-input");
  const log = document.getElementById("probar-log");
  const btn = document.getElementById("probar-enviar");
  const form = document.getElementById("consola-form");
  const estadoEnvio = document.getElementById("consola-envio-estado");
  if (!input || !log || !btn) return;
  const texto = input.value.trim();
  if (!texto) {
    if (estadoEnvio) {
      consolaEstadoVisual(estadoEnvio, "warn");
      estadoEnvio.textContent = consolaTraducir("Escribí un mensaje para probar.", "Write a message to test.");
    }
    input.focus();
    return;
  }
  if (mencionaWake(texto)) activarSenal("wake");

  envioPruebaEnCurso = true;
  input.value = "";
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  if (form) form.setAttribute("aria-busy", "true");
  log.setAttribute("aria-busy", "true");
  if (estadoEnvio) {
    consolaEstadoVisual(estadoEnvio, "pending");
    estadoEnvio.textContent = consolaTraducir("Enviando…", "Sending…");
  }
  if (log.querySelector(".empty-state")) log.innerHTML = "";

  const mio = document.createElement("div");
  mio.className = "log-entry";
  mio.innerHTML = `<span class="log-you">${t("consola.log_you")}</span> ${esc(texto)}`;
  log.appendChild(mio);
  log.scrollTop = log.scrollHeight;

  try {
    const data = await api("/probar", { method: "POST", body: JSON.stringify({ texto }) });
    const resp = document.createElement("div");
    resp.className = "log-entry";
    resp.innerHTML = `<span class="log-VEXI-label">${esc(nombreAsistente)}${data.accion ? " (" + esc(data.accion) + ")" : ""}:</span> ${esc(data.respuesta || t("consola.sin_respuesta"))}`;
    log.appendChild(resp);
    if (estadoEnvio) {
      consolaEstadoVisual(estadoEnvio, "success");
      estadoEnvio.textContent = consolaTraducir("Respuesta recibida.", "Response received.");
    }
    if (data.respuesta) hablarRespuesta(data.respuesta);
  } catch (error) {
    const mensaje = tError(error.message);
    const err = document.createElement("div");
    err.className = "log-entry log-error";
    err.textContent = mensaje;
    log.appendChild(err);
    if (estadoEnvio) {
      consolaEstadoVisual(estadoEnvio, "error");
      estadoEnvio.textContent = `${consolaTraducir("No se pudo enviar.", "Could not send.")} ${mensaje}`;
    }
  } finally {
    envioPruebaEnCurso = false;
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
    if (form) form.setAttribute("aria-busy", "false");
    log.setAttribute("aria-busy", "false");
    log.scrollTop = log.scrollHeight;
    input.focus();
  }
}
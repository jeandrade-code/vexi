// ==================================================================
// BOOTSTRAP DE LA VENTANA
// ==================================================================

function esperarPywebview() {
  return new Promise((resolve) => {
    if (window.pywebview && window.pywebview.api) return resolve();
    window.addEventListener("pywebviewready", () => resolve(), { once: true });
    let intentos = 0;
    const iv = setInterval(() => {
      intentos++;
      if (window.pywebview && window.pywebview.api) { clearInterval(iv); resolve(); }
      else if (intentos > 40) { clearInterval(iv); resolve(); }
    }, 100);
  });
}

// ------------------------------------------------------------------
// Título del documento (pestaña / Alt+Tab / F12)
// ------------------------------------------------------------------
// La ventana flotante tiene DOS títulos:
//   1. El OS-level (titlebar nativa) → lo setea window.py al
//      crear la ventana. Solo visible en Alt+Tab y taskbar.
//      No se actualiza al cambiar de idioma (limitación conocida).
//   2. El HTML document.title → lo seteamos acá.
//      Visible en la pestaña del navegador (debug) y en
//      herramientas de accesibilidad.
//
// `cargarIdentidad()` (i18n.js) puede pisar document.title con
// un formato de panel ("Vexi · Panel de administración"). Para
// la ventana flotante queremos "Vexi — Chat con IA".
//
// Esta función se llama:
//   - Al final de onLanguageChange() (cada cambio de idioma).
//   - Al final del arranque (después de todos los awaits),
//     por si cargarIdentidad() lo pisó en el mientras tanto.
function _actualizarDocumentTitle() {
  const tb = document.querySelector(".tb-texto");
  let nombre = "Vexi";
  if (tb) {
    const txt = (tb.textContent || "").trim();
    // El panel setea .tb-texto = "${nombre} — ${t('chat.titlebar')}".
    // Si incluye "—", extraemos el nombre de la izquierda.
    if (txt.includes("—")) {
      const n = txt.split("—")[0].trim();
      if (n) nombre = n;
    }
  }
  const subtitulo = typeof t === "function" ? t("chat.titlebar") : "Chat con IA";
  document.title = `${nombre} — ${subtitulo}`;
}

/** Repinta nombres y estados accesibles que dependen del idioma activo. */
function _repintarEstadosVentana() {
  document.documentElement.lang = currentLang || "es";
  if (typeof pintarBotonMaximizar === "function") pintarBotonMaximizar();
  if (typeof pintarEstadoOjo === "function") pintarEstadoOjo();
  if (typeof pintarBotonOculto === "function") pintarBotonOculto();
  if (typeof pintarSelectorMonitor === "function") pintarSelectorMonitor();
  else if (typeof actualizarEtiquetaMonitor === "function") actualizarEtiquetaMonitor();
}

window.addEventListener("DOMContentLoaded", async () => {
  // 0) Controles de ventana
  conectarControlesVentana();

  // 1) Idioma: esperar al diccionario antes de pintar. La BD manda, pero
  //    `IDIOMA=en` sin el archivo en.js cargado dejaba la ventana en español
  //    (hallazgo documentado en REDISENO_ESTADO.md). `i18nListo` garantiza
  //    que ES y el idioma inicial ya están disponibles; cargarIdioma() cubre
  //    un cambio a EN descubierto después por el polling.
  try { if (typeof i18nListo !== "undefined") await i18nListo; } catch (e) {
    console.warn("[ventana] i18nListo no disponible:", e);
  }
  try {
    const resLang = await fetch("/admin/api/configuracion", { cache: "no-store" });
    if (resLang.ok) {
      const data = await resLang.json();
      const langRow = data.find(c => c.clave === "IDIOMA");
      if (langRow && langRow.valor && typeof LOCALES !== "undefined" && LOCALES[langRow.valor]) {
        currentLang = langRow.valor;
        if (typeof cargarIdioma === "function") await cargarIdioma(currentLang);
        // Forzamos a que el localStorage coincida para evitar conflictos
        try { localStorage.setItem("vexi-lang", currentLang); } catch {}
        console.log(`[ventana] Idioma cargado desde la BD: ${currentLang}`);
      }
    } else {
      console.warn("[ventana] No se pudo leer /admin/api/configuracion");
    }
  } catch (e) {
    console.warn("[ventana] Error leyendo idioma de la BD:", e);
  }

  // 2) Función que se llama cada vez que cambia el idioma
  //    Vuelve a pintar el chat ENTERO desde cero.
  window.onLanguageChange = async () => {
    console.log(`[ventana] Cambiando idioma a: ${currentLang}`);
    aplicarTraduccionesEstaticas(); // pinta ui.html (titlebar, barra de visión, etc.)
    _repintarEstadosVentana();
    if (typeof vistaChat === "function") await vistaChat(); // pinta el chat, botón "Nuevo chat", etc.

    // NUEVO: actualizar <title> al idioma + nombre actuales.
    _actualizarDocumentTitle();

    // Si había un chat abierto, lo restauramos
    const urlParams = new URLSearchParams(location.search);
    const chatIdUrl = urlParams.get("chatId");
    if (chatIdUrl && typeof abrirChat === "function") {
      await abrirChat(Number(chatIdUrl));
    } else if (typeof chatActualId !== "undefined" && chatActualId && typeof abrirChat === "function") {
      await abrirChat(chatActualId);
    }
  };

  // Ejecutamos la traducción inicial AHORA
  await window.onLanguageChange();

  // 3) Polling: detecta si cambiaste el idioma en el panel mientras la ventana está abierta
  setInterval(async () => {
    if (document.hidden) return;
    try {
      const r = await fetch("/admin/api/configuracion", { priority: "low" });
      if (r.ok) {
        const d = await r.json();
        const langRow = d.find(c => c.clave === "IDIOMA");
        if (langRow && langRow.valor && langRow.valor !== currentLang && LOCALES[langRow.valor]) {
          currentLang = langRow.valor;
          if (typeof cargarIdioma === "function") await cargarIdioma(currentLang);
          try { localStorage.setItem("vexi-lang", currentLang); } catch {}
          if (window.onLanguageChange) window.onLanguageChange();
        }
      }
    } catch {}
  }, 5000);

  // 4) Esperar pywebview y helper
  await esperarPywebview();
  if (typeof sincronizarEstadoMaximizado === "function") {
    await sincronizarEstadoMaximizado();
  }
  try {
    const r = await window.pywebview.api.asegurar_helper();
    if (r.ok) console.log(`[ventana] helper listo`);
  } catch (e) { console.warn("[ventana] asegurar_helper falló:", e); }

  // 5) Propagar config
  try {
    await fetch("/admin/api/windows-chat/propagar-config-helper", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    });
  } catch (e) { console.warn("[ventana] no se pudo propagar config:", e); }

  // 6) Visión y Privacidad
  await initVision();
  await initPrivacidadVentana();

  // 7) Envolver streamMensajeChat (para visión)
  const _streamOriginal = window.streamMensajeChat;
  window.streamMensajeChat = async function (args) {
    const texto = args.texto || "";
    let capturaB64 = null;
    if (typeof ojoActivo !== "undefined" && ojoActivo) {
      toastVision(t("chat.vision_analizando"));
      capturaB64 = await resolverCapturaParaPregunta(texto);
    }
    if (capturaB64) {
      args.adjuntos = [
        ...(args.adjuntos || []),
        { nombre: `pantalla-${Date.now()}.jpg`, tipoMime: "image/jpeg", contenidoBase64: capturaB64 },
      ];
    }
    return _streamOriginal.call(this, args);
  };

  // 8) Mover botón Ajustes
  (function reubicarBotonAjustes() {
    const btn = document.getElementById("chat-btn-ajustes");
    const destino = document.getElementById("vision-actions-derecha");
    if (btn && destino) destino.appendChild(btn);
  })();

  // 9) Cargar chat de la URL
  const chatId = new URLSearchParams(location.search).get("chatId");
  if (chatId && typeof abrirChat === "function") {
    await abrirChat(Number(chatId));
  }

  // 10) NUEVO: forzar título al final del arranque.
  //     Esto cubre la race condition con `cargarIdentidad()` de
  //     i18n.js, que se dispara desde `_refrescarIdioma()` al
  //     cargar i18n (antes que este handler). Si su fetch terminó
  //     después de nuestro `_actualizarDocumentTitle()` inicial,
  //     esta línea lo corrige.
  _actualizarDocumentTitle();
});
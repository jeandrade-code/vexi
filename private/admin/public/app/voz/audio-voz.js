// ============================================================
// VEXI — Control de audio compartido del panel.
// La consola y el inicio podían reproducir `/api/hablar` cada uno por
// su lado: una muestra de voz cortaba a la respuesta de la consola (y
// viceversa). Un único dueño del <audio> y de speechSynthesis evita
// que Vexi se pise los talones.
// ============================================================
(function instalarAudioVoz() {
  "use strict";

  let audio = null;
  let url = null;
  let generacion = 0;

  function soltarRecurso() {
    if (url) {
      try { URL.revokeObjectURL(url); } catch { /* ya liberado */ }
    }
    url = null;
    audio = null;
  }

  function cancelar() {
    generacion += 1;
    if (audio) {
      try { audio.pause(); } catch { /* ya detenido */ }
      audio.onended = null;
      audio.onerror = null;
    }
    soltarRecurso();
    if ("speechSynthesis" in window) {
      try { speechSynthesis.cancel(); } catch { /* navegador sin soporte */ }
    }
  }

  async function reproducirBlob(blob, alTerminar) {
    cancelar();
    const mia = generacion;
    const nuevaUrl = URL.createObjectURL(blob);
    const nuevo = new Audio(nuevaUrl);
    audio = nuevo;
    url = nuevaUrl;

    nuevo.onended = () => {
      if (mia !== generacion) return;
      soltarRecurso();
      if (typeof alTerminar === "function") alTerminar();
    };
    nuevo.onerror = () => {
      if (mia !== generacion) return;
      soltarRecurso();
    };

    try {
      await nuevo.play();
    } catch (error) {
      if (mia === generacion) soltarRecurso();
      throw error;
    }
    return nuevo;
  }

  function hablarConSintesis(texto, idioma, alTerminar) {
    cancelar();
    if (!("speechSynthesis" in window)) return false;
    const enunciado = new SpeechSynthesisUtterance(texto);
    enunciado.lang = idioma || "es-MX";
    if (typeof alTerminar === "function") enunciado.onend = alTerminar;
    speechSynthesis.speak(enunciado);
    return true;
  }

  function estaHablando() {
    if (audio && !audio.paused) return true;
    return "speechSynthesis" in window && !!speechSynthesis.speaking;
  }

  window.VexiAudio = { cancelar, reproducirBlob, hablarConSintesis, estaHablando };
})();

// ============================================================
// VEXI — Panel de control modular
// Punto de entrada que carga los módulos en orden.
//
// i18n.js se carga ANTES en index.html (para que t(), cargarIdentidad()
// y setLang() existan ya). Acá NO se carga de nuevo.
//
// marked y purify también se cargan ANTES en index.html.
// ============================================================
(function cargarVEXIAppModular() {
  const actual = document.currentScript;
  const base = actual ? new URL("./app/", actual.src).href : "./app/";
  const modulos = [
    "voz/audio-voz.js",
    "nucleo/core.js",
    "dia/mi-dia.js",
    "finanzas/finanzas-ui.js",
    "finanzas/mis-finanzas.js",
    "productividad/productividad-ui.js",
    "productividad/productividad.js",
    "productividad/notas.js",
    "productividad/recordatorios.js",
    "productividad/tareas.js",
    "nucleo/notificaciones.js",
    "nucleo/actualizaciones.js",
    "productividad/calendario.js",
    "inteligencia/inteligencia.js",
    "dia/inicio.js",
    "dia/servicios.js",
    "conversacion/chat-comun.js",
    "conversacion/chat.js",
    "conversacion/consola.js",
    "automatizacion/acciones.js",
    "inteligencia/prompts.js",
    "integraciones/proveedores.js",
    "nucleo/atajos.js",
    "configuracion/estado.js",
    "configuracion/compartido.js",
    "configuracion/preferencias.js",
    "configuracion/avanzado.js",
    "configuracion/atajos-teclado-ui.js",
    "configuracion/limpieza.js",
    "voz/voces-frases.js",
    "integraciones/plugins.js",
    "automatizacion/rutinas.js",
    "voz/wakewords.js",
    "inteligencia/agentes.js",
    "nucleo/bootstrap.js",
  ];

  // Cache-buster centralizado: la versión vive en el ?v= de este script
  // (index.html). Así no hay dos números distintos que se desincronicen.
  const VERSION = (() => {
    const url = actual ? new URL(actual.src) : null;
    return url?.searchParams.get("v") || "138";
  })();

  function cargarScript(nombre) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      const url = new URL(nombre, base);
      url.searchParams.set("v", VERSION);
      script.src = url.href;
      script.async = false;
      script.onload = resolve;
      script.onerror = () => reject(new Error(t("app.error_modulo", { modulo: nombre })));
      document.head.appendChild(script);
    });
  }

  window.__vexiAppListo = false;

  (async () => {
    try {
      // 2. Descargar los módulos en paralelo. `async = false` conserva el
      //    orden de ejecución (los scripts dinámicos sin async se ejecutan
      //    en el orden en que se insertan), así que las dependencias entre
      //    módulos siguen intactas sin pagar 35 descargas en serie.
      await Promise.all(modulos.map((modulo) => cargarScript(modulo)));
      // i18n.js arranca en DOMContentLoaded, que puede ocurrir antes de
      // que terminen estos scripts. El evento le avisa cuándo ya existen
      // vistaInicio(), render_nav() y el resto de la interfaz.
      window.__vexiAppListo = true;
      window.dispatchEvent(new Event("vexi:app-ready"));
    } catch (error) {
      console.error(t("app.error_modulos_consola", { err: error.message }));
      window.__vexiAppListo = "error";
      window.dispatchEvent(new Event("vexi:app-ready"));
      const aviso = document.createElement("div");
      aviso.style.cssText = "position:fixed;inset:16px;z-index:99999;padding:16px;border:1px solid #c44;border-radius:10px;background:#221;color:#fff;font:14px/1.5 system-ui,sans-serif";
      aviso.textContent = t("app.error_modulos", { err: error.message });
      document.body?.appendChild(aviso);
    }
  })();
})();
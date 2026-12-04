// Aplica el tema guardado antes del primer render, para no parpadear al
// cargar. Vive en un archivo aparte para que la CSP del panel pueda usar
// `script-src 'self'` sin `'unsafe-inline'`.
(function () {
  try {
    var t = localStorage.getItem("vexi-theme")
      || localStorage.getItem("Vexi-theme")
      || localStorage.getItem("VEXI-theme");
    if (t && !localStorage.getItem("vexi-theme")) {
      localStorage.setItem("vexi-theme", t);
      localStorage.removeItem("Vexi-theme");
      localStorage.removeItem("VEXI-theme");
    }
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
    var schemeMeta = document.querySelector('meta[name="color-scheme"]');
    if (schemeMeta) schemeMeta.setAttribute("content", t === "light" || t === "dark" ? t : "light dark");

    // Estado de la navegación (expandida / compacta).
    var navState = localStorage.getItem("vexi-nav-state");
    if (navState === "compact" || navState === "expanded") {
      document.documentElement.setAttribute("data-nav-state", navState);
    }
  } catch (e) { }
})();

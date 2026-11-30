// ============================================================
// MOTOR DE INTERNACIONALIZACIÓN Y IDENTIDAD (i18n) - VEXI
//
// Aquí solo vive el motor. Los textos están en ../../lang/<idioma>.js
// (lang/es.js, lang/en.js…) y este archivo los carga solo:
// en index.html / ui.html basta con <script src="app/nucleo/i18n.js">.
//
// Para agregar un idioma: crear ../../lang/<codigo>.js con
//   window.LOCALES = window.LOCALES || {};
//   window.LOCALES.<codigo> = { ... };
// y añadir su opción al selector de idioma.
// ============================================================

let currentLang = localStorage.getItem("vexi-lang") || "es";
let nombreAsistente = "Vexi";

// ------------------------------------------------------------
// Carga de idiomas
// ------------------------------------------------------------
const LOCALES = (window.LOCALES = window.LOCALES || {});

// La carpeta lang/ se deduce de dónde está este mismo script, así funciona
// igual en el panel y en la ventana flotante (que cuelga de /admin).
const _i18nScript = document.currentScript;
const I18N_LANG_DIR = new URL("../../lang/", _i18nScript ? _i18nScript.src : document.baseURI).href;
const I18N_VERSION = _i18nScript ? new URL(_i18nScript.src).searchParams.get("v") : null;
const _cargandoIdioma = {};

function cargarIdioma(lang) {
  if (LOCALES[lang]) return Promise.resolve(true);
  if (_cargandoIdioma[lang]) return _cargandoIdioma[lang];
  _cargandoIdioma[lang] = new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = `${I18N_LANG_DIR}${lang}.js${I18N_VERSION ? `?v=${encodeURIComponent(I18N_VERSION)}` : ""}`;
    s.onload = () => resolve(!!LOCALES[lang]);
    s.onerror = () => { delete _cargandoIdioma[lang]; resolve(false); };
    document.head.appendChild(s);
  });
  return _cargandoIdioma[lang];
}

// ------------------------------------------------------------
// Traducción
// ------------------------------------------------------------
function t(key, params = {}) {
  let text = LOCALES[currentLang]?.[key] || LOCALES["es"]?.[key] || key;
  // {nombre} es el nombre del asistente por defecto, pero muchos textos lo
  // usan para el nombre de una entidad (archivo, plugin, proveedor, agente).
  // Si el llamador pasa un `nombre` explícito, ése gana; si no, se usa el
  // nombre del asistente. Así no se sobrescribe el parámetro del llamador.
  if (!Object.prototype.hasOwnProperty.call(params, "nombre")) {
    text = text.replace(/{nombre}/g, nombreAsistente);
  }
  for (const [k, v] of Object.entries(params)) {
    // Función de reemplazo: un valor con '$&' o '$$' no debe alterar el texto.
    text = text.replace(new RegExp(`{${k}}`, 'g'), () => String(v));
  }
  return text;
}

async function cargarIdentidad() {
    try {
        // Detección dinámica: la ventana flotante (ui.html) setea este flag
        // en un <script> inline del <head>. El panel no lo setea.
        // Ningún puerto ni URL hardcodeada.
        const base = window.__VEXI_ES_VENTANA__ ? "/admin" : "";
        const res = await fetch(`${base}/api/identidad`);
        const data = await res.json();

        nombreAsistente = data.nombre;
        document.title = `${nombreAsistente} · ${t("app.title")}`;

        // Panel: brand-name / brand-crumb / botón motor
        const brandName = document.getElementById("brand-name");
        if (brandName) brandName.textContent = nombreAsistente;
        const brandCrumb = document.getElementById("brand-crumb");
        if (brandCrumb) brandCrumb.textContent = nombreAsistente;
        const btnMotor = document.getElementById("btn-toggle-motor");
        if (btnMotor) btnMotor.setAttribute("aria-label", t("ui.toggle_motor"));

        // Ventana flotante: titlebar custom
        const tbTexto = document.querySelector(".tb-texto");
        if (tbTexto) tbTexto.textContent = `${nombreAsistente} — ${t("chat.titlebar")}`;
    } catch (e) {
        console.warn(t("i18n.identidad_error"));
    }
    aplicarTraduccionesEstaticas();
}

// ============================================================
// Traducciones estáticas — los [data-i18n] del index.html
// (role del sidebar, wizard, labels varios)
// ============================================================
function aplicarTraduccionesEstaticas() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
        const key = el.getAttribute("data-i18n");
        if (!key) return;
        const texto = t(key);
        if (el.dataset.i18nHtml === "1") {
            el.innerHTML = texto;
        } else if (el.tagName === "INPUT" && el.hasAttribute("placeholder")) {
            el.placeholder = texto;
        } else {
            el.textContent = texto;
        }
    });

    // Los nombres accesibles se procesan por separado: muchos elementos
    // sólo tienen data-i18n-aria, sin texto visible.
    document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
        const key = el.getAttribute("data-i18n-aria");
        if (key) el.setAttribute("aria-label", t(key));
    });

    // Tooltips estáticos (p. ej. el botón de actualizaciones): se traducen
    // antes de que el módulo correspondiente termine de cargar.
    document.querySelectorAll("[data-i18n-tooltip]").forEach((el) => {
        const key = el.getAttribute("data-i18n-tooltip");
        if (key) el.setAttribute("data-tooltip", t(key));
    });
}

// Repinta lo que depende del idioma (lo usan setLang y el arranque).
function _refrescarIdioma() {
  document.documentElement.lang = currentLang;
  aplicarTraduccionesEstaticas();

  if (typeof render_nav === "function") render_nav();
  if (typeof renderThemeToggle === "function") renderThemeToggle();
  if (typeof cargarSeccion === "function") cargarSeccion();
  if (typeof window.onLanguageChange === "function") window.onLanguageChange();

  // ── NUEVO: si hay un tour activo, lo re-renderizamos en el nuevo idioma
  if (window.VexiOnboarding && window.VexiOnboarding.isActive()) {
    window.VexiOnboarding.refreshLanguage();
  }

  cargarIdentidad();
}

async function setLang(lang) {
  // Si el idioma todavía no está cargado, se pide; si no existe, no se hace nada.
  if (!LOCALES[lang] && !(await cargarIdioma(lang))) return;

  const anterior = currentLang;
  currentLang = lang;
  document.documentElement.setAttribute("lang", lang);
  localStorage.setItem("vexi-lang", lang);

  // Guardar en la base de datos (solo desde el panel admin). Esperamos la
  // respuesta para que await setLang() signifique "idioma realmente guardado".
  // Si falla, se revierte para que la interfaz no mienta sobre el idioma activo.
  if (!window.__VEXI_ES_VENTANA__) {
    try {
      const resp = await fetch("/api/configuracion/IDIOMA", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ valor: lang })
      });
      if (!resp.ok) throw new Error(t("i18n.guardar_error", { status: resp.status }));
    } catch (e) {
      currentLang = anterior;
      document.documentElement.setAttribute("lang", anterior);
      localStorage.setItem("vexi-lang", anterior);
      _refrescarIdioma();
      throw e;
    }
  }

  _refrescarIdioma();
  // `storage` no se dispara en la pestaña que cambia el idioma. Este evento
  // mantiene sincronizados los iframes de plugins abiertos en el panel.
  window.dispatchEvent(new CustomEvent("vexi:idioma", {
    detail: { lang: currentLang },
  }));
}

// ============================================================
// Arranque: carga el fallback (es) y el idioma guardado, y
// repinta la interfaz cuando los textos ya están disponibles.
// Se puede esperar con:  await i18nListo
// ============================================================
const i18nListo = Promise.all([
  cargarIdioma("es"),
  cargarIdioma(currentLang),
  // El idioma persistido en la base manda por encima del localStorage: así un
  // cambio desde otro navegador se restaura también aquí.
  (async () => {
    if (window.__VEXI_ES_VENTANA__) return null;
    try {
      const resp = await fetch("/api/configuracion", { cache: "no-store" });
      if (!resp.ok) return null;
      const filas = await resp.json();
      const fila = Array.isArray(filas) ? filas.find((f) => f && f.clave === "IDIOMA") : null;
      const valor = fila && fila.valor;
      return (valor === "es" || valor === "en") ? valor : null;
    } catch { return null; }
  })(),
]).then(async ([, ok, langBackend]) => {
  if (langBackend && langBackend !== currentLang) {
    currentLang = langBackend;
    try { localStorage.setItem("vexi-lang", langBackend); } catch {}
    await cargarIdioma(currentLang);
  }
  // Si el idioma guardado ya no existe, se vuelve al español.
  if (!LOCALES[currentLang]) currentLang = "es";

  const iniciar = () => {
    document.documentElement.setAttribute("lang", currentLang);

    // Los módulos de app.js cargan en paralelo al DOM. Sin esta espera,
    // el primer repintado puede llamar a vistaInicio() antes de que exista.
    if (window.__vexiAppListo) {
      _refrescarIdioma();
    } else {
      window.addEventListener("vexi:app-ready", _refrescarIdioma, { once: true });
    }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", iniciar, { once: true });
  } else {
    iniciar();
  }
});

const ERROR_MAP = {
  "Falta el nombre del proveedor": "err.falta_nombre_proveedor",
  "Ya existe un proveedor llamado": "err.proveedor_existe",
  "Tipo inválido": "err.tipo_invalido",
  "Formato inválido": "err.formato_invalido",
  "No existe ese proveedor": "err.proveedor_no_existe",
  "El core no está corriendo. Iniciá el core primero": "err.core_apagado_inicia",
  "El core no está corriendo": "err.core_apagado",
  "La voz no está corriendo": "err.voz_apagada",
  "No hay nada corriendo": "err.nada_corriendo",
  "Falta el nombre de la skill": "err.falta_nombre_skill",
  "La skill no puede estar vacía": "err.skill_vacia",
  "Ya existe una skill llamada": "err.skill_existe",
  "Falta el nombre de la voz": "err.falta_nombre_voz",
  "Hacen falta los dos archivos": "err.faltan_archivos_voz",
  "Ya hay una voz guardada como": "err.voz_existe",
  "Falta el texto": "err.falta_texto",
  "No hay ninguna voz activa": "err.no_voz_activa",
  "El archivo de la voz activa no existe": "err.no_existe_voz",
  "No se encontró el ejecutable 'piper'": "err.no_piper",
  "Falta la frase": "err.falta_frase",
  "Falta nombre_accion o tipo": "err.falta_nombre_accion",
  "Wakeword no encontrada": "err.wakeword_no_encontrada",
  "No hay entrenamiento activo": "err.no_entrenamiento_activo",
  "Falta 'nombre'": "err.falta_nombre_wakeword",
  "No existe ese ajuste": "err.no_existe_ajuste",
  "no tiene valor por defecto": "err.prompt_sin_default",
  "No se pudo contactar a cerebro": "err.no_contactar_cerebro",
  "No se pudo contactar a vexIA": "err.no_contactar_vexia",
  "El servicio de chat no responde": "err.no_contactar_chat",
  "No existe esa nota": "err.no_existe_nota",
  "La nota no puede estar vacía": "err.nota_vacia",
  "No hay cambios para aplicar": "err.sin_cambios",
  "No existe ese recordatorio": "err.no_existe_recordatorio",
  "Falta el título del recordatorio": "err.falta_titulo_recordatorio",
  "Falta la fecha del recordatorio": "err.falta_fecha_recordatorio",
  "Estado no válido": "err.estado_invalido",
  "No existe ese recuerdo": "err.no_existe_recuerdo",
  "No existe ese contacto": "err.no_existe_contacto",
  "Rol inválido": "err.rol_invalido",
  "está inactivo": "err.proveedor_inactivo",
  "No podés borrar el proveedor": "err.no_borrar_clasificador",
  "Se esperaba un array": "err.orden_invalido",
  "Token CSRF": "err.csrf",
  "No se pudo ejecutar la acción": "err.accion_no_ejecutada",
  "No se pudo consultar el estado de los servicios": "err.estado_servicios",
  "Piper tardó demasiado": "err.piper_timeout",
  "Piper terminó con error": "err.piper_error",
  "No se pudo leer el audio generado": "err.audio_no_leido",
  "Nombre de voz inválido": "err.nombre_voz_invalido",
  "La voz indicada no existe": "err.voz_no_existe",
  "El archivo no se pudo leer como texto": "err.archivo_no_texto",
  "El archivo .md está vacío": "err.archivo_md_vacio",
  "No existe esa skill": "err.skill_no_existe",
  "No existe esa rutina": "err.rutina_no_existe",
  "Ejecutor de acciones no disponible": "err.ejecutor_no_disponible",
  "Ya hay una instalación en curso": "err.instalacion_en_curso",
  "No hay instalación en curso": "err.sin_instalacion",
  "No hay instalación pausada": "err.sin_instalacion_pausada",
  "Ya hay una descarga en curso": "err.descarga_en_curso",
  "No hay descarga activa": "err.sin_descarga_activa",
  "No se encontró ese entrenamiento": "err.entrenamiento_no_encontrado",
  "No se puede eliminar un modelo predefinido": "err.no_borrar_predefinido",
  "Nombre de wakeword inválido": "err.nombre_wakeword_invalido",
  "No hay error guardado para esa wakeword": "err.sin_error_wakeword",
  "IDIOMA solo acepta": "err.idioma_invalido",
  "La clave": "err.clave_no_existe",
  "No se pudo guardar": "err.no_guardar",
  "No se pudo restablecer": "err.no_restablecer",
  "Falta el campo 'contenido'": "err.falta_contenido",
  "El contenido no puede estar vacío": "err.contenido_vacio",
  "Clave inválida": "err.clave_invalida",
  "No se pudo leer la tabla prompts": "err.no_leer_prompts",
  "No se pudo leer frases_contexto_visual": "err.no_leer_frases_contexto",
  "Falta la URL del proveedor": "err.falta_url_proveedor",
  "El servicio de chat no respondió": "err.chat_timeout",
  "No se pudo": "err.no_se_pudo",
  "Falta ": "err.falta_generico",
  "HTTP ": "err.http_status",
  "El PID guardado no pertenece al servicio de agentes": "err.pid_agente",
  "No se pudo confirmar la parada": "err.parada_agentes",
  "El PID guardado no pertenece a la ventana de Chat": "err.pid_ventana_chat",
  "No se pudo confirmar el cierre": "err.cierre_ventana",
  "Falta el archivo .md": "err.falta_archivo_md",
  "type debe ser": "err.tipo_descarga",
};

function tError(msg) {
  if (!msg) return t("toast.error");
  if (ERROR_MAP[msg]) return t(ERROR_MAP[msg]);
  for (const [patron, clave] of Object.entries(ERROR_MAP)) {
    if (msg.includes(patron)) return t(clave);
  }
  return msg;
}
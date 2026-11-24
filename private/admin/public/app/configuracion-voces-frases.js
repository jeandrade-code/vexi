// ==================================================================
// CONFIGURACIÓN
// ==================================================================

const CONFIG_CATEGORIAS = {
  desktop: { titulo: "cfg.cat.desktop", desc: "cfg.cat.desktop_desc", orden: 0 },
  general: { titulo: "cfg.cat.general", desc: "cfg.cat.general_desc", orden: 1 },
  audio: { titulo: "cfg.cat.audio", desc: "cfg.cat.audio_desc", orden: 2 },
  voz: { titulo: "cfg.cat.voz", desc: "cfg.cat.voz_desc", orden: 3 },
  chat: { titulo: "cfg.cat.chat", desc: "cfg.cat.chat_desc", orden: 3.5 },
  wakeword: { titulo: "cfg.cat.wakeword", desc: "cfg.cat.wakeword_desc", orden: 4 },
  agentes: { titulo: "cfg.cat.agentes", desc: "cfg.cat.agentes_desc", orden: 4.5 },
  vad: { titulo: "cfg.cat.vad", desc: "cfg.cat.vad_desc", orden: 5 },
  whisper: { titulo: "cfg.cat.whisper", desc: "cfg.cat.whisper_desc", orden: 6 },
  cerebro: { titulo: "cfg.cat.cerebro", desc: "cfg.cat.cerebro_desc", orden: 7 },
  vexIA: { titulo: "cfg.cat.vexia", desc: "cfg.cat.vexia_desc", orden: 8 },
  puertos: { titulo: "cfg.cat.puertos", desc: "cfg.cat.puertos_desc", orden: 9 },
  red: { titulo: "cfg.cat.red", desc: "cfg.cat.red_desc", orden: 10 },
  rutas: { titulo: "cfg.cat.rutas", desc: "cfg.cat.rutas_desc", orden: 11 },
  organizacion: { titulo: "cfg.cat.organizacion", desc: "cfg.cat.organizacion_desc", orden: 12 },
  inteligencia: { titulo: "cfg.cat.inteligencia", desc: "cfg.cat.inteligencia_desc", orden: 13 },
  automatizacion: { titulo: "cfg.cat.automatizacion", desc: "cfg.cat.automatizacion_desc", orden: 15 },
};

const CONFIG_SELECTS = {
  IDIOMA: [
    { valor: "es", label: "cfg.lang_es" },
    { valor: "en", label: "cfg.lang_en" },
  ],
  CORE_AUTOSTART_MODE: [
    { valor: "nada", label: "cfg.autostart_nada" },
    { valor: "core", label: "cfg.autostart_core" },
    { valor: "core_voz", label: "cfg.autostart_core_voz" },
  ],
  CALENDARIO_VISTA_DEFAULT: [
    { valor: "dia", label: "cal.vista.dia" },
    { valor: "semana", label: "cal.vista.semana" },
    { valor: "mes", label: "cal.vista.mes" },
    { valor: "anio", label: "cal.vista.anio" },
  ],
  DESKTOP_MINIMIZE_TO_TRAY: [
    { valor: "0", label: "cfg.select_cerrar" },
    { valor: "1", label: "cfg.select_tray" },
  ],
  USAR_NOMBRE_WAKEWORD: [
    { valor: "1", label: "cfg.nombre_dinamico_on" },
    { valor: "0", label: "cfg.nombre_dinamico_off" },
  ],
  AGENTES_MODO_DEFECTO: [
    { valor: "solo_lectura", label: "cfg.modo_solo_lectura" },
    { valor: "preguntar", label: "cfg.modo_preguntar" },
    { valor: "auto", label: "cfg.modo_auto" },
  ],
  WHISPER_DEVICE: [
    { valor: "cuda", label: "cfg.whisper_device_cuda" },
    { valor: "cpu", label: "cfg.whisper_device_cpu" },
  ],
  WHISPER_COMPUTE_TYPE: [
    { valor: "float16", label: "cfg.whisper_compute_float16" },
    { valor: "int8_float16", label: "cfg.whisper_compute_int8_float16" },
    { valor: "int8", label: "cfg.whisper_compute_int8" },
    { valor: "float32", label: "cfg.whisper_compute_float32" },
  ],
};

// Booleanos sin opciones propias: Activado / Desactivado. Se normalizan a
// "1"/"0" para que la base no acumule variantes como "true" o "sí".
const CONFIG_BOOL_KEYS = new Set([
  "AGENTES_AUTOBORRAR_SUBAGENTES",
  "AGENTES_CHECKPOINTS",
  "AGENTES_SONDEO_CAPACIDADES",
  "AGENTES_USAR_GIT",
  "AGENTES_USAR_WORKTREES",
  "CHAT_AUTOSTART",
  "DESKTOP_MINIMIZE_TO_TRAY",
  "RUTINAS_ACTIVAS",
  "CALENDARIO_FALLBACK_LOCAL",
  "REARMAR_SOLO_CON_WAKEWORD",
]);

const CONFIG_PREFERENCIAS = [
  "IDIOMA",
  "CORE_AUTOSTART_MODE",
  "CHAT_AUTOSTART",
  "DESKTOP_MINIMIZE_TO_TRAY",
  "MINUTOS_MEMORIA",
  "ACCION_CONFIRMACION_DEFAULT",
  "REARMAR_SOLO_CON_WAKEWORD",
  "ESCUCHA_ACTIVA_SEGUNDOS",
  "AGENTES_MODO_DEFECTO",
  "RUTINAS_ACTIVAS",
];
const CONFIG_PREFERENCIAS_SET = new Set(CONFIG_PREFERENCIAS);

// Estado interno del hub: la sección sigue siendo "configuracion" para que
// la navegación y el foco no salten, pero cada página tiene su breadcrumb.
let configuracionVista = "hub";

// Limpieza y Atajos conservan su subpágina al volver al área de Configuración
// desde otra sección. El botón «Volver» sí fuerza explícitamente el hub.
function resetConfiguracionVista(forzar = false) {
  if (!forzar && ["limpieza", "atajos"].includes(configuracionVista)) return;
  configuracionVista = "hub";
}

function setConfiguracionVista(pagina) {
  configuracionVista = ["preferencias", "avanzado", "limpieza", "atajos"].includes(pagina) ? pagina : "hub";
}

function _trailConfig(label) {
  return trailConfiguracion(label);
}

// Los recursos son subpáginas de Configuración: ningún tramo intermediario
// ("Contenido") que no aporte un ajuste real.
function _trailRecursoConfig(id, label) {
  return trailConfiguracion(label);
}

function _normalizarBooleano(valor) {
  const texto = String(valor ?? "").trim().toLowerCase();
  return ["1", "true", "on", "si", "sí", "yes"].includes(texto) ? "1" : "0";
}

// Claves derivadas (solo lectura): X_URL es derivada si existe X_PORT.
// Se recalcula en cada render a partir de las filas que llegan de la BD.
let _clavesDerivadas = new Set();

// Interruptor de la sección: por defecto las URLs derivadas se ven pero no se editan.
// No se guarda: al recargar la página vuelve a solo lectura.
let _editarUrls = false;
let _filasCfg = [];

function alternarEdicionUrls(activo) {
  _editarUrls = !!activo;
  renderConfigSecciones(_filasCfg);
}

function _infoCategoria(cat) {
  if (CONFIG_CATEGORIAS[cat]) return CONFIG_CATEGORIAS[cat];
  return { titulo: "cfg.cat.otros", desc: "", orden: 999 };
}

function _cfgControlId(clave) {
  return `cfg-${esc(clave)}`;
}

function _renderEtiquetaConfig(c) {
  if (c.clave === "IDIOMA") {
    return `<span class="cell-title mono cfg-cell-key cfg-control-label">${esc(c.clave)}</span>`;
  }
  return `<label class="cell-title mono cfg-cell-key cfg-control-label" for="${_cfgControlId(c.clave)}">${esc(c.clave)}</label>`;
}

function _renderValorConfig(c) {
  const esBooleano = c.tipo === "bool" || CONFIG_BOOL_KEYS.has(c.clave);
  const opcionesSelect = CONFIG_SELECTS[c.clave] || (esBooleano ? [
    { valor: "1", label: "cfg.select_on" },
    { valor: "0", label: "cfg.select_off" },
  ] : null);
  const id = _cfgControlId(c.clave);
  // IDIOMA se edita exclusivamente desde Preferencias con setLang().
  if (c.clave === "IDIOMA") {
    const es = String(c.valor || "es") === "es";
    return `<span class="cfg-readonly" id="${id}">${esc(es ? t("cfg.lang_es") : t("cfg.lang_en"))}</span>`;
  }
  const nombre = esc(c.clave);
  const descripcionId = `cfg-desc-${esc(c.clave)}`;
  const descripcion = tDB(`cfg.desc.${c.clave}`, c.descripcion || "");
  const aria = `aria-describedby="${descripcionId}"`;

  if (opcionesSelect) {
    const actual = esBooleano
      ? _normalizarBooleano(c.valor)
      : String(c.valor || opcionesSelect[0].valor).trim();
    return `
      <select class="input" data-cfg-select="${nombre}" id="${id}" name="${nombre}" ${aria}>
        ${opcionesSelect.map(o => `
          <option value="${esc(o.valor)}" ${actual === o.valor ? "selected" : ""}>${esc(t(o.label))}</option>
        `).join("")}
      </select>
    `;
  }

  // Puertos: input numérico con validación
  if (c.clave.endsWith("_PORT")) {
    return `<input type="number" class="input mono cfg-input-port" id="${id}" name="${nombre}"
                   value="${esc(c.valor)}" min="1024" max="65535" inputmode="numeric"
                   data-cfg-input="${nombre}" ${aria} />`;
  }

  if (_clavesDerivadas.has(c.clave) && !_editarUrls) {
    return `<input type="text" class="input mono cfg-input-readonly" id="${id}" name="${nombre}" value="${esc(c.valor)}" readonly
      ${aria} />`;
  }

  return `<input type="text" class="input" id="${id}" name="${nombre}" value="${esc(c.valor)}"
    data-cfg-input="${nombre}" ${aria} />`;
}

function _renderAccionesConfig(c) {
  const esBooleano = c.tipo === "bool" || CONFIG_BOOL_KEYS.has(c.clave);
  if (c.clave === "IDIOMA") return "";
  if (CONFIG_SELECTS[c.clave] || esBooleano) return "";
  if (_clavesDerivadas.has(c.clave) && !_editarUrls) return "";
  const etiqueta = `${t("cfg.save_btn")}: ${c.clave}`;
  return `<button type="button" class="btn btn-ghost" data-cfg-save="${esc(c.clave)}"
    aria-label="${esc(etiqueta)}">${t("cfg.save_btn")}</button>`;
}

function _conectarControlesConfig() {
  document.querySelectorAll("[data-cfg-select]").forEach(sel => {
    sel.dataset.previo = sel.value;
    sel.addEventListener("change", async () => {
      const clave = sel.getAttribute("data-cfg-select");
      const fila = _filasCfg.find(f => f.clave === clave);
      let valor = sel.value;
      if (fila?.tipo === "bool" || CONFIG_BOOL_KEYS.has(clave)) valor = _normalizarBooleano(valor);

      const validado = _validarValorConfig(clave, valor);
      if (!validado.ok) {
        sel.value = sel.dataset.previo || sel.value;
        sel.setAttribute("aria-invalid", "true");
        toast(t("cfg.invalid", { clave, motivo: t(validado.motivo) }), true);
        return;
      }
      sel.removeAttribute("aria-invalid");
      valor = validado.valor;

      try {
        await api(`/configuracion/${encodeURIComponent(clave)}`, { method: "PUT", body: JSON.stringify({ valor }) });
        sel.dataset.previo = valor;
        if (clave === "USAR_NOMBRE_WAKEWORD") {
          toast(t("cfg.nombre_dinamico_saved", { estado: valor === "1" ? t("cfg.nombre_dinamico_on") : t("cfg.nombre_dinamico_off") }));
          await cargarIdentidad();
          cargarSeccion();
        } else {
          toast(t("cfg.select_saved", { nombre: nombreAsistente }));
        }
      } catch (e) {
        sel.value = sel.dataset.previo || sel.value;
        toast(tError(e.message), true);
      }
    });
  });

  document.querySelectorAll("[data-cfg-save]").forEach(btn => {
    btn.addEventListener("click", () => guardarConfig(btn.dataset.cfgSave));
  });

  document.querySelectorAll("[data-cfg-urls-toggle]").forEach(toggle => {
    toggle.addEventListener("change", () => {
      const toggleId = toggle.id;
      alternarEdicionUrls(toggle.checked);
      document.getElementById(toggleId)?.focus({ preventScroll: true });
    });
  });
}

async function vistaConfiguracion() {
  if (configuracionVista === "preferencias") return renderConfigPreferencias();
  if (configuracionVista === "avanzado") return renderConfigAvanzado();
  if (configuracionVista === "limpieza" && typeof renderConfigLimpieza === "function") {
    return renderConfigLimpieza();
  }
  if (configuracionVista === "atajos") return renderConfigAtajos();
  renderConfigHub();
}

function _cfgBotonVolver() {
  return `<button type="button" class="btn btn-ghost" id="cfg-btn-volver">${icon("chevronLeft")}${t("cfg.back")}</button>`;
}

function _cfgConectarVolver() {
  document.getElementById("cfg-btn-volver")?.addEventListener("click", () => {
    subnavSeleccion = null;
    resetConfiguracionVista(true);
    if (typeof guardarSeccionActual === "function") guardarSeccionActual();
    vistaConfiguracion();
  });
}

function renderConfigHub() {
  setView(
    t("cfg.hub.title"),
    t("cfg.hub.lede"),
    `
      <div class="cfg-hub" id="cfg-general">
        <div class="cfg-hub-grid cfg-hub-grid-ajustes">
          <button type="button" class="cfg-hub-card" data-cfg-page="preferencias">
            <span class="cfg-hub-icon">${icon("settings")}</span>
            <span class="cfg-hub-copy">
              <strong>${t("cfg.hub.prefs_title")}</strong>
              <span>${t("cfg.hub.prefs_desc")}</span>
            </span>
            ${icon("chevronRight", 'class="cfg-hub-arrow"')}
          </button>
          <button type="button" class="cfg-hub-card" data-cfg-page="avanzado">
            <span class="cfg-hub-icon">${icon("sliders")}</span>
            <span class="cfg-hub-copy">
              <strong>${t("cfg.hub.advanced_title")}</strong>
              <span>${t("cfg.hub.advanced_desc")}</span>
            </span>
            ${icon("chevronRight", 'class="cfg-hub-arrow"')}
          </button>
          <button type="button" class="cfg-hub-card" data-cfg-page="limpieza">
            <span class="cfg-hub-icon">${icon("trash")}</span>
            <span class="cfg-hub-copy">
              <strong>${t("cfg.limpieza.title")}</strong>
              <span>${t("cfg.limpieza.hub_desc")}</span>
            </span>
            ${icon("chevronRight", 'class="cfg-hub-arrow"')}
          </button>
          <button type="button" class="cfg-hub-card" data-cfg-page="atajos">
            <span class="cfg-hub-icon">${icon("keyboard")}</span>
            <span class="cfg-hub-copy">
              <strong>${t("atajos.titulo")}</strong>
              <span>${t("atajos.hub_desc")}</span>
            </span>
            ${icon("chevronRight", 'class="cfg-hub-arrow"')}
          </button>
        </div>

        <section class="cfg-subpages" aria-labelledby="cfg-subpages-title">
          <div class="cfg-section-head">
            <h2 id="cfg-subpages-title">${t("cfg.hub.subpages_title")}</h2>
            <p>${t("cfg.hub.subpages_desc")}</p>
          </div>
          <div class="cfg-hub-grid cfg-subpage-list">
            ${CFG_RECURSOS.map((r) => `
              <button type="button" class="cfg-hub-card cfg-subpage-link" data-cfg-goto="${r.id}">
                <span class="cfg-hub-icon">${icon(r.icon)}</span>
                <span class="cfg-hub-copy">
                  <strong>${t(r.title)}</strong>
                  <span>${t(r.desc)}</span>
                </span>
                ${icon("chevronRight", 'class="cfg-hub-arrow"')}
              </button>
            `).join("")}
          </div>
        </section>
      </div>
    `,
    "",
    [{ label: t("cfg.hub.title") }]
  );

  document.querySelectorAll("[data-cfg-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      subnavSeleccion = null;
      setConfiguracionVista(btn.getAttribute("data-cfg-page"));
      if (typeof guardarSeccionActual === "function") guardarSeccionActual();
      vistaConfiguracion();
    });
  });
  _cfgConectarRecursos();
}

const CFG_RECURSOS = [
  { id: "prompts", icon: "fileText", title: "nav.prompts", desc: "cfg.hub.res.prompts" },
  { id: "voces", icon: "volume", title: "nav.voces", desc: "cfg.hub.res.voces" },
  { id: "frases", icon: "type", title: "nav.frases", desc: "cfg.hub.res.frases" },
  { id: "proveedores", icon: "aiServer", title: "nav.proveedores", desc: "cfg.hub.res.proveedores" },
  { id: "plugins", icon: "blocks", title: "nav.plugins", desc: "cfg.hub.res.plugins" },
  { id: "wakewords", icon: "wakeword", title: "nav.wakewords", desc: "cfg.hub.res.wakewords" },
  { id: "agentes", icon: "robot", title: "nav.agentes", desc: "cfg.hub.res.agentes" },
  { id: "acciones", icon: "listChecks", title: "nav.acciones", desc: "cfg.hub.res.acciones" },
];

function _cfgConectarRecursos() {
  document.querySelectorAll("[data-cfg-goto]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-cfg-goto");
      const recurso = CFG_RECURSOS.find((r) => r.id === id);
      const etiqueta = recurso ? t(recurso.title) : t("nav.configuracion");
      irASeccion(id, true, _trailRecursoConfig(id, etiqueta));
    });
  });
}

function _atajosActualizarEstadoReset() {
  const boton = document.getElementById("cfg-atajos-restablecer-todos");
  const motor = window.AtajosTeclado;
  if (!boton || !motor || typeof motor.obtenerConfiguracion !== "function") return;
  try {
    const configuracion = motor.obtenerConfiguracion();
    const tienePersonalizaciones = Array.isArray(configuracion?.actions)
      && configuracion.actions.some((accion) => accion.overridden === true);
    boton.disabled = !tienePersonalizaciones;
  } catch {
    boton.disabled = true;
  }
}

function renderConfigAtajos() {
  configuracionVista = "atajos";
  if (typeof guardarSeccionActual === "function") guardarSeccionActual();

  const motor = window.AtajosTeclado;
  setView(
    t("atajos.titulo"),
    t("atajos.descripcion"),
    `
      <div class="cfg-atajos" id="cfg-atajos">
        <div id="cfg-atajos-holder" class="cfg-atajos-holder"></div>
      </div>
    `,
    `
      <button type="button" class="btn btn-ghost" id="cfg-btn-volver">
        ${icon("chevronLeft")}${esc(t("cfg.back"))}
      </button>
      <button type="button" class="btn btn-outline" id="cfg-atajos-restablecer-todos">
        ${icon("refresh")}${esc(t("atajos.restablecer_todos"))}
      </button>
    `,
    trailConfiguracion(t("atajos.titulo")),
  );

  _cfgConectarVolver();

  const holder = document.getElementById("cfg-atajos-holder");
  if (!motor || typeof motor.renderizar !== "function") {
    if (holder) holder.innerHTML = `<p class="atajos-teclado-vacio" role="alert">${esc(t("atajos.error.accion", { accion: t("atajos.titulo") }))}</p>`;
    return;
  }

  try {
    motor.renderizar(holder, {
      variant: "table",
      headingLevel: 3,
      onChange: () => _atajosActualizarEstadoReset(),
    });
  } catch (error) {
    holder.innerHTML = `<p class="atajos-teclado-vacio" role="alert">${esc(t("atajos.error.ejecucion", {
      accion: t("atajos.titulo"),
      error: error?.message || String(error),
    }))}</p>`;
    return;
  }

  _atajosActualizarEstadoReset();
  document.getElementById("cfg-atajos-restablecer-todos")?.addEventListener("click", async () => {
    const ok = await confirmarAccion({
      titulo: t("atajos.restablecer_todos"),
      mensaje: t("atajos.confirm.restablecer_todos"),
      confirmar: t("atajos.restablecer_todos"),
      icono: "triangleAlert",
      severidad: "danger",
    });
    if (!ok) return;
    try {
      motor.restaurar();
    } catch (error) {
      toast(tError(error?.message || String(error)), true);
    }
  });
}

async function renderConfigPreferencias() {
  setView(
    t("cfg.prefs.title"),
    t("cfg.prefs.lede"),
    `<div id="cfg-preferencias">
       <section class="cfg-tema" id="cfg-idioma" aria-labelledby="cfg-idioma-title">
         <div class="cfg-tema-head">
           <h2 id="cfg-idioma-title">${t("ui.idioma")}</h2>
           <p class="hint">${t("cfg.lang_desc")}</p>
         </div>
         <div class="cfg-tema-opciones" role="group" aria-labelledby="cfg-idioma-title">
           <button type="button" class="cfg-tema-opcion" data-cfg-idioma="es" aria-pressed="${currentLang === "es"}">${t("cfg.lang_es")}</button>
           <button type="button" class="cfg-tema-opcion" data-cfg-idioma="en" aria-pressed="${currentLang === "en"}">${t("cfg.lang_en")}</button>
         </div>
       </section>
       <section class="cfg-tema" id="cfg-geografia" aria-labelledby="cfg-geo-title">
         <div class="cfg-tema-head">
           <h2 id="cfg-geo-title">${t("cfg.geo.title")}</h2>
           <p class="hint">${t("cfg.geo.desc")}</p>
         </div>
         <div class="cfg-geo-grid">
           <div class="cfg-geo-campo">
             <label for="geo-zona">${t("cfg.geo.zona")}</label>
             <input class="input" id="geo-zona" list="geo-zonas" autocomplete="off"
               aria-describedby="geo-zona-hint" spellcheck="false" />
             <datalist id="geo-zonas">
               <option value="auto"></option>
               <option value="America/Mexico_City"></option>
               <option value="America/New_York"></option>
               <option value="America/Los_Angeles"></option>
               <option value="America/Bogota"></option>
               <option value="America/Argentina/Buenos_Aires"></option>
               <option value="Europe/Madrid"></option>
               <option value="UTC"></option>
             </datalist>
             <p class="hint" id="geo-zona-hint">${t("cfg.geo.zona_hint")}</p>
             <button type="button" class="btn btn-ghost btn-xs" id="geo-zona-auto">${icon("globe")}${t("cfg.geo.zona_auto")}</button>
           </div>
           <div class="cfg-geo-campo">
             <label for="geo-lat">${t("cfg.geo.lat")}</label>
             <input class="input mono" id="geo-lat" inputmode="decimal" autocomplete="off" />
           </div>
           <div class="cfg-geo-campo">
             <label for="geo-lng">${t("cfg.geo.lng")}</label>
             <input class="input mono" id="geo-lng" inputmode="decimal" autocomplete="off" />
           </div>
           <div class="cfg-geo-campo">
             <label for="geo-nombre">${t("cfg.geo.nombre")}</label>
             <input class="input" id="geo-nombre" maxlength="120" autocomplete="off" />
           </div>
           <div class="cfg-geo-actions">
             <button type="button" class="btn btn-ghost btn-xs" id="geo-detectar">${icon("pin")}${t("cfg.geo.detectar")}</button>
             <button type="button" class="btn btn-ghost btn-xs" id="geo-hora-actualizar">${icon("refresh")}${t("cfg.geo.actualizar")}</button>
           </div>
         </div>
         <p class="cfg-geo-hora" id="geo-hora" role="status" aria-live="polite"><span class="sk sk-line is-40" aria-hidden="true"></span><span class="sk-sr">${esc(t("org.cargando"))}</span></p>
         <p class="cfg-geo-estado" id="geo-estado" role="alert" hidden></p>
       </section>
       <div id="cfg-tema-holder"></div>
       <div id="cfg-holder">${cargandoSkeleton()}${skeletonTarjetas(2)}</div>
     </div>`,
    _cfgBotonVolver(),
    _trailConfig(t("cfg.prefs.title"))
  );
  _cfgConectarVolver();
  renderConfigThemeSelector();
  cargarGeografia();

  document.querySelectorAll("[data-cfg-idioma]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const lang = btn.getAttribute("data-cfg-idioma");
      if (lang === currentLang) return;
      try {
        await setLang(lang);
        toast(t("cfg.saved", { nombre: nombreAsistente }));
        renderConfigPreferencias();
      } catch (e) {
        toast(tError(e.message), true);
      }
    });
  });

  try {
    const filas = await api("/configuracion");
    _filasCfg = filas;
    const preferidas = CONFIG_PREFERENCIAS
      .map((clave) => filas.find((f) => f.clave === clave))
      .filter(Boolean);
    const holder = document.getElementById("cfg-holder");
    if (!holder) return;
    if (!preferidas.length) {
      holder.innerHTML = emptyState(t("cfg.empty"));
      return;
    }
    holder.innerHTML = _cfgTabla(preferidas, t("cfg.prefs.title"));
    _conectarControlesConfig();
  } catch (error) {
    const holder = document.getElementById("cfg-holder");
    if (holder) holder.innerHTML = `<div class="service-error" role="alert">${icon("triangleAlert")}<div><strong>${t("cfg.error")}</strong><p>${esc(tError(error.message))}</p></div></div>`;
  }
}

async function cargarGeografia() {
  const zona = document.getElementById("geo-zona");
  const lat = document.getElementById("geo-lat");
  const lng = document.getElementById("geo-lng");
  const nombre = document.getElementById("geo-nombre");
  const hora = document.getElementById("geo-hora");
  const estado = document.getElementById("geo-estado");
  if (!zona || !lat || !lng || !nombre || !hora || !estado) return;

  const avisar = (mensaje, esError) => {
    estado.textContent = mensaje || "";
    estado.hidden = !mensaje;
    estado.setAttribute("aria-invalid", esError ? "true" : "false");
  };

  const actualizarHora = async () => {
    try {
      const r = await api("/geografia/hora");
      hora.textContent = `${t("cfg.geo.hora")}: ${r.texto} · ${r.zona}`;
    } catch (e) {
      avisar(tError(e.message), true);
    }
  };

  const guardar = async (cambios) => {
    try {
      const r = await api("/geografia/detectar", { method: "POST", body: JSON.stringify(cambios) });
      avisar(t("cfg.geo.guardado"), false);
      [zona, lat, lng, nombre].forEach((el) => el.removeAttribute("aria-invalid"));
      await actualizarHora();
      return r.config;
    } catch (e) {
      avisar(tError(e.message), true);
      return null;
    }
  };

  try {
    const config = await api("/geografia/config");
    zona.value = config.zona || "auto";
    lat.value = config.latitud || "";
    lng.value = config.longitud || "";
    nombre.value = config.nombre || "";
    await actualizarHora();
  } catch (e) {
    avisar(tError(e.message), true);
    return;
  }

  document.getElementById("geo-zona-auto")?.addEventListener("click", async () => {
    zona.value = "auto";
    await guardar({ zona: "auto" });
  });
  document.getElementById("geo-hora-actualizar")?.addEventListener("click", actualizarHora);

  zona.addEventListener("change", async () => {
    const valor = zona.value.trim() || "auto";
    try {
      await api("/geografia/hora?zona=" + encodeURIComponent(valor));
    } catch (e) {
      zona.setAttribute("aria-invalid", "true");
      avisar(t("cfg.geo.error_zona"), true);
      return;
    }
    await guardar({ zona: valor });
  });

  const guardarCoordenadas = async () => {
    const a = Number(lat.value);
    const b = Number(lng.value);
    const valido = lat.value !== "" && lng.value !== "" &&
      Number.isFinite(a) && a >= -90 && a <= 90 &&
      Number.isFinite(b) && b >= -180 && b <= 180;
    if (!valido) {
      lat.setAttribute("aria-invalid", "true");
      lng.setAttribute("aria-invalid", "true");
      avisar(t("cfg.geo.error_coords"), true);
      return;
    }
    await guardar({ latitud: a, longitud: b });
  };
  lat.addEventListener("change", guardarCoordenadas);
  lng.addEventListener("change", guardarCoordenadas);
  nombre.addEventListener("change", async () => guardar({ nombre: nombre.value }));

  document.getElementById("geo-detectar")?.addEventListener("click", () => {
    avisar("", false);
    if (!navigator.geolocation) {
      avisar(t("cfg.geo.permiso"), true);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        lat.value = String(Number(pos.coords.latitude.toFixed(6)));
        lng.value = String(Number(pos.coords.longitude.toFixed(6)));
        if (!nombre.value.trim()) nombre.value = t("cfg.geo.detectada");
        const config = await guardar({
          latitud: lat.value,
          longitud: lng.value,
          nombre: nombre.value,
        });
        if (config) avisar(t("cfg.geo.guardado"), false);
      },
      () => avisar(t("cfg.geo.permiso"), true),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 300000 }
    );
  });
}

/* SelectorLight/Dark/Auto. Es el único lugar donde se puede volver a
   "auto" después de usar el botón compacto de la barra lateral. */
function renderConfigThemeSelector() {
  const holder = document.getElementById("cfg-tema-holder");
  if (!holder || typeof THEME_OPTIONS === "undefined") return;
  const actual = typeof temaGuardado === "function" ? temaGuardado() : "auto";
  holder.innerHTML = `
    <section class="cfg-tema" id="cfg-apariencia" aria-labelledby="cfg-tema-title">
      <div class="cfg-tema-head">
        <h2 id="cfg-tema-title">${t("ui.apariencia")}</h2>
        <p class="hint">${t("cfg.theme_desc")}</p>
      </div>
      <div class="cfg-tema-opciones" role="group" aria-labelledby="cfg-tema-title">
        ${THEME_OPTIONS.map((op) => `
          <button type="button" class="cfg-tema-opcion" data-cfg-tema="${op.id}"
                  aria-pressed="${op.id === actual}">
            ${icon(op.icon)}<span>${t(op.label)}</span>
          </button>
        `).join("")}
      </div>
    </section>
  `;
  holder.querySelectorAll("[data-cfg-tema]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setTema(btn.getAttribute("data-cfg-tema"));
    });
  });
}

async function renderConfigAvanzado() {
  setView(
    t("cfg.advanced.title"),
    t("cfg.advanced.lede"),
    `<div id="cfg-avanzado"><div id="cfg-holder">${cargandoSkeleton()}${skeletonTarjetas(2)}</div></div>`,
    `${_cfgBotonVolver()}<button type="button" class="btn btn-ghost" id="cfg-btn-reset">${icon("refresh")}${t("cfg.reset_btn")}</button>`,
    _trailConfig(t("cfg.advanced.title"))
  );
  _cfgConectarVolver();
  document.getElementById("cfg-btn-reset")?.addEventListener("click", restablecerConfig);

  try {
    const filas = await api("/configuracion");
    // Las preferencias viven sóLO en su página: no se duplican aquí.
    renderConfigSecciones(filas.filter((f) => !CONFIG_PREFERENCIAS_SET.has(f.clave)));
  } catch (error) {
    const holder = document.getElementById("cfg-holder");
    if (holder) holder.innerHTML = `<div class="service-error" role="alert">${icon("triangleAlert")}<div><strong>${t("cfg.error")}</strong><p>${esc(tError(error.message))}</p></div></div>`;
  }
}

function _cfgTabla(items, titulo) {
  const captionId = "cfg-prefs-table-caption";
  return `
    <div class="table-wrap cfg-settings-table-wrap" role="region" tabindex="0" aria-labelledby="${captionId}">
      <div class="cfg-table-head">
        <h2>${esc(titulo)}</h2>
      </div>
      <table class="responsive cfg-settings-table">
        <caption class="visually-hidden" id="${captionId}">${esc(titulo)}</caption>
        <thead><tr>
          <th scope="col">${t("cfg.table.clave")}</th>
          <th scope="col">${t("cfg.table.valor")}</th>
          <th scope="col">${t("ui.acciones")}</th>
        </tr></thead>
        <tbody>
          ${items.map((c) => {
            const hintKey = `cfg.hint.${c.clave}`;
            const hint = t(hintKey) !== hintKey ? t(hintKey) : "";
            const descripcion = tDB(`cfg.desc.${c.clave}`, c.descripcion || "");
            return `
              <tr>
                <th scope="row" data-label="${t("cfg.table.clave")}" class="cfg-row-head">
                  ${_renderEtiquetaConfig(c)}
                  <div class="cell-sub" id="cfg-desc-${esc(c.clave)}">${esc(descripcion)}${hint ? ` ${esc(hint)}` : ""}</div>
                </th>
                <td data-label="${t("cfg.table.valor")}">${_renderValorConfig(c)}</td>
                <td data-label="${t("ui.acciones")}" class="cell-stack">${_renderAccionesConfig(c)}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderConfigSecciones(filas) {
  const holder = document.getElementById("cfg-holder");
  if (!holder) return;

  if (!filas.length) {
    holder.innerHTML = emptyState(t("cfg.empty"));
    return;
  }

  _filasCfg = filas;
  _clavesDerivadas = new Set(
    filas
      .filter(f => f.clave.endsWith("_PORT"))
      .map(f => f.clave.slice(0, -"_PORT".length) + "_URL")
      .filter(k => filas.some(f => f.clave === k))
  );

  const grupos = new Map();
  for (const f of filas) {
    const cat = f.categoria || "general";
    if (!grupos.has(cat)) grupos.set(cat, []);
    grupos.get(cat).push(f);
  }

  const gruposArr = [...grupos.entries()]
    .map(([cat, items]) => ({ cat, items, ..._infoCategoria(cat) }))
    .sort((a, b) => a.orden - b.orden);

  let html = "";
  for (const g of gruposArr) {
    const safeCat = String(g.cat).replace(/[^A-Za-z0-9_-]/g, "-");
    const urlsToggleId = `cfg-editar-urls-${safeCat}`;
    const captionId = `cfg-table-caption-${safeCat}`;
    html += `
      <div class="table-wrap cfg-settings-table-wrap cfg-config-section" role="region" tabindex="0" aria-labelledby="${captionId}">
        <div class="cfg-config-section-head">
          <h3 class="cfg-config-section-title">${esc(t(g.titulo))}</h3>
          ${g.desc ? `<p class="hint cfg-config-section-description">${esc(t(g.desc))}</p>` : ""}
          ${g.items.some(c => _clavesDerivadas.has(c.clave)) ? `
            <label class="cfg-urls-toggle" for="${urlsToggleId}">
              <input type="checkbox" id="${urlsToggleId}" data-cfg-urls-toggle ${_editarUrls ? "checked" : ""}>
              <span>${esc(t("cfg.urls_edit_toggle"))}</span>
            </label>
            ${_editarUrls ? `<p class="hint cfg-urls-hint">${esc(t("cfg.urls_edit_hint"))}</p>` : ""}
          ` : ""}
        </div>
        <table class="responsive cfg-settings-table">
          <caption class="visually-hidden" id="${captionId}">${esc(t(g.titulo))}</caption>
          <thead><tr>
            <th scope="col">${t("cfg.table.clave")}</th>
            <th scope="col">${t("cfg.table.valor")}</th>
            <th scope="col">${t("ui.acciones")}</th>
          </tr></thead>
          <tbody>
            ${g.items.map((c) => {
              const hintKey = `cfg.hint.${c.clave}`;
              const hint = t(hintKey) !== hintKey ? ` ${esc(t(hintKey))}` : "";
              const descripcion = tDB(`cfg.desc.${c.clave}`, c.descripcion || "");
              return `
              <tr>
                <th scope="row" data-label="${t("cfg.table.clave")}" class="cfg-row-head">
                  ${_renderEtiquetaConfig(c)}
                  <div class="cell-sub" id="cfg-desc-${esc(c.clave)}">${esc(descripcion)}${hint}</div>
                </th>
                <td data-label="${t("cfg.table.valor")}">${_renderValorConfig(c)}</td>
                <td data-label="${t("ui.acciones")}" class="cell-stack">${_renderAccionesConfig(c)}</td>
              </tr>
            `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  holder.innerHTML = html;
  _conectarControlesConfig();
}

async function restablecerConfig() {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("cfg.reset_confirm", { nombre: nombreAsistente }),
    detalle: t("confirm.irreversible"),
    confirmar: t("confirm.aceptar"),
    peligro: true,
    icono: "refresh",
  });
  if (!ok) return;
  try {
    const r = await api("/configuracion/restablecer", { method: "POST" });
    toast(t("cfg.reset_ok", { n: r.restauradas, nombre: nombreAsistente }));
    await vistaConfiguracion();
  } catch (e) { toast(tError(e.message), true); }
}

function _validarValorConfig(clave, valorBruto) {
  const fila = _filasCfg.find(f => f.clave === clave);
  const valor = String(valorBruto ?? "").trim();

  if (fila?.tipo === "bool" || CONFIG_BOOL_KEYS.has(clave)) {
    return { ok: true, valor: _normalizarBooleano(valor) };
  }
  if (clave === "IDIOMA") {
    return ["es", "en"].includes(valor)
      ? { ok: true, valor }
      : { ok: false, motivo: "cfg.invalid.idioma" };
  }
  if (clave.endsWith("_PORT")) {
    const n = parseInt(valor, 10);
    return Number.isFinite(n) && n >= 1024 && n <= 65535
      ? { ok: true, valor: String(n) }
      : { ok: false, motivo: "cfg.port_invalid" };
  }
  if (clave.endsWith("_URL")) {
    try {
      const url = new URL(valor);
      if (!["http:", "https:"].includes(url.protocol) || /\s/.test(valor)) throw new Error("protocolo");
      return { ok: true, valor };
    } catch {
      return { ok: false, motivo: "cfg.invalid.url" };
    }
  }
  const dispositivo = String(_filasCfg.find(f => f.clave === "WHISPER_DEVICE")?.valor || "").trim();
  const computo = String(_filasCfg.find(f => f.clave === "WHISPER_COMPUTE_TYPE")?.valor || "").trim();
  if (clave === "WHISPER_DEVICE" || clave === "WHISPER_COMPUTE_TYPE") {
    const opciones = CONFIG_SELECTS[clave]?.map(o => o.valor) || [];
    if (!opciones.includes(valor)) return { ok: false, motivo: "cfg.invalid.opcion" };
    const dispositivoFinal = clave === "WHISPER_DEVICE" ? valor : dispositivo;
    const computoFinal = clave === "WHISPER_COMPUTE_TYPE" ? valor : computo;
    if (dispositivoFinal === "cpu" && ["float16", "int8_float16"].includes(computoFinal)) {
      return { ok: false, motivo: "cfg.invalid.whisper_combo" };
    }
    return { ok: true, valor };
  }
  if (clave === "WHISPER_LANGUAGE") {
    return !valor || /^[a-z]{2,3}$/i.test(valor)
      ? { ok: true, valor: valor.toLowerCase() }
      : { ok: false, motivo: "cfg.invalid.idioma" };
  }
  if (clave === "WAKEWORD_ACTIVA") {
    return valor && !valor.includes("..") && !/[\\/]/.test(valor)
      ? { ok: true, valor }
      : { ok: false, motivo: "cfg.invalid.wakeword" };
  }
  if (fila?.tipo === "int" || fila?.tipo === "float") {
    if (!valor || !Number.isFinite(Number(valor))) {
      return { ok: false, motivo: "cfg.invalid.numero" };
    }
    const numero = Number(valor);
    if (numero < 0 || (fila.tipo === "int" && !Number.isInteger(numero))) {
      return { ok: false, motivo: "cfg.invalid.numero" };
    }
    return { ok: true, valor: fila.tipo === "int" ? String(numero) : valor };
  }
  if (/_DIR$|_JS$|_RUTA$|WORKSPACE_ROOT$/.test(clave)) {
    return valor && !valor.includes("..")
      ? { ok: true, valor }
      : { ok: false, motivo: "cfg.invalid.ruta" };
  }
  return { ok: true, valor };
}

async function guardarConfig(clave) {
  const input = document.getElementById("cfg-" + clave);
  if (!input) return;
  const validado = _validarValorConfig(clave, input.value);
  if (!validado.ok) {
    const motivo = validado.motivo === "cfg.port_invalid"
      ? t("cfg.port_invalid", { valor: input.value, min: 1024, max: 65535 })
      : t(validado.motivo);
    input.setAttribute("aria-invalid", "true");
    input.focus({ preventScroll: true });
    return toast(t("cfg.invalid", { clave, motivo }), true);
  }
  input.removeAttribute("aria-invalid");
  try {
    const r = await api(`/configuracion/${encodeURIComponent(clave)}`, { method: "PUT", body: JSON.stringify({ valor: validado.valor }) });
    toast(t("cfg.saved", { nombre: nombreAsistente }));
    // Si el backend sincronizó alguna URL, recargamos para mostrarla actualizada.
    if (r?.sincronizadas?.length) await vistaConfiguracion();
  } catch (e) { toast(tError(e.message), true); }
}

// ==================================================================
// VOCES
// ==================================================================
async function vistaVoces() {
  setView(t("voz.title"), t("voz.lede"), `
    <form class="inline-panel open cfg-voice-upload" id="voz-form">
      <div class="field-row">
        <div class="field">
          <label for="voz-nombre">${t("voz.form.nombre")}</label>
          <input type="text" class="input mono" id="voz-nombre" name="nombre" placeholder="${t("voz.form.nombre_placeholder")}" />
        </div>
        <div class="field">
          <label for="voz-idioma">${t("voz.form.idioma")}</label>
          <input type="text" class="input" id="voz-idioma" name="idioma" placeholder="${t("voz.form.idioma_placeholder")}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="voz-onnx">${t("voz.form.onnx")}</label>
          <input type="file" class="input" id="voz-onnx" name="onnx" accept=".onnx" />
        </div>
        <div class="field">
          <label for="voz-json">${t("voz.form.json")}</label>
          <input type="file" class="input" id="voz-json" name="json" accept=".json,application/json" />
        </div>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary" id="btn-subir-voz">${icon("plus")}${t("voz.btn_subir")}</button>
      </div>
    </form>
    <div class="table-wrap cfg-resource-table-wrap" role="region" tabindex="0" aria-labelledby="voz-table-caption">
      <table class="responsive cfg-resource-table cfg-voice-table">
        <caption class="visually-hidden" id="voz-table-caption">${t("voz.title")}</caption>
        <thead><tr>
          <th scope="col">${t("voz.table.voz")}</th>
          <th scope="col">${t("voz.table.idioma")}</th>
          <th scope="col">${t("voz.table.ruta")}</th>
          <th scope="col">${t("voz.table.estado")}</th>
        </tr></thead>
        <tbody id="voz-body"></tbody>
      </table>
    </div>
  `);
  document.getElementById("voz-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    subirVoz();
  });

  const filas = await api("/voces");
  const body = document.getElementById("voz-body");
  if (!body || !document.contains(body)) return;
  body.innerHTML = filas.length ? filas.map(v => `
    <tr>
      <th scope="row" data-label="${t("voz.table.voz")}" class="cfg-voice-name cfg-row-head">${esc(v.nombre)}</th>
      <td data-label="${t("voz.table.idioma")}">${esc(v.idioma || "—")}</td>
      <td data-label="${t("voz.table.ruta")}" class="cell-sub cfg-voice-path">${esc(v.ruta_onnx)}</td>
      <td data-label="${t("voz.table.estado")}">${v.activa
        ? `<span class="pill pill-sage"><span class="pill-dot" aria-hidden="true"></span>${t("voz.activa")}</span>`
        : `<button type="button" class="btn btn-ghost" data-voice-activate="${esc(v.id)}"
             aria-label="${esc(`${t("voz.activar_btn")}: ${v.nombre}`)}">${t("voz.activar_btn")}</button>`}
      </td>
    </tr>
  `).join("") : `<tr><td colspan="4">${emptyState(t("voz.empty"))}</td></tr>`;

  body.querySelectorAll("[data-voice-activate]").forEach(btn => {
    btn.addEventListener("click", () => activarVoz(btn.dataset.voiceActivate));
  });
}

async function subirVoz() {
  const nombre = document.getElementById("voz-nombre").value.trim();
  const idioma = document.getElementById("voz-idioma").value.trim();
  const onnx = document.getElementById("voz-onnx").files[0];
  const json = document.getElementById("voz-json").files[0];
  if (!nombre) return toast(t("voz.falta_nombre"), true);
  if (!onnx || !json) return toast(t("voz.faltan_archivos"), true);

  const fd = new FormData();
  fd.append("nombre", nombre);
  fd.append("idioma", idioma);
  fd.append("onnx", onnx);
  fd.append("json", json);

  const btn = document.getElementById("btn-subir-voz");
  if (btn) btn.disabled = true;
  try {
    const r = await fetch("/api/voces", { method: "POST", body: fd });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || t("error.http", { status: r.status }));
    toast(t("voz.subida"));
    vistaVoces();
  } catch (e) { toast(tError(e.message), true); }
  finally { if (btn) btn.disabled = false; }
}

async function activarVoz(id) {
  try {
    await api(`/voces/${id}/activar`, { method: "POST" });
    toast(t("voz.activada"));
    vistaVoces();
  } catch (e) { toast(tError(e.message), true); }
}

// ==================================================================
// FRASES ALUCINADAS
// ==================================================================
async function vistaFrases() {
  setView(t("frases.title"), t("frases.lede"), `
    <form class="toolbar cfg-frase-form" id="frases-form">
      <label class="visually-hidden" for="nueva-frase">${t("tour.frases.input.title")}</label>
      <input type="text" class="input cfg-frase-input" id="nueva-frase" name="frase" placeholder="${t("frases.input_placeholder")}" />
      <button type="submit" class="btn btn-primary" id="btn-agregar-frase">${icon("plus")}${t("frases.btn_agregar")}</button>
    </form>
    <div class="table-wrap cfg-resource-table-wrap" role="region" tabindex="0" aria-labelledby="frases-table-caption">
      <table class="responsive cfg-resource-table cfg-phrase-table">
        <caption class="visually-hidden" id="frases-table-caption">${t("frases.title")}</caption>
        <thead><tr>
          <th scope="col">${t("frases.title")}</th>
          <th scope="col">${t("ui.acciones")}</th>
        </tr></thead>
        <tbody id="frases-body"></tbody>
      </table>
    </div>
  `);
  document.getElementById("frases-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    agregarFrase();
  });
  await recargarFrases();
}

async function recargarFrases() {
  const filas = await api("/frases");
  const body = document.getElementById("frases-body");
  if (!body || !document.contains(body)) return;
  body.innerHTML = filas.length ? filas.map(f => `
    <tr>
      <th scope="row" data-label="${t("frases.title")}" class="cfg-frase-value cfg-row-head">${esc(f.frase)}</th>
      <td data-label="${t("ui.acciones")}" class="cfg-frase-actions">
        <button type="button" class="btn btn-danger" data-frase-borrar data-frase-id="${esc(f.id)}"
                data-frase-texto="${esc(f.frase)}"
                aria-label="${esc(`${t("frases.btn_quitar")}: ${f.frase}`)}">${icon("trash")}${t("frases.btn_quitar")}</button>
      </td>
    </tr>
  `).join("") : `<tr><td colspan="2" data-label="${t("frases.title")}">${emptyState(t("frases.empty"))}</td></tr>`;

  body.querySelectorAll("[data-frase-borrar]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.fraseId);
      borrarFrase(id, btn.dataset.fraseTexto);
    });
  });
}

async function agregarFrase() {
  const input = document.getElementById("nueva-frase");
  const frase = input.value.trim();
  if (!frase) return;
  try {
    await api("/frases", { method: "POST", body: JSON.stringify({ frase }) });
    input.value = "";
    toast(t("frases.agregada"));
    recargarFrases();
  } catch (e) { toast(tError(e.message), true); }
}

async function borrarFrase(id, frase) {
  const fraseEnTabla = document.querySelector(`[data-frase-borrar][data-frase-id="${id}"]`)?.dataset.fraseTexto;
  const nombre = String(frase ?? fraseEnTabla ?? "").trim();
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: `${t("ui.eliminar")} “${nombre || `#${id}`}”?`,
    detalle: t("confirm.irreversible"),
    confirmar: t("frases.btn_quitar"),
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  try {
    await api(`/frases/${id}`, { method: "DELETE" });
    recargarFrases();
  } catch (e) { toast(tError(e.message), true); }
}
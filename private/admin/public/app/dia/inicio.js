// ==================================================================
// INICIO — centro de control de Vexi
//
// Una sola pantalla, sin ruido:
//   · Cabecera con el estado y los dos controles esenciales (core).
//   · Columna principal: servicios, resumen, cadena de proveedores y un
//     panel plegable con el catálogo de acciones.
//   · Columna lateral: alertas, voz, calendario, accesos rápidos y chat IA.
//     El calendario va justo debajo de "Encender voz" y encima de los accesos.
//
// Los destinos secundarios (plugins, filtro, configuración) viven en sus
// propias secciones; aquí sólo se enlazan. Los datos siguen viniendo del
// backend (/estado, /acciones, /proveedores, /voces, /frases, /plugins).
// ==================================================================

/* Dependencia canónica: core.js debe seguir exponiendo
   window.agruparAccionesPorCategoria. Este adaptador es el único fallback
   local y mantiene el mismo contrato para Inicio y Acciones. */
window.__gruposAccionesColapsados = window.__gruposAccionesColapsados || new Set();
window.__agruparAccionesPorCategoriaUI = function(acciones) {
  if (typeof window.agruparAccionesPorCategoria === "function") {
    return window.agruparAccionesPorCategoria(acciones);
  }

  const SIN_CATEGORIA = "__sin_categoria__";
  const porCategoria = new Map();
  (acciones || []).forEach(accion => {
    const categoria = (accion.categoria || "").trim();
    const clave = categoria || SIN_CATEGORIA;
    if (!porCategoria.has(clave)) porCategoria.set(clave, []);
    porCategoria.get(clave).push(accion);
  });

  const locale = typeof currentLang !== "undefined" && currentLang === "en" ? "en" : "es";
  const claves = [...porCategoria.keys()]
    .filter(clave => clave !== SIN_CATEGORIA)
    .sort((a, b) => a.localeCompare(b, locale));
  if (porCategoria.has(SIN_CATEGORIA)) claves.push(SIN_CATEGORIA);

  return claves.map(clave => ({
    clave,
    titulo: clave === SIN_CATEGORIA ? t("acciones.sin_categoria") : clave,
    acciones: porCategoria.get(clave),
  }));
};

function inConectarNavegacionInicio() {
  const contenedor = document.getElementById("view");
  if (!contenedor || contenedor.dataset.inicioNavegacion === "1") return;
  contenedor.dataset.inicioNavegacion = "1";
  contenedor.addEventListener("click", (evento) => {
    const boton = evento.target instanceof Element
      ? evento.target.closest("button[data-home-section]")
      : null;
    if (!boton || !contenedor.contains(boton)) return;
    if (boton.dataset.homeStopSummary === "true") {
      evento.preventDefault();
      evento.stopPropagation();
    }
    const destino = boton.dataset.homeSection;
    if (destino && typeof irASeccion === "function") irASeccion(destino);
  });
}

async function vistaInicio() {
  setView(
    t("nav.inicio"),
    t("inicio.lede"),
    `
    <div class="home">

      <!-- 1. Estado general: una mirada y dos controles -->
      <section class="home-hero" id="in-core" aria-labelledby="in-hero-title">
        <div class="home-hero-id">
          <span class="home-hero-mark" aria-hidden="true">${icon("robot")}</span>
          <div class="home-hero-copy">
            <h2 class="home-hero-title" id="in-hero-title">${esc(nombreAsistente || "Vexi")}</h2>
            <p class="home-hero-sub" id="in-core-sub">${t("status.verificando")}</p>
          </div>
          <span class="status-pill pending" id="in-core-pill" role="status" aria-live="polite"><span class="d" aria-hidden="true"></span><span id="in-core-pill-text">${t("status.verificando")}</span></span>
        </div>
        <div class="home-hero-actions">
          <button class="btn btn-primary" id="in-core-btn-iniciar">${icon("play")}${t("inicio.btn_iniciar_core")}</button>
          <button class="btn btn-danger" id="in-core-btn-detener">${icon("ban")}${t("inicio.btn_detener_core")}</button>
        </div>
      </section>

      <nav class="home-quickbar" aria-label="${t("inicio.quick.title")}">
        <ul class="home-quick-list" id="in-quick"></ul>
      </nav>

      <div class="home-layout">
        <div class="home-main">

          <section class="home-card">
            <header class="home-card-head">
              <div class="home-card-title-wrap">
                <div class="home-card-title-copy">
                  <h2>${t("inicio.services.title")}</h2>
                  <p class="home-card-sub" id="in-services-sub"></p>
                </div>
              </div>
            </header>
            <div class="svc-table" id="in-services" aria-busy="true">
              ${skeletonServiciosInicio(3)}
            </div>
          </section>

          <section class="home-card">
            <header class="home-card-head">
              <div class="home-card-title-wrap">
                <h2>${t("inicio.metrics.aria")}</h2>
              </div>
            </header>
            <div class="metric-strip" id="in-stats" aria-label="${t("inicio.metrics.aria")}"></div>
          </section>

          <section class="home-card">
            <header class="home-card-head">
              <div class="home-card-title-wrap">
                <div class="home-card-title-copy">
                  <h2>${t("inicio.proveedores_title")}</h2>
                  <p class="home-card-sub">${t("inicio.proveedores_hint")}</p>
                </div>
              </div>
              <button type="button" class="btn btn-ghost btn-xs" data-home-section="proveedores">${t("inicio.btn_gestionar")}${icon("chevronRight")}</button>
            </header>
            <div class="home-card-body">
              <div class="chain-row" id="in-chain"></div>
            </div>
          </section>

          <details class="home-fold" id="in-acciones-fold" open>
            <summary class="home-fold-summary">
              <span class="home-fold-copy">
                <strong>${t("inicio.acciones_title")}</strong>
                <span class="home-card-sub" id="in-acciones-sub"></span>
              </span>
              <button type="button" class="btn btn-ghost btn-xs home-fold-link"
                data-home-section="acciones" data-home-stop-summary="true">${t("inicio.btn_ver_todas")}</button>
              <span class="home-fold-chevron" aria-hidden="true">${icon("chevronDown")}</span>
            </summary>
            <div class="home-fold-body" id="in-acciones-tabla" aria-busy="true">
              ${cargandoSkeleton()}${skeletonLista(4)}
            </div>
          </details>

        </div>

        <aside class="home-side">

          <section class="home-alerts" id="in-alerts" hidden aria-label="${t("inicio.alerts.title")}">
            <h2 class="home-alerts-title">${icon("triangleAlert")}<span>${t("inicio.alerts.title")}</span></h2>
            <div class="alert-list" id="in-alerts-list"></div>
          </section>

          <section class="home-card home-voice" id="in-voz">
            <header class="home-card-head">
              <div class="home-card-title-wrap">
                <h2>${t("inicio.voz_title")}</h2>
              </div>
              <span class="status-pill pending" id="in-voz-pill" role="status" aria-live="polite"><span class="d" aria-hidden="true"></span><span id="in-voz-pill-text">${t("status.verificando")}</span></span>
            </header>
            <div class="home-card-body">
              <p class="home-card-sub" id="in-voz-sub">${t("status.verificando")}</p>
              <p class="home-hint">${t("inicio.voz_hint")}</p>
              <div class="form-actions home-voice-actions">
                <button class="btn btn-primary" id="in-voz-btn-iniciar">${icon("play")}${t("inicio.btn_encender_voz")}</button>
                <button class="btn btn-danger" id="in-voz-btn-detener">${icon("ban")}${t("inicio.btn_apagar_voz")}</button>
                <button class="btn btn-ghost" id="in-btn-log">${icon("terminal")}${t("inicio.btn_ver_log")}</button>
                <button class="btn btn-ghost" id="in-btn-probar">${icon("volume")}${t("inicio.btn_probar_sintesis")} <span class="visually-hidden"></span></button>
              </div>
              <div class="inline-panel" id="in-log-panel">
                <div class="log-panel-head">
                  <div>
                    <div class="log-panel-title">${t("inicio.log_title")}</div>
                    <div class="log-panel-hint">${t("inicio.log_hint")}</div>
                  </div>
                  <div class="log-panel-actions">
                    <button class="btn btn-ghost" id="in-log-refrescar">${icon("refresh")}${t("inicio.btn_actualizar")}</button>
                    <button class="btn btn-ghost" id="in-log-limpiar">${icon("trash")}${t("inicio.btn_limpiar_log")}</button>
                  </div>
                </div>
                <pre class="log-feed short" id="in-log-contenido"></pre>
              </div>
            </div>
          </section>

          <section class="home-card" id="in-cal">
            <header class="home-card-head">
              <h2>${t("cal.title")}</h2>
              <div class="in-cal-nav" role="group" aria-label="${t("inicio.cal.nav")}">
                <button type="button" class="btn-icon" id="in-cal-prev"
                  aria-label="${t("cal.anterior")}">${icon("chevronLeft")}</button>
                <strong id="in-cal-periodo"></strong>
                <button type="button" class="btn-icon" id="in-cal-next"
                  aria-label="${t("cal.siguiente")}">${icon("chevronRight")}</button>
                <button type="button" class="btn btn-ghost btn-xs" id="in-cal-hoy">${t("cal.hoy")}</button>
              </div>
            </header>
            <div class="in-cal-body">
              <div id="in-cal-grid" class="in-cal-grid" aria-busy="true">
                ${cargandoSkeleton()}${skeletonCalendario()}
              </div>
              <div id="in-cal-aviso" class="in-cal-aviso" role="status" aria-live="polite" hidden></div>
            </div>
            <div id="in-cal-ctx-ancla" class="cal-ctx-ancla" aria-hidden="true"></div>
            <div id="in-cal-ctx-menu" class="cal-ctx-menu" popover="auto"
              aria-label="${t("cal.acciones")}" hidden>
              <div id="in-cal-ctx-grupo" class="cal-ctx-grupo" focusgroup="menu nomemory">
                <button type="button" data-cal-accion="detalle">${t("cal.accion.detalle")}</button>
                <button type="button" data-cal-accion="agregar">${t("cal.accion.agregar")}</button>
                <button type="button" data-cal-accion="cancelar">${t("cal.accion.cancelar")}</button>
                <button type="button" data-cal-accion="alertas">${t("cal.accion.alertas")}</button>
                <button type="button" data-cal-accion="rutinas">${t("cal.accion.rutinas")}</button>
                <button type="button" data-cal-accion="copiar">${t("cal.accion.copiar")}</button>
              </div>
            </div>
            <dialog id="cal-detalle-dialog" class="cal-dialog" aria-labelledby="cal-dialog-titulo">
              <div class="cal-dialog-cab">
                <h3 id="cal-dialog-titulo">${t("cal.detalle")}</h3>
                <button type="button" class="btn-icon" id="cal-dialog-cerrar"
                  aria-label="${t("cal.dialog.cerrar")}">${icon("close")}</button>
              </div>
              <div id="cal-dialog-contenido"></div>
            </dialog>
          </section>

          ${chatIACardHtml()}

        </aside>
      </div>
    </div>
    `
  );

  inConectarNavegacionInicio();

  // ---------------- Acciones del hero ----------------
  document.getElementById("in-core-btn-iniciar").onclick = async () => {
    const btn = document.getElementById("in-core-btn-iniciar");
    btn.disabled = true;
    toast(t("motor.iniciando"));
    try {
      const r = await api("/sistema/core/iniciar", { method: "POST" });
      if (!r.ya_corria) reproducirSonidoSistema("iniciar");
      toast(r.ya_corria ? t("toast.core_ya_corria") : t("toast.core_iniciado"));
    } catch (e) { toast(tError(e.message), true); }
    actualizarMotorVexi();
  };

  document.getElementById("in-core-btn-detener").onclick = async () => {
    const ok = await confirmarAccion({
      titulo: t("confirm.apagar_core"),
      mensaje: t("confirm.core_apagar"),
      confirmar: t("confirm.apagar_core"),
      peligro: false,
      icono: "power",
    });
    if (!ok) return;
    try {
      await api("/sistema/core/detener", { method: "POST" });
      reproducirSonidoSistema("detener");
      toast(t("toast.core_detenido"));
    } catch (e) { toast(tError(e.message), true); }
    actualizarMotorVexi();
  };

  document.getElementById("in-voz-btn-iniciar").onclick = async () => {
    const btn = document.getElementById("in-voz-btn-iniciar");
    btn.disabled = true;
    toast(t("inicio.encendiendo_voz"));
    try {
      const r = await api("/sistema/voz/iniciar", { method: "POST" });
      if (!r.ya_corria) reproducirSonidoSistema("iniciar");
      toast(r.ya_corria ? t("toast.voz_ya_corria") : t("toast.voz_encendida"));
    } catch (e) { toast(tError(e.message), true); }
    actualizarMotorVexi();
  };

  document.getElementById("in-voz-btn-detener").onclick = async () => {
    const ok = await confirmarAccion({
      titulo: t("inicio.btn_apagar_voz"),
      mensaje: t("confirm.voz_apagar"),
      confirmar: t("confirm.aceptar"),
      peligro: false,
      icono: "stopCircle",
    });
    if (!ok) return;
    try {
      await api("/sistema/voz/detener", { method: "POST" });
      toast(t("motor.apagada"));
    } catch (e) { toast(tError(e.message), true); }
    actualizarMotorVexi();
  };

  // ---------------- Registro de voz ----------------
  document.getElementById("in-btn-log").onclick = () => {
    const panel = document.getElementById("in-log-panel");
    const abrir = !panel.classList.contains("open");
    panel.classList.toggle("open");
    if (abrir) cargarLogVexi();
  };
  document.getElementById("in-log-refrescar").onclick = cargarLogVexi;

  document.getElementById("in-log-limpiar").onclick = async () => {
    const btn = document.getElementById("in-log-limpiar");
    const panel = document.getElementById("in-log-panel");
    const estabaAbierto = panel.classList.contains("open");
    if (!estabaAbierto) panel.classList.add("open");

    // Confirmación: vaciar el log es destructivo
    const ok = await confirmarAccion({
      titulo: t("confirm.titulo_peligro"),
      mensaje: t("inicio.confirm_limpiar_log"),
      detalle: t("confirm.irreversible"),
      confirmar: t("ui.limpiar_actividad") || t("confirm.aceptar"),
      peligro: true,
      icono: "trash",
    });
    if (!ok) return;

    btn.disabled = true;
    try {
      await api("/sistema/log", { method: "DELETE" });
      document.getElementById("in-log-contenido").textContent = t("inicio.log_limpiado");
      toast(t("inicio.log_limpiado"));
    } catch (e) {
      toast(tError(e.message), true);
    } finally {
      btn.disabled = false;
    }
  };

  // ---------------- Minicalendario ----------------
  inCalIniciar();

  // ---------------- Datos ----------------
  actualizarMotorVexi();
  actualizarChatIA();
  intervaloMotor = setInterval(() => { actualizarMotorVexi(); actualizarChatIA(); }, 4000);

  let acciones = [], proveedores = [], voces = [], frases = [], plugins = [];
  const resultados = await Promise.allSettled([
    api("/acciones"), api("/proveedores"), api("/voces"), api("/frases"), api("/plugins"),
  ]);
  const valorArray = (indice) => {
    const resultado = resultados[indice];
    return resultado.status === "fulfilled" && Array.isArray(resultado.value) ? resultado.value : [];
  };
  acciones = valorArray(0);
  proveedores = valorArray(1);
  voces = valorArray(2);
  frases = valorArray(3);
  plugins = valorArray(4);

  const errores = resultados.filter(resultado => resultado.status === "rejected");
  if (errores.length) {
    const error = errores[0].reason;
    toast(tError(error && error.message ? error.message : String(error || "")), true);
  }
  const errorAcciones = resultados[0].status === "rejected" ? resultados[0].reason : null;

  const activas = acciones.filter(a => a.activa).length;
  const ordenadas = [...proveedores].sort((a, b) => a.orden - b.orden);
  const provActivos = ordenadas.filter(p => p.activo);
  const vozActiva = voces.find(v => v.activa);

  const pluginsActivos = plugins.filter(p => p.activo);

  // Si el usuario cambió de sección mientras cargaban los datos, no tocar el DOM.
  if (seccionActual !== "inicio" || !document.getElementById("in-stats")) {
    if (seccionActual !== "inicio" && intervaloMotor) {
      clearInterval(intervaloMotor);
      intervaloMotor = null;
    }
    return;
  }

  // ---------------- Métricas ----------------
  document.getElementById("in-stats").innerHTML = `
    <button type="button" class="metric" data-home-section="acciones">
      <span class="metric-label">${t("inicio.stat.acciones_activas")}</span>
      <span class="metric-value">${activas}</span>
      <span class="metric-foot">${t("inicio.stat.de_total", { total: acciones.length })}</span>
    </button>
    <button type="button" class="metric" data-home-section="plugins">
      <span class="metric-label">${t("inicio.stat.plugins_activos")}</span>
      <span class="metric-value">${pluginsActivos.length}</span>
      <span class="metric-foot">${t("inicio.stat.plugins_instalados", { total: plugins.length })}</span>
    </button>
    <button type="button" class="metric" data-home-section="proveedores">
      <span class="metric-label">${t("inicio.stat.cadena_fallback")}</span>
      <span class="metric-value text">${provActivos.length ? esc(provActivos[0].nombre) : t("inicio.stat.sin_proveedor")}</span>
      <span class="metric-foot">${t("inicio.stat.proveedores_activos", { n: provActivos.length })}</span>
    </button>
    <button type="button" class="metric" data-home-section="voces">
      <span class="metric-label">${t("inicio.stat.sintesis_voz")}</span>
      <span class="metric-value text">${vozActiva ? esc(vozActiva.nombre) : t("inicio.stat.sin_voz")}</span>
      <span class="metric-foot">${vozActiva ? esc(vozActiva.idioma || t("inicio.stat.voz_sin_idioma")) : t("inicio.stat.config_voces")}</span>
    </button>
    <button type="button" class="metric metric-wide" data-home-section="frases">
      <span class="metric-label">${t("inicio.stat.filtro_alucinaciones")}</span>
      <span class="metric-value">${frases.length}</span>
      <span class="metric-foot">${t("inicio.stat.frases_bloqueadas")}</span>
    </button>
  `;

  // ---------------- Servicios del sistema (estado real) ----------------
  pintarServiciosInicio();

  // ---------------- Alertas ----------------
  const alertas = [];
  if (!estadoMotor.coreCorriendo) {
    alertas.push({ texto: t("inicio.alerts.core_down"), accion: t("inicio.btn_iniciar_core"), ir: null });
  }
  if (!provActivos.length) {
    alertas.push({ texto: t("inicio.alerts.no_provider"), accion: t("inicio.btn_gestionar"), ir: "proveedores" });
  }
  if (!vozActiva) {
    alertas.push({ texto: t("inicio.alerts.no_voice"), accion: t("inicio.btn_cambiar_voz"), ir: "voces" });
  }
  if (!activas) {
    alertas.push({ texto: t("inicio.alerts.no_actions"), accion: t("inicio.btn_ver_todas"), ir: "acciones" });
  }

  const boxAlertas = document.getElementById("in-alerts");
  const listaAlertas = document.getElementById("in-alerts-list");
  if (alertas.length) {
    boxAlertas.hidden = false;
    listaAlertas.innerHTML = alertas.map(a => `
      <div class="alert-item">
        ${icon("activity")}
        <span>${esc(a.texto)}</span>
        ${a.ir ? `<button type="button" class="btn btn-ghost btn-xs" data-home-section="${esc(a.ir)}">${esc(a.accion)}</button>` : ""}
      </div>
    `).join("");
  } else {
    boxAlertas.hidden = true;
    listaAlertas.innerHTML = "";
  }

  // ---------------- Cadena de proveedores ----------------
  document.getElementById("in-chain").innerHTML = ordenadas.length ? ordenadas.map((p, i) => `
    <div class="chain-card ${p.activo ? "" : "off"}">
      <div class="chain-head">
        <span class="chain-order">${t("inicio.prioridad", { n: i + 1 })}</span>
        <span class="pill ${p.activo ? "pill-sage" : "pill-neutral"}"><span class="pill-dot"></span>${p.activo ? t("inicio.proveedor_activo") : t("inicio.proveedor_inactivo")}</span>
      </div>
      <div class="chain-name">${esc(p.nombre)}</div>
      <div class="chain-model">${esc(p.modelo || t("inicio.proveedor_sin_modelo"))}</div>
      <div class="chain-foot">
        <span>${t("inicio.proveedor_timeout", { s: (p.timeout_ms / 1000).toFixed(1) })}</span>
        <span>${p.tiene_key ? t("inicio.proveedor_key_si") : t("inicio.proveedor_key_no")}</span>
      </div>
    </div>
  `).join("") : emptyState(t("inicio.empty_proveedores"));

  // ---------------- Acciones agrupadas ----------------
  pintarAccionesInicio(acciones, errorAcciones);

  // ---------------- Accesos rápidos ----------------
  // Sólo destinos, sin descripciones: en Inicio se consulta, no se configura.
  // La barra va inmediatamente debajo del estado para que Chat, Consola y
  // Acciones estén disponibles sin recorrer toda la página.
  const accesos = [
    ["chat", "message", "inicio.quick.chat"],
    ["consola", "terminal", "inicio.quick.consola"],
    ["acciones", "plus", "inicio.quick.acciones"],
    ["agentes", "brain", "inicio.quick.agentes"],
    ["proveedores", "server", "inicio.quick.proveedores"],
    ["plugins", "blocks", "inicio.quick.plugins"],
    ["frases", "shieldCheck", "inicio.quick.filtro"],
  ];
  document.getElementById("in-quick").innerHTML = accesos.map(([seccion, ico, clave]) => `
    <li class="home-quick-item">
      <button type="button" class="home-quick-link" data-home-section="${esc(seccion)}">
        <span class="home-quick-icon" aria-hidden="true">${icon(ico)}</span>
        <span class="home-quick-label">${esc(t(clave))}</span>
      </button>
    </li>
  `).join("");

  const btnProbar = document.getElementById("in-btn-probar");
  if (btnProbar) {
    btnProbar.disabled = !vozActiva;
    const estadoProbar = btnProbar.querySelector(".visually-hidden");
    if (estadoProbar) {
      const detalle = vozActiva && vozActiva.nombre ? vozActiva.nombre : t("inicio.no_voz_activa");
      estadoProbar.textContent = ` · ${detalle}`;
    }
    btnProbar.addEventListener("click", () => probarSintesisRapida(vozActiva));
  }
}

/* Catálogo de Inicio: consume la misma agrupación canónica que Acciones. */
function pintarAccionesInicio(acciones, error) {
  const contenedor = document.getElementById("in-acciones-tabla");
  const subtitulo = document.getElementById("in-acciones-sub");
  if (!contenedor) return;
  contenedor.setAttribute("aria-busy", "false");

  if (error) {
    if (subtitulo) subtitulo.textContent = t("toast.error");
    const mensaje = error && error.message ? error.message : String(error || "");
    contenedor.innerHTML = `
      <div class="action-groups-state is-error" role="alert">
        <span class="action-groups-state-icon" aria-hidden="true">${icon("triangleAlert")}</span>
        <span class="action-groups-state-copy">
          <strong>${esc(t("toast.error"))}</strong>
          <span>${esc(tError(mensaje))}</span>
        </span>
      </div>
    `;
    return;
  }

  if (!acciones.length) {
    if (subtitulo) subtitulo.textContent = t("inicio.acciones_hint");
    contenedor.innerHTML = emptyState(t("inicio.empty_acciones"));
    return;
  }

  const agrupador = typeof window.agruparAccionesPorCategoria === "function"
    ? window.agruparAccionesPorCategoria
    : window.__agruparAccionesPorCategoriaUI;
  const grupos = typeof agrupador === "function" ? agrupador(acciones) : [];

  // Inicio es un resumen: sólo los cinco grupos con actividad más reciente
  // (id de acción más alto) y cerrados por defecto. El catálogo completo
  // vive en Acciones.
  const gruposRecientes = grupos
    .map((grupo) => ({
      ...grupo,
      _reciente: grupo.acciones.reduce((max, a) => Math.max(max, Number(a.id) || 0), 0),
    }))
    .sort((a, b) => b._reciente - a._reciente)
    .slice(0, 5);

  if (subtitulo) {
    subtitulo.textContent = `${gruposRecientes.length} / ${grupos.length} · ${t("inicio.grupos_recientes")}`;
  }

  // Estado propio de Inicio: por defecto todo cerrado; no comparte el set
  // de Acciones para que abrir un grupo acá no altere el catálogo completo.
  window.__gruposInicioAbiertos = window.__gruposInicioAbiertos || new Set();

  contenedor.innerHTML = `
    <div class="action-groups-list">
      ${gruposRecientes.map((grupo, indice) => {
        const colapsado = !window.__gruposInicioAbiertos.has(grupo.clave);
        const panelId = `in-action-group-panel-${indice}`;
        return `
          <section class="action-group ${colapsado ? "is-collapsed" : ""}" data-action-group="${esc(grupo.clave)}">
            <button type="button" class="action-group-toggle" data-inicio-group-toggle="${esc(grupo.clave)}"
              aria-expanded="${colapsado ? "false" : "true"}" aria-controls="${panelId}">
              <span class="action-group-icon" aria-hidden="true">${icon("folder")}</span>
              <span class="action-group-copy">
                <span class="action-group-title">${esc(grupo.titulo)}</span>
                <span class="action-group-count">
                  <span class="action-sr-only">${esc(t("acciones.title"))}:</span>
                  ${grupo.acciones.length}
                </span>
              </span>
              <span class="action-group-chevron" aria-hidden="true">${icon("chevronDown")}</span>
            </button>
            <div class="action-group-panel" id="${panelId}" ${colapsado ? "hidden" : ""}>
              <div class="action-list">
                ${grupo.acciones.map(a => `
                  <div class="action-row action-summary-row" data-id="${a.id}">
                    <div class="action-summary-main">
                      <span class="action-name">${esc(a.nombre_accion)}</span>
                      <span class="action-cmd ${!a.comando ? "missing" : ""}">${a.comando ? esc(a.comando) : t("acciones.sin_comando")}</span>
                    </div>
                    <span class="pill pill-neutral">${esc(a.tipo)}</span>
                    <span class="pill ${a.activa ? "pill-sage" : "pill-neutral"}">${a.activa ? t("inicio.proveedor_activo") : t("inicio.proveedor_inactivo")}</span>
                    <button type="button" class="btn btn-ghost btn-xs" data-ir-acciones
                      aria-label="${esc(`${t("acciones.editar")} ${a.nombre_accion}`)}">${t("acciones.editar")}</button>
                  </div>
                `).join("")}
              </div>
            </div>
          </section>
        `;
      }).join("")}
    </div>
  `;

  contenedor.querySelectorAll("[data-inicio-group-toggle]").forEach(toggle => {
    toggle.addEventListener("click", () => {
      const panel = document.getElementById(toggle.getAttribute("aria-controls"));
      if (!panel) return;
      const nuevoEstado = toggle.getAttribute("aria-expanded") !== "true";
      const clave = toggle.getAttribute("data-inicio-group-toggle");

      toggle.setAttribute("aria-expanded", nuevoEstado ? "true" : "false");
      panel.hidden = !nuevoEstado;
      toggle.closest(".action-group")?.classList.toggle("is-collapsed", !nuevoEstado);

      if (nuevoEstado) window.__gruposInicioAbiertos.add(clave);
      else window.__gruposInicioAbiertos.delete(clave);
    });
  });

  contenedor.querySelectorAll("[data-ir-acciones]").forEach(boton => {
    boton.addEventListener("click", () => irASeccion("acciones"));
  });
}

/* Esqueleto con la misma anatomía que la lista real de servicios. El brillo
   comunica la carga sin desplazar el contenido cuando llegan los datos. */
function skeletonServiciosInicio(cantidad = 3) {
  const total = Math.max(1, Number(cantidad) || 3);
  return `<div class="svc-skeleton" aria-hidden="true">${Array.from({ length: total }, () => `
    <div class="svc-skeleton-row">
      <span class="sk sk-icon"></span>
      <span class="sk-stack">${skLinea("is-60")}${skLinea("is-40")}</span>
      <span class="sk sk-pill"></span>
    </div>`).join("")}</div>`;
}

/* Lista de servicios con su estado real y acciones seguras.
   Se alimenta del MISMO contrato que la sección Servicios
   (`GET /api/sistema/servicios`), así que Inicio nunca muestra un estado
   distinto ni ofrece acciones que el backend no autoriza. */
async function pintarServiciosInicio(intentos) {
  const cont = document.getElementById("in-services");
  if (!cont) return;
  const intento = Number(intentos) || 0;
  cont.setAttribute("aria-busy", "true");
  if (!cont.querySelector(".svc-item")) cont.innerHTML = skeletonServiciosInicio(3);

  // Si la vista se repintó mientras esperábamos al backend, se reintenta
  // contra el nodo nuevo (con tope, para no crear un bucle infinito).
  const desactualizado = () => seccionActual !== "inicio" || document.getElementById("in-services") !== cont;
  const reintentar = () => {
    if (intento < 2 && seccionActual === "inicio") return pintarServiciosInicio(intento + 1);
    return undefined;
  };

  let servicios;
  try {
    servicios = _serviciosDesdeRespuesta(await api("/sistema/servicios")).map(_serviciosNormalizar);
    if (desactualizado()) return reintentar();
    serviciosActuales = new Map(servicios.map((s) => [s.id, s]));
  } catch {
    if (desactualizado()) return reintentar();
    cont.setAttribute("aria-busy", "false");
    cont.innerHTML = `<div class="svc-item is-off">
      <span class="svc-item-icon">${icon("server")}</span>
      <span class="svc-item-copy"><span class="svc-item-name">${t("inicio.services.title")}</span>
      <span class="svc-item-desc">${t("status.sin_conexion")}</span></span>
    </div>`;
    return;
  }

  const iconos = { cerebro: "brain", vexia: "server", voz: "volume" };
  const corriendo = servicios.filter((s) => s.estado === "running").length;
  const sub = document.getElementById("in-services-sub");
  if (sub) {
    sub.textContent = !servicios.length
      ? ""
      : (corriendo === servicios.length
      ? t("inicio.services.all_on")
      : (corriendo === 0 ? t("inicio.services.all_off") : t("inicio.services.summary", { n: corriendo, total: servicios.length })));
  }

  if (!servicios.length) {
    cont.setAttribute("aria-busy", "false");
    cont.innerHTML = `<div class="svc-item is-off"><span class="svc-item-copy">${t("servicios.empty")}</span></div>`;
    return;
  }

  cont.setAttribute("aria-busy", "false");
  cont.innerHTML = servicios.map((s) => {
    const permitidas = new Set(s.capabilities.filter((c) => c.habilitada).map((c) => c.accion));
    const accion = s.estado === "running" || s.estado === "degraded" || s.estado === "starting" || s.estado === "stopping"
      ? (permitidas.has("detener") ? "detener" : null)
      : (permitidas.has("iniciar") ? "iniciar" : null);
    const boton = accion ? `
      <button type="button" class="btn btn-xs svc-item-btn" data-servicio-id="${esc(s.id)}"
        data-servicio-accion="${accion}" aria-label="${esc(t(`servicios.action.${accion === "iniciar" ? "start" : "stop"}`))} ${esc(s.nombre)}">
        ${icon(accion === "iniciar" ? "play" : "stopCircle")}
        <span>${esc(t(`servicios.action.${accion === "iniciar" ? "start" : "stop"}`))}</span>
      </button>` : "";
    const detalle = s.healthMessage || s.error
      ? `<span class="svc-item-desc">${esc(s.healthMessage || s.error)}</span>`
      : (s.pid !== null
        ? `<span class="svc-item-desc mono">PID ${s.pid}</span>`
        : "");

    return `
      <div class="svc-item ${s.estado === "running" ? "is-on" : "is-off"} ${_serviciosClaseEstado(s.estado)}" data-servicio-id="${esc(s.id)}">
        <span class="svc-item-icon">${icon(iconos[s.id] || "server")}</span>
        <span class="svc-item-copy">
          <span class="svc-item-name">${esc(s.nombre)}</span>
          ${detalle}
        </span>
        <span class="svc-item-controls">
          <span class="service-status ${_serviciosClaseEstado(s.estado)}">${_serviciosIconoEstado(s.estado)}<span>${esc(_serviciosEtiquetaEstado(s.estado))}</span></span>
          ${boton}
        </span>
      </div>`;
  }).join("");

  cont.querySelectorAll("[data-servicio-accion]").forEach((btn) => {
    btn.addEventListener("click", () => ejecutarAccionServicio(
      btn.getAttribute("data-servicio-id"),
      btn.getAttribute("data-servicio-accion"),
      pintarServiciosInicio
    ));
  });
}

async function probarSintesisRapida(voz) {
  if (!voz) return toast(t("inicio.no_voz_activa"), true);
  const btn = document.getElementById("in-btn-probar");
  if (btn) btn.disabled = true;
  toast(t("inicio.generando_muestra"));
  try {
    const r = await fetch("/api/hablar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texto: t("inicio.muestra_voz") }),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(d.error || ("Error " + r.status));
    }
    const blob = await r.blob();
    // Una sola cola de audio: la muestra no se monta sobre otra voz.
    if (window.VexiAudio) {
      window.VexiAudio.cancelar();
      await window.VexiAudio.reproducirBlob(blob);
    }
  } catch (e) {
    toast(tError(e.message), true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ==================================================================
// MINICALENDARIO DE INICIO
// Reutiliza el cargador, los eventos y el diálogo de calendario.js.
// Sólo muestra el mes en curso: nunca celdas de meses vecinos.
// ==================================================================
let inCalFecha = "";
let inCalCargando = false;
let inCalMenuAnterior = null;

const inCalSigueAqui = () => typeof seccionActual === "undefined" || seccionActual === "inicio";

function inCalMostrarAviso() {
  const holder = document.getElementById("in-cal-aviso");
  if (!holder) return;
  if (!calAviso) {
    holder.hidden = true;
    holder.innerHTML = "";
    return;
  }
  holder.hidden = false;
  holder.innerHTML = `
    <span>${esc(t(calModoLocal ? "cal.modo_local" : "cal.error"))}
      ${esc(t(calAviso, { detalle: "" }))}</span>
    <button type="button" class="btn btn-ghost btn-xs" id="in-cal-reintentar">${esc(t("cal.reintentar"))}</button>
  `;
  holder.querySelector("#in-cal-reintentar").onclick = inCalCargar;
}

function inCalRender() {
  const grid = document.getElementById("in-cal-grid");
  if (!grid) return;
  const horaHoy = calHoy();
  const p = calParse(inCalFecha) || calParse(horaHoy);
  const primero = calClave(p.anio, p.mes, 1);
  const totalDias = calDiasEnMes(p.anio, p.mes);
  const inicioSemana = calInicioSemana(primero);
  const desplazamiento = (calDiaSemana(primero) + 6) % 7;
  const celdas = Array.from({ length: desplazamiento }, () =>
    `<span class="in-cal-vacio" aria-hidden="true"></span>`);

  for (let dia = 1; dia <= totalDias; dia++) {
    const clave = calClave(p.anio, p.mes, dia);
    const eventos = calEventosDelDia(clave);
    const puntos = [...new Set(eventos.map((e) => e.tipo))]
      .map((tipo) => `<i class="in-cal-punto in-cal-punto--${calSeguro(tipo)}" aria-hidden="true"></i>`)
      .join("");
    const etiqueta = `${calFormato(clave, { weekday: "long", day: "numeric", month: "long" })}: ${eventos.length} ${t("cal.eventos")}`;
    celdas.push(`<button type="button" class="in-cal-dia ${clave === horaHoy ? "is-hoy" : ""} ${clave === inCalFecha ? "is-selected" : ""}"
      data-cal-fecha="${clave}" aria-label="${esc(etiqueta)}" ${clave === horaHoy ? 'aria-current="date"' : ""}>
      <span>${dia}</span>${puntos}</button>`);
  }

  const cabecera = Array.from({ length: 7 }, (_, i) =>
    `<span>${esc(calFormato(calSumar(inicioSemana, i), { weekday: "short" }))}</span>`).join("");
  grid.setAttribute("aria-busy", "false");
  grid.innerHTML = `
    <div class="in-cal-semana-cab" aria-hidden="true">${cabecera}</div>
    <div class="in-cal-grid-dias">${celdas.join("")}</div>
  `;
  const periodo = document.getElementById("in-cal-periodo");
  if (periodo) periodo.textContent = calFormato(primero, { month: "long", year: "numeric" });
}

async function inCalCargar() {
  const grid = document.getElementById("in-cal-grid");
  if (!grid || inCalCargando) return;
  inCalCargando = true;
  grid.setAttribute("aria-busy", "true");
  grid.innerHTML = `${cargandoSkeleton()}${skeletonCalendario()}`;

  try {
    if (!inCalFecha) inCalFecha = calHoy();
    const p = calParse(inCalFecha) || calParse(calHoy());
    const desde = calClave(p.anio, p.mes, 1);
    const hasta = calClave(p.anio, p.mes, calDiasEnMes(p.anio, p.mes));
    const opciones = await calLeerOpciones();
    if (!inCalSigueAqui()) return;

    calModoLocal = false;
    calAviso = "";
    let servicioOk = false;
    try {
      const r = await api(`/calendario?desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`);
      if (!inCalSigueAqui()) return;
      calEventos = Array.isArray(r.eventos) ? r.eventos : [];
      calZona = r.zona || "";
      servicioOk = true;
    } catch (e) {
      if (!inCalSigueAqui()) return;
      calAviso = opciones.local ? "cal.aviso_local" : "cal.aviso_error";
      calModoLocal = !!opciones.local;
      calEventos = calModoLocal ? await calEventosLocales(desde, hasta) : [];
      calZona = calZona || (Intl.DateTimeFormat().resolvedOptions().timeZone || "");
    }
    if (!inCalSigueAqui()) return;

    calHoyZona = "";
    if (servicioOk) {
      try {
        const hora = await api("/geografia/hora");
        if (inCalSigueAqui()) calHoyZona = hora.fecha_local || "";
      } catch { calHoyZona = ""; }
    }
    if (!inCalSigueAqui()) return;
    inCalRender();
    inCalMostrarAviso();
  } finally {
    inCalCargando = false;
  }
}

function inCalMover(n) {
  const p = calParse(inCalFecha) || calParse(calHoy());
  const d = new Date(Date.UTC(p.anio, p.mes - 1 + n, 1));
  inCalFecha = calClave(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  inCalCargar();
}

function inCalCerrarMenu(restaurar) {
  const menu = document.getElementById("in-cal-ctx-menu");
  if (!menu) return;
  if (menu.matches?.(":popover-open") && typeof menu.hidePopover === "function") menu.hidePopover();
  else menu.hidden = true;
  if (restaurar && inCalMenuAnterior && document.contains(inCalMenuAnterior)) {
    inCalMenuAnterior.focus({ preventScroll: true });
  }
}

function inCalInstalarMenuTeclado() {
  const grupo = document.getElementById("in-cal-ctx-grupo");
  if (!grupo) return;
  // La semántica de menú se declara siempre: `focusgroup` recorre el grupo,
  // pero no sustituye a los roles ARIA que necesita un lector de pantalla.
  grupo.setAttribute("role", "menu");
  grupo.querySelectorAll("button").forEach((b) => b.setAttribute("role", "menuitem"));
  if ("focusGroup" in HTMLElement.prototype) return;
  if (grupo.dataset.teclado) return;
  grupo.dataset.teclado = "1";
  grupo.addEventListener("keydown", (ev) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    const items = [...grupo.querySelectorAll("button:not(:disabled)")];
    const actual = items.indexOf(document.activeElement);
    if (actual < 0) return;
    ev.preventDefault();
    const siguiente = ev.key === "Home" ? 0
      : ev.key === "End" ? items.length - 1
      : (actual + (ev.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[siguiente].focus({ preventScroll: true });
  });
}

function inCalAbrirMenu(ev, celda) {
  const clave = celda && celda.getAttribute("data-cal-fecha");
  if (!clave) return;
  ev.preventDefault();
  const menu = document.getElementById("in-cal-ctx-menu");
  const ancla = document.getElementById("in-cal-ctx-ancla");
  if (!menu || !ancla) return;

  const anterior = document.activeElement;
  calMenuFecha = clave;
  inCalFecha = clave;
  inCalRender();
  const nuevaCelda = document.querySelector('#in-cal-grid [data-cal-fecha="' + clave + '"]');
  inCalMenuAnterior = anterior && document.contains(anterior) ? anterior : nuevaCelda;

  // Tras repintar la cuadrícula la celda original ya no existe: se mide la
  // nueva para anclar el menú y para que nunca quede fuera del viewport.
  const rect = nuevaCelda?.getBoundingClientRect() || celda.getBoundingClientRect();
  // `keydown` (Shift+F10 / ContextMenu) no trae coordenadas de puntero:
  // sin esta detección el menú se colocaba en NaN y quedaba en (0, 0).
  const desdeTeclado = ev.type === "keydown" || (ev.clientX === 0 && ev.clientY === 0);
  const x = desdeTeclado ? rect.left : ev.clientX;
  const y = desdeTeclado ? rect.bottom : ev.clientY;
  ancla.style.left = x + "px";
  ancla.style.top = y + "px";
  menu.hidden = false;
  menu.style.left = "";
  menu.style.top = "";
  inCalInstalarMenuTeclado();
  if (typeof menu.showPopover === "function") {
    if (menu.matches(":popover-open")) menu.hidePopover();
    menu.showPopover({ source: ancla });
  }
  if (calSoportaPositionArea()) calAcotarMenu(menu, x, y);
  else calPosicionarMenu(menu, x, y);
  if (desdeTeclado) menu.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}

async function inCalEjecutarAccion(accion) {
  const fecha = calMenuFecha;
  if (!fecha) return;
  if (accion === "detalle") calAbrirDetalleDialog("", fecha);
  else if (accion === "cancelar") calAbrirDetalleDialog("agenda", fecha);
  else if (accion === "alertas") calAbrirDetalleDialog("recordatorio", fecha);
  else if (accion === "rutinas") calAbrirDetalleDialog("rutina", fecha);
  else if (accion === "agregar") {
    window.__calFechaSolicitada = fecha;
    irASeccion("calendario");
  } else if (accion === "copiar") {
    try {
      await navigator.clipboard.writeText(fecha);
      toast(t("cal.fecha_copiada"));
    } catch { toast(fecha); }
  }
}

function inCalIniciar() {
  const grid = document.getElementById("in-cal-grid");
  if (!grid) return;
  inCalFecha = calHoy();
  calMenuFecha = "";

  document.getElementById("in-cal-prev").onclick = () => inCalMover(-1);
  document.getElementById("in-cal-next").onclick = () => inCalMover(1);
  document.getElementById("in-cal-hoy").onclick = () => { inCalFecha = calHoy(); inCalCargar(); };

  grid.addEventListener("click", (ev) => {
    const celda = ev.target.closest("[data-cal-fecha]");
    if (!celda) return;
    calMenuFecha = "";
    inCalFecha = celda.getAttribute("data-cal-fecha");
    inCalRender();
  });
  grid.addEventListener("keydown", (ev) => {
    const celda = ev.target.closest("[data-cal-fecha]");
    if (!celda) return;
    if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) {
      inCalAbrirMenu(ev, celda);
      return;
    }
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    calMenuFecha = "";
    inCalFecha = celda.getAttribute("data-cal-fecha");
    inCalRender();
  });
  grid.addEventListener("contextmenu", (ev) => {
    const celda = ev.target.closest("[data-cal-fecha]");
    if (celda) inCalAbrirMenu(ev, celda);
  });

  const menu = document.getElementById("in-cal-ctx-menu");
  document.getElementById("in-cal-ctx-grupo").addEventListener("click", async (ev) => {
    const boton = ev.target.closest("[data-cal-accion]");
    if (!boton) return;
    const accion = boton.getAttribute("data-cal-accion");
    inCalCerrarMenu(true);
    await inCalEjecutarAccion(accion);
  });
  menu.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    inCalCerrarMenu(true);
  });
  menu.addEventListener("toggle", (ev) => {
    if (ev.newState !== "closed") return;
    // Cierre por light dismiss (clic fuera o Escape nativo): el foco vuelve
    // a la celda de origen, salvo que la acción ya haya abierto un diálogo.
    if (document.querySelector("dialog[open]")) return;
    if (inCalMenuAnterior && document.contains(inCalMenuAnterior)) {
      inCalMenuAnterior.focus({ preventScroll: true });
    }
  });

  document.getElementById("cal-dialog-cerrar").onclick = calCerrarDialogo;
  document.getElementById("cal-dialog-contenido").addEventListener("click", async (ev) => {
    const borrar = ev.target.closest("[data-cal-borrar]");
    if (borrar) {
      await calBorrarEvento(borrar.getAttribute("data-cal-borrar"));
      if (inCalSigueAqui()) {
        calAbrirDetalleDialog("", calFecha);
        await inCalCargar();
      }
      return;
    }
    await calManejarAccionDetalle(ev);
  });

  inCalCargar();
}

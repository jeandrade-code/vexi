// ==================================================================
// CONFIGURACIÓN — estado, navegación y hub
// ==================================================================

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

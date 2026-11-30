// ==================================================================
// CONFIGURACIÓN — opciones avanzadas
// ==================================================================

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

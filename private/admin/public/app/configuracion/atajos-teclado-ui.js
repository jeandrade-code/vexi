// ==================================================================
// CONFIGURACIÓN — UI de atajos de teclado
// ==================================================================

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

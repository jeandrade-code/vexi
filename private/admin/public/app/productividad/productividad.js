// ==================================================================
// PRODUCTIVIDAD — Notas, Recordatorios y Agenda en una sola página
// ------------------------------------------------------------------
// Una sola entrada en la navegación y tres vistas internas. Las tres
// herramientas siguen viviendo en sus módulos originales; aquí sólo se
// monta el panel que eligió el usuario y se coordina su navegación.
// ==================================================================

var productividadEstado = { tab: "notas", cargando: false, solicitud: 0 };

function prodCabeceraHtml() {
  const meta = PROD_PANEL_META[productividadEstado.tab] || PROD_PANEL_META.notas;
  return {
    titulo: t(meta.titulo),
    lede: t(meta.lede),
  };
}

function prodActualizarNav() {
  document.querySelectorAll("#prod-tabs [data-prod-tab]").forEach((boton) => {
    const activo = boton.getAttribute("data-prod-tab") === productividadEstado.tab;
    boton.classList.toggle("is-activo", activo);
    boton.setAttribute("role", "tab");
    boton.setAttribute("aria-selected", activo ? "true" : "false");
    boton.tabIndex = activo ? 0 : -1;
  });
  const panel = document.getElementById("prod-contenido");
  if (panel) {
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", "prod-tab-" + productividadEstado.tab);
  }
}

function prodActualizarAcciones() {
  const holder = document.getElementById("view-header-actions");
  if (!holder) return;
  // Repintar la cabecera no debe dejar el foco en el body ni apuntar a un
  // botón que ya no existe tras guardar en un diálogo.
  const focoAnterior = holder.contains(document.activeElement)
    ? document.activeElement.id : "";
  const crear = {
    notas: { label: "prod.accion.nota", icon: "plus", accion: () => ntAbrirNuevo() },
    recordatorios: { label: "prod.accion.recordatorio", icon: "plus", accion: () => rcAbrirNuevo() },
    agenda: { label: "prod.accion.evento", icon: "plus", accion: () => calAbrirNuevo(calFecha) },
    tareas: {
      label: () => (productividadEstado.tab === "tareas" &&
        typeof tarAccionCrearTipo === "function" && tarAccionCrearTipo() === "tarea"
        ? "prod.accion.tarea" : "prod.accion.espacio"),
      icon: "plus",
      accion: () => tarAccionCrear(),
    },
  }[productividadEstado.tab];
  const etiquetaCrear = crear
    ? t(typeof crear.label === "function" ? crear.label() : crear.label)
    : "";
  let html = crear
    ? `<button type="button" class="btn btn-primary" id="prod-crear">${icon(crear.icon)}${esc(etiquetaCrear)}</button>`
    : "";
  html += `<button type="button" class="btn btn-ghost" id="prod-refrescar-top">${icon("refresh")}${t("inicio.btn_actualizar")}</button>`;
  if (productividadEstado.tab === "recordatorios") {
    html += `<button type="button" class="btn btn-outline" id="rc-ir-mi-dia">${icon("sun")}${t("nav.mi_dia")}</button>`;
  }
  holder.innerHTML = html;
  document.getElementById("prod-crear")?.addEventListener("click", crear?.accion);
  document.getElementById("prod-refrescar-top").onclick = () => prodCargarTab();
  if (productividadEstado.tab === "recordatorios") {
    document.getElementById("rc-ir-mi-dia").onclick = () => irASeccion("mi-dia");
  }
  if (focoAnterior) document.getElementById(focoAnterior)?.focus({ preventScroll: true });
}

async function prodCargarTab() {
  if (typeof seccionActual !== "undefined" && seccionActual !== "productividad") return;
  const contenedor = document.getElementById("prod-contenido");
  if (!contenedor) return;
  // Si el usuario cambia de pestaña mientras Agenda espera su API, la carga
  // antigua no debe inyectar su panel ni cerrar el estado de la nueva.
  const solicitud = ++productividadEstado.solicitud;
  // El sondeo pertenece a la pestaña visible: al salir de ella se detiene
  // para no recargar en segundo plano un panel ya desmontado.
  if (typeof intervaloOrganizacion !== "undefined" && intervaloOrganizacion) {
    clearInterval(intervaloOrganizacion);
    intervaloOrganizacion = null;
  }
  window.__orgRecargar = null;
  const esActual = () => solicitud === productividadEstado.solicitud &&
    (typeof seccionActual === "undefined" || seccionActual === "productividad");
  if (!PROD_TABS_VALIDOS.includes(productividadEstado.tab)) productividadEstado.tab = "notas";
  // La pestaña elegida debe sobrevivir a una recarga: al volver a montar la
  // sección se guarda aquí, igual que ya hace irASeccion() con los alias.
  if (typeof guardarSeccionActual === "function") guardarSeccionActual();
  productividadEstado.cargando = true;
  contenedor.setAttribute("aria-busy", "true");
  contenedor.innerHTML = cargandoSkeleton();

  const cabecera = prodCabeceraHtml();
  const titulo = document.getElementById("view-title");
  if (titulo) titulo.textContent = cabecera.titulo;
  const lede = document.getElementById("view-lede");
  if (lede) lede.textContent = cabecera.lede;

  try {
    if (productividadEstado.tab === "recordatorios") {
      contenedor.innerHTML = rcPanelHtml();
      await rcMontar();
    } else if (productividadEstado.tab === "agenda") {
      const opciones = await calPrepararVista();
      if (!esActual()) return;
      contenedor.innerHTML = calPanelHtml(opciones);
      await calMontar();
    } else if (productividadEstado.tab === "tareas") {
      // El módulo puede no estar cargado en una sesión antigua: se degrada
      // a Notas en lugar de romper la navegación cuando el loader falla.
      if (typeof tarPanelHtml !== "function") {
        productividadEstado.tab = "notas";
        contenedor.innerHTML = ntPanelHtml();
        await ntMontar();
      } else {
        contenedor.innerHTML = tarPanelHtml();
        await tarMontar();
      }
    } else {
      contenedor.innerHTML = ntPanelHtml();
      await ntMontar();
    }
  } catch (error) {
    if (!esActual()) return;
    // Antes un fallo en cualquier pestaña terminaba en un esqueleto sin
    // explicación (era exactamente lo que veía el usuario en Agenda y
    // Recordatorios). Mostramos el error y una salida explícita: reintentar.
    console.error("[productividad] No se pudo cargar la pestaña", error);
    contenedor.innerHTML = `<div class="org-error" role="alert">
      ${icon("triangleAlert")}
      <div><span>${esc(t("org.error"))}</span>
        <button type="button" class="btn btn-outline" id="prod-reintentar">
          ${icon("refresh")}${esc(t("inicio.btn_actualizar"))}
        </button>
      </div>
    </div>`;
    const reintentar = document.getElementById("prod-reintentar");
    if (reintentar) reintentar.onclick = () => prodCargarTab();
  } finally {
    if (esActual()) {
      contenedor.setAttribute("aria-busy", "false");
      productividadEstado.cargando = false;
      prodActualizarNav();
      prodActualizarAcciones();
      window.dispatchEvent(new CustomEvent("vexi-productividad:tab", {
        detail: { tab: productividadEstado.tab },
      }));
    }
  }
}

function prodAlClick(ev) {
  const boton = ev.target.closest("[data-prod-action]");
  if (!boton || boton.getAttribute("data-prod-action") !== "tab") return;
  const tab = boton.getAttribute("data-prod-tab");
  if (!PROD_TABS_VALIDOS.includes(tab) || tab === productividadEstado.tab) return;
  productividadEstado.tab = tab;
  prodActualizarNav();
  prodCargarTab();
}

function prodAlTeclado(ev) {
  const boton = ev.target.closest("[data-prod-action='tab']");
  if (!boton) return;
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(ev.key)) return;
  const indice = PROD_TABS_VALIDOS.indexOf(boton.getAttribute("data-prod-tab"));
  if (indice < 0) return;
  ev.preventDefault();
  const siguiente = ev.key === "Home" ? 0
    : ev.key === "End" ? PROD_TABS_VALIDOS.length - 1
    : (indice + (ev.key === "ArrowRight" ? 1 : -1) + PROD_TABS_VALIDOS.length) % PROD_TABS_VALIDOS.length;
  const destino = document.querySelector(`#prod-tabs [data-prod-tab="${PROD_TABS_VALIDOS[siguiente]}"]`);
  if (!destino) return;
  destino.focus({ preventScroll: true });
  if (destino.getAttribute("data-prod-tab") !== productividadEstado.tab) {
    productividadEstado.tab = destino.getAttribute("data-prod-tab");
    prodActualizarNav();
    prodCargarTab();
  }
}

async function vistaProductividad() {
  setView(
    t("nav.productividad"),
    t("prod.lede"),
    `<div class="prod-view" id="prod-view">
      ${typeof prodNavegacionHtml === "function" ? prodNavegacionHtml() : ""}
      <section class="prod-main" id="prod-main" aria-label="${esc(t("prod.nav.label"))}">
        <div id="prod-contenido" aria-busy="false"></div>
      </section>
    </div>`,
    "",
    [{ label: t("nav.productividad") }],
  );

  const root = document.getElementById("prod-view");
  root.addEventListener("click", prodAlClick);
  root.addEventListener("keydown", prodAlTeclado);
  await prodCargarTab();
}

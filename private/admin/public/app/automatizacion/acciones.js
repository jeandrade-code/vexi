// ==================================================================
// ACCIONES — lista agrupada + filtros (texto, categoría, estado)
// ==================================================================
window.__accAll = [];
window.__accFiltro = { texto: "", cat: "todas", estado: "todas" };
window.__categoriasExistentes = [];
window.__accError = null;
window.__gruposAccionesColapsados = window.__gruposAccionesColapsados || new Set();
window.__accGruposVisibles = [];

/* Etiqueta del botón global según los grupos realmente visibles. Se llama
   también al contraer uno por uno para que nunca quede desincronizado. */
function actualizarBotonToggleGrupos() {
  const btn = document.getElementById("ac-toggle-grupos");
  if (!btn) return;
  const visibles = window.__accGruposVisibles || [];
  const todasColapsadas = visibles.length > 0
    && visibles.every(c => window.__gruposAccionesColapsados.has(c));
  const etiqueta = todasColapsadas
    ? t("acciones.expandir_todas")
    : t("acciones.colapsar_todas");
  btn.setAttribute("aria-label", etiqueta);
  btn.classList.toggle("is-collapsed", todasColapsadas);
}

/* Los formularios se enlazan después de insertarse en el DOM. Así el markup
   mantiene IDs y contratos, pero no depende de atributos onclick en línea. */
function _accionesVincularFormularios(root) {
  const scope = root || document;
  scope.querySelectorAll("[data-accion-form]").forEach(form => {
    // Marca de cambios sin guardar: cerrar el formulario o cambiar de
    // acción pierde la edición, así que hay que preguntar antes.
    form.addEventListener("input", () => { form.dataset.dirty = "1"; });
    form.addEventListener("change", () => { form.dataset.dirty = "1"; });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const guardar = form.querySelector("[data-accion-guardar]");
      if (!guardar) return;
      const idCrudo = guardar.getAttribute("data-accion-id");
      const id = idCrudo === null || idCrudo === "" || idCrudo === "null" ? null : idCrudo;
      guardarAccion(id, guardar.getAttribute("data-accion-clave") || "nueva");
    });
  });
  scope.querySelectorAll("[data-accion-borrar]").forEach(btn => {
    btn.addEventListener("click", () => {
      borrarAccion(btn.getAttribute("data-accion-borrar"));
    });
  });
}

function _accionesVincularNuevaApp(root) {
  const form = (root || document).querySelector("[data-nueva-app-form]");
  if (!form) return;
  form.addEventListener("submit", event => {
    event.preventDefault();
    continuarNuevaApp();
  });
}

async function _accionesConfirmarDescarte(form) {
  if (!form || form.dataset.dirty !== "1") return true;
  const ok = await confirmarAccion({
    titulo: t("acciones.descartar_titulo"),
    mensaje: t("acciones.confirmar_descartar"),
    confirmar: t("acciones.descartar"),
    peligro: true,
    icono: "triangleAlert",
  });
  if (ok) delete form.dataset.dirty;
  return ok;
}

/* Mantiene sincronizados el texto visible y el nombre accesible del
   alternador de una acción. El mismo control cambia entre editar y cerrar. */
function _accionesActualizarAlternador(boton, abierto) {
  const id = boton.getAttribute("data-toggle");
  const accion = window.__accAll.find(item => String(item.id) === String(id));
  const nombre = accion && accion.nombre_accion ? accion.nombre_accion : "";
  const etiqueta = abierto ? t("acciones.cerrar") : t("acciones.editar");
  boton.setAttribute("aria-label", `${etiqueta} ${nombre}`.trim());
  const indicador = document.getElementById(`chev-${id}`);
  if (indicador) {
    indicador.classList.toggle("open", abierto);
    indicador.innerHTML = `${etiqueta} ${icon("chevronDown")}`;
  }
}

async function vistaAcciones() {
  setView(
    t("acciones.title"),
    t("acciones.lede"),
    `
      <div class="stat-row" id="ac-stats"></div>
      <div class="filter-bar">
        <div class="filter-row">
          <div class="filter-search action-filter-search" id="ac-search-wrap">
            <label class="action-sr-only" for="ac-search">${esc(t("acciones.search_placeholder"))}</label>
            ${icon("search")}
            <input type="text" class="input" id="ac-search" name="q" placeholder="${t("acciones.search_placeholder")}" aria-label="${t("acciones.search_placeholder")}" autocomplete="off" />
            <button type="button" class="clear" id="ac-search-clear" aria-label="${t("ui.limpiar_busqueda")}">${icon("close")}</button>
          </div>
          <div class="filter-pop-wrap">
            <button type="button" class="btn-icon outline" id="ac-filter-btn" aria-label="${esc(t("ui.filtrar_categoria"))}" aria-controls="ac-filter-popover" aria-expanded="false">
              ${icon("filter")}<span class="filter-dot" id="ac-filter-dot"></span>
            </button>
            <div class="filter-popover" id="ac-filter-popover" role="group" aria-labelledby="ac-filter-label">
              <div class="filter-popover-label" id="ac-filter-label">${t("acciones.filter_placeholder")}</div>
              <div class="chip-row" id="ac-chips" role="group" aria-labelledby="ac-filter-label"></div>
            </div>
          </div>
          <button type="button" class="btn-icon outline" id="ac-toggle-grupos"
            aria-label="${esc(t("acciones.colapsar_todas"))}">
            ${icon("chevronsUpDown")}
          </button>
        </div>
        <div class="active-filter" id="ac-active-filter"></div>
      </div>
      <div class="inline-panel" id="panel-nueva-app"></div>
      <div class="inline-panel" id="panel-nueva"></div>
      <div id="grupos" class="action-groups-list" aria-busy="true">
        ${cargandoSkeleton()}${skeletonLista(5)}
      </div>
    `,
    `
      <button type="button" class="btn btn-outline" id="btn-nueva-app">${icon("plus")}${t("acciones.btn_nueva_app")}</button>
      <button type="button" class="btn btn-primary" id="btn-nueva">${icon("plus")}${t("acciones.btn_nueva_accion")}</button>
    `
  );

  document.getElementById("btn-nueva").onclick = () => {
    const p = document.getElementById("panel-nueva");
    document.getElementById("panel-nueva-app").classList.remove("open");
    p.classList.toggle("open");
    if (p.classList.contains("open")) {
      p.innerHTML = formAccion(null);
      _accionesVincularFormularios(p);
    }
  };

  document.getElementById("btn-nueva-app").onclick = () => {
    const p = document.getElementById("panel-nueva-app");
    document.getElementById("panel-nueva").classList.remove("open");
    p.classList.toggle("open");
    if (p.classList.contains("open")) {
      p.innerHTML = formNuevaApp();
      _accionesVincularNuevaApp(p);
    }
  };

  window.__accFiltro = { texto: "", cat: "todas", estado: "todas" };
  window.__accError = null;
  try {
    window.__accAll = await api("/acciones");
  } catch (e) {
    window.__accAll = [];
    window.__accError = e;
    window.__categoriasExistentes = [];
    if (seccionActual !== "acciones") return;
    renderAccionesError(e);
    toast(tError(e && e.message ? e.message : String(e || "")), true);
    return;
  }
  // Navegación rápida: si la vista ya cambió, no tocar un DOM que ya no es nuestro.
  if (seccionActual !== "acciones" || !document.getElementById("ac-search")) return;
  window.__categoriasExistentes = Array.from(
    new Set(window.__accAll.map(a => (a.categoria || "").trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const search = document.getElementById("ac-search");
  const searchWrap = document.getElementById("ac-search-wrap");
  search.addEventListener("input", () => {
    window.__accFiltro.texto = search.value;
    searchWrap.classList.toggle("has-text", !!search.value.trim());
    renderAcciones();
  });
  document.getElementById("ac-search-clear").onclick = () => {
    search.value = "";
    window.__accFiltro.texto = "";
    searchWrap.classList.remove("has-text");
    renderAcciones();
    search.focus();
  };

  const filterBtn = document.getElementById("ac-filter-btn");
  const filterPop = document.getElementById("ac-filter-popover");
  function cerrarFiltro({ devolverFoco = false } = {}) {
    filterPop.classList.remove("open");
    filterBtn.setAttribute("aria-expanded", "false");
    if (devolverFoco) filterBtn.focus();
  }

  filterBtn.onclick = (e) => {
    e.stopPropagation();
    const abierto = filterPop.classList.toggle("open");
    filterBtn.setAttribute("aria-expanded", abierto ? "true" : "false");
    if (abierto) {
      const primero = filterPop.querySelector(
        "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])"
      );
      primero?.focus();
    }
  };
  filterBtn.onkeydown = (e) => {
    if (e.key !== "Escape" || !filterPop.classList.contains("open")) return;
    e.preventDefault();
    cerrarFiltro();
  };
  filterPop.onclick = (e) => e.stopPropagation();
  filterPop.onkeydown = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    cerrarFiltro({ devolverFoco: true });
  };

  // Nunca `document.onclick = …`: eso pisa el handler de cualquier otro
  // módulo. Se usa addEventListener con un AbortController reutilizable
  // para que una reinicialización de la vista no acumule listeners.
  window.__accDocAbort?.abort();
  window.__accDocAbort = new AbortController();
  const { signal } = window.__accDocAbort;
  document.addEventListener("click", () => cerrarFiltro(), { signal });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && filterPop.classList.contains("open")) {
      cerrarFiltro({ devolverFoco: true });
    }
  }, { signal });

  renderAcciones();
}

function accionesFiltradas(opts) {
  opts = opts || {};
  const { texto, cat, estado } = window.__accFiltro;
  const tFil = texto.trim().toLowerCase();
  return window.__accAll.filter(a => {
    if (!opts.ignorarCategoria) {
      const c = (a.categoria || "").trim();
      if (cat === "sin_categoria" && c) return false;
      if (cat !== "todas" && cat !== "sin_categoria" && c !== cat) return false;
    }
    if (!opts.ignorarEstado) {
      if (estado === "activas" && !a.activa) return false;
      if (estado === "sin_comando" && a.comando) return false;
    }
    if (tFil) {
      const hay = [a.nombre_accion, a.comando, a.categoria, ...(a.frases_ejemplo || [])]
        .filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(tFil)) return false;
    }
    return true;
  });
}

function renderAccionesError(error) {
  const grupos = document.getElementById("grupos");
  if (!grupos) return;
  grupos.setAttribute("aria-busy", "false");
  const mensaje = error && error.message ? error.message : String(error || "");
  grupos.innerHTML = `
    <div class="action-groups-state is-error" role="alert">
      <span class="action-groups-state-icon" aria-hidden="true">${icon("triangleAlert")}</span>
      <span class="action-groups-state-copy">
        <strong>${esc(t("toast.error"))}</strong>
        <span>${esc(tError(mensaje))}</span>
      </span>
    </div>
  `;
}

function renderAcciones() {
  const grupos = document.getElementById("grupos");
  if (!grupos) return;
  grupos.setAttribute("aria-busy", "false");

  if (window.__accError) {
    renderAccionesError(window.__accError);
    return;
  }

  if (!window.__accAll.length) {
    document.getElementById("ac-stats").innerHTML = "";
    document.getElementById("ac-chips").innerHTML = "";
    grupos.innerHTML = emptyState(t("acciones.empty"));
    return;
  }

  const porTexto = accionesFiltradas({ ignorarCategoria: true, ignorarEstado: true });
  const stats = [
    { id: "todas", label: t("acciones.todas"), value: porTexto.length },
    { id: "activas", label: t("acciones.activas"), value: porTexto.filter(a => a.activa).length },
    { id: "sin_comando", label: t("acciones.sin_comando"), value: porTexto.filter(a => !a.comando).length },
  ];
  document.getElementById("ac-stats").innerHTML = stats.map(s => `
    <button type="button" class="stat-card ${window.__accFiltro.estado === s.id ? "active" : ""}" data-estado="${s.id}" aria-pressed="${window.__accFiltro.estado === s.id ? "true" : "false"}">
      <span class="lbl"><span class="d"></span>${esc(s.label)}</span>
      <span class="val">${s.value}</span>
    </button>
  `).join("");
  document.querySelectorAll("#ac-stats [data-estado]").forEach(btn => {
    btn.onclick = () => {
      const estado = btn.getAttribute("data-estado");
      window.__accFiltro.estado = estado;
      renderAcciones();
      // El botón se sustituye durante el render; conservar el foco en el
      // equivalente nuevo evita que el teclado vuelva al principio del panel.
      const equivalente = Array.from(document.querySelectorAll("#ac-stats [data-estado]"))
        .find(candidate => candidate.getAttribute("data-estado") === estado);
      equivalente?.focus();
    };
  });

  const porEstado = accionesFiltradas({ ignorarCategoria: true });
  const conteoSinCat = porEstado.filter(a => !(a.categoria || "").trim()).length;
  const chips = [
    { id: "todas", label: t("acciones.todas"), n: porEstado.length },
    ...window.__categoriasExistentes.map(c => ({
      id: c, label: c, n: porEstado.filter(a => (a.categoria || "").trim() === c).length,
    })),
  ];
  if (conteoSinCat > 0 || window.__accFiltro.cat === "sin_categoria") {
    chips.push({ id: "sin_categoria", label: t("acciones.sin_categoria"), n: conteoSinCat });
  }
  document.getElementById("ac-chips").innerHTML = chips.map(c => `
    <button type="button" class="chip ${window.__accFiltro.cat === c.id ? "active" : ""}" data-cat="${esc(c.id)}" aria-pressed="${window.__accFiltro.cat === c.id ? "true" : "false"}">${esc(c.label)} <span class="n">${c.n}</span></button>
  `).join("");
  document.querySelectorAll("#ac-chips [data-cat]").forEach(btn => {
    btn.onclick = () => {
      window.__accFiltro.cat = btn.getAttribute("data-cat");
      renderAcciones();
      document.getElementById("ac-filter-popover")?.classList.remove("open");
      const trigger = document.getElementById("ac-filter-btn");
      trigger?.setAttribute("aria-expanded", "false");
      trigger?.focus();
    };
  });

  const filtroActivo = window.__accFiltro.cat !== "todas";
  document.getElementById("ac-filter-dot")?.classList.toggle("show", filtroActivo);
  const chipActiva = chips.find(c => c.id === window.__accFiltro.cat);
  const activeFilterEl = document.getElementById("ac-active-filter");
  if (activeFilterEl) {
    activeFilterEl.innerHTML = filtroActivo && chipActiva ? `
      <span class="chip active">${esc(chipActiva.label)} <span class="n">${chipActiva.n}</span></span>
      <button type="button" class="btn-icon" id="ac-filter-reset" aria-label="${esc(t("ui.quitar_filtro"))}">${icon("close")}</button>
    ` : "";
    document.getElementById("ac-filter-reset")?.addEventListener("click", () => {
      window.__accFiltro.cat = "todas";
      renderAcciones();
      document.getElementById("ac-filter-btn")?.focus();
    });
  }

  const acciones = accionesFiltradas();

  if (!acciones.length) {
    grupos.innerHTML = emptyState(t("acciones.sin_resultados"));
    window.__accGruposVisibles = [];
    actualizarBotonToggleGrupos();
    return;
  }

  const gruposAccion = typeof window.agruparAccionesPorCategoria === "function"
    ? window.agruparAccionesPorCategoria(acciones)
    : (typeof window.__agruparAccionesPorCategoriaUI === "function"
      ? window.__agruparAccionesPorCategoriaUI(acciones)
      : []);

  window.__accGruposVisibles = gruposAccion.map(g => g.clave);

  grupos.innerHTML = gruposAccion.map((grupo, indice) => {
    const colapsado = window.__gruposAccionesColapsados.has(grupo.clave);
    const panelId = `action-group-panel-${indice}`;
    return `
      <section class="action-group ${colapsado ? "is-collapsed" : ""}" data-action-group="${esc(grupo.clave)}" aria-labelledby="action-group-title-${indice}">
        <button type="button" class="action-group-toggle" data-group-toggle="${esc(grupo.clave)}"
          aria-expanded="${colapsado ? "false" : "true"}" aria-controls="${panelId}">
          <span class="action-group-icon" aria-hidden="true">${icon("folder")}</span>
          <span class="action-group-copy">
            <span class="action-group-title" id="action-group-title-${indice}">${esc(grupo.titulo)}</span>
            <span class="action-group-count">
              <span class="action-sr-only">${esc(t("acciones.title"))}:</span>
              ${grupo.acciones.length}
            </span>
          </span>
          <span class="action-group-chevron" aria-hidden="true">${icon("chevronDown")}</span>
        </button>
        <div class="action-group-panel" id="${panelId}" ${colapsado ? "hidden" : ""}>
          <ul class="action-list" role="list">
            ${grupo.acciones.map(a => `
              <li class="action-row" data-id="${a.id}">
                <button type="button" class="action-row-head" data-toggle="${a.id}"
                  aria-expanded="false" aria-controls="body-${a.id}"
                  aria-label="${esc(`${t("acciones.editar")} ${a.nombre_accion}`)}">
                  <span class="led ${a.activa ? "on" : ""}" aria-hidden="true"></span>
                  <span class="action-name">${esc(a.nombre_accion)}</span>
                  <span class="pill pill-neutral">${esc(t(`wz.custom.tipo_${a.tipo}`) !== `wz.custom.tipo_${a.tipo}` ? t(`wz.custom.tipo_${a.tipo}`) : a.tipo)}</span>
                  <span class="action-cmd ${!a.comando ? "missing" : ""}">${a.comando ? esc(a.comando) : t("acciones.sin_comando")}</span>
                  <span class="action-toggle" id="chev-${a.id}">${t("acciones.editar")} ${icon("chevronDown")}</span>
                </button>
                <div class="action-row-body" id="body-${a.id}" hidden></div>
              </li>
            `).join("")}
          </ul>
        </div>
      </section>
    `;
  }).join("");

  grupos.querySelectorAll("[data-group-toggle]").forEach(toggle => {
    toggle.addEventListener("click", () => {
      const panel = document.getElementById(toggle.getAttribute("aria-controls"));
      if (!panel) return;
      const expandido = toggle.getAttribute("aria-expanded") === "true";
      const nuevoEstado = !expandido;
      const clave = toggle.getAttribute("data-group-toggle");

      toggle.setAttribute("aria-expanded", nuevoEstado ? "true" : "false");
      panel.hidden = !nuevoEstado;
      toggle.closest(".action-group")?.classList.toggle("is-collapsed", !nuevoEstado);

      if (nuevoEstado) window.__gruposAccionesColapsados.delete(clave);
      else window.__gruposAccionesColapsados.add(clave);
      actualizarBotonToggleGrupos();
    });
  });

  const btnToggleGrupos = document.getElementById("ac-toggle-grupos");
  if (btnToggleGrupos) {
    actualizarBotonToggleGrupos();
    btnToggleGrupos.onclick = () => {
      const actuales = window.__accGruposVisibles || [];
      if (!actuales.length) return;
      const colapsadas = actuales.every(c => window.__gruposAccionesColapsados.has(c));
      actuales.forEach(clave => {
        if (colapsadas) window.__gruposAccionesColapsados.delete(clave);
        else window.__gruposAccionesColapsados.add(clave);
      });
      // Se actualiza el DOM en sitio: re-renderizar cerraría los editores
      // de acción que el usuario tenga abiertos en ese momento.
      grupos.querySelectorAll("[data-action-group]").forEach(section => {
        const clave = section.getAttribute("data-action-group");
        const expandida = !window.__gruposAccionesColapsados.has(clave);
        const cabecera = section.querySelector("[data-group-toggle]");
        const panel = section.querySelector(".action-group-panel");
        if (cabecera) cabecera.setAttribute("aria-expanded", String(expandida));
        if (panel) panel.hidden = !expandida;
        section.classList.toggle("is-collapsed", !expandida);
      });
      actualizarBotonToggleGrupos();
    };
  }

  grupos.querySelectorAll("[data-toggle]").forEach(el => {
    el.onclick = async () => {
      const id = el.getAttribute("data-toggle");
      const body = document.getElementById("body-" + id);
      const abierta = body.classList.contains("open");

      const dirty = [...grupos.querySelectorAll(".action-group-body.open [data-accion-form]")]
        .find((form) => form.dataset.dirty === "1");
      if (dirty && !(await _accionesConfirmarDescarte(dirty))) return;

      grupos.querySelectorAll("[data-toggle]").forEach(other => {
        const otherId = other.getAttribute("data-toggle");
        const otherBody = document.getElementById("body-" + otherId);
        if (!otherBody) return;
        otherBody.classList.remove("open");
        otherBody.hidden = true;
        other.setAttribute("aria-expanded", "false");
        _accionesActualizarAlternador(other, false);
      });

      if (!abierta) {
        const accion = window.__accAll.find(a => String(a.id) === id);
        body.innerHTML = formAccion(accion);
        _accionesVincularFormularios(body);
        body.hidden = false;
        body.classList.add("open");
        el.setAttribute("aria-expanded", "true");
        _accionesActualizarAlternador(el, true);
      }
    };
  });
}

function formNuevaApp() {
  return `
    <form class="action-form action-new-app-form" data-nueva-app-form aria-label="${esc(t("acciones.btn_nueva_app"))}">
      <div class="field">
        <label for="app-nombre">${t("acciones.form.nombre_app")}</label>
        <input type="text" class="input" id="app-nombre" name="nombre_app" placeholder="${t("acciones.ph_nombre_app")}" autocomplete="off" enterkeyhint="next" />
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary">${t("acciones.form.continuar")}</button>
      </div>
    </form>
    <div id="app-subformularios"></div>
  `;
}

async function continuarNuevaApp() {
  // Volver a pulsar "Continuar" reemplaza los subformularios: si ya se
  // editaron, se pide confirmación antes de descartarlos.
  const subformExistente = document.querySelector("#app-subformularios [data-accion-form]");
  if (subformExistente && !(await _accionesConfirmarDescarte(subformExistente))) return;
  const nombreApp = document.getElementById("app-nombre").value.trim();
  if (!nombreApp) return toast(t("acciones.falta_nombre_app"), true);

  const slug = nombreApp
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  const holder = document.getElementById("app-subformularios");
  holder.innerHTML = `
    <div class="action-new-app-details">
      <p class="hint action-new-app-hint">${t("acciones.form.cargar_app_hint", { app: esc(nombreApp) })}</p>
      <div class="action-new-app-action">
        <div class="action-group-label">${t("acciones.form.abrir")}</div>
        ${formAccion(null, { categoria: nombreApp, nombre_accion: `abrir_${slug}`, tipo: "abrir", confirmacion_voz: t("acciones.form.abriendo_app", { app: nombreApp }) }, "app-abrir")}
      </div>
      <div class="action-new-app-action">
        <div class="action-group-label">${t("acciones.form.cerrar")}</div>
        ${formAccion(null, { categoria: nombreApp, nombre_accion: `cerrar_${slug}`, tipo: "cerrar", confirmacion_voz: t("acciones.form.cerrando_app", { app: nombreApp }) }, "app-cerrar")}
      </div>
    </div>
  `;
  _accionesVincularFormularios(holder);
}

function formAccion(a, pref, claveForm) {
  const id = a ? a.id : (claveForm || "nueva");
  const datos = a || pref || {};
  const frases = a ? (a.frases_ejemplo || []).join(", ") : "";
  const categoriasDatalist = (window.__categoriasExistentes || []).map(c => `<option value="${esc(c)}"></option>`).join("");
  const nombreFormulario = datos.nombre_accion || "";
  const etiquetaFormulario = nombreFormulario
    ? `${a ? t("acciones.editar") : t("acciones.btn_nueva_accion")}: ${nombreFormulario}`
    : (a ? t("acciones.editar") : t("acciones.btn_nueva_accion"));
  return `
    <form class="action-form" data-accion-form aria-label="${esc(etiquetaFormulario)}">
      <div class="field-row">
        <div class="field">
          <label for="f-nombre-${id}">${t("acciones.form.nombre_accion")}</label>
          <input type="text" class="input mono" id="f-nombre-${id}" name="nombre_accion" value="${esc(datos.nombre_accion || "")}" placeholder="${t("acciones.ph_nombre_accion")}" autocomplete="off" />
        </div>
        <div class="field">
          <label for="f-tipo-${id}">${t("acciones.form.tipo")}</label>
          <select class="input" id="f-tipo-${id}" name="tipo">
            ${(() => {
              /* Una acción de plugin conserva su tipo "plugin": si el selector
                 no lo ofrecía, el navegador elegía "abrir" y el guardado
                 corrompía el tipo (y con él, el prompt del clasificador). */
              const base = ["abrir", "cerrar", "especial"];
              const tipos = datos.tipo && !base.includes(datos.tipo) ? [...base, datos.tipo] : base;
              return tipos.map(tipo => `<option value="${tipo}" ${datos.tipo === tipo ? "selected" : ""}>${t("wz.custom.tipo_" + tipo)}</option>`).join("");
            })()}
          </select>
        </div>
      </div>
      <div class="field">
        <label for="f-categoria-${id}">${t("acciones.form.categoria")}</label>
        <input type="text" class="input" id="f-categoria-${id}" name="categoria" list="lista-categorias-${id}" value="${esc(datos.categoria || "")}" placeholder="${t("acciones.ph_categoria")}" autocomplete="off" />
        <datalist id="lista-categorias-${id}">${categoriasDatalist}</datalist>
      </div>
      <div class="field">
        <label for="f-comando-${id}">${t("acciones.form.comando")}</label>
        <input type="text" class="input mono" id="f-comando-${id}" name="comando" value="${esc(datos.comando || "")}" placeholder="${t("acciones.ph_comando")}" autocomplete="off" spellcheck="false" />
        ${!a || !a.comando ? `<div class="warn">${t("acciones.form.comando_warn")}</div>` : ""}
      </div>
      <div class="field">
        <label for="f-frases-${id}">${t("acciones.form.frases")}</label>
        <input type="text" class="input" id="f-frases-${id}" name="frases_ejemplo" value="${esc(frases)}" placeholder="${t("acciones.ph_frases")}" autocomplete="off" />
      </div>
      <div class="field">
        <label for="f-confirm-${id}">${t("acciones.form.confirm_voz")}</label>
        <input type="text" class="input" id="f-confirm-${id}" name="confirmacion_voz" value="${esc(datos.confirmacion_voz || "")}" placeholder="${t("acciones.ph_confirm")}" autocomplete="off" />
      </div>
      <label class="switch-line" for="f-activa-${id}">
        <input type="checkbox" id="f-activa-${id}" name="activa" ${!a || a.activa ? "checked" : ""} />
        <span class="switch"></span>
        <span class="switch-label">${t("acciones.form.activa")}</span>
      </label>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary" data-accion-guardar data-accion-id="${a ? esc(a.id) : "null"}" data-accion-clave="${esc(id)}" aria-label="${esc(`${t("acciones.form.guardar")}${nombreFormulario ? `: ${nombreFormulario}` : ""}`)}">${t("acciones.form.guardar")}</button>
        ${a ? `<button type="button" class="btn btn-danger" data-accion-borrar="${esc(a.id)}" aria-label="${esc(`${t("acciones.form.eliminar")}: ${nombreFormulario}`)}">${icon("trash")}${t("acciones.form.eliminar")}</button>` : ""}
      </div>
    </form>
  `;
}

async function guardarAccion(id, claveForm) {
  const key = claveForm || (id ?? "nueva");
  const body = {
    nombre_accion: document.getElementById(`f-nombre-${key}`).value.trim(),
    tipo: document.getElementById(`f-tipo-${key}`).value,
    categoria: document.getElementById(`f-categoria-${key}`).value.trim(),
    comando: document.getElementById(`f-comando-${key}`).value.trim(),
    frases_ejemplo: document.getElementById(`f-frases-${key}`).value.split(",").map(s => s.trim()).filter(Boolean),
    confirmacion_voz: document.getElementById(`f-confirm-${key}`).value.trim(),
    activa: document.getElementById(`f-activa-${key}`).checked,
  };
  if (!body.nombre_accion) return toast(t("acciones.falta_nombre_accion"), true);
  try {
    if (id) await api(`/acciones/${id}`, { method: "PUT", body: JSON.stringify(body) });
    else await api("/acciones", { method: "POST", body: JSON.stringify(body) });
    toast(t("acciones.guardado"));
    vistaAcciones();
  } catch (e) { toast(tError(e.message), true); }
}

async function borrarAccion(id) {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("acciones.confirm_eliminar"),
    confirmar: t("ui.eliminar"),
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  try {
    await api(`/acciones/${id}`, { method: "DELETE" });
    toast(t("acciones.eliminada"));
    vistaAcciones();
  } catch (e) { toast(tError(e.message), true); }
}
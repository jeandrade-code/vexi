// ==================================================================
// NOTAS — misma BD que la voz y «Mi día».
// La lista es la superficie principal; el alta y la edición viven en
// un diálogo nativo accesible. Los cambios por voz aparecen al recargar.
// ==================================================================

var ntEstado = {
  editandoId: null,
  notas: [],
  abrirEditor: null,
  cargar: null,
  busqueda: "",
  categoria: "",
  etiqueta: "",
  mostrarArchivadas: false,
  // La lista se pinta por tramos: con cientos de notas el primer render
  // no debe construir cientos de tarjetas.
  visibles: 40,
};

function ntTituloNota(nota) {
  const contenido = String(nota?.contenido || "");
  return String(nota?.titulo || contenido.split(/\r?\n/)[0] || "").slice(0, 80);
}

function ntFechaActualizacion(nota) {
  const epoch = Number(nota?.actualizado_en || nota?.creado_en || 0);
  if (!epoch) return "";
  try {
    return new Intl.DateTimeFormat(currentLang || "es", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(epoch));
  } catch {
    return "";
  }
}

function ntPanelHtml() {
  return `
    <section class="prod-panel" aria-labelledby="nt-panel-title">
      <header class="prod-list-head">
        <div class="prod-list-heading">
          <h2 id="nt-panel-title">${t("nav.notas")}</h2>
          <p id="nt-cuenta" class="prod-list-count" aria-live="polite"></p>
        </div>
        <div class="prod-list-tools prod-filter-tools" role="search" aria-label="${t("prod.nota.filtros")}">
          <label class="prod-search-field" for="nt-buscar">
            <span class="sr-only">${t("prod.nota.buscar")}</span>
            ${icon("search")}
            <input id="nt-buscar" type="search" value="${esc(ntEstado.busqueda)}"
              placeholder="${t("prod.nota.buscar_ph")}" autocomplete="off">
          </label>
          <select id="nt-categoria-filtro" aria-label="${t("prod.nota.categoria_todas")}">
            <option value="">${t("prod.nota.categoria_todas")}</option>
          </select>
          <select id="nt-etiqueta-filtro" aria-label="${t("prod.nota.etiqueta_todas")}">
            <option value="">${t("prod.nota.etiqueta_todas")}</option>
          </select>
          <label class="org-check-inline">
            <input id="nt-archivadas" type="checkbox" ${ntEstado.mostrarArchivadas ? "checked" : ""}>
            ${t("prod.nota.mostrar_archivadas")}
          </label>
          <button type="button" class="btn btn-ghost btn-xs" id="nt-limpiar-filtros" hidden>
            ${icon("filter")}${t("prod.limpiar_filtros")}
          </button>
        </div>
      </header>
      <div id="nt-lista" class="prod-list" aria-busy="true">
        ${cargandoSkeleton()}${skeletonLista(5)}
      </div>
    </section>

    <div id="nt-menu" class="prod-context-menu" popover="auto" hidden></div>

    <dialog id="nt-dialog" class="ui-dialog prod-dialog" aria-labelledby="nt-dialog-title"
      aria-describedby="nt-dialog-description">
      <div class="ui-dialog-card">
        <form id="nt-form" class="prod-dialog-form" aria-labelledby="nt-dialog-title" novalidate>
          <header class="ui-dialog-head">
            <div class="ui-dialog-copy">
              <h2 class="ui-dialog-title" id="nt-dialog-title">${t("org.nota.nueva")}</h2>
              <p class="ui-dialog-description" id="nt-dialog-description">${t("org.nota.nueva_desc")}</p>
            </div>
            <button type="button" class="btn-icon" id="nt-dialog-cerrar" aria-label="${t("org.nota.cerrar")}">
              ${icon("close")}
            </button>
          </header>
          <div class="ui-dialog-body">
            <div class="prod-form-grid">
              <div class="prod-field prod-field-wide">
                <label for="nt-contenido">${t("org.nota.contenido")} <span class="req" aria-hidden="true">*</span></label>
                <textarea id="nt-contenido" name="contenido" rows="6" required
                  aria-invalid="false" data-error="nt-contenido-error"></textarea>
                <p class="prod-field-error" id="nt-contenido-error" hidden></p>
              </div>
              <div class="prod-field">
                <label for="nt-titulo">${t("org.nota.titulo")}</label>
                <input id="nt-titulo" name="titulo" type="text" maxlength="200" autocomplete="off">
              </div>
              <div class="prod-field">
                <label for="nt-categoria">${t("org.nota.categoria")}</label>
                <input id="nt-categoria" name="categoria" type="text" autocomplete="off">
              </div>
              <div class="prod-field prod-field-wide">
                <label for="nt-etiquetas">${t("org.nota.etiquetas")}</label>
                <input id="nt-etiquetas" name="etiquetas" type="text" autocomplete="off"
                  aria-describedby="nt-etiquetas-ayuda">
                <p class="prod-field-hint" id="nt-etiquetas-ayuda">${t("org.nota.etiquetas_ayuda")}</p>
              </div>
              <div class="prod-field prod-field-check prod-field-wide">
                <label><input id="nt-fijada" name="fijada" type="checkbox"> ${t("org.nota.fijada")}</label>
              </div>
            </div>
            <p class="prod-dialog-error" id="nt-dialog-error" role="alert" hidden></p>
          </div>
          <footer class="ui-dialog-actions">
            <p class="prod-dialog-status" id="nt-dialog-estado" role="status" aria-live="polite"></p>
            <div class="ui-dialog-actions-group">
              <button type="button" class="btn btn-ghost" id="nt-cancelar">${t("confirm.cancelar")}</button>
              <button type="submit" class="btn btn-primary" id="nt-guardar">${icon("plus")}${t("org.nota.guardar")}</button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>`;
}

function ntCoincideBusqueda(nota, consulta) {
  if (!consulta) return true;
  const texto = [
    nota?.titulo,
    nota?.contenido,
    nota?.categoria,
    ...(Array.isArray(nota?.etiquetas) ? nota.etiquetas : []),
  ].join(" ").toLocaleLowerCase();
  return texto.includes(consulta);
}

function ntNotaVisible(nota) {
  if (!ntEstado.mostrarArchivadas && nota.archivada) return false;
  if (ntEstado.categoria && String(nota.categoria || "") !== ntEstado.categoria) return false;
  if (ntEstado.etiqueta && !(nota.etiquetas || []).includes(ntEstado.etiqueta)) return false;
  return ntCoincideBusqueda(nota, ntEstado.busqueda.trim().toLocaleLowerCase());
}

function ntActualizarOpcionesFiltro() {
  const categorias = [...new Set(ntEstado.notas.map((nota) => String(nota.categoria || "").trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, currentLang === "en" ? "en" : "es"));
  const etiquetas = [...new Set(ntEstado.notas.flatMap((nota) => nota.etiquetas || []).map((x) => String(x).trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, currentLang === "en" ? "en" : "es"));

  const selectorCategoria = document.getElementById("nt-categoria-filtro");
  if (selectorCategoria) {
    selectorCategoria.innerHTML = `<option value="">${t("prod.nota.categoria_todas")}</option>` +
      categorias.map((categoria) => `<option value="${esc(categoria)}">${esc(categoria)}</option>`).join("");
    selectorCategoria.value = categorias.includes(ntEstado.categoria) ? ntEstado.categoria : "";
    if (!selectorCategoria.value) ntEstado.categoria = "";
  }

  const selectorEtiqueta = document.getElementById("nt-etiqueta-filtro");
  if (selectorEtiqueta) {
    selectorEtiqueta.innerHTML = `<option value="">${t("prod.nota.etiqueta_todas")}</option>` +
      etiquetas.map((etiqueta) => `<option value="${esc(etiqueta)}">${esc(etiqueta)}</option>`).join("");
    selectorEtiqueta.value = etiquetas.includes(ntEstado.etiqueta) ? ntEstado.etiqueta : "";
    if (!selectorEtiqueta.value) ntEstado.etiqueta = "";
  }
}

function ntFiltrosActivos() {
  return !!(ntEstado.busqueda.trim() || ntEstado.categoria || ntEstado.etiqueta || ntEstado.mostrarArchivadas);
}

function ntFilaNota(nota) {
  const titulo = ntTituloNota(nota);
  const fecha = ntFechaActualizacion(nota);
  const etiquetas = Array.isArray(nota.etiquetas) ? nota.etiquetas : [];
  const fechaIso = nota.actualizado_en || nota.creado_en;
  return `<article class="prod-note${nota.fijada ? " is-pinned" : ""}${nota.archivada ? " is-muted" : ""}"
      role="listitem" data-id="${nota.id}">
    <header class="prod-note-head">
      <h3 class="prod-note-title">${esc(titulo)}</h3>
      <div class="prod-note-flags">
        ${nota.fijada ? `<span class="pill pill-sage">${icon("pin")}${t("org.nota.fijada_estado")}</span>` : ""}
        ${nota.archivada ? `<span class="pill pill-neutral">${icon("archive")}${t("org.nota.archivada_estado")}</span>` : ""}
      </div>
      <button type="button" class="btn-icon prod-note-menu" data-accion="menu"
        aria-haspopup="menu" aria-expanded="false" aria-controls="nt-menu"
        aria-label="${esc(t("prod.nota.acciones"))}: ${esc(titulo)}">${icon("moreVertical")}</button>
    </header>
    <p class="prod-note-body">${esc(nota.contenido)}</p>
    ${nota.categoria ? `<p class="prod-note-category">${icon("folder")}${esc(nota.categoria)}</p>` : ""}
    ${etiquetas.length ? `<div class="prod-note-tags">${etiquetas.map((etiqueta) =>
      `<span class="org-tag">${esc(etiqueta)}</span>`).join("")}</div>` : ""}
    <footer class="prod-note-actions">
      <button type="button" class="btn btn-ghost btn-xs" data-accion="editar"
        aria-label="${esc(t("org.nota.editar"))}: ${esc(titulo)}">${icon("pencil")}${t("org.nota.editar")}</button>
      <button type="button" class="btn btn-ghost btn-xs" data-accion="fijar"
        aria-pressed="${nota.fijada ? "true" : "false"}"
        aria-label="${esc(nota.fijada ? t("org.nota.desfijar") : t("org.nota.fijar"))}: ${esc(titulo)}">
        ${icon("pin")}${t(nota.fijada ? "org.nota.desfijar" : "org.nota.fijar")}
      </button>
      <button type="button" class="btn btn-ghost btn-xs" data-accion="archivar"
        aria-label="${esc(nota.archivada ? t("org.nota.restaurar") : t("org.nota.archivar"))}: ${esc(titulo)}">
        ${icon("archive")}${t(nota.archivada ? "org.nota.restaurar" : "org.nota.archivar")}
      </button>
      ${fecha ? `<time class="prod-note-time" datetime="${esc(new Date(fechaIso).toISOString())}">${esc(fecha)}</time>` : ""}
    </footer>
  </article>`;
}

/* Al repintar la lista el elemento que tenía el foco desaparece: sin
   devolverlo, el usuario pierde su lugar y el teclado salta al documento. */
function ntEnfocarNota(id, selector) {
  const tarjeta = [...document.querySelectorAll(".prod-note[data-id]")]
    .find((el) => el.getAttribute("data-id") === String(id));
  const foco = tarjeta?.querySelector(selector || '[data-accion="menu"]')
    || document.querySelector('.prod-note [data-accion="menu"]')
    || document.querySelector('#nt-lista [data-accion="crear"]');
  if (foco) foco.focus({ preventScroll: true });
}

function ntVacioHtml(filtrado) {
  if (filtrado) {
    return `<div class="prod-empty">
      ${icon("search")}
      <h3>${t("prod.nota.sin_resultados")}</h3>
      <p>${t("prod.nota.sin_resultados_desc")}</p>
      <button type="button" class="btn btn-outline" data-accion="limpiar">${icon("filter")}${t("prod.limpiar_filtros")}</button>
    </div>`;
  }
  return `<div class="prod-empty">
    ${icon("notebook")}
    <h3>${t("prod.nota.vacio_titulo")}</h3>
    <p>${t("prod.nota.vacio_desc")}</p>
    <button type="button" class="btn btn-primary" data-accion="crear">${icon("plus")}${t("prod.accion.nota")}</button>
  </div>`;
}

async function ntMontar() {
  const lista = document.getElementById("nt-lista");
  const form = document.getElementById("nt-form");
  const dialog = document.getElementById("nt-dialog");
  const menu = document.getElementById("nt-menu");
  const tituloDialogo = document.getElementById("nt-dialog-title");
  const descripcionDialogo = document.getElementById("nt-dialog-description");
  const contenido = document.getElementById("nt-contenido");
  const btnGuardar = document.getElementById("nt-guardar");
  const btnCancelar = document.getElementById("nt-cancelar");
  const btnCerrar = document.getElementById("nt-dialog-cerrar");
  const estado = document.getElementById("nt-dialog-estado");
  const error = document.getElementById("nt-dialog-error");
  if (!lista || !form || !dialog) return;

  const revisarContenido = prodEnlazarErrorCampo(
    contenido,
    t("org.nota.contenido_requerido"),
    true
  );

  const render = () => {
    prodMenuCerrar(menu, false);
    const visibles = ntEstado.notas.filter(ntNotaVisible);
    const cuenta = document.getElementById("nt-cuenta");
    if (cuenta) {
      const clave = visibles.length === 1 ? "prod.nota.una" : "prod.nota.varias";
      cuenta.textContent = t(clave, { n: visibles.length });
    }
    const limpiar = document.getElementById("nt-limpiar-filtros");
    if (limpiar) limpiar.hidden = !ntFiltrosActivos();
    if (!visibles.length) {
      lista.innerHTML = ntVacioHtml(ntFiltrosActivos());
      return;
    }
    const mostradas = visibles.slice(0, ntEstado.visibles);
    const fijadas = mostradas.filter((nota) => nota.fijada && !nota.archivada);
    const otras = mostradas.filter((nota) => !nota.fijada && !nota.archivada);
    const archivadas = mostradas.filter((nota) => nota.archivada);
    const grupos = [
      { clave: "fijadas", titulo: t("prod.nota.fijadas"), notas: fijadas },
      { clave: "otras", titulo: t("prod.nota.otras"), notas: otras },
      { clave: "archivadas", titulo: t("prod.nota.archivadas"), notas: archivadas },
    ].filter((grupo) => grupo.notas.length);
    lista.innerHTML = grupos.map((grupo) => `<section class="prod-group" aria-labelledby="nt-grupo-${grupo.clave}">
      <div class="prod-group-head">
        <h3 id="nt-grupo-${grupo.clave}">${esc(grupo.titulo)}</h3>
        <span>${grupo.notas.length}</span>
      </div>
      <div class="prod-note-grid" role="list">${grupo.notas.map(ntFilaNota).join("")}</div>
    </section>`).join("") + (visibles.length > mostradas.length
      ? `<div class="prod-load-more"><button type="button" class="btn btn-outline" data-accion="ver-mas">${icon("chevronDown")}${t("prod.cargar_mas", { n: visibles.length - mostradas.length })}</button></div>`
      : "");
  };

  const cargar = async () => {
    lista.setAttribute("aria-busy", "true");
    lista.innerHTML = `${cargandoSkeleton()}${skeletonLista(5)}`;
    try {
      ntEstado.notas = await api("/notas?archivadas=1");
      if ((typeof seccionActual !== "undefined" && seccionActual !== "productividad")
        || (typeof productividadEstado !== "undefined" && productividadEstado.tab !== "notas")
        || !document.contains(lista)) return;
      ntActualizarOpcionesFiltro();
      lista.setAttribute("aria-busy", "false");
      render();
    } catch (e) {
      lista.setAttribute("aria-busy", "false");
      lista.innerHTML = `<div class="org-error" role="alert">${icon("triangleAlert")}<span>${esc(t("org.error"))}</span></div>`;
    }
  };

  const cerrarEditor = (forzar = false) => {
    if (!dialog.open) return;
    if (!forzar && form.getAttribute("aria-busy") === "true") return;
    prodCerrarDialogo(dialog);
  };

  const abrirEditor = (nota) => {
    ntEstado.editandoId = nota?.id || null;
    prodFormularioLimpiar(form);
    tituloDialogo.textContent = t(nota ? "org.nota.editar" : "org.nota.nueva");
    descripcionDialogo.textContent = t(nota ? "org.nota.editar_desc" : "org.nota.nueva_desc");
    contenido.value = nota?.contenido || "";
    document.getElementById("nt-titulo").value = nota?.titulo || "";
    document.getElementById("nt-categoria").value = nota?.categoria || "";
    document.getElementById("nt-etiquetas").value = (nota?.etiquetas || []).join(", ");
    document.getElementById("nt-fijada").checked = !!nota?.fijada;
    btnGuardar.innerHTML = icon(nota ? "circleCheck" : "plus") + t("org.nota.guardar");
    estado.textContent = "";
    error.hidden = true;
    error.textContent = "";
    prodPrepararFocoInicial(dialog, contenido);
    if (!prodAbrirDialogo(dialog)) return;
  };

  ntEstado.abrirEditor = abrirEditor;
  ntEstado.cargar = cargar;

  btnCancelar.onclick = () => cerrarEditor();
  btnCerrar.onclick = () => cerrarEditor();
  document.getElementById("nt-archivadas").onchange = (ev) => {
    ntEstado.mostrarArchivadas = ev.target.checked;
    render();
  };
  document.getElementById("nt-buscar").oninput = (ev) => {
    ntEstado.busqueda = ev.target.value;
    render();
  };
  document.getElementById("nt-categoria-filtro").onchange = (ev) => {
    ntEstado.categoria = ev.target.value;
    render();
  };
  document.getElementById("nt-etiqueta-filtro").onchange = (ev) => {
    ntEstado.etiqueta = ev.target.value;
    render();
  };
  document.getElementById("nt-limpiar-filtros").onclick = () => {
    ntEstado.busqueda = "";
    ntEstado.categoria = "";
    ntEstado.etiqueta = "";
    ntEstado.mostrarArchivadas = false;
    document.getElementById("nt-buscar").value = "";
    document.getElementById("nt-categoria-filtro").value = "";
    document.getElementById("nt-etiqueta-filtro").value = "";
    document.getElementById("nt-archivadas").checked = false;
    render();
    document.getElementById("nt-buscar").focus({ preventScroll: true });
  };
  prodMenuConectar(menu);
  dialog.addEventListener("cancel", (ev) => {
    if (form.getAttribute("aria-busy") === "true") ev.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (form.getAttribute("aria-busy") !== "true") ntEstado.editandoId = null;
  });

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    error.hidden = true;
    error.textContent = "";
    if (!revisarContenido()) {
      contenido.focus();
      return;
    }
    const body = {
      contenido: contenido.value.trim(),
      titulo: document.getElementById("nt-titulo").value.trim(),
      categoria: document.getElementById("nt-categoria").value.trim(),
      etiquetas: document.getElementById("nt-etiquetas").value.split(",").map((x) => x.trim()).filter(Boolean),
      fijada: document.getElementById("nt-fijada").checked,
    };
    btnGuardar.disabled = true;
    btnCancelar.disabled = true;
    btnCerrar.disabled = true;
    form.setAttribute("aria-busy", "true");
    estado.textContent = t("org.nota.guardando");
    try {
      if (ntEstado.editandoId) {
        await api("/notas/" + ntEstado.editandoId, { method: "PUT", body });
        toast(t("org.nota.actualizada"));
      } else {
        await api("/notas", { method: "POST", body });
        toast(t("org.nota.guardada"));
      }
      form.setAttribute("aria-busy", "false");
      cerrarEditor();
      prodFormularioLimpiar(form);
      await cargar();
    } catch (e) {
      const mensaje = tError(e.message);
      error.textContent = mensaje;
      error.hidden = false;
      estado.textContent = "";
      toast(mensaje, true);
    } finally {
      btnGuardar.disabled = false;
      btnCancelar.disabled = false;
      btnCerrar.disabled = false;
      form.setAttribute("aria-busy", "false");
    }
  };

  lista.addEventListener("click", async (ev) => {
    const boton = ev.target.closest("[data-accion]");
    if (!boton) return;
    const accion = boton.getAttribute("data-accion");

    if (accion === "crear") {
      abrirEditor(null);
      return;
    }
    if (accion === "limpiar") {
      document.getElementById("nt-limpiar-filtros").click();
      return;
    }
    if (accion === "ver-mas") {
      ntEstado.visibles += 40;
      render();
      document.querySelector('[data-accion="ver-mas"]')?.focus({ preventScroll: true });
      return;
    }

    const id = boton.closest("[data-id]")?.getAttribute("data-id");
    const nota = ntEstado.notas.find((n) => String(n.id) === String(id));
    if (!nota) return;

    if (accion === "editar") {
      abrirEditor(nota);
      return;
    }

    if (accion === "fijar" || accion === "archivar") {
      await ntAccion(nota, accion);
      return;
    }

    if (accion === "menu") {
      prodMenuAbrir(menu, boton, [
        { texto: t("org.nota.editar"), icono: "pencil", accion: () => abrirEditor(nota) },
        { texto: t(nota.fijada ? "org.nota.desfijar" : "org.nota.fijar"), icono: "pin", accion: () => ntAccion(nota, "fijar") },
        { texto: t(nota.archivada ? "org.nota.restaurar" : "org.nota.archivar"), icono: "archive", accion: () => ntAccion(nota, "archivar") },
        { texto: t("org.nota.borrar"), icono: "trash", peligro: true, accion: () => ntAccion(nota, "borrar") },
      ]);
      return;
    }
  });

  async function ntAccion(nota, accion) {
    if (accion === "borrar") {
      const ok = await confirmarAccion({
        titulo: t("confirm.titulo_peligro"),
        mensaje: t("org.nota.confirmar_borrar"),
        detalle: t("confirm.irreversible"),
        confirmar: t("ui.eliminar"),
        peligro: true,
        icono: "trash",
      });
      if (!ok) return;
    }
    try {
      if (accion === "borrar") {
        await api("/notas/" + nota.id, { method: "DELETE" });
        toast(t("org.nota.borrada"));
        if (String(ntEstado.editandoId) === String(nota.id)) cerrarEditor();
      } else if (accion === "fijar") {
        await api("/notas/" + nota.id, { method: "PATCH", body: { fijada: !nota.fijada } });
      } else if (accion === "archivar") {
        await api("/notas/" + nota.id, { method: "PATCH", body: { archivada: !nota.archivada } });
      }
      await cargar();
      ntEnfocarNota(nota.id);
    } catch (e) {
      toast(tError(e.message), true);
    }
  }

  iniciarSondeoOrganizacion(cargar);
  await cargar();
}

function ntAbrirNuevo() {
  if (typeof productividadEstado !== "undefined" && productividadEstado.tab !== "notas") return;
  const dialog = document.getElementById("nt-dialog");
  if (dialog && !document.contains(dialog)) return;
  if (typeof ntEstado.abrirEditor === "function") ntEstado.abrirEditor(null);
}

/* Compatibilidad: si algo llama todavía a la vista antigua, se muestra la
   sección unificada con esta pestaña activa. */
async function vistaNotas() {
  if (typeof productividadEstado !== "undefined") productividadEstado.tab = "notas";
  if (typeof irASeccion === "function" && typeof seccionActual !== "undefined" && seccionActual !== "productividad") {
    irASeccion("productividad");
    return;
  }
  setView(t("nav.notas"), t("org.nota.lede"), ntPanelHtml());
  await ntMontar();
}

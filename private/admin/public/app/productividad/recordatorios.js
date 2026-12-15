// ==================================================================
// RECORDATORIOS — fechas en lenguaje natural y fechas explícitas.
// Todo se guarda en la BD compartida con la voz y «Mi día». La lista es
// la superficie principal; las altas y ediciones usan diálogos nativos.
// ==================================================================

var rcEstado = {
  editandoId: null,
  reprogramando: false,
  recordatorios: [],
  abrirEditor: null,
  abrirTexto: null,
  cargar: null,
  busqueda: "",
  estado: "",
  // Igual que Notas: se pintan por tramos para no construir cientos de
  // filas en el primer render.
  visibles: 60,
};

function rcCuando(recordatorio) {
  try {
    const fecha = new Intl.DateTimeFormat(currentLang || "es", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(recordatorio.fecha_epoch_ms));
    const tipo = recordatorio.recurrencia?.tipo;
    return tipo && tipo !== "ninguna"
      ? `${fecha} · ${t("org.recordatorio.recurrencia." + tipo)}`
      : fecha;
  } catch {
    return orgCuando(recordatorio);
  }
}

function rcClaveHoy() {
  const hoy = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${hoy.getFullYear()}-${pad(hoy.getMonth() + 1)}-${pad(hoy.getDate())}`;
}

function rcClaveRecordatorio(recordatorio) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(recordatorio?.fecha_local || ""))) {
    return recordatorio.fecha_local;
  }
  const epoch = Number(recordatorio?.fecha_epoch_ms || 0);
  if (!epoch) return "";
  const fecha = new Date(epoch);
  const pad = (n) => String(n).padStart(2, "0");
  return `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}`;
}

function rcDiasDesdeHoy(clave) {
  if (!clave) return Number.POSITIVE_INFINITY;
  const [anio, mes, dia] = clave.split("-").map(Number);
  const hoy = rcClaveHoy().split("-").map(Number);
  const destino = Date.UTC(anio, mes - 1, dia);
  const actual = Date.UTC(hoy[0], hoy[1] - 1, hoy[2]);
  return Math.round((destino - actual) / 86400000);
}

function rcGrupo(recordatorio) {
  if (recordatorio.estado === "completado" || recordatorio.estado === "cancelado") return "finalizados";
  const dias = rcDiasDesdeHoy(rcClaveRecordatorio(recordatorio));
  if (!Number.isFinite(dias)) return "sin_fecha";
  if (dias < 0) return "vencidos";
  if (dias === 0) return "hoy";
  if (dias === 1) return "manana";
  if (dias <= 7) return "semana";
  return "futuros";
}

function rcPanelHtml() {
  return `
    <section class="prod-panel" aria-labelledby="rc-panel-title">
      <header class="prod-list-head">
        <div class="prod-list-heading">
          <h2 id="rc-panel-title">${t("nav.recordatorios")}</h2>
          <p id="rc-cuenta" class="prod-list-count" aria-live="polite"></p>
        </div>
        <div class="prod-list-tools prod-filter-tools" role="search" aria-label="${t("prod.recordatorio.filtros")}">
          <label class="prod-search-field" for="rc-buscar">
            <span class="sr-only">${t("prod.recordatorio.buscar")}</span>
            ${icon("search")}
            <input id="rc-buscar" type="search" value="${esc(rcEstado.busqueda)}"
              placeholder="${t("prod.recordatorio.buscar_ph")}" autocomplete="off">
          </label>
          <label>
            <span class="sr-only">${t("org.estado.todos")}</span>
            <select id="rc-estado">
              <option value="">${t("org.estado.todos")}</option>
              <option value="pendiente">${t("org.estado.pendiente")}</option>
              <option value="notificado">${t("org.estado.notificado")}</option>
              <option value="completado">${t("org.estado.completado")}</option>
              <option value="cancelado">${t("org.estado.cancelado")}</option>
            </select>
          </label>
          <button type="button" class="btn btn-outline btn-xs" id="rc-abrir-texto">
            ${icon("wand")}${t("org.recordatorio.desde_texto")}
          </button>
          <button type="button" class="btn btn-ghost btn-xs" id="rc-limpiar-filtros" hidden>
            ${icon("filter")}${t("prod.limpiar_filtros")}
          </button>
        </div>
      </header>
      <div id="rc-lista" class="prod-list" aria-busy="true">
        ${cargandoSkeleton()}${skeletonLista(5)}
      </div>
    </section>

    <div id="rc-menu" class="prod-context-menu" popover="auto" hidden></div>

    <dialog id="rc-dialog" class="ui-dialog prod-dialog" aria-labelledby="rc-dialog-title"
      aria-describedby="rc-dialog-description">
      <div class="ui-dialog-card">
        <form id="rc-form" class="prod-dialog-form" aria-labelledby="rc-dialog-title" novalidate>
          <header class="ui-dialog-head">
            <div class="ui-dialog-copy">
              <h2 class="ui-dialog-title" id="rc-dialog-title">${t("org.recordatorio.nuevo")}</h2>
              <p class="ui-dialog-description" id="rc-dialog-description">${t("org.recordatorio.nuevo_desc")}</p>
            </div>
            <button type="button" class="btn-icon" id="rc-dialog-cerrar" aria-label="${t("org.recordatorio.cerrar")}">
              ${icon("close")}
            </button>
          </header>
          <div class="ui-dialog-body">
            <div class="prod-form-grid">
              <div class="prod-field prod-field-wide">
                <label for="rc-titulo">${t("org.recordatorio.titulo")} <span class="req" aria-hidden="true">*</span></label>
                <input id="rc-titulo" name="titulo" type="text" maxlength="200" required
                  autocomplete="off" aria-invalid="false" data-error="rc-titulo-error">
                <p class="prod-field-error" id="rc-titulo-error" hidden></p>
              </div>
              <div class="prod-field">
                <label for="rc-fecha">${t("org.recordatorio.fecha")} <span class="req" aria-hidden="true">*</span></label>
                <input id="rc-fecha" name="fecha" type="datetime-local" required
                  aria-invalid="false" data-error="rc-fecha-error">
                <p class="prod-field-error" id="rc-fecha-error" hidden></p>
              </div>
              <div class="prod-field">
                <label for="rc-recurrencia">${t("org.recordatorio.recurrencia")}</label>
                <select id="rc-recurrencia" name="recurrencia">
                  <option value="ninguna">${t("org.recordatorio.recurrencia.ninguna")}</option>
                  <option value="diaria">${t("org.recordatorio.recurrencia.diaria")}</option>
                  <option value="semanal">${t("org.recordatorio.recurrencia.semanal")}</option>
                  <option value="mensual">${t("org.recordatorio.recurrencia.mensual")}</option>
                </select>
              </div>
              <div class="prod-field prod-field-wide">
                <label for="rc-descripcion">${t("org.recordatorio.descripcion")}</label>
                <textarea id="rc-descripcion" name="descripcion" rows="3" maxlength="1000"></textarea>
              </div>
            </div>
            <p class="prod-dialog-error" id="rc-dialog-error" role="alert" hidden></p>
          </div>
          <footer class="ui-dialog-actions">
            <p class="prod-dialog-status" id="rc-dialog-estado" role="status" aria-live="polite"></p>
            <div class="ui-dialog-actions-group">
              <button type="button" class="btn btn-ghost" id="rc-cancelar">${t("confirm.cancelar")}</button>
              <button type="submit" class="btn btn-primary" id="rc-guardar">${icon("plus")}${t("org.recordatorio.guardar")}</button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>

    <dialog id="rc-texto-dialog" class="ui-dialog prod-dialog prod-dialog-narrow"
      aria-labelledby="rc-texto-title" aria-describedby="rc-texto-description">
      <div class="ui-dialog-card">
        <form id="rc-form-texto" class="prod-dialog-form" aria-labelledby="rc-texto-title" novalidate>
          <header class="ui-dialog-head">
            <div class="ui-dialog-copy">
              <h2 class="ui-dialog-title" id="rc-texto-title">${t("org.recordatorio.desde_texto")}</h2>
              <p class="ui-dialog-description" id="rc-texto-description">${t("org.recordatorio.texto_desc")}</p>
            </div>
            <button type="button" class="btn-icon" id="rc-texto-cerrar" aria-label="${t("org.recordatorio.cerrar")}">
              ${icon("close")}
            </button>
          </header>
          <div class="ui-dialog-body">
            <div class="prod-field">
              <label for="rc-texto">${t("org.recordatorio.texto_label")}</label>
              <input id="rc-texto" name="texto" type="text" autocomplete="off"
                placeholder="${esc(t("org.recordatorio.texto"))}"
                aria-invalid="false" data-error="rc-texto-error">
              <p class="prod-field-hint" id="rc-texto-ayuda">${t("org.recordatorio.texto_ayuda")}</p>
              <p class="prod-field-error" id="rc-texto-error" hidden></p>
            </div>
            <div id="rc-interpretacion" class="prod-interpretacion" role="status" hidden></div>
            <p class="prod-dialog-error" id="rc-texto-error-global" role="alert" hidden></p>
          </div>
          <footer class="ui-dialog-actions">
            <p class="prod-dialog-status" id="rc-texto-estado" role="status" aria-live="polite"></p>
            <div class="ui-dialog-actions-group">
              <button type="button" class="btn btn-ghost" id="rc-texto-cancelar">${t("confirm.cancelar")}</button>
              <button type="submit" class="btn btn-primary" id="rc-interpretar-btn">
                ${icon("wand")}${t("org.recordatorio.interpretar")}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>`;
}

function rcCoincideBusqueda(recordatorio, consulta) {
  if (!consulta) return true;
  return [recordatorio?.titulo, recordatorio?.descripcion]
    .join(" ").toLocaleLowerCase().includes(consulta);
}

function rcRecordatorioVisible(recordatorio) {
  if (rcEstado.estado && recordatorio.estado !== rcEstado.estado) return false;
  return rcCoincideBusqueda(recordatorio, rcEstado.busqueda.trim().toLocaleLowerCase());
}

function rcFiltrosActivos() {
  return !!(rcEstado.busqueda.trim() || rcEstado.estado);
}

function rcPillEstado(recordatorio) {
  if (recordatorio.estado === "pendiente") return "pill-sage";
  if (recordatorio.estado === "notificado") return "pill-ochre";
  return "pill-neutral";
}

function rcFilaRecordatorio(recordatorio) {
  const puedeCompletar = recordatorio.estado === "pendiente" || recordatorio.estado === "notificado";
  const grupo = rcGrupo(recordatorio);
  const vencido = grupo === "vencidos";
  const titulo = String(recordatorio.titulo || "");
  // Fila densa: completar a la vista y el resto de acciones en un menú
  // contextual. Las tarjetas altas escondían los recordatorios: a 1024 px
  // de alto sólo cabía uno y medio por pantalla.
  const marca = puedeCompletar
    ? `<button type="button" class="btn-icon prod-complete-button" data-accion="completar"
        aria-label="${esc(t("org.recordatorio.completar"))}: ${esc(titulo)}">${icon("circleCheck")}</button>`
    : `<span class="prod-complete-button prod-complete-marker" aria-hidden="true">${
        icon(recordatorio.estado === "cancelado" ? "ban" : "circleCheck")}</span>`;
  return `<article class="prod-row prod-reminder-row${puedeCompletar ? "" : " is-muted"}${vencido ? " is-overdue" : ""}"
      role="listitem" data-id="${recordatorio.id}">
    ${marca}
    <div class="prod-row-main">
      <div class="prod-row-heading">
        <h3 class="prod-row-title is-static">${esc(titulo)}</h3>
        <div class="prod-row-flags">
          ${vencido ? `<span class="pill pill-ochre">${icon("triangleAlert")}${t("prod.recordatorio.vencido")}</span>` : ""}
          <span class="pill ${rcPillEstado(recordatorio)}">${esc(orgEtiquetaEstado(recordatorio.estado))}</span>
        </div>
      </div>
      ${recordatorio.descripcion ? `<p class="prod-row-excerpt">${esc(recordatorio.descripcion)}</p>` : ""}
      <p class="prod-row-meta"><span class="prod-row-category">${icon("clock")}<span>${esc(rcCuando(recordatorio))}</span></span></p>
    </div>
    <button type="button" class="btn-icon prod-row-menu" data-accion="menu"
      aria-haspopup="menu" aria-expanded="false" aria-controls="rc-menu"
      aria-label="${esc(t("prod.recordatorio.acciones"))}: ${esc(titulo)}">${icon("moreVertical")}</button>
  </article>`;
}

/* Al repintar la lista el elemento que tenía el foco desaparece: sin
   devolverlo, el usuario pierde su lugar y el teclado salta al documento. */
function rcEnfocarRecordatorio(id, selector) {
  const fila = [...document.querySelectorAll(".prod-reminder-row[data-id]")]
    .find((el) => el.getAttribute("data-id") === String(id));
  const foco = fila?.querySelector(selector || '[data-accion="menu"]')
    || document.querySelector('.prod-reminder-row [data-accion="menu"]')
    || document.querySelector('#rc-lista [data-accion="crear"]');
  if (foco) foco.focus({ preventScroll: true });
}

function rcVacioHtml(filtrado) {
  if (filtrado) {
    return `<div class="prod-empty">
      ${icon("search")}
      <h3>${t("prod.recordatorio.sin_resultados")}</h3>
      <p>${t("prod.recordatorio.sin_resultados_desc")}</p>
      <button type="button" class="btn btn-outline" data-accion="limpiar">${icon("filter")}${t("prod.limpiar_filtros")}</button>
    </div>`;
  }
  return `<div class="prod-empty">
    ${icon("bell")}
    <h3>${t("prod.recordatorio.vacio_titulo")}</h3>
    <p>${t("prod.recordatorio.vacio_desc")}</p>
    <button type="button" class="btn btn-primary" data-accion="crear">${icon("plus")}${t("prod.accion.recordatorio")}</button>
  </div>`;
}

async function rcMontar() {
  const lista = document.getElementById("rc-lista");
  const form = document.getElementById("rc-form");
  const dialog = document.getElementById("rc-dialog");
  const menu = document.getElementById("rc-menu");
  const tituloDialogo = document.getElementById("rc-dialog-title");
  const descripcionDialogo = document.getElementById("rc-dialog-description");
  const campoTitulo = document.getElementById("rc-titulo");
  const campoFecha = document.getElementById("rc-fecha");
  const btnGuardar = document.getElementById("rc-guardar");
  const btnCancelar = document.getElementById("rc-cancelar");
  const btnCerrar = document.getElementById("rc-dialog-cerrar");
  const estado = document.getElementById("rc-dialog-estado");
  const error = document.getElementById("rc-dialog-error");
  if (!lista || !form || !dialog) return;

  const revisarTitulo = prodEnlazarErrorCampo(campoTitulo, t("org.recordatorio.titulo_requerido"), true);
  const revisarFecha = prodEnlazarErrorCampo(campoFecha, t("org.recordatorio.fecha_requerida"), false);
  const filtroEstado = document.getElementById("rc-estado");
  if (filtroEstado) filtroEstado.value = rcEstado.estado;

  function fechaLocalParaInput(epoch) {
    const d = new Date(epoch);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function recurrenciaDesdeForm(epoch) {
    const tipo = document.getElementById("rc-recurrencia").value;
    if (tipo === "ninguna") return { tipo: "ninguna", dias: [], dia_mes: null, hora_local: null };
    const d = new Date(epoch);
    const pad = (n) => String(n).padStart(2, "0");
    if (tipo === "mensual") {
      const diaMes = d.getDate();
      return {
        tipo,
        dias: [diaMes],
        dia_mes: diaMes,
        hora_local: pad(d.getHours()) + ":" + pad(d.getMinutes()),
      };
    }
    return {
      tipo,
      dias: tipo === "semanal" ? [d.getDay()] : [0, 1, 2, 3, 4, 5, 6],
      dia_mes: null,
      hora_local: pad(d.getHours()) + ":" + pad(d.getMinutes()),
    };
  }

  const render = () => {
    prodMenuCerrar(menu, false);
    const visibles = rcEstado.recordatorios.filter(rcRecordatorioVisible);
    const cuenta = document.getElementById("rc-cuenta");
    if (cuenta) {
      const clave = visibles.length === 1 ? "prod.recordatorio.uno" : "prod.recordatorio.varios";
      cuenta.textContent = t(clave, { n: visibles.length });
    }
    const limpiar = document.getElementById("rc-limpiar-filtros");
    if (limpiar) limpiar.hidden = !rcFiltrosActivos();
    if (!visibles.length) {
      lista.innerHTML = rcVacioHtml(rcFiltrosActivos());
      return;
    }
    const definiciones = [
      { clave: "vencidos", titulo: t("prod.recordatorio.vencidos") },
      { clave: "hoy", titulo: t("prod.recordatorio.hoy") },
      { clave: "manana", titulo: t("prod.recordatorio.manana") },
      { clave: "semana", titulo: t("prod.recordatorio.semana") },
      { clave: "futuros", titulo: t("prod.recordatorio.futuros") },
      { clave: "sin_fecha", titulo: t("prod.recordatorio.sin_fecha") },
      { clave: "finalizados", titulo: t("prod.recordatorio.finalizados") },
    ];
    const mostradas = visibles.slice(0, rcEstado.visibles);
    const grupos = definiciones.map((definicion) => ({
      ...definicion,
      recordatorios: mostradas.filter((recordatorio) => rcGrupo(recordatorio) === definicion.clave),
    })).filter((grupo) => grupo.recordatorios.length);
    lista.innerHTML = grupos.map((grupo) => `<section class="prod-group" aria-labelledby="rc-grupo-${grupo.clave}">
      <div class="prod-group-head">
        <h3 id="rc-grupo-${grupo.clave}">${esc(grupo.titulo)}</h3>
        <span>${grupo.recordatorios.length}</span>
      </div>
      <div class="prod-list" role="list">${grupo.recordatorios.map(rcFilaRecordatorio).join("")}</div>
    </section>`).join("") + (visibles.length > mostradas.length
      ? `<div class="prod-load-more"><button type="button" class="btn btn-outline" data-accion="ver-mas">${icon("chevronDown")}${t("prod.cargar_mas", { n: visibles.length - mostradas.length })}</button></div>`
      : "");
  };

  const cargar = async () => {
    lista.setAttribute("aria-busy", "true");
    lista.innerHTML = `${cargandoSkeleton()}${skeletonLista(5)}`;
    try {
      rcEstado.recordatorios = await api("/recordatorios");
      if ((typeof seccionActual !== "undefined" && seccionActual !== "productividad")
        || (typeof productividadEstado !== "undefined" && productividadEstado.tab !== "recordatorios")
        || !document.contains(lista)) return;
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

  const abrirEditor = (recordatorio, focoFecha) => {
    rcEstado.editandoId = recordatorio?.id || null;
    rcEstado.reprogramando = !!recordatorio && focoFecha === "fecha";
    prodFormularioLimpiar(form);
    tituloDialogo.textContent = t(recordatorio
      ? (rcEstado.reprogramando ? "org.recordatorio.reprogramar" : "org.recordatorio.editar")
      : "org.recordatorio.nuevo");
    descripcionDialogo.textContent = t(recordatorio
      ? (rcEstado.reprogramando ? "org.recordatorio.reprogramar_desc" : "org.recordatorio.editar_desc")
      : "org.recordatorio.nuevo_desc");
    campoTitulo.value = recordatorio?.titulo || "";
    campoFecha.value = recordatorio
      ? fechaLocalParaInput(recordatorio.fecha_epoch_ms)
      : fechaLocalParaInput(Date.now() + 3600000);
    document.getElementById("rc-descripcion").value = recordatorio?.descripcion || "";
    document.getElementById("rc-recurrencia").value = recordatorio?.recurrencia?.tipo || "ninguna";
    btnGuardar.innerHTML = icon(recordatorio ? "circleCheck" : "plus") + t("org.recordatorio.guardar");
    estado.textContent = "";
    error.hidden = true;
    error.textContent = "";
    prodPrepararFocoInicial(dialog, rcEstado.reprogramando ? campoFecha : campoTitulo);
    if (!prodAbrirDialogo(dialog)) return;
  };

  const textoDialog = document.getElementById("rc-texto-dialog");
  const textoForm = document.getElementById("rc-form-texto");
  const textoInput = document.getElementById("rc-texto");
  const textoError = document.getElementById("rc-texto-error-global");
  const textoEstado = document.getElementById("rc-texto-estado");
  const interpretacion = document.getElementById("rc-interpretacion");
  const interpretarBtn = document.getElementById("rc-interpretar-btn");
  const textoCancelar = document.getElementById("rc-texto-cancelar");
  const textoCerrar = document.getElementById("rc-texto-cerrar");
  const revisarTexto = prodEnlazarErrorCampo(textoInput, t("org.recordatorio.texto_requerido"), true);

  const cerrarTexto = (forzar = false) => {
    if (!textoDialog.open) return;
    if (!forzar && textoForm.getAttribute("aria-busy") === "true") return;
    prodCerrarDialogo(textoDialog);
  };

  const abrirTexto = () => {
    prodFormularioLimpiar(textoForm);
    interpretacion.hidden = true;
    interpretacion.innerHTML = "";
    textoError.hidden = true;
    textoError.textContent = "";
    textoEstado.textContent = "";
    interpretarBtn.type = "submit";
    interpretarBtn.innerHTML = icon("wand") + t("org.recordatorio.interpretar");
    interpretarBtn.onclick = null;
    prodPrepararFocoInicial(textoDialog, textoInput);
    if (!prodAbrirDialogo(textoDialog)) return;
  };

  rcEstado.abrirEditor = abrirEditor;
  rcEstado.abrirTexto = abrirTexto;
  rcEstado.cargar = cargar;

  // En Productividad el refresco lo aporta #prod-refrescar-top (que vuelve a
  // montar la pestaña); el botón de la vista antigua puede no existir, así
  // que se enlaza sólo si aparece.
  const botonRefrescar = document.getElementById("rc-refrescar");
  if (botonRefrescar) botonRefrescar.onclick = cargar;

  btnCancelar.onclick = () => cerrarEditor();
  btnCerrar.onclick = () => cerrarEditor();
  document.getElementById("rc-abrir-texto").onclick = abrirTexto;
  textoCancelar.onclick = () => cerrarTexto();
  textoCerrar.onclick = () => cerrarTexto();
  document.getElementById("rc-estado").onchange = (ev) => {
    rcEstado.estado = ev.target.value;
    render();
  };
  document.getElementById("rc-buscar").oninput = (ev) => {
    rcEstado.busqueda = ev.target.value;
    render();
  };
  document.getElementById("rc-limpiar-filtros").onclick = () => {
    rcEstado.busqueda = "";
    rcEstado.estado = "";
    document.getElementById("rc-buscar").value = "";
    document.getElementById("rc-estado").value = "";
    render();
    document.getElementById("rc-buscar").focus({ preventScroll: true });
  };
  dialog.addEventListener("cancel", (ev) => {
    if (form.getAttribute("aria-busy") === "true") ev.preventDefault();
  });
  textoDialog.addEventListener("cancel", (ev) => {
    if (textoForm.getAttribute("aria-busy") === "true") ev.preventDefault();
  });
  dialog.addEventListener("close", () => {
    if (form.getAttribute("aria-busy") !== "true") {
      rcEstado.editandoId = null;
      rcEstado.reprogramando = false;
    }
  });

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    error.hidden = true;
    error.textContent = "";
    if (!revisarTitulo()) {
      campoTitulo.focus();
      return;
    }
    if (!revisarFecha()) {
      campoFecha.focus();
      return;
    }
    const epoch = new Date(campoFecha.value).getTime();
    if (!Number.isFinite(epoch)) {
      campoFecha.setCustomValidity(t("org.recordatorio.fecha_requerida"));
      campoFecha.setAttribute("aria-invalid", "true");
      campoFecha.focus();
      return;
    }
    const recurrencia = recurrenciaDesdeForm(epoch);
    const original = rcEstado.recordatorios.find((item) =>
      String(item.id) === String(rcEstado.editandoId)
    );
    const cambioDeProgramacion = !!original && (
      Number(original.fecha_epoch_ms) !== epoch ||
      String(original.recurrencia?.tipo || "ninguna") !== recurrencia.tipo
    );
    const body = {
      titulo: campoTitulo.value.trim(),
      fecha_epoch_ms: epoch,
      descripcion: document.getElementById("rc-descripcion").value.trim(),
      recurrencia,
      origen: "panel",
    };
    if (rcEstado.reprogramando || (original?.estado === "notificado" && cambioDeProgramacion)) {
      body.estado = "pendiente";
    }
    btnGuardar.disabled = true;
    btnCancelar.disabled = true;
    btnCerrar.disabled = true;
    form.setAttribute("aria-busy", "true");
    estado.textContent = t("org.recordatorio.guardando");
    try {
      if (rcEstado.editandoId) await api("/recordatorios/" + rcEstado.editandoId, { method: "PUT", body });
      else await api("/recordatorios", { method: "POST", body });
      toast(t("org.recordatorio.guardado"));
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

  textoForm.onsubmit = async (ev) => {
    ev.preventDefault();
    textoError.hidden = true;
    textoError.textContent = "";
    if (!revisarTexto()) {
      textoInput.focus();
      return;
    }
    const texto = textoInput.value.trim();
    interpretarBtn.disabled = true;
    textoCancelar.disabled = true;
    textoCerrar.disabled = true;
    textoForm.setAttribute("aria-busy", "true");
    textoEstado.textContent = t("org.recordatorio.interpretando");
    try {
      const resultado = await api("/recordatorios/desde-texto", {
        method: "POST",
        body: { texto, origen: "panel" },
      });
      interpretacion.hidden = false;
      interpretacion.innerHTML = `${icon("circleCheck")}<div>
        <strong>${esc(t("org.interpretacion"))}</strong>
        <span>${esc(resultado.interpretacion.fecha_local)} · ${esc(resultado.interpretacion.hora_local)}</span>
        <span>${esc(resultado.interpretacion.texto)}</span>
      </div>`;
      textoEstado.textContent = t("org.recordatorio.creado");
      interpretarBtn.type = "button";
      interpretarBtn.innerHTML = icon("circleCheck") + t("org.recordatorio.listo");
      interpretarBtn.onclick = () => cerrarTexto(true);
      toast(resultado.mensaje || t("org.recordatorio.guardado"));
      await cargar();
    } catch (e) {
      const mensaje = e.data?.pregunta || tError(e.message);
      textoError.textContent = mensaje;
      textoError.hidden = false;
      textoEstado.textContent = "";
      textoInput.focus();
    } finally {
      interpretarBtn.disabled = false;
      textoCancelar.disabled = false;
      textoCerrar.disabled = false;
      textoForm.setAttribute("aria-busy", "false");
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
      document.getElementById("rc-limpiar-filtros").click();
      return;
    }
    if (accion === "ver-mas") {
      rcEstado.visibles += 60;
      render();
      document.querySelector('[data-accion="ver-mas"]')?.focus({ preventScroll: true });
      return;
    }

    const id = boton.closest("[data-id]")?.getAttribute("data-id");
    const recordatorio = rcEstado.recordatorios.find((x) => String(x.id) === String(id));
    if (!recordatorio) return;

    if (accion === "editar") {
      abrirEditor(recordatorio);
      return;
    }
    if (accion === "reprogramar") {
      abrirEditor(recordatorio, "fecha");
      return;
    }
    if (accion === "menu") {
      const puedeCompletar = recordatorio.estado === "pendiente" || recordatorio.estado === "notificado";
      prodMenuAbrir(menu, boton, [
        { texto: t("org.recordatorio.editar"), icono: "pencil", accion: () => abrirEditor(recordatorio) },
        ...(puedeCompletar ? [
          { texto: t("org.recordatorio.reprogramar"), icono: "clock", accion: () => abrirEditor(recordatorio, "fecha") },
          { texto: t("org.recordatorio.completar"), icono: "circleCheck", accion: () => rcAccion(recordatorio, "completar") },
          { texto: t("org.recordatorio.cancelar"), icono: "ban", accion: () => rcAccion(recordatorio, "cancelar") },
        ] : []),
        { texto: t("org.recordatorio.borrar"), icono: "trash", peligro: true, accion: () => rcAccion(recordatorio, "borrar") },
      ]);
      return;
    }
    if (accion === "completar" || accion === "cancelar" || accion === "borrar") {
      await rcAccion(recordatorio, accion);
    }
  });

  async function rcAccion(recordatorio, accion) {
    if (accion === "borrar") {
      const ok = await confirmarAccion({
        titulo: t("confirm.titulo_peligro"),
        mensaje: t("org.recordatorio.confirmar_borrar"),
        detalle: t("confirm.irreversible"),
        confirmar: t("ui.eliminar"),
        peligro: true,
        icono: "trash",
      });
      if (!ok) return;
    }
    try {
      if (accion === "borrar") {
        await api("/recordatorios/" + recordatorio.id, { method: "DELETE" });
        toast(t("org.recordatorio.borrado"));
        if (String(rcEstado.editandoId) === String(recordatorio.id)) cerrarEditor();
      } else {
        await api("/recordatorios/" + recordatorio.id, {
          method: "PATCH",
          body: { estado: accion === "completar" ? "completado" : "cancelado" },
        });
        toast(t(accion === "completar" ? "org.recordatorio.completado" : "org.estado.cancelado"));
      }
      await cargar();
      rcEnfocarRecordatorio(recordatorio.id);
    } catch (e) {
      toast(tError(e.message), true);
    }
  }

  prodMenuConectar(menu);
  iniciarSondeoOrganizacion(cargar);
  await cargar();
}

function rcAbrirNuevo() {
  if (typeof productividadEstado !== "undefined" && productividadEstado.tab !== "recordatorios") return;
  const dialog = document.getElementById("rc-dialog");
  if (dialog && !document.contains(dialog)) return;
  if (typeof rcEstado.abrirEditor === "function") rcEstado.abrirEditor(null);
}

function rcAbrirTexto() {
  if (typeof rcEstado.abrirTexto === "function") rcEstado.abrirTexto();
}

/* Compatibilidad: si algo llama todavía a la vista antigua, se muestra la
   sección unificada con esta pestaña activa. */
async function vistaRecordatorios() {
  if (typeof productividadEstado !== "undefined") productividadEstado.tab = "recordatorios";
  if (typeof irASeccion === "function" && typeof seccionActual !== "undefined" && seccionActual !== "productividad") {
    irASeccion("productividad");
    return;
  }
  setView(t("nav.recordatorios"), t("org.recordatorio.titulo"), rcPanelHtml());
  await rcMontar();
}

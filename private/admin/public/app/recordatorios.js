// ==================================================================
// RECORDATORIOS — fechas en lenguaje natural y fechas explícitas.
// Todo se guarda en la BD compartida con la voz y «Mi día».
// ==================================================================

async function vistaRecordatorios() {
  let editandoId = null;
  let recordatorios = [];

  setView(
    t("nav.recordatorios"),
    t("org.recordatorio.titulo"),
    `
    <div class="org-view">
      <section class="dash-block org-form-block">
        <header class="dash-block-head">
          <h2>${t("org.recordatorio.desde_texto")}</h2>
          <button type="submit" form="rc-form-texto" id="rc-interpretar-btn" class="btn btn-primary">${icon("wand")}${t("org.recordatorio.interpretar")}</button>
        </header>
        <div class="dash-block-body">
          <form id="rc-form-texto" class="org-form">
            <div class="org-form-grid">
              <div class="org-field org-field-wide">
                <label for="rc-texto">${t("org.recordatorio.texto")}</label>
                <input id="rc-texto" type="text" autocomplete="off" placeholder="${esc(t("org.recordatorio.texto"))}">
              </div>
            </div>
          </form>
          <div id="rc-interpretacion" class="org-interpretacion" hidden></div>
        </div>
      </section>

      <section class="dash-block org-form-block">
        <header class="dash-block-head">
          <h2 id="rc-form-titulo">${t("org.recordatorio.nuevo")}</h2>
          <button type="button" class="btn btn-ghost btn-xs" id="rc-cancelar" hidden>${t("org.cancelar_edicion")}</button>
        </header>
        <div class="dash-block-body">
          <form id="rc-form" class="org-form">
            <div class="org-form-grid">
              <div class="org-field org-field-wide">
                <label for="rc-titulo">${t("org.recordatorio.titulo")}</label>
                <input id="rc-titulo" type="text" maxlength="200" required autocomplete="off">
              </div>
              <div class="org-field">
                <label for="rc-fecha">${t("org.recordatorio.fecha")}</label>
                <input id="rc-fecha" type="datetime-local" required>
              </div>
              <div class="org-field">
                <label for="rc-recurrencia">${t("org.recordatorio.recurrencia")}</label>
                <select id="rc-recurrencia">
                  <option value="ninguna">${t("org.recordatorio.recurrencia.ninguna")}</option>
                  <option value="diaria">${t("org.recordatorio.recurrencia.diaria")}</option>
                  <option value="semanal">${t("org.recordatorio.recurrencia.semanal")}</option>
                  <option value="mensual">${t("org.recordatorio.recurrencia.mensual")}</option>
                </select>
              </div>
              <div class="org-field org-field-wide">
                <label for="rc-descripcion">${t("org.recordatorio.descripcion")}</label>
                <textarea id="rc-descripcion" rows="2"></textarea>
              </div>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" id="rc-guardar">${icon("plus")}${t("org.recordatorio.guardar")}</button>
            </div>
          </form>
        </div>
      </section>

      <section class="dash-block">
        <header class="dash-block-head">
          <h2>${t("nav.recordatorios")}</h2>
          <label class="org-check-inline">
            <span class="sr-only">${t("org.estado.todos")}</span>
            <select id="rc-estado">
              <option value="">${t("org.estado.todos")}</option>
              <option value="pendiente">${t("org.estado.pendiente")}</option>
              <option value="notificado">${t("org.estado.notificado")}</option>
              <option value="completado">${t("org.estado.completado")}</option>
              <option value="cancelado">${t("org.estado.cancelado")}</option>
            </select>
          </label>
        </header>
        <div id="rc-lista" aria-busy="true">${cargandoSkeleton()}${skeletonLista(5)}</div>
      </section>
    </div>
    `,
    `<button type="button" class="btn btn-ghost" id="rc-refrescar">${icon("refresh")}${t("inicio.btn_actualizar")}</button>
     <button type="button" class="btn btn-outline" id="rc-ir-mi-dia">${icon("sun")}${t("nav.mi_dia")}</button>`
  );

  const lista = document.getElementById("rc-lista");
  const form = document.getElementById("rc-form");
  const tituloForm = document.getElementById("rc-form-titulo");
  const btnCancelar = document.getElementById("rc-cancelar");
  document.getElementById("rc-ir-mi-dia")?.addEventListener("click", () => irASeccion("mi-dia"));

  function fechaLocalParaInput(epoch) {
    const d = new Date(epoch);
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function recurrenciaDesdeForm(epoch) {
    const tipo = document.getElementById("rc-recurrencia").value;
    if (tipo === "ninguna") return { tipo: "ninguna", dias: [], hora_local: null };
    const d = new Date(epoch);
    const pad = n => String(n).padStart(2, "0");
    const hora_local = pad(d.getHours()) + ":" + pad(d.getMinutes());
    return {
      tipo,
      dias: tipo === "semanal" ? [d.getDay()] : [0, 1, 2, 3, 4, 5, 6],
      hora_local,
    };
  }

  const cargar = async () => {
    lista.setAttribute("aria-busy", "true");
    lista.innerHTML = `${cargandoSkeleton()}${skeletonLista(5)}`;
    try {
      const estado = document.getElementById("rc-estado").value;
      recordatorios = await api("/recordatorios" + (estado ? "?estado=" + encodeURIComponent(estado) : ""));
      if (typeof seccionActual !== "undefined" && seccionActual !== "recordatorios") return;
      lista.setAttribute("aria-busy", "false");
      lista.innerHTML = recordatorios.length ? `<div class="org-list">${recordatorios.map(r => `
        <article class="org-item ${r.estado === "cancelado" || r.estado === "completado" ? "is-muted" : ""}" data-id="${r.id}">
          <div class="org-item-main">
            <div class="org-item-title">${esc(r.titulo)}</div>
            <div class="org-item-meta">${icon("clock")}<span>${esc(orgCuando(r))}</span></div>
            ${r.descripcion ? `<p class="org-item-desc">${esc(r.descripcion)}</p>` : ""}
          </div>
          <span class="pill ${r.estado === "pendiente" ? "pill-sage" : "pill-neutral"}">${esc(orgEtiquetaEstado(r.estado))}</span>
          <div class="org-item-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-accion="editar">${t("org.nota.editar")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-accion="completar">${t("org.recordatorio.completar")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-accion="cancelar">${t("org.recordatorio.cancelar")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-accion="borrar">${t("org.recordatorio.borrar")}</button>
          </div>
        </article>
      `).join("")}</div>` : emptyState(t("org.vacio.recordatorios"));
    } catch (e) {
      lista.setAttribute("aria-busy", "false");
      lista.innerHTML = `<div class="org-error" role="alert">${icon("triangleAlert")}<span>${esc(t("org.error"))}</span></div>`;
    }
  };

  const limpiarForm = () => {
    editandoId = null;
    form.reset();
    tituloForm.textContent = t("org.recordatorio.nuevo");
    btnCancelar.hidden = true;
    document.getElementById("rc-guardar").innerHTML = icon("plus") + t("org.recordatorio.guardar");
  };

  btnCancelar.onclick = limpiarForm;
  document.getElementById("rc-refrescar").onclick = cargar;
  document.getElementById("rc-estado").onchange = cargar;
  document.getElementById("rc-fecha").value = fechaLocalParaInput(Date.now() + 3600000);

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const titulo = document.getElementById("rc-titulo").value.trim();
    const epoch = new Date(document.getElementById("rc-fecha").value).getTime();
    if (!titulo || !Number.isFinite(epoch)) return;
    const body = {
      titulo,
      fecha_epoch_ms: epoch,
      descripcion: document.getElementById("rc-descripcion").value.trim(),
      recurrencia: recurrenciaDesdeForm(epoch),
      origen: "panel",
    };
    const btn = document.getElementById("rc-guardar");
    btn.disabled = true;
    try {
      if (editandoId) await api("/recordatorios/" + editandoId, { method: "PUT", body });
      else await api("/recordatorios", { method: "POST", body });
      toast(t("org.recordatorio.guardado"));
      limpiarForm();
      await cargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  };

  document.getElementById("rc-form-texto").onsubmit = async (ev) => {
    ev.preventDefault();
    const input = document.getElementById("rc-texto");
    const texto = input.value.trim();
    if (!texto) return;
    const btn = document.getElementById("rc-interpretar-btn");
    btn.disabled = true;
    try {
      const r = await api("/recordatorios/desde-texto", { method: "POST", body: { texto, origen: "panel" } });
      input.value = "";
      const caja = document.getElementById("rc-interpretacion");
      caja.hidden = false;
      caja.innerHTML = `${icon("circleCheck")}<div><strong>${esc(t("org.interpretacion"))}</strong>
        <span>${esc(r.interpretacion.fecha_local)} ${esc(r.interpretacion.hora_local)}</span>
        <span>${esc(r.interpretacion.texto)}</span></div>`;
      toast(r.mensaje || t("org.recordatorio.guardado"));
      await cargar();
    } catch (e) {
      const mensaje = e.data && e.data.pregunta ? e.data.pregunta : tError(e.message);
      toast(mensaje, true);
    }
    btn.disabled = false;
  };

  lista.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("[data-accion]");
    if (!btn) return;
    const id = btn.closest("[data-id]")?.getAttribute("data-id");
    const r = recordatorios.find(x => String(x.id) === String(id));
    if (!r) return;
    const accion = btn.getAttribute("data-accion");

    if (accion === "editar") {
      editandoId = id;
      document.getElementById("rc-titulo").value = r.titulo || "";
      document.getElementById("rc-fecha").value = fechaLocalParaInput(r.fecha_epoch_ms);
      document.getElementById("rc-descripcion").value = r.descripcion || "";
      document.getElementById("rc-recurrencia").value = (r.recurrencia && r.recurrencia.tipo) || "ninguna";
      tituloForm.textContent = t("org.nota.editar");
      btnCancelar.hidden = false;
      document.getElementById("rc-guardar").innerHTML = icon("circleCheck") + t("org.recordatorio.guardar");
      document.getElementById("rc-titulo").focus();
      return;
    }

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
    btn.disabled = true;
    try {
      if (accion === "borrar") {
        await api("/recordatorios/" + id, { method: "DELETE" });
        toast(t("org.recordatorio.borrado"));
        if (String(editandoId) === String(id)) limpiarForm();
      } else {
        await api("/recordatorios/" + id, {
          method: "PATCH",
          body: { estado: accion === "completar" ? "completado" : "cancelado" },
        });
        toast(t(accion === "completar" ? "org.recordatorio.completado" : "org.estado.cancelado"));
      }
      await cargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  });

  iniciarSondeoOrganizacion(cargar);
  await cargar();
}

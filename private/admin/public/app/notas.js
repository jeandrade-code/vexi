// ==================================================================
// NOTAS — misma BD que la voz y «Mi día».
// La confirmación de guardado se hace con toast(), igual que el resto
// del panel; los cambios por voz aparecen al recargar la lista.
// ==================================================================

async function vistaNotas() {
  let editandoId = null;
  let notas = [];

  setView(
    t("nav.notas"),
    t("org.nota.contenido"),
    `
    <div class="org-view">
      <section class="dash-block org-form-block">
        <header class="dash-block-head">
          <h2 id="nt-form-titulo">${t("org.nota.nueva")}</h2>
          <button type="button" class="btn btn-ghost btn-xs" id="nt-cancelar" hidden>${t("org.cancelar_edicion")}</button>
        </header>
        <div class="dash-block-body">
          <form id="nt-form" class="org-form">
            <div class="org-form-grid">
              <div class="org-field org-field-wide">
                <label for="nt-contenido">${t("org.nota.contenido")}</label>
                <textarea id="nt-contenido" rows="4" required></textarea>
              </div>
              <div class="org-field">
                <label for="nt-titulo">${t("org.nota.titulo")}</label>
                <input id="nt-titulo" type="text" maxlength="200" autocomplete="off">
              </div>
              <div class="org-field">
                <label for="nt-categoria">${t("org.nota.categoria")}</label>
                <input id="nt-categoria" type="text" autocomplete="off">
              </div>
              <div class="org-field org-field-wide">
                <label for="nt-etiquetas">${t("org.nota.etiquetas")}</label>
                <input id="nt-etiquetas" type="text" autocomplete="off">
              </div>
              <div class="org-field org-field-check">
                <label><input id="nt-fijada" type="checkbox"> ${t("org.nota.fijada")}</label>
              </div>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" id="nt-guardar">${icon("plus")}${t("org.nota.guardar")}</button>
              <button type="button" class="btn btn-ghost" id="nt-refrescar">${icon("refresh")}${t("inicio.btn_actualizar")}</button>
            </div>
          </form>
        </div>
      </section>

      <section class="dash-block">
        <header class="dash-block-head">
          <h2>${t("nav.notas")}</h2>
          <label class="org-check-inline"><input id="nt-archivadas" type="checkbox"> ${t("org.archivadas")}</label>
        </header>
        <div id="nt-lista" aria-busy="true">${cargandoSkeleton()}${skeletonTarjetas(4)}</div>
      </section>
    </div>
    `
  );

  const lista = document.getElementById("nt-lista");
  const form = document.getElementById("nt-form");
  const tituloForm = document.getElementById("nt-form-titulo");
  const btnCancelar = document.getElementById("nt-cancelar");

  const cargar = async () => {
    lista.setAttribute("aria-busy", "true");
    lista.innerHTML = `${cargandoSkeleton()}${skeletonTarjetas(4)}`;
    try {
      const archivadas = document.getElementById("nt-archivadas").checked;
      notas = await api("/notas" + (archivadas ? "?archivadas=1" : ""));
      if (typeof seccionActual !== "undefined" && seccionActual !== "notas") return;
      lista.setAttribute("aria-busy", "false");
      lista.innerHTML = notas.length ? `<div class="org-grid">${notas.map(n => `
        <article class="org-note ${n.fijada ? "is-pinned" : ""} ${n.archivada ? "is-muted" : ""}" data-id="${n.id}">
          <div class="org-note-head">
            <h3>${esc(n.titulo || (n.contenido.split(/\r?\n/)[0] || "").slice(0, 60))}</h3>
            ${n.fijada ? `<span class="pill pill-sage">★ <span class="visually-hidden">${esc(t("org.nota.fijada"))}</span></span>` : ""}
          </div>
          <p class="org-note-body">${esc(n.contenido)}</p>
          ${n.categoria ? `<div class="org-note-cat">${esc(n.categoria)}</div>` : ""}
          ${n.etiquetas && n.etiquetas.length ? `<div class="org-tags">${n.etiquetas.map(x => `<span class="org-tag">${esc(x)}</span>`).join("")}</div>` : ""}
          <div class="org-note-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-accion="editar">${t("org.nota.editar")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-accion="fijar" aria-label="${esc(t("org.nota.fijar"))}">${icon("pin")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-accion="archivar">${t("org.nota.archivar")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-accion="borrar">${t("org.nota.borrar")}</button>
          </div>
        </article>
      `).join("")}</div>` : emptyState(t("org.vacio.notas"));
    } catch (e) {
      lista.setAttribute("aria-busy", "false");
      lista.innerHTML = `<div class="org-error" role="alert">${icon("triangleAlert")}<span>${esc(t("org.error"))}</span></div>`;
    }
  };

  const limpiarForm = () => {
    editandoId = null;
    form.reset();
    tituloForm.textContent = t("org.nota.nueva");
    btnCancelar.hidden = true;
    document.getElementById("nt-guardar").innerHTML = icon("plus") + t("org.nota.guardar");
  };

  btnCancelar.onclick = limpiarForm;
  document.getElementById("nt-refrescar").onclick = cargar;
  document.getElementById("nt-archivadas").onchange = cargar;

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const contenido = document.getElementById("nt-contenido").value.trim();
    if (!contenido) return;
    const body = {
      contenido,
      titulo: document.getElementById("nt-titulo").value.trim(),
      categoria: document.getElementById("nt-categoria").value.trim(),
      etiquetas: document.getElementById("nt-etiquetas").value.split(",").map(x => x.trim()).filter(Boolean),
      fijada: document.getElementById("nt-fijada").checked,
    };
    const btn = document.getElementById("nt-guardar");
    btn.disabled = true;
    try {
      if (editandoId) {
        await api("/notas/" + editandoId, { method: "PUT", body });
        toast(t("org.nota.actualizada"));
      } else {
        await api("/notas", { method: "POST", body });
        toast(t("org.nota.guardada"));
      }
      limpiarForm();
      await cargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  };

  lista.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("[data-accion]");
    if (!btn) return;
    const id = btn.closest("[data-id]")?.getAttribute("data-id");
    const nota = notas.find(n => String(n.id) === String(id));
    if (!nota) return;
    const accion = btn.getAttribute("data-accion");

    if (accion === "editar") {
      editandoId = id;
      document.getElementById("nt-contenido").value = nota.contenido || "";
      document.getElementById("nt-titulo").value = nota.titulo || "";
      document.getElementById("nt-categoria").value = nota.categoria || "";
      document.getElementById("nt-etiquetas").value = (nota.etiquetas || []).join(", ");
      document.getElementById("nt-fijada").checked = !!nota.fijada;
      tituloForm.textContent = t("org.nota.editar");
      btnCancelar.hidden = false;
      document.getElementById("nt-guardar").innerHTML = icon("circleCheck") + t("org.nota.guardar");
      document.getElementById("nt-contenido").focus();
      return;
    }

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
    btn.disabled = true;
    try {
      if (accion === "borrar") {
        await api("/notas/" + id, { method: "DELETE" });
        toast(t("org.nota.borrada"));
        if (String(editandoId) === String(id)) limpiarForm();
      } else if (accion === "fijar") {
        await api("/notas/" + id, { method: "PATCH", body: { fijada: !nota.fijada } });
      } else if (accion === "archivar") {
        await api("/notas/" + id, { method: "PATCH", body: { archivada: !nota.archivada } });
      }
      await cargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  });

  iniciarSondeoOrganizacion(cargar);
  await cargar();
}

// ==================================================================
// INTELIGENCIA / MEMORIA — memoria persistente, contactos, historial
// y buscador global. Todos leen la misma BD que la voz.
// ==================================================================

/** Sincroniza aria-invalid con :user-invalid y anuncia el error una sola vez. */
function inicializarErroresInteligencia(root) {
  if (!root || root.dataset.intErrores === "1") return;
  root.dataset.intErrores = "1";

  const announcer = document.createElement("div");
  announcer.setAttribute("aria-live", "polite");
  announcer.classList.add("visually-hidden");
  root.append(announcer);
  let timer;
  let ultimo;

  const spoken = (node) => {
    const copia = node.cloneNode(true);
    copia.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    return copia.textContent.replace(/\s+/g, " ").trim();
  };
  const enlazar = (el, shown) => {
    const id = el.dataset.error;
    if (!id) return;
    const ids = (el.getAttribute("aria-describedby") || "").split(/\s+/)
      .filter((x) => x && x !== id);
    if (shown) ids.push(id);
    if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
    else el.removeAttribute("aria-describedby");
  };
  const sincronizar = (el, anunciar) => {
    if (!el.matches || !el.matches("input, select, textarea")) return;
    const invalido = el.matches(":user-invalid") || el.getAttribute("aria-invalid") === "true";
    if (invalido) {
      if (anunciar && el.dataset.error) {
        const error = root.querySelector("#" + el.dataset.error);
        if (error) {
          const etiqueta = el.labels && el.labels[0] ? spoken(el.labels[0]) + ": " : "";
          clearTimeout(timer);
          announcer.textContent = "";
          ultimo = el;
          timer = setTimeout(() => { announcer.textContent = etiqueta + spoken(error); }, 500);
        }
      }
      el.setAttribute("aria-invalid", "true");
      enlazar(el, true);
    } else {
      el.setAttribute("aria-invalid", "false");
      enlazar(el, false);
      if (ultimo === el) { clearTimeout(timer); announcer.textContent = ""; }
    }
  };

  root.querySelectorAll("input, select, textarea").forEach((el) => {
    if (!el.hasAttribute("aria-invalid")) el.setAttribute("aria-invalid", "false");
  });
  root.addEventListener("blur", (e) => sincronizar(e.target, true), true);
  root.addEventListener("input", (e) => sincronizar(e.target));
  root.addEventListener("change", (e) => sincronizar(e.target, true), true);
  root.addEventListener("invalid", (e) => sincronizar(e.target), true);
}

/** Enter confirma la búsqueda, pero nunca durante composición IME. */
function enterSeguroIME(input, form) {
  input.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter") return;
    if (ev.isComposing || ev.keyCode === 229) return;
    ev.preventDefault();
    form.requestSubmit();
  });
}

function fechaInteligencia(ms) {
  if (!ms) return "—";
  try {
    const locale = typeof currentLang !== "undefined" && currentLang === "en" ? "en-US" : "es-ES";
    return new Date(Number(ms)).toLocaleString(locale);
  } catch { return String(ms); }
}

function etiquetaInteligencia(grupo, valor) {
  const texto = String(valor || "");
  const normalizado = texto.replace(/[^A-Za-z0-9_-]/g, "_");
  const candidatas = [`${grupo}.${normalizado}`];
  if (grupo === "int.tipo") {
    candidatas.push(`nav.${normalizado}`);
    candidatas.push(`int.tipo.${normalizado.replace(/^historial_/, "")}`);
  }
  if (grupo === "int.tipo" && normalizado.startsWith("historial_")) {
    candidatas.push(`int.historial.${normalizado.slice("historial_".length)}`);
  }
  for (const clave of candidatas) {
    const traduccion = t(clave);
    if (traduccion !== clave) return traduccion;
  }
  return texto;
}

/** Permite usar una clave pendiente de traducción sin mostrar el identificador. */
function etiquetaInteligenciaNueva(clave, espanol, ingles) {
  const traduccion = t(clave);
  if (traduccion !== clave) return traduccion;
  return typeof currentLang !== "undefined" && currentLang === "en" ? ingles : espanol;
}

function errorVistaInteligencia(id) {
  return `<div class="org-error" role="alert" id="${id}">${icon("triangleAlert")}<span>${esc(t("int.error"))}</span></div>`;
}

// -------------------------------------------------------------------
// MEMORIA
// -------------------------------------------------------------------
async function vistaMemoria() {
  let recuerdos = [];
  let editandoId = null;

  setView(
    t("nav.memoria"),
    t("int.memoria.subtitulo"),
    `
    <div class="org-view int-view">
      <section class="org-hero" aria-labelledby="int-mem-title">
        <div>
          <div class="org-hero-eyebrow">${t("nav.grupo.inteligencia")}</div>
          <h2 id="int-mem-title">${t("nav.memoria")}</h2>
        </div>
      </section>

      <section class="dash-block org-form-block">
        <header class="dash-block-head">
          <h3 id="int-mem-form-title">${t("int.memoria.nueva")}</h3>
          <button type="button" class="btn btn-ghost btn-xs" id="int-mem-cancelar" hidden>${t("org.cancelar_edicion")}</button>
        </header>
        <div class="dash-block-body">
          <form id="int-mem-form" class="org-form" novalidate>
            <div class="org-form-grid">
              <div class="org-field">
                <label for="int-mem-clave">${t("int.memoria.clave")}</label>
                <input id="int-mem-clave" type="text" maxlength="200" required autocomplete="off" data-error="int-mem-clave-error">
                <span class="int-error-msg" id="int-mem-clave-error">${t("int.memoria.error.clave")}</span>
              </div>
              <div class="org-field">
                <label for="int-mem-categoria">${t("int.memoria.categoria")}</label>
                <select id="int-mem-categoria">
                  <option value="general">${t("int.categoria.general")}</option>
                  <option value="persona">${t("int.categoria.persona")}</option>
                  <option value="preferencia">${t("int.categoria.preferencia")}</option>
                  <option value="trabajo">${t("int.categoria.trabajo")}</option>
                  <option value="casa">${t("int.categoria.casa")}</option>
                  <option value="salud">${t("int.categoria.salud")}</option>
                </select>
              </div>
              <div class="org-field org-field-wide">
                <label for="int-mem-valor">${t("int.memoria.valor")}</label>
                <textarea id="int-mem-valor" rows="3" required data-error="int-mem-valor-error"></textarea>
                <span class="int-error-msg" id="int-mem-valor-error">${t("int.memoria.error.valor")}</span>
              </div>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" id="int-mem-guardar">${icon("plus")}${t("int.memoria.guardar")}</button>
              <button type="button" class="btn btn-ghost" id="int-mem-refrescar">${icon("refresh")}${t("inicio.btn_actualizar")}</button>
            </div>
          </form>
        </div>
      </section>

      <section class="dash-block">
        <header class="dash-block-head">
          <h3>${t("int.memoria.lista")}</h3>
          <label class="org-check-inline"><input id="int-mem-inactivos" type="checkbox"> ${t("int.memoria.inactivos")}</label>
        </header>
        <div id="int-mem-lista" aria-busy="true">${cargandoSkeleton()}${skeletonTarjetas(4)}</div>
      </section>
    </div>
    `
  );

  const form = document.getElementById("int-mem-form");
  const lista = document.getElementById("int-mem-lista");
  const titulo = document.getElementById("int-mem-form-title");
  const cancelar = document.getElementById("int-mem-cancelar");
  inicializarErroresInteligencia(form);

  const cargar = async () => {
    lista.setAttribute("aria-busy", "true");
    lista.innerHTML = `${cargandoSkeleton()}${skeletonTarjetas(4)}`;
    try {
      const inactivos = document.getElementById("int-mem-inactivos").checked;
      recuerdos = await api("/memoria" + (inactivos ? "?incluirInactivos=1" : ""));
      if (typeof seccionActual !== "undefined" && seccionActual !== "memoria") return;
      lista.setAttribute("aria-busy", "false");
      lista.innerHTML = recuerdos.length ? `<div class="org-grid">${recuerdos.map((r) => `
        <article class="org-note ${r.activo ? "" : "is-muted"}" data-id="${r.id}">
          <div class="org-note-head"><h4>${esc(r.clave)}</h4><span class="pill pill-sage">${esc(etiquetaInteligencia("int.categoria", r.categoria) || t("int.categoria.general"))}</span></div>
          <p class="org-note-body">${esc(r.valor)}</p>
          <div class="org-note-cat">${t("int.memoria.usos")}: ${r.usos} · ${esc(etiquetaInteligencia("int.origen", r.origen))} · ${fechaInteligencia(r.actualizado_en)}</div>
          <div class="org-note-actions">
            <button type="button" class="btn btn-ghost btn-xs" data-accion="editar">${t("org.nota.editar")}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-accion="olvidar">${t("int.memoria.olvidar")}</button>
          </div>
        </article>
      `).join("")}</div>` : emptyState(t("int.memoria.vacio"));
    } catch {
      lista.setAttribute("aria-busy", "false");
      lista.innerHTML = errorVistaInteligencia("int-mem-error");
    }
  };

  const limpiar = () => {
    editandoId = null;
    form.reset();
    titulo.textContent = t("int.memoria.nueva");
    cancelar.hidden = true;
    form.querySelectorAll("input, textarea").forEach((el) => el.setAttribute("aria-invalid", "false"));
    document.getElementById("int-mem-guardar").innerHTML = icon("plus") + t("int.memoria.guardar");
  };

  cancelar.onclick = limpiar;
  document.getElementById("int-mem-refrescar").onclick = cargar;
  document.getElementById("int-mem-inactivos").onchange = cargar;

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const clave = document.getElementById("int-mem-clave").value.trim();
    const valor = document.getElementById("int-mem-valor").value.trim();
    if (!clave || !valor) {
      if (!clave) document.getElementById("int-mem-clave").setAttribute("aria-invalid", "true");
      if (!valor) document.getElementById("int-mem-valor").setAttribute("aria-invalid", "true");
      const primero = form.querySelector('[aria-invalid="true"]');
      if (primero) primero.focus();
      return;
    }
    const body = { clave, valor, categoria: document.getElementById("int-mem-categoria").value };
    const btn = document.getElementById("int-mem-guardar");
    btn.disabled = true;
    try {
      if (editandoId) {
        await api("/memoria/" + editandoId, { method: "PUT", body });
        toast(t("int.memoria.actualizada"));
      } else {
        await api("/memoria", { method: "POST", body });
        toast(t("int.memoria.guardada"));
      }
      limpiar();
      await cargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  };

  lista.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("[data-accion]");
    if (!btn) return;
    const id = btn.closest("[data-id]")?.getAttribute("data-id");
    const recuerdo = recuerdos.find((r) => String(r.id) === String(id));
    if (!recuerdo) return;
    const accion = btn.getAttribute("data-accion");
    if (accion === "editar") {
      editandoId = id;
      document.getElementById("int-mem-clave").value = recuerdo.clave;
      document.getElementById("int-mem-valor").value = recuerdo.valor;
      document.getElementById("int-mem-categoria").value = recuerdo.categoria;
      titulo.textContent = t("int.memoria.editar");
      cancelar.hidden = false;
      document.getElementById("int-mem-clave").focus();
      return;
    }
    if (accion === "olvidar") {
      const ok = await confirmarAccion({
        titulo: t("int.memoria.olvidar"),
        mensaje: t("int.memoria.confirmar_olvidar"),
        confirmar: t("int.memoria.olvidar"),
        peligro: false,
        icono: "info",
      });
      if (!ok) return;
    }
    btn.disabled = true;
    try {
      await api("/memoria/" + id, { method: "DELETE" });
      toast(t("int.memoria.olvidada"));
      if (String(editandoId) === String(id)) limpiar();
      await cargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  });

  await cargar();
}

// -------------------------------------------------------------------
// CONTACTOS
// -------------------------------------------------------------------
async function vistaContactos() {
  let contactos = [];
  let editandoId = null;

  setView(
    t("nav.contactos"),
    t("int.contactos.subtitulo"),
    `
    <div class="org-view int-view">
      <section class="org-hero" aria-labelledby="int-con-title">
        <div>
          <div class="org-hero-eyebrow">${t("nav.grupo.inteligencia")}</div>
          <h2 id="int-con-title">${t("nav.contactos")}</h2>
        </div>
      </section>

      <section class="dash-block org-form-block">
        <header class="dash-block-head">
          <h3 id="int-con-form-title">${t("int.contactos.nuevo")}</h3>
          <button type="button" class="btn btn-ghost btn-xs" id="int-con-cancelar" hidden>${t("org.cancelar_edicion")}</button>
        </header>
        <div class="dash-block-body">
          <form id="int-con-form" class="org-form" novalidate>
            <div class="org-form-grid">
              <div class="org-field">
                <label for="int-con-nombre">${t("int.contactos.nombre")}</label>
                <input id="int-con-nombre" type="text" maxlength="120" required autocomplete="off" data-error="int-con-nombre-error">
                <span class="int-error-msg" id="int-con-nombre-error">${t("int.contactos.error.nombre")}</span>
              </div>
              <div class="org-field">
                <label for="int-con-telefono">${t("int.contactos.telefono")}</label>
                <input id="int-con-telefono" type="tel" maxlength="60" autocomplete="off">
              </div>
              <div class="org-field">
                <label for="int-con-email">${t("int.contactos.email")}</label>
                <input id="int-con-email" type="email" maxlength="160" autocomplete="off" data-error="int-con-email-error">
                <span class="int-error-msg" id="int-con-email-error">${t("int.contactos.error.email")}</span>
              </div>
              <div class="org-field">
                <label for="int-con-relacion">${t("int.contactos.relacion")}</label>
                <input id="int-con-relacion" type="text" maxlength="120" autocomplete="off">
              </div>
              <div class="org-field org-field-wide">
                <label for="int-con-alias">${t("int.contactos.alias")}</label>
                <input id="int-con-alias" type="text" autocomplete="off" placeholder="${esc(t("int.contactos.alias.placeholder"))}">
              </div>
              <div class="org-field org-field-wide">
                <label for="int-con-notas">${t("int.contactos.notas")}</label>
                <textarea id="int-con-notas" rows="2"></textarea>
              </div>
              <div class="org-field org-field-check">
                <label><input id="int-con-favorito" type="checkbox"> ${t("int.contactos.favorito")}</label>
              </div>
            </div>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" id="int-con-guardar">${icon("plus")}${t("int.contactos.guardar")}</button>
              <button type="button" class="btn btn-ghost" id="int-con-refrescar">${icon("refresh")}${t("inicio.btn_actualizar")}</button>
            </div>
          </form>
        </div>
      </section>

      <section class="dash-block">
        <header class="dash-block-head">
          <h3 id="int-con-tabla-titulo">${t("int.contactos.lista")}</h3>
          <label class="org-check-inline"><input id="int-con-favoritos" type="checkbox"> ${t("int.contactos.solo_favoritos")}</label>
        </header>
        <div id="int-con-tabla"></div>
      </section>
    </div>
    `
  );

  const form = document.getElementById("int-con-form");
  const contenedor = document.getElementById("int-con-tabla");
  const titulo = document.getElementById("int-con-form-title");
  const cancelar = document.getElementById("int-con-cancelar");
  inicializarErroresInteligencia(form);

  const renderTabla = () => {
    contenedor.innerHTML = `
      <div class="int-table-wrapper" tabindex="0" role="region" aria-labelledby="int-con-tabla-titulo">
        <table class="int-table">
          <caption class="visually-hidden">${esc(t("int.contactos.lista"))}</caption>
          <thead>
            <tr>
              <th scope="col">${t("int.contactos.nombre")}</th>
              <th scope="col">${t("int.contactos.telefono")}</th>
              <th scope="col">${t("int.contactos.email")}</th>
              <th scope="col">${t("int.contactos.relacion")}</th>
              <th scope="col">${t("int.acciones")}</th>
            </tr>
          </thead>
          <tbody>
            ${contactos.map((c) => `
              <tr data-id="${c.id}">
                <th scope="row">${esc(c.nombre)}${c.favorito ? ` <span class="pill pill-sage"><span aria-hidden="true">★</span><span class="visually-hidden">${esc(t("int.contactos.favorito"))}</span></span>` : ""}</th>
                <td data-label="${esc(t("int.contactos.telefono"))}">${esc(c.telefono || "—")}</td>
                <td data-label="${esc(t("int.contactos.email"))}">${esc(c.email || "—")}</td>
                <td data-label="${esc(t("int.contactos.relacion"))}">${esc(c.relacion || "—")}</td>
                <td data-label="${esc(t("int.acciones"))}">
                  <button type="button" class="btn btn-ghost btn-xs" data-accion="editar">${t("org.nota.editar")}</button>
                  <button type="button" class="btn btn-ghost btn-xs" data-accion="borrar">${t("org.nota.borrar")}</button>
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  };

  const cargar = async () => {
    try {
      const fav = document.getElementById("int-con-favoritos").checked;
      contactos = await api("/contactos" + (fav ? "?favoritos=1" : ""));
      if (typeof seccionActual !== "undefined" && seccionActual !== "contactos") return;
      contenedor.innerHTML = contactos.length ? "" : emptyState(t("int.contactos.vacio"));
      if (contactos.length) renderTabla();
    } catch {
      contenedor.innerHTML = errorVistaInteligencia("int-con-error");
    }
  };

  const limpiar = () => {
    editandoId = null;
    form.reset();
    titulo.textContent = t("int.contactos.nuevo");
    cancelar.hidden = true;
    form.querySelectorAll("input, textarea").forEach((el) => el.setAttribute("aria-invalid", "false"));
    document.getElementById("int-con-guardar").innerHTML = icon("plus") + t("int.contactos.guardar");
  };

  cancelar.onclick = limpiar;
  document.getElementById("int-con-refrescar").onclick = cargar;
  document.getElementById("int-con-favoritos").onchange = cargar;

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const nombre = document.getElementById("int-con-nombre").value.trim();
    const email = document.getElementById("int-con-email").value.trim();
    if (!nombre || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      if (!nombre) document.getElementById("int-con-nombre").setAttribute("aria-invalid", "true");
      if (email) document.getElementById("int-con-email").setAttribute("aria-invalid", "true");
      const primero = form.querySelector('[aria-invalid="true"]');
      if (primero) primero.focus();
      return;
    }
    const body = {
      nombre,
      telefono: document.getElementById("int-con-telefono").value.trim(),
      email,
      relacion: document.getElementById("int-con-relacion").value.trim(),
      alias: document.getElementById("int-con-alias").value.split(",").map((x) => x.trim()).filter(Boolean),
      notas: document.getElementById("int-con-notas").value.trim(),
      favorito: document.getElementById("int-con-favorito").checked,
    };
    const btn = document.getElementById("int-con-guardar");
    btn.disabled = true;
    try {
      if (editandoId) {
        await api("/contactos/" + editandoId, { method: "PUT", body });
        toast(t("int.contactos.actualizado"));
      } else {
        await api("/contactos", { method: "POST", body });
        toast(t("int.contactos.guardado"));
      }
      limpiar();
      await cargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  };

  contenedor.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("[data-accion]");
    if (!btn) return;
    const id = btn.closest("[data-id]")?.getAttribute("data-id");
    const contacto = contactos.find((c) => String(c.id) === String(id));
    if (!contacto) return;
    const accion = btn.getAttribute("data-accion");
    if (accion === "editar") {
      editandoId = id;
      document.getElementById("int-con-nombre").value = contacto.nombre;
      document.getElementById("int-con-telefono").value = contacto.telefono || "";
      document.getElementById("int-con-email").value = contacto.email || "";
      document.getElementById("int-con-relacion").value = contacto.relacion || "";
      document.getElementById("int-con-alias").value = (contacto.alias || []).join(", ");
      document.getElementById("int-con-notas").value = contacto.notas || "";
      document.getElementById("int-con-favorito").checked = !!contacto.favorito;
      titulo.textContent = t("int.contactos.editar");
      cancelar.hidden = false;
      document.getElementById("int-con-nombre").focus();
      return;
    }
    if (accion === "borrar") {
      const ok = await confirmarAccion({
        titulo: t("confirm.titulo_peligro"),
        mensaje: t("int.contactos.confirmar_borrar"),
        detalle: t("confirm.irreversible"),
        confirmar: t("ui.eliminar"),
        peligro: true,
        icono: "trash",
      });
      if (!ok) return;
    }
    btn.disabled = true;
    try {
      await api("/contactos/" + id, { method: "DELETE" });
      toast(t("int.contactos.borrado"));
      if (String(editandoId) === String(id)) limpiar();
      await cargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  });

  await cargar();
}

// -------------------------------------------------------------------
// HISTORIAL
// -------------------------------------------------------------------
let intHisDialogo = null;

// La tabla recorta a 240 caracteres; el detalle muestra el turno completo
// en un diálogo nativo, también accesible desde táctil y teclado.
function obtenerDialogoHistorial() {
  if (intHisDialogo?.isConnected) return intHisDialogo;
  const dialog = document.createElement("dialog");
  dialog.id = "int-his-detalle-dialog";
  dialog.className = "ui-dialog ui-dialog-wide";
  dialog.setAttribute("closedby", "any");
  dialog.setAttribute("aria-labelledby", "int-his-detalle-title");
  dialog.innerHTML = `
    <div class="ui-dialog-card">
      <div class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <h2 class="ui-dialog-title" id="int-his-detalle-title">${esc(t("int.historial.detalle_titulo"))}</h2>
        </div>
        <button type="button" class="btn-icon" data-int-his-cerrar aria-label="${esc(t("ui.cerrar"))}">${icon("close")}</button>
      </div>
      <div class="ui-dialog-body" id="int-his-detalle-body"></div>
    </div>`;
  document.body.appendChild(dialog);
  dialog.querySelector("[data-int-his-cerrar]")?.addEventListener("click", () => dialog.close());
  activarCierreExteriorDialogo(dialog);
  intHisDialogo = dialog;
  return dialog;
}

async function vistaHistorial() {
  setView(
    t("nav.historial"),
    t("int.historial.subtitulo"),
    `
    <div class="org-view int-view">
      <section class="org-hero" aria-labelledby="int-his-title">
        <div>
          <div class="org-hero-eyebrow">${t("nav.grupo.inteligencia")}</div>
          <h2 id="int-his-title">${t("nav.historial")}</h2>
          <p class="org-hero-desc">${t("int.historial.subtitulo")}</p>
        </div>
      </section>
      <section class="dash-block">
        <header class="dash-block-head">
          <h3 id="int-his-tabla-titulo">${t("int.historial.lista")}</h3>
          <div class="int-filtros">
            <label for="int-his-q" class="visually-hidden">${t("int.historial.buscar")}</label>
            <input id="int-his-q" type="search" placeholder="${esc(t("int.historial.buscar"))}" autocomplete="off" data-tooltip="${esc(t("int.historial.buscar"))}">
            <label for="int-his-canal" class="visually-hidden">${t("int.historial.canal")}</label>
            <select id="int-his-canal" data-tooltip="${esc(t("int.historial.canal"))}">
              <option value="">${t("int.historial.todos")}</option>
              <option value="voz">${t("int.historial.voz")}</option>
              <option value="texto">${t("int.historial.texto")}</option>
              <option value="panel">${t("int.historial.panel")}</option>
              <option value="sistema">${t("int.historial.sistema")}</option>
            </select>
            <label for="int-his-rol" class="visually-hidden">${t("int.historial.rol")}</label>
            <select id="int-his-rol" data-tooltip="${esc(t("int.historial.rol"))}">
              <option value="">${t("int.historial.roles")}</option>
              <option value="user">${t("int.rol.user")}</option>
              <option value="assistant">${t("int.rol.assistant")}</option>
              <option value="sistema">${t("int.rol.sistema")}</option>
            </select>
            <button type="button" class="btn btn-ghost btn-xs" id="int-his-refrescar" data-tooltip="${esc(t("inicio.btn_actualizar"))}">${icon("refresh")}${t("inicio.btn_actualizar")}</button>
          </div>
        </header>
        <div class="int-his-acciones">
          <label class="int-his-check-all">
            <input type="checkbox" id="int-his-todos">
            <span>${t("int.historial.seleccion_cargados")}</span>
          </label>
          <button type="button" class="btn btn-ghost btn-xs" id="int-his-borrar-seleccion" disabled data-tooltip="${esc(t("int.historial.borrar_seleccionados"))}">
            ${icon("trash")}${t("int.historial.borrar_seleccionados")}
          </button>
          <button type="button" class="btn btn-danger btn-xs" id="int-his-borrar-todo" data-tooltip="${esc(t("int.historial.borrar_todo"))}">
            ${icon("trash")}${t("int.historial.borrar_todo")}
          </button>
        </div>
        <div id="int-his-tabla" aria-busy="true">
          <span class="sk-sr">${esc(t("ui.cargando"))}</span>
          ${skeletonTabla(6, 8)}
        </div>
        <div id="int-his-resumen" class="int-resumen"></div>
      </section>
    </div>
    `
  );

  const contenedor = document.getElementById("int-his-tabla");
  const resumen = document.getElementById("int-his-resumen");
  const inputQ = document.getElementById("int-his-q");
  const selCanal = document.getElementById("int-his-canal");
  const selRol = document.getElementById("int-his-rol");
  const checkTodos = document.getElementById("int-his-todos");
  const btnSeleccion = document.getElementById("int-his-borrar-seleccion");
  const btnTodo = document.getElementById("int-his-borrar-todo");
  let turnos = [];
  let seleccion = new Set();
  let temporizadorBusqueda;
  // El endpoint pagina por cursor (`antes`): 200 turnos por tanda y el
  // botón "Cargar más" pide los anteriores sin recargar la tabla.
  const LIMITE_HISTORIAL = 200;
  let hayMasTurnos = false;
  const etiquetaRespuesta = etiquetaInteligenciaNueva(
    "int.historial.respuesta", "Respuesta", "Response"
  );
  const etiquetaEjecucion = etiquetaInteligenciaNueva(
    "int.historial.ejecucion", "Ejecución", "Execution"
  );

  const abrirDetalleTurno = (turno, fecha) => {
    const dialog = obtenerDialogoHistorial();
    const cuerpo = dialog.querySelector("#int-his-detalle-body");
    if (!cuerpo) return;
    cuerpo.innerHTML = `
      <dl class="int-his-detalle">
        <div><dt>${t("int.historial.fecha")}</dt><dd>${esc(fecha)}</dd></div>
        <div><dt>${t("int.historial.canal")}</dt><dd>${esc(etiquetaInteligencia("int.historial", turno.canal))}</dd></div>
        <div><dt>${t("int.historial.rol")}</dt><dd>${esc(etiquetaInteligencia("int.rol", turno.rol))}</dd></div>
        ${turno.ejecucion ? `<div><dt>${esc(etiquetaEjecucion)}</dt><dd>${esc(turno.ejecucion)}</dd></div>` : ""}
      </dl>
      <h3>${t("int.historial.contenido")}</h3>
      <p class="int-his-detalle-texto">${esc(turno.contenido || "—")}</p>
      <h3>${esc(etiquetaRespuesta)}</h3>
      <p class="int-his-detalle-texto">${esc(turno.respuesta || "—")}</p>`;
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => dialog.querySelector("[data-int-his-cerrar]")?.focus({ preventScroll: true }));
  };

  const queryString = () => {
    const params = new URLSearchParams({ limite: String(LIMITE_HISTORIAL), agrupar: "1" });
    if (selCanal.value) params.set("canal", selCanal.value);
    if (selRol.value) params.set("rol", selRol.value);
    if (inputQ.value.trim()) params.set("q", inputQ.value.trim());
    return params.toString();
  };

  const actualizarControles = () => {
    const n = seleccion.size;
    btnSeleccion.disabled = n === 0;
    btnSeleccion.innerHTML = `${icon("trash")}${esc(t("int.historial.borrar_seleccionados"))} (${n})`;
    checkTodos.checked = turnos.length > 0 && turnos.every((x) => seleccion.has(x.id));
    checkTodos.indeterminate = n > 0 && !checkTodos.checked;
  };

  const render = () => {
    contenedor.innerHTML = turnos.length ? `
      <div class="int-table-wrapper int-his-table-wrapper" tabindex="0" role="region" aria-labelledby="int-his-tabla-caption">
        <table class="int-table int-table-historial">
          <caption id="int-his-tabla-caption" class="visually-hidden">${esc(t("int.historial.lista"))}</caption>
          <thead><tr>
            <th scope="col" class="int-his-select-col"><span class="visually-hidden">${t("int.historial.seleccionar")}</span></th>
            <th scope="col">${t("int.historial.fecha")}</th>
            <th scope="col">${t("int.historial.canal")}</th>
            <th scope="col">${t("int.historial.rol")}</th>
            <th scope="col">${t("int.historial.contenido")}</th>
            <th scope="col">${esc(etiquetaRespuesta)}</th>
            <th scope="col">${esc(etiquetaEjecucion)}</th>
            <th scope="col">${t("int.acciones")}</th>
          </tr></thead>
          <tbody>${turnos.map((x) => {
            const fecha = fechaInteligencia(x.fecha_epoch_ms);
            const marcado = seleccion.has(x.id);
            return `
              <tr data-turno-id="${esc(x.id)}" class="${marcado ? "is-selected" : ""}">
                <td class="int-his-celda-check" data-label="${esc(t("int.historial.seleccionar"))}">
                  <input type="checkbox" class="int-his-item" data-turno-id="${esc(x.id)}" ${marcado ? "checked" : ""}
                    aria-label="${esc(t("int.historial.seleccionar"))} ${esc(fecha)}">
                </td>
                <th scope="row">${esc(fecha)}</th>
                <td data-label="${esc(t("int.historial.canal"))}"><span class="pill pill-sage">${esc(etiquetaInteligencia("int.historial", x.canal))}</span></td>
                <td data-label="${esc(t("int.historial.rol"))}">${esc(etiquetaInteligencia("int.rol", x.rol))}</td>
                <td data-label="${esc(t("int.historial.contenido"))}">${esc(x.contenido ? utilCortar(x.contenido, 240) : "—")}</td>
                <td data-label="${esc(etiquetaRespuesta)}">${esc(x.respuesta ? utilCortar(x.respuesta, 240) : "—")}</td>
                <td data-label="${esc(etiquetaEjecucion)}">${x.ejecucion ? `<span class="pill">${esc(x.ejecucion)}</span>` : "—"}</td>
                <td data-label="${esc(t("int.acciones"))}">
                  <button type="button" class="btn btn-ghost btn-xs" data-accion="ver-turno"
                    aria-label="${esc(t("int.historial.ver"))} ${esc(fecha)}">${icon("eye")}<span>${esc(t("int.historial.ver"))}</span></button>
                  <button type="button" class="btn btn-ghost btn-xs int-his-borrar-turno" data-accion="borrar-turno"
                    aria-label="${esc(t("org.nota.borrar"))} ${esc(fecha)}">${icon("trash")}<span>${esc(t("org.nota.borrar"))}</span></button>
                </td>
              </tr>`;
          }).join("")}</tbody>
        </table>
      </div>${hayMasTurnos ? `<div class="prod-load-more">
        <button type="button" class="btn btn-outline" data-accion="cargar-mas-historial">${icon("chevronDown")}${t("int.historial.cargar_mas")}</button>
      </div>` : ""}` : emptyState(t("int.historial.vacio"));
    actualizarControles();
  };

  const cargar = async () => {
    contenedor.setAttribute("aria-busy", "true");
    contenedor.innerHTML = `<span class="sk-sr">${esc(t("ui.cargando"))}</span>${skeletonTabla(6, 8)}`;
    try {
      // El resumen es complementario: si falla, la tabla de turnos debe
      // seguir visible igualmente.
      const [turnosRes, resumenRes] = await Promise.allSettled([
        api("/historial?" + queryString()),
        api("/historial/resumen?turnos=1"),
      ]);
      if (typeof seccionActual !== "undefined" && seccionActual !== "historial") return;
      if (turnosRes.status !== "fulfilled") throw turnosRes.reason;
      turnos = Array.isArray(turnosRes.value) ? turnosRes.value : [];
      hayMasTurnos = turnos.length >= LIMITE_HISTORIAL;
      const validos = new Set(turnos.map((x) => x.id));
      seleccion = new Set([...seleccion].filter((id) => validos.has(id)));
      if (resumenRes.status === "fulfilled") {
        const datosResumen = resumenRes.value || {};
        resumen.innerHTML = [
          ["total", t("int.historial.total")],
          ["voz", t("int.historial.voz")], ["texto", t("int.historial.texto")],
          ["panel", t("int.historial.panel")], ["sistema", t("int.historial.sistema")],
        ].map(([clave, etiqueta]) => `<span class="pill">${esc(etiqueta)}: ${datosResumen[clave] || 0}</span>`).join("");
      } else {
        resumen.innerHTML = `<span class="pill" role="status">${esc(t("int.historial.resumen_error"))}</span>`;
      }
      contenedor.setAttribute("aria-busy", "false");
      render();
    } catch {
      if (typeof seccionActual !== "undefined" && seccionActual !== "historial") return;
      contenedor.setAttribute("aria-busy", "false");
      contenedor.innerHTML = errorVistaInteligencia("int-his-error");
    }
  };

  async function borrar(turnosSeleccionados, todo, boton) {
    const grupos = Array.isArray(turnosSeleccionados) ? turnosSeleccionados : [];
    // La API trabaja con turnos lógicos. `ids` conserva las filas físicas
    // legacy, pero no debe usarse como selección: una entrada y su respuesta
    // pueden ser dos filas distintas y representan un único turno.
    const ids = [...new Set(grupos
      .map((turno) => Number(turno.id))
      .filter((id) => Number.isInteger(id) && id > 0)
    )];
    const cantidad = grupos.length;
    if (!todo && !cantidad) return;
    const mensaje = todo
      ? t("int.historial.confirmar_borrar_todo")
      : t("int.historial.confirmar_borrar", { n: cantidad });
    const ok = await confirmarAccion({
      titulo: t("confirm.titulo_peligro"),
      mensaje,
      detalle: t("int.historial.detalle_borrar"),
      confirmar: t("ui.eliminar"),
      peligro: true,
      icono: "trash",
    });
    if (!ok) return;
    if (boton) boton.disabled = true;
    try {
      const body = todo
        ? { scope: "all" }
        : { ids };
      const r = await api("/historial", { method: "DELETE", body: JSON.stringify(body) });
      // Los servidores nuevos informan turnos lógicos y filas físicas por
      // separado. El fallback conserva compatibilidad con versiones antiguas.
      const turnosEliminados = Number.isFinite(Number(r.turnos_eliminados))
        ? Number(r.turnos_eliminados)
        : Number(r.eliminados) || 0;
      toast(t("int.historial.borrados", { n: turnosEliminados }));
      seleccion.clear();
      await cargar();
    } catch {
      toast(t("int.historial.error_borrar"), true);
    } finally {
      if (boton && boton.isConnected) boton.disabled = false;
    }
  }

  checkTodos.onchange = () => {
    if (checkTodos.checked) turnos.forEach((x) => seleccion.add(x.id));
    else seleccion.clear();
    render();
  };
  btnSeleccion.onclick = () => borrar(turnos.filter((x) => seleccion.has(x.id)), false);
  btnTodo.onclick = () => borrar([], true);
  selCanal.onchange = cargar;
  selRol.onchange = cargar;
  document.getElementById("int-his-refrescar").onclick = cargar;
  inputQ.addEventListener("input", () => {
    clearTimeout(temporizadorBusqueda);
    temporizadorBusqueda = setTimeout(cargar, 300);
  });
  contenedor.addEventListener("change", (ev) => {
    const item = ev.target.closest(".int-his-item");
    if (!item) return;
    const id = Number(item.dataset.turnoId);
    if (item.checked) seleccion.add(id);
    else seleccion.delete(id);
    actualizarControles();
    ev.target.closest("tr")?.classList.toggle("is-selected", item.checked);
  });
  contenedor.addEventListener("click", async (ev) => {
    const ver = ev.target.closest('[data-accion="ver-turno"]');
    if (ver) {
      const idVer = Number(ver.closest("[data-turno-id]")?.dataset.turnoId);
      const turnoVer = turnos.find((x) => x.id === idVer);
      if (turnoVer) abrirDetalleTurno(turnoVer, fechaInteligencia(turnoVer.fecha_epoch_ms));
      return;
    }
    const mas = ev.target.closest('[data-accion="cargar-mas-historial"]');
    if (mas) {
      const ultimo = turnos[turnos.length - 1];
      if (!ultimo || !hayMasTurnos || mas.disabled) return;
      mas.disabled = true;
      mas.setAttribute("aria-busy", "true");
      try {
        const params = new URLSearchParams(queryString());
        params.set("antes", String(ultimo.fecha_epoch_ms));
        const nuevos = await api("/historial?" + params.toString());
        if (typeof seccionActual !== "undefined" && seccionActual !== "historial") return;
        const lista = Array.isArray(nuevos) ? nuevos : [];
        const vistos = new Set(turnos.map((x) => x.id));
        turnos.push(...lista.filter((x) => !vistos.has(x.id)));
        hayMasTurnos = lista.length >= LIMITE_HISTORIAL;
        render();
      } catch (e) {
        toast(tError(e.message), true);
      } finally {
        mas.disabled = false;
        mas.removeAttribute("aria-busy");
      }
      return;
    }
    const boton = ev.target.closest('[data-accion="borrar-turno"]');
    if (!boton) return;
    const id = Number(boton.closest("[data-turno-id]")?.dataset.turnoId);
    const turno = turnos.find((x) => x.id === id);
    if (!turno) return;
    borrar([turno], false, boton);
  });
  await cargar();
}

function utilCortar(texto, max) {
  const s = String(texto || "");
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

// -------------------------------------------------------------------
// BUSCADOR GLOBAL
// -------------------------------------------------------------------
async function vistaBuscador() {
  let resultados = [];
  let tipo = "todo";
  let ultimaConsulta = "";
  const TIPOS = ["todo", "nota", "recordatorio", "agenda", "memoria", "contacto", "historial", "chat", "documento", "rutina"];

  setView(
    t("nav.buscador"),
    t("int.buscar.subtitulo"),
    `
    <div class="org-view int-view">
      <section class="org-hero" aria-labelledby="int-bus-title">
        <div>
          <div class="org-hero-eyebrow">${t("nav.grupo.inteligencia")}</div>
          <h2 id="int-bus-title">${t("nav.buscador")}</h2>
          <p class="org-hero-desc">${t("int.buscar.ayuda")}</p>
        </div>
      </section>
      <section class="dash-block">
        <header class="dash-block-head"><h3>${t("int.buscar.titulo")}</h3></header>
        <div class="dash-block-body">
          <form id="int-bus-form" role="search" class="int-search-form" novalidate>
            <label for="int-bus-q" class="visually-hidden">${t("int.buscar.campo")}</label>
            <input id="int-bus-q" type="search" minlength="2" required autocomplete="off"
              placeholder="${esc(t("int.buscar.placeholder"))}" data-error="int-bus-q-error">
            <button type="submit" class="btn btn-primary">${icon("search")}${t("int.buscar.boton")}</button>
            <span class="int-error-msg" id="int-bus-q-error">${t("int.buscar.error")}</span>
          </form>
          <div class="chip-row int-bus-filtros" role="group" aria-label="${esc(t("int.buscar.filtros"))}" id="int-bus-filtros"></div>
        </div>
      </section>
      <section class="dash-block">
        <header class="dash-block-head"><h3 id="int-bus-resultados-titulo">${t("int.buscar.resultados")}</h3></header>
        <div id="int-bus-lista" aria-busy="false">
          <div class="org-loading">${esc(t("int.buscar.ayuda"))}</div>
        </div>
      </section>
    </div>
    `
  );

  const form = document.getElementById("int-bus-form");
  const input = document.getElementById("int-bus-q");
  const filtros = document.getElementById("int-bus-filtros");
  const lista = document.getElementById("int-bus-lista");
  inicializarErroresInteligencia(form);
  enterSeguroIME(input, form);

  const etiquetaFiltro = (clave) => clave === "todo"
    ? t("int.buscar.todo")
    : t("int.buscar.tipo." + clave);

  const renderFiltros = () => {
    filtros.innerHTML = TIPOS.map((clave) => `
      <button type="button" class="chip ${clave === tipo ? "active" : ""}" data-tipo="${clave}"
        aria-pressed="${clave === tipo}" data-tooltip="${esc(etiquetaFiltro(clave))}">
        ${esc(etiquetaFiltro(clave))}
      </button>`).join("");
  };

  const render = () => {
    lista.setAttribute("aria-busy", "false");
    lista.innerHTML = resultados.length ? `<div class="org-grid">${resultados.map((r) => `
      <article class="org-note int-resultado" data-seccion="${esc(r.seccion || "")}">
        <div class="org-note-head"><h4>${esc(r.titulo)}</h4><span class="pill pill-sage">${esc(etiquetaInteligencia("int.tipo", r.tipo) || t("int.tipo.documento"))}</span></div>
        <p class="org-note-body">${esc(r.fragmento || "")}</p>
        <div class="org-note-cat">${fechaInteligencia(r.fecha_epoch_ms)}</div>
        ${r.seccion ? `<div class="org-note-actions"><button type="button" class="btn btn-ghost btn-xs" data-accion="ir">${t("int.buscar.abrir")}</button></div>` : ""}
      </article>
    `).join("")}</div>` : emptyState(t("int.buscar.vacio"));
  };

  const buscar = async (q) => {
    const btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    lista.setAttribute("aria-busy", "true");
    lista.innerHTML = `<span class="sk-sr">${esc(t("ui.cargando"))}</span>${skeletonTarjetas(4)}`;
    try {
      const params = new URLSearchParams({ q });
      if (tipo !== "todo") params.set("tipo", tipo);
      resultados = await api("/buscar?" + params.toString());
      if (typeof seccionActual !== "undefined" && seccionActual !== "buscador") return;
      render();
    } catch {
      if (typeof seccionActual !== "undefined" && seccionActual !== "buscador") return;
      lista.setAttribute("aria-busy", "false");
      lista.innerHTML = errorVistaInteligencia("int-bus-error");
    } finally {
      btn.disabled = false;
    }
  };

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const q = input.value.trim();
    if (q.length < 2) {
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    ultimaConsulta = q;
    await buscar(q);
  };

  filtros.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("[data-tipo]");
    if (!btn || btn.dataset.tipo === tipo) return;
    tipo = btn.dataset.tipo;
    renderFiltros();
    if (ultimaConsulta.length >= 2) await buscar(ultimaConsulta);
  });

  lista.addEventListener("click", (ev) => {
    const btn = ev.target.closest('[data-accion="ir"]');
    if (!btn) return;
    const seccion = btn.closest("[data-seccion]")?.getAttribute("data-seccion");
    const mapa = { notas: "notas", recordatorios: "recordatorios", calendario: "calendario",
      memoria: "memoria", contactos: "contactos", historial: "historial", chat: "chat", rutinas: "rutinas" };
    if (seccion && mapa[seccion] && typeof irASeccion === "function") {
      // La vista destino recibe la consulta y filtra con ella.
      window.__vexiConsultaPendiente = { seccion: null, q: ultimaConsulta };
      irASeccion(mapa[seccion]);
    }
  });

  renderFiltros();
}

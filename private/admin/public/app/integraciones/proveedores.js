// ==================================================================
// PROVEEDORES IA
// ==================================================================
// Sólo identificadores: las etiquetas viven en es.js/en.js bajo prov.formato.*
var FORMATOS_PROVEEDOR = ["openai", "gemini", "ollama", "custom"];
var proveedoresCargados = [];
var arrastreProv = null;

function proveedorTextoDesconocido() {
  return currentLang === "en" ? "Unknown" : "Desconocido";
}

function proveedorTipoTexto(tipo) {
  if (tipo === "cloud") return t("prov.tipo.cloud");
  if (tipo === "local") return t("prov.tipo.local");
  return proveedorTextoDesconocido();
}

function proveedorFormatoTexto(formato) {
  const id = String(formato || "");
  return FORMATOS_PROVEEDOR.includes(id) ? t("prov.formato." + id) : proveedorTextoDesconocido();
}

function proveedoresMovimientoReducido() {
  return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function proveedorOrdenTexto(cantidad) {
  return currentLang === "en"
    ? `Provider order updated (${cantidad} providers).`
    : `Orden de proveedores actualizada (${cantidad} proveedores).`;
}

function provPintarToggle(abierto) {
  const btn = document.getElementById("btn-prov-toggle");
  if (!btn) return;
  btn.setAttribute("aria-expanded", String(!!abierto));
  btn.classList.toggle("is-open", !!abierto);
  btn.innerHTML =
    `<span class="prov-toggle-icon" aria-hidden="true">${icon(abierto ? "close" : "plus")}</span>` +
    `<span class="prov-toggle-text">${esc(t(abierto ? "prov.btn_cerrar" : "prov.btn_nuevo"))}</span>`;
  btn.classList.remove("is-cambiando");
  void btn.offsetWidth;
  btn.classList.add("is-cambiando");
}

async function vistaProveedores() {
  setView(t("prov.title"), t("prov.lede"), `
    <div class="panel-card prov-create-card">
      <div class="panel-card-head">
        <div class="prov-create-copy">
          <h2 class="panel-card-title" id="prov-nuevo-title">${esc(t("prov.nuevo_title"))}</h2>
          <div class="panel-card-sub" id="prov-nuevo-sub">${esc(t("prov.nuevo_sub"))}</div>
        </div>
        <button type="button" class="btn btn-outline btn-prov-toggle" id="btn-prov-toggle" aria-expanded="false" aria-controls="prov-nuevo-panel">
          <span class="prov-toggle-icon" aria-hidden="true">${icon("plus")}</span>
          <span class="prov-toggle-text">${esc(t("prov.btn_nuevo"))}</span>
        </button>
      </div>
      <form class="inline-panel prov-create-panel" id="prov-nuevo-panel" aria-labelledby="prov-nuevo-title" aria-describedby="prov-nuevo-sub">
        <div class="field-row">
          <div class="field">
            <label for="np-nombre">${esc(t("prov.form.nombre"))}</label>
            <input type="text" class="input" id="np-nombre" name="nombre" placeholder="${esc(t("prov.form.nombre.ph"))}" autocomplete="off" />
          </div>
          <div class="field">
            <label for="np-tipo">${esc(t("prov.form.tipo"))}</label>
            <select class="input" id="np-tipo" name="tipo">
              <option value="cloud">${esc(t("prov.tipo.cloud"))}</option>
              <option value="local">${esc(t("prov.tipo.local"))}</option>
            </select>
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="np-formato">${esc(t("prov.form.formato"))}</label>
            <select class="input" id="np-formato" name="formato">
              ${FORMATOS_PROVEEDOR.map((id) => `<option value="${esc(id)}">${esc(t("prov.formato." + id))}</option>`).join("")}
            </select>
          </div>
          <div class="field">
            <label for="np-modelo">${esc(t("prov.form.modelo"))}</label>
            <input type="text" class="input mono" id="np-modelo" name="modelo" placeholder="${esc(t("prov.form.modelo.ph"))}" autocomplete="off" spellcheck="false" />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="np-url">${esc(t("prov.form.url"))}</label>
            <input type="text" class="input mono" id="np-url" name="url" placeholder="${esc(t("prov.form.url.ph"))}" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" />
          </div>
          <div class="field">
            <label for="np-timeout">${esc(t("prov.form.timeout"))}</label>
            <input type="number" class="input prov-timeout-input" id="np-timeout" name="timeout_ms" value="10000" min="1" step="100" inputmode="numeric" />
          </div>
        </div>
        <div class="field">
          <label for="np-key">${esc(t("prov.form.api_key"))}</label>
          <input type="password" class="input mono" id="np-key" name="api_key" placeholder="${esc(t("prov.form.api_key.ph"))}" autocomplete="new-password" spellcheck="false" />
        </div>
        <div class="field" id="np-codigo-field" hidden>
          <label for="np-codigo">${esc(t("prov.form.codigo"))}</label>
          <textarea class="input code" id="np-codigo" name="codigo" spellcheck="false"></textarea>
        </div>
        <div class="form-actions">
          <button type="submit" class="btn btn-primary" id="btn-prov-crear">${icon("plus")}${esc(t("prov.btn_crear"))}</button>
        </div>
      </form>
    </div>

    <div class="table-wrap prov-table-wrap" role="region" aria-labelledby="prov-table-caption" tabindex="0">
      <table class="responsive prov-table">
        <caption class="prov-table-caption" id="prov-table-caption">${esc(t("prov.title"))}</caption>
        <thead><tr>
          <th scope="col" id="prov-col-plugin">${esc(t("prov.table.plugin"))}</th>
          <th scope="col" id="prov-col-orden">${esc(t("prov.table.orden"))}</th>
          <th scope="col" id="prov-col-activo">${esc(t("prov.table.activo"))}</th>
          <th scope="col" id="prov-col-roles">${esc(t("prov.table.roles"))}</th>
          <th scope="col" id="prov-col-modelo">${esc(t("prov.table.modelo"))}</th>
          <th scope="col" id="prov-col-url">${esc(t("prov.table.url"))}</th>
          <th scope="col" id="prov-col-timeout">${esc(t("prov.table.timeout"))}</th>
          <th scope="col" id="prov-col-key">${esc(t("prov.table.api_key"))}</th>
          <th scope="col" id="prov-col-acciones">${esc(t("prov.table.acciones"))}</th>
        </tr></thead>
        <tbody id="prov-body"></tbody>
      </table>
    </div>
    <p id="prov-orden-estado" class="visually-hidden" role="status" aria-live="polite" aria-atomic="true"></p>
  `);

  const btnProvToggle = document.getElementById("btn-prov-toggle");
  if (btnProvToggle) {
    btnProvToggle.addEventListener("click", () => {
      const panel = document.getElementById("prov-nuevo-panel");
      if (!panel) return;
      const abierto = panel.classList.toggle("open");
      provPintarToggle(abierto);
    });
  }

  const formNuevo = document.getElementById("prov-nuevo-panel");
  if (formNuevo) {
    formNuevo.addEventListener("submit", (evento) => {
      evento.preventDefault();
      crearProveedor();
    });
  }

  const selectFormato = document.getElementById("np-formato");
  if (selectFormato) {
    selectFormato.addEventListener("change", async (evento) => {
      const esCustom = evento.target.value === "custom";
      const campoCode = document.getElementById("np-codigo-field");
      const campoUrl = document.getElementById("np-url");
      const campoCodigo = document.getElementById("np-codigo");
      if (campoCode) campoCode.hidden = !esCustom;
      if (campoUrl) campoUrl.placeholder = esCustom ? t("prov.form.url.ph_custom") : t("prov.form.url.ph");
      if (esCustom && campoCodigo && !campoCodigo.value.trim()) {
        try {
          const r = await api("/proveedores/plantilla");
          if (campoCodigo.isConnected) campoCodigo.value = r.codigo;
        } catch { /* sin plantilla */ }
      }
    });
  }

  await recargarProveedores();
}

async function crearProveedor() {
  const btn = document.getElementById("btn-prov-crear");
  const formato = document.getElementById("np-formato").value;
  const body = {
    nombre: document.getElementById("np-nombre").value.trim(),
    tipo: document.getElementById("np-tipo").value,
    formato,
    modelo: document.getElementById("np-modelo").value.trim(),
    url: document.getElementById("np-url").value.trim(),
    api_key: document.getElementById("np-key").value.trim(),
    timeout_ms: parseInt(document.getElementById("np-timeout").value, 10) || 10000,
    codigo: formato === "custom" ? document.getElementById("np-codigo").value : undefined,
  };
  if (!body.nombre) return toast(t("prov.falta_nombre"), true);

  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  try {
    await api("/proveedores", { method: "POST", body: JSON.stringify(body) });
    toast(t("prov.creado"));
    const panel = document.getElementById("prov-nuevo-panel");
    if (panel) panel.classList.remove("open");
    provPintarToggle(false);
    ["np-nombre", "np-modelo", "np-url", "np-key"].forEach(id => {
      const campo = document.getElementById(id);
      if (campo) campo.value = "";
    });
    await recargarProveedores();
  } catch (e) { toast(tError(e.message), true); }
  finally {
    if (btn) {
      btn.disabled = false;
      btn.removeAttribute("aria-busy");
    }
  }
}

async function recargarProveedores() {
  const filas = await api("/proveedores");
  proveedoresCargados = Array.isArray(filas) ? filas : [];
  const body = document.getElementById("prov-body");
  if (!body) return;
  body.innerHTML = proveedoresCargados.length
    ? proveedoresCargados.map(p => filaProveedor(p)).join("")
    : `<tr><td colspan="9">${emptyState(t("prov.no_proveedores"))}</td></tr>`;
  configurarInteraccionesProveedores();
  configurarDragProveedores();
}

function filaProveedor(p) {
  const esCustom = p.formato === "custom";
  const roles = Array.isArray(p.roles)
    ? p.roles.filter(rol => rol === "acciones" || rol === "intencion")
    : [];
  const esClasificador = roles.includes("acciones");
  const id = String(p.id);
  const nombre = String(p.nombre || "");
  const providerHeaderId = `prov-provider-${id}`;
  const deleteBlockId = `prov-delete-block-${id}`;

  const badgeAcciones = esClasificador
    ? `<span class="badge-clasificador prov-role-chip" id="prov-role-acciones-${id}">
        <span class="prov-role-label">${esc(t("prov.badge_acciones"))}</span>
        <span class="visually-hidden" id="prov-role-tip-acciones-${id}">${esc(t("prov.badge_acciones_tip"))}</span>
        <button type="button" class="prov-role-remove" data-prov-action="remove-role" data-provider-id="${esc(id)}" data-role="acciones" aria-label="${esc(`${t("ui.eliminar")}: ${t("prov.badge_acciones")} — ${nombre}`)}" aria-describedby="prov-role-tip-acciones-${id}">
          <span aria-hidden="true">×</span>
        </button>
      </span>`
    : `<button type="button" class="btn btn-outline btn-xs prov-role-add" data-prov-action="add-role" data-provider-id="${esc(id)}" data-role="acciones" aria-label="${esc(`${t("prov.btn_add_acciones")} — ${nombre}`)}">${esc(t("prov.btn_add_acciones"))}</button>`;

  const badgeIntencion = roles.includes("intencion")
    ? `<span class="badge-clasificador prov-role-chip" id="prov-role-intencion-${id}">
        <span class="prov-role-label">${esc(t("prov.badge_intencion"))}</span>
        <span class="visually-hidden" id="prov-role-tip-intencion-${id}">${esc(t("prov.badge_intencion_tip"))}</span>
        <button type="button" class="prov-role-remove" data-prov-action="remove-role" data-provider-id="${esc(id)}" data-role="intencion" aria-label="${esc(`${t("ui.eliminar")}: ${t("prov.badge_intencion")} — ${nombre}`)}" aria-describedby="prov-role-tip-intencion-${id}">
          <span aria-hidden="true">×</span>
        </button>
      </span>`
    : `<button type="button" class="btn btn-outline btn-xs prov-role-add" data-prov-action="add-role" data-provider-id="${esc(id)}" data-role="intencion" aria-label="${esc(`${t("prov.btn_add_intencion")} — ${nombre}`)}">${esc(t("prov.btn_add_intencion"))}</button>`;

  const celdaRoles = p.activo
    ? `<div class="roles-cell prov-roles">${badgeAcciones}${badgeIntencion}</div>`
    : `<span class="hint">—</span>`;

  const deleteAttrs = esClasificador
    ? `aria-disabled="true" aria-describedby="${deleteBlockId}"`
    : "";

  return `
    <tr data-id="${esc(id)}" class="prov-row" data-roles="${esc(roles.join(","))}">
      <th scope="row" headers="prov-col-plugin" id="${providerHeaderId}" class="prov-provider-cell">
        <span class="cell-title">${esc(nombre)}</span>
        <span class="cell-sub">${esc(proveedorTipoTexto(p.tipo))} · ${esc(proveedorFormatoTexto(p.formato))}</span>
      </th>
      <td headers="prov-col-orden ${providerHeaderId}" data-label="${esc(t("prov.table.orden"))}">
        <div class="prov-orden">
          <button type="button" class="drag-handle" aria-label="${esc(t("ui.mover_proveedor", { nombre }))}">${icon("grip")}</button>
          <span class="orden-num">${esc(String(p.orden ?? 0))}</span>
        </div>
      </td>
      <td headers="prov-col-activo ${providerHeaderId}" data-label="${esc(t("prov.table.activo"))}">
        <label class="prov-active-control" for="p-activo-${esc(id)}">
          <input type="checkbox" id="p-activo-${esc(id)}" name="activo" data-prov-action="toggle-active" data-provider-id="${esc(id)}" aria-labelledby="prov-col-activo ${providerHeaderId}" ${p.activo ? "checked" : ""} />
        </label>
      </td>
      <td headers="prov-col-roles ${providerHeaderId}" data-label="${esc(t("prov.table.roles"))}">${celdaRoles}</td>
      <td headers="prov-col-modelo ${providerHeaderId}" data-label="${esc(t("prov.table.modelo"))}">
        <input type="text" class="input" id="p-modelo-${esc(id)}" name="modelo" value="${esc(String(p.modelo || ""))}" data-prov-action="auto-save" data-provider-id="${esc(id)}" aria-labelledby="prov-col-modelo ${providerHeaderId}" autocomplete="off" spellcheck="false" />
      </td>
      <td headers="prov-col-url ${providerHeaderId}" data-label="${esc(t("prov.table.url"))}">
        <input type="text" class="input" id="p-url-${esc(id)}" name="url" value="${esc(String(p.url || ""))}" data-prov-action="auto-save" data-provider-id="${esc(id)}" aria-labelledby="prov-col-url ${providerHeaderId}" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" />
      </td>
      <td headers="prov-col-timeout ${providerHeaderId}" data-label="${esc(t("prov.table.timeout"))}">
        <input type="number" class="input prov-timeout-input" id="p-timeout-${esc(id)}" name="timeout_ms" value="${esc(String(p.timeout_ms ?? 10000))}" min="1" step="100" inputmode="numeric" data-prov-action="auto-save" data-provider-id="${esc(id)}" aria-labelledby="prov-col-timeout ${providerHeaderId}" />
      </td>
      <td headers="prov-col-key ${providerHeaderId}" data-label="${esc(t("prov.table.api_key"))}">
        <input type="password" class="input" id="p-key-${esc(id)}" name="api_key" placeholder="${esc(p.tiene_key ? t("prov.key_cargada") : t("prov.sin_key"))}" data-prov-action="api-key" data-provider-id="${esc(id)}" aria-labelledby="prov-col-key ${providerHeaderId}" autocomplete="new-password" spellcheck="false" />
      </td>
      <td headers="prov-col-acciones ${providerHeaderId}" data-label="${esc(t("prov.table.acciones"))}" class="cell-stack">
        <div class="table-actions">
          <button type="button" class="btn btn-ghost btn-key-dim" id="p-btn-key-${esc(id)}" data-prov-action="save-key" data-provider-id="${esc(id)}" aria-disabled="true">${esc(t("prov.btn_guardar_key"))}</button>
          <button type="button" class="btn btn-ghost prov-detalle-toggle" id="prov-detalle-toggle-${esc(id)}" aria-controls="prov-detalle-${esc(id)}" aria-expanded="false" data-prov-action="toggle-detail" data-provider-id="${esc(id)}">${esc(esCustom ? t("prov.btn_codigo") : t("prov.btn_probar"))} ${icon("chevronRight", 'class="prov-detalle-chevron"')}</button>
          <button type="button" class="btn btn-danger" data-prov-action="clear-key" data-provider-id="${esc(id)}">${esc(t("prov.btn_limpiar_key"))}</button>
          <button type="button" class="btn btn-danger prov-delete-button" data-prov-action="delete-provider" data-provider-id="${esc(id)}" aria-label="${esc(t("ui.borrar_proveedor", { nombre }))}" ${deleteAttrs}>${icon("trash")}</button>
          ${esClasificador ? `<span class="prov-delete-block" id="${deleteBlockId}">${esc(t("err.no_borrar_clasificador"))}</span>` : ""}
        </div>
      </td>
    </tr>
    <tr class="prov-detalle-row" id="prov-detalle-${esc(id)}" hidden>
      <td colspan="9" headers="prov-col-acciones ${providerHeaderId}">
        <div class="inline-panel open prov-detail-panel">
          ${esCustom ? `
            <div class="field">
              <label for="p-codigo-${esc(id)}">${esc(t("prov.form.codigo"))}</label>
              <textarea class="input code" id="p-codigo-${esc(id)}" name="codigo" spellcheck="false">${esc(String(p.codigo || ""))}</textarea>
            </div>
            <div class="form-actions prov-detail-actions">
              <button type="button" class="btn btn-primary" data-prov-action="save-code" data-provider-id="${esc(id)}">${esc(t("prov.codigo_guardado"))}</button>
              <button type="button" class="btn btn-outline" data-prov-action="restore-template" data-provider-id="${esc(id)}">${esc(t("prov.plantilla_cargada"))}</button>
            </div>
          ` : ""}
          <div class="field-row">
            <div class="field prov-test-field">
              <label for="p-test-pregunta-${esc(id)}">${esc(t("prov.btn_probar"))}</label>
              <input type="text" class="input" id="p-test-pregunta-${esc(id)}" name="pregunta" placeholder="${esc(t("prov.test_placeholder"))}" />
            </div>
          </div>
          <div class="form-actions">
            <button type="button" class="btn btn-outline" id="btn-probar-${esc(id)}" data-prov-action="test-provider" data-provider-id="${esc(id)}">${icon("send")}${esc(t("prov.btn_probar"))}</button>
          </div>
          <pre class="prov-test-result" id="p-resultado-${esc(id)}" data-state="pending" role="status" aria-live="polite" aria-atomic="true" hidden></pre>
        </div>
      </td>
    </tr>
  `;
}

function configurarInteraccionesProveedores() {
  const body = document.getElementById("prov-body");
  if (!body || body.dataset.wired === "1") return;
  body.dataset.wired = "1";

  body.addEventListener("click", async (evento) => {
    const control = evento.target.closest("[data-prov-action]");
    if (!control || !body.contains(control)) return;
    const accion = control.dataset.provAction;
    const id = control.dataset.providerId;
    const rol = control.dataset.role;

    if (accion === "add-role") {
      control.disabled = true;
      try { await marcarRol(id, rol); }
      finally { control.disabled = false; }
      return;
    }
    if (accion === "remove-role") {
      control.disabled = true;
      try { await quitarRol(id, rol); }
      finally { control.disabled = false; }
      return;
    }
    if (accion === "toggle-detail") {
      toggleDetalleProveedor(id);
      return;
    }
    if (accion === "save-key") {
      await guardarApiKeyProveedor(id);
      return;
    }
    if (accion === "clear-key") {
      await limpiarKeyProveedor(id);
      return;
    }
    if (accion === "save-code") {
      await guardarCodigoProveedor(id);
      return;
    }
    if (accion === "restore-template") {
      await restaurarPlantillaProveedor(id);
      return;
    }
    if (accion === "test-provider") {
      await probarProveedor(id);
      return;
    }
    if (accion === "delete-provider") {
      if (control.getAttribute("aria-disabled") === "true") {
        toast(t("err.no_borrar_clasificador"), true);
        return;
      }
      const proveedor = proveedoresCargados.find(p => String(p.id) === String(id));
      await borrarProveedor(id, proveedor ? proveedor.nombre : "");
    }
  });

  body.addEventListener("change", (evento) => {
    const control = evento.target.closest('[data-prov-action="toggle-active"]');
    if (control) autoGuardarProveedor(control.dataset.providerId);
  });

  body.addEventListener("focusout", (evento) => {
    const control = evento.target.closest('[data-prov-action="auto-save"]');
    if (control) autoGuardarProveedor(control.dataset.providerId);
  });

  body.addEventListener("input", (evento) => {
    const control = evento.target.closest('[data-prov-action="api-key"]');
    if (control) actualizarBotonApiKey(control.dataset.providerId);
  });
}

function configurarDragProveedores() {
  const body = document.getElementById("prov-body");
  if (!body) return;
  body.querySelectorAll(".drag-handle").forEach((handle) => {
    if (handle.dataset.wired) return;
    handle.dataset.wired = "1";
    handle.addEventListener("pointerdown", iniciarArrastreProv);
    handle.addEventListener("keydown", moverProveedorConTeclado);
  });
}

// Reordenado accesible: el mismo guardado que el arrastre con puntero.
function moverProveedorConTeclado(e) {
  if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  const fila = e.currentTarget.closest("tr.prov-row");
  const body = document.getElementById("prov-body");
  if (!fila || !body) return;
  const filas = [...body.querySelectorAll("tr.prov-row")];
  const indice = filas.indexOf(fila);
  if (indice < 0) return;
  const destino = filas[indice + (e.key === "ArrowUp" ? -1 : 1)];
  if (!destino) return;

  const detalle = document.getElementById(`prov-detalle-${fila.dataset.id}`);
  if (e.key === "ArrowUp") {
    destino.before(fila);
  } else {
    // Si el vecino tiene su fila de detalle, se respeta ese bloque completo.
    const detalleDestino = document.getElementById(`prov-detalle-${destino.dataset.id}`);
    (detalleDestino || destino).after(fila);
  }
  if (detalle) fila.after(detalle);

  e.currentTarget.focus();
  guardarNuevoOrdenProveedores();
}

function iniciarArrastreProv(e) {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  const fila = e.currentTarget.closest("tr.prov-row");
  if (!fila) return;
  e.preventDefault();
  const rect = fila.getBoundingClientRect();
  arrastreProv = { fila, detalle: document.getElementById(`prov-detalle-${fila.dataset.id}`), startClientY: e.clientY, startTop: rect.top, offsetEstructural: 0 };
  fila.classList.add("dragging");
  document.body.classList.add("arrastrando-fila");
  window.addEventListener("pointermove", moverArrastreProv);
  window.addEventListener("pointerup", soltarArrastreProv, { once: true });
  window.addEventListener("pointercancel", cancelarArrastreProv, { once: true });
}

function moverArrastreProv(e) {
  if (!arrastreProv) return;
  const { fila } = arrastreProv;
  const delta = e.clientY - arrastreProv.startClientY;
  fila.style.transform = `translateY(${delta - arrastreProv.offsetEstructural}px)`;
  const body = document.getElementById("prov-body");
  const rectFila = fila.getBoundingClientRect();
  const centroFila = rectFila.top + rectFila.height / 2;
  const filaSobre = [...body.querySelectorAll("tr.prov-row")].find((f) => {
    if (f === fila) return false;
    const r = f.getBoundingClientRect();
    return centroFila > r.top && centroFila < r.bottom;
  });
  if (!filaSobre) return;
  const antes = medirFilasProveedores(body, fila);
  const rectSobre = filaSobre.getBoundingClientRect();
  const vaDespues = centroFila > rectSobre.top + rectSobre.height / 2;
  fila.style.transform = "";
  if (vaDespues) filaSobre.after(fila); else filaSobre.before(fila);
  if (arrastreProv.detalle) fila.after(arrastreProv.detalle);
  arrastreProv.offsetEstructural = fila.getBoundingClientRect().top - arrastreProv.startTop;
  fila.style.transform = `translateY(${delta - arrastreProv.offsetEstructural}px)`;
  animarReordenProveedores(antes);
}

function soltarArrastreProv() {
  if (!arrastreProv) return;
  const { fila } = arrastreProv;
  finalizarArrastreProv();
  const filaSoltada = fila;
  guardarNuevoOrdenProveedores();
  if (proveedoresMovimientoReducido()) return;
  filaSoltada.classList.add("recien-soltada");
  filaSoltada.addEventListener("animationend", () => filaSoltada.classList.remove("recien-soltada"), { once: true });
}

function cancelarArrastreProv() { finalizarArrastreProv(); }

function finalizarArrastreProv() {
  if (!arrastreProv) return;
  arrastreProv.fila.style.transform = "";
  arrastreProv.fila.classList.remove("dragging");
  document.body.classList.remove("arrastrando-fila");
  window.removeEventListener("pointermove", moverArrastreProv);
  window.removeEventListener("pointerup", soltarArrastreProv);
  window.removeEventListener("pointercancel", cancelarArrastreProv);
  arrastreProv = null;
}

function medirFilasProveedores(body, filaExcluida) {
  const posiciones = new Map();
  body.querySelectorAll("tr.prov-row").forEach((f) => {
    if (f !== filaExcluida) posiciones.set(f, f.getBoundingClientRect().top);
  });
  return posiciones;
}

function animarReordenProveedores(posicionesAntes) {
  if (proveedoresMovimientoReducido()) return;
  posicionesAntes.forEach((topAntes, fila) => {
    const topDespues = fila.getBoundingClientRect().top;
    const delta = topAntes - topDespues;
    if (Math.abs(delta) < 1) return;
    fila.classList.remove("deslizando");
    fila.style.transform = `translateY(${delta}px)`;
    fila.offsetHeight;
    fila.classList.add("deslizando");
    fila.style.transform = "";
    const finalizar = () => fila.classList.remove("deslizando");
    fila.addEventListener("transitionend", finalizar, { once: true });
    if (typeof fila.getAnimations === "function" && !fila.getAnimations().length) finalizar();
  });
}

async function guardarNuevoOrdenProveedores() {
  const body = document.getElementById("prov-body");
  const filas = [...body.querySelectorAll("tr.prov-row")];
  const orden = filas.map((f) => parseInt(f.dataset.id, 10));
  filas.forEach((f, i) => {
    const badge = f.querySelector(".orden-num");
    if (badge) badge.textContent = i + 1;
  });
  try {
    await api("/proveedores/reordenar", { method: "PUT", body: JSON.stringify({ orden }) });
    const estado = document.getElementById("prov-orden-estado");
    if (estado) estado.textContent = proveedorOrdenTexto(filas.length);
  } catch (e) {
    toast(t("error.reordenar", { err: tError(e.message) }), true);
    await recargarProveedores();
  }
}

function toggleDetalleProveedor(id) {
  const fila = document.getElementById(`prov-detalle-${id}`);
  if (!fila) return;
  const abierto = fila.hidden;
  fila.hidden = !abierto;
  const btn = document.getElementById(`prov-detalle-toggle-${id}`);
  if (btn) btn.setAttribute("aria-expanded", String(abierto));
}

async function marcarRol(id, rol) {
  if (rol !== "acciones" && rol !== "intencion") return;
  try {
    await api(`/proveedores/${id}/rol/${rol}`, { method: "POST" });
    toast(rol === "acciones" ? t("prov.rol_acciones") : t("prov.rol_intencion"));
    await recargarProveedores();
  } catch (e) { toast(tError(e.message), true); }
}

async function quitarRol(id, rol) {
  if (rol !== "acciones" && rol !== "intencion") return;
  try {
    await api(`/proveedores/${id}/rol/${rol}`, { method: "DELETE" });
    toast(t("prov.guardado"));
    await recargarProveedores();
  } catch (e) { toast(tError(e.message), true); }
}

async function marcarComoClasificador(id) { return marcarRol(id, "acciones"); }

async function autoGuardarProveedor(id) {
  const fila = document.querySelector(`tr.prov-row[data-id="${id}"]`);
  const rolesAntes = (fila?.dataset.roles || "").split(",").filter(Boolean);
  const controlActivo = document.getElementById(`p-activo-${id}`);
  if (!controlActivo) return;
  const nuevoActivo = controlActivo.checked;
  try {
    const body = {
      activo: nuevoActivo,
      modelo: document.getElementById(`p-modelo-${id}`).value.trim(),
      url: document.getElementById(`p-url-${id}`).value.trim(),
      timeout_ms: parseInt(document.getElementById(`p-timeout-${id}`).value, 10),
    };
    await api(`/proveedores/${id}`, { method: "PUT", body: JSON.stringify(body) });
    toast(t("prov.guardado"));
    // El servidor elimina todos los roles al desactivar. Recargar en ambos
    // casos evita mostrar un rol que ya no está en uso.
    if (rolesAntes.length && !nuevoActivo) await recargarProveedores();
  } catch (e) {
    toast(tError(e.message), true);
    try { await recargarProveedores(); } catch { /* conservar el error original */ }
  }
}

function actualizarBotonApiKey(id) {
  const campo = document.getElementById(`p-key-${id}`);
  const btn = document.getElementById(`p-btn-key-${id}`);
  if (!campo || !btn) return;
  const vacio = !campo.value.trim();
  btn.classList.toggle("btn-key-dim", vacio);
  btn.setAttribute("aria-disabled", String(vacio));
}

async function guardarApiKeyProveedor(id) {
  const campo = document.getElementById(`p-key-${id}`);
  if (!campo) return;
  const api_key = campo.value.trim();
  if (!api_key) return toast(t("prov.guardar_key_placeholder"), true);
  try {
    await api(`/proveedores/${id}`, { method: "PUT", body: JSON.stringify({ api_key }) });
    toast(t("prov.key_guardada"));
    campo.value = "";
    await recargarProveedores();
  } catch (e) { toast(tError(e.message), true); }
}

async function guardarCodigoProveedor(id) {
  const campo = document.getElementById(`p-codigo-${id}`);
  if (!campo) return;
  const codigo = campo.value;
  try {
    await api(`/proveedores/${id}`, { method: "PUT", body: JSON.stringify({ codigo }) });
    toast(t("prov.codigo_guardado"));
  } catch (e) { toast(tError(e.message), true); }
}

async function restaurarPlantillaProveedor(id) {
  try {
    const r = await api("/proveedores/plantilla");
    const campo = document.getElementById(`p-codigo-${id}`);
    if (campo) campo.value = r.codigo;
    toast(t("prov.plantilla_cargada"));
  } catch (e) { toast(tError(e.message), true); }
}

async function probarProveedor(id) {
  const btn = document.getElementById(`btn-probar-${id}`);
  const pre = document.getElementById(`p-resultado-${id}`);
  const pregunta = document.getElementById(`p-test-pregunta-${id}`).value.trim();
  if (!btn || !pre) return;
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  pre.hidden = false;
  pre.classList.remove("is-error", "is-success");
  pre.classList.add("is-loading");
  pre.dataset.state = "pending";
  pre.setAttribute("aria-busy", "true");
  pre.textContent = t("prov.probando_msg");
  try {
    const r = await api(`/proveedores/${id}/probar`, { method: "POST", body: JSON.stringify({ pregunta }) });
    pre.classList.remove("is-loading");
    pre.classList.add("is-success");
    pre.dataset.state = "success";
    pre.textContent = r.respuesta;
  } catch (e) {
    pre.classList.remove("is-loading");
    pre.classList.add("is-error");
    pre.dataset.state = "error";
    pre.textContent = tError(e.message);
  } finally {
    pre.setAttribute("aria-busy", "false");
    btn.disabled = false;
    btn.removeAttribute("aria-busy");
  }
}

async function limpiarKeyProveedor(id) {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("prov.confirm_limpiar_key"),
    detalle: t("confirm.irreversible"),
    confirmar: t("confirm.aceptar"),
    peligro: true,
    icono: "keyRound",
  });
  if (!ok) return;
  try {
    await api(`/proveedores/${id}`, { method: "PUT", body: JSON.stringify({ api_key: null }) });
    toast(t("prov.key_limpiada"));
    await recargarProveedores();
  } catch (e) { toast(tError(e.message), true); }
}

async function borrarProveedor(id, nombre) {
  const proveedor = proveedoresCargados.find(p => String(p.id) === String(id));
  if (proveedor?.roles?.includes("acciones")) {
    toast(t("err.no_borrar_clasificador"), true);
    return;
  }
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("prov.confirm_borrar", { nombre }),
    detalle: t("confirm.irreversible"),
    confirmar: t("ui.eliminar"),
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  const proveedorActual = proveedoresCargados.find(p => String(p.id) === String(id));
  if (proveedorActual?.roles?.includes("acciones")) {
    toast(t("err.no_borrar_clasificador"), true);
    return;
  }
  try {
    await api(`/proveedores/${id}`, { method: "DELETE" });
    toast(t("prov.borrado"));
    await recargarProveedores();
  } catch (e) { toast(tError(e.message), true); }
}

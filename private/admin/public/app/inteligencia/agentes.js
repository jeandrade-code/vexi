// ==================================================================
// AGENTES — sección del panel
// ==================================================================
var agentesTab = "agentes";
var agentesIntervalo = null;
var agentesEditar = null;
var agentesPlantilla = null;
var agentesPasosTarea = null;
var agentesFormularioAbierto = false;

// Módulos del sistema

// Perfiles de agente preconfigurados (para modo sencillo)
var perfilesAgente = null;
var perfilActual = null;

function _agentesNivelBadge(nivel) {
  const nombres = { 0: "L0", 1: "L1", 2: "L2", 3: "L3" };
  const clases = { 0: "status-pill", 1: "status-pill warn", 2: "status-pill warn", 3: "status-pill warn" };
  return `<span class="${clases[nivel] || "status-pill"}">${nombres[nivel] || nivel}</span>`;
}

function _agentesTabBtn(id, label) {
  const activo = agentesTab === id;
  return `<button type="button" class="chip ${activo ? "active" : ""}" id="agentes-tab-${id}" role="tab" aria-selected="${activo ? "true" : "false"}" aria-controls="agentes-body" tabindex="${activo ? "0" : "-1"}" data-agentes-tab="${id}">${esc(t(label))}</button>`;
}

function _agentesTabs() {
  const el = document.getElementById("agentes-tabs");
  if (!el) return;
  el.setAttribute("role", "tablist");
  el.innerHTML = [
    _agentesTabBtn("agentes", "agentes.tab.agentes"),
    _agentesTabBtn("tareas", "agentes.tab.tareas"),
    _agentesTabBtn("aprobaciones", "agentes.tab.aprobaciones"),
    _agentesTabBtn("workspaces", "agentes.tab.workspaces"),
    _agentesTabBtn("herramientas", "agentes.tab.herramientas"),
  ].join("");
  const panel = document.getElementById("agentes-body");
  if (panel) {
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `agentes-tab-${agentesTab}`);
  }
  el.querySelectorAll("[data-agentes-tab]").forEach((btn) => {
    btn.onclick = () => {
      agentesTab = btn.getAttribute("data-agentes-tab");
      el.querySelectorAll("[data-agentes-tab]").forEach((tab) => {
        const seleccionado = tab === btn;
        tab.setAttribute("aria-selected", seleccionado ? "true" : "false");
        tab.setAttribute("tabindex", seleccionado ? "0" : "-1");
      });
      if (panel) panel.setAttribute("aria-labelledby", `agentes-tab-${agentesTab}`);
      agentesEditar = null;
      agentesPlantilla = null;
      agentesPasosTarea = null;
      agentesFormularioAbierto = false;
      _agentesTabs();
      const tabSeleccionada = document.getElementById(`agentes-tab-${agentesTab}`);
      tabSeleccionada?.focus();
      tabSeleccionada?.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" });
      _agentesRefresh();
    };
  });
  el.onkeydown = event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const tabs = Array.from(el.querySelectorAll("[data-agentes-tab]"));
    const actual = tabs.indexOf(document.activeElement);
    if (actual < 0) return;
    event.preventDefault();
    let siguiente = actual;
    if (event.key === "ArrowLeft") siguiente = (actual - 1 + tabs.length) % tabs.length;
    if (event.key === "ArrowRight") siguiente = (actual + 1) % tabs.length;
    if (event.key === "Home") siguiente = 0;
    if (event.key === "End") siguiente = tabs.length - 1;
    tabs[siguiente].click();
  };
}

async function vistaAgentes() {
  setView(t("agentes.title"), t("agentes.lede"), `
    <div class="panel-card agentes-service-card">
      <div class="panel-card-head">
        <div>
          <h2 class="panel-card-title">${esc(t("agentes.servicio.title"))}</h2>
          <div class="panel-card-sub" id="agentes-servicio-estado">${esc(t("agentes.servicio.consultando"))}</div>
        </div>
        <div class="table-actions agentes-service-actions" id="agentes-servicio-acciones"></div>
      </div>
    </div>
    <div class="chip-row agentes-tabs" id="agentes-tabs" role="tablist" aria-label="${esc(t("agentes.title"))}"></div>
    <div id="agentes-body" role="tabpanel"></div>
  `);

  _agentesTabs();
  await _agentesRefresh();

  if (agentesIntervalo) clearInterval(agentesIntervalo);
  agentesIntervalo = setInterval(() => {
    if (seccionActual === "agentes") _agentesRefresh(true);
  }, 5000);
}

async function _agentesRefresh(silencioso) {
  const body = document.getElementById("agentes-body");
  if (!body) return;

  let estado;
  try {
    estado = await api("/agentes/servicio");
  } catch (e) {
    estado = { activo: false, error: e.message };
  }

  const estadoEl = document.getElementById("agentes-servicio-estado");
  const accionesEl = document.getElementById("agentes-servicio-acciones");
  if (estadoEl) {
    estadoEl.innerHTML = estado.activo
      ? `<span class="status-pill"><span class="d"></span>${esc(t("agentes.servicio.activo"))}</span>
         <span class="agentes-service-summary">${esc(t("agentes.servicio.resumen", {
           agentes: estado.agentes ?? 0,
           tareas: estado.tareas ?? 0,
           aprobaciones: estado.aprobaciones_pendientes ?? 0,
         }))}</span>`
      : `<span class="status-pill warn"><span class="d"></span>${esc(t("agentes.servicio.inactivo"))}</span>
         <span class="agentes-service-summary">${esc(estado.error || "")}</span>`;
  }
  if (accionesEl) {
    accionesEl.innerHTML = estado.activo
      ? `<button type="button" class="btn btn-outline btn-xs" id="agentes-btn-refrescar">${icon("refresh")}${esc(t("agentes.servicio.refrescar"))}</button>
         <button type="button" class="btn btn-danger btn-xs" id="agentes-btn-detener">${esc(t("agentes.servicio.detener"))}</button>`
      : `<button type="button" class="btn btn-primary btn-xs" id="agentes-btn-iniciar">${icon("play")}${esc(t("agentes.servicio.iniciar"))}</button>`;
    document.getElementById("agentes-btn-refrescar")?.addEventListener("click", () => _agentesRefresh());
    document.getElementById("agentes-btn-iniciar")?.addEventListener("click", _agentesIniciarServicio);
    document.getElementById("agentes-btn-detener")?.addEventListener("click", _agentesDetenerServicio);
  }

  if (!estado.activo) {
    body.innerHTML = `<div class="panel-card agentes-offline-card">
      <h2 class="panel-card-title">${esc(t("agentes.servicio.off_title"))}</h2>
      <div class="panel-card-sub">${esc(t("agentes.servicio.off_sub"))}</div>
    </div>`;
    return;
  }

  // No pisar un formulario mientras el usuario escribe. Tampoco se
  // reemplaza el cuerpo si el foco está en otro control: el nodo que lo
  // contiene dejaría de existir y el teclado perdería su punto de partida.
  const activo = document.activeElement;
  const editando = activo && body.contains(activo)
    && activo.matches('input, textarea, select, button, a, summary, [tabindex]');
  if (silencioso && (agentesFormularioAbierto || editando)) return;

  try {
    if (agentesTab === "agentes") await _agentesVistaAgentes(body);
    else if (agentesTab === "tareas") await _agentesVistaTareas(body);
    else if (agentesTab === "aprobaciones") await _agentesVistaAprobaciones(body);
    else if (agentesTab === "workspaces") await _agentesVistaWorkspaces(body);
    else if (agentesTab === "herramientas") await _agentesVistaHerramientas(body);
  } catch (e) {
    if (!silencioso) {
      body.innerHTML = `<div class="panel-card"><h2 class="panel-card-title">${esc(t("agentes.error"))}</h2>
        <div class="panel-card-sub">${esc(e.message)}</div></div>`;
    }
  }
}

async function _agentesIniciarServicio() {
  const btn = document.getElementById("agentes-btn-iniciar");
  if (btn) { btn.disabled = true; btn.textContent = t("agentes.servicio.iniciando"); }
  try {
    await api("/agentes/servicio/iniciar", { method: "POST" });
    toast(t("agentes.servicio.iniciado"));
  } catch (e) {
    toast(tError(e.message), true);
  }
  await _agentesRefresh();
}

async function _agentesDetenerServicio() {
  const ok = await confirmarAccion({
    titulo: t("agentes.servicio.detener") || t("confirm.titulo"),
    mensaje: t("agentes.servicio.confirmar_detener"),
    confirmar: t("confirm.aceptar"),
    icono: "stopCircle",
  });
  if (!ok) return;
  try {
    await api("/agentes/servicio/detener", { method: "POST" });
    toast(t("agentes.servicio.detenido"));
  } catch (e) {
    toast(tError(e.message), true);
  }
  await _agentesRefresh();
}

// ────────────────────────────────────────────────────────────
// AGENTES
// ────────────────────────────────────────────────────────────
async function _agentesVistaAgentes(body) {
  const [rAgentes, rWorkspaces, rHerramientas, rProveedores, rPlantillas] = await Promise.all([
    api("/agentes/agentes"),
    api("/agentes/workspaces"),
    api("/agentes/herramientas"),
    api("/agentes/proveedores"),
    api("/agentes/plantillas"),
  ]);

  const agentes = rAgentes.agentes || [];
  const workspaces = rWorkspaces.workspaces || [];
  const herramientas = rHerramientas.herramientas || [];
  const proveedores = (rProveedores.proveedores || []).filter((p) => p.activo);
  const plantillas = rPlantillas.plantillas || [];

  const filas = agentes.map((a) => `
    <tr>
      <th scope="row" data-label="${esc(t("agentes.col.nombre"))}"><strong>${esc(a.nombre)}</strong><div class="panel-card-sub">${esc(a.descripcion || "")}</div></th>
      <td data-label="${esc(t("agentes.col.modo"))}">${a.modo === "escritura" ? `<span class="status-pill warn">${esc(t("agentes.modo.escritura"))}</span>` : `<span class="status-pill">${esc(t("agentes.modo.lectura"))}</span>`}</td>
      <td data-label="${esc(t("agentes.col.workspace"))}">${esc(a.workspace_nombre || t("agentes.sin_workspace"))}</td>
      <td data-label="${esc(t("agentes.col.herramientas"))}">${esc(a.total_herramientas ?? 0)}</td>
      <td data-label="${esc(t("agentes.col.estado"))}">${a.activo ? `<span class="status-pill">${esc(t("agentes.activo"))}</span>` : `<span class="status-pill warn">${esc(t("agentes.inactivo"))}</span>`}</td>
      <td class="agentes-table-actions-cell" data-label="${esc(t("prov.table.acciones"))}"><div class="table-actions">
        <button type="button" class="btn btn-outline btn-xs" data-agente-editar="${a.id}" aria-label="${esc(`${t("agentes.editar")}: ${a.nombre}`)}">${icon("pencil")}${esc(t("agentes.editar"))}</button>
        <button type="button" class="btn btn-danger btn-xs" data-agente-borrar="${a.id}" aria-label="${esc(t("ui.borrar_agente", { nombre: a.nombre }))}">${icon("trash")}</button>
      </div></td>
    </tr>
  `).join("");

  const plantillasHtml = plantillas.length
    ? `<div class="chip-row agentes-template-list">
        ${plantillas.map((p) => `<button type="button" class="chip" data-agente-plantilla="${esc(p.id)}">+ ${esc(p.nombre)}</button>`).join("")}
      </div>`
    : "";

  body.innerHTML = `
    <div class="panel-card agentes-section-card">
      <div class="panel-card-head">
        <div>
          <h2 class="panel-card-title">${esc(t("agentes.agentes.title"))}</h2>
          <div class="panel-card-sub">${esc(t("agentes.agentes.sub"))}</div>
        </div>
        <button type="button" class="btn btn-primary" id="agentes-btn-nuevo">${icon("plus")}${esc(t("agentes.agentes.nuevo"))}</button>
      </div>
      ${plantillasHtml}
      <div class="inline-panel ${agentesEditar || agentesPlantilla ? "open" : ""}" id="agentes-form-wrap"></div>
    </div>
    <div class="table-wrap agentes-table-wrap" role="region" aria-labelledby="agentes-agents-caption" tabindex="0">
      <table class="responsive agentes-table agentes-table--agents">
        <caption class="agentes-table-caption" id="agentes-agents-caption">${esc(t("agentes.agentes.title"))}</caption>
        <thead><tr>
          <th scope="col">${esc(t("agentes.col.nombre"))}</th>
          <th scope="col">${esc(t("agentes.col.modo"))}</th>
          <th scope="col">${esc(t("agentes.col.workspace"))}</th>
          <th scope="col">${esc(t("agentes.col.herramientas"))}</th>
          <th scope="col">${esc(t("agentes.col.estado"))}</th>
          <th scope="col">${esc(t("prov.table.acciones"))}</th>
        </tr></thead>
        <tbody>${filas || `<tr><td class="agentes-table-empty" colspan="6">${esc(t("agentes.agentes.vacio"))}</td></tr>`}</tbody>
      </table>
    </div>
  `;

  document.getElementById("agentes-btn-nuevo").onclick = () => {
    agentesEditar = null;
    agentesPlantilla = null;
    agentesFormularioAbierto = true;
    _agentesFormulario(null, { workspaces, herramientas, proveedores });
  };
  body.querySelectorAll("[data-agente-plantilla]").forEach((btn) => {
    btn.onclick = () => {
      const id = btn.getAttribute("data-agente-plantilla");
      agentesPlantilla = plantillas.find((p) => p.id === id) || null;
      agentesEditar = null;
      agentesFormularioAbierto = true;
      _agentesFormulario(null, { workspaces, herramientas, proveedores, plantilla: agentesPlantilla });
    };
  });
  body.querySelectorAll("[data-agente-editar]").forEach((btn) => {
    btn.onclick = async () => {
      try {
        const r = await api(`/agentes/agentes/${btn.getAttribute("data-agente-editar")}`);
        agentesEditar = r.agente;
        agentesPlantilla = null;
        agentesFormularioAbierto = true;
        _agentesFormulario(agentesEditar, { workspaces, herramientas, proveedores });
      } catch (e) { toast(tError(e.message), true); }
    };
  });
  body.querySelectorAll("[data-agente-borrar]").forEach((btn) => {
    btn.onclick = async () => {
      const ok = await confirmarAccion({
        titulo: t("confirm.titulo_peligro"),
        mensaje: t("agentes.confirmar_borrar"),
        detalle: t("confirm.irreversible"),
        confirmar: t("ui.eliminar"),
        peligro: true,
        icono: "trash",
      });
      if (!ok) return;
      try {
        await api(`/agentes/agentes/${btn.getAttribute("data-agente-borrar")}`, { method: "DELETE" });
        toast(t("agentes.borrado"));
        _agentesRefresh();
      } catch (e) { toast(tError(e.message), true); }
    };
  });

  if (agentesFormularioAbierto) {
    _agentesFormulario(agentesEditar, { workspaces, herramientas, proveedores, plantilla: agentesPlantilla });
  }
}

function _agentesFormulario(agente, { workspaces, herramientas, proveedores, plantilla }) {
  const wrap = document.getElementById("agentes-form-wrap");
  if (!wrap) return;
  wrap.classList.add("open");
  agentesFormularioAbierto = true;

  const base = agente || {};
  const p = plantilla || {};
  const nombre = base.nombre || p.nombre || "";
  const descripcion = base.descripcion || p.descripcion || "";
  const modo = base.modo || p.modo || "solo_lectura";
  const workspaceId = base.workspace_id ?? "";
  const maxPasos = base.max_pasos ?? p.max_pasos ?? 25;
  const maxPreguntas = base.max_preguntas ?? p.max_preguntas ?? 5;
  const aprobacion = base.requiere_aprobacion_nivel ?? p.requiere_aprobacion_nivel ?? 3;
  const planObligatorio = base.plan_obligatorio ?? p.plan_obligatorio ?? 0;
  const datosSensibles = base.permite_datos_sensibles ?? p.permite_datos_sensibles ?? 0;
  const porVoz = base.iniciable_por_voz ?? p.iniciable_por_voz ?? 0;

  const seleccionadas = new Set(base.herramientas || p.herramientas || []);
  const toolChecks = herramientas.map((h, indice) => `
    <div class="agentes-option-item">
      <label class="agentes-option" for="agente-tool-${indice}">
        <input type="checkbox" id="agente-tool-${indice}" name="herramientas" value="${esc(h.nombre)}" data-tool="${esc(h.nombre)}" ${seleccionadas.has(h.nombre) ? "checked" : ""}>
        <span class="agentes-tool-copy">${_agentesNivelBadge(h.nivel)} <code>${esc(h.nombre)}</code></span>
      </label>
    </div>
  `).join("");

  const provSeleccionados = new Map((base.proveedores || []).map((x) => [Number(x.proveedor_id), x]));
  const provRows = proveedores.map((prov) => {
    const sel = provSeleccionados.get(Number(prov.id));
    const providerId = esc(prov.id);
    return `<div class="agentes-provider-row">
      <label class="agentes-provider-select" for="agente-prov-${providerId}">
        <input type="checkbox" id="agente-prov-${providerId}" name="proveedores" value="${providerId}" data-prov="${providerId}" ${sel ? "checked" : ""}>
        <span class="agentes-provider-copy" id="agente-prov-name-${providerId}"><strong>${esc(prov.nombre)}</strong> <span class="panel-card-sub">${esc(prov.modelo)}</span></span>
      </label>
      <label class="agentes-visually-hidden" for="agente-prov-modelo-${providerId}">${esc(t("agentes.form.modelo_opcional"))}: ${esc(prov.nombre)}</label>
      <input class="input mono agentes-provider-model" id="agente-prov-modelo-${providerId}" name="modelo_proveedor_${providerId}" data-prov-modelo="${providerId}" placeholder="${esc(t("agentes.form.modelo_opcional"))}" value="${esc(sel?.modelo || "")}" aria-describedby="agente-prov-name-${providerId}" autocomplete="off" spellcheck="false">
    </div>`;
  }).join("") || `<div class="agentes-empty-option">${esc(t("agentes.form.sin_proveedores"))}</div>`;

  const promptEs = base.prompts?.es || p.prompt || "";
  const promptEn = base.prompts?.en || "";
  const comandos = (base.comandos || []).map((c) => `${c.ejecutable}|${c.patron_args}|${c.nivel}`).join("\n");

  wrap.innerHTML = `
    <form class="agentes-form" id="agente-form" aria-labelledby="agente-form-title">
      <h3 class="panel-card-title agentes-form-title" id="agente-form-title">${esc(agente ? t("agentes.form.editar") : t("agentes.form.nuevo"))}</h3>
      <div class="field-row">
        <div class="field"><label for="agente-nombre">${esc(t("agentes.form.nombre"))}</label><input class="input" id="agente-nombre" name="nombre" value="${esc(nombre)}" placeholder="revisor-codigo" autocomplete="off"></div>
        <div class="field"><label for="agente-modo">${esc(t("agentes.form.modo"))}</label>
          <select class="input" id="agente-modo" name="modo">
            <option value="solo_lectura" ${modo === "solo_lectura" ? "selected" : ""}>${esc(t("agentes.modo.lectura"))}</option>
            <option value="escritura" ${modo === "escritura" ? "selected" : ""}>${esc(t("agentes.modo.escritura"))}</option>
          </select>
        </div>
        <div class="field"><label for="agente-workspace">${esc(t("agentes.form.workspace"))}</label>
          <select class="input" id="agente-workspace" name="workspace_id">
            <option value="">${esc(t("agentes.sin_workspace"))}</option>
            ${workspaces.map((w) => `<option value="${w.id}" ${String(workspaceId) === String(w.id) ? "selected" : ""}>${esc(w.nombre)} — ${esc(w.ruta_absoluta)}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="field"><label for="agente-descripcion">${esc(t("agentes.form.descripcion"))}</label><input class="input" id="agente-descripcion" name="descripcion" value="${esc(descripcion)}" autocomplete="off"></div>
      <div class="field-row">
        <div class="field"><label for="agente-max-pasos">${esc(t("agentes.form.max_pasos"))}</label><input class="input" type="number" min="1" inputmode="numeric" id="agente-max-pasos" name="max_pasos" value="${esc(maxPasos)}"></div>
        <div class="field"><label for="agente-max-preguntas">${esc(t("agentes.form.max_preguntas"))}</label><input class="input" type="number" min="0" inputmode="numeric" id="agente-max-preguntas" name="max_preguntas" value="${esc(maxPreguntas)}"></div>
        <div class="field"><label for="agente-aprobacion">${esc(t("agentes.form.aprobacion"))}</label><input class="input" type="number" min="0" max="3" inputmode="numeric" id="agente-aprobacion" name="requiere_aprobacion_nivel" value="${esc(aprobacion)}"></div>
      </div>
      <div class="field-row agentes-check-grid">
        <div class="field"><label class="agentes-check-option" for="agente-plan"><input type="checkbox" id="agente-plan" name="plan_obligatorio" ${planObligatorio ? "checked" : ""}> <span>${esc(t("agentes.form.plan"))}</span></label></div>
        <div class="field"><label class="agentes-check-option" for="agente-sensibles"><input type="checkbox" id="agente-sensibles" name="permite_datos_sensibles" ${datosSensibles ? "checked" : ""}> <span>${esc(t("agentes.form.sensibles"))}</span></label></div>
        <div class="field"><label class="agentes-check-option" for="agente-voz"><input type="checkbox" id="agente-voz" name="iniciable_por_voz" ${porVoz ? "checked" : ""}> <span>${esc(t("agentes.form.voz"))}</span></label></div>
        <div class="field"><label class="agentes-check-option" for="agente-activo"><input type="checkbox" id="agente-activo" name="activo" ${base.activo !== 0 ? "checked" : ""}> <span>${esc(t("agentes.form.activo"))}</span></label></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="agente-prompt-es">${esc(t("agentes.form.prompt_es"))}</label><textarea class="input mono" id="agente-prompt-es" name="prompt_es" rows="7">${esc(promptEs)}</textarea></div>
        <div class="field"><label for="agente-prompt-en">${esc(t("agentes.form.prompt_en"))}</label><textarea class="input mono" id="agente-prompt-en" name="prompt_en" rows="7">${esc(promptEn)}</textarea></div>
      </div>
      <div class="field-row">
        <fieldset class="field agentes-choice-field">
          <legend>${esc(t("agentes.form.herramientas"))}</legend>
          <div class="agentes-choice-scroll"><div class="agentes-option-list">${toolChecks}</div></div>
        </fieldset>
        <fieldset class="field agentes-choice-field">
          <legend>${esc(t("agentes.form.proveedores"))}</legend>
          <div class="agentes-choice-scroll"><div class="agentes-provider-list">${provRows}</div></div>
        </fieldset>
      </div>
      <div class="field"><label for="agente-comandos">${esc(t("agentes.form.comandos"))}</label><textarea class="input mono" id="agente-comandos" name="comandos" rows="3" placeholder="git|status *|2" aria-describedby="agente-comandos-hint">${esc(comandos)}</textarea><div class="hint" id="agente-comandos-hint">${esc(t("agentes.form.comandos_hint"))}</div></div>
      <div class="table-actions agentes-form-actions">
        <button type="submit" class="btn btn-primary" id="agente-guardar">${esc(t("agentes.guardar"))}</button>
        <button type="button" class="btn btn-outline" id="agente-cancelar">${esc(t("agentes.cancelar"))}</button>
      </div>
    </form>
  `;

  document.getElementById("agente-form")?.addEventListener("submit", event => {
    event.preventDefault();
    _agentesGuardar(agente?.id || null);
  });
  document.getElementById("agente-cancelar").onclick = () => {
    agentesEditar = null;
    agentesPlantilla = null;
    agentesFormularioAbierto = false;
    wrap.classList.remove("open");
    wrap.innerHTML = "";
    _agentesRefresh();
  };
}

async function _agentesGuardar(id) {
  const val = (sel) => document.getElementById(sel)?.value ?? "";
  const chk = (sel) => !!document.getElementById(sel)?.checked;
  const herramientas = Array.from(document.querySelectorAll("[data-tool]:checked")).map((x) => x.getAttribute("data-tool"));
  const proveedores = Array.from(document.querySelectorAll("[data-prov]:checked")).map((x) => {
    const pid = x.getAttribute("data-prov");
    const modelo = document.querySelector(`[data-prov-modelo="${pid}"]`)?.value || null;
    return { proveedor_id: Number(pid), modelo, rol: "principal", orden: 0 };
  });
  // El parser no debe adivinar: una línea mal formada se descarta y se
  // avisa. El nivel 0..3 se respeta tal cual (antes 0/1 se convertían en 2).
  let comandosIgnorados = 0;
  const comandos = val("agente-comandos").split(/\r?\n/).map((linea) => {
    if (!linea.trim()) return null;
    const [ejecutable, patron_args, nivel] = linea.split("|").map((s) => s?.trim());
    const n = Number(nivel);
    if (!ejecutable || !Number.isInteger(n) || n < 0 || n > 3) {
      comandosIgnorados += 1;
      return null;
    }
    return { ejecutable, patron_args: patron_args || "*", nivel: n };
  }).filter(Boolean);
  if (comandosIgnorados) {
    toast(t("agentes.comandos_ignorados", { n: comandosIgnorados }), true);
  }

  // `Number(x) || defecto` convertía un 0 válido en el valor por defecto.
  const numeroO = (selector, defecto) => {
    const n = Number(val(selector));
    return Number.isFinite(n) ? n : defecto;
  };

  const body = {
    nombre: val("agente-nombre").trim(),
    descripcion: val("agente-descripcion").trim(),
    modo: val("agente-modo"),
    workspace_id: val("agente-workspace") ? Number(val("agente-workspace")) : null,
    max_pasos: numeroO("agente-max-pasos", 25),
    max_preguntas: numeroO("agente-max-preguntas", 5),
    requiere_aprobacion_nivel: numeroO("agente-aprobacion", 0),
    plan_obligatorio: chk("agente-plan") ? 1 : 0,
    permite_datos_sensibles: chk("agente-sensibles") ? 1 : 0,
    iniciable_por_voz: chk("agente-voz") ? 1 : 0,
    activo: chk("agente-activo") ? 1 : 0,
    prompts: { es: val("agente-prompt-es"), en: val("agente-prompt-en") },
    herramientas,
    proveedores,
    comandos,
  };

  try {
    if (id) await api(`/agentes/agentes/${id}`, { method: "PUT", body: JSON.stringify(body) });
    else await api("/agentes/agentes", { method: "POST", body: JSON.stringify(body) });
    toast(t("agentes.guardado"));
    agentesEditar = null;
    agentesPlantilla = null;
    agentesFormularioAbierto = false;
    _agentesRefresh();
  } catch (e) {
    toast(tError(e.message), true);
  }
}

// ────────────────────────────────────────────────────────────
// TAREAS
// ────────────────────────────────────────────────────────────
async function _agentesVistaTareas(body) {
  const [rAgentes, rWorkspaces, rTareas] = await Promise.all([
    api("/agentes/agentes"),
    api("/agentes/workspaces"),
    api("/agentes/tareas?limite=100"),
  ]);
  const agentes = (rAgentes.agentes || []).filter((a) => a.activo);
  const workspaces = rWorkspaces.workspaces || [];
  const tareas = rTareas.tareas || [];

  const opcionesAgente = agentes.map((a) => `<option value="${a.id}">${esc(a.nombre)} (${esc(a.modo)})</option>`).join("");
  const filas = tareas.map((tarea) => `
    <tr>
      <th scope="row" data-label="#">#${tarea.id}</th>
      <td data-label="${esc(t("agentes.tareas.agente"))}">${esc(tarea.agente_nombre || tarea.agente_id)}</td>
      <td data-label="${esc(t("agentes.tareas.objetivo"))}">${esc(String(tarea.objetivo || "").slice(0, 100))}</td>
      <td data-label="${esc(t("agentes.col.estado"))}"><span class="status-pill ${tarea.estado === "fallida" || tarea.estado === "cancelada" ? "warn" : ""}">${esc(tarea.estado)}</span></td>
      <td data-label="${esc(t("agentes.tareas.creada"))}">${esc(tarea.creado_en || "")}</td>
      <td class="agentes-table-actions-cell" data-label="${esc(t("prov.table.acciones"))}"><div class="table-actions">
        <button type="button" class="btn btn-outline btn-xs" data-tarea-ver="${tarea.id}" aria-label="${esc(`${t("agentes.tareas.ver")}: ${tarea.agente_nombre || tarea.agente_id} (#${tarea.id})`)}">${esc(t("agentes.tareas.ver"))}</button>
        ${["en_cola", "ejecutando", "esperando_aprobacion", "esperando_plan", "esperando_agente"].includes(tarea.estado)
          ? `<button type="button" class="btn btn-danger btn-xs" data-tarea-cancelar="${tarea.id}" aria-label="${esc(`${t("agentes.tareas.cancelar")}: ${tarea.agente_nombre || tarea.agente_id} (#${tarea.id})`)}">${esc(t("agentes.tareas.cancelar"))}</button>` : ""}
      </div></td>
    </tr>
  `).join("");

  body.innerHTML = `
    <div class="panel-card agentes-section-card">
      <div class="panel-card-head">
        <div>
          <h2 class="panel-card-title">${esc(t("agentes.tareas.title"))}</h2>
          <div class="panel-card-sub">${esc(t("agentes.tareas.sub"))}</div>
        </div>
      </div>
      <form class="agentes-create-form" id="tarea-form" aria-label="${esc(t("agentes.tareas.title"))}">
        <div class="field-row agentes-task-fields">
          <div class="field"><label for="tarea-agente">${esc(t("agentes.tareas.agente"))}</label><select class="input" id="tarea-agente" name="agente_id">${opcionesAgente}</select></div>
          <div class="field"><label for="tarea-workspace">${esc(t("agentes.tareas.workspace"))}</label>
            <select class="input" id="tarea-workspace" name="workspace_id"><option value="">${esc(t("agentes.tareas.workspace_agente"))}</option>
              ${workspaces.map((w) => `<option value="${w.id}">${esc(w.nombre)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="field"><label for="tarea-objetivo">${esc(t("agentes.tareas.objetivo"))}</label><textarea class="input" id="tarea-objetivo" name="objetivo" rows="3" placeholder="${esc(t("agentes.tareas.objetivo_ph"))}"></textarea></div>
        <button type="submit" class="btn btn-primary" id="tarea-crear">${icon("play")}${esc(t("agentes.tareas.lanzar"))}</button>
      </form>
    </div>
    <div class="table-wrap agentes-table-wrap" role="region" aria-labelledby="agentes-tasks-caption" tabindex="0">
      <table class="responsive agentes-table agentes-table--tasks">
        <caption class="agentes-table-caption" id="agentes-tasks-caption">${esc(t("agentes.tareas.title"))}</caption>
        <thead><tr><th scope="col">#</th><th scope="col">${esc(t("agentes.tareas.agente"))}</th><th scope="col">${esc(t("agentes.tareas.objetivo"))}</th><th scope="col">${esc(t("agentes.col.estado"))}</th><th scope="col">${esc(t("agentes.tareas.creada"))}</th><th scope="col">${esc(t("prov.table.acciones"))}</th></tr></thead>
        <tbody>${filas || `<tr><td class="agentes-table-empty" colspan="6">${esc(t("agentes.tareas.vacio"))}</td></tr>`}</tbody>
      </table>
    </div>
    <div id="tarea-detalle" class="agentes-task-detail"></div>
  `;

  document.getElementById("tarea-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    const agenteId = Number(document.getElementById("tarea-agente").value);
    const objetivo = document.getElementById("tarea-objetivo").value.trim();
    if (!agenteId || !objetivo) return toast(t("agentes.tareas.faltan_datos"), true);
    const workspace = document.getElementById("tarea-workspace").value;
    try {
      await api("/agentes/tareas", {
        method: "POST",
        body: JSON.stringify({
          agente_id: agenteId,
          objetivo,
          workspace_id: workspace ? Number(workspace) : null,
        }),
      });
      toast(t("agentes.tareas.lanzada"));
      _agentesRefresh();
    } catch (e) { toast(tError(e.message), true); }
  });

  body.querySelectorAll("[data-tarea-ver]").forEach((btn) => {
    btn.onclick = () => _agentesVerPasos(Number(btn.getAttribute("data-tarea-ver")));
  });
  body.querySelectorAll("[data-tarea-cancelar]").forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/agentes/tareas/${btn.getAttribute("data-tarea-cancelar")}/cancelar`, { method: "POST" });
        toast(t("agentes.tareas.cancelada"));
        _agentesRefresh();
      } catch (e) { toast(tError(e.message), true); }
    };
  });

  if (agentesPasosTarea) _agentesVerPasos(agentesPasosTarea);
}

async function _agentesVerPasos(tareaId) {
  agentesPasosTarea = tareaId;
  const el = document.getElementById("tarea-detalle");
  if (!el) return;
  try {
    const r = await api(`/agentes/tareas/${tareaId}`);
    const tarea = r.tarea;
    const pasos = r.pasos || [];
    const filas = pasos.map((p) => `
      <tr>
        <th scope="row" data-label="#">${p.numero}</th>
        <td data-label="${esc(t("agentes.pasos.herramienta"))}">${esc(p.herramienta || "—")}</td>
        <td data-label="${esc(t("agentes.pasos.modelo"))}">${esc(p.proveedor_usado || "")}<br><span class="panel-card-sub">${esc(p.modelo || "")}</span></td>
        <td data-label="${esc(t("agentes.pasos.estado"))}">${p.ok === 0 ? `<span class="status-pill warn">${esc(t("agentes.pasos.error"))}</span>` : `<span class="status-pill">ok</span>`}</td>
        <td data-label="${esc(t("agentes.pasos.detalle"))}"><details><summary>${esc(t("agentes.pasos.detalle"))}</summary><pre class="mono agentes-code-block">${esc(p.args || "")}\n\n${esc(p.resultado || p.error || "")}</pre></details></td>
      </tr>
    `).join("");

    el.innerHTML = `<div class="panel-card">
      <div class="panel-card-head">
        <div><h2 class="panel-card-title">${esc(t("agentes.pasos.title", { id: tareaId }))}</h2>
        <div class="panel-card-sub">${esc(tarea.objetivo || "")}</div></div>
        <span class="status-pill">${esc(tarea.estado)}</span>
      </div>
      <div class="table-wrap agentes-table-wrap agentes-detail-table" role="region" aria-labelledby="agentes-steps-caption" tabindex="0">
        <table class="responsive agentes-table agentes-table--steps">
          <caption class="agentes-table-caption" id="agentes-steps-caption">${esc(t("agentes.pasos.title", { id: tareaId }))}</caption>
          <thead><tr><th scope="col">#</th><th scope="col">${esc(t("agentes.pasos.herramienta"))}</th><th scope="col">${esc(t("agentes.pasos.modelo"))}</th><th scope="col">${esc(t("agentes.pasos.estado"))}</th><th scope="col">${esc(t("agentes.pasos.detalle"))}</th></tr></thead>
          <tbody>${filas || `<tr><td class="agentes-table-empty" colspan="5">${esc(t("agentes.pasos.vacio"))}</td></tr>`}</tbody>
        </table>
      </div>
      ${tarea.resumen_final ? `<section class="agentes-task-summary" aria-labelledby="agentes-summary-title"><h3 class="agentes-summary-title" id="agentes-summary-title">${esc(t("agentes.pasos.resumen"))}</h3><pre class="mono agentes-summary-content">${esc(tarea.resumen_final)}</pre></section>` : ""}
    </div>`;
  } catch (e) {
    el.innerHTML = `<div class="panel-card"><div class="panel-card-sub">${esc(e.message)}</div></div>`;
  }
}

// ────────────────────────────────────────────────────────────
// APROBACIONES
// ────────────────────────────────────────────────────────────
async function _agentesVistaAprobaciones(body) {
  const r = await api("/agentes/aprobaciones?estado=pendiente");
  const aprobaciones = r.aprobaciones || [];
  const filas = aprobaciones.map((a) => `
    <tr>
      <th scope="row" data-label="#">#${a.id}</th>
      <td data-label="${esc(t("agentes.tareas.agente"))}">${esc(a.agente_nombre || "")}<br><span class="panel-card-sub">${esc(String(a.objetivo || "").slice(0, 80))}</span></td>
      <td data-label="${esc(t("agentes.aprobaciones.accion"))}"><code>${esc(a.accion)}</code></td>
      <td data-label="${esc(t("agentes.aprobaciones.detalle"))}"><pre class="mono agentes-code-block agentes-code-block--compact">${esc(String(a.detalle || "").slice(0, 1000))}</pre></td>
      <td class="agentes-table-actions-cell" data-label="${esc(t("prov.table.acciones"))}"><div class="table-actions">
        <button type="button" class="btn btn-primary btn-xs" data-aprobar="${a.id}" aria-label="${esc(`${t("agentes.aprobaciones.aprobar")}: ${a.agente_nombre || `#${a.id}`}`)}">${esc(t("agentes.aprobaciones.aprobar"))}</button>
        <button type="button" class="btn btn-danger btn-xs" data-rechazar="${a.id}" aria-label="${esc(`${t("agentes.aprobaciones.rechazar")}: ${a.agente_nombre || `#${a.id}`}`)}">${esc(t("agentes.aprobaciones.rechazar"))}</button>
      </div></td>
    </tr>
  `).join("");

  body.innerHTML = `<div class="panel-card">
    <h2 class="panel-card-title">${esc(t("agentes.aprobaciones.title"))}</h2>
    <div class="panel-card-sub">${esc(t("agentes.aprobaciones.sub"))}</div>
    <div class="table-wrap agentes-table-wrap agentes-detail-table" role="region" aria-labelledby="agentes-approvals-caption" tabindex="0">
      <table class="responsive agentes-table agentes-table--approvals">
        <caption class="agentes-table-caption" id="agentes-approvals-caption">${esc(t("agentes.aprobaciones.title"))}</caption>
        <thead><tr><th scope="col">#</th><th scope="col">${esc(t("agentes.tareas.agente"))}</th><th scope="col">${esc(t("agentes.aprobaciones.accion"))}</th><th scope="col">${esc(t("agentes.aprobaciones.detalle"))}</th><th scope="col">${esc(t("prov.table.acciones"))}</th></tr></thead>
        <tbody>${filas || `<tr><td class="agentes-table-empty" colspan="5">${esc(t("agentes.aprobaciones.vacio"))}</td></tr>`}</tbody>
      </table>
    </div>
  </div>`;

  const decidir = async (id, decision) => {
    try {
      await api(`/agentes/aprobaciones/${id}/decidir`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      toast(t(decision === "aprobada" ? "agentes.aprobaciones.aprobada" : "agentes.aprobaciones.rechazada"));
      _agentesRefresh();
    } catch (e) { toast(tError(e.message), true); }
  };
  body.querySelectorAll("[data-aprobar]").forEach((b) => b.onclick = () => decidir(b.getAttribute("data-aprobar"), "aprobada"));
  body.querySelectorAll("[data-rechazar]").forEach((b) => b.onclick = () => decidir(b.getAttribute("data-rechazar"), "rechazada"));
}

// ────────────────────────────────────────────────────────────
// WORKSPACES
// ────────────────────────────────────────────────────────────
async function _agentesVistaWorkspaces(body) {
  const r = await api("/agentes/workspaces");
  const workspaces = r.workspaces || [];
  const filas = workspaces.map((w) => `
    <tr>
      <th scope="row" data-label="${esc(t("agentes.workspaces.nombre"))}"><strong>${esc(w.nombre)}</strong></th>
      <td data-label="${esc(t("agentes.workspaces.ruta"))}"><code>${esc(w.ruta_absoluta)}</code></td>
      <td data-label="Git">${w.es_repo_git ? `<span class="status-pill">Git</span>` : `<span class="status-pill warn">${esc(t("agentes.workspaces.no_git"))}</span>`}</td>
      <td data-label="${esc(t("agentes.workspaces.rama"))}">${esc(w.rama_base)}</td>
      <td class="agentes-table-actions-cell" data-label="${esc(t("prov.table.acciones"))}"><button type="button" class="btn btn-danger btn-xs" data-ws-borrar="${w.id}" aria-label="${esc(t("ui.borrar_workspace", { nombre: w.nombre }))}">${icon("trash")}</button></td>
    </tr>
  `).join("");

  body.innerHTML = `
    <div class="panel-card agentes-section-card">
      <h2 class="panel-card-title">${esc(t("agentes.workspaces.title"))}</h2>
      <div class="panel-card-sub">${esc(t("agentes.workspaces.sub"))}</div>
      <form class="agentes-create-form" id="workspace-form" aria-label="${esc(t("agentes.workspaces.title"))}">
        <div class="field-row agentes-task-fields">
          <div class="field"><label for="ws-nombre">${esc(t("agentes.workspaces.nombre"))}</label><input class="input" id="ws-nombre" name="nombre" placeholder="mi-proyecto" autocomplete="off"></div>
          <div class="field"><label for="ws-ruta">${esc(t("agentes.workspaces.ruta"))}</label><input class="input mono" id="ws-ruta" name="ruta_absoluta" placeholder="${esc(t("agentes.workspaces.ruta_ph"))}" autocomplete="off" spellcheck="false"></div>
          <div class="field"><label for="ws-rama">${esc(t("agentes.workspaces.rama"))}</label><input class="input" id="ws-rama" name="rama_base" value="main" autocomplete="off" spellcheck="false"></div>
        </div>
        <button type="submit" class="btn btn-primary" id="ws-crear">${icon("plus")}${esc(t("agentes.workspaces.crear"))}</button>
      </form>
    </div>
    <div class="table-wrap agentes-table-wrap" role="region" aria-labelledby="agentes-workspaces-caption" tabindex="0">
      <table class="responsive agentes-table agentes-table--workspaces">
        <caption class="agentes-table-caption" id="agentes-workspaces-caption">${esc(t("agentes.workspaces.title"))}</caption>
        <thead><tr><th scope="col">${esc(t("agentes.workspaces.nombre"))}</th><th scope="col">${esc(t("agentes.workspaces.ruta"))}</th><th scope="col">Git</th><th scope="col">${esc(t("agentes.workspaces.rama"))}</th><th scope="col">${esc(t("prov.table.acciones"))}</th></tr></thead>
        <tbody>${filas || `<tr><td class="agentes-table-empty" colspan="5">${esc(t("agentes.workspaces.vacio"))}</td></tr>`}</tbody>
      </table>
    </div>
  `;

  document.getElementById("workspace-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    try {
      await api("/agentes/workspaces", {
        method: "POST",
        body: JSON.stringify({
          nombre: document.getElementById("ws-nombre").value.trim(),
          ruta_absoluta: document.getElementById("ws-ruta").value.trim(),
          rama_base: document.getElementById("ws-rama").value.trim() || "main",
        }),
      });
      toast(t("agentes.workspaces.creado"));
      _agentesRefresh();
    } catch (e) { toast(tError(e.message), true); }
  });
  body.querySelectorAll("[data-ws-borrar]").forEach((b) => {
    b.onclick = async () => {
      const workspace = workspaces.find((item) => String(item.id) === String(b.getAttribute("data-ws-borrar")));
      const ok = await confirmarAccion({
        titulo: workspace ? t("ui.borrar_workspace", { nombre: workspace.nombre }) : t("confirm.titulo"),
        mensaje: t("agentes.workspaces.confirmar_borrar"),
        confirmar: t("ui.eliminar"),
        peligro: false,
        icono: "trash",
      });
      if (!ok) return;
      try {
        await api(`/agentes/workspaces/${b.getAttribute("data-ws-borrar")}`, { method: "DELETE" });
        toast(t("agentes.borrado"));
        _agentesRefresh();
      } catch (e) { toast(tError(e.message), true); }
    };
  });
}

// ────────────────────────────────────────────────────────────
// HERRAMIENTAS
// ────────────────────────────────────────────────────────────
async function _agentesVistaHerramientas(body) {
  const r = await api("/agentes/herramientas");
  const herramientas = r.herramientas || [];
  const idioma = (document.documentElement.lang || "es").startsWith("en") ? "en" : "es";
  const filas = herramientas.map((h) => `
    <tr>
      <th scope="row" data-label="${esc(t("agentes.herramientas.nombre"))}"><code>${esc(h.nombre)}</code></th>
      <td data-label="${esc(t("agentes.herramientas.nivel"))}">${_agentesNivelBadge(h.nivel)}</td>
      <td data-label="${esc(t("agentes.herramientas.descripcion"))}">${esc(h.descripcion_i18n?.[idioma] || h.descripcion_i18n?.es || "")}</td>
    </tr>
  `).join("");
  body.innerHTML = `<div class="panel-card">
    <h2 class="panel-card-title">${esc(t("agentes.herramientas.title"))}</h2>
    <div class="panel-card-sub">${esc(t("agentes.herramientas.sub"))}</div>
    <div class="table-wrap agentes-table-wrap agentes-detail-table" role="region" aria-labelledby="agentes-tools-caption" tabindex="0">
      <table class="responsive agentes-table agentes-table--tools">
        <caption class="agentes-table-caption" id="agentes-tools-caption">${esc(t("agentes.herramientas.title"))}</caption>
        <thead><tr><th scope="col">${esc(t("agentes.herramientas.nombre"))}</th><th scope="col">${esc(t("agentes.herramientas.nivel"))}</th><th scope="col">${esc(t("agentes.herramientas.descripcion"))}</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
    </div>
  </div>`;
}

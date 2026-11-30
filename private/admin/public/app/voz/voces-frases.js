// ==================================================================
// VOCES Y FRASES ALUCINADAS
// ==================================================================

// ==================================================================
// VOCES
// ==================================================================
async function vistaVoces() {
  setView(t("voz.title"), t("voz.lede"), `
    <form class="inline-panel open cfg-voice-upload" id="voz-form">
      <div class="field-row">
        <div class="field">
          <label for="voz-nombre">${t("voz.form.nombre")}</label>
          <input type="text" class="input mono" id="voz-nombre" name="nombre" placeholder="${t("voz.form.nombre_placeholder")}" />
        </div>
        <div class="field">
          <label for="voz-idioma">${t("voz.form.idioma")}</label>
          <input type="text" class="input" id="voz-idioma" name="idioma" placeholder="${t("voz.form.idioma_placeholder")}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label for="voz-onnx">${t("voz.form.onnx")}</label>
          <input type="file" class="input" id="voz-onnx" name="onnx" accept=".onnx" />
        </div>
        <div class="field">
          <label for="voz-json">${t("voz.form.json")}</label>
          <input type="file" class="input" id="voz-json" name="json" accept=".json,application/json" />
        </div>
      </div>
      <div class="form-actions">
        <button type="submit" class="btn btn-primary" id="btn-subir-voz">${icon("plus")}${t("voz.btn_subir")}</button>
      </div>
    </form>
    <div class="table-wrap cfg-resource-table-wrap" role="region" tabindex="0" aria-labelledby="voz-table-caption">
      <table class="responsive cfg-resource-table cfg-voice-table">
        <caption class="visually-hidden" id="voz-table-caption">${t("voz.title")}</caption>
        <thead><tr>
          <th scope="col">${t("voz.table.voz")}</th>
          <th scope="col">${t("voz.table.idioma")}</th>
          <th scope="col">${t("voz.table.ruta")}</th>
          <th scope="col">${t("voz.table.estado")}</th>
        </tr></thead>
        <tbody id="voz-body"></tbody>
      </table>
    </div>
  `);
  document.getElementById("voz-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    subirVoz();
  });

  const filas = await api("/voces");
  const body = document.getElementById("voz-body");
  if (!body || !document.contains(body)) return;
  body.innerHTML = filas.length ? filas.map(v => `
    <tr>
      <th scope="row" data-label="${t("voz.table.voz")}" class="cfg-voice-name cfg-row-head">${esc(v.nombre)}</th>
      <td data-label="${t("voz.table.idioma")}">${esc(v.idioma || "—")}</td>
      <td data-label="${t("voz.table.ruta")}" class="cell-sub cfg-voice-path">${esc(v.ruta_onnx)}</td>
      <td data-label="${t("voz.table.estado")}">${v.activa
        ? `<span class="pill pill-sage"><span class="pill-dot" aria-hidden="true"></span>${t("voz.activa")}</span>`
        : `<button type="button" class="btn btn-ghost" data-voice-activate="${esc(v.id)}"
             aria-label="${esc(`${t("voz.activar_btn")}: ${v.nombre}`)}">${t("voz.activar_btn")}</button>`}
      </td>
    </tr>
  `).join("") : `<tr><td colspan="4">${emptyState(t("voz.empty"))}</td></tr>`;

  body.querySelectorAll("[data-voice-activate]").forEach(btn => {
    btn.addEventListener("click", () => activarVoz(btn.dataset.voiceActivate));
  });
}

async function subirVoz() {
  const nombre = document.getElementById("voz-nombre").value.trim();
  const idioma = document.getElementById("voz-idioma").value.trim();
  const onnx = document.getElementById("voz-onnx").files[0];
  const json = document.getElementById("voz-json").files[0];
  if (!nombre) return toast(t("voz.falta_nombre"), true);
  if (!onnx || !json) return toast(t("voz.faltan_archivos"), true);

  const fd = new FormData();
  fd.append("nombre", nombre);
  fd.append("idioma", idioma);
  fd.append("onnx", onnx);
  fd.append("json", json);

  const btn = document.getElementById("btn-subir-voz");
  if (btn) btn.disabled = true;
  try {
    const r = await fetch("/api/voces", { method: "POST", body: fd });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || t("error.http", { status: r.status }));
    toast(t("voz.subida"));
    vistaVoces();
  } catch (e) { toast(tError(e.message), true); }
  finally { if (btn) btn.disabled = false; }
}

async function activarVoz(id) {
  try {
    await api(`/voces/${id}/activar`, { method: "POST" });
    toast(t("voz.activada"));
    vistaVoces();
  } catch (e) { toast(tError(e.message), true); }
}

// ==================================================================
// FRASES ALUCINADAS
// ==================================================================
async function vistaFrases() {
  setView(t("frases.title"), t("frases.lede"), `
    <form class="toolbar cfg-frase-form" id="frases-form">
      <label class="visually-hidden" for="nueva-frase">${t("tour.frases.input.title")}</label>
      <input type="text" class="input cfg-frase-input" id="nueva-frase" name="frase" placeholder="${t("frases.input_placeholder")}" />
      <button type="submit" class="btn btn-primary" id="btn-agregar-frase">${icon("plus")}${t("frases.btn_agregar")}</button>
    </form>
    <div class="table-wrap cfg-resource-table-wrap" role="region" tabindex="0" aria-labelledby="frases-table-caption">
      <table class="responsive cfg-resource-table cfg-phrase-table">
        <caption class="visually-hidden" id="frases-table-caption">${t("frases.title")}</caption>
        <thead><tr>
          <th scope="col">${t("frases.title")}</th>
          <th scope="col">${t("ui.acciones")}</th>
        </tr></thead>
        <tbody id="frases-body"></tbody>
      </table>
    </div>
  `);
  document.getElementById("frases-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    agregarFrase();
  });
  await recargarFrases();
}

async function recargarFrases() {
  const filas = await api("/frases");
  const body = document.getElementById("frases-body");
  if (!body || !document.contains(body)) return;
  body.innerHTML = filas.length ? filas.map(f => `
    <tr>
      <th scope="row" data-label="${t("frases.title")}" class="cfg-frase-value cfg-row-head">${esc(f.frase)}</th>
      <td data-label="${t("ui.acciones")}" class="cfg-frase-actions">
        <button type="button" class="btn btn-danger" data-frase-borrar data-frase-id="${esc(f.id)}"
                data-frase-texto="${esc(f.frase)}"
                aria-label="${esc(`${t("frases.btn_quitar")}: ${f.frase}`)}">${icon("trash")}${t("frases.btn_quitar")}</button>
      </td>
    </tr>
  `).join("") : `<tr><td colspan="2" data-label="${t("frases.title")}">${emptyState(t("frases.empty"))}</td></tr>`;

  body.querySelectorAll("[data-frase-borrar]").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.fraseId);
      borrarFrase(id, btn.dataset.fraseTexto);
    });
  });
}

async function agregarFrase() {
  const input = document.getElementById("nueva-frase");
  const frase = input.value.trim();
  if (!frase) return;
  try {
    await api("/frases", { method: "POST", body: JSON.stringify({ frase }) });
    input.value = "";
    toast(t("frases.agregada"));
    recargarFrases();
  } catch (e) { toast(tError(e.message), true); }
}

async function borrarFrase(id, frase) {
  const fraseEnTabla = document.querySelector(`[data-frase-borrar][data-frase-id="${id}"]`)?.dataset.fraseTexto;
  const nombre = String(frase ?? fraseEnTabla ?? "").trim();
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: `${t("ui.eliminar")} “${nombre || `#${id}`}”?`,
    detalle: t("confirm.irreversible"),
    confirmar: t("frases.btn_quitar"),
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  try {
    await api(`/frases/${id}`, { method: "DELETE" });
    recargarFrases();
  } catch (e) { toast(tError(e.message), true); }
}

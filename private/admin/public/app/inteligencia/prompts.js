// ==================================================================
// PROMPTS — multiidioma (es/en) para prompts Y frases de contexto
// ==================================================================

// Los textos se resuelven en cada render: t() ya está disponible porque
// i18n.js se carga antes que este módulo, y así un cambio de idioma se refleja
// sin recargar la página.
function PROMPT_META() {
  const meta = (id) => ({ t: t(`prompts.meta.${id}.t`), h: t(`prompts.meta.${id}.h`) });
  return {
    chat_texto: meta("chat_texto"),
    instruccion_archivos: meta("instruccion_archivos"),
    instruccion_imagen: meta("instruccion_imagen"),
    instruccion_pensamiento: meta("instruccion_pensamiento"),
    titulo_conversacion: meta("titulo_conversacion"),
    conversacional: meta("conversacional"),
    sistema_clasificador: meta("sistema_clasificador"),
    wakeword_fonetico: meta("wakeword_fonetico"),
  };
}

function FRASES_META() {
  const meta = (id) => ({ t: t(`prompts.meta.${id}.t`), h: t(`prompts.meta.${id}.h`) });
  return {
    referenciales: meta("referenciales"),
    seguimiento: meta("seguimiento"),
    salida_voz: meta("salida_voz"),
  };
}

function PROMPT_GRUPOS() {
  const grupo = (id, pill, prompts) => ({
    id, pill, prompts,
    label: t(`prompts.grupo.${id}.label`),
    desc: t(`prompts.grupo.${id}.desc`),
  });
  const subgrupo = (id, claves) => ({
    id, claves,
    titulo: t(`prompts.subgrupo.${id}.titulo`),
    desc: t(`prompts.subgrupo.${id}.desc`),
  });
  return [
    grupo("chat", "pill-sky", ["chat_texto", "instruccion_archivos", "instruccion_imagen", "instruccion_pensamiento", "titulo_conversacion"]),
    grupo("voz", "pill-sage", ["conversacional"]),
    grupo("clasificador", "pill-ochre", ["sistema_clasificador", "wakeword_fonetico"]),
    {
      ...grupo("frases-accion", "pill-ochre", []),
      frasesSubgrupos: [
        subgrupo("contexto-visual", ["referenciales", "seguimiento"]),
        subgrupo("detener", ["salida_voz"]),
      ],
    },
  ];
}

// ─── Estado en memoria ───
var promptsGruposAbiertos = new Set();
var promptIdiomasActivos = {};   // { nombre: "es" | "en" }
var fraseIdiomasActivos = {};    // { clave: "es" | "en" }
var _ultimoLangGlobal = null;

// ─── Helpers ───
function _idiomaGlobalActivo() {
  return (typeof currentLang === "string" && currentLang === "en") ? "en" : "es";
}

function _agruparPromptsPorNombre(filas) {
  const mapa = new Map();
  for (const p of filas) {
    if (!mapa.has(p.nombre)) {
      mapa.set(p.nombre, {
        nombre: p.nombre,
        categoria: p.categoria,
        placeholders: (p.placeholders || "").split(",").map(s => s.trim()).filter(Boolean),
        idiomas: {},
      });
    }
    mapa.get(p.nombre).idiomas[p.idioma] = {
      contenido: p.contenido || "",
      actualizado_en: p.actualizado_en,
    };
  }
  return mapa;
}

function _agruparFrasesPorClave(filas) {
  const mapa = new Map();
  for (const f of filas) {
    if (!mapa.has(f.clave)) {
      mapa.set(f.clave, { clave: f.clave, idiomas: {} });
    }
    mapa.get(f.clave).idiomas[f.idioma] = {
      contenido: f.contenido || "",
      actualizado_en: f.actualizado_en,
    };
  }
  return mapa;
}

function _idiomaParaPrompt(nombre, grupo) {
  if (promptIdiomasActivos[nombre] && grupo.idiomas[promptIdiomasActivos[nombre]]) return promptIdiomasActivos[nombre];
  const global = _idiomaGlobalActivo();
  if (grupo.idiomas[global]) return global;
  return grupo.idiomas.es ? "es" : Object.keys(grupo.idiomas)[0];
}

function _idiomaParaFrase(clave, grupo) {
  if (fraseIdiomasActivos[clave] && grupo.idiomas[fraseIdiomasActivos[clave]]) return fraseIdiomasActivos[clave];
  const global = _idiomaGlobalActivo();
  if (grupo.idiomas[global]) return global;
  return grupo.idiomas.es ? "es" : Object.keys(grupo.idiomas)[0];
}

function _findPromptBlock(nombre) {
  return Array.from(document.querySelectorAll(".prompt-block[data-prompt-nombre]"))
    .find(block => block.dataset.promptNombre === nombre) || null;
}

function _findPhraseBlock(clave) {
  return Array.from(document.querySelectorAll(".prompt-block[data-frase-clave]"))
    .find(block => block.dataset.fraseClave === clave) || null;
}

function _findPromptTextarea(nombre, idioma) {
  return Array.from(document.querySelectorAll("textarea[data-nombre][data-idioma]"))
    .find(textarea => textarea.dataset.nombre === nombre && textarea.dataset.idioma === idioma) || null;
}

function _findPhraseTextarea(clave, idioma) {
  return Array.from(document.querySelectorAll("textarea[data-clave][data-idioma]"))
    .find(textarea => textarea.dataset.clave === clave && textarea.dataset.idioma === idioma) || null;
}

// ─── Vista principal ───
async function vistaPrompts() {
  const langGlobal = _idiomaGlobalActivo();
  if (_ultimoLangGlobal !== null && _ultimoLangGlobal !== langGlobal) {
    promptIdiomasActivos = {};
    fraseIdiomasActivos = {};
  }
  _ultimoLangGlobal = langGlobal;

  setView(t("nav.prompts"), t("prompts.lede"), `<div id="prompts-holder" class="prompt-blocks"></div>`);

  const [promptsFilas, frasesFilas] = await Promise.all([
    api("/prompts"),
    api("/frases-contexto-visual").catch(() => []),
  ]);

  const promptsMap = _agruparPromptsPorNombre(promptsFilas || []);
  const frasesMap = _agruparFrasesPorClave(frasesFilas || []);
  renderPromptsGrupos(promptsMap, frasesMap);
}

function _contarDisponibles(grupo, promptsMap, frasesMap) {
  if (Array.isArray(grupo.frasesSubgrupos)) {
    return grupo.frasesSubgrupos.reduce((acc, sg) => acc + sg.claves.filter((c) => frasesMap.has(c)).length, 0);
  }
  if (Array.isArray(grupo.frases)) {
    return grupo.frases.filter((c) => frasesMap.has(c)).length;
  }
  return grupo.prompts.filter((n) => promptsMap.has(n)).length;
}

function renderPromptsGrupos(promptsMap, frasesMap) {
  const holder = document.getElementById("prompts-holder");
  if (!holder) return;
  frasesMap = frasesMap || new Map();
  let html = "";

  for (const grupo of PROMPT_GRUPOS()) {
    const esSubgrupos = Array.isArray(grupo.frasesSubgrupos);
    const esFrases = Array.isArray(grupo.frases);
    const disponibles = _contarDisponibles(grupo, promptsMap, frasesMap);
    const abierto = promptsGruposAbiertos.has(grupo.id);
    const sustantivo = esSubgrupos || esFrases ? "lista" : "prompt";

    const panelId = `prompt-grupo-${grupo.id}`;
    const safeGroupId = String(grupo.id).replace(/[^A-Za-z0-9_-]/g, "-");
    const headerId = `prompt-grupo-header-${safeGroupId}`;
    const headingId = `prompt-grupo-heading-${safeGroupId}`;
    html += `
      <h2 id="${headingId}" class="prompt-group-heading">
        <button type="button" id="${headerId}" class="prompt-group-header ${abierto ? "open" : ""}" data-grupo="${esc(grupo.id)}"
                aria-expanded="${abierto}" aria-controls="${panelId}">
          <span class="pill ${grupo.pill}"><span class="pill-dot" aria-hidden="true"></span>${esc(grupo.label)}</span>
          <span class="prompt-group-count">${esc(t(`prompts.contador.${sustantivo}${disponibles === 1 ? "_uno" : ""}`, { n: disponibles }))}</span>
          <span class="prompt-group-chevron"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg></span>
        </button>
      </h2>
      <section id="${panelId}" class="prompt-group-body ${abierto ? "open" : ""}" data-grupo-body="${esc(grupo.id)}" aria-labelledby="${headingId}">
        <p class="prompt-group-description">${esc(grupo.desc)}</p>
        ${renderCuerpoGrupo(grupo, promptsMap, frasesMap)}
      </section>
    `;
  }

  holder.innerHTML = html;

  holder.querySelectorAll("[data-grupo]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-grupo");
      const headerId = btn.id;
      if (promptsGruposAbiertos.has(id)) promptsGruposAbiertos.delete(id);
      else promptsGruposAbiertos.add(id);
      renderPromptsGrupos(promptsMap, frasesMap);
      document.getElementById(headerId)?.focus({ preventScroll: true });
    });
  });

  holder.querySelectorAll("[data-subgrupo]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = btn.getAttribute("data-subgrupo");
      const headerId = btn.id;
      if (promptsGruposAbiertos.has(id)) promptsGruposAbiertos.delete(id);
      else promptsGruposAbiertos.add(id);
      renderPromptsGrupos(promptsMap, frasesMap);
      document.getElementById(headerId)?.focus({ preventScroll: true });
    });
  });

  holder.querySelectorAll("[data-prompt-lang-tab]").forEach(btn => {
    btn.addEventListener("click", () => cambiarIdiomaPrompt(btn.dataset.nombre, btn.dataset.lang));
  });
  holder.querySelectorAll("[data-frase-lang-tab]").forEach(btn => {
    btn.addEventListener("click", () => cambiarIdiomaFrase(btn.dataset.clave, btn.dataset.lang));
  });
  holder.querySelectorAll("[data-prompt-save]").forEach(btn => {
    btn.addEventListener("click", () => guardarPrompt(btn.dataset.nombre, btn.dataset.lang));
  });
  holder.querySelectorAll("[data-prompt-reset]").forEach(btn => {
    btn.addEventListener("click", () => restablecerPromptAdmin(btn.dataset.nombre, btn.dataset.lang));
  });
  holder.querySelectorAll("[data-frase-save]").forEach(btn => {
    btn.addEventListener("click", () => guardarFrase(btn.dataset.clave, btn.dataset.lang));
  });
  holder.querySelectorAll("[data-frase-reset]").forEach(btn => {
    btn.addEventListener("click", () => restablecerFraseAdmin(btn.dataset.clave, btn.dataset.lang));
  });
}

function renderCuerpoGrupo(grupo, promptsMap, frasesMap) {
  if (Array.isArray(grupo.frasesSubgrupos)) {
    return grupo.frasesSubgrupos.map((sg) => {
      const subId = `${grupo.id}/${sg.id}`;
      const subAbierto = promptsGruposAbiertos.has(subId);
      const disponibles = sg.claves.filter((c) => frasesMap.has(c));
      const safeSubId = subId.replace(/[^A-Za-z0-9_-]/g, "-");
      const panelId = `prompt-subgrupo-${safeSubId}`;
      const headerId = `prompt-subgrupo-header-${safeSubId}`;
      const headingId = `prompt-subgrupo-heading-${safeSubId}`;
      return `
        <div class="prompt-subgrupo">
          <h3 id="${headingId}" class="prompt-subgrupo-heading">
            <button type="button" id="${headerId}" class="prompt-subgrupo-header ${subAbierto ? "open" : ""}" data-subgrupo="${esc(subId)}"
                    aria-expanded="${subAbierto}" aria-controls="${panelId}">
              <span class="prompt-subgrupo-title">${esc(sg.titulo)}</span>
              <span class="prompt-subgrupo-count">${esc(t(`prompts.contador.lista${disponibles.length === 1 ? "_uno" : ""}`, { n: disponibles.length }))}</span>
              <span class="prompt-group-chevron"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg></span>
            </button>
          </h3>
          <section id="${panelId}" class="prompt-subgrupo-body ${subAbierto ? "open" : ""}" aria-labelledby="${headingId}">
            ${sg.desc ? `<p class="prompt-subgrupo-description">${esc(sg.desc)}</p>` : ""}
            ${disponibles.length ? disponibles.map((c) => renderFraseBlock(c, frasesMap.get(c), 4)).join("") : `<div class="hint">${t("prompts.no_listas")}</div>`}
          </section>
        </div>
      `;
    }).join("");
  }

  if (Array.isArray(grupo.frases)) {
    const disponibles = grupo.frases.filter((c) => frasesMap.has(c));
    return disponibles.length ? disponibles.map((c) => renderFraseBlock(c, frasesMap.get(c))).join("") : `<div class="hint prompt-empty">${t("prompts.no_listas")}</div>`;
  }

  const disponibles = grupo.prompts.filter((n) => promptsMap.has(n));
  return disponibles.length ? disponibles.map((n) => renderPromptBlock(n, promptsMap.get(n))).join("") : `<div class="hint prompt-empty">${t("prompts.no_prompts")}</div>`;
}

function renderPromptBlock(nombre, grupo, headingLevel = 3) {
  const meta = PROMPT_META()[nombre] || { t: nombre, h: "" };
  const idiomas = Object.keys(grupo.idiomas).sort((a, b) => (a === "es" ? -1 : b === "es" ? 1 : a.localeCompare(b)));
  const langActual = _idiomaParaPrompt(nombre, grupo);
  const tienePlaceholders = grupo.placeholders.length > 0;
  const tooltipPH = tienePlaceholders ? " · " + t("prompts.placeholders", { lista: grupo.placeholders.map(p => `{${p}}`).join(", ") }) : "";
  const idBase = String(nombre).replace(/[^a-zA-Z0-9_-]/g, "-");
  const headingId = `prompt-title-${idBase}`;
  const nivelTitulo = [3, 4].includes(Number(headingLevel)) ? Number(headingLevel) : 3;

  const tabsHtml = idiomas.length > 1 ? `
    <div class="prompt-lang-tabs" role="group" aria-label="${esc(`${meta.t} — ${t("ui.idioma")}`)}">
      ${idiomas.map(lang => `
        <button type="button" class="prompt-lang-tab ${lang === langActual ? 'active' : ''}"
                data-prompt-lang-tab data-nombre="${esc(nombre)}" data-lang="${esc(lang)}"
                aria-pressed="${lang === langActual}" aria-controls="prompt-content-${idBase}-${String(lang).replace(/[^A-Za-z0-9_-]/g, "-")}"
                aria-label="${esc(`${meta.t} (${lang.toUpperCase()})`)}">${lang.toUpperCase()}</button>
      `).join("")}
    </div>` : "";

  const textareasHtml = idiomas.map(lang => {
    const contenido = grupo.idiomas[lang]?.contenido || "";
    const visible = lang === langActual;
    const actualizado = grupo.idiomas[lang]?.actualizado_en;
    const idLang = String(lang).replace(/[^a-zA-Z0-9_-]/g, "-");
    const textareaId = `prompt-${idBase}-${idLang}`;
    const contentId = `prompt-content-${idBase}-${idLang}`;
    const actualizadoId = `prompt-actualizado-${idBase}-${idLang}`;
    const guardarLabel = `${t("prompts.btn_guardar")} ${meta.t} (${lang.toUpperCase()})`;
    const restablecerLabel = `${t("prompts.btn_restablecer")} ${meta.t} (${lang.toUpperCase()})`;
    return `
      <div id="${contentId}" class="prompt-lang-content ${visible ? "active" : ""}" data-lang-content="${esc(lang)}" lang="${esc(lang)}">
        ${actualizado ? `<span class="visually-hidden" id="${actualizadoId}">${esc(t("prompts.actualizado", { fecha: actualizado }))}</span>` : ""}
        <label class="prompt-textarea-label" for="${textareaId}">
          <span>${esc(meta.t)}</span>
          <span class="prompt-textarea-lang">(${esc(lang.toUpperCase())})</span>
        </label>
        <textarea id="${textareaId}" class="input code prompt-textarea" name="contenido" data-nombre="${esc(nombre)}" data-idioma="${esc(lang)}"
                  ${tienePlaceholders ? `data-placeholders="${esc(grupo.placeholders.join(","))}"` : ""}
                  ${actualizado ? `aria-describedby="${actualizadoId}"` : ""}>${esc(contenido)}</textarea>
        <div class="form-actions">
          <button type="button" class="btn btn-primary" data-prompt-save data-nombre="${esc(nombre)}" data-lang="${esc(lang)}"
                  aria-label="${esc(guardarLabel)}">${t("prompts.btn_guardar")}</button>
          <button type="button" class="btn btn-outline" data-prompt-reset data-nombre="${esc(nombre)}" data-lang="${esc(lang)}"
                  aria-label="${esc(restablecerLabel)}">${t("prompts.btn_restablecer")}</button>
        </div>
      </div>`;
  }).join("");

  return `
    <article class="prompt-block" data-prompt-nombre="${esc(nombre)}" aria-labelledby="${headingId}">
      <div class="prompt-block-head">
        <h${nivelTitulo} id="${headingId}" class="prompt-block-title">${esc(meta.t)}</h${nivelTitulo}>
        <code class="prompt-block-id">${esc(nombre)}${tooltipPH ? `<span class="visually-hidden">${esc(tooltipPH)}</span>` : ""}</code>
        ${tabsHtml}
      </div>
      <p class="hint">${esc(meta.h)}</p>
      ${textareasHtml}
    </article>`;
}

function renderFraseBlock(clave, grupo, headingLevel = 3) {
  const meta = FRASES_META()[clave] || { t: clave, h: "" };
  const idiomas = Object.keys(grupo.idiomas).sort((a, b) => (a === "es" ? -1 : b === "es" ? 1 : a.localeCompare(b)));
  const langActual = _idiomaParaFrase(clave, grupo);
  const safeClave = String(clave).replace(/[^A-Za-z0-9_-]/g, "-");
  const headingId = `frase-title-${safeClave}`;
  const nivelTitulo = [3, 4].includes(Number(headingLevel)) ? Number(headingLevel) : 3;

  const tabsHtml = idiomas.length > 1 ? `
    <div class="prompt-lang-tabs" role="group" aria-label="${esc(`${meta.t} — ${t("ui.idioma")}`)}">
      ${idiomas.map(lang => `
        <button type="button" class="prompt-lang-tab ${lang === langActual ? 'active' : ''}"
                data-frase-lang-tab data-clave="${esc(clave)}" data-lang="${esc(lang)}"
                aria-pressed="${lang === langActual}" aria-controls="frase-content-${safeClave}-${String(lang).replace(/[^A-Za-z0-9_-]/g, "-")}"
                aria-label="${esc(`${meta.t} (${lang.toUpperCase()})`)}">${lang.toUpperCase()}</button>
      `).join("")}
    </div>` : "";

  const textareasHtml = idiomas.map(lang => {
    const contenido = grupo.idiomas[lang]?.contenido || "";
    const visible = lang === langActual;
    const actualizado = grupo.idiomas[lang]?.actualizado_en;
    const textareaId = `frase-${clave}-${lang}`;
    const idLang = String(lang).replace(/[^A-Za-z0-9_-]/g, "-");
    const contentId = `frase-content-${safeClave}-${idLang}`;
    const actualizadoId = `frase-actualizado-${safeClave}-${idLang}`;
    const guardarLabel = `${t("prompts.btn_guardar")} ${meta.t} (${lang.toUpperCase()})`;
    const restablecerLabel = `${t("prompts.btn_restablecer")} ${meta.t} (${lang.toUpperCase()})`;
    return `
      <div id="${contentId}" class="prompt-lang-content ${visible ? "active" : ""}" data-clave-content="${esc(clave)}" data-lang="${esc(lang)}" lang="${esc(lang)}">
        ${actualizado ? `<span class="visually-hidden" id="${actualizadoId}">${esc(t("prompts.actualizado", { fecha: actualizado }))}</span>` : ""}
        <label class="prompt-textarea-label" for="${textareaId}">
          <span>${esc(meta.t)}</span>
          <span class="prompt-textarea-lang">(${esc(lang.toUpperCase())})</span>
        </label>
        <textarea class="input code prompt-textarea prompt-textarea--frase" id="${textareaId}" name="contenido"
                  data-clave="${esc(clave)}" data-idioma="${esc(lang)}"
                  ${actualizado ? `aria-describedby="${actualizadoId}"` : ""}>${esc(contenido)}</textarea>
        <div class="form-actions">
          <button type="button" class="btn btn-primary" data-frase-save data-clave="${esc(clave)}" data-lang="${esc(lang)}"
                  aria-label="${esc(guardarLabel)}">${t("prompts.btn_guardar")}</button>
          <button type="button" class="btn btn-outline" data-frase-reset data-clave="${esc(clave)}" data-lang="${esc(lang)}"
                  aria-label="${esc(restablecerLabel)}">${t("prompts.btn_restablecer")}</button>
        </div>
      </div>`;
  }).join("");

  return `
    <article class="prompt-block" data-frase-clave="${esc(clave)}" aria-labelledby="${headingId}">
      <div class="prompt-block-head">
        <h${nivelTitulo} id="${headingId}" class="prompt-block-title">${esc(meta.t)}</h${nivelTitulo}>
        <code class="prompt-block-id">${esc(clave)}</code>
        ${tabsHtml}
      </div>
      <p class="hint">${esc(meta.h)}</p>
      ${textareasHtml}
    </article>`;
}

function cambiarIdiomaPrompt(nombre, lang) {
  promptIdiomasActivos[nombre] = lang;
  const block = _findPromptBlock(nombre);
  if (!block) return;
  block.querySelectorAll(".prompt-lang-tab").forEach(tab => {
    const active = tab.dataset.lang === lang;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-pressed", String(active));
  });
  block.querySelectorAll("[data-lang-content]").forEach(content => {
    content.classList.toggle("active", content.dataset.langContent === lang);
  });
}

function cambiarIdiomaFrase(clave, lang) {
  fraseIdiomasActivos[clave] = lang;
  const block = _findPhraseBlock(clave);
  if (!block) return;
  block.querySelectorAll(".prompt-lang-tab").forEach(tab => {
    const active = tab.dataset.lang === lang;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-pressed", String(active));
  });
  block.querySelectorAll("[data-clave-content]").forEach(content => {
    content.classList.toggle("active", content.dataset.lang === lang);
  });
}

// ─── Validación de placeholders ───
async function _validarPlaceholdersAntesDeGuardar(nombre, ta) {
  const placeholders = (ta.dataset.placeholders || "").split(",").map(s => s.trim()).filter(Boolean);
  if (!placeholders.length) return true;
  const faltantes = placeholders.filter(p => !ta.value.includes(`{${p}}`));
  if (!faltantes.length) return true;
  return confirmarAccion({
    titulo: t("prompts.validar.titulo"),
    mensaje: t("prompts.validar.placeholders", {
      nombre,
      placeholders: faltantes.map(p => `{${p}}`).join(", "),
    }),
    confirmar: t("prompts.btn_guardar"),
    icono: "triangleAlert",
  });
}

async function guardarPrompt(nombre, idioma) {
  const ta = _findPromptTextarea(nombre, idioma);
  if (!ta) return;
  if (!ta.value.trim()) {
    toast(t("prompts.validar.vacio"), true);
    return;
  }
  if (!(await _validarPlaceholdersAntesDeGuardar(nombre, ta))) return;
  try {
    await api(`/prompts/${nombre}`, { method: "PUT", body: JSON.stringify({ idioma, contenido: ta.value }) });
    toast(t("toast.guardado"));
  } catch (e) { toast(tError(e.message), true); }
}

async function restablecerPromptAdmin(nombre, idioma) {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("prompts.confirm_restablecer", { clave: `${nombre} (${idioma})` }),
    confirmar: t("confirm.aceptar"),
    peligro: true,
    icono: "refresh",
  });
  if (!ok) return;
  try {
    const r = await api(`/prompts/${nombre}/restablecer`, { method: "POST", body: JSON.stringify({ idioma, confirmar: true }) });
    const ta = _findPromptTextarea(nombre, idioma);
    if (ta && r && typeof r.contenido === "string") ta.value = r.contenido;
    toast(t("prompts.toast_restablecido"));
  } catch (e) { toast(tError(e.message), true); }
}

async function guardarFrase(clave, idioma) {
  const ta = _findPhraseTextarea(clave, idioma);
  if (!ta) return;
  try {
    await api(`/frases-contexto-visual/${clave}`, { method: "PUT", body: JSON.stringify({ idioma, contenido: ta.value }) });
    toast(t("toast.guardado"));
  } catch (e) { toast(tError(e.message), true); }
}

async function restablecerFraseAdmin(clave, idioma) {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("prompts.confirm_restablecer", { clave: `${clave} (${idioma})` }),
    confirmar: t("confirm.aceptar"),
    peligro: true,
    icono: "refresh",
  });
  if (!ok) return;
  try {
    const r = await api(`/frases-contexto-visual/${clave}/restablecer`, { method: "POST", body: JSON.stringify({ idioma, confirmar: true }) });
    const ta = _findPhraseTextarea(clave, idioma);
    if (ta && r && typeof r.contenido === "string") ta.value = r.contenido;
    toast(t("prompts.toast_restablecido"));
  } catch (e) { toast(tError(e.message), true); }
}
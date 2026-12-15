// ==================================================================
// CONFIGURACIÓN — catálogos, CRUD y tablas compartidas
// ==================================================================

const CONFIG_CATEGORIAS = {
  desktop: { titulo: "cfg.cat.desktop", desc: "cfg.cat.desktop_desc", orden: 0 },
  general: { titulo: "cfg.cat.general", desc: "cfg.cat.general_desc", orden: 1 },
  audio: { titulo: "cfg.cat.audio", desc: "cfg.cat.audio_desc", orden: 2 },
  voz: { titulo: "cfg.cat.voz", desc: "cfg.cat.voz_desc", orden: 3 },
  chat: { titulo: "cfg.cat.chat", desc: "cfg.cat.chat_desc", orden: 3.5 },
  wakeword: { titulo: "cfg.cat.wakeword", desc: "cfg.cat.wakeword_desc", orden: 4 },
  agentes: { titulo: "cfg.cat.agentes", desc: "cfg.cat.agentes_desc", orden: 4.5 },
  vad: { titulo: "cfg.cat.vad", desc: "cfg.cat.vad_desc", orden: 5 },
  whisper: { titulo: "cfg.cat.whisper", desc: "cfg.cat.whisper_desc", orden: 6 },
  cerebro: { titulo: "cfg.cat.cerebro", desc: "cfg.cat.cerebro_desc", orden: 7 },
  vexIA: { titulo: "cfg.cat.vexia", desc: "cfg.cat.vexia_desc", orden: 8 },
  puertos: { titulo: "cfg.cat.puertos", desc: "cfg.cat.puertos_desc", orden: 9 },
  red: { titulo: "cfg.cat.red", desc: "cfg.cat.red_desc", orden: 10 },
  rutas: { titulo: "cfg.cat.rutas", desc: "cfg.cat.rutas_desc", orden: 11 },
  organizacion: { titulo: "cfg.cat.organizacion", desc: "cfg.cat.organizacion_desc", orden: 12 },
  tareas: { titulo: "cfg.cat.tareas", desc: "cfg.cat.tareas_desc", orden: 12.5 },
  inteligencia: { titulo: "cfg.cat.inteligencia", desc: "cfg.cat.inteligencia_desc", orden: 13 },
  automatizacion: { titulo: "cfg.cat.automatizacion", desc: "cfg.cat.automatizacion_desc", orden: 15 },
};

const CONFIG_SELECTS = {
  IDIOMA: [
    { valor: "es", label: "cfg.lang_es" },
    { valor: "en", label: "cfg.lang_en" },
  ],
  CORE_AUTOSTART_MODE: [
    { valor: "nada", label: "cfg.autostart_nada" },
    { valor: "core", label: "cfg.autostart_core" },
    { valor: "core_voz", label: "cfg.autostart_core_voz" },
  ],
  ONBOARDING_MODE: [
    { valor: "normal", label: "cfg.onboarding_normal" },
    { valor: "avanzado", label: "cfg.onboarding_avanzado" },
  ],
  CALENDARIO_VISTA_DEFAULT: [
    { valor: "dia", label: "cal.vista.dia" },
    { valor: "semana", label: "cal.vista.semana" },
    { valor: "mes", label: "cal.vista.mes" },
    { valor: "anio", label: "cal.vista.anio" },
  ],
  DESKTOP_MINIMIZE_TO_TRAY: [
    { valor: "0", label: "cfg.select_cerrar" },
    { valor: "1", label: "cfg.select_tray" },
  ],
  // Inicio automático de Windows. Se muestra en Preferencias con botones
  // propios y en Avanzado con este selector; ambos escriben la misma clave.
  DESKTOP_START_MODE: [
    { valor: "no", label: "cfg.inicio.no" },
    { valor: "panel", label: "cfg.inicio.panel" },
    { valor: "fondo", label: "cfg.inicio.fondo" },
  ],
  USAR_NOMBRE_WAKEWORD: [
    { valor: "1", label: "cfg.nombre_dinamico_on" },
    { valor: "0", label: "cfg.nombre_dinamico_off" },
  ],
  AGENTES_MODO_DEFECTO: [
    { valor: "solo_lectura", label: "cfg.modo_solo_lectura" },
    { valor: "preguntar", label: "cfg.modo_preguntar" },
    { valor: "auto", label: "cfg.modo_auto" },
  ],
  WHISPER_DEVICE: [
    { valor: "cuda", label: "cfg.whisper_device_cuda" },
    { valor: "cpu", label: "cfg.whisper_device_cpu" },
  ],
  WHISPER_COMPUTE_TYPE: [
    { valor: "float16", label: "cfg.whisper_compute_float16" },
    { valor: "int8_float16", label: "cfg.whisper_compute_int8_float16" },
    { valor: "int8", label: "cfg.whisper_compute_int8" },
    { valor: "float32", label: "cfg.whisper_compute_float32" },
  ],
};

// Booleanos sin opciones propias: Activado / Desactivado. Se normalizan a
// "1"/"0" para que la base no acumule variantes como "true" o "sí".
const CONFIG_BOOL_KEYS = new Set([
  "AGENTES_AUTOBORRAR_SUBAGENTES",
  "AGENTES_CHECKPOINTS",
  "AGENTES_SONDEO_CAPACIDADES",
  "AGENTES_USAR_GIT",
  "AGENTES_USAR_WORKTREES",
  "CHAT_AUTOSTART",
  "DESKTOP_MINIMIZE_TO_TRAY",
  "RUTINAS_ACTIVAS",
  "CALENDARIO_FALLBACK_LOCAL",
  "REARMAR_SOLO_CON_WAKEWORD",
  "BARGEIN_ACTIVO",
]);

const CONFIG_PREFERENCIAS = [
  "IDIOMA",
  "ONBOARDING_MODE",
  "CORE_AUTOSTART_MODE",
  "CHAT_AUTOSTART",
  "DESKTOP_MINIMIZE_TO_TRAY",
  "MINUTOS_MEMORIA",
  "ACCION_CONFIRMACION_DEFAULT",
  "REARMAR_SOLO_CON_WAKEWORD",
  "ESCUCHA_ACTIVA_SEGUNDOS",
  "MICROFONO",
  "AGENTES_MODO_DEFECTO",
  "RUTINAS_ACTIVAS",
];
const CONFIG_PREFERENCIAS_SET = new Set(CONFIG_PREFERENCIAS);

// Un servidor iniciado antes de crear la BD puede no devolver estas filas.
// Se muestran con su valor seguro para que el selector nunca desaparezca;
// la próxima lectura/escritura de /api/configuracion las persiste.
const CONFIG_PREFERENCIAS_FALTANTES = {
  MICROFONO: { valor: "default", tipo: "string", categoria: "audio", descripcion: "" },
  ONBOARDING_MODE: { valor: "normal", tipo: "string", categoria: "general", descripcion: "" },
  DESKTOP_START_MODE: { valor: "no", tipo: "string", categoria: "desktop", descripcion: "" },
};

function _normalizarBooleano(valor) {
  const texto = String(valor ?? "").trim().toLowerCase();
  return ["1", "true", "on", "si", "sí", "yes"].includes(texto) ? "1" : "0";
}

// Claves derivadas (solo lectura): X_URL es derivada si existe X_PORT.
// Se recalcula en cada render a partir de las filas que llegan de la BD.
let _clavesDerivadas = new Set();

// Interruptor de la sección: por defecto las URLs derivadas se ven pero no se editan.
// No se guarda: al recargar la página vuelve a solo lectura.
let _editarUrls = false;
let _filasCfg = [];

function alternarEdicionUrls(activo) {
  _editarUrls = !!activo;
  renderConfigSecciones(_filasCfg);
}

function _infoCategoria(cat) {
  if (CONFIG_CATEGORIAS[cat]) return CONFIG_CATEGORIAS[cat];
  return { titulo: "cfg.cat.otros", desc: "", orden: 999 };
}

function _cfgControlId(clave) {
  return `cfg-${esc(clave)}`;
}

// Las claves de la BD son identificadores, no texto de interfaz: se traducen
// con cfg.label.<CLAVE> para que Preferencias y Avanzado cambien de idioma.
function _nombreConfig(clave) {
  const traduccion = t("cfg.label." + clave);
  return traduccion === "cfg.label." + clave ? clave : traduccion;
}

function _renderEtiquetaConfig(c) {
  const nombre = esc(_nombreConfig(c.clave));
  if (c.clave === "IDIOMA") {
    return `<span class="cell-title cfg-cell-key cfg-control-label">${nombre}</span>`;
  }
  return `<label class="cell-title cfg-cell-key cfg-control-label" for="${_cfgControlId(c.clave)}">${nombre}</label>`;
}

function _renderValorConfig(c) {
  const esBooleano = c.tipo === "bool" || CONFIG_BOOL_KEYS.has(c.clave);
  const opcionesSelect = CONFIG_SELECTS[c.clave] || (esBooleano ? [
    { valor: "1", label: "cfg.select_on" },
    { valor: "0", label: "cfg.select_off" },
  ] : null);
  const id = _cfgControlId(c.clave);
  // IDIOMA se edita exclusivamente desde Preferencias con setLang().
  if (c.clave === "IDIOMA") {
    const es = String(c.valor || "es") === "es";
    return `<span class="cfg-readonly" id="${id}">${esc(es ? t("cfg.lang_es") : t("cfg.lang_en"))}</span>`;
  }
  const nombre = esc(c.clave);
  const descripcionId = `cfg-desc-${esc(c.clave)}`;
  const descripcion = tDB(`cfg.desc.${c.clave}`, c.descripcion || "");
  const aria = `aria-describedby="${descripcionId}"`;

  // El listado de micrófonos es dinámico: lo rellena cargarMicrofonos()
  // desde GET /api/microfonos (sounddevice, el mismo backend que vexi.py).
  if (c.clave === "MICROFONO") {
    const actual = String(c.valor || "default");
    const etiqueta = actual === "default" ? t("cfg.mic.default") : actual.split("|")[0];
    return `
      <select class="input" data-cfg-select="${nombre}" id="${id}" name="${nombre}" ${aria}
        data-cfg-microfono aria-busy="true">
        <option value="${esc(actual)}">${esc(etiqueta)}</option>
      </select>
      <p class="hint cfg-mic-estado" id="cfg-mic-estado" role="status">${esc(t("cfg.mic.cargando"))}</p>
    `;
  }

  if (opcionesSelect) {
    const actual = esBooleano
      ? _normalizarBooleano(c.valor)
      : String(c.valor || opcionesSelect[0].valor).trim();
    return `
      <select class="input" data-cfg-select="${nombre}" id="${id}" name="${nombre}" ${aria}>
        ${opcionesSelect.map(o => `
          <option value="${esc(o.valor)}" ${actual === o.valor ? "selected" : ""}>${esc(t(o.label))}</option>
        `).join("")}
      </select>
    `;
  }

  // Puertos: input numérico con validación
  if (c.clave.endsWith("_PORT")) {
    return `<input type="number" class="input mono cfg-input-port" id="${id}" name="${nombre}"
                   value="${esc(c.valor)}" min="1024" max="65535" inputmode="numeric"
                   data-cfg-input="${nombre}" ${aria} />`;
  }

  if (_clavesDerivadas.has(c.clave) && !_editarUrls) {
    return `<input type="text" class="input mono cfg-input-readonly" id="${id}" name="${nombre}" value="${esc(c.valor)}" readonly
      ${aria} />`;
  }

  return `<input type="text" class="input" id="${id}" name="${nombre}" value="${esc(c.valor)}"
    data-cfg-input="${nombre}" ${aria} />`;
}

function _renderAccionesConfig(c) {
  const esBooleano = c.tipo === "bool" || CONFIG_BOOL_KEYS.has(c.clave);
  if (c.clave === "IDIOMA") return "";
  if (c.clave === "MICROFONO") {
    return `<button type="button" class="btn btn-ghost" data-cfg-mic-refrescar
      aria-label="${esc(t("cfg.mic.refrescar"))}">${icon("refresh")}${t("cfg.mic.refrescar")}</button>`;
  }
  if (CONFIG_SELECTS[c.clave] || esBooleano) return "";
  if (_clavesDerivadas.has(c.clave) && !_editarUrls) return "";
  const etiqueta = `${t("cfg.save_btn")}: ${c.clave}`;
  return `<button type="button" class="btn btn-ghost" data-cfg-save="${esc(c.clave)}"
    aria-label="${esc(etiqueta)}">${t("cfg.save_btn")}</button>`;
}

function _conectarControlesConfig() {
  document.querySelectorAll("[data-cfg-select]").forEach(sel => {
    sel.dataset.previo = sel.value;
    sel.addEventListener("change", async () => {
      const clave = sel.getAttribute("data-cfg-select");
      const fila = _filasCfg.find(f => f.clave === clave);
      let valor = sel.value;
      if (fila?.tipo === "bool" || CONFIG_BOOL_KEYS.has(clave)) valor = _normalizarBooleano(valor);

      const validado = _validarValorConfig(clave, valor);
      if (!validado.ok) {
        sel.value = sel.dataset.previo || sel.value;
        sel.setAttribute("aria-invalid", "true");
        toast(t("cfg.invalid", { clave, motivo: t(validado.motivo) }), true);
        return;
      }
      sel.removeAttribute("aria-invalid");
      valor = validado.valor;

      try {
        await api(`/configuracion/${encodeURIComponent(clave)}`, { method: "PUT", body: JSON.stringify({ valor }) });
        sel.dataset.previo = valor;
        if (clave === "DESKTOP_START_MODE") {
          toast(t("cfg.inicio.guardado", { estado: t(`cfg.inicio.${valor}`) }));
        } else if (clave === "MICROFONO") {
          toast(t("cfg.mic.saved", { nombre: nombreAsistente }));
        } else if (clave === "USAR_NOMBRE_WAKEWORD") {
          toast(t("cfg.nombre_dinamico_saved", { estado: valor === "1" ? t("cfg.nombre_dinamico_on") : t("cfg.nombre_dinamico_off") }));
          await cargarIdentidad();
          cargarSeccion();
        } else {
          toast(t("cfg.select_saved", { nombre: nombreAsistente }));
        }
      } catch (e) {
        sel.value = sel.dataset.previo || sel.value;
        toast(tError(e.message), true);
      }
    });
  });

  document.querySelectorAll("[data-cfg-save]").forEach(btn => {
    btn.addEventListener("click", () => guardarConfig(btn.dataset.cfgSave));
  });

  document.querySelectorAll("[data-cfg-urls-toggle]").forEach(toggle => {
    toggle.addEventListener("change", () => {
      const toggleId = toggle.id;
      alternarEdicionUrls(toggle.checked);
      document.getElementById(toggleId)?.focus({ preventScroll: true });
    });
  });

  document.querySelectorAll("[data-cfg-mic-refrescar]").forEach((btn) => {
    btn.addEventListener("click", () => cargarMicrofonos(true));
  });
  if (document.querySelector("[data-cfg-microfono]")) cargarMicrofonos();
}

async function cargarMicrofonos(forzar = false) {
  const sel = document.querySelector("[data-cfg-microfono]");
  if (!sel) return;
  const estado = document.getElementById("cfg-mic-estado");
  const actual = sel.dataset.previo || sel.value || "default";
  sel.setAttribute("aria-busy", "true");
  if (estado) estado.textContent = t("cfg.mic.cargando");
  try {
    const r = await api("/microfonos" + (forzar ? "?actualizar=1" : ""));
    const dispositivos = Array.isArray(r?.dispositivos) ? r.dispositivos : [];
    const repetidos = new Map();
    for (const d of dispositivos) repetidos.set(d?.nombre, (repetidos.get(d?.nombre) || 0) + 1);
    const opciones = [{ valor: "default", label: t("cfg.mic.default") }];
    for (const d of dispositivos) {
      if (!d?.nombre) continue;
      let etiqueta = d.nombre;
      if (d.es_default) etiqueta += ` · ${t("cfg.mic.sufijo_default")}`;
      // El mismo micrófono aparece en varias APIs de host: lo distinguimos.
      if ((repetidos.get(d.nombre) || 0) > 1 && d.hostapi_nombre) etiqueta += ` (${d.hostapi_nombre})`;
      opciones.push({ valor: String(d.id || d.nombre), label: etiqueta });
    }
    sel.innerHTML = opciones.map(o => `<option value="${esc(o.valor)}">${esc(o.label)}</option>`).join("");
    const existe = dispositivos.some(d => String(d.id || d.nombre) === actual);
    const valor = existe ? actual : "default";
    sel.value = valor;
    sel.dataset.previo = valor;
    sel.removeAttribute("aria-invalid");
    if (estado) {
      if (!r?.disponible) estado.textContent = r?.error || t("cfg.mic.error_listado");
      else if (!dispositivos.length) estado.textContent = t("cfg.mic.vacio");
      else if (!existe && actual !== "default") estado.textContent = t("cfg.mic.no_disponible", { nombre: actual });
      else estado.textContent = t("cfg.mic.ayuda");
    }
  } catch (error) {
    if (estado) estado.textContent = t("cfg.mic.error_listado") + " " + tError(error.message);
  } finally {
    sel.removeAttribute("aria-busy");
  }
}

function _cfgTabla(items, titulo) {
  const captionId = "cfg-prefs-table-caption";
  return `
    <div class="table-wrap cfg-settings-table-wrap" role="region" tabindex="0" aria-labelledby="${captionId}">
      <div class="cfg-table-head">
        <h2>${esc(titulo)}</h2>
      </div>
      <table class="responsive cfg-settings-table">
        <caption class="visually-hidden" id="${captionId}">${esc(titulo)}</caption>
        <thead><tr>
          <th scope="col">${t("cfg.table.clave")}</th>
          <th scope="col">${t("cfg.table.valor")}</th>
          <th scope="col">${t("ui.acciones")}</th>
        </tr></thead>
        <tbody>
          ${items.map((c) => {
            const hintKey = `cfg.hint.${c.clave}`;
            const hint = t(hintKey) !== hintKey ? t(hintKey) : "";
            const descripcion = tDB(`cfg.desc.${c.clave}`, c.descripcion || "");
            return `
              <tr>
                <th scope="row" data-label="${t("cfg.table.clave")}" class="cfg-row-head">
                  ${_renderEtiquetaConfig(c)}
                  <div class="cell-sub" id="cfg-desc-${esc(c.clave)}">${esc(descripcion)}${hint ? ` ${esc(hint)}` : ""}</div>
                </th>
                <td data-label="${t("cfg.table.valor")}">${_renderValorConfig(c)}</td>
                <td data-label="${t("ui.acciones")}" class="cell-stack">${_renderAccionesConfig(c)}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderConfigSecciones(filas) {
  const holder = document.getElementById("cfg-holder");
  if (!holder) return;

  if (!filas.length) {
    holder.innerHTML = emptyState(t("cfg.empty"));
    return;
  }

  _filasCfg = filas;
  _clavesDerivadas = new Set(
    filas
      .filter(f => f.clave.endsWith("_PORT"))
      .map(f => f.clave.slice(0, -"_PORT".length) + "_URL")
      .filter(k => filas.some(f => f.clave === k))
  );

  const grupos = new Map();
  for (const f of filas) {
    const cat = f.categoria || "general";
    if (!grupos.has(cat)) grupos.set(cat, []);
    grupos.get(cat).push(f);
  }

  const gruposArr = [...grupos.entries()]
    .map(([cat, items]) => ({ cat, items, ..._infoCategoria(cat) }))
    .sort((a, b) => a.orden - b.orden);

  let html = "";
  for (const g of gruposArr) {
    const safeCat = String(g.cat).replace(/[^A-Za-z0-9_-]/g, "-");
    const urlsToggleId = `cfg-editar-urls-${safeCat}`;
    const captionId = `cfg-table-caption-${safeCat}`;
    html += `
      <div class="table-wrap cfg-settings-table-wrap cfg-config-section" role="region" tabindex="0" aria-labelledby="${captionId}">
        <div class="cfg-config-section-head">
          <h3 class="cfg-config-section-title">${esc(t(g.titulo))}</h3>
          ${g.desc ? `<p class="hint cfg-config-section-description">${esc(t(g.desc))}</p>` : ""}
          ${g.items.some(c => _clavesDerivadas.has(c.clave)) ? `
            <label class="cfg-urls-toggle" for="${urlsToggleId}">
              <input type="checkbox" id="${urlsToggleId}" data-cfg-urls-toggle ${_editarUrls ? "checked" : ""}>
              <span>${esc(t("cfg.urls_edit_toggle"))}</span>
            </label>
            ${_editarUrls ? `<p class="hint cfg-urls-hint">${esc(t("cfg.urls_edit_hint"))}</p>` : ""}
          ` : ""}
        </div>
        <table class="responsive cfg-settings-table">
          <caption class="visually-hidden" id="${captionId}">${esc(t(g.titulo))}</caption>
          <thead><tr>
            <th scope="col">${t("cfg.table.clave")}</th>
            <th scope="col">${t("cfg.table.valor")}</th>
            <th scope="col">${t("ui.acciones")}</th>
          </tr></thead>
          <tbody>
            ${g.items.map((c) => {
              const hintKey = `cfg.hint.${c.clave}`;
              const hint = t(hintKey) !== hintKey ? ` ${esc(t(hintKey))}` : "";
              const descripcion = tDB(`cfg.desc.${c.clave}`, c.descripcion || "");
              return `
              <tr>
                <th scope="row" data-label="${t("cfg.table.clave")}" class="cfg-row-head">
                  ${_renderEtiquetaConfig(c)}
                  <div class="cell-sub" id="cfg-desc-${esc(c.clave)}">${esc(descripcion)}${hint}</div>
                </th>
                <td data-label="${t("cfg.table.valor")}">${_renderValorConfig(c)}</td>
                <td data-label="${t("ui.acciones")}" class="cell-stack">${_renderAccionesConfig(c)}</td>
              </tr>
            `;
            }).join("")}
          </tbody>
        </table>
      </div>
    `;
  }

  holder.innerHTML = html;
  _conectarControlesConfig();
}

async function restablecerConfig() {
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("cfg.reset_confirm", { nombre: nombreAsistente }),
    detalle: t("confirm.irreversible"),
    confirmar: t("confirm.aceptar"),
    peligro: true,
    icono: "refresh",
  });
  if (!ok) return;
  try {
    const r = await api("/configuracion/restablecer", { method: "POST", body: JSON.stringify({ confirmar: true }) });
    toast(t("cfg.reset_ok", { n: r.restauradas, nombre: nombreAsistente }));
    await vistaConfiguracion();
  } catch (e) { toast(tError(e.message), true); }
}

function _validarValorConfig(clave, valorBruto) {
  const fila = _filasCfg.find(f => f.clave === clave);
  const valor = String(valorBruto ?? "").trim();

  if (fila?.tipo === "bool" || CONFIG_BOOL_KEYS.has(clave)) {
    return { ok: true, valor: _normalizarBooleano(valor) };
  }
  if (clave === "IDIOMA") {
    return ["es", "en"].includes(valor)
      ? { ok: true, valor }
      : { ok: false, motivo: "cfg.invalid.idioma" };
  }
  if (clave === "ONBOARDING_MODE") {
    return ["normal", "avanzado"].includes(valor)
      ? { ok: true, valor }
      : { ok: false, motivo: "cfg.invalid.opcion" };
  }
  if (clave === "MICROFONO") {
    return valor.length <= 200
      ? { ok: true, valor: valor || "default" }
      : { ok: false, motivo: "cfg.invalid.microfono" };
  }
  if (clave.endsWith("_PORT")) {
    const n = parseInt(valor, 10);
    return Number.isFinite(n) && n >= 1024 && n <= 65535
      ? { ok: true, valor: String(n) }
      : { ok: false, motivo: "cfg.port_invalid" };
  }
  if (clave.endsWith("_URL")) {
    try {
      const url = new URL(valor);
      if (!["http:", "https:"].includes(url.protocol) || /\s/.test(valor)) throw new Error("protocolo");
      return { ok: true, valor };
    } catch {
      return { ok: false, motivo: "cfg.invalid.url" };
    }
  }
  const dispositivo = String(_filasCfg.find(f => f.clave === "WHISPER_DEVICE")?.valor || "").trim();
  const computo = String(_filasCfg.find(f => f.clave === "WHISPER_COMPUTE_TYPE")?.valor || "").trim();
  if (clave === "WHISPER_DEVICE" || clave === "WHISPER_COMPUTE_TYPE") {
    const opciones = CONFIG_SELECTS[clave]?.map(o => o.valor) || [];
    if (!opciones.includes(valor)) return { ok: false, motivo: "cfg.invalid.opcion" };
    const dispositivoFinal = clave === "WHISPER_DEVICE" ? valor : dispositivo;
    const computoFinal = clave === "WHISPER_COMPUTE_TYPE" ? valor : computo;
    if (dispositivoFinal === "cpu" && ["float16", "int8_float16"].includes(computoFinal)) {
      return { ok: false, motivo: "cfg.invalid.whisper_combo" };
    }
    return { ok: true, valor };
  }
  if (clave === "WHISPER_LANGUAGE") {
    return !valor || /^[a-z]{2,3}$/i.test(valor)
      ? { ok: true, valor: valor.toLowerCase() }
      : { ok: false, motivo: "cfg.invalid.idioma" };
  }
  if (clave === "WAKEWORD_ACTIVA") {
    return valor && !valor.includes("..") && !/[\\/]/.test(valor)
      ? { ok: true, valor }
      : { ok: false, motivo: "cfg.invalid.wakeword" };
  }
  if (fila?.tipo === "int" || fila?.tipo === "float") {
    if (!valor || !Number.isFinite(Number(valor))) {
      return { ok: false, motivo: "cfg.invalid.numero" };
    }
    const numero = Number(valor);
    if (numero < 0 || (fila.tipo === "int" && !Number.isInteger(numero))) {
      return { ok: false, motivo: "cfg.invalid.numero" };
    }
    return { ok: true, valor: fila.tipo === "int" ? String(numero) : valor };
  }
  if (/_DIR$|_JS$|_RUTA$|WORKSPACE_ROOT$/.test(clave)) {
    return valor && !valor.includes("..")
      ? { ok: true, valor }
      : { ok: false, motivo: "cfg.invalid.ruta" };
  }
  return { ok: true, valor };
}

async function guardarConfig(clave) {
  const input = document.getElementById("cfg-" + clave);
  if (!input) return;
  const validado = _validarValorConfig(clave, input.value);
  if (!validado.ok) {
    const motivo = validado.motivo === "cfg.port_invalid"
      ? t("cfg.port_invalid", { valor: input.value, min: 1024, max: 65535 })
      : t(validado.motivo);
    input.setAttribute("aria-invalid", "true");
    input.focus({ preventScroll: true });
    return toast(t("cfg.invalid", { clave, motivo }), true);
  }
  input.removeAttribute("aria-invalid");
  try {
    const r = await api(`/configuracion/${encodeURIComponent(clave)}`, { method: "PUT", body: JSON.stringify({ valor: validado.valor }) });
    if (clave === "ONBOARDING_MODE" && window.VexiOnboarding && typeof window.VexiOnboarding.setModo === "function") {
      window.VexiOnboarding.setModo(validado.valor, true);
    }
    toast(t("cfg.saved", { nombre: nombreAsistente }));
    // Si el backend sincronizó alguna URL, recargamos para mostrarla actualizada.
    if (r?.sincronizadas?.length) await vistaConfiguracion();
  } catch (e) { toast(tError(e.message), true); }
}

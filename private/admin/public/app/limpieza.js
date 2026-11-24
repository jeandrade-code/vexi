// ==================================================================
// CONFIGURACIÓN > LIMPIEZA
// Inventario allowlist del servidor. El cliente sólo conoce IDs opacos;
// nunca envía rutas ni decide qué archivos existen.
// ==================================================================
"use strict";

const _LIMPIEZA_GRUPOS = {
  cache: { title: "group_cache", action: "action_cache", itemAction: "item_clean", icon: "refresh" },
  history: { title: "group_history", action: "action_history", itemAction: "item_clean_history", icon: "history" },
  database: { title: "group_database", action: "action_database", itemAction: "item_clean_database", icon: "archive" },
  resource: { title: "group_resource", action: "action_resource", itemAction: "item_clean_resource", icon: "folder" },
  generic: { title: "group_generic", action: "action_generic", itemAction: "item_clean", icon: "archive" },
};

const _LIMPIEZA_MAX_IDS_POR_LOTE = 250;

function _limpiezaLotes(ids) {
  const salida = [];
  for (let inicio = 0; inicio < ids.length; inicio += _LIMPIEZA_MAX_IDS_POR_LOTE) {
    salida.push(ids.slice(inicio, inicio + _LIMPIEZA_MAX_IDS_POR_LOTE));
  }
  return salida;
}

let _limpiezaDatos = null;
let _limpiezaSeleccion = new Set();
let _limpiezaCargando = false;
let _limpiezaLimpiando = false;
let _limpiezaPeticion = 0;

/* Todas las etiquetas de Limpieza viven en los diccionarios ES/EN. El
   prefijo mantiene el módulo aislado y permite detectar claves faltantes. */
function tLimpieza(clave, params = {}) {
  const completa = `cfg.limpieza.${clave}`;
  const traducida = t(completa, params);
  return traducida === completa ? clave : traducida;
}

function _limpiezaNumero(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) && numero >= 0 ? numero : 0;
}

function _limpiezaNormalizar(respuesta) {
  const gruposEntrada = Array.isArray(respuesta?.grupos) ? respuesta.grupos : [];
  const grupos = gruposEntrada.map((grupo) => {
    const tipoCrudo = String(grupo?.tipo || grupo?.id || "generic").toLowerCase();
    const tipo = _LIMPIEZA_GRUPOS[tipoCrudo] ? tipoCrudo : "generic";
    const elementosEntrada = Array.isArray(grupo?.elementos) ? grupo.elementos : [];
    const elementos = elementosEntrada.map((elemento) => {
      const tipoElementoCrudo = String(elemento?.tipo || tipo).toLowerCase();
      return {
        id: String(elemento?.id || ""),
        tipo: _LIMPIEZA_GRUPOS[tipoElementoCrudo] ? tipoElementoCrudo : tipo,
        nombre: String(elemento?.nombre || elemento?.id || ""),
        bytes: _limpiezaNumero(elemento?.bytes),
        archivos: _limpiezaNumero(elemento?.archivos),
        regenerable: elemento?.regenerable === true,
      };
    }).filter((elemento) => elemento.id);

    return {
      id: String(grupo?.id || tipo),
      tipo,
      irreversible: grupo?.irreversible === true || tipo === "resource",
      elementos,
    };
  });

  const elementosTotales = grupos.reduce((total, grupo) => total + grupo.elementos.length, 0);
  const bytesTotales = grupos.reduce(
    (total, grupo) => total + grupo.elementos.reduce((subtotal, elemento) => subtotal + elemento.bytes, 0),
    0,
  );
  const resumen = respuesta?.resumen || {};

  return {
    grupos,
    resumen: {
      bytes: resumen.bytes == null ? bytesTotales : _limpiezaNumero(resumen.bytes),
      items: resumen.items == null ? elementosTotales : _limpiezaNumero(resumen.items),
    },
  };
}

function _limpiezaBytes(bytes) {
  const numero = _limpiezaNumero(bytes);
  const locale = currentLang === "en" ? "en-US" : "es-ES";
  if (numero < 1024) return `${numero.toLocaleString(locale)} B`;
  const unidades = ["KB", "MB", "GB", "TB"];
  let valor = numero / 1024;
  let indice = 0;
  while (valor >= 1024 && indice < unidades.length - 1) {
    valor /= 1024;
    indice += 1;
  }
  const decimales = valor >= 100 ? 0 : (valor >= 10 ? 1 : 2);
  return `${valor.toLocaleString(locale, { maximumFractionDigits: decimales })} ${unidades[indice]}`;
}

function _limpiezaBuscarElemento(id) {
  for (const grupo of _limpiezaDatos?.grupos || []) {
    const elemento = grupo.elementos.find((item) => item.id === id);
    if (elemento) return { elemento, grupo };
  }
  return null;
}

function _limpiezaEsRecurso(id) {
  const encontrado = _limpiezaBuscarElemento(id);
  if (!encontrado) return false;
  return encontrado.grupo.tipo === "resource"
    || encontrado.elemento.tipo === "resource"
    || encontrado.grupo.irreversible === true;
}

function _limpiezaPuedeLimpiarElemento(elemento, grupo) {
  if (!elemento) return false;
  if ((grupo?.tipo || elemento.tipo) === "cache") return elemento.regenerable;
  return true;
}

function _limpiezaIdsLimpiablesGrupo(grupo) {
  return [...new Set((grupo?.elementos || [])
    .filter((elemento) => _limpiezaPuedeLimpiarElemento(elemento, grupo))
    .map((elemento) => elemento.id)
    .filter(Boolean))];
}

function _limpiezaTodosIdsLimpiables() {
  const ids = new Set();
  for (const grupo of _limpiezaDatos?.grupos || []) {
    _limpiezaIdsLimpiablesGrupo(grupo).forEach((id) => ids.add(id));
  }
  return [...ids];
}

function _limpiezaMetricas(ids) {
  const unicos = [...new Set(ids || [])];
  let bytes = 0;
  for (const id of unicos) {
    const encontrado = _limpiezaBuscarElemento(id);
    if (encontrado) bytes += encontrado.elemento.bytes;
  }
  return { total: unicos.length, bytes };
}

function _limpiezaClasificar(ids) {
  const clasificacion = { resource: 0, history: 0, database: 0, other: 0 };
  for (const id of new Set(ids || [])) {
    const encontrado = _limpiezaBuscarElemento(id);
    if (!encontrado) continue;
    const tipo = encontrado.grupo.tipo || encontrado.elemento.tipo || "generic";
    if (tipo === "resource" || encontrado.grupo.irreversible) clasificacion.resource += 1;
    else if (tipo === "history") clasificacion.history += 1;
    else if (tipo === "database") clasificacion.database += 1;
    else clasificacion.other += 1;
  }
  return clasificacion;
}

function _limpiezaOcupada() {
  return _limpiezaCargando || _limpiezaLimpiando;
}

function _limpiezaSkeleton() {
  return `
    <div class="cfg-limpieza-loading" role="status" aria-live="polite">
      <span class="sk-sr">${esc(tLimpieza("loading_inventory"))}</span>
      ${[0, 1, 2, 3].map(() => `
        <div class="cfg-limpieza-loading-card" aria-hidden="true">
          <div class="cfg-limpieza-loading-head">
            <span class="sk sk-circle"></span>
            <div class="sk-stack">${skLinea("is-60")}${skLinea("is-40")}</div>
          </div>
          ${skLinea()}${skLinea("is-90")}${skLinea("is-60")}
        </div>
      `).join("")}
    </div>`;
}

async function renderConfigLimpieza() {
  configuracionVista = "limpieza";
  if (typeof guardarSeccionActual === "function") guardarSeccionActual();
  ++_limpiezaPeticion;

  setView(
    tLimpieza("title"),
    tLimpieza("lede"),
    `
      <div class="cfg-limpieza" id="cfg-limpieza">
        <section class="cfg-limpieza-overview" aria-labelledby="cfg-limpieza-overview-title">
          <div class="cfg-limpieza-overview-copy">
            <h2 id="cfg-limpieza-overview-title">${esc(tLimpieza("overview_title"))}</h2>
            <p>${esc(tLimpieza("overview_desc"))}</p>
          </div>
          <dl class="cfg-limpieza-metrics">
            <div>
              <dt>${esc(tLimpieza("total_size"))}</dt>
              <dd id="cfg-limpieza-total-bytes">—</dd>
            </div>
            <div>
              <dt>${esc(tLimpieza("total_items"))}</dt>
              <dd id="cfg-limpieza-total-items">—</dd>
            </div>
          </dl>
        </section>

        <div class="cfg-limpieza-error" id="cfg-limpieza-error" role="alert" aria-live="assertive" aria-atomic="true" tabindex="-1" hidden></div>
        <div class="cfg-limpieza-result" id="cfg-limpieza-result" role="status" aria-live="polite" aria-atomic="true" hidden></div>

        <section class="cfg-limpieza-toolbar" aria-label="${esc(tLimpieza("selection_title"))}">
          <label class="cfg-limpieza-select-all" for="cfg-limpieza-select-all">
            <input type="checkbox" id="cfg-limpieza-select-all" />
            <span>${esc(tLimpieza("select_all"))}</span>
          </label>
          <p class="cfg-limpieza-selection-status" id="cfg-limpieza-selection-status" role="status" aria-live="polite"></p>
          <button type="button" class="btn btn-danger" id="cfg-limpieza-clean-selected" disabled>
            ${icon("trash")}${esc(tLimpieza("clean_selected"))}
          </button>
        </section>

        <div class="cfg-limpieza-groups" id="cfg-limpieza-groups" aria-busy="false">
          ${_limpiezaDatos ? "" : _limpiezaSkeleton()}
        </div>
      </div>
    `,
    `
      <button type="button" class="btn btn-ghost" id="cfg-btn-volver">
        ${icon("chevronLeft")}${esc(t("cfg.back"))}
      </button>
      <button type="button" class="btn btn-outline" id="cfg-limpieza-refresh">
        ${icon("refresh")}${esc(tLimpieza("reload"))}
      </button>
    `,
    trailConfiguracion(tLimpieza("title")),
  );

  _limpiezaConectarControlesGlobales();
  if (_limpiezaDatos) {
    _limpiezaPintarResumen();
    _limpiezaPintarGrupos();
  }
  await _limpiezaCargar();
}

function _limpiezaConectarControlesGlobales() {
  document.getElementById("cfg-btn-volver")?.addEventListener("click", () => {
    if (_limpiezaLimpiando) return;
    setConfiguracionVista("hub");
    if (typeof guardarSeccionActual === "function") guardarSeccionActual();
    vistaConfiguracion();
  });

  document.getElementById("cfg-limpieza-refresh")?.addEventListener("click", () => {
    _limpiezaCargar();
  });

  document.getElementById("cfg-limpieza-select-all")?.addEventListener("change", (evento) => {
    const marcar = evento.currentTarget.checked;
    const ids = _limpiezaTodosIdsLimpiables();
    if (marcar) ids.forEach((id) => _limpiezaSeleccion.add(id));
    else ids.forEach((id) => _limpiezaSeleccion.delete(id));
    _limpiezaActualizarSeleccionUI();
  });

  document.getElementById("cfg-limpieza-clean-selected")?.addEventListener("click", () => {
    _limpiezaEjecutar([..._limpiezaSeleccion]);
  });
}

function _limpiezaPintarResumen() {
  const resumen = _limpiezaDatos?.resumen;
  const bytes = document.getElementById("cfg-limpieza-total-bytes");
  const items = document.getElementById("cfg-limpieza-total-items");
  if (bytes) bytes.textContent = resumen ? _limpiezaBytes(resumen.bytes) : "—";
  if (items) items.textContent = resumen ? String(resumen.items) : "—";
}

function _limpiezaMetaGrupo(grupo) {
  return _LIMPIEZA_GRUPOS[grupo?.tipo] || _LIMPIEZA_GRUPOS.generic;
}

function _limpiezaMetaElemento(elemento, grupo) {
  const tipo = elemento?.tipo || grupo?.tipo || "generic";
  return _LIMPIEZA_GRUPOS[tipo] || _LIMPIEZA_GRUPOS.generic;
}

function _limpiezaPintarGrupos() {
  const holder = document.getElementById("cfg-limpieza-groups");
  if (!holder || !_limpiezaDatos) return;

  const grupos = _limpiezaDatos.grupos;
  const totalElementos = grupos.reduce((total, grupo) => total + grupo.elementos.length, 0);
  if (!grupos.length || !totalElementos) {
    holder.innerHTML = `<div class="cfg-limpieza-empty">${emptyState(tLimpieza("empty"))}</div>`;
    return;
  }

  holder.innerHTML = grupos.map((grupo, indiceGrupo) => {
    const meta = _limpiezaMetaGrupo(grupo);
    const titulo = tLimpieza(meta.title);
    const idsGrupo = _limpiezaIdsLimpiablesGrupo(grupo);
    const bytesGrupo = grupo.elementos.reduce((total, elemento) => total + elemento.bytes, 0);
    const archivosGrupo = grupo.elementos.reduce((total, elemento) => total + elemento.archivos, 0);
    const esRecurso = grupo.tipo === "resource" || grupo.irreversible;
    const tipoAccion = grupo.tipo === "resource" || grupo.tipo === "history"
      ? "btn-danger"
      : "btn-outline";

    const metricas = [tLimpieza("item_count", { n: grupo.elementos.length }), _limpiezaBytes(bytesGrupo)];
    if (archivosGrupo > 0) metricas.push(tLimpieza("files", { n: archivosGrupo }));

    return `
      <section class="cfg-limpieza-group${esRecurso ? " is-resource" : ""}" data-cfg-limpieza-group="${indiceGrupo}" aria-labelledby="cfg-limpieza-group-title-${indiceGrupo}">
        <header class="cfg-limpieza-group-head">
          <div class="cfg-limpieza-group-title">
            <span class="cfg-limpieza-group-icon" aria-hidden="true">${icon(meta.icon)}</span>
            <div>
              <h3 id="cfg-limpieza-group-title-${indiceGrupo}">${esc(titulo)}</h3>
              <p>${metricas.map((metrica) => `<span>${esc(metrica)}</span>`).join("")}</p>
            </div>
          </div>
          <div class="cfg-limpieza-group-actions">
            <label class="cfg-limpieza-group-select" for="cfg-limpieza-group-select-${indiceGrupo}">
              <input type="checkbox" id="cfg-limpieza-group-select-${indiceGrupo}" data-cfg-limpieza-group-select="${indiceGrupo}" aria-label="${esc(`${tLimpieza("select_group")}: ${titulo}`)}" ${idsGrupo.length ? "" : "disabled"} />
              <span>${esc(tLimpieza("select_group"))}</span>
            </label>
            <button type="button" class="btn ${tipoAccion}" data-cfg-limpieza-group-clean="${indiceGrupo}" ${idsGrupo.length ? "" : "disabled"}>
              ${icon(esRecurso || grupo.tipo === "history" ? "trash" : "refresh")}
              ${esc(tLimpieza(meta.action))}
            </button>
          </div>
        </header>

        ${esRecurso ? `
          <p class="cfg-limpieza-resource-note">
            ${icon("triangleAlert")}
            <span>${esc(tLimpieza("resource_notice"))}</span>
          </p>` : ""}

        ${grupo.elementos.length ? `
          <ul class="cfg-limpieza-items" role="list" aria-label="${esc(titulo)}">
            ${grupo.elementos.map((elemento, indiceElemento) => {
              const metaElemento = _limpiezaMetaElemento(elemento, grupo);
              const tipoElemento = tLimpieza(`type_${elemento.tipo || grupo.tipo}`);
              const puedeLimpiar = _limpiezaPuedeLimpiarElemento(elemento, grupo);
              const marcado = _limpiezaSeleccion.has(elemento.id);
              const idCheck = `cfg-limpieza-item-${indiceGrupo}-${indiceElemento}`;
              const accion = tLimpieza(metaElemento.itemAction);
              const itemRecurso = esRecurso || elemento.tipo === "resource";
              const itemHistorial = grupo.tipo === "history" || elemento.tipo === "history";
              const itemMeta = [tipoElemento, _limpiezaBytes(elemento.bytes)];
              if (elemento.archivos > 0) itemMeta.push(tLimpieza("files", { n: elemento.archivos }));

              return `
                <li class="cfg-limpieza-item">
                  <label class="cfg-limpieza-item-select" for="${idCheck}">
                    <input type="checkbox" id="${idCheck}" data-cfg-limpieza-item-check data-cfg-limpieza-group="${indiceGrupo}" data-cfg-limpieza-item="${indiceElemento}" ${marcado ? "checked" : ""} ${puedeLimpiar ? "" : "disabled"} />
                    <span class="cfg-limpieza-item-copy">
                      <strong>${esc(elemento.nombre)}</strong>
                      <span class="cfg-limpieza-item-meta">${itemMeta.map((metrica) => `<span>${esc(metrica)}</span>`).join("")}</span>
                    </span>
                  </label>
                  <div class="cfg-limpieza-item-actions">
                    ${elemento.regenerable ? `<span class="cfg-limpieza-badge">${esc(tLimpieza("regenerable"))}</span>` : ""}
                    ${!elemento.regenerable && itemHistorial ? `<span class="cfg-limpieza-badge is-danger">${esc(tLimpieza("not_recoverable"))}</span>` : ""}
                    ${!elemento.regenerable && !itemHistorial && !itemRecurso ? `<span class="cfg-limpieza-badge">${esc(tLimpieza("not_regenerable"))}</span>` : ""}
                    ${itemRecurso ? `<span class="cfg-limpieza-badge is-danger">${esc(tLimpieza("irreversible"))}</span>` : ""}
                    ${puedeLimpiar ? `
                      <button type="button" class="btn ${itemRecurso ? "btn-danger" : "btn-ghost"} btn-sm" data-cfg-limpieza-item-clean="${indiceGrupo}:${indiceElemento}" aria-label="${esc(`${accion}: ${elemento.nombre}`)}">
                        ${icon(itemRecurso ? "trash" : "refresh")}${esc(accion)}
                      </button>` : ""}
                  </div>
                </li>`;
            }).join("")}
          </ul>` : `<p class="cfg-limpieza-group-empty">${esc(tLimpieza("group_empty"))}</p>`}
      </section>`;
  }).join("");

  _limpiezaConectarControlesGrupos();
  _limpiezaActualizarSeleccionUI();
}

function _limpiezaConectarControlesGrupos() {
  document.querySelectorAll("[data-cfg-limpieza-group-select]").forEach((check) => {
    check.addEventListener("change", () => {
      const grupo = _limpiezaDatos?.grupos[Number(check.getAttribute("data-cfg-limpieza-group-select"))];
      const ids = _limpiezaIdsLimpiablesGrupo(grupo);
      if (check.checked) ids.forEach((id) => _limpiezaSeleccion.add(id));
      else ids.forEach((id) => _limpiezaSeleccion.delete(id));
      _limpiezaActualizarSeleccionUI();
    });
  });

  document.querySelectorAll("[data-cfg-limpieza-item-check]").forEach((check) => {
    check.addEventListener("change", () => {
      const id = _limpiezaIdDesdeControl(check);
      if (!id) return;
      if (check.checked) _limpiezaSeleccion.add(id);
      else _limpiezaSeleccion.delete(id);
      _limpiezaActualizarSeleccionUI();
    });
  });

  document.querySelectorAll("[data-cfg-limpieza-item-clean]").forEach((button) => {
    button.addEventListener("click", () => {
      const [indiceGrupo, indiceElemento] = button.getAttribute("data-cfg-limpieza-item-clean").split(":").map(Number);
      const grupo = _limpiezaDatos?.grupos[indiceGrupo];
      const elemento = grupo?.elementos[indiceElemento];
      if (!elemento || !_limpiezaPuedeLimpiarElemento(elemento, grupo)) return;
      _limpiezaEjecutar([elemento.id]);
    });
  });

  document.querySelectorAll("[data-cfg-limpieza-group-clean]").forEach((button) => {
    button.addEventListener("click", () => {
      const grupo = _limpiezaDatos?.grupos[Number(button.getAttribute("data-cfg-limpieza-group-clean"))];
      if (!grupo) return;
      _limpiezaEjecutar(_limpiezaIdsLimpiablesGrupo(grupo));
    });
  });
}

function _limpiezaIdDesdeControl(check) {
  const indiceGrupo = Number(check.getAttribute("data-cfg-limpieza-group"));
  const indiceElemento = Number(check.getAttribute("data-cfg-limpieza-item"));
  return _limpiezaDatos?.grupos[indiceGrupo]?.elementos[indiceElemento]?.id || "";
}

function _limpiezaActualizarSeleccionUI() {
  const todosIds = _limpiezaTodosIdsLimpiables();
  const seleccionados = todosIds.filter((id) => _limpiezaSeleccion.has(id));
  const metrics = _limpiezaMetricas(seleccionados);
  const ocupada = _limpiezaOcupada();

  document.querySelectorAll("[data-cfg-limpieza-item-check]").forEach((check) => {
    const id = _limpiezaIdDesdeControl(check);
    const grupo = _limpiezaDatos?.grupos[Number(check.getAttribute("data-cfg-limpieza-group"))];
    const elemento = grupo?.elementos[Number(check.getAttribute("data-cfg-limpieza-item"))];
    check.checked = !!id && _limpiezaSeleccion.has(id);
    check.disabled = ocupada || !_limpiezaPuedeLimpiarElemento(elemento, grupo);
  });

  const selectTodo = document.getElementById("cfg-limpieza-select-all");
  if (selectTodo) {
    selectTodo.checked = todosIds.length > 0 && seleccionados.length === todosIds.length;
    selectTodo.indeterminate = seleccionados.length > 0 && seleccionados.length < todosIds.length;
    selectTodo.disabled = !todosIds.length || ocupada;
  }

  document.querySelectorAll("[data-cfg-limpieza-group-select]").forEach((check) => {
    const grupo = _limpiezaDatos?.grupos[Number(check.getAttribute("data-cfg-limpieza-group-select"))];
    const ids = _limpiezaIdsLimpiablesGrupo(grupo);
    const cantidad = ids.filter((id) => _limpiezaSeleccion.has(id)).length;
    check.checked = ids.length > 0 && cantidad === ids.length;
    check.indeterminate = cantidad > 0 && cantidad < ids.length;
    check.disabled = !ids.length || ocupada;
  });

  const status = document.getElementById("cfg-limpieza-selection-status");
  if (status) {
    status.textContent = tLimpieza("selected", {
      n: metrics.total,
      bytes: _limpiezaBytes(metrics.bytes),
    });
  }

  const limpiarSeleccion = document.getElementById("cfg-limpieza-clean-selected");
  if (limpiarSeleccion) limpiarSeleccion.disabled = !metrics.total || ocupada;

  document.querySelectorAll("[data-cfg-limpieza-item-clean]").forEach((button) => {
    button.disabled = ocupada;
  });

  document.querySelectorAll("[data-cfg-limpieza-group-clean]").forEach((button) => {
    const grupo = _limpiezaDatos?.grupos[Number(button.getAttribute("data-cfg-limpieza-group-clean"))];
    button.disabled = ocupada || !_limpiezaIdsLimpiablesGrupo(grupo).length;
  });

  const refresh = document.getElementById("cfg-limpieza-refresh");
  if (refresh) refresh.disabled = ocupada;

  const back = document.getElementById("cfg-btn-volver");
  if (back) back.disabled = _limpiezaLimpiando;

  const groups = document.getElementById("cfg-limpieza-groups");
  if (groups) groups.setAttribute("aria-busy", String(ocupada));
}

function _limpiezaLimpiarError() {
  const holder = document.getElementById("cfg-limpieza-error");
  if (!holder) return;
  holder.hidden = true;
  holder.innerHTML = "";
}

function _limpiezaMostrarError(error) {
  const holder = document.getElementById("cfg-limpieza-error");
  if (!holder) return;
  const status = Number(error?.status);
  let clave = "error_generic";
  if (status === 400) clave = "error_400";
  else if (status === 403) clave = "error_403";
  else if (status === 404) clave = "error_404";
  else if (status === 409) clave = "error_409";

  const detalleCrudo = error?.data?.error || error?.message || tLimpieza("inventory_unavailable");
  const mensaje = tLimpieza(clave, { detalle: tError(String(detalleCrudo)) });
  holder.innerHTML = `
    ${icon("triangleAlert")}
    <div>
      <strong>${esc(tLimpieza("error"))}</strong>
      <p>${esc(mensaje)}</p>
    </div>`;
  holder.hidden = false;
  try { holder.focus(); } catch { /* sin foco */ }
}

function _limpiezaMostrarResultado(resultado) {
  const holder = document.getElementById("cfg-limpieza-result");
  if (!holder) return;
  const eliminados = _limpiezaNumero(resultado?.eliminados);
  const bytes = _limpiezaNumero(resultado?.bytes);
  const detalles = Array.isArray(resultado?.detalles) ? resultado.detalles : [];

  holder.innerHTML = `
    ${icon("circleCheck")}
    <div>
      <strong>${esc(tLimpieza("result_title"))}</strong>
      <p>${esc(tLimpieza("result_detail", { n: eliminados, bytes: _limpiezaBytes(bytes) }))}</p>
      ${detalles.length ? `<small>${esc(tLimpieza("result_actions", { n: detalles.length }))}</small>` : ""}
    </div>`;
  holder.hidden = false;
}

async function _limpiezaCargar(opciones = {}) {
  const peticion = ++_limpiezaPeticion;
  _limpiezaCargando = true;
  const holder = document.getElementById("cfg-limpieza-groups");

  if (holder && !_limpiezaDatos) holder.innerHTML = _limpiezaSkeleton();
  if (!opciones.conservarResultado) {
    const result = document.getElementById("cfg-limpieza-result");
    if (result) {
      result.hidden = true;
      result.innerHTML = "";
    }
  }
  if (!opciones.conservarError) _limpiezaLimpiarError();
  _limpiezaActualizarSeleccionUI();

  try {
    const respuesta = await api("/configuracion/limpieza");
    if (peticion !== _limpiezaPeticion) return;
    _limpiezaDatos = _limpiezaNormalizar(respuesta);
    const idsValidos = new Set(_limpiezaTodosIdsLimpiables());
    _limpiezaSeleccion = new Set([..._limpiezaSeleccion].filter((id) => idsValidos.has(id)));
    _limpiezaPintarResumen();
    _limpiezaPintarGrupos();
  } catch (error) {
    if (peticion !== _limpiezaPeticion) return;
    const errorActual = document.getElementById("cfg-limpieza-error");
    if (!opciones.conservarError || !errorActual || errorActual.hidden) {
      _limpiezaMostrarError(error);
    }
    if (holder && !_limpiezaDatos) {
      holder.innerHTML = `
        <div class="cfg-limpieza-error-state">
          ${icon("triangleAlert")}
          <strong>${esc(tLimpieza("inventory_unavailable"))}</strong>
          <button type="button" class="btn btn-outline" id="cfg-limpieza-retry">
            ${icon("refresh")}${esc(tLimpieza("reload"))}
          </button>
        </div>`;
      document.getElementById("cfg-limpieza-retry")?.addEventListener("click", () => _limpiezaCargar());
    }
  } finally {
    if (peticion === _limpiezaPeticion) {
      _limpiezaCargando = false;
      _limpiezaActualizarSeleccionUI();
    }
  }
}

function _limpiezaOpcionesConfirmacion(ids, metrics, clasificacion) {
  const comun = {
    confirmar: t("confirm.aceptar"),
    cancelar: t("confirm.cancelar"),
    icono: "refresh",
    peligro: false,
  };
  const bytes = _limpiezaBytes(metrics.bytes);
  const otros = Math.max(0, metrics.total - clasificacion.resource);

  if (clasificacion.resource > 0) {
    const mixto = otros > 0;
    return {
      ...comun,
      titulo: tLimpieza(mixto ? "confirm_mixed_resource_title" : "confirm_resource_title"),
      mensaje: tLimpieza(mixto ? "confirm_mixed_resource_message" : "confirm_resource_message", {
        n: clasificacion.resource,
        otros,
        bytes,
      }),
      detalle: tLimpieza(mixto ? "confirm_mixed_resource_detail" : "confirm_resource_detail"),
      confirmar: tLimpieza(mixto ? "confirm_mixed_accept" : "confirm_resource_accept"),
      peligro: true,
      icono: "triangleAlert",
      esperaSegundos: 5,
      textoEspera: tLimpieza("wait_template"),
    };
  }

  if (clasificacion.history > 0) {
    const mixto = metrics.total > clasificacion.history;
    return {
      ...comun,
      titulo: tLimpieza(mixto ? "confirm_mixed_history_title" : "confirm_history_title"),
      mensaje: tLimpieza(mixto ? "confirm_mixed_history_message" : "confirm_history_message", {
        otros: Math.max(0, metrics.total - clasificacion.history),
        bytes,
      }),
      detalle: tLimpieza(mixto ? "confirm_mixed_history_detail" : "confirm_history_detail"),
      peligro: true,
      icono: "trash",
    };
  }

  if (clasificacion.database > 0) {
    const mixto = metrics.total > clasificacion.database;
    return {
      ...comun,
      titulo: tLimpieza(mixto ? "confirm_mixed_database_title" : "confirm_database_title"),
      mensaje: tLimpieza(mixto ? "confirm_mixed_database_message" : "confirm_database_message", {
        n: clasificacion.database,
        otros: Math.max(0, metrics.total - clasificacion.database),
        bytes,
      }),
      detalle: tLimpieza(mixto ? "confirm_mixed_database_detail" : "confirm_database_detail"),
      icono: "archive",
    };
  }

  if (clasificacion.other > 0) {
    return {
      ...comun,
      titulo: tLimpieza("confirm_cache_title"),
      mensaje: tLimpieza("confirm_cache_message", { n: metrics.total, bytes }),
      detalle: tLimpieza("confirm_cache_detail"),
    };
  }

  return {
    ...comun,
    titulo: tLimpieza("confirm_title"),
    mensaje: tLimpieza("confirm_message", { n: metrics.total, bytes }),
    detalle: tLimpieza("confirm_detail"),
  };
}

async function _limpiezaSolicitarDesafios(lotes) {
  const desafios = [];
  for (const lote of lotes) {
    const idsRecurso = lote.filter((id) => _limpiezaEsRecurso(id));
    if (!idsRecurso.length) {
      desafios.push(null);
      continue;
    }
    const resultado = await api("/configuracion/limpieza/confirmacion", {
      method: "POST",
      body: { ids: idsRecurso, confirmar: true },
    });
    if (!resultado?.token) throw new Error(tLimpieza("error_409"));
    desafios.push(resultado);
  }
  return desafios;
}

async function _limpiezaEnviar(lotes, desafios) {
  const agregados = { ok: true, eliminados: 0, bytes: 0, detalles: [] };
  for (let indice = 0; indice < lotes.length; indice += 1) {
    const lote = lotes[indice];
    const desafio = desafios?.[indice] || null;
    const body = { ids: lote, confirmar: true };
    if (desafio) {
      body.irreversible = true;
      body.confirmacion = desafio.token;
    }
    const resultado = await api("/configuracion/limpieza", { method: "POST", body });
    agregados.eliminados += _limpiezaNumero(resultado?.eliminados);
    agregados.bytes += _limpiezaNumero(resultado?.bytes);
    if (Array.isArray(resultado?.detalles)) agregados.detalles.push(...resultado.detalles);
  }
  return agregados;
}

async function _limpiezaEjecutar(ids) {
  if (_limpiezaOcupada()) return;

  const idsUnicos = [...new Set((ids || []).filter(Boolean))];
  if (!idsUnicos.length) return;

  // Sólo se envían IDs presentes en el inventario recibido por el servidor.
  const idsConocidos = idsUnicos.filter((id) => !!_limpiezaBuscarElemento(id));
  if (idsConocidos.length !== idsUnicos.length) {
    _limpiezaMostrarError({ status: 409, message: tLimpieza("inventory_unavailable") });
    return;
  }

  const clasificacion = _limpiezaClasificar(idsConocidos);
  const metrics = _limpiezaMetricas(idsConocidos);
  const lotes = _limpiezaLotes(idsConocidos);

  // El servidor emite un desafío de un solo uso antes de abrir el diálogo.
  // Su temporizador de cinco segundos es la garantía de servidor; el contador
  // visible del diálogo comunica la misma espera al usuario.
  let desafios = [];
  if (clasificacion.resource > 0) {
    try {
      desafios = await _limpiezaSolicitarDesafios(lotes);
    } catch (error) {
      _limpiezaMostrarError(error);
      return;
    }
  }

  const confirmado = await confirmarAccion(
    _limpiezaOpcionesConfirmacion(idsConocidos, metrics, clasificacion),
  );
  if (!confirmado) return;

  _limpiezaLimpiando = true;
  _limpiezaLimpiarError();
  _limpiezaActualizarSeleccionUI();

  try {
    const resultado = await _limpiezaEnviar(lotes, desafios);
    _limpiezaSeleccion.clear();
    _limpiezaMostrarResultado(resultado);
    toast(tLimpieza("success", {
      n: resultado.eliminados,
      bytes: _limpiezaBytes(resultado.bytes),
    }));
    await _limpiezaCargar({ conservarResultado: true });
  } catch (error) {
    _limpiezaMostrarError(error);
    toast(tLimpieza("error"), true);
    await _limpiezaCargar({ conservarResultado: true, conservarError: true });
  } finally {
    _limpiezaLimpiando = false;
    _limpiezaActualizarSeleccionUI();
  }
}

// API pública del módulo: el hub y la subnavegación comparten el mismo
// traductor y renderer, sin duplicar la implementación de Limpieza.
window.tLimpieza = tLimpieza;
window.renderConfigLimpieza = renderConfigLimpieza;

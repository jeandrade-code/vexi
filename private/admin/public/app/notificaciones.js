/* Bandeja persistente de notificaciones: filtros, lectura y borrado. */
"use strict";

var notifEstado = "todas";
var notifTipo = "";
var notifBusqueda = "";
var notifDatos = { items: [], total: 0, no_leidas: 0 };
var notifCampanaDatos = [];
var notifOpciones = { sondeo_ms: 30000, max_items: 200 };
var notifTemporizador = null;
var notifFuente = null;
var notifCampanaIniciada = false;
var notifBotonActivo = null;
var notifUltimoConteo = null;

function notifBotonesCampana() {
  return ["btn-notificaciones", "btn-notificaciones-movil"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);
}

var NOTIF_TIPOS = {
  recordatorio: "bell",
  agenda: "calendarDays",
  plugin: "blocks",
  sistema: "sun",
};

function notifLocale() {
  return currentLang === "en" ? "en-US" : "es-ES";
}

function notifFecha(epoch) {
  if (!epoch) return "—";
  try {
    return new Intl.DateTimeFormat(notifLocale(), {
      day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    }).format(new Date(epoch));
  } catch {
    return new Date(epoch).toLocaleString();
  }
}

function notifEtiquetaTipo(tipo) {
  return t("notif.tipo." + (NOTIF_TIPOS[tipo] ? tipo : "sistema"));
}

function notifIconoTipo(tipo) {
  return icon(NOTIF_TIPOS[tipo] || "sun");
}

function notifPill(tipo) {
  const clases = {
    recordatorio: "pill-sky",
    agenda: "pill-sage",
    plugin: "pill-ochre",
    sistema: "pill",
  };
  return `<span class="pill ${clases[tipo] || "pill"}">${esc(notifEtiquetaTipo(tipo))}</span>`;
}

function notifAnunciar(mensaje) {
  const vivo = document.getElementById("notif-live");
  if (!vivo) return;
  vivo.textContent = "";
  requestAnimationFrame(() => { vivo.textContent = mensaje; });
}

function notifAnimarLlegada() {
  for (const id of ["notif-badge", "notif-badge-movil"]) {
    const badge = document.getElementById(id);
    if (!badge || badge.hidden) continue;
    badge.classList.remove("is-nueva");
    void badge.offsetWidth;
    badge.classList.add("is-nueva");
    clearTimeout(badge._notifPulso);
    badge._notifPulso = setTimeout(() => badge.classList.remove("is-nueva"), 900);
  }
  document.querySelectorAll(".notif-bell").forEach((campana) => {
    campana.classList.remove("is-sonando");
    void campana.offsetWidth;
    campana.classList.add("is-sonando");
    clearTimeout(campana._notifPulso);
    campana._notifPulso = setTimeout(() => campana.classList.remove("is-sonando"), 900);
  });
}

function notifActualizarBadge(conteo) {
  const n = Math.max(0, Number(conteo?.no_leidas) || 0);
  const previo = notifUltimoConteo;
  notifUltimoConteo = n;
  const texto = n > 99 ? "99+" : String(n);
  for (const id of ["notif-badge", "notif-badge-movil"]) {
    const badge = document.getElementById(id);
    if (!badge) continue;
    badge.textContent = texto;
    badge.hidden = n === 0;
  }
  const etiqueta = n > 0 ? t("notif.badge", { n }) : t("notif.title");
  for (const boton of notifBotonesCampana()) {
    boton.setAttribute("aria-label", etiqueta);
  }
  if (n > 0 && previo !== null && n > previo) notifAnimarLlegada();
}

async function notifCargarConteo() {
  try {
    const conteo = await api("/notificaciones/conteo");
    notifActualizarBadge(conteo);
    return conteo;
  } catch {
    for (const id of ["notif-badge", "notif-badge-movil"]) {
      const badge = document.getElementById(id);
      if (badge) badge.hidden = true;
    }
    return null;
  }
}

async function notifCargarOpciones() {
  try {
    const opciones = await api("/notificaciones/opciones");
    notifOpciones = { ...notifOpciones, ...(opciones || {}) };
  } catch {
    // El panel sigue funcionando con el intervalo por defecto.
  }
}

function notifQuery() {
  const p = new URLSearchParams();
  if (notifEstado !== "todas") p.set("estado", notifEstado);
  if (notifTipo) p.set("tipo", notifTipo);
  if (notifBusqueda) p.set("q", notifBusqueda);
  p.set("limite", String(notifOpciones.max_items || 200));
  return p.toString();
}

function notifFila(item) {
  const titulo = item.titulo || t("notif.sin_titulo");
  const fechaIso = new Date(item.creado_en).toISOString();
  return `
    <tr data-notif-id="${item.id}">
      <td data-label="${esc(t("notif.col.titulo"))}">
        <div class="notif-titulo">${notifIconoTipo(item.tipo)}<span>${esc(titulo)}</span></div>
        ${item.mensaje ? `<small class="notif-mensaje">${esc(item.mensaje)}</small>` : ""}
      </td>
      <td data-label="${esc(t("notif.col.tipo"))}">${notifPill(item.tipo)}</td>
      <td data-label="${esc(t("notif.col.fecha"))}">
        <time datetime="${fechaIso}">${esc(notifFecha(item.creado_en))}</time>
      </td>
      <td data-label="${esc(t("notif.col.estado"))}">
        <span class="pill ${item.leida ? "pill" : "pill-sky"}">${esc(item.leida ? t("notif.estado.leidas") : t("notif.estado.no_leidas"))}</span>
      </td>
      <td data-label="${esc(t("notif.col.acciones"))}">
        <div class="notif-row-actions">
          ${item.leida ? "" : `<button type="button" class="btn-icon btn-xs" data-notif-leer="${item.id}"
            aria-label="${esc(t("notif.accion.leer") + ": " + titulo)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 12.5l5 5L20 6.5" /></svg>
          </button>`}
          <button type="button" class="btn-icon btn-xs" data-notif-borrar="${item.id}"
            aria-label="${esc(t("notif.accion.borrar") + ": " + titulo)}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
          </button>
        </div>
      </td>
    </tr>`;
}

function notifRenderLista() {
  const contenedor = document.getElementById("notif-tabla");
  if (!contenedor) return;
  const items = notifDatos.items || [];
  if (!items.length) {
    contenedor.innerHTML = emptyState(notifBusqueda || notifEstado !== "todas" || notifTipo
      ? t("notif.vacio.filtros") : t("notif.vacio"));
  } else {
    contenedor.innerHTML = `
      <table class="responsive">
        <thead>
          <tr>
            <th scope="col">${esc(t("notif.col.titulo"))}</th>
            <th scope="col">${esc(t("notif.col.tipo"))}</th>
            <th scope="col">${esc(t("notif.col.fecha"))}</th>
            <th scope="col">${esc(t("notif.col.estado"))}</th>
            <th scope="col">${esc(t("notif.col.acciones"))}</th>
          </tr>
        </thead>
        <tbody>${items.map(notifFila).join("")}</tbody>
      </table>`;
  }
  contenedor.setAttribute("aria-busy", "false");
  const resumen = document.getElementById("notif-resumen");
  if (resumen) {
    resumen.textContent = t("notif.bandeja") + " · " + notifDatos.no_leidas + " / " + notifDatos.total;
  }
}

async function notifCargarLista(mostrarEsqueleto) {
  if (seccionActual !== "notificaciones") return;
  const contenedor = document.getElementById("notif-tabla");
  if (contenedor) {
    contenedor.setAttribute("aria-busy", "true");
    if (mostrarEsqueleto) {
      contenedor.innerHTML = `<span class="sk-sr">${esc(t("notif.cargando"))}</span>${skeletonTabla(6, 5)}`;
    }
  }
  try {
    notifDatos = await api("/notificaciones?" + notifQuery());
    notifActualizarBadge({ no_leidas: notifDatos.no_leidas });
    notifRenderLista();
  } catch (e) {
    if (contenedor) {
      contenedor.setAttribute("aria-busy", "false");
      contenedor.innerHTML = emptyState(tError(e.message) || t("notif.error"));
    }
  }
}

function notifRenderCampana() {
  const lista = document.getElementById("notif-popover-list");
  if (!lista) return;
  if (!notifCampanaDatos.length) {
    lista.innerHTML = `<div class="notif-popover-vacio">${esc(t("notif.vacio"))}</div>`;
  } else {
    lista.innerHTML = notifCampanaDatos.map((item) => `
      <div class="notif-item ${item.leida ? "is-leida" : ""}">
        <div class="notif-item-icon" aria-hidden="true">${notifIconoTipo(item.tipo)}</div>
        <div class="notif-item-body">
          <strong>${esc(item.titulo || t("notif.sin_titulo"))}</strong>
          <small>${esc(notifFecha(item.creado_en))}</small>
        </div>
        <div class="notif-item-actions">
          ${item.leida ? "" : `<button type="button" class="btn-icon btn-xs" data-campana-leer="${item.id}"
            aria-label="${esc(t("notif.accion.leer"))}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 12.5l5 5L20 6.5" /></svg>
          </button>`}
          <button type="button" class="btn-icon btn-xs" data-campana-borrar="${item.id}"
            aria-label="${esc(t("notif.accion.borrar"))}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"
              stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
          </button>
        </div>
      </div>`).join("");
  }
  lista.setAttribute("aria-busy", "false");
}

async function notifCargarCampana() {
  const lista = document.getElementById("notif-popover-list");
  if (lista) {
    lista.setAttribute("aria-busy", "true");
    if (!notifCampanaDatos.length) lista.innerHTML = skeletonLista(3);
  }
  try {
    const r = await api("/notificaciones?limite=5");
    notifCampanaDatos = r.items || [];
    notifRenderCampana();
    await notifCargarConteo();
  } catch {
    notifCampanaDatos = [];
    notifRenderCampana();
  }
}

function notifCerrarCampana(devolverFoco) {
  const popover = document.getElementById("notif-popover");
  if (!popover || popover.hidden) return;
  popover.hidden = true;
  for (const boton of notifBotonesCampana()) boton.setAttribute("aria-expanded", "false");
  if (devolverFoco) (notifBotonActivo || document.getElementById("btn-notificaciones"))?.focus();
  notifBotonActivo = null;
}

async function notifAbrirCampana(boton) {
  const popover = document.getElementById("notif-popover");
  if (!popover || !boton) return;
  notifBotonActivo = boton;
  popover.hidden = false;
  for (const candidato of notifBotonesCampana()) {
    candidato.setAttribute("aria-expanded", candidato === boton ? "true" : "false");
  }
  await notifCargarCampana();
  document.getElementById("notif-popover-cerrar")?.focus();
}

async function notifMarcar(id) {
  try {
    await api(`/notificaciones/${id}/leida`, { method: "PATCH", body: {} });
    notifAnunciar(t("notif.marcada_leida"));
    await Promise.all([notifCargarConteo(), notifCargarCampana(), notifCargarLista()]);
  } catch (e) {
    toast(tError(e.message) || t("notif.error"), true);
  }
}

async function notifBorrar(id) {
  const confirmado = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("notif.confirm_borrar"),
    detalle: t("confirm.irreversible"),
    confirmar: t("notif.accion.borrar"),
    peligro: true,
    icono: "trash",
  });
  if (!confirmado) return;
  try {
    await api(`/notificaciones/${id}`, { method: "DELETE" });
    notifAnunciar(t("notif.borrada"));
    await Promise.all([notifCargarConteo(), notifCargarCampana(), notifCargarLista()]);
  } catch (e) {
    toast(tError(e.message) || t("notif.error"), true);
  }
}

async function notifAccionMasiva(ruta, mensaje, metodo) {
  try {
    await api(ruta, { method: metodo || "POST", body: {} });
    notifAnunciar(t(mensaje));
    await Promise.all([notifCargarConteo(), notifCargarCampana(), notifCargarLista()]);
  } catch (e) {
    toast(tError(e.message) || t("notif.error"), true);
  }
}

function notifIniciarCampana() {
  if (notifCampanaIniciada) return;
  const botones = notifBotonesCampana();
  if (!botones.length) return;
  notifCampanaIniciada = true;

  for (const boton of botones) {
    boton.addEventListener("click", () => {
      const popover = document.getElementById("notif-popover");
      if (popover && !popover.hidden) notifCerrarCampana(false);
      else notifAbrirCampana(boton);
    });
  }
  document.getElementById("notif-popover-cerrar")?.addEventListener("click", () => notifCerrarCampana(true));
  document.getElementById("notif-popover-ver")?.addEventListener("click", () => {
    notifCerrarCampana(false);
    irASeccion("notificaciones");
  });
  document.addEventListener("click", (evento) => {
    const popover = document.getElementById("notif-popover");
    const fuera = !botones.some((boton) => boton.contains(evento.target));
    if (popover && !popover.hidden && !popover.contains(evento.target) && fuera) {
      notifCerrarCampana(false);
    }
  });
  document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape") notifCerrarCampana(true);
  });

  const lista = document.getElementById("notif-popover-list");
  lista?.addEventListener("click", (evento) => {
    const leer = evento.target.closest("[data-campana-leer]");
    if (leer) { notifMarcar(Number(leer.getAttribute("data-campana-leer"))); return; }
    const borrar = evento.target.closest("[data-campana-borrar]");
    if (borrar) notifBorrar(Number(borrar.getAttribute("data-campana-borrar")));
  });

  const anteriorIdioma = window.onLanguageChange;
  window.onLanguageChange = () => {
    if (typeof anteriorIdioma === "function") anteriorIdioma();
    notifCargarConteo();
  };

  notifCargarOpciones().finally(() => {
    notifCargarConteo();
    notifAsegurarActualizaciones();
  });
}

function notifAsegurarActualizaciones() {
  if (notifTemporizador || notifFuente) return;
  if (typeof EventSource !== "undefined") {
    try {
      notifFuente = new EventSource("/api/notificaciones/stream");
      notifFuente.addEventListener("conteo", (evento) => {
        try { notifActualizarBadge(JSON.parse(evento.data)); } catch { /* ignora */ }
      });
      notifFuente.addEventListener("nueva", (evento) => {
        let datos = {};
        try { datos = JSON.parse(evento.data); } catch { /* ignora */ }
        notifAnunciar(`${t("notif.nueva")}: ${datos.titulo || ""}`.trim());
        notifAnimarLlegada();
        notifCargarConteo();
        notifCargarCampana();
        if (seccionActual === "notificaciones") notifCargarLista();
      });
      notifFuente.addEventListener("error", () => {
        notifFuente?.close();
        notifFuente = null;
      });
    } catch {
      notifFuente = null;
    }
  }
  const intervalo = Math.min(600000, Math.max(5000, Number(notifOpciones.sondeo_ms) || 30000));
  notifTemporizador = setInterval(() => {
    notifCargarConteo();
    notifCargarCampana();
    if (seccionActual === "notificaciones") notifCargarLista();
  }, intervalo);
}

async function vistaNotificaciones() {
  setView(
    t("notif.title"),
    t("notif.lede"),
    `
    <div class="notif-view">
      <search aria-label="${esc(t("notif.buscar"))}">
        <form class="filter-bar notif-filtros" id="notif-filtros">
        <div class="filter-row">
          <div class="notif-campo">
            <label for="notif-estado">${esc(t("notif.filtro.estado"))}</label>
            <select id="notif-estado" name="estado">
              <option value="todas">${esc(t("notif.estado.todas"))}</option>
              <option value="no_leida">${esc(t("notif.estado.no_leidas"))}</option>
              <option value="leida">${esc(t("notif.estado.leidas"))}</option>
            </select>
          </div>
          <div class="notif-campo">
            <label for="notif-tipo">${esc(t("notif.filtro.tipo"))}</label>
            <select id="notif-tipo" name="tipo">
              <option value="">${esc(t("notif.tipo.todos"))}</option>
              <option value="recordatorio">${esc(t("notif.tipo.recordatorio"))}</option>
              <option value="agenda">${esc(t("notif.tipo.agenda"))}</option>
              <option value="plugin">${esc(t("notif.tipo.plugin"))}</option>
              <option value="sistema">${esc(t("notif.tipo.sistema"))}</option>
            </select>
          </div>
          <div class="notif-campo notif-campo-buscar">
            <label for="notif-q">${esc(t("notif.buscar"))}</label>
            <input id="notif-q" name="q" type="search" autocomplete="off" autocapitalize="none" spellcheck="false"
              placeholder="${esc(t("notif.buscar"))}" value="${esc(notifBusqueda)}">
          </div>
          <button type="submit" class="btn btn-outline">${icon("search")}${esc(t("notif.buscar"))}</button>
          <button type="button" class="btn btn-ghost" id="notif-limpiar">${esc(t("notif.limpiar"))}</button>
        </div>
        </form>
      </search>

      <div class="notif-cabecera">
        <p class="notif-resumen" id="notif-resumen" role="status" aria-live="polite">${esc(t("notif.cargando"))}</p>
        <div class="notif-acciones">
          <button type="button" class="btn btn-ghost" id="notif-leer-todas">${icon("bell")}${esc(t("notif.accion.leer_todas"))}</button>
          <button type="button" class="btn btn-ghost" id="notif-borrar-leidas">${esc(t("notif.accion.borrar_leidas"))}</button>
          <button type="button" class="btn btn-danger" id="notif-borrar-todas">${icon("trash")}${esc(t("notif.accion.borrar_todas"))}</button>
        </div>
      </div>

      <div class="table-wrap notif-tabla" id="notif-tabla" aria-busy="true">
        <span class="sk-sr">${esc(t("notif.cargando"))}</span>
        ${skeletonTabla(6, 5)}
      </div>
    </div>`,
    "",
    [{ label: t("nav.inicio") }, { label: t("nav.grupo.productividad") }, { label: t("notif.title") }]
  );

  document.getElementById("notif-filtros")?.addEventListener("submit", (evento) => {
    evento.preventDefault();
    notifEstado = document.getElementById("notif-estado")?.value || "todas";
    notifTipo = document.getElementById("notif-tipo")?.value || "";
    notifBusqueda = document.getElementById("notif-q")?.value.trim() || "";
    notifCargarLista(true);
  });
  document.getElementById("notif-limpiar")?.addEventListener("click", () => {
    notifEstado = "todas";
    notifTipo = "";
    notifBusqueda = "";
    const estado = document.getElementById("notif-estado");
    const tipo = document.getElementById("notif-tipo");
    const q = document.getElementById("notif-q");
    if (estado) estado.value = notifEstado;
    if (tipo) tipo.value = notifTipo;
    if (q) q.value = notifBusqueda;
    notifCargarLista(true);
  });
  document.getElementById("notif-leer-todas")?.addEventListener("click", () =>
    notifAccionMasiva("/notificaciones/leer-todas", "notif.todas_leidas"));
  document.getElementById("notif-borrar-leidas")?.addEventListener("click", async () => {
    const ok = await confirmarAccion({
      titulo: t("confirm.titulo_peligro"),
      mensaje: t("notif.confirm_borrar_leidas"),
      detalle: t("confirm.irreversible"),
      confirmar: t("notif.accion.borrar_leidas"),
      peligro: true,
      icono: "trash",
    });
    if (ok) notifAccionMasiva("/notificaciones/leidas", "notif.borradas", "DELETE");
  });
  document.getElementById("notif-borrar-todas")?.addEventListener("click", async () => {
    const ok = await confirmarAccion({
      titulo: t("confirm.titulo_peligro"),
      mensaje: t("notif.confirm_borrar_todas"),
      detalle: t("confirm.irreversible"),
      confirmar: t("notif.accion.borrar_todas"),
      peligro: true,
      icono: "trash",
    });
    if (ok) notifAccionMasiva("/notificaciones/todas", "notif.borradas", "DELETE");
  });
  document.getElementById("notif-tabla")?.addEventListener("click", (evento) => {
    const leer = evento.target.closest("[data-notif-leer]");
    if (leer) { notifMarcar(Number(leer.getAttribute("data-notif-leer"))); return; }
    const borrar = evento.target.closest("[data-notif-borrar]");
    if (borrar) notifBorrar(Number(borrar.getAttribute("data-notif-borrar")));
  });

  notifIniciarCampana();
  await Promise.all([notifCargarOpciones(), notifCargarLista()]);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", notifIniciarCampana, { once: true });
} else {
  notifIniciarCampana();
}

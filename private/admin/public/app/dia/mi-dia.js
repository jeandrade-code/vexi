// ==================================================================
// MI DÍA — resumen compartido por panel, voz y texto.
// Los datos vienen de /api/mi-dia, que lee directamente la misma BD
// que usan los comandos de voz. No hay caché local de datos.
// ==================================================================

var intervaloOrganizacion = null;

/* Estado exclusivo del mini-calendario de Mi día. No comparte eventos,
   filtros, fechas ni menús con el calendario visible. */
var mdCalEstado = {
  periodo: "",
  seleccion: "",
  hoy: "",
  zona: "",
  eventos: [],
  solicitud: 0,
  menuFoco: null,
  menuFecha: "",
  menuX: 0,
  menuY: 0,
  menuCerrando: false,
  dialogoFiltro: "",
  dialogoAccion: "",
  dialogoFecha: "",
  borrarPendiente: null,
  dialogoError: "",
  agendaError: "",
  recargarResumen: null,
};
var mdCalTipos = ["agenda", "recordatorio", "rutina"];

function orgLocale() {
  return (typeof currentLang !== "undefined" && currentLang === "en") ? "en-US" : "es-ES";
}

function orgFechaHoy() {
  try {
    return new Intl.DateTimeFormat(orgLocale(), {
      weekday: "long", day: "numeric", month: "long", year: "numeric",
    }).format(new Date());
  } catch {
    return new Date().toLocaleDateString();
  }
}

function orgEtiquetaEstado(estado) {
  const clave = "org.estado." + String(estado || "pendiente");
  return typeof t === "function" && t(clave) !== clave ? t(clave) : String(estado || "");
}

function orgCuando(recordatorio) {
  if (!recordatorio) return t("org.sin_fecha");
  const fecha = recordatorio.fecha_local || "";
  const hora = recordatorio.hora_local || "";
  const base = [fecha, hora].filter(Boolean).join(" · ");
  const tipo = recordatorio.recurrencia && recordatorio.recurrencia.tipo;
  return tipo && tipo !== "ninguna" ? base + " · " + t("org.recordatorio.recurrencia." + tipo) : base;
}

async function iniciarSondeoOrganizacion(recargar) {
  if (intervaloOrganizacion) clearInterval(intervaloOrganizacion);
  // La opción se lee de forma asíncrona: si mientras tanto el usuario cambió
  // de pestaña, esta llamada ya no debe instalar el sondeo de la pestaña vieja.
  const solicitud = typeof productividadEstado !== "undefined"
    ? productividadEstado.solicitud : 0;
  const ms = await opcionUIEntero("ORGANIZACION_SONDEO_MS", 10000, 1000, 600000);
  if (typeof productividadEstado !== "undefined" && solicitud !== productividadEstado.solicitud) return;
  window.__orgRecargar = recargar;
  intervaloOrganizacion = setInterval(() => {
    const secciones = ["mi-dia", "productividad", "notas", "recordatorios"];
    if (typeof seccionActual !== "undefined" && secciones.indexOf(seccionActual) === -1) return;
    if (typeof window.__orgRecargar === "function") window.__orgRecargar();
  }, ms);
}

function orgListaRecordatorios(items, vacio) {
  if (!items || !items.length) return emptyState(vacio);
  return `<div class="org-list">${items.map(r => `
    <article class="org-item ${r.estado === "cancelado" ? "is-muted" : ""}">
      <div class="org-item-main">
        <div class="org-item-title">${esc(r.titulo)}</div>
        <div class="org-item-meta">${icon("clock")}<span>${esc(orgCuando(r))}</span></div>
        ${r.descripcion ? `<p class="org-item-desc">${esc(r.descripcion)}</p>` : ""}
      </div>
      <span class="pill ${r.estado === "vencido" ? "pill-warn" : "pill-neutral"}">${esc(r.estado === "vencido" ? t("org.resumen.vencidos") : orgEtiquetaEstado(r.estado))}</span>
    </article>
  `).join("")}</div>`;
}

// ==================================================================
// MINI-CALENDARIO DE MI DÍA
// Estado, carga, menú y diálogo propios: no altera el calendario grande.
// ==================================================================

function mdCalHoyClave(zona) {
  if (zona) {
    try {
      const partes = new Intl.DateTimeFormat("en-CA", {
        timeZone: zona,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const valor = (tipo) => partes.find((parte) => parte.type === tipo)?.value;
      return calClave(Number(valor("year")), Number(valor("month")), Number(valor("day")));
    } catch {
      /* La zona configurada no está disponible: usamos la fecha local. */
    }
  }
  const hoy = new Date();
  return calClave(hoy.getFullYear(), hoy.getMonth() + 1, hoy.getDate());
}

function mdCalPrepararPeriodo() {
  if (!calParse(mdCalEstado.periodo)) {
    const hoy = mdCalEstado.hoy || mdCalHoyClave(mdCalEstado.zona);
    const p = calParse(hoy);
    mdCalEstado.periodo = calClave(p.anio, p.mes, 1);
  }
  if (!calParse(mdCalEstado.seleccion)) mdCalEstado.seleccion = mdCalEstado.periodo;
}

/* La cuadrícula siempre ocupa seis semanas de lunes a domingo. El rango
   cargado coincide con las celdas mostradas, incluidos los días adyacentes. */
function mdCalRango() {
  mdCalPrepararPeriodo();
  const p = calParse(mdCalEstado.periodo);
  if (!p) return null;
  const primero = calClave(p.anio, p.mes, 1);
  const diaSemana = (new Date(Date.UTC(p.anio, p.mes - 1, 1)).getUTCDay() + 6) % 7;
  const desde = calSumar(primero, -diaSemana);
  return {
    primero,
    desde,
    hasta: calSumar(desde, 41),
  };
}

function mdCalEsActual(solicitud, node) {
  return solicitud === mdCalEstado.solicitud
    && typeof seccionActual !== "undefined"
    && seccionActual === "mi-dia"
    && !!node
    && node.isConnected;
}

function mdCalEventosDe(fecha) {
  return mdCalEstado.eventos
    .filter((evento) => evento.fecha_local === fecha && mdCalTipos.includes(evento.tipo))
    .sort((a, b) => String(a.hora_local || "").localeCompare(String(b.hora_local || "")));
}

function mdCalTiposDe(eventos) {
  return mdCalTipos.filter((tipo) => eventos.some((evento) => evento.tipo === tipo));
}

function mdCalTraducir(clave, respaldo, respaldoEn) {
  const ingles = typeof currentLang !== "undefined" && currentLang === "en";
  if (typeof t !== "function") return ingles ? (respaldoEn || respaldo) : respaldo;
  const valor = t(clave);
  if (valor && valor !== clave) return valor;
  return ingles ? (respaldoEn || respaldo) : respaldo;
}

function mdCalTipoEtiqueta(tipo) {
  const fallbacks = {
    agenda: ["Agenda", "Agenda"],
    recordatorio: ["Alertas", "Alerts"],
    rutina: ["Rutinas", "Routines"],
  };
  const valores = fallbacks[tipo] || [tipo, tipo];
  return mdCalTraducir("cal.fuente." + tipo, valores[0], valores[1]);
}

function mdCalEtiquetaDia(fecha, eventos) {
  const fechaTexto = calFormato(fecha, {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  if (!eventos.length) {
    return `${fechaTexto}: ${mdCalTraducir("cal.sin_eventos", "Sin eventos para este día.", "No events for this day.")}`;
  }
  const tipos = mdCalTiposDe(eventos).map((tipo) => mdCalTipoEtiqueta(tipo)).join(", ");
  const palabra = mdCalTraducir("cal.eventos", "eventos", "events");
  return `${fechaTexto}: ${eventos.length} ${palabra}. ${tipos}`;
}

/* El esqueleto conserva las mismas seis filas que la cuadrícula final para
   evitar un salto de altura durante la carga. */
function mdCalSkeleton() {
  return `<div class="sk-calendario" aria-hidden="true">
    <div class="sk-cal-cab">${Array.from({ length: 7 }, () => `<span class="sk sk-line is-60"></span>`).join("")}</div>
    <div class="sk-cal-grid">${Array.from({ length: 42 }, (_, i) => `<span class="sk sk-cal-celda ${i % 7 === 0 ? "is-muted" : ""}"></span>`).join("")}</div>
  </div>`;
}

function mdCalAnunciarSeleccion() {
  const live = document.getElementById("md-cal-live");
  if (!live) return;
  const eventos = mdCalEventosDe(mdCalEstado.seleccion);
  live.textContent = mdCalEtiquetaDia(mdCalEstado.seleccion, eventos);
}

function mdCalRender(focoFecha, anunciar) {
  const grid = document.getElementById("md-cal-grid");
  const rango = mdCalRango();
  if (!grid || !rango) return;

  const periodo = calParse(mdCalEstado.periodo);
  const hoy = mdCalEstado.hoy || mdCalHoyClave(mdCalEstado.zona);
  const periodoTexto = calFormato(mdCalEstado.periodo, { month: "long", year: "numeric" });
  const cabecera = Array.from({ length: 7 }, (_, indice) =>
    `<span>${esc(calFormato(calSumar(rango.desde, indice), { weekday: "short" }))}</span>`
  ).join("");

  const celdas = Array.from({ length: 42 }, (_, indice) => {
    const clave = calSumar(rango.desde, indice);
    const fecha = calParse(clave);
    const eventos = mdCalEventosDe(clave);
    const fueraDeMes = !periodo || fecha.mes !== periodo.mes;
    const esHoy = clave === hoy;
    const seleccionada = clave === mdCalEstado.seleccion;
    const puntos = mdCalTiposDe(eventos).map((tipo) =>
      `<i class="md-cal-punto md-cal-punto--${tipo}" aria-hidden="true"></i>`
    ).join("");
    return `<button type="button"
      class="md-cal-dia${fueraDeMes ? " is-outside" : ""}${esHoy ? " is-today" : ""}${seleccionada ? " is-selected" : ""}${eventos.length ? " has-agenda" : ""}"
      data-md-cal-date="${clave}"
      aria-label="${esc(mdCalEtiquetaDia(clave, eventos))}"
      aria-pressed="${seleccionada ? "true" : "false"}"
      aria-expanded="false"
      aria-haspopup="menu"
      aria-controls="md-cal-ctx-menu"
      aria-keyshortcuts="ContextMenu Shift+F10"
      tabindex="${seleccionada ? "0" : "-1"}"
      ${esHoy ? 'aria-current="date"' : ""}>
      <span class="md-cal-numero">${fecha.dia}</span>
      ${puntos ? `<span class="md-cal-puntos" aria-hidden="true">${puntos}</span>` : ""}
    </button>`;
  }).join("");

  grid.setAttribute("aria-busy", "false");
  grid.setAttribute("aria-label", `${mdCalTraducir("cal.title", "Calendario", "Calendar")}, ${periodoTexto}`);
  grid.innerHTML = `
    <div class="md-cal-semana" aria-hidden="true">${cabecera}</div>
    <div class="md-cal-dias">${celdas}</div>
  `;

  const periodoEl = document.getElementById("md-cal-periodo");
  if (periodoEl) periodoEl.textContent = periodoTexto;
  if (anunciar !== false) mdCalAnunciarSeleccion();

  if (focoFecha) {
    const boton = [...grid.querySelectorAll("[data-md-cal-date]")]
      .find((item) => item.getAttribute("data-md-cal-date") === focoFecha);
    boton?.focus({ preventScroll: true });
  }
  const menu = document.getElementById("md-cal-ctx-menu");
  if (mdCalEstado.menuFecha && (mdCalMenuAbierto(menu) || menu?.classList.contains("is-fallback-open"))) {
    const celdaMenu = [...grid.querySelectorAll("[data-md-cal-date]")]
      .find((item) => item.getAttribute("data-md-cal-date") === mdCalEstado.menuFecha);
    mdCalActualizarMenuExpandido(celdaMenu || null);
  }
  mdCalRenderAgenda();
}

function mdCalAgendaEventoHtml(evento) {
  const hora = String(evento.hora_local || "");
  const fechaHora = hora ? `${evento.fecha_local}T${hora}` : evento.fecha_local;
  return `<li class="md-cal-agenda-event${hora ? "" : " is-all-day"}">
    ${hora ? `<time datetime="${esc(fechaHora)}">${esc(hora)}</time>` : ""}
    <span class="md-cal-agenda-event-copy">
      <strong>${esc(evento.titulo || "")}</strong>
      <span>${esc(mdCalTipoEtiqueta(evento.tipo))}</span>
    </span>
  </li>`;
}

function mdCalRenderAgenda() {
  const lista = document.getElementById("md-cal-agenda-list");
  const fechaEl = document.getElementById("md-cal-agenda-date");
  if (!lista) return;

  const fecha = mdCalEstado.seleccion;
  const eventos = mdCalEventosDe(fecha);
  if (fechaEl) {
    fechaEl.dateTime = fecha;
    fechaEl.textContent = calFormato(fecha, {
      weekday: "short", day: "numeric", month: "short",
    });
  }

  lista.setAttribute("aria-busy", "false");
  if (mdCalEstado.agendaError) {
    lista.innerHTML = `<p class="md-cal-agenda-error" role="status">${esc(mdCalEstado.agendaError)}</p>`;
    return;
  }
  lista.innerHTML = eventos.length
    ? `<ul class="md-cal-agenda-eventos" role="list">${eventos.map(mdCalAgendaEventoHtml).join("")}</ul>`
    : `<p class="md-cal-agenda-empty">${esc(mdCalTraducir("cal.sin_eventos", "Sin eventos para este día.", "No events for this day."))}</p>`;
}

function mdCalActualizarSeleccion() {
  const grid = document.getElementById("md-cal-grid");
  if (!grid) return;
  grid.querySelectorAll("[data-md-cal-date]").forEach((boton) => {
    const seleccionado = boton.getAttribute("data-md-cal-date") === mdCalEstado.seleccion;
    boton.classList.toggle("is-selected", seleccionado);
    boton.setAttribute("aria-pressed", seleccionado ? "true" : "false");
    boton.tabIndex = seleccionado ? 0 : -1;
  });
  mdCalRenderAgenda();
  mdCalAnunciarSeleccion();
}

function mdCalSeleccionar(fecha, cambiarPeriodo) {
  const p = calParse(fecha);
  if (!p) return;
  mdCalEstado.seleccion = fecha;
  const periodo = calClave(p.anio, p.mes, 1);
  if (cambiarPeriodo !== false && periodo !== mdCalEstado.periodo) {
    mdCalEstado.periodo = periodo;
    mdCalCargar();
    return;
  }
  mdCalActualizarSeleccion();
}

function mdCalMoverFocoDia(celda, tecla) {
  const fecha = celda?.getAttribute("data-md-cal-date");
  const rango = mdCalRango();
  if (!fecha || !rango) return false;

  let destino = "";
  if (tecla === "ArrowLeft") destino = calSumar(fecha, -1);
  else if (tecla === "ArrowRight") destino = calSumar(fecha, 1);
  else if (tecla === "ArrowUp") destino = calSumar(fecha, -7);
  else if (tecla === "ArrowDown") destino = calSumar(fecha, 7);
  else if (tecla === "Home" || tecla === "End") {
    const p = calParse(fecha);
    const diaSemana = (new Date(Date.UTC(p.anio, p.mes - 1, p.dia)).getUTCDay() + 6) % 7;
    destino = calSumar(fecha, (tecla === "Home" ? -diaSemana : 6 - diaSemana));
  } else return false;

  if (destino < rango.desde || destino > rango.hasta) return false;
  mdCalSeleccionar(destino, false);
  const grid = document.getElementById("md-cal-grid");
  const objetivo = [...(grid?.querySelectorAll("[data-md-cal-date]") || [])]
    .find((item) => item.getAttribute("data-md-cal-date") === destino);
  objetivo?.focus({ preventScroll: true });
  objetivo?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  return true;
}

function mdCalMover(meses) {
  const p = calParse(mdCalEstado.periodo) || calParse(mdCalEstado.hoy || mdCalHoyClave(mdCalEstado.zona));
  if (!p) return;
  const destino = new Date(Date.UTC(p.anio, p.mes - 1 + meses, 1));
  mdCalEstado.periodo = calClave(destino.getUTCFullYear(), destino.getUTCMonth() + 1, 1);
  mdCalEstado.seleccion = mdCalEstado.periodo;
  mdCalCargar();
}

function mdCalIrHoy() {
  const hoy = mdCalEstado.hoy || mdCalHoyClave(mdCalEstado.zona);
  const p = calParse(hoy);
  mdCalEstado.periodo = calClave(p.anio, p.mes, 1);
  mdCalEstado.seleccion = hoy;
  mdCalCargar();
}

function mdCalMostrarAviso(mensaje) {
  const aviso = document.getElementById("md-cal-aviso");
  if (!aviso) return;
  if (!mensaje) {
    aviso.hidden = true;
    aviso.innerHTML = "";
    return;
  }
  aviso.hidden = false;
  aviso.innerHTML = `
    <span>${icon("triangleAlert")}<span><strong>${esc(mdCalTraducir("cal.error", "No se pudo cargar el calendario.", "The calendar could not be loaded."))}</strong> ${esc(mensaje)}</span></span>
    <button type="button" class="btn btn-ghost btn-xs" id="md-cal-reintentar">${esc(mdCalTraducir("cal.reintentar", "Reintentar", "Retry"))}</button>
  `;
  aviso.querySelector("#md-cal-reintentar").onclick = () => mdCalCargar();
}

async function mdCalCargar() {
  const grid = document.getElementById("md-cal-grid");
  const rango = mdCalRango();
  if (!grid || !rango) return false;

  const solicitud = ++mdCalEstado.solicitud;
  const activo = document.activeElement;
  const focoFecha = grid.contains(activo) ? activo.getAttribute("data-md-cal-date") : "";
  grid.setAttribute("aria-busy", "true");
  grid.innerHTML = `<span class="sr-only" role="status">${esc(mdCalTraducir("ui.cargando", "Cargando…", "Loading…"))}</span>${mdCalSkeleton()}`;
  document.getElementById("md-cal-agenda-list")?.setAttribute("aria-busy", "true");

  try {
    const respuesta = await api(
      `/calendario?desde=${encodeURIComponent(rango.desde)}&hasta=${encodeURIComponent(rango.hasta)}`
    );
    if (!mdCalEsActual(solicitud, grid)) return false;
    mdCalEstado.zona = respuesta.zona || "";
    mdCalEstado.hoy = mdCalHoyClave(mdCalEstado.zona);
    mdCalEstado.eventos = (Array.isArray(respuesta.eventos) ? respuesta.eventos : [])
      .filter((evento) => evento && mdCalTipos.includes(evento.tipo));
    mdCalEstado.agendaError = "";
    mdCalRender(focoFecha);
    mdCalMostrarAviso("");
    return true;
  } catch {
    if (!mdCalEsActual(solicitud, grid)) return false;
    mdCalEstado.eventos = [];
    mdCalEstado.agendaError = mdCalTraducir(
      "cal.aviso_error",
      "El servicio de calendario no respondió. Revisa la conexión o vuelve a intentarlo.",
      "The calendar service did not respond. Check the connection or try again."
    );
    mdCalRender(focoFecha, false);
    mdCalMostrarAviso(mdCalEstado.agendaError);
    return false;
  }
}

/* La agenda y el resumen forman un único estado observable de Mi día.
   La recarga nunca pasa por el cargador del calendario grande, que conserva
   sus propios datos, filtros, selección y menús. */
async function mdCalRefrescarEstado() {
  const resumen = typeof mdCalEstado.recargarResumen === "function"
    ? mdCalEstado.recargarResumen()
    : Promise.resolve();
  const resultados = await Promise.allSettled([mdCalCargar(), resumen]);
  const calendario = resultados[0];
  return calendario.status === "fulfilled"
    && calendario.value !== false
    && resultados[1].status === "fulfilled";
}

function mdCalSoportaFocusgroup() {
  return typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;
}

function mdCalMenuItems() {
  const grupo = document.getElementById("md-cal-ctx-grupo");
  if (!grupo) return [];
  return [...grupo.querySelectorAll("button")]
    .filter((item) => item.closest("[focusgroup]") === grupo)
    .filter((item) => !item.disabled && item.getAttribute("aria-disabled") !== "true");
}

function mdCalPrepararRovingMenu(items) {
  if (mdCalSoportaFocusgroup()) return;
  items.forEach((item) => { item.tabIndex = -1; });
}

function mdCalActivarRovingMenu(item) {
  if (mdCalSoportaFocusgroup() || !item) return;
  mdCalMenuItems().forEach((boton) => {
    boton.tabIndex = boton === item ? 0 : -1;
  });
}

function mdCalInstalarMenuTeclado() {
  const grupo = document.getElementById("md-cal-ctx-grupo");
  if (!grupo) return;

  /* Los roles explícitos sólo existen en el respaldo: el focusgroup nativo
     infiere menu/menuitem y no debe quedar bloqueado por atributos ajenos. */
  if (!mdCalSoportaFocusgroup()) {
    grupo.setAttribute("role", "menu");
    grupo.querySelectorAll("button:not([role])").forEach((boton) => {
      boton.setAttribute("role", "menuitem");
    });
    mdCalPrepararRovingMenu(mdCalMenuItems());
  }
  if (grupo.dataset.mdCalTeclado) return;
  grupo.dataset.mdCalTeclado = "1";
  grupo.addEventListener("keydown", (evento) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(evento.key)) return;
    if (mdCalSoportaFocusgroup()) return;
    const items = mdCalMenuItems();
    const actual = items.indexOf(document.activeElement);
    if (actual < 0) return;
    evento.preventDefault();
    evento.stopPropagation();
    const siguiente = evento.key === "Home" ? 0
      : evento.key === "End" ? items.length - 1
      : (actual + (evento.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    const destino = items[siguiente];
    mdCalActivarRovingMenu(destino);
    destino?.focus({ preventScroll: true });
  }, true);
  grupo.addEventListener("focusin", (evento) => {
    if (mdCalSoportaFocusgroup()) return;
    const item = evento.target.closest("button");
    if (item && mdCalMenuItems().includes(item)) mdCalActivarRovingMenu(item);
  });
}

function mdCalMenuAbierto(menu) {
  try {
    return !!menu?.matches(":popover-open");
  } catch {
    return false;
  }
}

function mdCalObjetivoFocoMenu() {
  let objetivo = mdCalEstado.menuFoco;
  if (objetivo?.isConnected) return objetivo;
  const grid = document.getElementById("md-cal-grid");
  return grid
    ? [...grid.querySelectorAll("[data-md-cal-date]")]
      .find((item) => item.getAttribute("data-md-cal-date") === mdCalEstado.menuFecha) || null
    : null;
}

function mdCalRestaurarFocoMenu() {
  mdCalObjetivoFocoMenu()?.focus({ preventScroll: true });
}

function mdCalActualizarMenuExpandido(celda) {
  const grid = document.getElementById("md-cal-grid");
  if (!grid) return;
  grid.querySelectorAll("[data-md-cal-date][aria-expanded]").forEach((boton) => {
    boton.setAttribute("aria-expanded", boton === celda ? "true" : "false");
  });
}

function mdCalPosicionarMenuFallback(menu, x, y) {
  const hayAnchor = typeof CSS !== "undefined" && CSS.supports?.("position-area: block-end");
  if (hayAnchor && !menu.classList.contains("is-manual")) return;
  const rect = menu.getBoundingClientRect();
  const margen = 8;
  const ancho = window.visualViewport?.width || document.documentElement.clientWidth || window.innerWidth;
  const alto = window.visualViewport?.height || document.documentElement.clientHeight || window.innerHeight;
  const maxX = Math.max(margen, ancho - rect.width - margen);
  const maxY = Math.max(margen, alto - rect.height - margen);
  menu.style.left = Math.max(margen, Math.min(x, maxX)) + "px";
  menu.style.top = Math.max(margen, Math.min(y, maxY)) + "px";
}

function mdCalCerrarMenu(restaurar) {
  if (mdCalEstado.menuCerrando) return;
  const menu = document.getElementById("md-cal-ctx-menu");
  if (!menu) return;
  const soportaPopover = typeof menu.showPopover === "function";
  mdCalEstado.menuCerrando = true;

  try {
    if (restaurar) mdCalRestaurarFocoMenu();
    if (soportaPopover && mdCalMenuAbierto(menu)) {
      try { menu.hidePopover(); } catch { /* el popover ya pudo cerrarse */ }
    }
    menu.classList.remove("is-fallback-open", "is-manual");
    menu.style.left = "";
    menu.style.top = "";
    if (!soportaPopover) menu.hidden = true;

    mdCalPrepararRovingMenu(mdCalMenuItems());
    mdCalActualizarMenuExpandido(null);
    mdCalEstado.menuFoco = null;
    mdCalEstado.menuFecha = "";
    mdCalEstado.menuX = 0;
    mdCalEstado.menuY = 0;
  } finally {
    mdCalEstado.menuCerrando = false;
  }
}

function mdCalMenuCerradoExternamente(menu) {
  if (mdCalEstado.menuCerrando) return;
  const activo = document.activeElement;
  if (!activo || activo === document.body || menu.contains(activo)) mdCalRestaurarFocoMenu();
  mdCalPrepararRovingMenu(mdCalMenuItems());
  mdCalActualizarMenuExpandido(null);
  mdCalEstado.menuFoco = null;
  mdCalEstado.menuFecha = "";
  mdCalEstado.menuX = 0;
  mdCalEstado.menuY = 0;
}

function mdCalAbrirMenu(evento, celda) {
  const fecha = celda?.getAttribute("data-md-cal-date");
  if (!fecha) return;
  evento.preventDefault();
  evento.stopPropagation();

  const menu = document.getElementById("md-cal-ctx-menu");
  const ancla = document.getElementById("md-cal-ctx-ancla");
  if (!menu || !ancla) return;

  mdCalCerrarMenu(false);
  mdCalEstado.menuFecha = fecha;
  mdCalEstado.menuFoco = celda;
  mdCalActualizarMenuExpandido(celda);
  mdCalSeleccionar(fecha, false);

  const desdeTeclado = evento.type === "keydown" || (evento.clientX === 0 && evento.clientY === 0);
  const rect = celda.getBoundingClientRect();
  const x = desdeTeclado ? rect.left : evento.clientX;
  const y = desdeTeclado ? rect.bottom : evento.clientY;
  mdCalEstado.menuX = x;
  mdCalEstado.menuY = y;
  ancla.style.left = x + "px";
  ancla.style.top = y + "px";
  menu.hidden = false;
  menu.classList.remove("is-fallback-open", "is-manual");
  menu.style.left = "";
  menu.style.top = "";
  mdCalInstalarMenuTeclado();
  if (!desdeTeclado) celda.focus({ preventScroll: true });

  let abiertoNativo = false;
  if (typeof menu.showPopover === "function") {
    try {
      menu.showPopover({ source: ancla });
      abiertoNativo = true;
    } catch {
      try {
        menu.showPopover();
        abiertoNativo = true;
        menu.classList.add("is-manual");
      } catch {
        menu.classList.add("is-fallback-open", "is-manual");
      }
    }
  } else {
    menu.classList.add("is-fallback-open", "is-manual");
  }
  if (abiertoNativo && !mdCalMenuAbierto(menu)) {
    menu.classList.add("is-fallback-open", "is-manual");
  }
  mdCalPosicionarMenuFallback(menu, x, y);

  if (desdeTeclado) {
    const items = mdCalMenuItems();
    const destino = evento.key === "ArrowUp" ? items.at(-1) : items[0];
    mdCalActivarRovingMenu(destino);
    destino?.focus({ preventScroll: true });
  }
}

async function mdCalCopiarFecha(fecha) {
  let copiado = false;
  try {
    if (typeof navigator !== "undefined"
      && navigator.clipboard
      && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(fecha);
      copiado = true;
    }
  } catch {
    copiado = false;
  }
  toast(copiado
    ? mdCalTraducir("cal.fecha_copiada", "Fecha copiada al portapapeles.", "Date copied to clipboard.")
    : fecha);
  return copiado;
}

async function mdCalEjecutarAccion(accion) {
  const fecha = mdCalEstado.menuFecha;
  mdCalCerrarMenu(true);
  if (!fecha) return;

  if (accion === "detalle") {
    await mdCalCargar();
    mdCalAbrirDialogo("", fecha, "detalle");
  } else if (accion === "agregar") {
    window.__calFechaSolicitada = fecha;
    irASeccion("calendario");
  } else if (accion === "cancelar") {
    await mdCalCargar();
    mdCalAbrirDialogo("agenda", fecha, "cancelar");
  } else if (accion === "alertas") {
    await mdCalCargar();
    mdCalAbrirDialogo("recordatorio", fecha, "alertas");
  } else if (accion === "rutinas") {
    await mdCalCargar();
    mdCalAbrirDialogo("rutina", fecha, "rutinas");
  } else if (accion === "copiar") {
    await mdCalCopiarFecha(fecha);
  }
}

function mdCalEstadoEvento(evento) {
  const estado = String(evento.estado || "");
  if (estado === "activo") return mdCalTraducir("estado.activo", "Activo", "Active");
  if (estado === "inactivo") return mdCalTraducir("estado.inactivo", "Inactivo", "Inactive");
  if (evento.tipo === "recordatorio") return orgEtiquetaEstado(estado);
  return estado;
}

function mdCalCategoriaEvento(categoria) {
  if (!categoria) return "";
  if (categoria === "automatizacion") {
    return mdCalTraducir("cfg.cat.automatizacion", "Automatización", "Automation");
  }
  return mdCalTraducir("cal.cat." + categoria, categoria);
}

function mdCalOrigenEvento(origen) {
  if (!origen) return "";
  return mdCalTraducir("int.origen." + origen, origen);
}

function mdCalEventoHtml(evento) {
  const referencia = evento.referencia_id;
  const puedeCancelar = evento.tipo === "agenda"
    && referencia !== null && referencia !== undefined && referencia !== "";
  const accion = puedeCancelar
    ? `<button type="button" class="btn btn-ghost btn-xs" data-md-cal-delete="${esc(referencia)}">${esc(mdCalTraducir("cal.dialog.cancelar", "Cancelar este agendamiento", "Cancel this scheduling"))}</button>`
    : `<button type="button" class="btn btn-ghost btn-xs" data-md-cal-manage="${esc(evento.tipo)}">${esc(mdCalTraducir(evento.tipo === "rutina" ? "cal.dialog.rutina" : "cal.dialog.alerta", evento.tipo === "rutina" ? "Gestionar rutina" : "Gestionar alerta", evento.tipo === "rutina" ? "Manage routine" : "Manage alert"))}</button>`;
  const categoria = mdCalCategoriaEvento(evento.categoria);
  const tipoRecurrencia = typeof evento.recurrencia === "string"
    ? evento.recurrencia
    : String(evento.recurrencia?.tipo || "");
  const repeticion = tipoRecurrencia && tipoRecurrencia !== "ninguna"
    ? mdCalTraducir("cal.repeticion." + tipoRecurrencia, tipoRecurrencia)
    : "";
  const origen = mdCalOrigenEvento(evento.origen);
  const hora = String(evento.hora_local || "");
  const meta = [
    `<span>${esc(mdCalTipoEtiqueta(evento.tipo))}</span>`,
    categoria ? `<span>${esc(mdCalTraducir("cal.dialog.categoria", "Categoría", "Category"))}: ${esc(categoria)}</span>` : "",
    evento.estado ? `<span>${esc(mdCalTraducir("cal.dialog.estado", "Estado", "Status"))}: ${esc(mdCalEstadoEvento(evento))}</span>` : "",
    origen ? `<span>${esc(mdCalTraducir("cal.dialog.origen", "Origen", "Source"))}: ${esc(origen)}</span>` : "",
    repeticion ? `<span>${esc(repeticion)}</span>` : "",
  ].filter(Boolean).join("");

  return `<li class="md-cal-dialog-event">
    <div class="md-cal-dialog-event-head">
      ${hora ? `<time datetime="${esc(evento.fecha_local)}T${esc(hora)}">${esc(hora)}</time>` : ""}
      <strong>${esc(evento.titulo || "")}</strong>
    </div>
    <p class="md-cal-dialog-description">${esc(evento.descripcion || mdCalTraducir("cal.dialog.sin_descripcion", "Sin descripción.", "No description."))}</p>
    <div class="md-cal-dialog-meta">${meta}</div>
    <div class="md-cal-dialog-event-actions">${accion}</div>
  </li>`;
}

function mdCalRenderDialogo() {
  const dialog = document.getElementById("md-cal-dialog");
  const cuerpo = document.getElementById("md-cal-dialog-body");
  const titulo = document.getElementById("md-cal-dialog-title");
  if (!dialog || !cuerpo || !titulo) return;

  const titulos = {
    detalle: ["cal.detalle", "Detalle del día", "Day detail"],
    cancelar: ["cal.accion.cancelar", "Cancelar agendamiento", "Cancel scheduling"],
    alertas: ["cal.accion.alertas", "Ver alertas del día", "View alerts for this day"],
    rutinas: ["cal.accion.rutinas", "Ver rutinas del día", "View routines for this day"],
  };
  const tituloActual = titulos[mdCalEstado.dialogoAccion] || titulos.detalle;
  titulo.textContent = mdCalTraducir(tituloActual[0], tituloActual[1], tituloActual[2]);
  const todos = mdCalEventosDe(mdCalEstado.dialogoFecha);
  const eventos = mdCalEstado.dialogoFiltro
    ? todos.filter((evento) => evento.tipo === mdCalEstado.dialogoFiltro)
    : todos;
  const fechaTexto = calFormato(mdCalEstado.dialogoFecha, {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
  const vacio = mdCalEstado.dialogoFiltro === "agenda"
    ? mdCalTraducir("cal.sin_agendamientos", "Este día no tiene agendamientos para cancelar.", "There are no schedulings to cancel on this day.")
    : mdCalTraducir("cal.dialog.vacio", "No hay eventos de este tipo en este día.", "There are no events of this type on this day.");
  const lista = eventos.length
    ? `<ul class="md-cal-dialog-list" role="list">${eventos.map(mdCalEventoHtml).join("")}</ul>`
    : `<p class="md-cal-dialog-empty">${esc(vacio)}</p>`;
  const pendiente = mdCalEstado.borrarPendiente
    ? `<div class="md-cal-dialog-confirm" role="group" aria-labelledby="md-cal-confirm-title">
        <p id="md-cal-confirm-title">${esc(mdCalTraducir("cal.confirmar_cancelar", "¿Cancelar este agendamiento?", "Cancel this scheduling?"))}</p>
        ${mdCalEstado.borrarPendiente.titulo ? `<strong class="md-cal-dialog-confirm-title">${esc(mdCalEstado.borrarPendiente.titulo)}</strong>` : ""}
        <p class="md-cal-dialog-confirm-detail">${esc(t("confirm.irreversible"))}</p>
        <div class="md-cal-dialog-actions">
          <button type="button" class="btn btn-ghost btn-xs" data-md-cal-delete-cancel>${esc(mdCalTraducir("confirm.cancelar", "Cancelar", "Cancel"))}</button>
          <button type="button" class="btn btn-danger btn-xs" data-md-cal-delete-confirm="${esc(mdCalEstado.borrarPendiente.id)}">${esc(mdCalTraducir("cal.accion.cancelar", "Cancelar agendamiento", "Cancel scheduling"))}</button>
        </div>
      </div>`
    : "";
  const error = mdCalEstado.dialogoError
    ? `<p class="md-cal-dialog-error" id="md-cal-dialog-status" role="alert" tabindex="-1">${esc(mdCalEstado.dialogoError)}</p>`
    : "";

  cuerpo.innerHTML = `
    <p class="md-cal-dialog-date">${esc(fechaTexto)}</p>
    ${lista}
    ${pendiente}
    ${error}
    <div class="md-cal-dialog-footer">
      <button type="button" class="btn btn-outline btn-xs" data-md-cal-add>${esc(mdCalTraducir("cal.dialog.agregar", "Agregar evento este día", "Add event on this day"))}</button>
    </div>
  `;
}

// Tras mdCalCargar() el grid se sustituye y document.activeElement ya no
// coincide con la celda. Recuperar el botón por la fecha seleccionada evita
// ReferenceError y deja un foco válido al cerrar el diálogo.
function mdCalCeldaSeleccionada() {
  const grid = document.getElementById("md-cal-grid");
  if (!grid || !mdCalEstado.seleccion) return null;
  return [...grid.querySelectorAll("[data-md-cal-date]")]
    .find((item) => item.getAttribute("data-md-cal-date") === mdCalEstado.seleccion) || null;
}

function mdCalAbrirDialogo(filtro, fecha, accion) {
  const dialog = document.getElementById("md-cal-dialog");
  if (!dialog || !calParse(fecha)) return;
  const tipoAccion = accion || "detalle";
  if (tipoAccion === "cancelar" && !mdCalEventosDe(fecha).some((evento) => evento.tipo === "agenda")) {
    toast(mdCalTraducir("cal.sin_agendamientos", "Este día no tiene agendamientos para cancelar.", "There are no schedulings to cancel on this day."));
    return;
  }
  mdCalEstado.dialogoFiltro = filtro || "";
  mdCalEstado.dialogoAccion = tipoAccion;
  mdCalEstado.dialogoFecha = fecha;
  mdCalEstado.dialogoFoco = document.activeElement?.matches?.("[data-md-cal-date]")
    ? document.activeElement
    : mdCalCeldaSeleccionada();
  mdCalEstado.borrarPendiente = null;
  mdCalEstado.dialogoError = "";
  mdCalRenderDialogo();
  if (!dialog.open) dialog.showModal();
  document.getElementById("md-cal-dialog-close")?.focus({ preventScroll: true });
}

function mdCalCerrarDialogo() {
  const dialog = document.getElementById("md-cal-dialog");
  if (!dialog) return;
  if (dialog.open) dialog.close();
  mdCalEstado.borrarPendiente = null;
  mdCalEstado.dialogoError = "";
  mdCalEstado.dialogoAccion = "";
  mdCalEstado.dialogoFiltro = "";
  mdCalEstado.dialogoFecha = "";
}

async function mdCalEliminar(id, boton) {
  if (!id) return;
  if (boton) boton.disabled = true;
  mdCalEstado.dialogoError = "";
  try {
    /* El backend expone la ruta real /api/calendario/eventos/:id. */
    await api(`/calendario/eventos/${encodeURIComponent(id)}`, { method: "DELETE" });
    mdCalCerrarDialogo();
    toast(mdCalTraducir("cal.eliminado", "Evento eliminado.", "Event removed."));
    /* Recarga sólo el estado propio de Mi día: el calendario grande no
       participa y mantiene sus contratos, filtros y selección. */
    await mdCalRefrescarEstado();
    mdCalEnfocarFecha(mdCalEstado.seleccion);
  } catch (error) {
    const dialog = document.getElementById("md-cal-dialog");
    if (!dialog?.open) return;
    mdCalEstado.dialogoError = tError(error?.message || String(error || ""));
    mdCalRenderDialogo();
    document.getElementById("md-cal-dialog-status")?.focus({ preventScroll: true });
  }
}

function mdCalEnfocarFecha(fecha) {
  const grid = document.getElementById("md-cal-grid");
  if (!grid || !fecha) return;
  const boton = [...grid.querySelectorAll("[data-md-cal-date]")]
    .find((item) => item.getAttribute("data-md-cal-date") === fecha);
  boton?.focus({ preventScroll: true });
}

async function mdCalManejarDialogo(evento) {
  const eliminar = evento.target.closest("[data-md-cal-delete]");
  if (eliminar) {
    const id = eliminar.getAttribute("data-md-cal-delete");
    const agenda = mdCalEventosDe(mdCalEstado.dialogoFecha)
      .find((item) => item.tipo === "agenda" && String(item.referencia_id) === String(id));
    if (!agenda) return;
    mdCalEstado.borrarPendiente = { id: String(id), titulo: agenda.titulo || "" };
    mdCalEstado.dialogoError = "";
    mdCalRenderDialogo();
    document.querySelector("[data-md-cal-delete-cancel]")?.focus({ preventScroll: true });
    return;
  }

  if (evento.target.closest("[data-md-cal-delete-cancel]")) {
    mdCalEstado.borrarPendiente = null;
    mdCalRenderDialogo();
    document.getElementById("md-cal-dialog-body")
      ?.querySelector("[data-md-cal-delete]")?.focus({ preventScroll: true });
    return;
  }

  const confirmar = evento.target.closest("[data-md-cal-delete-confirm]");
  if (confirmar) {
    await mdCalEliminar(confirmar.getAttribute("data-md-cal-delete-confirm"), confirmar);
    return;
  }

  const gestionar = evento.target.closest("[data-md-cal-manage]");
  if (gestionar) {
    const tipo = gestionar.getAttribute("data-md-cal-manage");
    mdCalCerrarDialogo();
    irASeccion(tipo === "rutina" ? "rutinas" : "recordatorios");
    return;
  }

  if (evento.target.closest("[data-md-cal-copy]")) {
    await mdCalCopiarFecha(mdCalEstado.dialogoFecha);
    return;
  }

  if (evento.target.closest("[data-md-cal-add]")) {
    const fecha = mdCalEstado.dialogoFecha;
    mdCalCerrarDialogo();
    window.__calFechaSolicitada = fecha;
    irASeccion("calendario");
  }
}

function mdCalCerrarMenuPorFuera(evento) {
  const menu = document.getElementById("md-cal-ctx-menu");
  if (!menu?.classList.contains("is-fallback-open")) return;
  if (menu.contains(evento.target)) return;
  mdCalCerrarMenu(false);
}

function mdCalCerrarMenuPorFoco(evento) {
  if (mdCalEstado.menuCerrando) return;
  const menu = document.getElementById("md-cal-ctx-menu");
  const abierto = mdCalMenuAbierto(menu) || menu?.classList.contains("is-fallback-open");
  if (!abierto || menu.contains(evento.target)) return;
  mdCalCerrarMenu(false);
}

function mdCalReposicionarMenu() {
  const menu = document.getElementById("md-cal-ctx-menu");
  if (!menu?.classList.contains("is-manual")) return;
  mdCalPosicionarMenuFallback(menu, mdCalEstado.menuX, mdCalEstado.menuY);
}

function mdCalIniciar() {
  const grid = document.getElementById("md-cal-grid");
  if (!grid) return;

  /* Invalida cualquier respuesta anterior que could've quedado en vuelo. */
  mdCalEstado.solicitud++;
  mdCalEstado.eventos = [];
  mdCalEstado.zona = "";
  mdCalEstado.menuFoco = null;
  mdCalEstado.menuFecha = "";
  mdCalEstado.menuX = 0;
  mdCalEstado.menuY = 0;
  mdCalEstado.menuCerrando = false;
  mdCalEstado.dialogoFiltro = "";
  mdCalEstado.dialogoAccion = "";
  mdCalEstado.dialogoFecha = "";
  mdCalEstado.dialogoFoco = null;
  mdCalEstado.borrarPendiente = null;
  mdCalEstado.dialogoError = "";
  mdCalEstado.agendaError = "";
  mdCalEstado.recargarResumen = null;
  const hoy = mdCalHoyClave();
  mdCalEstado.hoy = hoy;
  const p = calParse(hoy);
  mdCalEstado.periodo = calClave(p.anio, p.mes, 1);
  mdCalEstado.seleccion = hoy;

  document.getElementById("md-cal-prev").onclick = () => mdCalMover(-1);
  document.getElementById("md-cal-next").onclick = () => mdCalMover(1);
  document.getElementById("md-cal-hoy").onclick = mdCalIrHoy;

  grid.addEventListener("click", (evento) => {
    const celda = evento.target.closest("[data-md-cal-date]");
    if (!celda) return;
    mdCalSeleccionar(celda.getAttribute("data-md-cal-date"), true);
  });
  grid.addEventListener("keydown", (evento) => {
    const celda = evento.target.closest("[data-md-cal-date]");
    if (!celda) return;
    const menu = document.getElementById("md-cal-ctx-menu");
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(evento.key)) {
      const abierto = mdCalMenuAbierto(menu) || menu?.classList.contains("is-fallback-open");
      if (abierto) mdCalCerrarMenu(true);
      const movido = mdCalMoverFocoDia(celda, evento.key);
      if (movido) {
        evento.preventDefault();
        evento.stopPropagation();
      }
      return;
    }
    if (evento.key === "ContextMenu" || (evento.shiftKey && evento.key === "F10")) {
      mdCalAbrirMenu(evento, celda);
    }
  });
  grid.addEventListener("contextmenu", (evento) => {
    const celda = evento.target.closest("[data-md-cal-date]");
    if (celda) mdCalAbrirMenu(evento, celda);
  });

  const grupo = document.getElementById("md-cal-ctx-grupo");
  grupo.addEventListener("click", async (evento) => {
    const boton = evento.target.closest("[data-md-cal-action]");
    if (!boton) return;
    await mdCalEjecutarAccion(boton.getAttribute("data-md-cal-action"));
  });
  const menu = document.getElementById("md-cal-ctx-menu");
  menu.addEventListener("keydown", (evento) => {
    if (evento.key !== "Escape") return;
    evento.preventDefault();
    evento.stopPropagation();
    mdCalCerrarMenu(true);
  });
  menu.addEventListener("toggle", (evento) => {
    if (evento.newState === "closed") mdCalMenuCerradoExternamente(menu);
  });
  mdCalInstalarMenuTeclado();

  if (!document.documentElement.dataset.mdCalMenuFallback) {
    document.documentElement.dataset.mdCalMenuFallback = "1";
    document.addEventListener("pointerdown", mdCalCerrarMenuPorFuera, true);
    document.addEventListener("focusin", mdCalCerrarMenuPorFoco);
    window.addEventListener("resize", mdCalReposicionarMenu);
  }

  const dialogo = document.getElementById("md-cal-dialog");
  document.getElementById("md-cal-dialog-close").onclick = mdCalCerrarDialogo;
  document.getElementById("md-cal-dialog-body").addEventListener("click", mdCalManejarDialogo);
  dialogo.addEventListener("cancel", (evento) => {
    if (!mdCalEstado.borrarPendiente) return;
    evento.preventDefault();
    mdCalEstado.borrarPendiente = null;
    mdCalEstado.dialogoError = "";
    mdCalRenderDialogo();
    document.getElementById("md-cal-dialog-body")
      ?.querySelector("[data-md-cal-delete]")?.focus({ preventScroll: true });
  });
  dialogo.addEventListener("close", () => {
    const foco = mdCalEstado.dialogoFoco;
    mdCalEstado.dialogoFiltro = "";
    mdCalEstado.dialogoAccion = "";
    mdCalEstado.dialogoFecha = "";
    mdCalEstado.dialogoFoco = null;
    mdCalEstado.borrarPendiente = null;
    mdCalEstado.dialogoError = "";
    if (foco?.isConnected) foco.focus({ preventScroll: true });
  });
}

async function vistaMiDia() {
  setView(
    t("nav.mi_dia"),
    orgFechaHoy(),
    `
    <div class="org-view">
      <section class="org-hero" aria-labelledby="md-title">
        <div>
          <div class="org-hero-eyebrow">${t("org.hoy")}</div>
          <h2 id="md-title">${esc(orgFechaHoy())}</h2>
          <p class="org-hero-sub">${t("inicio.lede")}</p>
        </div>
        <div class="org-hero-actions">
          <button type="button" class="btn btn-ghost" id="md-refrescar">${icon("refresh")}${t("inicio.btn_actualizar")}</button>
          <button type="button" class="btn btn-outline" id="md-calendario">${icon("calendarDays")}${t("org.abrir_calendario")}</button>
          <button type="button" class="btn btn-outline" id="md-procesar">${icon("bell")}${t("org.procesar")}</button>
          <button type="button" class="btn btn-primary" id="md-nuevo-recordatorio">${icon("plus")}${t("org.recordatorio.nuevo")}</button>
        </div>
      </section>

      <div class="org-metrics" id="md-metrics">
        <div class="org-metric">${icon("notebook")}<span class="org-metric-label">${t("org.resumen.notas")}</span><strong id="md-n-notas">—</strong></div>
        <div class="org-metric">${icon("calendarDays")}<span class="org-metric-label">${t("org.resumen.proximos")}</span><strong id="md-n-proximos">—</strong></div>
        <div class="org-metric is-warn">${icon("bell")}<span class="org-metric-label">${t("org.resumen.vencidos")}</span><strong id="md-n-vencidos">—</strong></div>
      </div>

      <div class="org-cols">
        <div class="org-col">
          <section class="dash-block">
            <header class="dash-block-head"><h3>${t("org.resumen.proximos")}</h3></header>
            <div id="md-proximos" aria-busy="true">${cargandoSkeleton()}${skeletonLista(3)}</div>
          </section>
          <section class="dash-block">
            <header class="dash-block-head"><h3>${t("org.resumen.vencidos")}</h3></header>
            <div id="md-vencidos" aria-busy="true">${cargandoSkeleton()}${skeletonLista(3)}</div>
          </section>
        </div>
        <aside class="org-col">
          <section class="md-cal-block" aria-labelledby="md-cal-title">
            <header class="md-cal-head">
              <h3 id="md-cal-title">${esc(mdCalTraducir("cal.title", "Calendario", "Calendar"))}</h3>
              <div class="md-cal-nav" role="group" aria-label="${esc(mdCalTraducir("inicio.cal.nav", "Navegación del calendario", "Calendar navigation"))}">
                <button type="button" class="btn-icon" id="md-cal-prev" aria-label="${esc(mdCalTraducir("cal.anterior", "Periodo anterior", "Previous period"))}">${icon("chevronLeft")}</button>
                <strong id="md-cal-periodo" class="md-cal-periodo"></strong>
                <button type="button" class="btn-icon" id="md-cal-next" aria-label="${esc(mdCalTraducir("cal.siguiente", "Periodo siguiente", "Next period"))}">${icon("chevronRight")}</button>
                <button type="button" class="btn btn-ghost btn-xs" id="md-cal-hoy">${esc(mdCalTraducir("cal.hoy", "Hoy", "Today"))}</button>
              </div>
            </header>
            <div class="md-cal-body">
              <p id="md-cal-grid-help" class="sr-only">${esc(mdCalTraducir("cal.md_nav_hint", "Usa las flechas para moverte entre días, Inicio y Fin para ir al primer o último día de la semana, y Mayús+F10 para abrir las acciones.", "Use the arrow keys to move between days, Home and End to go to the first or last day of the week, and Shift+F10 to open actions."))}</p>
              <div id="md-cal-grid" class="md-cal-grid" role="group" aria-label="${esc(mdCalTraducir("cal.title", "Calendario", "Calendar"))}" aria-describedby="md-cal-grid-help" aria-busy="true">
                ${mdCalSkeleton()}
              </div>
              <section class="md-cal-agenda" aria-labelledby="md-cal-agenda-title">
                <div class="md-cal-agenda-head">
                  <h4 id="md-cal-agenda-title">${esc(mdCalTraducir("cal.detalle", "Detalle del día", "Day detail"))}</h4>
                  <time id="md-cal-agenda-date" class="md-cal-agenda-date"></time>
                </div>
                <div id="md-cal-agenda-list" class="md-cal-agenda-list" aria-busy="true"></div>
              </section>
              <p id="md-cal-live" class="sr-only" aria-live="polite" aria-atomic="true"></p>
              <div id="md-cal-aviso" class="md-cal-aviso" role="alert" aria-live="assertive" aria-atomic="true" hidden></div>
            </div>
            <div id="md-cal-ctx-ancla" class="md-cal-ctx-ancla" aria-hidden="true"></div>
            <div id="md-cal-ctx-menu" class="md-cal-ctx-menu" popover="auto" aria-label="${esc(mdCalTraducir("cal.acciones", "Acciones del día", "Day actions"))}" hidden>
              <div id="md-cal-ctx-grupo" class="md-cal-ctx-grupo" focusgroup="menu nomemory">
                <button type="button" data-md-cal-action="detalle">${esc(mdCalTraducir("cal.accion.detalle", "Ver detalle del día", "View day detail"))}</button>
                <button type="button" data-md-cal-action="agregar">${esc(mdCalTraducir("cal.accion.agregar", "Agregar agendamiento", "Add scheduling"))}</button>
                <button type="button" data-md-cal-action="cancelar">${esc(mdCalTraducir("cal.accion.cancelar", "Cancelar agendamiento", "Cancel scheduling"))}</button>
                <button type="button" data-md-cal-action="alertas">${esc(mdCalTraducir("cal.accion.alertas", "Ver alertas del día", "View alerts for this day"))}</button>
                <button type="button" data-md-cal-action="rutinas">${esc(mdCalTraducir("cal.accion.rutinas", "Ver rutinas del día", "View routines for this day"))}</button>
                <button type="button" data-md-cal-action="copiar">${esc(mdCalTraducir("cal.accion.copiar", "Copiar fecha", "Copy date"))}</button>
              </div>
            </div>
            <dialog id="md-cal-dialog" class="md-cal-dialog" aria-labelledby="md-cal-dialog-title">
              <div class="md-cal-dialog-head">
                <h3 id="md-cal-dialog-title">${esc(mdCalTraducir("cal.detalle", "Detalle del día", "Day detail"))}</h3>
                <button type="button" class="btn-icon" id="md-cal-dialog-close" aria-label="${esc(mdCalTraducir("cal.dialog.cerrar", "Cerrar detalle", "Close detail"))}" autofocus>${icon("close")}</button>
              </div>
              <div id="md-cal-dialog-body"></div>
            </dialog>
          </section>
          <section class="dash-block">
            <header class="dash-block-head">
              <h3>${t("nav.notas")}</h3>
              <button type="button" class="btn btn-ghost btn-xs" id="md-notas-gestionar">${t("inicio.btn_gestionar")}${icon("chevronRight")}</button>
            </header>
            <div id="md-notas" aria-busy="true">${cargandoSkeleton()}${skeletonLista(3)}</div>
          </section>
          <section class="dash-block org-form-block">
            <header class="dash-block-head">
              <h3>${t("org.recordatorio.desde_texto")}</h3>
              <button type="submit" form="md-form-texto" id="md-interpretar-btn" class="btn btn-primary btn-sm">${esc(t("org.recordatorio.interpretar"))}</button>
            </header>
            <div class="dash-block-body">
              <form id="md-form-texto" class="org-form">
                <div class="org-form-grid">
                  <div class="org-field org-field-wide">
                    <label for="md-texto">${t("org.recordatorio.texto")}</label>
                    <input id="md-texto" type="text" autocomplete="off" placeholder="${esc(t("org.recordatorio.texto"))}">
                  </div>
                </div>
              </form>
            </div>
          </section>
        </aside>
      </div>
    </div>
    `
  );

  mdCalIniciar();

  const cargar = async () => {
    ["md-proximos", "md-vencidos", "md-notas"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.setAttribute("aria-busy", "true");
      el.innerHTML = `${cargandoSkeleton()}${skeletonLista(3)}`;
    });
    try {
      const dia = await api("/mi-dia");
      if (typeof seccionActual !== "undefined" && seccionActual !== "mi-dia") return;
      document.getElementById("md-n-notas").textContent = dia.resumen.notas;
      document.getElementById("md-n-proximos").textContent = dia.resumen.proximos;
      document.getElementById("md-n-vencidos").textContent = dia.resumen.vencidos;

      const proximos = document.getElementById("md-proximos");
      const vencidos = document.getElementById("md-vencidos");
      const notas = document.getElementById("md-notas");
      proximos.setAttribute("aria-busy", "false");
      vencidos.setAttribute("aria-busy", "false");
      notas.setAttribute("aria-busy", "false");

      proximos.innerHTML = orgListaRecordatorios(dia.proximos, t("org.vacio.proximos"));
      vencidos.innerHTML = orgListaRecordatorios(dia.vencidos, t("org.vacio.vencidos"));
      notas.innerHTML = dia.notas.length ? `<div class="org-list">${dia.notas.map(n => `
        <article class="org-item">
          <div class="org-item-main">
            <div class="org-item-title">${esc(n.titulo || n.contenido.slice(0, 60))}</div>
            <p class="org-item-desc">${esc(n.contenido)}</p>
            ${n.etiquetas && n.etiquetas.length ? `<div class="org-tags">${n.etiquetas.map(x => `<span class="org-tag">${esc(x)}</span>`).join("")}</div>` : ""}
          </div>
          ${n.fijada ? `<span class="pill pill-sage"><span aria-hidden="true">★</span><span class="sr-only">${esc(t("org.nota.fijada"))}</span></span>` : ""}
        </article>
      `).join("")}</div>` : emptyState(t("org.vacio.notas"));
    } catch (e) {
      ["md-proximos", "md-vencidos", "md-notas"].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
          el.setAttribute("aria-busy", "false");
          el.innerHTML = `<div class="org-error" role="alert">${icon("triangleAlert")}<span>${esc(t("org.error"))}</span></div>`;
        }
      });
    }
  };

  /* El estado de Mi día se recarga sin pasar por el cargador del calendario
     grande: el resumen y la agenda seleccionada conservan su propio DOM. */
  mdCalEstado.recargarResumen = cargar;

  /* El calendario es una carga secundaria: su fallo no interrumpe el
     resumen, el refresco manual ni el sondeo del resto de Mi día. */
  const recargar = () => Promise.allSettled([cargar(), mdCalCargar()]);

  document.getElementById("md-refrescar").onclick = recargar;
  document.getElementById("md-calendario").onclick = () => irASeccion("calendario");
  document.getElementById("md-nuevo-recordatorio").onclick = () => irASeccion("recordatorios");
  document.getElementById("md-notas-gestionar").onclick = () => irASeccion("notas");
  document.getElementById("md-procesar").onclick = async () => {
    const btn = document.getElementById("md-procesar");
    btn.disabled = true;
    toast(t("org.procesando"));
    try {
      const r = await api("/recordatorios/procesar", { method: "POST", body: {} });
      toast(t("org.procesado") + ` (${r.entregados})`);
      await recargar();
    } catch (e) { toast(tError(e.message), true); }
    btn.disabled = false;
  };
  document.getElementById("md-form-texto").onsubmit = async (ev) => {
    ev.preventDefault();
    const input = document.getElementById("md-texto");
    const texto = input.value.trim();
    if (!texto) return;
    const btn = document.getElementById("md-interpretar-btn");
    btn.disabled = true;
    try {
      const r = await api("/recordatorios/desde-texto", { method: "POST", body: { texto } });
      input.value = "";
      toast(r.mensaje || t("org.recordatorio.guardado"));
      await recargar();
    } catch (e) {
      const mensaje = e.data && e.data.pregunta ? e.data.pregunta : tError(e.message);
      toast(mensaje, true);
    }
    btn.disabled = false;
  };

  iniciarSondeoOrganizacion(recargar);
  await recargar();
}

// La interpreta el motor de fechas; acá sólo mostramos el resultado.
if (typeof window !== "undefined") {
  window.orgFechaHoy = orgFechaHoy;
  window.orgCuando = orgCuando;
  window.orgEtiquetaEstado = orgEtiquetaEstado;
}

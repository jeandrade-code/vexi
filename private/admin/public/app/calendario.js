// ==================================================================
// CALENDARIO VISIBLE
// Cuadrícula calculada con fechas UTC puras (YYYY-MM-DD) para que el
// día nunca se desplace por la zona horaria del navegador.
// ==================================================================

let calVista = "mes";
let calFecha = "";
let calCursorFecha = "";
let calEventos = [];
let calZona = "";
let calFiltros = new Set(["agenda", "recordatorio", "rutina"]);
let calOpciones = null;
let calHoraDefault = "09:00";
let calModoLocal = false;
let calAviso = "";
let calBusqueda = "";
let calMenuFecha = "";
let calMenuAnterior = null;

const CAL_LOCAL_KEY = "vexi:calendario:eventos:v1";

async function calLeerOpciones() {
  if (!calOpciones) {
    const [vista, hora, local] = await Promise.all([
      opcionUI("CALENDARIO_VISTA_DEFAULT", "mes"),
      opcionUI("RECORDATORIO_HORA_DEFAULT", "09:00"),
      opcionUIBool("CALENDARIO_FALLBACK_LOCAL", true),
    ]);
    calHoraDefault = /^([01]\d|2[0-3]):[0-5]\d$/.test(hora) ? hora : "09:00";
    calOpciones = {
      vista: ["dia", "semana", "mes", "anio"].includes(vista) ? vista : "mes",
      local,
      hora: calHoraDefault,
    };
  }
  return calOpciones;
}

function calLocalLeer() {
  try {
    const datos = JSON.parse(localStorage.getItem(CAL_LOCAL_KEY) || "[]");
    return Array.isArray(datos) ? datos : [];
  } catch {
    return [];
  }
}

function calLocalGuardar(eventos) {
  try { localStorage.setItem(CAL_LOCAL_KEY, JSON.stringify(eventos)); } catch { /* almacenamiento no disponible */ }
}

function calDiasEnMes(anio, mes) {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

function calDiferenciaDias(desde, hasta) {
  const a = calParse(desde);
  const b = calParse(hasta);
  return Math.round(
    (Date.UTC(b.anio, b.mes - 1, b.dia) - Date.UTC(a.anio, a.mes - 1, a.dia)) / 86400000
  );
}

function calDiaSemana(clave) {
  const p = calParse(clave);
  return new Date(Date.UTC(p.anio, p.mes - 1, p.dia)).getUTCDay();
}

function calExpandirEvento(evento, desde, hasta) {
  const inicio = calParse(evento.fecha_local);
  if (!inicio) return [];
  const tipo = ["ninguna", "diaria", "semanal", "mensual"].includes(evento.recurrencia)
    ? evento.recurrencia : "ninguna";
  const claveInicio = calClave(inicio.anio, inicio.mes, inicio.dia);
  const salida = [];
  const anadir = (clave) => {
    if (clave >= claveInicio && clave >= desde && clave <= hasta) salida.push({ ...evento, fecha_local: clave });
  };

  if (tipo === "ninguna") {
    anadir(claveInicio);
  } else if (tipo === "mensual") {
    const d = calParse(desde);
    const h = calParse(hasta);
    for (let anio = d.anio; anio <= h.anio; anio++) {
      const desdeMes = anio === d.anio ? d.mes : 1;
      const hastaMes = anio === h.anio ? h.mes : 12;
      for (let mes = desdeMes; mes <= hastaMes; mes++) {
        anadir(calClave(anio, mes, Math.min(inicio.dia, calDiasEnMes(anio, mes))));
      }
    }
  } else {
    const primero = claveInicio < desde ? desde : claveInicio;
    const total = Math.min(calDiferenciaDias(primero, hasta), 3660);
    const dias = Array.isArray(evento.dias) ? evento.dias : [];
    for (let i = 0; i <= total; i++) {
      const clave = calSumar(primero, i);
      if (tipo === "semanal") {
        const dia = calDiaSemana(clave);
        const coincide = dias.length ? dias.includes(dia) : dia === calDiaSemana(claveInicio);
        if (!coincide) continue;
      }
      anadir(clave);
    }
  }
  return salida.slice(0, 3661);
}

function calEventoRecordatorio(fila) {
  let recurrencia = {};
  if (fila.recurrencia && typeof fila.recurrencia === "object") recurrencia = fila.recurrencia;
  else { try { recurrencia = JSON.parse(fila.recurrencia || "{}"); } catch { /* sin repetición */ } }
  return {
    id: `recordatorio:${fila.id}`,
    referencia_id: fila.id,
    tipo: "recordatorio",
    categoria: "alerta",
    titulo: fila.titulo || "",
    descripcion: fila.descripcion || "",
    fecha_local: fila.fecha_local || "",
    hora_local: /^([01]\d|2[0-3]):[0-5]\d$/.test(fila.hora_local || "") ? fila.hora_local : calHoraDefault,
    estado: fila.estado || "pendiente",
    origen: fila.origen || "panel",
    recurrencia: ["ninguna", "diaria", "semanal", "mensual"].includes(recurrencia.tipo)
      ? recurrencia.tipo : "ninguna",
    dias: Array.isArray(recurrencia.dias) ? recurrencia.dias : [],
  };
}

async function calEventosLocales(desde, hasta) {
  const eventos = [];
  calLocalLeer().forEach((evento) => {
    calExpandirEvento(evento, desde, hasta).forEach((e) => eventos.push(e));
  });
  try {
    const filas = await api("/recordatorios");
    (Array.isArray(filas) ? filas : []).forEach((fila) => {
      if (fila.estado === "cancelado") return;
      calExpandirEvento(calEventoRecordatorio(fila), desde, hasta).forEach((e) => eventos.push(e));
    });
  } catch { /* sin recordatorios: se muestra la cuadrícula igual */ }
  return eventos.sort((a, b) => (a.fecha_local + a.hora_local).localeCompare(b.fecha_local + b.hora_local));
}

function calParse(clave) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(clave || ""));
  if (!m) return null;
  return { anio: Number(m[1]), mes: Number(m[2]), dia: Number(m[3]) };
}

function calClave(anio, mes, dia) {
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0") + "-" + String(d.getUTCDate()).padStart(2, "0");
}

function calSumar(clave, n) {
  const p = calParse(clave);
  const d = new Date(Date.UTC(p.anio, p.mes - 1, p.dia + n));
  return calClave(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function calHoy() {
  return calHoyZona || calClave(new Date().getFullYear(), new Date().getMonth() + 1, new Date().getDate());
}
let calHoyZona = "";

function calInicioSemana(clave) {
  const p = calParse(clave);
  const dia = new Date(Date.UTC(p.anio, p.mes - 1, p.dia)).getUTCDay();
  return calSumar(clave, -((dia + 6) % 7));
}

function calFormato(clave, opciones) {
  const p = calParse(clave);
  if (!p) return "";
  return new Intl.DateTimeFormat(currentLang || "es", { ...opciones, timeZone: "UTC" })
    .format(new Date(Date.UTC(p.anio, p.mes - 1, p.dia)));
}

function calTituloPeriodo() {
  const p = calParse(calFecha);
  if (calVista === "anio") return String(p.anio);
  if (calVista === "dia") return calFormato(calFecha, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  if (calVista === "semana") {
    const inicio = calInicioSemana(calFecha);
    const fin = calSumar(inicio, 6);
    return `${calFormato(inicio, { day: "numeric", month: "short" })} – ${calFormato(fin, { day: "numeric", month: "short", year: "numeric" })}`;
  }
  return calFormato(calFecha, { month: "long", year: "numeric" });
}

function calRango() {
  const p = calParse(calFecha);
  if (calVista === "dia") return { desde: calFecha, hasta: calFecha };
  if (calVista === "semana") {
    const inicio = calInicioSemana(calFecha);
    return { desde: inicio, hasta: calSumar(inicio, 6) };
  }
  if (calVista === "anio") {
    return { desde: calClave(p.anio, 1, 1), hasta: calClave(p.anio, 12, 31) };
  }
  const primero = calClave(p.anio, p.mes, 1);
  const inicio = calInicioSemana(primero);
  return { desde: inicio, hasta: calSumar(inicio, 41) };
}

function calCoincideBusqueda(evento) {
  const q = calBusqueda.trim().toLocaleLowerCase();
  if (!q) return true;
  return [evento.titulo, evento.descripcion, evento.categoria]
    .some((valor) => String(valor || "").toLocaleLowerCase().includes(q));
}

function calEventosDelDia(clave) {
  return calEventos
    .filter((e) => e.fecha_local === clave && calFiltros.has(e.tipo) && calCoincideBusqueda(e))
    .sort((a, b) => a.hora_local.localeCompare(b.hora_local));
}

function calChip(evento, compacto) {
  const etiqueta = calSeguro(evento.titulo);
  const hora = calSeguro(evento.hora_local);
  const repeticion = evento.recurrencia && evento.recurrencia !== "ninguna"
    ? " · " + calSeguro(t("cal.repeticion." + evento.recurrencia))
    : "";
  return `<span class="cal-chip cal-chip--${calSeguro(evento.tipo)}">
    ${compacto ? `<span class="visually-hidden">${hora} </span>` : `<time>${hora}</time> `}<span>${etiqueta}</span>${repeticion ? `<span class="visually-hidden">${repeticion}</span>` : ""}
  </span>`;
}

function calSeguro(texto) {
  return esc(texto == null ? "" : texto);
}

function calEtiquetaDia(clave, eventos) {
  const fecha = calFormato(clave, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return calSeguro(`${fecha}: ${eventos.length} ${t("cal.eventos")}`);
}

// Un único elemento tabulable mantiene la secuencia de Tab estable.
function calFijarCursorRoving(boton) {
  const grid = boton.closest("#cal-grid");
  if (!grid) return;
  grid.querySelectorAll("button[data-cal-fecha]").forEach((item) => { item.tabIndex = -1; });
  boton.tabIndex = 0;
  calCursorFecha = boton.getAttribute("data-cal-fecha");
}

function calActualizarRoving(holder, fechaFoco) {
  const botones = [...holder.querySelectorAll("button[data-cal-fecha]")];
  if (!botones.length) {
    calCursorFecha = "";
    return null;
  }
  const preferida = fechaFoco || calCursorFecha;
  const activa = botones.find((boton) => boton.getAttribute("data-cal-fecha") === preferida)
    || botones.find((boton) => boton.getAttribute("data-cal-fecha") === calFecha)
    || botones.find((boton) => boton.getAttribute("data-cal-fecha") === calHoy())
    || botones[0];
  calFijarCursorRoving(activa);
  if (fechaFoco) activa.focus({ preventScroll: true });
  return activa;
}

function calEsVisible(boton) {
  if (boton.hidden || boton.disabled) return false;
  if (typeof boton.checkVisibility === "function") {
    try {
      return boton.checkVisibility({
        checkVisibilityCSS: true,
        checkOpacity: false,
        contentVisibilityAuto: true,
      });
    } catch { /* se comprueba con el rectángulo */ }
  }
  const rect = boton.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// La geometría se lee en vivo y se acota al rango del periodo visible.
function calBuscarDestinoFoco(actual, tecla) {
  const direcciones = {
    ArrowLeft: "left",
    ArrowRight: "right",
    ArrowUp: "up",
    ArrowDown: "down",
  };
  const direccion = direcciones[tecla];
  const grid = actual.closest("#cal-grid");
  if (!direccion || !grid) return null;
  const rango = calRango();
  const rectActual = actual.getBoundingClientRect();
  if (!rectActual.width || !rectActual.height) return null;

  const candidatos = [...grid.querySelectorAll("button[data-cal-fecha]")].filter((boton) => {
    if (boton === actual || !calEsVisible(boton)) return false;
    const clave = boton.getAttribute("data-cal-fecha");
    return clave >= rango.desde && clave <= rango.hasta;
  });
  const tolerancia = 1;
  const enDireccion = candidatos.filter((boton) => {
    const rect = boton.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    if (direccion === "right") return rect.left >= rectActual.right - tolerancia;
    if (direccion === "left") return rect.right <= rectActual.left + tolerancia;
    if (direccion === "down") return rect.top >= rectActual.bottom - tolerancia;
    return rect.bottom <= rectActual.top + tolerancia;
  });
  if (!enDireccion.length) return null;

  const alineados = enDireccion.filter((boton) => {
    const rect = boton.getBoundingClientRect();
    const solapaVertical = Math.min(rectActual.bottom, rect.bottom) - Math.max(rectActual.top, rect.top) > 0;
    const solapaHorizontal = Math.min(rectActual.right, rect.right) - Math.max(rectActual.left, rect.left) > 0;
    return direccion === "left" || direccion === "right" ? solapaVertical : solapaHorizontal;
  });
  const evaluados = alineados.length ? alineados : enDireccion;
  const usaPonderacion = !alineados.length;
  let mejor = null;
  let mejorPuntuacion = Infinity;

  evaluados.forEach((boton) => {
    const rect = boton.getBoundingClientRect();
    let distancia = 0;
    let desfase = 0;
    if (direccion === "right") {
      distancia = Math.max(0, rect.left - rectActual.right);
      desfase = Math.abs((rect.top + rect.bottom - rectActual.top - rectActual.bottom) / 2);
    } else if (direccion === "left") {
      distancia = Math.max(0, rectActual.left - rect.right);
      desfase = Math.abs((rect.top + rect.bottom - rectActual.top - rectActual.bottom) / 2);
    } else if (direccion === "down") {
      distancia = Math.max(0, rect.top - rectActual.bottom);
      desfase = Math.abs((rect.left + rect.right - rectActual.left - rectActual.right) / 2);
    } else {
      distancia = Math.max(0, rectActual.top - rect.bottom);
      desfase = Math.abs((rect.left + rect.right - rectActual.left - rectActual.right) / 2);
    }
    const puntuacion = usaPonderacion ? distancia + desfase * 2 : distancia * 1000 + desfase;
    if (puntuacion < mejorPuntuacion) {
      mejor = boton;
      mejorPuntuacion = puntuacion;
    }
  });
  return mejor;
}

function calMoverFocoCursor(celda, tecla) {
  if (!celda || !celda.matches("button[data-cal-fecha]")) return false;
  const destino = calBuscarDestinoFoco(celda, tecla);
  if (!destino) return false;
  calFijarCursorRoving(destino);
  destino.focus({ preventScroll: true });
  destino.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  return true;
}

function calCelda(clave, fueraDeMes) {
  const eventos = calEventosDelDia(clave);
  const esHoy = clave === calHoy();
  const seleccionada = clave === calFecha;
  const p = calParse(clave);
  return `<button type="button" class="cal-cell ${fueraDeMes ? "is-outside" : ""} ${seleccionada ? "is-selected" : ""}"
      tabindex="-1" data-cal-fecha="${clave}" aria-pressed="${seleccionada ? "true" : "false"}"
      ${esHoy ? 'aria-current="date"' : ""}>
    <span class="visually-hidden">${calEtiquetaDia(clave, eventos)}</span>
    <span class="cal-numero">${p.dia}</span>
    <span class="cal-chips">${eventos.slice(0, 3).map((e) => calChip(e, true)).join("")}
      ${eventos.length > 3 ? `<span class="cal-mas">+${eventos.length - 3}</span>` : ""}</span>
  </button>`;
}

function calMesCompleto(anio, mes, miniature) {
  const primero = calClave(anio, mes, 1);
  const inicio = calInicioSemana(primero);
  const celdas = [];
  for (let i = 0; i < 42; i++) {
    const clave = calSumar(inicio, i);
    const eventos = calEventosDelDia(clave);
    if (miniature) {
      celdas.push(`<button type="button" class="cal-mini-dia ${calParse(clave).mes !== mes ? "is-outside" : ""} ${clave === calFecha ? "is-selected" : ""}"
        tabindex="-1" data-cal-fecha="${clave}" aria-pressed="${clave === calFecha ? "true" : "false"}">
        <span class="visually-hidden">${calEtiquetaDia(clave, eventos)}</span>
        <span>${calParse(clave).dia}</span>${eventos.length ? '<i aria-hidden="true"></i>' : ""}</button>`);
    } else {
      celdas.push(calCelda(clave, calParse(clave).mes !== mes));
    }
  }
  const dias = ["lun", "mar", "mie", "jue", "vie", "sab", "dom"];
  const cabecera = `<div class="cal-semana-cab">${dias.map((d, i) =>
    `<span>${calFormato(calSumar(inicio, i), { weekday: "short" })}</span>`).join("")}</div>`;
  return `${miniature ? `<h3 class="cal-mini-titulo">${calFormato(primero, { month: "long" })}</h3>` : cabecera}
    <div class="cal-grid-dias ${miniature ? "cal-mini-grid" : ""}">${celdas.join("")}</div>`;
}

function calRenderGrid() {
  const holder = document.getElementById("cal-grid");
  if (!holder) return;
  const activo = holder.contains(document.activeElement)
    ? document.activeElement.closest("button[data-cal-fecha]") : null;
  const fechaFoco = activo?.getAttribute("data-cal-fecha") || "";
  if (fechaFoco) calCursorFecha = fechaFoco;
  let html = "";
  if (calVista === "mes") {
    const p = calParse(calFecha);
    html = calMesCompleto(p.anio, p.mes, false);
  } else if (calVista === "anio") {
    html = `<div class="cal-anio-grid">${Array.from({ length: 12 }, (_, i) =>
      `<section class="cal-mini-mes">${calMesCompleto(calParse(calFecha).anio, i + 1, true)}</section>`).join("")}</div>`;
  } else if (calVista === "semana") {
    const inicio = calInicioSemana(calFecha);
    html = `<div class="cal-semana">${Array.from({ length: 7 }, (_, i) => {
      const clave = calSumar(inicio, i);
      const eventos = calEventosDelDia(clave);
      const seleccionada = clave === calFecha;
      return `<button type="button" class="cal-col-dia ${clave === calHoy() ? "is-today" : ""} ${seleccionada ? "is-selected" : ""}"
        data-cal-fecha="${clave}" tabindex="-1" aria-pressed="${seleccionada ? "true" : "false"}">
        <span class="visually-hidden">${calEtiquetaDia(clave, eventos)}</span>
        <span class="cal-col-titulo">${calFormato(clave, { weekday: "short", day: "numeric" })}</span>
        <span class="cal-col-contenido">${eventos.length ? eventos.map((e) => calChip(e, false)).join("") : `<span class="cal-vacio-dia">${t("cal.sin_eventos")}</span>`}</span>
      </button>`;
    }).join("")}</div>`;
  } else {
    const eventos = calEventosDelDia(calFecha);
    const etiqueta = calEtiquetaDia(calFecha, eventos);
    html = `<button type="button" class="cal-dia is-selected" data-cal-fecha="${calFecha}" tabindex="-1"
      aria-pressed="true">
      <span class="visually-hidden">${etiqueta}</span>
      <span class="cal-dia-titulo">${calFormato(calFecha, { weekday: "long", day: "numeric", month: "long" })}</span>
      <span class="cal-dia-eventos">${eventos.length ? eventos.map((e) => `<span class="cal-item-dia">
        <time>${calSeguro(e.hora_local)}</time>${calChip(e, false)}
        <span class="cal-item-estado">${calSeguro(t("cal.fuente." + e.tipo))}</span>
      </span>`).join("") : `<span class="cal-vacio-dia">${t("cal.sin_eventos")}</span>`}</span>
    </button>`;
  }
  holder.innerHTML = html;
  calActualizarRoving(holder, fechaFoco);
}

function calEventoDescripcion(evento) {
  const texto = String(evento.descripcion || "").trim();
  return texto || t("cal.dialog.sin_descripcion");
}

function calFilaDetalle(evento, conAcciones) {
  const fuente = calSeguro(t("cal.fuente." + evento.tipo));
  const categoria = evento.categoria ? calSeguro(t("cal.cat." + evento.categoria)) : "";
  return `<article class="cal-lista-item">
    <div class="cal-lista-cab">
      <time>${calSeguro(evento.hora_local)}</time>
      <strong class="cal-lista-titulo">${calSeguro(evento.titulo)}</strong>
      <span class="pill pill-neutral">${fuente}</span>
    </div>
    <p class="cal-lista-desc">${calSeguro(calEventoDescripcion(evento))}</p>
    <div class="cal-lista-meta">
      ${categoria ? `<span>${t("cal.dialog.categoria")}: ${categoria}</span>` : ""}
      ${evento.estado ? `<span>${t("cal.dialog.estado")}: ${calSeguro(evento.estado)}</span>` : ""}
      ${evento.origen ? `<span>${t("cal.dialog.origen")}: ${calSeguro(evento.origen)}</span>` : ""}
      ${evento.recurrencia && evento.recurrencia !== "ninguna"
        ? `<span>${calSeguro(t("cal.repeticion." + evento.recurrencia))}</span>` : ""}
    </div>
    ${conAcciones ? `<div class="cal-lista-acciones">
      <button type="button" class="btn btn-ghost btn-xs" data-cal-ver="${calSeguro(evento.id)}">${t("cal.accion.detalle")}</button>
      ${evento.tipo === "agenda"
        ? `<button type="button" class="btn btn-ghost btn-xs" data-cal-borrar="${calSeguro(evento.referencia_id)}">${t("cal.dialog.cancelar")}</button>`
        : `<button type="button" class="btn btn-ghost btn-xs" data-cal-gestionar="${calSeguro(evento.tipo)}">${calSeguro(t(evento.tipo === "rutina" ? "cal.dialog.rutina" : "cal.dialog.alerta"))}</button>`}
    </div>` : ""}
  </article>`;
}

function calRenderDetalle() {
  const holder = document.getElementById("cal-detalle");
  if (!holder) return;
  const eventos = calEventosDelDia(calFecha);
  holder.innerHTML = `<div class="cal-detalle-cab">
      <div><h3>${t("cal.detalle")}</h3>
      <p class="cal-detalle-fecha">${calFormato(calFecha, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p></div>
      <div class="cal-detalle-acciones">
        <button type="button" class="btn btn-ghost btn-xs" id="cal-detalle-abrir">${t("cal.accion.detalle")}</button>
        <button type="button" class="btn btn-ghost btn-xs" id="cal-detalle-agregar">${t("cal.dialog.agregar")}</button>
      </div>
    </div>
    ${eventos.length
      ? `<div class="cal-lista">${eventos.map((e) => calFilaDetalle(e, true)).join("")}</div>`
      : `<p class="cal-vacio-dia">${calBusqueda.trim() ? t("cal.sin_resultados") : t("cal.sin_eventos")}</p>`}`;
}

async function calBorrarEvento(id) {
  if (!id) return;
  const ok = await confirmarAccion({
    titulo: t("confirm.titulo_peligro"),
    mensaje: t("cal.confirmar_cancelar"),
    detalle: t("confirm.irreversible"),
    confirmar: t("cal.accion.cancelar") || t("ui.eliminar"),
    peligro: true,
    icono: "trash",
  });
  if (!ok) return;
  if (id.indexOf("local:") === 0) {
    calLocalGuardar(calLocalLeer().filter((e) => e.id !== id));
    toast(t("cal.eliminado"));
    await calCargar();
    return;
  }
  try {
    await api("/calendario/eventos/" + encodeURIComponent(id), { method: "DELETE" });
    toast(t("cal.eliminado"));
    await calCargar();
  } catch (e) {
    const opciones = await calLeerOpciones();
    if (opciones.local && e.status === 404) {
      calLocalGuardar(calLocalLeer().filter((x) => x.id !== id));
      toast(t("cal.eliminado"));
      await calCargar();
    } else toast(tError(e.message), true);
  }
}

function calCerrarMenu(restaurar) {
  const menu = document.getElementById("cal-ctx-menu");
  if (!menu) return;
  if (menu.matches?.(":popover-open") && typeof menu.hidePopover === "function") menu.hidePopover();
  else menu.hidden = true;
  if (restaurar && calMenuAnterior && document.contains(calMenuAnterior)) {
    calMenuAnterior.focus({ preventScroll: true });
  }
}

function calInstalarMenuTeclado() {
  const grupo = document.getElementById("cal-ctx-grupo");
  if (!grupo || "focusGroup" in HTMLElement.prototype) return;
  grupo.setAttribute("role", "menu");
  grupo.querySelectorAll("button").forEach((b) => b.setAttribute("role", "menuitem"));
  if (grupo.dataset.teclado) return;
  grupo.dataset.teclado = "1";
  grupo.addEventListener("keydown", (ev) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    const items = [...grupo.querySelectorAll("button:not(:disabled)")];
    const actual = items.indexOf(document.activeElement);
    if (actual < 0) return;
    ev.preventDefault();
    const siguiente = ev.key === "Home" ? 0
      : ev.key === "End" ? items.length - 1
      : (actual + (ev.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[siguiente].focus({ preventScroll: true });
  });
}

function calPosicionarMenuFallback(menu, x, y) {
  if (CSS.supports?.("position-area: block-end")) return;
  const rect = menu.getBoundingClientRect();
  const margen = 8;
  const left = Math.max(margen, Math.min(x, window.innerWidth - rect.width - margen));
  const top = Math.max(margen, Math.min(y, window.innerHeight - rect.height - margen));
  menu.style.left = left + "px";
  menu.style.top = top + "px";
}

function calAbrirMenu(ev, celda) {
  const clave = celda && celda.getAttribute("data-cal-fecha");
  if (!clave) return;
  ev.preventDefault();
  const menu = document.getElementById("cal-ctx-menu");
  const ancla = document.getElementById("cal-ctx-ancla");
  if (!menu || !ancla) return;
  calMenuFecha = clave;
  calFecha = clave;
  calCursorFecha = clave;
  calRenderGrid();
  calRenderDetalle();
  const nuevaCelda = document.querySelector('#cal-grid button[data-cal-fecha="' + clave + '"]');
  calMenuAnterior = nuevaCelda;
  const desdeTeclado = ev.clientX === 0 && ev.clientY === 0;
  const rect = celda.getBoundingClientRect();
  const x = desdeTeclado ? rect.left : ev.clientX;
  const y = desdeTeclado ? rect.bottom : ev.clientY;
  ancla.style.left = x + "px";
  ancla.style.top = y + "px";
  menu.hidden = false;
  menu.style.left = "";
  menu.style.top = "";
  calInstalarMenuTeclado();
  if (typeof menu.showPopover === "function") {
    if (menu.matches(":popover-open")) menu.hidePopover();
    menu.showPopover({ source: ancla });
    calPosicionarMenuFallback(menu, x, y);
  }
  if (desdeTeclado) menu.querySelector("button")?.focus({ preventScroll: true });
}

function calCerrarDialogo() {
  const dialog = document.getElementById("cal-detalle-dialog");
  if (!dialog) return;
  if (typeof dialog.close === "function" && dialog.open) dialog.close();
  else dialog.hidden = true;
}

function calPrepararNuevo(fecha) {
  calFecha = fecha;
  calCursorFecha = fecha;
  calMenuFecha = fecha;
  calRenderGrid();
  calRenderDetalle();
  const campoFecha = document.getElementById("cal-ev-fecha");
  if (campoFecha) campoFecha.value = fecha;
  const form = document.getElementById("cal-nuevo-form");
  form?.scrollIntoView({ block: "center", behavior: "auto" });
  document.getElementById("cal-ev-titulo")?.focus({ preventScroll: true });
}

function calAbrirDetalleDialog(filtro, fechaSolicitada) {
  const dialog = document.getElementById("cal-detalle-dialog");
  const contenido = document.getElementById("cal-dialog-contenido");
  if (!dialog || !contenido) return;
  const fecha = fechaSolicitada || calMenuFecha || calFecha;
  calFecha = fecha;
  const todos = calEventosDelDia(fecha);
  const eventos = filtro ? todos.filter((e) => e.tipo === filtro) : todos;
  if (filtro === "agenda" && !eventos.length) {
    toast(t("cal.sin_agendamientos"));
    return;
  }
  const grupos = ["agenda", "recordatorio", "rutina"]
    .filter((tipo) => !filtro || tipo === filtro)
    .map((tipo) => {
      const delTipo = eventos.filter((e) => e.tipo === tipo);
      if (!delTipo.length) return "";
      return `<section class="cal-dialog-grupo">
        <h4>${calSeguro(t("cal.fuente." + tipo))}</h4>
        <div class="cal-lista">${delTipo.map((e) => calFilaDetalle(e, true)).join("")}</div>
      </section>`;
    }).join("");
  contenido.innerHTML = `<p class="cal-dialog-fecha">${calFormato(fecha, {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  })}</p>${grupos || `<p class="cal-vacio-dia">${t("cal.dialog.vacio")}</p>`}`;
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.hidden = false;
  document.getElementById("cal-dialog-cerrar")?.focus({ preventScroll: true });
}

async function calEjecutarAccion(accion) {
  const fecha = calMenuFecha;
  if (!fecha) return;
  if (accion === "detalle") calAbrirDetalleDialog("", fecha);
  else if (accion === "agregar") calPrepararNuevo(fecha);
  else if (accion === "cancelar") calAbrirDetalleDialog("agenda", fecha);
  else if (accion === "alertas") calAbrirDetalleDialog("recordatorio", fecha);
  else if (accion === "rutinas") calAbrirDetalleDialog("rutina", fecha);
  else if (accion === "copiar") {
    try {
      await navigator.clipboard.writeText(fecha);
      toast(t("cal.fecha_copiada"));
    } catch { toast(fecha); }
  }
}

async function calManejarAccionDetalle(ev) {
  const borrar = ev.target.closest("[data-cal-borrar]");
  if (borrar) {
    await calBorrarEvento(borrar.getAttribute("data-cal-borrar"));
    return;
  }
  const ver = ev.target.closest("[data-cal-ver]");
  if (ver) {
    const evento = calEventos.find((e) => e.id === ver.getAttribute("data-cal-ver"));
    calAbrirDetalleDialog("", evento ? evento.fecha_local : calFecha);
    return;
  }
  const gestionar = ev.target.closest("[data-cal-gestionar]");
  if (gestionar) {
    const tipo = gestionar.getAttribute("data-cal-gestionar");
    irASeccion(tipo === "rutina" ? "rutinas" : "recordatorios");
    return;
  }
  if (ev.target.closest("#cal-detalle-abrir")) calAbrirDetalleDialog("", calFecha);
  else if (ev.target.closest("#cal-detalle-agregar")) calPrepararNuevo(calFecha);
}

function calMostrarAviso() {
  const holder = document.getElementById("cal-aviso");
  if (!holder) return;
  if (!calAviso) {
    holder.hidden = true;
    holder.innerHTML = "";
    return;
  }
  holder.hidden = false;
  holder.innerHTML = `
    <span>${icon("triangleAlert")}<span><strong>${esc(calModoLocal ? t("cal.modo_local") : t("cal.error"))}</strong>
    ${esc(t(calAviso, { detalle: "" }))}</span></span>
    <button type="button" class="btn btn-ghost btn-xs" id="cal-reintentar">${esc(t("cal.reintentar"))}</button>
  `;
  holder.querySelector("#cal-reintentar").onclick = calCargar;
}

async function calCargar() {
  const holder = document.getElementById("cal-grid");
  if (holder) {
    holder.setAttribute("aria-busy", "true");
    holder.innerHTML = `${cargandoSkeleton()}${skeletonCalendario()}`;
  }
  const { desde, hasta } = calRango();
  const opciones = await calLeerOpciones();
  calModoLocal = false;
  calAviso = "";
  let servicioOk = false;
  try {
    const r = await api(`/calendario?desde=${encodeURIComponent(desde)}&hasta=${encodeURIComponent(hasta)}`);
    if (typeof seccionActual !== "undefined" && seccionActual !== "calendario") return;
    calEventos = r.eventos || [];
    calZona = r.zona || "";
    servicioOk = true;
  } catch (e) {
    if (typeof seccionActual !== "undefined" && seccionActual !== "calendario") return;
    calAviso = opciones.local ? "cal.aviso_local" : "cal.aviso_error";
    calModoLocal = !!opciones.local;
    calEventos = calModoLocal ? await calEventosLocales(desde, hasta) : [];
    calZona = calZona || (Intl.DateTimeFormat().resolvedOptions().timeZone || "");
  }
  // En modo local no consultamos la hora del servidor: usar la fecha del
  // equipo evita otra petición innecesaria cuando el servicio no responde.
  calHoyZona = "";
  if (servicioOk) {
    try {
      const hora = await api("/geografia/hora");
      calHoyZona = hora.fecha_local || "";
    } catch { calHoyZona = ""; }
  }
  const zonaEl = document.getElementById("cal-zona");
  if (zonaEl) zonaEl.textContent = t("cal.zona", { zona: calZona });
  document.getElementById("cal-periodo").textContent = calTituloPeriodo();
  if (holder) holder.setAttribute("aria-busy", "false");
  calRenderGrid();
  calRenderDetalle();
  calMostrarAviso();
}

function calMover(n) {
  calCursorFecha = "";
  if (calVista === "dia") calFecha = calSumar(calFecha, n);
  else if (calVista === "semana") calFecha = calSumar(calFecha, n * 7);
  else if (calVista === "mes") {
    const p = calParse(calFecha);
    const d = new Date(Date.UTC(p.anio, p.mes - 1 + n, 1));
    calFecha = calClave(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  } else {
    const p = calParse(calFecha);
    calFecha = calClave(p.anio + n, p.mes, p.dia);
  }
  calCargar();
}

async function vistaCalendario() {
  const opciones = await calLeerOpciones();
  calVista = opciones.vista;
  calFecha = window.__calFechaSolicitada || calHoy();
  calCursorFecha = "";
  calMenuFecha = "";
  delete window.__calFechaSolicitada;
  setView(
    t("cal.title"),
    t("cal.lede"),
    `<div class="cal-wrap">
      <div class="cal-toolbar">
        <div class="cal-toolbar-grupo" role="group" aria-label="${t("cal.vistas")}">
          ${["dia", "semana", "mes", "anio"].map((v) =>
            `<button type="button" class="btn btn-ghost btn-xs ${v === calVista ? "is-active" : ""}"
              data-cal-vista="${v}" aria-pressed="${v === calVista}">${t("cal.vista." + v)}</button>`).join("")}
        </div>
        <div class="cal-toolbar-grupo">
          <button type="button" class="btn-icon" id="cal-prev" aria-label="${t("cal.anterior")}">${icon("chevronLeft")}</button>
          <strong id="cal-periodo"></strong>
          <button type="button" class="btn-icon" id="cal-next" aria-label="${t("cal.siguiente")}">${icon("chevronRight")}</button>
          <button type="button" class="btn btn-ghost btn-xs" id="cal-hoy">${t("cal.hoy")}</button>
        </div>
        <span class="cal-zona" id="cal-zona"></span>
      </div>
      <div id="cal-aviso" class="cal-aviso" role="status" aria-live="polite" hidden></div>
      <search class="cal-controles" aria-label="${t("cal.buscar")}">
        <form id="cal-buscar-form" class="cal-buscar" method="get" action="">
          <label class="sr-only" for="cal-buscar">${t("cal.buscar")}</label>
          <input class="input" type="search" id="cal-buscar" name="q" value="${esc(calBusqueda)}"
            placeholder="${t("cal.buscar_ph")}" />
          <button class="btn btn-ghost btn-xs" type="submit">${t("cal.filtrar")}</button>
          <button class="btn btn-ghost btn-xs" type="button" id="cal-limpiar">${t("cal.limpiar")}</button>
        </form>
        <fieldset class="cal-filtros">
          <legend>${t("cal.filtros")}</legend>
          ${["agenda", "recordatorio", "rutina"].map((f) =>
            `<label><input type="checkbox" data-cal-filtro="${f}" ${calFiltros.has(f) ? "checked" : ""}/> ${t("cal.fuente." + f)}</label>`).join("")}
        </fieldset>
      </search>
      <div class="cal-layout">
        <div id="cal-grid" class="cal-grid" role="group" aria-label="${esc(t("cal.title"))}" aria-describedby="cal-periodo" aria-busy="true">${cargandoSkeleton()}${skeletonCalendario()}</div>
        <aside class="cal-panel" aria-label="${t("cal.detalle")}">
          <div id="cal-detalle"></div>
          <form id="cal-nuevo-form" class="cal-form">
            <h3>${t("cal.nuevo")}</h3>
            <label for="cal-ev-titulo">${t("cal.titulo")}</label>
            <input class="input" id="cal-ev-titulo" required maxlength="200" />
            <label for="cal-ev-fecha">${t("cal.fecha")}</label>
            <input class="input" type="date" id="cal-ev-fecha" required />
            <label for="cal-ev-hora">${t("cal.hora")}</label>
            <input class="input" type="time" id="cal-ev-hora" value="${esc(opciones.hora)}" required />
            <label for="cal-ev-recurrencia">${t("cal.repetir")}</label>
            <select class="input" id="cal-ev-recurrencia" aria-describedby="cal-ev-recurrencia-ayuda">
              ${["ninguna", "diaria", "semanal", "mensual"].map((r) =>
                `<option value="${r}">${t("cal.repeticion." + r)}</option>`).join("")}
            </select>
            <p class="hint" id="cal-ev-recurrencia-ayuda">${t("cal.repetir.ayuda")}</p>
            <label for="cal-ev-categoria">${t("cal.categoria")}</label>
            <select class="input" id="cal-ev-categoria">
              ${["agenda", "alerta", "reunion", "otro"].map((c) =>
                `<option value="${c}">${t("cal.cat." + c)}</option>`).join("")}
            </select>
            <label for="cal-ev-desc">${t("cal.descripcion")}</label>
            <textarea class="input" id="cal-ev-desc" rows="2" maxlength="1000"></textarea>
            <button class="btn btn-primary btn-sm" type="submit">${t("cal.guardar")}</button>
            <p id="cal-form-estado" class="hint" role="alert" hidden></p>
          </form>
        </aside>
      </div>
      <div id="cal-ctx-ancla" class="cal-ctx-ancla" aria-hidden="true"></div>
      <div id="cal-ctx-menu" class="cal-ctx-menu" popover="auto" aria-label="${t("cal.acciones")}" hidden>
        <div id="cal-ctx-grupo" class="cal-ctx-grupo" focusgroup="menu nomemory">
          <button type="button" data-cal-accion="detalle">${t("cal.accion.detalle")}</button>
          <button type="button" data-cal-accion="agregar">${t("cal.accion.agregar")}</button>
          <button type="button" data-cal-accion="cancelar">${t("cal.accion.cancelar")}</button>
          <button type="button" data-cal-accion="alertas">${t("cal.accion.alertas")}</button>
          <button type="button" data-cal-accion="rutinas">${t("cal.accion.rutinas")}</button>
          <button type="button" data-cal-accion="copiar">${t("cal.accion.copiar")}</button>
        </div>
      </div>
      <dialog id="cal-detalle-dialog" class="cal-dialog" aria-labelledby="cal-dialog-titulo">
        <div class="cal-dialog-cab">
          <h3 id="cal-dialog-titulo">${t("cal.detalle")}</h3>
          <button type="button" class="btn-icon" id="cal-dialog-cerrar" aria-label="${t("cal.dialog.cerrar")}">${icon("close")}</button>
        </div>
        <div id="cal-dialog-contenido"></div>
      </dialog>
    </div>`,
    `<button class="btn btn-ghost" id="cal-refrescar">${icon("refresh")}${t("cal.actualizar")}</button>`,
    [{ label: t("nav.inicio") }, { label: t("nav.grupo.productividad") }, { label: t("cal.title") }]
  );

  document.getElementById("cal-ev-fecha").value = calFecha;
  document.getElementById("cal-refrescar").onclick = calCargar;
  document.getElementById("cal-prev").onclick = () => calMover(-1);
  document.getElementById("cal-next").onclick = () => calMover(1);
  document.getElementById("cal-hoy").onclick = () => {
    calFecha = calHoy();
    calCursorFecha = calFecha;
    calCargar();
  };

  document.querySelectorAll("[data-cal-vista]").forEach((btn) => {
    btn.onclick = () => {
      calVista = btn.getAttribute("data-cal-vista");
      calCursorFecha = "";
      document.querySelectorAll("[data-cal-vista]").forEach((b) => {
        const activo = b === btn;
        b.classList.toggle("is-active", activo);
        b.setAttribute("aria-pressed", activo ? "true" : "false");
      });
      calCargar();
    };
  });

  document.querySelectorAll("[data-cal-filtro]").forEach((box) => {
    box.onchange = () => {
      const tipo = box.getAttribute("data-cal-filtro");
      if (box.checked) calFiltros.add(tipo); else calFiltros.delete(tipo);
      calRenderGrid();
      calRenderDetalle();
    };
  });

  const buscar = document.getElementById("cal-buscar-form");
  buscar.onsubmit = (ev) => {
    ev.preventDefault();
    calBusqueda = document.getElementById("cal-buscar").value;
    calRenderGrid();
    calRenderDetalle();
  };
  document.getElementById("cal-limpiar").onclick = () => {
    calBusqueda = "";
    document.getElementById("cal-buscar").value = "";
    calRenderGrid();
    calRenderDetalle();
    document.getElementById("cal-buscar").focus({ preventScroll: true });
  };

  const grid = document.getElementById("cal-grid");
  const seleccionar = (clave) => {
    calFecha = clave;
    calCursorFecha = clave;
    calRenderGrid();
    calRenderDetalle();
  };
  grid.addEventListener("focusin", (ev) => {
    const celda = ev.target.closest("button[data-cal-fecha]");
    if (celda) calFijarCursorRoving(celda);
  });
  grid.addEventListener("click", (ev) => {
    const celda = ev.target.closest("button[data-cal-fecha]");
    if (celda) {
      calMenuFecha = "";
      seleccionar(celda.getAttribute("data-cal-fecha"));
    }
  });
  grid.addEventListener("keydown", (ev) => {
    const celda = ev.target.closest("button[data-cal-fecha]");
    if (!celda) return;
    if (ev.key === "ContextMenu" || (ev.shiftKey && ev.key === "F10")) {
      calAbrirMenu(ev, celda);
      return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(ev.key)) return;
    if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.isComposing) return;
    // Sin destino no se cancela el evento: conserva el desplazamiento nativo.
    if (calMoverFocoCursor(celda, ev.key)) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  });
  grid.addEventListener("contextmenu", (ev) => {
    const celda = ev.target.closest("button[data-cal-fecha]");
    if (celda) calAbrirMenu(ev, celda);
  });

  const menu = document.getElementById("cal-ctx-menu");
  document.getElementById("cal-ctx-grupo").addEventListener("click", async (ev) => {
    const boton = ev.target.closest("[data-cal-accion]");
    if (!boton) return;
    const accion = boton.getAttribute("data-cal-accion");
    calCerrarMenu(true);
    await calEjecutarAccion(accion);
  });
  menu.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    calCerrarMenu(true);
  });
  document.getElementById("cal-detalle").addEventListener("click", calManejarAccionDetalle);
  document.getElementById("cal-dialog-contenido").addEventListener("click", calManejarAccionDetalle);
  document.getElementById("cal-dialog-cerrar").onclick = calCerrarDialogo;

  document.getElementById("cal-nuevo-form").onsubmit = async (ev) => {
    ev.preventDefault();
    const estado = document.getElementById("cal-form-estado");
    const body = {
      titulo: document.getElementById("cal-ev-titulo").value.trim(),
      fecha_local: document.getElementById("cal-ev-fecha").value,
      hora_local: document.getElementById("cal-ev-hora").value,
      recurrencia: document.getElementById("cal-ev-recurrencia").value,
      categoria: document.getElementById("cal-ev-categoria").value,
      descripcion: document.getElementById("cal-ev-desc").value.trim(),
    };
    if (!body.titulo || !body.fecha_local) {
      estado.textContent = t("cal.error");
      estado.hidden = false;
      return;
    }
    const trasGuardar = async () => {
      ev.target.reset();
      document.getElementById("cal-ev-hora").value = calHoraDefault;
      document.getElementById("cal-ev-recurrencia").value = "ninguna";
      document.getElementById("cal-ev-fecha").value = body.fecha_local;
      estado.hidden = true;
      toast(t("cal.guardado"));
      calFecha = body.fecha_local;
      await calCargar();
    };
    try {
      await api("/calendario/eventos", { method: "POST", body: JSON.stringify(body) });
      await trasGuardar();
    } catch (e) {
      const opciones = await calLeerOpciones();
      if (opciones.local && e.status === 404) {
        calLocalGuardar(calLocalLeer().concat([{
          id: "local:" + Date.now() + ":" + Math.random().toString(36).slice(2, 8),
          tipo: "agenda",
          categoria: body.categoria,
          titulo: body.titulo,
          descripcion: body.descripcion,
          fecha_local: body.fecha_local,
          hora_local: body.hora_local,
          recurrencia: body.recurrencia,
          estado: "pendiente",
          origen: "local",
        }]));
        await trasGuardar();
      } else {
        estado.textContent = tError(e.message);
        estado.hidden = false;
      }
    }
  };

  await calCargar();
}

// ==================================================================
// RUTINAS — constructor por bloques compartido por panel y voz.
// La BD es la misma que usan los comandos de voz; aquí sólo se edita
// y se consulta, sin cachés locales de datos.
// ==================================================================

var intervaloRutinasPanel = null;

var RT_DIAS = [
  { valor: 0, clave: "rt.dia.domingo" },
  { valor: 1, clave: "rt.dia.lunes" },
  { valor: 2, clave: "rt.dia.martes" },
  { valor: 3, clave: "rt.dia.miercoles" },
  { valor: 4, clave: "rt.dia.jueves" },
  { valor: 5, clave: "rt.dia.viernes" },
  { valor: 6, clave: "rt.dia.sabado" },
];

var RT_FRECUENCIAS = [
  "diario", "semanal", "laborables", "mensual", "fecha_unica", "intervalo", "evento",
];

function rutinaTraducir(clave, respaldo, respaldoEn) {
  const ingles = typeof currentLang !== "undefined" && currentLang === "en";
  if (typeof t !== "function") return ingles ? (respaldoEn || respaldo) : respaldo;
  const valor = t(clave);
  if (valor && valor !== clave) return valor;
  return ingles ? (respaldoEn || respaldo) : respaldo;
}

function rutinaEstadoSemantico(estado) {
  const id = String(estado || "").toLowerCase();
  if (id === "ejecutada" || id === "completada" || id === "success") return "success";
  if (id === "fallida" || id === "error") return "error";
  if (id === "omitida" || id === "cancelada" || id === "en_cola" || id === "warn") return "warn";
  return "pending";
}

function rutinaEstadoEjecucionTexto(estado) {
  const id = String(estado || "").toLowerCase();
  const textos = {
    pendiente: ["Pendiente", "Pending"],
    en_curso: ["En curso", "In progress"],
    omitida: ["Omitida", "Skipped"],
    ejecutada: ["Ejecutada", "Executed"],
    fallida: ["Fallida", "Failed"],
  };
  const respaldo = textos[id] || ["Estado desconocido", "Unknown state"];
  return rutinaTraducir(`rt.ejecucion.estado.${id}`, respaldo[0], respaldo[1]);
}

function rutinaEstadoTexto(activa) {
  return activa
    ? t("rt.activa")
    : rutinaTraducir("rt.estado.inactiva", "Inactiva", "Inactive");
}

function rutinaUid() {
  return "rt" + Math.random().toString(36).slice(2, 10);
}

function rutinaHora(valor) {
  const coincidencia = /^(\d{1,2}):(\d{2})$/.exec(String(valor || "").trim());
  if (!coincidencia) return "09:00";
  const hora = Number(coincidencia[1]);
  const minuto = Number(coincidencia[2]);
  if (hora > 23 || minuto > 59) return "09:00";
  return `${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
}

function rutinaHoras() {
  const horas = [];
  for (let hora = 0; hora < 24; hora++) {
    for (let minuto = 0; minuto < 60; minuto += 15) {
      horas.push(`${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`);
    }
  }
  return horas;
}

function rutinaMinutos() {
  return [15, 30, 45, 60, 90, 120, 180, 240, 360, 720, 1440];
}

function rutinaI18n(valor) {
  if (valor && typeof valor === "object" && !Array.isArray(valor)) return valor;
  try {
    const obj = JSON.parse(valor || "{}");
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch {
    return {};
  }
}

function rutinaNombre(item) {
  const nombres = rutinaI18n(item?.nombre_i18n);
  return nombres[currentLang] || nombres.es || item?.nombre || item?.accion || "";
}

function rutinaDescripcion(item) {
  const textos = rutinaI18n(item?.descripcion_i18n);
  return textos[currentLang] || textos.es || item?.descripcion || "";
}

function rutinaMotivo(motivo) {
  const claves = {
    accion_inexistente: "rt.motivo.accion_inexistente",
    accion_inactiva: "rt.motivo.accion_inactiva",
    plugin_inactivo: "rt.motivo.plugin_inactivo",
  };
  return claves[motivo] || "rt.motivo.desconocida";
}

function rutinaNormalizarItem(item) {
  const fila = item || {};
  return {
    uid: fila.uid || rutinaUid(),
    accion: fila.accion || fila.nombre || "",
    nombre_i18n: fila.nombre_i18n,
    descripcion_i18n: fila.descripcion_i18n,
    descripcion: fila.descripcion || "",
    categoria: fila.categoria || "",
    tipo: fila.tipo || "",
    comando: fila.comando || "",
    plugin_id: fila.plugin_id || null,
    plugin_nombre: fila.plugin_nombre || "",
    parametros_sugeridos: Array.isArray(fila.parametros_sugeridos) ? fila.parametros_sugeridos : [],
    origen: fila.origen || (fila.plugin_id ? "plugin" : "nativa"),
    activa: fila.activa !== false,
    disponible: fila.disponible !== false,
    motivo: fila.motivo || null,
    parametros: fila.parametros && typeof fila.parametros === "object" && !Array.isArray(fila.parametros)
      ? { ...fila.parametros }
      : {},
  };
}

function rutinaTriggerVacio(frecuencia = "diario") {
  return {
    uid: rutinaUid(),
    frecuencia,
    hora: "09:00",
    dias: frecuencia === "semanal" ? [1] : [],
    diaMes: 1,
    fecha: "",
    minutos: 30,
    evento: "",
  };
}

function rutinaDisparadoresUI(desparadores) {
  const horaPorDefecto = "09:00";
  return (desparadores || []).map((disp) => {
    const tipo = String(disp.tipo || "").toLowerCase();
    const valor = String(disp.valor || "").trim();
    if (tipo === "hora" || tipo === "diario") {
      return { ...rutinaTriggerVacio("diario"), hora: rutinaHora(valor) };
    }
    if (tipo === "semanal") {
      const coincidencia = /^(\d):(.+)$/.exec(valor);
      if (coincidencia) {
        return {
          ...rutinaTriggerVacio("semanal"),
          dias: [Number(coincidencia[1])],
          hora: rutinaHora(coincidencia[2]),
        };
      }
    }
    if (tipo === "intervalo") {
      return {
        ...rutinaTriggerVacio("intervalo"),
        minutos: Number(valor) >= 15 ? Number(valor) : 30,
      };
    }
    if (tipo === "evento") {
      const fecha = /^fecha:(\d{4}-\d{2}-\d{2}):(\d{2}:\d{2})$/.exec(valor);
      if (fecha) {
        return {
          ...rutinaTriggerVacio("fecha_unica"),
          fecha: fecha[1],
          hora: rutinaHora(fecha[2]),
        };
      }
      const mensual = /^mensual:(\d{1,2}):(\d{2}:\d{2})$/.exec(valor);
      if (mensual) {
        return {
          ...rutinaTriggerVacio("mensual"),
          diaMes: Number(mensual[1]),
          hora: rutinaHora(mensual[2]),
        };
      }
      return { ...rutinaTriggerVacio("evento"), evento: valor };
    }
    return rutinaTriggerVacio();
  });
}

function rutinaDisparadoresParaGuardar(items) {
  const salida = [];
  for (const item of items) {
    switch (item.frecuencia) {
      case "diario":
        salida.push({ tipo: "diario", valor: rutinaHora(item.hora), activo: true });
        break;
      case "semanal":
        for (const dia of item.dias) {
          salida.push({ tipo: "semanal", valor: `${dia}:${rutinaHora(item.hora)}`, activo: true });
        }
        break;
      case "laborables":
        for (const dia of [1, 2, 3, 4, 5]) {
          salida.push({ tipo: "semanal", valor: `${dia}:${rutinaHora(item.hora)}`, activo: true });
        }
        break;
      case "mensual":
        salida.push({ tipo: "evento", valor: `mensual:${Math.min(31, Math.max(1, Number(item.diaMes) || 1))}:${rutinaHora(item.hora)}`, activo: true });
        break;
      case "fecha_unica":
        if (item.fecha) {
          salida.push({ tipo: "evento", valor: `fecha:${item.fecha}:${rutinaHora(item.hora)}`, activo: true });
        }
        break;
      case "intervalo":
        salida.push({ tipo: "intervalo", valor: String(Math.max(15, Number(item.minutos) || 30)), activo: true });
        break;
      case "evento":
        if (String(item.evento || "").trim()) {
          salida.push({ tipo: "evento", valor: String(item.evento).trim().slice(0, 100), activo: true });
        }
        break;
    }
  }
  return salida;
}

function rutinaEtiquetaDisparador(disp) {
  const tipo = String(disp?.tipo || "").toLowerCase();
  const valor = String(disp?.valor || "");
  if (tipo === "hora" || tipo === "diario") {
    return `${t("rt.freq.diario")} · ${rutinaHora(valor)}`;
  }
  if (tipo === "semanal") {
    const coincidencia = /^(\d):(.+)$/.exec(valor);
    if (coincidencia) {
      const dia = RT_DIAS.find(d => d.valor === Number(coincidencia[1]));
      return `${dia ? t(dia.clave) : coincidencia[1]} · ${rutinaHora(coincidencia[2])}`;
    }
  }
  if (tipo === "intervalo") return `${t("rt.freq.intervalo")} · ${valor} ${t("rt.minutos")}`;
  if (tipo === "evento") {
    const fecha = /^fecha:(\d{4}-\d{2}-\d{2}):(\d{2}:\d{2})$/.exec(valor);
    if (fecha) return `${t("rt.freq.fecha_unica")} · ${fecha[1]} ${fecha[2]}`;
    const mensual = /^mensual:(\d{1,2}):(\d{2}:\d{2})$/.exec(valor);
    if (mensual) return `${t("rt.freq.mensual")} · ${mensual[1]} · ${mensual[2]}`;
    return `${t("rt.freq.evento")} · ${valor}`;
  }
  return `${t("rt.freq.evento")} · ${valor}`;
}

async function vistaRutinas() {
  setView(
    t("nav.rutinas"),
    t("rt.desc"),
    `
    <div class="rt-view">
      <div class="rt-feedback-stack">
        <div id="rt-estado" class="rt-estado" data-state="pending" role="status" aria-live="polite" aria-atomic="true">${esc(t("ui.cargando"))}</div>
        <div id="rt-error" class="rt-error-state" data-state="error" role="alert" aria-live="assertive" aria-atomic="true" hidden>
          <span class="rt-error-icon">${icon("triangleAlert")}</span>
          <span id="rt-error-message" class="rt-error-message"></span>
          <button type="button" class="btn btn-ghost btn-sm" id="rt-reintentar">${esc(t("cal.reintentar"))}</button>
        </div>
      </div>

      <form id="rt-form" class="rt-view" aria-busy="true">
        <input type="hidden" id="rt-id" />

        <section class="rt-block" aria-labelledby="rt-bloque-info">
          <header><h2 id="rt-bloque-info">${t("rt.bloque.informacion")}</h2></header>
          <div class="rt-block-body">
            <div class="rt-grid-2">
              <div class="org-field">
                <label for="rt-nombre">${t("rt.nombre")}</label>
                <input id="rt-nombre" required maxlength="80" placeholder="${t("rt.nombre.ph")}" />
              </div>
              <div class="org-field">
                <label for="rt-descripcion">${t("rt.descripcion")}</label>
                <input id="rt-descripcion" maxlength="180" placeholder="${t("rt.descripcion.ph")}" />
              </div>
            </div>
          </div>
        </section>

        <section class="rt-block" aria-labelledby="rt-bloque-prog">
          <header>
            <h2 id="rt-bloque-prog">${t("rt.bloque.programacion")}</h2>
            <span class="hint">${t("rt.disparadores.ayuda")}</span>
          </header>
          <div class="rt-block-body">
            <div id="rt-disparadores" class="rt-view"></div>
            <div>
              <button type="button" class="btn btn-ghost" id="rt-anadir-disparador">${icon("plus")}${t("rt.disparador.anadir")}</button>
            </div>
          </div>
        </section>

        <section class="rt-block" aria-labelledby="rt-bloque-acciones">
          <header><h2 id="rt-bloque-acciones">${t("rt.bloque.acciones")}</h2></header>
          <div class="rt-block-body">
            <search class="rt-selector-grid" aria-label="${esc(t("rt.buscar.accion"))}">
              <div class="org-field">
                <label for="rt-buscar">${t("rt.buscar.accion")}</label>
                <input type="search" id="rt-buscar" placeholder="${t("rt.buscar.ph")}" autocomplete="off" />
              </div>
              <div class="org-field">
                <label for="rt-filtro-origen">${t("rt.filtro.origen")}</label>
                <select id="rt-filtro-origen"><option value="todos">${t("rt.filtro.todos")}</option><option value="nativa">${t("rt.filtro.nativa")}</option><option value="plugin">${t("rt.filtro.plugin")}</option></select>
              </div>
              <div class="org-field">
                <label for="rt-filtro-plugin">${t("rt.filtro.plugin_nombre")}</label>
                <select id="rt-filtro-plugin"><option value="todos">${t("rt.filtro.todos")}</option></select>
              </div>
              <div class="org-field">
                <label for="rt-filtro-categoria">${t("rt.filtro.categoria")}</label>
                <select id="rt-filtro-categoria"><option value="todos">${t("rt.filtro.todos")}</option></select>
              </div>
              <div class="org-field">
                <label for="rt-filtro-estado">${t("rt.filtro.estado")}</label>
                <select id="rt-filtro-estado"><option value="disponible">${t("rt.filtro.disponible")}</option><option value="no_disponible">${t("rt.filtro.no_disponible")}</option><option value="todos">${t("rt.filtro.todos")}</option></select>
              </div>
              <div class="org-field">
                <label for="rt-filtro-tipo">${t("rt.filtro.tipo")}</label>
                <select id="rt-filtro-tipo"><option value="todos">${t("rt.filtro.todos")}</option></select>
              </div>
            </search>
            <div id="rt-resultados" class="rt-resultados" role="list" aria-label="${t("rt.buscar.accion")}" aria-busy="true">${skeletonLista(3)}</div>
            <p class="hint">${t("rt.resultados.ayuda")}</p>

            <h3>${t("rt.seleccion.orden")}</h3>
            <div id="rt-seleccion" class="rt-seleccion" role="list"></div>
          </div>
        </section>

        <section class="rt-block" aria-labelledby="rt-bloque-ejec">
          <header><h2 id="rt-bloque-ejec">${t("rt.bloque.ejecucion")}</h2></header>
          <div class="rt-block-body">
            <label class="rt-day" for="rt-activa">
              <input type="checkbox" id="rt-activa" checked />
              <span>${t("rt.activa")}</span>
            </label>
            <p class="hint">${t("rt.activa.ayuda")}</p>
            <p class="hint">${icon("route")} ${t("rt.orden.secuencial")}</p>
          </div>
        </section>

        <section class="rt-block" aria-labelledby="rt-bloque-resumen">
          <header><h2 id="rt-bloque-resumen">${t("rt.bloque.resumen")}</h2></header>
          <div class="rt-block-body">
            <div id="rt-resumen" class="rt-resumen"></div>
            <p id="rt-aviso" class="hint rt-aviso" data-state="pending" role="status" aria-live="polite" aria-atomic="true"></p>
            <div class="form-actions">
              <button type="submit" class="btn btn-primary" id="rt-guardar">${icon("plus")}${t("rt.guardar")}</button>
              <button type="button" class="btn btn-ghost" id="rt-cancelar">${t("rt.cancelar")}</button>
            </div>
          </div>
        </section>
      </form>

      <section class="dash-block">
        <header class="dash-block-head"><h2>${t("rt.lista")}</h2></header>
        <div class="dash-block-body"><div id="rt-lista" class="rt-item-list" role="list" aria-busy="true">${skeletonLista(4)}</div></div>
      </section>

      <section class="dash-block">
        <header class="dash-block-head">
          <h2>${t("rt.ejecuciones")}</h2>
          <button type="button" class="btn btn-ghost btn-xs" id="rt-auto-pausa" aria-pressed="false">${icon("pause")}${t("rt.auto_pausar")}</button>
        </header>
        <div class="dash-block-body"><div id="rt-ejecuciones" class="rt-item-list" role="list" aria-busy="true">${skeletonLista(3)}</div></div>
      </section>
    </div>`,
    `<button type="button" class="btn btn-ghost" id="rt-refrescar">${icon("refresh")}${t("inicio.btn_actualizar")}</button>`
  );

  const lista = document.getElementById("rt-lista");
  const ejecuciones = document.getElementById("rt-ejecuciones");
  const estado = document.getElementById("rt-estado");
  const errorCarga = document.getElementById("rt-error");
  const errorCargaMensaje = document.getElementById("rt-error-message");
  const botonReintentar = document.getElementById("rt-reintentar");
  const botonRefrescar = document.getElementById("rt-refrescar");
  const botonGuardar = document.getElementById("rt-guardar");
  const botonCancelar = document.getElementById("rt-cancelar");
  const aviso = document.getElementById("rt-aviso");
  const form = document.getElementById("rt-form");
  const campoId = document.getElementById("rt-id");
  const campoNombre = document.getElementById("rt-nombre");
  const campoDescripcion = document.getElementById("rt-descripcion");
  const campoActiva = document.getElementById("rt-activa");
  const holderDisparadores = document.getElementById("rt-disparadores");
  const holderResultados = document.getElementById("rt-resultados");
  const holderSeleccion = document.getElementById("rt-seleccion");
  const holderResumen = document.getElementById("rt-resumen");
  const buscador = document.getElementById("rt-buscar");
  const filtroOrigen = document.getElementById("rt-filtro-origen");
  const filtroPlugin = document.getElementById("rt-filtro-plugin");
  const filtroCategoria = document.getElementById("rt-filtro-categoria");
  const filtroEstado = document.getElementById("rt-filtro-estado");
  const filtroTipo = document.getElementById("rt-filtro-tipo");

  let catalogo = [];
  let rutinasGuardadas = [];
  let disparadores = [];
  let seleccion = [];
  let filtrosListos = false;
  let cargaEnCurso = null;
  let guardando = false;
  let datosCargados = false;
  let firmaCatalogo = "";
  let firmaRutinas = "";
  let firmaEjecuciones = "";
  let firmaEstado = "";

  function marcarAviso(mensaje, estado = "pending") {
    const estadoSemantico = ["pending", "warn", "error", "success"].includes(estado)
      ? estado
      : "pending";
    aviso.textContent = mensaje || "";
    aviso.dataset.state = estadoSemantico;
  }

  function mensajeFallo(clave, error) {
    const base = t(clave);
    const detalle = tError(error?.message || "");
    if (!detalle || detalle === t("toast.error") || detalle === base) return base;
    return `${base} ${detalle}`;
  }

  function mostrarErrorCarga(mensaje) {
    const texto = mensaje || t("rt.error");
    if (errorCargaMensaje.textContent !== texto) errorCargaMensaje.textContent = texto;
    errorCarga.hidden = false;
    errorCarga.dataset.state = "error";
  }

  function ocultarErrorCarga() {
    errorCarga.hidden = true;
    errorCarga.dataset.state = "pending";
    errorCargaMensaje.textContent = "";
  }

  function marcarCarga(ocupada) {
    const valor = String(ocupada);
    lista.setAttribute("aria-busy", valor);
    ejecuciones.setAttribute("aria-busy", valor);
    holderResultados.setAttribute("aria-busy", valor);
    form.setAttribute("aria-busy", String(guardando || (ocupada && !datosCargados)));
    botonRefrescar.disabled = ocupada;
    botonRefrescar.setAttribute("aria-busy", valor);
  }

  function firmaSeguro(valor) {
    try { return JSON.stringify(valor) || ""; } catch { return ""; }
  }

  function marcarParametro(area, valido) {
    area.setAttribute("aria-invalid", valido ? "false" : "true");
    if (valido) area.removeAttribute("aria-describedby");
    else area.setAttribute("aria-describedby", `rt-param-error-${area.dataset.rtParamJson}`);
  }

  function renderResumen() {
    const nombres = seleccion.map((accion, i) => `${i + 1}. ${rutinaNombre(accion)}`);
    const horarios = rutinaDisparadoresParaGuardar(disparadores).map(rutinaEtiquetaDisparador);
    holderResumen.innerHTML = `
      <section>
        <h3>${t("rt.resumen.acciones")}</h3>
        ${nombres.length ? `<ul>${nombres.map(n => `<li>${esc(n)}</li>`).join("")}</ul>` : `<p class="hint">${t("rt.resumen.sin_acciones")}</p>`}
      </section>
      <section>
        <h3>${t("rt.resumen.disparadores")}</h3>
        ${horarios.length ? `<ul>${horarios.map(h => `<li>${esc(h)}</li>`).join("")}</ul>` : `<p class="hint">${t("rt.resumen.sin_disparadores")}</p>`}
      </section>`;
  }

  function renderDisparadores() {
    // Repintar todo el bloque (al cambiar la frecuencia, por ejemplo)
    // destruye el control que tenía el foco. Se recuerda su id y se
    // restaura cuando el nuevo marcado ya está en el DOM.
    const focoPrevio = holderDisparadores.contains(document.activeElement)
      ? document.activeElement?.id || null
      : null;
    if (!disparadores.length) {
      holderDisparadores.innerHTML = `<p class="hint">${t("rt.disparador.vacio")}</p>`;
      renderResumen();
      return;
    }
    const horas = rutinaHoras();
    holderDisparadores.innerHTML = disparadores.map((item, indice) => {
      const uid = item.uid;
      let extra = `<p class="hint">${t("rt.freq.diario")}</p>`;
      if (item.frecuencia === "semanal") {
        extra = `<fieldset class="rt-days"><legend class="hint">${t("rt.dia.semana")}</legend>
          ${RT_DIAS.map(dia => `
            <label class="rt-day"><input type="checkbox" data-rt-dia="${uid}" value="${dia.valor}" ${item.dias.includes(dia.valor) ? "checked" : ""} /><span>${t(dia.clave)}</span></label>
          `).join("")}
        </fieldset>`;
      } else if (item.frecuencia === "laborables") {
        extra = `<p class="hint">${t("rt.freq.laborables")}</p>`;
      } else if (item.frecuencia === "mensual") {
        extra = `<div class="org-field"><label for="rt-dia-mes-${uid}">${t("rt.dia.mes")}</label>
          <select id="rt-dia-mes-${uid}" data-rt-dia-mes="${uid}">
            ${Array.from({ length: 31 }, (_, i) => i + 1).map(d => `<option value="${d}" ${Number(item.diaMes) === d ? "selected" : ""}>${d}</option>`).join("")}
          </select></div>`;
      } else if (item.frecuencia === "fecha_unica") {
        extra = `<div class="org-field"><label for="rt-fecha-${uid}">${t("rt.fecha")}</label>
          <input type="date" id="rt-fecha-${uid}" data-rt-fecha="${uid}" value="${esc(item.fecha || "")}" /></div>`;
      } else if (item.frecuencia === "intervalo") {
        extra = `<div class="org-field"><label for="rt-minutos-${uid}">${t("rt.minutos")}</label>
          <select id="rt-minutos-${uid}" data-rt-minutos="${uid}">
            ${rutinaMinutos().map(m => `<option value="${m}" ${Number(item.minutos) === m ? "selected" : ""}>${m}</option>`).join("")}
          </select></div>`;
      } else if (item.frecuencia === "evento") {
        extra = `<div class="org-field"><label for="rt-evento-${uid}">${t("rt.freq.evento")}</label>
          <input id="rt-evento-${uid}" data-rt-evento="${uid}" maxlength="100" value="${esc(item.evento || "")}" /></div>`;
      }

      const usaHora = item.frecuencia !== "intervalo" && item.frecuencia !== "evento";
      return `
        <div class="rt-trigger" data-rt-trigger="${uid}">
          <div class="rt-trigger-head">
            <strong>${t("rt.disparador.num", { numero: indice + 1 })}</strong>
            <button type="button" class="btn btn-icon" data-rt-quitar="${uid}" aria-label="${esc(`${t("rt.disparador.quitar")}: ${t("rt.disparador.num", { numero: indice + 1 })}`)}">${icon("trash")}</button>
          </div>
          <div class="rt-trigger-grid">
            <div class="org-field">
              <label for="rt-freq-${uid}">${t("rt.freq.label")}</label>
              <select id="rt-freq-${uid}" data-rt-freq="${uid}">
                ${RT_FRECUENCIAS.map(f => `<option value="${f}" ${item.frecuencia === f ? "selected" : ""}>${t("rt.freq." + f)}</option>`).join("")}
              </select>
            </div>
            <div class="org-field">
              <label for="rt-hora-${uid}">${t("rt.hora.label")}</label>
              <select id="rt-hora-${uid}" data-rt-hora="${uid}" ${usaHora ? "" : "disabled"}>
                ${horas.map(h => `<option value="${h}" ${rutinaHora(item.hora) === h ? "selected" : ""}>${h}</option>`).join("")}
              </select>
            </div>
            <div class="org-field">${extra}</div>
          </div>
        </div>`;
    }).join("");

    if (focoPrevio) {
      const destino = document.getElementById(focoPrevio);
      if (destino) destino.focus({ preventScroll: true });
    }
    holderDisparadores.querySelectorAll("[data-rt-quitar]").forEach(btn => {
      btn.addEventListener("click", () => {
        disparadores = disparadores.filter(d => d.uid !== btn.dataset.rtQuitar);
        renderDisparadores();
      });
    });
    holderDisparadores.querySelectorAll("[data-rt-freq]").forEach(sel => {
      sel.addEventListener("change", () => {
        const disp = disparadores.find(d => d.uid === sel.dataset.rtFreq);
        if (!disp) return;
        // Cambiar de frecuencia no debe borrar lo que la persona ya eligió.
        const anterior = { ...disp };
        const nuevo = rutinaTriggerVacio(sel.value);
        Object.assign(disp, nuevo, {
          uid: disp.uid,
          hora: rutinaHora(anterior.hora),
          dias: nuevo.frecuencia === "semanal" && !(anterior.dias || []).length
            ? [1]
            : (anterior.dias || []).slice(),
          diaMes: Number(anterior.diaMes) || 1,
          minutos: Number(anterior.minutos) || 30,
          fecha: anterior.fecha || "",
          evento: anterior.evento || "",
        });
        if (disp.frecuencia === "fecha_unica" && !disp.fecha) {
          const hoy = new Date();
          disp.fecha = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}-${String(hoy.getDate()).padStart(2, "0")}`;
        }
        renderDisparadores();
      });
    });
    holderDisparadores.querySelectorAll("[data-rt-hora]").forEach(sel => {
      sel.addEventListener("change", () => {
        const disp = disparadores.find(d => d.uid === sel.dataset.rtHora);
        if (disp) disp.hora = rutinaHora(sel.value);
        renderResumen();
      });
    });
    holderDisparadores.querySelectorAll("[data-rt-dia]").forEach(input => {
      input.addEventListener("change", () => {
        const disp = disparadores.find(d => d.uid === input.dataset.rtDia);
        if (!disp) return;
        const valor = Number(input.value);
        disp.dias = input.checked
          ? [...new Set([...disp.dias, valor])].sort((a, b) => a - b)
          : disp.dias.filter(d => d !== valor);
        renderResumen();
      });
    });
    holderDisparadores.querySelectorAll("[data-rt-dia-mes]").forEach(sel => {
      sel.addEventListener("change", () => {
        const disp = disparadores.find(d => d.uid === sel.dataset.rtDiaMes);
        if (disp) disp.diaMes = Number(sel.value);
        renderResumen();
      });
    });
    holderDisparadores.querySelectorAll("[data-rt-fecha]").forEach(input => {
      input.addEventListener("change", () => {
        const disp = disparadores.find(d => d.uid === input.dataset.rtFecha);
        if (disp) disp.fecha = input.value;
        renderResumen();
      });
    });
    holderDisparadores.querySelectorAll("[data-rt-minutos]").forEach(sel => {
      sel.addEventListener("change", () => {
        const disp = disparadores.find(d => d.uid === sel.dataset.rtMinutos);
        if (disp) disp.minutos = Number(sel.value);
        renderResumen();
      });
    });
    holderDisparadores.querySelectorAll("[data-rt-evento]").forEach(input => {
      input.addEventListener("change", () => {
        const disp = disparadores.find(d => d.uid === input.dataset.rtEvento);
        if (disp) disp.evento = input.value;
        renderResumen();
      });
    });
    renderResumen();
  }

  function prepararFiltros() {
    if (filtrosListos) return;
    const elegidos = {
      plugin: filtroPlugin.value,
      categoria: filtroCategoria.value,
      tipo: filtroTipo.value,
    };
    const plugins = [...new Set(catalogo.map(a => a.plugin_id).filter(Boolean))]
      .map(id => ({ valor: id, etiqueta: catalogo.find(a => a.plugin_id === id)?.plugin_nombre || id }));
    const categorias = [...new Set(catalogo.map(a => a.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const tipos = [...new Set(catalogo.map(a => a.tipo).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    filtroPlugin.innerHTML = `<option value="todos">${t("rt.filtro.todos")}</option>` +
      plugins.map(p => `<option value="${esc(p.valor)}">${esc(p.etiqueta)}</option>`).join("");
    filtroCategoria.innerHTML = `<option value="todos">${t("rt.filtro.todos")}</option>` +
      categorias.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    filtroTipo.innerHTML = `<option value="todos">${t("rt.filtro.todos")}</option>` +
      tipos.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
    // Un refresco del catálogo no debe dejar al usuario con un filtro huérfano.
    for (const [select, valor] of [[filtroPlugin, elegidos.plugin], [filtroCategoria, elegidos.categoria], [filtroTipo, elegidos.tipo]]) {
      if ([...select.options].some(opcion => opcion.value === valor)) select.value = valor;
    }
    filtrosListos = true;
  }

  function accionesFiltradas() {
    const texto = buscador.value.trim().toLowerCase();
    return catalogo.filter((accion) => {
      if (filtroOrigen.value !== "todos" && accion.origen !== filtroOrigen.value) return false;
      if (filtroPlugin.value !== "todos" && accion.plugin_id !== filtroPlugin.value) return false;
      if (filtroCategoria.value !== "todos" && accion.categoria !== filtroCategoria.value) return false;
      if (filtroTipo.value !== "todos" && accion.tipo !== filtroTipo.value) return false;
      const disponible = accion.disponible !== false;
      if (filtroEstado.value === "disponible" && !disponible) return false;
      if (filtroEstado.value === "no_disponible" && disponible) return false;
      if (!texto) return true;
      const campos = [
        accion.accion, rutinaNombre(accion), rutinaDescripcion(accion), accion.categoria,
        accion.plugin_nombre, accion.tipo, accion.comando,
        ...(accion.keywords || []), ...(accion.parametros_sugeridos || []),
      ].join(" ").toLowerCase();
      return campos.includes(texto);
    });
  }

  function sincronizarJson(uid) {
    const seleccionada = seleccion.find(s => s.uid === uid);
    const area = holderSeleccion.querySelector(`[data-rt-param-json="${uid}"]`);
    if (!seleccionada || !area) return;
    // No pisar un JSON inválido que el usuario está escribiendo: perdería
    // su edición sin aviso. Queda marcado y el submit lo vuelve a validar.
    if (area.getAttribute("aria-invalid") === "true" && area.value.trim()) {
      marcarAviso(t("rt.parametros.json_sin_pisar"), "warn");
      return;
    }
    area.value = JSON.stringify(seleccionada.parametros || {}, null, 2);
    marcarParametro(area, true);
  }

  function renderResultados() {
    prepararFiltros();
    const filtradas = accionesFiltradas();
    if (!filtradas.length) {
      holderResultados.removeAttribute("role");
      holderResultados.innerHTML = `<p class="hint">${t("rt.resultados.vacio")}</p>`;
      return;
    }
    holderResultados.setAttribute("role", "list");
    holderResultados.innerHTML = filtradas.map((accion) => {
      const yaAnadida = seleccion.some(s => s.accion === accion.accion);
      const disponible = accion.disponible !== false;
      const descripcion = rutinaDescripcion(accion);
      return `
        <article class="rt-action-card ${disponible ? "" : "no-disponible"}" data-state="${disponible ? "success" : "warn"}" role="listitem">
          <div class="rt-action-copy">
            <strong>${esc(rutinaNombre(accion))}</strong>
            ${descripcion ? `<p>${esc(descripcion)}</p>` : ""}
            <div class="rt-badges">
              <span class="pill pill-neutral">${esc(accion.origen === "plugin" ? t("rt.origen.plugin") : t("rt.origen.nativa"))}</span>
              ${accion.categoria ? `<span class="pill pill-neutral">${esc(accion.categoria)}</span>` : ""}
              <span class="rt-state" data-state="${disponible ? "success" : "warn"}">${esc(t(disponible ? "rt.estado.disponible" : "rt.estado.no_disponible"))}</span>
            </div>
            ${disponible ? "" : `<p class="hint">${esc(t(rutinaMotivo(accion.motivo)))}</p>`}
          </div>
          <button type="button" class="btn btn-ghost" data-rt-add="${esc(accion.accion)}" ${!disponible || yaAnadida ? "disabled" : ""}>
            ${icon("plus")}${esc(yaAnadida ? t("rt.accion.anadida") : disponible ? t("rt.accion.anadir") : t("rt.accion.no_disponible"))}
          </button>
        </article>`;
    }).join("");

    holderResultados.querySelectorAll("[data-rt-add]").forEach(btn => {
      btn.addEventListener("click", () => {
        const item = catalogo.find(a => a.accion === btn.dataset.rtAdd);
        if (!item || item.disponible === false) return;
        const copia = rutinaNormalizarItem(item);
        copia.parametros = {};
        seleccion.push(copia);
        renderResultados();
        renderSeleccion();
      });
    });
  }

  function moverSeleccion(uid, delta) {
    const indice = seleccion.findIndex(s => s.uid === uid);
    const destino = indice + delta;
    if (indice < 0 || destino < 0 || destino >= seleccion.length) return;
    [seleccion[indice], seleccion[destino]] = [seleccion[destino], seleccion[indice]];
    renderSeleccion();
  }

  function renderSeleccion() {
    if (!seleccion.length) {
      holderSeleccion.removeAttribute("role");
      holderSeleccion.innerHTML = `<p class="hint">${t("rt.seleccion.vacio")}</p>`;
      renderResumen();
      return;
    }
    holderSeleccion.setAttribute("role", "list");
    holderSeleccion.innerHTML = seleccion.map((accion, indice) => {
      const disponible = accion.disponible !== false;
      const parametros = JSON.stringify(accion.parametros || {}, null, 2);
      return `
        <article class="rt-action-card ${disponible ? "" : "no-disponible"}" data-state="${disponible ? "success" : "warn"}" role="listitem">
          <div class="rt-action-copy">
            <strong>${indice + 1}. ${esc(rutinaNombre(accion))}</strong>
            ${rutinaDescripcion(accion) ? `<p>${esc(rutinaDescripcion(accion))}</p>` : ""}
            <div class="rt-badges">
              <span class="rt-state" data-state="${disponible ? "success" : "warn"}">${esc(t(disponible ? "rt.estado.disponible" : "rt.estado.no_disponible"))}</span>
              <span class="pill pill-neutral">${esc(accion.origen === "plugin" ? t("rt.origen.plugin") : t("rt.origen.nativa"))}</span>
            </div>
            ${disponible ? "" : `<p class="hint">${esc(t(rutinaMotivo(accion.motivo)))}</p>`}
            <details>
              <summary>${t("rt.parametros")}</summary>
              ${accion.parametros_sugeridos?.length ? `
                <div class="rt-param-grid">
                  ${accion.parametros_sugeridos.map(clave => `
                    <label>${esc(clave)}
                      <input data-rt-param="${accion.uid}" data-clave="${esc(clave)}" value="${esc(accion.parametros?.[clave] ?? "")}" />
                    </label>`).join("")}
                </div>` : `<p class="hint">${t("rt.parametros.sin_esquema")}</p>`}
              <label for="rt-param-${accion.uid}">${t("rt.parametros")}</label>
              <textarea id="rt-param-${accion.uid}" rows="3" data-rt-param-json="${accion.uid}" spellcheck="false" aria-invalid="false">${esc(parametros)}</textarea>
              <span class="rt-param-error" id="rt-param-error-${accion.uid}">${t("rt.parametros.error")}</span>
              <p class="hint">${t("rt.parametros.ayuda")}</p>
            </details>
          </div>
          <div class="rt-orden-btns">
            <button type="button" class="btn btn-icon" data-rt-subir="${accion.uid}" ${indice === 0 ? "disabled" : ""} aria-label="${esc(`${t("rt.seleccion.subir")}: ${rutinaNombre(accion)}`)}">${icon("chevronUp")}</button>
            <button type="button" class="btn btn-icon" data-rt-bajar="${accion.uid}" ${indice === seleccion.length - 1 ? "disabled" : ""} aria-label="${esc(`${t("rt.seleccion.bajar")}: ${rutinaNombre(accion)}`)}">${icon("chevronDown")}</button>
            <button type="button" class="btn btn-icon danger" data-rt-quitar-accion="${accion.uid}" aria-label="${esc(`${t("rt.seleccion.quitar")}: ${rutinaNombre(accion)}`)}">${icon("trash")}</button>
          </div>
        </article>`;
    }).join("");

    holderSeleccion.querySelectorAll("[data-rt-subir]").forEach(btn => {
      btn.addEventListener("click", () => moverSeleccion(btn.dataset.rtSubir, -1));
    });
    holderSeleccion.querySelectorAll("[data-rt-bajar]").forEach(btn => {
      btn.addEventListener("click", () => moverSeleccion(btn.dataset.rtBajar, 1));
    });
    holderSeleccion.querySelectorAll("[data-rt-quitar-accion]").forEach(btn => {
      btn.addEventListener("click", () => {
        seleccion = seleccion.filter(s => s.uid !== btn.dataset.rtQuitarAccion);
        renderSeleccion();
        renderResultados();
      });
    });
    holderSeleccion.querySelectorAll("[data-rt-param]").forEach(input => {
      input.addEventListener("input", () => {
        const item = seleccion.find(s => s.uid === input.dataset.rtParam);
        if (!item) return;
        item.parametros = { ...(item.parametros || {}), [input.dataset.clave]: input.value };
        sincronizarJson(item.uid);
        renderResumen();
      });
    });
    holderSeleccion.querySelectorAll("[data-rt-param-json]").forEach(area => {
      area.addEventListener("input", () => {
        const item = seleccion.find(s => s.uid === area.dataset.rtParamJson);
        if (!item) return;
        try {
          const obj = JSON.parse(area.value);
          const valido = obj && typeof obj === "object" && !Array.isArray(obj);
          marcarParametro(area, valido);
          if (valido) {
            item.parametros = obj;
            marcarAviso("");
          }
        } catch {
          marcarParametro(area, false);
        }
      });
    });
    renderResumen();
  }

  function limpiarForm(pintarCatalogo = true) {
    campoId.value = "";
    campoNombre.value = "";
    campoDescripcion.value = "";
    campoActiva.checked = true;
    disparadores = [rutinaTriggerVacio()];
    seleccion = [];
    marcarAviso("");
    renderDisparadores();
    renderSeleccion();
    if (pintarCatalogo) renderResultados();
  }

  function pintarLista(filas) {
    rutinasGuardadas = filas || [];
    if (!rutinasGuardadas.length) {
      lista.removeAttribute("role");
      lista.innerHTML = `<p class="hint">${t("rt.vacio")}</p>`;
      return;
    }
    lista.setAttribute("role", "list");
    lista.innerHTML = rutinasGuardadas.map((r) => {
      const horarios = (r.disparadores || []).map(rutinaEtiquetaDisparador);
      const acciones = (r.acciones?.length ? r.acciones : [{ accion: r.accion }])
        .map(a => rutinaNombre(a) || a.accion);
      const activa = r.activa !== false;
      const estadoTexto = rutinaEstadoTexto(activa);
      return `
        <article class="org-item" data-state="${activa ? "success" : "warn"}" role="listitem">
          <div class="org-item-main">
            <strong>${esc(r.nombre)}</strong>
            <span class="rt-state" data-state="${activa ? "success" : "warn"}">${esc(estadoTexto)}</span>
            <span class="hint">${esc(acciones.join(" · "))}</span>
            <span class="hint">${esc(horarios.join(" · ") || t("rt.manual"))}</span>
          </div>
          <div class="org-item-actions">
            <button type="button" class="btn btn-icon" data-rt-estado="${r.id}" aria-label="${esc(`${activa ? t("rt.desactivar") : t("rt.activar")}: ${r.nombre}`)}">${icon(activa ? "pause" : "play")}</button>
            <button type="button" class="btn btn-icon" data-rt-ejecutar="${r.id}" aria-label="${esc(`${t("rt.ejecutar")}: ${r.nombre}`)}">${icon("play")}</button>
            <button type="button" class="btn btn-icon" data-rt-editar="${r.id}" aria-label="${esc(`${t("rt.editar")}: ${r.nombre}`)}">${icon("pencil")}</button>
            <button type="button" class="btn btn-icon danger" data-rt-borrar="${r.id}" aria-label="${esc(`${t("ui.eliminar")}: ${r.nombre}`)}">${icon("trash")}</button>
          </div>
        </article>`;
    }).join("");

    lista.querySelectorAll("[data-rt-estado]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const r = rutinasGuardadas.find(x => String(x.id) === btn.dataset.rtEstado);
        if (!r || btn.disabled) return;
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        try {
          await api("/rutinas/" + r.id, { method: "PUT", body: JSON.stringify({ activa: !(r.activa !== false) }) });
          toast(t("rt.actualizada"));
          await cargar();
        } catch (e) { toast(tError(e.message), true); }
        finally {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
        }
      });
    });
    lista.querySelectorAll("[data-rt-ejecutar]").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        try {
          const r = await api("/rutinas/" + btn.dataset.rtEjecutar + "/ejecutar", { method: "POST", body: "{}" });
          toast(r.stats?.ejecutadas ? t("rt.ejecutada") : t("rt.en_cola"));
          await cargar();
        } catch (e) { toast(tError(e.message), true); }
        finally {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
        }
      });
    });
    lista.querySelectorAll("[data-rt-editar]").forEach(btn => {
      btn.addEventListener("click", () => {
        const r = rutinasGuardadas.find(x => String(x.id) === btn.dataset.rtEditar);
        if (!r) return;
        campoId.value = r.id;
        campoNombre.value = r.nombre || "";
        campoDescripcion.value = r.descripcion || "";
        campoActiva.checked = r.activa !== false;
        disparadores = rutinaDisparadoresUI(r.disparadores);
        if (!disparadores.length) disparadores = [rutinaTriggerVacio()];
        seleccion = (r.acciones?.length ? r.acciones : [{
          accion: r.accion,
          parametros: r.parametros || {},
          disponible: true,
          motivo: null,
        }]).map(rutinaNormalizarItem);
        renderDisparadores();
        renderSeleccion();
        renderResultados();
        campoNombre.focus();
      });
    });
    lista.querySelectorAll("[data-rt-borrar]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const ok = await confirmarAccion({
          titulo: t("confirm.titulo_peligro"),
          mensaje: t("rt.confirmar_borrar"),
          detalle: t("confirm.irreversible"),
          confirmar: t("ui.eliminar"),
          peligro: true,
          icono: "trash",
        });
        if (!ok) return;
        btn.disabled = true;
        btn.setAttribute("aria-busy", "true");
        try {
          await api("/rutinas/" + btn.dataset.rtBorrar, { method: "DELETE" });
          toast(t("rt.borrada"));
          await cargar();
        } catch (e) { toast(tError(e.message), true); }
        finally {
          btn.disabled = false;
          btn.removeAttribute("aria-busy");
        }
      });
    });
  }

  let ejecucionesTodas = false;
  let ultimasEjecuciones = [];

  function pintarEjecuciones(filas) {
    ultimasEjecuciones = Array.isArray(filas) ? filas : [];
    if (!filas?.length) {
      ejecuciones.removeAttribute("role");
      ejecuciones.innerHTML = `<p class="hint">${t("rt.sin_ejecuciones")}</p>`;
      return;
    }
    ejecuciones.setAttribute("role", "list");
    ejecuciones.innerHTML = filas.slice(0, ejecucionesTodas ? filas.length : 20).map((e) => {
      const estado = rutinaEstadoSemantico(e.estado);
      const estadoTexto = rutinaEstadoEjecucionTexto(e.estado);
      const fecha = new Date(e.ocurrencia_epoch_ms).toLocaleString(currentLang === "en" ? "en-US" : "es-ES");
      return `
      <article class="org-item" data-state="${estado}" role="listitem">
        <div class="org-item-main">
          <strong>${esc(e.rutina_nombre || ("#" + e.rutina_id))}</strong>
          <span class="hint">${esc(fecha)}</span>
          ${e.resultado || e.error ? `<span class="hint">${esc(String(e.resultado || e.error).slice(0, 180))}</span>` : ""}
        </div>
        <span class="rt-state" data-state="${estado}">${esc(estadoTexto)}</span>
      </article>`;
    }).join("") + (filas.length > 20
      ? `<div class="prod-load-more"><button type="button" class="btn btn-outline btn-xs" data-rt-ver-ejecuciones="1" aria-expanded="${ejecucionesTodas}">${icon(ejecucionesTodas ? "chevronUp" : "chevronDown")}${t(ejecucionesTodas ? "rt.ejecuciones.ver_menos" : "rt.ejecuciones.ver_todas", { n: filas.length })}</button></div>`
      : "");
  }

  async function cargarCatalogo() {
    try {
      const respuesta = await api("/rutinas/catalogo");
      if (Array.isArray(respuesta?.acciones)) return respuesta.acciones;
    } catch { /* fallback al catálogo legacy */ }
    const legacy = await api("/acciones");
    return (legacy?.acciones || legacy || []).map(a => ({
      ...a,
      accion: a.nombre_accion,
      origen: a.comando?.startsWith("plugin:") ? "plugin" : "nativa",
      plugin_id: a.plugin_id || null,
      disponible: a.activa !== false,
      motivo: a.activa === false ? "accion_inactiva" : null,
      parametros_sugeridos: [],
    }));
  }

  const cargar = () => {
    if (cargaEnCurso) return cargaEnCurso;
    marcarCarga(true);
    if (!datosCargados) estado.textContent = t("ui.cargando");

    cargaEnCurso = (async () => {
      // Cada bloque es independiente: si el historial falla, la lista,
      // el estado del programador y el catálogo siguen siendo válidos.
      const [resRutinas, resEstado, resCatalogo, resHistorial] = await Promise.allSettled([
        api("/rutinas"),
        api("/rutinas/estado"),
        cargarCatalogo(),
        api("/rutinas/ejecuciones"),
      ]);
      if (typeof seccionActual !== "undefined" && seccionActual !== "rutinas") return;

      const fallos = [];

      if (resEstado.status === "fulfilled") {
        const estadoSistema = resEstado.value || {};
        const nuevaFirmaEstado = firmaSeguro(estadoSistema);
        if (nuevaFirmaEstado !== firmaEstado || !datosCargados) {
          const schedulerActivo = Boolean(estadoSistema.activas);
          const estadoScheduler = schedulerActivo ? "success" : "warn";
          estado.dataset.state = estadoScheduler;
          estado.innerHTML = `
            <span class="rt-state" data-state="${estadoScheduler}">${esc(schedulerActivo ? t("rt.activas") : t("rt.inactivas"))}</span>
            <span class="hint">${esc(estadoSistema.intervalo_ms)} ms</span>`;
          firmaEstado = nuevaFirmaEstado;
        }
      } else {
        estado.dataset.state = "error";
        estado.textContent = t("rt.estado.error");
        fallos.push(mensajeFallo("rt.estado.error", resEstado.reason));
      }

      if (resCatalogo.status === "fulfilled") {
        const nuevoCatalogo = resCatalogo.value.map(rutinaNormalizarItem);
        const nuevaFirmaCatalogo = firmaSeguro(nuevoCatalogo);
        if (nuevaFirmaCatalogo !== firmaCatalogo) {
          catalogo = nuevoCatalogo;
          firmaCatalogo = nuevaFirmaCatalogo;
          filtrosListos = false;
          prepararFiltros();
          renderResultados();
        }
      } else {
        if (!catalogo.length) {
          holderResultados.removeAttribute("role");
          holderResultados.innerHTML = emptyState(t("rt.estado.no_disponible"));
        }
        fallos.push(mensajeFallo("rt.catalogo.error", resCatalogo.reason));
      }

      if (resRutinas.status === "fulfilled") {
        const rutinas = resRutinas.value.rutinas || [];
        const nuevaFirmaRutinas = firmaSeguro(rutinas);
        if (nuevaFirmaRutinas !== firmaRutinas || !datosCargados) {
          pintarLista(rutinas);
          firmaRutinas = nuevaFirmaRutinas;
        }
      } else {
        if (!datosCargados) {
          lista.removeAttribute("role");
          lista.innerHTML = emptyState(t("rt.estado.no_disponible"));
        }
        fallos.push(mensajeFallo("rt.error.lista", resRutinas.reason));
      }

      if (resHistorial.status === "fulfilled") {
        const historialEjecuciones = resHistorial.value.ejecuciones || [];
        const nuevaFirmaEjecuciones = firmaSeguro(historialEjecuciones);
        if (nuevaFirmaEjecuciones !== firmaEjecuciones || !datosCargados) {
          pintarEjecuciones(historialEjecuciones);
          firmaEjecuciones = nuevaFirmaEjecuciones;
        }
      } else {
        if (!datosCargados) {
          ejecuciones.removeAttribute("role");
          ejecuciones.innerHTML = emptyState(t("rt.estado.no_disponible"));
        }
        fallos.push(mensajeFallo("rt.error.historial", resHistorial.reason));
      }

      datosCargados = datosCargados
        || resRutinas.status === "fulfilled"
        || resCatalogo.status === "fulfilled";

      if (fallos.length) mostrarErrorCarga(fallos[0]);
      else ocultarErrorCarga();
    })().finally(() => {
      marcarCarga(false);
      cargaEnCurso = null;
    });

    return cargaEnCurso;
  };

  [buscador, filtroOrigen, filtroPlugin, filtroCategoria, filtroEstado, filtroTipo].forEach(control => {
    control.addEventListener(control === buscador ? "input" : "change", renderResultados);
  });
  document.getElementById("rt-anadir-disparador").addEventListener("click", () => {
    if (disparadores.length >= 10) {
      marcarAviso(t("rt.validacion.disparadores"), "error");
      return;
    }
    disparadores.push(rutinaTriggerVacio());
    renderDisparadores();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (guardando) return;
    // La validación nativa pinta el globo sobre el campo (por ejemplo el
    // nombre obligatorio) en vez de fallar en silencio.
    if (typeof form.reportValidity === "function" && !form.reportValidity()) return;
    marcarAviso("");
    if (!seleccion.length) {
      marcarAviso(t("rt.validacion.acciones"), "error");
      return;
    }
    const areas = [...holderSeleccion.querySelectorAll("[data-rt-param-json]")];
    areas.forEach(area => marcarParametro(area, true));
    for (const area of areas) {
      try {
        const obj = JSON.parse(area.value);
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("objeto");
        const item = seleccion.find(s => s.uid === area.dataset.rtParamJson);
        if (item) item.parametros = obj;
      } catch {
        marcarParametro(area, false);
        area.focus();
        marcarAviso(t("rt.parametros.error"), "error");
        return;
      }
    }
    const disparadoresGuardar = rutinaDisparadoresParaGuardar(disparadores);
    if (disparadoresGuardar.length > 10) {
      marcarAviso(t("rt.validacion.disparadores"), "error");
      return;
    }
    const primera = seleccion.find(s => s.disponible !== false) || seleccion[0];
    const cuerpo = {
      nombre: campoNombre.value.trim(),
      descripcion: campoDescripcion.value.trim(),
      accion: primera.accion,
      parametros: primera.parametros || {},
      acciones: seleccion.map((accion, indice) => ({
        accion: accion.accion,
        parametros: accion.parametros || {},
        orden: indice,
        activa: accion.activa !== false,
        plugin_id: accion.plugin_id || undefined,
        comando: accion.comando || undefined,
      })),
      disparadores: disparadoresGuardar,
      activa: campoActiva.checked,
      origen: "panel",
    };

    guardando = true;
    form.setAttribute("aria-busy", "true");
    botonGuardar.disabled = true;
    botonGuardar.setAttribute("aria-busy", "true");
    botonCancelar.disabled = true;
    marcarAviso(t("ui.cargando"), "pending");

    try {
      if (campoId.value) await api("/rutinas/" + campoId.value, { method: "PUT", body: JSON.stringify(cuerpo) });
      else await api("/rutinas", { method: "POST", body: JSON.stringify(cuerpo) });
      limpiarForm();
      marcarAviso(t("rt.guardada"), "success");
      toast(t("rt.guardada"));
      const cargaPrevia = cargaEnCurso;
      await cargar();
      if (cargaPrevia) await cargar();
    } catch (error) {
      marcarAviso(tError(error.message), "error");
      toast(tError(error.message), true);
    } finally {
      guardando = false;
      botonGuardar.disabled = false;
      botonGuardar.removeAttribute("aria-busy");
      botonCancelar.disabled = false;
      form.setAttribute("aria-busy", String(Boolean(cargaEnCurso)));
    }
  });

  botonCancelar.addEventListener("click", () => limpiarForm());
  botonRefrescar.addEventListener("click", () => cargar());
  botonReintentar.addEventListener("click", () => cargar());
  ejecuciones.addEventListener("click", (evento) => {
    const boton = evento.target.closest("[data-rt-ver-ejecuciones]");
    if (!boton) return;
    ejecucionesTodas = !ejecucionesTodas;
    pintarEjecuciones(ultimasEjecuciones);
  });
  // El refresco automático mantiene la lista al día, pero debe poder
  // pausarse mientras se revisa una ejecución concreta.
  let autoPausado = false;
  const botonAuto = document.getElementById("rt-auto-pausa");
  botonAuto?.addEventListener("click", () => {
    autoPausado = !autoPausado;
    botonAuto.setAttribute("aria-pressed", String(autoPausado));
    botonAuto.innerHTML = `${icon(autoPausado ? "play" : "pause")}${t(autoPausado ? "rt.auto_reanudar" : "rt.auto_pausar")}`;
    if (!autoPausado) cargar();
  });
  form.addEventListener("input", () => {
    if (aviso.dataset.state === "success") marcarAviso("");
  });
  intervaloRutinasPanel = setInterval(() => {
    if (autoPausado) return;
    if (typeof seccionActual !== "undefined" && seccionActual === "rutinas") cargar();
  }, 15000);

  limpiarForm(false);
  await cargar();
}

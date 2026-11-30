// ==================================================================
// TAREAS — espacios aislados y trabajo por tareas
// ------------------------------------------------------------------
// La vista general muestra espacios; cada espacio conserva sus tareas,
// checklist, anotaciones y documentos. La interfaz usa una sola capa
// de eventos delegadas al panel estable: los formularios siguen
// funcionando después de refrescar o cambiar de pestaña.
// ==================================================================

var tarEstado = {
  vista: "espacios",
  origenBusqueda: "espacios",
  espacioId: null,
  espacio: null,
  espacios: [],
  tareas: [],
  resumen: null,
  tarea: null,
  filtros: {
    q: "",
    estado: "",
    prioridad: "",
    fecha: "",
    espacio_id: "",
    desde: "",
    hasta: "",
    archivadas: false,
  },
  cargando: false,
  solicitud: 0,
  buscador: null,
};

var tarFiltrosPosicionVinculada = false;

var TAR_ESTADOS = ["pendiente", "en_progreso", "completada", "cancelada"];
var TAR_PRIORIDADES = ["baja", "normal", "alta", "urgente"];
var TAR_FECHAS = ["", "hoy", "7dias", "mes", "vencidas", "sin_fecha", "rango"];
var TAR_ICONOS = ["listChecks", "folder", "briefcase", "star", "heart", "home", "book", "target", "calendarDays"];
var TAR_COLORES = ["#9fa0fd", "#7ec8e3", "#8bd3a6", "#f2c37f", "#ee8c9e", "#b7a0f5", "#78c2c4"];

function tarTextoEstado(valor) {
  return t("tar.estado." + (TAR_ESTADOS.includes(valor) ? valor : "pendiente"));
}

function tarTextoPrioridad(valor) {
  return t("tar.prioridad." + (TAR_PRIORIDADES.includes(valor) ? valor : "normal"));
}

function tarTextoFechaFiltro(valor) {
  return t("tar.fecha." + (valor || "todas"));
}

function tarIconoSeguro(valor) {
  const nombre = String(valor || "");
  return TAR_ICONOS.includes(nombre) && typeof ICONS !== "undefined" && ICONS[nombre]
    ? nombre
    : "listChecks";
}

function tarColorSeguro(valor) {
  const color = String(valor || "");
  return /^#[0-9a-f]{6}$/i.test(color) ? color : TAR_COLORES[0];
}

function tarFechaInput(epoch) {
  if (!epoch) return "";
  const fecha = new Date(Number(epoch));
  if (Number.isNaN(fecha.getTime())) return "";
  const dos = (n) => String(n).padStart(2, "0");
  return fecha.getFullYear() + "-" + dos(fecha.getMonth() + 1) + "-" + dos(fecha.getDate()) +
    "T" + dos(fecha.getHours()) + ":" + dos(fecha.getMinutes());
}

/* Los campos date/datetime-local no llevan zona horaria. Interpretarlos como
   UTC excluye el último día del rango y puede moverlo al día anterior. */
function tarFechaLocal(valor, finDia = false) {
  if (!valor) return null;
  const texto = String(valor);
  const coincidencia = texto.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (coincidencia) {
    const anio = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]) - 1;
    const dia = Number(coincidencia[3]);
    const hora = finDia ? 23 : Number(coincidencia[4] || 0);
    const minuto = finDia ? 59 : Number(coincidencia[5] || 0);
    const segundo = finDia ? 59 : Number(coincidencia[6] || 0);
    const milisegundo = finDia ? 999 : 0;
    return new Date(anio, mes, dia, hora, minuto, segundo, milisegundo).getTime();
  }
  const fecha = new Date(texto);
  return Number.isNaN(fecha.getTime()) ? null : fecha.getTime();
}

function tarEpochInput(valor) {
  return tarFechaLocal(valor, false);
}

function tarEpochFinDia(valor) {
  return tarFechaLocal(valor, true);
}

function tarFechaLegible(epoch) {
  if (!epoch) return t("tar.tarea.sin_fecha");
  try {
    return new Intl.DateTimeFormat(currentLang || "es", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(Number(epoch)));
  } catch {
    return String(epoch);
  }
}

function tarTamano(bytes) {
  const n = Number(bytes || 0);
  if (!n) return "0 B";
  const unidades = ["B", "KB", "MB", "GB"];
  let valor = n;
  let indice = 0;
  while (valor >= 1024 && indice < unidades.length - 1) {
    valor /= 1024;
    indice += 1;
  }
  return (indice ? valor.toFixed(valor < 10 ? 1 : 0) : valor) + " " + unidades[indice];
}

function tarFiltrosVacios() {
  return {
    q: "",
    estado: "",
    prioridad: "",
    fecha: "",
    espacio_id: "",
    desde: "",
    hasta: "",
    archivadas: false,
  };
}

function tarTieneFiltros() {
  const f = tarEstado.filtros;
  return !!(f.q.trim() || f.estado || f.prioridad || f.fecha || f.espacio_id ||
    f.desde || f.hasta || f.archivadas);
}

function tarContadorFiltros() {
  const f = tarEstado.filtros;
  return [f.q.trim(), f.estado, f.prioridad, f.fecha, f.espacio_id, f.archivadas]
    .filter(Boolean).length;
}

function tarParametrosFiltros() {
  const f = tarEstado.filtros;
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.estado) p.set("estado", f.estado);
  if (f.prioridad) p.set("prioridad", f.prioridad);
  if (f.fecha) p.set("fecha", f.fecha);
  if (f.espacio_id) p.set("espacio_id", f.espacio_id);
  if (f.desde) p.set("desde", String(tarEpochInput(f.desde) || ""));
  if (f.hasta) p.set("hasta", String(tarEpochFinDia(f.hasta) || ""));
  if (f.archivadas) p.set("incluir_archivadas", "1");
  return p;
}

function tarPanelHtml() {
  const filtros = tarEstado.filtros;
  const opcionesEspacio = tarEstado.espacios.map((e) =>
    `<option value="${e.id}" ${String(filtros.espacio_id) === String(e.id) ? "selected" : ""}>${esc(e.nombre)}</option>`
  ).join("");

  return `
    <section class="prod-panel tar-panel" aria-labelledby="tar-panel-title">
      <header class="tar-head">
        <div class="tar-head-main">
          <div class="tar-heading-line">
            <button type="button" class="btn btn-ghost btn-xs tar-back" id="tar-volver"
              data-tar-accion="volver" hidden>
              ${icon("chevronLeft")}${esc(t("tar.volver"))}
            </button>
            <div class="tar-heading-copy">
              <h2 id="tar-panel-title" tabindex="-1">${esc(t("tar.espacios"))}</h2>
              <p id="tar-cuenta" class="tar-count" aria-live="polite"></p>
            </div>
          </div>
          <div class="tar-summary" id="tar-estado" role="list"
            aria-label="${esc(t("tar.resumen.label"))}"></div>
        </div>

        <div class="tar-toolbar">
          <form class="tar-search" id="tar-form-busqueda" role="search"
            aria-label="${esc(t("tar.buscar_tareas"))}">
            <label class="sr-only" for="tar-buscar">${esc(t("tar.buscar_tareas"))}</label>
            ${icon("search")}
            <input id="tar-buscar" type="search" value="${esc(filtros.q)}"
              placeholder="${esc(t("tar.buscar_ph"))}" autocomplete="off"
              enterkeyhint="search" spellcheck="false">
          </form>
          <button type="button" class="btn btn-outline btn-sm tar-filter-trigger" id="tar-filtros-boton"
            data-tar-accion="filtros-abrir" aria-controls="tar-filtros-panel" aria-expanded="false"
            aria-haspopup="dialog">
            ${icon("filter")}<span>${esc(t("tar.filtros_abrir"))}</span>
            <span class="tar-filter-count" id="tar-filtros-cuenta" hidden></span>
          </button>
          <button type="button" class="btn btn-ghost btn-sm" id="tar-limpiar-filtros"
            data-tar-accion="limpiar-filtros" hidden>
            ${icon("close")}${esc(t("tar.limpiar"))}
          </button>
        </div>

        <div class="tar-active-filters" id="tar-filtros-activos"
          aria-label="${esc(t("tar.filtros_activos_desc"))}" aria-live="polite"></div>
      </header>

      <dialog id="tar-filtros-panel" class="tar-filter-panel" popover="auto" tabindex="-1"
        aria-labelledby="tar-filtros-titulo">
        <header class="tar-filter-panel-head">
          <div>
            <h3 id="tar-filtros-titulo">${esc(t("tar.filtros_titulo"))}</h3>
            <p>${esc(t("tar.filtros_titulo_desc"))}</p>
          </div>
          <button type="button" class="btn-icon" data-tar-accion="filtros-cerrar"
            aria-label="${esc(t("tar.cerrar"))}">${icon("close")}</button>
        </header>
        <div class="tar-filter-panel-body">
          <div class="tar-filter-group" data-tar-filter-group="espacios">
            <p class="tar-filter-group-title">${esc(t("tar.filtros_espacios"))}</p>
            <label class="tar-archived-toggle" for="tar-archivadas">
              <input id="tar-archivadas" type="checkbox" ${filtros.archivadas ? "checked" : ""}>
              <span>${esc(t("tar.mostrar_archivadas"))}</span>
            </label>
          </div>
          <div class="tar-filter-group" data-tar-filter-group="tareas">
            <p class="tar-filter-group-title">${esc(t("tar.filtros_tareas"))}</p>
            <div class="tar-filter-fields">
              <label class="tar-filter-field">
                <span>${esc(t("tar.tarea.estado"))}</span>
                <select id="tar-estado-filtro">
                  <option value="">${esc(t("tar.estado.todos"))}</option>
                  ${TAR_ESTADOS.map((x) => `<option value="${x}" ${filtros.estado === x ? "selected" : ""}>${esc(tarTextoEstado(x))}</option>`).join("")}
                </select>
              </label>
              <label class="tar-filter-field">
                <span>${esc(t("tar.tarea.prioridad"))}</span>
                <select id="tar-prioridad-filtro">
                  <option value="">${esc(t("tar.prioridad.todas"))}</option>
                  ${TAR_PRIORIDADES.map((x) => `<option value="${x}" ${filtros.prioridad === x ? "selected" : ""}>${esc(tarTextoPrioridad(x))}</option>`).join("")}
                </select>
              </label>
              <label class="tar-filter-field">
                <span>${esc(t("tar.filtros_fecha"))}</span>
                <select id="tar-fecha-filtro">
                  ${TAR_FECHAS.map((x) => `<option value="${x}" ${filtros.fecha === x ? "selected" : ""}>${esc(tarTextoFechaFiltro(x))}</option>`).join("")}
                </select>
              </label>
              <label class="tar-filter-field">
                <span>${esc(t("tar.tarea.espacio"))}</span>
                <select id="tar-espacio-filtro">
                  <option value="">${esc(t("tar.espacio.todos"))}</option>
                  ${opcionesEspacio}
                </select>
              </label>
            </div>
            <div class="tar-rango" id="tar-rango" ${filtros.fecha === "rango" ? "" : "hidden"}>
              <label class="tar-filter-field">
                <span>${esc(t("tar.fecha.desde"))}</span>
                <input id="tar-desde" type="date" value="${esc(filtros.desde)}">
              </label>
              <label class="tar-filter-field">
                <span>${esc(t("tar.fecha.hasta"))}</span>
                <input id="tar-hasta" type="date" value="${esc(filtros.hasta)}">
              </label>
            </div>
          </div>
        </div>
        <footer class="tar-filter-panel-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-tar-accion="limpiar-filtros">
            ${icon("filter")}${esc(t("tar.limpiar"))}
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-tar-accion="filtros-aplicar">
            ${esc(t("tar.filtros_aplicar"))}
          </button>
        </footer>
      </dialog>

      <div class="tar-context" id="tar-contexto" hidden></div>
      <div id="tar-lista" class="tar-lista" aria-busy="true">${cargandoSkeleton()}${skeletonLista(4)}</div>
    </section>

    <div id="tar-menu" class="prod-context-menu" popover="auto" hidden></div>

    <dialog id="tar-dialog-espacio" class="ui-dialog prod-dialog" aria-labelledby="tar-dialog-espacio-titulo">
      <div class="ui-dialog-card">
        <form id="tar-form-espacio" class="prod-dialog-form" novalidate>
          <header class="ui-dialog-head">
            <div class="ui-dialog-copy">
              <h2 class="ui-dialog-title" id="tar-dialog-espacio-titulo">${esc(t("tar.espacio.nuevo"))}</h2>
              <p class="ui-dialog-description">${esc(t("tar.espacio.independiente"))}</p>
            </div>
            <button type="button" class="btn-icon" data-tar-cerrar="tar-dialog-espacio"
              aria-label="${esc(t("tar.cerrar"))}">${icon("close")}</button>
          </header>
          <div class="ui-dialog-body">
            <div class="prod-form-grid">
              <div class="prod-field prod-field-wide">
                <label for="tar-espacio-nombre">${esc(t("tar.espacio.nombre"))} <span class="req" aria-hidden="true">*</span></label>
                <input id="tar-espacio-nombre" name="nombre" type="text" maxlength="120" required
                  aria-invalid="false" data-error="tar-espacio-nombre-error" autocomplete="off">
                <p class="prod-field-error" id="tar-espacio-nombre-error" hidden></p>
              </div>
              <div class="prod-field prod-field-wide">
                <label for="tar-espacio-descripcion">${esc(t("tar.espacio.descripcion"))}</label>
                <textarea id="tar-espacio-descripcion" name="descripcion" rows="3" maxlength="1000"></textarea>
              </div>
              <fieldset class="tar-choice-fieldset prod-field-wide">
                <legend>${esc(t("tar.espacio.icono"))}</legend>
                <input type="hidden" name="icono" id="tar-espacio-icono" value="listChecks">
                <div class="tar-icon-grid">
                  ${TAR_ICONOS.map((x, indice) => `
                    <label class="tar-icon-option" for="tar-icono-${indice}">
                      <input type="radio" id="tar-icono-${indice}" name="icono-opcion" value="${x}"
                        ${x === "listChecks" ? "checked" : ""}>
                      <span class="tar-icon-option-mark">${icon(x)}</span>
                      <span>${esc(t("tar.icono." + x))}</span>
                    </label>`).join("")}
                </div>
              </fieldset>
              <fieldset class="tar-choice-fieldset prod-field-wide">
                <legend>${esc(t("tar.espacio.color"))}</legend>
                <input type="hidden" name="color" id="tar-espacio-color" value="${TAR_COLORES[0]}">
                <div class="tar-color-grid">
                  ${TAR_COLORES.map((x, indice) => `
                    <label class="tar-color-option" for="tar-color-${indice}">
                      <input type="radio" id="tar-color-${indice}" name="color-opcion" value="${x}"
                        ${indice === 0 ? "checked" : ""}>
                      <span class="tar-color-option-mark" style="--swatch:${x}" aria-hidden="true"></span>
                      <span>${esc(t("tar.color." + indice))}</span>
                    </label>`).join("")}
                </div>
              </fieldset>
              <div class="prod-field">
                <label for="tar-espacio-inicio">${esc(t("tar.espacio.inicio"))}</label>
                <input id="tar-espacio-inicio" name="fecha_inicio" type="datetime-local">
              </div>
              <div class="prod-field">
                <label for="tar-espacio-limite">${esc(t("tar.espacio.limite"))}</label>
                <input id="tar-espacio-limite" name="fecha_limite" type="datetime-local">
              </div>
            </div>
            <p class="prod-dialog-error" id="tar-espacio-error" role="alert" hidden></p>
          </div>
          <footer class="ui-dialog-actions">
            <div class="ui-dialog-actions-group">
              <button type="button" class="btn btn-ghost" data-tar-cerrar="tar-dialog-espacio">${esc(t("confirm.cancelar"))}</button>
              <button type="submit" class="btn btn-primary" id="tar-espacio-guardar">${icon("plus")}${esc(t("tar.espacio.guardar"))}</button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>

    <dialog id="tar-dialog-tarea" class="ui-dialog prod-dialog" aria-labelledby="tar-dialog-tarea-titulo">
      <div class="ui-dialog-card">
        <form id="tar-form-tarea" class="prod-dialog-form" novalidate>
          <header class="ui-dialog-head">
            <div class="ui-dialog-copy">
              <h2 class="ui-dialog-title" id="tar-dialog-tarea-titulo">${esc(t("tar.tarea.nueva"))}</h2>
              <p class="ui-dialog-description" id="tar-dialog-tarea-descripcion">${esc(t("tar.tarea.detalle_desc"))}</p>
            </div>
            <button type="button" class="btn-icon" data-tar-cerrar="tar-dialog-tarea"
              aria-label="${esc(t("tar.cerrar"))}">${icon("close")}</button>
          </header>
          <div class="ui-dialog-body">
            <div class="prod-form-grid">
              <div class="prod-field prod-field-wide">
                <label for="tar-tarea-titulo">${esc(t("tar.tarea.titulo"))} <span class="req" aria-hidden="true">*</span></label>
                <input id="tar-tarea-titulo" name="titulo" type="text" maxlength="200" required
                  aria-invalid="false" data-error="tar-tarea-titulo-error" autocomplete="off">
                <p class="prod-field-error" id="tar-tarea-titulo-error" hidden></p>
              </div>
              <div class="prod-field prod-field-wide">
                <label for="tar-tarea-descripcion">${esc(t("tar.tarea.descripcion"))}</label>
                <textarea id="tar-tarea-descripcion" name="descripcion" rows="3" maxlength="20000"></textarea>
              </div>
              <div class="prod-field">
                <label for="tar-tarea-espacio">${esc(t("tar.tarea.espacio"))} <span class="req" aria-hidden="true">*</span></label>
                <select id="tar-tarea-espacio" name="espacio_id" required aria-invalid="false"
                  data-error="tar-tarea-espacio-error"></select>
                <p class="prod-field-error" id="tar-tarea-espacio-error" hidden></p>
              </div>
              <div class="prod-field">
                <label for="tar-tarea-estado">${esc(t("tar.tarea.estado"))}</label>
                <select id="tar-tarea-estado" name="estado">${TAR_ESTADOS.map((x) =>
                  `<option value="${x}">${esc(tarTextoEstado(x))}</option>`).join("")}</select>
              </div>
              <div class="prod-field">
                <label for="tar-tarea-prioridad">${esc(t("tar.tarea.prioridad"))}</label>
                <select id="tar-tarea-prioridad" name="prioridad">${TAR_PRIORIDADES.map((x) =>
                  `<option value="${x}" ${x === "normal" ? "selected" : ""}>${esc(tarTextoPrioridad(x))}</option>`).join("")}</select>
              </div>
              <div class="prod-field prod-field-wide">
                <label for="tar-tarea-etiquetas">${esc(t("tar.tarea.etiquetas"))}</label>
                <input id="tar-tarea-etiquetas" name="etiquetas" type="text" autocomplete="off"
                  placeholder="${esc(t("tar.tarea.etiquetas_ph"))}">
              </div>
              <div class="prod-field">
                <label for="tar-tarea-inicio">${esc(t("tar.tarea.inicio"))}</label>
                <input id="tar-tarea-inicio" name="fecha_inicio" type="datetime-local">
              </div>
              <div class="prod-field">
                <label for="tar-tarea-limite">${esc(t("tar.tarea.limite"))}</label>
                <input id="tar-tarea-limite" name="fecha_limite" type="datetime-local">
              </div>
            </div>
            <fieldset class="tar-vinculos-opcionales">
              <legend>${esc(t("tar.vinculos_crear"))}</legend>
              <label><input id="tar-tarea-recordatorio" type="checkbox"> ${esc(t("tar.tarea.crear_recordatorio"))}</label>
              <label><input id="tar-tarea-evento" type="checkbox"> ${esc(t("tar.tarea.crear_evento"))}</label>
              <p class="prod-field-hint">${esc(t("tar.vinculos_requiere_fecha"))}</p>
            </fieldset>
            <p class="prod-dialog-error" id="tar-tarea-error" role="alert" hidden></p>
          </div>
          <footer class="ui-dialog-actions">
            <div class="ui-dialog-actions-group">
              <button type="button" class="btn btn-ghost" data-tar-cerrar="tar-dialog-tarea">${esc(t("confirm.cancelar"))}</button>
              <button type="submit" class="btn btn-primary" id="tar-tarea-guardar">${icon("plus")}${esc(t("tar.tarea.guardar"))}</button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>

    <dialog id="tar-dialog-detalle" class="ui-dialog prod-dialog tar-dialog-detalle" tabindex="-1"
      aria-labelledby="tar-detalle-titulo">
      <div class="ui-dialog-card">
        <header class="ui-dialog-head tar-detail-head-bar">
          <div class="ui-dialog-copy">
            <h2 class="ui-dialog-title" id="tar-detalle-titulo">${esc(t("tar.tarea.detalle"))}</h2>
            <p class="ui-dialog-description" id="tar-detalle-subtitulo"></p>
          </div>
          <button type="button" class="btn-icon" data-tar-cerrar="tar-dialog-detalle"
            aria-label="${esc(t("tar.tarea.cerrar"))}">${icon("close")}</button>
        </header>
        <div class="ui-dialog-body" id="tar-detalle-contenido" aria-live="polite"></div>
        <footer class="ui-dialog-actions">
          <p class="prod-dialog-status" id="tar-detalle-estado" role="status" aria-live="polite"></p>
          <button type="button" class="btn btn-ghost" data-tar-cerrar="tar-dialog-detalle">${esc(t("tar.tarea.cerrar"))}</button>
        </footer>
      </div>
    </dialog>

    <dialog id="tar-dialog-paso" class="ui-dialog prod-dialog" aria-labelledby="tar-paso-titulo">
      <div class="ui-dialog-card">
        <form id="tar-form-paso" class="prod-dialog-form" novalidate>
          <header class="ui-dialog-head"><div class="ui-dialog-copy">
            <h2 class="ui-dialog-title" id="tar-paso-titulo">${esc(t("tar.checklist.agregar"))}</h2>
            <p class="ui-dialog-description">${esc(t("tar.checklist.dialogo_desc"))}</p>
          </div></header>
          <div class="ui-dialog-body">
            <div class="prod-form-grid">
              <div class="prod-field prod-field-wide">
                <label for="tar-paso-texto">${esc(t("tar.checklist.texto"))} <span class="req" aria-hidden="true">*</span></label>
                <input id="tar-paso-texto" name="texto" type="text" maxlength="300" required
                  aria-invalid="false" data-error="tar-paso-texto-error" autocomplete="off">
                <p class="prod-field-error" id="tar-paso-texto-error" hidden></p>
              </div>
              <div class="prod-field prod-field-wide">
                <label for="tar-paso-descripcion">${esc(t("tar.checklist.descripcion_ph"))}</label>
                <textarea id="tar-paso-descripcion" name="descripcion" rows="2" maxlength="1000"></textarea>
              </div>
            </div>
            <p class="prod-dialog-error" id="tar-paso-error" role="alert" hidden></p>
          </div>
          <footer class="ui-dialog-actions"><div class="ui-dialog-actions-group">
            <button type="button" class="btn btn-ghost" data-tar-cerrar="tar-dialog-paso">${esc(t("confirm.cancelar"))}</button>
            <button type="submit" class="btn btn-primary">${esc(t("tar.checklist.guardar"))}</button>
          </div></footer>
        </form>
      </div>
    </dialog>

    <dialog id="tar-dialog-anotacion" class="ui-dialog prod-dialog" aria-labelledby="tar-anotacion-titulo">
      <div class="ui-dialog-card">
        <form id="tar-form-anotacion" class="prod-dialog-form" novalidate>
          <header class="ui-dialog-head"><div class="ui-dialog-copy">
            <h2 class="ui-dialog-title" id="tar-anotacion-titulo">${esc(t("tar.anotacion.agregar"))}</h2>
            <p class="ui-dialog-description">${esc(t("tar.anotacion.dialogo_desc"))}</p>
          </div></header>
          <div class="ui-dialog-body">
            <div class="prod-field prod-field-wide">
              <label for="tar-anotacion-texto">${esc(t("tar.anotacion.titulo"))} <span class="req" aria-hidden="true">*</span></label>
              <textarea id="tar-anotacion-texto" name="texto" rows="6" required maxlength="20000"
                aria-invalid="false" data-error="tar-anotacion-texto-error"
                placeholder="${esc(t("tar.anotacion.ph"))}"></textarea>
              <p class="prod-field-error" id="tar-anotacion-texto-error" hidden></p>
            </div>
            <p class="prod-dialog-error" id="tar-anotacion-error" role="alert" hidden></p>
          </div>
          <footer class="ui-dialog-actions"><div class="ui-dialog-actions-group">
            <button type="button" class="btn btn-ghost" data-tar-cerrar="tar-dialog-anotacion">${esc(t("confirm.cancelar"))}</button>
            <button type="submit" class="btn btn-primary">${esc(t("tar.anotacion.guardar"))}</button>
          </div></footer>
        </form>
      </div>
    </dialog>

    <dialog id="tar-dialog-traslado" class="ui-dialog prod-dialog" aria-labelledby="tar-traslado-titulo">
      <div class="ui-dialog-card">
        <form id="tar-form-traslado" class="prod-dialog-form" novalidate>
          <header class="ui-dialog-head"><div class="ui-dialog-copy">
            <h2 class="ui-dialog-title" id="tar-traslado-titulo">${esc(t("tar.espacio.eliminar_titulo"))}</h2>
            <p class="ui-dialog-description">${esc(t("tar.espacio.eliminar_detalle"))}</p>
          </div></header>
          <div class="ui-dialog-body">
            <div class="prod-field prod-field-wide">
              <label for="tar-traslado-destino">${esc(t("tar.espacio.trasladar"))} <span class="req" aria-hidden="true">*</span></label>
              <select id="tar-traslado-destino" required></select>
              <p class="prod-field-hint">${esc(t("tar.espacio.trasladar_ayuda"))}</p>
            </div>
            <p class="prod-dialog-error" id="tar-traslado-error" role="alert" hidden></p>
          </div>
          <footer class="ui-dialog-actions"><div class="ui-dialog-actions-group">
            <button type="button" class="btn btn-ghost" data-tar-cerrar="tar-dialog-traslado">${esc(t("confirm.cancelar"))}</button>
            <button type="submit" class="btn btn-danger" id="tar-traslado-confirmar">${esc(t("tar.espacio.eliminar_confirmar"))}</button>
          </div></footer>
        </form>
      </div>
    </dialog>

    <input id="tar-archivo-input" type="file" multiple hidden
      accept=".png,.jpg,.jpeg,.gif,.webp,.pdf,.txt,.md,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.zip">
  `;
}

function tarVacioHtml(icono, titulo, descripcion, accionHtml = "") {
  return `<div class="tar-empty" role="status">
    <span class="tar-empty-mark" aria-hidden="true">${icon(icono)}</span>
    <div class="tar-empty-copy">
      <h3>${esc(titulo)}</h3>
      <p>${esc(descripcion)}</p>
    </div>
    ${accionHtml ? `<div class="tar-empty-action">${accionHtml}</div>` : ""}
  </div>`;
}

/* El color de un espacio sólo identifica contexto: nunca sustituye al texto
   del estado. La ficha lo usa en el mosaico, la barra de progreso y el borde
   de acento, siempre acompañado de una etiqueta legible. */
function tarEspacioHtml(espacio) {
  const color = tarColorSeguro(espacio.color);
  const total = Number(espacio.total) || 0;
  const pendientes = Number(espacio.pendientes) || 0;
  const completadas = Number(espacio.completadas) || 0;
  const vencidas = Number(espacio.vencidas) || 0;
  const progreso = Math.max(0, Math.min(100, Number(espacio.progreso) || 0));
  const nombre = espacio.nombre || t("tar.espacio.sin_nombre");

  const flags = [];
  if (espacio.archivado) flags.push(`<span class="tar-badge">${icon("archive")}${esc(t("tar.espacio.archivado"))}</span>`);
  if (espacio.vencido) flags.push(`<span class="tar-badge is-overdue">${icon("triangleAlert")}${esc(t("tar.espacio.vencido"))}</span>`);
  else if (espacio.fecha_limite_local) flags.push(`<span class="tar-badge">${icon("clock")}${esc(t("tar.espacio.fecha_corta", { fecha: espacio.fecha_limite_local }))}</span>`);

  const stats = [
    ["tar.espacio.pendientes_corto", pendientes, ""],
    ["tar.espacio.completadas_corto", completadas, ""],
    ["tar.espacio.vencidas_corto", vencidas, vencidas ? "is-overdue" : ""],
  ];

  return `<article class="tar-space-card" data-espacio-id="${espacio.id}" style="--tar-color:${color}">
    <header class="tar-space-head">
      <span class="tar-space-icon" aria-hidden="true">${icon(tarIconoSeguro(espacio.icono))}</span>
      <div class="tar-space-copy">
        <h3>${esc(nombre)}</h3>
        <p>${esc(espacio.descripcion || t("tar.espacio.sin_descripcion"))}</p>
      </div>
      <button type="button" class="btn-icon tar-menu-button" data-tar-accion="menu-espacio"
        data-id="${espacio.id}" aria-haspopup="menu" aria-expanded="false" aria-controls="tar-menu"
        aria-label="${esc(t("tar.espacio.acciones"))}: ${esc(nombre)}">${icon("moreVertical")}</button>
    </header>
    ${flags.length ? `<div class="tar-space-flags">${flags.join("")}</div>` : ""}
    <div class="tar-space-progress">
      <div class="tar-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"
        aria-valuenow="${progreso}" aria-label="${esc(t("tar.espacio.progreso"))}">
        <span style="width:${progreso}%"></span>
      </div>
      <span class="tar-space-progress-value">${esc(t("tar.espacio.porcentaje", { n: progreso }))}</span>
    </div>
    <dl class="tar-space-stats">
      ${stats.map(([clave, n, clase]) => `<div${clase ? ` class="${clase}"` : ""}><dt>${esc(t(clave))}</dt><dd>${esc(n)}</dd></div>`).join("")}
    </dl>
    <footer class="tar-space-footer">
      <button type="button" class="btn btn-ghost btn-sm tar-space-open" data-tar-accion="abrir-espacio" data-id="${espacio.id}">
        ${icon("chevronRight")}<span>${esc(t("tar.espacio.abrir"))}</span>
      </button>
      <span class="tar-space-total">${esc(t("tar.espacio.total", { n: total }))}</span>
    </footer>
  </article>`;
}

function tarTareaHtml(tarea) {
  const completada = tarea.estado === "completada";
  const cancelada = tarea.estado === "cancelada";
  const esReabrible = completada || cancelada;
  const estadoClase = completada ? "is-done" : cancelada ? "is-muted" : "";
  const etiquetas = Array.isArray(tarea.etiquetas) ? tarea.etiquetas : [];
  const accionEstado = esReabrible ? "reabrir-tarea" : "completar-tarea";
  const textoEstado = esReabrible
    ? t(cancelada ? "tar.tarea.reactivar" : "tar.tarea.reabrir")
    : t("tar.tarea.completar");

  const grupo = tarGrupoDeTarea(tarea);
  const flags = [
    `<span class="tar-badge tar-state-${esc(tarea.estado)}">${esc(tarTextoEstado(tarea.estado))}</span>`,
    `<span class="tar-badge tar-priority-${esc(tarea.prioridad)}">${esc(tarTextoPrioridad(tarea.prioridad))}</span>`,
  ];
  // El grupo «Vencidas» ya lo dice: repetirlo en cada fila sería ruido.
  if (tarea.vencida && grupo !== "vencidas") {
    flags.push(`<span class="tar-badge is-overdue">${icon("triangleAlert")}${esc(t("tar.tarea.vencida"))}</span>`);
  }
  if (tarea.supera_espacio) flags.push(`<span class="tar-badge is-overdue">${icon("triangleAlert")}${esc(t("tar.tarea.supera_espacio"))}</span>`);

  const meta = [];
  meta.push(`<span class="tar-meta-item">${icon("folder")}${esc(tarea.espacio_nombre || t("tar.espacio.sin_nombre"))}</span>`);
  if (tarea.checklist_total) {
    meta.push(`<span class="tar-meta-item">${icon("listChecks")}${esc(t("tar.tarea.checklist_corto", {
      hechas: tarea.checklist_hechas || 0,
      total: tarea.checklist_total || 0,
    }))}</span>`);
  }
  if (tarea.adjuntos_total) meta.push(`<span class="tar-meta-item">${icon("paperclip")}${esc(t("tar.tarea.documentos_corto", { n: tarea.adjuntos_total }))}</span>`);
  if (tarea.anotaciones_total) meta.push(`<span class="tar-meta-item">${icon("message")}${esc(t("tar.tarea.anotaciones_corto", { n: tarea.anotaciones_total }))}</span>`);

  const limite = tarea.fecha_limite_local
    ? `<time class="tar-task-due${tarea.vencida ? " is-overdue" : ""}"
        datetime="${esc(tarea.fecha_limite_local)}">${esc(t("tar.tarea.fecha_corta", {
          fecha: tarea.fecha_limite_local,
          hora: tarea.hora_limite_local ? " · " + tarea.hora_limite_local : "",
        }))}</time>`
    : `<span class="tar-task-due is-empty">${esc(t("tar.tarea.sin_fecha"))}</span>`;

  return `<article class="tar-task ${estadoClase}" data-tarea-id="${tarea.id}" role="listitem"
      style="--tar-color:${tarColorSeguro(tarea.espacio_color)}">
    <div class="tar-task-state">
      <button type="button" class="tar-complete-button" data-tar-accion="${accionEstado}" data-id="${tarea.id}"
        aria-pressed="${completada ? "true" : "false"}"
        aria-label="${esc(textoEstado)}: ${esc(tarea.titulo)}">
        ${icon(esReabrible ? "rotateCcw" : "check")}
      </button>
    </div>
    <div class="tar-task-main">
      <header class="tar-task-heading">
        <h3><button type="button" class="tar-task-title" data-tar-accion="abrir-tarea" data-id="${tarea.id}">
          ${esc(tarea.titulo)}
        </button></h3>
        <div class="tar-task-flags">${flags.join("")}</div>
      </header>
      ${tarea.descripcion ? `<p class="tar-task-desc">${esc(tarea.descripcion)}</p>` : ""}
      <div class="tar-task-meta">${meta.join("")}</div>
      ${etiquetas.length ? `<div class="tar-task-tags">${etiquetas.map((etiqueta) =>
        `<span>${esc(etiqueta)}</span>`).join("")}</div>` : ""}
    </div>
    <div class="tar-task-side">
      ${limite}
      <button type="button" class="btn-icon" data-tar-accion="menu-tarea" data-id="${tarea.id}"
        aria-haspopup="menu" aria-expanded="false" aria-controls="tar-menu"
        aria-label="${esc(t("tar.tarea.acciones"))}: ${esc(tarea.titulo)}">${icon("moreVertical")}</button>
    </div>
  </article>`;
}

/* El contexto del espacio es una banda plana, no una tarjeta más: la regla
   superior separa el espacio de su lista de tareas. */
function tarContextoEspacioHtml(espacio) {
  if (!espacio) return "";
  const color = tarColorSeguro(espacio.color);
  const nombre = espacio.nombre || t("tar.espacio.sin_nombre");
  const limite = espacio.fecha_limite_local
    ? `<span class="tar-context-date${espacio.vencido ? " is-overdue" : ""}">${icon("clock")}${esc(t("tar.espacio.fecha_corta", { fecha: espacio.fecha_limite_local }))}</span>`
    : `<span class="tar-context-date">${icon("calendarDays")}${esc(t("tar.tarea.sin_fecha"))}</span>`;
  const resumen = [
    ["tar.espacio.pendientes_corto", Number(espacio.pendientes) || 0, ""],
    ["tar.espacio.completadas_corto", Number(espacio.completadas) || 0, ""],
    ["tar.espacio.vencidas_corto", Number(espacio.vencidas) || 0, (Number(espacio.vencidas) || 0) ? "is-overdue" : ""],
  ];

  return `<section class="tar-context-card" aria-labelledby="tar-contexto-titulo" style="--tar-color:${color}">
    <span class="tar-context-icon" aria-hidden="true">${icon(tarIconoSeguro(espacio.icono))}</span>
    <div class="tar-context-copy">
      <h3 id="tar-contexto-titulo">${esc(nombre)}</h3>
      <p>${esc(espacio.descripcion || t("tar.espacio.sin_descripcion"))}</p>
      <div class="tar-context-meta">
        ${limite}
        <dl class="tar-context-metrics">
          ${resumen.map(([clave, n, clase]) => `<div${clase ? ` class="${clase}"` : ""}><dt>${esc(t(clave))}</dt><dd>${esc(n)}</dd></div>`).join("")}
        </dl>
      </div>
    </div>
    <div class="tar-context-actions">
      <button type="button" class="btn-icon" data-tar-accion="menu-espacio" data-id="${espacio.id}"
        aria-haspopup="menu" aria-expanded="false" aria-controls="tar-menu"
        aria-label="${esc(t("tar.espacio.acciones"))}: ${esc(nombre)}">${icon("moreVertical")}</button>
    </div>
  </section>`;
}

function tarRenderResumen() {
  const holder = document.getElementById("tar-estado");
  if (!holder) return;
  const r = tarEstado.resumen || {};
  const tareas = tarEstado.vista === "espacios" ? r : {
    tareas: tarEstado.tareas.length,
    pendientes: tarEstado.tareas.filter((x) => ["pendiente", "en_progreso"].includes(x.estado)).length,
    completadas: tarEstado.tareas.filter((x) => x.estado === "completada").length,
    vencidas: tarEstado.tareas.filter((x) => x.vencida).length,
  };
  // El número va delante del rótulo, así que la forma singular importa:
  // «1 completada» no «1 completadas».
  const metricas = [
    ["tar.resumen.espacio", "tar.resumen.espacios", r.espacios || 0, "folder", ""],
    ["tar.resumen.tarea", "tar.resumen.tareas", tareas.tareas || 0, "listChecks", ""],
    ["tar.resumen.pendiente", "tar.resumen.pendientes", tareas.pendientes || 0, "clock", ""],
    ["tar.resumen.completada", "tar.resumen.completadas", tareas.completadas || 0, "circleCheck", "is-success"],
    ["tar.resumen.vencida", "tar.resumen.vencidas", tareas.vencidas || 0, "triangleAlert", (tareas.vencidas || 0) ? "is-overdue" : ""],
  ];
  holder.innerHTML = metricas.map(([singular, plural, n, icono, clase]) => `
    <div class="tar-metric${clase ? " " + clase : ""}" role="listitem">
      <span class="tar-metric-icon" aria-hidden="true">${icon(icono)}</span>
      <span class="tar-metric-body">
        <strong>${esc(n)}</strong>
        <span>${esc(t(n === 1 ? singular : plural, { n }))}</span>
      </span>
    </div>`).join("");
}

/* Las tareas se agrupan por urgencia de fecha: es la lectura que hace falta al
   abrir un espacio (qué está vencido, qué es de hoy, qué queda detrás). El
   orden de los grupos es fijo; dentro de cada grupo manda el orden del
   dominio, que ya viene por fecha de límite. */
var TAR_GRUPOS = [
  { id: "vencidas", clave: "tar.fecha.vencidas", icono: "triangleAlert" },
  { id: "hoy", clave: "tar.fecha.hoy", icono: "sun" },
  { id: "semana", clave: "tar.fecha.7dias", icono: "calendarDays" },
  { id: "proximas", clave: "tar.grupo.proximas", icono: "route" },
  { id: "sin_fecha", clave: "tar.fecha.sin_fecha", icono: "circle" },
  { id: "terminadas", clave: "tar.grupo.terminadas", icono: "circleCheck" },
];

function tarDiasDesdeHoy(epoch) {
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const fecha = new Date(Number(epoch));
  if (Number.isNaN(fecha.getTime())) return null;
  fecha.setHours(0, 0, 0, 0);
  // Math.round absorbe los cambios de hora oficial: el resto son días exactos.
  return Math.round((fecha.getTime() - hoy.getTime()) / 86400000);
}

function tarGrupoDeTarea(tarea) {
  if (tarea.estado === "completada" || tarea.estado === "cancelada") return "terminadas";
  if (!tarea.fecha_limite) return "sin_fecha";
  const dias = tarDiasDesdeHoy(tarea.fecha_limite);
  if (dias === null) return "sin_fecha";
  if (dias < 0) return "vencidas";
  if (dias === 0) return "hoy";
  if (dias <= 7) return "semana";
  return "proximas";
}

function tarListaTareasHtml(tareas) {
  const cubos = new Map(TAR_GRUPOS.map((grupo) => [grupo.id, []]));
  (tareas || []).forEach((tarea) => {
    const destino = cubos.get(tarGrupoDeTarea(tarea));
    if (destino) destino.push(tarea);
  });
  const bloques = TAR_GRUPOS.map((grupo) => {
    const items = cubos.get(grupo.id);
    if (!items.length) return "";
    return `<section class="tar-group" data-grupo="${grupo.id}">
      <header class="tar-group-head">
        <h3>${icon(grupo.icono)}<span>${esc(t(grupo.clave))}</span></h3>
        <span class="tar-group-count">${items.length}</span>
      </header>
      <div class="tar-task-list" role="list">${items.map(tarTareaHtml).join("")}</div>
    </section>`;
  }).join("");
  return `<div class="tar-groups">${bloques}</div>`;
}

function tarRenderFiltrosActivos() {
  const holder = document.getElementById("tar-filtros-activos");
  if (!holder) return;
  const f = tarEstado.filtros;
  const chips = [];
  if (f.q.trim()) chips.push({ clave: "q", texto: t("tar.filtros.busqueda_texto", { q: f.q.trim() }) });
  if (f.estado) chips.push({ clave: "estado", texto: tarTextoEstado(f.estado) });
  if (f.prioridad) chips.push({ clave: "prioridad", texto: tarTextoPrioridad(f.prioridad) });
  if (f.fecha) chips.push({ clave: "fecha", texto: tarTextoFechaFiltro(f.fecha) });
  if (f.espacio_id) {
    const espacio = tarBuscarEspacio(f.espacio_id);
    chips.push({ clave: "espacio_id", texto: espacio?.nombre || t("tar.espacio.todos") });
  }
  if (f.archivadas) chips.push({ clave: "archivadas", texto: t("tar.mostrar_archivadas") });

  holder.innerHTML = chips.map((chip) => `
    <button type="button" class="tar-filter-chip" data-tar-accion="quitar-filtro"
      data-clave="${chip.clave}" aria-label="${esc(t("tar.filtros.quitar", { filtro: chip.texto }))}">
      <span>${esc(chip.texto)}</span>${icon("close")}
    </button>`).join("");
}

function tarRender() {
  const lista = document.getElementById("tar-lista");
  if (!lista) return;
  const titulo = document.getElementById("tar-panel-title");
  const cuenta = document.getElementById("tar-cuenta");
  const limpiar = document.getElementById("tar-limpiar-filtros");
  const rango = document.getElementById("tar-rango");
  const volver = document.getElementById("tar-volver");
  const contexto = document.getElementById("tar-contexto");
  const contador = document.getElementById("tar-filtros-cuenta");
  const filtrosTarea = document.querySelector('[data-tar-filter-group="tareas"]');
  const filtrosEspacio = document.querySelector('[data-tar-filter-group="espacios"]');

  if (limpiar) limpiar.hidden = !tarTieneFiltros();
  if (rango) rango.hidden = tarEstado.filtros.fecha !== "rango";
  if (volver) volver.hidden = tarEstado.vista === "espacios";
  if (contador) {
    const n = tarContadorFiltros();
    contador.textContent = String(n);
    contador.hidden = !n;
  }
  if (filtrosTarea) filtrosTarea.hidden = tarEstado.vista === "espacios";
  if (filtrosEspacio) filtrosEspacio.hidden = tarEstado.vista !== "espacios";
  tarRenderResumen();
  tarRenderFiltrosActivos();
  if (typeof prodActualizarAcciones === "function") prodActualizarAcciones();

  if (tarEstado.vista === "espacios") {
    if (titulo) titulo.textContent = t("tar.espacios");
    if (cuenta) cuenta.textContent = t("tar.espacio.cuenta", { n: tarEstado.espacios.length });
    if (contexto) {
      contexto.hidden = true;
      contexto.innerHTML = "";
    }
    if (!tarEstado.espacios.length) {
      lista.innerHTML = tarVacioHtml("folder", t("tar.espacio.vacio_titulo"), t("tar.espacio.vacio_desc"),
        `<button type="button" class="btn btn-primary" data-tar-accion="crear-espacio">${icon("plus")}${esc(t("prod.accion.espacio"))}</button>`);
      return;
    }
    lista.innerHTML = `<div class="tar-space-grid">${tarEstado.espacios.map(tarEspacioHtml).join("")}</div>`;
    return;
  }

  if (tarEstado.vista === "espacio" && tarEstado.espacio) {
    if (titulo) titulo.textContent = tarEstado.espacio.nombre;
    if (cuenta) cuenta.textContent = t("tar.tarea.cuenta", { n: tarEstado.tareas.length });
    if (contexto) {
      contexto.hidden = false;
      contexto.innerHTML = tarContextoEspacioHtml(tarEstado.espacio);
    }
    if (!tarEstado.tareas.length) {
      lista.innerHTML = tarTieneFiltros()
        ? tarVacioHtml("search", t("tar.sin_resultados"), t("tar.sin_resultados_desc"),
          `<button type="button" class="btn btn-outline" data-tar-accion="limpiar-filtros">${icon("filter")}${esc(t("tar.limpiar"))}</button>`)
        : tarVacioHtml("listChecks", t("tar.tarea.vacio_titulo"), t("tar.tarea.vacio_desc"),
          `<button type="button" class="btn btn-primary" data-tar-accion="crear-tarea">${icon("plus")}${esc(t("prod.accion.tarea"))}</button>`);
      return;
    }
    lista.innerHTML = tarListaTareasHtml(tarEstado.tareas);
    return;
  }

  if (titulo) titulo.textContent = t("tar.buscar_titulo");
  if (cuenta) cuenta.textContent = t("tar.buscar.resultados", { n: tarEstado.tareas.length });
  if (contexto) {
    contexto.hidden = true;
    contexto.innerHTML = "";
  }
  if (!tarEstado.tareas.length) {
    lista.innerHTML = tarVacioHtml("search", t("tar.sin_resultados"), t("tar.sin_resultados_desc"),
      `<button type="button" class="btn btn-outline" data-tar-accion="limpiar-filtros">${icon("filter")}${esc(t("tar.limpiar"))}</button>`);
    return;
  }
  lista.innerHTML = tarListaTareasHtml(tarEstado.tareas);
}

function tarSincronizarFiltrosUi() {
  const mapa = {
    "tar-buscar": tarEstado.filtros.q,
    "tar-estado-filtro": tarEstado.filtros.estado,
    "tar-prioridad-filtro": tarEstado.filtros.prioridad,
    "tar-fecha-filtro": tarEstado.filtros.fecha,
    "tar-desde": tarEstado.filtros.desde,
    "tar-hasta": tarEstado.filtros.hasta,
  };
  for (const [id, valor] of Object.entries(mapa)) {
    const nodo = document.getElementById(id);
    if (nodo) nodo.value = valor;
  }
  const archivadas = document.getElementById("tar-archivadas");
  if (archivadas) archivadas.checked = tarEstado.filtros.archivadas;
  const espacio = document.getElementById("tar-espacio-filtro");
  if (espacio) {
    espacio.innerHTML = `<option value="">${esc(t("tar.espacio.todos"))}</option>` +
      tarEstado.espacios.map((e) => `<option value="${e.id}">${esc(e.nombre)}</option>`).join("");
    espacio.value = tarEstado.filtros.espacio_id;
  }
}

async function tarCargarEspacios() {
  const espacios = await api("/tareas/espacios?archivadas=" + (tarEstado.filtros.archivadas ? "1" : "0"));
  tarEstado.espacios = espacios.espacios || [];
}

async function tarCargar(opciones = {}) {
  if (typeof seccionActual !== "undefined" && seccionActual !== "productividad") return;
  if (typeof productividadEstado !== "undefined" && productividadEstado.tab !== "tareas") return;
  const lista = document.getElementById("tar-lista");
  if (!lista) return;

  const solicitud = ++tarEstado.solicitud;
  tarEstado.cargando = true;
  lista.setAttribute("aria-busy", "true");
  lista.classList.add("is-loading");
  if (opciones.inicial || !tarEstado.espacios.length) {
    lista.innerHTML = `${cargandoSkeleton()}${skeletonLista(4)}`;
  }

  try {
    tarSincronizarFiltrosUi();
    if (tarEstado.vista === "espacios") {
      await Promise.all([
        tarCargarEspacios(),
        api("/tareas/resumen").then((r) => { tarEstado.resumen = r; }).catch(() => {}),
      ]);
      tarEstado.tareas = [];
    } else if (tarEstado.vista === "espacio" && tarEstado.espacioId) {
      const parametros = tarParametrosFiltros();
      parametros.set("espacio_id", String(tarEstado.espacioId));
      parametros.set("incluir_archivadas", "1");
      const [espacioRespuesta, tareasRespuesta] = await Promise.all([
        api("/tareas/espacios/" + encodeURIComponent(tarEstado.espacioId) + "?archivadas=1"),
        api("/tareas/tareas?" + parametros),
      ]);
      tarEstado.espacio = espacioRespuesta.espacio;
      tarEstado.tareas = tareasRespuesta.tareas || [];
    } else {
      await tarCargarEspacios();
      const parametros = tarParametrosFiltros();
      tarEstado.tareas = (await api("/tareas/tareas?" + parametros)).tareas || [];
    }

    if (solicitud !== tarEstado.solicitud) return;
    lista.setAttribute("aria-busy", "false");
    lista.classList.remove("is-loading");
    tarRender();
  } catch (error) {
    if (solicitud !== tarEstado.solicitud) return;
    console.error("[tareas]", error);
    lista.setAttribute("aria-busy", "false");
    lista.classList.remove("is-loading");
    lista.innerHTML = `<div class="tar-load-error" role="alert">
      ${icon("triangleAlert")}
      <div><strong>${esc(t("tar.error"))}</strong><p>${esc(tError(error?.message || t("tar.error")))}</p></div>
      <button type="button" class="btn btn-outline btn-sm" data-tar-accion="reintentar">${icon("refresh")}${esc(t("tar.reintentar"))}</button>
    </div>`;
  } finally {
    if (solicitud === tarEstado.solicitud) tarEstado.cargando = false;
  }
}

function tarBuscarEspacio(id) {
  if (!id) return null;
  if (tarEstado.espacio && Number(tarEstado.espacio.id) === Number(id)) return tarEstado.espacio;
  return tarEstado.espacios.find((e) => Number(e.id) === Number(id)) || null;
}

function tarBuscarTarea(id) {
  if (!id) return null;
  return tarEstado.tareas.find((x) => Number(x.id) === Number(id)) ||
    (tarEstado.tarea && Number(tarEstado.tarea.id) === Number(id) ? tarEstado.tarea : null);
}

function tarAccionCrearTipo() {
  if (tarEstado.vista === "espacio" && tarEstado.espacioId) return "tarea";
  if (tarEstado.filtros.espacio_id) return "tarea";
  if (tarEstado.vista === "buscar" && tarEstado.espacios.filter((e) => !e.archivado).length === 1) return "tarea";
  return "espacio";
}

function tarAccionCrear() {
  if (tarAccionCrearTipo() === "tarea") {
    const espacioId = tarEstado.vista === "espacio"
      ? tarEstado.espacioId
      : (tarEstado.filtros.espacio_id || (tarEstado.espacios.filter((e) => !e.archivado).length === 1
        ? tarEstado.espacios.find((e) => !e.archivado).id : null));
    // El primer argumento de tarAbrirTarea es siempre el id de una tarea
    // existente. El espacio inicial viaja aparte para no confundirlos cuando
    // ambos identificadores happen a coincidir.
    return tarAbrirTarea(null, espacioId || null);
  }
  return tarAbrirEditorEspacio();
}

async function tarIrAEspacio(id) {
  const espacio = tarBuscarEspacio(id);
  if (!espacio) return;
  tarEstado.vista = "espacio";
  tarEstado.espacioId = String(id);
  tarEstado.espacio = espacio;
  tarEstado.filtros = tarFiltrosVacios();
  tarSincronizarFiltrosUi();
  await tarCargar();
  document.getElementById("tar-panel-title")?.focus?.();
}

async function tarVolverAEspacios() {
  tarEstado.vista = "espacios";
  tarEstado.espacioId = null;
  tarEstado.espacio = null;
  tarEstado.filtros = tarFiltrosVacios();
  tarSincronizarFiltrosUi();
  await tarCargar();
}

function tarAbrirEditorEspacio(id) {
  const dialog = document.getElementById("tar-dialog-espacio");
  const form = document.getElementById("tar-form-espacio");
  if (!dialog || !form) return;
  const espacio = id ? tarBuscarEspacio(id) : null;
  prodFormularioLimpiar(form);
  form.dataset.id = espacio ? String(espacio.id) : "";
  document.getElementById("tar-dialog-espacio-titulo").textContent = t(espacio ? "tar.espacio.editar" : "tar.espacio.nuevo");
  document.getElementById("tar-espacio-nombre").value = espacio?.nombre || "";
  document.getElementById("tar-espacio-descripcion").value = espacio?.descripcion || "";

  const icono = TAR_ICONOS.includes(espacio?.icono) ? espacio.icono : "listChecks";
  document.getElementById("tar-espacio-icono").value = icono;
  const radioIcono = document.querySelector(`input[name="icono-opcion"][value="${icono}"]`);
  if (radioIcono) radioIcono.checked = true;

  const color = tarColorSeguro(espacio?.color);
  document.getElementById("tar-espacio-color").value = color;
  const radioColor = document.querySelector(`input[name="color-opcion"][value="${color}"]`);
  if (radioColor) radioColor.checked = true;

  document.getElementById("tar-espacio-inicio").value = tarFechaInput(espacio?.fecha_inicio);
  document.getElementById("tar-espacio-limite").value = tarFechaInput(espacio?.fecha_limite);
  tarMostrarError("tar-espacio-error", "");
  prodPrepararFocoInicial(dialog, document.getElementById("tar-espacio-nombre"));
  prodAbrirDialogo(dialog);
}

function tarAbrirTarea(idTarea = null, espacioInicial = null) {
  const dialog = document.getElementById("tar-dialog-tarea");
  const form = document.getElementById("tar-form-tarea");
  if (!dialog || !form) return;
  const tarea = idTarea ? tarBuscarTarea(idTarea) : null;
  const selector = document.getElementById("tar-tarea-espacio");
  const opciones = tarEstado.espacios.filter((e) => !e.archivado).map((e) => ({ ...e }));
  if (tarea && !opciones.some((e) => Number(e.id) === Number(tarea.espacio_id))) {
    opciones.push({
      id: tarea.espacio_id,
      nombre: tarea.espacio_nombre || t("tar.espacio.sin_nombre"),
      archivado: true,
    });
  }
  selector.innerHTML = `<option value="">—</option>` + opciones.map((e) =>
    `<option value="${e.id}">${esc(e.nombre)}${e.archivado ? " · " + esc(t("tar.espacio.archivado")) : ""}</option>`).join("");

  prodFormularioLimpiar(form);
  form.dataset.id = tarea ? String(tarea.id) : "";
  if (tarea) tarEstado.tarea = tarea;
  document.getElementById("tar-dialog-tarea-titulo").textContent = t(tarea ? "tar.tarea.editar" : "tar.tarea.nueva");
  document.getElementById("tar-dialog-tarea-descripcion").textContent = t(tarea ? "tar.tarea.editar_desc" : "tar.tarea.nueva_desc");
  document.getElementById("tar-tarea-titulo").value = tarea?.titulo || "";
  document.getElementById("tar-tarea-descripcion").value = tarea?.descripcion || "";
  selector.value = tarea ? String(tarea.espacio_id)
    : (espacioInicial != null ? String(espacioInicial)
      : (tarEstado.vista === "espacio" ? String(tarEstado.espacioId)
        : (tarEstado.filtros.espacio_id || (tarEstado.espacios.filter((e) => !e.archivado).length === 1
          ? String(tarEstado.espacios.find((e) => !e.archivado).id) : ""))));
  document.getElementById("tar-tarea-estado").value = tarea?.estado || "pendiente";
  document.getElementById("tar-tarea-prioridad").value = tarea?.prioridad || "normal";
  document.getElementById("tar-tarea-etiquetas").value = (tarea?.etiquetas || []).join(", ");
  document.getElementById("tar-tarea-inicio").value = tarFechaInput(tarea?.fecha_inicio);
  document.getElementById("tar-tarea-limite").value = tarFechaInput(tarea?.fecha_limite);

  const recordatorio = document.getElementById("tar-tarea-recordatorio");
  const evento = document.getElementById("tar-tarea-evento");
  recordatorio.checked = !!tarea?.recordatorio_id;
  evento.checked = !!tarea?.agenda_evento_id;
  recordatorio.disabled = !!tarea?.recordatorio_id;
  evento.disabled = !!tarea?.agenda_evento_id;
  tarMostrarError("tar-tarea-error", "");
  prodPrepararFocoInicial(dialog, document.getElementById("tar-tarea-titulo"));
  prodAbrirDialogo(dialog);
}

function tarDatosFormEspacio() {
  return {
    nombre: document.getElementById("tar-espacio-nombre").value.trim(),
    descripcion: document.getElementById("tar-espacio-descripcion").value,
    icono: document.getElementById("tar-espacio-icono").value,
    color: document.getElementById("tar-espacio-color").value,
    fecha_inicio: tarEpochInput(document.getElementById("tar-espacio-inicio").value),
    fecha_limite: tarEpochInput(document.getElementById("tar-espacio-limite").value),
  };
}

function tarDatosFormTarea(form) {
  const id = form?.dataset.id;
  const tarea = id ? tarBuscarTarea(id) : null;
  const espacioId = Number(document.getElementById("tar-tarea-espacio").value);
  const datos = {
    espacio_id: espacioId,
    titulo: document.getElementById("tar-tarea-titulo").value.trim(),
    descripcion: document.getElementById("tar-tarea-descripcion").value,
    estado: document.getElementById("tar-tarea-estado").value,
    prioridad: document.getElementById("tar-tarea-prioridad").value,
    etiquetas: document.getElementById("tar-tarea-etiquetas").value,
    fecha_inicio: tarEpochInput(document.getElementById("tar-tarea-inicio").value),
    fecha_limite: tarEpochInput(document.getElementById("tar-tarea-limite").value),
    crear_recordatorio: document.getElementById("tar-tarea-recordatorio").checked,
    crear_evento: document.getElementById("tar-tarea-evento").checked,
  };
  // Editar una tarea que ya vive en un espacio archivado no debe reenviar el
  // espacio: el dominio sólo valida destinos al cambiar de espacio. Omitir el
  // campo conserva la pertenencia y permite actualizar el resto de la tarea.
  if (id && tarea && Number(tarea.espacio_id) === espacioId) {
    delete datos.espacio_id;
  }
  return datos;
}

function tarMostrarError(id, mensaje) {
  const nodo = document.getElementById(id);
  if (!nodo) return;
  nodo.textContent = mensaje || "";
  nodo.hidden = !mensaje;
}

function tarTipoIconoAdjunto(adjunto) {
  const mime = String(adjunto?.tipo_mime || "");
  const nombre = String(adjunto?.nombre || "");
  if (mime.startsWith("image/")) return "image";
  if (mime.includes("pdf")) return "document";
  if (/\.(xlsx?|csv)$/i.test(nombre)) return "blocks";
  if (/\.(pptx?)$/i.test(nombre)) return "calendarDays";
  if (/\.zip$/i.test(nombre)) return "archive";
  return "fileText";
}

function tarTextoHistorial(entrada) {
  const acciones = {
    creacion: "tar.historial.creacion",
    traslado: "tar.historial.traslado",
    fecha: "tar.historial.fecha",
    estado: "tar.historial.estado",
    traslado_espacio: "tar.historial.traslado_espacio",
  };
  return {
    accion: t(acciones[entrada.accion] || "tar.historial.accion"),
    detalle: entrada.detalle || "",
  };
}

function tarDetalleHtml(tarea) {
  const checklist = tarea.checklist || [];
  const anotaciones = tarea.anotaciones || [];
  const adjuntos = tarea.adjuntos || [];
  const historial = tarea.historial || [];
  const espacio = tarBuscarEspacio(tarea.espacio_id);
  const etiquetas = Array.isArray(tarea.etiquetas) ? tarea.etiquetas : [];
  const esReabrible = ["completada", "cancelada"].includes(tarea.estado);
  const accionEstado = esReabrible ? "reabrir-tarea" : "completar-tarea";
  const textoEstado = esReabrible
    ? t(tarea.estado === "cancelada" ? "tar.tarea.reactivar" : "tar.tarea.reabrir")
    : t("tar.tarea.completar");
  const limite = espacio?.fecha_limite_local
    ? `<p class="tar-hint">${icon("info")}${esc(t("tar.tarea.limite_espacio", { fecha: espacio.fecha_limite_local }))}</p>` : "";
  const exceso = tarea.supera_espacio
    ? `<p class="tar-hint is-overdue">${icon("triangleAlert")}${esc(t("tar.tarea.supera_espacio_detail", {
        fecha_espacio: tarFechaLegible(tarea.espacio_fecha_limite),
        fecha_tarea: tarFechaLegible(tarea.fecha_limite),
      }))}</p>` : "";

  const propiedades = [
    ["tar.tarea.espacio", tarea.espacio_nombre || t("tar.espacio.sin_nombre"), ""],
    ["tar.tarea.estado", tarTextoEstado(tarea.estado), ""],
    ["tar.tarea.prioridad", tarTextoPrioridad(tarea.prioridad),
      tarea.prioridad === "urgente" ? "is-overdue" : tarea.prioridad === "alta" ? "is-warning" : ""],
    ["tar.prop.inicio", tarea.fecha_inicio_local || t("tar.tarea.sin_fecha"), ""],
    ["tar.prop.limite",
      (tarea.fecha_limite_local || t("tar.tarea.sin_fecha")) +
      (tarea.hora_limite_local ? " · " + tarea.hora_limite_local : ""),
      tarea.vencida ? "is-overdue" : ""],
  ];

  return `
    <div class="tar-detail-overview">
      <div class="tar-detail-badges">
        <span class="tar-badge tar-state-${esc(tarea.estado)}">${esc(tarTextoEstado(tarea.estado))}</span>
        <span class="tar-badge tar-priority-${esc(tarea.prioridad)}">${esc(tarTextoPrioridad(tarea.prioridad))}</span>
        ${tarea.vencida ? `<span class="tar-badge is-overdue">${icon("triangleAlert")}${esc(t("tar.tarea.vencida"))}</span>` : ""}
        ${tarea.completada_en ? `<span class="tar-badge is-done">${icon("check")}${esc(t("tar.tarea.completada_el", { fecha: tarFechaLegible(tarea.completada_en) }))}</span>` : ""}
      </div>
      ${tarea.descripcion ? `<p class="tar-detail-description">${esc(tarea.descripcion)}</p>` : ""}
      ${etiquetas.length ? `<div class="tar-detail-tags">${etiquetas.map((etiqueta) => `<span>${esc(etiqueta)}</span>`).join("")}</div>` : ""}
      ${limite}
      ${exceso}
      <div class="tar-detail-actions">
        <button type="button" class="btn btn-primary btn-sm" data-tar-accion="${accionEstado}" data-id="${tarea.id}">
          ${icon(esReabrible ? "rotateCcw" : "check")}${esc(textoEstado)}
        </button>
        <button type="button" class="btn btn-outline btn-sm" data-tar-accion="editar-tarea-detalle" data-id="${tarea.id}">
          ${icon("pencil")}${esc(t("tar.tarea.editar"))}
        </button>
        <button type="button" class="btn-icon" data-tar-accion="menu-tarea" data-id="${tarea.id}"
          aria-haspopup="menu" aria-expanded="false" aria-controls="tar-menu"
          aria-label="${esc(t("tar.tarea.acciones"))}: ${esc(tarea.titulo)}">${icon("moreVertical")}</button>
      </div>
    </div>

    <div class="tar-detail-layout">
      <div class="tar-detail-main">
        <section class="tar-detail-section" aria-labelledby="tar-checklist-titulo">
          <div class="tar-section-head">
            <h3 id="tar-checklist-titulo">${esc(t("tar.checklist.titulo"))}</h3>
            <span>${esc(t("tar.checklist.progreso", { hechas: tarea.checklist_hechas || 0, total: tarea.checklist_total || 0 }))}</span>
          </div>
          ${checklist.length ? `<ul class="tar-checklist" role="list" data-id="${tarea.id}">${checklist.map((item, i) => `
            <li data-item-id="${item.id}">
              <label>
                <input type="checkbox" data-tar-accion="checklist-toggle" data-id="${item.id}" ${item.completado ? "checked" : ""}>
                <span><strong>${esc(item.texto)}</strong>${item.descripcion ? `<small>${esc(item.descripcion)}</small>` : ""}</span>
              </label>
              <button type="button" class="btn-icon" data-tar-accion="menu-checklist" data-id="${item.id}"
                data-indice="${i}" aria-haspopup="menu" aria-expanded="false" aria-controls="tar-menu"
                aria-label="${esc(t("tar.checklist.acciones"))}: ${esc(item.texto)}">${icon("moreVertical")}</button>
            </li>`).join("")}</ul>` : `<p class="tar-empty-line">${esc(t("tar.checklist.vacio"))}</p>`}
          <button type="button" class="btn btn-ghost btn-sm" data-tar-accion="checklist-nuevo">
            ${icon("plus")}${esc(t("tar.checklist.agregar"))}
          </button>
        </section>

        <section class="tar-detail-section" aria-labelledby="tar-anotaciones-titulo">
          <div class="tar-section-head">
            <h3 id="tar-anotaciones-titulo">${esc(t("tar.anotacion.titulo"))}</h3>
            <span>${anotaciones.length}</span>
          </div>
          ${anotaciones.length ? `<ol class="tar-anotaciones" role="list">${anotaciones.map((a) => `
            <li data-item-id="${a.id}">
              <div class="tar-note-copy">
                <p>${esc(a.texto)}</p>
                <small>${esc(tarFechaLegible(a.creado_en))}${a.actualizado_en !== a.creado_en ? " · " + esc(t("tar.anotacion.editado")) : ""}</small>
              </div>
              <button type="button" class="btn-icon" data-tar-accion="menu-anotacion" data-id="${a.id}"
                aria-haspopup="menu" aria-expanded="false" aria-controls="tar-menu"
                aria-label="${esc(t("tar.anotacion.acciones"))}">${icon("moreVertical")}</button>
            </li>`).join("")}</ol>` : `<p class="tar-empty-line">${esc(t("tar.anotacion.vacio"))}</p>`}
          <button type="button" class="btn btn-ghost btn-sm" data-tar-accion="anotacion-nueva">
            ${icon("plus")}${esc(t("tar.anotacion.agregar"))}
          </button>
        </section>

        <section class="tar-detail-section" aria-labelledby="tar-adjuntos-titulo">
          <div class="tar-section-head">
            <h3 id="tar-adjuntos-titulo">${esc(t("tar.adjunto.titulo"))}</h3>
            <span>${adjuntos.length}</span>
          </div>
          <button type="button" class="tar-dropzone" id="tar-zona-archivos" data-tar-accion="adjunto-seleccionar">
            <span class="tar-dropzone-icon" aria-hidden="true">${icon("paperclip")}</span>
            <span><strong>${esc(t("tar.adjunto.arrastrar_titulo"))}</strong><small>${esc(t("tar.adjunto.arrastrar_desc"))}</small></span>
          </button>
          <p class="tar-hint">${icon("info")}${esc(t("tar.adjunto.aviso"))}</p>
          ${adjuntos.length ? `<ul class="tar-adjuntos" role="list">${adjuntos.map((a) => `
            <li data-item-id="${a.id}">
              <span class="tar-adjunto-icon" aria-hidden="true">${icon(tarTipoIconoAdjunto(a))}</span>
              <div><strong>${esc(a.nombre)}</strong><small>${esc(a.tipo_mime)} · ${esc(tarTamano(a.tamano))} · ${esc(tarFechaLegible(a.creado_en))}</small></div>
              <div class="tar-adjunto-actions">
                <a class="btn-icon" href="/api/tareas/tareas/${tarea.id}/adjuntos/${a.id}/preview" target="_blank" rel="noopener"
                  aria-label="${esc(t("tar.adjunto.preview_nombre", { nombre: a.nombre }))}">${icon("eye")}</a>
                <a class="btn-icon" href="/api/tareas/tareas/${tarea.id}/adjuntos/${a.id}/descargar" download
                  aria-label="${esc(t("tar.adjunto.descargar_nombre", { nombre: a.nombre }))}">${icon("download")}</a>
                <button type="button" class="btn-icon is-danger" data-tar-accion="menu-adjunto" data-id="${a.id}"
                  aria-haspopup="menu" aria-expanded="false" aria-controls="tar-menu"
                  aria-label="${esc(t("tar.adjunto.acciones"))}: ${esc(a.nombre)}">${icon("moreVertical")}</button>
              </div>
            </li>`).join("")}</ul>` : `<p class="tar-empty-line">${esc(t("tar.adjunto.vacio"))}</p>`}
        </section>
      </div>

      <aside class="tar-detail-side" aria-label="${esc(t("tar.tarea.propiedades"))}">
        <section class="tar-detail-section" aria-labelledby="tar-propiedades-titulo">
          <div class="tar-section-head">
            <h3 id="tar-propiedades-titulo">${esc(t("tar.tarea.propiedades"))}</h3>
          </div>
          <dl class="tar-props">
            ${propiedades.map(([clave, valor, clase]) => `
              <div${clase ? ` class="${clase}"` : ""}>
                <dt>${esc(t(clave))}</dt>
                <dd>${esc(valor)}</dd>
              </div>`).join("")}
          </dl>
        </section>

        <section class="tar-detail-section" aria-labelledby="tar-vinculos-titulo">
          <div class="tar-section-head"><h3 id="tar-vinculos-titulo">${esc(t("tar.vinculos"))}</h3></div>
          ${tarea.recordatorio_id || tarea.agenda_evento_id
            ? `<ul class="tar-vinculos" role="list">
                ${tarea.recordatorio_id ? `<li>${icon("bell")}<span>${esc(t("tar.vinculos.recordatorio"))}</span><strong>#${esc(tarea.recordatorio_id)}</strong></li>` : ""}
                ${tarea.agenda_evento_id ? `<li>${icon("calendarDays")}<span>${esc(t("tar.vinculos.agenda"))}</span><strong>#${esc(tarea.agenda_evento_id)}</strong></li>` : ""}
              </ul>`
            : `<p class="tar-empty-line">${esc(t("tar.vinculos.ninguno"))}</p>`}
        </section>

        <section class="tar-detail-section" aria-labelledby="tar-historial-titulo">
          <div class="tar-section-head"><h3 id="tar-historial-titulo">${esc(t("tar.historial"))}</h3></div>
          ${historial.length ? `<ol class="tar-historial" role="list">${historial.map((h) => {
            const texto = tarTextoHistorial(h);
            return `<li><time>${esc(tarFechaLegible(h.creado_en))}</time><span>${esc(texto.accion)}</span>${texto.detalle ? `<small>${esc(texto.detalle)}</small>` : ""}</li>`;
          }).join("")}</ol>`
            : `<p class="tar-empty-line">${esc(t("tar.historial.vacio"))}</p>`}
        </section>
      </aside>
    </div>`;
}

async function tarRecargarDetalle(id, mensaje) {
  const contenido = document.getElementById("tar-detalle-contenido");
  if (!contenido) return;
  const respuesta = await api("/tareas/tareas/" + encodeURIComponent(id));
  tarEstado.tarea = respuesta.tarea;
  contenido.innerHTML = tarDetalleHtml(respuesta.tarea);
  document.getElementById("tar-detalle-titulo").textContent = respuesta.tarea.titulo;
  document.getElementById("tar-detalle-subtitulo").textContent = t("tar.tarea.detalle_subtitulo", {
    espacio: respuesta.tarea.espacio_nombre || t("tar.espacio.sin_nombre"),
    id: respuesta.tarea.id,
  });
  const estado = document.getElementById("tar-detalle-estado");
  if (estado && mensaje) estado.textContent = mensaje;
}

async function tarAbrirDetalle(id) {
  const dialog = document.getElementById("tar-dialog-detalle");
  const contenido = document.getElementById("tar-detalle-contenido");
  if (!dialog || !contenido) return;
  contenido.innerHTML = `${cargandoSkeleton()}${skeletonLista(3)}`;
  prodPrepararFocoInicial(dialog, null);
  prodAbrirDialogo(dialog);
  try {
    await tarRecargarDetalle(id);
  } catch (error) {
    contenido.innerHTML = `<div class="tar-load-error" role="alert">${icon("triangleAlert")}<div><strong>${esc(t("tar.error"))}</strong><p>${esc(tError(error?.message || t("tar.error")))}</p></div></div>`;
  }
}

async function tarCerrarDetalleSiCorresponde(id) {
  const dialog = document.getElementById("tar-dialog-detalle");
  if (dialog?.open && String(tarEstado.tarea?.id) === String(id)) prodCerrarDialogo(dialog);
}

async function tarEliminarTarea(id) {
  const tarea = tarBuscarTarea(id);
  const ok = await confirmarAccion({
    titulo: t("tar.tarea.eliminar_titulo"),
    mensaje: t("tar.tarea.eliminar_detalle"),
    confirmar: t("tar.tarea.eliminar"),
    peligro: true,
    esperaSegundos: 3,
    icono: "trash",
  });
  if (!ok) return;
  try {
    await api("/tareas/tareas/" + encodeURIComponent(id), { method: "DELETE" });
    await tarCerrarDetalleSiCorresponde(id);
    toast(t("tar.tarea.eliminada") + (tarea?.titulo ? " · " + tarea.titulo : ""));
    await tarCargar();
  } catch (error) {
    toast(tError(error.message || t("tar.error")), true);
  }
}

async function tarEliminarEspacio(id) {
  const espacio = tarBuscarEspacio(id);
  if (!espacio) return;
  if (espacio.total) {
    tarAbrirTraslado(espacio);
    return;
  }
  const ok = await confirmarAccion({
    titulo: t("tar.espacio.eliminar_titulo"),
    mensaje: t("tar.espacio.eliminar_detalle"),
    confirmar: t("tar.espacio.eliminar_confirmar"),
    peligro: true,
    esperaSegundos: 3,
    icono: "trash",
  });
  if (!ok) return;
  try {
    await api("/tareas/espacios/" + encodeURIComponent(id), { method: "DELETE" });
    toast(t("tar.espacio.eliminada") + " · " + espacio.nombre);
    if (String(tarEstado.espacioId) === String(id)) {
      tarEstado.vista = "espacios";
      tarEstado.espacioId = null;
      tarEstado.espacio = null;
    }
    await tarCargar();
  } catch (error) {
    toast(tError(error.message || t("tar.error")), true);
  }
}

function tarAbrirTraslado(espacio, error) {
  const dialog = document.getElementById("tar-dialog-traslado");
  if (!dialog) return;
  const candidatos = tarEstado.espacios.filter((e) =>
    !e.archivado && Number(e.id) !== Number(espacio.id));
  const selector = document.getElementById("tar-traslado-destino");
  selector.innerHTML = `<option value="">—</option>` + candidatos.map((e) =>
    `<option value="${e.id}">${esc(e.nombre)}</option>`).join("");
  selector.dataset.espacio = String(espacio.id);
  tarMostrarError("tar-traslado-error", error || "");
  prodPrepararFocoInicial(dialog, selector);
  prodAbrirDialogo(dialog);
}

async function tarSubirArchivos(archivos) {
  const id = tarEstado.tarea?.id;
  const lista = archivos ? [...archivos] : [];
  if (!id || !lista.length) return;
  const estado = document.getElementById("tar-detalle-estado");
  if (estado) estado.textContent = t("tar.adjunto.subiendo");
  const datos = new FormData();
  lista.forEach((archivo) => datos.append("archivos", archivo));
  try {
    const headers = new Headers();
    if (serviciosCsrfToken) headers.set("X-CSRF-Token", serviciosCsrfToken);
    const respuesta = await fetch("/api/tareas/tareas/" + encodeURIComponent(id) + "/adjuntos", {
      method: "POST",
      body: datos,
      headers,
      credentials: "same-origin",
    });
    const cuerpo = await respuesta.json().catch(() => ({}));
    const emitido = respuesta.headers.get("X-CSRF-Token");
    if (emitido) serviciosCsrfToken = emitido;
    if (!respuesta.ok) {
      throw new Error(cuerpo.error || cuerpo.errores?.[0]?.error || t("tar.error"));
    }
    if (cuerpo.errores?.length) toast(cuerpo.errores.map((e) => e.error).join(" · "), true);
    await tarRecargarDetalle(id, t("tar.adjunto.subida"));
    await tarCargar();
  } catch (error) {
    if (estado) estado.textContent = "";
    toast(tError(error.message || t("tar.error")), true);
  }
}

function tarAbrirFiltros() {
  const panel = document.getElementById("tar-filtros-panel");
  const boton = document.getElementById("tar-filtros-boton");
  if (!panel || !boton) return;
  // El panel trabaja sobre un borrador: cerrar con Escape o con un clic fuera
  // descarta los cambios todavía no aplicados, igual que un diálogo de filtros.
  tarSincronizarFiltrosUi();
  // El panel se posiciona con cálculo propio: el anclaje CSS del navegador
  // puede dejar el panel sobre el disparador cuando el alto disponible no
  // alcanza, así que las coordenadas se resuelven siempre en JS.
  panel.style.left = "";
  panel.style.top = "";
  if (typeof panel.showPopover === "function") {
    if (!panel.matches(":popover-open")) {
      panel.showPopover();
    }
  } else {
    panel.hidden = false;
    panel.classList.add("is-open");
  }
  boton.setAttribute("aria-expanded", "true");
  requestAnimationFrame(() => {
    tarPosicionarFiltros(panel, boton);
    if (panel.matches(":popover-open") || !panel.hidden) panel.focus({ preventScroll: true });
  });
}

function tarCerrarFiltros() {
  const panel = document.getElementById("tar-filtros-panel");
  const boton = document.getElementById("tar-filtros-boton");
  if (!panel) return;
  const estabaAbierto = panel.matches(":popover-open") || !panel.hidden;
  if (typeof panel.hidePopover === "function") {
    if (panel.matches(":popover-open")) panel.hidePopover();
  } else {
    panel.hidden = true;
    panel.classList.remove("is-open");
  }
  boton?.setAttribute("aria-expanded", "false");
  // El foco vuelve al disparador: si no, un teclado se queda en el cuerpo tras
  // cerrar el panel y pierde el punto de partida.
  if (estabaAbierto && boton) boton.focus({ preventScroll: true });
}

function tarAplicarFiltros() {
  const estado = document.getElementById("tar-estado-filtro");
  const prioridad = document.getElementById("tar-prioridad-filtro");
  const fecha = document.getElementById("tar-fecha-filtro");
  const espacio = document.getElementById("tar-espacio-filtro");
  const desde = document.getElementById("tar-desde");
  const hasta = document.getElementById("tar-hasta");
  const archivadas = document.getElementById("tar-archivadas");
  if (!estado || !prioridad || !fecha || !espacio || !desde || !hasta || !archivadas) return;

  const filtros = {
    ...tarEstado.filtros,
    estado: estado.value,
    prioridad: prioridad.value,
    fecha: fecha.value,
    espacio_id: espacio.value,
    desde: fecha.value === "rango" ? desde.value : "",
    hasta: fecha.value === "rango" ? hasta.value : "",
    archivadas: archivadas.checked,
  };
  tarEstado.filtros = filtros;
  if (tarEstado.vista === "espacios" &&
      ["estado", "prioridad", "fecha", "espacio_id"].some((clave) => filtros[clave])) {
    tarEstado.origenBusqueda = "espacios";
    tarEstado.vista = "buscar";
  }
  tarCerrarFiltros();
  tarCargar();
}

function tarPosicionarFiltros(panel, boton) {
  if (!panel || !boton) return;
  // Con anclaje CSS el navegador resuelve la posición y sus volteos: calcular
  // coordenadas a mano sólo introduce casos mal resueltos.
  if (CSS.supports?.("position-area: block-end") && CSS.supports?.("anchor-name: --tar-filter-anchor")) return;
  const margen = 8;
  const separacion = 6;
  const ancla = boton.getBoundingClientRect();
  if (!ancla || !ancla.width) return;

  const espacioAbajo = Math.max(0, window.innerHeight - ancla.bottom - separacion - margen);
  const espacioArriba = Math.max(0, ancla.top - separacion - margen);
  const debajo = espacioAbajo >= espacioArriba;

  // Alto natural del panel: se mide sin límite para saber si hace falta scroll.
  panel.style.maxHeight = "";
  const natural = panel.getBoundingClientRect().height;
  const ancho = panel.getBoundingClientRect().width;
  if (!natural || !ancho) return;

  // El panel se limita al hueco disponible y su cuerpo conserva el scroll.
  const alto = Math.max(160, Math.min(natural, debajo ? espacioAbajo : espacioArriba));
  panel.style.maxHeight = alto + "px";

  const altoReal = panel.getBoundingClientRect().height;
  // El borde derecho del panel sigue al disparador, siempre dentro del viewport.
  const left = Math.max(margen, Math.min(
    ancla.right - ancho,
    window.innerWidth - ancho - margen
  ));
  let top = debajo ? ancla.bottom + separacion : ancla.top - separacion - altoReal;
  if (altoReal > espacioAbajo && altoReal > espacioArriba) {
    top = Math.max(margen, Math.min(top, window.innerHeight - altoReal - margen));
  }
  panel.style.left = Math.round(left) + "px";
  panel.style.top = Math.round(top) + "px";
}

function tarFiltrosReposicionar() {
  const panel = document.getElementById("tar-filtros-panel");
  const boton = document.getElementById("tar-filtros-boton");
  if (!panel || !boton) return;
  if (panel.matches(":popover-open") || !panel.hidden) tarPosicionarFiltros(panel, boton);
}

function tarLimpiarFiltros() {
  tarEstado.filtros = tarFiltrosVacios();
  if (tarEstado.vista === "buscar") tarEstado.vista = tarEstado.origenBusqueda || "espacios";
  tarSincronizarFiltrosUi();
  tarCargar();
}

function tarQuitarFiltro(clave) {
  if (!clave) return;
  if (clave === "q") {
    tarEstado.filtros.q = "";
    if (tarEstado.vista === "buscar" && !tarEstado.filtros.espacio_id) {
      tarEstado.vista = tarEstado.origenBusqueda || "espacios";
    }
  } else if (clave === "archivadas") {
    tarEstado.filtros.archivadas = false;
  } else {
    tarEstado.filtros[clave] = "";
    if (clave === "fecha") {
      tarEstado.filtros.desde = "";
      tarEstado.filtros.hasta = "";
    }
  }
  tarSincronizarFiltrosUi();
  tarCargar();
}

function tarProgramarBusqueda() {
  clearTimeout(tarEstado.buscador);
  tarEstado.buscador = setTimeout(() => {
    if (tarEstado.vista === "espacios" && tarEstado.filtros.q.trim()) {
      tarEstado.origenBusqueda = "espacios";
      tarEstado.vista = "buscar";
    } else if (tarEstado.vista === "buscar" && !tarEstado.filtros.q.trim()) {
      tarEstado.vista = tarEstado.origenBusqueda || "espacios";
    }
    tarCargar();
  }, 280);
}

function tarBuscarAhora() {
  clearTimeout(tarEstado.buscador);
  if (tarEstado.vista === "espacios" && tarEstado.filtros.q.trim()) {
    tarEstado.origenBusqueda = "espacios";
    tarEstado.vista = "buscar";
  } else if (tarEstado.vista === "buscar" && !tarEstado.filtros.q.trim()) {
    tarEstado.vista = tarEstado.origenBusqueda || "espacios";
  }
  tarCargar();
}

function tarBloquearFormulario(form, bloqueado) {
  if (!form) return;
  form.dataset.tarBusy = bloqueado ? "1" : "0";
  form.setAttribute("aria-busy", bloqueado ? "true" : "false");
  form.querySelectorAll('button[type="submit"]').forEach((boton) => {
    boton.disabled = bloqueado;
  });
}

async function tarGuardarEspacio(form) {
  if (form.dataset.tarBusy === "1") return;
  const nombre = document.getElementById("tar-espacio-nombre");
  if (!nombre.value.trim()) {
    tarMostrarError("tar-espacio-nombre-error", t("tar.espacio.nombre_requerido"));
    nombre.setAttribute("aria-invalid", "true");
    nombre.focus();
    return;
  }
  const id = form.dataset.id;
  tarBloquearFormulario(form, true);
  tarMostrarError("tar-espacio-error", "");
  try {
    await api("/tareas/espacios" + (id ? "/" + encodeURIComponent(id) : ""), {
      method: id ? "PUT" : "POST",
      body: tarDatosFormEspacio(),
    });
    prodCerrarDialogo(document.getElementById("tar-dialog-espacio"));
    toast(t("tar.espacio.guardada"));
    if (id && String(tarEstado.espacioId) === String(id)) tarEstado.espacio = null;
    await tarCargar();
  } catch (error) {
    const mensaje = tError(error.message || t("tar.error"));
    tarMostrarError("tar-espacio-error", mensaje);
    toast(mensaje, true);
  } finally {
    tarBloquearFormulario(form, false);
  }
}

async function tarGuardarTarea(form) {
  if (form.dataset.tarBusy === "1") return;
  const titulo = document.getElementById("tar-tarea-titulo");
  const espacio = document.getElementById("tar-tarea-espacio");
  if (!titulo.value.trim()) {
    tarMostrarError("tar-tarea-titulo-error", t("tar.tarea.titulo_requerido"));
    titulo.setAttribute("aria-invalid", "true");
    titulo.focus();
    return;
  }
  if (!espacio.value) {
    tarMostrarError("tar-tarea-espacio-error", t("tar.tarea.espacio_requerido"));
    espacio.setAttribute("aria-invalid", "true");
    espacio.focus();
    return;
  }
  const inicio = tarEpochInput(document.getElementById("tar-tarea-inicio").value);
  const limite = tarEpochInput(document.getElementById("tar-tarea-limite").value);
  if (inicio && limite && inicio > limite) {
    tarMostrarError("tar-tarea-error", t("tar.tarea.fechas_orden"));
    document.getElementById("tar-tarea-inicio").focus();
    return;
  }
  const id = form.dataset.id;
  tarBloquearFormulario(form, true);
  tarMostrarError("tar-tarea-error", "");
  try {
    await api("/tareas/tareas" + (id ? "/" + encodeURIComponent(id) : ""), {
      method: id ? "PUT" : "POST",
      body: tarDatosFormTarea(form),
    });
    prodCerrarDialogo(document.getElementById("tar-dialog-tarea"));
    toast(t("tar.tarea.guardada"));
    await tarCargar();
  } catch (error) {
    const mensaje = tError(error.message || t("tar.error"));
    tarMostrarError("tar-tarea-error", mensaje);
    toast(mensaje, true);
  } finally {
    tarBloquearFormulario(form, false);
  }
}

async function tarGuardarPaso(form) {
  if (form.dataset.tarBusy === "1") return;
  const texto = document.getElementById("tar-paso-texto");
  if (!texto.value.trim()) {
    tarMostrarError("tar-paso-texto-error", t("tar.checklist.texto_requerido"));
    texto.setAttribute("aria-invalid", "true");
    texto.focus();
    return;
  }
  const id = form.dataset.id;
  const tareaId = tarEstado.tarea?.id;
  if (!tareaId) return;
  tarBloquearFormulario(form, true);
  tarMostrarError("tar-paso-error", "");
  try {
    await api("/tareas/tareas/" + tareaId + "/checklist" + (id ? "/" + encodeURIComponent(id) : ""), {
      method: id ? "PUT" : "POST",
      body: {
        texto: texto.value,
        descripcion: document.getElementById("tar-paso-descripcion").value,
      },
    });
    prodCerrarDialogo(document.getElementById("tar-dialog-paso"));
    toast(t("tar.checklist.guardado"));
    await tarRecargarDetalle(tareaId);
    await tarCargar();
  } catch (error) {
    const mensaje = tError(error.message || t("tar.error"));
    tarMostrarError("tar-paso-error", mensaje);
    toast(mensaje, true);
  } finally {
    tarBloquearFormulario(form, false);
  }
}

async function tarGuardarAnotacion(form) {
  if (form.dataset.tarBusy === "1") return;
  const texto = document.getElementById("tar-anotacion-texto");
  if (!texto.value.trim()) {
    tarMostrarError("tar-anotacion-texto-error", t("tar.anotacion.texto_requerido"));
    texto.setAttribute("aria-invalid", "true");
    texto.focus();
    return;
  }
  const id = form.dataset.id;
  const tareaId = tarEstado.tarea?.id;
  if (!tareaId) return;
  tarBloquearFormulario(form, true);
  tarMostrarError("tar-anotacion-error", "");
  try {
    await api("/tareas/tareas/" + tareaId + "/anotaciones" + (id ? "/" + encodeURIComponent(id) : ""), {
      method: id ? "PUT" : "POST",
      body: { texto: texto.value },
    });
    prodCerrarDialogo(document.getElementById("tar-dialog-anotacion"));
    toast(t("tar.anotacion.guardada"));
    await tarRecargarDetalle(tareaId);
    await tarCargar();
  } catch (error) {
    const mensaje = tError(error.message || t("tar.error"));
    tarMostrarError("tar-anotacion-error", mensaje);
    toast(mensaje, true);
  } finally {
    tarBloquearFormulario(form, false);
  }
}

async function tarGuardarTraslado(form) {
  if (form.dataset.tarBusy === "1") return;
  const selector = document.getElementById("tar-traslado-destino");
  const id = selector.dataset.espacio;
  if (!id || !selector.value) {
    tarMostrarError("tar-traslado-error", t("tar.espacio.trasladar_ayuda"));
    selector.focus();
    return;
  }
  tarBloquearFormulario(form, true);
  tarMostrarError("tar-traslado-error", "");
  try {
    await api("/tareas/espacios/" + encodeURIComponent(id) + "?trasladarA=" + encodeURIComponent(selector.value), {
      method: "DELETE",
    });
    prodCerrarDialogo(document.getElementById("tar-dialog-traslado"));
    toast(t("tar.espacio.eliminada"));
    tarEstado.vista = "espacios";
    tarEstado.espacioId = null;
    tarEstado.espacio = null;
    await tarCargar();
  } catch (error) {
    const mensaje = tError(error.message || t("tar.error"));
    tarMostrarError("tar-traslado-error", mensaje);
    toast(mensaje, true);
  } finally {
    tarBloquearFormulario(form, false);
  }
}

async function tarCambiarEstadoTarea(id, accion) {
  const tarea = tarBuscarTarea(id);
  try {
    if (accion === "completar-tarea") {
      await api("/tareas/tareas/" + encodeURIComponent(id) + "/completar", { method: "POST" });
      toast(t("tar.tarea.completada"));
    } else if (accion === "reabrir-tarea") {
      await api("/tareas/tareas/" + encodeURIComponent(id) + "/reabrir", { method: "POST" });
      toast(t(tarea?.estado === "cancelada" ? "tar.tarea.reactivada" : "tar.tarea.reabierta"));
    } else if (accion === "cancelar-tarea") {
      await api("/tareas/tareas/" + encodeURIComponent(id), { method: "PATCH", body: { estado: "cancelada" } });
      toast(t("tar.tarea.cancelada"));
    }
    if (String(tarEstado.tarea?.id) === String(id)) await tarRecargarDetalle(id);
    await tarCargar();
  } catch (error) {
    toast(tError(error.message || t("tar.error")), true);
  }
}

async function tarAccionEspacio(id, accion) {
  try {
    if (accion === "archivar-espacio" || accion === "restaurar-espacio") {
      const archivar = accion === "archivar-espacio";
      await api("/tareas/espacios/" + encodeURIComponent(id), {
        method: "PATCH",
        body: { archivada: archivar },
      });
      toast(t(archivar ? "tar.espacio.archivada" : "tar.espacio.restaurada"));
      await tarCargar();
    }
  } catch (error) {
    toast(tError(error.message || t("tar.error")), true);
  }
}

async function tarEliminarChecklist(id) {
  const ok = await confirmarAccion({
    mensaje: t("tar.checklist.eliminar"),
    confirmar: t("tar.checklist.eliminar"),
    peligro: true,
    icono: "trash",
  });
  if (!ok || !tarEstado.tarea?.id) return;
  try {
    await api("/tareas/tareas/" + tarEstado.tarea.id + "/checklist/" + encodeURIComponent(id), { method: "DELETE" });
    await tarRecargarDetalle(tarEstado.tarea.id);
    await tarCargar();
  } catch (error) {
    toast(tError(error.message || t("tar.error")), true);
  }
}

async function tarReordenarChecklist(id, direccion) {
  if (!tarEstado.tarea?.id) return;
  const items = [...(tarEstado.tarea?.checklist || [])];
  const indice = items.findIndex((x) => Number(x.id) === Number(id));
  const destino = indice + (direccion === "subir" ? -1 : 1);
  if (indice < 0 || destino < 0 || destino >= items.length) return;
  [items[indice], items[destino]] = [items[destino], items[indice]];
  try {
    await api("/tareas/tareas/" + tarEstado.tarea.id + "/checklist/reordenar", {
      method: "POST",
      body: { ids: items.map((x) => x.id) },
    });
    await tarRecargarDetalle(tarEstado.tarea.id);
  } catch (error) {
    toast(tError(error.message || t("tar.error")), true);
  }
}

async function tarEliminarAnotacion(id) {
  const ok = await confirmarAccion({
    mensaje: t("tar.anotacion.eliminar"),
    confirmar: t("tar.anotacion.eliminar"),
    peligro: true,
    icono: "trash",
  });
  if (!ok || !tarEstado.tarea?.id) return;
  try {
    await api("/tareas/tareas/" + tarEstado.tarea.id + "/anotaciones/" + encodeURIComponent(id), { method: "DELETE" });
    await tarRecargarDetalle(tarEstado.tarea.id);
    await tarCargar();
  } catch (error) {
    toast(tError(error.message || t("tar.error")), true);
  }
}

async function tarEliminarAdjunto(id) {
  const ok = await confirmarAccion({
    titulo: t("tar.adjunto.eliminar_titulo"),
    mensaje: t("tar.adjunto.eliminar_detalle"),
    confirmar: t("tar.adjunto.eliminar_confirmar"),
    peligro: true,
    icono: "trash",
  });
  if (!ok || !tarEstado.tarea?.id) return;
  try {
    await api("/tareas/tareas/" + tarEstado.tarea.id + "/adjuntos/" + encodeURIComponent(id), { method: "DELETE" });
    await tarRecargarDetalle(tarEstado.tarea.id);
    await tarCargar();
  } catch (error) {
    toast(tError(error.message || t("tar.error")), true);
  }
}

function tarAbrirMenuEspacio(boton, id) {
  const menu = document.getElementById("tar-menu");
  const espacio = tarBuscarEspacio(id);
  if (!menu || !espacio) return;
  prodMenuAbrir(menu, boton, [
    { texto: t("tar.espacio.abrir"), icono: "chevronRight", accion: () => tarIrAEspacio(id) },
    { texto: t("tar.espacio.editar"), icono: "pencil", accion: () => tarAbrirEditorEspacio(id) },
    {
      texto: t(espacio.archivado ? "tar.espacio.restaurar" : "tar.espacio.archivar"),
      icono: espacio.archivado ? "rotateCcw" : "archive",
      accion: () => tarAccionEspacio(id, espacio.archivado ? "restaurar-espacio" : "archivar-espacio"),
    },
    { texto: t("tar.espacio.eliminar"), icono: "trash", peligro: true, accion: () => tarEliminarEspacio(id) },
  ]);
}

function tarAbrirMenuTarea(boton, id) {
  const menu = document.getElementById("tar-menu");
  const tarea = tarBuscarTarea(id);
  if (!menu || !tarea) return;
  const esReabrible = ["completada", "cancelada"].includes(tarea.estado);
  const acciones = [
    { texto: t("tar.tarea.detalle"), icono: "eye", accion: () => tarAbrirDetalle(id) },
    { texto: t("tar.tarea.editar"), icono: "pencil", accion: () => tarAbrirTarea(id) },
  ];
  if (!esReabrible) {
    acciones.push({ texto: t("tar.tarea.completar"), icono: "circleCheck", accion: () => tarCambiarEstadoTarea(id, "completar-tarea") });
    if (tarea.estado !== "cancelada") {
      acciones.push({ texto: t("tar.tarea.cancelar"), icono: "ban", accion: () => tarCambiarEstadoTarea(id, "cancelar-tarea") });
    }
  } else {
    acciones.push({
      texto: t(tarea.estado === "cancelada" ? "tar.tarea.reactivar" : "tar.tarea.reabrir"),
      icono: "rotateCcw",
      accion: () => tarCambiarEstadoTarea(id, "reabrir-tarea"),
    });
  }
  acciones.push({ texto: t("tar.tarea.eliminar"), icono: "trash", peligro: true, accion: () => tarEliminarTarea(id) });
  prodMenuAbrir(menu, boton, acciones);
}

function tarAbrirMenuChecklist(boton, id, indice) {
  const menu = document.getElementById("tar-menu");
  const items = tarEstado.tarea?.checklist || [];
  if (!menu) return;
  const acciones = [
    { texto: t("tar.checklist.editar"), icono: "pencil", accion: () => tarEditarPaso(items.find((x) => Number(x.id) === Number(id))) },
    { texto: t("tar.checklist.subir"), icono: "chevronUp", deshabilitado: Number(indice) === 0, accion: () => tarReordenarChecklist(id, "subir") },
    { texto: t("tar.checklist.bajar"), icono: "chevronDown", deshabilitado: Number(indice) === items.length - 1, accion: () => tarReordenarChecklist(id, "bajar") },
    { texto: t("tar.checklist.eliminar"), icono: "trash", peligro: true, accion: () => tarEliminarChecklist(id) },
  ];
  prodMenuAbrir(menu, boton, acciones);
}

function tarAbrirMenuAnotacion(boton, id) {
  const menu = document.getElementById("tar-menu");
  const anotacion = (tarEstado.tarea?.anotaciones || []).find((x) => Number(x.id) === Number(id));
  if (!menu) return;
  prodMenuAbrir(menu, boton, [
    { texto: t("tar.anotacion.editar"), icono: "pencil", accion: () => tarEditarAnotacion(anotacion) },
    { texto: t("tar.anotacion.eliminar"), icono: "trash", peligro: true, accion: () => tarEliminarAnotacion(id) },
  ]);
}

function tarAbrirMenuAdjunto(boton, id) {
  const menu = document.getElementById("tar-menu");
  const adjunto = (tarEstado.tarea?.adjuntos || []).find((x) => Number(x.id) === Number(id));
  if (!menu || !adjunto || !tarEstado.tarea?.id) return;
  prodMenuAbrir(menu, boton, [
    {
      texto: t("tar.adjunto.preview"),
      icono: "eye",
      accion: () => window.open(`/api/tareas/tareas/${tarEstado.tarea.id}/adjuntos/${adjunto.id}/preview`, "_blank", "noopener"),
    },
    {
      texto: t("tar.adjunto.descargar"),
      icono: "download",
      accion: () => {
        const enlace = document.createElement("a");
        enlace.href = `/api/tareas/tareas/${tarEstado.tarea.id}/adjuntos/${adjunto.id}/descargar`;
        enlace.download = adjunto.nombre || "";
        enlace.click();
      },
    },
    { texto: t("tar.adjunto.eliminar"), icono: "trash", peligro: true, accion: () => tarEliminarAdjunto(id) },
  ]);
}

function tarInstalarEventos() {
  const root = document.getElementById("prod-view");
  if (!root || root.dataset.tarEventos === "1") return;
  root.dataset.tarEventos = "1";

  root.addEventListener("click", async (ev) => {
    const cerrar = ev.target.closest("[data-tar-cerrar]");
    if (cerrar) {
      prodCerrarDialogo(document.getElementById(cerrar.getAttribute("data-tar-cerrar")));
      return;
    }
    const boton = ev.target.closest("[data-tar-accion]");
    if (!boton) return;
    const accion = boton.getAttribute("data-tar-accion");
    const id = boton.getAttribute("data-id");
    try {
      if (accion === "filtros-abrir") {
        tarAbrirFiltros();
      } else if (accion === "filtros-cerrar") {
        tarCerrarFiltros();
      } else if (accion === "filtros-aplicar") {
        tarAplicarFiltros();
      } else if (accion === "limpiar-filtros") {
        tarLimpiarFiltros();
        tarCerrarFiltros();
      } else if (accion === "quitar-filtro") {
        tarQuitarFiltro(boton.getAttribute("data-clave"));
      } else if (accion === "crear-espacio") {
        tarAbrirEditorEspacio();
      } else if (accion === "crear-tarea") {
        tarAbrirTarea(null, tarEstado.vista === "espacio" ? tarEstado.espacioId : null);
      } else if (accion === "abrir-espacio") {
        await tarIrAEspacio(id);
      } else if (accion === "volver") {
        await tarVolverAEspacios();
      } else if (accion === "menu-espacio") {
        tarAbrirMenuEspacio(boton, id);
      } else if (accion === "menu-tarea") {
        tarAbrirMenuTarea(boton, id);
      } else if (accion === "menu-checklist") {
        tarAbrirMenuChecklist(boton, id, boton.getAttribute("data-indice"));
      } else if (accion === "menu-anotacion") {
        tarAbrirMenuAnotacion(boton, id);
      } else if (accion === "menu-adjunto") {
        tarAbrirMenuAdjunto(boton, id);
      } else if (accion === "editar-espacio") {
        tarAbrirEditorEspacio(id);
      } else if (accion === "archivar-espacio" || accion === "restaurar-espacio") {
        await tarAccionEspacio(id, accion);
      } else if (accion === "eliminar-espacio") {
        await tarEliminarEspacio(id);
      } else if (accion === "abrir-tarea") {
        await tarAbrirDetalle(id);
      } else if (accion === "editar-tarea" || accion === "editar-tarea-detalle") {
        prodCerrarDialogo(document.getElementById("tar-dialog-detalle"));
        setTimeout(() => tarAbrirTarea(id), 0);
      } else if (accion === "completar-tarea" || accion === "reabrir-tarea" || accion === "cancelar-tarea") {
        await tarCambiarEstadoTarea(id, accion);
      } else if (accion === "eliminar-tarea") {
        await tarEliminarTarea(id);
      } else if (accion === "checklist-nuevo") {
        tarEditarPaso(null);
      } else if (accion === "checklist-editar") {
        tarEditarPaso((tarEstado.tarea?.checklist || []).find((x) => Number(x.id) === Number(id)));
      } else if (accion === "checklist-eliminar") {
        await tarEliminarChecklist(id);
      } else if (accion === "checklist-subir" || accion === "checklist-bajar") {
        await tarReordenarChecklist(id, accion === "checklist-subir" ? "subir" : "bajar");
      } else if (accion === "anotacion-nueva") {
        tarEditarAnotacion(null);
      } else if (accion === "anotacion-editar") {
        tarEditarAnotacion((tarEstado.tarea?.anotaciones || []).find((x) => Number(x.id) === Number(id)));
      } else if (accion === "anotacion-eliminar") {
        await tarEliminarAnotacion(id);
      } else if (accion === "adjunto-seleccionar") {
        document.getElementById("tar-archivo-input")?.click();
      } else if (accion === "adjunto-eliminar") {
        await tarEliminarAdjunto(id);
      } else if (accion === "reintentar") {
        await tarCargar({ inicial: true });
      }
    } catch (error) {
      console.error("[tareas]", error);
      toast(tError(error?.message || t("tar.error")), true);
    }
  });

  root.addEventListener("submit", async (ev) => {
    const form = ev.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (!form.id.startsWith("tar-form-")) return;
    ev.preventDefault();
    if (form.id === "tar-form-busqueda") {
      tarBuscarAhora();
    } else if (form.id === "tar-form-espacio") {
      await tarGuardarEspacio(form);
    } else if (form.id === "tar-form-tarea") {
      await tarGuardarTarea(form);
    } else if (form.id === "tar-form-paso") {
      await tarGuardarPaso(form);
    } else if (form.id === "tar-form-anotacion") {
      await tarGuardarAnotacion(form);
    } else if (form.id === "tar-form-traslado") {
      await tarGuardarTraslado(form);
    }
  });

  root.addEventListener("input", (ev) => {
    const entrada = ev.target;
    if (entrada.id === "tar-buscar") {
      tarEstado.filtros.q = entrada.value;
      tarProgramarBusqueda();
    }
  });

  root.addEventListener("change", async (ev) => {
    const entrada = ev.target;
    if (entrada.id === "tar-archivo-input") {
      await tarSubirArchivos(entrada.files);
      entrada.value = "";
      return;
    }
    if (entrada.name === "icono-opcion") {
      document.getElementById("tar-espacio-icono").value = entrada.value;
      return;
    }
    if (entrada.name === "color-opcion") {
      document.getElementById("tar-espacio-color").value = entrada.value;
      return;
    }
    if (entrada.matches('[data-tar-accion="checklist-toggle"]')) {
      if (!tarEstado.tarea?.id) return;
      const item = (tarEstado.tarea.checklist || []).find((x) => Number(x.id) === Number(entrada.getAttribute("data-id")));
      try {
        await api("/tareas/tareas/" + tarEstado.tarea.id + "/checklist/" + entrada.getAttribute("data-id"), {
          method: "PATCH",
          body: { completado: !item?.completado },
        });
        await tarRecargarDetalle(tarEstado.tarea.id);
        await tarCargar();
      } catch (error) {
        entrada.checked = !!item?.completado;
        toast(tError(error.message || t("tar.error")), true);
      }
      return;
    }

    const controlesFiltro = new Set([
      "tar-estado-filtro",
      "tar-prioridad-filtro",
      "tar-fecha-filtro",
      "tar-espacio-filtro",
      "tar-desde",
      "tar-hasta",
      "tar-archivadas",
    ]);
    if (!controlesFiltro.has(entrada.id)) return;
    if (entrada.id === "tar-fecha-filtro") {
      const rango = document.getElementById("tar-rango");
      if (rango) rango.hidden = entrada.value !== "rango";
      // El panel crece al mostrar el rango: se recoloca para no tapar el disparador.
      requestAnimationFrame(tarFiltrosReposicionar);
    }
    // Los demás cambios viven en el borrador del panel hasta pulsar Aplicar.
  });

  root.addEventListener("dragover", (ev) => {
    const zona = ev.target.closest("#tar-zona-archivos");
    if (!zona) return;
    ev.preventDefault();
    zona.classList.add("is-arrastrando");
  });
  root.addEventListener("dragleave", (ev) => {
    ev.target.closest("#tar-zona-archivos")?.classList.remove("is-arrastrando");
  });
  root.addEventListener("drop", (ev) => {
    const zona = ev.target.closest("#tar-zona-archivos");
    if (!zona) return;
    ev.preventDefault();
    zona.classList.remove("is-arrastrando");
    tarSubirArchivos(ev.dataTransfer?.files);
  });
}

function tarEditarPaso(item) {
  const dialog = document.getElementById("tar-dialog-paso");
  const form = document.getElementById("tar-form-paso");
  if (!dialog || !form || !tarEstado.tarea) return;
  form.dataset.id = item ? String(item.id) : "";
  document.getElementById("tar-paso-titulo").textContent = t(item ? "tar.checklist.editar" : "tar.checklist.agregar");
  document.getElementById("tar-paso-texto").value = item?.texto || "";
  document.getElementById("tar-paso-descripcion").value = item?.descripcion || "";
  tarMostrarError("tar-paso-texto-error", "");
  tarMostrarError("tar-paso-error", "");
  prodPrepararFocoInicial(dialog, document.getElementById("tar-paso-texto"));
  prodAbrirDialogo(dialog);
}

function tarEditarAnotacion(item) {
  const dialog = document.getElementById("tar-dialog-anotacion");
  const form = document.getElementById("tar-form-anotacion");
  if (!dialog || !form || !tarEstado.tarea) return;
  form.dataset.id = item ? String(item.id) : "";
  document.getElementById("tar-anotacion-titulo").textContent = t(item ? "tar.anotacion.editar" : "tar.anotacion.agregar");
  document.getElementById("tar-anotacion-texto").value = item?.texto || "";
  tarMostrarError("tar-anotacion-texto-error", "");
  tarMostrarError("tar-anotacion-error", "");
  prodPrepararFocoInicial(dialog, document.getElementById("tar-anotacion-texto"));
  prodAbrirDialogo(dialog);
}

function tarConectarControles() {
  const menu = document.getElementById("tar-menu");
  if (menu) prodMenuConectar(menu);
  const panel = document.getElementById("tar-filtros-panel");
  const boton = document.getElementById("tar-filtros-boton");
  if (panel && boton && panel.dataset.tarConectado !== "1") {
    panel.dataset.tarConectado = "1";
    panel.addEventListener("toggle", (ev) => {
      boton.setAttribute("aria-expanded", ev.newState === "open" ? "true" : "false");
    });
  }
  // El panel sigue al disparador si la ventana cambia de tamaño o la vista
  // se desplaza mientras está abierto.
  if (!tarFiltrosPosicionVinculada) {
    tarFiltrosPosicionVinculada = true;
    window.addEventListener("resize", tarFiltrosReposicionar, { passive: true });
    document.addEventListener("scroll", tarFiltrosReposicionar, { passive: true, capture: true });
  }
}

function tarEnlazarValidaciones() {
  const enlazar = (id, mensaje, recortar = true) => {
    const campo = document.getElementById(id);
    if (campo) prodEnlazarErrorCampo(campo, mensaje, recortar);
  };
  enlazar("tar-espacio-nombre", t("tar.espacio.nombre_requerido"));
  enlazar("tar-tarea-titulo", t("tar.tarea.titulo_requerido"));
  enlazar("tar-tarea-espacio", t("tar.tarea.espacio_requerido"), false);
  enlazar("tar-paso-texto", t("tar.checklist.texto_requerido"));
  enlazar("tar-anotacion-texto", t("tar.anotacion.texto_requerido"));
}

async function tarMontar() {
  if (typeof seccionActual !== "undefined" && seccionActual !== "productividad") return;
  if (typeof productividadEstado !== "undefined" && productividadEstado.tab !== "tareas") return;
  tarInstalarEventos();
  tarConectarControles();
  tarEnlazarValidaciones();
  await tarCargar({ inicial: true });
}

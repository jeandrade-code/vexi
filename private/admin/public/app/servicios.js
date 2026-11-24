// ==================================================================
// SERVICIOS — estado real y operaciones seguras
// ==================================================================

var serviciosCargando = false;
var serviciosUltimaFirma = "";
var serviciosAccionesEnCurso = new Set();
var serviciosActuales = new Map();

// Mapa explícito: evita construir claves i18n a partir de una acción que
// pueda venir de otro origen y permite asignar a cada operación su copy real.
var SERVICIOS_CONFIRMACION = Object.freeze({
  iniciar: Object.freeze({
    titulo: "servicios.action.start",
    mensaje: "servicios.confirm.start",
    icono: "play",
  }),
  detener: Object.freeze({
    titulo: "servicios.action.stop",
    mensaje: "servicios.confirm.stop",
    icono: "stopCircle",
  }),
  reiniciar: Object.freeze({
    titulo: "servicios.action.restart",
    mensaje: "servicios.confirm.restart",
    icono: "refresh",
  }),
});

// El backend devuelve códigos machine-readable. Se traducen por código para
// que el panel en inglés no muestre frases crudas en español.
var SERVICIOS_CODIGOS_ERROR = {
  csrf_invalido: "servicios.error.csrf",
  servicio_invalido: "servicios.error.servicio_invalido",
  accion_invalida: "servicios.error.accion_invalida",
  operacion_en_curso: "servicios.error.operacion_en_curso",
  servicio_externo: "servicios.error.servicio_externo",
  dependencias_insatisfechas: "servicios.error.dependencias",
  servicio_no_gestionado: "servicios.error.no_gestionado",
  no_se_pudo_iniciar: "servicios.error.no_iniciar",
  no_se_pudo_detener: "servicios.error.no_detener",
  no_se_pudo_reiniciar: "servicios.error.no_reiniciar",
  readiness_timeout: "servicios.error.readiness",
};

function _serviciosErrorTexto(error) {
  const code = error && error.data && error.data.code;
  const key = code && SERVICIOS_CODIGOS_ERROR[code];
  return key ? t(key) : tError(error && error.message);
}

function _serviciosDesdeRespuesta(respuesta) {
  if (Array.isArray(respuesta)) return respuesta;
  if (!respuesta || typeof respuesta !== "object") return [];
  if (Array.isArray(respuesta.servicios)) return respuesta.servicios;
  if (Array.isArray(respuesta.data)) return respuesta.data;
  return [];
}

function _serviciosBooleano(valor) {
  if (typeof valor === "boolean") return valor;
  if (typeof valor === "number") return valor !== 0;
  if (typeof valor !== "string") return null;
  const normalizado = valor.trim().toLowerCase();
  if (["true", "1", "yes", "si", "sí", "managed", "gestionado"].includes(normalizado)) return true;
  if (["false", "0", "no", "external", "externo", "observado"].includes(normalizado)) return false;
  return null;
}

function _serviciosEstadoCrudo(servicio) {
  const valor = servicio.estado ?? servicio.status ?? servicio.estadoProceso ?? servicio.corriendo;
  if (typeof valor === "boolean") return valor ? "running" : "stopped";
  return String(valor || "unknown").trim().toLowerCase();
}

function _serviciosNormalizarEstado(estadoCrudo) {
  const equivalencias = {
    running: "running", active: "running", online: "running", up: "running",
    activo: "running", activa: "running", corriendo: "running", started: "running",
    stopped: "stopped", inactive: "stopped", offline: "stopped", down: "stopped",
    detached: "stopped", detenido: "stopped", detenida: "stopped", apagado: "stopped",
    error: "error", failed: "error", failure: "error", critico: "error", crítico: "error",
    degraded: "degraded", warning: "degraded", degradado: "degraded", inestable: "degraded",
    starting: "starting", iniciando: "starting", stopping: "stopping", stopping_es: "stopping",
    deteniendo: "stopping", unknown: "unknown", desconocido: "unknown",
  };
  return equivalencias[estadoCrudo] || "unknown";
}

function _serviciosNormalizarSalud(servicio, estado) {
  const salud = servicio.salud ?? servicio.health ?? {};
  const objeto = salud && typeof salud === "object" ? salud : {};
  const healthy = _serviciosBooleano(
    servicio.healthy ?? servicio.saludable ?? objeto.healthy ?? objeto.saludable
      ?? (typeof salud === "boolean" ? salud : null)
  );
  const mensaje = String(objeto.message ?? objeto.mensaje ?? servicio.healthMessage ?? servicio.detalle ?? "").trim();
  const checkedAt = objeto.checkedAt ?? objeto.consultadoEn ?? servicio.checkedAt ?? servicio.actualizadoEn ?? null;

  if (healthy !== null) return { healthy, message: mensaje, checkedAt };
  if (estado === "running") return { healthy: null, message: mensaje, checkedAt };
  if (estado === "stopped") return { healthy: false, message: mensaje, checkedAt };
  return { healthy: null, message: mensaje, checkedAt };
}

function _serviciosNormalizarCapacidades(servicio) {
  const fuente = servicio.capacidades ?? servicio.capabilities ?? servicio.acciones ?? [];
  const permitidas = new Set(["iniciar", "detener", "reiniciar"]);
  const alias = { start: "iniciar", stop: "detener", restart: "reiniciar" };

  // Objeto tipo { iniciar:false, detener:true }: el valor manda; no basta
  // con Object.keys(), que marcaría también las acciones deshabilitadas.
  if (fuente && !Array.isArray(fuente) && typeof fuente === "object") {
    return Object.entries(fuente)
      .map(([accionCruda, valor]) => {
        const original = accionCruda.trim().toLowerCase();
        const accion = alias[original] || original;
        const habilitada = typeof valor === "boolean"
          ? valor
          : _serviciosBooleano(valor) !== false;
        return { accion, habilitada };
      })
      .filter((item) => permitidas.has(item.accion));
  }

  const lista = Array.isArray(fuente) ? fuente : [];
  return lista.map((item) => {
    if (typeof item === "string") {
      const original = item.trim().toLowerCase();
      return { accion: alias[original] || original, habilitada: true };
    }
    if (!item || typeof item !== "object") return null;
    const original = String(item.accion ?? item.action ?? item.id ?? item.nombre ?? "").trim().toLowerCase();
    const accion = alias[original] || original;
    const habilitada = _serviciosBooleano(item.habilitada ?? item.enabled ?? item.disponible ?? item.available);
    return { accion, habilitada: habilitada !== false };
  }).filter((item) => item && permitidas.has(item.accion));
}

function _serviciosNormalizar(servicio, indice) {
  const estadoCrudo = _serviciosEstadoCrudo(servicio);
  const estado = _serviciosNormalizarEstado(estadoCrudo);
  const salud = _serviciosNormalizarSalud(servicio, estado);
  const managed = _serviciosBooleano(
    servicio.managed ?? servicio.gestionado ?? servicio.gestionadoPorAdmin ?? servicio.owned ?? servicio.propiedad
  );
  const owner = String(
    servicio.owner ?? servicio.propietario ?? servicio.ownerName ?? servicio.managedBy ?? "externo"
  ).trim();
  const dependenciasRaw = servicio.dependencies ?? servicio.dependencias ?? [];
  const dependencias = Array.isArray(dependenciasRaw)
    ? dependenciasRaw.map((dep) => typeof dep === "string" ? dep : (dep.nombre || dep.id || dep.name)).filter(Boolean)
    : [];
  const capabilities = _serviciosNormalizarCapacidades(servicio);
  const pid = Number.isInteger(servicio.pid) ? servicio.pid : null;
  const port = Number.isInteger(servicio.port) ? servicio.port : (Number.isInteger(servicio.puerto) ? servicio.puerto : null);
  const id = String(servicio.id ?? servicio.clave ?? `servicio-${indice}`);
  const nombre = String(servicio.nombre ?? servicio.name ?? servicio.label ?? id);

  return {
    id,
    nombre,
    descripcion: String(servicio.descripcion ?? servicio.description ?? "").trim(),
    estado,
    estadoOriginal: estadoCrudo,
    healthy: salud.healthy,
    healthMessage: salud.message,
    checkedAt: salud.checkedAt,
    managed: managed === true,
    owner: owner || "externo",
    dependencies: dependencias,
    pid,
    port,
    url: String(servicio.url ?? servicio.endpoint ?? "").trim(),
    capabilities,
    error: String(servicio.error ?? servicio.lastError ?? "").trim(),
  };
}

function _serviciosEtiquetaEstado(estado) {
  const claves = {
    running: "servicios.estado.running",
    stopped: "servicios.estado.stopped",
    error: "servicios.estado.error",
    degraded: "servicios.estado.degraded",
    starting: "servicios.estado.starting",
    stopping: "servicios.estado.stopping",
    unknown: "servicios.estado.unknown",
  };
  return t(claves[estado] || claves.unknown);
}

function _serviciosClaseEstado(estado) {
  return `service-state service-state-${estado}`;
}

function _serviciosIconoEstado(estado) {
  if (estado === "running") return icon("circleCheck");
  if (estado === "stopped") return icon("stopCircle");
  if (estado === "error") return icon("triangleAlert");
  if (estado === "degraded" || estado === "starting" || estado === "stopping") return icon("info");
  return icon("circle");
}

function _serviciosIconoSalud(healthy) {
  if (healthy === true) return icon("circleCheck");
  if (healthy === false) return icon("triangleAlert");
  return icon("info");
}

function _serviciosEtiquetadoSalud(healthy) {
  if (healthy === true) return t("servicios.salud.healthy");
  if (healthy === false) return t("servicios.salud.unhealthy");
  return t("servicios.salud.unknown");
}

function _serviciosFirma(lista) {
  return JSON.stringify(lista.map((servicio) => ({
    id: servicio.id,
    estado: servicio.estado,
    healthy: servicio.healthy,
    managed: servicio.managed,
    owner: servicio.owner,
    pid: servicio.pid,
    port: servicio.port,
    dependencies: servicio.dependencies,
    capabilities: servicio.capabilities,
    error: servicio.error,
    healthMessage: servicio.healthMessage,
  })));
}

function _serviciosResumen(lista) {
  const running = lista.filter((servicio) => servicio.estado === "running").length;
  const attention = lista.filter((servicio) => ["error", "degraded", "starting", "stopping"].includes(servicio.estado)).length;
  const stopped = lista.filter((servicio) => servicio.estado === "stopped").length;
  return [
    { id: "running", label: t("servicios.resumen.running"), value: running, icon: "circleCheck" },
    { id: "attention", label: t("servicios.resumen.attention"), value: attention, icon: "triangleAlert" },
    { id: "stopped", label: t("servicios.resumen.stopped"), value: stopped, icon: "stopCircle" },
    { id: "total", label: t("servicios.resumen.total"), value: lista.length, icon: "server" },
  ];
}

function _serviciosMetadatos(servicio) {
  const items = [];
  if (servicio.pid !== null) {
    items.push({ label: t("servicios.meta.pid"), value: String(servicio.pid), mono: true });
  }
  /* El puerto es un detalle interno del proceso. No se muestra en la
     interfaz: el estado y la salud ya explican si el servicio funciona. */
  if (servicio.dependencies.length) {
    items.push({
      label: t("servicios.meta.dependencies"),
      value: servicio.dependencies.join(", "),
    });
  }
  return items;
}

function _serviciosAcciones(servicio) {
  // Las capacidades ya reflejan propiedad, estado y dependencias. Un
  // servicio detenido no es "managed" todavía, pero sí debe poder iniciarse.
  const permitidas = new Set(servicio.capabilities.filter((cap) => cap.habilitada).map((cap) => cap.accion));
  const botones = [];

  if (permitidas.has("iniciar")) {
    botones.push(`<button type="button" class="btn btn-primary btn-xs" data-servicio-accion="iniciar" data-servicio-id="${esc(servicio.id)}">${icon("play")}${esc(t("servicios.action.start"))}</button>`);
  }
  if (permitidas.has("detener")) {
    botones.push(`<button type="button" class="btn btn-danger btn-xs" data-servicio-accion="detener" data-servicio-id="${esc(servicio.id)}">${icon("stopCircle")}${esc(t("servicios.action.stop"))}</button>`);
  }
  if (permitidas.has("reiniciar")) {
    botones.push(`<button type="button" class="btn btn-outline btn-xs" data-servicio-accion="reiniciar" data-servicio-id="${esc(servicio.id)}">${icon("refresh")}${esc(t("servicios.action.restart"))}</button>`);
  }

  return botones.length ? `<div class="service-actions">${botones.join("")}</div>` : "";
}

function _serviciosTarjeta(servicio) {
  const estadoIcono = _serviciosIconoEstado(servicio.estado);
  const saludIcono = _serviciosIconoSalud(servicio.healthy);
  const metadatos = _serviciosMetadatos(servicio);
  const saludClass = servicio.healthy === true ? "service-health is-healthy" : (servicio.healthy === false ? "service-health is-unhealthy" : "service-health is-unknown");
  let ownerText = t("servicios.owner.none");
  if (servicio.managed) ownerText = t("servicios.owner.managed");
  else if (servicio.owner && servicio.owner !== "ninguno") {
    const etiquetaOwner = servicio.owner === "externo"
      ? t("servicios.owner.externo")
      : servicio.owner;
    ownerText = t("servicios.owner.observed", { owner: etiquetaOwner });
  }

  return `
    <article class="service-card" data-service-id="${esc(servicio.id)}">
      <div class="service-card-main">
        <div class="service-icon ${_serviciosClaseEstado(servicio.estado)}" aria-hidden="true">${estadoIcono}</div>
        <div class="service-copy">
          <div class="service-title-row">
            <h3 class="service-title">${esc(servicio.nombre)}</h3>
            <span class="service-status ${_serviciosClaseEstado(servicio.estado)}">${estadoIcono}<span>${esc(_serviciosEtiquetaEstado(servicio.estado))}</span></span>
          </div>
          ${servicio.descripcion ? `<p class="service-description">${esc(servicio.descripcion)}</p>` : ""}
          <div class="service-badges">
            <span class="${saludClass}">${saludIcono}<span>${esc(_serviciosEtiquetadoSalud(servicio.healthy))}</span></span>
            <span class="service-owner">${servicio.managed ? icon("settings") : icon("eye")}<span>${esc(ownerText)}</span></span>
          </div>
          ${servicio.healthMessage || servicio.error ? `<p class="service-message">${esc(servicio.healthMessage || servicio.error)}</p>` : ""}
          ${metadatos.length ? `
            <dl class="service-meta">
              ${metadatos.map((item) => `<div><dt>${esc(item.label)}</dt><dd class="${item.mono ? "mono" : ""}">${esc(item.value)}</dd></div>`).join("")}
            </dl>` : ""}
        </div>
        ${_serviciosAcciones(servicio)}
      </div>
    </article>`;
}

function _serviciosEsqueleto() {
  return Array.from({ length: 3 }, () => `
    <div class="service-card service-card-skeleton" aria-hidden="true">
      <div class="service-card-main">
        <span class="service-icon skeleton-block"></span>
        <div class="service-copy">
          <span class="skeleton-block skeleton-title"></span>
          <span class="skeleton-block skeleton-line"></span>
          <span class="skeleton-block skeleton-line skeleton-line-short"></span>
        </div>
      </div>
    </div>`).join("");
}

async function vistaServicios() {
  setView(
    t("servicios.title"),
    t("servicios.lede"),
    `
      <div class="service-summary" id="servicios-resumen" aria-live="polite" aria-atomic="true"></div>
      <section class="service-list-region" aria-labelledby="servicios-list-title">
        <div class="service-list-head">
          <div>
            <h2 class="service-list-title" id="servicios-list-title">${esc(t("servicios.list_title"))}</h2>
            <p class="service-list-sub">${esc(t("servicios.list_sub"))}</p>
          </div>
        </div>
        <div class="service-list" id="servicios-lista" aria-busy="true">
          ${_serviciosEsqueleto()}
        </div>
      </section>`,
    `<button type="button" class="btn btn-outline" id="servicios-refresh-top">${icon("refresh")}${esc(t("servicios.refresh"))}</button>`
  );

  const refresh = () => cargarServicios(true);
  document.getElementById("servicios-refresh-top")?.addEventListener("click", refresh);

  await cargarServicios(false);

  if (intervaloServicios) clearInterval(intervaloServicios);
  intervaloServicios = setInterval(() => {
    if (seccionActual === "servicios") cargarServicios(false);
  }, 5000);
}

async function cargarServicios(manual) {
  const listaEl = document.getElementById("servicios-lista");
  const resumenEl = document.getElementById("servicios-resumen");
  if (!listaEl || !resumenEl || serviciosCargando) return;

  serviciosCargando = true;
  listaEl.setAttribute("aria-busy", "true");
  if (manual) {
    document.getElementById("servicios-refresh-top")?.classList.add("is-refreshing");
  }

  try {
    const respuesta = await api("/sistema/servicios");
    const servicios = _serviciosDesdeRespuesta(respuesta).map(_serviciosNormalizar);
    serviciosActuales = new Map(servicios.map((servicio) => [servicio.id, servicio]));
    const firma = _serviciosFirma(servicios);

    if (manual || firma !== serviciosUltimaFirma) {
      serviciosUltimaFirma = firma;
      const resumen = _serviciosResumen(servicios);
      resumenEl.innerHTML = resumen.map((item) => `
        <div class="service-summary-item">
          <span class="service-summary-icon">${icon(item.icon)}</span>
          <span class="service-summary-copy"><span>${esc(item.label)}</span><strong>${item.value}</strong></span>
        </div>`).join("");

      if (!servicios.length) {
        listaEl.innerHTML = emptyState(t("servicios.empty"));
      } else {
        listaEl.innerHTML = servicios.map(_serviciosTarjeta).join("");
        listaEl.querySelectorAll("[data-servicio-accion]").forEach((btn) => {
          btn.addEventListener("click", () => ejecutarAccionServicio(
            btn.getAttribute("data-servicio-id"),
            btn.getAttribute("data-servicio-accion")
          ));
        });
      }
    }
  } catch (error) {
    serviciosUltimaFirma = "";
    listaEl.innerHTML = `
      <div class="service-error" role="alert">
        ${icon("triangleAlert")}
        <div><strong>${esc(t("servicios.error_title"))}</strong><p>${esc(_serviciosErrorTexto(error))}</p></div>
        <button type="button" class="btn btn-outline btn-xs" id="servicios-retry">${icon("refresh")}${esc(t("servicios.retry"))}</button>
      </div>`;
    document.getElementById("servicios-retry")?.addEventListener("click", () => cargarServicios(true));
    if (manual) toast(_serviciosErrorTexto(error), true);
  } finally {
    serviciosCargando = false;
    listaEl.setAttribute("aria-busy", "false");
    document.getElementById("servicios-refresh-top")?.classList.remove("is-refreshing");
  }
}

/* `despues` permite que otras vistas (p. ej. Inicio) refresquen su propio
   listado tras una operación. El contrato de escritura es idéntico: mismos
   endpoints, CSRF y verificación de identidad del proceso. */
async function ejecutarAccionServicio(id, accion, despues) {
  const clave = `${id}:${accion}`;
  if (serviciosAccionesEnCurso.has(clave)) return;

  const nombre = serviciosActuales.get(id)?.nombre || id;
  const confirmacion = SERVICIOS_CONFIRMACION[accion];
  // Iniciar un servicio no necesita confirmación. Detenerlo o reiniciarlo
  // interrumpe el trabajo, pero sigue siendo reversible: por eso usa un
  // diálogo neutral y no se presenta como una eliminación irreversible.
  if (accion !== "iniciar") {
    const ok = await confirmarAccion({
      titulo: confirmacion ? t(confirmacion.titulo) : t("confirm.titulo"),
      mensaje: confirmacion ? t(confirmacion.mensaje, { nombre }) : t("servicios.confirm.generic"),
      confirmar: t("confirm.aceptar"),
      peligro: false,
      icono: confirmacion?.icono || "info",
    });
    if (!ok) return;
  }

  serviciosAccionesEnCurso.add(clave);
  const botonesServicio = Array.from(document.querySelectorAll("[data-servicio-id] [data-servicio-accion]"))
    .filter((btn) => btn.getAttribute("data-servicio-id") === id);
  botonesServicio.forEach((btn) => {
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
  });

  try {
    const rutaAccion = `/sistema/servicios/${encodeURIComponent(id)}/${encodeURIComponent(accion)}`;
    try {
      await api(rutaAccion, { method: "POST" });
    } catch (error) {
      // El secreto CSRF vive en el proceso del panel: tras reiniciarlo, el
      // token viejo deja de valer. Un GET lo renueva y el reintento es seguro
      // porque el servidor valida CSRF antes de mutar nada.
      if (error.status !== 403) throw error;
      await api("/sistema/servicios");
      await api(rutaAccion, { method: "POST" });
    }
    const success = {
      iniciar: "servicios.toast.started",
      detener: "servicios.toast.stopped",
      reiniciar: "servicios.toast.restarted",
    };
    toast(t(success[accion] || "servicios.toast.done"));
    serviciosUltimaFirma = "";
    await cargarServicios(false);
    if (typeof despues === "function") await despues();
  } catch (error) {
    toast(_serviciosErrorTexto(error), true);
  } finally {
    serviciosAccionesEnCurso.delete(clave);
    Array.from(document.querySelectorAll("[data-servicio-id] [data-servicio-accion]"))
      .filter((btn) => btn.getAttribute("data-servicio-id") === id)
      .forEach((btn) => {
        btn.disabled = false;
        btn.removeAttribute("aria-busy");
      });
  }
}

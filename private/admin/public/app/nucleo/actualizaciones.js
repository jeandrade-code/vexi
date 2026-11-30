/* Botón de actualizaciones del pie del menú lateral. */
"use strict";

var actEstado = {
  estado: "pendiente",
  version_actual: "",
  version_disponible: null,
  hay_actualizacion: false,
  repositorio: "",
  repositorio_configurado: false,
  url_release: "",
  url_descarga: "",
  error: "",
};
var actCargando = false;
var actUltimaVerificacion = 0;
var actUltimoHoverCheck = 0;
var actIntervalo = null;

function actBoton() {
  return document.getElementById("btn-actualizaciones");
}

function actTooltip(estado) {
  switch (estado?.estado) {
    case "disponible":
      return t("actualizaciones.tooltip.disponible", { version: estado.version_disponible || "" });
    case "actualizado":
      return t("actualizaciones.tooltip.actualizado", { version: estado.version_actual || "" });
    case "sin_repositorio":
      return t("actualizaciones.tooltip.sin_repositorio");
    case "sin_releases":
      return t("actualizaciones.tooltip.sin_releases");
    case "error":
      return t("actualizaciones.tooltip.error");
    case "verificando":
      return t("actualizaciones.tooltip.verificando");
    case "pendiente":
      return t("actualizaciones.tooltip.pendiente");
    default:
      return t("actualizaciones.tooltip.pendiente");
  }
}

function actPintar(estado) {
  var boton = actBoton();
  if (!boton) return;
  var texto = actTooltip(estado);
  boton.setAttribute("data-tooltip", texto);
  // El nombre accesible se mantiene corto y estable: el detalle lo da el
  // tooltip (aria-describedby) y el estado cambia se anuncia en aria-live.
  boton.setAttribute("aria-label", t("actualizaciones.tooltip.pendiente"));
  var anuncio = document.getElementById("actualizaciones-anuncio");
  if (anuncio) anuncio.textContent = texto;
  boton.classList.toggle("cargando", estado?.estado === "verificando");
  boton.classList.toggle("tiene-actualizacion", !!estado?.hay_actualizacion);
  boton.classList.toggle("con-error", estado?.estado === "error");

  // Si el tooltip global está visible sobre este botón, refrescarlo en vivo.
  var tip = document.getElementById("ui-tooltip-global");
  if (tip && !tip.hidden && boton.getAttribute("aria-describedby") === "ui-tooltip-global") {
    tip.textContent = texto;
  }

  var punto = document.getElementById("actualizaciones-punto");
  if (punto) punto.hidden = !estado?.hay_actualizacion;
}

function actAplicar(respuesta) {
  actEstado = { ...actEstado, ...(respuesta || {}) };
  actUltimaVerificacion = Date.now();
  actPintar(actEstado);
}

function actPedir(forzar) {
  var ruta = forzar ? "/actualizaciones/verificar" : "/actualizaciones/estado";
  var opciones = forzar ? { method: "POST" } : {};
  return api(ruta, opciones);
}

async function actVerificar(forzar) {
  if (actCargando) return;
  actCargando = true;
  actPintar({ ...actEstado, estado: "verificando" });
  var respuesta = null;
  try {
    respuesta = await actPedir(forzar);
    actAplicar(respuesta);
  } catch (error) {
    // Si la consulta falla, descartamos la descarga anterior: el clic debe
    // reintentar, no abrir una versión ya obsoleta con un tooltip de error.
    actEstado = {
      ...actEstado,
      estado: "error",
      error: error?.message || "",
      hay_actualizacion: false,
      url_descarga: "",
      url_release: "",
    };
    actPintar(actEstado);
  } finally {
    actCargando = false;
  }
  // El primer GET puede devolver "pendiente" (sin caché en el servidor).
  // Se fuerza la consulta FUERA del bloque protegido por actCargando; si se
  // hiciera dentro, el guard de actVerificar() neutralizaría el reintento.
  if (!forzar && respuesta?.estado === "pendiente") await actVerificar(true);
}

function actAbrirDescarga() {
  if (actCargando) return;
  if (actEstado.hay_actualizacion && actEstado.url_descarga) {
    window.open(actEstado.url_descarga, "_blank", "noopener,noreferrer");
    toast(t("actualizaciones.toast.abriendo"));
    return;
  }
  actVerificar(true);
}

function actVerificarEnHover() {
  // Al pasar el cursor se consulta la última versión en GitHub (forzado),
  // con enfriamiento para no golpear la API en cada movimiento del mouse.
  if (actCargando) return;
  if (Date.now() - actUltimoHoverCheck < 60 * 1000) return;
  actUltimoHoverCheck = Date.now();
  actVerificar(true);
}

function actIniciar() {
  var boton = actBoton();
  if (!boton || boton._actualizacionesListo) return;
  boton._actualizacionesListo = true;
  boton.addEventListener("click", actAbrirDescarga);
  boton.addEventListener("pointerenter", (evento) => {
    if (evento.pointerType === "touch") return;
    actVerificarEnHover();
  });
  boton.addEventListener("focusin", actVerificarEnHover);
  actPintar(actEstado);
  actVerificar(false);

  if (!actIntervalo) {
    actIntervalo = setInterval(() => actVerificar(false), 15 * 60 * 1000);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (Date.now() - actUltimaVerificacion < 10 * 60 * 1000) return;
    actVerificar(false);
  });
}

window.addEventListener("vexi:idioma", () => actPintar(actEstado));

if (window.__vexiAppListo) actIniciar();
else window.addEventListener("vexi:app-ready", actIniciar);

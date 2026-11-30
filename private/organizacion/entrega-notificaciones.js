// ============================================================
// ENTREGA DE NOTIFICACIONES AL ESCRITORIO
// ------------------------------------------------------------
// La bandeja guarda el historial; este módulo hace que los avisos
// nuevos también "notifiquen" de verdad: toast/Globo de Windows y,
// si está activada la opción de voz, lectura en voz alta.
// Se suscribe al evento `nueva` de la bandeja para no duplicar la
// lógica en cada productor. Sólo se calla cuando el productor ya tiene
// transporte propio: recordatorios vencidos y Mis Finanzas. Tareas
// dejó de notificar por su cuenta y usa este mismo bus.
// ============================================================
"use strict";

const notificaciones = require("./notificaciones");
const modoJuego = require("../automatizacion/modo-juego");
const { TIPOS } = require("./bandeja-notificaciones");
const { leerFlag } = require("./config-notificaciones");
const enlaces = require("./enlaces-notificaciones");

const TIPOS_ENTREGADOS = TIPOS;

/**
 * Silencios previstos: no son fallos y no ensucian el registro.
 * `productor_propio` es el caso normal de recordatorios vencidos y
 * Mis Finanzas; `desactivada` es el caso normal de un canal apagado.
 */
const SILENCIOS = new Set(["productor_propio", "desactivada", "tipo"]);

function esPropia(notificacion) {
  if (!notificacion) return true;
  // El pre-aviso de recordatorio NO tiene transporte propio: sí debe
  // saltar al escritorio. El vencido sí lo tiene (windows/voz/panel).
  if (notificacion.tipo === "recordatorio") {
    return !String(notificacion.clave_dedup || "").startsWith("recordatorio:proximo:");
  }
  // Mis Finanzas conserva su transporte: marca `fin_avisos` y aplica
  // su propia configuración antes de notificar.
  if (notificacion.destino === "finanzas") return true;
  return String(notificacion.origen_id || "").startsWith("finanzas:");
}

/**
 * Entrega un aviso de la bandeja. Devuelve por qué no se entregó cuando
 * correspondió callar, para que las pruebas puedan comprobarlo.
 */
async function entregar(db, notificacion, opciones = {}) {
  if (esPropia(notificacion)) return { entregada: false, motivo: "productor_propio" };
  if (!TIPOS_ENTREGADOS.includes(notificacion?.tipo)) {
    return { entregada: false, motivo: "tipo" };
  }

  // Windows, voz y panel son canales independientes: apagar Windows no
  // apaga la voz, y apagar la voz no impide el toast.
  const visual = leerFlag(db, "NOTIFICACIONES_WINDOWS", true);
  const voz = leerFlag(db, "NOTIFICACIONES_VOZ", false) && !modoJuego.activo(db);
  if (!visual && !voz) return { entregada: false, motivo: "desactivada" };

  const titulo = String(notificacion.titulo || "").trim();
  const mensaje = String(notificacion.mensaje || "").trim();
  if (!titulo) return { entregada: false, motivo: "sin_titulo" };

  const notificar = opciones.notificar || notificaciones.notificar;
  const url = typeof opciones.urlPara === "function" ? opciones.urlPara(notificacion) : null;
  const accion = typeof opciones.etiquetaAbrir === "function"
    ? opciones.etiquetaAbrir(notificacion)
    : (opciones.etiquetaAbrir || null);
  try {
    const resultado = await notificar({ titulo, mensaje, hablar: voz, visual, url, accion });
    return {
      entregada: resultado?.ok === true,
      canal: resultado?.visual?.canal || (resultado?.voz?.canal || null),
      resultado,
    };
  } catch (error) {
    return { entregada: false, motivo: error.message };
  }
}

/** Suscribe la entrega al bus de la bandeja. Devuelve el cancelador. */
function crearEntregadorNotificaciones(db, bandeja, opciones = {}) {
  async function alLlegar(notificacion) {
    const estado = await entregar(db, notificacion, opciones);
    // Los silencios previstos (productor con transporte propio, canal
    // apagado) no son errores: no se registran como fallo de entrega.
    if (!estado.entregada && estado.motivo && !SILENCIOS.has(estado.motivo)
      && typeof opciones.alError === "function") {
      opciones.alError(estado);
    }
    return estado;
  }
  const manejador = (notificacion) => {
    Promise.resolve(alLlegar(notificacion)).catch((error) => {
      if (typeof opciones.alError === "function") {
        opciones.alError({ entregada: false, motivo: error.message });
      }
    });
  };
  // `bandeja.on()` devuelve el cancelador real: sin esta captura el
  // suscriptor se acumulaba en cada reinicio del servicio y un mismo
  // aviso podía entregarse dos veces.
  const desuscribir = bandeja && typeof bandeja.on === "function"
    ? bandeja.on("nueva", manejador)
    : null;
  const cancelar = () => {
    if (typeof desuscribir === "function") {
      desuscribir();
      return;
    }
    if (typeof bandeja?.off === "function") bandeja.off("nueva", manejador);
    else if (typeof bandeja?.removeListener === "function") bandeja.removeListener("nueva", manejador);
    else if (bandeja?.eventos && typeof bandeja.eventos.off === "function") {
      bandeja.eventos.off("nueva", manejador);
    }
  };

  return { entregar: alLlegar, cancelar, etiquetaAccion: enlaces.etiquetaAccion };
}

module.exports = { crearEntregadorNotificaciones, entregar, TIPOS_ENTREGADOS, SILENCIOS };

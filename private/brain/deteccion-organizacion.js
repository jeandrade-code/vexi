// ============================================================
// RED DE SEGURIDAD: ORGANIZACIÓN EN LENGUAJE NATURAL
//
// Misma idea que `deteccion-notas.js`: cuando el clasificador remoto dice
// «ninguna», no dejamos que la conversación libre se invente un éxito. Sólo
// elegimos entre acciones tipadas ya registradas en la BD (`accionValida`)
// y pasamos el texto original para que el motor parsee fechas y títulos.
// Cubre recordatorios, citas/reuniones, alertas, consultas y cancelaciones
// en español e inglés. `crear_nota` sigue en su propio módulo.
// ============================================================

function normalizar(texto) {
  return String(texto || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¿?¡!.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const PREGUNTA = /\b(como|podes|puedes|podria|podrias|sabes|sabe|para que|por que|how|can|could|would|explicame|explain|quiero saber|dime|decime)\b/;
const CANCELAR = /\b(cancela|cancelar|cancele|borra|borrar|borre|elimina|eliminar|quita|quitar|cancel|delete|remove|erase)\b|\bno\s+(me\s+)?(recuerdes|avisame|avises|remind)\b|don'?t\s+remind\s+me|stop\s+reminding/;
const CONSULTAR = /\b(que|cual|cuales|cuantos|cuantas|muestra|muestrame|muestreme|ver|consulta|consultar|check|show|list|dime|decime|tell|what|which)\b/;
// «tengo una cita» es una afirmación, no una orden de agendar; por eso no
// está aquí. Sólo se usa para reconocer consultas («qué tengo hoy»).
const CREAR = /\b(crea|crear|crees|crearme|guarda|guardar|anota|anotar|agenda|agendar|agendes|agendame|programa|programe|programar|reserva|reservar|schedule|book|add|set|pon|recuerdame|recordame|avisame|remind|remember)\b/;

const RECORDATORIO = /\b(recordatorio|recordatorios|reminder|reminders|aviso|avisos)\b/;
const CITA = /\b(cita|citas|reunion|reuniones|agendamiento|agendamientos|appointment|appointments|meeting|meetings|evento|eventos)\b/;
const ALERTA = /\b(alerta|alertas|alert|alerts)\b/;
const NOTA = /\b(nota|notas|note|notes)\b/;
const AGENDA = /\b(agenda|calendario|calendar)\b/;
const MI_DIA = /\b(mi dia|my day|pendiente|pendientes|pending|resumen|summary)\b/;

const PIDE_RECORDATORIO = /\b(recuerdame|recordame|avisame|remind|remember|me recuerdes|me recuerde)\b/;

function parametros(texto) {
  return { parametros: { texto: String(texto || "").trim() } };
}

/**
 * Devuelve { accion, parametros } o null. Nunca devuelve texto libre: si no
 * hay una acción tipada inequívoca, el cerebro sigue por conversación.
 */
function detectarAccionOrganizacion(texto) {
  const norm = normalizar(texto);
  if (!norm) return null;

  // «¿cómo cancelo…?», «can you cancel…?» son preguntas, no órdenes.
  if (PREGUNTA.test(norm)) return null;

  // «recuérdame que mi contraseña es…» es memoria, no un recordatorio con fecha.
  if (/\b(recuerdame|recuerda|recuerde|remember|remind me)\s+(?:(?:que|that)\s+)?(mi|me|my)\b/.test(norm)) return null;

  // 1) Borrados y cancelaciones explícitas van antes que crear para no
  //    confundir «no guardes la nota» con una creación. La negación
  //    inmediata («no cancele…», «don't delete…») tampoco es una orden.
  const cancelar = CANCELAR.test(norm)
    && !/^no\s+es\s+nada\b/.test(norm)
    && !/\bno\s+(me\s+)?(cancele|cancela|canceles|cancelar|borre|borra|borres|borrar|elimine|elimina|quites?)\b/.test(norm)
    && !/don'?t\s+(cancel|delete|remove|erase)/.test(norm);
  if (cancelar) {
    if (/\b(no\s+(me\s+)?recuerdes|no\s+me\s+avises|don'?t\s+remind\s+me|stop\s+reminding)\b/.test(norm)) {
      return { accion: "cancelar_recordatorio", ...parametros(texto) };
    }
    if (RECORDATORIO.test(norm)) return { accion: "cancelar_recordatorio", ...parametros(texto) };
    if (CITA.test(norm)) return { accion: "cancelar_cita", ...parametros(texto) };
    if (NOTA.test(norm)) return { accion: "borrar_nota", ...parametros(texto) };
  }

  // 2) Consultas: sólo con verbo de consulta y sin verbo de creación.
  if (CONSULTAR.test(norm) && !CREAR.test(norm)) {
    if (NOTA.test(norm)) return { accion: "consultar_notas", ...parametros(texto) };
    if (RECORDATORIO.test(norm)) return { accion: "consultar_recordatorios", ...parametros(texto) };
    if (MI_DIA.test(norm) && !/\b(hoy|manana|esta semana|this week|today|tomorrow)\b/.test(norm)) {
      return { accion: "ver_mi_dia", ...parametros(texto) };
    }
    if (CITA.test(norm) || AGENDA.test(norm) || /\b(tengo|have)\b/.test(norm)) {
      return { accion: "consultar_agenda", ...parametros(texto) };
    }
  }

  // 3) Creación. Ya descartamos preguntas y cancelaciones arriba.
  if (cancelar) return null;

  if (PIDE_RECORDATORIO.test(norm)) {
    return { accion: "crear_recordatorio", ...parametros(texto) };
  }
  if (RECORDATORIO.test(norm) && CREAR.test(norm)) {
    return { accion: "crear_recordatorio", ...parametros(texto) };
  }
  if (CITA.test(norm) && CREAR.test(norm)) {
    return { accion: "agendar_cita", ...parametros(texto) };
  }
  if (ALERTA.test(norm) && CREAR.test(norm)) {
    return { accion: "crear_alerta", ...parametros(texto) };
  }

  return null;
}

module.exports = { detectarAccionOrganizacion };

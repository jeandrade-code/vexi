// ============================================================
// AVISOS NATIVOS DE REGISTROS HECHOS POR VOZ
//
// Cuando una orden de voz crea, cambia o borra datos (notas, tareas,
// agenda, finanzas, memoria, contactos), además de la respuesta hablada
// se muestra un toast nativo de Windows con el detalle del cambio.
//
// Sólo se avisa si:
//   - el turno llegó con origen "voz";
//   - la acción está en TITULOS (son escrituras, no consultas);
//   - el resultado trae la evidencia del cambio (fila o id);
//   - NOTIFICACIONES_WINDOWS está activo.
//
// El toast NUNCA se espera: la voz responde ya y el aviso se muestra en
// paralelo. Un fallo del toast no afecta la orden ni su respuesta.
// ============================================================
"use strict";

/** Acción de escritura -> clave i18n del título de la categoría. */
const TITULOS = {
  // Notas y recordatorios.
  crear_nota: "voz.windows.titulo.nota",
  borrar_nota: "voz.windows.titulo.nota",
  crear_recordatorio: "voz.windows.titulo.recordatorio",
  cancelar_recordatorio: "voz.windows.titulo.recordatorio",
  // Agenda.
  agendar_cita: "voz.windows.titulo.agenda",
  crear_alerta: "voz.windows.titulo.agenda",
  cancelar_cita: "voz.windows.titulo.agenda",
  // Tareas y espacios.
  tar_crear_espacio: "voz.windows.titulo.tareas",
  tar_actualizar_espacio: "voz.windows.titulo.tareas",
  tar_archivar_espacio: "voz.windows.titulo.tareas",
  tar_eliminar_espacio: "voz.windows.titulo.tareas",
  tar_crear_tarea: "voz.windows.titulo.tareas",
  tar_actualizar_tarea: "voz.windows.titulo.tareas",
  tar_completar_tarea: "voz.windows.titulo.tareas",
  tar_eliminar_tarea: "voz.windows.titulo.tareas",
  // Mis Finanzas.
  fin_registrar_gasto: "voz.windows.titulo.finanzas",
  fin_registrar_ingreso: "voz.windows.titulo.finanzas",
  fin_pagar_ocurrencia: "voz.windows.titulo.finanzas",
  fin_crear_meta: "voz.windows.titulo.finanzas",
  // Memoria y contactos.
  recordar_dato: "voz.windows.titulo.memoria",
  olvidar_dato: "voz.windows.titulo.memoria",
  guardar_contacto: "voz.windows.titulo.contactos",
  eliminar_contacto: "voz.windows.titulo.contactos",
  // Automatización.
  crear_rutina: "voz.windows.titulo.rutinas",
  crear_accion_dinamica: "voz.windows.titulo.acciones",
};

/** Acción -> sección del panel que se abre desde el toast. */
const DESTINOS = {
  crear_nota: "notas",
  borrar_nota: "notas",
  crear_recordatorio: "recordatorios",
  cancelar_recordatorio: "recordatorios",
  agendar_cita: "calendario",
  crear_alerta: "calendario",
  cancelar_cita: "calendario",
  tar_crear_espacio: "tareas",
  tar_actualizar_espacio: "tareas",
  tar_archivar_espacio: "tareas",
  tar_eliminar_espacio: "tareas",
  tar_crear_tarea: "tareas",
  tar_actualizar_tarea: "tareas",
  tar_completar_tarea: "tareas",
  tar_eliminar_tarea: "tareas",
  fin_registrar_gasto: "finanzas",
  fin_registrar_ingreso: "finanzas",
  fin_pagar_ocurrencia: "finanzas",
  fin_crear_meta: "finanzas",
  recordar_dato: "memoria",
  olvidar_dato: "memoria",
  guardar_contacto: "contactos",
  eliminar_contacto: "contactos",
  crear_rutina: "rutinas",
  crear_accion_dinamica: "acciones",
};

/**
 * Evidencia mínima de que la escritura ocurrió. Sin ella no se avisa:
 * por ejemplo, un movimiento duplicado responde `ok:true` pero no crea
 * una fila nueva y no debe generar un toast de "registrado".
 */
const EVIDENCIA = {
  crear_nota: (d) => Boolean(d?.nota),
  borrar_nota: (d) => Boolean(d?.nota),
  crear_recordatorio: (d) => Boolean(d?.recordatorio),
  cancelar_recordatorio: (d) => Boolean(d?.recordatorio),
  agendar_cita: (d) => Boolean(d?.evento),
  crear_alerta: (d) => Boolean(d?.evento),
  cancelar_cita: (d) => Boolean(d?.evento),
  recordar_dato: (d) => Boolean(d?.recuerdo),
  olvidar_dato: () => true,
  guardar_contacto: (d) => Boolean(d?.contacto),
  eliminar_contacto: (d) => Boolean(d?.contacto) && d?.borrado !== false,
  crear_rutina: (d) => Boolean(d?.rutina),
  crear_accion_dinamica: (d) => Boolean(d?.accion_creada),
  tar_crear_espacio: (d) => Boolean(d?.datos),
  tar_actualizar_espacio: (d) => Boolean(d?.datos),
  tar_archivar_espacio: (d) => Boolean(d?.datos),
  tar_eliminar_espacio: (d) => Boolean(d?.datos),
  tar_crear_tarea: (d) => Boolean(d?.datos),
  tar_actualizar_tarea: (d) => Boolean(d?.datos),
  tar_completar_tarea: (d) => Boolean(d?.datos),
  tar_eliminar_tarea: (d) => Boolean(d?.datos),
  fin_registrar_gasto: (d) => Boolean(d?.datos),
  fin_registrar_ingreso: (d) => Boolean(d?.datos),
  fin_pagar_ocurrencia: (d) => Boolean(d?.datos),
  fin_crear_meta: (d) => Boolean(d?.datos),
};

function texto(valor) {
  return String(valor == null ? "" : valor).trim();
}

function recortar(valor, maximo) {
  const limpio = texto(valor);
  if (limpio.length <= maximo) return limpio;
  return limpio.slice(0, maximo).replace(/\s+$/, "") + "…";
}

/**
 * Mensaje del toast. La respuesta hablada ya describe el cambio; sólo se
 * agregan los datos que esa respuesta no incluye (contenido de la nota,
 * título del recordatorio, descripción del movimiento).
 */
function detalleDe(accion, data, respuesta, db) {
  const base = texto(respuesta);
  const extras = [];

  if (accion === "crear_nota") {
    const nota = data?.nota || {};
    const contenido = recortar(nota.contenido || nota.titulo, 180);
    if (contenido && !base.includes(contenido)) extras.push(contenido);
  } else if (accion === "crear_recordatorio") {
    const titulo = texto(data?.recordatorio?.titulo);
    if (titulo && !base.includes(titulo)) extras.push(`«${titulo}»`);
  } else if (accion === "fin_registrar_gasto" || accion === "fin_registrar_ingreso") {
    const id = data?.datos?.movimiento_id;
    if (id && db) {
      try {
        const movimiento = db.prepare(
          "SELECT descripcion FROM fin_movimientos WHERE id = ?"
        ).get(id);
        const descripcion = texto(movimiento?.descripcion);
        if (descripcion && !base.includes(descripcion)) extras.push(`«${descripcion}»`);
      } catch {
        // Esquema de finanzas no migrado: el toast sale sin la descripción.
      }
    }
  }

  return [base, ...extras].filter(Boolean).join(" ").trim();
}

/**
 * Crea el avisador. Todas las dependencias son inyectables para poder
 * probarlo sin PowerShell ni una BD real.
 *
 * @param {object} opciones
 * @param {object} [opciones.db]            BD para enriquecer el mensaje.
 * @param {Function} opciones.notificar     `notificaciones.notificar`.
 * @param {Function} [opciones.traducir]    clave i18n -> texto.
 * @param {Function} [opciones.habilitado]  false apaga todos los avisos.
 * @param {Function} [opciones.urlPara]     destino -> URL del panel.
 * @param {Function} [opciones.etiquetaAbrir] destino -> texto del botón.
 */
function crearAvisosVoz(opciones = {}) {
  const {
    db,
    notificar,
    traducir = (clave) => clave,
    habilitado = () => true,
    urlPara = () => "",
    etiquetaAbrir = () => "",
  } = opciones;

  function esRegistro(accion) {
    return Object.prototype.hasOwnProperty.call(TITULOS, accion);
  }

  function destinoDe(accion) {
    return DESTINOS[accion] || "";
  }

  /**
   * Devuelve true si programó un aviso. Es sincrónico: el notificador se
   * invoca ya, pero su promesa se ignora a propósito para no retrasar la
   * respuesta de voz.
   */
  function avisar(accion, data, respuesta, origen) {
    if (origen !== "voz" || !esRegistro(accion)) return false;
    // Pedir confirmación todavía no es un registro: el aviso sale cuando
    // el usuario confirma y la escritura se ejecuta de verdad.
    if (data?.requiereConfirmacion) return false;
    if (typeof habilitado === "function" && !habilitado()) return false;
    const evidencia = EVIDENCIA[accion];
    if (typeof evidencia === "function" && !evidencia(data)) return false;
    if (typeof notificar !== "function") return false;

    const mensaje = detalleDe(accion, data, respuesta, db);
    if (!mensaje) return false;

    const destino = destinoDe(accion);
    const url = destino && typeof urlPara === "function" ? texto(urlPara(destino)) : "";
    const accionToast = url && typeof etiquetaAbrir === "function"
      ? texto(etiquetaAbrir(destino))
      : "";

    try {
      Promise.resolve(notificar({
        titulo: traducir(TITULOS[accion]),
        mensaje,
        hablar: false,
        visual: true,
        ...(url ? { url, accion: accionToast } : {}),
      })).catch(() => {
        // Un fallo de Windows no debe ensuciar la consola de la voz.
      });
    } catch {
      // El transporte es best-effort: la orden ya se ejecutó.
    }
    return true;
  }

  return { avisar, esRegistro, destinoDe };
}

module.exports = {
  crearAvisosVoz,
  detalleDe,
  TITULOS,
  DESTINOS,
};

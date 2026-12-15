// ==================================================================
// ENLACES PROFUNDOS DE NOTIFICACIONES
// ------------------------------------------------------------
// Un único lugar decide qué destino corresponde a cada aviso y qué
// etiqueta tiene su acción.
//
// El toast nativo sólo admite un botón. Su texto tiene que decir a
// dónde lleva («Abrir tarea», «Ver recordatorio», «Abrir agenda»…),
// no un «Abrir en Vexi» idéntico para todo: el usuario decide si abre
// el aviso con sólo el rótulo.
//
// La tabla de destinos es la MISMA que usa el panel para navegar, así
// que el enlace profundo y la sección de destino no se separan.
// ==================================================================
"use strict";

/** Destinos reconocidos: clave -> etiqueta i18n de su acción. */
const DESTINOS = {
  tareas: { etiqueta: "notif.accion.abrir_tarea" },
  recordatorios: { etiqueta: "notif.accion.ver_recordatorio" },
  calendario: { etiqueta: "notif.accion.abrir_agenda" },
  finanzas: { etiqueta: "notif.accion.ver_obligacion" },
  plugins: { etiqueta: "notif.accion.abrir_integracion" },
  configuracion: { etiqueta: "notif.accion.abrir_configuracion" },
  // Destinos de los avisos creados por voz.
  notas: { etiqueta: "notif.accion.abrir_nota" },
  memoria: { etiqueta: "notif.accion.abrir_memoria" },
  contactos: { etiqueta: "notif.accion.abrir_contactos" },
  rutinas: { etiqueta: "notif.accion.abrir_rutina" },
  acciones: { etiqueta: "notif.accion.abrir_accion" },
};

/** Destino -> sección del panel a la que navega el enlace. */
const SECCIONES = {
  tareas: "tareas",
  recordatorios: "recordatorios",
  calendario: "agenda",
  finanzas: "mis-finanzas",
  plugins: "plugins",
  configuracion: "configuracion",
  notas: "notas",
  memoria: "memoria",
  contactos: "contactos",
  rutinas: "rutinas",
  acciones: "acciones",
};

function normalizarDestino(valor) {
  const destino = String(valor == null ? "" : valor).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(DESTINOS, destino) ? destino : "";
}

/**
 * Destino efectivo del aviso: primero el `destino` explícito; si no,
 * se deduce del origen o del tipo para que ninguna notificación quede
 * sin destino navegable.
 */
function resolverDestino(notificacion) {
  const n = notificacion || {};
  const explicito = normalizarDestino(n.destino);
  if (explicito) return explicito;
  const origen = String(n.origen_id == null ? "" : n.origen_id);
  if (origen.startsWith("finanzas:")) return "finanzas";
  if (origen.startsWith("tarea:") || origen.startsWith("espacio:")) return "tareas";
  if (n.tipo === "recordatorio") return "recordatorios";
  if (n.tipo === "agenda") return "calendario";
  if (n.tipo === "plugin") return "plugins";
  return "";
}

/** Sección del panel a la que lleva el aviso. */
function seccionDe(notificacion) {
  return SECCIONES[resolverDestino(notificacion)] || "notificaciones";
}

/**
 * Construye el enlace profundo.
 * Sólo viajan identificadores ya persistidos: nunca texto del usuario
 * ni una URL completa, así que el parámetro no puede redirigir a otro
 * sitio.
 */
function urlNotificacion(base, notificacion) {
  const n = notificacion || {};
  const raiz = String(base == null ? "" : base).trim().replace(/\/+$/, "");
  const parametros = new URLSearchParams();
  if (n.id != null && n.id !== "") parametros.set("notificacion", String(n.id));
  if (n.origen_id != null && n.origen_id !== "") parametros.set("origen", String(n.origen_id));
  const destino = resolverDestino(n);
  if (destino) parametros.set("destino", destino);
  if (n.tipo) parametros.set("tipo", String(n.tipo));
  const consulta = parametros.toString();
  return consulta ? `${raiz}/?${consulta}` : `${raiz}/`;
}

/**
 * Etiqueta del botón del toast, localizada y coherente con el destino.
 * `traducir` es `t(clave)` del i18n del proyecto.
 */
function etiquetaAccion(notificacion, traducir) {
  const n = notificacion || {};
  const origen = String(n.origen_id == null ? "" : n.origen_id);
  let clave = DESTINOS[resolverDestino(n)].etiqueta || "notif.abrir";
  // Un espacio de Tareas no es una tarea: la acción debe decirlo.
  if (clave === "notif.accion.abrir_tarea" && origen.startsWith("espacio:")) {
    clave = "notif.accion.abrir_espacio";
  }
  if (typeof traducir === "function") return traducir(clave);
  return clave;
}

module.exports = {
  DESTINOS,
  SECCIONES,
  normalizarDestino,
  resolverDestino,
  seccionDe,
  urlNotificacion,
  etiquetaAccion,
};

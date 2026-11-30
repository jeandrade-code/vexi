// ============================================================
// TAREAS — handler de las acciones del catálogo (`tar_*`)
// ------------------------------------------------------------
// El modelo elige la acción; los parámetros se extraen AQUÍ con
// reglas locales sobre datos reales. Nunca se ejecuta el comando
// simbólico, se abre SQL libre ni se tocan rutas de archivos.
// Las escrituras exigen la confirmación validated por el engine.
// ============================================================
"use strict";

const { crearServicios } = require("./servicios");
const { ACCIONES, ESCRITURA } = require("./esquema");
const crearTraductor = require("../../database/i18n-db");

const POR_COMANDO = new Map(ACCIONES.map(([nombre, , comando]) => [comando, nombre]));
const ACCIONES_TAREAS = new Set(ACCIONES.map(([nombre]) => nombre));

function limpiar(parametros) {
  const salida = {};
  for (const [clave, valor] of Object.entries(parametros || {})) {
    if (valor === undefined || valor === null || valor === "") continue;
    if (/^(confirmar|confirmacionToken|agente|texto|origen|ahora|idioma)$/.test(clave)) continue;
    salida[clave] = valor;
  }
  return salida;
}

function quitarComillas(texto) {
  return String(texto || "").replace(/^[«"'`\s]+|[»"'`\s]+$/g, "").trim();
}

/** Extrae el nombre dicho tras "llamado", "de", "para" o entre comillas. */
function extraerNombre(frase, verbo) {
  const limpia = String(frase || "").trim();
  const entreComillas = limpia.match(/[«"']([^»"']{2,80})[»"']/);
  if (entreComillas) return quitarComillas(entreComillas[1]);
  const despues = new RegExp(
    `(?:llamad[oa]|llama|nombrad[oa]|con nombre|called|named|para|de)\\s+(.+?)(?:\\s+(?:con|para|en|que|y)\\s|$)`,
    "i"
  ).exec(limpia);
  if (despues?.[1]) return quitarComillas(despues[1]);
  const generico = new RegExp(`(?:${verbo})\\s+(.+?)(?:\\s+(?:mañana|hoy|el\\s|para|en\\s)|$)`, "i").exec(limpia);
  return generico?.[1] ? quitarComillas(generico[1]) : null;
}

function fechaRelativa(frase, instante) {
  const texto = String(frase || "").toLowerCase();
  const dia = 86400000;
  const inicio = new Date(instante);
  const base = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate(), 9, 0, 0, 0).getTime();
  if (/\bhoy\b|\btoday\b/.test(texto)) return base;
  if (/\bmañana\b|\btomorrow\b/.test(texto)) return base + dia;
  if (/pasado\s+mañana|day\s+after\s+tomorrow/.test(texto)) return base + 2 * dia;
  const enDias = /en\s+(\d{1,3})\s+(?:días|dias|days)/.exec(texto);
  if (enDias) return base + Number(enDias[1]) * dia;
  const explicita = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(texto);
  if (explicita) {
    const fecha = new Date(Number(explicita[1]), Number(explicita[2]) - 1, Number(explicita[3]), 9, 0, 0, 0);
    if (!Number.isNaN(fecha.getTime())) return fecha.getTime();
  }
  const dias = {
    domingo: 0, sunday: 0, lunes: 1, monday: 1, martes: 2, tuesday: 2,
    miércoles: 3, miercoles: 3, wednesday: 3, jueves: 4, thursday: 4,
    viernes: 5, friday: 5, sábado: 6, sabado: 6, saturday: 6,
  };
  const diaMatch = /\b(?:el|this|next)\s+(lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado|domingo|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(texto);
  if (diaMatch) {
    const objetivo = dias[diaMatch[1]];
    const actual = inicio.getDay();
    let delta = (objetivo - actual + 7) % 7;
    if (delta === 0) delta = 7;
    return base + delta * dia;
  }
  return null;
}

function normalizarPrioridad(texto, previa) {
  const t = String(texto || "").toLowerCase();
  if (/urgente|urgent|crítica|critica/.test(t)) return "urgente";
  if (/\balta\b|\bhigh\b/.test(t)) return "alta";
  if (/\bbaja\b|\blow\b/.test(t)) return "baja";
  if (/\bnormal\b|\bmedia\b|\bmedium\b/.test(t)) return "normal";
  return previa || "normal";
}

function normalizarEstado(texto, previo) {
  const t = String(texto || "").toLowerCase();
  if (/completad|terminad|done|completed/.test(t)) return "completada";
  if (/cancelad|cancelled|canceled/.test(t)) return "cancelada";
  if (/en progreso|in progress|haciendo/.test(t)) return "en_progreso";
  if (/pendiente|pending/.test(t)) return "pendiente";
  return previo || "pendiente";
}

function resolverEspacio(s, nombre, espacios) {
  if (!nombre) return { ambiguos: [] };
  const busqueda = String(nombre).trim().toLocaleLowerCase();
  const exactos = espacios.filter((e) => e.nombre.toLocaleLowerCase() === busqueda);
  if (exactos.length === 1) return { espacio: exactos[0], ambiguos: [] };
  const parciales = espacios.filter((e) => e.nombre.toLocaleLowerCase().includes(busqueda));
  if (parciales.length === 1) return { espacio: parciales[0], ambiguos: [] };
  return { espacio: null, ambiguos: (exactos.length ? exactos : parciales).map((e) => e.nombre) };
}

function resolverTarea(s, titulo, tareas) {
  if (!titulo) return { ambiguos: [] };
  const busqueda = String(titulo).trim().toLocaleLowerCase();
  const exactas = tareas.filter((t) => t.titulo.toLocaleLowerCase() === busqueda);
  if (exactas.length === 1) return { tarea: exactas[0], ambiguos: [] };
  const parciales = tareas.filter((t) => t.titulo.toLocaleLowerCase().includes(busqueda));
  if (parciales.length === 1) return { tarea: parciales[0], ambiguos: [] };
  return { tarea: null, ambiguos: (exactas.length ? exactas : parciales).map((t) => t.titulo) };
}

function pedirConfirmacion(vox, resumen) {
  return {
    ok: false,
    requiereConfirmacion: true,
    resumen,
    pregunta: vox("tareas.voz.confirmar_pregunta", { resumen }),
  };
}

function ambiguedad(vox, responseKey, candidatos) {
  return {
    ok: false,
    error: vox("tareas.voz.ambiguedad", {
      n: candidatos.length,
      candidatos: candidatos.join(", "),
    }),
    faltan: [responseKey],
    candidatos,
  };
}

async function manejar(db, opciones = {}) {
  let { accion } = opciones;
  const {
    comando = "", parametros = {}, texto = "", origen = "panel",
    confirmado = false, ahora, lang = "es",
  } = opciones;
  if (!accion && comando) accion = POR_COMANDO.get(comando);
  if (!ACCIONES_TAREAS.has(accion)) {
    return { ok: false, error: `Acción de tareas desconocida: ${accion || comando}` };
  }
  const s = crearServicios(db);
  // El idioma de la petición gana sobre el guardado: las respuestas de voz
  // salen en el mismo idioma en que se reconoció la orden.
  const traducir = crearTraductor(db);
  const vox = (clave, params = {}) => traducir(clave, params, lang);
  const instante = Number(ahora) || Date.now();
  const frase = String(texto || parametros.texto || "");
  const p = limpiar(parametros);
  const espacios = s.listarEspacios({ archivadas: true, ahora: instante });
  const tareas = s.listarTareas({ incluir_archivadas: true, ahora: instante });

  function espacioDeParametros() {
    if (p.espacio_id) {
      const espacio = espacios.find((e) => Number(e.id) === Number(p.espacio_id));
      return { espacio: espacio || null, ambiguos: espacio ? [] : [] };
    }
    const nombre = p.espacio || p.espacio_nombre ||
      /en (?:el )?espacio\s+([\p{L}\d _-]{2,60})/iu.exec(frase)?.[1] || null;
    return resolverEspacio(s, nombre, espacios);
  }

  function tareaDeParametros() {
    if (p.tarea_id) {
      const tarea = tareas.find((t) => Number(t.id) === Number(p.tarea_id));
      return { tarea: tarea || null, ambiguos: [] };
    }
    const titulo = p.titulo || p.tarea ||
      /(?:tarea|la tarea|task)\s+([\p{L}\d _-]{2,80})/iu.exec(frase)?.[1] || null;
    return resolverTarea(s, titulo, tareas);
  }

  if (ESCRITURA.has(accion) && !confirmado) {
    const nombre = p.nombre || extraerNombre(frase, "crea") || vox("tareas.voz.sin_nombre");
    const titulo = p.titulo || p.tarea || extraerNombre(frase, "crea") || vox("tareas.voz.sin_titulo");
    const indicado = vox("tareas.voz.indicado");
    const indicada = vox("tareas.voz.indicada");
    const plantillas = {
      tar_crear_espacio: ["tareas.voz.confirm.crear_espacio", { nombre }],
      tar_actualizar_espacio: ["tareas.voz.confirm.editar_espacio", { nombre: p.espacio || indicado }],
      tar_archivar_espacio: ["tareas.voz.confirm.archivar_espacio", { nombre: p.espacio || indicado }],
      tar_eliminar_espacio: ["tareas.voz.confirm.eliminar_espacio", { nombre: p.espacio || indicado }],
      tar_crear_tarea: ["tareas.voz.confirm.crear_tarea", { titulo }],
      tar_actualizar_tarea: ["tareas.voz.confirm.editar_tarea", { titulo }],
      tar_completar_tarea: ["tareas.voz.confirm.completar_tarea", { titulo }],
      tar_eliminar_tarea: ["tareas.voz.confirm.eliminar_tarea", { titulo }],
    }[accion] || ["tareas.voz.confirm.generica", {}];
    return pedirConfirmacion(vox, vox(plantillas[0], plantillas[1]));
  }

  switch (accion) {
    case "tar_resumen": {
      const r = s.resumen();
      return {
        ok: true,
        respuesta: vox("tareas.voz.resumen", r),
        datos: r,
      };
    }

    case "tar_consultar_espacios": {
      if (!espacios.length) {
        return { ok: true, respuesta: vox("tareas.voz.sin_espacios"), datos: { espacios: [] } };
      }
      return {
        ok: true,
        respuesta: espacios.slice(0, 10)
          .map((e) => `${e.nombre} (${e.completadas}/${e.total})`).join(". "),
        datos: { espacios: espacios.slice(0, 10) },
      };
    }

    case "tar_crear_espacio": {
      const nombre = p.nombre || extraerNombre(frase, "crea");
      if (!nombre) {
        return { ok: false, error: vox("tareas.voz.nombre_espacio"), faltan: ["nombre"] };
      }
      const r = s.crearEspacio({
        nombre,
        descripcion: p.descripcion,
        icono: p.icono,
        color: p.color,
        fecha_inicio: p.fecha_inicio || fechaRelativa(frase, instante),
        fecha_limite: p.fecha_limite,
      });
      if (!r.ok) return { ok: false, error: r.error };
      return {
        ok: true,
        respuesta: vox("tareas.voz.espacio_creado", { nombre: r.espacio.nombre }),
        datos: { espacio_id: r.espacio.id },
      };
    }

    case "tar_actualizar_espacio": {
      const { espacio, ambiguos } = espacioDeParametros();
      if (!espacio) return ambiguos.length ? ambiguedad(vox, "espacio", ambiguos)
        : { ok: false, error: vox("tareas.voz.espacio_no_encontrado"), faltan: ["espacio"] };
      const datos = {};
      if (p.nombre_nuevo || p.nuevo_nombre) datos.nombre = p.nombre_nuevo || p.nuevo_nombre;
      if (p.descripcion !== undefined) datos.descripcion = p.descripcion;
      if (p.fecha_limite !== undefined) datos.fecha_limite = p.fecha_limite;
      else if (/\bfecha\b|\bdeadline\b|\blímite\b|\blimite\b/.test(frase)) {
        const fecha = fechaRelativa(frase, instante);
        if (fecha) datos.fecha_limite = fecha;
      }
      if (p.icono) datos.icono = p.icono;
      if (p.color) datos.color = p.color;
      const r = s.actualizarEspacio(espacio.id, datos);
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, respuesta: vox("tareas.voz.espacio_actualizado", { nombre: r.espacio.nombre }), datos: { espacio_id: r.espacio.id } };
    }

    case "tar_archivar_espacio": {
      const { espacio, ambiguos } = espacioDeParametros();
      if (!espacio) return ambiguos.length ? ambiguedad(vox, "espacio", ambiguos)
        : { ok: false, error: vox("tareas.voz.espacio_no_encontrado"), faltan: ["espacio"] };
      const r = s.actualizarEspacio(espacio.id, { archivada: true });
      return r.ok
        ? { ok: true, respuesta: vox("tareas.voz.espacio_archivado", { nombre: r.espacio.nombre }), datos: { espacio_id: espacio.id } }
        : { ok: false, error: r.error };
    }

    case "tar_eliminar_espacio": {
      const { espacio, ambiguos } = espacioDeParametros();
      if (!espacio) return ambiguos.length ? ambiguedad(vox, "espacio", ambiguos)
        : { ok: false, error: vox("tareas.voz.espacio_no_encontrado"), faltan: ["espacio"] };
      const r = s.eliminarEspacio(espacio.id, { trasladarA: p.trasladarA });
      if (r?.requiereTraslado) {
        return {
          ok: false,
          error: vox("tareas.voz.espacio_con_datos", { tareas: r.tareas, adjuntos: r.adjuntos }),
          faltan: ["trasladarA"],
          candidatos: espacios.filter((e) => e.archivado === false && Number(e.id) !== Number(espacio.id)).map((e) => e.nombre),
        };
      }
      return r.ok
        ? { ok: true, respuesta: vox("tareas.voz.espacio_eliminado"), datos: { espacio_id: espacio.id } }
        : { ok: false, error: r.error };
    }

    case "tar_consultar_tareas": {
      const { espacio } = espacioDeParametros();
      const filtros = {
        espacio_id: espacio?.id || p.espacio_id || null,
        estado: p.estado || null,
        prioridad: p.prioridad || null,
        fecha: p.fecha || (/vencid/.test(frase) ? "vencidas" : null),
        q: p.q || null,
        ahora: instante,
      };
      const visibles = tareas.filter((t) => {
        if (filtros.espacio_id && Number(t.espacio_id) !== Number(filtros.espacio_id)) return false;
        if (filtros.estado && t.estado !== filtros.estado) return false;
        if (filtros.prioridad && t.prioridad !== filtros.prioridad) return false;
        if (filtros.fecha === "vencidas" && !t.vencida) return false;
        if (filtros.q && !`${t.titulo} ${t.descripcion}`.toLocaleLowerCase().includes(String(filtros.q).toLocaleLowerCase())) return false;
        return true;
      });
      if (!visibles.length) {
        return { ok: true, respuesta: vox("tareas.voz.sin_tareas_filtros"), datos: { tareas: [] } };
      }
      return {
        ok: true,
        respuesta: visibles.slice(0, 10).map((t) => `${t.titulo} [${t.estado}]`).join(". "),
        datos: { tareas: visibles.slice(0, 10) },
      };
    }

    case "tar_crear_tarea": {
      const { espacio, ambiguos } = espacioDeParametros();
      const titulo = p.titulo || extraerNombre(frase, "crea");
      if (!espacio) {
        if (ambiguos.length) return ambiguedad(vox, "espacio", ambiguos);
        if (!espacios.length) {
          return { ok: false, error: vox("tareas.voz.sin_espacios"), faltan: ["espacio"] };
        }
        if (espacios.length !== 1) {
          return {
            ok: false,
            error: vox("tareas.voz.espacio_para_tarea"),
            faltan: ["espacio"],
            candidatos: espacios.map((e) => e.nombre),
          };
        }
      }
      const espacioId = espacio?.id || espacios[0].id;
      if (!titulo) {
        return { ok: false, error: vox("tareas.voz.titulo_tarea"), faltan: ["titulo"] };
      }
      const fecha = p.fecha_limite || fechaRelativa(frase, instante);
      const r = s.crearTarea({
        espacio_id: espacioId,
        titulo,
        descripcion: p.descripcion,
        estado: normalizarEstado(frase, p.estado),
        prioridad: normalizarPrioridad(frase, p.prioridad),
        etiquetas: p.etiquetas,
        fecha_inicio: p.fecha_inicio,
        fecha_limite: fecha,
        crear_recordatorio: p.crear_recordatorio === true,
        crear_evento: p.crear_evento === true,
      });
      if (!r.ok) return { ok: false, error: r.error };
      return {
        ok: true,
        respuesta: vox("tareas.voz.tarea_creada", { titulo: r.tarea.titulo }),
        datos: { tarea_id: r.tarea.id, espacio_id: Number(espacioId) },
      };
    }

    case "tar_actualizar_tarea": {
      const { tarea, ambiguos } = tareaDeParametros();
      if (!tarea) return ambiguos.length ? ambiguedad(vox, "tarea", ambiguos)
        : { ok: false, error: vox("tareas.voz.tarea_no_encontrada"), faltan: ["tarea"] };
      const datos = {};
      if (p.titulo_nuevo || p.nuevo_titulo) datos.titulo = p.titulo_nuevo || p.nuevo_titulo;
      if (p.descripcion !== undefined) datos.descripcion = p.descripcion;
      if (p.estado) datos.estado = normalizarEstado(p.estado, tarea.estado);
      if (p.prioridad || /urgente|urgent|prioridad|priority/.test(frase)) {
        datos.prioridad = normalizarPrioridad(frase, p.prioridad || tarea.prioridad);
      }
      if (p.fecha_limite !== undefined) datos.fecha_limite = p.fecha_limite;
      else if (/\bfecha\b|\bdeadline\b|\blímite\b|\blimite\b|\bmañana\b|\btomorrow\b/.test(frase)) {
        const fecha = fechaRelativa(frase, instante);
        if (fecha) datos.fecha_limite = fecha;
      }
      if (p.espacio || p.espacio_id) {
        const rEspacio = espacioDeParametros();
        if (rEspacio.ambiguos.length) return ambiguedad(vox, "espacio", rEspacio.ambiguos);
        if (rEspacio.espacio) datos.espacio_id = rEspacio.espacio.id;
      }
      const r = s.actualizarTarea(tarea.id, datos);
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, respuesta: vox("tareas.voz.tarea_actualizada", { titulo: r.tarea.titulo }), datos: { tarea_id: r.tarea.id } };
    }

    case "tar_completar_tarea": {
      const { tarea, ambiguos } = tareaDeParametros();
      if (!tarea) return ambiguos.length ? ambiguedad(vox, "tarea", ambiguos)
        : { ok: false, error: vox("tareas.voz.tarea_no_encontrada"), faltan: ["tarea"] };
      const r = s.actualizarTarea(tarea.id, { completar: true });
      if (!r.ok) return { ok: false, error: r.error };
      return { ok: true, respuesta: vox("tareas.voz.tarea_completada", { titulo: r.tarea.titulo }), datos: { tarea_id: r.tarea.id, completada_en: r.tarea.completada_en } };
    }

    case "tar_eliminar_tarea": {
      const { tarea, ambiguos } = tareaDeParametros();
      if (!tarea) return ambiguos.length ? ambiguedad(vox, "tarea", ambiguos)
        : { ok: false, error: vox("tareas.voz.tarea_no_encontrada"), faltan: ["tarea"] };
      const r = s.eliminarTarea(tarea.id);
      return r.ok
        ? { ok: true, respuesta: vox("tareas.voz.tarea_eliminada"), datos: { tarea_id: Number(tarea.id), archivos_eliminados: r.archivos_eliminados } }
        : { ok: false, error: r.error };
    }

    default:
      return { ok: false, error: `Acción de tareas no soportada: ${accion}` };
  }
}

module.exports = {
  manejar,
  ACCIONES_TAREAS,
  ESCRITURA,
  POR_COMANDO,
  extraerNombre,
  fechaRelativa,
};

// ============================================================
// TAREAS — servicios del dominio de Productividad
// ------------------------------------------------------------
// Toda escritura pasa por aquí: las rutas HTTP y las acciones de
// voz/IA usan las mismas validaciones. No se ejecuta SQL libre ni
// se tocan rutas de archivo aportadas por el modelo.
//
// Los espacios son independientes de `workspaces` (Agentes) y de
// `agentes_tareas`. Los archivos viven en %VEXI_DATA_DIR%/tareas,
// nunca en la nube ni como BLOB dentro de SQLite.
// ============================================================
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const rutas = require("../../rutas");
const fechas = require("./lib/fechas");
const fechasGlobales = require("../organizacion/fechas");
const recordatorios = require("../organizacion/recordatorios");
const crearTraductor = require("../../database/i18n-db");

const ESTADOS = ["pendiente", "en_progreso", "completada", "cancelada"];
const PRIORIDADES = ["baja", "normal", "alta", "urgente"];
const ICONOS = ["listChecks", "folder", "briefcase", "heart", "star", "home", "book", "target", "calendarDays"];
const COLOR_DEFECTO = "#9fa0fd";
const MAX_TITULO = 200;
const MAX_TEXTO = 20000;

// Extensión y MIME deben coincidir. Aceptar sólo uno de los dos permite
// disfrazar un ejecutable con doble extensión o con `text/plain` falso.
const ARCHIVOS_PERMITIDOS = {
  ".png": new Set(["image/png"]),
  ".jpg": new Set(["image/jpeg"]),
  ".jpeg": new Set(["image/jpeg"]),
  ".gif": new Set(["image/gif"]),
  ".webp": new Set(["image/webp"]),
  ".pdf": new Set(["application/pdf"]),
  ".txt": new Set(["text/plain", "application/octet-stream"]),
  ".md": new Set(["text/plain", "text/markdown", "application/octet-stream"]),
  ".csv": new Set(["text/plain", "text/csv", "application/csv", "application/octet-stream"]),
  ".doc": new Set(["application/msword"]),
  ".docx": new Set([
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ]),
  ".xls": new Set(["application/vnd.ms-excel"]),
  ".xlsx": new Set([
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ]),
  ".ppt": new Set(["application/vnd.ms-powerpoint"]),
  ".pptx": new Set([
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ]),
  ".zip": new Set(["application/zip", "application/x-zip-compressed"]),
};

function texto(valor, max = MAX_TEXTO) {
  if (valor == null) return null;
  const limpio = String(valor).trim();
  return limpio ? limpio.slice(0, max) : null;
}

function entero(valor) {
  if (valor === null || valor === undefined || valor === "") return null;
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return null;
  return Math.trunc(numero);
}

function epoch(valor) {
  const numero = entero(valor);
  return numero == null || numero < 0 ? null : numero;
}

function arregloTextos(valor) {
  if (Array.isArray(valor)) return valor.map((x) => texto(x, 80)).filter(Boolean).slice(0, 30);
  if (typeof valor !== "string") return [];
  return valor.split(",").map((x) => texto(x, 80)).filter(Boolean).slice(0, 30);
}

function color(valor) {
  const candidato = String(valor || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(candidato) ? candidato.toLowerCase() : COLOR_DEFECTO;
}

function icono(valor) {
  const candidato = String(valor || "").trim();
  return ICONOS.includes(candidato) ? candidato : "listChecks";
}

function estado(valor, defecto) {
  const candidato = String(valor || "").trim();
  return ESTADOS.includes(candidato) ? candidato : defecto;
}

function prioridad(valor, defecto) {
  const candidato = String(valor || "").trim();
  return PRIORIDADES.includes(candidato) ? candidato : defecto;
}

function crearServicios(db) {
  const t = crearTraductor(db);

  function config(clave, defecto) {
    try {
      const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
      if (!fila || fila.valor == null || String(fila.valor) === "") return defecto;
      return fila.valor;
    } catch {
      return defecto;
    }
  }

  function configBool(clave, defecto) {
    const valor = config(clave, defecto ? "1" : "0");
    return valor === true || valor === 1 ||
      ["1", "true", "si", "sí", "on"].includes(String(valor).toLowerCase());
  }

  function configEntero(clave, defecto, minimo, maximo) {
    const numero = Number(config(clave, defecto));
    if (!Number.isFinite(numero)) return defecto;
    return Math.min(maximo, Math.max(minimo, Math.trunc(numero)));
  }

  function transaccion(fn) {
    // Reentrante: las acciones de voz pueden venir de una rutina que ya
    // abrió una transacción. En ese caso simplemente se continúa.
    if (db._tareasEnTransaccion) return fn();
    db.exec("BEGIN IMMEDIATE;");
    db._tareasEnTransaccion = true;
    try {
      const resultado = fn();
      db.exec("COMMIT;");
      return resultado;
    } catch (error) {
      try { db.exec("ROLLBACK;"); } catch { /* ya no hay transacción */ }
      throw error;
    } finally {
      db._tareasEnTransaccion = false;
    }
  }

  function ahora() {
    try {
      const fila = db.prepare("SELECT CAST(strftime('%s','now') AS INTEGER) * 1000 AS n").get();
      if (fila && fila.n) return Number(fila.n);
    } catch { /* BD sin reloj */ }
    return Date.now();
  }

  function historial(tareaId, espacioId, accion, detalle, instante) {
    db.prepare(`
      INSERT INTO tareas_historial (tarea_id, espacio_id, accion, detalle, creado_en)
      VALUES (?, ?, ?, ?, ?)
    `).run(tareaId, espacioId || null, accion, texto(detalle, 500), instante || ahora());
  }

  function fechasLocales(fila) {
    return {
      fecha_inicio_local: fila.fecha_inicio ? fechas.textoFechaLocal(fila.fecha_inicio) : null,
      fecha_limite_local: fila.fecha_limite ? fechas.textoFechaLocal(fila.fecha_limite) : null,
      hora_limite_local: fila.fecha_limite ? fechas.textoHoraLocal(fila.fecha_limite) : null,
    };
  }

  function vencida(fila, instante) {
    if (!fila.fecha_limite || ["completada", "cancelada"].includes(fila.estado)) return false;
    return fila.fecha_limite < (instante || ahora());
  }

  function statsEspacio(espacioId, instante) {
    const filas = db.prepare(`
      SELECT estado, fecha_limite FROM tareas WHERE espacio_id = ?
    `).all(espacioId);
    const total = filas.length;
    const completadas = filas.filter((f) => f.estado === "completada").length;
    const canceladas = filas.filter((f) => f.estado === "cancelada").length;
    const pendientes = filas.filter((f) => !["completada", "cancelada"].includes(f.estado)).length;
    const vencidas = filas.filter((f) => vencida(f, instante)).length;
    return {
      total,
      completadas,
      canceladas,
      pendientes,
      vencidas,
      progreso: total ? Math.round((completadas / total) * 100) : 0,
    };
  }

  function mapEspacio(fila, opciones = {}) {
    if (!fila) return null;
    const instante = opciones.ahora || ahora();
    const s = statsEspacio(fila.id, instante);
    return {
      id: fila.id,
      nombre: fila.nombre,
      descripcion: fila.descripcion || "",
      icono: fila.icono,
      color: fila.color,
      fecha_inicio: fila.fecha_inicio || null,
      fecha_limite: fila.fecha_limite || null,
      fecha_inicio_local: fila.fecha_inicio ? fechas.textoFechaLocal(fila.fecha_inicio) : null,
      fecha_limite_local: fila.fecha_limite ? fechas.textoFechaLocal(fila.fecha_limite) : null,
      estado: fila.estado,
      archivado: !!fila.archivado_en,
      archivado_en: fila.archivado_en || null,
      vencido: !!fila.fecha_limite && fila.fecha_limite < instante && !fila.archivado_en,
      creado_en: fila.creado_en,
      actualizado_en: fila.actualizado_en,
      ...s,
    };
  }

  function mapTarea(fila, opciones = {}) {
    if (!fila) return null;
    let etiquetas = [];
    try { etiquetas = JSON.parse(fila.etiquetas || "[]"); } catch { /* vacío */ }
    const instante = opciones.ahora || ahora();
    const checklist = db.prepare(`
      SELECT COUNT(*) AS n, SUM(CASE WHEN completado = 1 THEN 1 ELSE 0 END) AS hechos
      FROM tareas_checklist WHERE tarea_id = ?
    `).get(fila.id);
    const anotaciones = db.prepare(
      "SELECT COUNT(*) AS n FROM tareas_anotaciones WHERE tarea_id = ?"
    ).get(fila.id).n;
    const adjuntos = db.prepare(
      "SELECT COUNT(*) AS n FROM tareas_adjuntos WHERE tarea_id = ?"
    ).get(fila.id).n;
    return {
      id: fila.id,
      espacio_id: fila.espacio_id,
      espacio_nombre: fila.espacio_nombre || null,
      espacio_color: fila.espacio_color || null,
      espacio_fecha_limite: fila.espacio_fecha_limite || null,
      // Aviso informativo: la tarea conserva su fecha aunque exceda el plazo
      // del espacio. Nunca se reescribe automáticamente.
      supera_espacio: !!(fila.espacio_fecha_limite && fila.fecha_limite &&
        fila.fecha_limite > fila.espacio_fecha_limite &&
        !["completada", "cancelada"].includes(fila.estado)),
      titulo: fila.titulo,
      descripcion: fila.descripcion || "",
      estado: fila.estado,
      prioridad: fila.prioridad,
      etiquetas,
      fecha_inicio: fila.fecha_inicio || null,
      fecha_limite: fila.fecha_limite || null,
      completada_en: fila.completada_en || null,
      recordatorio_id: fila.recordatorio_id || null,
      agenda_evento_id: fila.agenda_evento_id || null,
      vencida: vencida(fila, instante),
      checklist_total: Number(checklist.n || 0),
      checklist_hechas: Number(checklist.hechos || 0),
      anotaciones_total: Number(anotaciones || 0),
      adjuntos_total: Number(adjuntos || 0),
      creado_en: fila.creado_en,
      actualizado_en: fila.actualizado_en,
      ...fechasLocales(fila),
    };
  }

  const SELECT_TAREA = `
    SELECT ta.*, es.nombre AS espacio_nombre, es.color AS espacio_color,
      es.fecha_limite AS espacio_fecha_limite
    FROM tareas ta JOIN tareas_espacios es ON es.id = ta.espacio_id
  `;

  function obtenerTarea(id) {
    return db.prepare(SELECT_TAREA + " WHERE ta.id = ?").get(id);
  }

  function detalleTarea(id) {
    const fila = obtenerTarea(id);
    if (!fila) return null;
    const checklist = db.prepare(
      "SELECT * FROM tareas_checklist WHERE tarea_id = ? ORDER BY orden ASC, id ASC"
    ).all(id);
    const anotaciones = db.prepare(
      "SELECT * FROM tareas_anotaciones WHERE tarea_id = ? ORDER BY creado_en ASC, id ASC"
    ).all(id);
    const adjuntos = db.prepare(
      "SELECT id, nombre, tipo_mime, tamano, creado_en FROM tareas_adjuntos WHERE tarea_id = ? ORDER BY creado_en DESC, id DESC"
    ).all(id);
    const historialTareas = db.prepare(
      "SELECT * FROM tareas_historial WHERE tarea_id = ? ORDER BY creado_en DESC, id DESC LIMIT 100"
    ).all(id);
    const mapeada = mapTarea(fila);
    return {
      ...mapeada,
      checklist,
      anotaciones,
      adjuntos,
      historial: historialTareas,
      progreso_checklist: checklist.length
        ? Math.round((checklist.filter((x) => x.completado).length / checklist.length) * 100)
        : 0,
    };
  }

  // ----------------------------------------------------------
  // ESPACIOS
  // ----------------------------------------------------------
  function listarEspacios(opciones = {}) {
    const instante = opciones.ahora || ahora();
    const where = [];
    const args = [];
    if (!opciones.archivadas) where.push("archivado_en IS NULL");
    else if (opciones.soloArchivadas) where.push("archivado_en IS NOT NULL");
    if (opciones.q) {
      const like = "%" + String(opciones.q).trim().slice(0, 120) + "%";
      where.push("(nombre LIKE ? OR descripcion LIKE ?)");
      args.push(like, like);
    }
    const sql = "SELECT * FROM tareas_espacios" +
      (where.length ? " WHERE " + where.join(" AND ") : "") +
      " ORDER BY archivado_en IS NOT NULL, nombre COLLATE NOCASE ASC";
    return db.prepare(sql).all(...args).map((f) => mapEspacio(f, { ahora: instante }));
  }

  function crearEspacio(datos = {}) {
    const nombre = texto(datos.nombre, 120);
    if (!nombre) return { ok: false, error: t("backend.err.tareas.nombre_requerido") };
    const duplicado = db.prepare(
      "SELECT id FROM tareas_espacios WHERE nombre = ? COLLATE NOCASE AND archivado_en IS NULL"
    ).get(nombre);
    if (duplicado) return { ok: false, error: t("backend.err.tareas.duplicado_espacio") };
    const instante = ahora();
    const info = db.prepare(`
      INSERT INTO tareas_espacios
        (nombre, descripcion, icono, color, fecha_inicio, fecha_limite, estado, archivado_en, creado_en, actualizado_en)
      VALUES (?, ?, ?, ?, ?, ?, 'activo', NULL, ?, ?)
    `).run(
      nombre,
      texto(datos.descripcion, 1000),
      icono(datos.icono),
      color(datos.color),
      epoch(datos.fecha_inicio),
      epoch(datos.fecha_limite),
      instante,
      instante
    );
    return { ok: true, espacio: mapEspacio(db.prepare("SELECT * FROM tareas_espacios WHERE id = ?").get(info.lastInsertRowid)) };
  }

  function actualizarEspacio(id, datos = {}, opciones = {}) {
    const fila = db.prepare("SELECT * FROM tareas_espacios WHERE id = ?").get(id);
    if (!fila) return { ok: false, error: t("backend.err.tareas.no_existe_espacio"), status: 404 };
    const cambios = [];
    const valores = [];
    const asignar = (columna, valor) => { cambios.push(columna + " = ?"); valores.push(valor); };

    if (Object.prototype.hasOwnProperty.call(datos, "nombre")) {
      const nombre = texto(datos.nombre, 120);
      if (!nombre) return { ok: false, error: t("backend.err.tareas.nombre_requerido") };
      const otro = db.prepare(
        "SELECT id FROM tareas_espacios WHERE nombre = ? COLLATE NOCASE AND id != ? AND archivado_en IS NULL"
      ).get(nombre, id);
      if (otro) return { ok: false, error: t("backend.err.tareas.duplicado_espacio") };
      asignar("nombre", nombre);
    }
    for (const clave of ["descripcion"]) {
      if (Object.prototype.hasOwnProperty.call(datos, clave)) asignar(clave, texto(datos[clave], 1000));
    }
    if (Object.prototype.hasOwnProperty.call(datos, "icono")) asignar("icono", icono(datos.icono));
    if (Object.prototype.hasOwnProperty.call(datos, "color")) asignar("color", color(datos.color));
    for (const clave of ["fecha_inicio", "fecha_limite"]) {
      // La fecha del espacio es independiente: nunca se propaga a sus tareas.
      if (Object.prototype.hasOwnProperty.call(datos, clave)) asignar(clave, epoch(datos[clave]));
    }
    if (Object.prototype.hasOwnProperty.call(datos, "archivada")) {
      const archivar = !!datos.archivada;
      asignar("archivado_en", archivar ? (fila.archivado_en || ahora()) : null);
      asignar("estado", archivar ? "archivado" : "activo");
    }
    if (!cambios.length) return { ok: false, error: t("backend.err.tareas.sin_cambios") };
    asignar("actualizado_en", ahora());
    valores.push(id);
    db.prepare(`UPDATE tareas_espacios SET ${cambios.join(", ")} WHERE id = ?`).run(...valores);
    return {
      ok: true,
      espacio: mapEspacio(db.prepare("SELECT * FROM tareas_espacios WHERE id = ?").get(id)),
    };
  }

  function eliminarEspacio(id, opciones = {}) {
    const fila = db.prepare("SELECT * FROM tareas_espacios WHERE id = ?").get(id);
    if (!fila) return { ok: false, error: t("backend.err.tareas.no_existe_espacio"), status: 404 };
    const total = db.prepare("SELECT COUNT(*) AS n FROM tareas WHERE espacio_id = ?").get(id).n;
    const traslado = entero(opciones.trasladarA);
    if (total && (!traslado || traslado === Number(id))) {
      const adjuntos = db.prepare(`
        SELECT COUNT(*) AS n FROM tareas_adjuntos a JOIN tareas t ON t.id = a.tarea_id
        WHERE t.espacio_id = ?
      `).get(id).n;
      return {
        ok: false,
        requiereTraslado: true,
        tareas: total,
        adjuntos,
        error: t("backend.err.tareas.trasladar_primero"),
      };
    }
    if (traslado) {
      const destino = db.prepare(
        "SELECT id FROM tareas_espacios WHERE id = ? AND id != ? AND archivado_en IS NULL"
      ).get(traslado, id);
      if (!destino) return { ok: false, error: t("backend.err.tareas.destino_invalido"), status: 400 };
    }
    return transaccion(() => {
      if (traslado) {
        db.prepare("UPDATE tareas SET espacio_id = ?, actualizado_en = ? WHERE espacio_id = ?")
          .run(traslado, ahora(), id);
        db.prepare(`
          INSERT INTO tareas_historial (tarea_id, espacio_id, accion, detalle, creado_en)
          SELECT id, ?, 'traslado', ?, ? FROM tareas WHERE espacio_id = ?
        `).run(traslado, t("tareas.historial.traslado_espacio"), ahora(), id);
      }
      db.prepare("DELETE FROM tareas_espacios WHERE id = ?").run(id);
      return { ok: true, trasladadas: traslado ? total : 0 };
    });
  }

  // ----------------------------------------------------------
  // VÍNCULOS OPCIONALES CON RECORDATORIOS / AGENDA
  // ----------------------------------------------------------
  function crearVinculos(tareaId, datos) {
    const fila = obtenerTarea(tareaId);
    if (!fila || !fila.fecha_limite) return;
    if (configBool("TAREAS_INTEGRACION_RECORDATORIOS", true) && datos.crear_recordatorio) {
      const r = recordatorios.crearRecordatorio(db, {
        titulo: t("tareas.vinculo.titulo", { titulo: fila.titulo.slice(0, 160) }),
        descripcion: datos.descripcion ? texto(datos.descripcion, 1000) : null,
        fecha_epoch_ms: fila.fecha_limite,
        origen: "sistema",
      });
      if (r.ok) db.prepare("UPDATE tareas SET recordatorio_id = ? WHERE id = ?").run(r.recordatorio.id, tareaId);
    }
    if (configBool("TAREAS_INTEGRACION_AGENDA", true) && datos.crear_evento) {
      const info = db.prepare(`
        INSERT INTO agenda_eventos (titulo, descripcion, fecha_local, hora_local, recurrencia, categoria)
        VALUES (?, ?, ?, ?, 'ninguna', 'otro')
      `).run(
        t("tareas.vinculo.titulo", { titulo: fila.titulo.slice(0, 160) }),
        datos.descripcion ? texto(datos.descripcion, 1000) : null,
        fechas.textoFechaLocal(fila.fecha_limite),
        fechas.textoHoraLocal(fila.fecha_limite)
      );
      db.prepare("UPDATE tareas SET agenda_evento_id = ? WHERE id = ?").run(info.lastInsertRowid, tareaId);
    }
  }

  function sincronizarVinculos(fila, datos, instante) {
    const cambioFecha = Object.prototype.hasOwnProperty.call(datos, "fecha_limite") &&
      epoch(datos.fecha_limite) !== fila.fecha_limite;
    if (cambioFecha) {
      const nueva = epoch(datos.fecha_limite);
      if (fila.recordatorio_id) {
        if (nueva == null) {
          recordatorios.cancelarRecordatorio(db, fila.recordatorio_id);
          db.prepare("UPDATE tareas SET recordatorio_id = NULL WHERE id = ?").run(fila.id);
        } else {
          db.prepare(`
            UPDATE recordatorios SET fecha_epoch_ms = ?, fecha_local = ?, hora_local = ?,
              notificado_en = NULL, actualizado_en = ? WHERE id = ?
          `).run(nueva, fechas.textoFechaLocal(nueva), fechas.textoHoraLocal(nueva), instante, fila.recordatorio_id);
        }
      }
      if (fila.agenda_evento_id) {
        if (nueva == null) {
          db.prepare("DELETE FROM agenda_eventos WHERE id = ?").run(fila.agenda_evento_id);
          db.prepare("UPDATE tareas SET agenda_evento_id = NULL WHERE id = ?").run(fila.id);
        } else {
          db.prepare(`
            UPDATE agenda_eventos SET fecha_local = ?, hora_local = ?, actualizado_en = ? WHERE id = ?
          `).run(fechas.textoFechaLocal(nueva), fechas.textoHoraLocal(nueva), instante, fila.agenda_evento_id);
        }
      }
    }
    const estadoFinal = datos.completar === true
      ? "completada"
      : Object.prototype.hasOwnProperty.call(datos, "estado")
        ? estado(datos.estado, fila.estado) : fila.estado;
    if (["completada", "cancelada"].includes(estadoFinal)) {
      if (fila.recordatorio_id) {
        recordatorios.cancelarRecordatorio(db, fila.recordatorio_id);
        db.prepare("UPDATE tareas SET recordatorio_id = NULL WHERE id = ?").run(fila.id);
      }
      if (fila.agenda_evento_id) {
        db.prepare("DELETE FROM agenda_eventos WHERE id = ?").run(fila.agenda_evento_id);
        db.prepare("UPDATE tareas SET agenda_evento_id = NULL WHERE id = ?").run(fila.id);
      }
    }
    if (datos.crear_recordatorio && fila.recordatorio_id == null &&
        !["completada", "cancelada"].includes(estadoFinal)) {
      crearVinculos(fila.id, { ...datos, crear_recordatorio: true, crear_evento: false });
    }
    if (datos.crear_evento && fila.agenda_evento_id == null &&
        !["completada", "cancelada"].includes(estadoFinal)) {
      crearVinculos(fila.id, { ...datos, crear_recordatorio: false, crear_evento: true });
    }
  }

  // ----------------------------------------------------------
  // TAREAS
  // ----------------------------------------------------------
  function listarTareas(filtros = {}) {
    const instante = filtros.ahora || ahora();
    const where = [];
    const args = [];
    if (filtros.espacio_id) {
      where.push("ta.espacio_id = ?");
      args.push(Number(filtros.espacio_id));
    }
    if (!filtros.incluir_archivadas) where.push("es.archivado_en IS NULL");
    if (filtros.estado && ESTADOS.includes(String(filtros.estado))) {
      where.push("ta.estado = ?");
      args.push(String(filtros.estado));
    }
    if (filtros.prioridad && PRIORIDADES.includes(String(filtros.prioridad))) {
      where.push("ta.prioridad = ?");
      args.push(String(filtros.prioridad));
    }
    if (filtros.q) {
      const like = "%" + String(filtros.q).trim().replace(/[\\%_]/g, "\\$&") + "%";
      where.push(`(ta.titulo LIKE ? ESCAPE '\\' OR ta.descripcion LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM tareas_anotaciones an WHERE an.tarea_id = ta.id
          AND an.texto LIKE ? ESCAPE '\\'))`);
      args.push(like, like, like);
    }
    const fecha = String(filtros.fecha || "");
    if (fecha === "hoy") {
      where.push("ta.fecha_limite >= ? AND ta.fecha_limite < ?");
      args.push(fechas.aLocalHoyInicio(instante), fechas.aLocalHoyFin(instante));
    } else if (fecha === "7dias") {
      where.push("ta.fecha_limite >= ? AND ta.fecha_limite < ?");
      args.push(instante, instante + 7 * 86400000);
    } else if (fecha === "mes") {
      where.push("ta.fecha_limite >= ? AND ta.fecha_limite < ?");
      args.push(instante, instante + 30 * 86400000);
    } else if (fecha === "vencidas") {
      where.push("ta.fecha_limite < ? AND ta.estado NOT IN ('completada','cancelada')");
      args.push(instante);
    } else if (fecha === "sin_fecha") {
      where.push("ta.fecha_limite IS NULL");
    } else if (fecha === "rango") {
      const desde = epoch(filtros.desde);
      const hasta = epoch(filtros.hasta);
      if (desde != null) { where.push("ta.fecha_limite >= ?"); args.push(desde); }
      if (hasta != null) { where.push("ta.fecha_limite <= ?"); args.push(hasta); }
    }
    const sql = SELECT_TAREA + (where.length ? " WHERE " + where.join(" AND ") : "") +
      " ORDER BY ta.estado IN ('completada','cancelada') ASC, " +
      "CASE ta.fecha_limite WHEN NULL THEN 1 ELSE 0 END ASC, ta.fecha_limite ASC, ta.id DESC";
    return db.prepare(sql).all(...args).map((f) => mapTarea(f, { ahora: instante }));
  }

  function crearTarea(datos = {}) {
    const espacioId = entero(datos.espacio_id);
    const espacio = db.prepare(
      "SELECT * FROM tareas_espacios WHERE id = ? AND archivado_en IS NULL"
    ).get(espacioId);
    if (!espacio) return { ok: false, error: t("backend.err.tareas.espacio_activo_requerido"), status: 400 };
    const titulo = texto(datos.titulo, MAX_TITULO);
    if (!titulo) return { ok: false, error: t("backend.err.tareas.titulo_requerido"), status: 400 };
    const instante = ahora();
    return transaccion(() => {
      const info = db.prepare(`
        INSERT INTO tareas
          (espacio_id, titulo, descripcion, estado, prioridad, etiquetas,
           fecha_inicio, fecha_limite, completada_en, creado_en, actualizado_en)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
      `).run(
        espacio.id,
        titulo,
        texto(datos.descripcion),
        estado(datos.estado, "pendiente"),
        prioridad(datos.prioridad, "normal"),
        JSON.stringify(arregloTextos(datos.etiquetas)),
        epoch(datos.fecha_inicio),
        epoch(datos.fecha_limite),
        instante,
        instante
      );
      const id = Number(info.lastInsertRowid);
      if (datos.checklist && Array.isArray(datos.checklist)) {
        datos.checklist.slice(0, 100).forEach((item, indice) => {
          db.prepare(`
            INSERT INTO tareas_checklist (tarea_id, texto, descripcion, completado, orden)
            VALUES (?, ?, ?, ?, ?)
          `).run(id, texto(item.texto || item, 300) || "Paso " + (indice + 1),
            texto(item.descripcion, 1000), item.completado ? 1 : 0, indice);
        });
      }
      crearVinculos(id, datos);
      historial(id, espacio.id, "creacion", t("tareas.historial.creacion"), instante);
      return { ok: true, tarea: detalleTarea(id) };
    });
  }

  function actualizarTarea(id, datos = {}) {
    const fila = obtenerTarea(id);
    if (!fila) return { ok: false, error: t("backend.err.tareas.no_existe_tarea"), status: 404 };
    const instante = ahora();
    const cambios = [];
    const valores = [];
    const asignar = (columna, valor) => { cambios.push(columna + " = ?"); valores.push(valor); };
    const eventos = [];

    if (Object.prototype.hasOwnProperty.call(datos, "espacio_id")) {
      const destino = db.prepare(
        "SELECT id FROM tareas_espacios WHERE id = ? AND archivado_en IS NULL"
      ).get(entero(datos.espacio_id));
      if (!destino) return { ok: false, error: t("backend.err.tareas.destino_invalido"), status: 400 };
      if (Number(destino.id) !== Number(fila.espacio_id)) {
        asignar("espacio_id", destino.id);
        eventos.push(["traslado", t("tareas.historial.traslado")]);
      }
    }
    if (Object.prototype.hasOwnProperty.call(datos, "titulo")) {
      const titulo = texto(datos.titulo, MAX_TITULO);
      if (!titulo) return { ok: false, error: t("backend.err.tareas.titulo_requerido"), status: 400 };
      asignar("titulo", titulo);
    }
    if (Object.prototype.hasOwnProperty.call(datos, "descripcion")) asignar("descripcion", texto(datos.descripcion));
    if (Object.prototype.hasOwnProperty.call(datos, "prioridad")) asignar("prioridad", prioridad(datos.prioridad, fila.prioridad));
    if (Object.prototype.hasOwnProperty.call(datos, "etiquetas")) asignar("etiquetas", JSON.stringify(arregloTextos(datos.etiquetas)));
    for (const clave of ["fecha_inicio", "fecha_limite"]) {
      if (Object.prototype.hasOwnProperty.call(datos, clave)) {
        const valor = epoch(datos[clave]);
        asignar(clave, valor);
        if (valor !== fila[clave]) {
          eventos.push([clave, valor
            ? t("tareas.historial.fecha", { fecha: fechas.textoFechaLocal(valor) })
            : t("tareas.historial.sin_fecha")]);
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(datos, "estado") || datos.completar === true) {
      const candidato = datos.completar === true ? "completada" : estado(datos.estado, fila.estado);
      asignar("estado", candidato);
      if (candidato !== fila.estado) {
        eventos.push(["estado", t("tareas.historial.estado", { antes: fila.estado, despues: candidato })]);
        // La fecha efectiva se conserva en el historial aunque se reabra.
        asignar("completada_en", candidato === "completada" ? (fila.completada_en || instante) : null);
      }
    }
    if (!cambios.length && !datos.crear_recordatorio && !datos.crear_evento) {
      return { ok: false, error: t("backend.err.tareas.sin_cambios") };
    }
    if (cambios.length) {
      asignar("actualizado_en", instante);
      valores.push(id);
    }
    return transaccion(() => {
      if (cambios.length) db.prepare(`UPDATE tareas SET ${cambios.join(", ")} WHERE id = ?`).run(...valores);
      sincronizarVinculos(fila, datos, instante);
      for (const [accion, detalle] of eventos) {
        historial(id, datos.espacio_id ? entero(datos.espacio_id) : fila.espacio_id, accion, detalle, instante);
      }
      return { ok: true, tarea: detalleTarea(id) };
    });
  }

  function eliminarTarea(id) {
    const fila = obtenerTarea(id);
    if (!fila) return { ok: false, error: t("backend.err.tareas.no_existe_tarea"), status: 404 };
    const archivos = db.prepare("SELECT * FROM tareas_adjuntos WHERE tarea_id = ?").all(id);
    return transaccion(() => {
      if (fila.recordatorio_id) recordatorios.cancelarRecordatorio(db, fila.recordatorio_id);
      if (fila.agenda_evento_id) db.prepare("DELETE FROM agenda_eventos WHERE id = ?").run(fila.agenda_evento_id);
      db.prepare("DELETE FROM tareas WHERE id = ?").run(id);
      for (const archivo of archivos) borrarArchivoDisco(archivo.ruta);
      return { ok: true, archivos_eliminados: archivos.length };
    });
  }

  function resumen() {
    const ahoraMs = ahora();
    const filas = db.prepare("SELECT estado, prioridad, fecha_limite FROM tareas").all();
    return {
      espacios: db.prepare("SELECT COUNT(*) AS n FROM tareas_espacios WHERE archivado_en IS NULL").get().n,
      espacios_archivados: db.prepare("SELECT COUNT(*) AS n FROM tareas_espacios WHERE archivado_en IS NOT NULL").get().n,
      tareas: filas.length,
      pendientes: filas.filter((f) => ["pendiente", "en_progreso"].includes(f.estado)).length,
      completadas: filas.filter((f) => f.estado === "completada").length,
      canceladas: filas.filter((f) => f.estado === "cancelada").length,
      vencidas: filas.filter((f) => vencida(f, ahoraMs)).length,
      ahora: ahoraMs,
    };
  }

  // ----------------------------------------------------------
  // CHECKLIST
  // ----------------------------------------------------------
  function listarChecklist(tareaId) {
    return db.prepare(
      "SELECT * FROM tareas_checklist WHERE tarea_id = ? ORDER BY orden ASC, id ASC"
    ).all(tareaId);
  }

  function crearChecklistItem(tareaId, datos = {}) {
    if (!obtenerTarea(tareaId)) return { ok: false, error: t("backend.err.tareas.no_existe_tarea"), status: 404 };
    const textoItem = texto(datos.texto, 300);
    if (!textoItem) return { ok: false, error: t("backend.err.tareas.texto_item_requerido"), status: 400 };
    const max = db.prepare("SELECT COALESCE(MAX(orden), -1) AS n FROM tareas_checklist WHERE tarea_id = ?").get(tareaId).n;
    const info = db.prepare(`
      INSERT INTO tareas_checklist (tarea_id, texto, descripcion, completado, orden)
      VALUES (?, ?, ?, ?, ?)
    `).run(tareaId, textoItem, texto(datos.descripcion, 1000), datos.completado ? 1 : 0,
      Number.isFinite(Number(datos.orden)) ? Math.trunc(Number(datos.orden)) : max + 1);
    return { ok: true, item: db.prepare("SELECT * FROM tareas_checklist WHERE id = ?").get(info.lastInsertRowid) };
  }

  function actualizarChecklistItem(tareaId, itemId, datos = {}) {
    const item = db.prepare(
      "SELECT * FROM tareas_checklist WHERE id = ? AND tarea_id = ?"
    ).get(itemId, tareaId);
    if (!item) return { ok: false, error: t("backend.err.tareas.no_existe_item"), status: 404 };
    const cambios = [];
    const valores = [];
    if (Object.prototype.hasOwnProperty.call(datos, "texto")) {
      const nuevo = texto(datos.texto, 300);
      if (!nuevo) return { ok: false, error: t("backend.err.tareas.texto_item_requerido"), status: 400 };
      cambios.push("texto = ?"); valores.push(nuevo);
    }
    if (Object.prototype.hasOwnProperty.call(datos, "descripcion")) {
      cambios.push("descripcion = ?"); valores.push(texto(datos.descripcion, 1000));
    }
    if (Object.prototype.hasOwnProperty.call(datos, "completado")) {
      cambios.push("completado = ?"); valores.push(datos.completado ? 1 : 0);
    }
    if (Object.prototype.hasOwnProperty.call(datos, "orden")) {
      cambios.push("orden = ?"); valores.push(Math.trunc(Number(datos.orden) || 0));
    }
    if (!cambios.length) return { ok: false, error: t("backend.err.tareas.sin_cambios"), status: 400 };
    cambios.push("actualizado_en = ?"); valores.push(ahora());
    valores.push(itemId);
    db.prepare(`UPDATE tareas_checklist SET ${cambios.join(", ")} WHERE id = ?`).run(...valores);
    return { ok: true, item: db.prepare("SELECT * FROM tareas_checklist WHERE id = ?").get(itemId) };
  }

  function eliminarChecklistItem(tareaId, itemId) {
    const resultado = db.prepare(
      "DELETE FROM tareas_checklist WHERE id = ? AND tarea_id = ?"
    ).run(itemId, tareaId);
    return resultado.changes ? { ok: true } : { ok: false, error: t("backend.err.tareas.no_existe_item"), status: 404 };
  }

  function reordenarChecklist(tareaId, ids) {
    if (!Array.isArray(ids)) return { ok: false, error: t("backend.err.tareas.falta_orden"), status: 400 };
    const actuales = listarChecklist(tareaId).map((x) => Number(x.id));
    const solicitados = ids.map(Number);
    if (solicitados.length !== actuales.length ||
        solicitados.some((id) => !actuales.includes(id)) ||
        new Set(solicitados).size !== solicitados.length) {
      return { ok: false, error: t("backend.err.tareas.orden_invalido"), status: 400 };
    }
    transaccion(() => {
      const actualizar = db.prepare(
        "UPDATE tareas_checklist SET orden = ?, actualizado_en = ? WHERE id = ? AND tarea_id = ?"
      );
      const instante = ahora();
      solicitados.forEach((id, indice) => actualizar.run(indice, instante, id, tareaId));
    });
    return { ok: true, items: listarChecklist(tareaId) };
  }

  // ----------------------------------------------------------
  // ANOTACIONES
  // ----------------------------------------------------------
  function listarAnotaciones(tareaId) {
    return db.prepare(
      "SELECT * FROM tareas_anotaciones WHERE tarea_id = ? ORDER BY creado_en ASC, id ASC"
    ).all(tareaId);
  }

  function crearAnotacion(tareaId, datos = {}) {
    if (!obtenerTarea(tareaId)) return { ok: false, error: t("backend.err.tareas.no_existe_tarea"), status: 404 };
    const contenido = texto(datos.texto);
    if (!contenido) return { ok: false, error: t("backend.err.tareas.texto_anotacion_requerido"), status: 400 };
    const instante = ahora();
    const info = db.prepare(`
      INSERT INTO tareas_anotaciones (tarea_id, texto, creado_en, actualizado_en)
      VALUES (?, ?, ?, ?)
    `).run(tareaId, contenido, instante, instante);
    return { ok: true, anotacion: db.prepare("SELECT * FROM tareas_anotaciones WHERE id = ?").get(info.lastInsertRowid) };
  }

  function actualizarAnotacion(tareaId, id, datos = {}) {
    const contenido = texto(datos.texto);
    if (!contenido) return { ok: false, error: t("backend.err.tareas.texto_anotacion_requerido"), status: 400 };
    const resultado = db.prepare(`
      UPDATE tareas_anotaciones SET texto = ?, actualizado_en = ? WHERE id = ? AND tarea_id = ?
    `).run(contenido, ahora(), id, tareaId);
    if (!resultado.changes) return { ok: false, error: t("backend.err.tareas.no_existe_anotacion"), status: 404 };
    return { ok: true, anotacion: db.prepare("SELECT * FROM tareas_anotaciones WHERE id = ?").get(id) };
  }

  function eliminarAnotacion(tareaId, id) {
    const resultado = db.prepare(
      "DELETE FROM tareas_anotaciones WHERE id = ? AND tarea_id = ?"
    ).run(id, tareaId);
    return resultado.changes ? { ok: true } : { ok: false, error: t("backend.err.tareas.no_existe_anotacion"), status: 404 };
  }

  // ----------------------------------------------------------
  // ADJUNTOS
  // ----------------------------------------------------------
  function limiteAdjuntoMb() {
    return configEntero("TAREAS_ADJUNTO_MAX_MB", 20, 1, 500);
  }

  function validarArchivo(archivo) {
    const nombreOriginal = String(archivo?.originalname || "").trim();
    const base = path.basename(nombreOriginal.replace(/\\/g, "/"));
    if (!base || [".", ".."].includes(base)) return { ok: false, error: t("backend.err.tareas.nombre_archivo_invalido") };
    if (/[\x00-\x1f]/.test(base)) return { ok: false, error: t("backend.err.tareas.nombre_archivo_invalido") };
    const extension = path.extname(base).toLowerCase();
    const mime = String(archivo?.mimetype || "application/octet-stream").toLowerCase().split(";")[0].trim();
    const permitidos = ARCHIVOS_PERMITIDOS[extension];
    if (!permitidos || !permitidos.has(mime)) {
      return { ok: false, error: t("backend.err.tareas.archivo_invalido") };
    }
    const maxMb = limiteAdjuntoMb();
    const buffer = Buffer.isBuffer(archivo?.buffer) ? archivo.buffer : null;
    if (!buffer) return { ok: false, error: t("backend.err.tareas.archivo_invalido") };
    const tamano = Number(archivo?.size ?? buffer.length);
    if (!Number.isFinite(tamano) || tamano <= 0) return { ok: false, error: t("backend.err.tareas.archivo_vacio") };
    // multer rellena `size`; si alguien lo falsifica, el bytes real manda.
    if (tamano !== buffer.length) return { ok: false, error: t("backend.err.tareas.archivo_invalido") };
    if (tamano > maxMb * 1024 * 1024) {
      return { ok: false, error: t("backend.err.tareas.archivo_grande", { mb: maxMb }) };
    }
    return {
      ok: true,
      nombre: base.replace(/[\\/:*?"<>|]/g, "_").slice(0, 160),
      extension,
      mime,
      tamano,
      buffer,
    };
  }

  function rutaDisco(rutaGuardada) {
    const abs = path.resolve(rutas.resolverRuta(rutaGuardada));
    const base = path.resolve(rutas.TAREAS_ADJUNTOS_DIR);
    const rel = path.relative(base, abs);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    return abs;
  }

  function borrarArchivoDisco(rutaGuardada) {
    const abs = rutaDisco(rutaGuardada);
    if (!abs) return false;
    try {
      fs.unlinkSync(abs);
      return true;
    } catch (error) {
      return error.code === "ENOENT";
    }
  }

  function guardarAdjunto(tareaId, archivo) {
    if (!obtenerTarea(tareaId)) return { ok: false, error: t("backend.err.tareas.no_existe_tarea"), status: 404 };
    const validado = validarArchivo(archivo);
    if (!validado.ok) return validado;
    const duplicado = db.prepare(`
      SELECT id, nombre FROM tareas_adjuntos
      WHERE tarea_id = ? AND nombre = ? AND tamano = ?
    `).get(tareaId, validado.nombre, validado.tamano);
    if (duplicado) {
      return { ok: false, error: t("backend.err.tareas.duplicado_archivo"), duplicado: true, adjunto_id: duplicado.id };
    }
    const interno = crypto.randomUUID() + validado.extension;
    const directorio = rutas.TAREAS_ADJUNTOS_DIR;
    fs.mkdirSync(directorio, { recursive: true });
    const abs = path.join(directorio, interno);
    // El archivo se escribe antes de anotarlo en la BD: nunca queda una fila
    // apuntando a un archivo que no llegó a guardarse.
    fs.writeFileSync(abs, validado.buffer);
    try {
      const info = db.prepare(`
        INSERT INTO tareas_adjuntos
          (tarea_id, nombre, nombre_interno, ruta, tipo_mime, tamano, creado_en)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(tareaId, validado.nombre, interno,
        rutas.rutaParaGuardar(abs), validado.mime, validado.tamano, ahora());
      return {
        ok: true,
        adjunto: db.prepare(
          "SELECT id, nombre, tipo_mime, tamano, creado_en FROM tareas_adjuntos WHERE id = ?"
        ).get(info.lastInsertRowid),
      };
    } catch (error) {
      try { fs.unlinkSync(abs); } catch { /* noop */ }
      throw error;
    }
  }

  function obtenerAdjunto(id) {
    const fila = db.prepare("SELECT * FROM tareas_adjuntos WHERE id = ?").get(id);
    if (!fila) return null;
    const abs = rutaDisco(fila.ruta);
    if (!abs || !fs.existsSync(abs)) return null;
    return { ...fila, ruta_absoluta: abs };
  }

  function eliminarAdjunto(id) {
    const fila = db.prepare("SELECT * FROM tareas_adjuntos WHERE id = ?").get(id);
    if (!fila) return { ok: false, error: t("backend.err.tareas.no_existe_archivo"), status: 404 };
    // Borrar primero en disco evita huérfanos; si falla, conservamos la fila
    // para que el usuario pueda volver a intentarlo o descargar el archivo.
    if (!borrarArchivoDisco(fila.ruta)) {
      return { ok: false, error: t("backend.err.tareas.borrar_archivo"), status: 500 };
    }
    db.prepare("DELETE FROM tareas_adjuntos WHERE id = ?").run(id);
    return { ok: true };
  }

  // ----------------------------------------------------------
  // AVISOS DE VENCIMIENTO
  // ----------------------------------------------------------
  function emitirAviso({ tipo, evento, id, clave, titulo, mensaje, bandeja, idioma }) {
    const insertar = db.prepare(`
      INSERT OR IGNORE INTO tareas_avisos (clave_dedup, tarea_id, espacio_id, tipo, evento)
      VALUES (?, ?, ?, ?, ?)
    `);
    const resultado = insertar.run(
      clave,
      tipo === "tarea" ? id : null,
      tipo === "espacio" ? id : null,
      tipo,
      evento
    );
    if (!resultado.changes) return { emitida: false, motivo: "duplicada" };

    const aviso = bandeja && typeof bandeja.emitir === "function"
      ? bandeja.emitir({
          tipo: "sistema",
          destino: "tareas",
          origen_id: tipo + ":" + id,
          clave_dedup: clave,
          titulo,
          mensaje,
          nivel: evento === "vencido" ? "aviso" : "info",
        })
      : { emitida: false, motivo: "sin_bandeja" };

    // El toast lo lanza el entregador central al recibir `bandeja.on("nueva")`.
    // Así Tareas comparte URL profunda, acción «Abrir en Vexi» y dedupe con
    // agenda, plugins y actualizaciones, sin duplicar el aviso.
    return { emitida: true, aviso, idioma };
  }

  function procesarVencimientos(opciones = {}) {
    if (!configBool("TAREAS_NOTIFICACIONES_ACTIVAS", true)) {
      return { activo: false, tareas: 0, espacios: 0, excesos_espacio: 0 };
    }
    const instante = opciones.ahora || ahora();
    const anticipationHoras = configEntero("TAREAS_ANTICIPACION_HORAS", 24, 0, 720);
    const horizonte = instante + anticipationHoras * 3600000;
    const idioma = opciones.idioma === "en" ? "en" : "es";
    let contadorTareas = 0;
    let contadorEspacios = 0;

    const tareas = db.prepare(`
      SELECT ta.*, es.nombre AS espacio_nombre, es.fecha_limite AS espacio_fecha_limite
      FROM tareas ta
      JOIN tareas_espacios es ON es.id = ta.espacio_id
      WHERE ta.fecha_limite IS NOT NULL
        AND ta.estado NOT IN ('completada','cancelada')
        AND ta.fecha_limite <= ?
      ORDER BY ta.fecha_limite ASC
    `).all(horizonte);
    for (const fila of tareas) {
      const vencidaAhora = fila.fecha_limite <= instante;
      const evento = vencidaAhora ? "vencido" : "proximo";
      const clave = "tareas:tarea:" + fila.id + ":" + evento +
        (vencidaAhora ? "" : ":" + fila.fecha_limite);
      const titulo = t(
        vencidaAhora ? "tareas.notif.tarea_vencida" : "tareas.notif.tarea_proxima",
        { titulo: fila.titulo }, idioma
      );
      const mensaje = t(
        vencidaAhora ? "tareas.notif.mensaje.vencido" : "tareas.notif.mensaje.proximo",
        {
          entidad: fila.titulo,
          espacio: fila.espacio_nombre
            ? t("tareas.notif.etiqueta_espacio", { nombre: fila.espacio_nombre }, idioma) + " · "
            : "",
          cuando: fechasGlobales.describirInstante(fila.fecha_limite, instante, idioma),
        }, idioma
      );
      const r = emitirAviso({
        tipo: "tarea", evento, id: fila.id, clave, titulo, mensaje,
        bandeja: opciones.bandeja, idioma,
      });
      if (r.emitida) contadorTareas++;
    }

    const espacios = db.prepare(`
      SELECT * FROM tareas_espacios
      WHERE fecha_limite IS NOT NULL AND archivado_en IS NULL AND fecha_limite <= ?
      ORDER BY fecha_limite ASC
    `).all(horizonte);
    for (const fila of espacios) {
      const vencidoAhora = fila.fecha_limite <= instante;
      const evento = vencidoAhora ? "vencido" : "proximo";
      const clave = "tareas:espacio:" + fila.id + ":" + evento +
        (vencidoAhora ? "" : ":" + fila.fecha_limite);
      const titulo = t(
        vencidoAhora ? "tareas.notif.espacio_vencido" : "tareas.notif.espacio_proximo",
        { titulo: fila.nombre }, idioma
      );
      const mensaje = t(
        vencidoAhora ? "tareas.notif.mensaje.vencido" : "tareas.notif.mensaje.proximo",
        {
          entidad: fila.nombre,
          espacio: "",
          cuando: fechasGlobales.describirInstante(fila.fecha_limite, instante, idioma),
        }, idioma
      );
      const r = emitirAviso({
        tipo: "espacio", evento, id: fila.id, clave, titulo, mensaje,
        bandeja: opciones.bandeja, idioma,
      });
      if (r.emitida) contadorEspacios++;
    }

    // El plazo del espacio es independiente: avisar si una tarea lo supera
    // nunca debe reescribir su fecha_limite. Se revisa aparte del horizonte
    // de vencimientos para cubrir también plazos lejanos del espacio.
    const excesos = db.prepare(`
      SELECT ta.id, ta.titulo, ta.fecha_limite, es.nombre AS espacio_nombre,
        es.fecha_limite AS espacio_fecha_limite
      FROM tareas ta
      JOIN tareas_espacios es ON es.id = ta.espacio_id
      WHERE es.archivado_en IS NULL
        AND es.fecha_limite IS NOT NULL
        AND ta.fecha_limite IS NOT NULL
        AND ta.fecha_limite > es.fecha_limite
        AND ta.estado NOT IN ('completada','cancelada')
    `).all();
    for (const fila of excesos) {
      const clave = "tareas:tarea:" + fila.id + ":supera_espacio:" +
        fila.espacio_fecha_limite + ":" + fila.fecha_limite;
      emitirAviso({
        tipo: "tarea",
        evento: "proximo",
        id: fila.id,
        clave,
        titulo: t("tareas.notif.tarea_supera_espacio", { titulo: fila.titulo }, idioma),
        mensaje: t("tareas.notif.mensaje_supera", {
          titulo: fila.titulo,
          espacio: fila.espacio_nombre
            ? t("tareas.notif.etiqueta_espacio", { nombre: fila.espacio_nombre }, idioma) + " · "
            : "",
          fecha_espacio: fechasGlobales.describirInstante(fila.espacio_fecha_limite, instante, idioma),
          fecha_tarea: fechasGlobales.describirInstante(fila.fecha_limite, instante, idioma),
        }, idioma),
        bandeja: opciones.bandeja,
        idioma,
      });
    }

    return {
      activo: true,
      ahora: instante,
      horizonte,
      tareas: contadorTareas,
      espacios: contadorEspacios,
      excesos_espacio: excesos.length,
    };
  }

  return {
    ESTADOS,
    PRIORIDADES,
    ICONOS,
    listarEspacios,
    crearEspacio,
    actualizarEspacio,
    eliminarEspacio,
    statsEspacio,
    listarTareas,
    crearTarea,
    actualizarTarea,
    eliminarTarea,
    obtenerTarea,
    detalleTarea,
    resumen,
    listarChecklist,
    crearChecklistItem,
    actualizarChecklistItem,
    eliminarChecklistItem,
    reordenarChecklist,
    listarAnotaciones,
    crearAnotacion,
    actualizarAnotacion,
    eliminarAnotacion,
    validarArchivo,
    limiteAdjuntoMb,
    guardarAdjunto,
    obtenerAdjunto,
    eliminarAdjunto,
    procesarVencimientos,
  };
}

module.exports = { crearServicios, ESTADOS, PRIORIDADES, ICONOS, ARCHIVOS_PERMITIDOS };

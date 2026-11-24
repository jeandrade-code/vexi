// ============================================================
// Rutas de organización esencial: notas, recordatorios y «Mi día».
// La misma BD alimenta al panel y a la voz: no hay cachés propias.
// ============================================================
"use strict";

const fechas = require(pathJoin("organizacion", "fechas"));
const recordatorios = require(pathJoin("organizacion", "recordatorios"));
const consultas = require(pathJoin("organizacion", "consultas"));
const notificaciones = require(pathJoin("organizacion", "notificaciones"));
const crearTraductor = require(pathJoin("..", "database", "i18n-db"));

function pathJoin(...partes) {
  return require("node:path").join(__dirname, "..", "..", ...partes);
}

function entero(valor) {
  const n = Number(valor);
  if (valor === null || valor === undefined || valor === "") return null;
  return Number.isFinite(n) ? Math.round(n) : null;
}

function mapearNota(nota) {
  if (!nota) return nota;
  let etiquetas = [];
  try { etiquetas = JSON.parse(nota.etiquetas || "[]"); } catch { /* vacío */ }
  return { ...nota, etiquetas: Array.isArray(etiquetas) ? etiquetas : [] };
}

function mapearRecordatorio(recordatorio) {
  if (!recordatorio) return recordatorio;
  let recurrencia;
  try { recurrencia = JSON.parse(recordatorio.recurrencia || "{}"); } catch { recurrencia = {}; }
  return {
    ...recordatorio,
    recurrencia: {
      tipo: recurrencia.tipo || "ninguna",
      dias: Array.isArray(recurrencia.dias) ? recurrencia.dias : [],
      hora_local: recurrencia.hora_local || null,
      dia_mes: Number.isFinite(Number(recurrencia.dia_mes)) ? Number(recurrencia.dia_mes) : null,
    },
  };
}

function registrar(app, { db, bandeja }) {
  const t = crearTraductor(db);

  function idiomaDe(req) {
    const explicito = String(req?.body?.idioma || req?.query?.idioma || "");
    if (explicito === "es" || explicito === "en") return explicito;
    try {
      const guardado = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get()?.valor;
      return guardado === "en" ? "en" : "es";
    } catch { return "es"; }
  }

  // Un `ahora` con basura no debe convertirse en 500 ni en 1970.
  function validarAhora(req, res) {
    const crudo = req.query.ahora;
    if (crudo === undefined || crudo === null || crudo === "") return { ok: true, valor: null };
    const n = Number(crudo);
    if (!Number.isFinite(n) || n <= 0) {
      res.status(400).json({ error: t("err.ahora_invalido") });
      return { ok: false };
    }
    return { ok: true, valor: n };
  }

  // Los filtros nombrados comparten el intérprete de rangos con la voz.
  function rangoDe(req, ahora) {
    const nombre = String(req.query.rango || "").trim();
    if (!/^(hoy|manana|mañana|semana|mes|today|tomorrow|week|month|\d{4}-\d{2}-\d{2})$/i.test(nombre)) return null;
    return consultas.parsearRango(nombre, ahora ?? req.query.ahora, idiomaDe(req));
  }

  // Paginación opcional. Sin parámetros se devuelve todo, como hasta ahora.
  function paginar(req, filas) {
    const limite = entero(req.query.limit);
    const desplazamiento = entero(req.query.offset);
    if (limite == null || limite <= 0) return filas;
    const inicio = desplazamiento != null && desplazamiento > 0 ? desplazamiento : 0;
    return filas.slice(inicio, inicio + Math.min(limite, 1000));
  }

  // ------------------------------------------------------------
  // NOTAS
  // ------------------------------------------------------------
  app.get("/api/notas", (req, res) => {
    const valido = validarAhora(req, res);
    if (!valido.ok) return;
    const rango = rangoDe(req, valido.valor);
    const incluirArchivadas = req.query.archivadas === "1" || req.query.archivadas === "true";
    if (rango) {
      return res.json(paginar(req, consultas.listarNotas(db, rango, incluirArchivadas).map(mapearNota)));
    }
    const sql = incluirArchivadas
      ? "SELECT * FROM notas ORDER BY fijada DESC, actualizado_en DESC"
      : "SELECT * FROM notas WHERE archivada = 0 ORDER BY fijada DESC, actualizado_en DESC";
    res.json(paginar(req, db.prepare(sql).all().map(mapearNota)));
  });

  app.post("/api/notas", (req, res) => {
    const resultado = recordatorios.crearNota(db, {
      titulo: req.body?.titulo,
      contenido: req.body?.contenido,
      categoria: req.body?.categoria,
      etiquetas: req.body?.etiquetas,
      fijada: req.body?.fijada,
    });
    if (!resultado.ok) return res.status(400).json({ error: resultado.error });
    res.status(201).json(mapearNota(resultado.nota));
  });

  app.get("/api/notas/:id", (req, res) => {
    const nota = db.prepare("SELECT * FROM notas WHERE id = ?").get(req.params.id);
    if (!nota) return res.status(404).json({ error: t("err.no_existe_nota") });
    res.json(mapearNota(nota));
  });

  app.put("/api/notas/:id", (req, res) => {
    const nota = db.prepare("SELECT * FROM notas WHERE id = ?").get(req.params.id);
    if (!nota) return res.status(404).json({ error: t("err.no_existe_nota") });
    const contenido = String(req.body?.contenido ?? "").trim();
    if (!contenido) return res.status(400).json({ error: t("err.nota_vacia") });
    db.prepare(`
      UPDATE notas
      SET titulo = ?, contenido = ?, categoria = ?, etiquetas = ?, fijada = ?,
          archivada = ?, actualizado_en = CAST(strftime('%s','now') AS INTEGER) * 1000
      WHERE id = ?
    `).run(
      req.body?.titulo ? String(req.body.titulo).trim().slice(0, 200) : null,
      contenido,
      req.body?.categoria ? String(req.body.categoria).trim() : null,
      JSON.stringify(Array.isArray(req.body?.etiquetas) ? req.body.etiquetas : []),
      req.body?.fijada ? 1 : 0,
      req.body?.archivada === undefined ? nota.archivada : (req.body.archivada ? 1 : 0),
      req.params.id
    );
    res.json(mapearNota(db.prepare("SELECT * FROM notas WHERE id = ?").get(req.params.id)));
  });

  app.patch("/api/notas/:id", (req, res) => {
    const nota = db.prepare("SELECT id FROM notas WHERE id = ?").get(req.params.id);
    if (!nota) return res.status(404).json({ error: t("err.no_existe_nota") });
    const cambios = [];
    const valores = [];
    if (Object.prototype.hasOwnProperty.call(req.body || {}, "fijada")) {
      cambios.push("fijada = ?");
      valores.push(req.body.fijada ? 1 : 0);
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, "archivada")) {
      cambios.push("archivada = ?");
      valores.push(req.body.archivada ? 1 : 0);
    }
    if (!cambios.length) return res.status(400).json({ error: t("err.sin_cambios") });
    cambios.push("actualizado_en = CAST(strftime('%s','now') AS INTEGER) * 1000");
    valores.push(req.params.id);
    db.prepare(`UPDATE notas SET ${cambios.join(", ")} WHERE id = ?`).run(...valores);
    res.json(mapearNota(db.prepare("SELECT * FROM notas WHERE id = ?").get(req.params.id)));
  });

  app.delete("/api/notas/:id", (req, res) => {
    const nota = db.prepare("SELECT id FROM notas WHERE id = ?").get(req.params.id);
    if (!nota) return res.status(404).json({ error: t("err.no_existe_nota") });
    db.prepare("DELETE FROM notas WHERE id = ?").run(req.params.id);
    res.json({ ok: true });
  });

  // ------------------------------------------------------------
  // RECORDATORIOS — las rutas fijas van ANTES de /:id
  // ------------------------------------------------------------
  app.get("/api/recordatorios", (req, res) => {
    const valido = validarAhora(req, res);
    if (!valido.ok) return;
    const rango = rangoDe(req, valido.valor);
    if (rango) {
      return res.json(paginar(req, consultas.listarRecordatorios(db, rango).map(mapearRecordatorio)));
    }
    const estado = String(req.query.estado || "");
    let sql = "SELECT * FROM recordatorios";
    const args = [];
    if (estado) {
      sql += " WHERE estado = ?";
      args.push(estado);
    }
    sql += " ORDER BY fecha_epoch_ms ASC";
    res.json(paginar(req, db.prepare(sql).all(...args).map(mapearRecordatorio)));
  });

  app.post("/api/recordatorios", (req, res) => {
    const resultado = recordatorios.crearRecordatorio(db, req.body || {});
    if (!resultado.ok) return res.status(400).json({ error: resultado.error });
    res.status(201).json(mapearRecordatorio(resultado.recordatorio));
  });

  app.post("/api/recordatorios/desde-texto", (req, res) => {
    const resultado = recordatorios.crearRecordatorioDesdeTexto(db, {
      texto: req.body?.texto || req.body?.comando,
      titulo: req.body?.titulo,
      origen: req.body?.origen || "panel",
      ahora: req.body?.ahora,
      idioma: idiomaDe(req),
    });
    if (!resultado.ok) {
      return res.status(400).json({
        error: resultado.pregunta || "No se pudo interpretar el recordatorio",
        pregunta: resultado.pregunta || null,
      });
    }
    res.status(201).json({
      ok: true,
      recordatorio: mapearRecordatorio(resultado.recordatorio),
      mensaje: resultado.mensaje,
      interpretacion: {
        fecha_local: resultado.recordatorio.fecha_local,
        hora_local: resultado.recordatorio.hora_local,
        recurrencia: JSON.parse(resultado.recordatorio.recurrencia),
        texto: resultado.parseo.resto,
      },
    });
  });

  app.get("/api/recordatorios/vencidos", (req, res) => {
    const ahora = entero(req.query.ahora) || recordatorios.ahoraMs(db);
    res.json(db.prepare(`
      SELECT * FROM recordatorios
      WHERE estado IN ('pendiente','notificado') AND fecha_epoch_ms <= ?
      ORDER BY fecha_epoch_ms DESC
    `).all(ahora));
  });

  app.get("/api/recordatorios/entregas", (req, res) => {
    res.json(db.prepare(`
      SELECT e.*, r.titulo FROM recordatorios_entregas e
      JOIN recordatorios r ON r.id = e.recordatorio_id
      ORDER BY e.id DESC LIMIT 200
    `).all());
  });

  app.post("/api/recordatorios/procesar", async (req, res) => {
    try {
      // El endpoint explícito del panel usa el notificador real: si la voz
      // está activada, se espera a SAPI antes de marcar la entrega.
      res.json(await recordatorios.procesar(db, {
        ahora: req.body?.ahora,
        bandeja,
      }));
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  app.get("/api/recordatorios/:id", (req, res) => {
    const fila = db.prepare("SELECT * FROM recordatorios WHERE id = ?").get(req.params.id);
    if (!fila) return res.status(404).json({ error: t("err.no_existe_recordatorio") });
    res.json(mapearRecordatorio(fila));
  });

  app.put("/api/recordatorios/:id", (req, res) => {
    const fila = db.prepare("SELECT * FROM recordatorios WHERE id = ?").get(req.params.id);
    if (!fila) return res.status(404).json({ error: t("err.no_existe_recordatorio") });
    const titulo = String(req.body?.titulo || "").trim();
    const epoch = entero(req.body?.fecha_epoch_ms);
    const estadoSolicitado = req.body?.estado === undefined ? fila.estado : String(req.body.estado);
    if (req.body?.estado !== undefined &&
        !["pendiente", "notificado", "completado", "cancelado"].includes(estadoSolicitado)) {
      return res.status(400).json({ error: t("err.estado_invalido") });
    }
    if (estadoSolicitado === "cancelado") {
      const cancelado = recordatorios.cancelarRecordatorio(db, fila.id);
      return res.json(mapearRecordatorio(cancelado.recordatorio));
    }
    if (!titulo) return res.status(400).json({ error: t("err.falta_titulo_recordatorio") });
    if (epoch == null) return res.status(400).json({ error: t("err.falta_fecha_recordatorio") });
    db.prepare(`
      UPDATE recordatorios
      SET titulo = ?, descripcion = ?, fecha_epoch_ms = ?, fecha_local = ?, hora_local = ?,
          recurrencia = ?, estado = ?, notificado_en = ?,
          actualizado_en = CAST(strftime('%s','now') AS INTEGER) * 1000
      WHERE id = ?
    `).run(
      titulo.slice(0, 200),
      req.body?.descripcion ? String(req.body.descripcion).slice(0, 1000) : null,
      epoch,
      fechas.textoFechaLocal(epoch),
      fechas.textoHoraLocal(epoch),
      JSON.stringify(req.body?.recurrencia || { tipo: "ninguna", dias: [], hora_local: null }),
      estadoSolicitado,
      req.body?.estado === undefined ? fila.notificado_en : null,
      req.params.id
    );
    res.json(mapearRecordatorio(db.prepare("SELECT * FROM recordatorios WHERE id = ?").get(req.params.id)));
  });

  app.patch("/api/recordatorios/:id", (req, res) => {
    const fila = db.prepare("SELECT id FROM recordatorios WHERE id = ?").get(req.params.id);
    if (!fila) return res.status(404).json({ error: t("err.no_existe_recordatorio") });
    const estado = String(req.body?.estado || "");
    if (!["pendiente", "completado", "cancelado"].includes(estado)) {
      return res.status(400).json({ error: t("err.estado_invalido") });
    }
    if (estado === "cancelado") {
      const cancelado = recordatorios.cancelarRecordatorio(db, fila.id);
      return res.json(mapearRecordatorio(cancelado.recordatorio));
    }
    db.prepare(`
      UPDATE recordatorios SET estado = ?, completado_en = ?, actualizado_en = ? WHERE id = ?
    `).run(
      estado,
      estado === "completado" ? recordatorios.ahoraMs(db) : null,
      recordatorios.ahoraMs(db),
      req.params.id
    );
    res.json(mapearRecordatorio(db.prepare("SELECT * FROM recordatorios WHERE id = ?").get(req.params.id)));
  });

  app.delete("/api/recordatorios/:id", (req, res) => {
    const fila = db.prepare("SELECT id FROM recordatorios WHERE id = ?").get(req.params.id);
    if (!fila) return res.status(404).json({ error: t("err.no_existe_recordatorio") });
    db.prepare("DELETE FROM recordatorios WHERE id = ?").run(req.params.id);
    res.json({ ok: true });
  });

  // ------------------------------------------------------------
  // MI DÍA Y UTILIDADES COMPARTIDAS
  // ------------------------------------------------------------
  app.get("/api/mi-dia", (req, res) => {
    const valido = validarAhora(req, res);
    if (!valido.ok) return;
    const ahora = valido.valor ?? entero(req.query.ahora);
    const rango = rangoDe(req, valido.valor);
    if (!rango) {
      return res.json(recordatorios.obtenerMiDia(db, ahora));
    }
    res.json({
      rango,
      eventos: consultas.listarEventos(db, rango),
      recordatorios: consultas.listarRecordatorios(db, rango),
      notas: consultas.listarNotas(db, rango),
      respuesta: consultas.responderConsulta(db, {
        tipo: "agenda",
        texto: String(req.query.rango),
        idioma: idiomaDe(req),
        ahora: ahora,
      }).respuesta,
    });
  });

  app.post("/api/organizacion/parsear-fecha", (req, res) => {
    const r = fechas.parsearExpresionFecha(req.body?.texto, req.body?.ahora);
    res.json(r);
  });

  app.get("/api/notificaciones/config", (req, res) => {
    res.json(recordatorios.canalesActivos(db));
  });

  app.post("/api/notificaciones/probar", async (req, res) => {
    try {
      const r = await notificaciones.notificar({
        titulo: req.body?.titulo || t("org.notificacion.prueba_titulo"),
        mensaje: req.body?.mensaje || t("org.notificacion.prueba_mensaje"),
        hablar: !!req.body?.hablar,
      });
      res.json(r);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });
}

module.exports = registrar;

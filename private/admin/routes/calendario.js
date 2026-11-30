// ============================================================
// Calendario visible: agenda manual + recordatorios + rutinas.
// Mantiene las tablas existentes y amplía la agenda manual con una
// actualización explícita para que la edición también ocurra en el panel.
// ============================================================
"use strict";

const geografia = require(pathJoin("organizacion", "geografia"));
const fechas = require(pathJoin("organizacion", "fechas"));
const consultas = require(pathJoin("organizacion", "consultas"));
const crearTraductor = require(pathJoin("..", "database", "i18n-db"));

function pathJoin(...partes) {
  return require("node:path").join(__dirname, "..", "..", ...partes);
}

function fechaValida(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(texto || ""));
  if (!m) return null;
  const anio = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  if (d.getUTCFullYear() !== anio || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return { anio, mes, dia, clave: texto };
}

function claveDe(anio, mes, dia) {
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  return d.getUTCFullYear() + "-" +
    String(d.getUTCMonth() + 1).padStart(2, "0") + "-" +
    String(d.getUTCDate()).padStart(2, "0");
}

function sumarDias(clave, n) {
  const p = fechaValida(clave);
  const d = new Date(Date.UTC(p.anio, p.mes - 1, p.dia + n));
  return claveDe(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function diaSemanaDe(clave) {
  const p = fechaValida(clave);
  return new Date(Date.UTC(p.anio, p.mes - 1, p.dia)).getUTCDay();
}

function diferenciaDias(desde, hasta) {
  const a = fechaValida(desde);
  const b = fechaValida(hasta);
  return Math.round((Date.UTC(b.anio, b.mes - 1, b.dia) - Date.UTC(a.anio, a.mes - 1, a.dia)) / 86400000);
}

function horaValida(texto, defecto) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(texto || ""));
  return m ? m[0] : defecto;
}

function enRango(clave, desde, hasta) {
  return !!clave && clave >= desde && clave <= hasta;
}

function diasEnMes(anio, mes) {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

function recurrenciaValida(texto) {
  const valor = String(texto || "ninguna");
  return ["ninguna", "diaria", "semanal", "mensual"].includes(valor) ? valor : "ninguna";
}

function tieneColumnaRecurrencia(db) {
  try {
    return db.prepare("PRAGMA table_info(agenda_eventos)").all()
      .some((columna) => columna.name === "recurrencia");
  } catch {
    return false;
  }
}

function expandirAgenda(fila, desde, hasta, defecto) {
  const inicio = fechaValida(fila.fecha_local);
  if (!inicio) return [];
  const tipo = recurrenciaValida(fila.recurrencia);
  const hora = horaValida(fila.hora_local, defecto || "09:00");
  const claves = [];

  if (tipo === "ninguna") {
    if (enRango(inicio.clave, desde, hasta)) claves.push(inicio.clave);
  } else if (tipo === "mensual") {
    const desdeP = fechaValida(desde);
    const hastaP = fechaValida(hasta);
    for (let anio = desdeP.anio; anio <= hastaP.anio; anio++) {
      const desdeMes = anio === desdeP.anio ? desdeP.mes : 1;
      const hastaMes = anio === hastaP.anio ? hastaP.mes : 12;
      for (let mes = desdeMes; mes <= hastaMes; mes++) {
        const dia = Math.min(inicio.dia, diasEnMes(anio, mes));
        const clave = claveDe(anio, mes, dia);
        if (clave >= inicio.clave && enRango(clave, desde, hasta)) claves.push(clave);
      }
    }
  } else {
    const primer = inicio.clave < desde ? desde : inicio.clave;
    const total = Math.min(diferenciaDias(primer, hasta), 3660);
    const diaSemanal = diaSemanaDe(inicio.clave);
    for (let i = 0; i <= total; i++) {
      const clave = sumarDias(primer, i);
      if (tipo === "semanal" && diaSemanaDe(clave) !== diaSemanal) continue;
      claves.push(clave);
    }
  }

  return claves.map((clave) => evento("agenda", fila.categoria || "agenda", fila.titulo, clave, hora, {
    id: `agenda:${fila.id}:${clave}`,
    referencia_id: fila.id,
    descripcion: fila.descripcion || "",
    estado: "activo",
    origen: "panel",
    recurrencia: tipo,
  }));
}

function evento(tipo, categoria, titulo, fecha, hora, extra) {
  return Object.assign({
    tipo,
    categoria,
    titulo,
    descripcion: "",
    fecha_local: fecha,
    hora_local: hora,
    estado: "activo",
    origen: "panel",
  }, extra || {});
}

function expandirRecordatorio(fila, desde, hasta, defecto) {
  const salida = [];
  let recurrencia = {};
  if (fila.recurrencia && typeof fila.recurrencia === "object") recurrencia = fila.recurrencia;
  else { try { recurrencia = JSON.parse(fila.recurrencia || "{}"); } catch { /* vacío */ } }
  const tipo = recurrencia.tipo || "ninguna";
  const inicio = fila.fecha_local || "";
  const hora = horaValida(fila.hora_local, defecto || "09:00");
  const base = {
    id: `recordatorio:${fila.id}`,
    referencia_id: fila.id,
    descripcion: fila.descripcion || "",
    estado: fila.estado || "pendiente",
    origen: fila.origen || "panel",
  };

  if (tipo === "ninguna" || !inicio) {
    if (enRango(inicio, desde, hasta)) salida.push(evento("recordatorio", "alerta", fila.titulo, inicio, hora, base));
    return salida;
  }

  const inicioValido = fechaValida(inicio);
  if (!inicioValido) return salida;
  const primerDia = enRango(inicio, desde, hasta) ? inicio : (inicio < desde ? desde : null);
  if (!primerDia) return salida;
  const total = Math.min(diferenciaDias(primerDia, hasta), 3660);
  const diasSemana = Array.isArray(recurrencia.dias) ? recurrencia.dias : [];

  for (let i = 0; i <= total; i++) {
    const clave = sumarDias(primerDia, i);
    const dia = diaSemanaDe(clave);
    let coincide = false;
    if (tipo === "diaria" || tipo === "laborables" || tipo === "habiles") {
      coincide = tipo === "diaria" || (dia >= 1 && dia <= 5);
    } else if (tipo === "semanal") {
      coincide = diasSemana.length ? diasSemana.includes(dia) : dia === diaSemanaDe(inicio);
    } else if (tipo === "mensual") {
      const parte = fechaValida(clave);
      coincide = !!parte && parte.dia === Math.min(inicioValido.dia, diasEnMes(parte.anio, parte.mes));
    }
    if (!coincide) continue;
    salida.push(evento("recordatorio", "alerta", fila.titulo, clave, hora, base));
  }
  return salida;
}

function expandirDisparador(fila, rutina, desde, hasta, defecto) {
  const salida = [];
  const base = {
    id: `rutina:${fila.id}:${fila.discriminador || "0"}`,
    referencia_id: fila.id,
    descripcion: rutina.descripcion || "",
    estado: fila.activo ? "activo" : "inactivo",
    origen: "sistema",
    rutina: rutina.nombre,
  };
  const tipo = fila.tipo;
  const valor = String(fila.valor || "");

  if (tipo === "hora" || tipo === "diario") {
    const hora = horaValida(valor, defecto || "09:00");
    const total = Math.min(diferenciaDias(desde, hasta), 3660);
    for (let i = 0; i <= total; i++) {
      const clave = sumarDias(desde, i);
      salida.push(evento("rutina", "automatizacion", rutina.nombre, clave, hora, base));
    }
    return salida;
  }

  if (tipo === "semanal") {
    const partes = /^(\d):(.+)$/.exec(valor);
    if (!partes) return salida;
    const diaSemana = Number(partes[1]);
    const hora = horaValida(partes[2], defecto || "09:00");
    const total = Math.min(diferenciaDias(desde, hasta), 3660);
    for (let i = 0; i <= total; i++) {
      const clave = sumarDias(desde, i);
      if (diaSemanaDe(clave) !== diaSemana) continue;
      salida.push(evento("rutina", "automatizacion", rutina.nombre, clave, hora, base));
    }
    return salida;
  }

  if (tipo === "evento") {
    const unica = /^fecha:(\d{4}-\d{2}-\d{2}):(\d{2}:\d{2})$/.exec(valor);
    if (unica) {
      const clave = unica[1];
      if (enRango(clave, desde, hasta)) {
        salida.push(evento("rutina", "automatizacion", rutina.nombre, clave, horaValida(unica[2], defecto || "09:00"), base));
      }
      return salida;
    }
    const mensual = /^mensual:(\d{1,2}):(\d{2}:\d{2})$/.exec(valor);
    if (mensual) {
      const objetivoDia = Number(mensual[1]);
      const hora = horaValida(mensual[2], defecto || "09:00");
      const p = fechaValida(desde);
      const hastaP = fechaValida(hasta);
      for (let anio = p.anio; anio <= hastaP.anio; anio++) {
        for (let mes = 1; mes <= 12; mes++) {
          const clave = claveDe(anio, mes, Math.min(objetivoDia, diasEnMes(anio, mes)));
          if (enRango(clave, desde, hasta)) {
            salida.push(evento("rutina", "automatizacion", rutina.nombre, clave, hora, base));
          }
        }
      }
    }
  }
  return salida;
}

function horaPorDefecto(db) {
  try {
    const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'RECORDATORIO_HORA_DEFAULT'").get();
    return horaValida(fila?.valor, "09:00");
  } catch {
    return "09:00";
  }
}

function registrar(app, { db }) {
  const t = crearTraductor(db);
  const horaDef = horaPorDefecto(db);

  app.get("/api/calendario", (req, res) => {
    const config = geografia.leerConfig(db);
    const hoy = geografia.partesEnZona(Date.now(), config.zona);
    const porDefecto = hoy
      ? claveDe(hoy.anio, hoy.mes + 1, 1)
      : claveDe(new Date().getFullYear(), new Date().getMonth() + 1, 1);
    let desde = fechaValida(req.query.desde) ? req.query.desde : porDefecto;
    let hasta = fechaValida(req.query.hasta) ? req.query.hasta : sumarDias(desde, 41);
    const rangoSolicitado = String(req.query.rango || "").trim();
    if (rangoSolicitado) {
      if (!/^(hoy|manana|mañana|semana|mes|today|tomorrow|week|month)$/i.test(rangoSolicitado)) {
        return res.status(400).json({ error: t("backend.err.calendario.rango") });
      }
      let idioma = "es";
      try {
        idioma = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get()?.valor || "es";
      } catch { /* tabla opcional */ }
      const rango = consultas.parsearRango(rangoSolicitado, undefined, idioma);
      desde = rango.desde;
      hasta = rango.hasta;
    }
    if (!fechaValida(desde) || !fechaValida(hasta) || desde > hasta) {
      return res.status(400).json({ error: t("backend.err.calendario.rango") });
    }

    const eventos = [];
    try {
      db.prepare("SELECT * FROM agenda_eventos WHERE fecha_local <= ? ORDER BY fecha_local, hora_local")
        .all(hasta)
        .forEach((f) => expandirAgenda(f, desde, hasta, horaDef).forEach((e) => eventos.push(e)));
    } catch (error) {
      if (!/no such table/i.test(error.message)) throw error;
    }

    db.prepare("SELECT * FROM recordatorios WHERE estado != 'cancelado' ORDER BY fecha_epoch_ms")
      .all()
      .forEach((f) => expandirRecordatorio(f, desde, hasta, horaDef).forEach((e) => eventos.push(e)));

    try {
      const disparadores = db.prepare(`
        SELECT d.*, r.nombre AS rutina_nombre, r.descripcion AS rutina_descripcion, r.activa
        FROM rutina_disparadores d JOIN rutinas r ON r.id = d.rutina_id
        WHERE d.activo = 1 AND r.activa = 1
      `).all();
      disparadores.forEach((d) => {
        const rutina = { nombre: d.rutina_nombre, descripcion: d.rutina_descripcion };
        expandirDisparador(d, rutina, desde, hasta, horaDef).forEach((e) => eventos.push(e));
      });
    } catch (error) {
      if (!/no such table/i.test(error.message)) throw error;
    }

    eventos.sort((a, b) => (a.fecha_local + a.hora_local).localeCompare(b.fecha_local + b.hora_local));
    res.json({ desde, hasta, zona: config.zona_resuelta, zona_configurada: config.zona, eventos });
  });

  app.post("/api/calendario/eventos", (req, res) => {
    const titulo = String(req.body?.titulo || "").trim().slice(0, 200);
    const fecha = fechaValida(req.body?.fecha_local);
    const hora = horaValida(req.body?.hora_local, horaDef);
    const categoria = ["agenda", "alerta", "reunion", "otro"].includes(req.body?.categoria) ? req.body.categoria : "agenda";
    const recurrencia = recurrenciaValida(req.body?.recurrencia);
    if (!titulo || !fecha) return res.status(400).json({ error: t("backend.err.calendario.faltan_datos") });
    const conRecurrencia = tieneColumnaRecurrencia(db);
    if (recurrencia !== "ninguna" && !conRecurrencia) {
      return res.status(503).json({ error: t("backend.err.calendario.sin_columna_recurrencia") });
    }
    try {
      const descripcion = String(req.body?.descripcion || "").trim().slice(0, 1000) || null;
      const sql = conRecurrencia
        ? `INSERT INTO agenda_eventos (titulo, descripcion, fecha_local, hora_local, recurrencia, categoria)
           VALUES (?, ?, ?, ?, ?, ?)`
        : `INSERT INTO agenda_eventos (titulo, descripcion, fecha_local, hora_local, categoria)
           VALUES (?, ?, ?, ?, ?)`;
      const valores = conRecurrencia
        ? [titulo, descripcion, fecha.clave, hora, recurrencia, categoria]
        : [titulo, descripcion, fecha.clave, hora, categoria];
      const info = db.prepare(sql).run(...valores);
      const fila = db.prepare("SELECT * FROM agenda_eventos WHERE id = ?").get(info.lastInsertRowid);
      res.status(201).json(fila);
    } catch (error) {
      if (/no such table/i.test(error.message)) {
        return res.status(503).json({ error: t("backend.err.calendario.sin_tabla_detalle") });
      }
      res.status(500).json({ error: t("backend.err.calendario.guardar", { detalle: error.message }) });
    }
  });

  app.get("/api/calendario/eventos/:id", (req, res) => {
    try {
      const fila = db.prepare("SELECT * FROM agenda_eventos WHERE id = ?").get(req.params.id);
      if (!fila) return res.status(404).json({ error: t("backend.err.calendario.sin_evento") });
      res.json(fila);
    } catch (error) {
      if (/no such table/i.test(error.message)) {
        return res.status(503).json({ error: t("backend.err.calendario.sin_tabla") });
      }
      res.status(500).json({ error: t("backend.err.calendario.guardar", { detalle: error.message }) });
    }
  });

  app.put("/api/calendario/eventos/:id", (req, res) => {
    const titulo = String(req.body?.titulo || "").trim().slice(0, 200);
    const fecha = fechaValida(req.body?.fecha_local);
    const hora = horaValida(req.body?.hora_local, horaDef);
    const categoria = ["agenda", "alerta", "reunion", "otro"].includes(req.body?.categoria)
      ? req.body.categoria : "agenda";
    const recurrencia = recurrenciaValida(req.body?.recurrencia);
    if (!titulo || !fecha) return res.status(400).json({ error: t("backend.err.calendario.faltan_datos") });
    const conRecurrencia = tieneColumnaRecurrencia(db);
    if (recurrencia !== "ninguna" && !conRecurrencia) {
      return res.status(503).json({ error: t("backend.err.calendario.sin_columna_recurrencia") });
    }
    try {
      const actual = db.prepare("SELECT id FROM agenda_eventos WHERE id = ?").get(req.params.id);
      if (!actual) return res.status(404).json({ error: t("backend.err.calendario.sin_evento") });
      const descripcion = String(req.body?.descripcion || "").trim().slice(0, 1000) || null;
      const sql = conRecurrencia
        ? `UPDATE agenda_eventos
           SET titulo = ?, descripcion = ?, fecha_local = ?, hora_local = ?, recurrencia = ?, categoria = ?,
               actualizado_en = CAST(strftime('%s','now') AS INTEGER) * 1000
           WHERE id = ?`
        : `UPDATE agenda_eventos
           SET titulo = ?, descripcion = ?, fecha_local = ?, hora_local = ?, categoria = ?,
               actualizado_en = CAST(strftime('%s','now') AS INTEGER) * 1000
           WHERE id = ?`;
      const valores = conRecurrencia
        ? [titulo, descripcion, fecha.clave, hora, recurrencia, categoria, req.params.id]
        : [titulo, descripcion, fecha.clave, hora, categoria, req.params.id];
      db.prepare(sql).run(...valores);
      res.json(db.prepare("SELECT * FROM agenda_eventos WHERE id = ?").get(req.params.id));
    } catch (error) {
      if (/no such table/i.test(error.message)) {
        return res.status(503).json({ error: t("backend.err.calendario.sin_tabla_detalle") });
      }
      res.status(500).json({ error: t("backend.err.calendario.guardar", { detalle: error.message }) });
    }
  });

  app.delete("/api/calendario/eventos/:id", (req, res) => {
    try {
      const info = db.prepare("DELETE FROM agenda_eventos WHERE id = ?").run(req.params.id);
      if (!info.changes) return res.status(404).json({ error: t("backend.err.calendario.sin_evento") });
      res.json({ ok: true });
    } catch (error) {
      if (/no such table/i.test(error.message)) {
        return res.status(503).json({ error: t("backend.err.calendario.sin_tabla") });
      }
      res.status(500).json({ error: t("backend.err.calendario.borrar", { detalle: error.message }) });
    }
  });
}

module.exports = registrar;
module.exports._fechaValida = fechaValida;
module.exports._claveDe = claveDe;
module.exports._sumarDias = sumarDias;
module.exports._recurrenciaValida = recurrenciaValida;
module.exports._expandirAgenda = expandirAgenda;

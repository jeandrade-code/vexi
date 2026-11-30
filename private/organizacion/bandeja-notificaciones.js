// ==================================================================
// BANDEJA DE NOTIFICACIONES
// Persiste los avisos del panel (recordatorios, agenda, plugins y
// sistema) con deduplicación idempotente y configurable. Los toasts
// siguen siendo efímeros; aquí vive lo que el usuario puede revisar,
// filtrar y borrar después.
// ==================================================================
"use strict";

const { EventEmitter } = require("node:events");
const crearTraductor = require("../../database/i18n-db");
const fechas = require("./fechas");
const consultas = require("./consultas");
const { leerFlag } = require("./config-notificaciones");

const TIPOS = ["recordatorio", "agenda", "plugin", "sistema"];
const NIVELES = ["info", "aviso", "error"];
const CONFIG_FUENTE = {
  recordatorio: "BANDEJA_RECORDATORIOS_ACTIVOS",
  agenda: "BANDEJA_AGENDA_ACTIVOS",
  plugin: "BANDEJA_PLUGINS_ACTIVOS",
};

function crearBandeja(db) {
  const t = crearTraductor(db);
  const eventos = new EventEmitter();
  eventos.setMaxListeners(50);

  function configuracion(clave, defecto) {
    try {
      const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
      if (!fila || fila.valor == null || String(fila.valor) === "") return defecto;
      return fila.valor;
    } catch {
      return defecto;
    }
  }

  function entero(clave, defecto, minimo, maximo) {
    const numero = Number(configuracion(clave, defecto));
    if (!Number.isFinite(numero)) return defecto;
    return Math.min(maximo, Math.max(minimo, Math.trunc(numero)));
  }

  function activo(clave) {
    // Una sola regla para todos los interruptores: 1, true, si, sí, on
    // (y variantes de mayúsculas, espacios y booleanos).
    return leerFlag(db, clave, true);
  }

  /** El historial del panel es un canal propio: apagarlo no apaga Windows. */
  function historialActivo() {
    return leerFlag(db, "NOTIFICACIONES_PANEL", true);
  }

  /** Idioma configurado para los textos que genera la bandeja. */
  function idioma() {
    return String(configuracion("IDIOMA", "es")) === "en" ? "en" : "es";
  }

  function tieneTabla() {
    try {
      return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notificaciones'").get();
    } catch {
      return false;
    }
  }

  function purgar() {
    const dias = entero("BANDEJA_RETENCION_DIAS", 30, 1, 3650);
    const corte = Date.now() - dias * 86400000;
    db.prepare("DELETE FROM notificaciones WHERE creado_en < ?").run(corte);
  }

  function filaPublica(fila) {
    if (!fila) return null;
    return {
      id: fila.id,
      tipo: fila.tipo,
      origen_id: fila.origen_id,
      titulo: fila.titulo,
      mensaje: fila.mensaje || "",
      nivel: fila.nivel,
      destino: fila.destino || null,
      leida: !!fila.leida,
      creado_en: fila.creado_en,
      leida_en: fila.leida_en || null,
    };
  }

  /**
   * Inserta un aviso. `clave_dedup` es obligatoria para que reintentos y
   * reinicios no llenen la bandeja de copias del mismo evento.
   */
  function emitir(opciones) {
    const datos = opciones || {};
    const tipo = TIPOS.includes(datos.tipo) ? datos.tipo : "sistema";
    const clave = datos.clave_dedup == null ? "" : String(datos.clave_dedup).trim();
    if (!clave) return { emitida: false, motivo: "sin_clave" };
    if (!tieneTabla()) return { emitida: false, motivo: "sin_tabla" };
    if (CONFIG_FUENTE[tipo] && !activo(CONFIG_FUENTE[tipo])) return { emitida: false, motivo: "desactivada" };

    let titulo = datos.titulo == null ? "" : String(datos.titulo).trim();
    if (datos.titulo_clave) titulo = String(t(datos.titulo_clave, datos.params || {})).trim();
    if (!titulo) return { emitida: false, motivo: "sin_titulo" };

    const nivel = NIVELES.includes(datos.nivel) ? datos.nivel : "info";
    const mensaje = datos.mensaje == null ? "" : String(datos.mensaje).trim();
    const destino = datos.destino == null ? null : String(datos.destino).trim() || null;
    const origenId = datos.origen_id == null ? null : String(datos.origen_id);

    const resultado = db.prepare(`
      INSERT INTO notificaciones
        (tipo, origen_id, clave_dedup, titulo, mensaje, nivel, destino, leida, creado_en, leida_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL)
      ON CONFLICT(clave_dedup) DO NOTHING
    `).run(tipo, origenId, clave, titulo.slice(0, 300), mensaje.slice(0, 2000), nivel, destino, Date.now());

    if (!resultado.changes) {
      // Ya existía: se devuelve la fila previa para que el llamador
      // pueda mostrar el aviso, pero NO se publica `nueva` (un reintento
      // no debe volver a lanzar el toast).
      const previa = db.prepare("SELECT * FROM notificaciones WHERE clave_dedup = ?").get(clave);
      const publicaPrevia = filaPublica(previa);
      if (publicaPrevia) publicaPrevia.clave_dedup = clave;
      return { emitida: false, motivo: "duplicada", notificacion: publicaPrevia };
    }
    purgar();
    const fila = db.prepare("SELECT * FROM notificaciones WHERE clave_dedup = ?").get(clave);
    const publica = filaPublica(fila);
    // La clave no se expone en la fila pública, pero el entregador la
    // necesita para distinguir el pre-aviso del aviso vencido.
    publica.clave_dedup = clave;
    eventos.emit("nueva", publica);
    return { emitida: true, notificacion: publica };
  }

  function listar(opciones) {
    const o = opciones || {};
    if (!tieneTabla()) return { total: 0, no_leidas: 0, items: [], limite: 50, offset: 0 };
    const where = [];
    const parametros = [];

    if (o.estado === "no_leida") where.push("leida = 0");
    else if (o.estado === "leida") where.push("leida = 1");
    if (TIPOS.includes(o.tipo)) {
      where.push("tipo = ?");
      parametros.push(o.tipo);
    }
    if (o.nivel && NIVELES.includes(o.nivel)) {
      where.push("nivel = ?");
      parametros.push(o.nivel);
    }
    if (o.q) {
      // '%' y '_' son comodines de LIKE: sin escapar, una búsqueda de "%"
      // devolvía toda la bandeja.
      const like = "%" + String(o.q).trim().slice(0, 120).replace(/[\\%_]/g, "\\$&") + "%";
      where.push("(titulo LIKE ? ESCAPE '\\' OR mensaje LIKE ? ESCAPE '\\')");
      parametros.push(like, like);
    }

    const clause = where.length ? "WHERE " + where.join(" AND ") : "";
    const maximo = entero("BANDEJA_MAX_ITEMS", 200, 20, 1000);
    const limite = Math.min(maximo, Math.max(1, Math.trunc(Number(o.limite) || 50)));
    const offset = Math.max(0, Math.trunc(Number(o.offset) || 0));
    const total = db.prepare(`SELECT COUNT(*) AS n FROM notificaciones ${clause}`).get(...parametros).n;
    const no_leidas = db.prepare(
      `SELECT COUNT(*) AS n FROM notificaciones ${clause}${clause ? " AND" : " WHERE"} leida = 0`
    ).get(...parametros).n;
    const items = db.prepare(`
      SELECT * FROM notificaciones ${clause}
      ORDER BY creado_en DESC, id DESC LIMIT ? OFFSET ?
    `).all(...parametros, limite, offset).map(filaPublica);

    return { total, no_leidas, items, limite, offset };
  }

  function conteo() {
    if (!tieneTabla()) return { total: 0, no_leidas: 0, por_tipo: {} };
    const filas = db.prepare(`
      SELECT tipo, COUNT(*) AS total, SUM(CASE WHEN leida = 0 THEN 1 ELSE 0 END) AS no_leidas
      FROM notificaciones GROUP BY tipo
    `).all();
    const por_tipo = {};
    let total = 0;
    let no_leidas = 0;
    for (const fila of filas) {
      por_tipo[fila.tipo] = { total: fila.total, no_leidas: fila.no_leidas || 0 };
      total += fila.total;
      no_leidas += fila.no_leidas || 0;
    }
    return { total, no_leidas, por_tipo };
  }

  function marcarLeida(id) {
    if (!tieneTabla()) return 0;
    const ahora = Date.now();
    const resultado = db.prepare(`
      UPDATE notificaciones SET leida = 1, leida_en = ? WHERE id = ? AND leida = 0
    `).run(ahora, id);
    return resultado.changes;
  }

  function marcarTodas() {
    if (!tieneTabla()) return 0;
    const ahora = Date.now();
    return db.prepare(`
      UPDATE notificaciones SET leida = 1, leida_en = ? WHERE leida = 0
    `).run(ahora).changes;
  }

  function borrar(id) {
    if (!tieneTabla()) return 0;
    return db.prepare("DELETE FROM notificaciones WHERE id = ?").run(id).changes;
  }

  function borrarVarias(ids) {
    if (!tieneTabla()) return 0;
    const lista = Array.from(new Set((Array.isArray(ids) ? ids : [])
      .map((id) => Number(id))
      .filter((id) => Number.isSafeInteger(id) && id > 0))).slice(0, 1000);
    if (!lista.length) return 0;
    return db.prepare(`DELETE FROM notificaciones WHERE id IN (${lista.map(() => "?").join(",")})`).run(...lista).changes;
  }

  function borrarLeidas() {
    if (!tieneTabla()) return 0;
    return db.prepare("DELETE FROM notificaciones WHERE leida = 1").run().changes;
  }

  function borrarTodo() {
    if (!tieneTabla()) return 0;
    return db.prepare("DELETE FROM notificaciones").run().changes;
  }

  function configuracionPublica() {
    return {
      sondeo_ms: entero("BANDEJA_SONDEO_MS", 30000, 5000, 600000),
      max_items: entero("BANDEJA_MAX_ITEMS", 200, 20, 1000),
      retencion_dias: entero("BANDEJA_RETENCION_DIAS", 30, 1, 3650),
      agenda_horas: entero("BANDEJA_AGENDA_HORAS", 24, 1, 720),
      agenda_intervalo_ms: entero("BANDEJA_AGENDA_INTERVALO_MS", 60000, 5000, 3600000),
      recordatorio_horas: entero("BANDEJA_RECORDATORIO_HORAS", 24, 1, 720),
      reintentos_max: entero("RECORDATORIO_REINTENTOS_MAX", 3, 0, 10),
      reintento_ms: entero("RECORDATORIO_REINTENTO_MS", 60000, 1000, 3600000),
      // El historial es un canal independiente de Windows: apagarlo
      // vacía la bandeja del panel, pero no impide el toast.
      historial_activo: historialActivo(),
      fuentes: {
        recordatorio: activo("BANDEJA_RECORDATORIOS_ACTIVOS"),
        agenda: activo("BANDEJA_AGENDA_ACTIVOS"),
        plugin: activo("BANDEJA_PLUGINS_ACTIVOS"),
      },
    };
  }

  function fechaLocalDe(texto, hora) {
    const partes = String(texto || "").split("-").map(Number);
    const reloj = String(hora || "09:00").split(":").map(Number);
    if (partes.length !== 3 || partes.some((n) => !Number.isFinite(n))) return null;
    return fechas.aLocal(partes[0], partes[1] - 1, partes[2], reloj[0] || 0, reloj[1] || 0);
  }

  /** Avisa de los eventos de agenda que vencen en el horizonte configurado. */
  function procesarAgenda(opciones) {
    if (!activo("BANDEJA_AGENDA_ACTIVOS") || !tieneTabla()) return { emitidas: 0 };
    const ahora = opciones && opciones.ahora != null ? Number(opciones.ahora) : Date.now();
    const horizonte = ahora + entero("BANDEJA_AGENDA_HORAS", 24, 1, 720) * 3600000;
    const desdeClave = fechas.textoFechaLocal(ahora);
    const hastaClave = fechas.textoFechaLocal(horizonte);
    const idiomaActual = idioma();
    // Sin corte inferior por fecha: una serie empezada hace meses sigue
    // avisando hoy. El avance compartido calcula las ocurrencias del rango.
    const eventosFilas = db.prepare(`
      SELECT id, titulo, descripcion, fecha_local, hora_local, recurrencia
      FROM agenda_eventos
      WHERE fecha_local <= ?
      ORDER BY fecha_local, hora_local
    `).all(hastaClave);

    let emitidas = 0;
    for (const fila of eventosFilas) {
      const fechasCandidatas = consultas.fechasDeEvento(fila, hastaClave, desdeClave);

      for (const fecha of fechasCandidatas) {
        const instante = fechaLocalDe(fecha, fila.hora_local);
        if (!Number.isFinite(instante) || instante < ahora || instante > horizonte) continue;
        // El título dice qué ocurrió; el mensaje dice qué evento y cuándo.
        const cuando = fechas.describirCuentaAtras(instante, ahora, idiomaActual);
        const mensaje = fila.descripcion
          ? t("bandeja.agenda.mensaje.detalle", {
            titulo: fila.titulo, cuando, descripcion: fila.descripcion,
          })
          : t("bandeja.agenda.mensaje", { titulo: fila.titulo, cuando });
        const resultado = emitir({
          tipo: "agenda",
          origen_id: fila.id,
          clave_dedup: `agenda:${fila.id}:${instante}`,
          titulo_clave: "bandeja.agenda.titulo",
          params: { titulo: fila.titulo },
          mensaje,
          nivel: "aviso",
          destino: "calendario",
        });
        if (resultado.emitida) emitidas++;
      }
    }
    return { emitidas };
  }

  /** Avisa de los recordatorios próximos, antes de su entrega exacta. */
  function procesarRecordatorios(opciones) {
    if (!activo("BANDEJA_RECORDATORIOS_ACTIVOS") || !tieneTabla()) return { emitidas: 0 };
    const ahora = opciones && opciones.ahora != null ? Number(opciones.ahora) : Date.now();
    const horizonte = ahora + entero("BANDEJA_RECORDATORIO_HORAS", 24, 1, 720) * 3600000;
    const idiomaActual = idioma();
    const filas = db.prepare(`
      SELECT id, titulo, descripcion, fecha_epoch_ms, recurrencia, estado
      FROM recordatorios WHERE estado IN ('pendiente','notificado')
      ORDER BY fecha_epoch_ms ASC
    `).all();

    let emitidas = 0;
    for (const fila of filas) {
      let recurrencia = { tipo: "ninguna" };
      try { recurrencia = JSON.parse(fila.recurrencia || "{}"); } catch { /* sin recurrencia */ }
      const instantes = new Set();
      if (Number.isFinite(fila.fecha_epoch_ms)) instantes.add(Number(fila.fecha_epoch_ms));
      if (["diaria", "semanal", "mensual"].includes(recurrencia.tipo)) {
        // Se buscan las ocurrencias desde el presente, no desde el alta:
        // una serie semanal creada hace meses debe seguir avisando hoy.
        let cursor = ahora - 1;
        for (let i = 0; i < 40; i++) {
          const siguiente = fechas.siguienteOcurrencia(recurrencia, cursor);
          if (!siguiente || siguiente > horizonte) break;
          instantes.add(siguiente);
          cursor = siguiente;
        }
      }
      for (const instante of instantes) {
        if (!Number.isFinite(instante) || instante <= ahora || instante > horizonte) continue;
        const cuando = fechas.describirCuentaAtras(instante, ahora, idiomaActual);
        const mensaje = fila.descripcion
          ? t("bandeja.recordatorio.proximo.mensaje.detalle", {
            descripcion: fila.descripcion, cuando,
          })
          : t("bandeja.recordatorio.proximo.mensaje", { titulo: fila.titulo, cuando });
        const resultado = emitir({
          tipo: "recordatorio",
          origen_id: fila.id,
          clave_dedup: `recordatorio:proximo:${fila.id}:${instante}`,
          titulo_clave: "bandeja.recordatorio.proximo.titulo",
          params: { titulo: fila.titulo },
          mensaje,
          nivel: "aviso",
          destino: "recordatorios",
        });
        if (resultado.emitida) emitidas++;
      }
    }
    return { emitidas };
  }

  return {
    emitir,
    listar,
    conteo,
    marcarLeida,
    marcarTodas,
    borrar,
    borrarVarias,
    borrarLeidas,
    borrarTodo,
    configuracion: configuracionPublica,
    procesarAgenda,
    procesarRecordatorios,
    historialActivo,
    on: (nombre, fn) => { eventos.on(nombre, fn); return () => eventos.off(nombre, fn); },
    // `off` permite al entregador desengancharse aunque quien llama
    // ignore el cancelador que devuelve `on`.
    off: (nombre, fn) => { eventos.off(nombre, fn); },
    eventos,
    tieneTabla,
  };
}

module.exports = { crearBandeja, TIPOS, NIVELES };

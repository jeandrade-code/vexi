// ==================================================================
// MOTOR DE RECORDATORIOS
// Convierte lenguaje natural en filas persistentes, encola entregas
// vencidas y las reparte al volver a iniciar Vexi.
// ==================================================================
"use strict";

const fechas = require("./fechas");
const notificaciones = require("./notificaciones");
const modoJuego = require("../automatizacion/modo-juego");
const i18n = require("../../database/i18n-backend");
const { leerFlag } = require("./config-notificaciones");

function t(clave, params, idioma) {
  return i18n.t(clave, params || {}, idioma === "en" ? "en" : "es");
}

const CANALES = ["windows", "voz", "panel"];
const ORIGENES = ["panel", "voz", "texto", "sistema"];

// Una entrega reclamada por un proceso que murió a mitad se libera pasado
// este plazo. Es mayor que cualquier notificación normal (toast + SAPI),
// pero suficientemente corto para reintentar tras un cierre inesperado.
const LEASE_ENTREGA_MS = 5 * 60 * 1000;

function leerConfig(db, clave, defecto) {
  try {
    const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
    if (!fila || fila.valor == null || String(fila.valor) === "") return defecto;
    return fila.valor;
  } catch {
    return defecto;
  }
}

/** Entero de configuración: respeta el 0 en vez de sustituirlo por el default. */
function configEntero(db, clave, defecto) {
  const n = Number(leerConfig(db, clave, String(defecto)));
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : defecto;
}

function canalesActivos(db) {
  // Una sola regla para los tres canales: 1, true, si, sí, on (y
  // variantes de mayúsculas, espacios y booleanos).
  return {
    windows: leerFlag(db, "NOTIFICACIONES_WINDOWS", true),
    voz: leerFlag(db, "NOTIFICACIONES_VOZ", false),
    panel: leerFlag(db, "NOTIFICACIONES_PANEL", true),
  };
}

function ahoraMs(db) {
  try {
    const fila = db.prepare("SELECT CAST(strftime('%s','now') AS INTEGER) * 1000 AS ahora").get();
    if (fila && fila.ahora) return Number(fila.ahora);
  } catch { /* BD de prueba sin reloj */ }
  return Date.now();
}

function parsearRecurrencia(texto) {
  try {
    const valor = JSON.parse(texto || "{}");
    if (!valor || typeof valor !== "object") return { tipo: "ninguna", dias: [], hora_local: null };
    return {
      tipo: valor.tipo || "ninguna",
      dias: Array.isArray(valor.dias) ? valor.dias : [],
      hora_local: valor.hora_local || null,
      dia_mes: Number.isFinite(Number(valor.dia_mes)) ? Number(valor.dia_mes) : null,
    };
  } catch {
    return { tipo: "ninguna", dias: [], hora_local: null, dia_mes: null };
  }
}

function horaDefaultEpoch(db, ahora) {
  const configurada = String(leerConfig(db, "RECORDATORIO_HORA_DEFAULT", "09:00"));
  const partes = /^(\d{1,2}):(\d{2})$/.exec(configurada);
  const hora = partes ? parseInt(partes[1], 10) : 9;
  const minuto = partes ? parseInt(partes[2], 10) : 0;
  const p = fechas.fechaLocalDesdeEpoch(ahora);
  let epoch = fechas.aLocal(p.anio, p.mes, p.dia, hora, minuto);
  if (epoch <= ahora) epoch = fechas.aLocal(p.anio, p.mes, p.dia + 1, hora, minuto);
  return epoch;
}

/** Inserta una nota. Devuelve la fila creada. */
function crearNota(db, datos) {
  const contenido = String(datos.contenido || "").trim();
  if (!contenido) return { ok: false, error: "Falta el contenido de la nota" };
  let titulo = String(datos.titulo || "").trim();
  if (!titulo) {
    titulo = contenido.split(/\r?\n/)[0].slice(0, 80);
  }
  const etiquetas = Array.isArray(datos.etiquetas) ? datos.etiquetas : [];
  const info = db.prepare(`
    INSERT INTO notas (titulo, contenido, categoria, etiquetas, fijada, archivada)
    VALUES (?, ?, ?, ?, ?, 0)
  `).run(
    titulo || null,
    contenido,
    datos.categoria ? String(datos.categoria).trim() : null,
    JSON.stringify(etiquetas.filter((x) => typeof x === "string" && x.trim())),
    datos.fijada ? 1 : 0
  );
  return { ok: true, nota: db.prepare("SELECT * FROM notas WHERE id = ?").get(info.lastInsertRowid) };
}

/**
 * Crea un recordatorio a partir de texto en lenguaje natural.
 * Si no hay contenido o fecha, devuelve `pregunta` para pedir el dato
 * faltante en lugar de fallar con un error técnico.
 */
function crearRecordatorioDesdeTexto(db, opciones) {
  const texto = String(opciones.texto || opciones.comando || "").trim();
  const origen = opciones.origen || "texto";
  const idioma = opciones.idioma === "en" ? "en" : "es";
  const ahora = opciones.ahora == null ? ahoraMs(db) : Number(opciones.ahora);
  const parseo = fechas.parsearExpresionFecha(texto, ahora);
  let titulo = String(opciones.titulo || parseo.resto || "").trim();

  if (!titulo) {
    return { ok: false, pregunta: t("voz.org.pregunta.recordatorio", {}, idioma) };
  }

  let epoch = parseo.epoch_ms;
  let tuvoFecha = epoch != null;
  if (!tuvoFecha) {
    // Default configurable: evita volver a preguntar la hora cada vez.
    epoch = horaDefaultEpoch(db, ahora);
  } else if (epoch <= ahora && !parseo.hora_explicita && parseo.precision === "dia") {
    // "recuérdame hoy …" a las 14:00 no debe entregarse al instante:
    // se mueve al día siguiente con la hora por defecto.
    epoch = horaDefaultEpoch(db, ahora);
  }

  const recurrencia = parseo.recurrencia || { tipo: "ninguna", dias: [], hora_local: null };
  const info = db.prepare(`
    INSERT INTO recordatorios
      (titulo, descripcion, fecha_epoch_ms, fecha_local, hora_local, recurrencia, origen)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    titulo.slice(0, 200),
    texto && texto !== titulo ? texto.slice(0, 1000) : null,
    epoch,
    fechas.textoFechaLocal(epoch),
    fechas.textoHoraLocal(epoch),
    JSON.stringify(recurrencia),
    ORIGENES.includes(origen) ? origen : "texto"
  );

  const recordatorio = db.prepare("SELECT * FROM recordatorios WHERE id = ?").get(info.lastInsertRowid);
  const cuando = fechas.describirInstante(epoch, ahora, idioma);
  const sufijo = tuvoFecha ? "" : " " + t("voz.org.recordatorio.default", {}, idioma);
  return {
    ok: true,
    recordatorio,
    parseo,
    mensaje: t("voz.org.recordatorio.creado", { cuando }, idioma) + sufijo,
  };
}

/** Crea un recordatorio con fecha explícita desde el panel o la voz. */
function crearRecordatorio(db, datos) {
  const titulo = String(datos.titulo || "").trim();
  if (!titulo) return { ok: false, error: "Falta el título del recordatorio" };
  const epoch = Number(datos.fecha_epoch_ms);
  if (!Number.isFinite(epoch)) return { ok: false, error: "Falta la fecha del recordatorio" };
  const recurrencia = datos.recurrencia && typeof datos.recurrencia === "object"
    ? datos.recurrencia
    : parsearRecurrencia(datos.recurrencia);
  const origen = ORIGENES.includes(datos.origen) ? datos.origen : "panel";
  const info = db.prepare(`
    INSERT INTO recordatorios
      (nota_id, titulo, descripcion, fecha_epoch_ms, fecha_local, hora_local, recurrencia, origen)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    datos.nota_id || null,
    titulo.slice(0, 200),
    datos.descripcion ? String(datos.descripcion).slice(0, 1000) : null,
    epoch,
    fechas.textoFechaLocal(epoch),
    fechas.textoHoraLocal(epoch),
    JSON.stringify(recurrencia),
    origen
  );
  return { ok: true, recordatorio: db.prepare("SELECT * FROM recordatorios WHERE id = ?").get(info.lastInsertRowid) };
}

/** Encola las ocurrencias vencidas que todavía no tienen entrega. */
function encolarVencidos(db, referencia) {
  const ahora = referencia == null ? ahoraMs(db) : Number(referencia);
  const maxDias = configEntero(db, "RECORDATORIO_VENCIMIENTO_MAX_DIAS", 30);
  const desde = ahora - maxDias * 86400000;
  const activos = canalesActivos(db);
  const canales = CANALES.filter((c) => activos[c]);
  if (!canales.length) return { encolados: 0, ahora };

  const vencidos = db.prepare(`
    SELECT id, fecha_epoch_ms FROM recordatorios
    WHERE estado IN ('pendiente','notificado')
      AND fecha_epoch_ms >= ?
      AND fecha_epoch_ms <= ?
    ORDER BY fecha_epoch_ms ASC
  `).all(desde, ahora);

  const insertar = db.prepare(`
    INSERT OR IGNORE INTO recordatorios_entregas
      (recordatorio_id, ocurrencia_epoch_ms, canal) VALUES (?, ?, ?)
  `);
  // Reintento controlado: una entrega fallida vuelve a la cola tras
  // REINTENTO_MS, hasta REINTENTOS_MAX. El contador vive en `error`
  // ("reintento:1") para no exigir una migración de esquema.
  const reintentosMax = configEntero(db, "RECORDATORIO_REINTENTOS_MAX", 3);
  const reintentoMs = configEntero(db, "RECORDATORIO_REINTENTO_MS", 60000);
  const reencolar = db.prepare(`
    UPDATE recordatorios_entregas
    SET estado = 'pendiente', error = ?, entregado_en = NULL, reclamado_en = NULL
    WHERE id = ? AND estado = 'fallido' AND error LIKE 'reintento:%'
      AND entregado_en IS NOT NULL AND entregado_en <= ?
  `);
  let encolados = 0;
  for (const fila of vencidos) {
    for (const canal of canales) {
      encolados += insertar.run(fila.id, fila.fecha_epoch_ms, canal).changes;
      const fallidas = db.prepare(`
        SELECT id, error FROM recordatorios_entregas
        WHERE recordatorio_id = ? AND ocurrencia_epoch_ms = ? AND canal = ?
          AND estado = 'fallido' AND error LIKE 'reintento:%'
      `).all(fila.id, fila.fecha_epoch_ms, canal);
      for (const entrega of fallidas) {
        const intento = Number(String(entrega.error).split(":")[1]) || 0;
        if (intento < reintentosMax) {
          encolados += reencolar.run(`reintento:${intento + 1}`, entrega.id, ahora - reintentoMs).changes;
        }
      }
    }
  }
  return { encolados, ahora };
}

/** Entrega las filas pendientes y avanza las recurrencias. */
async function entregarPendientes(db, referencia, funcionNotificar, bandeja) {
  const ahora = referencia == null ? ahoraMs(db) : Number(referencia);
  const pendientes = db.prepare(`
    SELECT e.*, r.titulo, r.descripcion, r.recurrencia, r.estado AS estado_recordatorio
    FROM recordatorios_entregas e
    JOIN recordatorios r ON r.id = e.recordatorio_id
    WHERE e.estado = 'pendiente' AND e.ocurrencia_epoch_ms <= ?
      AND r.estado IN ('pendiente','notificado')
    ORDER BY e.ocurrencia_epoch_ms ASC, e.id ASC
  `).all(ahora);

  if (!pendientes.length) return { entregados: 0, fallidos: 0, ahora };

  const grupos = new Map();
  for (const fila of pendientes) {
    const clave = fila.recordatorio_id + ":" + fila.ocurrencia_epoch_ms;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(fila);
  }

  const marcar = db.prepare(`
    UPDATE recordatorios_entregas
    SET estado = ?, entregado_en = ?, error = ?, reclamado_en = NULL
    WHERE id = ?
  `);
  // Claim atómico: sólo el proceso que cambia la fila de `pendiente` a
  // reclamada la notifica. El lease evita que un cierre a mitad de entrega
  // deje la ocurrencia bloqueada para siempre.
  const reclamar = db.prepare(`
    UPDATE recordatorios_entregas SET reclamado_en = ?
    WHERE id = ? AND estado = 'pendiente'
      AND (reclamado_en IS NULL OR reclamado_en <= ?)
  `);
  const avanzar = db.prepare(`
    UPDATE recordatorios
    SET fecha_epoch_ms = ?, fecha_local = ?, hora_local = ?, estado = 'pendiente',
        notificado_en = NULL, actualizado_en = ?
    WHERE id = ?
  `);
  const marcarNotificado = db.prepare(`
    UPDATE recordatorios SET estado = 'notificado', notificado_en = ?, actualizado_en = ? WHERE id = ?
  `);

  let entregados = 0;
  let fallidos = 0;
  const notificar = funcionNotificar || notificaciones.notificar;
  const idioma = String(leerConfig(db, "IDIOMA", "es")) === "en" ? "en" : "es";
  // El título del toast sigue siendo el nombre real del recordatorio: en
  // avisos cortos es lo único que identifica el evento. El texto traducido
  // sólo se usa como reserva cuando la fila no tiene título.
  const tituloGenerico = t("notif.recordatorio.titulo", {}, idioma);

  for (const seleccionadas of grupos.values()) {
    const grupo = [];
    for (const fila of seleccionadas) {
      if (reclamar.run(ahora, fila.id, ahora - LEASE_ENTREGA_MS).changes === 1) {
        grupo.push(fila);
      }
    }
    if (!grupo.length) continue;
    const primera = grupo[0];
    const conVoz = grupo.some((f) => f.canal === "voz");
    const conWindows = grupo.some((f) => f.canal === "windows");
    const conPanel = grupo.some((f) => f.canal === "panel");
    const descripcion = String(primera.descripcion || "").trim();
    const tituloAviso = String(primera.titulo || "").trim() || tituloGenerico;
    const tituloRecordatorio = String(primera.titulo || "").trim();
    const cuando = fechas.describirInstante(primera.ocurrencia_epoch_ms, ahora, idioma);
    const mensaje = descripcion
      || t("notif.recordatorio.mensaje", { titulo: tituloRecordatorio, cuando }, idioma);
    let idBandeja = null;

    // El historial respeta NOTIFICACIONES_PANEL: si el usuario apagó los
    // avisos del panel, no debe aparecer en «todas las notificaciones».
    // La clave dedup es la misma ocurrencia, así que reinicios y reintentos
    // no duplican el aviso.
    if (conPanel) {
      const aviso = bandeja?.emitir?.({
        tipo: "recordatorio",
        origen_id: primera.recordatorio_id,
        clave_dedup: `recordatorio:${primera.recordatorio_id}:${primera.ocurrencia_epoch_ms}`,
        titulo_clave: "bandeja.recordatorio.titulo",
        params: { titulo: tituloRecordatorio },
        mensaje,
        nivel: "info",
        destino: "recordatorios",
      });
      idBandeja = aviso?.notificacion?.id ?? null;
    }

    let resultado;
    try {
      resultado = await notificar({
        titulo: tituloAviso,
        mensaje,
        id: idBandeja,
        origen_id: primera.recordatorio_id,
        destino: "recordatorios",
        tipo: "recordatorio",
        // Windows se lanza sólo si el canal 'windows' está activo; antes
        // se mostraba el toast aunque NOTIFICACIONES_WINDOWS estuviera a 0.
        visual: conWindows,
        // El modo juego respeta el silencio: el aviso sigue yendo a la
        // bandeja y a Windows, pero no interrumpe con voz.
        hablar: conVoz && !modoJuego.activo(db),
      });
    } catch (error) {
      resultado = { ok: false, visual: { ok: false, error: error.message } };
    }

    // Un fallo de voz no puede marcar como fallido el toast de Windows:
    // son canales independientes y se reintentan por separado.
    const visualOk = resultado
      ? (resultado.okVisual !== undefined ? resultado.okVisual : resultado.visual?.ok === true)
      : false;
    // `okVoz === null` significa que no se pidió voz (modo juego o sin
    // mensaje): no es un fallo y no debe reencolarse.
    const vozOk = resultado
      ? (resultado.okVoz !== undefined ? resultado.okVoz !== false : resultado.voz?.ok === true)
      : false;
    const canalEntregado = (canal) => canal === "panel" ? true
      : canal === "voz" ? vozOk : visualOk;
    const errorTexto = resultado && !visualOk && !vozOk
      ? ((resultado.visual && resultado.visual.error) || (resultado.voz && resultado.voz.error) || "Error al notificar")
      : null;
    for (const fila of grupo) {
      if (fila.canal === "panel") {
        // El panel recoge el aviso consultando /api/mi-dia.
        marcar.run("entregado", ahora, null, fila.id);
        entregados++;
        continue;
      }
      if (resultado && canalEntregado(fila.canal)) {
        marcar.run("entregado", ahora, null, fila.id);
        entregados++;
      } else {
        // Conservar el número de intentos para que encolarVencidos pueda
        // reintentar sin perder la unicidad (recordatorio, ocurrencia, canal).
        const anterior = /^reintento:(\d+)$/.exec(String(fila.error || ""));
        const intento = anterior ? Number(anterior[1]) + 1 : 1;
        const max = configEntero(db, "RECORDATORIO_REINTENTOS_MAX", 3);
        marcar.run("fallido", ahora, intento <= max ? `reintento:${intento}` : (errorTexto || "Error al notificar"), fila.id);
        fallidos++;
      }
    }

    if (resultado && grupo.some((f) => canalEntregado(f.canal))) {
      const recurrencia = parsearRecurrencia(primera.recurrencia);
      if (recurrencia.tipo !== "ninguna") {
        const siguiente = fechas.siguienteOcurrencia(recurrencia, primera.ocurrencia_epoch_ms);
        if (siguiente) {
          avanzar.run(siguiente, fechas.textoFechaLocal(siguiente), fechas.textoHoraLocal(siguiente), ahora, primera.recordatorio_id);
          continue;
        }
      }
      marcarNotificado.run(ahora, ahora, primera.recordatorio_id);
    }
  }

  return { entregados, fallidos, ahora };
}

/** Engancha vencidos y los entrega. Se llama al iniciar y en cada sondeo. */
async function procesar(db, opciones) {
  const referencia = opciones && opciones.ahora != null ? Number(opciones.ahora) : ahoraMs(db);
  const cola = encolarVencidos(db, referencia);
  const entrega = await entregarPendientes(
    db, referencia, opciones && opciones.notificar, opciones && opciones.bandeja
  );
  return {
    ahora: referencia,
    encolados: cola.encolados,
    entregados: entrega.entregados,
    fallidos: entrega.fallidos,
  };
}

/** Resumen compartido por panel, voz y texto. */
function obtenerMiDia(db, referencia) {
  const ahora = referencia == null ? ahoraMs(db) : Number(referencia);
  const horizonte = ahora + 7 * 86400000;
  const notas = db.prepare(`
    SELECT id, titulo, contenido, categoria, etiquetas, fijada, creado_en, actualizado_en
    FROM notas WHERE archivada = 0
    ORDER BY fijada DESC, actualizado_en DESC LIMIT 20
  `).all().map((n) => ({
    ...n,
    etiquetas: (() => { try { return JSON.parse(n.etiquetas || "[]"); } catch { return []; } })(),
  }));

  const mapear = (r) => ({
    ...r,
    recurrencia: parsearRecurrencia(r.recurrencia),
  });

  const proximos = db.prepare(`
    SELECT * FROM recordatorios
    WHERE estado = 'pendiente' AND fecha_epoch_ms > ? AND fecha_epoch_ms <= ?
    ORDER BY fecha_epoch_ms ASC LIMIT 50
  `).all(ahora, horizonte).map(mapear);

  const maxVencimientoDias = configEntero(db, "RECORDATORIO_VENCIMIENTO_MAX_DIAS", 30);
  const vencidos = db.prepare(`
    SELECT * FROM recordatorios
    WHERE estado IN ('pendiente','notificado') AND fecha_epoch_ms <= ?
      AND fecha_epoch_ms >= ?
    ORDER BY fecha_epoch_ms DESC LIMIT 50
  `).all(ahora, ahora - maxVencimientoDias * 86400000).map(mapear);

  const avisosRecientes = db.prepare(`
    SELECT id, titulo, descripcion, notificado_en FROM recordatorios
    WHERE notificado_en >= ? ORDER BY notificado_en DESC LIMIT 10
  `).all(ahora - 120000);

  return {
    ahora,
    notas,
    proximos,
    vencidos,
    avisos_recientes: avisosRecientes,
    resumen: {
      notas: notas.length,
      proximos: proximos.length,
      vencidos: vencidos.length,
    },
  };
}

/** Cancela un recordatorio y frena las entregas que ya estaban en cola. */
function cancelarRecordatorio(db, id) {
  const fila = db.prepare("SELECT * FROM recordatorios WHERE id = ?").get(id);
  if (!fila) return { ok: false, error: "No existe el recordatorio" };
  const ahora = ahoraMs(db);
  db.prepare(`
    UPDATE recordatorios SET estado = 'cancelado', notificado_en = NULL,
      actualizado_en = ? WHERE id = ?
  `).run(ahora, fila.id);
  db.prepare(`
    UPDATE recordatorios_entregas SET estado = 'fallido', error = 'cancelado',
      entregado_en = NULL WHERE recordatorio_id = ? AND estado = 'pendiente'
  `).run(fila.id);
  return {
    ok: true,
    recordatorio: db.prepare("SELECT * FROM recordatorios WHERE id = ?").get(fila.id),
  };
}

module.exports = {
  CANALES,
  ORIGENES,
  crearNota,
  crearRecordatorio,
  crearRecordatorioDesdeTexto,
  cancelarRecordatorio,
  encolarVencidos,
  entregarPendientes,
  procesar,
  obtenerMiDia,
  canalesActivos,
  leerConfig,
  ahoraMs,
};

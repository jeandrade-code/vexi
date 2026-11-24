// ==================================================================
// CONSULTAS Y ESCRITURAS DE PRODUCTIVIDAD COMPARTIDAS
// Panel, voz y rutinas usan este módulo para que "lo que tengo mañana"
// signifique exactamente lo mismo en los tres sitios y en ambos idiomas.
// ==================================================================
"use strict";

const fechas = require("./fechas");
const recordatorios = require("./recordatorios");
const i18n = require(pathJoin("..", "..", "database", "i18n-backend"));

function pathJoin(...partes) {
  return require("node:path").join(__dirname, ...partes);
}

const CATEGORIAS_EVENTO = ["agenda", "alerta", "reunion", "otro"];

function t(clave, params, idioma) {
  return i18n.t(clave, params || {}, idioma === "en" ? "en" : "es");
}

function idiomaValido(idioma) {
  return idioma === "en" ? "en" : "es";
}

function normalizar(texto) {
  return fechas.normalizar(texto || "");
}

/** Devuelve la clave local YYYY-MM-DD de un instante. */
function claveDe(epochMs) {
  return fechas.textoFechaLocal(epochMs);
}

function sumarClave(clave, dias) {
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(clave || ""));
  if (!p) return clave;
  const epoch = fechas.aLocal(Number(p[1]), Number(p[2]) - 1, Number(p[3]) + dias, 12, 0);
  return claveDe(epoch);
}

function inicioDia(epochMs) {
  const p = fechas.fechaLocalDesdeEpoch(epochMs);
  return fechas.aLocal(p.anio, p.mes, p.dia, 0, 0);
}

function finDia(epochMs) {
  const p = fechas.fechaLocalDesdeEpoch(epochMs);
  return fechas.aLocal(p.anio, p.mes, p.dia + 1, 0, 0) - 1;
}

/**
 * Detecta fechas concretas y desplazamientos relativos que no son rangos
 * con nombre: "el 21 de diciembre", "dentro de 20 dias", "hace 5 dias",
 * "December 21", "5 days ago" o "2026-12-21".
 * Devuelve null para "hoy", "mañana", "esta semana", etc., que se resuelven
 * con su propia clave para que la respuesta siga diciendo "hoy" / "mañana".
 */
function rangoDeFechaConcreta(texto, referencia, lang) {
  const parseo = fechas.parsearExpresionFecha(texto, referencia);
  if (!parseo.ok || parseo.epoch_ms == null || !parseo.expresion) return null;
  const expr = fechas.normalizar(parseo.expresion);
  const conNumero = /\b\d{1,2}\s+de\s+[a-z]+\b|\b[a-z]+\s+\d{1,2}\b|\b\d{1,2}[\/-]\d{1,2}\b|\b\d{4}-\d{1,2}-\d{1,2}\b/.test(expr);
  const diaSemana = /\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(expr);
  const recurrente = parseo.recurrencia && parseo.recurrencia.tipo !== "ninguna";
  const diaSemanaPasado = /\b(?:pasado|pasada|anterior|ultimo|last|previous)\b/.test(expr);
  const diaRelativo = /\b(?:ayer|anteayer|yesterday|pasado\s+manana|day\s+after\s+tomorrow|mediodia|noon|medianoche|midnight)\b/.test(expr);
  const diaSolo = /\b(?:el|the|on)\s+\d{1,2}(?:st|nd|rd|th)?\b/.test(expr);
  const explicita = conNumero || diaSolo || (diaSemana && !recurrente) || diaSemanaPasado || diaRelativo;
  const relativa = /\b(?:en|dentro\s+de|in|within|hace|ago)\b/.test(expr);
  if (!explicita && !relativa) return null;

  const epoch = Number(parseo.epoch_ms);
  const fecha = claveDe(epoch);
  return {
    clave: "fecha",
    etiqueta: t("voz.org.rango.fecha", {
      fecha: fechas.formatearFecha(epoch, lang === "en" ? "en-US" : "es-ES"),
    }, lang),
    desde: fecha,
    hasta: fecha,
    desde_ms: inicioDia(epoch),
    hasta_ms: finDia(epoch),
    fecha,
    expresion: parseo.expresion,
  };
}

/** Utilidad para que voz y rutinas sepan si hay que pasar por responderConsulta. */
function esRangoFecha(texto, referencia, idioma) {
  return rangoDeFechaConcreta(texto, referencia, idiomaValido(idioma)) != null;
}

/**
 * Interpreta el rango de una consulta en español o inglés.
 * Devuelve instantes de inicio/fin ya resueltos en la zona configurada.
 */
function parsearRango(texto, referencia, idioma) {
  const lang = idiomaValido(idioma);
  const valorReferencia = Number(referencia);
  // Un `ahora` inválido (por ejemplo ?ahora=basura) no debe lanzar una
  // excepción ni convertirse en 1970: se ignora y se usa el reloj.
  const ahora = Number.isFinite(valorReferencia) && valorReferencia > 0
    ? valorReferencia
    : Date.now();
  const tTexto = normalizar(texto);

  const concreta = rangoDeFechaConcreta(texto, ahora, lang);
  if (concreta) return concreta;

  const p = fechas.fechaLocalDesdeEpoch(ahora);

  let inicio;
  let fin;
  let clave;

  // El texto llega normalizado (sin acentos), así que sólo se usan las
  // formas sin tilde. El orden importa: "mes" y "semana" antes que "hoy".
  const patrones = lang === "en"
    ? [
        ["mes_pasado", /\b(last\s+month|previous\s+month|mes\s+pasado)\b/],
        ["mes_que_viene", /\b(next\s+month|mes\s+que\s+viene|proximo\s+mes)\b/],
        ["mes", /\b(this\s+month|este\s+mes|current\s+month)\b/],
        ["fin_de_semana", /\b(this\s+weekend|weekend)\b/],
        ["semana_pasada", /\b(last\s+week|previous\s+week|semana\s+pasada)\b/],
        ["semana_que_viene", /\b(the\s+week\s+after\s+next|week\s+after\s+next)\b/],
        ["semana", /\b(this\s+week|esta\s+semana|next\s+week|proxima\s+semana|la\s+semana\s+que\s+viene)\b/],
        ["franja", /\b(this\s+morning|this\s+afternoon|this\s+evening|tonight|all\s+day)\b/],
        ["ayer", /\b(yesterday|ayer)\b/],
        ["manana", /\b(tomorrow|manana)\b/],
        ["hoy", /\b(today|hoy)\b/],
      ]
    : [
        ["mes_pasado", /\b(mes\s+pasado|el\s+mes\s+anterior|last\s+month|previous\s+month)\b/],
        ["mes_que_viene", /\b(mes\s+que\s+viene|proximo\s+mes|el\s+mes\s+siguiente|next\s+month)\b/],
        ["mes", /\b((este|esta)\s+mes|mes\s+actual|this\s+month)\b/],
        ["fin_de_semana", /\b((este|esta)\s+fin\s+de\s+semana|fin\s+de\s+semana|weekend)\b/],
        ["semana_pasada", /\b(la\s+semana\s+pasada|semana\s+pasada|la\s+semana\s+anterior|last\s+week|previous\s+week)\b/],
        ["semana_que_viene", /\b(week\s+after\s+next|semana\s+despues\s+de\s+la\s+proxima)\b/],
        ["semana", /\b((esta|este)\s+semana|semana\s+actual|proxima\s+semana|la\s+semana\s+que\s+viene|this\s+week|next\s+week)\b/],
        ["franja", /\b(esta\s+manana|esta\s+tarde|esta\s+noche|por\s+la\s+noche|por\s+la\s+manana|por\s+la\s+tarde|todo\s+el\s+dia|durante\s+el\s+dia)\b/],
        ["ayer", /\b(ayer|anteayer|yesterday)\b/],
        ["manana", /\b(manana|tomorrow)\b/],
        ["hoy", /\b(hoy|today)\b/],
      ];

  // "mañana por la mañana" es mañana; "esta mañana" es hoy. Sin esta
  // distinción, el patrón de franja ganaba siempre y rompía los dos casos.
  const tieneManana = /\b(?:manana|tomorrow)\b/.test(
    tTexto.replace(/\b(?:esta|por\s+la|de\s+la|en\s+la)\s+(?:manana|tomorrow)\b/g, " ")
  );

  function rangoSemana(saltoDias) {
    const desplazamiento = (p.diaSemana + 6) % 7; // lunes = 0
    const base = fechas.aLocal(p.anio, p.mes, p.dia - desplazamiento + saltoDias, 12, 0);
    inicio = inicioDia(base);
    const q = fechas.fechaLocalDesdeEpoch(base);
    fin = finDia(fechas.aLocal(q.anio, q.mes, q.dia + 6, 12, 0));
  }

  function rangoMes(desplazamientoMeses) {
    inicio = fechas.aLocal(p.anio, p.mes + desplazamientoMeses, 1, 0, 0);
    fin = fechas.aLocal(p.anio, p.mes + desplazamientoMeses + 1, 1, 0, 0) - 1;
  }

  for (const [nombre, re] of patrones) {
    if (!re.test(tTexto)) continue;
    // "por la mañana" es una franja horaria, no el día de mañana.
    if (nombre === "manana" && /(?:de|por)\s+la\s+$/.test(tTexto.slice(0, tTexto.search(re)))) continue;
    if (nombre === "franja" && tieneManana) continue;
    clave = nombre === "franja" ? "hoy" : nombre;
    if (clave === "hoy") {
      inicio = inicioDia(ahora);
      fin = finDia(ahora);
    } else if (clave === "ayer") {
      const salto = /\banteayer\b/.test(tTexto) ? -2 : -1;
      const dia = fechas.aLocal(p.anio, p.mes, p.dia + salto, 12, 0);
      inicio = inicioDia(dia);
      fin = finDia(dia);
    } else if (clave === "manana") {
      const manana = fechas.aLocal(p.anio, p.mes, p.dia + 1, 12, 0);
      inicio = inicioDia(manana);
      fin = finDia(manana);
    } else if (clave === "semana" || clave === "semana_que_viene") {
      const dosSemanas = /\b(the\s+week\s+after\s+next|week\s+after\s+next|semana\s+despues\s+de\s+la\s+proxima)\b/.test(tTexto);
      const unaSemana = /\b(next|proxima|siguiente|la\s+semana\s+que\s+viene)\b/.test(tTexto);
      rangoSemana(dosSemanas ? 14 : (unaSemana ? 7 : 0));
    } else if (clave === "semana_pasada") {
      rangoSemana(-7);
    } else if (clave === "fin_de_semana") {
      const desplazamiento = (p.diaSemana + 6) % 7; // lunes = 0
      const sabado = fechas.aLocal(p.anio, p.mes, p.dia + (5 - desplazamiento), 12, 0);
      inicio = inicioDia(sabado);
      const q = fechas.fechaLocalDesdeEpoch(sabado);
      fin = finDia(fechas.aLocal(q.anio, q.mes, q.dia + 1, 12, 0));
    } else if (clave === "mes") {
      rangoMes(0);
    } else if (clave === "mes_pasado") {
      rangoMes(-1);
    } else if (clave === "mes_que_viene") {
      rangoMes(1);
    }
    break;
  }

  if (inicio == null) {
    // Sin rango explícito se responde con la semana en curso: es el
    // criterio más útil para "qué tengo pendiente".
    clave = "semana";
    rangoSemana(0);
  }

  let etiqueta = t("voz.org.rango." + clave, {}, lang);
  if (clave === "semana" &&
      /\b(the\s+week\s+after\s+next|week\s+after\s+next|semana\s+despues\s+de\s+la\s+proxima)\b/.test(tTexto)) {
    etiqueta = t("voz.org.rango.semana_que_viene", {}, lang);
  } else if (clave === "semana" &&
      /\b(next|proxima|siguiente|la\s+semana\s+que\s+viene)\b/.test(tTexto)) {
    etiqueta = t("voz.org.rango.semana_proxima", {}, lang);
  }

  return {
    clave,
    etiqueta,
    desde: claveDe(inicio),
    hasta: claveDe(fin),
    desde_ms: inicio,
    hasta_ms: fin,
  };
}

/** Avanza un cursor de recurrencia manteniendo el día anclado del mes. */
function siguienteFechaRecurrente(cursor, tipo, diaAncla) {
  if (tipo === "diaria") return sumarClave(cursor, 1);
  if (tipo === "semanal") return sumarClave(cursor, 7);
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cursor);
  if (!p) return cursor;
  const anio = Number(p[1]);
  const mes = Number(p[2]);      // 1..12
  const anioSiguiente = mes === 12 ? anio + 1 : anio;
  const mesSiguiente = mes === 12 ? 1 : mes + 1;
  // Se reclampa desde el día original (31/01 -> 28/02 -> 31/03), no desde
  // el cursor ya recortado, que producía 28/03 y divergía del panel.
  const ultimo = new Date(Date.UTC(anioSiguiente, mesSiguiente, 0)).getUTCDate();
  return claveDe(fechas.aLocal(
    anioSiguiente, mesSiguiente - 1, Math.min(diaAncla, ultimo), 12, 0
  ));
}

function fechasDeEvento(fila, hastaClave, desdeClave) {
  const inicio = String(fila.fecha_local || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) return [];
  const tipo = ["diaria", "semanal", "mensual"].includes(fila.recurrencia) ? fila.recurrencia : "ninguna";
  if (tipo === "ninguna") return [inicio];
  const salidas = [];
  const diaAncla = Number(inicio.slice(8, 10));
  let cursor = inicio;
  // Contadores independientes: un evento semanal de 2019 agotaba el
  // presupuesto de avance y luego no podía emitir ninguna ocurrencia.
  let pasosAvance = 0;
  let pasosSalida = 0;
  while (cursor < (desdeClave || "0000-00-00") && pasosAvance < 100000) {
    cursor = siguienteFechaRecurrente(cursor, tipo, diaAncla);
    pasosAvance++;
  }
  while (cursor <= hastaClave && pasosSalida < 400) {
    salidas.push(cursor);
    cursor = siguienteFechaRecurrente(cursor, tipo, diaAncla);
    pasosSalida++;
  }
  return salidas;
}

function listarEventos(db, rango) {
  const filas = db.prepare(`
    SELECT id, titulo, descripcion, fecha_local, hora_local, recurrencia, categoria
    FROM agenda_eventos WHERE fecha_local <= ? ORDER BY fecha_local, hora_local
  `).all(rango.hasta);

  const salida = [];
  for (const fila of filas) {
    for (const fecha of fechasDeEvento(fila, rango.hasta, rango.desde)) {
      if (fecha < rango.desde || fecha > rango.hasta) continue;
      salida.push({
        tipo: "agenda",
        id: fila.id,
        titulo: fila.titulo,
        descripcion: fila.descripcion || "",
        fecha_local: fecha,
        hora_local: fila.hora_local || "09:00",
        categoria: fila.categoria || "agenda",
      });
    }
  }
  salida.sort((a, b) => (a.fecha_local + a.hora_local).localeCompare(b.fecha_local + b.hora_local));
  return salida;
}

function listarRecordatorios(db, rango) {
  return db.prepare(`
    SELECT id, titulo, descripcion, fecha_local, hora_local, estado, origen
    FROM recordatorios
    WHERE estado != 'cancelado' AND fecha_local >= ? AND fecha_local <= ?
    ORDER BY fecha_local, hora_local
  `).all(rango.desde, rango.hasta);
}

function listarNotas(db, rango, archivadas) {
  const soloArchivadas = archivadas === true || archivadas === 1 ||
    archivadas === "1" || archivadas === "true";
  return db.prepare(`
    SELECT id, titulo, contenido, categoria, creado_en, actualizado_en
    FROM notas
    WHERE archivada = ? AND creado_en >= ? AND creado_en <= ?
    ORDER BY creado_en DESC
  `).all(soloArchivadas ? 1 : 0, rango.desde_ms, rango.hasta_ms);
}

function lineaItem(item, lang, tipo) {
  const hora = item.hora_local ? item.hora_local + " — " : "";
  const sufijo = tipo === "recordatorio"
    ? " (" + t("voz.org.item.recordatorio", {}, lang) + ")"
    : (tipo === "agenda" && item.categoria === "alerta"
      ? " (" + t("voz.org.item.alerta", {}, lang) + ")"
      : "");
  return hora + String(item.titulo || item.contenido || "").split(/\r?\n/)[0].slice(0, 120) + sufijo;
}

/**
 * Construye la respuesta hablada de una consulta de productividad.
 * `tipo`: agenda | notas | recordatorios
 */
function responderConsulta(db, opciones) {
  const lang = idiomaValido(opciones?.idioma);
  const rangoSolicitado = String(opciones?.parametros?.rango || opciones?.rango || "").trim();
  const texto = rangoSolicitado
    ? String(opciones?.texto || "") + " " + rangoSolicitado
    : String(opciones?.texto || "");
  const rango = parsearRango(texto, opciones?.ahora, lang);
  let items;
  let tituloClave;
  let vacioClave;

  if (opciones.tipo === "notas") {
    items = listarNotas(db, rango, opciones.archivadas);
    tituloClave = "voz.org.resumen.notas";
    vacioClave = "voz.org.vacio.notas";
  } else if (opciones.tipo === "recordatorios") {
    items = listarRecordatorios(db, rango);
    tituloClave = "voz.org.resumen.recordatorios";
    vacioClave = "voz.org.vacio.recordatorios";
  } else {
    const eventos = listarEventos(db, rango).map((e) => ({ ...e, _tipo: "agenda" }));
    const recordatorios = listarRecordatorios(db, rango).map((r) => ({ ...r, _tipo: "recordatorio" }));
    items = eventos.concat(recordatorios).sort((a, b) =>
      (a.fecha_local + (a.hora_local || "")).localeCompare(b.fecha_local + (b.hora_local || ""))
    );
    tituloClave = "voz.org.resumen.agenda";
    vacioClave = "voz.org.vacio.agenda";
  }

  const datos = {
    tipo: opciones.tipo || "agenda",
    rango,
    items,
    notas: opciones.tipo === "notas" ? items : undefined,
    recordatorios: opciones.tipo === "recordatorios" ? items : undefined,
    eventos: opciones.tipo === "agenda" ? items : undefined,
  };

  const encabezado = t(tituloClave, { rango: rango.etiqueta, cantidad: items.length }, lang);
  if (!items.length) {
    return { ok: true, respuesta: t(vacioClave, { rango: rango.etiqueta }, lang), ...datos };
  }
  const lineas = items.slice(0, 12).map((item) =>
    lineaItem(item, lang, item._tipo || opciones.tipo)
  );
  const resto = items.length > lineas.length
    ? " " + t("voz.org.mas", { cantidad: items.length - lineas.length }, lang)
    : "";
  return { ok: true, respuesta: encabezado + " " + lineas.join(". ") + "." + resto, ...datos };
}

/** Quita el verbo de activación y la fecha ya interpretada del título. */
function tituloDesdeTexto(texto, opciones) {
  const original = String(texto || "").trim();
  const parseo = fechas.parsearExpresionFecha(original, opciones?.ahora);
  let titulo = String(parseo.resto || original).trim();
  titulo = titulo.replace(
    /^\s*(?:vexi\s*,?\s*)?(?:(?:ag[ée]ndame|agenda|programa|crea|crear|pon|pon[ée]|a[ñn]ade|add|schedule|book|set\s+up|set)\s+)?(?:(?:una|un|a|an|the)\s+)?(?:citas?|reuni[oó]n|alerta|recordatorio|appointments?|meetings?|alerts?|reminders?)\s*(?:(?:con|with|para|for|de|on)\s+)?/i,
    ""
  ).trim();
  titulo = titulo.replace(/^\s*(?:el|la|los|las|the)\s+/i, "").trim();
  titulo = titulo.replace(/^[/:,.\s-]+|[/:,.\s-]+$/g, "");
  return titulo;
}

/** Crea una cita, reunión o alerta en la agenda persistente. */
function crearEvento(db, opciones) {
  const lang = idiomaValido(opciones?.idioma);
  const texto = String(opciones.texto || "").trim();
  const titulo = String(opciones.titulo || tituloDesdeTexto(texto, opciones))
    .trim().slice(0, 200);
  if (!titulo) {
    return { ok: false, pregunta: t("voz.org.pregunta.titulo", {}, lang) };
  }

  let fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(opciones.fecha_local || ""))
    ? opciones.fecha_local
    : null;
  let hora = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(opciones.hora_local || ""))
    ? opciones.hora_local
    : null;
  let parseoEvento = null;
  if (!fecha) {
    parseoEvento = fechas.parsearExpresionFecha(texto || titulo, opciones.ahora);
    if (parseoEvento.epoch_ms != null) {
      fecha = fechas.textoFechaLocal(parseoEvento.epoch_ms);
      hora = hora || fechas.textoHoraLocal(parseoEvento.epoch_ms);
    }
  }
  if (!fecha) {
    const base = opciones.ahora == null ? Date.now() : Number(opciones.ahora);
    fecha = claveDe(base);
  }
  hora = hora || "09:00";

  const categoria = CATEGORIAS_EVENTO.includes(opciones.categoria)
    ? opciones.categoria
    : (opciones.alerta ? "alerta" : "reunion");
  const recurrenciaDetectada = parseoEvento?.recurrencia?.tipo === "semanal" && parseoEvento.recurrencia.dias
    ? "semanal"
    : (["diaria", "semanal", "mensual"].includes(parseoEvento?.recurrencia?.tipo)
      ? parseoEvento.recurrencia.tipo
      : null);
  const recurrencia = ["ninguna", "diaria", "semanal", "mensual"].includes(opciones.recurrencia)
    ? opciones.recurrencia
    : (recurrenciaDetectada || "ninguna");

  const info = db.prepare(`
    INSERT INTO agenda_eventos (titulo, descripcion, fecha_local, hora_local, recurrencia, categoria)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    titulo,
    String(opciones.descripcion || "").trim().slice(0, 1000) || null,
    fecha, hora, recurrencia, categoria
  );
  const evento = db.prepare("SELECT * FROM agenda_eventos WHERE id = ?").get(info.lastInsertRowid);
  const cuando = fechas.describirInstante(
    fechas.aLocal(
      Number(fecha.slice(0, 4)), Number(fecha.slice(5, 7)) - 1, Number(fecha.slice(8, 10)),
      Number(hora.slice(0, 2)), Number(hora.slice(3, 5))
    ),
    opciones.ahora,
    lang
  );
  return {
    ok: true,
    evento,
    respuesta: t("voz.org.evento.creado", { titulo, cuando }, lang) + " " +
      t("voz.org.eventoaviso", {}, lang),
  };
}

function coinciden(fila, texto, fecha) {
  if (!texto && !fecha) return false;
  const aguja = normalizar(texto || "");
  const porTexto = aguja && (normalizar(fila.titulo).includes(aguja) ||
    normalizar(fila.descripcion || "").includes(aguja));
  return Boolean(porTexto || (fecha && fila.fecha_local === fecha));
}

function buscarFilas(db, sql, params, texto, fecha) {
  if (params.id) {
    const porId = db.prepare(sql + " AND id = ?").get(...params.valores, params.id);
    if (porId) return [porId];
  }
  const filas = db.prepare(sql).all(...params.valores);
  return filas.filter((f) => coinciden(f, texto, fecha));
}

/**
 * Resuelve una selección por texto. Si hay varias coincidencias devuelve
 * una pregunta con las opciones en vez de cancelar una al azar.
 */
function seleccionarFila(db, sql, params, texto, opciones) {
  const lang = idiomaValido(opciones?.idioma);
  // Sólo agenda y recordatorios tienen una fecha de contenido; las notas
  // tienen fecha de creación, que no es lo que el usuario está diciendo.
  const porFecha = !/FROM notas\b/.test(sql);
  const fecha = porFecha ? (rangoDeFechaConcreta(texto, opciones?.ahora, lang)?.fecha || null) : null;
  const encontradas = buscarFilas(db, sql, params, texto, fecha);
  if (encontradas.length === 1) return { fila: encontradas[0] };
  if (!encontradas.length) return { fila: null };
  const lista = encontradas.slice(0, 5).map((f) => f.titulo).join(", ");
  return {
    fila: null,
    pregunta: t("voz.org.pregunta.cual.opciones", { lista }, lang),
  };
}

function cancelarRecordatorio(db, opciones) {
  const lang = idiomaValido(opciones?.idioma);
  const id = Number(opciones?.id) || null;
  const texto = String(opciones?.texto || "").trim();
  if (!id && !texto) return { ok: false, pregunta: t("voz.org.pregunta.cual", {}, lang) };
  const seleccion = seleccionarFila(
    db,
    "SELECT * FROM recordatorios WHERE estado != 'cancelado' ORDER BY id",
    { id, valores: [] },
    texto,
    opciones
  );
  if (seleccion.pregunta) return { ok: false, pregunta: seleccion.pregunta };
  const fila = seleccion.fila;
  if (!fila) return { ok: false, respuesta: t("voz.org.noencontrado.recordatorio", { texto }, lang) };
  const cancelado = recordatorios.cancelarRecordatorio(db, fila.id);
  return {
    ok: cancelado.ok,
    recordatorio: cancelado.recordatorio,
    respuesta: t("voz.org.cancelado.recordatorio", { titulo: fila.titulo }, lang),
  };
}

function cancelarEvento(db, opciones) {
  const lang = idiomaValido(opciones?.idioma);
  const id = Number(opciones?.id) || null;
  const texto = String(opciones?.texto || "").trim();
  if (!id && !texto) return { ok: false, pregunta: t("voz.org.pregunta.cual", {}, lang) };
  const seleccion = seleccionarFila(
    db,
    "SELECT * FROM agenda_eventos ORDER BY id",
    { id, valores: [] },
    texto,
    opciones
  );
  if (seleccion.pregunta) return { ok: false, pregunta: seleccion.pregunta };
  const fila = seleccion.fila;
  if (!fila) return { ok: false, respuesta: t("voz.org.noencontrado.evento", { texto }, lang) };
  db.prepare("DELETE FROM agenda_eventos WHERE id = ?").run(fila.id);
  return {
    ok: true,
    evento: fila,
    respuesta: t("voz.org.cancelado.evento", { titulo: fila.titulo }, lang),
  };
}

function borrarNota(db, opciones) {
  const lang = idiomaValido(opciones?.idioma);
  const id = Number(opciones?.id) || null;
  const texto = String(opciones?.texto || "").trim();
  if (!id && !texto) return { ok: false, pregunta: t("voz.org.pregunta.cual", {}, lang) };
  const seleccion = seleccionarFila(
    db,
    "SELECT * FROM notas WHERE archivada = 0 ORDER BY id",
    { id, valores: [] },
    texto,
    opciones
  );
  if (seleccion.pregunta) return { ok: false, pregunta: seleccion.pregunta };
  const fila = seleccion.fila;
  if (!fila) return { ok: false, respuesta: t("voz.org.noencontrado.nota", { texto }, lang) };
  db.prepare("DELETE FROM notas WHERE id = ?").run(fila.id);
  return {
    ok: true,
    nota: fila,
    respuesta: t("voz.org.borrado.nota", { titulo: fila.titulo }, lang),
  };
}

module.exports = {
  fechasDeEvento: fechasDeEvento,
  parsearRango,
  esRangoFecha,
  tituloDesdeTexto,
  listarEventos,
  listarRecordatorios,
  listarNotas,
  responderConsulta,
  crearEvento,
  cancelarRecordatorio,
  cancelarEvento,
  borrarNota,
};

// ==================================================================
// MOTOR DE FECHAS EN LENGUAJE NATURAL
// Convierte expresiones en español a instantes locales explícitos.
// Sin dependencias: usa Date local (Temporal cuando está disponible)
// con la zona horaria del equipo como contexto.
// ==================================================================
"use strict";

var geografia = require("./geografia");

// Zona IANA activa. null preserva el comportamiento histórico (hora local
// del proceso) para las pruebas y para instalaciones sin preferencia nueva.
var zonaActiva = null;

/** Configura la zona usada por el motor. "auto" resuelve la del sistema. */
function configurarZona(zona) {
  var texto = String(zona || "").trim();
  if (!texto || texto === "auto") zonaActiva = geografia.zonaSistema();
  else if (geografia.zonaValida(texto)) zonaActiva = texto;
  else zonaActiva = null;
  return zonaActiva;
}

function zonaConfigurada() {
  return zonaActiva;
}

/**
 * Aplica la zona guardada en configuración. "auto" y vacío conservan la
 * hora local del proceso, que es lo que ya usa el panel cuando no hay
 * preferencia explícita. Los procesos de voz y rutinas son distintos del
 * panel, así que deben llamar a esto por arranque y al resolver acciones.
 */
function aplicarZonaConfigurada(valor) {
  var texto = String(valor || "").trim();
  if (!texto || texto === "auto") return zonaActiva;
  return configurarZona(texto);
}

var DIAS_SEMANA = {
  domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4,
  viernes: 5, sabado: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4,
  friday: 5, saturday: 6,
};

var RECURRENCIA_RE = /\b(todas las semanas|todos los dias de la semana|todos los dias|todas las mananas|todas las tardes|todas las noches|diariamente|cada dia|cada semana|semanalmente|cada mes|mensualmente|cada manana|cada tarde|cada noche|every day|every week|every month|every morning|every afternoon|every evening|every night|daily|weekly|monthly)\b/;

var MESES = {
  enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5,
  julio: 6, agosto: 7, septiembre: 8, setiembre: 8, octubre: 9,
  noviembre: 10, diciembre: 11,
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5,
  july: 6, august: 7, september: 8, october: 9, november: 10,
  december: 11,
};

var NUMEROS = {
  cero: 0, un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
  seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11,
  doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16,
  diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
  veintiuno: 21, veintiun: 21, veintidos: 22, veintitres: 23,
  veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27,
  veintiocho: 28, veintinueve: 29,
  treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  "twenty-one": 21, "twenty-two": 22, "twenty-three": 23,
  "twenty-four": 24, "twenty-five": 25, "twenty-six": 26,
  "twenty-seven": 27, "twenty-eight": 28, "twenty-nine": 29,
  thirty: 30, forty: 40, fifty: 50, sixty: 60,
};

var UNIDADES = {
  minuto: "minuto", minutos: "minuto", hora: "hora", horas: "hora",
  dia: "dia", dias: "dia", semana: "semana", semanas: "semana",
  mes: "mes", meses: "mes", ano: "ano", anos: "ano",
  anio: "ano", anios: "ano",
  minute: "minuto", minutes: "minuto", hour: "hora", hours: "hora",
  day: "dia", days: "dia", week: "semana", weeks: "semana",
  month: "mes", months: "mes", year: "ano", years: "ano",
};

function dosDigitos(n) {
  return String(n).padStart(2, "0");
}

function aLocal(anio, mes, dia, hora, minuto) {
  if (!zonaActiva) return new Date(anio, mes, dia, hora, minuto, 0, 0).getTime();

  // Invierte la zona: partimos del mismo reloj interpretado como UTC y
  // corregimos hasta que la hora leída en la zona vuelva a coincidir.
  var deseado = Date.UTC(anio, mes, dia, hora, minuto, 0, 0);
  var candidato = deseado;
  var mejor = deseado;
  var mejorDiff = Infinity;
  for (var i = 0; i < 4; i++) {
    var p = fechaLocalDesdeEpoch(candidato);
    var leido = Date.UTC(p.anio, p.mes, p.dia, p.hora, p.minuto, 0, 0);
    var diff = deseado - leido;
    if (Math.abs(diff) < mejorDiff) {
      mejorDiff = Math.abs(diff);
      mejor = candidato;
    }
    if (diff === 0) return candidato;
    candidato += diff;
  }
  return mejor;
}

function fechaLocalDesdeEpoch(epochMs) {
  if (zonaActiva) {
    var zona = geografia.partesEnZona(epochMs, zonaActiva);
    return {
      anio: zona.anio,
      mes: zona.mes,
      dia: zona.dia,
      hora: zona.hora,
      minuto: zona.minuto,
      diaSemana: zona.diaSemana,
    };
  }
  var d = new Date(epochMs);
  return {
    anio: d.getFullYear(),
    mes: d.getMonth(),
    dia: d.getDate(),
    hora: d.getHours(),
    minuto: d.getMinutes(),
    diaSemana: d.getDay(),
  };
}

function textoFechaLocal(epochMs) {
  var p = fechaLocalDesdeEpoch(epochMs);
  return p.anio + "-" + dosDigitos(p.mes + 1) + "-" + dosDigitos(p.dia);
}

function textoHoraLocal(epochMs) {
  var p = fechaLocalDesdeEpoch(epochMs);
  return dosDigitos(p.hora) + ":" + dosDigitos(p.minuto);
}

// Normaliza sin cambiar la longitud del texto: los acentos se convierten
// en su letra base y se descartan las marcas combinantes. Eso permite
// usar los índices del texto normalizado sobre el original.
function normalizar(texto) {
  return String(texto || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function numeroDesde(texto) {
  var t = normalizar(texto);
  if (/^\d+$/.test(t)) return parseInt(t, 10);
  var partes = t.split(" y ");
  var total = 0;
  for (var i = 0; i < partes.length; i++) {
    var valor = NUMEROS[partes[i]];
    if (typeof valor !== "number") return null;
    total += valor;
  }
  return total;
}

function sumarUnidad(epochMs, cantidad, unidad) {
  var p = fechaLocalDesdeEpoch(epochMs);
  var n = Math.abs(cantidad);
  var signo = cantidad < 0 ? -1 : 1;
  switch (unidad) {
    case "minuto":
      return epochMs + signo * n * 60000;
    case "hora":
      return epochMs + signo * n * 3600000;
    case "dia":
      return aLocal(p.anio, p.mes, p.dia + signo * n, p.hora, p.minuto);
    case "semana":
      return aLocal(p.anio, p.mes, p.dia + signo * 7 * n, p.hora, p.minuto);
    case "mes":
    case "ano":
      if (typeof Temporal !== "undefined" && Temporal.PlainDate) {
        var baseT = Temporal.PlainDate.from({
          year: p.anio, month: p.mes + 1, day: p.dia, calendar: "iso8601",
        });
        var sumaT = unidad === "mes" ? baseT.add({ months: signo * n }) : baseT.add({ years: signo * n });
        return aLocal(sumaT.year, sumaT.month - 1, sumaT.day, p.hora, p.minuto);
      }
      var anio = p.anio + (unidad === "ano" ? signo * n : 0);
      var mes = p.mes + (unidad === "mes" ? signo * n : 0);
      var ultimoDia = new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
      return aLocal(anio, mes, Math.min(p.dia, ultimoDia), p.hora, p.minuto);
    default:
      return epochMs;
  }
}

function aplicarHora(epochMs, hora, minuto) {
  var p = fechaLocalDesdeEpoch(epochMs);
  return aLocal(p.anio, p.mes, p.dia, hora, minuto);
}

function frag(inicio, fin, texto) {
  return { inicio: inicio, fin: fin, texto: texto };
}

// Interpreta la hora sobre texto YA normalizado. Acepta las formas
// españolas históricas y las equivalentes en inglés ("at ten", "10:30 pm").
function horaDesdePalabras(t) {
  var re = /\b(?:a\s+las?|las?|at)\s+([a-z0-9]+)(?::([0-5]\d))?(?:\s+y\s+(media|cuarto))?(?:\s+(?:de\s+la\s+)?(manana|tarde|noche|madrugada|morning|afternoon|evening))?(?:\s*(am|pm))?\b/g;
  var m = null;
  var candidato;
  // "todas las mañanas a las 8": el primer match ("las mañanas") no es una
  // hora. Seguir buscando evita que una frase temporal bloquee la hora real.
  while ((candidato = re.exec(t))) {
    var valor = /^\d+$/.test(candidato[1])
      ? parseInt(candidato[1], 10)
      : NUMEROS[candidato[1]];
    if (typeof valor !== "number" || valor < 0 || valor > 23) continue;
    m = candidato;
    break;
  }
  if (!m) {
    var numerica = /\b([01]?\d|2[0-3]):([0-5]\d)\s*(am|pm)?\b/.exec(t);
    if (numerica) {
      var horaNumerica = parseInt(numerica[1], 10);
      var meridiemNumerico = numerica[3] || "";
      if (meridiemNumerico === "pm" && horaNumerica < 12) horaNumerica += 12;
      if (meridiemNumerico === "am" && horaNumerica === 12) horaNumerica = 0;
      return {
        hora: horaNumerica,
        minuto: parseInt(numerica[2], 10),
        meridiem: meridiemNumerico,
        inicio: numerica.index,
        fin: numerica.index + numerica[0].length,
        texto: numerica[0],
      };
    }
    // Los artículos ("a mediodía", "at noon") forman parte de la hora: si no
    // se consumen, quedan sueltos en el título del recordatorio.
    var mediodia = /\b((?:a|at)\s+(?:el\s+)?mediodia|at\s+noon|mediodia|noon)\b/.exec(t);
    if (mediodia) return { hora: 12, minuto: 0, meridiem: "", inicio: mediodia.index, fin: mediodia.index + mediodia[0].length, texto: mediodia[0] };
    var medianoche = /\b((?:a|at)\s+(?:la\s+)?medianoche|at\s+midnight|medianoche|midnight)\b/.exec(t);
    if (medianoche) return { hora: 0, minuto: 0, meridiem: "", inicio: medianoche.index, fin: medianoche.index + medianoche[0].length, texto: medianoche[0] };
    return null;
  }

  var hora = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : NUMEROS[m[1]];
  if (typeof hora !== "number") return null;
  var minuto = m[2] ? parseInt(m[2], 10) : 0;
  if (m[3] === "media") minuto = 30;
  if (m[3] === "cuarto") minuto = 15;
  var momento = m[4] || "";
  // "por la tarde a las 5": el momento va antes de la hora, no después.
  var inicioFragmento = m.index;
  var textoFragmento = m[0];
  if (!momento) {
    var antesHora = t.slice(0, m.index);
    var momentoAntes = /\b(?:por|de|en)\s+la\s+(tarde|noche|madrugada|manana)\b/.exec(antesHora) ||
                       /\b(?:in\s+the\s+)?(afternoon|evening|morning)\b/.exec(antesHora);
    if (momentoAntes &&
        /^\s*$/.test(t.slice(momentoAntes.index + momentoAntes[0].length, m.index))) {
      momento = momentoAntes[1] || momentoAntes[2];
      inicioFragmento = momentoAntes.index;
      textoFragmento = t.slice(inicioFragmento, m.index + m[0].length);
    }
  }
  var meridiem = m[5] || "";
  // "las 12 de la noche" es medianoche (00:00), no mediodía.
  if ((momento === "madrugada" || momento === "morning" || momento === "noche") && hora === 12) {
    hora = 0;
  } else if (momento === "tarde" || momento === "noche" ||
      momento === "afternoon" || momento === "evening") {
    if (hora < 12) hora += 12;
  }
  if (meridiem === "pm" && hora < 12) hora += 12;
  if (meridiem === "am" && hora === 12) hora = 0;
  if (hora > 23) hora -= 24;
  return {
    hora: hora,
    minuto: minuto,
    meridiem: meridiem,
    inicio: inicioFragmento,
    fin: m.index + m[0].length,
    texto: textoFragmento,
  };
}

function diasMencionados(t) {
  var encontrados = [];
  Object.keys(DIAS_SEMANA).forEach(function (nombre) {
    // "domingos", "mondays", etc. also mean the weekday.
    var re = new RegExp("\\b" + nombre + "s?\\b", "g");
    var m;
    while ((m = re.exec(t))) {
      if (!encontrados.some(function (x) { return x.dia === DIAS_SEMANA[nombre] && x.inicio === m.index; })) {
        encontrados.push({
          dia: DIAS_SEMANA[nombre],
          nombre: nombre,
          inicio: m.index,
          fin: m.index + m[0].length,
        });
      }
    }
  });
  return encontrados.sort(function (a, b) { return a.inicio - b.inicio; });
}

function proximaOcurrenciaSemanal(dias, hora, minuto, desdeMs) {
  var base = fechaLocalDesdeEpoch(desdeMs);
  for (var i = 0; i < 8; i++) {
    var candidato = aLocal(base.anio, base.mes, base.dia + i, hora, minuto);
    var partes = fechaLocalDesdeEpoch(candidato);
    if (dias.indexOf(partes.diaSemana) >= 0 && candidato > desdeMs) {
      return candidato;
    }
  }
  return null;
}

/** Último día del mes, respetando años bisiestos y la zona configurada. */
function ultimoDiaDelMes(anio, mes) {
  return new Date(Date.UTC(anio, mes + 1, 0)).getUTCDate();
}

/**
 * Siguiente ocurrencia mensual anclada a un día concreto del mes.
 * El día se reclampa al último de cada mes (31/01 -> 28/02 -> 31/03) en vez
 * de desplazarse (31/01 -> 28/02 -> 28/03), que es como lo hace el panel.
 */
function proximaOcurrenciaMensual(diaMes, hora, minuto, desdeMs) {
  var base = fechaLocalDesdeEpoch(desdeMs);
  var diaAncla = Math.min(31, Math.max(1, Number(diaMes) || base.dia));
  for (var i = 0; i < 14; i++) {
    var anio = base.anio + Math.floor((base.mes + i) / 12);
    var mes = (base.mes + i) % 12;
    var dia = Math.min(diaAncla, ultimoDiaDelMes(anio, mes));
    var candidato = aLocal(anio, mes, dia, hora, minuto);
    if (candidato > desdeMs) return candidato;
  }
  return null;
}

function limpiarTexto(original, fragmentos) {
  var resultado = String(original || "");
  // La rama "sólo hora" inserta el mismo fragmento dos veces. Aplicarlo
  // dos veces sobre un texto ya acortado truncaba el título ("entregar el
  // informe" -> "e"). Deduplicar por posición antes de recortar.
  var vistos = Object.create(null);
  fragmentos
    .filter(function (f) {
      if (!f || f.inicio < 0 || f.fin <= f.inicio) return false;
      var clave = f.inicio + ":" + f.fin;
      if (vistos[clave]) return false;
      vistos[clave] = true;
      return true;
    })
    .sort(function (a, b) { return b.inicio - a.inicio; })
    .forEach(function (f) {
      resultado = resultado.slice(0, f.inicio) + " " + resultado.slice(f.fin);
    });

  resultado = resultado.replace(
    /^\s*(?:vexi\s*,?\s*)?(?:recuérdame|recuerdame|recuérdalo|recuerdalo|recuerda|agéndame|agendame|agenda|programa|crea|crear|pon|poné|inicia|iniciar|avísame|avisame|avisar|remind me|remind|alert me|schedule|book|set|take a note|note down|save this note|note)\b\s*:?\s*/i,
    ""
  );

  // Artículos y conectores que quedan colgando al recortar la fecha.
  var antes;
  do {
    antes = resultado;
    resultado = resultado.replace(/^\s*(?:el|la|los|las|próximo|proximo|próxima|proxima|este|esta|para|del|de|the|this|next|for|on)\b\s*/i, "");
    resultado = resultado.replace(/^\s*to\s+(?=[a-z])/i, "");
    resultado = resultado.replace(/\s+\b(?:el|la|los|las|de|del|para|próximo|proximo|próxima|proxima|the|on|at)\s*$/i, "");
  } while (resultado !== antes);

  return resultado
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
}

function resultado(texto, datos) {
  var base = {
    ok: false,
    epoch_ms: null,
    fecha_local: null,
    hora_local: null,
    recurrencia: { tipo: "ninguna", dias: [], hora_local: null },
    precision: null,
    expresion: "",
    hora_explicita: false,
    duracion_segundos: null,
    resto: String(texto || "").trim(),
    descripcion: "",
  };
  return Object.assign(base, datos || {});
}

/**
 * Interpreta una expresión temporal en español.
 * @param {string} texto Texto completo del comando.
 * @param {Date|number} ahora Referencia temporal; por defecto el momento actual.
 * @returns {object} { ok, epoch_ms, fecha_local, hora_local, recurrencia, resto, ... }
 */
function parsearExpresionFecha(texto, ahora) {
  var original = String(texto || "");
  var t = normalizar(original);
  var base = ahora instanceof Date ? ahora.getTime() : (typeof ahora === "number" ? ahora : Date.now());
  var fragmentos = [];
  var epoch = null;
  var precision = null;
  var recurrencia = { tipo: "ninguna", dias: [], hora_local: null };
  var expresion = "";
  var horaInfo = horaDesdePalabras(t);
  var hora = horaInfo ? horaInfo.hora : 9;
  var minuto = horaInfo ? horaInfo.minuto : 0;

  var dias = diasMencionados(t);
  var todosLos = /\b(todos los|todas las|todos|todas|cada|every|all)\b/.exec(t);
  var rango = /\b(?:de\s+)?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)s?\s+(?:a|hasta)\s+(lunes|martes|miercoles|jueves|viernes|sabado|domingo)s?\b/.exec(t);

  // 1. Recurrencias semanales / diarias.
  if (rango && dias.length >= 2) {
    var desde = DIAS_SEMANA[rango[1]];
    var hasta = DIAS_SEMANA[rango[2]];
    var diasRango = [];
    for (var d = desde; ; d = (d + 1) % 7) {
      diasRango.push(d);
      if (d === hasta) break;
    }
    epoch = proximaOcurrenciaSemanal(diasRango, hora, minuto, base);
    recurrencia = { tipo: "semanal", dias: diasRango, hora_local: dosDigitos(hora) + ":" + dosDigitos(minuto) };
    precision = "minuto";
    expresion = rango[0];
    fragmentos.push(frag(rango.index, rango.index + rango[0].length, rango[0]));
  } else if (todosLos && dias.length) {
    // "todos los lunes y viernes" debe guardar ambos días, no sólo el primero.
    var diasRec = [dias[0]];
    var finExpresion = dias[0].fin;
    for (var di = 1; di < dias.length; di++) {
      var entre = t.slice(diasRec[diasRec.length - 1].fin, dias[di].inicio);
      if (!/^\s*(?:,|\/|y|e|and)\s*$/.test(entre)) break;
      diasRec.push(dias[di]);
      finExpresion = dias[di].fin;
    }
    var diasRecNumeros = diasRec.map(function (x) { return x.dia; });
    var inicioExpresion = Math.min(todosLos.index, diasRec[0].inicio);
    epoch = proximaOcurrenciaSemanal(diasRecNumeros, hora, minuto, base);
    recurrencia = {
      tipo: "semanal",
      dias: diasRecNumeros,
      hora_local: dosDigitos(hora) + ":" + dosDigitos(minuto)
    };
    precision = "minuto";
    expresion = t.slice(inicioExpresion, finExpresion);
    fragmentos.push(frag(inicioExpresion, finExpresion, expresion));
  } else if (RECURRENCIA_RE.test(t)) {
    var diaria = RECURRENCIA_RE.exec(t);
    var tipoRec = /semana|semanal|week/.test(diaria[0])
      ? "semanal"
      : (/mes|mensual|month/.test(diaria[0]) ? "mensual" : "diaria");
    // "cada mes el dia 24": el día del mes forma parte de la expresión y
    // debe quedar anclado en la recurrencia para no perderse en el título.
    var exprDiaMes = /\b(?:el\s+)?dia\s+(\d{1,2})\b/.exec(t) ||
                     /\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)?\b/.exec(t);
    var diaMes = exprDiaMes
      ? Math.min(31, Math.max(1, parseInt(exprDiaMes[1], 10)))
      : null;
    var inicioExpresion = diaria.index;
    var finExpresion = diaria.index + diaria[0].length;
    if (exprDiaMes && Math.abs(exprDiaMes.index - inicioExpresion) <= 20) {
      inicioExpresion = Math.min(inicioExpresion, exprDiaMes.index);
      finExpresion = Math.max(finExpresion, exprDiaMes.index + exprDiaMes[0].length);
    }
    var ancla = diaMes != null ? diaMes : fechaLocalDesdeEpoch(base).dia;
    var diasSem = dias.length
      ? dias.map(function (x) { return x.dia; })
      : [fechaLocalDesdeEpoch(base).diaSemana];
    if (tipoRec === "mensual") {
      epoch = proximaOcurrenciaMensual(ancla, hora, minuto, base);
    } else if (tipoRec === "semanal") {
      epoch = proximaOcurrenciaSemanal(diasSem, hora, minuto, base);
    } else {
      epoch = proximaOcurrenciaSemanal([0, 1, 2, 3, 4, 5, 6], hora, minuto, base);
    }
    recurrencia = {
      tipo: tipoRec,
      dias: tipoRec === "mensual" ? [ancla] : (tipoRec === "semanal" ? diasSem : [0, 1, 2, 3, 4, 5, 6]),
      dia_mes: tipoRec === "mensual" ? ancla : null,
      hora_local: dosDigitos(hora) + ":" + dosDigitos(minuto)
    };
    precision = "minuto";
    expresion = t.slice(inicioExpresion, finExpresion);
    fragmentos.push(frag(inicioExpresion, finExpresion, expresion));
  } else {
    // 2. Relativos: "en cinco minutos", "dentro de una hora", "hace 5 dias",
    //    "5 days ago". Los prefijos "hace"/"ago" invierten el desplazamiento.
    var UNIDAD_REL = "minutos?|horas?|dias?|semanas?|mes(?:es)?|anos?|anios?|minutes?|hours?|days?|weeks?|months?|years?";
    var relativo = new RegExp("\\b(?:en|dentro\\s+de|in|within|hace)\\s+(\\d+|[a-z]+)\\s+(" + UNIDAD_REL + ")\\b(?:\\s+y\\s+(media|cuarto))?").exec(t);
    var relativoAgo = new RegExp("\\b(\\d+|[a-z]+)\\s+(" + UNIDAD_REL + ")\\s+ago\\b").exec(t);
    var relativoMedia = /\b(?:en|dentro\s+de|in)\s+(media|cuarto|half(?:\s+an?)?|quarter)\s+(hora|dia|hour)\b/.exec(t);
    var matchRel = null;
    var cantidad = null;
    var unidad = null;
    var negativo = false;
    if (relativo) {
      cantidad = numeroDesde(relativo[1]);
      unidad = UNIDADES[relativo[2]];
      if (relativo[3] === "media" && unidad === "hora") cantidad += 0.5;
      if (relativo[3] === "cuarto" && unidad === "hora") cantidad += 0.25;
      negativo = /^hace\b/.test(relativo[0]);
      matchRel = relativo;
    }
    if (relativoAgo && (!matchRel || relativoAgo.index < matchRel.index)) {
      cantidad = numeroDesde(relativoAgo[1]);
      unidad = UNIDADES[relativoAgo[2]];
      negativo = true;
      matchRel = relativoAgo;
    }
    if (!matchRel && relativoMedia) {
      cantidad = /^(media|half)/.test(relativoMedia[1]) ? 0.5 : 0.25;
      unidad = UNIDADES[relativoMedia[2]];
      matchRel = relativoMedia;
    }
    if (matchRel && cantidad != null && unidad) {
      var baseRel = base;
      if (horaInfo && /(?:manana|tarde|noche)/.test(t)) {
        var pRel = fechaLocalDesdeEpoch(base);
        baseRel = aLocal(pRel.anio, pRel.mes, pRel.dia, hora, minuto);
      }
      epoch = sumarUnidad(baseRel, negativo ? -cantidad : cantidad, unidad);
      precision = (unidad === "minuto" || unidad === "hora") ? "minuto" : "dia";
      expresion = matchRel[0];
      fragmentos.push(frag(matchRel.index, matchRel.index + matchRel[0].length, matchRel[0]));
    }

    // 3. Días relativos.
    if (epoch == null) {
      var diaRelativo = null;
      var reDiaRel = /\b(pasado\s+manana|day\s+after\s+tomorrow|anteayer|yesterday|ayer|manana|tomorrow|hoy|today)\b/g;
      var matchDia;
      while ((matchDia = reDiaRel.exec(t))) {
        // "de la mañana" / "por la mañana" es parte de la hora, no un día.
        if (/(?:de|por)\s+la\s+$/.test(t.slice(0, matchDia.index))) continue;
        diaRelativo = matchDia;
        break;
      }
      if (diaRelativo) {
        var pd = fechaLocalDesdeEpoch(base);
        var textoDia = diaRelativo[1];
        var manana = /^(manana|tomorrow)$/.test(textoDia);
        var pasadoManana = /^(pasado manana|day after tomorrow)$/.test(textoDia);
        var ayer = /^(ayer|anteayer|yesterday)$/.test(textoDia);
        var salto = manana ? 1 : (pasadoManana ? 2 : (ayer ? (textoDia === "anteayer" ? -2 : -1) : 0));
        epoch = aLocal(pd.anio, pd.mes, pd.dia + salto, hora, minuto);
        if (epoch <= base && salto === 0 && horaInfo) epoch = aLocal(pd.anio, pd.mes, pd.dia + 1, hora, minuto);
        precision = horaInfo ? "minuto" : "dia";
        expresion = diaRelativo[0];
        fragmentos.push(frag(diaRelativo.index, diaRelativo.index + diaRelativo[0].length, diaRelativo[0]));
      }
    }

    // 4. Fecha explícita: "15 de noviembre", "November 15", "15/11",
    //    "11/15/2027" o "15/11/2027".
    if (epoch == null) {
      var textoMes = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:de|of)\s+([a-z]+)(?:\s+de\s+(\d{4}))?\b/.exec(t);
      var textoMesEn = /\b([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/.exec(t);
      var textoMesEnInverso = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:de\s+|of\s+)?([a-z]+)(?:,?\s+(\d{4}))?\b/.exec(t);
      var iso = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(t);
      var numerica = /\b(\d{1,2})[\/-](\d{1,2})(?:[\/-](\d{2,4}))?\b/.exec(t);
      // "el 21" / "the 21st": día del mes corriente, o del siguiente si
      // ya pasó. Requiere artículo para no confundirlo con "en 20 días".
      var diaSolo = /\b(?:el|the|on)\s+(\d{1,2})(?:st|nd|rd|th)?\b/.exec(t);
      var anio = fechaLocalDesdeEpoch(base).anio;
      var mes = null;
      var dia = null;
      var exprFecha = null;
      var fragmentoFecha = null;
      var saltarMes = false;
      if (textoMes && MESES[textoMes[2]] != null) {
        dia = parseInt(textoMes[1], 10);
        mes = MESES[textoMes[2]];
        if (textoMes[3]) anio = parseInt(textoMes[3], 10);
        exprFecha = textoMes[0];
        fragmentoFecha = textoMes;
      } else if (textoMesEn && MESES[textoMesEn[1]] != null) {
        mes = MESES[textoMesEn[1]];
        dia = parseInt(textoMesEn[2], 10);
        if (textoMesEn[3]) anio = parseInt(textoMesEn[3], 10);
        exprFecha = textoMesEn[0];
        fragmentoFecha = textoMesEn;
      } else if (textoMesEnInverso && MESES[textoMesEnInverso[2]] != null) {
        dia = parseInt(textoMesEnInverso[1], 10);
        mes = MESES[textoMesEnInverso[2]];
        if (textoMesEnInverso[3]) anio = parseInt(textoMesEnInverso[3], 10);
        exprFecha = textoMesEnInverso[0];
        fragmentoFecha = textoMesEnInverso;
      } else if (iso) {
        anio = parseInt(iso[1], 10);
        mes = parseInt(iso[2], 10) - 1;
        dia = parseInt(iso[3], 10);
        exprFecha = iso[0];
        fragmentoFecha = iso;
      } else if (numerica) {
        dia = parseInt(numerica[1], 10);
        mes = parseInt(numerica[2], 10) - 1;
        // En inglés "11/15" es mes/día; en español "15/11" es día/mes.
        if (dia <= 12 && mes + 1 > 12) {
          var aux = dia;
          dia = mes + 1;
          mes = aux - 1;
        }
        if (numerica[3]) {
          anio = parseInt(numerica[3], 10);
          if (anio < 100) anio += 2000;
        }
        exprFecha = numerica[0];
        fragmentoFecha = numerica;
      } else if (diaSolo) {
        dia = parseInt(diaSolo[1], 10);
        mes = fechaLocalDesdeEpoch(base).mes;
        exprFecha = diaSolo[0];
        fragmentoFecha = diaSolo;
        saltarMes = true;
      }
      if (mes != null && mes >= 0 && mes <= 11 && dia >= 1 && dia <= 31) {
        // "31 de febrero" no debe desbordarse a marzo: se reclampa al último
        // día del mes, igual que hace el panel para las recurrencias.
        dia = Math.min(dia, ultimoDiaDelMes(anio, mes));
        var candidato = aLocal(anio, mes, dia, hora, minuto);
        if (candidato <= base) {
          candidato = saltarMes
            ? aLocal(anio, mes + 1, dia, hora, minuto)
            : aLocal(anio + 1, mes, dia, hora, minuto);
        }
        epoch = candidato;
        precision = horaInfo ? "minuto" : "dia";
        expresion = exprFecha;
        fragmentos.push(frag(fragmentoFecha.index,
          fragmentoFecha.index + exprFecha.length, exprFecha));
      }
    }

    // 5. Día de la semana suelto. "pasado"/"last" busca la ocurrencia
    // anterior; "proximo"/"next", la siguiente. El modificador se incluye
    // en la expresión para que no quede como título al dar de alta.
    if (epoch == null && dias.length) {
      var diaSuelto = dias[0];
      var contextoDia = t.slice(0, diaSuelto.inicio) + " " + t.slice(diaSuelto.fin);
      var diaPasado = /\b(pasado|pasada|anterior|ultimo|last|previous)\b/.test(contextoDia);
      if (diaPasado) {
        var pd = fechaLocalDesdeEpoch(base);
        var atras = (pd.diaSemana - diaSuelto.dia + 7) % 7;
        if (atras === 0) atras = 7;
        epoch = aLocal(pd.anio, pd.mes, pd.dia - atras, hora, minuto);
      } else {
        // "próximo lunes" / "next Friday" es la próxima ocurrencia del día
        // (como muy tarde, dentro de 7 días), no la de la semana siguiente.
        // Sumar 7 días aquí hacía que cayera dos semanas después.
        epoch = proximaOcurrenciaSemanal([diaSuelto.dia], hora, minuto, base);
      }
      precision = horaInfo ? "minuto" : "dia";
      var inicioDia = diaSuelto.inicio;
      var prefijoDia = /(?:el|la|este|esta|proximo|proxima|siguiente|next|the|pasado|pasada|anterior|ultimo|last|previous)\s+$/.exec(t.slice(0, inicioDia));
      if (prefijoDia) inicioDia -= prefijoDia[0].length;
      var finDia = diaSuelto.fin;
      var sufijoDia = /^\s+(pasado|pasada|anterior|ultimo|last|previous)\b/.exec(t.slice(finDia));
      if (sufijoDia) finDia += sufijoDia[0].length;
      expresion = t.slice(inicioDia, finDia);
      fragmentos.push(frag(inicioDia, finDia, expresion));
    }

    // 6. Sólo hora: hoy si aún no pasó, si no, mañana.
    if (epoch == null && horaInfo) {
      var ph = fechaLocalDesdeEpoch(base);
      epoch = aLocal(ph.anio, ph.mes, ph.dia, hora, minuto);
      if (epoch <= base) epoch = aLocal(ph.anio, ph.mes, ph.dia + 1, hora, minuto);
      precision = "minuto";
      expresion = horaInfo.texto;
      fragmentos.push(frag(horaInfo.inicio, horaInfo.fin, horaInfo.texto));
    }
  }

  if (horaInfo) fragmentos.push(frag(horaInfo.inicio, horaInfo.fin, horaInfo.texto));
  if (epoch == null) {
    // Duración suelta ("un temporizador de veinte minutos"): no es un
    // instante, pero el motor de temporizadores lo podrá aprovechar.
    var duracion = /\b(?:de|durante|por)\s+(\d+|[a-z]+)\s+(segundos?|minutos?|horas?)\b/.exec(t);
    if (duracion) {
      var cantDur = numeroDesde(duracion[1]);
      var multDur = UNIDADES[duracion[2]] === "hora" ? 3600 : (duracion[2].indexOf("minuto") === 0 ? 60 : 1);
      if (cantDur != null) {
        fragmentos.push(frag(duracion.index, duracion.index + duracion[0].length, duracion[0]));
        return resultado(original, {
          resto: limpiarTexto(original, fragmentos),
          expresion: duracion[0],
          duracion_segundos: Math.round(cantDur * multDur),
        });
      }
    }
    return resultado(original, { resto: limpiarTexto(original, fragmentos), expresion: "" });
  }

  var resto = limpiarTexto(original, fragmentos);
  return resultado(original, {
    ok: true,
    epoch_ms: epoch,
    fecha_local: textoFechaLocal(epoch),
    hora_local: textoHoraLocal(epoch),
    recurrencia: recurrencia,
    precision: precision,
    expresion: expresion,
    hora_explicita: !!horaInfo,
    resto: resto,
    descripcion: describirInstante(epoch, base),
  });
}

function formatearConZona(epochMs, locale, opciones) {
  var opcionesZona = Object.assign({}, opciones);
  if (zonaActiva) opcionesZona.timeZone = zonaActiva;
  return new Intl.DateTimeFormat(locale || "es-ES", opcionesZona).format(new Date(epochMs));
}

var TEXTOS_INSTANTE = {
  es: { hoy: "hoy", manana: "mañana", ayer: "ayer", aLas: " a las", locale: "es-ES" },
  en: { hoy: "today", manana: "tomorrow", ayer: "yesterday", aLas: " at", locale: "en-US" },
};

// Textos de la cuenta atrás. Se redactan para poder encajar detrás de
// «comienza», «vence» o «está previsto para»: por eso usan «dentro de
// X» y no un suelto «en X».
var TEXTOS_CUENTA_ATRAS = {
  es: {
    ahora: "ahora",
    unMinuto: "dentro de un minuto",
    variosMinutos: "dentro de {n} minutos",
    unaHora: "dentro de una hora",
    variasHoras: "dentro de {n} horas",
  },
  en: {
    ahora: "now",
    unMinuto: "in a minute",
    variosMinutos: "in {n} minutes",
    unaHora: "in an hour",
    variasHoras: "in {n} hours",
  },
};

function describirInstante(epochMs, ahoraMs, idioma) {
  var textos = TEXTOS_INSTANTE[idioma === "en" ? "en" : "es"];
  var referenciaMs = ahoraMs == null ? Date.now() : Number(ahoraMs);
  var pObj = fechaLocalDesdeEpoch(epochMs);
  var pRef = fechaLocalDesdeEpoch(referenciaMs);
  var dias = Math.round(
    (aLocal(pObj.anio, pObj.mes, pObj.dia, 12, 0) -
      aLocal(pRef.anio, pRef.mes, pRef.dia, 12, 0)) / 86400000
  );
  var prefijo;
  if (dias === 0) prefijo = textos.hoy;
  else if (dias === 1) prefijo = textos.manana;
  else if (dias === -1) prefijo = textos.ayer;
  else prefijo = formatearConZona(epochMs, textos.locale, { weekday: "long", day: "numeric", month: "long" });
  return prefijo + textos.aLas + " " + dosDigitos(pObj.hora) + ":" + dosDigitos(pObj.minuto);
}

/**
 * Cuenta atrás legible para un aviso: «dentro de 15 minutos»,
 * «dentro de 2 horas» o «mañana a las 10:00». Pensada para encajar
 * detrás de «comienza», «vence» o «está previsto para».
 */
function describirCuentaAtras(epochMs, ahoraMs, idioma) {
  var textos = TEXTOS_CUENTA_ATRAS[idioma === "en" ? "en" : "es"];
  if (epochMs == null || !Number.isFinite(Number(epochMs))) return "";
  var referenciaMs = ahoraMs == null ? Date.now() : Number(ahoraMs);
  var minutos = Math.round((Number(epochMs) - referenciaMs) / 60000);
  if (minutos <= 0) return textos.ahora;
  if (minutos < 60) {
    return minutos === 1 ? textos.unMinuto : textos.variosMinutos.replace("{n}", minutos);
  }
  var horas = Math.round(minutos / 60);
  if (horas < 24) {
    return horas === 1 ? textos.unaHora : textos.variasHoras.replace("{n}", horas);
  }
  return describirInstante(epochMs, referenciaMs, idioma);
}

/** Devuelve la siguiente ocurrencia de una recurrencia después de `desdeEpochMs`. */
function siguienteOcurrencia(recurrencia, desdeEpochMs) {
  if (!recurrencia || recurrencia.tipo === "ninguna") return null;
  var partes = recurrencia.hora_local ? recurrencia.hora_local.split(":") : ["9", "0"];
  var hora = parseInt(partes[0], 10);
  var minuto = parseInt(partes[1], 10);
  if (recurrencia.tipo === "mensual") {
    var ancla = recurrencia.dia_mes;
    if (ancla == null && recurrencia.dias) {
      for (var i = 0; i < recurrencia.dias.length; i++) {
        if (Number(recurrencia.dias[i]) > 6) { ancla = Number(recurrencia.dias[i]); break; }
      }
    }
    if (ancla == null) ancla = fechaLocalDesdeEpoch(desdeEpochMs).dia;
    return proximaOcurrenciaMensual(ancla, hora, minuto, desdeEpochMs);
  }
  var dias = recurrencia.dias && recurrencia.dias.length
    ? recurrencia.dias.filter(function (x) { return Number(x) >= 0 && Number(x) <= 6; })
    : [];
  if (!dias.length) dias = [0, 1, 2, 3, 4, 5, 6];
  return proximaOcurrenciaSemanal(dias, hora, minuto, desdeEpochMs);
}

function formatearInstante(epochMs, locale) {
  if (epochMs == null) return "";
  return formatearConZona(epochMs, locale || "es-ES", {
    weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  });
}

/** Fecha larga localizada, respetando la zona configurada. */
function formatearFecha(epochMs, locale) {
  if (epochMs == null) return "";
  return formatearConZona(epochMs, locale || "es-ES", {
    day: "numeric", month: "long", year: "numeric",
  });
}

module.exports = {
  configurarZona: configurarZona,
  aplicarZonaConfigurada: aplicarZonaConfigurada,
  zonaConfigurada: zonaConfigurada,
  fechaLocalDesdeEpoch: fechaLocalDesdeEpoch,
  parsearExpresionFecha: parsearExpresionFecha,
  siguienteOcurrencia: siguienteOcurrencia,
  describirInstante: describirInstante,
  describirCuentaAtras: describirCuentaAtras,
  formatearInstante: formatearInstante,
  formatearFecha: formatearFecha,
  textoFechaLocal: textoFechaLocal,
  textoHoraLocal: textoHoraLocal,
  aLocal: aLocal,
  normalizar: normalizar,
  _numeroDesde: numeroDesde,
};

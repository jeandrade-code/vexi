// ==================================================================
// GEOGRAFÍA: zona horaria y ubicación del equipo
// ------------------------------------------------------------------
// La zona del sistema se obtiene con Intl (en Windows lo resuelve el
// propio sistema operativo, sin spawn ni permisos extra). La ubicación
// sólo se persiste cuando el usuario la introduce o autoriza.
// Sin dependencias nuevas y sin llamadas a Google por defecto.
// ==================================================================
"use strict";

var CLAVES = {
  ZONA_HORARIA: "ZONA_HORARIA",
  UBICACION_LATITUD: "UBICACION_LATITUD",
  UBICACION_LONGITUD: "UBICACION_LONGITUD",
  UBICACION_NOMBRE: "UBICACION_NOMBRE",
};

var DIAS_EN = {
  Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3,
  Thursday: 4, Friday: 5, Saturday: 6,
};

var _formatters = new Map();

function dosDigitos(n) {
  return String(n).padStart(2, "0");
}

function zonaSistema() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function zonaValida(zona) {
  var texto = String(zona || "").trim();
  if (!texto || texto === "auto") return true;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: texto });
    return true;
  } catch {
    return false;
  }
}

function zonaResuelta(zona) {
  var texto = String(zona || "").trim();
  if (!texto || texto === "auto") return zonaSistema();
  return zonaValida(texto) ? texto : zonaSistema();
}

function formateador(zona) {
  var resuelta = zonaResuelta(zona);
  if (!_formatters.has(resuelta)) {
    _formatters.set(resuelta, new Intl.DateTimeFormat("en-US", {
      timeZone: resuelta,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      weekday: "long",
    }));
  }
  return _formatters.get(resuelta);
}

/** Descompone un instante en componentes de reloj de la zona indicada. */
function partesEnZona(epochMs, zona) {
  var ms = Number(epochMs);
  if (!Number.isFinite(ms)) return null;
  var partes = {};
  formateador(zona).formatToParts(new Date(ms)).forEach(function (p) {
    if (p.type !== "literal") partes[p.type] = p.value;
  });
  var hora = ((parseInt(partes.hour, 10) || 0) % 24 + 24) % 24;
  var anio = parseInt(partes.year, 10);
  var mes = parseInt(partes.month, 10);
  var dia = parseInt(partes.day, 10);
  return {
    anio: anio,
    mes: mes - 1,
    dia: dia,
    hora: hora,
    minuto: parseInt(partes.minute, 10) || 0,
    segundo: parseInt(partes.second, 10) || 0,
    diaSemana: DIAS_EN[partes.weekday] == null ? 0 : DIAS_EN[partes.weekday],
    fecha: anio + "-" + dosDigitos(mes) + "-" + dosDigitos(dia),
    horaTexto: dosDigitos(hora) + ":" + dosDigitos(parseInt(partes.minute, 10) || 0),
  };
}

/** Vista de hora exacta para el panel y para las respuestas de voz. */
function horaEnZona(zona, ahoraMs) {
  var ms = ahoraMs == null ? Date.now() : Number(ahoraMs);
  var resuelta = zonaResuelta(zona);
  var p = partesEnZona(ms, resuelta);
  return {
    ok: true,
    zona: resuelta,
    zona_configurada: String(zona || "auto").trim() || "auto",
    zona_sistema: zonaSistema(),
    epoch_ms: ms,
    anio: p.anio,
    mes: p.mes,
    dia: p.dia,
    hora: p.hora,
    minuto: p.minuto,
    segundo: p.segundo,
    dia_semana: p.diaSemana,
    fecha_local: p.fecha,
    hora_local: p.horaTexto,
    texto: p.fecha + " " + p.horaTexto + ":" + dosDigitos(p.segundo),
  };
}

function valorFila(db, clave, defecto) {
  try {
    var fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
    return fila ? String(fila.valor) : defecto;
  } catch {
    return defecto;
  }
}

function leerConfig(db) {
  var zona = valorFila(db, CLAVES.ZONA_HORARIA, "auto") || "auto";
  var latitud = valorFila(db, CLAVES.UBICACION_LATITUD, "");
  var longitud = valorFila(db, CLAVES.UBICACION_LONGITUD, "");
  return {
    zona: zona,
    zona_resuelta: zonaResuelta(zona),
    zona_sistema: zonaSistema(),
    latitud: latitud,
    longitud: longitud,
    nombre: valorFila(db, CLAVES.UBICACION_NOMBRE, ""),
    tiene_ubicacion: latitud !== "" && longitud !== "",
  };
}

function validarCoordenada(valor, limite) {
  var texto = String(valor ?? "").trim();
  if (!texto) return { ok: true, valor: "" };
  var numero = Number(texto);
  if (!Number.isFinite(numero) || numero < -limite || numero > limite) return { ok: false };
  return { ok: true, valor: String(numero) };
}

/**
 * Guarda sólo los campos presentes. Las filas se insertan si la BD real
 * todavía no tiene las claves (migración aditiva, sin borrar nada).
 */
function guardarConfig(db, cambios) {
  var entrada = cambios || {};
  var actual = leerConfig(db);
  var resultado = { ...actual };
  var cambiosAplicar = [];

  if (Object.prototype.hasOwnProperty.call(entrada, "zona")) {
    var zona = String(entrada.zona || "auto").trim() || "auto";
    if (!zonaValida(zona)) return { ok: false, error: "backend.err.zona_no_valida" };
    resultado.zona = zona;
    cambiosAplicar.push([CLAVES.ZONA_HORARIA, zona]);
  }

  if (Object.prototype.hasOwnProperty.call(entrada, "latitud")) {
    var lat = validarCoordenada(entrada.latitud, 90);
    if (!lat.ok) return { ok: false, error: "backend.err.latitud_rango" };
    resultado.latitud = lat.valor;
    cambiosAplicar.push([CLAVES.UBICACION_LATITUD, lat.valor]);
  }

  if (Object.prototype.hasOwnProperty.call(entrada, "longitud")) {
    var lng = validarCoordenada(entrada.longitud, 180);
    if (!lng.ok) return { ok: false, error: "backend.err.longitud_rango" };
    resultado.longitud = lng.valor;
    cambiosAplicar.push([CLAVES.UBICACION_LONGITUD, lng.valor]);
  }

  if (Object.prototype.hasOwnProperty.call(entrada, "nombre")) {
    var nombre = String(entrada.nombre || "").trim().slice(0, 120);
    resultado.nombre = nombre;
    cambiosAplicar.push([CLAVES.UBICACION_NOMBRE, nombre]);
  }

  if (!cambiosAplicar.length) return { ok: true, config: resultado };

  var upsert = db.prepare(`
    INSERT INTO configuracion (clave, valor, tipo, categoria, descripcion)
    VALUES (?, ?, 'string', 'organizacion', ?)
    ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor
  `);
  db.exec("BEGIN");
  try {
    cambiosAplicar.forEach(function (fila) {
      upsert.run(fila[0], fila[1], "Geografía configurada desde Preferencias");
    });
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* ya rollback */ }
    return { ok: false, error: "backend.err.geo_guardar", detalle: error.message };
  }

  resultado.zona_resuelta = zonaResuelta(resultado.zona);
  resultado.tiene_ubicacion = resultado.latitud !== "" && resultado.longitud !== "";
  return { ok: true, config: resultado };
}

/** URL de Maps con coordenadas; nunca abre processes con shell:true. */
function urlMapas(config, consulta) {
  var q = String(consulta || "").trim();
  var base = "https://www.google.com/maps/search/" + encodeURIComponent(q || "lugares cercanos");
  if (config && config.latitud !== "" && config.longitud !== "") {
    return base + "/@" + config.latitud + "," + config.longitud + ",15z";
  }
  return base;
}

module.exports = {
  CLAVES: CLAVES,
  zonaSistema: zonaSistema,
  zonaValida: zonaValida,
  zonaResuelta: zonaResuelta,
  partesEnZona: partesEnZona,
  horaEnZona: horaEnZona,
  leerConfig: leerConfig,
  guardarConfig: guardarConfig,
  urlMapas: urlMapas,
};

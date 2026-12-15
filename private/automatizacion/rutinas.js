// ============================================================
// AUTOMATIZACIONES — RUTINAS
// ------------------------------------------------------------
// Motor compartido por panel, voz y scheduler. Las rutinas viven en
// la misma BD que el resto de módulos; la cola `rutina_ejecuciones`
// tiene UNIQUE(rutina, disparador, ocurrencia) para que una misma
// ocurrencia nunca se ejecute dos veces, aunque Vexi se reinicie.
// ============================================================
"use strict";

const path = require("node:path");
const i18nAcciones = require(path.join(__dirname, "..", "..", "database", "i18n-acciones"));

const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const DIAS_EN = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function leerConfig(db, clave, defecto) {
  try {
    const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(clave);
    return fila?.valor == null || fila.valor === "" ? defecto : fila.valor;
  } catch {
    return defecto;
  }
}

function configBool(db, clave, defecto) {
  const valor = String(leerConfig(db, clave, defecto ? "1" : "0")).trim().toLowerCase();
  return !["0", "false", "no", "off"].includes(valor);
}

function configEntero(db, clave, defecto) {
  const numero = Number(leerConfig(db, clave, String(defecto)));
  return Number.isFinite(numero) && numero > 0 ? Math.floor(numero) : defecto;
}

function normalizarHora(valor) {
  const coincidencia = /^(\d{1,2}):(\d{2})$/.exec(String(valor || "").trim());
  if (!coincidencia) return null;
  const hora = Number(coincidencia[1]);
  const minuto = Number(coincidencia[2]);
  if (hora > 23 || minuto > 59) return null;
  return `${String(hora).padStart(2, "0")}:${String(minuto).padStart(2, "0")}`;
}

function validarDisparador(tipo, valor) {
  const texto = String(valor ?? "").trim();
  if (tipo === "hora" || tipo === "diario") {
    const hora = normalizarHora(texto);
    return hora ? { tipo, valor: hora } : null;
  }
  if (tipo === "semanal") {
    const partes = /^([0-6]|lunes|martes|miércoles|miercoles|jueves|viernes|sábado|sabado|domingo):(.+)$/i.exec(texto);
    if (!partes) return null;
    let dia;
    if (/^\d$/.test(partes[1])) dia = Number(partes[1]);
    else {
      const nombre = partes[1].toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const nombres = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado",
        "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
      dia = nombres.indexOf(nombre) % 7;
    }
    const hora = normalizarHora(partes[2]);
    if (dia < 0 || !hora) return null;
    return { tipo, valor: `${dia}:${hora}` };
  }
  if (tipo === "intervalo") {
    const minutos = Number(texto);
    if (!Number.isInteger(minutos) || minutos < 1 || minutos > 10080) return null;
    return { tipo, valor: String(minutos) };
  }
  if (tipo === "fecha_unica") {
    const coincidencia = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}:\d{2}))?$/.exec(texto);
    if (!coincidencia) return null;
    const anio = Number(coincidencia[1]);
    const mes = Number(coincidencia[2]);
    const dia = Number(coincidencia[3]);
    const hora = normalizarHora(coincidencia[4] || "00:00");
    if (!hora || mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
    const comprobacion = new Date(anio, mes - 1, dia);
    if (comprobacion.getFullYear() !== anio || comprobacion.getMonth() !== mes - 1 ||
        comprobacion.getDate() !== dia) return null;
    const fecha = `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
    return { tipo: "evento", valor: `fecha:${fecha}:${hora}` };
  }
  if (tipo === "mensual") {
    const coincidencia = /^(\d{1,2})(?::(.+))?$/.exec(texto);
    if (!coincidencia) return null;
    const dia = Number(coincidencia[1]);
    const hora = normalizarHora(coincidencia[2] || "09:00");
    if (!hora || dia < 1 || dia > 31) return null;
    return { tipo: "evento", valor: `mensual:${dia}:${hora}` };
  }
  if (tipo === "evento") {
    if (/^fecha:\d{4}-\d{2}-\d{2}:\d{2}:\d{2}$/.test(texto) ||
        /^mensual:\d{1,2}:\d{2}:\d{2}$/.test(texto)) {
      return { tipo, valor: texto };
    }
    return texto ? { tipo, valor: texto.slice(0, 100) } : null;
  }
  return null;
}

function parsearParametros(valor) {
  if (!valor) return {};
  try {
    const obj = JSON.parse(valor);
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch {
    return {};
  }
}

function serializarParametros(valor) {
  if (valor == null) return undefined;
  if (typeof valor === "string") {
    try {
      const obj = JSON.parse(valor);
      return obj && typeof obj === "object" && !Array.isArray(obj)
        ? JSON.stringify(obj) : "{}";
    } catch {
      return "{}";
    }
  }
  return valor && typeof valor === "object" && !Array.isArray(valor)
    ? JSON.stringify(valor) : "{}";
}

// ------------------------------------------------------------
// Constructor de rutinas (capa aditiva).
// Las tablas nuevas pueden no existir todavía en una BD real no
// migrada: todo acceso está protegido y degrada al contrato legacy.
// ------------------------------------------------------------
const TABLAS_NUEVAS = new WeakMap();

function tieneTablasNuevas(db) {
  if (TABLAS_NUEVAS.get(db) === true) return true;
  let existe = false;
  try {
    existe = Boolean(db.prepare(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rutina_acciones'"
    ).get());
  } catch {
    existe = false;
  }
  if (existe) TABLAS_NUEVAS.set(db, true);
  return existe;
}

function parsearLista(valor) {
  if (Array.isArray(valor)) return valor.map(String);
  if (valor == null || valor === "") return [];
  try {
    const obj = JSON.parse(valor);
    if (Array.isArray(obj)) return obj.map(String);
    if (obj && typeof obj === "object") {
      return Object.values(obj).flatMap((v) => Array.isArray(v) ? v.map(String) : [String(v)]);
    }
  } catch { /* texto plano */ }
  return [String(valor)];
}

function parsearI18n(valor) {
  if (valor && typeof valor === "object" && !Array.isArray(valor)) return valor;
  try {
    const obj = JSON.parse(valor || "{}");
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch {
    return {};
  }
}

function pluginDeComando(comando) {
  const coincidencia = /^plugin:([^:]+):/.exec(String(comando || ""));
  return coincidencia ? coincidencia[1] : null;
}

function disponibilidadAccion(db, nombre, pluginIdSugerido = null, comandoSugerido = null) {
  let fila = null;
  try {
    fila = db.prepare(
      "SELECT nombre_accion, activa, comando FROM acciones WHERE nombre_accion = ?"
    ).get(nombre);
  } catch { /* BD sin catálogo */ }
  const comando = fila?.comando ?? comandoSugerido ?? null;
  const plugin_id = pluginIdSugerido ?? pluginDeComando(comando);
  if (!fila) return { disponible: false, motivo: "accion_inexistente", plugin_id, comando };
  if (!fila.activa) return { disponible: false, motivo: "accion_inactiva", plugin_id, comando };
  if (plugin_id) {
    let plugin = null;
    try {
      plugin = db.prepare("SELECT activo FROM plugins WHERE id = ?").get(plugin_id);
    } catch { /* sin tabla de plugins */ }
    if (!plugin || !plugin.activo) {
      return { disponible: false, motivo: "plugin_inactivo", plugin_id, comando };
    }
  }
  return { disponible: true, motivo: null, plugin_id, comando };
}

function asegurarAccionesHeredadas(db, fila) {
  if (!tieneTablasNuevas(db) || !fila?.accion) return;
  try {
    const existe = db.prepare(
      "SELECT 1 FROM rutina_acciones WHERE rutina_id = ? LIMIT 1"
    ).get(fila.id);
    if (existe) return;
    const disp = disponibilidadAccion(db, fila.accion);
    db.prepare(`
      INSERT OR IGNORE INTO rutina_acciones
        (rutina_id, accion, parametros, orden, activa, plugin_id, comando_snapshot)
      VALUES (?, ?, ?, 0, 1, ?, ?)
    `).run(fila.id, fila.accion, fila.parametros || "{}", disp.plugin_id, disp.comando);
  } catch { /* BD real aún no migrada */ }
}

function mapearAcciones(db, rutinaId) {
  if (!tieneTablasNuevas(db)) return [];
  try {
    const filas = db.prepare(
      "SELECT * FROM rutina_acciones WHERE rutina_id = ? ORDER BY orden, id"
    ).all(rutinaId);
    return filas.map((f) => {
      const disp = disponibilidadAccion(db, f.accion, f.plugin_id, f.comando_snapshot);
      return {
        id: f.id,
        accion: f.accion,
        parametros: parsearParametros(f.parametros),
        orden: f.orden,
        activa: Boolean(f.activa),
        plugin_id: disp.plugin_id,
        comando: disp.comando,
        disponible: disp.disponible,
        motivo: disp.motivo,
      };
    });
  } catch {
    return [];
  }
}

function accionConocida(db, nombre, rutinaId = null) {
  if (db.prepare("SELECT 1 FROM acciones WHERE nombre_accion = ?").get(nombre)) return true;
  // Una acción de un plugin desinstalado desaparece del catálogo, pero la
  // rutina debe poder seguir editándose sin que se borre en silencio.
  if (rutinaId && tieneTablasNuevas(db)) {
    try {
      return Boolean(db.prepare(
        "SELECT 1 FROM rutina_acciones WHERE rutina_id = ? AND accion = ?"
      ).get(rutinaId, nombre));
    } catch { /* degradamos al catálogo */ }
  }
  return false;
}

function normalizarAccionesEntrada(db, entrada, rutinaId = null) {
  if (entrada === undefined) return {};
  if (!Array.isArray(entrada)) return { error: "Las acciones deben ser una lista" };
  if (!entrada.length) return { error: "La rutina necesita al menos una acción" };
  if (entrada.length > 20) return { error: "Una rutina puede tener hasta 20 acciones" };
  const vistas = new Set();
  const acciones = [];
  for (let indice = 0; indice < entrada.length; indice++) {
    const item = entrada[indice] || {};
    const accion = String(item.accion || "").trim();
    if (!accion) return { error: "Falta el nombre de la acción" };
    const clave = accion.toLowerCase();
    if (vistas.has(clave)) return { error: `La acción "${accion}" está repetida` };
    vistas.add(clave);
    if (!accionConocida(db, accion, rutinaId)) {
      return { error: `La acción "${accion}" no existe` };
    }
    const disp = disponibilidadAccion(db, accion, item.plugin_id ?? null, item.comando ?? null);
    acciones.push({
      accion,
      parametros: serializarParametros(item.parametros) ?? "{}",
      orden: indice,
      activa: item.activa === false ? 0 : 1,
      plugin_id: disp.plugin_id,
      comando: disp.comando,
      disponible: disp.disponible,
    });
  }
  return { acciones };
}

function persistirAcciones(db, rutinaId, acciones) {
  if (!tieneTablasNuevas(db)) return;
  const insertar = db.prepare(`
    INSERT INTO rutina_acciones
      (rutina_id, accion, parametros, orden, activa, plugin_id, comando_snapshot)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  for (const accion of acciones) {
    insertar.run(
      rutinaId, accion.accion, accion.parametros || "{}", accion.orden, accion.activa ?? 1,
      accion.plugin_id ?? null, accion.comando ?? null
    );
  }
}

function registrarDetalleAccion(db, ejecucionId, rutinaAccionId, resultado) {
  if (!tieneTablasNuevas(db)) return;
  try {
    db.prepare(`
      INSERT OR IGNORE INTO rutina_ejecucion_acciones
        (ejecucion_id, rutina_accion_id, accion, orden, estado, resultado, error, ejecutado_en)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      ejecucionId,
      resultado.id ?? null,
      resultado.accion,
      resultado.orden || 0,
      resultado.omitida ? "omitida" : resultado.ok ? "ejecutada" : "fallida",
      resultado.ok ? resultado.texto || null : null,
      resultado.ok ? null : resultado.texto || null,
      Date.now()
    );
  } catch { /* el detalle nunca rompe la ejecución */ }
}

function mapearDisparador(fila) {
  if (!fila) return fila;
  return {
    ...fila,
    activo: Boolean(fila.activo),
    ultimo_disparo_en: fila.ultimo_disparo_en || null,
  };
}

function mapearRutina(db, fila) {
  if (!fila) return fila;
  asegurarAccionesHeredadas(db, fila);
  const disparadores = db.prepare(
    "SELECT * FROM rutina_disparadores WHERE rutina_id = ? ORDER BY id"
  ).all(fila.id).map(mapearDisparador);
  return {
    ...fila,
    activa: Boolean(fila.activa),
    parametros: parsearParametros(fila.parametros),
    disparadores,
    acciones: mapearAcciones(db, fila.id),
  };
}

function obtenerRutina(db, id) {
  const fila = db.prepare("SELECT * FROM rutinas WHERE id = ?").get(id);
  return mapearRutina(db, fila);
}

function listarRutinas(db) {
  return db.prepare("SELECT * FROM rutinas ORDER BY activa DESC, id DESC").all()
    .map((fila) => mapearRutina(db, fila));
}

function validarDatos(db, datos, parcial, rutinaId = null) {
  const nombre = datos?.nombre == null ? undefined : String(datos.nombre).trim();
  const normalizadas = normalizarAccionesEntrada(db, datos?.acciones, rutinaId);
  if (normalizadas.error) return { error: normalizadas.error };
  const acciones = normalizadas.acciones;
  const primera = acciones?.find((a) => a.activa && a.disponible !== false)
    || acciones?.find((a) => a.activa) || acciones?.[0];
  const accion = primera?.accion || (datos?.accion == null ? undefined : String(datos.accion).trim());
  if (!parcial || datos?.nombre !== undefined) {
    if (!nombre) return { error: "El nombre de la rutina es obligatorio" };
  }
  if (!parcial || datos?.accion !== undefined || acciones) {
    if (!accion) return { error: "La rutina necesita una acción" };
  }
  if (accion && !accionConocida(db, accion, rutinaId)) {
    return { error: `La acción "${accion}" no existe` };
  }
  let disparadores;
  if (datos?.disparadores !== undefined) {
    if (!Array.isArray(datos.disparadores)) return { error: "Los disparadores deben ser una lista" };
    if (datos.disparadores.length > 10) return { error: "Una rutina puede tener hasta 10 disparadores" };
    disparadores = [];
    for (const entrada of datos.disparadores) {
      const validado = validarDisparador(String(entrada?.tipo || ""), entrada?.valor);
      if (!validado) {
        return { error: `Disparador inválido: ${entrada?.tipo || "?"}:${entrada?.valor || "?"}` };
      }
      disparadores.push({ ...validado, activo: entrada?.activo !== false });
    }
  }
  return {
    datos: {
      nombre,
      descripcion: datos?.descripcion == null ? undefined : String(datos.descripcion).trim() || null,
      accion,
      parametros: primera ? primera.parametros : serializarParametros(datos?.parametros),
      activa: datos?.activa === undefined ? undefined : (datos.activa ? 1 : 0),
      origen: datos?.origen || undefined,
      disparadores,
      acciones,
    },
  };
}

function crearRutina(db, datos) {
  const validado = validarDatos(db, datos, false);
  if (validado.error) return { ok: false, error: validado.error };
  const d = validado.datos;
  const origen = ["panel", "voz", "texto", "sistema"].includes(d.origen) ? d.origen : "panel";
  let id;
  try {
    db.exec("BEGIN");
    const info = db.prepare(`
      INSERT INTO rutinas (nombre, descripcion, accion, parametros, activa, origen)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(d.nombre, d.descripcion ?? null, d.accion, d.parametros ?? "{}", d.activa ?? 1, origen);
    id = Number(info.lastInsertRowid);
    const insertar = db.prepare(`
      INSERT INTO rutina_disparadores (rutina_id, tipo, valor, activo) VALUES (?, ?, ?, ?)
    `);
    for (const disp of d.disparadores || []) {
      insertar.run(id, disp.tipo, disp.valor, disp.activo ? 1 : 0);
    }
    const acciones = d.acciones?.length ? d.acciones : [{
      accion: d.accion,
      parametros: d.parametros ?? "{}",
      orden: 0,
      activa: 1,
      plugin_id: null,
      comando: null,
    }];
    persistirAcciones(db, id, acciones);
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* ya revertido */ }
    if (String(error.message).includes("UNIQUE")) {
      return { ok: false, error: `Ya existe una rutina llamada "${d.nombre}"` };
    }
    return { ok: false, error: error.message };
  }
  return { ok: true, rutina: obtenerRutina(db, id) };
}

function actualizarRutina(db, id, datos) {
  const actual = db.prepare("SELECT id FROM rutinas WHERE id = ?").get(id);
  if (!actual) return { ok: false, error: "No existe esa rutina" };
  const validado = validarDatos(db, datos, true, id);
  if (validado.error) return { ok: false, error: validado.error };
  const d = validado.datos;
  // Reordenar disparadores no debe borrar su historial ni dejar la cola
  // huérfana: se conservan los ultimos_disparo_en y las ejecuciones
  // pendientes, reasociándolas por (tipo, valor).
  let disparosPrevios = [];
  let pendientesPrevios = [];
  if (d.disparadores && tieneTablasNuevas(db)) {
    try {
      disparosPrevios = db.prepare(
        "SELECT tipo, valor, ultimo_disparo_en FROM rutina_disparadores WHERE rutina_id = ?"
      ).all(id);
      pendientesPrevios = db.prepare(`
        SELECT e.*, d.tipo AS disp_tipo, d.valor AS disp_valor
        FROM rutina_ejecuciones e
        JOIN rutina_disparadores d ON d.id = e.disparador_id
        WHERE e.rutina_id = ? AND e.estado IN ('pendiente', 'en_curso')
      `).all(id);
    } catch {
      disparosPrevios = [];
      pendientesPrevios = [];
    }
  }
  try {
    db.exec("BEGIN");
    const columnas = [];
    const valores = [];
    for (const [clave, valor] of Object.entries({
      nombre: d.nombre,
      descripcion: d.descripcion,
      accion: d.accion,
      parametros: d.parametros,
      activa: d.activa,
    })) {
      if (valor !== undefined) { columnas.push(`${clave} = ?`); valores.push(valor); }
    }
    if (columnas.length) {
      columnas.push("actualizado_en = ?");
      valores.push(Date.now(), id);
      db.prepare(`UPDATE rutinas SET ${columnas.join(", ")} WHERE id = ?`).run(...valores);
    }
    if (d.acciones && tieneTablasNuevas(db)) {
      db.prepare("DELETE FROM rutina_acciones WHERE rutina_id = ?").run(id);
      persistirAcciones(db, id, d.acciones);
    } else if ((d.accion !== undefined || d.parametros !== undefined) && tieneTablasNuevas(db)) {
      const primera = db.prepare(
        "SELECT id FROM rutina_acciones WHERE rutina_id = ? ORDER BY orden, id LIMIT 1"
      ).get(id);
      if (primera && d.accion !== undefined) {
        db.prepare(`
          UPDATE rutina_acciones SET accion = ?, parametros = ?, actualizado_en = ?
          WHERE id = ?
        `).run(d.accion, d.parametros ?? "{}", Date.now(), primera.id);
      } else if (!primera && d.accion) {
        persistirAcciones(db, id, [{
          accion: d.accion, parametros: d.parametros ?? "{}", orden: 0, activa: 1,
        }]);
      }
    }

    if (d.disparadores) {
      db.prepare("DELETE FROM rutina_disparadores WHERE rutina_id = ?").run(id);
      const insertar = db.prepare(`
        INSERT INTO rutina_disparadores (rutina_id, tipo, valor, activo) VALUES (?, ?, ?, ?)
      `);
      const idPorClave = new Map();
      const ultimoPorClave = new Map(
        disparosPrevios.map((disp) => [`${disp.tipo}\u0000${disp.valor}`, disp.ultimo_disparo_en])
      );
      for (const disp of d.disparadores) {
        const clave = `${disp.tipo}\u0000${disp.valor}`;
        const info = insertar.run(id, disp.tipo, disp.valor, disp.activo ? 1 : 0);
        const nuevoId = Number(info.lastInsertRowid);
        idPorClave.set(clave, nuevoId);
        const ultimo = ultimoPorClave.get(clave);
        if (ultimo != null) {
          db.prepare("UPDATE rutina_disparadores SET ultimo_disparo_en = ? WHERE id = ?")
            .run(ultimo, nuevoId);
        }
      }
      const reinsertar = db.prepare(`
        INSERT OR IGNORE INTO rutina_ejecuciones
          (rutina_id, disparador_id, ocurrencia_epoch_ms, estado, resultado, error, creado_en, ejecutado_en)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const pendiente of pendientesPrevios) {
        const nuevoId = idPorClave.get(`${pendiente.disp_tipo}\u0000${pendiente.disp_valor}`);
        if (!nuevoId) continue;
        reinsertar.run(
          id, nuevoId, pendiente.ocurrencia_epoch_ms, pendiente.estado,
          pendiente.resultado, pendiente.error, pendiente.creado_en, pendiente.ejecutado_en
        );
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* ya revertido */ }
    return { ok: false, error: error.message };
  }
  return { ok: true, rutina: obtenerRutina(db, id) };
}

function eliminarRutina(db, id) {
  const info = db.prepare("DELETE FROM rutinas WHERE id = ?").run(id);
  return { ok: info.changes > 0 };
}

function ocurrenciaPara(fila, ahoraMs) {
  const ahora = new Date(ahoraMs);
  const tipo = fila.tipo;
  const valor = fila.valor;

  if (tipo === "hora" || tipo === "diario" || tipo === "semanal") {
    let dia = ahora.getDay();
    let hhmm = valor;
    if (tipo === "semanal") {
      const partes = /^(\d):(.+)$/.exec(valor);
      if (!partes) return null;
      dia = Number(partes[1]);
      hhmm = partes[2];
    }
    if (tipo === "semanal" && ahora.getDay() !== dia) return null;
    const hora = normalizarHora(hhmm);
    if (!hora) return null;
    const [h, m] = hora.split(":").map(Number);
    const ocurrencia = new Date(
      ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), h, m, 0, 0
    ).getTime();
    return ahoraMs >= ocurrencia ? ocurrencia : null;
  }

  if (tipo === "intervalo") {
    const minutos = Number(valor);
    if (!Number.isFinite(minutos) || minutos < 1) return null;
    const periodo = minutos * 60000;
    const ancla = fila.ultimo_disparo_en || fila.creado_en || ahoraMs;
    const pasos = Math.floor((ahoraMs - ancla) / periodo);
    if (pasos < 1) return null;
    return ancla + pasos * periodo;
  }

  if (tipo === "evento") {
    // Fecha única y día mensual se codifican como eventos para no exigir
    // una migración del CHECK de la BD real. La ocurrencia es la misma
    // dentro del día/mes, así que la UNIQUE de la cola evita duplicados.
    const fechaUnica = /^fecha:(\d{4})-(\d{2})-(\d{2}):(\d{2}:\d{2})$/.exec(valor);
    if (fechaUnica) {
      const [hora, minuto] = fechaUnica[4].split(":").map(Number);
      const anio = Number(fechaUnica[1]);
      const mes = Number(fechaUnica[2]) - 1;
      const dia = Number(fechaUnica[3]);
      const objetivo = new Date(anio, mes, dia, hora, minuto, 0, 0).getTime();
      const finDia = new Date(anio, mes, dia + 1).getTime();
      return ahoraMs >= objetivo && ahoraMs < finDia ? objetivo : null;
    }
    const mensual = /^mensual:(\d{1,2}):(\d{2}:\d{2})$/.exec(valor);
    if (mensual) {
      const [hora, minuto] = mensual[2].split(":").map(Number);
      const anio = ahora.getFullYear();
      const mes = ahora.getMonth();
      const ultimoDia = new Date(anio, mes + 1, 0).getDate();
      const dia = Math.min(Number(mensual[1]), ultimoDia);
      const objetivo = new Date(anio, mes, dia, hora, minuto, 0, 0).getTime();
      return ahoraMs >= objetivo ? objetivo : null;
    }
    // El resto de eventos se lanzan de forma explícita (voz/panel).
    return null;
  }
  return null;
}

function calcularOcurrencias(db, ahoraMs = Date.now()) {
  if (!configBool(db, "RUTINAS_ACTIVAS", true)) return 0;
  const limite = configEntero(db, "RUTINAS_MAX_EJECUCIONES", 50);
  const filas = db.prepare(`
    SELECT d.*, r.creado_en AS rutina_creado_en
    FROM rutina_disparadores d
    JOIN rutinas r ON r.id = d.rutina_id
    WHERE d.activo = 1 AND r.activa = 1
      AND (
        d.tipo IN ('hora','diario','semanal','intervalo')
        OR (d.tipo = 'evento' AND (d.valor LIKE 'fecha:%' OR d.valor LIKE 'mensual:%'))
      )
    ORDER BY d.id
  `).all();

  const insertar = db.prepare(`
    INSERT OR IGNORE INTO rutina_ejecuciones
      (rutina_id, disparador_id, ocurrencia_epoch_ms) VALUES (?, ?, ?)
  `);
  let encoladas = 0;
  for (const fila of filas) {
    const enriquecida = { ...fila, creado_en: fila.rutina_creado_en || fila.creado_en };
    const ocurrencia = ocurrenciaPara(enriquecida, ahoraMs);
    if (ocurrencia == null) continue;
    encoladas += insertar.run(
      fila.rutina_id, fila.id, ocurrencia
    ).changes;
    if (encoladas >= limite) break;
  }
  return encoladas;
}

// El motor también corre standalone (sin el panel que aplica el esquema).
// Asegurar la columna acá evita que el primer procesamiento falle en una
// base creada antes de que existiera iniciado_en.
const _dbConColumnaIniciado = new WeakSet();
function asegurarColumnaIniciado(db) {
  if (_dbConColumnaIniciado.has(db)) return;
  try {
    const columnas = db.prepare("PRAGMA table_info(rutina_ejecuciones)").all();
    if (columnas.length && !columnas.some((c) => c.name === "iniciado_en")) {
      db.exec("ALTER TABLE rutina_ejecuciones ADD COLUMN iniciado_en INTEGER;");
    }
    _dbConColumnaIniciado.add(db);
  } catch { /* sin tabla todavía: se reintenta en el próximo ciclo */ }
}

function recoverStale(db, ahoraMs) {
  // Se mide desde que la ejecución fue reclamada (iniciado_en), no desde
  // que se encoló: una rutina vieja podía liberarse mientras seguía
  // corriendo y ejecutarse dos veces. El umbral es configurable para
  // acciones lentas (IA, archivos) y tiene piso de 1 minuto.
  const configurado = configEntero(db, "RUTINAS_STALE_MS", 15 * 60 * 1000);
  const umbral = Math.min(Math.max(configurado, 60 * 1000), 24 * 60 * 60 * 1000);
  const antiguo = ahoraMs - umbral;
  return db.prepare(`
    UPDATE rutina_ejecuciones SET estado = 'pendiente', error = NULL, iniciado_en = NULL
    WHERE estado = 'en_curso' AND COALESCE(iniciado_en, creado_en) < ?
  `).run(antiguo).changes;
}

async function procesarPendientes(db, { ejecutarAccion, ahoraMs = Date.now(), limite } = {}) {
  if (typeof ejecutarAccion !== "function") {
    return { revisadas: 0, ejecutadas: 0, fallidas: 0, error: "Sin ejecutor de acciones" };
  }
  const tope = limite || configEntero(db, "RUTINAS_MAX_EJECUCIONES", 50);
  const pendientes = db.prepare(`
    SELECT * FROM rutina_ejecuciones
    WHERE estado = 'pendiente'
    ORDER BY ocurrencia_epoch_ms, id
    LIMIT ?
  `).all(tope);

  const stats = { revisadas: pendientes.length, ejecutadas: 0, fallidas: 0 };
  for (const ejecucion of pendientes) {
    const reclamada = db.prepare(`
      UPDATE rutina_ejecuciones SET estado = 'en_curso', iniciado_en = ?
      WHERE id = ? AND estado = 'pendiente'
    `).run(Date.now(), ejecucion.id);
    if (!reclamada.changes) continue;

    const rutina = db.prepare("SELECT * FROM rutinas WHERE id = ?").get(ejecucion.rutina_id);
    if (!rutina || !rutina.activa) {
      db.prepare(`
        UPDATE rutina_ejecuciones SET estado = 'omitida', error = ?, ejecutado_en = ?
        WHERE id = ?
      `).run("La rutina ya no está activa", ahoraMs, ejecucion.id);
      continue;
    }

    asegurarAccionesHeredadas(db, rutina);
    const accionesGuardadas = mapearAcciones(db, rutina.id);
    const pasos = accionesGuardadas.length ? accionesGuardadas : [{
      id: null,
      accion: rutina.accion,
      parametros: parsearParametros(rutina.parametros),
      orden: 0,
      disponible: true,
      motivo: null,
    }];

    try {
      const resultados = [];
      for (const [indice, paso] of pasos.entries()) {
        // `disponible` mira el catálogo/plugin; `activa` es el interruptor
        // de este paso dentro de la rutina. Antes un paso desactivado se
        // ejecutaba igual.
        if (paso.activa === false) {
          resultados.push({
            id: paso.id,
            accion: paso.accion,
            orden: indice,
            ok: false,
            texto: "Acción desactivada en esta rutina",
            omitida: true,
          });
          continue;
        }
        if (paso.disponible === false) {
          resultados.push({
            id: paso.id,
            accion: paso.accion,
            orden: indice,
            ok: false,
            texto: `Acción no disponible (${paso.motivo || "desconocida"})`,
            omitida: true,
          });
          continue;
        }
        try {
          const resultado = await ejecutarAccion({
            nombre: paso.accion,
            parametros: paso.parametros || {},
            origen: "rutina",
            rutina_id: rutina.id,
            rutina_nombre: rutina.nombre,
          });
          const pasoOk = resultado?.ok !== false;
          const texto = resultado?.respuesta || resultado?.error || "";
          resultados.push({
            id: paso.id,
            accion: paso.accion,
            orden: indice,
            ok: pasoOk,
            texto: String(texto).slice(0, 2000),
          });
        } catch (error) {
          resultados.push({
            id: paso.id,
            accion: paso.accion,
            orden: indice,
            ok: false,
            texto: String(error.message).slice(0, 2000),
          });
        }
      }

      const fallos = resultados.filter((r) => !r.ok);
      const ok = fallos.length === 0;
      const primero = resultados[0] || { texto: "" };
      const resultadoTexto = pasos.length === 1
        ? primero.texto
        : resultados.map((r) => r.texto).filter(Boolean).join("; ");
      const errorTexto = pasos.length === 1
        ? (primero.texto || "La acción no se pudo ejecutar")
        : fallos.map((r) => `${r.accion}: ${r.texto}`).join("; ");
      db.prepare(`
        UPDATE rutina_ejecuciones
        SET estado = ?, resultado = ?, error = ?, ejecutado_en = ?
        WHERE id = ?
      `).run(
        ok ? "ejecutada" : "fallida",
        ok ? String(resultadoTexto).slice(0, 2000) : null,
        ok ? null : String(errorTexto).slice(0, 2000),
        Date.now(),
        ejecucion.id
      );
      for (const resultado of resultados) {
        registrarDetalleAccion(db, ejecucion.id, resultado.id, resultado);
      }
      if (ok) {
        db.prepare("UPDATE rutinas SET ultima_ejecucion_en = ?, actualizado_en = ? WHERE id = ?")
          .run(Date.now(), Date.now(), rutina.id);
        db.prepare("UPDATE rutina_disparadores SET ultimo_disparo_en = ? WHERE id = ?")
          .run(Date.now(), ejecucion.disparador_id);
        stats.ejecutadas++;
      } else {
        stats.fallidas++;
      }
    } catch (error) {
      db.prepare(`
        UPDATE rutina_ejecuciones
        SET estado = 'fallida', error = ?, ejecutado_en = ?
        WHERE id = ?
      `).run(String(error.message).slice(0, 2000), Date.now(), ejecucion.id);
      stats.fallidas++;
    }
  }
  return stats;
}

async function procesar(db, opciones = {}) {
  const ahoraMs = opciones.ahoraMs || Date.now();
  asegurarColumnaIniciado(db);
  const recuperadas = recoverStale(db, ahoraMs);
  const encoladas = calcularOcurrencias(db, ahoraMs);
  const stats = await procesarPendientes(db, { ...opciones, ahoraMs });
  return { ...stats, recuperadas, encoladas };
}

function listarEjecuciones(db, limite = 50) {
  return db.prepare(`
    SELECT e.*, r.nombre AS rutina_nombre
    FROM rutina_ejecuciones e
    JOIN rutinas r ON r.id = e.rutina_id
    ORDER BY e.ocurrencia_epoch_ms DESC, e.id DESC
    LIMIT ?
  `).all(limite);
}

function ejecutarAhora(db, id, { ejecutarAccion } = {}) {
  asegurarColumnaIniciado(db);
  const rutina = db.prepare("SELECT * FROM rutinas WHERE id = ?").get(id);
  if (!rutina) return { ok: false, error: "No existe esa rutina" };
  if (!rutina.activa) {
    return { ok: false, error: "La rutina está desactivada; activala antes de ejecutarla" };
  }
  // Sólo un disparador activo puede sostener una ejecución manual: usar
  // uno desactivado dejaba la cola apuntando a una regla apagada.
  const disparador = db.prepare(
    "SELECT * FROM rutina_disparadores WHERE rutina_id = ? AND activo = 1 ORDER BY id LIMIT 1"
  ).get(id);
  const ahoraMs = Date.now();
  if (!disparador) {
    return {
      ok: false,
      error: "La rutina no tiene disparadores activos",
    };
  }
  const info = db.prepare(`
    INSERT OR IGNORE INTO rutina_ejecuciones
      (rutina_id, disparador_id, ocurrencia_epoch_ms) VALUES (?, ?, ?)
  `).run(id, disparador.id, ahoraMs);
  if (!info.changes) return { ok: false, error: "Esa ejecución ya está en cola" };
  return { ok: true, ejecucion_id: Number(info.lastInsertRowid) };
}

function normalizarNombreApp(texto) {
  return String(texto || "").trim().toLowerCase()
    .replace(/^(el|la|los|las)\s+/, "")
    .replace(/\s+/g, " ");
}

function crearDesdeTexto(db, texto, origen = "voz") {
  const limpio = String(texto || "").trim();
  if (!limpio) return { ok: false, error: "No se indicó la rutina" };

  const disparadores = [];
  const diario = /(\d{1,2}:\d{2})/.exec(limpio);
  if (/cada\s+d[ií]a|todos\s+los\s+d[ií]as|diaria|every\s+day|cada\s+mañana/i.test(limpio) && diario) {
    disparadores.push({ tipo: "diario", valor: diario[1] });
  } else {
    const cadaMinutos = /cada\s+(\d+)\s+minutos?|every\s+(\d+)\s+minutes?/i.exec(limpio);
    if (cadaMinutos) {
      disparadores.push({ tipo: "intervalo", valor: cadaMinutos[1] || cadaMinutos[2] });
    } else if (diario && /a\s+las|at\s+/i.test(limpio)) {
      disparadores.push({ tipo: "diario", valor: diario[1] });
    }
  }

  let accion = "ver_mi_dia";
  const parametros = {};
  const abrir = /(?:abrir|abre|open)\s+([\p{L}\d][\p{L}\d\s]{0,40})/iu.exec(limpio);
  if (abrir) {
    // Las apps se abren con las acciones heredadas del catálogo;
    // ya no existe el puente `windows:*`.
    const destino = normalizarNombreApp(abrir[1]);
    accion = /calculadora|calc/i.test(destino) ? "abrir_calculadora" : "abrir_notas";
    parametros.app = destino;
  } else if (/recordator|remind/i.test(limpio)) {
    accion = "crear_recordatorio";
    parametros.texto = limpio;
  }

  const nombre = limpio.replace(/^(crea|crear|haz|configura|set up)\s+(una\s+)?rutina\s*/i, "")
    .slice(0, 60).trim() || "Rutina sin nombre";
  return crearRutina(db, { nombre, accion, parametros, disparadores, origen });
}

function responderConsulta(db, texto) {
  const rutinas = listarRutinas(db);
  if (!rutinas.length) return "No tienes rutinas configuradas.";
  if (/ejecutar|run|lanzar/i.test(texto)) return `Tienes ${rutinas.length} rutina(s) disponibles. Dime «ejecuta la rutina [nombre]».`;
  const activas = rutinas.filter((r) => r.activa).length;
  const partes = rutinas.slice(0, 5).map((r) => {
    const cuando = r.disparadores.map((d) => `${d.tipo} ${d.valor}`).join(", ") || "manual";
    return `${r.nombre} (${cuando})`;
  });
  return `${activas} de ${rutinas.length} rutinas activas: ${partes.join("; ")}.`;
}

// Catálogo real para el constructor: actions + plugins, sin listas
// estáticas. Los motivos de no disponibilidad son códigos estables
// que el panel traduce; la disponibilidad combina acciones.activa y
// plugins.activo, como exige el executor.
function listarCatalogoAcciones(db) {
  const filas = db.prepare(
    "SELECT * FROM acciones ORDER BY categoria, nombre_accion"
  ).all();
  const plugins = new Map();
  try {
    for (const fila of db.prepare("SELECT id, nombre, activo FROM plugins").all()) {
      plugins.set(fila.id, fila);
    }
  } catch { /* catálogo sin plugins */ }

  const idioma = i18nAcciones.idiomaActivo(db);
  return filas.map((fila) => {
    const frases = i18nAcciones.frasesAccion(fila, idioma);
    const parametros = [...new Set(frases.flatMap(
      (frase) => [...String(frase).matchAll(/\{([a-zA-Z_][\w]*)\}/g)].map((m) => m[1])
    ))];
    const pluginId = pluginDeComando(fila.comando);
    const disp = disponibilidadAccion(db, fila.nombre_accion, pluginId, fila.comando);
    const nombres = parsearI18n(fila.nombre_accion_i18n);
    const descripciones = parsearI18n(fila.confirmacion_voz_i18n);
    return {
      nombre: fila.nombre_accion,
      nombre_i18n: nombres,
      categoria: fila.categoria || "",
      tipo: fila.tipo,
      comando: fila.comando,
      descripcion: i18nAcciones.textoAccion(fila, "confirmacion_voz", idioma) || "",
      descripcion_i18n: descripciones,
      frases_ejemplo: frases,
      parametros_sugeridos: parametros,
      origen: pluginId ? "plugin" : "nativa",
      plugin_id: pluginId,
      plugin_nombre: pluginId ? (plugins.get(pluginId)?.nombre || pluginId) : null,
      activa: Boolean(fila.activa),
      disponible: disp.disponible,
      motivo: disp.motivo,
      keywords: [...new Set([
        fila.categoria,
        pluginId ? plugins.get(pluginId)?.nombre : null,
        fila.tipo,
        ...frases,
      ].filter(Boolean).map(String))],
    };
  });
}

module.exports = {
  DIAS,
  normalizarHora,
  validarDisparador,
  crearRutina,
  actualizarRutina,
  eliminarRutina,
  obtenerRutina,
  listarRutinas,
  listarEjecuciones,
  calcularOcurrencias,
  procesarPendientes,
  procesar,
  ejecutarAhora,
  crearDesdeTexto,
  responderConsulta,
  parsearParametros,
  listarCatalogoAcciones,
  mapearAcciones,
};

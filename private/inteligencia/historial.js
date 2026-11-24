// ============================================================
// HISTORIAL — persistencia canónica de turnos lógicos.
// El texto del chat sigue guardándose en chats/chat_mensajes;
// aquí se conserva una fila canónica por turno (entrada + respuesta).
// ============================================================
"use strict";

const util = require("./util");

const CANALES = ["voz", "texto", "panel", "sistema"];
const ROLES = ["user", "assistant", "sistema"];
const VENTANA_TURNO_MS = 5 * 60 * 1000;

/**
 * Las bases anteriores a la persistencia canónica guardaban la respuesta
 * como una segunda fila. La nueva columna se agrega en el momento de usarla
 * para no depender de que una instalación concreta haya ejecutado seed.js.
 */
function asegurarEsquemaCanonico(db) {
  if (!db || typeof db.prepare !== "function") return false;

  let columnas;
  try {
    columnas = db.prepare("PRAGMA table_info(historial_turnos)").all();
  } catch {
    return false;
  }
  if (!columnas.length) return false;
  if (columnas.some((columna) => columna.name === "respuesta")) return true;

  try {
    db.exec("ALTER TABLE historial_turnos ADD COLUMN respuesta TEXT");
  } catch (error) {
    // Dos procesos pueden intentar la migración a la vez. Si otra conexión
    // terminó primero, el error de "duplicate column" es inocuo.
    try {
      const despues = db.prepare("PRAGMA table_info(historial_turnos)").all();
      if (despues.some((columna) => columna.name === "respuesta")) return true;
    } catch { /* se propaga el error original */ }
    throw error;
  }
  return true;
}

function estaActivo(db) {
  return util.esVerdadero(util.leerConfig(db, "HISTORIAL_VOZ_ACTIVO", "1"));
}

function primerValor(datos, claves) {
  for (const clave of claves) {
    if (Object.prototype.hasOwnProperty.call(datos, clave) && datos[clave] != null) {
      return datos[clave];
    }
  }
  return null;
}

function normalizarEpoch(valor, db) {
  if (valor == null || valor === "") return util.ahoraMs(db);
  if (valor instanceof Date) {
    return Number.isFinite(valor.getTime()) ? valor.getTime() : util.ahoraMs(db);
  }
  if (typeof valor === "number") {
    return Number.isFinite(valor) ? Math.trunc(valor) : util.ahoraMs(db);
  }

  const texto = String(valor).trim();
  if (!texto) return util.ahoraMs(db);
  const numero = Number(texto);
  if (Number.isFinite(numero)) return Math.trunc(numero);
  const fecha = Date.parse(texto);
  return Number.isFinite(fecha) ? fecha : util.ahoraMs(db);
}

function normalizarRegistro(db, datos) {
  const entrada = datos || {};
  const canal = CANALES.includes(entrada.canal) ? entrada.canal : "voz";
  const rol = ROLES.includes(entrada.rol) ? entrada.rol : "user";

  const contenidoCrudo = primerValor(entrada, [
    "contenido", "entrada", "input", "user_input",
  ]);
  const respuestaCruda = primerValor(entrada, [
    "respuesta", "salida", "assistant_response", "output",
  ]);
  const accionCrudo = primerValor(entrada, [
    "accion", "ejecucion", "accion_ejecutada",
  ]);

  const contenido = contenidoCrudo == null
    ? ""
    : util.limitarTexto(contenidoCrudo, 12000).trim();
  const respuesta = respuestaCruda == null
    ? null
    : util.limitarTexto(respuestaCruda, 12000).trim() || null;
  const accion = accionCrudo == null
    ? null
    : util.limitarTexto(String(accionCrudo), 80).trim() || null;

  const chatCrudo = primerValor(entrada, ["chat_id", "chatId"]);
  const chatNumero = chatCrudo == null ? null : Number(chatCrudo);
  const chatId = chatNumero != null && Number.isFinite(chatNumero)
    ? Math.trunc(chatNumero)
    : null;
  const fechaCruda = primerValor(entrada, [
    "fecha_epoch_ms", "timestamp_epoch_ms", "timestamp", "fecha",
  ]);
  const fechaEpochMs = normalizarEpoch(fechaCruda, db);
  const fechaExplicita = fechaCruda != null && String(fechaCruda).trim() !== "";

  return {
    canal, rol, contenido, respuesta, accion, chatId,
    fechaEpochMs, fechaExplicita,
  };
}

function tieneRespuesta(fila) {
  return fila && fila.respuesta != null && String(fila.respuesta).trim() !== "";
}

function ejecutarTransaccion(db, operacion) {
  return typeof db.transaction === "function"
    ? db.transaction(operacion)()
    : operacion();
}

function filaConMismaEntrada(db, registro) {
  return db.prepare(`
    SELECT * FROM historial_turnos
    WHERE canal = ? AND rol = ? AND chat_id IS ? AND fecha_epoch_ms = ?
      AND contenido = ?
    ORDER BY id DESC LIMIT 1
  `).get(
    registro.canal,
    registro.rol,
    registro.chatId,
    registro.fechaEpochMs,
    registro.contenido,
  );
}

function filasCercanas(db, registro) {
  const desde = registro.fechaEpochMs - VENTANA_TURNO_MS;
  const hasta = registro.fechaEpochMs + VENTANA_TURNO_MS;
  return db.prepare(`
    SELECT * FROM historial_turnos
    WHERE canal = ? AND chat_id IS ?
      AND fecha_epoch_ms BETWEEN ? AND ?
    ORDER BY fecha_epoch_ms ASC, id ASC
  `).all(registro.canal, registro.chatId, desde, hasta);
}

function distanciaFecha(registro, fila) {
  return Math.abs(fechaTurno(fila) - registro.fechaEpochMs);
}

/**
 * Busca una entrada legacy/canónica que puede recibir una respuesta suelta.
 * La timestamp exacta tiene prioridad; si no existe, se usa la entrada
 * anterior más cercana dentro de la misma ventana y conversación.
 */
function entradaPendienteDeRespuesta(db, registro, opciones = {}) {
  const roles = Array.isArray(opciones.roles) && opciones.roles.length
    ? opciones.roles
    : ["user"];
  const marcas = roles.map(() => "?").join(",");
  const desde = registro.fechaEpochMs - VENTANA_TURNO_MS;
  const filas = db.prepare(`
    SELECT * FROM historial_turnos
    WHERE canal = ? AND rol IN (${marcas}) AND respuesta IS NULL
      AND chat_id IS ? AND fecha_epoch_ms BETWEEN ? AND ?
    ORDER BY
      CASE WHEN fecha_epoch_ms = ? THEN 0 ELSE 1 END,
      fecha_epoch_ms DESC,
      id DESC
  `).all(
    registro.canal,
    ...roles,
    registro.chatId,
    desde,
    registro.fechaEpochMs,
    registro.fechaEpochMs,
  );

  let candidatas = filas;
  if (opciones.contenido != null) {
    candidatas = candidatas.filter((fila) => fila.contenido === opciones.contenido);
  }
  if (opciones.exactaFecha) {
    candidatas = candidatas.filter((fila) => fechaTurno(fila) === registro.fechaEpochMs);
  }
  if (!candidatas.length) return null;

  candidatas.sort((a, b) => {
    const exactaA = fechaTurno(a) === registro.fechaEpochMs ? 0 : 1;
    const exactaB = fechaTurno(b) === registro.fechaEpochMs ? 0 : 1;
    if (exactaA !== exactaB) return exactaA - exactaB;
    const distanciaA = distanciaFecha(registro, a);
    const distanciaB = distanciaFecha(registro, b);
    if (distanciaA !== distanciaB) return distanciaA - distanciaB;
    return Number(b.id) - Number(a.id);
  });
  return candidatas[0] || null;
}

/** Localiza un turno canónico que ya tiene respuesta. */
function turnoConRespuesta(db, registro, opciones = {}) {
  let candidatas = filasCercanas(db, registro).filter(tieneRespuesta);
  if (opciones.contenido != null) {
    candidatas = candidatas.filter((fila) => fila.contenido === opciones.contenido);
  }
  if (opciones.respuesta != null) {
    candidatas = candidatas.filter((fila) => String(fila.respuesta) === String(opciones.respuesta));
  }
  if (opciones.exactaFecha) {
    candidatas = candidatas.filter((fila) => fechaTurno(fila) === registro.fechaEpochMs);
  }
  if (!candidatas.length) return null;

  candidatas.sort((a, b) => {
    const exactaA = fechaTurno(a) === registro.fechaEpochMs ? 0 : 1;
    const exactaB = fechaTurno(b) === registro.fechaEpochMs ? 0 : 1;
    if (exactaA !== exactaB) return exactaA - exactaB;
    const distanciaA = distanciaFecha(registro, a);
    const distanciaB = distanciaFecha(registro, b);
    if (distanciaA !== distanciaB) return distanciaA - distanciaB;
    return Number(b.id) - Number(a.id);
  });
  return candidatas[0] || null;
}

function guardarRespuestaEnFila(db, fila, respuesta, accion) {
  const args = [respuesta];
  let sql = "UPDATE historial_turnos SET respuesta = ?";
  if (accion != null) {
    sql += ", accion = ?";
    args.push(accion);
  }
  sql += " WHERE id = ?";
  args.push(fila.id);
  db.prepare(sql).run(...args);
  return Number(fila.id);
}

function guardarAccionEnFila(db, fila, accion) {
  if (accion == null || String(fila.accion || "").trim() !== "") return Number(fila.id);
  db.prepare("UPDATE historial_turnos SET accion = ? WHERE id = ?")
    .run(accion, fila.id);
  return Number(fila.id);
}

/**
 * Consolida el turno legacy user -> assistant en la fila de entrada. Si la
 * respuesta ya había sido guardada, una repetición devuelve el mismo id y
 * nunca crea una fila assistant duplicada.
 */
function persistirTurno(db, registro) {
  if (registro.respuesta != null) {
    // Payload canónico: entrada y respuesta en la misma fila.
    let existente = filaConMismaEntrada(db, registro);

    // Si la entrada ya se había persistido por separado, se completa esa
    // fila. Con fecha explícita sólo se reutiliza la entrada de ese turno.
    if (!existente) {
      existente = entradaPendienteDeRespuesta(db, registro, {
        roles: ["user", "sistema"],
        contenido: registro.contenido,
        exactaFecha: registro.fechaExplicita,
      });
    }

    // Sin una clave externa, reintentar el mismo payload dentro de la
    // ventana del turno también es idempotente.
    if (!existente && !registro.fechaExplicita) {
      existente = turnoConRespuesta(db, registro, {
        contenido: registro.contenido,
      });
    }

    if (existente) {
      const id = guardarRespuestaEnFila(
        db, existente, registro.respuesta, registro.accion,
      );
      return { ok: true, id };
    }

    const info = db.prepare(`
      INSERT INTO historial_turnos
        (canal, rol, contenido, respuesta, accion, chat_id, fecha_epoch_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      registro.canal,
      registro.rol,
      registro.contenido,
      registro.respuesta,
      registro.accion,
      registro.chatId,
      registro.fechaEpochMs,
    );
    return { ok: true, id: Number(info.lastInsertRowid) };
  }

  // Compatibilidad con el caller legacy user -> assistant: la segunda
  // llamada actualiza la entrada pendiente en vez de duplicar el turno.
  if (registro.rol === "assistant") {
    const pendiente = entradaPendienteDeRespuesta(db, registro, { roles: ["user"] });
    if (pendiente) {
      const id = guardarRespuestaEnFila(
        db, pendiente, registro.contenido, registro.accion,
      );
      return { ok: true, id };
    }

    // Reintento de una respuesta ya consolidada: se recupera el turno
    // canónico en lugar de insertar otra fila assistant.
    let existente = turnoConRespuesta(db, registro, {
      respuesta: registro.contenido,
      exactaFecha: registro.fechaExplicita,
    });
    if (!existente && registro.fechaExplicita) {
      existente = turnoConRespuesta(db, registro, {
        exactaFecha: true,
      });
    }
    if (existente) {
      const id = guardarAccionEnFila(db, existente, registro.accion);
      return { ok: true, id };
    }

    // Una respuesta assistant huérfana se conserva como fila legacy.
    existente = filaConMismaEntrada(db, registro);
    if (existente) {
      const id = guardarAccionEnFila(db, existente, registro.accion);
      return { ok: true, id };
    }
  } else {
    // Reintentar la misma entrada no crea otra fila física.
    let existente = filaConMismaEntrada(db, registro);
    if (!existente && !registro.fechaExplicita) {
      const candidatas = filasCercanas(db, registro).filter((fila) => (
        fila.rol === registro.rol && fila.contenido === registro.contenido
      ));
      candidatas.sort((a, b) => (
        distanciaFecha(registro, a) - distanciaFecha(registro, b)
        || Number(b.id) - Number(a.id)
      ));
      existente = candidatas[0] || null;
    }
    if (existente) {
      const id = guardarAccionEnFila(db, existente, registro.accion);
      return { ok: true, id };
    }
  }

  const info = db.prepare(`
    INSERT INTO historial_turnos
      (canal, rol, contenido, respuesta, accion, chat_id, fecha_epoch_ms)
    VALUES (?, ?, ?, NULL, ?, ?, ?)
  `).run(
    registro.canal,
    registro.rol,
    registro.contenido,
    registro.accion,
    registro.chatId,
    registro.fechaEpochMs,
  );
  return { ok: true, id: Number(info.lastInsertRowid) };
}

function podarCanal(db, canal) {
  // El límite se aplica a turnos lógicos. Si un turno legacy tiene entrada
  // y respuesta en dos filas, ambas se conservan o se eliminan juntas.
  const tope = util.numeroConfig(db, "HISTORIAL_VOZ_MAX_TURNOS", 500);
  const filas = db.prepare(
    "SELECT * FROM historial_turnos ORDER BY fecha_epoch_ms ASC, id ASC",
  ).all();
  const grupos = agruparFilasTurnos(filas)
    .filter((grupo) => grupo.canal === canal)
    .sort((a, b) => b.fecha_epoch_ms - a.fecha_epoch_ms || b.id - a.id);
  const conservar = new Set();
  for (const grupo of grupos.slice(0, tope)) {
    for (const id of grupo.ids) conservar.add(Number(id));
  }

  const eliminar = filas
    .filter((fila) => fila.canal === canal && !conservar.has(Number(fila.id)))
    .map((fila) => Number(fila.id));
  if (!eliminar.length) return 0;

  const info = db.prepare(`
    DELETE FROM historial_turnos
    WHERE id IN (${eliminar.map(() => "?").join(",")})
  `).run(...eliminar);
  return Number(info.changes) || 0;
}

/**
 * Persiste un turno canónico. Si la respuesta llega en el mismo payload se
 * guarda en la misma fila. Los callers legacy que registran primero la
 * entrada y después la respuesta también se consolidan en una sola fila.
 */
function registrarTurno(db, datos) {
  asegurarEsquemaCanonico(db);
  if (!estaActivo(db)) return { ok: false, inactivo: true };

  const registro = normalizarRegistro(db, datos);
  if (!registro.contenido) return { ok: false, error: "Falta el contenido del turno" };

  return ejecutarTransaccion(db, () => {
    const resultado = persistirTurno(db, registro);
    if (resultado.ok) podarCanal(db, registro.canal);
    return resultado;
  });
}

function condicionesTurnos(opts) {
  const partes = [];
  const args = [];
  if (opts.canal) { partes.push("canal = ?"); args.push(String(opts.canal)); }
  if (opts.rol) { partes.push("rol = ?"); args.push(String(opts.rol)); }
  if (opts.q) {
    partes.push("(contenido LIKE ? ESCAPE '\\' OR respuesta LIKE ? ESCAPE '\\')");
    const patron = "%" + util.escaparLike(opts.q) + "%";
    args.push(patron, patron);
  }
  if (opts.antes) { partes.push("fecha_epoch_ms < ?"); args.push(Number(opts.antes)); }
  return { where: partes.length ? " WHERE " + partes.join(" AND ") : "", args };
}

function obtenerTurnos(db, opciones) {
  asegurarEsquemaCanonico(db);
  const opts = opciones || {};
  const { where, args } = condicionesTurnos(opts);
  const limite = Math.min(Number(opts.limite) || 100, 500);
  const sql = "SELECT * FROM historial_turnos" + where +
    " ORDER BY fecha_epoch_ms DESC, id DESC LIMIT ?";
  return db.prepare(sql).all(...args, limite);
}

function fechaTurno(fila) {
  const fecha = Number(fila && fila.fecha_epoch_ms);
  return Number.isFinite(fecha) ? fecha : 0;
}

function claveTurno(fila) {
  const chatId = fila && fila.chat_id != null ? Number(fila.chat_id) : null;
  return JSON.stringify([fila && fila.canal ? String(fila.canal) : "", chatId]);
}

function accionTurno(filas) {
  for (const fila of filas) {
    if (fila.accion != null && String(fila.accion).trim() !== "") return fila.accion;
  }
  return null;
}

/** Construye la vista de un turno legacy a partir de sus filas crudas. */
function grupoTurno(entrada, respuesta, filas) {
  const esUsuario = entrada.rol === "user";
  const esSistema = entrada.rol === "sistema";
  const asistente = respuesta || (entrada.rol === "assistant" ? entrada : null);
  const fecha = fechaTurno(entrada);
  const ejecucion = accionTurno(filas);
  return {
    id: Number(entrada.id),
    ids: filas.map((fila) => Number(fila.id)),
    fecha,
    fecha_epoch_ms: fecha,
    canal: entrada.canal,
    rol: entrada.rol,
    contenido: esUsuario || esSistema ? entrada.contenido : null,
    respuesta: asistente ? asistente.contenido : null,
    ejecucion,
    chat_id: entrada.chat_id == null ? null : Number(entrada.chat_id),
    roles: filas.map((fila) => fila.rol),
    id_usuario: esUsuario ? Number(entrada.id) : null,
    id_asistente: asistente ? Number(asistente.id) : null,
    fecha_respuesta_epoch_ms: asistente ? fechaTurno(asistente) : null,
  };
}

/** Construye la vista de una fila canónica que ya contiene la respuesta. */
function grupoCanonico(fila) {
  const fecha = fechaTurno(fila);
  const esAssistant = fila.rol === "assistant";
  const respuesta = esAssistant
    ? (tieneRespuesta(fila) ? fila.respuesta : fila.contenido)
    : (tieneRespuesta(fila) ? fila.respuesta : null);
  const roles = [fila.rol];
  if (!esAssistant && respuesta != null) roles.push("assistant");

  return {
    id: Number(fila.id),
    ids: [Number(fila.id)],
    fecha,
    fecha_epoch_ms: fecha,
    canal: fila.canal,
    rol: fila.rol,
    contenido: esAssistant ? null : fila.contenido,
    respuesta,
    ejecucion: accionTurno([fila]),
    chat_id: fila.chat_id == null ? null : Number(fila.chat_id),
    roles,
    id_usuario: fila.rol === "user" ? Number(fila.id) : null,
    id_asistente: esAssistant
      ? Number(fila.id)
      : (respuesta != null ? Number(fila.id) : null),
    fecha_respuesta_epoch_ms: respuesta != null ? fecha : null,
  };
}

/**
 * Agrupa cada entrada de usuario con la respuesta assistant más próxima.
 * La conversación se reconstruye en orden cronológico y una respuesta sólo
 * puede pertenecer a un turno. Las entradas sin respuesta y los mensajes
 * assistant anteriores a cualquier usuario se conservan como turnos propios.
 */
function agruparFilasTurnos(filas) {
  const pendientes = new Map();
  const grupos = [];

  const tomarUsuario = (assistant) => {
    const lista = pendientes.get(claveTurno(assistant));
    if (!lista || !lista.length) return null;
    for (let indice = lista.length - 1; indice >= 0; indice--) {
      const usuario = lista[indice];
      const diferencia = fechaTurno(assistant) - fechaTurno(usuario);
      if (diferencia >= 0 && diferencia <= VENTANA_TURNO_MS) {
        lista.splice(indice, 1);
        return usuario;
      }
    }
    return null;
  };

  for (const fila of filas) {
    if (tieneRespuesta(fila)) {
      grupos.push(grupoCanonico(fila));
      continue;
    }

    if (fila.rol === "user") {
      const clave = claveTurno(fila);
      if (!pendientes.has(clave)) pendientes.set(clave, []);
      pendientes.get(clave).push(fila);
      continue;
    }

    if (fila.rol === "assistant") {
      const usuario = tomarUsuario(fila);
      if (usuario) grupos.push(grupoTurno(usuario, fila, [usuario, fila]));
      else grupos.push(grupoTurno(fila, null, [fila]));
      continue;
    }

    grupos.push(grupoTurno(fila, null, [fila]));
  }

  for (const lista of pendientes.values()) {
    for (const usuario of lista) grupos.push(grupoTurno(usuario, null, [usuario]));
  }

  return grupos;
}

function filtrarGruposTurnos(grupos, opciones = {}) {
  let filtrados = grupos;
  if (opciones.canal) {
    filtrados = filtrados.filter((grupo) => grupo.canal === String(opciones.canal));
  }
  if (opciones.rol) {
    const rol = String(opciones.rol);
    filtrados = filtrados.filter((grupo) => grupo.roles.includes(rol));
  }
  if (opciones.antes) {
    const antes = Number(opciones.antes);
    if (Number.isFinite(antes)) {
      filtrados = filtrados.filter((grupo) => grupo.fecha_epoch_ms < antes);
    }
  }
  if (opciones.q != null && String(opciones.q).trim() !== "") {
    const busqueda = String(opciones.q).trim().toLocaleLowerCase();
    filtrados = filtrados.filter((grupo) => {
      const contenido = String(grupo.contenido || "").toLocaleLowerCase();
      const respuesta = String(grupo.respuesta || "").toLocaleLowerCase();
      return contenido.includes(busqueda) || respuesta.includes(busqueda);
    });
  }
  return filtrados;
}

/**
 * Devuelve turnos legibles (entrada + respuesta) a partir del historial
 * crudo. El límite se aplica después de agrupar, no a filas individuales.
 */
function obtenerTurnosAgrupados(db, opciones) {
  asegurarEsquemaCanonico(db);
  const opts = opciones || {};
  const partes = [];
  const args = [];
  if (opts.canal) {
    partes.push("canal = ?");
    args.push(String(opts.canal));
  }
  const where = partes.length ? " WHERE " + partes.join(" AND ") : "";
  const filas = db.prepare(
    "SELECT * FROM historial_turnos" + where + " ORDER BY fecha_epoch_ms ASC, id ASC"
  ).all(...args);

  let grupos = filtrarGruposTurnos(agruparFilasTurnos(filas), opts);
  grupos.sort((a, b) => b.fecha_epoch_ms - a.fecha_epoch_ms || b.id - a.id);
  const limite = Math.max(1, Math.min(Number(opts.limite) || 100, 500));
  return grupos.slice(0, limite);
}

function idsUnicos(valores) {
  return [...new Set(valores.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

function eliminarFilas(db, ids) {
  const unicos = idsUnicos(ids);
  if (!unicos.length) return 0;
  const info = db.prepare(`
    DELETE FROM historial_turnos
    WHERE id IN (${unicos.map(() => "?").join(",")})
  `).run(...unicos);
  return Number(info.changes) || 0;
}

/**
 * Borra turnos por ids lógicos, por un alcance explícito o, con `todo:true`,
 * por los filtros legacy. Los ids pueden ser el id lógico expuesto por la
 * API o cualquier id físico legacy; en ambos casos se borra el turno completo.
 * Nunca acepta un comando libre: sólo SQL parametrizado.
 */
function eliminarTurnos(db, opciones = {}) {
  asegurarEsquemaCanonico(db);
  const ids = Array.isArray(opciones.ids) ? opciones.ids : [];
  const idsValidos = idsUnicos(ids);
  const scope = opciones.scope == null ? null : String(opciones.scope);

  if (scope && scope !== "all" && scope !== "filtered") {
    return { ok: false, error: "El alcance de borrado no es válido" };
  }
  if (scope && idsValidos.length) {
    return { ok: false, error: "No se pueden combinar ids y un alcance de borrado" };
  }

  const filas = db.prepare(
    "SELECT * FROM historial_turnos ORDER BY fecha_epoch_ms ASC, id ASC",
  ).all();
  const todos = agruparFilasTurnos(filas);
  let grupos;

  if (scope === "all") {
    // El borrado integral ignora los filtros visibles: "Borrar todo" debe
    // vaciar todos los canales, no sólo el subconjunto que esté filtrado.
    grupos = todos;
  } else if (idsValidos.length) {
    const seleccionados = new Set(idsValidos);
    grupos = todos.filter((grupo) => grupo.ids.some((id) => seleccionados.has(id)));
  } else if (scope === "filtered" || opciones.todo === true) {
    // `todo:true` se conserva como alias legacy del borrado filtrado.
    grupos = filtrarGruposTurnos(todos, opciones);
  } else {
    return { ok: false, error: "No se indicó turnos para borrar" };
  }

  const idsFisicos = grupos.flatMap((grupo) => grupo.ids);
  const filasEliminadas = ejecutarTransaccion(db, () => eliminarFilas(db, idsFisicos));
  return {
    ok: true,
    // `eliminados` conserva el contrato legacy: cantidad de filas físicas
    // eliminadas. La UI y los consumidores nuevos deben usar
    // `turnos_eliminados` para contar turnos lógicos.
    eliminados: filasEliminadas,
    filas_eliminadas: filasEliminadas,
    turnos_eliminados: grupos.length,
  };
}

/**
 * Elimina el turno completo. En filas legacy la entrada y la respuesta son
 * filas físicas distintas, pero ambas pertenecen al mismo turno agrupado.
 */
function eliminarTurno(db, id) {
  asegurarEsquemaCanonico(db);
  const numero = Number(id);
  if (!Number.isInteger(numero) || numero <= 0) {
    return { ok: false, error: "El turno no existe" };
  }

  const resultado = eliminarTurnos(db, { ids: [numero] });
  if (!resultado.ok || resultado.turnos_eliminados === 0) {
    return { ok: false, error: "El turno no existe" };
  }
  return resultado;
}

/** Turnos de voz para sembrar la memoria RAM del cerebro al arrancar. */
function cargarParaVoz(db, max) {
  asegurarEsquemaCanonico(db);
  const limite = Math.min(Number(max) || 20, 100);
  const filas = db.prepare(`
    SELECT * FROM historial_turnos
    WHERE canal = 'voz'
    ORDER BY fecha_epoch_ms ASC, id ASC
  `).all();
  const grupos = agruparFilasTurnos(filas)
    .sort((a, b) => a.fecha_epoch_ms - b.fecha_epoch_ms || a.id - b.id);

  const mensajes = [];
  for (const grupo of grupos) {
    if (grupo.contenido != null) {
      mensajes.push({ role: grupo.rol, content: grupo.contenido });
    }
    if (grupo.respuesta != null) {
      mensajes.push({ role: "assistant", content: grupo.respuesta });
    }
  }
  return mensajes.slice(-limite);
}

/** Resumen histórico de mensajes; conserva el conteo observable anterior. */
function resumen(db) {
  asegurarEsquemaCanonico(db);
  const filas = db.prepare(`
    SELECT canal,
      COUNT(*) + COALESCE(SUM(
        CASE WHEN respuesta IS NOT NULL AND trim(respuesta) <> '' THEN 1 ELSE 0 END
      ), 0) AS n,
      MAX(fecha_epoch_ms) AS ultimo
    FROM historial_turnos GROUP BY canal ORDER BY canal
  `).all();
  const out = { voz: 0, texto: 0, panel: 0, sistema: 0 };
  for (const fila of filas) out[fila.canal] = Number(fila.n) || 0;
  return out;
}

/** Resumen por turnos lógicos, no por filas físicas de entrada/respuesta. */
function resumenTurnos(db) {
  asegurarEsquemaCanonico(db);
  const filas = db.prepare(`
    SELECT * FROM historial_turnos
    ORDER BY fecha_epoch_ms ASC, id ASC
  `).all();
  const grupos = agruparFilasTurnos(filas);
  const out = { voz: 0, texto: 0, panel: 0, sistema: 0, total: grupos.length };
  for (const grupo of grupos) {
    if (Object.hasOwn(out, grupo.canal)) out[grupo.canal] += 1;
  }
  return out;
}

module.exports = {
  asegurarEsquemaCanonico, estaActivo, registrarTurno, obtenerTurnos,
  obtenerTurnosAgrupados, eliminarTurnos, eliminarTurno, cargarParaVoz,
  resumen, resumenTurnos,
};

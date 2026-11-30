// ============================================================
// EJECUTOR DE ACCIONES PARA RUTINAS
// ------------------------------------------------------------
// Reutiliza las mismas acciones del catálogo que la voz, sin abrir
// puertos ni depender de que vexIA esté levantada: una rutina llama
// directamente a los módulos compartidos. Las acciones de plugin
// usan el servicio inyectado; las órdenes heredadas usan `exec`
// con timeout y shell desactivado siempre que es posible.
// ============================================================
"use strict";

const path = require("node:path");
const { exec, spawn } = require("node:child_process");

const ROOT = path.join(__dirname, "..", "..");
const crearTraductor = require(path.join(ROOT, "database", "i18n-db"));
const i18nAcciones = require(path.join(ROOT, "database", "i18n-acciones"));
const { resolverCanonico } = require(path.join(ROOT, "apps", "engine", "vexi", "routes", "actions"));
const organizacion = require(path.join(ROOT, "private", "organizacion", "recordatorios"));
const consultas = require(path.join(ROOT, "private", "organizacion", "consultas"));
const geografia = require(path.join(ROOT, "private", "organizacion", "geografia"));
const memoria = require(path.join(ROOT, "private", "inteligencia", "memoria"));
const contactos = require(path.join(ROOT, "private", "inteligencia", "contactos"));
const historial = require(path.join(ROOT, "private", "inteligencia", "historial"));
const buscador = require(path.join(ROOT, "private", "inteligencia", "buscador"));
const seguridad = require(path.join(ROOT, "private", "seguridad", "comandos-riesgo"));
const modoJuego = require("./modo-juego");
const rutinas = require("./rutinas");

function conTimeout(promesa, ms, etiqueta, alVencer) {
  let temporizador;
  const reloj = new Promise((_resolve, reject) => {
    temporizador = setTimeout(() => {
      reject(new Error(`Tiempo de espera agotado (${ms} ms) ejecutando ${etiqueta}`));
      if (typeof alVencer === "function") alVencer();
    }, ms);
  });
  return Promise.race([Promise.resolve(promesa), reloj])
    .finally(() => clearTimeout(temporizador));
}

function ejecutarComando(runner, comando, opciones, espera = {}) {
  const { esperarProceso = true, graciaMs = 1200 } = espera;
  return new Promise((resolve, reject) => {
    let terminado = false;
    let gracia;
    const finalizar = (error) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(gracia);
      if (error) reject(error instanceof Error ? error : new Error(String(error)));
      else resolve();
    };
    if (!esperarProceso) gracia = setTimeout(() => finalizar(), graciaMs);
    let resultado;
    try {
      resultado = runner(comando, opciones, finalizar);
    } catch (error) {
      finalizar(error);
      return;
    }
    if (resultado && typeof resultado.then === "function") {
      resultado.then((valor) => {
        if (valor === false || valor?.ok === false) {
          finalizar(new Error(valor.error || "El comando devolvió fallo"));
        } else {
          finalizar();
        }
      }, finalizar);
    }
  });
}

function textoDe(resultado, defecto) {
  return resultado?.respuesta || resultado?.mensaje || resultado?.error || defecto || "Listo.";
}

/** Abre una URL sin shell:true: explorer.exe en Windows, open/xdg en otros. */
function abrirUrl(url, opciones) {
  if (opciones.exec) {
    return new Promise((resolve) => {
      opciones.exec(url, { timeout: 15000, windowsHide: true }, () => resolve());
    });
  }
  const comando = process.platform === "win32" ? "explorer.exe"
    : process.platform === "darwin" ? "open" : "xdg-open";
  return new Promise((resolve, reject) => {
    const hijo = spawn(comando, [url], { shell: false, windowsHide: true, detached: true, stdio: "ignore" });
    hijo.once("error", reject);
    hijo.once("spawn", () => {
      if (typeof hijo.unref === "function") hijo.unref();
      resolve();
    });
  });
}

async function ejecutarAccion(db, nombre, parametros = {}, opciones = {}) {
  const t = crearTraductor(db);
  const canonico = resolverCanonico(db, nombre);
  if (!canonico) return { ok: false, error: `Acción "${nombre}" no encontrada` };
  const fila = db.prepare(`
    SELECT comando, confirmacion_voz, confirmacion_voz_i18n FROM acciones
    WHERE nombre_accion = ? AND activa = 1
  `).get(canonico);
  if (!fila?.comando) {
    return { ok: false, error: `La acción "${canonico}" no tiene comando` };
  }

  // El llamado a la acción sigue al idioma activo, no al idioma con el que
  // se creó la rutina. Las columnas *_i18n son la fuente, con fallback a la
  // columna legacy (que también se sincroniza al cambiar IDIOMA).
  const idioma = i18nAcciones.idiomaActivo(db);

  // Voz, panel y rutinas deben resolver la misma zona horaria.
  try {
    require(path.join(ROOT, "private", "organizacion", "fechas"))
      .aplicarZonaConfigurada(geografia.leerConfig(db).zona);
  } catch (_) {
    // Si la tabla de geografía aún no existe, se conserva la zona local.
  }
  const ahora = parametros.ahora == null ? undefined : Number(parametros.ahora);
  const confirmacion = () =>
    i18nAcciones.textoAccion(fila, "confirmacion_voz", idioma) || "Listo.";

  const comando = fila.comando;
  const texto = String(parametros.texto || "").trim();

  // Mis Finanzas: una rutina puede CONSULTAR, pero nunca autoaprobar una
  // escritura. No hay "sí" del usuario en un disparo automático, así que
  // los movimientos, pagos y metas se hacen sólo por voz o desde el panel.
  if (comando.startsWith("finanzas:")) {
    const accionesFinanzas = require(path.join(ROOT, "private", "finanzas", "acciones-voz"));
    if (accionesFinanzas.ESCRITURA.has(canonico)) {
      return {
        ok: false,
        error: `La rutina no puede modificar Mis Finanzas sin confirmación del usuario. Usa la voz o el panel.`,
      };
    }
    const resultado = await accionesFinanzas.manejar(db, {
      accion: canonico,
      comando,
      parametros,
      texto,
      origen: "rutina",
      confirmado: false,
      ahora,
      lang: idioma,
    });
    return {
      ok: resultado.ok !== false,
      respuesta: resultado.respuesta || resultado.error || resultado.pregunta || "",
      finanzas: resultado.datos || null,
    };
  }

  // Tareas: los comandos son simbólicos y NUNCA deben llegar al shell. Una
  // rutina puede consultar, pero no crear, editar ni borrar sin confirmación.
  if (/^(?:tareas|espacio|tarea):/.test(comando)) {
    const accionesTareas = require(path.join(ROOT, "private", "tareas", "acciones-voz"));
    const nombreTarea = accionesTareas.POR_COMANDO.get(comando) || canonico;
    if (!accionesTareas.ACCIONES_TAREAS.has(nombreTarea)) {
      return { ok: false, error: `Acción de tareas no soportada: ${comando}` };
    }
    if (accionesTareas.ESCRITURA.has(nombreTarea)) {
      return {
        ok: false,
        error: `La rutina no puede modificar Tareas sin confirmación del usuario. Usa la voz o el panel.`,
      };
    }
    const resultado = await accionesTareas.manejar(db, {
      accion: nombreTarea,
      comando,
      parametros,
      texto,
      origen: "rutina",
      confirmado: false,
      ahora,
      lang: idioma,
    });
    return {
      ok: resultado.ok !== false,
      respuesta: resultado.respuesta || resultado.error || resultado.pregunta || "",
      tareas: resultado.datos || null,
    };
  }

  if (comando === "nota:crear") {
    if (!texto) return { ok: false, error: "Falta el contenido de la nota" };
    const creada = organizacion.crearNota(db, { contenido: texto, titulo: parametros.titulo });
    return { ok: creada.ok, respuesta: textoDe(creada), nota: creada.nota };
  }

  if (comando === "recordatorio:crear") {
    const creado = organizacion.crearRecordatorioDesdeTexto(db, {
      texto: parametros.texto || parametros.cuando || "",
      titulo: parametros.titulo,
      origen: "sistema",
      idioma,
      ahora,
    });
    return {
      ok: creado.ok,
      respuesta: creado.mensaje || creado.pregunta || creado.error,
      recordatorio: creado.recordatorio,
    };
  }

  if (comando === "organizacion:mi-dia") {
    const dia = organizacion.obtenerMiDia(db, ahora);
    const proximos = dia.proximos.slice(0, 3).map((r) => `${r.titulo} (${r.hora_local})`);
    const partes = [t("voz.org.midia", {
      notas: dia.resumen.notas, proximos: dia.resumen.proximos,
    })];
    if (dia.vencidos.length) {
      partes.push(t("voz.org.midia.vencidos", { cantidad: dia.vencidos.length }));
    }
    if (proximos.length) {
      partes.push(t("voz.org.midia.proximos", { lista: proximos.join(", ") }));
    }
    const textoRango = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/\b(?:de|por)\s+la\s+manana\b/g, " ");
    if (/\b(hoy|ayer|anteayer|manana|semana|fin\s+de\s+semana|mes|today|yesterday|tomorrow|week|weekend|month)\b/i.test(textoRango)
      || consultas.esRangoFecha(texto, parametros.ahora, idioma)) {
      const respondido = consultas.responderConsulta(db, {
        tipo: "agenda", texto, parametros, idioma, ahora: parametros.ahora,
      });
      partes.push(respondido.respuesta);
      return {
        ok: true, respuesta: partes.join(" "), rango: respondido.rango,
        agenda: respondido.items, mi_dia: dia,
      };
    }
    return { ok: true, respuesta: partes.join(" "), mi_dia: dia };
  }

  if (comando === "modo:xbox:activar" || comando === "modo:xbox:desactivar") {
    const resultado = comando === "modo:xbox:activar"
      ? modoJuego.activar(db, idioma)
      : modoJuego.desactivar(db, idioma);
    return { ok: resultado.ok, respuesta: resultado.respuesta || resultado.error, modo_juego: resultado.activo };
  }

  if (comando === "agenda:crear" || comando === "alerta:crear") {
    if (!texto && !parametros.titulo) {
      return { ok: false, error: t("voz.org.pregunta.titulo") };
    }
    const creado = consultas.crearEvento(db, {
      texto,
      titulo: parametros.titulo,
      fecha_local: parametros.fecha_local,
      hora_local: parametros.hora_local,
      descripcion: parametros.descripcion,
      categoria: comando === "alerta:crear" ? "alerta" : parametros.categoria,
      alerta: comando === "alerta:crear",
      recurrencia: parametros.recurrencia,
      idioma,
      ahora,
    });
    return {
      ok: creado.ok,
      respuesta: creado.respuesta || creado.pregunta,
      evento: creado.evento,
    };
  }

  if (["organizacion:agenda", "organizacion:notas", "organizacion:recordatorios"].includes(comando)) {
    const tipo = comando === "organizacion:notas" ? "notas"
      : (comando === "organizacion:recordatorios" ? "recordatorios" : "agenda");
    const respondido = consultas.responderConsulta(db, {
      tipo, texto, parametros, idioma, ahora: parametros.ahora,
    });
    return {
      ok: true,
      respuesta: respondido.respuesta,
      rango: respondido.rango,
      agenda: tipo === "agenda" ? respondido.items : undefined,
      notas: tipo === "notas" ? respondido.items : undefined,
      recordatorios: tipo === "recordatorios" ? respondido.items : undefined,
    };
  }

  if (["recordatorio:cancelar", "agenda:cancelar", "nota:borrar"].includes(comando)) {
    const textoSeleccion = String(parametros.texto || texto).replace(
      /^\s*(?:cancela|cancelar|borra|borrar|elimina|eliminar|quita|quitar|cancel|delete|remove|erase)\s+(?:el|la|los|las|my|the|mi)?\s*(?:recordatorio|reminder|cita|appointment|meeting|reunion|nota|note)?\s*(?:de|sobre|con|about|with|para|for)?\s*:?\s*/i,
      ""
    ).trim();
    const opciones = {
      id: parametros.id, texto: textoSeleccion, idioma,
    };
    const resultado = comando === "recordatorio:cancelar"
      ? consultas.cancelarRecordatorio(db, opciones)
      : (comando === "agenda:cancelar"
        ? consultas.cancelarEvento(db, opciones)
        : consultas.borrarNota(db, opciones));
    return {
      ok: resultado.ok,
      respuesta: resultado.respuesta || resultado.pregunta,
      recordatorio: resultado.recordatorio,
      evento: resultado.evento,
      nota: resultado.nota,
    };
  }

  if (comando === "memoria:recordar") {
    const guardado = memoria.crearDesdeTexto(db, {
      texto, clave: parametros.clave, valor: parametros.valor, origen: "sistema",
    });
    return { ok: guardado.ok, respuesta: textoDe(guardado), recuerdo: guardado.recuerdo };
  }

  if (comando === "memoria:consultar") {
    const respondido = memoria.responderConsulta(db, texto);
    return { ok: true, respuesta: respondido.respuesta, recuerdos: respondido.recuerdos };
  }

  if (comando === "memoria:olvidar") {
    const id = parametros.id ||
      (parametros.clave
        ? (db.prepare("SELECT id FROM memoria WHERE activo = 1 AND clave = ?").get(parametros.clave) || {}).id
        : null);
    if (!id) return { ok: false, error: "Falta la clave a olvidar" };
    const olvidado = memoria.olvidarRecuerdo(db, id);
    return { ok: olvidado.ok, respuesta: olvidado.ok ? "Recuerdo olvidado." : "No encontré ese recuerdo." };
  }

  if (comando === "contacto:guardar") {
    const guardado = contactos.crearDesdeTexto(db, {
      texto, nombre: parametros.nombre, telefono: parametros.telefono,
      email: parametros.email, origen: "sistema",
    });
    return { ok: guardado.ok, respuesta: textoDe(guardado), contacto: guardado.contacto };
  }

  if (comando === "buscador:todo") {
    const resultados = buscador.buscar(db, texto);
    return {
      ok: true,
      respuesta: resultados.length
        ? `Encontré ${resultados.length} resultado(s).`
        : "No encontré resultados.",
      resultados,
    };
  }

  if (comando === "historial:ver") {
    const turnos = historial.obtenerTurnos(db, { limite: 5 });
    return { ok: true, respuesta: `Hay ${turnos.length} turnos guardados.`, turnos };
  }

  if (comando === "rutina:crear") {
    const creada = rutinas.crearDesdeTexto(db, texto, "sistema");
    return { ok: creada.ok, respuesta: textoDe(creada), rutina: creada.rutina };
  }

  if (comando === "rutina:ver") {
    return { ok: true, respuesta: rutinas.responderConsulta(db, texto), rutinas: rutinas.listarRutinas(db) };
  }

  if (comando === "rutina:ejecutar") {
    return {
      ok: true,
      respuesta: "La ejecución de rutinas se gestiona desde el programador.",
      rutinas: rutinas.listarRutinas(db),
    };
  }

  if (comando === "buscar:cerca") {
    const config = geografia.leerConfig(db);
    if (!config.tiene_ubicacion) {
      return {
        ok: false,
        error: t("backend.err.geo.sin_ubicacion"),
      };
    }
    const consulta = parametros.texto || parametros.query || parametros.que || t("backend.geo.consulta_defecto");
    const url = geografia.urlMapas(config, consulta);
    try {
      await abrirUrl(url, opciones);
      return {
        ok: true,
        respuesta: config.nombre
          ? t("backend.geo.maps_abierto_lugar", { lugar: config.nombre })
          : t("backend.geo.maps_abierto"),
        url,
      };
    } catch (error) {
      return { ok: false, error: t("backend.err.geo.abrir_maps", { detalle: error.message }), url };
    }
  }

  if (comando === "hora:actual") {
    const config = geografia.leerConfig(db);
    const hora = geografia.horaEnZona(config.zona, Date.now());
    return {
      ok: true,
      respuesta: t("backend.geo.hora_respuesta", {
        hora: hora.hora_local,
        fecha: hora.fecha_local,
        zona: hora.zona,
      }),
      hora,
    };
  }

  if (/^plugin:/.test(comando)) {
    const coincide = /^plugin:([a-z0-9][a-z0-9_-]{0,63}):([a-zA-Z][a-zA-Z0-9_.:-]{0,79})$/.exec(comando);
    if (!coincide) return { ok: false, error: "Comando de plugin inválido" };
    const servicio = opciones.pluginService;
    if (!servicio) return { ok: false, error: "Servicio de plugins no disponible para rutinas" };
    const info = servicio.parseComandoPlugin?.(comando) || {
      idPlugin: coincide[1], nombreAccionPlugin: coincide[2],
    };
    if (info.idPlugin !== coincide[1] || info.nombreAccionPlugin !== coincide[2]) {
      return { ok: false, error: "Comando de plugin inválido" };
    }
    const { modulo, error, finanzas, notificaciones } = servicio.cargarPlugin(info.idPlugin);
    if (error) return { ok: false, error };
    const accionesDeclaradas = Array.isArray(modulo?.acciones) ? modulo.acciones : null;
    if (accionesDeclaradas && accionesDeclaradas.length) {
      const nombres = accionesDeclaradas.map((a) =>
        typeof a === "string" ? a : (a?.nombre_accion || a?.id || a?.nombre)
      ).filter(Boolean);
      if (!nombres.includes(info.nombreAccionPlugin)) {
        return {
          ok: false,
          error: `El plugin "${info.idPlugin}" no declara la acción "${info.nombreAccionPlugin}".`,
        };
      }
    }
    const timeoutMs = Math.max(
      1000, Number(opciones.timeoutPluginMs) || 15000
    );
    const controlador = new AbortController();
    const paramsPlugin = {
      ...parametros,
      config: servicio.obtenerConfigPlugin(info.idPlugin),
      lang: idioma,
      senal: controlador.signal,
      signal: controlador.signal,
    };
    // Las rutinas tampoco pueden inyectar credenciales en un plugin.
    for (const clave of Object.keys(paramsPlugin)) {
      if (/api_?key|token|secret|password/i.test(clave)) delete paramsPlugin[clave];
    }
    if (typeof servicio.obtenerProveedoresConRoles === "function") {
      paramsPlugin.proveedores_ia = seguridad.sanitizarProveedoresParaPlugin(
        servicio.obtenerProveedoresConRoles()
      );
    }
    if (typeof servicio.obtenerProveedorIntencion === "function") {
      paramsPlugin.proveedor_intencion = seguridad.sanitizarProveedoresParaPlugin(
        servicio.obtenerProveedorIntencion()
      );
    }
    // Misma regla que la voz: la fachada financiera viaja sólo si el plugin
    // declaró uno de los dos permisos. Se agrega después del filtrado de
    // credenciales para que nadie pueda quitarla por nombre de clave.
    if (finanzas?.puedeLeer === true || finanzas?.puedeEscribir === true) {
      paramsPlugin.finanzas = finanzas;
    }
    if (notificaciones?.puedeNotificar === true) {
      paramsPlugin.notificaciones = notificaciones;
    }
    const resultado = await conTimeout(
      modulo.ejecutar(info.nombreAccionPlugin, paramsPlugin),
      timeoutMs,
      `plugin ${info.idPlugin}:${info.nombreAccionPlugin}`,
      () => controlador.abort()
    );
    const respuesta = typeof resultado === "string" ? resultado : resultado?.respuesta;
    return { ok: true, respuesta: respuesta || confirmacion() };
  }

  if (seguridad.comandoPeligroso(comando)) {
    return {
      ok: false,
      error: "Esta rutina contiene una orden del sistema no permitida.",
    };
  }

  const runner = opciones.exec || exec;
  const timeoutMs = Math.max(1000, Number(opciones.timeoutMs) || 15000);
  try {
    await ejecutarComando(runner, comando, { timeout: timeoutMs, windowsHide: true }, {
      esperarProceso: !/^\s*start\s/i.test(comando),
      graciaMs: 1200,
    });
  } catch (error) {
    console.error(`[rutinas] Error ejecutando "${canonico}":`, error.message);
    return {
      ok: false,
      error: `No se pudo ejecutar "${canonico}": ${error.message}`,
    };
  }
  return { ok: true, respuesta: confirmacion() };
}

module.exports = { ejecutarAccion };

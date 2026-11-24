"use strict";
const path = require("node:path");
const fs = require("node:fs");
const rutas = require(path.join(__dirname, "..", "..", "..", "..", "rutas"));
const defaults = require(path.join(__dirname, "..", "..", "..", "..", "config-defaults"));
const organizacion = require(path.join(__dirname, "..", "..", "..", "..", "private", "organizacion", "recordatorios"));
const consultas = require(path.join(__dirname, "..", "..", "..", "..", "private", "organizacion", "consultas"));
const fechas = require(path.join(__dirname, "..", "..", "..", "..", "private", "organizacion", "fechas"));
const i18n = require(path.join(__dirname, "..", "..", "..", "..", "database", "i18n-backend"));
const memoria = require(path.join(__dirname, "..", "..", "..", "..", "private", "inteligencia", "memoria"));
const contactos = require(path.join(__dirname, "..", "..", "..", "..", "private", "inteligencia", "contactos"));
const historial = require(path.join(__dirname, "..", "..", "..", "..", "private", "inteligencia", "historial"));
const buscador = require(path.join(__dirname, "..", "..", "..", "..", "private", "inteligencia", "buscador"));
const seguridad = require(path.join(__dirname, "..", "..", "..", "..", "private", "seguridad", "comandos-riesgo"));
const rutinas = require(path.join(__dirname, "..", "..", "..", "..", "private", "automatizacion", "rutinas"));
const modoJuego = require(path.join(__dirname, "..", "..", "..", "..", "private", "automatizacion", "modo-juego"));

// ------------------------------------------------------------
// Resolver nombre de acción (acepta canónico o alias i18n)
// ------------------------------------------------------------
// Un plugin de terceros puede colgarse esperando red. La acción debe
// devolver una respuesta aunque el módulo nunca resuelva.
function conTimeout(promesa, ms, etiqueta, alVencer) {
  let temporizador;
  const reloj = new Promise((_resolve, reject) => {
    temporizador = setTimeout(() => {
      // Primero rechazamos: si el plugin resuelve su promesa dentro del
      // listener de `abort`, un resolve anterior ganaría la carrera y la
      // acción se reportaría como exitosa aunque haya vencido el plazo.
      reject(new Error(`Tiempo de espera agotado (${ms} ms) ejecutando ${etiqueta}`));
      // Algunos plugins aceptan AbortSignal: les avisamos para que cierren
      // sockets y temporizadores propios.
      if (typeof alVencer === "function") alVencer();
    }, ms);
  });
  return Promise.race([Promise.resolve(promesa), reloj])
    .finally(() => clearTimeout(temporizador));
}

/**
 * `exec` avisa del fallo por callback, pero los tests y algunos adaptadores
 * inyectan una promesa. Esperamos ambas formas y NO reportamos éxito si el
 * proceso terminó con error: antes se respondía `ok:true` aunque el comando
 * hubiera fallado.
 */
function ejecutarComando(exec, comando, opciones, espera = {}) {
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
    // `start app.exe` lanza una GUI que mantiene abiertos los pipes del
    // proceso: esperar a que termine puede bloquear la voz 15 s. Le damos
    // una gracia corta para detectar fallos inmediatos y respondemos.
    if (!esperarProceso) gracia = setTimeout(() => finalizar(), graciaMs);
    let resultado;
    try {
      resultado = exec(comando, opciones, finalizar);
    } catch (error) {
      finalizar(error);
      return;
    }
    if (resultado && typeof resultado.then === "function") {
      resultado.then((valor) => {
        if (valor === false || valor?.ok === false) {
          finalizar(new Error(valor.error || valor.mensaje || "El comando devolvió fallo"));
        } else {
          finalizar();
        }
      }, finalizar);
    }
  });
}

function limpiarPrefijoNota(texto) {
  return String(texto || "").replace(
    /^\s*(?:vexi\s*,?\s*)?(?:toma nota(?: de)?|guarda esta nota(?: de)?|anota|apunta|nota|take a note|note down|save this note|write down|remember that)\s*:?\s*/i,
    ""
  ).trim();
}

function t(clave, params, idioma) {
  return i18n.t(clave, params || {}, idioma === "en" ? "en" : "es");
}

function cuerpoTexto(req) {
  return String(
    req.body?.parametros?.texto || req.body?.texto || req.body?.text || ""
  ).trim();
}

// Quita el verbo de la orden para quedarse con el objeto buscado.
function textoDeSeleccion(texto) {
  return String(texto || "").replace(
    /^\s*(?:vexi\s*,?\s*)?(?:cancela|cancelar|borra|borrar|elimina|eliminar|quita|quitar|no\s+me\s+recuerdes|don'?t\s+remind\s+me|delete|remove|cancel|erase)\s+(?:el|la|los|las|my|the|mi|esa|ese)?\s*(?:recordatorio|reminder|cita|appointment|meeting|reuni[oó]n|nota|note)?\s*(?:de|sobre|con|about|with|para|for|on)?\s*:?\s*/i,
    ""
  ).trim();
}

function tieneRangoTemporal(texto, idioma, ahora) {
  const normalizado = String(texto || "").toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const sinFranja = normalizado.replace(/\b(?:de|por)\s+la\s+manana\b/g, " ");
  return /\b(hoy|ayer|anteayer|manana|semana|fin\s+de\s+semana|mes|today|yesterday|tomorrow|week|weekend|month)\b/.test(sinFranja)
    || consultas.esRangoFecha(texto, ahora, idioma);
}

function resolverCanonico(db, nombreRecibido) {
  // 1. Directo (canónico)
  const directo = db.prepare(`
    SELECT nombre_accion FROM acciones
    WHERE nombre_accion = ? AND activa = 1
  `).get(nombreRecibido);
  if (directo) return directo.nombre_accion;

  // 2. Buscar en nombre_accion_i18n
  const todas = db.prepare(`
    SELECT nombre_accion, nombre_accion_i18n FROM acciones WHERE activa = 1
  `).all();
  for (const a of todas) {
    if (!a.nombre_accion_i18n) continue;
    try {
      const obj = JSON.parse(a.nombre_accion_i18n);
      if (Object.values(obj).includes(nombreRecibido)) {
        return a.nombre_accion;
      }
    } catch { /* JSON roto: ignorar */ }
  }
  return null;
}

// ------------------------------------------------------------
// Confirmación por idioma
// ------------------------------------------------------------
function _confirmacionAccion(fila, idioma) {
  if (fila.confirmacion_voz_i18n) {
    try {
      const obj = JSON.parse(fila.confirmacion_voz_i18n);
      const val = obj[idioma] || obj.es;
      if (val && String(val).trim()) return String(val).trim();
    } catch { /* JSON roto */ }
  }
  return (fila.confirmacion_voz && String(fila.confirmacion_voz).trim()) || null;
}

/**
 * El servicio de agentes (puerto configurable) exige un token por arranque que vive en
 * data/agentes/agents.token. El panel también lo lee; vexIA debe hacerlo
 * igual, si no el flujo de "ejecutar agente" (incluida la voz) recibe 401.
 */
function _headersAgentes() {
  try {
    const token = fs.readFileSync(
      path.join(rutas.AGENTS_DATA_DIR, "agents.token"),
      "utf8"
    ).trim();
    return {
      "Content-Type": "application/json",
      ...(token ? { "x-vexi-token": token } : {}),
    };
  } catch {
    return { "Content-Type": "application/json" };
  }
}

function registerActionRoutes(app, {
  db,
  exec,
  cargarPlugin,
  parseComandoPlugin,
  obtenerConfigPlugin,
  obtenerProveedoresConRoles,
  obtenerProveedorIntencion,
  getConfig,
  ejecutarAccion,
}) {
  app.post("/accion/:nombre", async (req, res) => {
    const nombreRecibido = req.params.nombre;
    const canonico = resolverCanonico(db, nombreRecibido);

    if (!canonico) {
      return res.status(404).json({
        ok: false,
        error: `Acción "${nombreRecibido}" no encontrada`,
      });
    }

    const fila = db.prepare(`
      SELECT comando, confirmacion_voz, confirmacion_voz_i18n FROM acciones
      WHERE nombre_accion = ? AND activa = 1
    `).get(canonico);

    if (!fila) {
      return res.status(404).json({ ok: false, error: `Acción "${canonico}" no encontrada` });
    }

    const lang = (typeof getConfig === "function" ? getConfig("IDIOMA", "es") : "es") || "es";

    // El panel aplica ZONA_HORARIA al arrancar; voz corre en otro proceso.
    if (typeof getConfig === "function") {
      fechas.aplicarZonaConfigurada(getConfig("ZONA_HORARIA", "auto"));
    }

    // ------------------------------------------------------------
    // Acción especial: disparar una tarea de agente.
    // El proveedor de IA solo propone; el servicio de agentes ejecuta.
    // ------------------------------------------------------------
    if (canonico === "ejecutar_agente") {
      const langAgente = (typeof getConfig === "function" ? getConfig("IDIOMA", "es") : "es") || "es";
      const confirmAgente = _confirmacionAccion(fila, langAgente)
        || (typeof getConfig === "function" ? getConfig("ACCION_CONFIRMACION_DEFAULT", "Listo.") : "Listo.");
      const parametros = req.body?.parametros || {};
      const agentePedido = String(parametros.agente || req.body?.agente || "").trim();
      const objetivo = String(
        parametros.objetivo || req.body?.objetivo || req.body?.texto || req.body?.pregunta || ""
      ).trim();

      if (!agentePedido || !objetivo) {
        return res.status(400).json({
          ok: false,
          error: "Faltan 'agente' y 'objetivo' para ejecutar la tarea.",
        });
      }

      const puerto = Number(
        (typeof getConfig === "function"
          ? getConfig("AGENTES_PORT", defaults.ports.AGENTES_PORT)
          : defaults.ports.AGENTES_PORT)
      ) || defaults.ports.AGENTES_PORT;
      const base = rutas.urlLocal(puerto);

      try {
        const lista = await (await fetch(`${base}/agentes`, {
          headers: _headersAgentes(),
        })).json();
        const agente = (lista.agentes || []).find(
          (a) => a.nombre === agentePedido || String(a.id) === agentePedido
        );
        if (!agente) {
          return res.status(404).json({ ok: false, error: `No existe el agente "${agentePedido}".` });
        }
        if (!agente.activo) {
          return res.status(409).json({ ok: false, error: `El agente "${agente.nombre}" está inactivo.` });
        }
        if (req.body?.origen === "voz" && !agente.iniciable_por_voz) {
          return res.status(403).json({
            ok: false,
            error: `El agente "${agente.nombre}" no está habilitado para iniciarse por voz.`,
          });
        }

        const r = await fetch(`${base}/tareas`, {
          method: "POST",
          headers: _headersAgentes(),
          body: JSON.stringify({ agente_id: agente.id, objetivo }),
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) {
          return res.status(502).json({ ok: false, error: data.error || `HTTP ${r.status}` });
        }
        return res.json({ ok: true, respuesta: confirmAgente, tarea: data.tarea });
      } catch (e) {
        return res.status(503).json({
          ok: false,
          error: `El servicio de agentes no está disponible: ${e.message}`,
        });
      }
    }

    // ------------------------------------------------------------
    // Organización esencial: notas, recordatorios y «Mi día».
    // Comparten la BD del panel: lo creado por voz aparece en el panel
    // y lo creado en el panel se puede consultar por texto o voz.
    // ------------------------------------------------------------
    if (canonico === "crear_nota") {
      const parametros = req.body?.parametros || {};
      const contenido = limpiarPrefijoNota(parametros.texto || req.body?.texto || req.body?.text);
      if (!contenido) {
        const pregunta = t("voz.org.pregunta.nota", {}, lang);
        return res.status(400).json({ ok: false, error: pregunta, pregunta });
      }
      const creada = organizacion.crearNota(db, {
        contenido,
        titulo: parametros.titulo,
        categoria: parametros.categoria,
      });
      if (!creada.ok) return res.status(400).json({ ok: false, error: creada.error });
      const respuesta = t("org.nota.guardada", {}, lang);
      return res.json({ ok: true, respuesta, nota: creada.nota });
    }

    if (canonico === "crear_recordatorio") {
      const parametros = req.body?.parametros || {};
      const contenido = String(parametros.texto || parametros.titulo || "").trim();
      const cuando = String(parametros.cuando || "").trim();
      const textoCrudo = String(req.body?.texto || req.body?.text || "").trim();
      if (!contenido && !cuando && !textoCrudo) {
        const pregunta = t("voz.org.pregunta.recordatorio", {}, lang);
        return res.status(400).json({ ok: false, error: pregunta, pregunta });
      }
      const textoCompleto = cuando ? `${cuando} ${contenido || textoCrudo}` : (contenido || textoCrudo);
      const parseoRecordatorio = fechas.parsearExpresionFecha(textoCompleto, req.body?.ahora);
      const creado = organizacion.crearRecordatorioDesdeTexto(db, {
        texto: textoCompleto,
        // Si el texto aún lleva la fecha, dejar que el parser extraiga el
        // título limpio en vez de guardar "mañana a las 10 llamar a Juan".
        titulo: parseoRecordatorio.ok ? null : (contenido || null),
        origen: req.body?.origen === "voz" ? "voz" : "texto",
        idioma: lang,
        ahora: req.body?.ahora,
      });
      if (!creado.ok) {
        return res.status(400).json({
          ok: false,
          error: creado.pregunta || t("err.no_existe_recordatorio", {}, lang),
          pregunta: creado.pregunta || null,
        });
      }
      return res.json({
        ok: true,
        respuesta: creado.mensaje,
        recordatorio: creado.recordatorio,
      });
    }

    if (canonico === "ver_mi_dia") {
      const texto = cuerpoTexto(req);
      const dia = organizacion.obtenerMiDia(db, req.body?.ahora);
      const proximos = dia.proximos.slice(0, 3).map((r) => `${r.titulo} (${r.hora_local})`);
      const partes = [t("voz.org.midia", {
        notas: dia.resumen.notas, proximos: dia.resumen.proximos,
      }, lang)];
      if (dia.vencidos.length) {
        partes.push(t("voz.org.midia.vencidos", { cantidad: dia.vencidos.length }, lang));
      }
      if (proximos.length) {
        partes.push(t("voz.org.midia.proximos", { lista: proximos.join(", ") }, lang));
      }
      if (tieneRangoTemporal(texto, lang, req.body?.ahora)) {
        const respuesta = consultas.responderConsulta(db, {
          tipo: "agenda", texto, idioma: lang, ahora: req.body?.ahora,
        });
        partes.push(respuesta.respuesta);
        return res.json({
          ok: true,
          respuesta: partes.join(" "),
          rango: respuesta.rango,
          agenda: respuesta.items,
          mi_dia: dia,
        });
      }
      return res.json({ ok: true, respuesta: partes.join(" "), mi_dia: dia });
    }

    if (canonico === "modo_xbox" || canonico === "salir_modo_xbox") {
      const resultado = canonico === "modo_xbox"
        ? modoJuego.activar(db, lang)
        : modoJuego.desactivar(db, lang);
      if (!resultado.ok) return res.status(400).json(resultado);
      return res.json({
        ok: true,
        respuesta: resultado.respuesta,
        modo_juego: resultado.activo,
      });
    }

    if (canonico === "agendar_cita" || canonico === "crear_alerta") {
      const parametros = req.body?.parametros || {};
      const texto = cuerpoTexto(req);
      if (!texto && !parametros.titulo) {
        const pregunta = t("voz.org.pregunta.titulo", {}, lang);
        return res.status(400).json({ ok: false, error: pregunta, pregunta });
      }
      const creado = consultas.crearEvento(db, {
        texto,
        titulo: parametros.titulo,
        fecha_local: parametros.fecha_local,
        hora_local: parametros.hora_local,
        descripcion: parametros.descripcion,
        categoria: canonico === "crear_alerta" ? "alerta" : parametros.categoria,
        alerta: canonico === "crear_alerta",
        recurrencia: parametros.recurrencia,
        idioma: lang,
        ahora: req.body?.ahora,
      });
      if (!creado.ok) {
        return res.status(400).json({
          ok: false, error: creado.pregunta, pregunta: creado.pregunta,
        });
      }
      return res.json({
        ok: true, respuesta: creado.respuesta, evento: creado.evento,
      });
    }

    if (["consultar_agenda", "consultar_notas", "consultar_recordatorios"].includes(canonico)) {
      const tipo = canonico === "consultar_notas" ? "notas"
        : (canonico === "consultar_recordatorios" ? "recordatorios" : "agenda");
      const respuesta = consultas.responderConsulta(db, {
        tipo,
        texto: cuerpoTexto(req),
        parametros: req.body?.parametros || {},
        idioma: lang,
        ahora: req.body?.ahora,
      });
      return res.json({
        ok: true,
        respuesta: respuesta.respuesta,
        rango: respuesta.rango,
        agenda: tipo === "agenda" ? respuesta.items : undefined,
        notas: tipo === "notas" ? respuesta.items : undefined,
        recordatorios: tipo === "recordatorios" ? respuesta.items : undefined,
      });
    }

    if (["cancelar_recordatorio", "cancelar_cita", "borrar_nota"].includes(canonico)) {
      const parametros = req.body?.parametros || {};
      const texto = textoDeSeleccion(parametros.texto || cuerpoTexto(req));
      const opciones = { id: parametros.id || req.body?.id, texto, idioma: lang };
      const resultado = canonico === "cancelar_recordatorio"
        ? consultas.cancelarRecordatorio(db, opciones)
        : (canonico === "cancelar_cita"
          ? consultas.cancelarEvento(db, opciones)
          : consultas.borrarNota(db, opciones));
      if (!resultado.ok && (resultado.pregunta || resultado.respuesta)) {
        return res.status(400).json({
          ok: false,
          error: resultado.respuesta || resultado.pregunta,
          pregunta: resultado.pregunta || null,
        });
      }
      return res.json({
        ok: resultado.ok,
        respuesta: resultado.respuesta,
        ...(resultado.recordatorio ? { recordatorio: resultado.recordatorio } : {}),
        ...(resultado.evento ? { evento: resultado.evento } : {}),
        ...(resultado.nota ? { nota: resultado.nota } : {}),
      });
    }

    // ------------------------------------------------------------
    // Geografía: hora exacta y búsqueda cercana.
    // Sus comandos de catálogo ("hora:actual", "buscar:cerca") no son
    // ejecutables por exec(): delegar al ejecutor compartido, que ya
    // resuelve la zona con geografia.horaEnZona() y abre Maps sin shell.
    // ------------------------------------------------------------
    if (canonico === "consultar_hora" || canonico === "buscar_cerca") {
      if (typeof ejecutarAccion !== "function") {
        return res.status(503).json({ ok: false, error: "Ejecutor de acciones no disponible." });
      }
      const resultado = await ejecutarAccion({
        nombre: canonico,
        parametros: {
          ...(req.body?.parametros || {}),
          texto: req.body?.texto || req.body?.pregunta || "",
          origen: req.body?.origen === "voz" ? "voz" : "texto",
        },
      });
      if (!resultado?.ok) {
        return res.status(400).json({
          ok: false,
          error: resultado?.error || "No se pudo completar la acción.",
        });
      }
      const extra = {};
      if (resultado.hora) extra.hora = resultado.hora;
      if (resultado.url) extra.url = resultado.url;
      return res.json({ ok: true, respuesta: resultado.respuesta, ...extra });
    }

    // ------------------------------------------------------------
    // Fase 2 — inteligencia / memoria. Mismos datos que el panel.
    // ------------------------------------------------------------
    if (canonico === "recordar_dato") {
      const parametros = req.body?.parametros || {};
      const resultado = memoria.crearDesdeTexto(db, {
        texto: parametros.texto || req.body?.texto || "",
        clave: parametros.clave || req.body?.clave,
        valor: parametros.valor || req.body?.valor,
        categoria: parametros.categoria || req.body?.categoria,
        origen: "voz",
      });
      if (!resultado.ok) {
        if (resultado.requiereDatos) {
          return res.json({
            ok: true,
            requiereDatos: true,
            faltante: resultado.faltante,
            slots: resultado.slots || {},
            pregunta: resultado.pregunta,
            respuesta: resultado.pregunta,
          });
        }
        return res.status(400).json({
          ok: false, error: resultado.pregunta || "No pude guardar el recuerdo",
          pregunta: resultado.pregunta || null,
        });
      }
      return res.json({ ok: true, respuesta: resultado.respuesta, recuerdo: resultado.recuerdo });
    }

    if (canonico === "consultar_memoria") {
      const q = req.body?.parametros?.texto || req.body?.texto || "";
      const resultado = memoria.responderConsulta(db, q);
      return res.json({ ok: true, respuesta: resultado.respuesta, recuerdos: resultado.recuerdos });
    }

    if (canonico === "olvidar_dato") {
      const parametros = req.body?.parametros || {};
      const clave = String(parametros.clave || req.body?.clave || "").trim().toLowerCase();
      const id = parametros.id || req.body?.id ||
        (clave ? (db.prepare("SELECT id FROM memoria WHERE activo = 1 AND clave = ?").get(clave) || {}).id : null);
      if (!id) {
        return res.status(400).json({
          ok: false, error: "¿Qué dato quieres que olvide?",
          pregunta: "¿Qué dato quieres que olvide?",
        });
      }
      const resultado = memoria.olvidarRecuerdo(db, id);
      return res.json({
        ok: resultado.ok,
        respuesta: resultado.ok ? "De acuerdo, lo olvidé." : "No encontré ese recuerdo.",
      });
    }

    if (canonico === "guardar_contacto") {
      const parametros = req.body?.parametros || {};
      const resultado = contactos.crearDesdeTexto(db, {
        texto: parametros.texto || req.body?.texto || "",
        nombre: parametros.nombre || req.body?.nombre,
        telefono: parametros.telefono || req.body?.telefono,
        email: parametros.email || req.body?.email,
        origen: "voz",
      });
      if (!resultado.ok) {
        return res.status(400).json({
          ok: false, error: resultado.pregunta || "No pude guardar el contacto",
          pregunta: resultado.pregunta || null,
        });
      }
      return res.json({ ok: true, respuesta: resultado.mensaje, contacto: resultado.contacto });
    }

    if (canonico === "buscar_en_todo") {
      const q = req.body?.parametros?.texto || req.body?.texto || "";
      const resultados = buscador.buscar(db, q);
      if (!resultados.length) {
        return res.json({ ok: true, respuesta: "No encontré nada con esa búsqueda.", resultados: [] });
      }
      const respuesta = "Encontré " + resultados.length + " resultado(s). " +
        resultados.slice(0, 5).map((r) => `${r.titulo}: ${r.fragmento}`).join(" ");
      return res.json({ ok: true, respuesta, resultados });
    }

    if (canonico === "ver_historial") {
      const turnos = historial.obtenerTurnos(db, { canal: "voz", limite: 5 });
      if (!turnos.length) {
        return res.json({ ok: true, respuesta: "Aún no hay historial de voz guardado.", turnos: [] });
      }
      const respuesta = "Últimas frases: " +
        turnos.map((t) => `${t.rol === "user" ? "Dijiste" : "Dije"}: ${t.contenido}`).join(" ");
      return res.json({ ok: true, respuesta, turnos });
    }

    // ------------------------------------------------------------
    // Fase 4 — automatizaciones. Las rutinas se guardan en la misma BD
    // que consulta el panel; la voz puede crearlas, consultarlas y
    // lanzarlas sin duplicar ejecuciones.
    // ------------------------------------------------------------
    if (canonico === "crear_rutina") {
      const texto = String(
        req.body?.parametros?.texto || req.body?.texto || req.body?.text || ""
      ).trim();
      if (!texto) {
        return res.status(400).json({
          ok: false,
          error: "¿Qué rutina quieres crear?",
          pregunta: "¿Qué rutina quieres crear?",
        });
      }
      const creada = rutinas.crearDesdeTexto(
        db, texto, req.body?.origen === "voz" ? "voz" : "texto"
      );
      if (!creada.ok) return res.status(400).json({ ok: false, error: creada.error });
      const disparos = creada.rutina.disparadores
        .map((d) => `${d.tipo} ${d.valor}`).join(", ") || "manual";
      return res.json({
        ok: true,
        respuesta: `Rutina «${creada.rutina.nombre}» creada (${disparos}).`,
        rutina: creada.rutina,
      });
    }

    if (canonico === "ver_rutinas") {
      return res.json({
        ok: true,
        respuesta: rutinas.responderConsulta(db, req.body?.texto || ""),
        rutinas: rutinas.listarRutinas(db),
      });
    }

    if (canonico === "ejecutar_rutina") {
      const parametros = req.body?.parametros || {};
      const referencia = String(
        parametros.nombre || parametros.id || parametros.rutina || req.body?.nombre || ""
      ).trim().toLowerCase();
      const todas = rutinas.listarRutinas(db);
      const elegida = todas.find((r) =>
        String(r.id) === referencia || r.nombre.toLowerCase() === referencia
      );
      if (!elegida) {
        const nombres = todas.map((r) => r.nombre).join(", ");
        const pregunta = nombres
          ? `¿Qué rutina quieres ejecutar? Tienes: ${nombres}.`
          : "No tienes rutinas configuradas.";
        return res.status(400).json({ ok: false, error: pregunta, pregunta });
      }
      const encolada = rutinas.ejecutarAhora(db, elegida.id);
      if (!encolada.ok) return res.status(400).json({ ok: false, error: encolada.error });
      if (typeof ejecutarAccion !== "function") {
        return res.json({ ok: true, respuesta: "Rutina en cola.", rutina: elegida });
      }
      const stats = await rutinas.procesarPendientes(db, { ejecutarAccion });
      return res.json({
        ok: true,
        respuesta: stats.ejecutadas
          ? `Rutina «${elegida.nombre}» ejecutada.`
          : "La rutina quedó en cola y se ejecutará en el próximo ciclo.",
        rutina: elegida,
        ejecucion: encolada,
        stats,
      });
    }

    if (!fila.comando) {
      return res.status(400).json({ ok: false, error: `La acción "${canonico}" no tiene comando configurado` });
    }

    const defaultConfirm = getConfig("ACCION_CONFIRMACION_DEFAULT", "Listo.");
    const confirmAccion = _confirmacionAccion(fila, lang) || defaultConfirm;

    const parametrosPeticion = req.body?.parametros || {};
    const origen = String(req.body?.origen || "panel").toLowerCase();
    const esVoz = origen === "voz";
    const token = req.body?.confirmacionToken || parametrosPeticion.confirmacionToken;
    const textoConfirmacion = req.body?.texto || req.body?.pregunta || "";
    // `parametros.confirmar` venía del modelo: dejar que el LLM apruebe una
    // orden del sistema era una autoaprobación. Sólo cuenta la confirmación
    // explícita del usuario (o la del panel, que ya pidió el consentimiento).
    const tokenValido = seguridad.validarConfirmacion(token, {
      accion: canonico, comando: fila.comando,
    });
    const porTexto = esVoz
      && tokenValido
      && seguridad.esConfirmacion(textoConfirmacion);
    const confirmado = (esVoz
      ? (tokenValido && (req.body?.confirmar === true || porTexto))
      : req.body?.confirmar === true) || porTexto;

    const infoPlugin = parseComandoPlugin(fila.comando);
    if (infoPlugin) {
      const { modulo, error } = cargarPlugin(infoPlugin.idPlugin);
      if (error) {
        console.error(`Error plugin "${infoPlugin.idPlugin}":`, error);
        return res.status(502).json({ ok: false, error });
      }
      const accionesDeclaradas = Array.isArray(modulo?.acciones) ? modulo.acciones : null;
      if (accionesDeclaradas && accionesDeclaradas.length) {
        const nombres = accionesDeclaradas.map((a) =>
          typeof a === "string" ? a : (a?.nombre_accion || a?.id || a?.nombre)
        ).filter(Boolean);
        if (!nombres.includes(infoPlugin.nombreAccionPlugin)) {
          return res.status(400).json({
            ok: false,
            error: `El plugin "${infoPlugin.idPlugin}" no declara la acción "${infoPlugin.nombreAccionPlugin}".`,
          });
        }
      }

      const textoUsuario = req.body?.texto || req.body?.pregunta || "";
      const config = obtenerConfigPlugin(infoPlugin.idPlugin);
      const controlador = new AbortController();
      const params = {
        ...parametrosPeticion,
        config,
        lang,
        texto_crudo: textoUsuario,
        proveedores_ia: seguridad.sanitizarProveedoresParaPlugin(
          obtenerProveedoresConRoles()
        ),
        proveedor_intencion: seguridad.sanitizarProveedoresParaPlugin(
          obtenerProveedorIntencion()
        ),
        // Las señales con nombre distinto son para plugins que ya usaban
        // `senal`; `signal` es el estándar de AbortController.
        senal: controlador.signal,
        signal: controlador.signal,
      };
      delete params.confirmar;
      delete params.confirmacionToken;

      const timeoutMs = Math.max(
        1000, Number(getConfig("PLUGINS_TIMEOUT_MS", 15000)) || 15000
      );
      try {
        const resultado = await conTimeout(
          modulo.ejecutar(infoPlugin.nombreAccionPlugin, params),
          timeoutMs,
          `plugin ${infoPlugin.idPlugin}:${infoPlugin.nombreAccionPlugin}`,
          () => controlador.abort()
        );

        const respTexto = (typeof resultado === "string" ? resultado : resultado?.respuesta)
          || confirmAccion;

        return res.json({ ok: true, respuesta: respTexto });
      } catch (e) {
        console.error(
          `Error ejecutando plugin "${infoPlugin.idPlugin}:${infoPlugin.nombreAccionPlugin}":`,
          e.message
        );
        const agotado = controlador.signal.aborted;
        return res.status(agotado ? 504 : 502).json({ ok: false, error: e.message });
      }
    }

    // Las órdenes heredadas del catálogo pueden ser destructivas
    // (shutdown, taskkill, borrados). Emitimos un token de un solo uso que
    // cerebro guarda: el posterior "sí, hazlo" debe traerlo para ejecutar.
    const preguntaPeligrosa = seguridad.verificarLegacy(
      fila.comando, confirmado, lang
    );
    if (preguntaPeligrosa) {
      const confirmacionToken = seguridad.registrarConfirmacion({
        accion: canonico, comando: fila.comando,
      });
      return res.status(400).json({
        ok: false,
        pregunta: preguntaPeligrosa,
        requiereConfirmacion: true,
        confirmacionToken,
        accion: canonico,
      });
    }

    // Las acciones de sistema suelen LANZAR una app (`start ...`): el hijo
    // puede dejar el pipe abierto. Esperamos al callback con timeout para
    // saber si falló, pero el proceso hijo queda libre al terminar.
    const timeoutMs = Math.max(
      1000, Number(getConfig("ACCION_TIMEOUT_MS", 15000)) || 15000
    );
    try {
      await ejecutarComando(exec, fila.comando, {
        timeout: timeoutMs,
        windowsHide: true,
      }, {
        // Las GUI lanzadas con `start` no deben bloquear la respuesta.
        esperarProceso: !/^\s*start\s/i.test(fila.comando),
        graciaMs: 1200,
      });
    } catch (error) {
      console.error(`Error ejecutando "${canonico}":`, error.message);
      return res.status(500).json({
        ok: false,
        error: `No se pudo ejecutar "${canonico}": ${error.message}`,
      });
    }

    res.json({ ok: true, respuesta: confirmAccion, confirmada: confirmado });
  });
}

module.exports = { registerActionRoutes, resolverCanonico, limpiarPrefijoNota };
// ============================================================
// CEREBRO DE VEXI
// Servidor de decisiones, ruteo y gestión de memoria.
//
// v3 (30/10/2026): multiidioma real.
//  - Importa resolverCanonico() del clasificador.
//  - Resuelve el alias (open_word) al canónico (abrir_word) antes
//    de rutear y antes de validar.
// ============================================================
const express = require("express");
const path = require("node:path");
const rutas = require(path.join(__dirname, "..", "..", "rutas"));
const defaults = require(path.join(__dirname, "..", "..", "config-defaults"));
const db = require(path.join(rutas.DB_DIR, "db"));
const memoria = require(path.join(__dirname, "..", "inteligencia", "memoria"));
const contactos = require(path.join(__dirname, "..", "inteligencia", "contactos"));
const historial = require(path.join(__dirname, "..", "inteligencia", "historial"));
const { clasificar, accionValida, resolverCanonico, invalidarCache, contextoParaIA } = require("./clasificador");
const i18n = require(path.join(__dirname, "..", "..", "database", "i18n-backend"));
const seguridad = require(path.join(__dirname, "..", "seguridad", "comandos-riesgo"));
const { asegurarAccionesEmbebidas } = require(path.join(rutas.DB_DIR, "asegurar-esquema"));
const { detectarCrearNota } = require("./deteccion-notas");
const { detectarAccionOrganizacion } = require("./deteccion-organizacion");
const accionesDinamicas = require(path.join(__dirname, "..", "automatizacion", "acciones-dinamicas"));
const notificaciones = require(path.join(__dirname, "..", "organizacion", "notificaciones"));
const enlacesNotificaciones = require(path.join(__dirname, "..", "organizacion", "enlaces-notificaciones"));
const { leerFlag } = require(path.join(__dirname, "..", "organizacion", "config-notificaciones"));
const { crearAvisosVoz } = require("./avisos-voz");

// El clasificador ya conoce estas acciones del núcleo; una BD anterior a
// ellas debe recibirlas aunque no se abra el panel.
asegurarAccionesEmbebidas(db);

const app = express();
app.use(express.json());

// ============================================================
// CONFIGURACIÓN
// ============================================================
function getConfig(clave, porDefecto) {
    const fila = db.prepare("SELECT valor, tipo FROM configuracion WHERE clave = ?").get(clave);
    if (!fila) return porDefecto;
    if (fila.tipo === "int") return parseInt(fila.valor, 10);
    if (fila.tipo === "float") return parseFloat(fila.valor);
    if (fila.tipo === "bool") return ["1", "true"].includes(fila.valor.toLowerCase());
    return fila.valor;
}

function obtenerNombreAsistente() {
    try {
        const config = db.prepare(
            "SELECT valor FROM configuracion WHERE clave = 'WAKEWORD_ACTIVA'"
        ).get();
        if (!config || !config.valor) return "Vexi";

        const fila = db.prepare(
            "SELECT nombre FROM wakewords WHERE frase_config = ?"
        ).get(config.valor);
        if (fila && fila.nombre && fila.nombre.trim()) {
            return fila.nombre.trim();
        }

        const limpio = config.valor
            .replace(/^(hey|oye|ok|okay|hi|hello|ey|hola)[\s_]+/i, "")
            .replace(/_/g, " ")
            .trim();
        if (!limpio) return "Vexi";
        const nombre = limpio
            .split(/\s+/)
            .map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
            .join(" ");
        // "hey_jarvis" es un modelo legítimo de openWakeWord, pero el
        // asistente es Vexi: no debe presentarse como "Jarvis".
        return /^jarvis$/i.test(nombre) ? "Vexi" : nombre;
    } catch (e) {
        console.error("Error leyendo WAKEWORD_ACTIVA:", e.message);
    }
    return "Vexi";
}

// El micrófono manda la frase completa, incluido "Hey Vexi". Si el modelo
// de intenciones recibe ese prefijo, puede clasificarlo como ruido; y si
// el llenado de huecos de memoria lo recibe, guarda "Hey Vexi, azul" como
// si el valor fuese literalmente eso. Lo quitamos una sola vez, acá.
function escaparRegex(texto) {
    return String(texto).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function quitarPrefijoWakeword(texto) {
    const original = String(texto || "").trim();
    if (!original) return original;
    const nombres = [obtenerNombreAsistente(), "Vexi", "Jarvis"]
        .filter(Boolean)
        .map(n => escaparRegex(String(n).trim()))
        .filter(Boolean);
    const disparadores = ["hey", "oye", "ok", "okay", "hi", "hello", "ey", "hola"];
    const patron = new RegExp(
        `^(?:(?:${disparadores.join("|")})[\\s_]+)?(?:${nombres.join("|")})\\b[\\s,:;.\\-]*`,
        "i"
    );
    const limpio = original.replace(patron, "").trim();
    return limpio || original;
}

const PORT = Number(process.env.CEREBRO_PORT) || getConfig("CEREBRO_PORT", defaults.ports.CEREBRO_PORT);
const VEXI_AI_URL = process.env.VEXI_AI_URL || getConfig("VEXI_AI_URL", defaults.urls.VEXI_AI_URL);
const ADMIN_PORT = getConfig("ADMIN_PORT", defaults.ports.ADMIN_PORT);
const ADMIN_URL = process.env.VEXI_ADMIN_URL || rutas.urlLocal(ADMIN_PORT);
const TIMEOUT_CLASIFICADOR = getConfig("TIMEOUT_CLASIFICADOR", 10000);
const TIMEOUT_VEXI_AI = getConfig("TIMEOUT_VEXI_AI", 20000);
const TIEMPO_MEMORIA_MS = getConfig("MINUTOS_MEMORIA", 2) * 60 * 1000;
const CONTEXTO_VISUAL_MS = getConfig("CONTEXTO_VISUAL_SEGUNDOS", 60) * 1000;

// Aviso nativo de las escrituras hechas por voz. La respuesta hablada sale
// igual: el toast es un refuerzo visual, nunca un requisito de la orden.
const avisosVoz = crearAvisosVoz({
    db,
    notificar: notificaciones.notificar,
    traducir: (clave) => tVoz(clave),
    habilitado: () => leerFlag(db, "NOTIFICACIONES_WINDOWS", true),
    urlPara: (destino) => enlacesNotificaciones.urlNotificacion(ADMIN_URL, { destino }),
    etiquetaAbrir: (destino) => enlacesNotificaciones.etiquetaAccion(
        { destino }, (clave) => tVoz(clave),
    ),
});

// ============================================================
// MEMORIA CONTEXTUAL
// ============================================================
const MAX_MENSAJES_HISTORIAL = 20;

// Fase 2: el historial de voz se siembra desde SQLite. Si está
// desactivado, se mantiene el comportamiento volátil de siempre.
let historialConversacion = [];
try {
  historialConversacion = historial.cargarParaVoz(db, MAX_MENSAJES_HISTORIAL);
} catch {
  // La BD real todavía no tiene las tablas de la fase 2: modo volátil.
  historialConversacion = [];
}

let ultimoTurnoVisual = null;

// ------------------------------------------------------------
// MEMORIA POR VOZ — llenado de huecos en la conversación
// ------------------------------------------------------------
// Cuando "recordar_dato" llega sin dato, valor o categoría, el estado
// queda acá para que la siguiente frase del usuario complete el recuerdo
// en vez de volver a clasificarla como una orden nueva.
let memoriaPendiente = null;
const MEMORIA_PENDIENTE_MS = 3 * 60 * 1000;

const CANCELAR_PENDIENTE = /^(cancelar|olví[da]alo|olvida[dl]o|no|nada|deja[lá]?|no lo guardes|no guardes nada|mejor no|cancel|never mind|forget it|nothing)[.!]?$/i;
const NUEVA_ORDEN_PENDIENTE = /^(?:vexi\s*,?\s*)?(?:recuerda|recuérdame|recuerdame|guarda|anota|memoriza|apaga|abre|cierra|busca|consultar|muestra|reproduce|pon|detén|deten|para|enciende|apagar|remember|remind me|save|add|open|close|search|find|show|play|stop|turn on|turn off)\b/i;

// Confirmación de una orden peligrosa ("sí, hazlo"). Se guarda el token de
// un solo uso que emitió vexIA; el "sí" suelto nunca se clasifica como una
// orden nueva ni se convierte en autoaprobación.
let accionPendiente = null;
const ACCION_PENDIENTE_MS = 3 * 60 * 1000;

// Propuesta de acción dinámica: Vexi investigó cómo abrir/cerrar una app
// que no existe en el catálogo y espera confirmación explícita para crearla.
let propuestaAccionPendiente = null;
const PROPUESTA_ACCION_MS = 5 * 60 * 1000;

function tVoz(clave, params) {
    return i18n.t(clave, params || {}, _idiomaActivo());
}

function descartarAccionPendiente() {
    if (!accionPendiente) return;
    // La UI ya descartó la confirmación: el token no debe seguir vivo en
    // `comandos-riesgo` aunque quede tiempo de TTL.
    seguridad.invalidarConfirmacion?.(accionPendiente.token);
    accionPendiente = null;
}

function descartarPropuestaAccionPendiente() {
    propuestaAccionPendiente = null;
}

function responderAccionPendiente(texto, origen) {
    if (!accionPendiente) return null;
    // Una confirmación pedida por voz no la puede aceptar el panel (ni
    // otro canal) con un "sí" suelto.
    if (accionPendiente.origen !== origen) return null;
    if (Date.now() - accionPendiente.ts > ACCION_PENDIENTE_MS) {
        descartarAccionPendiente();
        return { listo: true, payload: {
            ok: false, respuesta: tVoz("voz.confirmar.expirado"),
            requiereConfirmacion: false, confirmacion_expirada: true,
        } };
    }
    const entrada = String(texto || "").trim();
    if (seguridad.esCancelacion(entrada)) {
        descartarAccionPendiente();
        return { listo: true, payload: {
            ok: true, respuesta: tVoz("voz.confirmar.cancelado"),
            confirmacion_cancelada: true,
        } };
    }
    if (seguridad.esConfirmacion(entrada)) {
        const pendiente = accionPendiente;
        return { confirmar: true, pendiente };
    }
    // Una frase nueva descarta la confirmación: no interceptamos la orden.
    descartarAccionPendiente();
    return null;
}

function responderPropuestaAccionPendiente(texto, origen) {
    if (!propuestaAccionPendiente) return null;
    if (propuestaAccionPendiente.origen !== origen) return null;
    if (Date.now() - propuestaAccionPendiente.ts > PROPUESTA_ACCION_MS) {
        descartarPropuestaAccionPendiente();
        return { listo: true, payload: {
            ok: false,
            accion: "crear_accion_dinamica",
            respuesta: tVoz("voz.accion_dinamica.expirada"),
            requiereConfirmacion: false,
        } };
    }
    const entrada = String(texto || "").trim();
    if (seguridad.esCancelacion(entrada)) {
        descartarPropuestaAccionPendiente();
        return { listo: true, payload: {
            ok: true,
            accion: "crear_accion_dinamica",
            respuesta: tVoz("voz.accion_dinamica.cancelada"),
            confirmacion_cancelada: true,
        } };
    }
    if (!seguridad.esConfirmacion(entrada)) {
        descartarPropuestaAccionPendiente();
        return null;
    }

    const propuesta = propuestaAccionPendiente.propuesta;
    try {
        const creada = accionesDinamicas.crearAccionDesdePropuesta(db, propuesta, _idiomaActivo());
        invalidarCache(); // clasificador debe ver la nueva acción
        descartarPropuestaAccionPendiente();
        const extraCerrar = creada.nombreCerrar
            ? (_idiomaActivo() === "en"
                ? ` I also created "${creada.nombreCerrar}".`
                : ` También creé "${creada.nombreCerrar}".`)
            : "";
        const respuesta = _idiomaActivo() === "en"
            ? `Action "${creada.nombreAccion}" created for ${creada.app}.${extraCerrar} You can ask me to use it now.`
            : `Acción "${creada.nombreAccion}" creada para ${creada.app}.${extraCerrar} Ya puedes pedírmela.`;
        return { listo: true, payload: {
            ok: true,
            accion: "crear_accion_dinamica",
            respuesta,
            accion_creada: creada.nombreAccion,
            accion_cerrar_creada: creada.nombreCerrar || null,
        } };
    } catch (error) {
        descartarPropuestaAccionPendiente();
        console.error("Error creando acción dinámica:", error.message);
        return { listo: true, payload: {
            ok: false,
            accion: "crear_accion_dinamica",
            respuesta: _idiomaActivo() === "en"
                ? `I couldn't create the action: ${error.message}`
                : `No pude crear la acción: ${error.message}`,
        } };
    }
}

function preguntaMemoriaPendiente(slots, faltante) {
    if (faltante === "clave") return tVoz("voz.memoria.pregunta.clave");
    if (faltante === "valor") return tVoz("voz.memoria.pregunta.valor", { clave: slots.clave });
    return tVoz("voz.memoria.pregunta.categoria", { clave: slots.clave });
}

function limpiarRespuestaVoz(texto) {
    return String(texto || "")
        .trim()
        .replace(/^(?:que\s+|es\s+|ser[íi]a\s+|is\s+|it'?s\s+|=+\s*)/i, "")
        .replace(/[.!?]+$/, "")
        .trim();
}

async function responderPendienteMemoria(texto, origen) {
    if (!memoriaPendiente) return null;
    // El hueco abierto por la voz no lo puede completar una petición del
    // panel: cada canal conserva su propio turno.
    if (memoriaPendiente.origen !== origen) return null;
    // «Vexi, azul» debe completar el hueco con «azul», no con el wakeword.
    const entrada = quitarPrefijoWakeword(texto);
    if (!entrada) return null;

    if (Date.now() - memoriaPendiente.ts > MEMORIA_PENDIENTE_MS) {
        memoriaPendiente = null;
        return null;
    }
    if (CANCELAR_PENDIENTE.test(entrada)) {
        memoriaPendiente = null;
        return { ok: true, respuesta: tVoz("voz.memoria.cancelado") };
    }
    // Si suena a una orden nueva, se descarta el estado y se clasifica normal.
    if (NUEVA_ORDEN_PENDIENTE.test(entrada)) {
        memoriaPendiente = null;
        return null;
    }

    const slots = { ...(memoriaPendiente.slots || {}) };

    if (memoriaPendiente.faltante === "clave") {
        const partes = /^(.+?)\s+(?:es|ser[íi]a|is|=)\s+(.+)$/i.exec(entrada);
        if (partes) {
            slots.clave = limpiarRespuestaVoz(partes[1]);
            slots.valor = limpiarRespuestaVoz(partes[2]);
        } else {
            slots.clave = limpiarRespuestaVoz(entrada);
        }
        slots.categoria = slots.categoria || memoria.inferirCategoria(entrada);
    } else if (memoriaPendiente.faltante === "valor") {
        slots.valor = limpiarRespuestaVoz(entrada);
        slots.categoria = slots.categoria || memoria.inferirCategoria(`${slots.clave || ""} ${slots.valor || ""}`);
    } else if (memoriaPendiente.faltante === "categoria") {
        slots.categoria = memoria.normalizarCategoria(entrada);
        if (!slots.categoria) {
            memoriaPendiente = { ...slots, faltante: "categoria", ts: Date.now(), origen };
            return {
                ok: true,
                requiereDatos: true,
                faltante: "categoria",
                respuesta: preguntaMemoriaPendiente(slots, "categoria"),
            };
        }
    }

    const faltante = !slots.clave ? "clave" : !slots.valor ? "valor" : !slots.categoria ? "categoria" : null;
    if (faltante) {
        memoriaPendiente = { ...slots, faltante, ts: Date.now(), origen };
        return {
            ok: true,
            requiereDatos: true,
            faltante,
            slots,
            respuesta: preguntaMemoriaPendiente(slots, faltante),
        };
    }

    try {
        const guardado = memoria.guardarRecuerdo(db, {
            ...slots,
            origen: memoriaPendiente.origen || origen || "voz",
        });
        memoriaPendiente = null;
        if (!guardado.ok) {
            return { ok: false, respuesta: tVoz("voz.memoria.error.guardar") };
        }
        return {
            ok: true,
            guardado: true,
            recuerdo: guardado.recuerdo,
            respuesta: tVoz("voz.memoria.guardado", {
                clave: slots.clave, valor: slots.valor, categoria: slots.categoria,
            }),
        };
    } catch (error) {
        memoriaPendiente = null;
        console.error("Error guardando recuerdo por voz:", error.message);
        return { ok: false, respuesta: tVoz("voz.memoria.error.guardar") };
    }
}

// ------------------------------------------------------------
// CONTACTOS POR VOZ — alta guiada, pregunta por pregunta
// ------------------------------------------------------------
// «Quiero agregar un nuevo contacto» abre este estado. Cada respuesta
// llena un hueco; el contacto no se inserta hasta que estén todos.
let contactoPendiente = null;
const CONTACTO_PENDIENTE_MS = 3 * 60 * 1000;

function descartarContactoPendiente() {
    contactoPendiente = null;
}

function responderPendienteContacto(texto, origen) {
    if (!contactoPendiente) return null;
    if (contactoPendiente.origen !== origen) return null;
    const entrada = quitarPrefijoWakeword(texto);
    if (!entrada) return null;
    if (Date.now() - contactoPendiente.ts > CONTACTO_PENDIENTE_MS) {
        descartarContactoPendiente();
        return null;
    }
    if (CANCELAR_PENDIENTE.test(entrada)) {
        descartarContactoPendiente();
        return { ok: true, respuesta: tVoz("voz.contacto.cancelado"), cancelado: true };
    }
    if (NUEVA_ORDEN_PENDIENTE.test(entrada)) {
        descartarContactoPendiente();
        return null;
    }

    const interpretado = contactos.interpretarRespuesta(
        contactoPendiente.slots, contactoPendiente.faltante, entrada,
    );
    if (interpretado.repetir) {
        contactoPendiente = {
            ...contactoPendiente,
            ts: Date.now(),
        };
        return {
            ok: true,
            requiereDatos: true,
            faltante: contactoPendiente.faltante,
            slots: contactoPendiente.slots,
            respuesta: contactos.preguntaPara(
                contactoPendiente.slots, contactoPendiente.faltante, _idiomaActivo(),
            ),
        };
    }

    if (interpretado.faltante) {
        contactoPendiente = {
            slots: interpretado.slots,
            faltante: interpretado.faltante,
            ts: Date.now(),
            origen,
        };
        return {
            ok: true,
            requiereDatos: true,
            faltante: interpretado.faltante,
            slots: interpretado.slots,
            respuesta: contactos.preguntaPara(
                interpretado.slots, interpretado.faltante, _idiomaActivo(),
            ),
        };
    }

    const slots = interpretado.slots;
    descartarContactoPendiente();
    try {
        const guardado = contactos.crearContacto(db, slots, _idiomaActivo());
        if (!guardado.ok) {
            return { ok: false, respuesta: guardado.error || tVoz("voz.contacto.error.guardar") };
        }
        return {
            ok: true,
            guardado: true,
            contacto: guardado.contacto,
            respuesta: tVoz("voz.contacto.guardado", {
                nombre: guardado.contacto.nombre,
                alias: (guardado.contacto.alias || []).length
                    ? tVoz("voz.contacto.guardado.alias", {
                        alias: guardado.contacto.alias.join(", "),
                    })
                    : "",
            }),
        };
    } catch (error) {
        console.error("Error guardando contacto por voz:", error.message);
        return { ok: false, respuesta: tVoz("voz.contacto.error.guardar") };
    }
}

// Si el usuario pide otro dato, el estado anterior deja de valer: una
// misma frase nunca debe completar dos formularios distintos a la vez.
function descartarPendientesDeDatos() {
    memoriaPendiente = null;
    descartarContactoPendiente();
    descartarPropuestaAccionPendiente();
}

const ACCIONES_VISUALES = new Set(["pc_mirar_pantalla", "pc_analizar_pantalla"]);

const _REFERENCIALES_FALLBACK = [
    "eso", "esa", "ese", "esos", "esas",
    "esto", "esta", "este", "estos", "estas",
    "lo de antes", "lo anterior", "lo mismo"
];

const _SEGUIMIENTO_FALLBACK = [
    "por qué falla", "por que falla",
    "el análisis que",
    "otras pestañas", "otras ventanas", "otros programas"
];

function _parsearListaMultilinea(texto) {
    if (!texto) return [];
    return String(texto)
        .split("\n")
        .map((l) => l.trim().toLowerCase())
        .filter(Boolean);
}

function _idiomaActivo() {
    try {
        const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
        return (fila?.valor === "en") ? "en" : "es";
    } catch { return "es"; }
}

function obtenerListasContextoVisual() {
    const lang = _idiomaActivo();
    try {
        const filas = db.prepare(`
            SELECT clave, idioma, contenido
            FROM frases_contexto_visual
            WHERE idioma IN (?, 'es')
            ORDER BY CASE WHEN idioma = ? THEN 0 ELSE 1 END
        `).all(lang, lang);

        const mapa = {};
        for (const f of filas) {
            if (!mapa[f.clave]) mapa[f.clave] = f.contenido;
        }

        const referenciales = _parsearListaMultilinea(mapa.referenciales);
        const seguimiento = _parsearListaMultilinea(mapa.seguimiento);

        return {
            referenciales: referenciales.length ? referenciales : _REFERENCIALES_FALLBACK,
            seguimiento: seguimiento.length ? seguimiento : _SEGUIMIENTO_FALLBACK,
        };
    } catch (e) {
        return { referenciales: _REFERENCIALES_FALLBACK, seguimiento: _SEGUIMIENTO_FALLBACK };
    }
}

function limpiarMemoriaAntigua() {
    const ahora = Date.now();

    historialConversacion = historialConversacion.filter(
        (msg) => ahora - msg.timestamp <= TIEMPO_MEMORIA_MS
    );

    if (historialConversacion.length > MAX_MENSAJES_HISTORIAL) {
        historialConversacion = historialConversacion.slice(-MAX_MENSAJES_HISTORIAL);
    }
}

function notificarAdmin(texto, accion, respuesta, proveedor, ok) {
    fetch(`${ADMIN_URL}/api/actividad`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texto, accion, respuesta, proveedor, ok })
    }).catch(() => {});
}

function detectarSeguimientoVisual(texto) {
    if (!ultimoTurnoVisual) return null;

    const msDesde = Date.now() - ultimoTurnoVisual.ts;
    if (msDesde > CONTEXTO_VISUAL_MS) return null;

    const t = (texto || "").toLowerCase().trim();
    if (!t) return null;

    const tieneInterrogativo = /\b(qu[eé]|c[oó]mo|cu[aá]l|cu[aá]les|qui[eé]n|qui[eé]nes|d[oó]nde|cu[aá]ndo|por\s+qu[eé]|para\s+qu[eé])\b/i.test(t);
    const terminaEnPregunta = t.endsWith("?");

    if (tieneInterrogativo || terminaEnPregunta) {
        return "pc_analizar_pantalla";
    }

    const { referenciales, seguimiento } = obtenerListasContextoVisual();

    const palabras = t.split(/\s+/).length;
    for (const p of referenciales) {
        const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(`\\b${escaped}\\b`, "i");
        if (re.test(t) && palabras <= 20) {
            return "pc_analizar_pantalla";
        }
    }

    for (const f of seguimiento) {
        if (t.includes(f)) {
            return "pc_analizar_pantalla";
        }
    }

    return null;
}

// Red de seguridad determinista para consultas de reloj. El proveedor LM a
// veces las confunde con "ver_historial" por palabras como "qué"/"dime"/"what".
// La zona horaria ya la resuelve geografia.horaEnZona() en la acción; acá
// sólo garantizamos que se elija la acción correcta.
function detectarConsultaHora(texto) {
    const t = String(texto || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[¿?¡!.,]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    if (!/\b(hora|horas|time)\b/.test(t)) return null;

    // Otras acciones que mencionan una hora NO son consultas de reloj.
    if (/\b(abrir|abre|abri|cerrar|cierra|apagar|nota|anotar|recordar|recordatorio|recordame|avisame|rutina|buscar|memoria|historial|volumen|musica|pantalla|agente|temporizador|alarma|reunion|cita|turno)\b/.test(t)) {
        return null;
    }
    return "consultar_hora";
}

// Red de seguridad para lenguaje natural: el clasificador remoto puede
// devolver "ninguna" con frases que piden datos personales. No inventamos
// interpretación libre; sólo elegimos entre acciones tipadas ya creadas.
function detectarAccionInteligencia(texto) {
    const t = String(texto || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[¿?¡!.,]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    if (!/\b(contacto|contactos|notificacion|notificaciones|contact|contacts|notification|notifications)\b/.test(t)) return null;
    if (/\b(notificacion|notificaciones|notification|notifications)\b/.test(t)) {
        if (/\b(leer|leidas|leida|marcar|marca|read|mark)\b/.test(t)) return "marcar_notificaciones_leidas";
        return "consultar_notificaciones";
    }
    if (/\b(borra|borrar|elimina|eliminar|quita|quitar|delete|remove)\b/.test(t)) return "eliminar_contacto";
    if (/\b(busca|buscar|consulta|consultar|muestra|muestrame|ver|quien es|tengo el|show|find|list|who is)\b/.test(t)) {
        return "consultar_contactos";
    }
    if (/\b(agrega|agregar|anade|anadir|crea|crear|guarda|guardar|quiero|add|create|save|want)\b/.test(t)) {
        return "guardar_contacto";
    }
    return null;
}

// ============================================================
// HTTP con timeout a vexIA
// ============================================================
async function postJSON(url, body, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const resp = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: controller.signal
        });
        const data = await resp.json().catch(() => ({}));
        return { ok: resp.ok, status: resp.status, data };
    } catch (error) {
        if (error.name === "AbortError") {
            throw new Error(`vexIA no respondió dentro de ${timeoutMs / 1000}s`);
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

// ============================================================
// ENDPOINT PRINCIPAL — /orden
// ============================================================
app.post("/orden", async (req, res) => {
    const tInicio = Date.now();
    const textoRecibido = req.body?.text || req.body?.texto;

    if (!textoRecibido) {
        console.log(`[PERF] cerebro total (400 falta texto): ${Date.now() - tInicio}ms`);
        return res.status(400).json({ ok: false, error: "Falta el campo text" });
    }

    const origenTurno = String(req.body?.origen || "texto").toLowerCase();
    // Python marca sus turnos con origen="voz" y manda la frase completa.
    // Acá separamos el wakeword de la orden real antes de clasificar.
    const texto = origenTurno === "voz"
        ? quitarPrefijoWakeword(textoRecibido)
        : textoRecibido;

    console.log("");
    console.log("================================");
    console.log(`Usuario: ${texto}`);
    if (texto !== textoRecibido) {
        console.log(`(wakeword quitado: "${textoRecibido}")`);
    }

    // Si el turno anterior pidió un dato para la memoria, esta frase lo
    // completa. No se reclasifica: sería fácil perder el contexto.
    const respuestaPendiente = await responderPendienteMemoria(texto, origenTurno);
    if (respuestaPendiente) {
        const respTexto = respuestaPendiente.respuesta;
        console.log(`(memoria por voz) ${respTexto}`);
        console.log(`[PERF] cerebro total (memoria por voz): ${Date.now() - tInicio}ms`);
        console.log("================================\n");
        if (respuestaPendiente.ok) {
            avisosVoz.avisar("recordar_dato", respuestaPendiente, respTexto, origenTurno);
        }
        notificarAdmin(texto, "recordar_dato", respTexto, "memoria", respuestaPendiente.ok);
        return res.status(respuestaPendiente.ok ? 200 : 502).json({
            ok: respuestaPendiente.ok,
            accion: "recordar_dato",
            respuesta: respTexto,
            requiereDatos: !!respuestaPendiente.requiereDatos,
            faltante: respuestaPendiente.faltante || null,
            guardado: !!respuestaPendiente.guardado,
        });
    }

    // Un alta de contacto pendiente se completa antes de clasificar nada:
    // «six thousand...» debe ser el teléfono, no una orden nueva.
    const respuestaContacto = responderPendienteContacto(texto, origenTurno);
    if (respuestaContacto) {
        const respTexto = respuestaContacto.respuesta;
        console.log(`(contacto por voz) ${respTexto}`);
        console.log(`[PERF] cerebro total (contacto por voz): ${Date.now() - tInicio}ms`);
        console.log("================================\n");
        if (respuestaContacto.ok) {
            avisosVoz.avisar("guardar_contacto", respuestaContacto, respTexto, origenTurno);
        }
        notificarAdmin(texto, "guardar_contacto", respTexto, "contactos", respuestaContacto.ok);
        return res.status(respuestaContacto.ok ? 200 : 502).json({
            ok: respuestaContacto.ok,
            accion: "guardar_contacto",
            respuesta: respTexto,
            requiereDatos: !!respuestaContacto.requiereDatos,
            faltante: respuestaContacto.faltante || null,
            guardado: !!respuestaContacto.guardado,
        });
    }

    const propuestaResuelta = responderPropuestaAccionPendiente(texto, origenTurno);
    if (propuestaResuelta?.listo) {
        const payload = propuestaResuelta.payload;
        console.log(`(acción dinámica) ${payload.respuesta}`);
        console.log(`[PERF] cerebro total (acción dinámica): ${Date.now() - tInicio}ms`);
        console.log("================================\n");
        if (payload.ok) {
            avisosVoz.avisar("crear_accion_dinamica", payload, payload.respuesta, origenTurno);
        }
        notificarAdmin(texto, payload.accion || "crear_accion_dinamica", payload.respuesta, "accion-dinamica", payload.ok);
        return res.status(payload.ok ? 200 : 502).json(payload);
    }

    const pendienteResuelto = responderAccionPendiente(texto, origenTurno);
    if (pendienteResuelto?.listo) {
        const payload = pendienteResuelto.payload;
        console.log(`(confirmación) ${payload.respuesta}`);
        console.log(`[PERF] cerebro total (confirmación): ${Date.now() - tInicio}ms`);
        console.log("================================\n");
        notificarAdmin(texto, "confirmacion", payload.respuesta, "confirmacion", payload.ok);
        return res.status(payload.ok ? 200 : 502).json(payload);
    }

    let accion = "ninguna";
    let parametros = {};
    let proveedorClasificador = "desconocido";
    let confirmacionPendiente = null;
    if (pendienteResuelto?.confirmar) {
        const pendiente = pendienteResuelto.pendiente;
        accion = pendiente.accion;
        parametros = pendiente.parametros || {};
        proveedorClasificador = "confirmacion-usuario";
        confirmacionPendiente = pendiente;
        console.log(`(confirmación de usuario) ejecutando "${accion}"`);
    } else {
        let resultadoClasificador;
        try {
            resultadoClasificador = await clasificar(texto, TIMEOUT_CLASIFICADOR);
        } catch (error) {
            console.error("✗ Clasificador:", error.message);
            resultadoClasificador = { accion: "ninguna", parametros: {} };
        }
        accion = resultadoClasificador.accion || "ninguna";
        parametros = resultadoClasificador.parametros || {};
        proveedorClasificador = resultadoClasificador.proveedorUsado || "desconocido";
    }

    // ─── CAMBIO v3: resolver alias (open_word) → canónico (abrir_word) ───
    if (accion !== "ninguna") {
        const canonico = resolverCanonico(accion);
        if (canonico) {
            if (canonico !== accion) {
                console.log(`(Alias "${accion}" resuelto a canónico "${canonico}")`);
            }
            accion = canonico;
        } else {
            console.log(`(Acción no registrada o inactiva: "${accion}", tratada como "ninguna")`);
            accion = "ninguna";
        }
    }

    // Red de seguridad: seguimiento visual
    if (accion === "ninguna") {
        const forzada = detectarSeguimientoVisual(texto);
        if (forzada && accionValida(forzada)) {
            console.log(`(Seguimiento visual detectado: forzando "${forzada}")`);
            accion = forzada;
        }
    }

    // Red de seguridad: contactos y notificaciones en lenguaje natural.
    if (accion === "ninguna") {
        const forzadaDatos = detectarAccionInteligencia(texto);
        if (forzadaDatos && accionValida(forzadaDatos)) {
            console.log(`(Inteligencia detectada: forzando "${forzadaDatos}")`);
            accion = forzadaDatos;
            parametros = {};
        }
    }

    // Red de seguridad: notas en lenguaje natural. El clasificador remoto
    // devuelve «ninguna» con frases como «quiero que crees una nota…» y la
    // conversación libre se inventaba «Nota creada» sin guardar nada.
    if (accion === "ninguna") {
        const notaForzada = detectarCrearNota(texto);
        if (notaForzada && accionValida(notaForzada.accion)) {
            console.log(`(Nota detectada: forzando "${notaForzada.accion}")`);
            accion = notaForzada.accion;
            parametros = notaForzada.parametros;
        }
    }

    // Red de seguridad: agenda, recordatorios, alertas y consultas/cancelaciones
    // en español e inglés. Igual que con las notas: acción tipada o nada.
    if (accion === "ninguna") {
        const organizacionForzada = detectarAccionOrganizacion(texto);
        if (organizacionForzada && accionValida(organizacionForzada.accion)) {
            console.log(`(Organización detectada: forzando "${organizacionForzada.accion}")`);
            accion = organizacionForzada.accion;
            parametros = organizacionForzada.parametros;
        }
    }

    // Red de seguridad: consultas de hora (independiente del proveedor LM)
    const horaForzada = detectarConsultaHora(texto);
    if (horaForzada && accionValida(horaForzada)) {
        if (accion !== horaForzada) {
            console.log(`(Consulta de hora detectada: forzando "${horaForzada}")`);
        }
        accion = horaForzada;
    }

    console.log(`Acción clasificada: ${accion}`);
    if (Object.keys(parametros).length) {
        console.log(`Parámetros: ${JSON.stringify(parametros)}`);
    }

    try {
        if (accion === "ninguna") {
            // Antes de caer a conversación libre: si parece abrir/cerrar app y no
            // existe, investigar y proponer crear la acción (con confirmación).
            let propuestaDinamica = null;
            try {
                propuestaDinamica = await accionesDinamicas.proponerAccionApp(db, texto, _idiomaActivo());
            } catch (e) {
                console.warn("[acciones-dinamicas] no se pudo proponer:", e.message);
            }
            if (propuestaDinamica?.tipo === "propuesta") {
                propuestaAccionPendiente = {
                    propuesta: propuestaDinamica.propuesta,
                    ts: Date.now(),
                    origen: origenTurno,
                };
                descartarAccionPendiente();
                const respTexto = propuestaDinamica.respuesta;
                console.log(`${obtenerNombreAsistente()} (acción dinámica propuesta): ${respTexto}`);
                console.log(`[PERF] cerebro total (acción dinámica propuesta): ${Date.now() - tInicio}ms`);
                console.log("================================\n");
                notificarAdmin(texto, "proponer_accion_dinamica", respTexto, "accion-dinamica", true);
                return res.status(200).json({
                    ok: true,
                    accion: "proponer_accion_dinamica",
                    respuesta: respTexto,
                    requiereConfirmacion: true,
                    propuestaAccion: propuestaDinamica.propuesta,
                });
            }
            if (propuestaDinamica?.tipo === "sin-cierre") {
                propuestaAccionPendiente = {
                    propuesta: propuestaDinamica.propuesta,
                    ts: Date.now(),
                    origen: origenTurno,
                };
                descartarAccionPendiente();
                const respTexto = propuestaDinamica.respuesta;
                console.log(`${obtenerNombreAsistente()} (acción dinámica sin cierre): ${respTexto}`);
                console.log(`[PERF] cerebro total (acción dinámica sin cierre): ${Date.now() - tInicio}ms`);
                console.log("================================\n");
                notificarAdmin(texto, "proponer_accion_dinamica", respTexto, "accion-dinamica", true);
                return res.status(200).json({
                    ok: true,
                    accion: "proponer_accion_dinamica",
                    respuesta: respTexto,
                    requiereConfirmacion: true,
                    propuestaAccion: propuestaDinamica.propuesta,
                });
            }
            if (["multiples", "no-encontrada", "no-encontrada-cerrar", "error-resolucion"].includes(propuestaDinamica?.tipo)) {
                const respTexto = propuestaDinamica.respuesta;
                console.log(`${obtenerNombreAsistente()} (acción dinámica): ${respTexto}`);
                console.log(`[PERF] cerebro total (acción dinámica): ${Date.now() - tInicio}ms`);
                console.log("================================\n");
                notificarAdmin(texto, "accion_dinamica", respTexto, "accion-dinamica", propuestaDinamica.tipo !== "error-resolucion");
                return res.status(propuestaDinamica.tipo === "error-resolucion" ? 502 : 200).json({
                    ok: propuestaDinamica.tipo !== "error-resolucion",
                    accion: "accion_dinamica",
                    respuesta: respTexto,
                });
            }
            if (propuestaDinamica?.tipo === "existente") {
                const existente = propuestaDinamica.accion;
                const intencion = accionesDinamicas.detectarIntencion(texto);
                const nombreExistente = String(existente?.nombre_accion || "");
                const esAbrirCerrar = /^(abrir|cerrar)_/.test(nombreExistente) || ["abrir", "cerrar"].includes(String(existente?.tipo || ""));
                if (existente?.activa && esAbrirCerrar && intencion) {
                    // Si ya existe, ejecutar la acción correspondiente en vez de solo avisar.
                    const canonico = resolverCanonico(nombreExistente) || nombreExistente;
                    if (canonico && accionValida(canonico)) {
                        accion = canonico;
                        parametros = {};
                        proveedorClasificador = "accion-dinamica-existente";
                        console.log(`(Acción dinámica: usando existente "${canonico}")`);
                        // salir del bloque "ninguna" para caer al despacho normal
                    } else {
                        const respTexto = propuestaDinamica.respuesta;
                        notificarAdmin(texto, "accion_dinamica", respTexto, "accion-dinamica", true);
                        return res.status(200).json({ ok: true, accion: "accion_dinamica", respuesta: respTexto });
                    }
                } else {
                    const respTexto = propuestaDinamica.respuesta;
                    console.log(`${obtenerNombreAsistente()} (acción dinámica): ${respTexto}`);
                    console.log(`[PERF] cerebro total (acción dinámica): ${Date.now() - tInicio}ms`);
                    console.log("================================\n");
                    notificarAdmin(texto, "accion_dinamica", respTexto, "accion-dinamica", true);
                    return res.status(200).json({ ok: true, accion: "accion_dinamica", respuesta: respTexto });
                }
            }

            if (accion === "ninguna") {
            const ahora = Date.now();
            limpiarMemoriaAntigua();

            const historialContextual = historialConversacion.map((m) => ({
                role: m.role,
                content: m.content
            }));

            // Fase 2: inyectar los recuerdos explícitos del usuario. La BD
            // real sin migrar simplemente no aporta ningún recuerdo.
            let textoMemoria = "";
            try { textoMemoria = memoria.formatoParaPrompt(db, texto); } catch { /* sin tabla aún */ }
            if (textoMemoria) {
                historialContextual.unshift({ role: "system", content: textoMemoria });
            }

            // --- ESTADO DE ESCUCHA ACTIVA (voz) ---
            // Antes de responder, consultar si la frase es un comando de
            // continuación ("no es nada, sigue"), un stop explícito o una
            // nueva petición. Si hay que cortar, no se le habla a la IA.
            // `texto` ya llegó sin el wakeword; el detector de sesión necesita
            // la frase completa para reconocer "Vexi, detente" / "hey Vexi, stop".
            const contextoVoz = contextoParaIA(textoRecibido, obtenerNombreAsistente().toLowerCase());
            if (contextoVoz && contextoVoz.detenerSesion) {
                console.log(`[voz] Sesión detenida por el usuario: ${contextoVoz.mensaje || ""}`);
                return res.status(200).json({
                    ok: true,
                    accion: "ninguna",
                    respuesta: contextoVoz.mensaje || "Entendido.",
                    detenerSesion: true,
                    origen: "voz",
                });
            }

            let textoParaIA = texto;
            if (contextoVoz && contextoVoz.contexto) {
                // Continuación de hilo previo: se le pasa el contexto a la IA
                // para que responda "Oh, está bien" y retome el tema.
                textoParaIA = `${contextoVoz.contexto}\n\n${texto}`;
            }

            const { ok, data } = await postJSON(
                `${VEXI_AI_URL}/vexi`,
                { texto: textoParaIA, historial: historialContextual },
                TIMEOUT_VEXI_AI
            );

            const respTexto = data.respuesta || "No pude pensar una respuesta ahora mismo.";

            if (ok) {
                historialConversacion.push({ role: "user", content: texto, timestamp: ahora });
                historialConversacion.push({ role: "assistant", content: respTexto, timestamp: ahora });
                // Fase 2: espejo persistente para que el historial sobreviva
                // al cierre de Vexi. Nunca bloquea la respuesta.
                try {
                    historial.registrarTurno(db, { canal: "voz", rol: "user", contenido: texto, fecha_epoch_ms: ahora });
                    historial.registrarTurno(db, { canal: "voz", rol: "assistant", contenido: respTexto, fecha_epoch_ms: ahora });
                } catch { /* tabla no migrada o BD ocupada */ }
            }

            const nombreAsistente = obtenerNombreAsistente();
            console.log(`${nombreAsistente} (conversación): ${respTexto}`);
            console.log(`[PERF] cerebro total (conversación): ${Date.now() - tInicio}ms`);
            console.log("================================\n");

            notificarAdmin(texto, accion, respTexto, data.proveedor || proveedorClasificador, ok);

            return res.status(ok ? 200 : 502).json({
                ok,
                accion,
                respuesta: respTexto,
                proveedor: data.proveedor
            });
            }
        }

        const origen = confirmacionPendiente?.origen || origenTurno;
        const cuerpoAccion = {
            texto: confirmacionPendiente?.texto || texto,
            parametros,
            origen,
        };
        if (confirmacionPendiente) {
            cuerpoAccion.confirmar = true;
            cuerpoAccion.confirmacionToken = confirmacionPendiente.token;
        }
        const { ok, data } = await postJSON(
            `${VEXI_AI_URL}/accion/${encodeURIComponent(accion)}`,
            cuerpoAccion,
            TIMEOUT_VEXI_AI
        );
        // Cuando falta un dato, la acción devuelve `pregunta` en vez de
        // una confirmación: se la decimos al usuario para que complete.
        const respTexto = data.respuesta || data.pregunta || data.error || "Listo.";

        if (data.requiereConfirmacion && data.confirmacionToken) {
            // Si venía de otra confirmación, su token ya se gastó al ejecutar;
            // si quedó colgado, lo invalidamos antes de reemplazarlo.
            if (confirmacionPendiente?.token
                && confirmacionPendiente.token !== data.confirmacionToken) {
                seguridad.invalidarConfirmacion?.(confirmacionPendiente.token);
            }
            accionPendiente = {
                accion,
                texto: cuerpoAccion.texto,
                parametros,
                token: data.confirmacionToken,
                origen,
                ts: Date.now(),
            };
        } else {
            descartarAccionPendiente();
        }

        if (accion === "recordar_dato" && data.requiereDatos) {
            descartarPendientesDeDatos();
            memoriaPendiente = {
                ...(data.slots || {}),
                faltante: data.faltante || "clave",
                ts: Date.now(),
                origen,
            };
        } else if (accion === "guardar_contacto" && data.requiereDatos) {
            descartarPendientesDeDatos();
            contactoPendiente = {
                slots: data.slots || {},
                faltante: data.faltante || "nombre",
                ts: Date.now(),
                origen,
            };
        } else if (["recordar_dato", "guardar_contacto"].includes(accion)) {
            descartarPendientesDeDatos();
        }

        if (ok && ACCIONES_VISUALES.has(accion)) {
            const ahora = Date.now();
            historialConversacion.push({ role: "user", content: texto, timestamp: ahora });
            historialConversacion.push({ role: "assistant", content: respTexto, timestamp: ahora });
        }
        const nombreAsistente = obtenerNombreAsistente();
        console.log(`${nombreAsistente} (acción): ${respTexto}`);
        console.log(`[PERF] cerebro total (acción): ${Date.now() - tInicio}ms`);
        console.log("================================\n");

        if (ok && ACCIONES_VISUALES.has(accion)) {
            ultimoTurnoVisual = { accion, ts: Date.now() };
        }

        if (ok) {
            avisosVoz.avisar(accion, data, respTexto, origen);
        }

        notificarAdmin(texto, accion, respTexto, proveedorClasificador, ok);

        return res.status(ok ? 200 : 502).json({
            ok,
            accion,
            respuesta: respTexto,
            requiereDatos: !!data.requiereDatos,
            faltante: data.faltante || null,
            requiereConfirmacion: !!data.requiereConfirmacion,
            confirmacionToken: data.confirmacionToken || null,
            confirmada: !!confirmacionPendiente && ok,
        });

    } catch (error) {
        accionPendiente = null;
        console.error("ERROR al hablar con vexIA:", error.message);
        console.log(`[PERF] cerebro total (error): ${Date.now() - tInicio}ms`);
        console.log("================================\n");

        const respError = tVoz("voz.error.general");
        notificarAdmin(texto, accion, respError, proveedorClasificador, false);

        return res.status(502).json({
            ok: false,
            accion,
            respuesta: respError,
            error: error.message
        });
    }
});

app.post("/refrescar-cache", (req, res) => {
    try {
        invalidarCache();
        res.json({ ok: true, mensaje: "Cache del clasificador invalidado" });
    } catch (e) {
        console.error("Error invalidando cache:", e.message);
        res.status(500).json({ ok: false, error: e.message });
    }
});

app.get("/", (req, res) => {
    res.json({
        ok: true,
        servicio: "Cerebro de Vexi",
        estado: "funcionando",
        mensajes_en_memoria: historialConversacion.length,
        max_mensajes: MAX_MENSAJES_HISTORIAL,
        ultimo_turno_visual: ultimoTurnoVisual
    });
});

const servidor = app.listen(PORT, "127.0.0.1", () => {
    console.log("");
    console.log("================================");
    console.log("      CEREBRO ONLINE");
    console.log("================================");
    console.log(`http://127.0.0.1:${PORT}`);
    console.log(`(coordinando con vexIA en ${VEXI_AI_URL})`);
    console.log(`(memoria cap: ${MAX_MENSAJES_HISTORIAL} mensajes, ${TIEMPO_MEMORIA_MS / 1000}s)`);
    console.log("");
});

let cerrandoCerebro = false;
function cerrarCerebro(senal) {
    if (cerrandoCerebro) return;
    cerrandoCerebro = true;
    console.log(`[cerebro] cerrando (${senal})...`);
    servidor.close(() => {
        try { db.cerrar(); } catch { /* ya cerrada */ }
        process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", () => cerrarCerebro("SIGINT"));
process.on("SIGTERM", () => cerrarCerebro("SIGTERM"));
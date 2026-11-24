// ============================================================
// CLASIFICADOR DE INTENCIÓN — CADENA DE PROVEEDORES CON FALLBACK
//
// v3 (30/10/2026):
//  - Multiidioma real: lee prompts de la tabla por idioma.
//  - Acciones: muestra el alias del idioma activo en el prompt
//    (abrir_word → open_word en inglés).
//  - resolverCanonico() exportado para que cerebro resuelva alias.
//  - Cache se invalida solo al cambiar de idioma (sin esperar 30s).
// ============================================================
const path = require("node:path");
const rutas = require(path.join(__dirname, "..", "..", "rutas"));
const db = require(path.join(rutas.DB_DIR, "db"));
const promptsMotor = require(path.join(rutas.DB_DIR, "prompts", "motor"));
const catalogoMotor = require(path.join(rutas.DB_DIR, "catalogo", "motor"));

const DEADLINE_GLOBAL_MS = 8000;
const TIMEOUT_POR_INTENTO_MS = 5000;
const CACHE_TTL_MS = 30_000;

// ---------------- CONFIGURACIÓN DE ESCUCHA ACTIVA ----------------
// Modo simple: la IA solo responde cuando empieza con la palabra clave.
// Si después de la palabra clave el usuario dice "no es nada, continua",
// la IA responde "Oh, está bien" y continúa el hilo anterior.
// Al finalizar, pregunta si hay dudas o nuevas peticiones.
const ESCUCHA_SIMPLE = false; // Cambiar a true en la configuración

// Estados de la sesión de voz
let estadoSesionVoz = {
    activa: false,         // ¿está escuchando activamente?
    esperandoContinuacion: false, // ¿estamos esperando "continúa" después de la palabra clave?
    hiloAnterior: null,   // Contexto del hilo de conversación previo
    ultimaPregunta: null, // La pregunta u objetivo original
};

// Reiniciar estado al cambiar de idioma o reinicio
function resetEstadoVoz() {
    estadoSesionVoz = {
        activa: false,
        esperandoContinuacion: false,
        hiloAnterior: null,
        ultimaPregunta: null,
    };
}

// Obtener el objetivo/pregunta original de la sesión actual
function obtenerUltimaPregunta() {
    return estadoSesionVoz.ultimaPregunta;
}

// Establecer el objetivo/pregunta original
function establecerUltimaPregunta(texto) {
    estadoSesionVoz.ultimaPregunta = texto;
}

// ===================== FUNCIÓN DE ESCUCHA MEJORADA =====================
/**
 * Procesa una frase dicha por el usuario en modo de escucha activa.
 * @param {string} frase - La frase completa dicha por el usuario
 * @param {string} wakeWord - La palabra clave de activación (ej. "Vexi")
 * @returns {object} - Resultado con acción a tomar y mensaje de respuesta
 */
function procesarFraseEscuchaActiva(frase, wakeWord) {
    if (!frase || !wakeWord) {
        return { acción: "ignorar", respuesta: null };
    }

    const normalizada = String(frase).trim().toLowerCase();
    const keyword = String(wakeWord || "vexi").toLowerCase();

    // 1. ¿Comienza la frase con la palabra clave? Se toleran prefijos de
    //    activación: "hey vexi", "oye vexi", "ok jarvis", "hola zeus", etc.
    const prefijoRegex = /^(hey|oye|oi|ok|okay|hi|hello|ey|hola|jarvis|assistant|zeus|aura)[\s:,-]*/i;
    const sinPrefijo = normalizada.replace(prefijoRegex, "").trim();
    const comando = sinPrefijo.startsWith(keyword) ? sinPrefijo.slice(keyword.length).trim() : null;
    const empiezaConKeyword = comando !== null;

    if (comando === null) {
        // Si no comienza con la palabra clave:
        // - Si hay una sesión activa y no es la palabra clave, ignorar (no cortar al azar)
        // - Si hay " esperandoContinuacion", significaría que el usuario intenta continuar
        //   pero se equivocó de palabra: reiniciar
        if (estadoSesionVoz.esperandoContinuacion) {
            // El usuario dijo algo que no es "continúa", reiniciar
            estadoSesionVoz.esperandoContinuacion = false;
            return { acción: "reiniciar", respuesta: "No te estaba escuchando. Decí 'Vexi' para que responda." };
        }
        return { acción: "ignorar", respuesta: null };
    }

    // Caso 1: Solo la palabra clave ("Vexi")
    if (!comando || comando.length === 0) {
        // Activar modo de escucha, pero esperar el próximo comando
        if (!estadoSesionVoz.activa) {
            estadoSesionVoz.activa = true;
        }
        return { acción: "activar", respuesta: null };
    }

    // Caso 2: "Vexi, no es nada, continua" o similar
    // Los patrones verifican el comando DESPUÉS de la palabra clave
    const patronesContinuar = [
        // Español: "no es nada", "nada", "sigue", "continúa", "continuar"
        /^(no es nada|nada|sigue|continúa|continuar|otra vez)/i,
        // "Oh, está bien" / "Ó, está bien" 
        /^(oh[.,]?\s*estan?\s*bien|dicho|ya está)$/i,
        // Inglés: "no nothing", "go on", "continue"
        /^(no nothing|go on|continue|about)/i,
    ];
    
    const coincideConContinuar = patronesContinuar.some(p => p.test(comando));
    
    if (coincideConContinuar && estadoSesionVoz.esperandoContinuacion) {
        // El usuario dice "continúa" después de la palabra clave
        // Resetear el flag y continuar el hilo anterior
        estadoSesionVoz.esperandoContinuacion = false;
        estadoSesionVoz.activa = true; // Siguiente comando seguirá siendo procesado
        
        // Devolver señal para que la IA responda "Oh, está bien" y continúe
        return {
            acción: "continuar_hilo",
            respuesta: "Oh, está bien",
            continuarHilo: true,
            hilo: estadoSesionVoz.hiloAnterior,
        };
    }

    // Caso 3: "Vexi, detente" o "Vexi, para"
    // Patrones para detener la sesión activa
    const patronesDetener = [
        // Español: "detente", "para", "alto", "basta", "silencio", "call off"
        /^(detente|para|alto|basta|silencio|call off|basta ya|ya basta)/i,
        // "apaga" con variantes: "apaga Vexi", "apágame", "apaga sesión"
        /^(apaga|apagar|apagáme|apágame|apaga sesión|apaga la voz)/i,
        // Inglés: "stop", "quiet", "shut up", "enough"
        /^(stop|quiet|enough|silence)/i,
    ];
    
    const coincideConDetener = patronesDetener.some(p => p.test(comando));
    
    if (coincideConDetener) {
        // Detener la sesión activa
        const antes = estadoSesionVoz.ultimaPregunta || "la conversación";
        estadoSesionVoz.activa = false;
        estadoSesionVoz.esperandoContinuacion = false;
        
        return {
            acción: "detener",
            respuesta: `Entendido. Me detengo aquí. Había estado respondiendo: ${antes}`,
        };
    }

    // Caso 4: Pregunta o petición nueva después de la palabra clave
    // Guardar como la última pregunta y procesarla normalmente
    estadoSesionVoz.esperandoContinuacion = true; // La próxima "continúa" podría retomar
    estadoSesionVoz.hiloAnterior = estadoSesionVoz.ultimaPregunta || null;
    estadoSesionVoz.ultimaPregunta = comando;
    estadoSesionVoz.activa = true;
    
    // Devolver la intención de procesar el comando normalmente
    return {
        acción: "procesar_comando",
        respuesta: comando,
    };
}

// ===================== FUNCIÓN PARA EL PANEL / UI =====================
/**
 * Obtiene el estado actual de la sesión de voz para mostrar en la UI.
 * @returns {object} Estado de la sesión
 */
function obtenerEstadoVoz() {
    return { ...estadoSesionVoz };
}

// ===================== INTEGRACIÓN CON PROVEEDORES =====================
// Esta función debería ser llamada por el cerebro/voz antes de pasar el
// mensaje al proveedor de IA. Agrega el contexto necesario.
function contextoParaIA(textoUsuario, wakeWord) {
    const resultado = procesarFraseEscuchaActiva(textoUsuario, wakeWord);
    
    // Si hay que continuar un hilo anterior
    if (resultado.continuarHilo && resultado.hilo) {
        // Construir un prompt que le indique a la IA que continúe el hilo anterior
        // y que responda "Oh, está bien" al inicio
        return {
            contexto: `CONTINUACIÓN DE HILLO PREVIO: ${resultado.hilo}\n\nInstrucción: Responde con "Oh, está bien" al inicio y luego continúa con el tema.`,
            mantenerSesion: true,
        };
    }
    
    // Si la sesión está activa, mantener el contexto
    if (resultado.acción === "procesar_comando" || resultado.acción === "activar") {
        // Marcar que hay una sesión activa
        estadoSesionVoz.activa = true;
    }
    
    // Si se debe detener, retornar señal especial
    if (resultado.acción === "detener") {
        return {
            texto: null, // No enviar nada a la IA
            detenerSesion: true,
            mensaje: resultado.respuesta,
        };
    }
    
    // Caso normal: pasar el texto al IA con el contexto adecuado
    return {
        texto: resultado.acción === "procesar_comando" ? resultado.respuesta : textoUsuario,
        mantenerSesion: estadoSesionVoz.activa,
    };
}

function _idiomaActivo() {
    try {
        const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
        return (fila?.valor === "en") ? "en" : "es";
    } catch {
        return "es";
    }
}

// ---------------- CACHE ----------------
const _cache = {
    prompt: { valor: null, ts: 0 },
    cadena: { valor: null, ts: 0 },
};
let _idiomaCache = null;

function _expirado(entrada) {
    // Si cambió el idioma, invalidar TODO el cache automáticamente
    const langActual = _idiomaActivo();
    if (_idiomaCache !== langActual) {
        _idiomaCache = langActual;
        return true;
    }
    return !entrada.valor || (Date.now() - entrada.ts) > CACHE_TTL_MS;
}

function invalidarCache() {
    _cache.prompt.valor = null;
    _cache.prompt.ts = 0;
    _cache.cadena.valor = null;
    _cache.cadena.ts = 0;
    console.log("[clasificador] cache invalidado");
}

// ---------------- LECTURA DE PROMPTS (multiidioma) ----------------
function _leerContenidoPrompt(nombre) {
    const lang = _idiomaActivo();

    // 1. Idioma activo
    let fila = db.prepare(
        "SELECT contenido FROM prompts WHERE nombre = ? AND idioma = ?"
    ).get(nombre, lang);

    // 2. Fallback a español
    if (!fila) {
        fila = db.prepare(
            "SELECT contenido FROM prompts WHERE nombre = ? AND idioma = 'es'"
        ).get(nombre);
    }
    if (fila && fila.contenido?.trim()) return fila.contenido;

    // 3. Fallback al archivo de defaults
    return promptsMotor.getDefault(nombre, lang) || promptsMotor.getDefault(nombre, "es");
}

// ---------------- NOMBRE DINÁMICO ----------------
function obtenerNombreAsistente() {
    try {
        const cfg = db.prepare("SELECT valor FROM configuracion WHERE clave = 'WAKEWORD_ACTIVA'").get();
        if (!cfg || !cfg.valor) return "Vexi";
        const fila = db.prepare("SELECT nombre FROM wakewords WHERE frase_config = ?").get(cfg.valor);
        if (fila && fila.nombre && fila.nombre.trim()) return fila.nombre.trim();
        const limpio = cfg.valor
            .replace(/^(hey|oye|ok|okay|hi|hello|ey|hola)[\s_]+/i, "")
            .replace(/_/g, " ")
            .trim();
        if (!limpio) return "Vexi";
        const nombre = limpio.split(/\s+/)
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

function _inyectarNombre(texto) {
    if (!texto) return texto;
    return texto.replace(/{{NOMBRE}}/g, obtenerNombreAsistente());
}

// ---------------- PROMPTS ----------------
function obtenerPromptEstricto(nombre) {
    const contenido = _leerContenidoPrompt(nombre);
    if (!contenido) {
        throw new Error(`El prompt "${nombre}" no existe ni tiene default.`);
    }
    return _inyectarNombre(contenido);
}

function obtenerPromptODefault(nombre) {
    let contenido = _leerContenidoPrompt(nombre);
    if (!contenido) {
        throw new Error(`El prompt "${nombre}" no existe ni tiene default.`);
    }
    const meta = promptsMotor.getMeta(nombre);
    if (meta.placeholders?.length) {
        const faltantes = meta.placeholders.filter(p => !contenido.includes(`{${p}}`));
        if (faltantes.length > 0) {
            console.warn(`[clasificador] "${nombre}" perdió placeholders: ${faltantes.join(", ")}. Usando default.`);
            const fallback = promptsMotor.getDefault(nombre, _idiomaActivo());
            if (fallback) return _inyectarNombre(fallback);
        }
    }
    return _inyectarNombre(contenido);
}

function aplicarPrompt(nombre, params = {}) {
    let texto = obtenerPromptODefault(nombre);
    for (const [k, v] of Object.entries(params)) {
        texto = texto.split(`{${k}}`).join(String(v ?? ""));
    }
    return texto;
}

// ---------------- CONSTRUCCIÓN DEL PROMPT ----------------
function listarAccionesActivas() {
    const lang = _idiomaActivo();
    const filas = db.prepare(`
        SELECT nombre_accion, nombre_accion_i18n, frases_ejemplo, frases_ejemplo_i18n
        FROM acciones WHERE activa = 1
    `).all();

    return filas.map(f => {
        // Nombre a mostrar en el prompt (alias del idioma activo)
        let nombreMostrar = f.nombre_accion;
        if (f.nombre_accion_i18n) {
            try {
                const obj = JSON.parse(f.nombre_accion_i18n);
                if (obj[lang]) nombreMostrar = obj[lang];
            } catch { /* JSON roto: usar canónico */ }
        }

        // Frases de ejemplo del idioma activo
        let frases = [];
        if (f.frases_ejemplo_i18n) {
            try {
                const obj = JSON.parse(f.frases_ejemplo_i18n);
                frases = obj[lang] || obj.es || [];
            } catch { /* nada */ }
        }
        if (!frases.length && f.frases_ejemplo) {
            try { frases = JSON.parse(f.frases_ejemplo); } catch { /* nada */ }
        }

        return {
            nombre_accion: f.nombre_accion,      // canónico (para logs)
            nombre_mostrar: nombreMostrar,        // alias (para el prompt)
            frases,
        };
    });
}

function listarPromptsDePlugins() {
    const lang = _idiomaActivo();
    const filas = db.prepare(`
        SELECT p.id, p.nombre, p.prompt_clasificador
        FROM plugins p
        WHERE p.activo = 1
          AND p.prompt_clasificador IS NOT NULL
          AND TRIM(p.prompt_clasificador) <> ''
          AND EXISTS (
              SELECT 1 FROM acciones a
              WHERE a.activa = 1
                AND a.tipo = 'plugin'
                AND a.comando LIKE 'plugin:' || p.id || ':%'
          )
        ORDER BY p.nombre
    `).all();

    return filas.map(f => {
        let prompt = f.prompt_clasificador || "";
        try {
            const obj = JSON.parse(prompt);
            if (obj && typeof obj === "object" && !Array.isArray(obj)) {
                prompt = (obj[lang] || obj.es || "").trim();
            }
        } catch { /* no es JSON, usar tal cual */ }
        return { id: f.id, nombre: f.nombre, prompt_efectivo: prompt };
    }).filter(f => f.prompt_efectivo);
}

function construirListaAcciones() {
    const acciones = listarAccionesActivas();
    const lineas = acciones.map(a => {
        // Mostrar el alias del idioma activo
        let linea = aplicarPrompt("clasificador.accion_formato", {
            accion_nombre: a.nombre_mostrar,
        });
        if (a.frases.length) {
            linea += aplicarPrompt("clasificador.accion_sufijo_ejemplos", {
                accion_ejemplos: a.frases.join(", "),
            });
        }
        return linea;
    });
    lineas.push(obtenerPromptODefault("clasificador.ninguna_accion"));
    return lineas.join("\n");
}

function construirPromptCompleto() {
    const base = obtenerPromptEstricto("sistema_clasificador");
    const acciones = construirListaAcciones();
    const plugins = listarPromptsDePlugins();

    let prompt = `${base}\n\n${obtenerPromptODefault("clasificador.acciones_header")}\n${acciones}`;

    if (plugins.length) {
        const instruccionesPlugins = plugins
            .map((p) => aplicarPrompt("clasificador.plugin_formato", {
                plugin_id: p.id,
                plugin_nombre: p.nombre,
                plugin_instrucciones: p.prompt_efectivo,
            }))
            .join("\n\n");
        prompt += `\n\n${obtenerPromptODefault("clasificador.plugins_header")}\n${instruccionesPlugins}`;
    }
    return prompt;
}

function obtenerPromptCompletoCacheado() {
    if (_expirado(_cache.prompt)) {
        const t0 = Date.now();
        _cache.prompt.valor = construirPromptCompleto();
        _cache.prompt.ts = Date.now();
        const ms = Date.now() - t0;
        if (ms > 5) console.log(`[clasificador] prompt cacheado (${ms}ms, idioma=${_idiomaActivo()})`);
    }
    return _cache.prompt.valor;
}

// ---------------- CADENA ----------------
function obtenerCadenaClasificadores() {
    const filas = db.prepare(`
        SELECT p.*,
               EXISTS (
                   SELECT 1 FROM proveedores_roles pr
                   WHERE pr.proveedor_id = p.id
                     AND pr.rol = 'acciones'
               ) AS es_clasificador
        FROM proveedores_ia p
        WHERE p.activo = 1
        ORDER BY es_clasificador DESC, p.orden ASC
    `).all();

    if (!filas.length) {
        throw new Error(
            "No hay ningún proveedor activo en proveedores_ia. " +
            "Activá al menos uno desde el panel → pestaña Proveedores."
        );
    }
    return filas;
}

function obtenerCadenaCacheada() {
    if (_expirado(_cache.cadena)) {
        _cache.cadena.valor = obtenerCadenaClasificadores();
        _cache.cadena.ts = Date.now();
    }
    return _cache.cadena.valor;
}

// ---------------- LLAMADAS HTTP POR FORMATO ----------------
// OPT-02: keep_alive configurable; -1 mantiene el comportamiento actual.
function keepAliveOllama() {
    try {
        const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'OLLAMA_KEEP_ALIVE'").get();
        const valor = String(fila?.valor ?? "").trim();
        if (!valor) return -1;
        if (/^-?\d+$/.test(valor)) return Number(valor);
        if (/^\d+(ms|s|m|h|d)$/i.test(valor)) return valor;
        return -1;
    } catch {
        return -1;
    }
}

async function llamarOllama(proveedor, system, user, signal) {
    const resp = await fetch(proveedor.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            model: proveedor.modelo,
            system,
            prompt: user,
            format: "json",
            stream: false,
            keep_alive: keepAliveOllama(),
            options: {
                temperature: 0,
                num_predict: 80,
                top_k: 1,
                top_p: 0.1,
                num_ctx: 4096
            }
        }),
        signal
    });
    if (!resp.ok) throw new Error(`Ollama HTTP ${resp.status}`);
    const data = await resp.json();
    return data?.response || data?.message?.content || "";
}

async function llamarOpenAI(proveedor, system, user, signal) {
    const resp = await fetch(proveedor.url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${proveedor.api_key || ""}`
        },
        body: JSON.stringify({
            model: proveedor.modelo,
            messages: [
                { role: "system", content: system },
                { role: "user", content: user }
            ],
            response_format: { type: "json_object" },
            temperature: 0,
            max_tokens: 120,
            stream: false
        }),
        signal
    });
    if (!resp.ok) {
        const err = await resp.text().catch(() => "");
        throw new Error(`${proveedor.nombre} HTTP ${resp.status}: ${err.slice(0, 200)}`);
    }
    const data = await resp.json();
    return data?.choices?.[0]?.message?.content || "";
}

async function llamarGemini(proveedor, system, user, signal) {
    const base = proveedor.url.replace(/\/$/, "");
    const url = base.includes(":generateContent")
        ? `${base}?key=${proveedor.api_key || ""}`
        : `${base}/v1beta/models/${proveedor.modelo}:generateContent?key=${proveedor.api_key || ""}`;

    const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: {
                temperature: 0,
                maxOutputTokens: 120,
                responseMimeType: "application/json"
            }
        }),
        signal
    });
    if (!resp.ok) {
        const err = await resp.text().catch(() => "");
        throw new Error(`Gemini HTTP ${resp.status}: ${err.slice(0, 200)}`);
    }
    const data = await resp.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
}

function llamarProveedor(proveedor, system, user, signal) {
    const formato = (proveedor.formato || "ollama").toLowerCase();
    if (formato === "openai") return llamarOpenAI(proveedor, system, user, signal);
    if (formato === "gemini") return llamarGemini(proveedor, system, user, signal);
    return llamarOllama(proveedor, system, user, signal);
}

// ---------------- PARSEO Y TIMEOUT ----------------
function extraerJSON(texto) {
    if (!texto) return null;
    if (typeof texto === "object") return texto;
    try {
        return JSON.parse(texto);
    } catch {
        const match = texto.match(/\{[\s\S]*\}/);
        if (match) {
            try { return JSON.parse(match[0]); } catch { return null; }
        }
    }
    return null;
}

async function llamarConTimeout(proveedor, system, user, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await llamarProveedor(proveedor, system, user, controller.signal);
    } catch (error) {
        if (error.name === "AbortError") {
            throw new Error(`timeout ${timeoutMs}ms`);
        }
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

// ---------------- CLASIFICAR ----------------
async function clasificar(textoUsuario, timeoutMs = 15000) {
    const tInicio = Date.now();
    const deadline = tInicio + DEADLINE_GLOBAL_MS;

    const tPromptInicio = Date.now();
    const promptCompleto = obtenerPromptCompletoCacheado();
    const msPrompt = Date.now() - tPromptInicio;

    const cadena = obtenerCadenaCacheada();
    const errores = [];

    for (const proveedor of cadena) {
        const restante = deadline - Date.now();
        if (restante <= 0) {
            errores.push(`(deadline global de ${DEADLINE_GLOBAL_MS}ms agotado antes de probar ${proveedor.nombre})`);
            break;
        }

        const timeoutPorIntento = Math.min(timeoutMs, TIMEOUT_POR_INTENTO_MS, restante);

        const tLlamadaInicio = Date.now();
        try {
            const crudoRaw = await llamarConTimeout(proveedor, promptCompleto, textoUsuario, timeoutPorIntento);
            const msLlamada = Date.now() - tLlamadaInicio;

            const crudo = typeof crudoRaw === "object" ? JSON.stringify(crudoRaw) : String(crudoRaw).trim();
            const parseado = extraerJSON(crudo);

            if (!parseado || typeof parseado.accion !== "string" || !parseado.accion.trim()) {
                console.log(`[PERF] clasificador (${proveedor.nombre}) FALLÓ formato: ia=${msLlamada}ms — "${crudo.slice(0, 120)}"`);
                errores.push(`${proveedor.nombre}: formato inválido`);
                continue;
            }

            const msTotal = Date.now() - tInicio;
            console.log(`[PERF] clasificador (${proveedor.nombre}/${proveedor.modelo}): prompt=${msPrompt}ms ia=${msLlamada}ms total=${msTotal}ms`);

            return {
                accion: parseado.accion.trim(),
                parametros: parseado.parametros || {},
                proveedorUsado: proveedor.nombre
            };

        } catch (error) {
            const msLlamada = Date.now() - tLlamadaInicio;
            console.log(`[PERF] clasificador (${proveedor.nombre}) FALLÓ: ia=${msLlamada}ms — ${error.message}`);
            errores.push(`${proveedor.nombre}: ${error.message}`);
        }
    }

    throw new Error(`Ningún proveedor pudo clasificar. Intentos: ${errores.join(" | ")}`);
}

// ---------------- VALIDACIÓN Y RESOLUCIÓN DE ALIAS ----------------
/**
 * Dado un nombre (canónico o alias de cualquier idioma), devuelve el
 * canónico (abrir_word) si la acción existe y está activa. Null si no.
 */
function resolverCanonico(nombre) {
    if (!nombre || nombre === "ninguna") return nombre || null;

    // 1. Directo por nombre_accion (canónico)
    const directo = db.prepare(`
        SELECT nombre_accion FROM acciones WHERE nombre_accion = ? AND activa = 1
    `).get(nombre);
    if (directo) return directo.nombre_accion;

    // 2. Buscar en nombre_accion_i18n
    const todas = db.prepare(`
        SELECT nombre_accion, nombre_accion_i18n FROM acciones WHERE activa = 1
    `).all();
    for (const a of todas) {
        if (!a.nombre_accion_i18n) continue;
        try {
            const obj = JSON.parse(a.nombre_accion_i18n);
            if (Object.values(obj).includes(nombre)) {
                return a.nombre_accion;
            }
        } catch { /* JSON roto: ignorar */ }
    }
    return null;
}

function accionValida(nombreAccion) {
    if (!nombreAccion || nombreAccion === "ninguna") return true;
    return !!resolverCanonico(nombreAccion);
}

module.exports = {
    clasificar,
    accionValida,
    resolverCanonico,
    invalidarCache,
    ESCUCHA_SIMPLE,
    resetEstadoVoz,
    obtenerUltimaPregunta,
    establecerUltimaPregunta,
    procesarFraseEscuchaActiva,
    obtenerEstadoVoz,
    contextoParaIA,
};
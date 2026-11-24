/**
 * PANEL DE VEXI — servidor modular
 *
 * v4 (30/10/2026): multiidioma real.
 *   - Los prompts se leen de database/prompts/{es,en}.js vía prompts/motor.
 *   - /api/setup/catalogo-completo inyecta contenidoI18n: {es, en} por prompt.
 *   - El wizard guarda promptsContenido como { nombre: {es, en} }.
 *   - seed.js lee ambas variantes.
 *
 * Este archivo es el punto de entrada:
 * - configura Express
 * - conecta rutas y módulos compartidos
 * - inicia el servidor
 *
 * CACHE-INVALIDATION: cuando el panel escribe en tablas que cerebro (:4000)
 * y vexIA (:3000) cachean 30s, se llama a invalidacionCaches.invalidar(motivo)
 * desde los handlers. Fire-and-forget: si un servicio está caído, no rompe
 * el panel. El TTL de 30s actúa como red de seguridad.
 *
 * SETUP: si data/vexi.db no existe, el panel expone /api/setup/estado +
 * /api/setup/catalogo + /api/setup/inicializar. La SPA muestra un wizard de
 * 5 pasos (idioma, acciones, plugins, prompts, preferencias). Al terminar,
 * reconecta en caliente sin reiniciar el proceso.
 */

const express = require("express");
const path = require("node:path");
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");

const rutas = require(path.join(__dirname, "..", "..", "rutas"));
const db = require(path.join(rutas.DB_DIR, "db"));
const { asegurarEsquema, asegurarAccionesEmbebidas } = require(path.join(rutas.DB_DIR, "asegurar-esquema"));
const registrarRutasPlugins = require(path.join(__dirname, "plugins-routes"));

// Una base creada con una versión anterior puede no tener las tablas
// nuevas (rutinas, notificaciones, agenda...). Se completan aquí, antes
// de que cualquier ruta o programador prepare consultas contra ellas.
asegurarEsquema(db);
asegurarAccionesEmbebidas(db);

// ─── CAMBIO v4: prompts multiidioma ───
const promptsMotor = require(path.join(rutas.DB_DIR, "prompts", "motor"));

const { crearConfig } = require("./lib/config");
const { ping, probe } = require("./lib/http");
const { limpiarTextoParaVoz } = require("./lib/text");
const { crearProcessManager } = require("./lib/process-manager");
const { crearGestorCsrf, crearMiddlewareSeguridad } = require("./lib/request-security");
const { crearActividad } = require("./lib/activity");
const { crearInvalidacionCaches } = require("./lib/cache-invalidation");

const registrarChat = require("./routes/chat");
const registrarSystem = require("./routes/system");
const registrarAcciones = require("./routes/acciones");
const registrarPrompts = require("./routes/prompts");
const registrarSkills = require("./routes/skills");
const registrarChatAjustes = require("./routes/chat-ajustes");
const registrarProveedores = require("./routes/proveedores");
const registrarConfiguracion = require("./routes/configuracion");
const registrarVoces = require("./routes/voces");
const registrarActividad = require("./routes/actividad");
const registrarVoz = require("./routes/voz");
const registrarFrases = require("./routes/frases");
const registrarChatVentana = require("./routes/windows-chat");   
const registrarWakewords = require("./routes/wakewords");
const registrarAgentes = require("./routes/agentes");
const registrarOrganizacion = require("./routes/organizacion");
const registrarInteligencia = require("./routes/inteligencia");
const registrarRutinas = require("./routes/rutinas");
const registrarGeografia = require("./routes/geografia");
const registrarCalendario = require("./routes/calendario");
const registrarNotificaciones = require("./routes/notificaciones");
const registrarActualizaciones = require("./routes/actualizaciones");
const { crearServicioActualizaciones } = require("./lib/actualizaciones");
const crearBandeja = require(path.join(__dirname, "..", "organizacion", "bandeja-notificaciones")).crearBandeja;
const geografia = require(path.join(__dirname, "..", "organizacion", "geografia"));
const fechas = require(path.join(__dirname, "..", "organizacion", "fechas"));
const recordatorios = require(path.join(__dirname, "..", "organizacion", "recordatorios"));
const rutinas = require(path.join(__dirname, "..", "automatizacion", "rutinas"));
const { ejecutarAccion: ejecutarAccionRutina } = require(path.join(__dirname, "..", "automatizacion", "ejecutar-accion"));
const { createPluginService } = require(path.join(__dirname, "..", "..", "apps", "engine", "vexi", "lib", "plugins"));

const app = express();
const config = crearConfig(db);
const actividad = crearActividad({ rutas });
const bandeja = crearBandeja(db);
// El buscador de updates reutiliza la bandeja: avisa una vez por versión
// con clave_dedup estable y nunca toca el esquema de notificaciones.
const actualizaciones = crearServicioActualizaciones({ db, config, bandeja });
const processManager = crearProcessManager({ rutas, ping, probe, config });
// Un único secreto CSRF para toda la vida del panel: si cambia, los tokens
// emitidos por los endpoints que protegem mutaciones dejan de ser válidos.
const gestorCsrf = crearGestorCsrf();

// Las rutinas se ejecutan en proceso: necesitan el mismo servicio de
// plugins que vexIA para resolver acciones `plugin:<id>:<accion>`.
const pluginsServicioRutinas = createPluginService({ db, rutas, fs, path });

// DNS rebinding + CSRF: el panel solo es local y todas las mutaciones
// deben venir del origen real del panel.
app.use(crearMiddlewareSeguridad({ puerto: config.PORT }));

const invalidacionCaches = crearInvalidacionCaches({
    cerebroUrl: config.CEREBRO_URL_BASE,
    vexIAUrl: config.VEXI_AI_URL,
    localInvalidar: () => pluginsServicioRutinas.invalidarCache(),
});

app.use(express.json({ limit: "30mb" }));
app.use(express.static(path.join(__dirname, "public")));

// ============================================================
// SETUP — pantalla de bienvenida si la BD no existe
// ============================================================
app.use("/api", (req, res, next) => {
    if (!db.dbExiste() && !req.path.startsWith("/setup/")) {
        return res.status(503).json({
            error: "Base de datos no inicializada",
            setup_requerido: true,
        });
    }
    next();
});

app.get("/api/setup/estado", (req, res) => {
    res.json({ dbExiste: db.dbExiste() });
});

// ============================================================
// CATÁLOGO DEL WIZARD
// ============================================================
// Si database/setup-catalogo.json no existe o está roto, se usa
// este fallback hardcoded (así el wizard nunca queda vacío).
// ============================================================
const CATALOGO_FALLBACK = {
    acciones: [
        { grupo: "Oficina", items: [
            { id: "abrir_word",       nombre: "Microsoft Word",      descripcion: "Abrir y cerrar Word",             default: true },
            { id: "abrir_excel",      nombre: "Microsoft Excel",     descripcion: "Abrir y cerrar Excel",            default: true },
            { id: "abrir_powerpoint", nombre: "Microsoft PowerPoint",descripcion: "Abrir y cerrar PowerPoint",       default: true },
            { id: "abrir_notas",      nombre: "Bloc de notas",       descripcion: "Abrir y cerrar el bloc de notas", default: true },
        ]},
        { grupo: "Navegadores", items: [
            { id: "abrir_brave",  nombre: "Brave",  descripcion: "Abrir y cerrar Brave",  default: true },
            { id: "abrir_chrome", nombre: "Chrome", descripcion: "Abrir y cerrar Chrome", default: false },
        ]},
        { grupo: "Multimedia y mensajería", items: [
            { id: "abrir_youtube",  nombre: "YouTube",  descripcion: "Abrir YouTube en el navegador", default: true },
            { id: "abrir_whatsapp", nombre: "WhatsApp", descripcion: "Abrir WhatsApp Web",            default: true },
        ]},
        { grupo: "Sistema", items: [
            { id: "abrir_calculadora", nombre: "Calculadora",      descripcion: "Abrir y cerrar la calculadora",  default: true },
            { id: "apagar_pc",         nombre: "Apagar el PC",     descripcion: "Apagar la computadora (30s)",    default: true },
            { id: "no_apagar_pc",      nombre: "Cancelar apagado", descripcion: "Cancelar el apagado pendiente",  default: true },
        ]},
        { grupo: "Desarrollo", items: [
            { id: "abrir_vscode", nombre: "VS Code", descripcion: "Abrir y cerrar Visual Studio Code", default: false },
            { id: "abrir_teams",  nombre: "Teams",   descripcion: "Abrir y cerrar Microsoft Teams",    default: false },
        ]},
        { grupo: "Juegos", items: [
            { id: "abrir_steam",     nombre: "Steam",      descripcion: "Abrir y cerrar Steam",         default: false },
            { id: "abrir_epicgames", nombre: "Epic Games", descripcion: "Abrir y cerrar Epic Games",    default: false },
            { id: "abrir_riotgames", nombre: "Riot Games", descripcion: "Abrir y cerrar Riot / League", default: false },
        ]},
    ],
    plugins: [
        { id: "media-player",   nombre: "Reproductor multimedia",  descripcion: "Reproduce música y videos en YouTube, Spotify, Netflix y más.", default: true  },
        { id: "volume",         nombre: "Control de volumen",      descripcion: "Sube, baja, silencia y establece el volumen del sistema.",     default: true  },
        { id: "control-pc",     nombre: "Control del PC (visión)", descripcion: "Mira la pantalla y responde preguntas sobre lo que hay en ella.", default: false },
        { id: "home-assistant", nombre: "Home Assistant",          descripcion: "Controla luces, enchufes, escenas y automatizaciones.",         default: false },
        { id: "node-red",       nombre: "Node-RED",                descripcion: "Dispara flujos de Node-RED por voz.",                          default: false },
        { id: "n8n",            nombre: "n8n",                     descripcion: "Dispara workflows de n8n por voz.",                            default: false },
    ],
    prompts: [
        { id: "sistema_clasificador",    nombre: "Clasificador de acciones",    descripcion: "Cómo {{NOMBRE}} interpreta tus órdenes para decidir qué acción ejecutar.", default: true, bloqueado: true },
        { id: "conversacional",          nombre: "Conversación por voz",        descripcion: "Cómo responde {{NOMBRE}} cuando le hablás sin pedir una acción.",         default: true, bloqueado: true },
        { id: "chat_texto",              nombre: "Chat de texto",               descripcion: "Cómo responde {{NOMBRE}} en el chat escrito del panel.",                  default: true, bloqueado: true },
        { id: "instruccion_archivos",    nombre: "Instrucción de archivos",     descripcion: "Cómo genera documentos (.docx, .xlsx, .pdf, .pptx).",                 default: true, bloqueado: true },
        { id: "instruccion_imagen",      nombre: "Instrucción de imágenes",     descripcion: "Cómo genera imágenes cuando se lo pedís.",                            default: true },
        { id: "titulo_conversacion",     nombre: "Títulos automáticos de chat", descripcion: "Cómo nombra automáticamente las conversaciones nuevas.",              default: true },
        { id: "instruccion_pensamiento", nombre: "Modo pensamiento profundo",   descripcion: "Cómo razona internamente antes de responder en modo pensamiento.",   default: true },
    ],
    idiomas: [
        { id: "es", nombre: "Español", default: true  },
        { id: "en", nombre: "English", default: false },
    ],
    autostart: [
        { id: "nada",     nombre: "No arrancar nada", hint: "Vos prendés los servicios a mano desde el panel.",        default: false },
        { id: "core",     nombre: "Solo core",        hint: "Arranca cerebro, vexIA y chat. La voz la prendés vos.", default: true  },
        { id: "core_voz", nombre: "Core + voz",       hint: "Arranca todo listo para usar, incluida la voz.",           default: false },
    ],
};

// ============================================================
// HELPERS DE PROMPTS MULTIIDIOMA
// ============================================================
// Dado un prompt del catálogo, devuelve { contenido, contenidoI18n }.
// contenidoI18n se llena desde prompts/motor.js (fuente de verdad).
// contenido (string) es legacy, siempre en español, para compatibilidad
// con el código viejo que lo leía como string plano.
// ============================================================
function _enriquecerPrompt(p) {
    const contenidoI18n = {};
    let idiomas = [];

    try {
        idiomas = promptsMotor.idiomasDisponibles(p.id);
        for (const idioma of idiomas) {
            const def = promptsMotor.getDefault(p.id, idioma);
            if (def && String(def).trim()) {
                contenidoI18n[idioma] = def;
            }
        }
    } catch (e) {
        console.warn(`[setup] No se pudo resolver "${p.id}" desde prompts/motor:`, e.message);
    }

    // Fallback final: si promptsMotor no tiene nada (id nuevo que no existe
    // en es.js/en.js), usar el contenido legacy del JSON.
    if (Object.keys(contenidoI18n).length === 0) {
        if (p.contenido && String(p.contenido).trim()) {
            contenidoI18n.es = p.contenido;
        }
    }

    return {
        ...p,
        contenido: contenidoI18n.es || p.contenido || "",
        contenidoI18n,
        ejemploEn: p.ejemploEn || p.ejemplo || undefined,
    };
}

// ============================================================
// GET /api/setup/catalogo-completo
// ============================================================
// Devuelve el catálogo + el contenido multiidioma de cada prompt.
// El wizard lo usa para precargar los textareas del paso 4.
// ============================================================
app.get("/api/setup/catalogo-completo", (req, res) => {
    const catalogoPath = path.join(__dirname, "..", "..", "database", "setup-catalogo.json");
    let catalogo = CATALOGO_FALLBACK;

    if (fs.existsSync(catalogoPath)) {
        try {
            const parsed = JSON.parse(fs.readFileSync(catalogoPath, "utf8"));
            if (parsed.acciones && parsed.plugins && parsed.prompts) {
                catalogo = parsed;
            }
        } catch (e) {
            console.warn("[setup] Error leyendo catálogo, usando fallback:", e.message);
        }
    }

    // CAMBIO v4: cada prompt recibe contenidoI18n: { es, en }
    const promptsConContenido = catalogo.prompts.map(_enriquecerPrompt);

    res.json({
        ...catalogo,
        prompts: promptsConContenido,
    });
});

// ============================================================
// GET /api/setup/catalogo (sin contenido, solo IDs)
// ============================================================
app.get("/api/setup/catalogo", (req, res) => {
    const catalogoPath = path.join(__dirname, "..", "..", "database", "setup-catalogo.json");

    if (fs.existsSync(catalogoPath)) {
        try {
            const contenido = fs.readFileSync(catalogoPath, "utf8");
            const parsed = JSON.parse(contenido);
            if (!parsed.acciones || !parsed.plugins || !parsed.prompts) {
                console.warn("[setup] setup-catalogo.json incompleto. Usando fallback.");
                return res.json(CATALOGO_FALLBACK);
            }
            console.log("[setup] Catálogo leído desde setup-catalogo.json");
            return res.json(parsed);
        } catch (e) {
            console.error("[setup] Error leyendo setup-catalogo.json:", e.message);
            console.error("[setup] Usando catálogo fallback hardcoded.");
            return res.json(CATALOGO_FALLBACK);
        }
    }

    console.log("[setup] setup-catalogo.json no existe. Usando fallback hardcoded.");
    res.json(CATALOGO_FALLBACK);
});

// ============================================================
// POST /api/setup/inicializar
// ============================================================
// Sin cambios funcionales: promptsContenido llega como
// { nombre: { es, en } } y se guarda tal cual en _setup_config.json.
// seed.js ya sabe leer ambos formatos.
// ============================================================
app.post("/api/setup/inicializar", async (req, res) => {
    if (db.dbExiste()) {
        return res.status(400).json({ error: "La base de datos ya existe." });
    }

    const dbDir = path.join(__dirname, "..", "..", "database");
    const schemaPath = path.join(dbDir, "schema.sql");
    const configPath = path.join(dbDir, "_setup_config.json");
    const dbRealPath = db.DB_PATH;
    const seleccion = {
        acciones: Array.isArray(req.body?.acciones) ? req.body.acciones : null,
        accionesCustom: Array.isArray(req.body?.accionesCustom) ? req.body.accionesCustom : [],
        plugins:  Array.isArray(req.body?.plugins)  ? req.body.plugins  : null,
        prompts:  Array.isArray(req.body?.prompts)  ? req.body.prompts  : null,
        promptsContenido: (req.body?.promptsContenido && typeof req.body.promptsContenido === "object")
            ? req.body.promptsContenido
            : null,
        idioma:   typeof req.body?.idioma === "string"     ? req.body.idioma    : "es",
        autostart: typeof req.body?.autostart === "string" ? req.body.autostart : "core",
    };

    console.log("[setup] ==============================");
    console.log("[setup] Inicializando base de datos…");
    console.log("[setup] DB_PATH destino:", dbRealPath);
    console.log("[setup] Selección:");
    console.log("[setup]   Acciones:", seleccion.acciones?.length ?? "(todas por defecto)");
    console.log("[setup]   Acciones personalizadas:", seleccion.accionesCustom.length);
    console.log("[setup]   Plugins:", seleccion.plugins?.length ?? "(todos por defecto)");
    console.log("[setup]   Prompts:", seleccion.prompts?.length ?? "(todos por defecto)");
    console.log("[setup]   Idioma:", seleccion.idioma);
    console.log("[setup]   Autostart:", seleccion.autostart);
    if (seleccion.promptsContenido) {
        const nombres = Object.keys(seleccion.promptsContenido);
        console.log("[setup]   Prompts con contenido customizado:", nombres.length);
        for (const n of nombres.slice(0, 5)) {
            const v = seleccion.promptsContenido[n];
            const idiomas = typeof v === "object" && v !== null ? Object.keys(v).filter(k => v[k] && String(v[k]).trim()) : ["(string)"];
            console.log(`[setup]     · ${n}: ${idiomas.join(", ")}`);
        }
        if (nombres.length > 5) console.log(`[setup]     · … y ${nombres.length - 5} más`);
    }
    console.log("[setup] ==============================");

    try {
        fs.writeFileSync(configPath, JSON.stringify(seleccion, null, 2), "utf8");
        console.log("[setup] Selección guardada en:", configPath);

        if (!fs.existsSync(schemaPath)) {
            return res.status(500).json({ error: `No se encontró schema.sql en ${schemaPath}` });
        }
        const schema = fs.readFileSync(schemaPath, "utf8");
        const dataDir = path.dirname(dbRealPath);
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

        const { DatabaseSync } = require("node:sqlite");
        const dbTemporal = new DatabaseSync(dbRealPath);
        try {
            dbTemporal.exec("PRAGMA journal_mode = WAL;");
            dbTemporal.exec("PRAGMA foreign_keys = ON;");
            dbTemporal.exec(schema);
        } finally {
            dbTemporal.close();
        }
        console.log("[setup] Schema aplicado.");

        const ok = db.reconectar();
        if (!ok) {
            return res.status(500).json({ error: "Reconexión falló tras crear el schema." });
        }
        console.log("[setup] Reconexión OK.");

        console.log("[setup] Ejecutando seed.js…");
        const r2 = spawnSync(process.execPath, ["seed.js"], {
            cwd: dbDir,
            encoding: "utf-8",
            env: {
                ...process.env,
                VEXI_HOME: path.join(__dirname, "..", ".."),
            },
        });

        if (r2.error) {
            return res.status(500).json({ error: "seed.js: " + r2.error.message });
        }
        if (r2.stdout) console.log("[setup] seed stdout:\n" + r2.stdout);
        if (r2.stderr) console.error("[setup] seed stderr:\n" + r2.stderr);
        if (r2.status !== 0) {
            const detalle = (r2.stderr || r2.stdout || "(sin salida)").trim();
            return res.status(500).json({ error: `seed.js código ${r2.status}: ${detalle}` });
        }

        db.reconectar();

        console.log("[setup] ✅ Base de datos lista.");
        res.json({ ok: true, mensaje: "Base de datos creada correctamente." });
    } catch (e) {
        console.error("[setup] Error:", e);
        try { if (fs.existsSync(configPath)) fs.unlinkSync(configPath); } catch {}
        res.status(500).json({ error: "Error inesperado: " + e.message });
    }
});

// ============================================================
// RUTAS NORMALES
// ============================================================
registrarRutasPlugins(app, db, rutas, invalidacionCaches, bandeja);

// Las rutinas comparten el catálogo de acciones con la voz, pero lo
// ejecutan en proceso: no dependen de que vexIA esté levantada.
async function ejecutarAccionParaRutinas(datos) {
    return ejecutarAccionRutina(db, datos.nombre, datos.parametros || {}, {
        pluginService: pluginsServicioRutinas,
    });
}

const deps = {
    app,
    db,
    rutas,
    config,
    ping,
    actividad,
    bandeja,
    actualizaciones,
    processManager,
    gestorCsrf,
    limpiarTextoParaVoz,
    invalidacionCaches,
    ejecutarAccion: ejecutarAccionParaRutinas,
};

registrarChat(app, deps);
registrarSystem(app, deps);
registrarAcciones(app, deps);
registrarPrompts(app, deps);
registrarSkills(app, deps);
registrarChatAjustes(app, deps);
registrarProveedores(app, deps);
registrarConfiguracion(app, deps);
registrarVoces(app, deps);
registrarActividad(app, deps);
registrarVoz(app, deps);
registrarFrases(app, deps);
registrarChatVentana(app, deps);
registrarWakewords(app, deps);
registrarAgentes(app, deps);
registrarOrganizacion(app, deps);
registrarNotificaciones(app, deps);
registrarActualizaciones(app, deps);
registrarInteligencia(app, deps);
registrarRutinas(app, deps);
registrarGeografia(app, deps);
registrarCalendario(app, deps);

// La zona configurada pasa a ser la zona del motor de fechas compartido.
// Si no hay preferencia guardada, se mantiene la hora local del equipo.
try {
    const configGeo = geografia.leerConfig(db);
    fechas.configurarZona(configGeo.zona);
} catch (error) {
    console.warn("[geografía] No se pudo aplicar la zona configurada:", error.message);
}

// Los recordatorios vencidos mientras Vexi estaba cerrada se entregan al
// iniciar y se reintentan periódicamente. Las entregas son idempotentes:
// la UNIQUE de recordatorios_entregas evita duplicados tras un reinicio.
async function procesarRecordatorios() {
    try {
        await recordatorios.procesar(db, { bandeja });
    } catch (error) {
        console.error("[organizacion] no se pudieron procesar recordatorios:", error.message);
    }
}

async function procesarRutinas() {
    try {
        await rutinas.procesar(db, { ejecutarAccion: ejecutarAccionParaRutinas });
    } catch (error) {
        console.error("[rutinas] no se pudieron procesar las rutinas:", error.message);
    }
}

async function procesarAgendaBandeja() {
    try {
        bandeja.procesarAgenda();
    } catch (error) {
        console.error("[bandeja] no se pudo revisar la agenda:", error.message);
    }
    try {
        bandeja.procesarRecordatorios();
    } catch (error) {
        console.error("[bandeja] no se pudo revisar los recordatorios:", error.message);
    }
}

async function procesarActualizaciones() {
    // Sin repositorio configurado el servicio sale en seguida y sin red.
    if (!actualizaciones.repositorio()) return;
    try {
        await actualizaciones.verificar({ forzar: false });
    } catch (error) {
        console.error("[actualizaciones] no se pudo buscar updates:", error.message);
    }
}

async function iniciar() {
    await processManager.recuperarProcesos();

    if (db.dbExiste()) {
        setInterval(procesarRecordatorios, 30000).unref();
        setTimeout(procesarRecordatorios, 1500).unref();

        const intervaloAgenda = Math.max(
            Number(config.getConfig("BANDEJA_AGENDA_INTERVALO_MS", 60000)) || 60000, 5000
        );
        setInterval(procesarAgendaBandeja, intervaloAgenda).unref();
        setTimeout(procesarAgendaBandeja, 2000).unref();

        const intervaloRutinas = Math.max(
            Number(config.getConfig("RUTINAS_INTERVALO_MS", 60000)) || 60000, 5000
        );
        setInterval(procesarRutinas, intervaloRutinas).unref();
        setTimeout(procesarRutinas, 2000).unref();

        // Sondeo de GitHub Releases. El intervalo y el timeout son
        // configurables; el cache interno evita golpear la API en cada
        // arranque o cuando el panel abre varias pestañas.
        const ajustesUpdates = actualizaciones.configuracion();
        setInterval(procesarActualizaciones, ajustesUpdates.intervalo_ms).unref();
        setTimeout(procesarActualizaciones, 12000).unref();
    }

    app.listen(config.PORT, "127.0.0.1", () => {
        console.log("");
        console.log("================================");
        console.log("     PANEL DE VEXI ONLINE");
        console.log("================================");
        console.log(`http://127.0.0.1:${config.PORT}`);
        if (!db.dbExiste()) {
            console.log("");
            console.log("⚠ La base de datos no existe todavía.");
            console.log("  Abrí el panel en el navegador y usá el");
            console.log("  wizard de bienvenida para crearla.");
        }
        console.log("");
    });
}

iniciar().catch((error) => {
    console.error("No se pudo iniciar el panel de Vexi:", error);
    process.exit(1);
});
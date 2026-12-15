/**
 * SERVICIO DE CHAT DE TEXTO — <raíz>\apps\chat\server.js
 *
 * i18n: usa database/i18n-backend.js que lee los MISMOS archivos
 *       lang/*.js que el frontend. Los mensajes user-facing (los
 *       que se guardan como role='sistema' o se devuelven como
 *       {error}) se traducen al idioma activo (configuracion.IDIOMA)
 *       AL MOMENTO DE GENERARSE. Los mensajes históricos NO se
 *       re-traducen si el usuario cambia de idioma (son registro
 *       histórico, igual que WhatsApp).
 */
const express = require("express");
const path = require("node:path");
const fs = require("node:fs");
const rutas = require(path.join(__dirname, "..", "..", "rutas"));
const defaults = require(path.join(__dirname, "..", "..", "config-defaults"));
const db = require(path.join(rutas.DB_DIR, "db"));
const i18n = require(path.join(rutas.DB_DIR, "i18n-backend"));
const notificacionesWindows = require(path.join(__dirname, "..", "..", "private", "organizacion", "notificaciones"));
const { extraerTextoDeAdjunto } = require("./extraerTexto");
const { generarBufferDeArchivo, esBinarioGenerable } = require("./generarArchivo");
const { registrarEspacios } = require("./espacios");

const app = express();

// Rebinding DNS / CSRF: este servicio no expone CORS y solo debe ser
// alcanzable con Host local. El proxy del panel y el de la ventana pasan
// por aquí; una página remota no puede falsificar el Host desde el navegador.
app.use((req, res, next) => {
    const host = String(req.headers.host || "").toLowerCase();
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) {
        return res.status(403).json({ error: _t("chat.error.host_no_permitido") });
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    return next();
});
app.use(express.json({ limit: "30mb" }));

function getConfig(clave, porDefecto) {
    const fila = db.prepare("SELECT valor, tipo FROM configuracion WHERE clave = ?").get(clave);
    if (!fila) return porDefecto;
    if (fila.tipo === "int") return parseInt(fila.valor, 10);
    if (fila.tipo === "float") return parseFloat(fila.valor);
    if (fila.tipo === "bool") return ["1", "true"].includes(fila.valor.toLowerCase());
    return fila.valor;
}

function _idiomaActivo() {
    try {
        const fila = db.prepare("SELECT valor FROM configuracion WHERE clave='IDIOMA'").get();
        return (fila?.valor === "en") ? "en" : "es";
    } catch { return "es"; }
}

function _t(clave, params = {}) {
    return i18n.t(clave, params, _idiomaActivo());
}

// Valida el :id antes de interpolarlo en una URL interna del servicio de
// agentes (evita path-traversal y errores opacos del lado del agente).
function parIdAgente(req) {
    const id = Number(req.params?.id);
    if (!Number.isInteger(id) || id <= 0) {
        const e = new Error(_t("chat.error.id_invalido"));
        e.status = 400;
        throw e;
    }
    return id;
}

const PORT = Number(process.env.CHAT_PORT) || getConfig("CHAT_PORT", defaults.ports.CHAT_PORT);

// Espacio por defecto (Etapa 1): se crea solo al primer uso.
try {
    const { homedir } = require("node:os");
    const fs = require("node:fs");
    const path = require("node:path");
    const defaultPath = process.env.AGENTES_ESPACIO_DEFECTO_RUTA
        || path.join(homedir(), "Documents", "Vexi", "Espacio");
    const existe = db.prepare(`SELECT id FROM workspaces WHERE es_defecto = 1`).get();
    if (!existe) {
        fs.mkdirSync(defaultPath, { recursive: true });
        const jaula = require(path.join(rutas.AGENTS_DIR, "jaula"));
        let validada = defaultPath;
        try { validada = jaula.validarWorkspace(defaultPath, { dataDir: rutas.DATA_DIR, vexiRoot: rutas.ROOT }); } catch { validada = defaultPath; }
        db.prepare(`UPDATE workspaces SET es_defecto = 0`).run();
        db.prepare(`INSERT OR IGNORE INTO workspaces (nombre, ruta_absoluta, es_repo_git, rama_base, activo, es_defecto, indexar) VALUES (?, ?, 0, 'main', 1, 1, 1)`).run("Mi espacio", validada);
    }
} catch (e) {
    console.warn(_t("backend.log.espacio_defecto"), e.message);
}
const VEXI_AI_URL = process.env.VEXI_AI_URL || getConfig("VEXI_AI_URL", defaults.urls.VEXI_AI_URL);
const TIMEOUT_VEXI_AI = getConfig("TIMEOUT_VEXI_AI", 20000);
const AGENTES_PORT_CFG = getConfig("AGENTES_PORT", defaults.ports.AGENTES_PORT);
const AGENTES_URL = process.env.VEXI_AGENTES_URL || rutas.urlLocal(AGENTES_PORT_CFG);

function leerTokenAgentes() {
    try {
        const fs = require("node:fs");
        const path = require("node:path");
        const p = path.join(rutas.AGENTS_DATA_DIR, "agents.token");
        return fs.readFileSync(p, "utf8").trim();
    } catch { return null; }
}

const ARCHIVOS_DIR = rutas.ARCHIVOS_DIR;
if (!fs.existsSync(ARCHIVOS_DIR)) fs.mkdirSync(ARCHIVOS_DIR, { recursive: true });

// Los adjuntos se sirven sólo por /api/archivos/:id/descargar, que fuerza
// Content-Disposition: attachment. El estático permitía servir HTML/SVG
// subidos en el mismo origen del chat.
function urlDescarga(idArchivo) {
    return rutas.urlLocal(PORT, `api/archivos/${idArchivo}/descargar`);
}

app.get("/api/archivos/:id/descargar", (req, res) => {
    const archivo = db.prepare(`SELECT * FROM chat_archivos WHERE id = ?`).get(req.params.id);
    if (!archivo) return res.status(404).json({ error: _t("chat.error.archivo_no_existe") });
    const rutaArchivo = rutas.resolverRuta(archivo.ruta);
    if (!fs.existsSync(rutaArchivo)) return res.status(410).json({ error: _t("chat.error.archivo_no_disco") });
    res.download(rutaArchivo, archivo.nombre_archivo, (err) => {
        if (err && !res.headersSent) res.status(500).json({ error: _t("chat.error.archivo_no_enviar") });
    });
});

app.delete("/api/archivos/:id", (req, res) => {
    const archivo = db.prepare(`SELECT * FROM chat_archivos WHERE id = ?`).get(req.params.id);
    if (!archivo) return res.status(404).json({ error: _t("chat.error.archivo_no_existe") });
    try {
        fs.unlinkSync(rutas.resolverRuta(archivo.ruta));
    } catch (e) {
        if (e.code !== "ENOENT") {
            return res.status(409).json({
                error: _t("chat.error.archivo_no_borrar", {
                    nombre: archivo.nombre_archivo,
                    code: e.code || e.message,
                }),
            });
        }
    }
    db.prepare(`DELETE FROM chat_archivos WHERE id = ?`).run(archivo.id);
    res.json({ ok: true });
});

// Avisos del chat (respuesta lista): usan el MISMO toast nativo de Windows
// que Tareas, Finanzas, agenda y plugins, con el interruptor global.
app.post("/api/notificaciones/nativa", async (req, res) => {
    const titulo = String(req.body?.titulo || "").trim().slice(0, 200);
    const mensaje = String(req.body?.mensaje || "").trim().slice(0, 2000);
    if (!titulo) return res.status(400).json({ ok: false, error: _t("chat.error.solicitud_invalida") });
    const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'NOTIFICACIONES_WINDOWS'").get();
    const valor = String(fila?.valor ?? "1").trim().toLowerCase();
    if (!["1", "true", "si", "sí", "on"].includes(valor)) {
        return res.json({ ok: true, entregada: false, motivo: "desactivada" });
    }
    try {
        const resultado = await notificacionesWindows.notificar({ titulo, mensaje, hablar: false });
        res.json({ ok: resultado.ok !== false, entregada: resultado.ok === true, ...resultado });
    } catch (error) {
        res.status(500).json({ ok: false, error: error.message });
    }
});

const LIMITE_TEXTO_ADJUNTO = 20000;

function esImagenAdjunto(tipoMime) {
    return !!(tipoMime && tipoMime.startsWith("image/"));
}

async function guardarAdjuntosUsuario(chatId, mensajeId, adjuntos) {
    const paravexIA = [];
    for (const a of adjuntos) {
        if (!a || !a.nombre || !a.contenidoBase64) continue;
        const nombreSeguro = String(a.nombre).replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || "adjunto";
        const tipoMime = a.tipoMime || "application/octet-stream";
        const buffer = Buffer.from(a.contenidoBase64, "base64");
        const rutaFinal = path.join(ARCHIVOS_DIR, `${chatId}-${mensajeId}-${Date.now()}-${nombreSeguro}`);
        fs.writeFileSync(rutaFinal, buffer);
        db.prepare(`
            INSERT INTO chat_archivos (mensaje_id, nombre_archivo, ruta, tipo_mime, creado_en)
            VALUES (?, ?, ?, ?, ?)
        `).run(mensajeId, nombreSeguro, rutas.rutaParaGuardar(rutaFinal), tipoMime, Date.now());

        const esImagen = esImagenAdjunto(tipoMime);
        const entrada = { nombre: nombreSeguro, tipoMime, esImagen };
        if (esImagen) {
            entrada.contenidoBase64 = a.contenidoBase64;
        } else {
            const extraido = await extraerTextoDeAdjunto(buffer, nombreSeguro, tipoMime);
            if (extraido.textoOk) {
                let texto = extraido.texto;
                if (texto.length > LIMITE_TEXTO_ADJUNTO) {
                    texto = texto.slice(0, LIMITE_TEXTO_ADJUNTO) + _t("backend.texto.truncado");
                }
                entrada.contenidoTexto = texto;
            } else {
                console.log("(" + _t("backend.log.extraccion", { nombre: nombreSeguro, motivo: extraido.motivo }) + ")");
            }
        }
        paravexIA.push(entrada);
    }
    return paravexIA;
}

const LIMITE_ARCHIVOS_PREVIOS = 3;

async function obtenerArchivosGeneradosComoAdjuntos(chatId, hastaMensajeId = null) {
    // En "rehacer" los archivos posteriores al punto de corte están por
    // borrarse: no deben viajar como contexto del nuevo intento.
    const filas = db.prepare(`
        SELECT ca.nombre_archivo, ca.ruta, ca.tipo_mime, ca.creado_en
        FROM chat_archivos ca
        JOIN chat_mensajes cm ON cm.id = ca.mensaje_id
        WHERE cm.chat_id = ? AND cm.role = 'assistant'
          AND (? IS NULL OR cm.id <= ?)
        ORDER BY ca.creado_en DESC
    `).all(chatId, hastaMensajeId, hastaMensajeId);

    const vistos = new Set();
    const ultimos = [];
    for (const f of filas) {
        if (vistos.has(f.nombre_archivo)) continue;
        vistos.add(f.nombre_archivo);
        ultimos.push(f);
        if (ultimos.length >= LIMITE_ARCHIVOS_PREVIOS) break;
    }

    const adjuntos = [];
    for (const f of ultimos) {
        if (!fs.existsSync(rutas.resolverRuta(f.ruta))) continue;
        const buffer = fs.readFileSync(rutas.resolverRuta(f.ruta));
        const extraido = await extraerTextoDeAdjunto(buffer, f.nombre_archivo, f.tipo_mime || "");
        if (!extraido.textoOk) continue;
        let texto = extraido.texto;
        if (texto.length > LIMITE_TEXTO_ADJUNTO) {
            texto = texto.slice(0, LIMITE_TEXTO_ADJUNTO) + "\n[...archivo truncado, seguía más contenido...]";
        }
        adjuntos.push({
            nombre: f.nombre_archivo,
            tipoMime: f.tipo_mime,
            esImagen: false,
            contenidoTexto:
                `[Contenido ACTUAL de "${f.nombre_archivo}", que vos mismo generaste antes en este chat. ` +
                `Si el usuario pide modificarlo, devolvé el archivo COMPLETO ya actualizado, en el mismo ` +
                `formato de bloque \`\`\`archivo:, nunca solo el cambio ni base64.]\n\n${texto}`,
        });
    }
    return adjuntos;
}

async function postJSON(url, body, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const resp = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: controller.signal,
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

async function generarTituloEnBackground(chatId, textoMensaje, proveedorId = null) {
    try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        const r = await fetch(`${VEXI_AI_URL}/vexi/titulo`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            // El título debe usar el proveedor elegido para el chat; si no,
            // el primero del orden podía ser uno sin visión o sin clave.
            body: JSON.stringify({ texto: textoMensaje, proveedorId }),
            signal: controller.signal,
        });
        clearTimeout(timer);
        if (!r.ok) return;
        const data = await r.json().catch(() => ({}));
        if (!data.titulo) return;
        db.prepare(`UPDATE chats SET titulo = ? WHERE id = ?`).run(data.titulo, chatId);
        console.log("→", _t("backend.log.titulo", { id: chatId, titulo: data.titulo }));
    } catch (e) {
        console.log("(" + _t("backend.log.titulo_fallo", { id: chatId, motivo: e.message }) + ")");
    }
}

function mapMensaje(m) {
    const archivos = db.prepare(`
        SELECT id, nombre_archivo, ruta, tipo_mime FROM chat_archivos WHERE mensaje_id = ?
    `).all(m.id).map((a) => ({ id: a.id, nombre_archivo: a.nombre_archivo, tipo_mime: a.tipo_mime, url: urlDescarga(a.id) }));
    return { ...m, archivos };
}

// ============================================================
// CHATS
// ============================================================
app.get("/api/chats", (req, res) => {
    res.json(db.prepare(`
        SELECT * FROM chats
        ORDER BY
            CASE WHEN fijado_en IS NULL THEN 1 ELSE 0 END ASC,
            fijado_en DESC,
            actualizado_en DESC
    `).all());
});

app.patch("/api/chats/:id/fijar", (req, res) => {
    const chat = db.prepare(`SELECT id FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });
    const fijado = !!req.body?.fijado;
    db.prepare(`UPDATE chats SET fijado_en = ? WHERE id = ?`)
        .run(fijado ? Date.now() : null, req.params.id);
    res.json(db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id));
});

app.post("/api/chats/:id/duplicar", (req, res) => {
    const original = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id);
    if (!original) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });

    const ahora = Date.now();
    const nuevoTitulo = `${original.titulo} (copia)`.slice(0, 80);

    const infoChat = db.prepare(`
        INSERT INTO chats (titulo, proveedor_preferido_id, creado_en, actualizado_en)
        VALUES (?, ?, ?, ?)
    `).run(nuevoTitulo, original.proveedor_preferido_id, ahora, ahora);
    const nuevoChatId = infoChat.lastInsertRowid;

    const mensajes = db.prepare(`
        SELECT * FROM chat_mensajes WHERE chat_id = ? ORDER BY id ASC
    `).all(original.id);

    const mapaMensajes = new Map();
    for (const m of mensajes) {
        const info = db.prepare(`
            INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
            VALUES (?, ?, ?, ?, ?)
        `).run(nuevoChatId, m.role, m.content, m.proveedor, m.creado_en);
        mapaMensajes.set(m.id, info.lastInsertRowid);
    }

    const archivos = db.prepare(`
        SELECT ca.* FROM chat_archivos ca
        JOIN chat_mensajes cm ON cm.id = ca.mensaje_id
        WHERE cm.chat_id = ?
    `).all(original.id);

    for (const a of archivos) {
        const nuevoMensajeId = mapaMensajes.get(a.mensaje_id);
        if (!nuevoMensajeId) continue;

        const rutaVieja = rutas.resolverRuta(a.ruta);
        if (!fs.existsSync(rutaVieja)) continue;

        const nuevoNombre = `${nuevoChatId}-${nuevoMensajeId}-${Date.now()}-${a.nombre_archivo}`;
        const rutaNueva = path.join(ARCHIVOS_DIR, nuevoNombre);

        try {
            fs.copyFileSync(rutaVieja, rutaNueva);
        } catch (e) {
            console.warn(_t("backend.log.copiar", { nombre: a.nombre_archivo, motivo: e.message }));
            continue;
        }

        db.prepare(`
            INSERT INTO chat_archivos (mensaje_id, nombre_archivo, ruta, tipo_mime, creado_en)
            VALUES (?, ?, ?, ?, ?)
        `).run(nuevoMensajeId, a.nombre_archivo, rutas.rutaParaGuardar(rutaNueva), a.tipo_mime, a.creado_en);
    }

    res.json(db.prepare(`SELECT * FROM chats WHERE id = ?`).get(nuevoChatId));
});

app.get("/api/chats/buscar", (req, res) => {
    const q = String(req.query.q || "").trim();
    if (!q) return res.json([]);

    const like = "%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%";

    const filas = db.prepare(`
        SELECT
            c.id,
            c.titulo,
            c.actualizado_en,
            (SELECT substr(m.content, 1, 300)
             FROM chat_mensajes m
             WHERE m.chat_id = c.id AND m.content LIKE ? ESCAPE '\\'
             ORDER BY m.id ASC
             LIMIT 1) AS fragmento,
            (SELECT COUNT(*)
             FROM chat_mensajes m
             WHERE m.chat_id = c.id AND m.content LIKE ? ESCAPE '\\') AS coincidencias
        FROM chats c
        LEFT JOIN chat_mensajes m ON m.chat_id = c.id
        WHERE c.titulo LIKE ? ESCAPE '\\'
           OR m.content LIKE ? ESCAPE '\\'
        GROUP BY c.id
        ORDER BY c.actualizado_en DESC
        LIMIT 100
    `).all(like, like, like, like);

    res.json(filas);
});

app.get("/api/chats/:id", (req, res) => {
    const chat = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });
    res.json(chat);
});

app.post("/api/chats", (req, res) => {
    const ahora = Date.now();
    const defaultTitulo = _t("chat.default_title");
    const titulo = (req.body?.titulo || defaultTitulo).toString().trim().slice(0, 80) || defaultTitulo;
    const proveedorId = req.body?.proveedorId || null;
    const info = db.prepare(`
        INSERT INTO chats (titulo, proveedor_preferido_id, creado_en, actualizado_en)
        VALUES (?, ?, ?, ?)
    `).run(titulo, proveedorId, ahora, ahora);
    res.json(db.prepare(`SELECT * FROM chats WHERE id = ?`).get(info.lastInsertRowid));
});

app.patch("/api/chats/:id", (req, res) => {
    const actual = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id);
    if (!actual) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });

    const tieneProveedor = "proveedorId" in (req.body || {});
    const tienePrompt = "promptSistema" in (req.body || {});
    const tieneModo = "modoPensamiento" in (req.body || {});

    const nuevoProveedor = tieneProveedor
        ? (req.body.proveedorId ? Number(req.body.proveedorId) : null)
        : actual.proveedor_preferido_id;

    const nuevoPrompt = tienePrompt
        ? (typeof req.body.promptSistema === "string" && req.body.promptSistema.trim()
            ? req.body.promptSistema.trim()
            : null)
        : actual.prompt_sistema;

    const nuevoModo = tieneModo
        ? (req.body.modoPensamiento ? 1 : 0)
        : actual.modo_pensamiento;

    const tieneEspacio = "espacioId" in (req.body || {});
    const tieneModoAgente = "modoAgente" in (req.body || {});

    let nuevoEspacioId = actual.espacio_id;
    if (tieneEspacio) {
        nuevoEspacioId = req.body.espacioId ? Number(req.body.espacioId) : null;
    }

    let nuevoModoAgente = actual.modo_agente;
    if (tieneModoAgente) {
        const v = req.body.modoAgente;
        // Aceptamos valores nuevos (TEXT) y antiguos (0/1) por compatibilidad.
        const modos = ["solo_lectura", "preguntar", "auto"];
        if (typeof v === "string" && modos.includes(v.toLowerCase())) {
            nuevoModoAgente = v.toLowerCase();
        } else if (typeof v === "string" && ["escritura", "1", "true"].includes(v.toLowerCase())) {
            nuevoModoAgente = "auto";
        } else if (typeof v === "string" && ["0", "false", "lectura"].includes(v.toLowerCase())) {
            nuevoModoAgente = "preguntar";
        } else if (typeof v === "boolean") {
            nuevoModoAgente = v ? "auto" : "preguntar";
        }
    }

    db.prepare(`UPDATE chats SET proveedor_preferido_id = ?, prompt_sistema = ?, modo_pensamiento = ?,
        espacio_id = ?, modo_agente = ? WHERE id = ?`)
        .run(nuevoProveedor, nuevoPrompt, nuevoModo, nuevoEspacioId, nuevoModoAgente, req.params.id);
    res.json(db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id));
});

app.delete("/api/chats/:id", (req, res) => {
    const chat = db.prepare(`SELECT id FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });

    const archivos = db.prepare(`
        SELECT ca.ruta FROM chat_archivos ca
        JOIN chat_mensajes cm ON cm.id = ca.mensaje_id
        WHERE cm.chat_id = ?
    `).all(req.params.id);
    for (const a of archivos) {
        try { fs.unlinkSync(rutas.resolverRuta(a.ruta)); } catch { /* ya no estaba */ }
    }

    db.prepare(`DELETE FROM chat_archivos WHERE mensaje_id IN (SELECT id FROM chat_mensajes WHERE chat_id = ?)`).run(req.params.id);
    db.prepare(`DELETE FROM chat_mensajes WHERE chat_id = ?`).run(req.params.id);
    db.prepare(`DELETE FROM chats WHERE id = ?`).run(req.params.id);
    res.json({ ok: true, archivos_borrados: archivos.length });
});

app.get("/api/chats/:id/mensajes", (req, res) => {
    const chat = db.prepare(`SELECT id FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });
    const mensajes = db.prepare(`SELECT * FROM chat_mensajes WHERE chat_id = ? ORDER BY id ASC`).all(req.params.id);
    res.json(mensajes.map(mapMensaje));
});

app.get("/api/chats/:id/archivos", (req, res) => {
    const chat = db.prepare(`SELECT id FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });

    const archivos = db.prepare(`
        SELECT ca.id, ca.nombre_archivo, ca.tipo_mime, ca.creado_en, cm.role AS origen
        FROM chat_archivos ca
        JOIN chat_mensajes cm ON cm.id = ca.mensaje_id
        WHERE cm.chat_id = ?
        ORDER BY ca.creado_en DESC
    `).all(req.params.id);

    res.json(archivos.map((a) => ({
        id: a.id,
        nombre_archivo: a.nombre_archivo,
        tipo_mime: a.tipo_mime,
        creado_en: a.creado_en,
        origen: a.origen,
        url: urlDescarga(a.id),
    })));
});

// ============================================================
// ENVIAR MENSAJE (no-streaming)
// ============================================================
app.post("/api/chats/:id/mensajes", async (req, res) => {
    const chat = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });

    const texto = (req.body?.texto || "").toString().trim();
    if (!texto) return res.status(400).json({ error: _t("chat.error.msg_vacio") });

    const proveedorId = req.body?.proveedorId || chat.proveedor_preferido_id || null;
    const adjuntosSubidos = Array.isArray(req.body?.adjuntos) ? req.body.adjuntos : [];
    const ninguno = _t("backend.log.ningun_proveedor");
    console.log("→", _t("backend.log.proveedor", {
        id: chat.id,
        recibido: req.body?.proveedorId ?? ninguno,
        preferido: chat.proveedor_preferido_id ?? ninguno,
        usado: proveedorId ?? _t("backend.log.automatico"),
        adjuntos: adjuntosSubidos.length,
    }));

    const infoMensajeUsuario = db.prepare(`
        INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
        VALUES (?, 'user', ?, NULL, ?)
    `).run(chat.id, texto, Date.now());
    const mensajeUsuarioId = infoMensajeUsuario.lastInsertRowid;

    const adjuntosParaIA = adjuntosSubidos.length ? await guardarAdjuntosUsuario(chat.id, mensajeUsuarioId, adjuntosSubidos) : [];
    const archivosPrevios = await obtenerArchivosGeneradosComoAdjuntos(chat.id);
    const adjuntosCompletos = [...adjuntosParaIA, ...archivosPrevios];

    const historial = db.prepare(`
        SELECT role, content FROM chat_mensajes
        WHERE chat_id = ? AND role IN ('user','assistant')
        ORDER BY id ASC
    `).all(chat.id).slice(0, -1);

    try {
        const { ok, data } = await postJSON(`${VEXI_AI_URL}/vexi/chat`, {
            texto, historial, proveedorId, adjuntos: adjuntosCompletos,
            promptSistema: chat.prompt_sistema || null,
            modoPensamiento: chat.modo_pensamiento === 1,
        }, TIMEOUT_VEXI_AI);

        if (!ok) {
            const avisos = (data.avisos || []).join(" ");
            const msgError = [data.error, avisos].filter(Boolean).join(" ") || _t("chat.error.sin_respuesta");
            const info = db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, msgError, Date.now());
            db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);
            return res.status(502).json({ ok: false, error: msgError, mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(info.lastInsertRowid)) });
        }

        if ((data.avisos || []).length) {
            db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, _t("chat.system.fallback", {
                prov: data.proveedor,
                avisos: data.avisos.join(" "),
            }), Date.now());
        }
        const uso = data.uso || {};
        const info = db.prepare(`
            INSERT INTO chat_mensajes
                (chat_id, role, content, proveedor, creado_en,
                 tokens_prompt, tokens_completion, tokens_total, modelo)
            VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?, ?)
        `).run(
            chat.id, data.respuesta, data.proveedor, Date.now(),
            uso.prompt_tokens ?? null,
            uso.completion_tokens ?? null,
            uso.total_tokens ?? null,
            uso.modelo ?? null
        );
        const mensajeId = info.lastInsertRowid;

        const avisosArchivos = [];
        for (const archivo of (data.archivos || [])) {
            let nombreSeguro = String(archivo.nombre).replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || "archivo.txt";

            let buffer;
            if (archivo.contenidoBase64) {
                buffer = Buffer.from(archivo.contenidoBase64, "base64");
            } else if (esBinarioGenerable(nombreSeguro)) {
                const r = await generarBufferDeArchivo(nombreSeguro, archivo.contenido ?? "");
                if (r.aviso) avisosArchivos.push(r.aviso);
                if (!r.buffer) continue;
                buffer = r.buffer;
                nombreSeguro = r.nombre;
            } else {
                buffer = Buffer.from(archivo.contenido ?? "", "utf8");
            }

            const rutaFinal = path.join(ARCHIVOS_DIR, `${chat.id}-${mensajeId}-${Date.now()}-${nombreSeguro}`);
            fs.writeFileSync(rutaFinal, buffer);

            db.prepare(`
                INSERT INTO chat_archivos (mensaje_id, nombre_archivo, ruta, tipo_mime, creado_en)
                VALUES (?, ?, ?, ?, ?)
            `).run(mensajeId, nombreSeguro, rutas.rutaParaGuardar(rutaFinal), archivo.tipoMime || null, Date.now());
        }

        for (const aviso of avisosArchivos) {
            db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, aviso, Date.now());
        }

        // El chat tiene título default ("Nuevo chat" / "New chat") →
        // lo reemplazamos por el primer mensaje y generamos título corto.
        const defaultTitulo = _t("chat.default_title");
        if (chat.titulo === defaultTitulo) {
            db.prepare(`UPDATE chats SET titulo = ? WHERE id = ?`).run(texto.slice(0, 60), chat.id);
            generarTituloEnBackground(chat.id, texto, chat.proveedor_preferido_id || null).catch(() => {});
        }
        db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);

        res.json({
            ok: true,
            mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(mensajeId)),
            avisos: data.avisos || [],
        });
    } catch (error) {
        const msgErr = _t("chat.error.vexIA_no_responde", { err: error.message });
        const info = db.prepare(`
            INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
            VALUES (?, 'sistema', ?, NULL, ?)
        `).run(chat.id, msgErr, Date.now());
        db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);
        res.status(502).json({ ok: false, error: msgErr, mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(info.lastInsertRowid)) });
    }
});

// ============================================================
// ENVIAR MENSAJE CON STREAMING (SSE)
// ============================================================
app.post("/api/chats/:id/mensajes/stream", async (req, res) => {
    const chat = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });

    const texto = (req.body?.texto || "").toString().trim();
    if (!texto) return res.status(400).json({ error: _t("chat.error.msg_vacio") });

    const proveedorId = req.body?.proveedorId || chat.proveedor_preferido_id || null;
    const adjuntosSubidos = Array.isArray(req.body?.adjuntos) ? req.body.adjuntos : [];

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (res.socket) res.socket.setNoDelay(true);
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    const enviar = (obj) => {
        try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { /* cerrada */ }
    };

    const infoMensajeUsuario = db.prepare(`
        INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
        VALUES (?, 'user', ?, NULL, ?)
    `).run(chat.id, texto, Date.now());
    const mensajeUsuarioId = infoMensajeUsuario.lastInsertRowid;

    const adjuntosParaIA = adjuntosSubidos.length
        ? await guardarAdjuntosUsuario(chat.id, mensajeUsuarioId, adjuntosSubidos)
        : [];
    const archivosPrevios = await obtenerArchivosGeneradosComoAdjuntos(chat.id);
    const adjuntosCompletos = [...adjuntosParaIA, ...archivosPrevios];

    const historial = db.prepare(`
        SELECT role, content FROM chat_mensajes
        WHERE chat_id = ? AND role IN ('user','assistant')
        ORDER BY id ASC
    `).all(chat.id).slice(0, -1);

    enviar({
        type: "user",
        mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(mensajeUsuarioId))
    });

    let acumulado = "";
    let respuestaFinal = null;
    let proveedorUsado = null;
    let usoFinal = null;
    let archivosFinales = [];
    let avisosFinales = [];
    let errorFinal = null;
    let llegoAlFin = false;

    const controller = new AbortController();
    res.on("close", () => {
        if (!res.writableEnded) controller.abort();
    });

    const usaAgente = !!chat.espacio_id;
    try {
        let urlDestino;
        let bodyDestino;
        const headersDestino = { "Content-Type": "application/json" };
        if (usaAgente) {
            urlDestino = `${AGENTES_URL}/chat/turno`;
            const token = leerTokenAgentes();
            if (token) headersDestino["x-vexi-token"] = token;
            bodyDestino = JSON.stringify({
                chat_id: chat.id,
                texto, espacio_id: chat.espacio_id,
                modo_agente: ["solo_lectura", "preguntar", "auto"].includes(chat.modo_agente)
                    ? chat.modo_agente : (chat.modo_agente === 1 ? "auto" : "preguntar"),
            });
        } else {
            urlDestino = `${VEXI_AI_URL}/vexi/chat/stream`;
            bodyDestino = JSON.stringify({
                texto, historial, proveedorId, adjuntos: adjuntosCompletos,
                promptSistema: chat.prompt_sistema || null,
                modoPensamiento: chat.modo_pensamiento === 1,
            });
        }
        const resp = await fetch(urlDestino, {
            method: "POST",
            headers: headersDestino,
            body: bodyDestino,
            signal: controller.signal
        });

        if (!resp.ok || !resp.body) {
            throw new Error(_t("chat.error.vexIA_http", { status: resp.status }));
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const eventos = buffer.split("\n\n");
            buffer = eventos.pop();

            for (const bloque of eventos) {
                const linea = bloque.split("\n").find(l => l.startsWith("data:"));
                if (!linea) continue;
                let payload;
                try { payload = JSON.parse(linea.slice(5).trim()); } catch { continue; }

                if (payload.type === "chunk") {
                    acumulado += payload.text;
                    enviar({ type: "chunk", text: payload.text });
                } else if (payload.type === "inicio") {
                    proveedorUsado = payload.proveedor;
                    enviar({ type: "inicio", proveedor: payload.proveedor });
                } else if (payload.type === "fin") {
                    proveedorUsado = payload.proveedor;
                    archivosFinales = payload.archivos || [];
                    avisosFinales = payload.avisos || [];
                    respuestaFinal = payload.respuesta || null;
                    usoFinal = payload.uso || null;
                    llegoAlFin = true;
                } else if (payload.type === "error") {
                    errorFinal = (payload.avisos || []).join(" ") || _t("chat.error.provider");
                    avisosFinales = payload.avisos || [];
                } else if (payload.type && String(payload.type).startsWith("agente_")) {
                    enviar(payload);
                }
            }
        }
    } catch (error) {
        if (error.name !== "AbortError") errorFinal = error.message;
    }

    try {
        if (errorFinal && !acumulado.trim()) {
            const info = db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, errorFinal, Date.now());
            db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);
            enviar({ type: "error", error: errorFinal, mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(info.lastInsertRowid)) });
            res.end();
            return;
        }

        if (!llegoAlFin && acumulado.trim()) {
            const info = db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'assistant', ?, ?, ?)
            `).run(chat.id, acumulado, proveedorUsado, Date.now());
            const mensajeId = info.lastInsertRowid;
            db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);
            enviar({
                type: "fin",
                mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(mensajeId)),
                avisos: avisosFinales,
                cortado: true,
            });
            res.end();
            return;
        }

        if (!acumulado.trim()) {
            // Si el motor mandó avisos concretos, mostrarlos; el mensaje
            // genérico sólo queda para el caso sin ningún detalle.
            const errorMsg = errorFinal
                || (avisosFinales.length ? avisosFinales.join(" ") : _t("chat.error.todos_proveedores"));
            const info = db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, errorMsg, Date.now());
            enviar({ type: "error", error: errorMsg, mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(info.lastInsertRowid)) });
            res.end();
            return;
        }

        // Recién acá hay respuesta que guardar: la cola vieja se borra
        // junto con la edición, en una transacción, y luego se inserta.

        if (avisosFinales.length) {
            db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, _t("chat.system.fallback", {
                prov: proveedorUsado,
                avisos: avisosFinales.join(" "),
            }), Date.now());
        }

        const contenidoAGuardar = respuestaFinal || acumulado;
        const uso = usoFinal || {};
        const info = db.prepare(`
            INSERT INTO chat_mensajes
                (chat_id, role, content, proveedor, creado_en,
                 tokens_prompt, tokens_completion, tokens_total, modelo)
            VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?, ?)
        `).run(
            chat.id, contenidoAGuardar, proveedorUsado, Date.now(),
            uso.prompt_tokens ?? null,
            uso.completion_tokens ?? null,
            uso.total_tokens ?? null,
            uso.modelo ?? null
        );
        const mensajeId = info.lastInsertRowid;

        for (const archivo of archivosFinales) {
            let nombreSeguro = String(archivo.nombre).replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || "archivo.txt";
            let buffer;
            if (archivo.contenidoBase64) {
                buffer = Buffer.from(archivo.contenidoBase64, "base64");
            } else if (esBinarioGenerable(nombreSeguro)) {
                const r = await generarBufferDeArchivo(nombreSeguro, archivo.contenido ?? "");
                if (!r.buffer) continue;
                buffer = r.buffer;
                nombreSeguro = r.nombre;
            } else {
                buffer = Buffer.from(archivo.contenido ?? "", "utf8");
            }
            const rutaFinal = path.join(ARCHIVOS_DIR, `${chat.id}-${mensajeId}-${Date.now()}-${nombreSeguro}`);
            fs.writeFileSync(rutaFinal, buffer);
            db.prepare(`
                INSERT INTO chat_archivos (mensaje_id, nombre_archivo, ruta, tipo_mime, creado_en)
                VALUES (?, ?, ?, ?, ?)
            `).run(mensajeId, nombreSeguro, rutas.rutaParaGuardar(rutaFinal), archivo.tipoMime || null, Date.now());
        }

        const defaultTitulo = _t("chat.default_title");
        if (chat.titulo === defaultTitulo) {
            db.prepare(`UPDATE chats SET titulo = ? WHERE id = ?`).run(texto.slice(0, 60), chat.id);
            generarTituloEnBackground(chat.id, texto, chat.proveedor_preferido_id || null).catch(() => {});
        }
        db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);

        enviar({
            type: "fin",
            mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(mensajeId)),
            avisos: avisosFinales
        });
    } catch (e) {
        enviar({ type: "error", error: _t("chat.error.persistir_respuesta", { err: e.message }) });
    } finally {
        try { res.end(); } catch { /* cerrada */ }
    }
});

// ============================================================
// REHACER (editar / regenerar / continuar)
// ============================================================
app.post("/api/chats/:id/rehacer", async (req, res) => {
    const chat = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });

    const desdeMensajeId = Number(req.body?.desdeMensajeId);
    const nuevoContenido = typeof req.body?.nuevoContenido === "string" ? req.body.nuevoContenido : null;
    const esContinuar = !!req.body?.continuar;

    if (!desdeMensajeId) return res.status(400).json({ error: _t("chat.error.falta_desde_id") });

    const mensajeBase = db.prepare(`SELECT * FROM chat_mensajes WHERE id = ? AND chat_id = ?`).get(desdeMensajeId, chat.id);
    if (!mensajeBase) return res.status(404).json({ error: _t("chat.error.mensaje_no_existe") });

    // La edición y el borrado de la cola NO se aplican todavía: si el
    // proveedor falla antes de emitir texto, la conversación original debe
    // quedar intacta. Se aplican recién al guardar la respuesta nueva.
    let idContinuar = null;
    if (esContinuar) {
        const info = db.prepare(`
            INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
            VALUES (?, 'user', ?, NULL, ?)
        `).run(chat.id, _t("chat.system.continuar"), Date.now());
        idContinuar = info.lastInsertRowid;
    }

    const archivosPosteriores = esContinuar ? [] : db.prepare(`
        SELECT ca.ruta FROM chat_archivos ca
        JOIN chat_mensajes cm ON cm.id = ca.mensaje_id
        WHERE cm.chat_id = ? AND cm.id > ?
    `).all(chat.id, desdeMensajeId);

    let rehacerAplicado = false;
    function aplicarRehacer() {
        if (rehacerAplicado || esContinuar) return;
        db.exec("BEGIN");
        try {
            if (nuevoContenido !== null) {
                db.prepare(`UPDATE chat_mensajes SET content = ? WHERE id = ?`)
                    .run(nuevoContenido.trim(), desdeMensajeId);
            }
            db.prepare(`DELETE FROM chat_archivos WHERE mensaje_id IN (SELECT id FROM chat_mensajes WHERE chat_id = ? AND id > ?)`)
                .run(chat.id, desdeMensajeId);
            db.prepare(`DELETE FROM chat_mensajes WHERE chat_id = ? AND id > ?`)
                .run(chat.id, desdeMensajeId);
            db.exec("COMMIT");
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }
        rehacerAplicado = true;
        for (const a of archivosPosteriores) {
            try { fs.unlinkSync(rutas.resolverRuta(a.ruta)); } catch { /* ya no estaba */ }
        }
    }

    function descartarContinuar() {
        if (!idContinuar) return;
        try { db.prepare(`DELETE FROM chat_mensajes WHERE id = ?`).run(idContinuar); } catch { /* nada */ }
        idContinuar = null;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (res.socket) res.socket.setNoDelay(true);
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    const enviar = (obj) => {
        try { res.write(`data: ${JSON.stringify(obj)}\n\n`); } catch { /* cerrada */ }
    };

    const historialFilas = db.prepare(`
        SELECT id, role, content FROM chat_mensajes
        WHERE chat_id = ? AND role IN ('user','assistant') AND id <= ?
        ORDER BY id ASC
    `).all(chat.id, esContinuar ? 99999999 : desdeMensajeId);

    // El historial se lee antes de aplicar la edición: el mensaje editado
    // debe viajar al motor con su contenido nuevo, no con el viejo.
    const historial = historialFilas.map((fila) => ({
        role: fila.role,
        content: !esContinuar && fila.id === desdeMensajeId && nuevoContenido !== null
            ? nuevoContenido.trim()
            : fila.content,
    }));

    const ultimoUser = [...historial].reverse().find((m) => m.role === "user");
    const pregunta = ultimoUser?.content || "";

    const adjuntosPrevios = await obtenerArchivosGeneradosComoAdjuntos(
        chat.id,
        esContinuar ? null : desdeMensajeId,
    );
    const proveedorId = chat.proveedor_preferido_id || null;

    enviar({
        type: "rehacer-inicio",
        desdeMensajeId,
        esContinuar,
    });

    let acumulado = "";
    let respuestaFinal = null;
    let proveedorUsado = null;
    let usoFinal = null;
    let archivosFinales = [];
    let avisosFinales = [];
    let errorFinal = null;
    let llegoAlFin = false;

    const controller = new AbortController();
    res.on("close", () => {
        if (!res.writableEnded) controller.abort();
    });

    try {
        const resp = await fetch(`${VEXI_AI_URL}/vexi/chat/stream`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                texto: pregunta,
                historial: historial.slice(0, -1),
                proveedorId,
                adjuntos: adjuntosPrevios,
                promptSistema: chat.prompt_sistema || null,
                modoPensamiento: chat.modo_pensamiento === 1,
            }),
            signal: controller.signal
        });

        if (!resp.ok || !resp.body) {
            throw new Error(_t("chat.error.vexIA_http", { status: resp.status }));
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const eventos = buffer.split("\n\n");
            buffer = eventos.pop();

            for (const bloque of eventos) {
                const linea = bloque.split("\n").find(l => l.startsWith("data:"));
                if (!linea) continue;
                let payload;
                try { payload = JSON.parse(linea.slice(5).trim()); } catch { continue; }

                if (payload.type === "chunk") {
                    acumulado += payload.text;
                    enviar({ type: "chunk", text: payload.text });
                } else if (payload.type === "inicio") {
                    proveedorUsado = payload.proveedor;
                    enviar({ type: "inicio", proveedor: payload.proveedor });
                } else if (payload.type === "fin") {
                    proveedorUsado = payload.proveedor;
                    archivosFinales = payload.archivos || [];
                    avisosFinales = payload.avisos || [];
                    respuestaFinal = payload.respuesta || null;
                    usoFinal = payload.uso || null;
                    llegoAlFin = true;
                } else if (payload.type === "error") {
                    errorFinal = (payload.avisos || []).join(" ") || _t("chat.error.provider");
                    avisosFinales = payload.avisos || [];
                }
            }
        }
    } catch (error) {
        if (error.name !== "AbortError") errorFinal = error.message;
    }

    try {
        if (errorFinal && !acumulado.trim()) {
            descartarContinuar();
            const info = db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, errorFinal, Date.now());
            db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);
            enviar({ type: "error", error: errorFinal, mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(info.lastInsertRowid)) });
            res.end();
            return;
        }

        if (!llegoAlFin && acumulado.trim()) {
            aplicarRehacer();
            const info = db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'assistant', ?, ?, ?)
            `).run(chat.id, acumulado, proveedorUsado, Date.now());
            const mensajeId = info.lastInsertRowid;
            db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);
            enviar({
                type: "fin",
                mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(mensajeId)),
                avisos: avisosFinales,
                cortado: true,
            });
            res.end();
            return;
        }

        if (!acumulado.trim()) {
            descartarContinuar();
            // Si el motor mandó avisos concretos, mostrarlos; el mensaje
            // genérico sólo queda para el caso sin ningún detalle.
            const errorMsg = errorFinal
                || (avisosFinales.length ? avisosFinales.join(" ") : _t("chat.error.todos_proveedores"));
            const info = db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, errorMsg, Date.now());
            enviar({ type: "error", error: errorMsg, mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(info.lastInsertRowid)) });
            res.end();
            return;
        }

        // Recién acá hay respuesta que guardar: la cola vieja se borra
        // junto con la edición, en una transacción, y luego se inserta.
        aplicarRehacer();

        if (avisosFinales.length) {
            db.prepare(`
                INSERT INTO chat_mensajes (chat_id, role, content, proveedor, creado_en)
                VALUES (?, 'sistema', ?, NULL, ?)
            `).run(chat.id, _t("chat.system.fallback", {
                prov: proveedorUsado,
                avisos: avisosFinales.join(" "),
            }), Date.now());
        }

        const contenidoAGuardar = respuestaFinal || acumulado;
        const uso = usoFinal || {};
        const info = db.prepare(`
            INSERT INTO chat_mensajes
                (chat_id, role, content, proveedor, creado_en,
                 tokens_prompt, tokens_completion, tokens_total, modelo)
            VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?, ?)
        `).run(
            chat.id, contenidoAGuardar, proveedorUsado, Date.now(),
            uso.prompt_tokens ?? null,
            uso.completion_tokens ?? null,
            uso.total_tokens ?? null,
            uso.modelo ?? null
        );
        const mensajeId = info.lastInsertRowid;

        for (const archivo of archivosFinales) {
            let nombreSeguro = String(archivo.nombre).replace(/[\\/:*?"<>|]/g, "_").slice(0, 120) || "archivo.txt";
            let buffer;
            if (archivo.contenidoBase64) {
                buffer = Buffer.from(archivo.contenidoBase64, "base64");
            } else if (esBinarioGenerable(nombreSeguro)) {
                const r = await generarBufferDeArchivo(nombreSeguro, archivo.contenido ?? "");
                if (!r.buffer) continue;
                buffer = r.buffer;
                nombreSeguro = r.nombre;
            } else {
                buffer = Buffer.from(archivo.contenido ?? "", "utf8");
            }
            const rutaFinal = path.join(ARCHIVOS_DIR, `${chat.id}-${mensajeId}-${Date.now()}-${nombreSeguro}`);
            fs.writeFileSync(rutaFinal, buffer);
            db.prepare(`
                INSERT INTO chat_archivos (mensaje_id, nombre_archivo, ruta, tipo_mime, creado_en)
                VALUES (?, ?, ?, ?, ?)
            `).run(mensajeId, nombreSeguro, rutas.rutaParaGuardar(rutaFinal), archivo.tipoMime || null, Date.now());
        }

        db.prepare(`UPDATE chats SET actualizado_en = ? WHERE id = ?`).run(Date.now(), chat.id);

        enviar({
            type: "fin",
            mensaje: mapMensaje(db.prepare(`SELECT * FROM chat_mensajes WHERE id = ?`).get(mensajeId)),
            avisos: avisosFinales
        });
    } catch (e) {
        enviar({ type: "error", error: _t("chat.error.persistir_respuesta", { err: e.message }) });
    } finally {
        try { res.end(); } catch { /* cerrada */ }
    }
});

// ============================================================
// TRANSCRIBIR AUDIO
// ============================================================
const VOZ_PORT = getConfig("VOZ_PORT", defaults.ports.VOZ_PORT);
const TRANSCRIPCION_URL = process.env.VEXI_VOZ_URL || rutas.urlLocal(VOZ_PORT, "transcribir");

app.post("/api/transcribir", async (req, res) => {
    const audioBase64 = req.body?.audioBase64;
    const formato = req.body?.formato || "webm";
    if (!audioBase64) return res.status(400).json({ error: _t("chat.error.falta_audio") });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
        const r = await fetch(TRANSCRIPCION_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audioBase64, formato }),
            signal: controller.signal,
        });
        const data = await r.json().catch(() => ({}));
        if (!r.ok) return res.status(r.status).json(data);
        res.json(data);
    } catch (e) {
        if (e.name === "AbortError") {
            return res.status(504).json({ error: _t("chat.error.transcripcion_timeout") });
        }
        res.status(502).json({
            error: _t("chat.error.transcripcion_motor", { err: e.message }),
        });
    } finally {
        clearTimeout(timer);
    }
});

// ============================================================
// EXPORTAR CONVERSACIÓN
// ============================================================
app.get("/api/chats/:id/exportar", (req, res) => {
    const chat = db.prepare(`SELECT * FROM chats WHERE id = ?`).get(req.params.id);
    if (!chat) return res.status(404).json({ error: _t("chat.error.chat_no_existe") });

    const mensajes = db.prepare(`
        SELECT * FROM chat_mensajes WHERE chat_id = ? ORDER BY id ASC
    `).all(chat.id);

    const fecha = new Date(chat.creado_en).toLocaleString();
    const nombreAsistente = getConfig("WAKEWORD_ACTIVA", "vexi");
    // El nombre mostrado debe ser el configurado, no un "Vexi" fijo: el
    // usuario puede renombrar el asistente desde los ajustes de wakeword.
    let nombreMostrar = "Vexi";
    try {
        const fila = db.prepare("SELECT nombre FROM wakewords WHERE frase_config = ?").get(nombreAsistente);
        if (fila?.nombre?.trim()) nombreMostrar = fila.nombre.trim();
        else if (nombreAsistente) {
            nombreMostrar = String(nombreAsistente).replace(/_/g, " ")
                .replace(/\b\w/g, (c) => c.toUpperCase());
        }
    } catch { /* tabla wakewords ausente */ }

    let md = `# ${chat.titulo}\n\n`;
    md += `_Exportado el ${new Date().toLocaleString()} — conversación del ${fecha}_\n\n`;
    md += `---\n\n`;

    for (const m of mensajes) {
        if (m.role === "user") {
            md += `## 👤 Usuario\n\n${m.content}\n\n`;
        } else if (m.role === "assistant") {
            const prov = m.proveedor ? ` _(via ${m.proveedor})_` : "";
            md += `## 🤖 ${nombreMostrar}${prov}\n\n${m.content}\n\n`;
        } else if (m.role === "sistema") {
            md += `> _${m.content}_\n\n`;
        }

        const archivos = db.prepare(`
            SELECT nombre_archivo FROM chat_archivos WHERE mensaje_id = ?
        `).all(m.id);
        if (archivos.length) {
            md += `**Archivos:** ` + archivos.map((a) => `\`${a.nombre_archivo}\``).join(", ") + `\n\n`;
        }

        md += `---\n\n`;
    }

    const nombreBase = ((chat.titulo || "conversacion")
        .replace(/[\\/:*?"<>|\r\n]/g, "_")
        .slice(0, 60)
        .trim() || "conversacion") + ".md";

    // filename* conserva UTF-8; el ASCII evita que acentos o comillas
    // rompan la cabecera en clientes viejos.
    const nombreAscii = nombreBase.replace(/[^\x20-\x7E]/g, "_");
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader(
        "Content-Disposition",
        `attachment; filename="${nombreAscii}"; filename*=UTF-8''${encodeURIComponent(nombreBase)}`,
    );
    res.send(md);
});

// ============================================================
// ESPACIOS DE TRABAJO (Etapa 1)
// ============================================================
try {
    registrarEspacios(app, { db, rutas });
    try {
        const { registrarProxiesAgenteExtra } = require("./agentes-proxy-extra");
        // Pasar la función, no el valor: el servicio de agentes regenera su
        // token en cada arranque y cachearlo aquí dejaría las rutas extra en
        // 401 hasta reiniciar el chat.
        registrarProxiesAgenteExtra(app, { AGENTES_URL, leerToken: leerTokenAgentes, t: _t });
    } catch (e) { console.warn("[chat]", _t("backend.log.proxies"), e.message); }
} catch (e) {
    console.error(_t("backend.log.espacios_registro"), e.message);
}

// ============================================================
// PROXY A SERVICIO DE AGENTES (chat con espacio)
// ============================================================
app.get("/api/aprobaciones", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/aprobaciones${req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : ""}`, {
            headers: token ? { "x-vexi-token": token } : {},
        });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

app.post("/api/aprobaciones/:id/decidir", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/aprobaciones/${parIdAgente(req)}/decidir`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(token ? { "x-vexi-token": token } : {}) },
            body: JSON.stringify(req.body || {}),
        });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

app.post("/api/tareas/:id/cancelar", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/tareas/${parIdAgente(req)}/cancelar`, {
            method: "POST",
            headers: token ? { "x-vexi-token": token } : {},
        });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

// ============================================================
// HEALTH CHECK
// ============================================================
app.get("/", (req, res) => {
    res.json({ ok: true, servicio: "Chat de Vexi", estado: "funcionando" });
});

// Manejador global de errores: sin stacks/rutas internas en la respuesta.
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (res.headersSent) return next(err);
    const parseo = err.type === "entity.parse.failed" || err instanceof SyntaxError;
    const status = err.status || err.statusCode || (parseo ? 400 : 500);
    res.status(status).json({
        error: status === 400 ? _t("chat.error.solicitud_invalida") : _t("chat.error.interno"),
    });
});

// ============================================================
// INICIAR SERVIDOR
// ============================================================
const servidor = app.listen(PORT, "127.0.0.1", () => {
    console.log("");
    console.log("================================");
    console.log("      CHAT DE VEXI ONLINE");
    console.log("================================");
    console.log(`http://127.0.0.1:${PORT}`);
    console.log("(" + _t("backend.log.hablando", { url: VEXI_AI_URL }) + ")");
    console.log("(" + _t("backend.log.idiomas", { lista: i18n.idiomasDisponibles().join(", ") || _t("backend.log.ninguno") }) + ")");
    console.log("");
});

servidor.on("error", (error) => {
    if (error.code === "EADDRINUSE") {
        console.error(
            `✗ ${i18n.t("chat.error.puerto_en_uso", { puerto: PORT })} ` +
            `(${i18n.t("chat.config.ajusta_puerto")}).`
        );
    } else {
        console.error(`✗ ${i18n.t("chat.error.no_pudo_arrancar")}: ${error.message}`);
    }
    process.exit(1);
});
// Proxies adicionales para agentes en el chat
app.get("/api/chats/:id/cambios", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/chats/${parIdAgente(req)}/cambios`, { headers: token ? { "x-vexi-token": token } : {} });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

app.post("/api/cambios/:id/deshacer", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/cambios/${parIdAgente(req)}/deshacer`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(token ? { "x-vexi-token": token } : {}) },
            body: JSON.stringify(req.body || {}),
        });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

app.post("/api/tareas/:id/deshacer", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/tareas/${parIdAgente(req)}/deshacer`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(token ? { "x-vexi-token": token } : {}) },
            body: JSON.stringify(req.body || {}),
        });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

app.get("/api/chats/:id/equipo", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/chats/${parIdAgente(req)}/equipo`, { headers: token ? { "x-vexi-token": token } : {} });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

app.delete("/api/subagentes/:id", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/subagentes/${parIdAgente(req)}`, {
            method: "DELETE",
            headers: token ? { "x-vexi-token": token } : {},
        });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

app.post("/api/chats/:id/equipo/limpiar", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/chats/${parIdAgente(req)}/equipo/limpiar`, {
            method: "POST",
            headers: token ? { "x-vexi-token": token } : {},
        });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

app.post("/api/propuestas/:id/decidir", async (req, res) => {
    try {
        const token = leerTokenAgentes();
        const r = await fetch(`${AGENTES_URL}/propuestas/${parIdAgente(req)}/decidir`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(token ? { "x-vexi-token": token } : {}) },
            body: JSON.stringify(req.body || {}),
        });
        const data = await r.json().catch(() => ({}));
        res.status(r.status).json(data);
    } catch (e) {
        res.status(e.status || 502).json({
            error: e.status ? e.message : _t("chat.error.agente_no_contacto"),
        });
    }
});

// ------------------------------------------------------------
// APAGADO ORDENADO
// ------------------------------------------------------------
let cerrandoChat = false;
function cerrarChatServidor(senal) {
    if (cerrandoChat) return;
    cerrandoChat = true;
    console.log(`[chat] cerrando (${senal})...`);
    servidor.close(() => {
        try { db.cerrar(); } catch { /* ya cerrada */ }
        process.exit(0);
    });
    // Si una conexión keep-alive no termina, no bloquear el apagado.
    setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", () => cerrarChatServidor("SIGINT"));
process.on("SIGTERM", () => cerrarChatServidor("SIGTERM"));

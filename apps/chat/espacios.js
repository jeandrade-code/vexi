"use strict";
/**
 * apps/chat/espacios.js — Endpoints de espacios de trabajo para el chat.
 *
 * Cada chat puede tener 0 o 1 espacio asociado (espacio_id en chats).
 * Los espacios son carpetas del usuario donde los agentes pueden leer
 * y (si el modo lo permite) escribir. Nunca están dentro de data\ ni
 * de la instalación de Vexi.
 *
 * Montado desde apps/chat/server.js mediante registrarEspacios(app, deps).
 */

const path = require("node:path");
const fs = require("node:fs");

function _t(clave, params = {}, lang = "es") {
    // Se inyecta desde server.js; fallback mínimo si falta.
    return (typeof globalThis.__vexi_t === "function"
        ? globalThis.__vexi_t(clave, params, lang)
        : clave);
}

function registrarEspacios(app, { db, rutas }) {
    const i18n = require(path.join(rutas.DB_DIR, "i18n-backend"));

    // Las filas creadas por versiones anteriores pueden guardar rutas
    // absolutas de otra PC. Reubicarlas al leer, sin reescribir la BD.
    const portable = (fila) => {
        if (!fila) return fila;
        const copia = { ...fila };
        if (copia.ruta_absoluta) {
            copia.ruta_absoluta = rutas.resolverRutaPortable
                ? rutas.resolverRutaPortable(copia.ruta_absoluta, rutas.ROOT)
                : copia.ruta_absoluta;
        }
        return copia;
    };

    function _lang() {
        try {
            const f = db.prepare("SELECT valor FROM configuracion WHERE clave='IDIOMA'").get();
            return f?.valor === "en" ? "en" : "es";
        } catch { return "es"; }
    }
    function _t(clave, params) { return i18n.t(clave, params || {}, _lang()); }

    // ────────────────────────────────────────────────────────────
    // LISTAR ESPACIOS
    // ────────────────────────────────────────────────────────────
    app.get("/api/espacios", (req, res) => {
        const espacios = db.prepare(`
            SELECT w.*,
                   (SELECT COUNT(*) FROM chats c WHERE c.espacio_id = w.id) AS chats_asociados
            FROM workspaces w
            ORDER BY w.nombre
        `).all().map(portable);
        res.json({ espacios });
    });

    // ────────────────────────────────────────────────────────────
    // CREAR ESPACIO
    // ────────────────────────────────────────────────────────────
    app.post("/api/espacios", (req, res) => {
        try {
            const nombre = String(req.body?.nombre || "").trim();
            const ruta = String(req.body?.ruta_absoluta || "").trim();
            const indexar = req.body?.indexar !== false;

            if (!/^[a-zA-Z0-9._-]{2,60}$/.test(nombre)) {
                return res.status(400).json({ error: _t("chat.espacio.nombre_invalido") });
            }
            if (!ruta) {
                return res.status(400).json({ error: _t("chat.espacio.falta_ruta") });
            }

            const absoluta = path.resolve(ruta);

            // Validar con la jaula del servicio de agentes.
            const jaula = require(path.join(rutas.AGENTS_DIR, "jaula"));
            let validada;
            try {
                validada = jaula.validarWorkspace(absoluta, {
                    dataDir: rutas.DATA_DIR,
                    vexiRoot: rutas.ROOT,
                });
            } catch (e) {
                return res.status(400).json({ error: e.message });
            }

            // Crear carpeta si no existe.
            fs.mkdirSync(validada, { recursive: true });

            // Detectar si es repo git (solo informativo, no se usa por defecto).
            let esRepo = 0;
            let ramaBase = "main";
            try {
                const git = require(path.join(rutas.AGENTS_DIR, "git"));
                if (git.esRepo(validada)) {
                    esRepo = 1;
                    ramaBase = git.ramaBase(validada) || "main";
                }
            } catch { /* git opcional */ }

            // Solo uno puede ser el espacio por defecto.
            const esDefecto = req.body?.es_defecto === true ? 1 : 0;
            if (esDefecto) {
                db.prepare(`UPDATE workspaces SET es_defecto = 0`).run();
            }

            const r = db.prepare(`
                INSERT INTO workspaces (nombre, ruta_absoluta, es_repo_git, rama_base, activo, es_defecto, indexar)
                VALUES (?, ?, ?, ?, 1, ?, ?)
            `).run(nombre, validada, esRepo, ramaBase, esDefecto, indexar ? 1 : 0);

            const espacio = portable(db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(Number(r.lastInsertRowid)));
            res.status(201).json({ espacio });
        } catch (e) {
            res.status(400).json({ error: e.message });
        }
    });

    // ────────────────────────────────────────────────────────────
    // OBTENER ESPACIO
    // ────────────────────────────────────────────────────────────
    app.get("/api/espacios/:id", (req, res) => {
        const espacio = portable(db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(req.params.id));
        if (!espacio) return res.status(404).json({ error: _t("chat.espacio.no_encontrado") });
        res.json({ espacio });
    });

    // ────────────────────────────────────────────────────────────
    // ACTUALIZAR ESPACIO
    // ────────────────────────────────────────────────────────────
    app.patch("/api/espacios/:id", (req, res) => {
        const espacio = portable(db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(req.params.id));
        if (!espacio) return res.status(404).json({ error: _t("chat.espacio.no_encontrado") });

        const campos = [];
        const valores = [];

        if ("nombre" in req.body) {
            const nombre = String(req.body.nombre).trim();
            if (!/^[a-zA-Z0-9._-]{2,60}$/.test(nombre)) {
                return res.status(400).json({ error: _t("chat.espacio.nombre_invalido") });
            }
            campos.push("nombre = ?"); valores.push(nombre);
        }
        if ("ruta_absoluta" in req.body) {
            const absoluta = path.resolve(String(req.body.ruta_absoluta));
            const jaula = require(path.join(rutas.AGENTS_DIR, "jaula"));
            let validada;
            try {
                validada = jaula.validarWorkspace(absoluta, {
                    dataDir: rutas.DATA_DIR,
                    vexiRoot: rutas.ROOT,
                });
            } catch (e) {
                return res.status(400).json({ error: e.message });
            }
            campos.push("ruta_absoluta = ?"); valores.push(validada);
        }
        if ("activo" in req.body) {
            campos.push("activo = ?"); valores.push(req.body.activo ? 1 : 0);
        }
        if ("indexar" in req.body) {
            campos.push("indexar = ?"); valores.push(req.body.indexar ? 1 : 0);
        }
        if ("es_defecto" in req.body) {
            if (req.body.es_defecto) {
                db.prepare(`UPDATE workspaces SET es_defecto = 0`).run();
            }
            campos.push("es_defecto = ?"); valores.push(req.body.es_defecto ? 1 : 0);
        }

        if (campos.length === 0) {
            return res.json({ espacio });
        }

        valores.push(req.params.id);
        db.prepare(`UPDATE workspaces SET ${campos.join(", ")} WHERE id = ?`).run(...valores);
        res.json({ espacio: portable(db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(req.params.id)) });
    });

    // ────────────────────────────────────────────────────────────
    // ELIMINAR ESPACIO (solo el registro, nunca los archivos)
    // ────────────────────────────────────────────────────────────
    app.delete("/api/espacios/:id", (req, res) => {
        const espacio = portable(db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(req.params.id));
        if (!espacio) return res.status(404).json({ error: _t("chat.espacio.no_encontrado") });

        const chatsAsociados = db.prepare(
            `SELECT COUNT(*) AS n FROM chats WHERE espacio_id = ?`
        ).get(req.params.id).n;
        if (chatsAsociados > 0) {
            return res.status(409).json({
                error: _t("chat.espacio.no_eliminar_chats"),
            });
        }

        db.prepare(`DELETE FROM workspaces WHERE id = ?`).run(req.params.id);
        res.json({ ok: true });
    });

    // ────────────────────────────────────────────────────────────
    // ÁRBOL DE ARCHIVOS DEL ESPACIO
    // ────────────────────────────────────────────────────────────
    app.get("/api/espacios/:id/arbol", (req, res) => {
        const espacio = portable(db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(req.params.id));
        if (!espacio) return res.status(404).json({ error: _t("chat.espacio.no_encontrado") });

        const { ruta_absoluta } = espacio;
        const maxProfundidad = Number(req.query.max_profundidad || 5);
        const maxEntradas = Number(req.query.max_entradas || 500);

        const entradas = [];
        let contador = 0;

        function recorrer(dir, profundidad) {
            if (profundidad > maxProfundidad || contador >= maxEntradas) return;
            let listado;
            try {
                listado = fs.readdirSync(dir, { withFileTypes: true });
            } catch { return; }
            listado.sort((a, b) => a.name.localeCompare(b.name));
            for (const e of listado) {
                if (contador >= maxEntradas) break;
                const ignorar = [".git", "node_modules", "vendor", "dist", "build", "target",
                    "__pycache__", ".venv", "venv", ".idea", ".vscode", ".vexi-worktrees"];
                if (ignorar.includes(e.name)) continue;
                if (e.name.startsWith(".") && e.name !== ".gitignore") continue;
                const full = path.join(dir, e.name);
                let st;
                try { st = fs.lstatSync(full); } catch { continue; }
                if (st.isSymbolicLink()) continue;
                const rel = path.relative(ruta_absoluta, full).split(path.sep).join("/");
                contador++;
                if (st.isDirectory()) {
                    entradas.push({ nombre: e.name, tipo: "directo", ruta: rel });
                    recorrer(full, profundidad + 1);
                } else {
                    entradas.push({ nombre: e.name, tipo: "archivo", ruta: rel, tamaño: st.size });
                }
            }
        }

        recorrer(ruta_absoluta, 0);
        res.json({ espacio: espacio.nombre, raiz: ruta_absoluta, entradas });
    });

    // ────────────────────────────────────────────────────────────
    // REINDEXAR ESPACIO
    // ────────────────────────────────────────────────────────────
    app.post("/api/espacios/:id/reindexar", async (req, res) => {
        const espacio = portable(db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(req.params.id));
        if (!espacio) return res.status(404).json({ error: _t("chat.espacio.no_encontrado") });

        try {
            const { indexarEspacio } = require(path.join(rutas.AGENTS_DIR, "indice"));
            const resultado = await indexarEspacio(db, Number(req.params.id), espacio.ruta_absoluta);
            res.json({ ok: true, espacio: espacio.nombre, ...resultado });
        } catch (e) {
            // El indexador puede incluir rutas absolutas del usuario en el
            // mensaje; no exponerlas por HTTP.
            res.status(500).json({ error: _t("chat.error.interno") });
        }
    });

    // ────────────────────────────────────────────────────────────
    // ESTADO DEL ÍNDICE DEL ESPACIO
    // ────────────────────────────────────────────────────────────
    app.get("/api/espacios/:id/indice", (req, res) => {
        const espacio = portable(db.prepare(`SELECT * FROM workspaces WHERE id = ?`).get(req.params.id));
        if (!espacio) return res.status(404).json({ error: _t("chat.espacio.no_encontrado") });

        let docs = 0, chunks = 0;
        try {
            docs = db.prepare(`SELECT COUNT(*) AS n FROM docs_indice WHERE espacio_id = ?`).get(req.params.id).n;
            chunks = db.prepare(`SELECT COUNT(*) AS n FROM docs_chunks dc JOIN docs_indice di ON di.id = dc.doc_id WHERE di.espacio_id = ?`).get(req.params.id).n;
        } catch { /* tablas pueden no existir aún */ }

        res.json({
            espacio: espacio.nombre,
            indexar: espacio.indexar === 1,
            ultimo_indexado: espacio.ultimo_indexado,
            documentos_indexados: docs,
            chunks_indexados: chunks,
        });
    });

    console.log("[chat]", _t("backend.log.rutas_montadas"));
}

module.exports = { registrarEspacios };

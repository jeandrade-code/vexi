/**
 * CRUD de prompts principales + frases editables de contexto visual.
 *
 * v3 (30/10/2026): multiidioma real en prompts Y en frases.
 *   - Los prompts viven en filas (nombre, idioma).
 *   - Las frases viven en filas (clave, idioma).
 *   - Los defaults vienen de database/prompts/ y database/frases/.
 *   - PUT y restablecer aceptan { idioma } en el body.
 */

const path = require("node:path");
const rutas = require(path.join(__dirname, "..", "..", "..", "rutas"));
const promptsMotor = require(path.join(rutas.DB_DIR, "prompts", "motor"));
const frasesMotor  = require(path.join(rutas.DB_DIR, "frases", "motor"));
const crearTraductor = require(path.join(__dirname, "..", "..", "..", "database", "i18n-db"));

const IDIOMAS_SOPORTADOS = ["es", "en"];

// Sin idioma se asume español (compatibilidad con el panel viejo). Un
// idioma explícito que no exista NO se convierte en español en silencio:
// devuelve null y la ruta responde 400.
function _normalizarIdioma(idioma) {
    if (idioma === undefined || idioma === null || idioma === "") return "es";
    if (typeof idioma !== "string") return null;
    const normalizado = idioma.trim().toLowerCase();
    return IDIOMAS_SOPORTADOS.includes(normalizado) ? normalizado : null;
}

function _idiomaInvalido(res, tr) {
    return res.status(400).json({
        error: tr("err.idioma_no_soportado", { idiomas: IDIOMAS_SOPORTADOS.join(", ") }),
    });
}

function _promptExiste(nombre) {
    return promptsMotor.listarTodos().some((p) => p.nombre === nombre);
}

// Descripciones fijas de las frases (no se traducen, son del panel).
const FRASES_DESC = {
    referenciales: "Palabras que sugieren que el usuario se refiere a algo ya visto en pantalla. Una por línea. Se comparan como palabra completa dentro de la frase.",
    seguimiento: "Frases que indican seguimiento sobre algo mostrado. Una por línea. Se buscan como substring dentro del texto del usuario.",
    salida_voz: "Frases que cortan la escucha activa por voz: el asistente dice una confirmación breve y vuelve al modo wakeword. Una por línea. Match exacto sobre el texto transcrito (máx. 5 palabras).",
};

function registrar(app, { db, invalidacionCaches }) {
    const tr = crearTraductor(db);

    // ============================================================
    // PROMPTS — multiidioma
    // ============================================================
    app.get("/api/prompts", (req, res) => {
        try {
            const filas = db.prepare(`
                SELECT id, nombre, idioma, contenido, categoria, placeholders, actualizado_en
                FROM prompts
                ORDER BY nombre, idioma
            `).all();
            res.json(filas);
        } catch (e) {
            console.error("[admin/prompts] GET:", e.message);
            res.status(500).json({ error: tr("err.leer_prompts_detalle") });
        }
    });

    app.put("/api/prompts/:nombre", (req, res) => {
        const nombre = req.params.nombre;
        const idioma = _normalizarIdioma(req.body?.idioma);
        const contenido = typeof req.body?.contenido === "string" ? req.body.contenido : null;

        if (idioma === null) return _idiomaInvalido(res, tr);
        if (!_promptExiste(nombre)) {
            return res.status(404).json({ error: tr("err.prompt_no_existe", { nombre }) });
        }
        if (contenido === null) return res.status(400).json({ error: tr("err.falta_contenido") });
        if (!contenido.trim())  return res.status(400).json({ error: tr("err.contenido_vacio") });

        const meta = promptsMotor.getMeta(nombre);
        try {
            db.prepare(`
                INSERT INTO prompts (nombre, idioma, contenido, categoria, placeholders, actualizado_en)
                VALUES (?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT(nombre, idioma) DO UPDATE SET
                    contenido = excluded.contenido,
                    actualizado_en = datetime('now')
            `).run(nombre, idioma, contenido, meta.categoria, (meta.placeholders || []).join(","));
        } catch (e) {
            console.error("[admin/prompts] PUT:", e.message);
            return res.status(500).json({ error: tr("err.no_guardar_prompt") });
        }

        invalidacionCaches?.invalidar("prompt");
        res.json({ ok: true, nombre, idioma });
    });

    app.post("/api/prompts/:nombre/restablecer", (req, res) => {
        const nombre = req.params.nombre;
        const idioma = _normalizarIdioma(req.body?.idioma);

        if (idioma === null) return _idiomaInvalido(res, tr);
        if (!_promptExiste(nombre)) {
            return res.status(404).json({ error: tr("err.prompt_no_existe", { nombre }) });
        }
        const porDefecto = promptsMotor.getDefault(nombre, idioma);
        if (!porDefecto) {
            return res.status(404).json({
                error: tr("err.prompt_sin_default", { nombre, idioma }),
            });
        }
        if (req.body?.confirmar !== true) {
            return res.status(400).json({ error: tr("err.confirmar_restablecer") });
        }

        const meta = promptsMotor.getMeta(nombre);
        try {
            db.prepare(`
                INSERT INTO prompts (nombre, idioma, contenido, categoria, placeholders, actualizado_en)
                VALUES (?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT(nombre, idioma) DO UPDATE SET
                    contenido = excluded.contenido,
                    categoria = excluded.categoria,
                    placeholders = excluded.placeholders,
                    actualizado_en = datetime('now')
            `).run(nombre, idioma, porDefecto, meta.categoria, (meta.placeholders || []).join(","));
        } catch (e) {
            console.error("[admin/prompts] restablecer:", e.message);
            return res.status(500).json({ error: tr("err.no_restablecer_simple") });
        }

        invalidacionCaches?.invalidar("prompt:restablecer");
        res.json({ ok: true, nombre, idioma, contenido: porDefecto });
    });

    // ============================================================
    // FRASES DE CONTEXTO VISUAL — multiidioma
    // ============================================================
    // Devuelve TODAS las filas (clave, idioma). El frontend agrupa por
    // clave y muestra tabs ES/EN.
    // ============================================================
    app.get("/api/frases-contexto-visual", (req, res) => {
        const claves = frasesMotor.listarClaves();
        const filas = [];

        try {
            const rows = db.prepare(`
                SELECT clave, idioma, contenido, descripcion, actualizado_en
                FROM frases_contexto_visual
            `).all();

            const mapa = new Map();
            for (const r of rows) mapa.set(`${r.clave}|${r.idioma}`, r);

            for (const clave of claves) {
                for (const idioma of frasesMotor.idiomasDisponibles(clave)) {
                    const fila = mapa.get(`${clave}|${idioma}`);
                    filas.push({
                        clave,
                        idioma,
                        contenido: fila?.contenido ?? frasesMotor.getDefault(clave, idioma) ?? "",
                        descripcion: FRASES_DESC[clave] || "",
                        actualizado_en: fila?.actualizado_en || null,
                    });
                }
            }
        } catch (e) {
            console.error("[admin/prompts] frases GET:", e.message);
            return res.status(500).json({
                error: tr("err.leer_frases_detalle"),
                detalle: e.message,
            });
        }

        res.json(filas);
    });

    app.put("/api/frases-contexto-visual/:clave", (req, res) => {
        const clave = req.params.clave;
        const idioma = _normalizarIdioma(req.body?.idioma);
        const contenido = typeof req.body?.contenido === "string" ? req.body.contenido : "";

        if (idioma === null) return _idiomaInvalido(res, tr);
        if (!frasesMotor.getDefault(clave, "es")) {
            return res.status(400).json({
                error: tr("err.clave_invalida_lista", { clave, lista: frasesMotor.listarClaves().join(", ") }),
            });
        }

        const descripcion = FRASES_DESC[clave];

        try {
            db.prepare(`
                INSERT INTO frases_contexto_visual (clave, idioma, contenido, descripcion, actualizado_en)
                VALUES (?, ?, ?, ?, datetime('now'))
                ON CONFLICT(clave, idioma) DO UPDATE SET
                    contenido = excluded.contenido,
                    actualizado_en = datetime('now')
            `).run(clave, idioma, contenido, descripcion);
        } catch (e) {
            console.error("[admin/prompts] frases PUT:", e.message);
            return res.status(500).json({ error: tr("err.no_guardar_simple") });
        }

        invalidacionCaches?.invalidar("frases");
        res.json({ ok: true, clave, idioma, contenido });
    });

    app.post("/api/frases-contexto-visual/:clave/restablecer", (req, res) => {
        const clave = req.params.clave;
        const idioma = _normalizarIdioma(req.body?.idioma);

        if (idioma === null) return _idiomaInvalido(res, tr);
        const porDefecto = frasesMotor.getDefault(clave, idioma);
        if (!porDefecto) {
            return res.status(404).json({ error: tr("err.clave_sin_default", { idioma, clave }) });
        }
        if (req.body?.confirmar !== true) {
            return res.status(400).json({ error: tr("err.confirmar_restablecer") });
        }

        const descripcion = FRASES_DESC[clave];

        try {
            db.prepare(`
                INSERT INTO frases_contexto_visual (clave, idioma, contenido, descripcion, actualizado_en)
                VALUES (?, ?, ?, ?, datetime('now'))
                ON CONFLICT(clave, idioma) DO UPDATE SET
                    contenido = excluded.contenido,
                    actualizado_en = datetime('now')
            `).run(clave, idioma, porDefecto, descripcion);
        } catch (e) {
            console.error("[admin/prompts] frases restablecer:", e.message);
            return res.status(500).json({ error: tr("err.no_restablecer_simple") });
        }

        invalidacionCaches?.invalidar("frases:restablecer");
        res.json({ ok: true, clave, idioma, contenido: porDefecto });
    });
}

module.exports = registrar;
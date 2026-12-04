/**
 * Gestión de voces Piper (.onnx + .json).
 */

const path = require("node:path");
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");
const { slugify } = require("../lib/text");
const { uploadVoz } = require("../lib/uploads");

const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
function registrar(app, { db, rutas }) {
    const tr = crearTraductor(db);
    const VOCES_DIR = rutas.VOICES_DIR;
    if (!fs.existsSync(VOCES_DIR)) fs.mkdirSync(VOCES_DIR, { recursive: true });

    app.get("/api/voces", (req, res) => {
        res.json(db.prepare("SELECT * FROM voces ORDER BY nombre").all());
    });

    app.post("/api/voces/:id/activar", (req, res) => {
        const fila = db.prepare("SELECT id FROM voces WHERE id = ?").get(Number(req.params.id));
        if (!fila) {
            // Antes: apagaba TODAS las voces y respondía ok:true aunque el
            // id no existiera, dejando el sistema sin voz activa.
            return res.status(404).json({ error: tr("err.voz_no_existe") });
        }
        try {
            db.exec("BEGIN");
            db.prepare("UPDATE voces SET activa = 0").run();
            db.prepare("UPDATE voces SET activa = 1 WHERE id = ?").run(fila.id);
            db.exec("COMMIT");
        } catch (e) {
            try { db.exec("ROLLBACK"); } catch {}
            return res.status(500).json({ error: e.message });
        }
        res.json({ ok: true });
    });

    app.post("/api/voces", uploadVoz.fields([
        { name: "onnx", maxCount: 1 },
        { name: "json", maxCount: 1 },
    ]), async (req, res) => {
        try {
            const { nombre, idioma } = req.body || {};
            if (!nombre || !nombre.trim()) {
                return res.status(400).json({ error: tr("err.falta_nombre_voz") });
            }

            const archivoOnnx = req.files?.onnx?.[0];
            const archivoJson = req.files?.json?.[0];
            if (!archivoOnnx || !archivoJson) {
                return res.status(400).json({ error: tr("err.faltan_archivos_voz") });
            }

            const base = slugify(nombre);
            if (!base) return res.status(400).json({ error: tr("err.nombre_voz_invalido") });

            const rutaOnnx = path.join(VOCES_DIR, `${base}.onnx`);
            const rutaJson = path.join(VOCES_DIR, `${base}.json`);
            if (fs.existsSync(rutaOnnx) || fs.existsSync(rutaJson)) {
                return res.status(400).json({ error: tr("err.voz_existe", { nombre: base }) });
            }

            await fsPromises.writeFile(rutaOnnx, archivoOnnx.buffer);
            await fsPromises.writeFile(rutaJson, archivoJson.buffer);

            db.prepare(`
                INSERT INTO voces (nombre, ruta_onnx, idioma, activa)
                VALUES (?, ?, ?, 0)
            `).run(
                nombre.trim(),
                rutas.rutaParaGuardar(rutaOnnx),
                idioma && idioma.trim() ? idioma.trim() : null,
            );

            res.json({ ok: true });
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });
}

module.exports = registrar;

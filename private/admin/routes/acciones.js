/**
 * CRUD de acciones de voz.
 */

const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
function registrar(app, { db }) {
    const tr = crearTraductor(db);
    app.get("/api/acciones", (req, res) => {
        const filas = db.prepare(`
            SELECT * FROM acciones
            ORDER BY (categoria IS NULL OR categoria = ''), categoria, nombre_accion
        `).all();
        res.json(filas.map((f) => {
            let frases = [];
            if (f.frases_ejemplo) {
                try {
                    const parsed = JSON.parse(f.frases_ejemplo);
                    frases = Array.isArray(parsed) ? parsed : [];
                } catch {
                    // Bases antiguas guardaron las frases separadas por " | ".
                    frases = String(f.frases_ejemplo).split(" | ").filter(Boolean);
                }
            }
            return { ...f, frases_ejemplo: frases };
        }));
    });

    app.post("/api/acciones", (req, res) => {
        const { nombre_accion, tipo, categoria, comando, frases_ejemplo, confirmacion_voz, activa } = req.body || {};
        if (!nombre_accion || !tipo) {
            return res.status(400).json({ error: tr("err.falta_nombre_accion_tipo") });
        }
        try {
            db.prepare(`
                INSERT INTO acciones (nombre_accion, tipo, categoria, comando, frases_ejemplo, confirmacion_voz, activa)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
                nombre_accion.trim(),
                tipo,
                categoria && categoria.trim() ? categoria.trim() : null,
                comando && comando.trim() ? comando.trim() : null,
                JSON.stringify(frases_ejemplo || []),
                confirmacion_voz || null,
                activa ? 1 : 0,
            );
            res.json({ ok: true });
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });

    app.put("/api/acciones/:id", (req, res) => {
        const { nombre_accion, tipo, categoria, comando, frases_ejemplo, confirmacion_voz, activa } = req.body || {};
        try {
            db.prepare(`
                UPDATE acciones
                SET nombre_accion = ?, tipo = ?, categoria = ?, comando = ?, frases_ejemplo = ?, confirmacion_voz = ?, activa = ?
                WHERE id = ?
            `).run(
                nombre_accion.trim(),
                tipo,
                categoria && categoria.trim() ? categoria.trim() : null,
                comando && comando.trim() ? comando.trim() : null,
                JSON.stringify(frases_ejemplo || []),
                confirmacion_voz || null,
                activa ? 1 : 0,
                req.params.id,
            );
            res.json({ ok: true });
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });

    app.delete("/api/acciones/:id", (req, res) => {
        db.prepare("DELETE FROM acciones WHERE id = ?").run(req.params.id);
        res.json({ ok: true });
    });
}

module.exports = registrar;

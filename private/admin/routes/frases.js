/**
 * CRUD de frases alucinadas.
 */

const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
function registrar(app, { db }) {
    const tr = crearTraductor(db);
    app.get("/api/frases", (req, res) => {
        res.json(db.prepare("SELECT * FROM frases_alucinadas ORDER BY frase").all());
    });

    app.post("/api/frases", (req, res) => {
        const { frase } = req.body || {};
        if (!frase || !frase.trim()) return res.status(400).json({ error: tr("err.falta_frase") });
        try {
            db.prepare("INSERT INTO frases_alucinadas (frase) VALUES (?)").run(frase.toLowerCase().trim());
            res.json({ ok: true });
        } catch (error) {
            res.status(400).json({ error: error.message });
        }
    });

    app.delete("/api/frases/:id", (req, res) => {
        db.prepare("DELETE FROM frases_alucinadas WHERE id = ?").run(req.params.id);
        res.json({ ok: true });
    });
}

module.exports = registrar;

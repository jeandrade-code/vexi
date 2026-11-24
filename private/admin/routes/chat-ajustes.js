/**
 * Ajustes específicos del chat con IA.
 */
const path = require("node:path");
const i18nServicio = require(path.join(__dirname, "..", "..", "..", "database", "i18n-servicio"));

function registrar(app, { db }) {
    app.get("/api/chat-ajustes", (req, res) => {
        res.json(db.prepare("SELECT * FROM chat_ajustes").all());
    });

    app.put("/api/chat-ajustes/:clave", (req, res) => {
        const fila = db.prepare("SELECT clave FROM chat_ajustes WHERE clave = ?").get(req.params.clave);
        if (!fila) return res.status(404).json({ error: i18nServicio.t("backend.err.ajuste_no_existe") });
        const valor = (req.body?.valor ?? "").toString();
        db.prepare("UPDATE chat_ajustes SET valor = ? WHERE clave = ?").run(valor, req.params.clave);
        res.json(db.prepare("SELECT * FROM chat_ajustes WHERE clave = ?").get(req.params.clave));
    });
}

module.exports = registrar;

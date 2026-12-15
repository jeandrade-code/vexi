/**
 * CRUD/importación/descarga de skills del chat con IA.
 */

const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
function registrar(app, { db }) {
    const tr = crearTraductor(db);
    app.get("/api/skills", (req, res) => {
        res.json(db.prepare("SELECT * FROM chat_skills ORDER BY nombre ASC").all());
    });

    app.post("/api/skills", (req, res) => {
        const nombre = (req.body?.nombre || "").toString().trim();
        const descripcion = (req.body?.descripcion || "").toString().trim() || null;
        const contenido_md = (req.body?.contenido_md || "").toString();
        const activa = req.body?.activa === false ? 0 : 1;
        if (!nombre) return res.status(400).json({ error: tr("err.falta_nombre_skill") });
        if (!contenido_md.trim()) return res.status(400).json({ error: tr("err.skill_vacia") });
        try {
            const info = db.prepare(`
                INSERT INTO chat_skills (nombre, descripcion, contenido_md, activa, creado_en, actualizado_en)
                VALUES (?, ?, ?, ?, datetime('now'), datetime('now'))
            `).run(nombre, descripcion, contenido_md, activa);
            res.json(db.prepare("SELECT * FROM chat_skills WHERE id = ?").get(info.lastInsertRowid));
        } catch (error) {
            res.status(409).json({ error: error.message.includes("UNIQUE") ? `Ya existe una skill llamada "${nombre}"` : error.message });
        }
    });

    app.put("/api/skills/:id", (req, res) => {
        const skill = db.prepare("SELECT id FROM chat_skills WHERE id = ?").get(req.params.id);
        if (!skill) return res.status(404).json({ error: tr("err.skill_no_existe") });
        const nombre = (req.body?.nombre ?? "").toString().trim();
        const descripcion = (req.body?.descripcion ?? "").toString().trim() || null;
        const contenido_md = (req.body?.contenido_md ?? "").toString();
        const activa = req.body?.activa === false ? 0 : 1;
        if (!nombre) return res.status(400).json({ error: tr("err.falta_nombre_skill") });
        if (!contenido_md.trim()) return res.status(400).json({ error: tr("err.skill_vacia") });
        try {
            db.prepare(`
                UPDATE chat_skills SET nombre = ?, descripcion = ?, contenido_md = ?, activa = ?, actualizado_en = datetime('now')
                WHERE id = ?
            `).run(nombre, descripcion, contenido_md, activa, req.params.id);
            res.json(db.prepare("SELECT * FROM chat_skills WHERE id = ?").get(req.params.id));
        } catch (error) {
            res.status(409).json({ error: error.message.includes("UNIQUE") ? `Ya existe una skill llamada "${nombre}"` : error.message });
        }
    });

    app.patch("/api/skills/:id", (req, res) => {
        const skill = db.prepare("SELECT id FROM chat_skills WHERE id = ?").get(req.params.id);
        if (!skill) return res.status(404).json({ error: tr("err.skill_no_existe") });
        // Un body vacío no puede desactivar la skill por accidente.
        if (typeof req.body?.activa !== "boolean") {
            return res.status(400).json({ error: tr("err.activa_booleano") });
        }
        db.prepare("UPDATE chat_skills SET activa = ?, actualizado_en = datetime('now') WHERE id = ?")
            .run(req.body.activa ? 1 : 0, req.params.id);
        res.json(db.prepare("SELECT * FROM chat_skills WHERE id = ?").get(req.params.id));
    });

    app.delete("/api/skills/:id", (req, res) => {
        const skill = db.prepare("SELECT id FROM chat_skills WHERE id = ?").get(req.params.id);
        if (!skill) return res.status(404).json({ error: tr("err.skill_no_existe") });
        db.prepare("DELETE FROM chat_skills WHERE id = ?").run(req.params.id);
        res.json({ ok: true });
    });

    app.get("/api/skills/:id/descargar", (req, res) => {
        const skill = db.prepare("SELECT * FROM chat_skills WHERE id = ?").get(req.params.id);
        if (!skill) return res.status(404).json({ error: tr("err.skill_no_existe") });
        const nombreBase = (String(skill.nombre).replace(/[\\/:*?"<>|\r\n]/g, "_") || "skill") + ".md";
        // filename* conserva UTF-8; el filename ASCII evita que un nombre
        // con saltos de línea o comillas rompa la cabecera.
        const nombreAscii = nombreBase.replace(/[^\x20-\x7E]/g, "_");
        res.setHeader("Content-Type", "text/markdown; charset=utf-8");
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="${nombreAscii}"; filename*=UTF-8''${encodeURIComponent(nombreBase)}`,
        );
        res.send(skill.contenido_md);
    });

    app.post("/api/skills/importar", (req, res) => {
        const contenidoBase64 = req.body?.contenidoBase64;
        if (!contenidoBase64) return res.status(400).json({ error: tr("err.falta_archivo_md") });
        let contenido_md;
        try {
            contenido_md = Buffer.from(contenidoBase64, "base64").toString("utf8");
        } catch {
            return res.status(400).json({ error: tr("err.archivo_no_texto") });
        }
        if (!contenido_md.trim()) return res.status(400).json({ error: tr("err.archivo_md_vacio") });

        const nombreArchivo = (req.body?.nombreArchivo || "").toString();
        const nombre = ((req.body?.nombre || "").toString().trim() || nombreArchivo.replace(/\.md$/i, "").trim() || "Skill importada").slice(0, 80);

        try {
            const info = db.prepare(`
                INSERT INTO chat_skills (nombre, descripcion, contenido_md, activa, creado_en, actualizado_en)
                VALUES (?, NULL, ?, 1, datetime('now'), datetime('now'))
            `).run(nombre, contenido_md);
            res.json(db.prepare("SELECT * FROM chat_skills WHERE id = ?").get(info.lastInsertRowid));
        } catch (error) {
            res.status(409).json({ error: error.message.includes("UNIQUE") ? `Ya existe una skill llamada "${nombre}"` : error.message });
        }
    });
}

module.exports = registrar;

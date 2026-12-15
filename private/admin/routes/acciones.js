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

    const TIPOS_ACCION = new Set(["abrir", "cerrar", "especial", "plugin"]);

    function leerAccion(body) {
        const { nombre_accion, tipo, categoria, comando, frases_ejemplo, confirmacion_voz, activa } = body || {};
        const nombre = typeof nombre_accion === "string" ? nombre_accion.trim() : "";
        if (!nombre || !tipo) {
            return { error: tr("err.falta_nombre_accion_tipo") };
        }
        if (!TIPOS_ACCION.has(tipo)) {
            return { error: "Tipo de acción inválido." };
        }
        // El comando lo escribe el administrador, pero se acota igual: sin
        // saltos de línea, expansiones de shell ni longitud desmedida. Las
        // órdenes destructivas del catálogo siguen exigiendo confirmación
        // de un solo uso al ejecutarse (private/seguridad/comandos-riesgo.js).
        const comandoTexto = typeof comando === "string" ? comando.trim() : "";
        if (comandoTexto.length > 500
            || /[\r\n\0]/.test(comandoTexto)
            || /`|\$\(/.test(comandoTexto)) {
            return { error: "Comando inválido." };
        }
        const frases = Array.isArray(frases_ejemplo)
            ? frases_ejemplo.filter((f) => typeof f === "string").map((f) => f.trim()).filter(Boolean)
            : [];
        return {
            datos: {
                nombre,
                tipo,
                categoria: typeof categoria === "string" && categoria.trim() ? categoria.trim() : null,
                comando: comandoTexto || null,
                frases,
                confirmacion_voz: typeof confirmacion_voz === "string" && confirmacion_voz.trim()
                    ? confirmacion_voz.trim()
                    : null,
                activa: activa === false || activa === 0 ? 0 : 1,
            },
        };
    }

    app.post("/api/acciones", (req, res) => {
        const leida = leerAccion(req.body);
        if (leida.error) return res.status(400).json({ error: leida.error });
        const a = leida.datos;
        try {
            db.prepare(`
                INSERT INTO acciones (nombre_accion, tipo, categoria, comando, frases_ejemplo, confirmacion_voz, activa)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
                a.nombre, a.tipo, a.categoria, a.comando,
                JSON.stringify(a.frases), a.confirmacion_voz, a.activa,
            );
            res.json({ ok: true });
        } catch (error) {
            const duplicada = String(error?.message || "").includes("UNIQUE");
            res.status(duplicada ? 409 : 500).json({
                error: duplicada
                    ? "Ya existe una acción con ese nombre."
                    : "No se pudo guardar la acción.",
            });
        }
    });

    app.put("/api/acciones/:id", (req, res) => {
        const leida = leerAccion(req.body);
        if (leida.error) return res.status(400).json({ error: leida.error });
        const a = leida.datos;
        try {
            const info = db.prepare(`
                UPDATE acciones
                SET nombre_accion = ?, tipo = ?, categoria = ?, comando = ?, frases_ejemplo = ?, confirmacion_voz = ?, activa = ?
                WHERE id = ?
            `).run(
                a.nombre, a.tipo, a.categoria, a.comando,
                JSON.stringify(a.frases), a.confirmacion_voz, a.activa,
                req.params.id,
            );
            if (!info.changes) return res.status(404).json({ error: "No existe esa acción." });
            res.json({ ok: true });
        } catch (error) {
            const duplicada = String(error?.message || "").includes("UNIQUE");
            res.status(duplicada ? 409 : 500).json({
                error: duplicada
                    ? "Ya existe una acción con ese nombre."
                    : "No se pudo guardar la acción.",
            });
        }
    });

    app.delete("/api/acciones/:id", (req, res) => {
        const info = db.prepare("DELETE FROM acciones WHERE id = ?").run(req.params.id);
        if (!info.changes) return res.status(404).json({ error: "No existe esa acción." });
        res.json({ ok: true });
    });
}

module.exports = registrar;

/**
 * Proveedores de IA: CRUD, orden, prueba y selección de roles.
 *
 * Roles (tabla proveedores_roles):
 *   - 'acciones'  : clasifica las órdenes de voz (cerebro).
 *   - 'intencion' : clasifica si hace falta mirar la pantalla
 *                   (plugin control-pc).
 *
 * Un mismo proveedor puede tener ambos roles a la vez.
 *
 * CACHE-INVALIDATION (01/10/2026):
 *   Todos los handlers que escriben en `proveedores_ia` o
 *   `proveedores_roles` llaman a `invalidacionCaches?.invalidar(...)`
 *   al final. Eso notifica a cerebro (:4000) y vexIA (:3000) para
 *   que invaliden sus caches (TTL 30s) y no sirvan datos viejos.
 */

const { validarCodigoProveedor, CODIGO_EJEMPLO } = require("../lib/provider-code");
const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));

const ROLES_VALIDOS = ["acciones", "intencion"];

function registrar(app, { db, config, invalidacionCaches }) {
    const tr = crearTraductor(db);

    // ---------- Lectura ----------
    app.get("/api/proveedores", (req, res) => {
        const filas = db.prepare("SELECT * FROM proveedores_ia ORDER BY orden").all();

        // Adjuntar los roles de cada uno.
        const rolesStmt = db.prepare(
            "SELECT rol FROM proveedores_roles WHERE proveedor_id = ?"
        );
        res.json(filas.map((f) => ({
            ...f,
            api_key: undefined,
            tiene_key: !!f.api_key,
            roles: rolesStmt.all(f.id).map((r) => r.rol),
        })));
    });

    app.get("/api/proveedores/plantilla", (req, res) => {
        res.json({ codigo: CODIGO_EJEMPLO });
    });

    // ---------- Crear ----------
    app.post("/api/proveedores", (req, res) => {
        const { nombre, tipo, formato, modelo, url, api_key, timeout_ms, codigo } = req.body || {};

        if (!nombre || !nombre.trim()) return res.status(400).json({ error: tr("err.falta_nombre_proveedor") });
        if (!["cloud", "local"].includes(tipo)) return res.status(400).json({ error: tr("err.tipo_invalido_cloud_local") });
        if (!["openai", "gemini", "ollama", "custom"].includes(formato)) return res.status(400).json({ error: tr("err.formato_invalido") });

        const esCustom = formato === "custom";
        if (esCustom) {
            const errorCodigo = validarCodigoProveedor(codigo);
            if (errorCodigo) return res.status(400).json({ error: errorCodigo });
        } else if (!url || !url.trim()) {
            return res.status(400).json({ error: tr("err.falta_url_proveedor") });
        }

        const existente = db.prepare("SELECT id FROM proveedores_ia WHERE nombre = ?").get(nombre.trim());
        if (existente) return res.status(409).json({ error: tr("err.proveedor_existe", { nombre: nombre.trim() }) });

        const ordenMax = db.prepare("SELECT COALESCE(MAX(orden), 0) AS m FROM proveedores_ia").get().m;

        try {
            const info = db.prepare(`
                INSERT INTO proveedores_ia (nombre, tipo, formato, modelo, url, api_key, codigo, orden, activo, timeout_ms)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            `).run(
                nombre.trim(),
                tipo,
                formato,
                (modelo || "").trim() || (esCustom ? "personalizado" : ""),
                esCustom ? (url || "").trim() : url.trim(),
                api_key && api_key.trim() ? api_key.trim() : null,
                esCustom ? codigo : null,
                ordenMax + 1,
                parseInt(timeout_ms, 10) || 10000,
            );

            invalidacionCaches?.invalidar("proveedor:crear");

            res.json({ ok: true, id: info.lastInsertRowid });
        } catch (error) {
            res.status(500).json({ error: tr("err.no_guardar_proveedor_detalle", { detalle: error.message }) });
        }
    });

    // ---------- Roles (genérico) ----------
    // POST /api/proveedores/:id/rol/:rol      -> agregar rol
    // DELETE /api/proveedores/:id/rol/:rol    -> quitar rol
    app.post("/api/proveedores/:id/rol/:rol", (req, res) => {
        const rol = req.params.rol;
        if (!ROLES_VALIDOS.includes(rol)) {
            return res.status(400).json({ error: tr("err.rol_invalido_lista", { lista: ROLES_VALIDOS.join(", ") }) });
        }
        const actual = db.prepare("SELECT id, nombre, activo FROM proveedores_ia WHERE id = ?").get(req.params.id);
        if (!actual) return res.status(404).json({ error: tr("err.proveedor_no_existe") });
        if (!actual.activo) {
            return res.status(400).json({ error: tr("err.proveedor_inactivo_nombre", { nombre: actual.nombre }) });
        }

        // Los roles 'acciones' e 'intencion' son únicos: solo un proveedor
        // puede tenerlos a la vez. Al asignar uno, se desmarca cualquier
        // otro que lo tuviera.
        db.exec("BEGIN");
        try {
            db.prepare("DELETE FROM proveedores_roles WHERE rol = ?").run(rol);
            db.prepare(
                "INSERT INTO proveedores_roles (proveedor_id, rol) VALUES (?, ?)"
            ).run(req.params.id, rol);
            db.exec("COMMIT");

            invalidacionCaches?.invalidar("proveedor:rol");

            res.json({ ok: true, proveedor: actual.nombre, rol });
        } catch (error) {
            db.exec("ROLLBACK");
            res.status(500).json({ error: tr("err.no_asignar_rol", { detalle: error.message }) });
        }
    });

    app.delete("/api/proveedores/:id/rol/:rol", (req, res) => {
        const rol = req.params.rol;
        if (!ROLES_VALIDOS.includes(rol)) {
            return res.status(400).json({ error: tr("err.rol_invalido") });
        }
        const r = db.prepare(
            "DELETE FROM proveedores_roles WHERE proveedor_id = ? AND rol = ?"
        ).run(req.params.id, rol);

        invalidacionCaches?.invalidar("proveedor:rol");

        res.json({ ok: true, cambios: r.changes });
    });

    // ---------- Alias por compatibilidad ----------
    // Los endpoints viejos de "clasificador" siguen funcionando como
    // alias del rol 'acciones'. Útil si algún frontend viejo los llama.
    app.post("/api/proveedores/:id/clasificador", (req, res, next) => {
        req.params.rol = "acciones";
        return registrar_rol_acciones_impl(app, db, req, res, invalidacionCaches, tr);
    });

    app.delete("/api/proveedores/:id/clasificador", (req, res) => {
        const r = db.prepare(
            "DELETE FROM proveedores_roles WHERE proveedor_id = ? AND rol = 'acciones'"
        ).run(req.params.id);

        invalidacionCaches?.invalidar("proveedor:rol");

        res.json({ ok: true, cambios: r.changes });
    });

    // ---------- Reordenar ----------
    app.put("/api/proveedores/reordenar", (req, res) => {
        const { orden } = req.body || {};
        if (!Array.isArray(orden) || !orden.length) {
            return res.status(400).json({ error: tr("err.orden_invalido") });
        }
        const stmt = db.prepare("UPDATE proveedores_ia SET orden = ? WHERE id = ?");
        db.exec("BEGIN");
        try {
            orden.forEach((id, i) => stmt.run(i + 1, id));
            db.exec("COMMIT");
        } catch (error) {
            db.exec("ROLLBACK");
            return res.status(500).json({ error: tr("err.no_reordenar", { detalle: error.message }) });
        }

        invalidacionCaches?.invalidar("proveedor:reordenar");

        res.json({ ok: true });
    });

    // ---------- Actualizar ----------
    app.put("/api/proveedores/:id", (req, res) => {
        const { modelo, url, orden, activo, timeout_ms, api_key, codigo } = req.body || {};
        try {
            const actual = db.prepare("SELECT * FROM proveedores_ia WHERE id = ?").get(req.params.id);
            if (!actual) return res.status(404).json({ error: tr("err.proveedor_no_existe") });

            const nuevoOrden = Number.isInteger(orden) ? orden : actual.orden;
            const nuevoModelo = typeof modelo === "string" ? modelo : actual.modelo;
            const nuevaUrl = typeof url === "string" ? url : actual.url;
            const nuevoActivo = typeof activo === "boolean" ? (activo ? 1 : 0) : actual.activo;
            const nuevoTimeout = Number.isInteger(timeout_ms) ? timeout_ms : actual.timeout_ms;

            let nuevaKey;
            if (api_key === null) nuevaKey = null;
            else if (typeof api_key === "string" && api_key.trim()) nuevaKey = api_key.trim();
            else nuevaKey = actual.api_key;

            let nuevoCodigo;
            if (actual.formato === "custom") {
                if (typeof codigo === "string") {
                    const errorCodigo = validarCodigoProveedor(codigo);
                    if (errorCodigo) return res.status(400).json({ error: errorCodigo });
                    nuevoCodigo = codigo;
                } else {
                    nuevoCodigo = actual.codigo;
                }
            } else {
                nuevoCodigo = null;
            }

            // Si se desactiva un proveedor, se le quitan sus roles
            // (evita que un rol quede apuntando a un inactivo).
            if (nuevoActivo === 0 && actual.activo === 1) {
                db.prepare("DELETE FROM proveedores_roles WHERE proveedor_id = ?").run(req.params.id);
            }

            db.prepare(`
                UPDATE proveedores_ia
                SET modelo = ?, url = ?, orden = ?, activo = ?, timeout_ms = ?, api_key = ?, codigo = ?
                WHERE id = ?
            `).run(
                nuevoModelo, nuevaUrl, nuevoOrden, nuevoActivo,
                nuevoTimeout, nuevaKey, nuevoCodigo, req.params.id,
            );

            invalidacionCaches?.invalidar("proveedor:editar");

            res.json({ ok: true });
        } catch (error) {
            res.status(500).json({ error: tr("err.no_guardar_proveedor_detalle", { detalle: error.message }) });
        }
    });

    // ---------- Borrar ----------
    app.delete("/api/proveedores/:id", (req, res) => {
        const actual = db.prepare(`
            SELECT p.nombre,
                   EXISTS (
                       SELECT 1 FROM proveedores_roles pr
                       WHERE pr.proveedor_id = p.id AND pr.rol = 'acciones'
                   ) AS es_clasificador
            FROM proveedores_ia p WHERE p.id = ?
        `).get(req.params.id);
        if (!actual) return res.status(404).json({ error: tr("err.proveedor_no_existe") });
        if (actual.es_clasificador) {
            return res.status(400).json({
                error: tr("err.no_borrar_clasificador")
            });
        }
        db.prepare("DELETE FROM proveedores_ia WHERE id = ?").run(req.params.id);

        invalidacionCaches?.invalidar("proveedor:borrar");

        res.json({ ok: true });
    });

    // ---------- Probar ----------
    app.post("/api/proveedores/:id/probar", async (req, res) => {
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 30000);
            const r = await fetch(`${config.VEXI_AI_URL}/config/proveedores/${req.params.id}/probar`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ pregunta: req.body?.pregunta || "" }),
                signal: controller.signal,
            });
            clearTimeout(timer);
            const data = await r.json().catch(() => ({}));
            res.status(r.status).json(data);
        } catch (error) {
            res.status(502).json({
                ok: false,
                error: tr("err.no_contactar_vexia_detalle", { url: config.VEXI_AI_URL, detalle: error.message }),
            });
        }
    });
}

// Implementación compartida del endpoint /:id/clasificador (alias).
function registrar_rol_acciones_impl(app, db, req, res, invalidacionCaches, tr) {
    const actual = db.prepare("SELECT id, nombre, activo FROM proveedores_ia WHERE id = ?").get(req.params.id);
    if (!actual) return res.status(404).json({ error: tr("err.proveedor_no_existe") });
    if (!actual.activo) {
        return res.status(400).json({ error: tr("err.proveedor_inactivo_nombre", { nombre: actual.nombre }) });
    }
    db.exec("BEGIN");
    try {
        db.prepare("DELETE FROM proveedores_roles WHERE rol = 'acciones'").run();
        db.prepare("INSERT INTO proveedores_roles (proveedor_id, rol) VALUES (?, 'acciones')")
            .run(req.params.id);
        db.exec("COMMIT");

        invalidacionCaches?.invalidar("proveedor:rol");

        res.json({ ok: true, clasificador: actual.nombre });
    } catch (error) {
        db.exec("ROLLBACK");
        res.status(500).json({ error: tr("err.no_marcar_clasificador", { detalle: error.message }) });
    }
}

module.exports = registrar;
// ============================================================
// ACTUALIZACIONES — endpoints del botón del menú lateral
// GET  /api/actualizaciones/estado   → estado cacheado, sin red
// POST /api/actualizaciones/verificar → consulta a GitHub + aviso
// ============================================================
"use strict";

const path = require("node:path");
const crearTraductor = require(path.join(__dirname, "..", "..", "..", "database", "i18n-db"));

module.exports = function registrarActualizaciones(app, { db, actualizaciones, gestorCsrf }) {
    const t = crearTraductor(db);

    app.get("/api/actualizaciones/estado", (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        // Emitir el token aquí también: el botón puede ser lo primero que
        // se consulte al abrir el panel, antes de /api/sistema/servicios.
        gestorCsrf?.emitir(req, res);
        res.json({
            ...actualizaciones.estadoActual(),
            ajustes: actualizaciones.configuracion(),
        });
    });

    app.post("/api/actualizaciones/verificar", async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        if (!gestorCsrf || !gestorCsrf.validar(req)) {
            return res.status(403).json({
                ok: false,
                code: "csrf_invalido",
                error: t("err.csrf"),
            });
        }
        try {
            const estado = await actualizaciones.verificar({ forzar: true });
            res.json(estado);
        } catch (error) {
            console.error("[actualizaciones] error al verificar:", error.message);
            res.status(500).json({
                ok: false,
                code: "error_interno",
                error: t("actualizaciones.error.red", { detalle: error.message }),
            });
        }
    });
};

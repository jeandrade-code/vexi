/**
 * Configuración general del panel/sistema.
 */
const geografia = require(require("node:path").join(__dirname, "..", "..", "organizacion", "geografia"));
const fechas = require(require("node:path").join(__dirname, "..", "..", "organizacion", "fechas"));
const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
const i18nAcciones = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-acciones"));
const limpieza = require("../lib/limpieza");

// Cambiar cualquier ajuste de actualizaciones debe descartar la caché:
// si no, el puntito amarillo seguiría reflejando el repositorio anterior
// durante los 15 minutos del TTL.
const CLAVES_ACTUALIZACIONES = new Set([
    "VEXI_UPDATES_REPOSITORY",
    "VEXI_UPDATES_INTERVALO_MS",
    "VEXI_UPDATES_CACHE_MS",
    "VEXI_UPDATES_TIMEOUT_MS",
]);

function registrar(app, { db, rutas, gestorCsrf, actualizaciones }) {
    const t = crearTraductor(db);

    function responderErrorLimpieza(res, error) {
        const bloqueada = limpieza.esErrorDeBloqueo(error) || error?.codigo === "BD_BLOQUEADA";
        const statusSolicitado = Number(error?.status);
        const status = Number.isInteger(statusSolicitado) && statusSolicitado >= 400 && statusSolicitado <= 599
            ? statusSolicitado
            : (bloqueada ? 409 : 500);
        const mensaje = typeof error?.message === "string" && error.message.trim()
            ? error.message
            : "No se pudo completar la limpieza.";
        const respuesta = {
            error: mensaje,
            codigo: typeof error?.codigo === "string" && error.codigo
                ? error.codigo
                : (bloqueada ? "BD_BLOQUEADA" : "ERROR_LIMPIEZA"),
        };
        if (bloqueada) respuesta.reintentable = true;
        if (error?.detalles) respuesta.detalles = error.detalles;

        // Si otra capa ya comenzó la respuesta, no se intenta aplicar un
        // segundo status (Express lanzaría y el proceso quedaría sin manejar
        // el error). Cerrar la respuesta es la única acción segura disponible.
        if (res.headersSent) {
            try { res.end(); } catch { /* la respuesta ya estaba cerrada */ }
            return undefined;
        }

        try {
            res.setHeader("Cache-Control", "no-store");
            return res.status(status).json(respuesta);
        } catch (errorRespuesta) {
            // Nunca dejar que el serializador de la respuesta reemplace el
            // error original por una excepción no gestionada.
            try { res.end(); } catch { /* nada que hacer */ }
            return undefined;
        }
    }

    app.get("/api/configuracion", (req, res) => {
        res.json(db.prepare("SELECT * FROM configuracion ORDER BY categoria, clave").all());
    });

    app.get("/api/configuracion/limpieza", (req, res) => {
        try {
            res.setHeader("Cache-Control", "no-store");
            gestorCsrf?.emitir(req, res);
            res.json(limpieza.inventariar({ db, rutas }));
        } catch (error) {
            responderErrorLimpieza(res, error);
        }
    });

    app.post("/api/configuracion/limpieza/confirmacion", (req, res) => {
        try {
            if (!gestorCsrf?.validar(req)) {
                return res.status(403).json({
                    error: "La sesión de seguridad no es válida. Actualizá la página e intentá de nuevo.",
                    codigo: "CSRF_INVALIDO",
                });
            }
            const cuerpo = req.body && typeof req.body === "object" ? req.body : {};
            if (cuerpo.confirmar !== true) {
                return res.status(400).json({
                    error: "La confirmación irreversible requiere confirmar=true.",
                    codigo: "CONFIRMACION_REQUERIDA",
                });
            }
            const desafio = limpieza.crearDesafioRecurso({
                db,
                rutas,
                ids: cuerpo.ids,
            });
            res.setHeader("Cache-Control", "no-store");
            res.json({ ok: true, ...desafio });
        } catch (error) {
            responderErrorLimpieza(res, error);
        }
    });

    app.post("/api/configuracion/limpieza", (req, res) => {
        try {
            if (!gestorCsrf?.validar(req)) {
                return res.status(403).json({
                    error: "La sesión de seguridad no es válida. Actualizá la página e intentá de nuevo.",
                    codigo: "CSRF_INVALIDO",
                });
            }
            const cuerpo = req.body && typeof req.body === "object" ? req.body : {};
            const resultado = limpieza.limpiar({
                db,
                rutas,
                ids: cuerpo.ids,
                confirmar: cuerpo.confirmar,
                irreversible: cuerpo.irreversible,
                confirmacion: cuerpo.confirmacion,
            });
            res.setHeader("Cache-Control", "no-store");
            return res.json(resultado);
        } catch (error) {
            responderErrorLimpieza(res, error);
        }
    });

    app.put("/api/configuracion/:clave", (req, res) => {
        const clave = String(req.params.clave || "");
        const valor = req.body?.valor;
        const texto = valor == null ? "" : String(valor);

        try {
            const fila = db.prepare("SELECT clave FROM configuracion WHERE clave = ?").get(clave);
            if (!fila) {
                return res.status(404).json({ error: t("err.clave_no_existe", { clave }) });
            }
            // IDIOMA es la clave que consume todo el backend: solo es|en.
            if (clave === "IDIOMA" && !["es", "en"].includes(texto)) {
                return res.status(400).json({ error: t("err.idioma_invalido") });
            }
            if (clave === "ZONA_HORARIA" && !geografia.zonaValida(texto)) {
                return res.status(400).json({ error: t("backend.err.zona_iana") });
            }
            if (["UBICACION_LATITUD", "UBICACION_LONGITUD"].includes(clave) && texto) {
                const numero = Number(texto);
                const limite = clave === "UBICACION_LATITUD" ? 90 : 180;
                if (!Number.isFinite(numero) || numero < -limite || numero > limite) {
                    return res.status(400).json({
                        error: t("backend.err.coordenada_rango", { clave }),
                    });
                }
            }

            db.exec("BEGIN");

            db.prepare("UPDATE configuracion SET valor = ? WHERE clave = ?").run(texto, clave);

            // Sincronización por convención de nombres (sin listas fijas):
            // al cambiar X_PORT, si existe X_URL, se le cambia solo el puerto
            // y se conservan el host y la ruta que ya tenga guardados.
            const sincronizadas = [];
            let accionesActualizadas = 0;

            // IDIOMA no sólo cambia los textos: Whisper debe transcribir en
            // ese idioma y la confirmación por defecto debe sonar en él.
            // Se hace dentro de la misma transacción y sólo si la clave
            // existe, para no romper BDs antiguas.
            if (clave === "IDIOMA") {
                const derivadas = [
                    ["WHISPER_LANGUAGE", texto],
                    ["ACCION_CONFIRMACION_DEFAULT", texto === "en" ? "Done." : "Listo."],
                ];
                for (const [claveDerivada, valorDerivado] of derivadas) {
                    if (db.prepare("SELECT clave FROM configuracion WHERE clave = ?").get(claveDerivada)) {
                        db.prepare("UPDATE configuracion SET valor = ? WHERE clave = ?")
                            .run(valorDerivado, claveDerivada);
                        sincronizadas.push(claveDerivada);
                    }
                }
                // Las acciones que ya venían instaladas deben hablar el idioma
                // nuevo en frases y confirmación, no sólo la interfaz. Las
                // columnas *_i18n conservan todas las traducciones, así que el
                // cambio es reversible y no se pierde nada. El nombre canónico
                // y el comando jamás se tocan.
                accionesActualizadas = i18nAcciones.sincronizarAccionesConIdioma(db, texto);
                sincronizadas.push("ACCIONES_INSTALADAS");
            }

            if (clave.endsWith("_PORT") && /^\d+$/.test(String(valor))) {
                const urlClave = clave.slice(0, -"_PORT".length) + "_URL";
                const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(urlClave);
                if (fila && /:\/\/[^/:]+:\d+/.test(fila.valor)) {
                    const nuevaUrl = fila.valor.replace(/(:\/\/[^/:]+):\d+/, "$1:" + valor);
                    db.prepare("UPDATE configuracion SET valor = ? WHERE clave = ?").run(nuevaUrl, urlClave);
                    sincronizadas.push(urlClave);
                }
            }

            db.exec("COMMIT");
            if (CLAVES_ACTUALIZACIONES.has(clave)) actualizaciones?.invalidar?.();
            if (clave === "ZONA_HORARIA") fechas.configurarZona(texto);
            res.json({ ok: true, sincronizadas, accionesActualizadas });
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            res.status(500).json({ error: t("err.guardar_detalle", { detalle: error.message }) });
        }
    });

    app.post("/api/configuracion/restablecer", (req, res) => {
        const existe = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'configuracion_defecto'").get();
        if (!existe) {
            return res.status(400).json({ error: t("err.tabla_config_defecto_falta") });
        }

        const defectos = db.prepare("SELECT clave, valor, tipo, categoria, descripcion FROM configuracion_defecto").all();
        if (!defectos.length) {
            return res.status(400).json({ error: t("err.tabla_config_defecto_vacia") });
        }

        const restaurar = db.prepare(`
            INSERT INTO configuracion (clave, valor, tipo, categoria, descripcion)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(clave) DO UPDATE SET
                valor = excluded.valor,
                tipo = excluded.tipo,
                categoria = excluded.categoria,
                descripcion = excluded.descripcion
        `);

        try {
            db.exec("BEGIN");
            for (const f of defectos) {
                restaurar.run(f.clave, f.valor, f.tipo, f.categoria, f.descripcion);
            }
            db.exec("COMMIT");
            const zonaRestaurada = defectos.find((f) => f.clave === "ZONA_HORARIA");
            if (zonaRestaurada) fechas.configurarZona(zonaRestaurada.valor);
            res.json({ ok: true, restauradas: defectos.length });
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            res.status(500).json({ error: t("err.restablecer_detalle", { detalle: error.message }) });
        }
    });
}

module.exports = registrar;
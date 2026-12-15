/**
 * Configuración general del panel/sistema.
 */
const geografia = require(require("node:path").join(__dirname, "..", "..", "organizacion", "geografia"));
const fechas = require(require("node:path").join(__dirname, "..", "..", "organizacion", "fechas"));
const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
const i18nAcciones = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-acciones"));
const limpieza = require("../lib/limpieza");
const { asegurarPreferenciasRequeridas } = require("../lib/preferencias-requeridas");
const autostartWindows = require("../lib/autostart-windows");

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
        // El wizard puede crear la BD después de arrancar el panel: migrar aquí
        // también evita que el selector de micrófono falte hasta reiniciar.
        asegurarPreferenciasRequeridas(db);
        res.json(db.prepare("SELECT * FROM configuracion ORDER BY categoria, clave").all());
    });

    // Estado real del arranque de Windows. La BD dice qué eligió el usuario;
    // el registro dice qué hay realmente en este equipo (puede cambiar fuera
    // del panel). El panel usa ambos datos para no mostrar un valor mentiroso.
    app.get("/api/configuracion/inicio-windows", (req, res) => {
        asegurarPreferenciasRequeridas(db);
        const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'DESKTOP_START_MODE'").get();
        res.setHeader("Cache-Control", "no-store");
        res.json({
            ...autostartWindows.estado(),
            guardado: fila?.valor || "no",
        });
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
            asegurarPreferenciasRequeridas(db);
            const fila = db.prepare("SELECT clave, tipo FROM configuracion WHERE clave = ?").get(clave);
            if (!fila) {
                return res.status(404).json({ error: t("err.clave_no_existe", { clave }) });
            }
            // IDIOMA es la clave que consume todo el backend: solo es|en.
            if (clave === "IDIOMA" && !["es", "en"].includes(texto)) {
                return res.status(400).json({ error: t("err.idioma_invalido") });
            }
            if (clave === "ONBOARDING_MODE" && !["normal", "avanzado"].includes(texto)) {
                return res.status(400).json({ error: t("err.onboarding_modo_invalido") });
            }
            if (clave === "DESKTOP_START_MODE" && !autostartWindows.MODOS.includes(texto)) {
                return res.status(400).json({ error: t("err.inicio_modo_invalido") });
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

            // Validación por el tipo declarado en la tabla: antes cualquier
            // valor se guardaba como string y `"false"` podía leerse como
            // verdadero en los consumidores que comparan con `"1"`.
            let textoFinal = texto;
            if (texto !== "" && fila.tipo) {
                if (fila.tipo === "int" || fila.tipo === "float") {
                    const numero = Number(texto);
                    if (!Number.isFinite(numero) || (fila.tipo === "int" && !Number.isInteger(numero))) {
                        return res.status(400).json({ error: t("cfg.invalid.numero") });
                    }
                } else if (fila.tipo === "bool") {
                    const normalizado = texto.toLowerCase();
                    if (!["0", "1", "true", "false"].includes(normalizado)) {
                        return res.status(400).json({ error: t("cfg.invalid.opcion") });
                    }
                    textoFinal = ["1", "true"].includes(normalizado) ? "1" : "0";
                } else if (texto.length > 20000) {
                    return res.status(400).json({ error: t("backend.err.config_texto_largo") });
                }
            }

            if (clave.endsWith("_PORT")) {
                const puerto = Number(textoFinal);
                if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
                    return res.status(400).json({ error: t("backend.err.puerto_rango") });
                }
            }
            if ((clave.endsWith("_URL") || clave.endsWith("_URL_BASE")) && textoFinal) {
                try {
                    const url = new URL(textoFinal);
                    if (!["http:", "https:"].includes(url.protocol)) throw new Error("protocolo");
                } catch {
                    return res.status(400).json({ error: t("cfg.invalid.url") });
                }
            }

            db.exec("BEGIN");

            db.prepare("UPDATE configuracion SET valor = ? WHERE clave = ?").run(textoFinal, clave);

            // El inicio con Windows no es sólo una preferencia: se aplica al
            // registro HKCU\Run en la misma transacción. Si falla, se revierte
            // la BD para que el panel no diga que está activo cuando no lo está.
            let inicioWindows = null;
            let advertenciaInicio = null;
            if (clave === "DESKTOP_START_MODE") {
                const aplicado = autostartWindows.aplicar(texto);
                if (!aplicado.ok && aplicado.soportado) {
                    throw new Error(t("err.inicio_registro", { detalle: aplicado.motivo || "" }));
                }
                if (!aplicado.soportado) advertenciaInicio = t("cfg.inicio.no_windows");
                inicioWindows = { ...autostartWindows.estado(), guardado: texto };
            }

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
                    ["WHISPER_LANGUAGE", textoFinal],
                    ["ACCION_CONFIRMACION_DEFAULT", textoFinal === "en" ? "Done." : "Listo."],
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
                accionesActualizadas = i18nAcciones.sincronizarAccionesConIdioma(db, textoFinal);
                sincronizadas.push("ACCIONES_INSTALADAS");
            }

            if (clave.endsWith("_PORT") && /^\d+$/.test(String(textoFinal))) {
                const urlClave = clave.slice(0, -"_PORT".length) + "_URL";
                const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = ?").get(urlClave);
                if (fila && /:\/\/[^/:]+:\d+/.test(fila.valor)) {
                    const nuevaUrl = fila.valor.replace(/(:\/\/[^/:]+):\d+/, "$1:" + textoFinal);
                    db.prepare("UPDATE configuracion SET valor = ? WHERE clave = ?").run(nuevaUrl, urlClave);
                    sincronizadas.push(urlClave);
                }
            }

            db.exec("COMMIT");
            const requiereReinicio = /(?:_PORT|_URL|_URL_BASE)$/.test(clave);
            if (CLAVES_ACTUALIZACIONES.has(clave)) actualizaciones?.invalidar?.();
            if (clave === "ZONA_HORARIA") fechas.configurarZona(textoFinal);
            res.json({
                ok: true,
                sincronizadas,
                accionesActualizadas,
                requiere_reinicio: requiereReinicio,
                ...(advertenciaInicio ? { advertencia: advertenciaInicio } : {}),
                ...(inicioWindows ? { inicioWindows } : {}),
            });
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            console.error("[admin/configuracion] guardar:", error.message);
            res.status(500).json({ error: t("err.no_guardar") });
        }
    });

    app.post("/api/configuracion/restablecer", (req, res) => {
        const existe = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'configuracion_defecto'").get();
        if (!existe) {
            return res.status(400).json({ error: t("err.tabla_config_defecto_falta") });
        }

        // La UI ya pide confirmación; el backend también la exige para que
        // una petición directa no pueda borrar toda la configuración.
        if (req.body?.confirmar !== true) {
            return res.status(400).json({ error: t("err.confirmar_restablecer") });
        }

        // Una BD creada después del arranque puede no tener aún las claves
        // requeridas (Ollama, tareas, micrófono…). Se siembran también sus
        // defaults para que "Restablecer" no las deje fuera del catálogo.
        asegurarPreferenciasRequeridas(db);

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
            res.json({ ok: true, restauradas: defectos.length, requiere_reinicio: true });
        } catch (error) {
            try { db.exec("ROLLBACK"); } catch {}
            console.error("[admin/configuracion] restablecer:", error.message);
            res.status(500).json({ error: t("err.no_restablecer") });
        }
    });
}

module.exports = registrar;
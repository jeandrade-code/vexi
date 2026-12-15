/**
 * Gestión de voces Piper (.onnx + .json).
 */

const path = require("node:path");
const fs = require("node:fs");
const fsPromises = require("node:fs/promises");
const { slugify } = require("../lib/text");
const { crearUploadVoz } = require("../lib/uploads");

const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
function registrar(app, { db, rutas }) {
    const tr = crearTraductor(db);
    const VOCES_DIR = rutas.VOICES_DIR;
    if (!fs.existsSync(VOCES_DIR)) fs.mkdirSync(VOCES_DIR, { recursive: true });

    // Los archivos se reciben en disco y sólo se mueven a su ruta definitiva
    // después de validar contenido y nombre. Así un `.onnx` corrupto o un
    // JSON con HTML no queda registrado ni pisa una voz existente.
    const TMP_DIR = path.join(VOCES_DIR, ".tmp");
    const uploadVoz = crearUploadVoz(TMP_DIR);
    const MAX_JSON_BYTES = 2 * 1024 * 1024;
    const MIN_ONNX_BYTES = 1024;

    async function validarJson(archivo) {
        if (!archivo || archivo.size <= 0 || archivo.size > MAX_JSON_BYTES) {
            throw new Error("json_invalido");
        }
        const texto = await fsPromises.readFile(archivo.path, "utf8");
        let datos;
        try {
            datos = JSON.parse(texto);
        } catch {
            throw new Error("json_invalido");
        }
        if (!datos || typeof datos !== "object" || Array.isArray(datos)
            || !datos.audio || typeof datos.audio !== "object") {
            throw new Error("json_invalido");
        }
    }

    async function validarOnnx(archivo) {
        if (!archivo || archivo.size < MIN_ONNX_BYTES) throw new Error("onnx_invalido");
        const fd = await fsPromises.open(archivo.path, "r");
        try {
            const cabecera = Buffer.alloc(8);
            await fd.read(cabecera, 0, cabecera.length, 0);
            const dos = cabecera.subarray(0, 2).toString("latin1");
            // Rechaza ejecutables de Windows (MZ), HTML y ZIP disfrazados.
            if (dos === "MZ" || cabecera[0] === 0x3c || dos === "PK") {
                throw new Error("onnx_invalido");
            }
        } finally {
            await fd.close();
        }
    }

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
            console.error("[admin/voces] activar:", e.message);
            return res.status(500).json({ error: tr("err.no_activar_voz") });
        }
        res.json({ ok: true });
    });

    app.post("/api/voces", uploadVoz.fields([
        { name: "onnx", maxCount: 1 },
        { name: "json", maxCount: 1 },
    ]), async (req, res) => {
        const temporales = [
            req.files?.onnx?.[0]?.path,
            req.files?.json?.[0]?.path,
        ].filter(Boolean);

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

            try {
                await validarOnnx(archivoOnnx);
            } catch {
                return res.status(400).json({ error: tr("err.voz_onnx_invalido") });
            }
            try {
                await validarJson(archivoJson);
            } catch {
                return res.status(400).json({ error: tr("err.voz_json_invalido") });
            }

            const rutaOnnx = path.join(VOCES_DIR, `${base}.onnx`);
            const rutaJson = path.join(VOCES_DIR, `${base}.json`);
            if (fs.existsSync(rutaOnnx) || fs.existsSync(rutaJson)) {
                return res.status(400).json({ error: tr("err.voz_existe", { nombre: base }) });
            }

            let onnxCreado = false;
            let jsonCreado = false;
            try {
                // COPYFILE_EXCL no pisa un archivo que haya aparecido entre
                // la comprobación anterior y esta escritura.
                await fsPromises.copyFile(archivoOnnx.path, rutaOnnx, fs.constants.COPYFILE_EXCL);
                onnxCreado = true;
                await fsPromises.copyFile(archivoJson.path, rutaJson, fs.constants.COPYFILE_EXCL);
                jsonCreado = true;

                db.prepare(`
                    INSERT INTO voces (nombre, ruta_onnx, idioma, activa)
                    VALUES (?, ?, ?, 0)
                `).run(
                    nombre.trim(),
                    rutas.rutaParaGuardar(rutaOnnx),
                    idioma && idioma.trim() ? idioma.trim() : null,
                );
            } catch (error) {
                if (jsonCreado) await fsPromises.unlink(rutaJson).catch(() => {});
                if (onnxCreado) await fsPromises.unlink(rutaOnnx).catch(() => {});
                throw error;
            }

            res.json({ ok: true });
        } catch (error) {
            console.error("[admin/voces] subir:", error.message);
            res.status(500).json({ error: tr("err.no_guardar_voz") });
        } finally {
            await Promise.all(temporales.map((ruta) => fsPromises.unlink(ruta).catch(() => {})));
        }
    });
}

module.exports = registrar;

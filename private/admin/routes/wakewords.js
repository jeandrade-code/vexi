const express = require('express');
const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const multer = require('multer');

module.exports = (app, deps) => {
    const { db } = deps;
    const router = express.Router();

    const VEXI_ROOT = path.resolve(__dirname, "..", "..", "..");
    const crearTraductor = require(path.join(VEXI_ROOT, "database", "i18n-db"));
    const tr = crearTraductor(db);
    const defaults = require(path.join(VEXI_ROOT, "config-defaults"));
    const rutas = require(path.join(VEXI_ROOT, "rutas"));
    const DEFAULT_TRAINER_PATH = path.join(VEXI_ROOT, "apps", "wakeword-trainer");
    const DEFAULT_OUTPUT_DIR = path.join(VEXI_ROOT, "resources", "wakewords");
    const INSTALL_STATE_FILE = path.join(DEFAULT_TRAINER_PATH, ".install_state.json");
    const INSTALL_MARKER_FILE = path.join(DEFAULT_TRAINER_PATH, ".instalado");

    const entrenamientosActivos = new Map();
    const descargasActivas = new Map();

    // Ollama es un servicio externo editable desde Configuración. La URL se
    // guarda como base (host + puerto) y acá se deriva el endpoint de
    // generación; una fila con la URL completa se respeta por compatibilidad.
    function urlOllamaGenerate() {
        const guardada = String(
            db.prepare("SELECT valor FROM configuracion WHERE clave = 'OLLAMA_URL'").get()?.valor
            || defaults.urls.OLLAMA_BASE_URL
        ).trim().replace(/\/+$/, "");
        if (/\/api\/(generate|chat)$/.test(guardada)) {
            return guardada.replace(/\/api\/chat$/, "/api/generate");
        }
        return `${guardada}/api/generate`;
    }

    function modeloOllama() {
        return String(
            db.prepare("SELECT valor FROM configuracion WHERE clave = 'OLLAMA_MODELO'").get()?.valor
            || defaults.models.OLLAMA_MODELO
        ).trim();
    }

    // ============================================================
    // MODELOS PREDEFINIDOS DE openWakeWord
    // Vienen incluidos en la librería openwakeword. No se
    // descargan ni se entrenan: solo se cargan.
    //
    // "hey jarvis" es el nombre real del modelo pre-entrenado que
    // trae openWakeWord. NO se puede renombrar: si lo cambiás, el
    // modelo no carga. Es una opción de wakeword, no un identificador
    // del proyecto. Lo mismo con su forma interna "hey_jarvis".
    // ============================================================
    const MODELOS_PREDEFINIDOS = [
        {
            nombre: "alexa",
            frase_config: "alexa",
            descripcion: "ww.model_desc.preset"
        },
        {
            nombre: "hey jarvis",
            frase_config: "hey_jarvis",
            descripcion: "ww.model_desc.preset"
        },
        {
            nombre: "hey mycroft",
            frase_config: "hey_mycroft",
            descripcion: "ww.model_desc.preset"
        },
        {
            nombre: "hey rhasspy",
            frase_config: "hey_rhasspy",
            descripcion: "ww.model_desc.preset"
        },
    ];


    // ============================================================
    // PARCHE AUTOMATICO DE OPENWAKEWORD (Windows)
    // Se ejecuta solo, el usuario no toca nada.
    //
    // Los marcadores "# VEXI-PATCH" son deliberados: se buscan dentro
    // de utils.py y data.py para saber si el parche ya está aplicado.
    // Si los cambiás, las instalaciones ya parcheadas se vuelven a
    // parchear (idempotente, no rompe) pero por un arranque los logs
    // dicen "parcheado" en vez de "ya estaba parcheado".
    // ============================================================
    function parchearOpenWakeWord() {
        const venvPath = path.join(DEFAULT_TRAINER_PATH, "venv");
        const spPath = path.join(venvPath, "Lib", "site-packages", "openwakeword");

        if (!fs.existsSync(spPath)) {
            console.log('[patch] openwakeword no instalado todavia. Se parcheara cuando exista.');
            return false;
        }

        let patchAplicado = false;

        // =====================================================
        // PATCH 3: utils.py - compute_features_from_generator SIN memmap
        // Este es el parche DEFINITIVO: elimina el memmap por completo,
        // así no hay archivos bloqueados ni rename fallido en Windows.
        // =====================================================
        try {
            const utilsPath = path.join(spPath, "utils.py");
            if (fs.existsSync(utilsPath)) {
                let content = fs.readFileSync(utilsPath, 'utf8');
                if (content.includes('# VEXI-PATCH: compute_features_from_generator sin memmap')) {
                    console.log('[patch] utils.py ya estaba parcheado (sin memmap)');
                } else {
                    // Regex tolerante a CRLF: no usa \n fijo, y acepta cualquier cuerpo hasta la próxima def/class a nivel módulo
                    const regex = /def compute_features_from_generator\([^)]*\):[\s\S]*?(?=\r?\n(?:def|class)\s|$)/;
                    const match = content.match(regex);
                    if (match) {
                        const newFunc = `def compute_features_from_generator(generator, n_total, clip_duration, output_file, device="cpu", ncpu=1):
    # VEXI-PATCH: compute_features_from_generator sin memmap (Windows-safe)
    F = AudioFeatures(device=device)
    
    all_features = []
    row_counter = 0
    for audio_data in tqdm(generator, total=n_total, desc="Computing features"):
        features = F.embed_clips(audio_data, batch_size=audio_data.shape[0], ncpu=ncpu)
        if row_counter + features.shape[0] > n_total:
            features = features[0:n_total-row_counter]
        all_features.append(features)
        row_counter += features.shape[0]
        if row_counter >= n_total:
            break
    
    if all_features:
        final_features = np.concatenate(all_features, axis=0)
    else:
        n_feature_cols = F.get_embedding_shape(clip_duration/16000)
        final_features = np.zeros((0, n_feature_cols[0], n_feature_cols[1]), dtype=np.float32)
    
    np.save(output_file, final_features)

`;
                        content = content.replace(regex, newFunc);
                        fs.writeFileSync(utilsPath, content, 'utf8');
                        patchAplicado = true;
                        console.log('[patch] utils.py parcheado (compute_features_from_generator sin memmap)');
                    } else {
                        console.warn('[patch] utils.py: no se encontro la firma de compute_features_from_generator');
                    }
                }
            }
        } catch (e) { console.error('[patch] Error utils.py:', e.message); }

        // =====================================================
        // PATCH 2: data.py - trim_mmap fallback corregido (por si otro codigo lo llama)
        // Ahora usa open() + np.save(file_obj) para no tener la ambiguedad
        // del .npy agregado automaticamente.
        // =====================================================
        try {
            const dataPath = path.join(spPath, "data.py");
            if (fs.existsSync(dataPath)) {
                let content = fs.readFileSync(dataPath, 'utf8');
                if (content.includes('VEXI-PATCH trim_mmap Windows-safe v3')) {
                    console.log('[patch] data.py ya estaba parcheado (v3)');
                } else {
                    const regex = /def trim_mmap\(mmap_path\):[\s\S]*?(?=\r?\n(?:def|class)\s|$)/;
                    const match = content.match(regex);
                    if (match) {
                        const newFunc = `def trim_mmap(mmap_path):
    # VEXI-PATCH trim_mmap Windows-safe v3 (fallback)
    import gc
    import os as _os
    import time as _time
    data = np.load(mmap_path, mmap_mode="r")
    i = -1
    while np.all(data[i, :, :] == 0):
        i -= 1
    N_new = data.shape[0] + i + 1
    trimmed = np.array(data[:N_new])
    try:
        data._mmap.close()
    except Exception:
        pass
    del data
    gc.collect()
    tmp_path = str(mmap_path) + ".trimmed_tmp"
    # FIX: usar open() + np.save(file_obj) para que NO agregue .npy
    with open(tmp_path, "wb") as _f:
        np.save(_f, trimmed)
    del trimmed
    gc.collect()
    for _intento in range(10):
        try:
            if _os.path.exists(mmap_path):
                _os.remove(mmap_path)
            _os.rename(tmp_path, mmap_path)
            break
        except PermissionError:
            _time.sleep(0.3)
        except Exception:
            if _intento == 9:
                raise
            _time.sleep(0.3)
    gc.collect()
`;
                        content = content.replace(regex, newFunc);
                        fs.writeFileSync(dataPath, content, 'utf8');
                        patchAplicado = true;
                        console.log('[patch] data.py parcheado (trim_mmap v3 con open() + np.save)');
                    } else {
                        console.warn('[patch] data.py: no se encontro trim_mmap');
                    }
                }
            }
        } catch (e) { console.error('[patch] Error data.py:', e.message); }

        return patchAplicado;
    }

    let trainerInstallState = {
        status: 'idle', // idle, installing, paused, success, error
        logs: [],
        percent: 0,
        eta: 0,
        startTime: 0,
        currentStepIndex: 0,
        currentStepName: ""
    };
    let trainerInstallProcess = null;

    // ============================================================
    // PERSISTENCIA DE ESTADO EN DISCO
    // ============================================================
    function guardarEstadoEnDisco() {
        try {
            if (!fs.existsSync(DEFAULT_TRAINER_PATH)) fs.mkdirSync(DEFAULT_TRAINER_PATH, { recursive: true });
            const toSave = {
                status: trainerInstallState.status,
                percent: trainerInstallState.percent,
                eta: trainerInstallState.eta,
                startTime: trainerInstallState.startTime,
                currentStepIndex: trainerInstallState.currentStepIndex,
                currentStepName: trainerInstallState.currentStepName,
                logs: (trainerInstallState.logs || []).slice(-50)
            };
            fs.writeFileSync(INSTALL_STATE_FILE, JSON.stringify(toSave, null, 2));
        } catch (e) {
            console.warn('[wakeword] No se pudo guardar estado:', e.message);
        }
    }

    function cargarEstadoDesdeDisco() {
        try {
            if (!fs.existsSync(INSTALL_STATE_FILE)) return;
            const raw = fs.readFileSync(INSTALL_STATE_FILE, 'utf8');
            const saved = JSON.parse(raw);
            if (saved.status === 'installing' || saved.status === 'paused') {
                saved.status = 'paused';
                saved.logs = (saved.logs || []).slice(-50);
                saved.logs.push(`[${new Date().toLocaleTimeString()}] ⚠️ Estado recuperado tras reinicio. Instalación pausada en: ${saved.currentStepName || 'Desconocido'}.`);
                trainerInstallState = saved;
                console.log(`[wakeword] Estado de instalación recuperado: pausado en paso ${saved.currentStepIndex} (${saved.currentStepName}).`);
            } else if (saved.status === 'success' || saved.status === 'error') {
                saved.logs = [];
                trainerInstallState = saved;
            }
        } catch (e) {
            console.warn('[wakeword] No se pudo cargar estado guardado:', e.message);
        }
    }

    // ============================================================
    // DETECCIÓN DE PROGRESO EN FILESYSTEM
    // ============================================================
    function calcularPasoInicioDesdeFilesystem() {
        const venvPath = path.join(DEFAULT_TRAINER_PATH, "venv");
        const spPath = path.join(venvPath, "Lib", "site-packages");

        // Paso 0: venv creado (python.exe existe)
        if (!fs.existsSync(path.join(venvPath, "Scripts", "python.exe"))) return 0;
        // Paso 1: torch instalado
        if (!fs.existsSync(path.join(spPath, "torch"))) return 1;
        // Paso 2: limpiar .lib (rápido, idempotente, no verificable)
        // Paso 3: deps audio (numpy + speechbrain)
        if (!fs.existsSync(path.join(spPath, "numpy")) || !fs.existsSync(path.join(spPath, "speechbrain"))) return 3;
        // Paso 4: openwakeword
        if (!fs.existsSync(path.join(spPath, "openwakeword"))) return 4;
        // Pasos 5-7 son idempotentes
        return 5;
    }

    // Cargar estado guardado al iniciar el módulo
    cargarEstadoDesdeDisco();

    const getConfig = () => {
        const configs = db.prepare("SELECT clave, valor FROM wakeword_config").all();
        const dict = {};
        configs.forEach(c => dict[c.clave] = c.valor);
        return dict;
    };

    const resolverTrainerPath = (cfg) => {
        // Los valores guardados pueden ser tokens (%VEXI_HOME%/...) o
        // rutas absolutas viejas. resolverRuta los normaliza al raíz actual.
        if (cfg && cfg["WAKEWORD_TRAINER_PATH"]) {
            return rutas.resolverRuta(cfg["WAKEWORD_TRAINER_PATH"]);
        }
        return DEFAULT_TRAINER_PATH;
    };

    const normalizarNombre = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, "_");

    // Importar un .onnx ya existente (arrastrar o seleccionar desde el panel).
    // No descarga nada y no necesita el entrenador.
    const subirModelo = multer({
        storage: multer.memoryStorage(),
        limits: { fileSize: 20 * 1024 * 1024, files: 1 },
        fileFilter: (req, file, cb) => {
            if (!String(file.originalname || "").toLowerCase().endsWith(".onnx")) {
                return cb(new Error(tr("err.wakeword_import_extension")), false);
            }
            cb(null, true);
        }
    }).single("archivo");

    // Modelos .onnx que el usuario ya tiene en resources/wakewords.
    // Se listan aunque el entrenador no esté instalado: seleccionarlos
    // no descarga ni entrena nada. vexi.py ya sabe cargarlos por nombre.
    const listarModelosLocales = () => {
        try {
            if (!fs.existsSync(DEFAULT_OUTPUT_DIR)) return [];
            const ocupados = new Set(MODELOS_PREDEFINIDOS.map(m => normalizarNombre(m.frase_config)));
            try {
                db.prepare("SELECT frase_config, nombre FROM wakewords").all().forEach(w => {
                    ocupados.add(normalizarNombre(w.frase_config));
                    ocupados.add(normalizarNombre(w.nombre));
                });
            } catch (e) {
                // Si la tabla no existe todavía, igual mostramos los archivos.
            }
            return fs.readdirSync(DEFAULT_OUTPUT_DIR)
                .filter(nombre => nombre.toLowerCase().endsWith(".onnx"))
                .map(nombreArchivo => {
                    const base = nombreArchivo.slice(0, -5);
                    const frase_config = normalizarNombre(base);
                    return {
                        id: null,
                        nombre: base,
                        texto_tts: base,
                        frase_config,
                        ruta_onnx: path.join(DEFAULT_OUTPUT_DIR, nombreArchivo),
                        estado: 'listo',
                        dataset_usado: null,
                        creado_en: null,
                        actualizado_en: null,
                        origen: 'local',
                        descripcion: 'ww.model_desc.local',
                        _clave: frase_config
                    };
                })
                .filter(m => m._clave && !ocupados.has(m._clave))
                .map(({ _clave, ...m }) => m)
                .sort((a, b) => a.frase_config === 'hey_vexi' ? -1
                    : b.frase_config === 'hey_vexi' ? 1
                    : a.nombre.localeCompare(b.nombre));
        } catch (e) {
            console.warn('[wakeword] No se pudieron listar modelos locales:', e.message);
            return [];
        }
    };

    router.get('/', (req, res) => {
        const custom = db.prepare("SELECT * FROM wakewords ORDER BY creado_en DESC").all()
            .map(w => ({ ...w, origen: 'entrenado' }));

        const predefinidos = MODELOS_PREDEFINIDOS.map(m => ({
            id: null,
            nombre: m.nombre,
            texto_tts: m.nombre,
            frase_config: m.frase_config,
            ruta_onnx: null,
            estado: 'listo',
            dataset_usado: null,
            creado_en: null,
            actualizado_en: null,
            origen: 'predefinido',
            descripcion: m.descripcion,
        }));

        res.json([...predefinidos, ...listarModelosLocales(), ...custom]);
    });

    router.post('/import', (req, res) => {
        subirModelo(req, res, (err) => {
            if (err) return res.status(400).json({ error: err.message });
            if (!req.file || !req.file.buffer) {
                return res.status(400).json({ error: tr("err.wakeword_import_sin_archivo") });
            }

            const original = path.basename(String(req.file.originalname || ""));
            const baseOriginal = original.slice(0, original.toLowerCase().endsWith(".onnx") ? -5 : undefined);
            const base = normalizarNombre(baseOriginal).replace(/[^a-z0-9._-]/g, "").slice(0, 80);
            if (!base || base.includes("..")) {
                return res.status(400).json({ error: tr("err.wakeword_import_nombre") });
            }

            if (!fs.existsSync(DEFAULT_OUTPUT_DIR)) fs.mkdirSync(DEFAULT_OUTPUT_DIR, { recursive: true });
            const destino = path.join(DEFAULT_OUTPUT_DIR, `${base}.onnx`);
            if (path.dirname(destino) !== DEFAULT_OUTPUT_DIR) {
                return res.status(400).json({ error: tr("err.wakeword_import_nombre") });
            }
            if (fs.existsSync(destino)) {
                return res.status(409).json({ error: tr("err.wakeword_import_duplicado", { nombre: base }) });
            }

            try {
                fs.writeFileSync(destino, req.file.buffer);
                res.json({ ok: true, nombre: base, frase_config: base, ruta_onnx: destino });
            } catch (e) {
                res.status(500).json({ error: e.message });
            }
        });
    });

    // ============================================================
    // WAKE WORD ACTIVA
    // ============================================================
    router.get('/activa', (req, res) => {
        try {
            const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'WAKEWORD_ACTIVA'").get();
            res.json({ activa: fila ? fila.valor : 'hey_vexi' });
        } catch (e) {
            res.json({ activa: 'hey_vexi' });
        }
    });

    // ============================================================
    // DETECCION, INSTALACION Y PAUSA DEL ENTRENADOR
    // ============================================================
    router.get('/trainer-status', (req, res) => {
        const cfg = getConfig();
        const trainerPath = resolverTrainerPath(cfg);
        const venvPy = path.join(trainerPath, "venv", "Scripts", "python.exe");
        const torchDir = path.join(trainerPath, "venv", "Lib", "site-packages", "torch");
        const instalado = fs.existsSync(venvPy) && fs.existsSync(torchDir) && fs.existsSync(INSTALL_MARKER_FILE);
        res.json({ instalado });
    });

    router.get('/trainer-install/status', (req, res) => {
        res.json(trainerInstallState);
    });

    router.post('/trainer-install', (req, res) => {
        if (trainerInstallState.status === 'installing') {
            return res.status(400).json({ error: tr("err.instalacion_en_curso") });
        }

        trainerInstallState = {
            status: 'installing',
            logs: ["=== Iniciando instalación del Entrenador ==="],
            percent: 0,
            eta: 0,
            startTime: Date.now(),
            currentStepIndex: 0,
            currentStepName: ""
        };

        iniciarInstalacionTrainer(false);
        res.json({ ok: true, message: "Instalación iniciada en segundo plano." });
    });

    router.post('/trainer-install/pause', (req, res) => {
        if (trainerInstallState.status !== 'installing') {
            return res.status(400).json({ error: tr("err.sin_instalacion") });
        }

        trainerInstallState.status = 'paused';
        if (trainerInstallProcess) {
            if (process.platform === 'win32') {
                exec(`taskkill /pid ${trainerInstallProcess.pid} /T /F`);
            } else {
                trainerInstallProcess.kill('SIGTERM');
            }
            trainerInstallProcess = null;
        }

        trainerInstallState.logs.push(`⏸️ Instalación pausada en: ${trainerInstallState.currentStepName || 'Desconocido'}.`);
        guardarEstadoEnDisco();
        res.json({ ok: true, message: "Instalación pausada." });
    });

    router.post('/trainer-install/resume', (req, res) => {
        if (trainerInstallState.status !== 'paused') {
            return res.status(400).json({ error: tr("err.sin_instalacion_pausada") });
        }

        trainerInstallState.status = 'installing';
        trainerInstallState.startTime = Date.now();
        trainerInstallState.logs.push("▶️ Reanudando instalación...");
        guardarEstadoEnDisco();

        iniciarInstalacionTrainer(true);
        res.json({ ok: true, message: "Instalación reanudada." });
    });

    router.post('/trainer-install/cancel', (req, res) => {
        if (trainerInstallState.status !== 'installing' && trainerInstallState.status !== 'paused') {
            return res.status(400).json({ error: tr("err.sin_instalacion") });
        }

        if (trainerInstallProcess) {
            if (process.platform === 'win32') {
                exec(`taskkill /pid ${trainerInstallProcess.pid} /T /F`);
            } else {
                trainerInstallProcess.kill('SIGTERM');
            }
            trainerInstallProcess = null;
        }

        // 'idle' no se recupera al reiniciar el panel (ver cargarEstadoDesdeDisco).
        trainerInstallState = {
            status: 'idle',
            logs: [],
            percent: 0,
            eta: 0,
            startTime: 0,
            currentStepIndex: 0,
            currentStepName: ""
        };
        try {
            if (fs.existsSync(INSTALL_STATE_FILE)) fs.unlinkSync(INSTALL_STATE_FILE);
        } catch (e) {
            console.warn('[wakeword] No se pudo borrar el estado de instalación:', e.message);
        }
        res.json({ ok: true, message: "Instalación cancelada." });
    });

    function iniciarInstalacionTrainer(resume = false) {
        const trainerPath = DEFAULT_TRAINER_PATH;
        const venvPath = path.join(trainerPath, "venv");
        const pythonExe = path.join(venvPath, "Scripts", "python.exe");
        // Algunos venv de Windows no generan Scripts\pip.exe. `python -m pip`
        // funciona siempre y usa el intérprete del propio entorno virtual.
        const pipArgs = (...args) => ["-m", "pip", ...args];

        if (!fs.existsSync(trainerPath)) fs.mkdirSync(trainerPath, { recursive: true });

        const stepsConfig = [
            { name: "Creando entorno virtual", start: 0, end: 10, time: 10 },
            { name: "Instalando PyTorch (CPU)", start: 10, end: 45, time: 180 },
            { name: "Limpiando librerías estáticas", start: 45, end: 50, time: 5 },
            { name: "Instalando dependencias de audio", start: 50, end: 75, time: 120 },
            { name: "Instalando openwakeword", start: 75, end: 80, time: 15 },
            { name: "Aplicando parches", start: 80, end: 85, time: 5 },
            { name: "Descargando modelos base", start: 85, end: 95, time: 30 },
            { name: "Verificando instalación", start: 95, end: 100, time: 5 }
        ];
        const totalExpected = stepsConfig.reduce((a, b) => a + b.time, 0);

        // Calcular paso de inicio
        const pasoFilesystem = calcularPasoInicioDesdeFilesystem();
        let startStep;
        if (resume) {
            startStep = Math.max(trainerInstallState.currentStepIndex || 0, pasoFilesystem);
        } else {
            startStep = pasoFilesystem;
        }

        const actualizarLog = (msg) => {
            const time = new Date().toLocaleTimeString();
            trainerInstallState.logs.push(`[${time}] ${msg}`);
            if (trainerInstallState.logs.length > 150) trainerInstallState.logs.shift();
        };

        // Si arrancamos desde 0, borrar venv y marcador
        if (startStep === 0) {
            if (fs.existsSync(venvPath)) {
                actualizarLog("Borrando entorno virtual anterior...");
                fs.rmSync(venvPath, { recursive: true, force: true });
            }
            if (fs.existsSync(INSTALL_MARKER_FILE)) fs.unlinkSync(INSTALL_MARKER_FILE);
        } else {
            actualizarLog(`ℹ️ Progreso previo detectado. Reanudando desde el paso ${startStep + 1}: "${stepsConfig[startStep].name}".`);
        }

        trainerInstallState.currentStepIndex = startStep;
        trainerInstallState.percent = stepsConfig[startStep].start;
        guardarEstadoEnDisco();

        const ejecutarPaso = (stepIndex, cmd, args, cwd) => {
            const step = stepsConfig[stepIndex];
            trainerInstallState.currentStepIndex = stepIndex;
            trainerInstallState.currentStepName = step.name;
            guardarEstadoEnDisco();

            return new Promise((resolve, reject) => {
                actualizarLog(`>> ${step.name}...`);
                let stepStart = Date.now();

                const interval = setInterval(() => {
                    if (trainerInstallState.status === 'paused') return;
                    const elapsed = (Date.now() - stepStart) / 1000;
                    const f = Math.min(elapsed / step.time, 0.99);
                    trainerInstallState.percent = Math.floor(step.start + (step.end - step.start) * f);
                    const globalElapsed = (Date.now() - trainerInstallState.startTime) / 1000;
                    trainerInstallState.eta = Math.max(0, Math.ceil(totalExpected - globalElapsed));
                }, 1000);

                if (cmd === null) {
                    try {
                        args();
                        clearInterval(interval);
                        trainerInstallState.percent = step.end;
                        guardarEstadoEnDisco();
                        resolve();
                    } catch (e) {
                        clearInterval(interval);
                        reject(e);
                    }
                    return;
                }

                const child = spawn(cmd, args, { cwd, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
                trainerInstallProcess = child;

                child.on('error', (err) => {
                    clearInterval(interval);
                    reject(err);
                });

                child.stdout.on('data', (data) => data.toString().split('\n').filter(l => l.trim()).forEach(l => actualizarLog(l.trim())));
                child.stderr.on('data', (data) => data.toString().split('\n').filter(l => l.trim()).forEach(l => actualizarLog(l.trim())));

                child.on('close', (code) => {
                    clearInterval(interval);
                    if (trainerInstallState.status === 'paused') {
                        reject(new Error("PAUSED"));
                    } else if (code === 0) {
                        trainerInstallState.percent = step.end;
                        guardarEstadoEnDisco();
                        resolve();
                    } else {
                        reject(new Error(`Comando falló con código ${code}`));
                    }
                });
            });
        };

        (async () => {
            try {
                actualizarLog(`Ruta del proyecto: ${VEXI_ROOT}`);

                if (startStep <= 0) { await ejecutarPaso(0, require(path.join(VEXI_ROOT, 'rutas.js')).pythonBin(), ['-m', 'venv', venvPath], VEXI_ROOT); }
                if (startStep <= 1) { await ejecutarPaso(1, pythonExe, pipArgs('install', 'torch==2.8.0+cpu', 'torchaudio==2.8.0+cpu', '--index-url', 'https://download.pytorch.org/whl/cpu', '--quiet', '--disable-pip-version-check'), venvPath); }

                if (startStep <= 2) {
                    await ejecutarPaso(2, null, () => {
                        const torchLib = path.join(venvPath, "Lib", "site-packages", "torch", "lib");
                        if (fs.existsSync(torchLib)) {
                            fs.readdirSync(torchLib).forEach(file => {
                                if (file.endsWith('.lib')) fs.unlinkSync(path.join(torchLib, file));
                            });
                        }
                    }, VEXI_ROOT);
                }

                if (startStep <= 3) {
                    const reqPath = path.join(trainerPath, "requirements.txt");
                    const reqContent = `numpy==2.2.6\nscipy==1.16.3\nscikit-learn==1.9.1\nPyYAML==6.0.3\ntqdm==4.67.1\nrequests==2.34.2\nsoundfile==0.14.0\ntorchinfo==1.8.0\ntorchmetrics==1.9.0\nspeechbrain==1.1.2\naudiomentations==0.43.1\ntorch-audiomentations==0.12.0\nacoustics==0.2.6\npronouncing==0.3.0\nmutagen==1.48.1\ndeep-phonemizer==0.0.19\nonnx==1.20.1\nonnxruntime==1.26.0\nai-edge-litert==2.1.2\nedge-tts==7.3.1\nimageio-ffmpeg==0.6.0`;
                    fs.writeFileSync(reqPath, reqContent);
                    await ejecutarPaso(3, pythonExe, pipArgs('install', '-r', reqPath, '--prefer-binary', '--quiet'), venvPath);
                }

                if (startStep <= 4) { await ejecutarPaso(4, pythonExe, pipArgs('install', 'openwakeword==0.6.0', '--no-deps', '--quiet'), venvPath); }
                parchearOpenWakeWord();
                if (startStep <= 5) {
                    const patchFile = path.join(venvPath, "patch_oww.py");
                    const patchContent = `
import os, re, gc, sys
try:
    import openwakeword
    sp_path = os.path.dirname(openwakeword.__file__)
    data_path = os.path.join(sp_path, "data.py")
    with open(data_path, "r", encoding="utf-8") as f: content = f.read()
    if "[patch] torchaudio.load parcheado" not in content:
        patch_imports = '''
import soundfile as sf
import gc
import torch
def _load_with_soundfile(filepath, frame_offset=0, num_frames=-1, normalize=True, channels_first=True, format=None, buffer_size=4096):
    info = sf.info(filepath)
    frames = info.frames
    if num_frames == -1: num_frames = frames - frame_offset
    data, sr = sf.read(filepath, start=frame_offset, frames=num_frames, dtype='float32')
    if channels_first and len(data.shape) > 1: data = data.T
    if len(data.shape) == 1: data = data.reshape(1, -1) if channels_first else data.reshape(-1, 1)
    return torch.from_numpy(data), sr
torchaudio.load = _load_with_soundfile
torchaudio.load_with_torchcodec = _load_with_soundfile
'''
        content = content.replace("import torchaudio\\n", "import torchaudio\\n" + patch_imports, 1)
        old_trim = re.search(r'def trim_mmap\\(mmap_path\\):.*?(?=\\n\\S|\\Z)', content, re.DOTALL)
        if old_trim:
            new_trim = '''def trim_mmap(mmap_path):
    data = np.load(mmap_path)
    i = -1
    while np.all(data[i, :, :] == 0): i -= 1
    N_new = data.shape[0] + i + 1
    data = data[:N_new]
    np.save(mmap_path, data)
    gc.collect()
'''
            content = content.replace(old_trim.group(0), new_trim)
        with open(data_path, "w", encoding="utf-8") as f: f.write(content)
    sys.exit(0)
except Exception as e:
    sys.exit(1)
`;
                    fs.writeFileSync(patchFile, patchContent);
                    await ejecutarPaso(5, pythonExe, [patchFile], venvPath);
                    fs.unlinkSync(patchFile);
                }

                if (startStep <= 6) { await ejecutarPaso(6, pythonExe, ['-c', 'import openwakeword; openwakeword.utils.download_models()'], venvPath); }
                if (startStep <= 7) { await ejecutarPaso(7, pythonExe, ['-c', 'import torch; import torchaudio; import openwakeword; print("OK")'], venvPath); }

                // Crear marcador de instalación exitosa
                fs.writeFileSync(INSTALL_MARKER_FILE, `Instalado el ${new Date().toISOString()}`);

                trainerInstallState.status = 'success';
                trainerInstallState.percent = 100;
                trainerInstallState.eta = 0;
                actualizarLog("¡Instalación completada con éxito!");
                guardarEstadoEnDisco();

                // Borrar el archivo de estado (ya no hace falta)
                try { fs.unlinkSync(INSTALL_STATE_FILE); } catch (e) {}

            } catch (err) {
                if (err.message !== "PAUSED") {
                    trainerInstallState.status = 'error';
                    actualizarLog(`Error: ${err.message}`);
                    guardarEstadoEnDisco();
                }
            }
        })();
    }

    router.get('/settings', (req, res) => {
        const cfg = getConfig();
        const trainerPath = resolverTrainerPath(cfg);
        const lightPath = path.join(trainerPath, "openwakeword_features_ACAV100M_200_hrs_16bit.npy");
        const fullPath = path.join(trainerPath, "openwakeword_features_ACAV100M_2000_hrs_16bit.npy");

        let negatives = [];
        try { negatives = JSON.parse(cfg["WAKEWORD_NEGATIVES"] || "[]"); } catch(e) {}

        res.json({
            samples: parseInt(cfg["WAKEWORD_SAMPLES"] || 500),
            steps: parseInt(cfg["WAKEWORD_STEPS"] || 10000),
            penalty: parseInt(cfg["WAKEWORD_PENALTY"] || 1500),
            dataset: cfg["WAKEWORD_DATASET"] || "local",
            negatives: negatives,
            datasetsInstalled: {
                light: fs.existsSync(lightPath) ? fs.statSync(lightPath).size : 0,
                full: fs.existsSync(fullPath) ? fs.statSync(fullPath).size : 0
            }
        });
    });

    router.post('/settings', (req, res) => {
        const { samples, steps, penalty, dataset, negatives } = req.body || {};
        const update = db.prepare(`INSERT INTO wakeword_config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor`);
        if (samples) update.run("WAKEWORD_SAMPLES", String(samples));
        if (steps) update.run("WAKEWORD_STEPS", String(steps));
        if (penalty) update.run("WAKEWORD_PENALTY", String(penalty));
        if (dataset) update.run("WAKEWORD_DATASET", dataset);
        if (Array.isArray(negatives)) update.run("WAKEWORD_NEGATIVES", JSON.stringify(negatives));
        res.json({ ok: true });
    });

    function _urlsDataset(type) {
        const cfg = getConfig();
        const trainerPath = resolverTrainerPath(cfg);
        if (type === 'light') {
            return {
                url: 'https://huggingface.co/datasets/davidscripka/openwakeword_features/resolve/main/openwakeword_features_ACAV100M_200_hrs_16bit.npy',
                filePath: path.join(trainerPath, "openwakeword_features_ACAV100M_200_hrs_16bit.npy"),
                partPath: path.join(trainerPath, "openwakeword_features_ACAV100M_200_hrs_16bit.npy.part"),
            };
        } else {
            return {
                url: 'https://huggingface.co/datasets/davidscripka/openwakeword_features/resolve/main/openwakeword_features_ACAV100M_2000_hrs_16bit.npy',
                filePath: path.join(trainerPath, "openwakeword_features_ACAV100M_2000_hrs_16bit.npy"),
                partPath: path.join(trainerPath, "openwakeword_features_ACAV100M_2000_hrs_16bit.npy.part"),
            };
        }
    }

    function _seguirRedireccion(url, headers, cb, reintentos = 5) {
        const cliente = url.startsWith('https') ? https : http;
        const req = cliente.get(url, { headers }, (response) => {
            if (response.statusCode === 301 || response.statusCode === 302 || response.statusCode === 307 || response.statusCode === 308) {
                const nuevaUrl = response.headers.location;
                response.resume();
                _seguirRedireccion(nuevaUrl, headers, cb, reintentos);
                return;
            }
            cb(null, req, response);
        });
        req.on('error', (err) => cb(err, req, null));
        req.setTimeout(30000, () => {
            req.destroy(new Error("Timeout de conexión (30s sin datos)"));
        });
    }

    function _iniciarDescarga(type, res, enviar) {
        const { url, filePath, partPath } = _urlsDataset(type);

        if (fs.existsSync(filePath)) {
            enviar({ status: "success", message: "El archivo ya existe en disco.", percent: 100 });
            res.end();
            return;
        }

        let startByte = 0;
        if (fs.existsSync(partPath)) {
            startByte = fs.statSync(partPath).size;
        }

        const headers = { 'User-Agent': 'Vexi/1.0' };
        if (startByte > 0) headers['Range'] = `bytes=${startByte}-`;

        const estado = {
            type,
            bytesDescargados: startByte,
            bytesTotales: 0,
            estado: 'descargando',
            inicio: Date.now(),
            velocidad: 0,
            error: null,
            request: null,
            fileStream: null,
            detenido: false,
            motivo: null,
        };
        descargasActivas.set(type, estado);

        enviar({ status: "info", message: startByte > 0 ? `Reanudando desde ${(startByte / 1024 / 1024).toFixed(1)} MB...` : "Iniciando descarga..." });

        const abrirArchivo = () => {
            if (startByte > 0) return fs.createWriteStream(partPath, { flags: 'a' });
            return fs.createWriteStream(partPath, { flags: 'w' });
        };

        const eventoDetencion = () => ({
            status: estado.motivo === 'cancelado' ? 'cancelled' : 'paused',
            message: estado.motivo === 'cancelado'
                ? 'Descarga cancelada.'
                : 'Descarga pausada. Puedes reanudarla luego.'
        });

        const intentar = (reintento = 0) => {
            _seguirRedireccion(url, headers, (err, req, response) => {
                if (estado.detenido) {
                    enviar(eventoDetencion());
                    descargasActivas.delete(type);
                    res.end();
                    return;
                }
                if (err) {
                    estado.estado = 'error';
                    estado.error = err.message;
                    if (reintento < 5) {
                        const espera = Math.min(1000 * Math.pow(2, reintento), 30000);
                        enviar({ status: "warning", message: `Error: ${err.message}. Reintentando en ${espera/1000}s... (intento ${reintento+1}/5)` });
                        setTimeout(() => intentar(reintento + 1), espera);
                    } else {
                        enviar({ status: "error", message: `Fallo tras 5 reintentos: ${err.message}` });
                        res.end();
                    }
                    return;
                }

                estado.request = req;

                if (response.statusCode !== 200 && response.statusCode !== 206) {
                    estado.estado = 'error';
                    estado.error = `HTTP ${response.statusCode}`;
                    enviar({ status: "error", message: `Servidor devolvió HTTP ${response.statusCode}` });
                    res.end();
                    return;
                }

                const contentRange = response.headers['content-range'];
                if (contentRange) {
                    const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/);
                    if (match) estado.bytesTotales = parseInt(match[1], 10);
                } else if (response.headers['content-length']) {
                    estado.bytesTotales = startByte + parseInt(response.headers['content-length'], 10);
                }

                const fileStream = abrirArchivo();

                let ultimoEnvio = 0;
                response.on('data', (chunk) => {
                    estado.bytesDescargados += chunk.length;
                    const ahora = Date.now();
                    if (ahora - ultimoEnvio > 500) {
                        ultimoEnvio = ahora;
                        const elapsed = (ahora - estado.inicio) / 1000;
                        estado.velocidad = (estado.bytesDescargados - startByte) / elapsed;
                        const percent = estado.bytesTotales > 0
                            ? Math.round((estado.bytesDescargados / estado.bytesTotales) * 100)
                            : 0;
                        const mb = (estado.bytesDescargados / 1024 / 1024).toFixed(1);
                        const totalMb = (estado.bytesTotales / 1024 / 1024).toFixed(1);
                        const velMb = (estado.velocidad / 1024 / 1024).toFixed(2);
                        const etaSeg = estado.velocidad > 0
                            ? Math.round((estado.bytesTotales - estado.bytesDescargados) / estado.velocidad)
                            : null;
                        enviar({
                            status: "progress",
                            percent,
                            message: `${mb} / ${totalMb} MB · ${velMb} MB/s`,
                            detail: etaSeg ? `Faltan ~${_formatEta(etaSeg)}` : "",
                            bytesDescargados: estado.bytesDescargados,
                            bytesTotales: estado.bytesTotales
                        });
                    }
                });

                estado.fileStream = fileStream;
                fileStream.on('close', () => {
                    if (estado.motivo === 'cancelado') {
                        try { fs.rmSync(partPath, { force: true }); } catch (e) {}
                    }
                });
                response.pipe(fileStream);

                fileStream.on('finish', () => {
                    if (estado.detenido) {
                        enviar(eventoDetencion());
                        descargasActivas.delete(type);
                        res.end();
                        return;
                    }
                    fileStream.close(() => {
                        try {
                            fs.renameSync(partPath, filePath);
                        } catch (e) {
                            enviar({ status: "error", message: `Error al finalizar: ${e.message}` });
                            res.end();
                            return;
                        }
                        estado.estado = 'completado';
                        enviar({ status: "success", message: "Descarga completada.", percent: 100 });
                        descargasActivas.delete(type);
                        res.end();
                    });
                });

                response.on('error', (e) => {
                    if (estado.detenido) {
                        fileStream.destroy();
                        enviar(eventoDetencion());
                        descargasActivas.delete(type);
                        res.end();
                        return;
                    }
                    estado.estado = 'error';
                    estado.error = e.message;
                    fileStream.close();
                    if (reintento < 5) {
                        startByte = estado.bytesDescargados;
                        headers['Range'] = `bytes=${startByte}-`;
                        const espera = Math.min(1000 * Math.pow(2, reintento), 30000);
                        enviar({ status: "warning", message: `Conexión perdida. Reanudando en ${espera/1000}s...` });
                        setTimeout(() => intentar(reintento + 1), espera);
                    } else {
                        enviar({ status: "error", message: `Fallo tras 5 reintentos: ${e.message}` });
                        res.end();
                    }
                });
            });
        };

        intentar(0);
    }

    function _formatEta(segundos) {
        if (segundos < 60) return `${segundos}s`;
        const m = Math.floor(segundos / 60);
        const s = segundos % 60;
        if (m < 60) return `${m}m ${s}s`;
        const h = Math.floor(m / 60);
        return `${h}h ${m % 60}m`;
    }

    router.post('/datasets/download', (req, res) => {
        const { type } = req.body || {};
        if (type !== 'light' && type !== 'full') {
            return res.status(400).json({ error: tr("err.tipo_descarga") });
        }
        const previa = descargasActivas.get(type);
        if (previa && previa.detenido) descargasActivas.delete(type);
        if (descargasActivas.has(type) && descargasActivas.get(type).estado === 'descargando') {
            return res.status(400).json({ error: tr("err.descarga_en_curso_dataset") });
        }

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        const enviar = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
        _iniciarDescarga(type, res, enviar);
    });

    router.get('/datasets/status/:type', (req, res) => {
        const { type } = req.params;
        const { filePath, partPath } = _urlsDataset(type);
        const estado = descargasActivas.get(type);

        let partSize = 0;
        if (fs.existsSync(partPath)) partSize = fs.statSync(partPath).size;
        const completo = fs.existsSync(filePath);

        if (estado) {
            return res.json({
                estado: estado.estado,
                bytesDescargados: estado.bytesDescargados,
                bytesTotales: estado.bytesTotales,
                velocidad: estado.velocidad,
                error: estado.error,
                completo,
                partSize
            });
        }
        res.json({
            estado: completo ? "completado" : (partSize > 0 ? "pausado" : "no_iniciado"),
            bytesDescargados: partSize,
            bytesTotales: 0,
            velocidad: 0,
            error: null,
            completo,
            partSize
        });
    });

    function _detenerDescarga(type, motivo) {
        const estado = descargasActivas.get(type);
        if (!estado) return false;
        estado.detenido = true;
        estado.motivo = motivo;
        estado.estado = motivo;
        if (estado.request) estado.request.destroy();
        if (estado.fileStream) estado.fileStream.destroy();
        return true;
    }

    router.post('/datasets/pause/:type', (req, res) => {
        const { type } = req.params;
        if (_detenerDescarga(type, 'pausado')) {
            res.json({ ok: true, mensaje: "Descarga pausada. Puedes reanudarla luego." });
        } else {
            res.status(404).json({ error: tr("err.sin_descarga_activa") });
        }
    });

    router.post('/datasets/cancel/:type', (req, res) => {
        const { type } = req.params;
        const { partPath } = _urlsDataset(type);
        _detenerDescarga(type, 'cancelado');
        // Si ya estaba pausada no hay estado activo, pero igual descartamos el .part.
        try { fs.rmSync(partPath, { force: true }); } catch (e) {}
        res.json({ ok: true, mensaje: "Descarga cancelada." });
    });

    router.delete('/datasets/:type', (req, res) => {
        const { type } = req.params;
        const { filePath, partPath } = _urlsDataset(type);
        const estado = descargasActivas.get(type);
        if (estado && estado.request) {
            estado.request.destroy();
            descargasActivas.delete(type);
        }
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
            if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
            res.json({ ok: true });
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });

    // ============================================================
    // ENTRENAMIENTO
    // ============================================================
    router.post('/train', async (req, res) => {
        const wakeword = typeof req.body?.wakeword === "string"
            ? req.body.wakeword.trim()
            : "";
        // Validar antes de tocar memoria, prompts o la base evita que una
        // petición incompleta termine el proceso durante un POST de prueba.
        if (!wakeword) {
            return res.status(400).json({ error: tr("err.falta_nombre_corto") });
        }
        const cfg = getConfig();
        try {
            parchearOpenWakeWord();
            // 1. REGISTRAMOS INMEDIATAMENTE EN MEMORIA (Antes de Ollama)
            // Esto evita que el frontend vea el mensaje de "No hay entrenamiento activo"
            entrenamientosActivos.set(wakeword, {
                proceso: null,
                logs: ["Preparando entrenamiento (analizando fonética)..."],
                porcentaje: 0,
                estado: "entrenando",
                cancelado: false,
                path: null,
                eta: null
            });

            // El prompt existe por idioma (es/en): usar el IDIOMA activo
            // con fallback a 'es'. Antes .get() devolvía una fila arbitraria.
            const idiomaActivo = db.prepare(
                "SELECT valor FROM configuracion WHERE clave = 'IDIOMA'"
            ).get()?.valor === "en" ? "en" : "es";
            let filaPrompt = db.prepare(
                "SELECT contenido FROM prompts WHERE nombre = 'wakeword_fonetico' AND idioma = ?"
            ).get(idiomaActivo);
            if (!filaPrompt) {
                filaPrompt = db.prepare(
                    "SELECT contenido FROM prompts WHERE nombre = 'wakeword_fonetico' AND idioma = 'es'"
                ).get();
            }
            if (!filaPrompt) throw new Error("Falta el prompt 'wakeword_fonetico' en la BD.");

            const promptFinal = filaPrompt.contenido.replace("{{wakeword}}", wakeword);
            let texto_tts = wakeword;
            let frase_config = wakeword.replace(/ /g, '_');

            try {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 3000);
                const ollamaRes = await fetch(urlOllamaGenerate(), {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ model: modeloOllama(), prompt: promptFinal, stream: false, format: "json" }),
                    signal: controller.signal
                });
                clearTimeout(timer);
                if (ollamaRes.ok) {
                    const data = await ollamaRes.json();
                    const parsed = JSON.parse(data.response);
                    if (parsed.texto_tts) texto_tts = parsed.texto_tts;
                    if (parsed.frase_config) frase_config = parsed.frase_config;
                }
            } catch (e) {
                // Si Ollama falla, seguimos con los valores por defecto
            }

            db.prepare(`
                INSERT INTO wakewords (nombre, texto_tts, frase_config, estado, ruta_onnx)
                VALUES (?, ?, ?, 'entrenando', NULL)
                ON CONFLICT(nombre) DO UPDATE SET
                    texto_tts = excluded.texto_tts,
                    frase_config = excluded.frase_config,
                    estado = 'entrenando',
                    ruta_onnx = NULL,
                    actualizado_en = datetime('now')
            `).run(wakeword, texto_tts, frase_config);

            const trainerPath = resolverTrainerPath(cfg);
            const outputDir = cfg["WAKEWORD_OUTPUT_DIR"]
                ? rutas.resolverRuta(cfg["WAKEWORD_OUTPUT_DIR"])
                : DEFAULT_OUTPUT_DIR;
            const pythonExe = path.join(trainerPath, "venv", "Scripts", "python.exe");
            const scriptPath = path.join(trainerPath, "train.py");

            if (!fs.existsSync(pythonExe)) throw new Error(`No se encontró Python en: ${pythonExe}`);
            if (!fs.existsSync(scriptPath)) throw new Error(`No se encontró train.py en: ${scriptPath}`);
            if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

            const samples = cfg["WAKEWORD_SAMPLES"] || "500";
            const steps = cfg["WAKEWORD_STEPS"] || "10000";
            const penalty = cfg["WAKEWORD_PENALTY"] || "1500";
            const dataset = cfg["WAKEWORD_DATASET"] || "local";
            const negatives = cfg["WAKEWORD_NEGATIVES"] || "[]";

            // Guardar el dataset que se va a usar en la fila del wakeword
            try {
                db.prepare(`UPDATE wakewords SET dataset_usado = ? WHERE nombre = ?`).run(dataset, wakeword);
            } catch (e) {
                console.warn('[train] No se pudo guardar dataset_usado:', e.message);
            }

            const env = { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" };
            const pyProcess = spawn(pythonExe, [
                scriptPath, '--wakeword', texto_tts, '--phrase', frase_config,
                '--samples', String(samples), '--steps', String(steps),
                '--penalty', String(penalty), '--dataset', dataset,
                '--output', outputDir, '--negative-phrases', negatives
            ], { cwd: trainerPath, env });

            // 2. ACTUALIZAMOS LA ENTRADA CON EL PROCESO REAL
            const entry = entrenamientosActivos.get(wakeword);
            if (entry) {
                entry.proceso = pyProcess;
                entry.logs.push("Iniciando entrenamiento...");
            }

            pyProcess.stdout.on('data', (data) => {
                const lineas = data.toString().split('\n');
                for (const l of lineas) {
                    if (l.trim().startsWith('{')) {
                        try {
                            const json = JSON.parse(l);
                            const t = entrenamientosActivos.get(wakeword);
                            if (t) {
                                if (json.status === "progress") {
                                    t.porcentaje = json.percent || t.porcentaje;
                                    t.eta = json.eta || t.eta;
                                    // Guardar el "742/1000" en un campo aparte (NO en logs)
                                    t.detalle_actual = json.detail || "";
                                    // Solo agregar al log si el mensaje de fase cambió (evita cascada)
                                    if (json.message && json.message !== t._ultima_fase) {
                                        t.logs.push(json.message);
                                        t._ultima_fase = json.message;
                                    }
                                }else if (json.status === "info" || json.status === "warning") {
                                    if (json.message) t.logs.push(json.message);
                                } else if (json.status === "success") {
                                    t.estado = "listo"; t.porcentaje = 100; t.path = json.path;
                                    t.logs.push("Entrenamiento completado.");
                                    db.prepare(`UPDATE wakewords SET estado = 'listo', ruta_onnx = ? WHERE nombre = ?`).run(json.path, wakeword);
                                } else if (json.status === "error") {
                                    t.estado = "error";
                                    t.logs.push(`Error: ${json.message}`);
                                }
                            }
                        } catch (e) {}
                    }
                }
            });

            let stderrBuffer = [];

            pyProcess.stderr.on('data', (d) => {
                const err = d.toString().trim();
                if (!err) return;
                console.log("[Python]", err);
                const t = entrenamientosActivos.get(wakeword);
                if (t) {
                    // Guardamos el error en el buffer y en los logs visibles
                    stderrBuffer.push(err);
                    t.logs.push(`[STDERR] ${err}`);
                }
            });

            pyProcess.on('close', (code) => {
                const t = entrenamientosActivos.get(wakeword);
                if (t) {
                    if (t.cancelado) {
                        t.estado = "error"; t.logs.push("Cancelado por el usuario.");
                        db.prepare(`UPDATE wakewords SET estado = 'error' WHERE nombre = ?`).run(wakeword);
                    } else if (code !== 0) {
                        t.estado = "error";
                        const detalle = stderrBuffer.length > 0
                            ? stderrBuffer.slice(-50).join('\n')
                            : 'El proceso terminó sin mensaje de error específico.';
                        t.logs.push(tr("err.python_fallo", { code }));
                        t.logs.push(detalle);
                        db.prepare(`UPDATE wakewords SET estado = 'error' WHERE nombre = ?`).run(wakeword);

                        // GUARDAR EL ERROR COMPLETO EN UN ARCHIVO PARA QUE NO SE PIERDA
                        try {
                            // Usar frase_config (sin espacios) para que train.py lo pueda encontrar
                            const nombreErr = frase_config || wakeword.replace(/ /g, "_");
                            const errFile = path.join(DEFAULT_TRAINER_PATH, `.training_error_${nombreErr}.json`);
                            fs.writeFileSync(errFile, JSON.stringify({
                                wakeword,
                                codigo: code,
                                detalle,
                                logs: t.logs.slice(-100),
                                timestamp: new Date().toISOString()
                            }, null, 2));
                        } catch (e) {
                            console.warn('[wakeword] No se pudo guardar el error en disco:', e.message);
                        }
                    } else {
                        t.estado = "listo"; t.porcentaje = 100;
                    }
                }
            });

            res.json({ ok: true, message: "Entrenamiento iniciado en segundo plano." });
        } catch (error) {
            // Si hay un error antes de empezar, actualizamos el mapa con el estado de error
            const entry = entrenamientosActivos.get(wakeword);
            if (entry) {
                entry.estado = "error";
                entry.logs.push(`Error: ${error.message}`);
            }
            console.error("[Train error]", error);
            res.status(500).json({ error: error.message });
        }
    });

        router.get('/train/status/:nombre', (req, res) => {
            const { nombre } = req.params;
            const t = entrenamientosActivos.get(nombre);
            if (t) {
                return res.json({
                    estado: t.estado,
                    porcentaje: t.porcentaje,
                    eta: t.eta,
                    detalle_actual: t.detalle_actual || "",
                    logs: t.logs.slice(-100),
                    path: t.path
                });
            }
        const fila = db.prepare("SELECT * FROM wakewords WHERE nombre = ?").get(nombre);
        if (fila) {
            return res.json({
                estado: fila.estado,
                porcentaje: fila.estado === "listo" ? 100 : 0,
                eta: null,
                logs: fila.estado === "listo" ? ["Entrenamiento finalizado."] : ["No hay entrenamiento activo en memoria."],
                path: fila.ruta_onnx
            });
        }
        res.status(404).json({ error: tr("err.entrenamiento_no_encontrado") });
    });

    router.post('/train/cancel/:nombre', (req, res) => {
        const { nombre } = req.params;
        const t = entrenamientosActivos.get(nombre);
        if (!t || !t.proceso) return res.status(404).json({ error: tr("err.entrenamiento_inactivo") });
        t.cancelado = true; t.estado = "error"; t.logs.push("Cancelado por el usuario.");
        exec(`taskkill /pid ${t.proceso.pid} /T /F`);
        db.prepare(`UPDATE wakewords SET estado = 'error' WHERE nombre = ?`).run(nombre);
        res.json({ ok: true });
    });

    router.post('/activate', (req, res) => {
        const { nombre } = req.body || {};
        if (!nombre) return res.status(400).json({ error: tr("err.falta_nombre_corto") });

        let nombreFinal = null;
        const predef = MODELOS_PREDEFINIDOS.find(m =>
            m.nombre === nombre ||
            m.frase_config === nombre ||
            String(m.nombre).toLowerCase().replace(/\s+/g, "_") ===
                String(nombre).toLowerCase().replace(/\s+/g, "_")
        );
        if (predef) {
            nombreFinal = predef.frase_config;
        } else {
            const fila = db.prepare(
                "SELECT frase_config FROM wakewords WHERE nombre = ? OR frase_config = ? LIMIT 1"
            ).get(nombre, nombre);
            if (fila) {
                nombreFinal = fila.frase_config;
            } else {
                const local = listarModelosLocales().find(m =>
                    m.frase_config === normalizarNombre(nombre) || m.nombre === nombre
                );
                if (local) nombreFinal = local.frase_config;
            }
        }

        if (!nombreFinal) {
            return res.status(404).json({ error: tr("err.wakeword_no_encontrada"), nombre });
        }

        db.prepare(`
            INSERT INTO configuracion (clave, valor, tipo, categoria, descripcion)
            VALUES ('WAKEWORD_ACTIVA', ?, 'string', 'wakeword', 'Activo')
            ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor
        `).run(nombreFinal);

        res.json({ ok: true, activa: nombreFinal });
    });

    router.delete('/:nombre', (req, res) => {
        const { nombre } = req.params;

        // No permitir borrar predefinidos
        const norm = String(nombre).toLowerCase().replace(/\s+/g, "_");
        const esPredef = MODELOS_PREDEFINIDOS.some(m =>
            m.frase_config === norm ||
            m.nombre === nombre
        );
        if (esPredef) {
            return res.status(400).json({
                error: tr("err.no_borrar_predefinido")
            });
        }

        try {
            const t = entrenamientosActivos.get(nombre);
            if (t && t.proceso) {
                t.cancelado = true;
                exec(`taskkill /pid ${t.proceso.pid} /T /F`);
                entrenamientosActivos.delete(nombre);
            }
            const fila = db.prepare("SELECT ruta_onnx FROM wakewords WHERE nombre = ?").get(nombre);
            if (fila && fila.ruta_onnx && fs.existsSync(fila.ruta_onnx)) fs.unlinkSync(fila.ruta_onnx);
            db.prepare("DELETE FROM wakewords WHERE nombre = ?").run(nombre);
            res.json({ ok: true });
        } catch (e) { res.status(500).json({ error: e.message }); }
    });

    // Obtener el último error guardado de un modelo
    router.get('/train/last-error/:nombre', (req, res) => {
        const { nombre } = req.params;
        try {
            // Sanear: el nombre venía de la URL y se concatenaba en una ruta
            // (path traversal, p. ej. a/../../../../archivo).
            const seguro = String(nombre || "").trim();
            if (!/^[A-Za-z0-9._ -]{1,80}$/.test(seguro) || seguro.includes("..")) {
                return res.status(400).json({ error: tr("err.nombre_wakeword_invalido") });
            }
            const errFile = path.join(DEFAULT_TRAINER_PATH, `.training_error_${seguro}.json`);
            if (!fs.existsSync(errFile)) {
                return res.status(404).json({ error: tr("err.sin_error_wakeword") });
            }
            const raw = fs.readFileSync(errFile, 'utf8');
            res.json(JSON.parse(raw));
        } catch (e) {
            res.status(500).json({ error: e.message });
        }
    });
    parchearOpenWakeWord();

        router.post('/cleanup', (req, res) => {
        const trainerDir = DEFAULT_TRAINER_PATH;
        const eliminados = [];
        const errores = [];

        // Borrar .training_error_*.json (todos)
        try {
            const files = fs.readdirSync(trainerDir);
            for (const f of files) {
                if (f.startsWith('.training_error_') && f.endsWith('.json')) {
                    try {
                        fs.unlinkSync(path.join(trainerDir, f));
                        eliminados.push(f);
                    } catch (e) { errores.push(`${f}: ${e.message}`); }
                }
            }
        } catch (e) { errores.push(`readdir: ${e.message}`); }

        // Borrar validation_set_features.npy (opcional, via query)
        if (req.query.include_validation === "1") {
            const valFile = path.join(trainerDir, "validation_set_features.npy");
            if (fs.existsSync(valFile)) {
                try {
                    fs.unlinkSync(valFile);
                    eliminados.push("validation_set_features.npy");
                } catch (e) { errores.push(`validation: ${e.message}`); }
            }
        }

        // Borrar requirements.txt (opcional, via query)
        if (req.query.include_requirements === "1") {
            const reqFile = path.join(trainerDir, "requirements.txt");
            if (fs.existsSync(reqFile)) {
                try {
                    fs.unlinkSync(reqFile);
                    eliminados.push("requirements.txt");
                } catch (e) { errores.push(`requirements: ${e.message}`); }
            }
        }

        res.json({ ok: errores.length === 0, eliminados, errores });
    });

    app.use('/api/wakewords', router);
};
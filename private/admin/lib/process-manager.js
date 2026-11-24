/**
 * Gestión de procesos de Vexi: core (cerebro + vexIA + chat) y
 * voz (vexi.py) por separado, más el chat y vexIA standalone.
 *
 * Mantiene los PID en disco para sobrevivir a reinicios del panel.
 *
 * ARQUITECTURA:
 *   CORE  = cerebro.js + vexIA + chat/server.js (puertos desde config-defaults)
 *           → es lo que da las automatizaciones, el chat con IA, los plugins.
 *   VOZ   = vexi.py → consume el core por HTTP, no lo arranca.
 *           → es opcional: se prende/apaga desde el panel.
 */

const path = require("node:path");
const fs = require("node:fs");
const { spawn, execFile } = require("node:child_process");

function crearProcessManager({ rutas, ping, probe, config }) {
    const RAIZ_DIR = rutas.ROOT;
    const LOGS_DIR = rutas.LOGS_DIR;

    if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });

    const BRAIN_DIR = rutas.BRAIN_DIR;
    const CEREBRO_SCRIPT = path.join(BRAIN_DIR, "cerebro.js");
    const vexIA_DIR = rutas.ENGINE_DIR;
    const vexIA_SCRIPT = path.join(vexIA_DIR, "vexi.js");
    const CHAT_DIR = rutas.CHAT_DIR;
    const CHAT_SERVER_SCRIPT = path.join(CHAT_DIR, "server.js");

    const PID_FILE_CEREBRO = path.join(LOGS_DIR, "cerebro.pid");
    const PID_FILE_vexIA_STANDALONE = path.join(LOGS_DIR, "vexi-ai-standalone.pid");
    const PID_FILE_CHAT = path.join(LOGS_DIR, "chat.pid");
    const PID_FILE_VOZ = path.join(LOGS_DIR, "vexi-voz.pid");

    /**
     * Resuelve la identidad de un servicio en el momento de usarla. La voz
     * depende de configuración editable, así que no puede capturarse una sola
     * vez al construir el manager: el mismo script debe usarse para lanzar,
     * guardar la propiedad y verificar el proceso.
     */
    function identidadDe(tipo) {
        if (tipo === "cerebro") {
            return {
                script: CEREBRO_SCRIPT,
                runtime: "node",
                pidFile: PID_FILE_CEREBRO,
                cwd: BRAIN_DIR,
                log: "cerebro.log",
            };
        }
        if (tipo === "vexia") {
            return {
                script: vexIA_SCRIPT,
                runtime: "node",
                pidFile: PID_FILE_vexIA_STANDALONE,
                cwd: vexIA_DIR,
                log: "vexi-ai.log",
            };
        }
        if (tipo === "chat") {
            return {
                script: CHAT_SERVER_SCRIPT,
                runtime: "node",
                pidFile: PID_FILE_CHAT,
                cwd: CHAT_DIR,
                log: "chat.log",
            };
        }
        if (tipo === "voz") {
            const script = rutas.resolverRuta(
                config.getConfig("VEXI_PY_SCRIPT", "apps/voice/vexi.py")
            );
            return {
                script,
                runtime: "python",
                pidFile: PID_FILE_VOZ,
                cwd: path.dirname(script),
                log: "vexi-py.log",
            };
        }
        return null;
    }

    let procesoCerebro = null;
    let procesovexIAStandalone = null;
    let procesoChat = null;
    let procesoVoz = null;

    let pidCerebroRecuperado = null;
    let pidvexIAStandaloneRecuperado = null;
    let pidChatRecuperado = null;
    let pidVozRecuperada = null;

    let ultimoLanzamientoChat = 0;
    const bloqueosActivos = new Set();

    // Ciclo de vida de Servicios: un único candado global evita carreras
    // entre iniciar Voz y detener Cerebro. El mapa de fases sólo alimenta
    // el estado visible (starting/stopping).
    let bloqueoServicios = false;
    const fasesServicio = Object.create(null);

    // ---------- Utilidades ----------
    function guardarPidEn(archivo, pid, metadatos = null) {
        try {
            fs.writeFileSync(archivo, String(pid));
            if (metadatos) {
                fs.writeFileSync(`${archivo}.json`, JSON.stringify({
                    pid: Number(pid),
                    script: String(metadatos.script || ""),
                    runtime: String(metadatos.runtime || ""),
                    runtimeExecutable: String(metadatos.runtimeExecutable || ""),
                    creationId: metadatos.creationId || null,
                    startedAt: new Date().toISOString(),
                }, null, 2));
            }
            return true;
        } catch {
            return false;
        }
    }

    function leerMetaDe(archivo) {
        try {
            const rutaMeta = `${archivo}.json`;
            if (!fs.existsSync(rutaMeta)) return null;
            const datos = JSON.parse(fs.readFileSync(rutaMeta, "utf8"));
            return datos && typeof datos === "object" ? datos : null;
        } catch {
            return null;
        }
    }

    function borrarPidGuardadoDe(archivo) {
        try { if (fs.existsSync(archivo)) fs.unlinkSync(archivo); } catch {}
        try { if (fs.existsSync(`${archivo}.json`)) fs.unlinkSync(`${archivo}.json`); } catch {}
    }

    function leerPidGuardadoDe(archivo) {
        try {
            if (!fs.existsSync(archivo)) return null;
            const pid = parseInt(fs.readFileSync(archivo, "utf8").trim(), 10);
            return Number.isFinite(pid) ? pid : null;
        } catch {
            return null;
        }
    }

    function normalizarRutaProceso(valor) {
        const texto = String(valor || "").replace(/\\/g, "/").replace(/\/+/g, "/");
        return process.platform === "win32" ? texto.toLowerCase() : texto;
    }

    function hijoSigueVivo(hijo) {
        return !!(hijo && !hijo.killed && hijo.exitCode === null && hijo.signalCode === null);
    }

    function pidHijoDe(tipo) {
        if (tipo === "cerebro") return procesoCerebro;
        if (tipo === "vexia") return procesovexIAStandalone;
        if (tipo === "chat") return procesoChat;
        if (tipo === "voz") return procesoVoz;
        return null;
    }

    function pidRecuperadoDe(tipo) {
        if (tipo === "cerebro") return pidCerebroRecuperado;
        if (tipo === "vexia") return pidvexIAStandaloneRecuperado;
        if (tipo === "chat") return pidChatRecuperado;
        if (tipo === "voz") return pidVozRecuperada;
        return null;
    }

    function textoContieneScript(texto, scriptEsperado) {
        if (!texto || !scriptEsperado) return false;
        const normalizado = normalizarRutaProceso(texto);
        const objetivo = normalizarRutaProceso(scriptEsperado);
        const escapado = objetivo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        return new RegExp(`(?:^|[\\s"'])${escapado}(?=$|[\\s"'])`, "i").test(normalizado);
    }

    function runtimeCoincide(executablePath, runtime, commandLine = "") {
        const origen = String(executablePath || commandLine || "").toLowerCase();
        if (runtime === "node") {
            return /(^|[\\/\s"])(node|node\.exe)([\\/\s"]|$)/.test(origen);
        }
        if (runtime === "python") {
            return /(^|[\\/\s"])(python|python3|pythonw|py)([\\/\s"]|$)/.test(origen);
        }
        return true;
    }

    function ejecutarArchivo(comando, argumentos, opciones = {}) {
        return new Promise((resolve) => {
            execFile(comando, argumentos, {
                windowsHide: true,
                timeout: 4000,
                maxBuffer: 1024 * 1024,
                ...opciones,
            }, (error, stdout, stderr) => {
                resolve({
                    error: error || null,
                    stdout: String(stdout || ""),
                    stderr: String(stderr || ""),
                });
            });
        });
    }

    async function identidadProceso(pid) {
        if (!Number.isInteger(pid) || pid <= 0) {
            return { existe: false, parentPid: null, creationId: null, commandLine: "", executablePath: "" };
        }

        if (process.platform === "win32") {
            const comando = [
                "$p = Get-CimInstance Win32_Process -Filter 'ProcessId = " + pid + "' -ErrorAction SilentlyContinue",
                "if ($p) { [pscustomobject]@{ ProcessId = $p.ProcessId; ParentProcessId = $p.ParentProcessId; ExecutablePath = $p.ExecutablePath; CommandLine = $p.CommandLine; CreationDate = $p.CreationDate.ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress }",
            ].join("; ");
            const resultado = await ejecutarArchivo("powershell.exe", [
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                comando,
            ]);
            if (!resultado.error && resultado.stdout.trim()) {
                try {
                    const datos = JSON.parse(resultado.stdout.trim());
                    return {
                        existe: true,
                        parentPid: Number.isInteger(Number(datos.ParentProcessId)) ? Number(datos.ParentProcessId) : null,
                        creationId: String(datos.CreationDate || "") || null,
                        commandLine: String(datos.CommandLine || ""),
                        executablePath: String(datos.ExecutablePath || ""),
                    };
                } catch {
                    // Continuar con el fallback de tasklist/WMIC.
                }
            }

            const wmic = await ejecutarArchivo("wmic", [
                "process",
                "where",
                `ProcessId=${pid}`,
                "get",
                "ExecutablePath,CommandLine,ProcessId,ParentProcessId",
                "/format:csv",
            ]);
            if (!wmic.error && wmic.stdout.trim()) {
                const lineas = wmic.stdout.trim().split(/\r?\n/);
                const cabecera = lineas[0] || "";
                const datos = lineas[1] || "";
                const columnaComando = cabecera.indexOf("CommandLine");
                const columnaEjecutable = cabecera.indexOf("ExecutablePath");
                const columnaPadre = cabecera.indexOf("ParentProcessId");
                const valores = datos.split(",");
                if (columnaComando >= 0 && valores[columnaComando]) {
                    return {
                        existe: true,
                        parentPid: columnaPadre >= 0 ? Number(valores[columnaPadre]) || null : null,
                        commandLine: valores[columnaComando].trim(),
                        executablePath: columnaEjecutable >= 0 ? String(valores[columnaEjecutable] || "").trim() : "",
                    };
                }
            }
            return { existe: false, parentPid: null, creationId: null, commandLine: "", executablePath: "" };
        }

        const resultado = await ejecutarArchivo("ps", ["-p", String(pid), "-o", "command="]);
        const commandLine = resultado.stdout.trim();
        return {
            existe: !resultado.error && !!commandLine,
            parentPid: null,
            creationId: null,
            commandLine,
            executablePath: "",
        };
    }

    async function coincideProceso(pid, { script, runtime } = {}) {
        if (!Number.isInteger(pid) || pid <= 0 || !script) return false;
        const proceso = await identidadProceso(pid);
        if (!proceso.existe) return false;
        const texto = proceso.commandLine || "";
        return textoContieneScript(texto, script)
            && (!runtime || runtimeCoincide(proceso.executablePath, runtime, texto));
    }

    async function procesoCoincideConMeta(pid, identidad, metadatos, pidFile) {
        if (!await coincideProceso(pid, identidad)) return false;
        if (!metadatos) {
            // Compatibilidad con PID files legacy: el proceso debe haberse
            // creado antes de que el panel escribiera el PID.
            try {
                const proceso = await identidadProceso(pid);
                if (!proceso.creationId) return true;
                const creado = Date.parse(proceso.creationId);
                const escrito = fs.statSync(pidFile).mtimeMs;
                return Number.isFinite(creado) && creado <= escrito + 5000;
            } catch {
                return false;
            }
        }

        if (Number(metadatos.pid) !== Number(pid)) return false;
        if (metadatos.script && normalizarRutaProceso(metadatos.script) !== normalizarRutaProceso(identidad.script)) return false;
        const proceso = await identidadProceso(pid);
        if (metadatos.creationId && proceso.creationId && metadatos.creationId !== proceso.creationId) return false;
        if (metadatos.runtimeExecutable && proceso.executablePath
            && normalizarRutaProceso(metadatos.runtimeExecutable) !== normalizarRutaProceso(proceso.executablePath)) return false;
        return true;
    }

    /**
     * Espera readiness real. Cerebro/vexIA exigen HTTP 2xx; Voz acepta
     * cualquier respuesta HTTP porque sólo expone POST /transcribir.
     * Si se pasa `hijo`, la espera se corta en cuanto el proceso lanzado
     * termina: jamás se declara listo por la respuesta de otro proceso.
     */
    async function esperaListo(url, {
        timeoutMs = 12000,
        acceptAnyStatus = false,
        intervaloMs = 250,
        hijo = null,
    } = {}) {
        const limite = Date.now() + timeoutMs;
        const comprobar = typeof probe === "function"
            ? () => probe(url, { acceptAnyStatus, timeoutMs: 1200 })
            : async () => {
                const ok = await ping(url);
                return { ok, reachable: ok, http_ok: ok };
            };

        while (Date.now() < limite) {
            if (hijo && !hijoSigueVivo(hijo)) return null;
            const resultado = await comprobar();
            if (resultado && (acceptAnyStatus ? resultado.reachable : resultado.ok)) {
                return resultado;
            }
            await new Promise((resolve) => setTimeout(resolve, intervaloMs));
        }
        return null;
    }

    async function ejecutarConBloqueo(clave, operacion) {
        if (bloqueosActivos.has(clave)) {
            return { error: "Ya hay una operación en curso para este servicio.", busy: true };
        }
        bloqueosActivos.add(clave);
        try {
            return await operacion();
        } finally {
            bloqueosActivos.delete(clave);
        }
    }

    function pidEstaVivo(pid) {
        return new Promise((resolve) => {
            if (!Number.isInteger(pid) || pid <= 0) return resolve(false);
            if (process.platform === "win32") {
                execFile("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
                    windowsHide: true,
                    timeout: 4000,
                    maxBuffer: 256 * 1024,
                }, (error, stdout) => {
                    if (error) return resolve(false);
                    const texto = String(stdout || "");
                    resolve(new RegExp(`(?:^|\\r?\\n)"[^"]+","${pid}"`, "m").test(texto)
                        || new RegExp(`\\s${pid}\\s`, "m").test(texto));
                });
            } else {
                try {
                    process.kill(pid, 0);
                    resolve(true);
                } catch {
                    resolve(false);
                }
            }
        });
    }

    async function pidEscuchando(port) {
        const puerto = Number(port);
        if (!Number.isInteger(puerto) || puerto <= 0) return null;

        if (process.platform === "win32") {
            const resultado = await ejecutarArchivo("netstat", ["-ano", "-p", "tcp"], { timeoutMs: 6000 });
            if (resultado.error) return null;
            const escaped = String(puerto).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const regex = new RegExp(`[:.]${escaped}\\s+\\S+\\s+LISTENING\\s+(\\d+)`, "i");
            for (const linea of resultado.stdout.split(/\r?\n/)) {
                const coincidencia = linea.match(regex);
                if (coincidencia) return Number(coincidencia[1]) || null;
            }
            return null;
        }

        const lsof = await ejecutarArchivo("lsof", ["-t", `-iTCP:${puerto}`, "-sTCP:LISTEN"], { timeoutMs: 4000 });
        if (!lsof.error) {
            const pid = Number(String(lsof.stdout || "").trim().split(/\r?\n/)[0]);
            if (Number.isInteger(pid) && pid > 0) return pid;
        }
        const ss = await ejecutarArchivo("ss", ["-ltnp"], { timeoutMs: 4000 });
        if (!ss.error) {
            const linea = String(ss.stdout || "").split(/\r?\n/).find((item) => item.includes(`:${puerto}`));
            const coincidencia = linea?.match(/pid=(\d+)/);
            if (coincidencia) return Number(coincidencia[1]) || null;
        }
        return null;
    }

    async function esperarPidTerminado(pid, timeoutMs = 5000) {
        const limite = Date.now() + timeoutMs;
        while (Date.now() < limite) {
            if (!await pidEstaVivo(pid)) return true;
            await new Promise((resolve) => setTimeout(resolve, 120));
        }
        return !await pidEstaVivo(pid);
    }

    /**
     * Termina únicamente el PID indicado. No usa taskkill /T para evitar
     * matar descendientes ajenos al servicio. La identidad se valida antes
     * en las funciones de parada específicas.
     */
    function matarPid(pid) {
        return new Promise((resolve) => {
            if (!Number.isInteger(pid) || pid <= 0) return resolve(false);
            try {
                process.kill(pid, "SIGTERM");
                resolve(true);
            } catch {
                resolve(false);
            }
        });
    }

    // ---------- Recuperar procesos al arrancar el panel ----------
    async function recuperarProcesos() {
        const recuperaciones = [
            ["cerebro", PID_FILE_CEREBRO, (pid) => { pidCerebroRecuperado = pid; }],
            ["chat", PID_FILE_CHAT, (pid) => { pidChatRecuperado = pid; }],
            ["vexia", PID_FILE_vexIA_STANDALONE, (pid) => { pidvexIAStandaloneRecuperado = pid; }],
            ["voz", PID_FILE_VOZ, (pid) => { pidVozRecuperada = pid; }],
        ];

        for (const [tipo, archivo, guardar] of recuperaciones) {
            const pidPrevio = leerPidGuardadoDe(archivo);
            if (!pidPrevio) continue;

            const vivo = await pidEstaVivo(pidPrevio);
            const identidad = identidadDe(tipo);
            if (!identidad) continue;
            const metadatos = leerMetaDe(archivo);
            const coincide = vivo && await procesoCoincideConMeta(pidPrevio, identidad, metadatos, archivo);
            if (coincide) {
                guardar(pidPrevio);
                if (!metadatos) {
                    const proceso = await identidadProceso(pidPrevio);
                    guardarPidEn(archivo, pidPrevio, {
                        script: identidad.script,
                        runtime: identidad.runtime,
                        runtimeExecutable: proceso.executablePath,
                        creationId: proceso.creationId,
                    });
                }
                console.log(`[i] Se recuperó ${tipo} en marcha (PID ${pidPrevio}).`);
            } else {
                borrarPidGuardadoDe(archivo);
                if (vivo) {
                    console.warn(`[i] Se descartó el PID ${pidPrevio} de ${tipo}: no coincide con el servicio esperado.`);
                }
            }
        }
    }

    // ---------- PIDs activos ----------
    function pidCerebroActivo() {
        if (hijoSigueVivo(procesoCerebro)) return procesoCerebro.pid;
        return pidCerebroRecuperado;
    }

    function pidvexIAStandaloneActivo() {
        if (hijoSigueVivo(procesovexIAStandalone)) return procesovexIAStandalone.pid;
        return pidvexIAStandaloneRecuperado;
    }

    function pidChatActivo() {
        if (hijoSigueVivo(procesoChat)) return procesoChat.pid;
        return pidChatRecuperado;
    }

    function pidVozActiva() {
        if (hijoSigueVivo(procesoVoz)) return procesoVoz.pid;
        return pidVozRecuperada;
    }

    function limpiarEstadoProceso(tipo) {
        if (tipo === "cerebro") {
            procesoCerebro = null;
            pidCerebroRecuperado = null;
            borrarPidGuardadoDe(PID_FILE_CEREBRO);
        } else if (tipo === "vexia") {
            procesovexIAStandalone = null;
            pidvexIAStandaloneRecuperado = null;
            borrarPidGuardadoDe(PID_FILE_vexIA_STANDALONE);
        } else if (tipo === "chat") {
            procesoChat = null;
            pidChatRecuperado = null;
            ultimoLanzamientoChat = 0;
            borrarPidGuardadoDe(PID_FILE_CHAT);
        } else if (tipo === "voz") {
            procesoVoz = null;
            pidVozRecuperada = null;
            borrarPidGuardadoDe(PID_FILE_VOZ);
        }
    }

    /**
     * Detiene un proceso sólo después de comprobar script y runtime. Un PID
     * obsoleto o reutilizado nunca llega a taskkill/process.kill.
     */
    async function detenerProcesoValidado(pid, identidad, metadatos = null, pidFile = null) {
        if (!Number.isInteger(pid) || pid <= 0 || !identidad) {
            return { ok: false, changed: false, code: "PROCESO_NO_VALIDADO" };
        }
        const coincide = metadatos && pidFile
            ? await procesoCoincideConMeta(pid, identidad, metadatos, pidFile)
            : await coincideProceso(pid, identidad);
        if (!coincide) {
            return { ok: false, changed: false, code: "PROCESO_NO_VALIDADO", pid };
        }
        const enviado = await matarPid(pid);
        if (!enviado) {
            return { ok: false, changed: false, code: "PROCESO_NO_VALIDADO", pid };
        }
        const detenido = await esperarPidTerminado(pid, 6000);
        if (!detenido) {
            return { ok: false, changed: false, code: "PARADA_NO_CONFIRMADA", pid };
        }
        return { ok: true, changed: true, pid };
    }

    async function detenerServicio(tipo, opciones = {}) {
        const identidad = identidadDe(tipo);
        if (!identidad) return { ok: false, changed: false, code: "PROCESO_NO_VALIDADO" };

        const pid = Number.isInteger(opciones.pid) ? opciones.pid : pidHijoDe(tipo)?.pid || pidRecuperadoDe(tipo) || null;
        if (!pid) return { ok: true, changed: false, code: "YA_DETENIDO" };

        const pidFile = identidad.pidFile;
        const tienePidFile = fs.existsSync(pidFile);
        if (!tienePidFile && opciones.permitirSinPidFile !== true) {
            return { ok: false, changed: false, code: "PROCESO_NO_GESTIONADO", pid };
        }

        if (!await pidEstaVivo(pid)) {
            limpiarEstadoProceso(tipo);
            return { ok: true, changed: false, code: "YA_DETENIDO" };
        }

        // Releer la propiedad justo antes de matar: el PID pudo reutilizarse.
        const metadatos = leerMetaDe(pidFile);
        const resultado = await detenerProcesoValidado(pid, identidad, metadatos, pidFile);
        if (resultado.ok) limpiarEstadoProceso(tipo);
        return resultado;
    }

    // "Core" es un concepto, no un proceso: está vivo si cerebro Y vexIA responden.
    async function coreEstaVivo() {
        const [cerebro, vexIA] = await Promise.all([
            ping(config.CEREBRO_URL_BASE + "/"),
            ping(config.VEXI_AI_URL + "/"),
        ]);
        return { cerebro, vexIA, vivo: cerebro && vexIA };
    }

    // ---------- Lanzadores individuales ----------
    // OPT-05: rotación simple de logs de procesos. Conserva hasta 3 copias
    // (.1, .2, .3) de 5 MB cada una; nunca borra la más reciente.
    const LOG_ROTATE_BYTES = 5 * 1024 * 1024;
    const LOG_ROTATE_COPIAS = 3;
    function _rotarLogSiCorresponde(logPath) {
        try {
            const stat = fs.statSync(logPath);
            if (stat.size <= LOG_ROTATE_BYTES) return;
            for (let i = LOG_ROTATE_COPIAS; i >= 1; i--) {
                const origen = i === 1 ? logPath : `${logPath}.${i - 1}`;
                const destino = `${logPath}.${i}`;
                if (fs.existsSync(origen)) {
                    try { fs.unlinkSync(destino); } catch {}
                    fs.renameSync(origen, destino);
                }
            }
        } catch (error) {
            if (error.code !== "ENOENT") {
                try { console.warn("[logs] No se pudo rotar", logPath, error.message); } catch {}
            }
        }
    }

    /**
     * Lanza un proceso y resuelve sólo cuando el sistema confirma que existe
     * (`spawn`). Un error asíncrono de spawn ya no puede devolver un PID
     * inexistente como si el servicio hubiera arrancado.
     */
    function _spawnProceso(comando, argumentos, { cwd, logName, env = {}, onExit } = {}) {
        const logPath = path.join(LOGS_DIR, logName);
        _rotarLogSiCorresponde(logPath);
        let logFd;
        try {
            logFd = fs.openSync(logPath, "a");
            fs.writeSync(logFd, `\n[${new Date().toISOString()}] --- Lanzado: ${comando} ${argumentos.join(" ")} ---\n`);
        } catch (error) {
            return Promise.resolve({ error: "No se pudo abrir el log en " + logPath + ": " + error.message });
        }

        return new Promise((resolve) => {
            let hijo;
            try {
                hijo = spawn(comando, argumentos, {
                    cwd,
                    detached: true,
                    stdio: ["ignore", logFd, logFd],
                    windowsHide: true,
                    env: { ...process.env, PYTHONUNBUFFERED: "1", ...env },
                });
            } catch (error) {
                try { fs.closeSync(logFd); } catch {}
                return resolve({ error: `No se pudo lanzar ${comando}: ${error.message}` });
            }

            let asentado = false;
            hijo.once("spawn", () => {
                if (asentado) return;
                asentado = true;
                resolve({ ok: true, pid: hijo.pid, hijo });
            });

            hijo.on("error", (err) => {
                try { fs.writeSync(logFd, `[${new Date().toISOString()}] ERROR: ${err.message}\n`); } catch {}
                if (!asentado) {
                    asentado = true;
                    try { fs.closeSync(logFd); } catch {}
                    resolve({ error: `No se pudo lanzar ${comando}: ${err.message}` });
                }
            });

            hijo.on("exit", (code) => {
                try {
                    fs.writeSync(logFd, `[${new Date().toISOString()}] --- Terminado (código ${code}) ---\n`);
                    fs.closeSync(logFd);
                } catch {}
                if (onExit) onExit(hijo.pid);
            });

            hijo.unref();
        });
    }

    function _spawnNode(script, cwd, logName, onExit) {
        return _spawnProceso(process.execPath, [script], { cwd, logName, onExit });
    }

    async function _leerIdentidadConEspera(pid) {
        for (let intento = 0; intento < 12; intento++) {
            const proceso = await identidadProceso(pid);
            if (proceso.existe) return proceso;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        return null;
    }

    /**
     * Persiste el PID y los metadatos de propiedad. Si no se puede guardar,
     * el proceso recién lanzado se termina: jamás queda un servicio vivo que
     * el panel no pueda identificar y detener con seguridad.
     */
    async function registrarPropiedad(tipo, pid, identidad) {
        const proceso = await _leerIdentidadConEspera(pid);
        if (!proceso) {
            borrarPidGuardadoDe(identidad.pidFile);
            await terminarHijoNoRegistrado(pid);
            return { error: "El proceso arrancó pero no se pudo leer su identidad." };
        }
        const guardado = guardarPidEn(identidad.pidFile, pid, {
            script: identidad.script,
            runtime: identidad.runtime,
            runtimeExecutable: proceso.executablePath,
            creationId: proceso.creationId,
        });
        if (!guardado) {
            borrarPidGuardadoDe(identidad.pidFile);
            await terminarHijoNoRegistrado(pid);
            return { error: "No se pudo guardar la propiedad del proceso en disco." };
        }
        return { ok: true };
    }

    async function terminarHijoNoRegistrado(pid) {
        try { process.kill(pid, "SIGTERM"); } catch {}
        await esperarPidTerminado(pid, 4000);
    }

    function _asignarHijo(tipo, hijo) {
        if (tipo === "cerebro") {
            procesoCerebro = hijo;
            pidCerebroRecuperado = null;
        } else if (tipo === "vexia") {
            procesovexIAStandalone = hijo;
            pidvexIAStandaloneRecuperado = null;
        } else if (tipo === "chat") {
            procesoChat = hijo;
            pidChatRecuperado = null;
            if (hijo) ultimoLanzamientoChat = Date.now();
        } else if (tipo === "voz") {
            procesoVoz = hijo;
            pidVozRecuperada = null;
        }
    }

    function _limpiarHijoSiCoincide(tipo, pid) {
        const hijo = pidHijoDe(tipo);
        if (hijo && hijo.pid === pid) {
            if (tipo === "chat") ultimoLanzamientoChat = 0;
            _asignarHijo(tipo, null);
        }
    }

    /**
     * Lanza un servicio Node con su identidad canónica y espera readiness
     * real. Si falla, termina únicamente el hijo que acaba de crear.
     */
    async function _lanzarNodeServicio(tipo) {
        const identidad = identidadDe(tipo);
        if (!fs.existsSync(identidad.script)) {
            return { error: `No se encontró ${identidad.script}.` };
        }
        const r = await _spawnNode(identidad.script, identidad.cwd, identidad.log, (pid) => {
            _limpiarHijoSiCoincide(tipo, pid);
            borrarPidGuardadoDe(identidad.pidFile);
        });
        if (r.error) return r;

        _asignarHijo(tipo, r.hijo);
        const propiedad = await registrarPropiedad(tipo, r.pid, identidad);
        if (propiedad.error) {
            _asignarHijo(tipo, null);
            return { error: propiedad.error };
        }

        const url = tipo === "cerebro"
            ? config.CEREBRO_URL_BASE + "/"
            : tipo === "vexia"
                ? config.VEXI_AI_URL + "/"
                : rutas.urlLocal(config.CHAT_PORT, "/");
        const listo = await esperaListo(url, { timeoutMs: 20000, hijo: r.hijo });
        if (!listo) {
            await terminarHijoNoRegistrado(r.pid);
            _asignarHijo(tipo, null);
            borrarPidGuardadoDe(identidad.pidFile);
            return { error: `El servicio ${tipo} no respondió después de iniciar.` };
        }
        return { lanzado: true, pid: r.pid, listo: true };
    }

    async function iniciarCerebro() {
        if (await ping(config.CEREBRO_URL_BASE + "/")) return { yaCorria: true };
        return _lanzarNodeServicio("cerebro");
    }

    async function iniciarvexIAStandalone() {
        if (await ping(config.VEXI_AI_URL + "/")) return { yaCorria: true };
        return _lanzarNodeServicio("vexia");
    }

    async function asegurarChatServer() {
        if (await ping(rutas.urlLocal(config.CHAT_PORT, "/"))) return { lanzado: false, yaCorria: true };
        if (Date.now() - ultimoLanzamientoChat < 8000) return { lanzado: false };
        return _lanzarNodeServicio("chat");
    }

    async function apagarCerebro() {
        const resultado = await detenerServicio("cerebro");
        return resultado.ok && resultado.changed;
    }

    async function apagarvexIAStandalone() {
        const resultado = await detenerServicio("vexia");
        return resultado.ok && resultado.changed;
    }

    async function apagarChatServer() {
        const resultado = await detenerServicio("chat");
        return resultado.ok && resultado.changed;
    }

    // ---------- CORE (cerebro + vexIA + chat) ----------
    async function conBloqueoServicios(operacion) {
        if (bloqueoServicios) {
            return { error: "Ya hay una operación de servicios en curso.", busy: true };
        }
        bloqueoServicios = true;
        try {
            return await operacion();
        } finally {
            bloqueoServicios = false;
        }
    }

    async function _iniciarCoreInterno() {
        const resultados = {
            cerebro: await iniciarCerebro(),
            vexIA: await iniciarvexIAStandalone(),
        };
        if (resultados.cerebro.error || resultados.vexIA.error) return resultados;

        const autostart = config.getConfig("CHAT_AUTOSTART", true) !== false
            && String(config.getConfig("CHAT_AUTOSTART", true)).toLowerCase() !== "0";
        if (autostart) {
            // Con autostart activo, vexIA es el único propietario del Chat.
            // Esperamos a que arranque para no competir por el mismo puerto.
            const chatListo = await esperaListo(rutas.urlLocal(config.CHAT_PORT, "/"), { timeoutMs: 12000 });
            resultados.chat = chatListo
                ? { lanzado: false, yaCorria: true, listo: true }
                : { lanzado: false, error: "El Chat no arrancó automáticamente desde vexIA." };
        } else {
            resultados.chat = await asegurarChatServer();
        }
        return resultados;
    }

    async function _detenerCoreInterno() {
        const resultados = { voz: null, chat: null, vexia: null, cerebro: null };

        const vozPid = pidVozActiva();
        if (vozPid) resultados.voz = await detenerServicio("voz", { pid: vozPid });

        const pidChatEscuchando = await pidEscuchando(config.CHAT_PORT);
        if (pidChatEscuchando) {
            resultados.chat = await detenerServicio("chat", {
                pid: pidChatEscuchando,
                permitirSinPidFile: true,
            });
        } else {
            resultados.chat = await detenerServicio("chat");
        }

        resultados.vexia = await detenerServicio("vexia");
        resultados.cerebro = await detenerServicio("cerebro");
        return { ok: true, detalle: resultados };
    }

    async function iniciarCore() {
        return conBloqueoServicios(_iniciarCoreInterno);
    }

    async function detenerCore() {
        return conBloqueoServicios(_detenerCoreInterno);
    }

    // ---------- SERVICIOS (contrato estable para el panel) ----------
    const ORDEN_SERVICIOS = ["cerebro", "vexia", "voz"];
    const ACCIONES_SERVICIO = new Set(["iniciar", "detener", "reiniciar"]);

    function puertoDeUrl(url, porDefecto) {
        try {
            const parsed = new URL(url);
            return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)) || porDefecto;
        } catch {
            return porDefecto;
        }
    }

    function urlServicio(tipo) {
        const base = tipo === "cerebro"
            ? config.CEREBRO_URL_BASE
            : tipo === "vexia"
                ? config.VEXI_AI_URL
                : config.VOZ_URL;
        return String(base).replace(/\/+$/, "") + "/";
    }

    function puertoServicio(tipo) {
        if (tipo === "cerebro") return puertoDeUrl(config.CEREBRO_URL_BASE, config.CEREBRO_PORT);
        if (tipo === "vexia") return puertoDeUrl(config.VEXI_AI_URL, config.VEXI_AI_PORT);
        return puertoDeUrl(config.VOZ_URL, config.VOZ_PORT);
    }

    function nombreServicio(tipo) {
        if (tipo === "cerebro") return "Cerebro";
        if (tipo === "vexia") return "vexIA";
        return "Voz";
    }

    async function sondearServicio(tipo) {
        const url = urlServicio(tipo);
        const acceptAnyStatus = tipo === "voz";
        if (typeof probe === "function") {
            const resultado = await probe(url, { acceptAnyStatus, timeoutMs: 1200 });
            return { healthy: !!resultado.ok, reachable: !!resultado.reachable };
        }
        const ok = await ping(url);
        return { healthy: ok, reachable: ok };
    }

    function pidCandidato(tipo) {
        const hijo = pidHijoDe(tipo);
        if (hijoSigueVivo(hijo)) return hijo.pid;
        const recuperado = pidRecuperadoDe(tipo);
        if (recuperado) return recuperado;
        return leerPidGuardadoDe(identidadDe(tipo).pidFile);
    }

    /**
     * Sólo se considera propiedad del panel cuando el PID sigue vivo y su
     * script, runtime y creationId coinciden con lo registrado al lanzarlo.
     */
    async function propiedadVerificada(tipo) {
        const identidad = identidadDe(tipo);
        const pid = pidCandidato(tipo);
        if (!pid) return { managed: false, pid: null };
        if (!await pidEstaVivo(pid)) {
            limpiarEstadoProceso(tipo);
            return { managed: false, pid: null };
        }
        const metadatos = leerMetaDe(identidad.pidFile);
        const coincide = await procesoCoincideConMeta(pid, identidad, metadatos, identidad.pidFile);
        return { managed: coincide, pid: coincide ? pid : null };
    }

    function capacidadesDe(tipo, { managed, externo, estado, saludGlobal }) {
        if (externo) return [];
        const enCurso = estado === "starting" || estado === "stopping";
        const corriendo = estado === "running" || estado === "degraded";
        const dependeDeVoz = tipo !== "voz" && saludGlobal.voz && saludGlobal.voz.healthy;
        const depsVozListas = !!(saludGlobal.cerebro?.healthy && saludGlobal.vexia?.healthy);

        const iniciar = !corriendo && !enCurso && (tipo !== "voz" || depsVozListas);
        const detener = managed && corriendo && !enCurso && !dependeDeVoz;
        const reiniciar = detener && (tipo !== "voz" || depsVozListas);
        return [
            { accion: "iniciar", habilitada: iniciar },
            { accion: "detener", habilitada: detener },
            { accion: "reiniciar", habilitada: reiniciar },
        ];
    }

    async function _estadoServicio(tipo, saludGlobal) {
        const fase = fasesServicio[tipo] || null;
        const salud = saludGlobal[tipo] || await sondearServicio(tipo);
        const propiedad = await propiedadVerificada(tipo);
        const puerto = puertoServicio(tipo);
        // netstat sólo hace falta para distinguir "error" de "stopped" cuando
        // el puerto está ocupado pero la salud no responde.
        const pidExterno = (!propiedad.managed && !salud.healthy)
            ? await pidEscuchando(puerto)
            : null;
        const externo = !propiedad.managed && (salud.reachable || !!pidExterno);

        let estado;
        if (fase === "starting" || fase === "stopping") estado = fase;
        else if (propiedad.managed && salud.healthy) estado = "running";
        else if (propiedad.managed) estado = "degraded";
        else if (salud.healthy) estado = "running";
        else if (externo) estado = "error";
        else estado = "stopped";

        const dependencias = tipo === "voz" ? ["cerebro", "vexia"] : [];
        return {
            id: tipo,
            nombre: nombreServicio(tipo),
            estado,
            healthy: estado === "starting" || estado === "stopping" ? null : salud.healthy,
            managed: propiedad.managed,
            owner: propiedad.managed ? "panel" : (externo ? "externo" : "ninguno"),
            pid: propiedad.pid,
            port: puerto,
            url: urlServicio(tipo),
            dependencies: dependencias,
            capabilities: capacidadesDe(tipo, {
                managed: propiedad.managed,
                externo,
                estado,
                saludGlobal,
            }),
            healthMessage: "",
            checkedAt: new Date().toISOString(),
            error: "",
        };
    }

    async function _saludGlobal() {
        const salud = {};
        await Promise.all(ORDEN_SERVICIOS.map(async (tipo) => {
            salud[tipo] = await sondearServicio(tipo);
        }));
        return salud;
    }

    async function obtenerEstadoServicios() {
        const saludGlobal = await _saludGlobal();
        const servicios = [];
        for (const tipo of ORDEN_SERVICIOS) {
            servicios.push(await _estadoServicio(tipo, saludGlobal));
        }
        return servicios;
    }

    function _errorAccion(id, accion, code, error, status, servicio = null) {
        return { ok: false, id, accion, code, error, status, servicio };
    }

    function _resultadoAccion(id, accion, resultado, servicio) {
        return { ok: true, id, accion, resultado, servicio };
    }

    async function _accionIniciar(id) {
        const saludGlobal = await _saludGlobal();
        const estado = await _estadoServicio(id, saludGlobal);

        if (estado.managed) {
            // Ya existe un proceso propio vivo (aunque esté degradado). Para
            // recuperarlo se usa Reiniciar; Iniciar no debe duplicarlo.
            return _resultadoAccion(id, "iniciar", "ya_corria", estado);
        }
        if (estado.owner === "externo") {
            return _errorAccion(id, "iniciar", "servicio_externo",
                "El servicio está corriendo fuera del panel y no se puede adoptar.", 409, estado);
        }
        if (id === "voz" && (!saludGlobal.cerebro.healthy || !saludGlobal.vexia.healthy)) {
            return _errorAccion(id, "iniciar", "dependencias_insatisfechas",
                "Iniciá Cerebro y vexIA antes de iniciar Voz.", 409, estado);
        }

        fasesServicio[id] = "starting";
        const resultado = id === "voz" ? await iniciarVoz() : await _lanzarNodeServicio(id);
        if (resultado.error) {
            const code = /timeout|no respondió/i.test(resultado.error)
                ? "readiness_timeout"
                : "no_se_pudo_iniciar";
            const servicio = await _estadoServicio(id, await _saludGlobal());
            return _errorAccion(id, "iniciar", code, resultado.error, 500, servicio);
        }

        const servicio = await _estadoServicio(id, await _saludGlobal());
        return _resultadoAccion(id, "iniciar", "iniciado", servicio);
    }

    async function _accionDetener(id) {
        const saludGlobal = await _saludGlobal();
        const estado = await _estadoServicio(id, saludGlobal);

        if (id !== "voz" && saludGlobal.voz.healthy) {
            return _errorAccion(id, "detener", "dependencias_insatisfechas",
                "Detené Voz antes de detener Cerebro o vexIA.", 409, estado);
        }
        if (!estado.managed) {
            if (estado.owner === "externo") {
                return _errorAccion(id, "detener", "servicio_externo",
                    "El servicio no lo gestiona el panel; no se detiene un proceso externo.", 409, estado);
            }
            return _resultadoAccion(id, "detener", "no_corria", estado);
        }

        fasesServicio[id] = "stopping";
        const resultado = await detenerServicio(id);
        if (!resultado.ok) {
            const code = resultado.code === "PROCESO_NO_VALIDADO" || resultado.code === "PROCESO_NO_GESTIONADO"
                ? "servicio_no_gestionado"
                : "no_se_pudo_detener";
            const status = code === "servicio_no_gestionado" ? 409 : 500;
            const servicio = await _estadoServicio(id, await _saludGlobal());
            return _errorAccion(id, "detener", code,
                "No se pudo verificar la identidad del proceso; no se detuvo.", status, servicio);
        }

        const servicio = await _estadoServicio(id, await _saludGlobal());
        return _resultadoAccion(id, "detener", resultado.changed ? "detenido" : "no_corria", servicio);
    }

    async function _accionReiniciar(id) {
        const saludGlobal = await _saludGlobal();
        const estado = await _estadoServicio(id, saludGlobal);

        if (estado.owner === "externo") {
            return _errorAccion(id, "reiniciar", "servicio_externo",
                "El servicio no lo gestiona el panel; no se reinicia un proceso externo.", 409, estado);
        }
        if (id !== "voz" && saludGlobal.voz.healthy) {
            return _errorAccion(id, "reiniciar", "dependencias_insatisfechas",
                "Detené Voz antes de reiniciar Cerebro o vexIA.", 409, estado);
        }
        if (id === "voz" && (!saludGlobal.cerebro.healthy || !saludGlobal.vexia.healthy)) {
            return _errorAccion(id, "reiniciar", "dependencias_insatisfechas",
                "Iniciá Cerebro y vexIA antes de reiniciar Voz.", 409, estado);
        }

        const estabaCorriendo = estado.managed;
        if (estabaCorriendo) {
            fasesServicio[id] = "stopping";
            const detenido = await detenerServicio(id);
            if (!detenido.ok) {
                const code = detenido.code === "PROCESO_NO_VALIDADO" || detenido.code === "PROCESO_NO_GESTIONADO"
                    ? "servicio_no_gestionado"
                    : "no_se_pudo_reiniciar";
                const status = code === "servicio_no_gestionado" ? 409 : 500;
                return _errorAccion(id, "reiniciar", code,
                    "No se pudo detener el servicio para reiniciarlo.", status,
                    await _estadoServicio(id, await _saludGlobal()));
            }
        }

        fasesServicio[id] = "starting";
        const resultado = id === "voz" ? await iniciarVoz() : await _lanzarNodeServicio(id);
        if (resultado.error) {
            const code = /timeout|no respondió/i.test(resultado.error)
                ? "readiness_timeout"
                : "no_se_pudo_reiniciar";
            return _errorAccion(id, "reiniciar", code, resultado.error, 500,
                await _estadoServicio(id, await _saludGlobal()));
        }

        const servicio = await _estadoServicio(id, await _saludGlobal());
        return _resultadoAccion(id, "reiniciar", estabaCorriendo ? "reiniciado" : "iniciado", servicio);
    }

    async function ejecutarAccionServicio(id, accion) {
        if (!ORDEN_SERVICIOS.includes(id)) {
            return _errorAccion(id, accion, "servicio_invalido", "Servicio desconocido.", 400);
        }
        if (!ACCIONES_SERVICIO.has(accion)) {
            return _errorAccion(id, accion, "accion_invalida", "Acción desconocida.", 400);
        }
        if (bloqueoServicios) {
            return _errorAccion(id, accion, "operacion_en_curso",
                "Ya hay una operación de servicios en curso.", 409);
        }

        bloqueoServicios = true;
        try {
            if (accion === "iniciar") return await _accionIniciar(id);
            if (accion === "detener") return await _accionDetener(id);
            return await _accionReiniciar(id);
        } finally {
            delete fasesServicio[id];
            bloqueoServicios = false;
        }
    }

    // ---------- VOZ (vexi.py) ----------
    async function iniciarVoz(pythonBin) {
        const identidad = identidadDe("voz");
        const url = String(config.VOZ_URL).replace(/\/+$/, "") + "/";
        // vexi.py sólo expone POST /transcribir: cualquier respuesta HTTP
        // significa que el puerto ya está servido.
        const yaResponde = typeof probe === "function"
            ? (await probe(url, { acceptAnyStatus: true, timeoutMs: 1200 })).reachable
            : await ping(url);
        if (yaResponde) return { yaCorria: true };
        if (!fs.existsSync(identidad.script)) {
            return { error: `No se encontró ${identidad.script}. Revisá VEXI_PY_SCRIPT en Configuración.` };
        }

        const bin = pythonBin || config.getConfig("PYTHON_PATH", process.env.VEXI_PYTHON_PATH || process.env.PYTHON_PATH || "python");
        const r = await _spawnProceso(bin, ["-u", identidad.script], {
            cwd: identidad.cwd,
            logName: identidad.log,
            env: { VOZ_PORT: String(config.VOZ_PORT) },
            onExit: (pid) => {
                _limpiarHijoSiCoincide("voz", pid);
                if (pidVozRecuperada === pid) pidVozRecuperada = null;
                borrarPidGuardadoDe(identidad.pidFile);
            },
        });
        if (r.error) return r;

        _asignarHijo("voz", r.hijo);
        const propiedad = await registrarPropiedad("voz", r.pid, identidad);
        if (propiedad.error) {
            _asignarHijo("voz", null);
            return { error: propiedad.error };
        }

        const listo = await esperaListo(url, {
            timeoutMs: 180000,
            acceptAnyStatus: true,
            hijo: r.hijo,
        });
        if (!listo) {
            await terminarHijoNoRegistrado(r.pid);
            _asignarHijo("voz", null);
            borrarPidGuardadoDe(identidad.pidFile);
            return { error: "La voz no respondió después de iniciar (timeout de 180 s)." };
        }
        return { ok: true, lanzado: true, pid: r.pid, listo: true };
    }

    async function detenerVoz() {
        const resultado = await detenerServicio("voz");
        if (!resultado.ok) return { error: "No se pudo detener la voz con seguridad.", code: resultado.code };
        return { ok: true, detenido: resultado.changed };
    }

    // ---------- API de compatibilidad ----------
    async function iniciarVexi(pythonBin) {
        return conBloqueoServicios(async () => {
            const core = await _iniciarCoreInterno();
            if (core.error || (core.cerebro && core.cerebro.error) || (core.vexIA && core.vexIA.error)) {
                return { error: "No se pudo iniciar el core.", detalle: core };
            }
            return iniciarVoz(pythonBin);
        });
    }

    async function detenerVexi() {
        return conBloqueoServicios(async () => {
            await detenerServicio("voz");
            await _detenerCoreInterno();
            return { ok: true };
        });
    }

    function pidActivo() {
        return pidVozActiva() || pidCerebroActivo();
    }

    function obtenerPaths() {
        return {
            RAIZ_DIR,
            LOGS_DIR,
            BRAIN_DIR,
            CEREBRO_SCRIPT,
            vexIA_DIR,
            vexIA_SCRIPT,
            CHAT_DIR,
            CHAT_SERVER_SCRIPT,
            PID_FILE_CEREBRO,
            PID_FILE_vexIA_STANDALONE,
            PID_FILE_CHAT,
            PID_FILE_VOZ,
        };
    }

    return {
        recuperarProcesos,
        pidActivo,
        pidCerebroActivo,
        pidvexIAStandaloneActivo,
        pidChatActivo,
        pidVozActiva,
        coreEstaVivo,

        iniciarCerebro,
        iniciarvexIAStandalone,
        asegurarChatServer,
        apagarCerebro,
        apagarvexIAStandalone,
        apagarChatServer,

        iniciarCore,
        detenerCore,

        iniciarVoz,
        detenerVoz,

        // Servicios: contrato estable para el panel
        obtenerEstadoServicios,
        ejecutarAccionServicio,

        // API de compatibilidad
        iniciarVexi,
        detenerVexi,

        obtenerPaths,
    };
}

module.exports = { crearProcessManager };
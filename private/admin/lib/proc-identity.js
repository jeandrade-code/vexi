/**
 * Identidad y parada segura de procesos para los gestores del panel.
 *
 * Un PID por sí solo no identifica un proceso: Windows puede reutilizarlo.
 * Antes de terminar cualquier proceso se comprueba que su ejecutable y su
 * script canónico coincidan con los del servicio esperado. Si no coinciden,
 * no se mata nada.
 */

const { execFile } = require("node:child_process");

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

function normalizarRutaProceso(valor) {
    const texto = String(valor || "").replace(/\\/g, "/").replace(/\/+/g, "/");
    return process.platform === "win32" ? texto.toLowerCase() : texto;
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
                // Continuar con el fallback de WMIC.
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
                    creationId: null,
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

async function coincideProceso(pid, { script, runtime } = {}) {
    if (!Number.isInteger(pid) || pid <= 0 || !script) return false;
    const proceso = await identidadProceso(pid);
    if (!proceso.existe) return false;
    const texto = proceso.commandLine || "";
    return textoContieneScript(texto, script)
        && (!runtime || runtimeCoincide(proceso.executablePath, runtime, texto));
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

async function esperarPidTerminado(pid, timeoutMs = 6000) {
    const limite = Date.now() + timeoutMs;
    while (Date.now() < limite) {
        if (!await pidEstaVivo(pid)) return true;
        await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return !await pidEstaVivo(pid);
}

/**
 * Termina únicamente el PID indicado tras validar script y runtime. No usa
 * taskkill /T: los descendientes ajenos al servicio no se tocan.
 */
async function detenerProcesoValidado(pid, identidad) {
    if (!Number.isInteger(pid) || pid <= 0 || !identidad) {
        return { ok: false, changed: false, code: "PROCESO_NO_VALIDADO" };
    }
    if (!await coincideProceso(pid, identidad)) {
        if (!await pidEstaVivo(pid)) return { ok: true, changed: false, code: "YA_DETENIDO" };
        return { ok: false, changed: false, code: "PROCESO_NO_VALIDADO", pid };
    }
    try {
        process.kill(pid, "SIGTERM");
    } catch {
        return { ok: false, changed: false, code: "PARADA_NO_ENVIADA", pid };
    }
    if (!await esperarPidTerminado(pid)) {
        return { ok: false, changed: false, code: "PARADA_NO_CONFIRMADA", pid };
    }
    return { ok: true, changed: true, pid };
}

module.exports = {
    identidadProceso,
    coincideProceso,
    pidEstaVivo,
    esperarPidTerminado,
    detenerProcesoValidado,
};

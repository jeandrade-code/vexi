/**
 * Endpoints de la ventana flotante del Chat con IA.
 *
 * Hace dos cosas:
 *   1) Propaga config al helper de control-pc (proveedores + intención +
 *      keywords) para que la ventana pueda auto-configurarlo.
 *   2) Lanza / cierra / consulta el proceso de la ventana nativa.
 *
 * Ruta base: /api/windows-chat/*
 */

const path = require("node:path");
const crearTraductor = require(require("node:path").join(__dirname, "..", "..", "..", "database", "i18n-db"));
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const {
  coincideProceso,
  pidEstaVivo,
  detenerProcesoValidado,
} = require(path.join(__dirname, "..", "lib", "proc-identity"));
const i18nServicio = require(path.join(__dirname, "..", "..", "..", "database", "i18n-servicio"));
const defaults = require(path.join(__dirname, "..", "..", "..", "config-defaults"));

function registrar(app, { db, rutas }) {
    const tr = crearTraductor(db);
  // Helpers de configuración: viven DENTRO de registrar() porque `db`
  // es el parámetro del registro, no una variable de módulo.
  function getHelperUrl() {
      const port = db.prepare("SELECT valor FROM configuracion WHERE clave = 'HELPER_PORT'").get()?.valor || defaults.ports.HELPER_PORT;
      return rutas.urlLocal(port);
  }
  function getVentanaPort() {
      return Number(db.prepare("SELECT valor FROM configuracion WHERE clave = 'WINDOWS_CHAT_PORT'").get()?.valor) || defaults.ports.WINDOWS_CHAT_PORT;
  }
  function getChatPort() {
      return Number(db.prepare("SELECT valor FROM configuracion WHERE clave = 'CHAT_PORT'").get()?.valor) || defaults.ports.CHAT_PORT;
  }
  function getAdminPort() {
      return Number(db.prepare("SELECT valor FROM configuracion WHERE clave = 'ADMIN_PORT'").get()?.valor) || defaults.ports.ADMIN_PORT;
  }
  function getOllamaUrl() {
      // OLLAMA_URL se guarda como URL base (host + puerto). El helper de
      // visión espera el endpoint de chat; se acepta una URL completa antigua
      // para no romper filas escritas antes de esta convención.
      const guardada = String(
          db.prepare("SELECT valor FROM configuracion WHERE clave = 'OLLAMA_URL'").get()?.valor
          || defaults.urls.OLLAMA_BASE_URL
      ).trim().replace(/\/+$/, "");
      if (/\/api\/(chat|generate)$/.test(guardada)) {
          return guardada.replace(/\/api\/generate$/, "/api/chat");
      }
      return `${guardada}/api/chat`;
  }
  // ------------------------------------------------------------------
  // Propagación de config al helper
  // ------------------------------------------------------------------
  app.post("/api/windows-chat/propagar-config-helper", async (req, res) => {
    try {
      const proveedoresIa = db.prepare(`
        SELECT id, nombre, tipo, formato, modelo, url, api_key, orden
        FROM proveedores_ia WHERE activo = 1 ORDER BY orden ASC
      `).all();

      const rolesStmt = db.prepare(
        "SELECT rol FROM proveedores_roles WHERE proveedor_id = ?"
      );
      for (const p of proveedoresIa) {
        p.roles = rolesStmt.all(p.id).map((r) => r.rol);
      }

      const pluginConfig = {};
      const filas = db.prepare(
        "SELECT clave, valor FROM plugins_config WHERE plugin_id = 'control-pc'"
      ).all();
      for (const f of filas) pluginConfig[f.clave] = f.valor;

      const opcionesVision = [];
      const modeloLocal = String(pluginConfig.modelo_vision || "").trim() || "qwen2.5vl:3b";
      opcionesVision.push({
        id: "local",
        label: `Ollama local · ${modeloLocal}`,
        tipo: "ollama",
        modelo: modeloLocal,
        url: getOllamaUrl(),
        api_key: null,
      });

      const FORMATOS = new Set(["ollama", "openai", "gemini"]);
      for (const p of proveedoresIa) {
        const fmt = String(p.formato || "").toLowerCase();
        if (!FORMATOS.has(fmt)) continue;
        // Sin claves: el helper sólo recibe la del proveedor elegido. Las
        // opciones son para mostrar/etiquetar; el fallback usa la clave
        // actual y omite los proveedores remotos que no la tengan.
        opcionesVision.push({
          id: `prov:${p.id}`,
          label: `${p.nombre} · ${p.modelo}`,
          tipo: fmt,
          modelo: p.modelo,
          url: p.url,
        });
      }

      const intencion = proveedoresIa.find((p) => p.roles.includes("intencion"));
      const proveedorIntencion = intencion
        ? {
            id: intencion.id,
            nombre: intencion.nombre,
            tipo: intencion.tipo,
            formato: intencion.formato,
            modelo: intencion.modelo,
            url: intencion.url,
            // El clasificador de intención corre en el helper y necesita su
            // credencial; es el único proveedor extra además del elegido.
            api_key: intencion.api_key,
          }
        : null;

      const nombreProv = String(pluginConfig.proveedor_vision || "local").trim();
      const esLocal = ["", "local", "ollama"].includes(nombreProv.toLowerCase());

      let provActual;
      let proveedorActualId = "local";
      if (esLocal) {
        provActual = {
          tipo: "ollama",
          modelo: String(pluginConfig.modelo_vision || "").trim() || "qwen2.5vl:3b",
          url: getOllamaUrl(),
          api_key: null,
        };
      } else {
        const match = proveedoresIa.find(
          (p) => p.nombre.toLowerCase() === nombreProv.toLowerCase()
        );
        if (match) {
          provActual = {
            tipo: match.formato.toLowerCase(),
            modelo: match.modelo,
            url: match.url,
            api_key: match.api_key,
          };
          proveedorActualId = `prov:${match.id}`;
        } else {
          provActual = {
            tipo: "ollama",
            modelo: "qwen2.5vl:3b",
            url: getOllamaUrl(),
            api_key: null,
          };
        }
      }

      const configHelper = {
        modelo: provActual.modelo,
        proveedor_tipo: provActual.tipo,
        proveedor_url: provActual.url,
        proveedor_api_key: provActual.api_key,
        pantalla_modo: pluginConfig.pantalla_modo || "principal",
        proveedores_disponibles: opcionesVision,
        proveedor_actual_id: proveedorActualId,
        proveedor_intencion: proveedorIntencion,
        intencion_palabras_nueva: pluginConfig.intencion_palabras_nueva || "",
        intencion_palabras_ultima: pluginConfig.intencion_palabras_ultima || "",
        intencion_palabras_no: pluginConfig.intencion_palabras_no || "",
      };

      const r = await fetch(`${getHelperUrl()}/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(configHelper),
        signal: AbortSignal.timeout(10000),
      });

      if (!r.ok) {
        console.error("[windows-chat] el helper respondió HTTP", r.status);
        return res.status(502).json({
          error: i18nServicio.t("backend.err.helper_http", { status: r.status }),
        });
      }

      res.json({
        ok: true,
        proveedor_intencion: proveedorIntencion?.nombre || null,
        proveedores: opcionesVision.length,
      });
    } catch (e) {
      console.error("[windows-chat] propagar config:", e.message);
      res.status(500).json({ error: i18nServicio.t("backend.err.propagar_simple") });
    }
  });

  // ------------------------------------------------------------------
  // Proceso de la ventana nativa
  // ------------------------------------------------------------------
  const VENTANA_DIR = path.join(rutas.ROOT, "apps", "windows-chat");
  const VENTANA_SCRIPT = path.join(VENTANA_DIR, "window.py");
  const PID_FILE = path.join(rutas.LOGS_DIR, "windows-chat.pid");
  const LOG_FILE = path.join(rutas.LOGS_DIR, "windows-chat.log");

  if (!fs.existsSync(rutas.LOGS_DIR)) {
    try { fs.mkdirSync(rutas.LOGS_DIR, { recursive: true }); } catch {}
  }

  let procVentana = null;
  let pidVentanaRecuperado = null;
  // Abrir y cerrar comparten el ciclo de vida del proceso: sin esta cola,
  // dos POST simultáneos podían lanzar dos ventanas o cerrar mientras la
  // otra petición todavía estaba recuperando el PID.
  let colaVentana = Promise.resolve();
  function conLockVentana(fn) {
    const anterior = colaVentana;
    let liberar;
    colaVentana = new Promise((resolver) => { liberar = resolver; });
    return anterior.then(fn).finally(liberar);
  }

  function leerPidGuardado() {
    try {
      if (!fs.existsSync(PID_FILE)) return null;
      const pid = parseInt(fs.readFileSync(PID_FILE, "utf8").trim(), 10);
      return Number.isFinite(pid) ? pid : null;
    } catch { return null; }
  }

  function guardarPid(pid) {
    // Escritura atómica: un crash a mitad de writeFileSync no puede dejar
    // un PID truncado que luego se interprete como otra cifra.
    try {
      const temporal = `${PID_FILE}.${process.pid}.tmp`;
      fs.writeFileSync(temporal, String(pid));
      fs.renameSync(temporal, PID_FILE);
    } catch { /* el PID se vuelve a recuperar por proceso */ }
  }

  function borrarPidGuardado() {
    try { if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE); } catch {}
  }

  // Recuperar PID previo al arrancar el admin sólo si el proceso sigue
  // siendo la ventana nativa (script y runtime), no un PID reutilizado.
  const recuperacionPid = (async () => {
    const pidPrevio = leerPidGuardado();
    if (pidPrevio && await coincideProceso(pidPrevio, { script: VENTANA_SCRIPT, runtime: "python" })) {
      pidVentanaRecuperado = pidPrevio;
      console.log(`[windows-chat] ventana ya en marcha (PID ${pidPrevio}).`);
    } else if (pidPrevio) {
      borrarPidGuardado();
    }
  })();

  function pidActivo() {
    if (procVentana && !procVentana.killed) return procVentana.pid;
    return pidVentanaRecuperado;
  }

  async function ventanaViva() {
    const pid = pidActivo();
    if (!pid) return false;
    return pidEstaVivo(pid);
  }

  app.get("/api/windows-chat/estado", async (req, res) => {
    await recuperacionPid;
    const pid = pidActivo();
    const viva = pid ? await pidEstaVivo(pid) : false;
    res.json({ viva, pid: viva ? pid : null });
  });

  app.post("/api/windows-chat/abrir", async (req, res) => {
    await recuperacionPid;
    return conLockVentana(() => abrirVentana(req, res));
  });

  async function abrirVentana(req, res) {
    const chatId = req.body?.chatId ?? null;

    // Si ya está viva, la traemos al frente con un POST /enfocar a la ventana.
    if (await ventanaViva()) {
      try {
        await fetch(rutas.urlLocal(getVentanaPort(), "enfocar"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
          signal: AbortSignal.timeout(5000),
        });
      } catch { /* enfocar es best-effort */ }
      return res.json({ ok: true, yaViva: true, pid: pidActivo() });
    }

    if (!fs.existsSync(VENTANA_SCRIPT)) {
      return res.status(500).json({ error: i18nServicio.t("backend.err.ventana_no_existe", { ruta: VENTANA_SCRIPT }) });
    }

    let logFd;
    try {
      logFd = fs.openSync(LOG_FILE, "a");
      const args = [VENTANA_SCRIPT];
      if (chatId) args.push("--chat-id", String(chatId));

      // Lanzamos el proceso Python. `detached: true` + `unref()` hace
      // que la ventana sobreviva al cierre de Vexi.exe.
      const hijo = spawn(rutas.pythonBin(), args, {
          cwd: VENTANA_DIR,
          detached: true,
          stdio: ["ignore", logFd, logFd],
          windowsHide: true,
          env: {
              ...process.env,
              PYTHONIOENCODING: "utf-8",
              VEXI_CHAT_URL: rutas.urlLocal(getChatPort()),
              VEXI_ADMIN_URL: rutas.urlLocal(getAdminPort()),
              CONTROL_PC_URL: getHelperUrl(),
              WINDOWS_CHAT_PORT: String(getVentanaPort()),
          },
      });

      hijo.on("error", (err) => {
        try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ERROR: ${err.message}\n`); } catch {}
      });

      hijo.on("exit", () => {
        const eraPropia = (procVentana && procVentana.pid === hijo.pid)
          || pidVentanaRecuperado === hijo.pid;
        if (procVentana && procVentana.pid === hijo.pid) procVentana = null;
        if (pidVentanaRecuperado === hijo.pid) pidVentanaRecuperado = null;
        if (eraPropia) borrarPidGuardado();
        try { fs.closeSync(logFd); } catch {}
      });

      // Confirmar que el sistema creó el proceso antes de responder.
      await new Promise((resolve, reject) => {
        hijo.once("spawn", resolve);
        hijo.once("error", reject);
      });
      hijo.unref();
      procVentana = hijo;
      pidVentanaRecuperado = null;
      guardarPid(hijo.pid);

      return res.json({ ok: true, yaViva: false, pid: hijo.pid });
    } catch (e) {
      if (logFd !== undefined) { try { fs.closeSync(logFd); } catch {} }
      console.error("[windows-chat] lanzar:", e.message);
      return res.status(500).json({ error: i18nServicio.t("backend.err.ventana_lanzar_simple") });
    }
  }

  app.post("/api/windows-chat/cerrar", async (req, res) => {
    await recuperacionPid;
    return conLockVentana(() => cerrarVentana(req, res));
  });

  async function cerrarVentana(req, res) {
    const pid = pidActivo();
    if (!pid) return res.json({ ok: true, cerrada: false });

    const resultado = await detenerProcesoValidado(pid, {
      script: VENTANA_SCRIPT,
      runtime: "python",
    });
    if (!resultado.ok) {
      if (resultado.code === "PROCESO_NO_VALIDADO") {
        // El PID guardado ya no es la ventana: se descarta la referencia
        // sin tocar el proceso ajeno.
        procVentana = null;
        pidVentanaRecuperado = null;
        borrarPidGuardado();
        return res.status(409).json({
          ok: false,
          code: "servicio_no_gestionado",
          error: tr("err.pid_ventana_chat"),
        });
      }
      return res.status(500).json({
        ok: false,
        code: resultado.code,
        error: tr("err.cierre_ventana"),
      });
    }

    procVentana = null;
    pidVentanaRecuperado = null;
    borrarPidGuardado();
    res.json({ ok: true, cerrada: resultado.changed });
  }
}

module.exports = registrar;
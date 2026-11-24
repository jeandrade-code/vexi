const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { urlLocal } = require("../../../../rutas");
const defaults = require("../../../../config-defaults");

function createChatProcessManager({ rutas, getConfig }) {
  let procesoChat = null;

  async function levantarChat() {
    if (!getConfig("CHAT_AUTOSTART", true)) return;

    const scriptChat = path.join(rutas.CHAT_DIR, "server.js");
    if (!fs.existsSync(scriptChat)) {
      console.log(`[chat] No se encontró ${scriptChat}: no se levanta el chat.`);
      return;
    }

    const puertoChat = getConfig("CHAT_PORT", defaults.ports.CHAT_PORT);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const r = await fetch(urlLocal(puertoChat, "/"), { signal: controller.signal });
      clearTimeout(timer);

      if (r.ok) {
        console.log(`[chat] Ya estaba corriendo en :${puertoChat}, no se lanza otro.`);
        return;
      }
    } catch {
      // No responde: hay que levantarlo.
    }

    const logPath = path.join(rutas.LOGS_DIR, "chat.log");
    let logFd = "ignore";

    try {
      logFd = fs.openSync(logPath, "a");
      fs.writeSync(logFd, `\n[${new Date().toISOString()}] --- Lanzado por vexIA ---\n`);
    } catch {
      // Sin log, pero se lanza igual.
    }

    procesoChat = spawn(process.execPath, [scriptChat], {
        cwd: path.dirname(scriptChat),
        stdio: ["ignore", logFd, logFd],
        windowsHide: true,
        env: { ...process.env, CHAT_PORT: String(getConfig("CHAT_PORT", 4500)) },
    });

    procesoChat.on("error", (err) => {
      console.log(`[chat] No se pudo lanzar: ${err.message}`);
    });

    procesoChat.on("exit", (code) => {
      console.log(`[chat] Terminó (código ${code}). Revisá ${logPath}`);
      procesoChat = null;
    });

    console.log(`[chat] Lanzado (PID ${procesoChat.pid}) — log en ${logPath}`);
  }

  function cerrarChat() {
    if (procesoChat) {
      try {
        procesoChat.kill();
      } catch {
        // Ya no estaba.
      }
      procesoChat = null;
    }
  }

  return {
    levantarChat,
    cerrarChat,
    getProcesoChat: () => procesoChat,
  };
}

module.exports = { createChatProcessManager };
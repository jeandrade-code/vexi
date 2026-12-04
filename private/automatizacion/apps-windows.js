"use strict";

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const STARTAPPS_TTL_MS = 60_000;
let cacheStartApps = { ts: 0, items: [] };

function normalizarTexto(valor) {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokens(valor) {
  return normalizarTexto(valor).split(/\s+/).filter(Boolean);
}

function ejecutarPS(script, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) {
          error.stderr = String(stderr || "");
          reject(error);
          return;
        }
        resolve(String(stdout || ""));
      }
    );
  });
}

async function listarStartApps() {
  const ahora = Date.now();
  if (cacheStartApps.items.length && ahora - cacheStartApps.ts < STARTAPPS_TTL_MS) {
    return cacheStartApps.items;
  }
  const script = "Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress";
  const out = await ejecutarPS(script, 15000);
  let data = [];
  try {
    const parsed = JSON.parse(out || "[]");
    data = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    data = [];
  }
  const items = data
    .map((item) => ({
      name: String(item?.Name || "").trim(),
      appId: String(item?.AppID || "").trim(),
    }))
    .filter((item) => item.name && item.appId);
  cacheStartApps = { ts: ahora, items };
  return items;
}

function puntuarCoincidencia(nombreBuscado, candidato) {
  const buscadoNorm = normalizarTexto(nombreBuscado);
  const candNorm = normalizarTexto(candidato.name);
  if (!buscadoNorm || !candNorm) return 0;
  if (candNorm === buscadoNorm) return 100;
  if (candNorm.startsWith(buscadoNorm)) return 90;
  if (buscadoNorm.startsWith(candNorm) && candNorm.length >= 3) return 80;
  if (candNorm.includes(buscadoNorm)) return 70;
  if (buscadoNorm.includes(candNorm) && candNorm.length >= 4) return 65;

  const bTokens = tokens(nombreBuscado);
  const cTokens = tokens(candidato.name);
  if (!bTokens.length || !cTokens.length) return 0;
  const comunes = bTokens.filter((t) => cTokens.includes(t));
  if (comunes.length === bTokens.length) return 60;
  if (comunes.length > 0) return 30 + comunes.length * 10;
  return 0;
}

async function buscarEnStartApps(nombre) {
  const apps = await listarStartApps();
  let mejor = null;
  let mejorPuntaje = 0;
  for (const app of apps) {
    const puntaje = puntuarCoincidencia(nombre, app);
    if (puntaje > mejorPuntaje) {
      mejor = app;
      mejorPuntaje = puntaje;
    }
  }
  if (!mejor || mejorPuntaje < 60) return null;
  return { ...mejor, puntaje: mejorPuntaje, fuente: "startapps" };
}

async function buscarEnWhere(nombre) {
  const candidato = String(nombre || "").trim();
  if (!/^[a-zA-Z0-9._ -]+$/.test(candidato)) return null;
  return new Promise((resolve) => {
    execFile(
      "where.exe",
      [candidato],
      { timeout: 5000, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(null);
        const linea = String(stdout || "")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean);
        if (!linea) return resolve(null);
        resolve({ path: linea, fuente: "where" });
      }
    );
  });
}

function comandoSeguroBase(valor) {
  return !/[&|<>^`\r\n]/.test(String(valor || ""));
}

function comandoAbrirStartApps(appId) {
  // explorer.exe shell:AppsFolder\<AppID> abre apps UWP y accesos del menú inicio.
  const limpio = String(appId || "").trim();
  if (!limpio || !comandoSeguroBase(limpio) || /"/.test(limpio)) return null;
  return `explorer.exe shell:AppsFolder\\${limpio}`;
}

function comandoAbrirRuta(ruta) {
  const limpia = String(ruta || "").trim();
  if (!limpia || !comandoSeguroBase(limpia) || /"/.test(limpia)) return null;
  return `start "" "${limpia}"`;
}

function esNombreSeguro(nombre) {
  return /^[a-zA-Z0-9 ._\-()+#]+$/.test(String(nombre || "").trim());
}

function comandoAbrirNombre(nombre) {
  const limpio = String(nombre || "").trim();
  if (!esNombreSeguro(limpio)) return null;
  return `start "" "${limpio}"`;
}

function inferirProcesoDesdeNombre(nombre) {
  const limpio = normalizarTexto(nombre).replace(/\s+/g, "");
  if (!limpio) return null;
  if (limpio.includes("excel")) return "excel.exe";
  if (limpio.includes("word") || limpio.includes("winword")) return "winword.exe";
  if (limpio.includes("powerpoint")) return "powerpnt.exe";
  if (limpio.includes("outlook")) return "outlook.exe";
  if (limpio.includes("notepad") || limpio.includes("blocdenotas")) return "notepad.exe";
  if (limpio.includes("chrome")) return "chrome.exe";
  if (limpio.includes("brave")) return "brave.exe";
  if (limpio.includes("edge")) return "msedge.exe";
  if (limpio.includes("teams")) return "ms-teams.exe";
  if (limpio.includes("vscode") || limpio === "code") return "Code.exe";
  return null;
}

async function resolverAppWindows(nombre, { preferir = "abrir" } = {}) {
  const consulta = String(nombre || "").trim();
  if (!consulta) return { ok: false, error: "Falta el nombre de la aplicación." };

  try {
    const startApp = await buscarEnStartApps(consulta);
    if (startApp) {
      const proceso = inferirProcesoDesdeNombre(startApp.name) || inferirProcesoDesdeNombre(consulta);
      const comandoAbrir = comandoAbrirStartApps(startApp.appId);
      if (comandoAbrir) {
        return {
          ok: true,
          nombre: startApp.name,
          consulta,
          fuente: startApp.fuente,
          comandoAbrir,
          comandoCerrar: proceso ? `taskkill /IM ${proceso} /F` : null,
          proceso,
          appId: startApp.appId,
          confianza: startApp.puntaje,
        };
      }
    }
  } catch {
    // seguir con fallback
  }

  const where = await buscarEnWhere(consulta);
  if (where?.path) {
    const base = path.basename(where.path);
    const proceso = /\.exe$/i.test(base) ? base : null;
    const comandoAbrir = comandoAbrirRuta(where.path);
    if (comandoAbrir) {
      return {
        ok: true,
        nombre: consulta,
        consulta,
        fuente: where.fuente,
        comandoAbrir,
        comandoCerrar: proceso ? `taskkill /IM ${proceso} /F` : null,
        proceso,
        ruta: where.path,
        confianza: 55,
      };
    }
  }

  // Último fallback: solo para abrir. No adivinamos cierre.
  if (preferir === "abrir") {
    const comandoAbrir = comandoAbrirNombre(consulta);
    if (comandoAbrir) {
      return {
        ok: true,
        nombre: consulta,
        consulta,
        fuente: "start",
        comandoAbrir,
        comandoCerrar: null,
        proceso: null,
        confianza: 30,
        aproximado: true,
      };
    }
  }

  return { ok: false, error: `No pude resolver la aplicación "${consulta}".` };
}

module.exports = {
  resolverAppWindows,
  _interno: { normalizarTexto, puntuarCoincidencia },
};

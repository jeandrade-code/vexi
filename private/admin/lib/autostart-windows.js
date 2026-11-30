// ============================================================
// INICIO AUTOMÁTICO DE WINDOWS
// ------------------------------------------------------------
// Una sola entrada por usuario en HKCU\...\Run. El modo "fondo"
// añade --background para que Vexi.exe arranque con el tray y sin
// abrir la ventana del panel. El modo "panel" lanza el mismo exe
// sin flag. "no" elimina la entrada.
//
// Se usa reg.exe con argumentos por separado (nunca una cadena de
// shell): el comando guardado no puede interpretarse como órdenes
// adicionales ni sufrir inyección.
// ============================================================
"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");

const CLAVE = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const NOMBRE = "Vexi";
const FLAG_FONDO = "--background";
const MODOS = ["no", "panel", "fondo"];
const RUTA_EXE = path.resolve(__dirname, "..", "..", "..", "vexi.exe");

// Los tests nunca deben tocar el HKCU\Run real del usuario. Con esta
// variable el módulo mantiene el "registro" en memoria dentro del proceso.
const SIMULAR = process.env.VEXI_TEST_AUTOSTART === "1";
let simuladoComando = "";

function esWindows() {
  return process.platform === "win32" || SIMULAR;
}

function rutaReg() {
  const raiz = process.env.SystemRoot || "C:\\Windows";
  return path.join(raiz, "System32", "reg.exe");
}

function ejecutar(args) {
  if (!esWindows()) {
    return { ok: false, soportado: false, salida: "Inicio automático disponible sólo en Windows." };
  }
  if (SIMULAR) {
    if (args[0] === "query") {
      return {
        ok: true,
        soportado: true,
        salida: simuladoComando ? `Vexi REG_SZ ${simuladoComando}` : "",
      };
    }
    if (args[0] === "delete") {
      simuladoComando = "";
      return { ok: true, soportado: true, salida: "" };
    }
    if (args[0] === "add") {
      const indice = args.indexOf("/d");
      simuladoComando = indice >= 0 ? args[indice + 1] : "";
      return { ok: true, soportado: true, salida: "" };
    }
  }
  try {
    const resultado = spawnSync(rutaReg(), args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    });
    if (resultado.error) {
      return { ok: false, soportado: true, salida: resultado.error.message };
    }
    return {
      ok: resultado.status === 0,
      soportado: true,
      salida: `${resultado.stdout || ""}${resultado.stderr || ""}`.trim(),
    };
  } catch (error) {
    return { ok: false, soportado: true, salida: error.message };
  }
}

/** Comando exacto que se guarda en el registro para cada modo. */
function comandoPara(modo) {
  if (!MODOS.includes(modo)) throw new Error(`Modo de inicio no válido: ${modo}`);
  if (modo === "no") return "";
  const exe = `"${RUTA_EXE}"`;
  return modo === "fondo" ? `${exe} ${FLAG_FONDO}` : exe;
}

/** Modo actual según el registro, no según la BD (lee la realidad del equipo). */
function estado() {
  const consulta = ejecutar(["query", CLAVE, "/v", NOMBRE]);
  if (!consulta.soportado) return { soportado: false, modo: "no", comando: "" };
  const encontrado = consulta.salida.match(/^\s*Vexi\s+REG_SZ\s+(.+?)\s*$/im);
  const comando = encontrado ? encontrado[1].trim() : "";
  let modo = "no";
  if (comando) modo = new RegExp(`${FLAG_FONDO}|--fondo`, "i").test(comando) ? "fondo" : "panel";
  return { soportado: true, modo, comando };
}

/** Aplica el modo. Nunca toca otras entradas del registro. */
function aplicar(modo) {
  if (!MODOS.includes(modo)) throw new Error(`Modo de inicio no válido: ${modo}`);
  if (!esWindows()) {
    return { ok: false, soportado: false, motivo: "Inicio automático disponible sólo en Windows." };
  }

  if (modo === "no") {
    const borrado = ejecutar(["delete", CLAVE, "/v", NOMBRE, "/f"]);
    // reg.exe devuelve 1 si la entrada ya no existe: es el estado deseado.
    const yaAusente = /no se encontr|no puede encontrar|not find|unable to find/i.test(borrado.salida);
    if (!borrado.ok && !yaAusente) {
      return { ok: false, soportado: true, motivo: borrado.salida || "No se pudo quitar el inicio automático." };
    }
    return { ok: true, soportado: true, modo, comando: "" };
  }

  const comando = comandoPara(modo);
  const escrito = ejecutar(["add", CLAVE, "/v", NOMBRE, "/t", "REG_SZ", "/d", comando, "/f"]);
  if (!escrito.ok) {
    return { ok: false, soportado: true, motivo: escrito.salida || "No se pudo guardar el inicio automático." };
  }
  return { ok: true, soportado: true, modo, comando };
}

module.exports = {
  MODOS, FLAG_FONDO, CLAVE, NOMBRE, RUTA_EXE, SIMULAR,
  esWindows, comandoPara, estado, aplicar,
};

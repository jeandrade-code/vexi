"use strict";
/**
 * VALORES POR DEFECTO CENTRALIZADOS (B5) — <raíz>\config-defaults.js
 *
 * Una sola fuente de puertos y URLs locales. Ningún módulo debería escribir
 * "http://127.0.0.1:11434" ni un puerto suelto: todos los defaults salen de
 * aquí y respetan VEXI_HOST / VEXI_*_PORT / VEXI_*_URL.
 *
 * Espejo Python: rutas.py (PUERTOS / URLS).
 */
const rutas = require("./rutas");

function puerto(claveEntorno, porDefecto) {
  const valor = process.env[claveEntorno];
  if (valor === undefined || valor === null || valor === "") return porDefecto;
  const numero = Number(valor);
  return Number.isInteger(numero) && numero > 0 ? numero : porDefecto;
}

function url(claveEntorno, puertoValor, ruta) {
  return process.env[claveEntorno] || rutas.urlLocal(puertoValor, ruta);
}

const ports = {
  VEXI_AI_PORT:      puerto("VEXI_AI_PORT", 3000),
  CEREBRO_PORT:      puerto("CEREBRO_PORT", 4000),
  ADMIN_PORT:        puerto("ADMIN_PORT", 4002),
  CHAT_PORT:         puerto("CHAT_PORT", 4500),
  VOZ_PORT:          puerto("VOZ_PORT", 4010),
  HELPER_PORT:       puerto("HELPER_PORT", 4011),
  WINDOWS_CHAT_PORT: puerto("WINDOWS_CHAT_PORT", 4020),
  AGENTES_PORT:      puerto("AGENTES_PORT", 4030),
  OLLAMA_PORT:       puerto("VEXI_OLLAMA_PORT", puerto("OLLAMA_PORT", 11434)),
};

const updates = {
  // Repositorio oficial de releases. El buscador de actualizaciones lo usa
  // cuando la BD o el entorno no definen uno válido.
  REPOSITORIO: "jeandrade-code/vexi",
};

const models = {
  // Modelo chico que descarga el instalador. En runtime el panel y los
  // consumidores usan OLLAMA_MODELO de la BD (editable en Configuración);
  // esto es sólo el valor de fábrica y el fallback cuando todavía no hay BD.
  OLLAMA_MODELO: process.env.VEXI_OLLAMA_MODELO || "qwen2.5:0.5b-instruct",
};

const urls = {
  VEXI_AI_URL:      url("VEXI_AI_URL", ports.VEXI_AI_PORT),
  CEREBRO_URL:      url("CEREBRO_URL", ports.CEREBRO_PORT, "orden"),
  ADMIN_URL:        url("VEXI_ADMIN_URL", ports.ADMIN_PORT),
  CHAT_URL:         url("VEXI_CHAT_URL", ports.CHAT_PORT),
  VOZ_URL:          url("VEXI_VOZ_URL", ports.VOZ_PORT),
  HELPER_URL:       url("VEXI_HELPER_URL", ports.HELPER_PORT),
  WINDOWS_CHAT_URL: url("VEXI_WINDOWS_CHAT_URL", ports.WINDOWS_CHAT_PORT),
  AGENTES_URL:      url("VEXI_AGENTES_URL", ports.AGENTES_PORT),
  OLLAMA_BASE_URL:     url("VEXI_OLLAMA_BASE_URL", ports.OLLAMA_PORT),
  OLLAMA_CHAT_URL:     url("VEXI_OLLAMA_URL", ports.OLLAMA_PORT, "api/chat"),
  OLLAMA_GENERATE_URL: url("VEXI_OLLAMA_GENERATE_URL", ports.OLLAMA_PORT, "api/generate"),
};

module.exports = { ports, urls, models, updates };

const defaults = require("../../../../config-defaults");

function createConfig(db) {
  function getConfig(clave, porDefecto) {
    const fila = db.prepare("SELECT valor, tipo FROM configuracion WHERE clave = ?").get(clave);
    if (!fila) return porDefecto;
    if (fila.tipo === "int") return parseInt(fila.valor, 10);
    if (fila.tipo === "float") return parseFloat(fila.valor);
    if (fila.tipo === "bool") return ["1", "true"].includes(String(fila.valor).toLowerCase());
    return fila.valor;
  }

  // Fallback transitorio: si todavía no se migró la DB, la clave
  const PORT = Number(process.env.VEXI_AI_PORT) || getConfig("VEXI_AI_PORT", defaults.ports.VEXI_AI_PORT);

  return {
    getConfig,
    PORT,
    TIMEOUT_CLOUD: getConfig("TIMEOUT_CLOUD", 10000),
    TIMEOUT_OLLAMA: getConfig("TIMEOUT_OLLAMA", 20000),
  };
}

module.exports = { createConfig };
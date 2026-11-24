const vm = require("node:vm");

async function ejecutarProveedorCustom(proveedor, pregunta, promptSistema, historial, timeoutMs) {
  if (!proveedor.codigo || !proveedor.codigo.trim()) {
    throw new Error(`El proveedor "${proveedor.nombre}" es personalizado pero todavía no tiene código guardado`);
  }

  const controller = new AbortController();
  const contexto = {
    proveedor: {
      nombre: proveedor.nombre,
      modelo: proveedor.modelo,
      url: proveedor.url,
      apiKey: proveedor.api_key,
    },
    pregunta,
    promptSistema,
    historial,
    fetch: (url, opts = {}) => fetch(url, { ...opts, signal: controller.signal }),
    console,
    AbortController,
    URLSearchParams,
    __resultado: undefined,
    __error: undefined,
  };

  const sandbox = vm.createContext(contexto);
  const envoltorio = `
    (async () => {
      try {
        ${proveedor.codigo}
        if (typeof llamar !== "function") {
          throw new Error('El código debe definir: async function llamar(ctx) { ... return "texto"; }');
        }
        __resultado = await llamar({ proveedor, pregunta, promptSistema, historial, fetch });
      } catch (e) {
        __error = (e && e.message) ? e.message : String(e);
      }
    })()
  `;

  const ejecucion = (async () => {
    const script = new vm.Script(envoltorio, { filename: `proveedor-${proveedor.nombre}.js` });
    await script.runInContext(sandbox);
    if (contexto.__error) throw new Error(contexto.__error);
    return typeof contexto.__resultado === "string"
      ? contexto.__resultado.trim()
      : contexto.__resultado;
  })();

  const conLimiteDeTiempo = new Promise((_, reject) => {
    setTimeout(() => {
      controller.abort();
      reject(new Error(`El proveedor personalizado "${proveedor.nombre}" no respondió dentro de ${timeoutMs / 1000}s`));
    }, timeoutMs).unref?.();
  });

  return Promise.race([ejecucion, conLimiteDeTiempo]);
}

module.exports = { ejecutarProveedorCustom };

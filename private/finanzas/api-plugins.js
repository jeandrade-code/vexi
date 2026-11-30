// ============================================================
// Mis Finanzas — fachada estrecha para plugins
// ------------------------------------------------------------
// Los plugins corren en el mismo proceso, pero NUNCA reciben la
// conexión a SQLite ni los servicios crudos. Sólo ven estos métodos,
// ya filtrados por el permiso que declararon en su manifiesto:
//   - finanzas:lectura  → consultas sobre el ledger
//   - finanzas:escritura → escrituras confirmadas de un solo uso
// Los permisos se comprueban en CADA llamada: un plugin no puede
// "ganar" acceso guardando una referencia a la fachada de otro.
// ============================================================
"use strict";

const path = require("node:path");
const { crearServicios } = require("./servicios");
const accionesVoz = require("./acciones-voz");
const seguridad = require(path.join(__dirname, "..", "seguridad", "comandos-riesgo"));

const PERMISO_LECTURA = "finanzas:lectura";
const PERMISO_ESCRITURA = "finanzas:escritura";

/** Las cuatro escrituras reutilizan el handler de voz, sin duplicar reglas. */
const ESCRITURAS = Object.freeze({
  registrarGasto: "fin_registrar_gasto",
  registrarIngreso: "fin_registrar_ingreso",
  crearMeta: "fin_crear_meta",
  pagarOcurrencia: "fin_pagar_ocurrencia",
});

function loc(pares, lang) {
  return pares[lang === "en" ? "en" : "es"] || pares.es;
}

function fallar(code, mensaje) {
  const error = new Error(mensaje);
  error.code = code;
  throw error;
}

function denegado(metodo, permiso) {
  return fallar(
    "PERMISO_DENEGADO",
    `El plugin no declaró ${permiso} y no puede usar finanzas.${metodo}().`,
  );
}

function objeto(valor) {
  return valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {};
}

/** Firma estable de la operación: el token sólo habilita ESOS parámetros. */
function firma(parametros) {
  const limpios = {};
  for (const clave of Object.keys(parametros).sort()) {
    if (/^(confirmar|confirmacionToken|agente|origen|ahora)$/.test(clave)) continue;
    const valor = parametros[clave];
    if (valor === undefined || valor === null || valor === "") continue;
    limpios[clave] = valor;
  }
  return JSON.stringify(limpios);
}

/**
 * @param {object} db conexión real de Vexi (nunca se expone al plugin)
 * @param {string[]} permisos permisos YA validados del plugin
 * @param {object} opciones { idPlugin, lang }
 */
function crearApiFinanzasParaPlugin(db, permisos, opciones = {}) {
  if (!db) throw new Error("Se necesita la conexión a la BD de Vexi");
  const declarados = (Array.isArray(permisos) ? permisos : [])
    .map((p) => String(p || "").trim().toLowerCase());
  const puedeLeer = declarados.includes(PERMISO_LECTURA);
  const puedeEscribir = declarados.includes(PERMISO_ESCRITURA);
  const idPlugin = String(opciones.idPlugin || "").replace(/[^a-zA-Z0-9_-]/g, "");
  const lang = opciones.lang || "es";
  const servicios = crearServicios(db);
  // El ledger admite sólo panel/voz/ia/sistema/import en `origen`. Una
  // escritura pedida por un plugin es una acción del modelo, no del panel:
  // se registra como `ia`. La identidad del plugin queda ligada al token.
  const origen = "ia";

  function leer(nombre, fn) {
    return (...args) => {
      if (!puedeLeer) denegado(nombre, PERMISO_LECTURA);
      return fn(...args);
    };
  }

  function escribir(nombre, accion) {
    return async (parametros = {}) => {
      if (!puedeEscribir) denegado(nombre, PERMISO_ESCRITURA);

      const recibidos = objeto(parametros);
      const token = recibidos.confirmacionToken;
      const limpios = { ...recibidos };
      for (const clave of ["confirmar", "confirmacionToken", "agente", "origen", "ahora"]) {
        delete limpios[clave];
      }
      // Un token emitido para otra acción (o con otros importes) no sirve.
      const destino = `plugin:finanzas:${idPlugin}:${accion}`;
      const comando = firma(limpios);
      const base = {
        accion,
        parametros: limpios,
        origen,
        lang,
        ahora: Number(recibidos.ahora) || Date.now(),
      };

      if (token) {
        // ValidarConfirmacion gasta el token: sólo se puede ejecutar una vez.
        // El reloj de la confirmación es el real, no el `ahora` opcional del
        // plugin (que podría alargar artificialmente la vigencia).
        if (!seguridad.validarConfirmacion(token, { accion: destino, comando })) {
          return fallar(
            "CONFIRMACION_INVALIDA",
            loc({
              es: "La confirmación es inválida, expiró o ya fue usada. Volvé a preparar la operación.",
              en: "The confirmation is invalid, expired or already used. Prepare the operation again.",
            }, lang),
          );
        }
        return accionesVoz.manejar(db, { ...base, confirmado: true });
      }

      const resultado = await accionesVoz.manejar(db, { ...base, confirmado: false });
      if (!resultado?.requiereConfirmacion) return resultado;
      const confirmacionToken = seguridad.registrarConfirmacion({
        accion: destino,
        comando,
      });
      return {
        requiereConfirmacion: true,
        pregunta: resultado.pregunta,
        resumen: resultado.resumen || null,
        confirmacionToken,
      };
    };
  }

  return {
    puedeLeer,
    puedeEscribir,

    // ----- Lecturas -----
    resumen: leer("resumen", (filtros = {}) => {
      const f = objeto(filtros);
      return servicios.reportes.resumen(db, f, Number(f.ahora) || Date.now());
    }),
    movimientos: leer("movimientos", (filtros = {}) =>
      servicios.movimientos.listar(db, objeto(filtros))),
    categorias: leer("categorias", (filtros = {}) =>
      servicios.cuentas.listarCategorias(db, objeto(filtros))),
    cuentas: leer("cuentas", () => servicios.cuentas.listarCuentas(db)),
    metas: leer("metas", (filtros = {}) =>
      servicios.metas.listar(db, objeto(filtros))),
    recurrentes: leer("recurrentes", (filtros = {}) =>
      servicios.obligaciones.listarOcurrenciasPagina(db, objeto(filtros))),
    presupuestos: leer("presupuestos", (filtros = {}) =>
      servicios.presupuestos.listar(db, objeto(filtros))),
    informe: leer("informe", (filtros = {}) => {
      const f = objeto(filtros);
      // Un plugin no puede pedir las 50.000 filas que admite el informe interno.
      const limite = Math.min(500, Math.max(1, Number(f.limite) || 200));
      const filas = servicios.reportes.filasFiltradas(db, { ...f, limite });
      return {
        filas: filas.map((fila) => ({ ...fila })),
        total: filas.total,
        truncado: filas.truncado,
        totales: servicios.reportes.totales(db, f),
        por_categoria: servicios.reportes.porCategoria(db, f),
        moneda: servicios.ctx.monedaInformes(db),
      };
    }),

    // ----- Escrituras (siempre en dos pasos) -----
    registrarGasto: escribir("registrarGasto", ESCRITURAS.registrarGasto),
    registrarIngreso: escribir("registrarIngreso", ESCRITURAS.registrarIngreso),
    crearMeta: escribir("crearMeta", ESCRITURAS.crearMeta),
    pagarOcurrencia: escribir("pagarOcurrencia", ESCRITURAS.pagarOcurrencia),
  };
}

module.exports = {
  crearApiFinanzasParaPlugin,
  PERMISO_LECTURA,
  PERMISO_ESCRITURA,
  ESCRITURAS,
};

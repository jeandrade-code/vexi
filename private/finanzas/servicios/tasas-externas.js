// ============================================================
// Mis Finanzas — tasas de cambio reales, sin clave de API
// ------------------------------------------------------------
// Consulta un proveedor público en la red. Sólo viaja el código
// ISO de la divisa base; nunca importes, categorías ni datos del
// usuario. Hay un segundo proveedor de respaldo y una caché en
// memoria para no depender de la red en cada conversión.
// ============================================================
"use strict";

const dinero = require("../lib/dinero");

const TTL_MS = 12 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;
const cache = new Map();

function textoPositivo(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) return null;
  const texto = String(valor);
  if (/^\d+(?:\.\d+)?$/.test(texto)) return texto;
  return numero >= 0.000000000001 ? numero.toFixed(12) : null;
}

/** Divide dos tasas decimales con BigInt; evita introducir punto flotante. */
function dividirTasa(a, b, decimales = 12) {
  const ta = dinero.tasa(a);
  const tb = dinero.tasa(b);
  const escala = 10n ** BigInt(decimales);
  const numerador = ta.numerador * tb.denominador * escala;
  const denominador = ta.denominador * tb.numerador;
  if (denominador <= 0n) return null;
  const resto = numerador % denominador;
  const escalado = numerador / denominador + (resto * 2n >= denominador ? 1n : 0n);
  const entero = escalado / escala;
  const fraccion = escalado % escala;
  return `${entero}.${fraccion.toString().padStart(decimales, "0")}`;
}

function normalizarRates(rates, base) {
  const salida = {};
  for (const [codigoCrudo, valor] of Object.entries(rates || {})) {
    const codigo = String(codigoCrudo || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(codigo)) continue;
    const texto = textoPositivo(valor);
    if (!texto) continue;
    salida[codigo] = codigo === base ? "1" : texto;
  }
  salida[base] = "1";
  return salida;
}

/** Expressa una tabla base USD en la divisa pedida sin perder precisión. */
function rebasearDesdeUsd(usd, base) {
  const salida = {};
  for (const [codigo, valor] of Object.entries(usd)) {
    salida[codigo] = codigo === base || usd[base] === "1"
      ? valor
      : dividirTasa(valor, usd[base]);
  }
  salida[base] = "1";
  return salida;
}

const PROVEEDORES = [
  {
    id: "exchangerate-api",
    nombre: "ExchangeRate-API (endpoint público)",
    // Pedir siempre la tabla en USD evita la pérdida de precisión de las
    // tasas pequeñas (p. ej. 1 COP = 0.000284 USD) al invertirlas.
    url: () => "https://open.er-api.com/v6/latest/USD",
    parse: (json, base) => {
      if (json?.result !== "success" || !json.rates) throw new Error("respuesta inválida del proveedor");
      const codigoBase = dinero.codigoMoneda(base);
      const usd = normalizarRates(json.rates, "USD");
      if (!usd[codigoBase]) throw new Error("la divisa base no está en el proveedor");
      return {
        proveedor: "ExchangeRate-API",
        proveedorId: "exchangerate-api",
        base: codigoBase,
        fecha: Number(json.time_last_update_unix || 0) * 1000 || Date.now(),
        siguienteActualizacion: Number(json.time_next_update_unix || 0) * 1000 || null,
        tasas: rebasearDesdeUsd(usd, codigoBase),
        terminos: json.terms_of_use || null,
      };
    },
  },
  {
    id: "currency-api",
    nombre: "Currency API (CDN público)",
    // Este proveedor publica la serie en USD; si la base pedida es otra,
    // se calculan las tasas cruzadas con aritmética exacta.
    url: () => "https://latest.currency-api.pages.dev/v1/currencies/usd.json",
    parse: (json, base) => {
      const usd = normalizarRates(json?.usd || {}, "USD");
      if (!usd.USD || !usd[base]) throw new Error("respuesta inválida del proveedor de respaldo");
      const tasas = rebasearDesdeUsd(usd, base);
      return {
        proveedor: "Currency API",
        proveedorId: "currency-api",
        base,
        fecha: json?.date ? Date.parse(`${json.date}T00:00:00Z`) || Date.now() : Date.now(),
        siguienteActualizacion: null,
        tasas,
        terminos: null,
      };
    },
  },
];

function señal(fetchFn) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(TIMEOUT_MS);
  }
  const controlador = typeof AbortController !== "undefined" ? new AbortController() : null;
  if (controlador) setTimeout(() => controlador.abort(), TIMEOUT_MS);
  return controlador?.signal;
}

async function consultarProveedor(proveedor, base, fetchFn) {
  const respuesta = await fetchFn(proveedor.url(base), {
    headers: { Accept: "application/json" },
    signal: señal(fetchFn),
  });
  if (!respuesta?.ok) throw new Error(`HTTP ${respuesta?.status || "sin respuesta"}`);
  const json = await respuesta.json();
  const datos = proveedor.parse(json, base);
  if (!Object.keys(datos.tasas).length) throw new Error("el proveedor no devolvió monedas");
  return datos;
}

/**
 * Devuelve tasas reales con la divisa base indicada. Nunca lanza si hay una
 * copia en caché: en ese caso responde con `enVivo: false` y el aviso.
 */
async function obtenerTasas(base, opciones = {}) {
  const codigo = dinero.codigoMoneda(base);
  const fetchFn = opciones.fetch || globalThis.fetch;
  if (typeof fetchFn !== "function") throw new Error("No hay cliente HTTP disponible");
  const ahora = Date.now();
  const previa = cache.get(codigo);
  if (!opciones.forzar && previa && ahora - previa.obtenidoEn < TTL_MS) {
    return { ...previa, enVivo: true, desdeCache: true };
  }

  const errores = [];
  for (const proveedor of PROVEEDORES) {
    try {
      const datos = await consultarProveedor(proveedor, codigo, fetchFn);
      const resultado = { ...datos, obtenidoEn: Date.now(), enVivo: true, desdeCache: false };
      cache.set(codigo, resultado);
      return resultado;
    } catch (error) {
      errores.push(`${proveedor.id}: ${error.message}`);
    }
  }
  if (previa) {
    return { ...previa, enVivo: false, desdeCache: true, aviso: errores.join(" | ") };
  }
  const error = new Error(`No se pudieron obtener tasas reales (${errores.join(" | ")})`);
  error.detalle = errores;
  throw error;
}

function limpiarCache() {
  cache.clear();
}

module.exports = {
  obtenerTasas,
  limpiarCache,
  normalizarRates,
  dividirTasa,
  PROVEEDORES,
  TTL_MS,
};

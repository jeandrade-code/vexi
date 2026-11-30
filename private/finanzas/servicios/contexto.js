// ============================================================
// Mis Finanzas — contexto compartido (config, monedas, tasas, auditoría)
// ============================================================
"use strict";

const dinero = require("../lib/dinero");
const reglas = require("../lib/reglas");
const tasasExternas = require("./tasas-externas");

const TTL_TASAS_EXTERNAS = tasasExternas.TTL_MS;
const PREFIJO_REFERENCIA_API = "api:";
let ajustesTasasExternas = { habilitado: true };

function ahora() {
  return Date.now();
}

/** Acepta epoch-ms, epoch-s y fechas ISO/YYYY-MM-DD sin perder el día local. */
function fechaEpoch(valor, defecto = ahora()) {
  if (valor === undefined || valor === null || valor === "") return defecto;
  if (typeof valor === "number" || /^\d+$/.test(String(valor).trim())) {
    const numero = Number(valor);
    if (!Number.isFinite(numero)) throw new Error("Fecha inválida");
    return Math.abs(numero) < 1e12 ? numero * 1000 : numero;
  }
  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime())) throw new Error("Fecha inválida");
  return fecha.getTime();
}

function configuracion(db, clave, defecto = null) {
  const fila = db.prepare("SELECT valor FROM fin_config WHERE clave = ?").get(clave);
  return fila && fila.valor !== null && fila.valor !== undefined ? fila.valor : defecto;
}

function fijarConfiguracion(db, clave, valor) {
  if (clave === "FIN_MONEDA_PRINCIPAL") {
    const actual = monedaPrincipal(db);
    const deseada = dinero.codigoMoneda(valor || actual);
    if (actual !== deseada && hayDatosFinancieros(db)) {
      throw new Error(
        "La moneda principal no se puede cambiar después de crear cuentas o movimientos. " +
        "Los importes históricos ya guardados dependen de esa moneda.",
      );
    }
  }
  db.prepare(`
    INSERT INTO fin_config (clave, valor, actualizado_en) VALUES (?, ?, ?)
    ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado_en = excluded.actualizado_en
  `).run(clave, valor === null || valor === undefined ? null : String(valor), ahora());
  return configuracion(db, clave);
}

/** Hay datos históricos si alguna entidad financiera conserva importes o tasas. */
function hayDatosFinancieros(db) {
  const tablas = ["fin_cuentas", "fin_movimientos", "fin_ocurrencias", "fin_presupuestos", "fin_metas", "fin_aportes"];
  for (const tabla of tablas) {
    try {
      if (Number(db.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).get().n) > 0) return true;
    } catch {
      // La tabla puede aún no existir durante una instalación incremental.
    }
  }
  return false;
}

function monedaPrincipal(db) {
  return dinero.codigoMoneda(configuracion(db, "FIN_MONEDA_PRINCIPAL", "COP"));
}

/** Una sola moneda para saldos e informes: no puede divergir de la principal. */
function monedaInformes(db) {
  return monedaPrincipal(db);
}

/** Toda moneda usada por la API debe existir y estar activa en el catálogo local. */
function monedaRegistrada(db, valor) {
  const codigo = dinero.codigoMoneda(valor);
  const fila = db.prepare("SELECT activa FROM fin_monedas WHERE codigo = ?").get(codigo);
  if (!fila || fila.activa !== 1) throw new Error(`Moneda no disponible: ${codigo}`);
  return codigo;
}

/** Los decimales de cada moneda se leen de la BD: el catálogo puede crecer. */
function configuracionMonedas(db) {
  const salida = {};
  for (const fila of db.prepare("SELECT codigo, decimales, simbolo, agrupador, decimal FROM fin_monedas").all()) {
    salida[fila.codigo] = {
      decimales: fila.decimales,
      simbolo: fila.simbolo,
      agrupador: fila.agrupador,
      decimal: fila.decimal,
    };
  }
  return salida;
}

function registrarTasa(db, datos) {
  const origen = monedaRegistrada(db, datos.origen);
  const destino = monedaRegistrada(db, datos.destino);
  const t = dinero.tasa(datos.tasa);
  const fecha = fechaEpoch(datos.fecha, ahora());
  const fuente = datos.fuente || "manual";
  if (!["manual", "local", "externa", "operacion"].includes(fuente)) {
    throw new Error("Fuente de tasa inválida");
  }
  const info = db.prepare(`
    INSERT INTO fin_tasas (origen, destino, tasa, numerador, denominador, fecha, fuente, referencia)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    origen, destino, t.texto, t.numerador.toString(), t.denominador.toString(),
    fecha, fuente, datos.referencia || null,
  );
  return Number(info.lastInsertRowid);
}

// ------------------------------------------------------------
// Tasas reales: se consultan en la red y se guardan como caché
// local. Nunca reemplazan una tasa manual ni una tasa histórica.
// ------------------------------------------------------------
const DECIMALES_CONOCIDOS = new Set(["COP", "CLP", "JPY", "KRW", "VND", "ISK", "BIF", "CLF", "KMF", "PYG", "UYI"]);
const ISO_REALES = new Set(
  typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("currency") : [],
);

function nombreMoneda(codigo) {
  try {
    const idiomas = ["es", "en"];
    const nombres = idiomas.map((idioma) => {
      const display = new Intl.DisplayNames([idioma], { type: "currency" });
      return display.of(codigo);
    });
    return nombres.find((n) => n && n !== codigo) || codigo;
  } catch {
    return codigo;
  }
}

/**
 * Divisa elegible desde la configuración: ISO 4217 real o una ya registrada
 * por el proveedor (algunas divisiones regionales no están en Intl).
 */
function asegurarMonedaElegible(db, codigo) {
  const iso = dinero.codigoMoneda(codigo);
  const yaCatalogada = db.prepare("SELECT 1 FROM fin_monedas WHERE codigo = ?").get(iso);
  if (!ISO_REALES.has(iso) && !yaCatalogada) throw new Error(`Moneda no disponible: ${iso}`);
  asegurarMonedaCatalogo(db, iso);
  return iso;
}

function asegurarMonedaCatalogo(db, codigo) {
  const iso = dinero.codigoMoneda(codigo);
  db.prepare(`
    INSERT OR IGNORE INTO fin_monedas
      (codigo, nombre, simbolo, decimales, agrupador, decimal, activa, personalizada)
    VALUES (?, ?, ?, ?, ?, ?, 1, 0)
  `).run(
    iso, nombreMoneda(iso), `${iso} `, DECIMALES_CONOCIDOS.has(iso) ? 0 : 2, ".", ",",
  );
}

/** Guarda una instantánea real como caché; las tasas manuales siguen ganando. */
function aplicarTasasExternas(db, datos) {
  const base = dinero.codigoMoneda(datos?.base);
  const tasas = datos?.tasas && typeof datos.tasas === "object" ? datos.tasas : {};
  // La vigencia es la fecha UTC publicada por el proveedor. Usar la medianoche
  // local excluía la tasa de hoy en zonas al oeste de UTC (p. ej. UTC-5) y
  // hacía caer la conversión a la referencia local fija.
  const ahora = new Date();
  const fecha = Number(datos?.fecha) > 0
    ? Number(datos.fecha)
    : Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate());
  const referencia = `${PREFIJO_REFERENCIA_API}${datos?.proveedorId || "proveedor"}:${datos?.fecha || fecha}`;
  let guardadas = 0;
  transaccion(db, () => {
    db.prepare("DELETE FROM fin_tasas WHERE fuente = 'externa' AND referencia LIKE ?")
      .run(`${PREFIJO_REFERENCIA_API}%`);
    asegurarMonedaCatalogo(db, base);
    for (const codigo of Object.keys(tasas)) {
      const iso = dinero.codigoMoneda(codigo);
      asegurarMonedaCatalogo(db, iso);
      if (iso === base) continue;
      const texto = String(tasas[codigo]).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
      if (!/^\d+(?:\.\d+)?$/.test(texto)) continue;
      // El proveedor informa "1 base = X origen"; la conversión que usa
      // Mis Finanzas es la inversa exacta, escrita como fracción BigInt.
      registrarTasa(db, {
        origen: iso, destino: base, tasa: `1/${texto}`, fecha,
        fuente: "externa", referencia,
      });
      guardadas += 1;
    }
  });
  return { base, guardadas, referencia, proveedor: datos?.proveedor || null, fecha: datos?.fecha || fecha };
}

function estadoTasasExternas(db, base) {
  const fila = db.prepare(`
    SELECT fecha, referencia FROM fin_tasas
    WHERE fuente = 'externa' AND destino = ? AND referencia LIKE ?
    ORDER BY fecha DESC, id DESC LIMIT 1
  `).get(dinero.codigoMoneda(base), `${PREFIJO_REFERENCIA_API}%`);
  if (!fila) return null;
  return {
    fecha: fila.fecha,
    proveedor: String(fila.referencia).slice(PREFIJO_REFERENCIA_API.length).split(":")[0],
    referencia: fila.referencia,
  };
}

/** Usa la caché reciente; si está vencida o no existe, consulta la API real. */
async function asegurarTasasExternas(db, opciones = {}) {
  const base = monedaPrincipal(db);
  const estado = estadoTasasExternas(db, base);
  if (!opciones.forzar && estado && Date.now() - estado.fecha < TTL_TASAS_EXTERNAS) {
    return { actualizado: true, enVivo: true, desdeCache: true, ...estado };
  }
  if (ajustesTasasExternas.habilitado === false) {
    return { actualizado: false, enVivo: false, desdeCache: false, aviso: "Tasas externas deshabilitadas en este entorno" };
  }
  try {
    const opcionesFetch = {
      ...opciones,
      fetch: opciones.fetch || ajustesTasasExternas.fetch,
    };
    const datos = await tasasExternas.obtenerTasas(base, opcionesFetch);
    const aplicado = aplicarTasasExternas(db, datos);
    return {
      actualizado: true, enVivo: datos.enVivo, desdeCache: !!datos.desdeCache,
      aviso: datos.aviso || null, ...aplicado,
    };
  } catch (error) {
    if (estado) {
      return { actualizado: false, enVivo: false, desdeCache: true, aviso: error.message, ...estado };
    }
    return { actualizado: false, enVivo: false, desdeCache: false, aviso: error.message };
  }
}

function configurarTasasExternas(opciones = {}) {
  ajustesTasasExternas = { habilitado: opciones.habilitado !== false, ...opciones };
  return ajustesTasasExternas;
}

/** Tasa directa o inversa, sin derivaciones cruzadas. */
function buscarTasaSimple(db, origen, destino, fecha) {
  if (origen === destino) return { id: null, texto: "1", fuente: "identica", tasa: "1", fechaTasa: null };
  const instante = fechaEpoch(fecha, ahora());
  const directa = db.prepare(`
    SELECT id, tasa, fecha, fuente FROM fin_tasas
    WHERE origen = ? AND destino = ? AND fecha <= ?
    ORDER BY CASE WHEN fuente = 'manual' THEN 0 ELSE 1 END, fecha DESC, id DESC LIMIT 1
  `).get(origen, destino, instante);
  if (directa) {
    return { id: directa.id, texto: directa.tasa, fuente: directa.fuente, tasa: directa.tasa, fechaTasa: directa.fecha };
  }
  const inversa = db.prepare(`
    SELECT id, tasa, fecha, fuente FROM fin_tasas
    WHERE origen = ? AND destino = ? AND fecha <= ?
    ORDER BY CASE WHEN fuente = 'manual' THEN 0 ELSE 1 END, fecha DESC, id DESC LIMIT 1
  `).get(destino, origen, instante);
  if (!inversa) return null;
  const t = dinero.tasa(inversa.tasa);
  const texto = `${t.denominador}/${t.numerador}`;
  return {
    id: inversa.id, texto, fuente: inversa.fuente === "manual" ? "operacion" : inversa.fuente,
    tasa: texto, fechaTasa: inversa.fecha, inversa: true,
  };
}

function mayorComunDivisor(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y) [x, y] = [y, x % y];
  return x || 1n;
}

/**
 * Busca la tasa origen→destino sin escribir: directa, inversa y, por último,
 * tasa cruzada exacta a través de una moneda común. La derivación conserva
 * una fracción exacta: (origen→pivote) / (destino→pivote).
 */
function buscarTasa(db, origen, destino, fecha, persistirInversa) {
  if (origen === destino) return { id: null, texto: "1", fuente: "identica", tasa: "1" };
  const instante = fechaEpoch(fecha, ahora());
  const directa = buscarTasaSimple(db, origen, destino, instante);
  if (directa && !directa.inversa) return directa;
  if (directa?.inversa) {
    const respuesta = { ...directa };
    if (persistirInversa) {
      respuesta.id = registrarTasa(db, {
        origen, destino, tasa: directa.texto, fecha: instante, fuente: "operacion",
        referencia: `inversa de tasa ${directa.id}`,
      });
    }
    return respuesta;
  }

  const pivotes = new Set(["COP", monedaPrincipal(db)]);
  for (const fila of db.prepare("SELECT origen, destino FROM fin_tasas").all()) {
    pivotes.add(fila.origen);
    pivotes.add(fila.destino);
  }
  for (const pivote of pivotes) {
    if (!pivote || pivote === origen || pivote === destino) continue;
    const alPivote = buscarTasaSimple(db, origen, pivote, instante);
    const delPivote = buscarTasaSimple(db, destino, pivote, instante);
    if (!alPivote || !delPivote) continue;
    const a = dinero.tasa(alPivote.tasa);
    const b = dinero.tasa(delPivote.tasa);
    let numerador = a.numerador * b.denominador;
    let denominador = a.denominador * b.numerador;
    const comun = mayorComunDivisor(numerador, denominador);
    numerador /= comun;
    denominador /= comun;
    const texto = `${numerador}/${denominador}`;
    const fuentes = [alPivote.fuente, delPivote.fuente];
    const respuesta = {
      id: null,
      texto,
      tasa: texto,
      fuente: fuentes.every((fuente) => fuente === "local" || fuente === "identica") ? "local" : "operacion",
      fechaTasa: Math.max(Number(alPivote.fechaTasa || 0), Number(delPivote.fechaTasa || 0)),
      derivada: true,
      pivote,
    };
    if (persistirInversa) {
      respuesta.id = registrarTasa(db, {
        origen, destino, tasa: texto, fecha: instante, fuente: "operacion",
        referencia: `tasa cruzada por ${pivote}`,
      });
    }
    return respuesta;
  }
  return null;
}

function consultarTasa(db, origen, destino, fecha) {
  return buscarTasa(db, origen, destino, fecha, false);
}

/** Prioridad: tasa manual explícita > tasa local guardada/inversa > sin tasa. */
function resolverTasa(db, origen, destino, fecha, tasaManual) {
  if (origen !== destino && tasaManual !== null && tasaManual !== undefined && String(tasaManual).trim() !== "") {
    const id = registrarTasa(db, {
      origen, destino, tasa: tasaManual, fecha, fuente: "manual",
    });
    return { id, texto: String(tasaManual), fuente: "manual", tasa: String(tasaManual) };
  }
  return buscarTasa(db, origen, destino, fecha, true);
}

/** Catálogo local con la tasa vigente de cada moneda hacia la principal. */
function listarMonedas(db, opciones = {}) {
  const principal = monedaPrincipal(db);
  const fecha = Number(opciones.fecha || ahora());
  const filas = db.prepare("SELECT * FROM fin_monedas ORDER BY codigo").all();
  return filas.map((fila) => {
    const tasa = consultarTasa(db, fila.codigo, principal, fecha);
    return {
      ...fila,
      principal: fila.codigo === principal,
      tasa: tasa ? tasa.tasa : null,
      tasaTexto: tasa ? tasa.texto : null,
      fuenteTasa: tasa ? tasa.fuente : null,
      fechaTasa: tasa ? tasa.fechaTasa || null : null,
      inversa: tasa ? !!tasa.inversa : false,
      convertibile: fila.codigo === principal || !!tasa,
    };
  });
}

/** Convierte importes en unidades menores con la tasa vigente, sin redondeo float. */
function convertirMoneda(db, datos) {
  const origen = monedaRegistrada(db, datos.origen || monedaPrincipal(db));
  const destino = monedaRegistrada(db, datos.destino || monedaPrincipal(db));
  const configuracion = configuracionMonedas(db);
  const importe = dinero.aMenores(datos.importe, origen, configuracion);
  const fecha = fechaEpoch(datos.fecha, ahora());
  const manual = datos.tasa;
  const tasa = origen === destino
    ? { tasa: "1", texto: "1", fuente: "identica", fechaTasa: null, inversa: false }
    : manual !== undefined && manual !== null && String(manual).trim() !== ""
      ? { tasa: String(manual), texto: String(manual), fuente: "manual", fechaTasa: fecha, inversa: false }
      : consultarTasa(db, origen, destino, fecha);
  if (!tasa) {
    return {
      requiereTasa: true, origen, destino, fecha,
      importe: dinero.aEnteroSeguro(importe),
      mensaje: `Se necesita una tasa ${origen}/${destino} para esa fecha.`,
    };
  }
  const convertido = dinero.convertir(importe, origen, destino, tasa.tasa, configuracion);
  return {
    requiereTasa: false, origen, destino, fecha,
    importe: dinero.aEnteroSeguro(importe),
    convertido: dinero.aEnteroSeguro(convertido),
    tasa: tasa.tasa, fuenteTasa: tasa.fuente, fechaTasa: tasa.fechaTasa || null,
    inversa: !!tasa.inversa,
  };
}

/**
 * Prepara el par (importe original, equivalente en moneda principal).
 * Nunca descarta el importe original ni recalcula conversiones pasadas.
 */
function prepararImporte(db, datos) {
  const monedas = configuracionMonedas(db);
  const moneda = dinero.codigoMoneda(datos.moneda || monedaPrincipal(db));
  const principal = monedaPrincipal(db);
  const importe = dinero.aMenores(datos.importe, moneda, monedas);
  const fecha = fechaEpoch(datos.fecha, ahora());
  const tasa = resolverTasa(db, moneda, principal, fecha, datos.tasa);
  if (moneda !== principal && !tasa) {
    return {
      requiereTasa: true,
      moneda,
      principal,
      importe: dinero.aEnteroSeguro(importe),
      mensaje: `Se necesita una tasa ${moneda}/${principal} para esa fecha.`,
    };
  }
  const equivalente = dinero.convertir(importe, moneda, principal, tasa ? tasa.tasa : "1", monedas);
  return {
    requiereTasa: false,
    moneda,
    principal,
    importe: dinero.aEnteroSeguro(importe),
    equivalente: dinero.aEnteroSeguro(equivalente),
    tasaId: tasa ? tasa.id : null,
    tasaTexto: tasa ? tasa.texto : "1",
    fuenteTasa: tasa ? tasa.fuente : "identica",
    fechaTasa: tasa ? tasa.fechaTasa || fecha : null,
  };
}

/** Prepara sólo el importe nativo; la equivalencia puede venir calculada por una operación interna. */
function prepararNativo(db, datos) {
  const principal = monedaPrincipal(db);
  const moneda = dinero.codigoMoneda(datos.moneda || principal);
  const importe = dinero.aMenores(datos.importe, moneda, configuracionMonedas(db));
  return {
    requiereTasa: false,
    moneda,
    principal,
    importe: dinero.aEnteroSeguro(importe),
  };
}

/**
 * Convierte un importe ya expresado en la moneda principal a otra moneda,
 * usando la tasa vigente en la fecha indicada. No recalcula históricos.
 */
function convertirPrincipalAMoneda(db, importePrincipal, destino, fecha = ahora(), principal = null) {
  const origenPrincipal = principal || monedaPrincipal(db);
  const objetivo = dinero.codigoMoneda(destino);
  const valor = BigInt(importePrincipal);
  if (origenPrincipal === objetivo) {
    return { requiereTasa: false, importe: dinero.aEnteroSeguro(valor), tasa: "1", fuenteTasa: "identica" };
  }
  const tasa = buscarTasa(db, origenPrincipal, objetivo, fecha, false);
  if (!tasa) {
    return {
      requiereTasa: true,
      mensaje: `Se necesita una tasa ${origenPrincipal}/${objetivo} para esa fecha.`,
      importe: dinero.aEnteroSeguro(valor),
    };
  }
  const convertido = dinero.convertir(
    valor, origenPrincipal, objetivo, tasa.tasa, configuracionMonedas(db),
  );
  return {
    requiereTasa: false,
    importe: dinero.aEnteroSeguro(convertido),
    tasa: tasa.tasa,
    fuenteTasa: tasa.fuente,
    fechaTasa: tasa.fechaTasa || null,
  };
}

/** Expresa un movimiento o saldo en otra moneda sin mezclar unidades menores. */
function importeEnMoneda(db, datos) {
  const principal = datos.monedaPrincipal || monedaPrincipal(db);
  const destino = dinero.codigoMoneda(datos.destino);
  const origen = dinero.codigoMoneda(datos.moneda || principal);
  if (origen === destino) {
    return { requiereTasa: false, importe: dinero.aEnteroSeguro(BigInt(datos.importe || 0)), tasa: "1" };
  }
  if (datos.equivalente !== null && datos.equivalente !== undefined) {
    const convertido = convertirPrincipalAMoneda(db, datos.equivalente, destino, datos.fecha, principal);
    if (!convertido.requiereTasa) return convertido;
  }
  const tasa = buscarTasa(db, origen, destino, datos.fecha, false);
  if (!tasa) {
    return {
      requiereTasa: true,
      mensaje: `Se necesita una tasa ${origen}/${destino} para esa fecha.`,
      importe: 0,
    };
  }
  const convertido = dinero.convertir(
    BigInt(datos.importe || 0), origen, destino, tasa.tasa, configuracionMonedas(db),
  );
  return {
    requiereTasa: false,
    importe: dinero.aEnteroSeguro(convertido),
    tasa: tasa.tasa,
    fuenteTasa: tasa.fuente,
  };
}

/** Snapshot principal del saldo inicial; las cuentas antiguas se derivan sin reescribir importes. */
function saldoInicialPrincipal(db, cuenta) {
  const principal = monedaPrincipal(db);
  const nativo = BigInt(cuenta.saldo_inicial || 0);
  if (cuenta.moneda === principal) {
    return {
      equivalente: dinero.aEnteroSeguro(nativo),
      monedaPrincipal: principal,
      tasaTexto: "1",
      convertible: true,
    };
  }
  if (cuenta.saldo_inicial_equivalente !== null && cuenta.saldo_inicial_equivalente !== undefined
    && (!cuenta.saldo_inicial_moneda_principal || cuenta.saldo_inicial_moneda_principal === principal)) {
    return {
      equivalente: Number(cuenta.saldo_inicial_equivalente),
      monedaPrincipal: principal,
      tasaTexto: cuenta.saldo_inicial_tasa_texto || null,
      convertible: true,
    };
  }
  const fecha = Number(cuenta.creado_en || cuenta.actualizado_en || ahora());
  const tasa = buscarTasa(db, cuenta.moneda, principal, fecha, false);
  if (!tasa) {
    return { equivalente: null, monedaPrincipal: principal, tasaTexto: null, convertible: false };
  }
  const equivalente = dinero.convertir(
    nativo, cuenta.moneda, principal, tasa.tasa, configuracionMonedas(db),
  );
  return {
    equivalente: dinero.aEnteroSeguro(equivalente),
    monedaPrincipal: principal,
    tasaTexto: tasa.texto,
    convertible: true,
  };
}

function auditar(db, entidad, entidadId, accion, detalle, origen) {
  db.prepare(`
    INSERT INTO fin_auditoria (entidad, entidad_id, accion, detalle, origen, creado_en)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    entidad, entidadId === undefined ? null : Number(entidadId), accion,
    detalle === undefined ? null : JSON.stringify(detalle), origen || "panel", ahora(),
  );
}

let profundidadTransaccion = 0;

/** Transacción reentrante: los servicios pueden llamarse entre sí. */
function transaccion(db, fn) {
  if (profundidadTransaccion > 0) return fn();
  profundidadTransaccion += 1;
  db.exec("BEGIN IMMEDIATE");
  try {
    const resultado = fn();
    db.exec("COMMIT");
    return resultado;
  } catch (error) {
    try { db.exec("ROLLBACK"); } catch { /* la transacción ya se cerró */ }
    throw error;
  } finally {
    profundidadTransaccion -= 1;
  }
}

module.exports = {
  ahora, fechaEpoch, configuracion, fijarConfiguracion, hayDatosFinancieros,
  monedaPrincipal, monedaInformes, monedaRegistrada, configuracionMonedas,
  registrarTasa, consultarTasa, resolverTasa, listarMonedas, convertirMoneda,
  prepararImporte, prepararNativo, convertirPrincipalAMoneda, importeEnMoneda,
  saldoInicialPrincipal, auditar, transaccion, reglas, dinero,
  asegurarMonedaCatalogo, asegurarMonedaElegible, aplicarTasasExternas, estadoTasasExternas,
  asegurarTasasExternas, configurarTasasExternas, nombreMoneda,
};

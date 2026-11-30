// ============================================================
// Mis Finanzas — aritmética monetaria exacta
// ------------------------------------------------------------
// Ninguna cifra financiera se maneja como punto flotante. Cada importe se
// guarda como un entero en "unidades menores" (centavos, pesos, etc.)
// junto con su moneda. Las conversiones usan racionales BigInt y una tasa
// guardada en el registro histórico: nunca se recalculan con tasas nuevas.
// ============================================================
"use strict";

// decimales = exponentos de la unidad menor. COP se guarda en pesos enteros
// por configuración regional del usuario (Cuentas Claras usaba COP enteros);
// se puede cambiar en la tabla fin_monedas sin tocar este catálogo.
const MONEDAS = Object.freeze({
  COP: { codigo: "COP", nombre: "Peso colombiano", simbolo: "$", decimales: 0, agrupador: ".", decimal: "," },
  USD: { codigo: "USD", nombre: "Dólar estadounidense", simbolo: "US$", decimales: 2, agrupador: ",", decimal: "." },
  EUR: { codigo: "EUR", nombre: "Euro", simbolo: "€", decimales: 2, agrupador: ".", decimal: "," },
  MXN: { codigo: "MXN", nombre: "Peso mexicano", simbolo: "MX$", decimales: 2, agrupador: ",", decimal: "." },
  GBP: { codigo: "GBP", nombre: "Libra esterlina", simbolo: "£", decimales: 2, agrupador: ",", decimal: "." },
  BRL: { codigo: "BRL", nombre: "Real brasileño", simbolo: "R$", decimales: 2, agrupador: ".", decimal: "," },
  CAD: { codigo: "CAD", nombre: "Dólar canadiense", simbolo: "C$", decimales: 2, agrupador: ",", decimal: "." },
});

const LIMITE_SEGURO = BigInt(Number.MAX_SAFE_INTEGER);

function codigoMoneda(valor) {
  const codigo = String(valor || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(codigo)) throw new Error("Moneda inválida");
  return codigo;
}

function moneda(valor, configuracion) {
  const codigo = codigoMoneda(valor);
  const base = MONEDAS[codigo] || {
    codigo, nombre: codigo, simbolo: codigo + " ", decimales: 2, agrupador: ",", decimal: ".",
  };
  const override = configuracion && configuracion[codigo];
  if (!override) return base;
  return {
    ...base,
    decimales: Number.isInteger(override.decimales) ? override.decimales : base.decimales,
    simbolo: override.simbolo || base.simbolo,
    agrupador: override.agrupador || base.agrupador,
    decimal: override.decimal || base.decimal,
  };
}

function potencia10(n) {
  if (!Number.isInteger(n) || n < 0 || n > 12) throw new Error("Decimales de moneda inválidos");
  return 10n ** BigInt(n);
}

/** Parte una cantidad escrita como texto en [signo, entero, fraccion]. */
function partes(texto, decimales = 2) {
  let bruto = String(texto ?? "").trim();
  if (!bruto) throw new Error("Importe vacío");
  // Se aceptan símbolos y códigos ISO pegados al importe ("US$1,500.50",
  // "1.380,46 €", "4000 COP"); jamás se evalúa el texto como expresión.
  const signoTexto = /^\s*([+-])\s*/.exec(bruto)?.[1] || "";
  if (signoTexto) bruto = bruto.replace(/^\s*[+-]\s*/, "");
  bruto = bruto.replace(/^(?:US\$|MX\$|R\$|C\$|[$€£])\s*/i, "")
    .replace(/\s*(?:USD|EUR|COP|MXN|GBP|BRL|CAD)$/i, "").trim();
  bruto = `${signoTexto}${bruto}`;
  // La notación científica se rechaza de forma explícita: aceptarla y
  // omitir el exponente convertiría, por ejemplo, "1e3" en 1.
  if (/[eE]/.test(bruto)) throw new Error("No se permite notación científica en importes");
  const coincidencia = /^([+-]?)(\d[\d\s.,]*)$/.exec(bruto);
  if (!coincidencia) throw new Error("Importe inválido");
  const signo = coincidencia[1] === "-" ? -1n : 1n;
  let cuerpo = coincidencia[2].replace(/[\s]/g, "");

  // El último separador suele ser el decimal; los anteriores agrupan. Si el
  // "decimal" tiene 3 cifras y la moneda no admite tantas, es un agrupador
  // (1.500.000 en COP, 1.500,50 en EUR).
  const ultimoPunto = cuerpo.lastIndexOf(".");
  const ultimaComa = cuerpo.lastIndexOf(",");
  let decimal = "";
  if (ultimoPunto >= 0 || ultimaComa >= 0) {
    const indice = Math.max(ultimoPunto, ultimaComa);
    const candidato = cuerpo.slice(indice + 1);
    const resto = cuerpo.slice(0, indice);
    if (/^\d{3}$/.test(candidato) && candidato.length > decimales) {
      cuerpo = cuerpo.replace(/[.,]/g, "");
    } else {
      decimal = candidato;
      cuerpo = resto.replace(/[.,]/g, "");
      if (!/^\d+$/.test(decimal)) throw new Error("Importe inválido");
    }
  }
  if (!/^\d+$/.test(cuerpo)) throw new Error("Importe inválido");
  return { signo, entero: cuerpo, fraccion: decimal };
}

/**
 * Convierte un importe humano a unidades menores enteras (BigInt).
 * Acepta "1500000", "1.500.000", "1500.50", "1,500.50", etc.
 * Nunca usa parseFloat.
 */
function aMenores(valor, codigo, configuracion) {
  const info = moneda(codigo, configuracion);
  if (typeof valor === "bigint") return valor;
  if (Number.isInteger(valor)) return BigInt(valor) * potencia10(info.decimales);
  if (typeof valor === "number" && !Number.isFinite(valor)) throw new Error("Importe inválido");
  const { signo, entero, fraccion } = partes(valor, info.decimales);
  if (fraccion.length > 12) throw new Error(`${codigo} admite hasta 12 decimales`);
  const escalaEntrada = 10n ** BigInt(fraccion.length || 0);
  const escalaMoneda = potencia10(info.decimales);
  const brutoMenores = BigInt(entero) * escalaEntrada + BigInt(fraccion || "0");
  // Redondeo half-up a la unidad menor configurada, sin pasar por Number.
  const resultado = signo * dividirRedondeando(brutoMenores * escalaMoneda, escalaEntrada);
  if (resultado > LIMITE_SEGURO || resultado < -LIMITE_SEGURO) {
    throw new Error("Importe fuera del rango seguro para SQLite");
  }
  return resultado;
}

/** Representación decimal exacta (sin notación científica). */
function decimal(menores, codigo, configuracion) {
  const info = moneda(codigo, configuracion);
  const valor = BigInt(menores);
  const negativo = valor < 0n;
  const absoluto = negativo ? -valor : valor;
  const escala = potencia10(info.decimales);
  const entero = absoluto / escala;
  const fraccion = absoluto % escala;
  const texto = info.decimales === 0
    ? entero.toString()
    : `${entero.toString()}${info.decimal}${fraccion.toString().padStart(info.decimales, "0")}`;
  return negativo ? "-" + texto : texto;
}

/** Formato regional consistente para tablas, alertas e informes. */
function formatear(menores, codigo, configuracion, opciones = {}) {
  const info = moneda(codigo, configuracion);
  const texto = decimal(menores, codigo, configuracion);
  const [entero, fraccion] = texto.split(info.decimal);
  const signo = entero.startsWith("-") ? "-" : "";
  const digits = signo ? entero.slice(1) : entero;
  const conGrupos = digits.replace(/\B(?=(\d{3})+(?!\d))/g, info.agrupador);
  const numero = signo + conGrupos + (fraccion !== undefined ? info.decimal + fraccion : "");
  const simbolo = opciones.simbolo === false ? "" : info.simbolo;
  return opciones.simboloAlFinal
    ? `${numero} ${simbolo}`.trim()
    : `${simbolo}${numero}`;
}

/** Parsea una tasa escrita como "4000", "4000.25" o "1/3876.5". */
function tasa(texto) {
  const bruto = String(texto ?? "").trim();
  if (!bruto) throw new Error("Tasa vacía");
  const fraccion = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(bruto);
  if (fraccion) {
    const num = partes(fraccion[1]);
    const den = partes(fraccion[2]);
    const numerador = BigInt(num.entero + num.fraccion);
    const denominador = BigInt(den.entero + den.fraccion);
    if (denominador === 0n || numerador <= 0n) throw new Error("Tasa inválida");
    return {
      texto: bruto,
      numerador: numerador * potencia10(den.fraccion.length),
      denominador: denominador * potencia10(num.fraccion.length),
    };
  }
  const simple = partes(bruto);
  if (simple.signo < 0n) throw new Error("Tasa inválida");
  const numerador = BigInt(simple.entero + simple.fraccion);
  if (numerador === 0n) throw new Error("Tasa inválida");
  return {
    texto: bruto,
    numerador,
    denominador: potencia10(simple.fraccion.length),
  };
}

/** Redondeo bancario al alza en la mitad (half-up), determinista. */
function dividirRedondeando(numerador, denominador) {
  if (denominador <= 0n) throw new Error("Denominador inválido");
  const negativo = numerador < 0n;
  const n = negativo ? -numerador : numerador;
  const cociente = n / denominador;
  const resto = n % denominador;
  const redondeado = resto * 2n >= denominador ? cociente + 1n : cociente;
  return negativo ? -redondeado : redondeado;
}

/**
 * Convierte unidades menores de una moneda a otra con una tasa histórica.
 * `tasaOrigenDestino` = cuántas unidades de destino vale 1 unidad de origen.
 */
function convertir(menores, origen, destino, tasaOrigenDestino, configuracion) {
  const de = moneda(origen, configuracion);
  const a = moneda(destino, configuracion);
  const valor = BigInt(menores);
  if (de.codigo === a.codigo) return valor;
  const t = tasa(tasaOrigenDestino);
  return dividirRedondeando(
    valor * t.numerador * potencia10(a.decimales),
    potencia10(de.decimales) * t.denominador,
  );
}

function suma(valores) {
  return valores.reduce((total, valor) => total + BigInt(valor || 0), 0n);
}

function aEnteroSeguro(valor) {
  const numero = BigInt(valor);
  if (numero > LIMITE_SEGURO || numero < -LIMITE_SEGURO) {
    throw new Error("Importe fuera del rango seguro para SQLite");
  }
  return Number(numero);
}

module.exports = {
  MONEDAS,
  codigoMoneda,
  moneda,
  aMenores,
  decimal,
  formatear,
  tasa,
  dividirRedondeando,
  convertir,
  suma,
  aEnteroSeguro,
  potencia10,
};

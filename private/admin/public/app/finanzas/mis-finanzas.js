// ==================================================================
// MIS FINANZAS — página del panel conectada a /api/finanzas/*
// ------------------------------------------------------------------
// El estado se guarda en el servidor; esta vista no calcula saldos:
// sólo muestra lo que devuelven los servicios y envía operaciones
// tipadas. Los importes se formatean desde unidades menores (BigInt).
// ==================================================================

var mfEstado = {
  tab: "resumen",
  periodo: "este_mes",
  desde: "",
  hasta: "",
  texto: "",
  tipo: "",
  estadoFiltro: "",
  cuenta: "",
  pagina: 1,
  tamano: 25,
  cargando: false,
  error: "",
  ultimoError: null,
  wizardPaso: 1,
  // Los pasos intermedios se guardan sólo en memoria: «Continuar» nunca
  // depende de la red y un servidor viejo no puede devolver 404 al avanzar.
  wizardDatos: {},
  // La conversión es la única herramienta de divisas que necesita el panel.
  // Se recuerda sólo mientras la vista sigue montada, nunca en la BD.
  conversionAbierta: false,
  // Los desplegables de edición rápida también viven sólo en esta sesión.
  referenciasAbiertas: false,
  filtrosAbiertos: false,
  categoriaEditando: null,
  // Los flujos de creación y edición se resuelven en un <dialog> nativo.
  // El estado sólo guarda qué contexto está abierto; nunca datos de negocio.
  dialogo: null,
  // Descriptor del control que abrió el diálogo. Permite devolver el foco
  // aunque el panel se repinte durante una operación asíncrona.
  dialogoRetorno: null,
  // Serie mensual real, pedida aparte de los filtros del período consultado.
  evolucion: null,
  // Gráfica de flujo del resumen: escala (hora/dia/mes/anio), nivel de zoom
  // por escala y cuántos tramos se ha desplazado hacia el pasado.
  graficaEscala: "dia",
  graficaZoom: { hora: 2, dia: 2, mes: 2, anio: 1 },
  graficaDesplazo: 0,
};

var mfDatos = {
  estado: null,
  cuentas: [],
  categorias: [],
  monedas: [],
  resumen: null,
  movimientos: null,
  recurrentes: [],
  ocurrencias: [],
  presupuestos: [],
  metas: [],
  simulaciones: [],
  avisos: [],
  recomendaciones: null,
  informes: null,
  comparacion: null,
  respuestaIA: null,
  conversion: null,
  evolucion: null,
  serieMovimientos: null,
  tasas: [],
  proveedorTasas: null,
  fechaTasas: null,
  avisoTasas: null,
};

/**
 * Los listados paginados de la API devuelven `{ filas, total, … }`, pero
 * varios consumidores del resumen esperan un array. Normalizar aquí evita
 * que un `.filter` sobre el objeto congele la pestaña y deje el esqueleto.
 * También acepta respuestas antiguas que ya eran un array.
 */
function mfFilas(respuesta) {
  if (Array.isArray(respuesta)) return respuesta;
  return (respuesta && Array.isArray(respuesta.filas)) ? respuesta.filas : [];
}

/**
 * El backend responde algunos errores genéricos como texto en español sin
 * código `fin.*`. Mostrar `error.message` tal cual dejaba español dentro de la
 * interfaz en inglés. Preferimos el mapa global (tError) cuando está cargado y
 * mantenemos este mapa local para las vistas aisladas de los tests.
 */
const MF_ERRORES_BACKEND = {
  "Error interno de Mis Finanzas": "fin.error.interno",
  "No se encontró el recurso solicitado": "fin.error.no_encontrado",
  "Recurso no encontrado": "fin.error.no_encontrado",
  "La base de datos todavía no fue creada por el asistente inicial": "fin.error.sin_bd",
  "Solicitud inválida": "fin.error.solicitud",
};

function mfTraducirErrorBackend(mensaje) {
  const texto = String(mensaje || "").trim();
  if (!texto) return "";
  if (MF_ERRORES_BACKEND[texto]) return mfTraducir(MF_ERRORES_BACKEND[texto]);
  if (typeof tError === "function") {
    const traducido = tError(texto);
    if (traducido && traducido !== texto) return traducido;
  }
  return texto;
}

// Catálogo ISO 4217 mínimo. Si /finanzas/estado falla, los selectores de la
// configuración inicial siguen teniendo monedas: nunca se pinta un <select>
// vacío por un error de red o de migración.
var MF_MONEDAS_BASE = [
  { codigo: "COP", simbolo: "$", decimales: 0, agrupador: ".", decimal: ",", activa: 1 },
  { codigo: "USD", simbolo: "US$", decimales: 2, agrupador: ",", decimal: ".", activa: 1 },
  { codigo: "EUR", simbolo: "€", decimales: 2, agrupador: ".", decimal: ",", activa: 1 },
  { codigo: "MXN", simbolo: "MX$", decimales: 2, agrupador: ",", decimal: ".", activa: 1 },
  { codigo: "GBP", simbolo: "£", decimales: 2, agrupador: ",", decimal: ".", activa: 1 },
  { codigo: "BRL", simbolo: "R$", decimales: 2, agrupador: ".", decimal: ",", activa: 1 },
  { codigo: "CAD", simbolo: "C$", decimales: 2, agrupador: ",", decimal: ".", activa: 1 },
  { codigo: "CLP", simbolo: "CL$", decimales: 0, agrupador: ".", decimal: ",", activa: 1 },
  { codigo: "PEN", simbolo: "S/", decimales: 2, agrupador: ",", decimal: ".", activa: 1 },
  { codigo: "ARS", simbolo: "AR$", decimales: 2, agrupador: ",", decimal: ".", activa: 1 },
  { codigo: "JPY", simbolo: "¥", decimales: 0, agrupador: ",", decimal: ".", activa: 1 },
  { codigo: "CHF", simbolo: "CHF", decimales: 2, agrupador: "'", decimal: ".", activa: 1 },
];

const MF_REGION_MONEDA = {
  AR: "ARS", AU: "AUD", BR: "BRL", CA: "CAD", CH: "CHF", CL: "CLP", CO: "COP",
  CN: "CNY", ES: "EUR", DE: "EUR", FR: "EUR", IT: "EUR", MX: "MXN", PE: "PEN",
  GB: "GBP", JP: "JPY", US: "USD", NZ: "NZD", SE: "SEK", KR: "KRW", IN: "INR",
};

/** Región del navegador, sin red ni geolocalización: `es-CO` → `CO`. */
function mfRegionNavegador() {
  try {
    const etiquetas = [];
    if (typeof navigator !== "undefined") {
      if (Array.isArray(navigator.languages)) etiquetas.push(...navigator.languages);
      if (navigator.language) etiquetas.push(navigator.language);
    }
    for (const etiqueta of etiquetas) {
      const texto = String(etiqueta || "");
      let region = "";
      if (typeof Intl !== "undefined" && typeof Intl.Locale === "function") {
        try { region = new Intl.Locale(texto).region || ""; } catch { region = ""; }
      }
      if (!region) region = /[-_]([A-Za-z]{2})$/.exec(texto)?.[1]?.toUpperCase() || "";
      if (region) return region;
    }
  } catch { /* Sin datos de región: se conserva la moneda configurada. */ }
  return "";
}

function mfMonedaDetectada() {
  return MF_REGION_MONEDA[mfRegionNavegador()] || "";
}

/** Sólo rellena la primera vez; al reabrir el wizard respeta lo elegido. */
function mfMonedaInicial(config) {
  const actual = config.FIN_MONEDA_PRINCIPAL || "COP";
  const primeraVez = config.FIN_WIZARD === undefined
    || config.FIN_WIZARD === null || config.FIN_WIZARD === "";
  if (!primeraVez) return actual;
  const detectada = mfMonedaDetectada();
  return detectada && mfMonedas().some((m) => m.codigo === detectada) ? detectada : actual;
}

function mfMonedas() {
  const servidor = Array.isArray(mfDatos.monedas) ? mfDatos.monedas : [];
  const porCodigo = new Map(MF_MONEDAS_BASE.map((m) => [m.codigo, m]));
  for (const moneda of servidor) {
    if (moneda && moneda.codigo) {
      porCodigo.set(moneda.codigo, { ...porCodigo.get(moneda.codigo), ...moneda });
    }
  }
  return [...porCodigo.values()]
    .map((m) => ({
      ...m,
      nombre: mfTraducir(`fin.moneda.${m.codigo}.nombre`, m.nombre || m.codigo, m.nombre || m.codigo),
    }))
    .filter((m) => m.activa !== 0)
    .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo)));
}

function mfTraducir(clave, es, en) {
  const valor = typeof t === "function" ? t(clave) : clave;
  if (valor && valor !== clave) return valor;
  return typeof currentLang !== "undefined" && currentLang === "en" ? en : es;
}

function mfMonedaInfo(codigo) {
  return mfMonedas().find((m) => m.codigo === codigo)
    || { codigo: codigo || "COP", decimales: 0, agrupador: ".", decimal: ",", simbolo: "" };
}

/** Formatea unidades menores sin convertir a número: sólo operaciones con BigInt. */
function mfDinero(valor, codigo) {
  const info = mfMonedaInfo(codigo);
  const decimales = Number(info.decimales || 0);
  const negativo = String(valor).trim().startsWith("-");
  const digits = String(valor).replace(/^-/, "").replace(/[^0-9].*$/, "") || "0";
  const texto = digits.padStart(decimales + 1, "0");
  const entero = texto.slice(0, texto.length - decimales);
  const fraccion = decimales ? texto.slice(texto.length - decimales) : "";
  const agrupado = entero.replace(/\B(?=(\d{3})+(?!\d))/g, info.agrupador || ".");
  const resultado = `${negativo ? "-" : ""}${info.simbolo ? info.simbolo + " " : ""}${agrupado}`
    + (decimales ? `${info.decimal || "."}${fraccion}` : "")
    + ` ${info.codigo || codigo || ""}`;
  return resultado.trim();
}

// ------------------------------------------------------------------
// Máscaras numéricas: el usuario ve miles agrupados; la API recibe
// siempre el número canónico, sin agrupadores y con punto decimal.
// ------------------------------------------------------------------
function mfSeparadores(info) {
  return {
    decimales: Math.max(0, Number(info?.decimales) || 0),
    agrupador: info?.agrupador || ".",
    decimal: info?.decimal || ",",
  };
}

function mfNumeroPlano(valor, info) {
  const { decimales, agrupador, decimal } = mfSeparadores(info);
  const bruto = String(valor ?? "").trim();
  const signo = bruto.startsWith("-") ? "-" : "";
  const sinAgrupador = bruto.replace(/^-/, "").split(agrupador).join("");
  const texto = decimales ? sinAgrupador.replace(decimal, ".") : sinAgrupador;
  const [entero, ...resto] = texto.split(".");
  const digitos = entero.replace(/\D/g, "");
  if (!decimales) return signo + digitos;
  const fraccion = resto.join("").replace(/\D/g, "").slice(0, decimales);
  return signo + digitos + (resto.length ? "." + fraccion : "");
}

function mfMascaraNumero(valor, agrupador = ".") {
  return String(valor ?? "").replace(/\D/g, "")
    .replace(/\B(?=(\d{3})+(?!\d))/g, agrupador || ".");
}

function mfMascaraDinero(valor, info) {
  const { decimales, agrupador, decimal } = mfSeparadores(info);
  const plano = mfNumeroPlano(valor, info);
  const signo = plano.startsWith("-") ? "-" : "";
  const [entero, fraccion] = plano.replace(/^-/, "").split(".");
  const agrupado = mfMascaraNumero(entero, agrupador);
  if (!decimales || fraccion === undefined) return signo + agrupado;
  return signo + agrupado + decimal + fraccion;
}

/** Tasas tipo «1/4000» o «0.000284»: agrupa enteros sin romper decimales. */
function mfMascaraTasa(valor) {
  return String(valor ?? "").split("/").map((parte) => {
    const texto = parte.trim();
    const coincidencia = /^(\d+)([.,])(\d+)$/.exec(texto);
    const esDecimal = coincidencia && (
      coincidencia[2] === "," || coincidencia[3].length !== 3 || coincidencia[1] === "0"
    );
    return esDecimal
      ? mfMascaraNumero(coincidencia[1]) + "." + coincidencia[3]
      : mfMascaraNumero(texto);
  }).join("/");
}

function mfTasaPlana(valor) {
  return String(valor ?? "").split("/").map((parte) => {
    const texto = parte.trim();
    const coincidencia = /^(\d+)([.,])(\d+)$/.exec(texto);
    const esDecimal = coincidencia && (
      coincidencia[2] === "," || coincidencia[3].length !== 3 || coincidencia[1] === "0"
    );
    return esDecimal ? coincidencia[1] + "." + coincidencia[3] : texto.replace(/\D/g, "");
  }).join("/");
}

function mfAtributosDinero(info) {
  const separadores = mfSeparadores(info);
  return ` data-fin-mascara="dinero" data-fin-decimales="${separadores.decimales}"`
    + ` data-fin-agrupador="${esc(separadores.agrupador)}"`
    + ` data-fin-decimal="${esc(separadores.decimal)}"`;
}

function mfDatosMascara(entrada) {
  return {
    decimales: Number(entrada?.dataset?.finDecimales || 0),
    agrupador: entrada?.dataset?.finAgrupador || ".",
    decimal: entrada?.dataset?.finDecimal || ",",
  };
}

function mfMascaraSegun(entrada, valor) {
  const tipo = entrada?.dataset?.finMascara;
  if (tipo === "dinero") return mfMascaraDinero(valor, mfDatosMascara(entrada));
  if (tipo === "tasa") return mfMascaraTasa(valor);
  if (tipo === "entero") return mfMascaraNumero(valor, entrada?.dataset?.finAgrupador || ".");
  return valor === undefined || valor === null ? "" : String(valor);
}

function mfValorSegun(entrada) {
  const tipo = entrada?.dataset?.finMascara;
  const valor = entrada?.value;
  if (tipo === "dinero") return mfNumeroPlano(valor, mfDatosMascara(entrada));
  if (tipo === "tasa") return mfTasaPlana(valor);
  if (tipo === "entero") return String(valor ?? "").replace(/\D/g, "");
  return valor;
}

function mfMascaraEnVivo(entrada) {
  const valor = entrada.value;
  const formateado = mfMascaraSegun(entrada, valor);
  if (formateado === valor) return;
  const cursor = Number(entrada.selectionStart ?? valor.length);
  const digitosAntes = valor.slice(0, cursor).replace(/\D/g, "").length;
  entrada.value = formateado;
  if (typeof entrada.setSelectionRange === "function") {
    let posicion = 0;
    let vistos = 0;
    while (posicion < formateado.length && vistos < digitosAntes) {
      if (/\d/.test(formateado[posicion])) vistos += 1;
      posicion += 1;
    }
    entrada.setSelectionRange(posicion, posicion);
  }
}

function mfFecha(valor) {
  if (valor === null || valor === undefined || valor === "") return "—";
  const fecha = new Date(Number(valor));
  if (Number.isNaN(fecha.getTime())) return String(valor).slice(0, 10);
  return fecha.toISOString().slice(0, 10);
}

function mfHoy() {
  const fecha = new Date();
  const anio = String(fecha.getFullYear()).padStart(4, "0");
  const mes = String(fecha.getMonth() + 1).padStart(2, "0");
  const dia = String(fecha.getDate()).padStart(2, "0");
  return `${anio}-${mes}-${dia}`;
}

/** Rango mensual local seguro para activar «Personalizado» sin una consulta inválida. */
function mfPeriodoPersonalizadoInicial() {
  const fecha = new Date();
  const anio = String(fecha.getFullYear()).padStart(4, "0");
  const mes = String(fecha.getMonth() + 1).padStart(2, "0");
  return { desde: `${anio}-${mes}-01`, hasta: mfHoy() };
}

function mfOpciones(lista, seleccionado, etiqueta, valor, vacio) {
  const nombre = etiqueta || ((x) => x.nombre);
  const clave = valor || ((x) => x.id);
  const opcionVacia = vacio === undefined ? "—" : vacio;
  return `<option value="">${esc(opcionVacia)}</option>` + (lista || []).map((item) => {
    const v = String(clave(item));
    return `<option value="${esc(v)}"${String(seleccionado ?? "") === v ? " selected" : ""}>${esc(nombre(item))}</option>`;
  }).join("");
}

function mfMonedasOpciones(seleccionado) {
  return mfMonedas().map((m) => (
    `<option value="${esc(m.codigo)}"${m.codigo === seleccionado ? " selected" : ""}>${esc(m.codigo)} — ${esc(m.nombre)}</option>`
  )).join("");
}

var MF_PERIODOS = [
  ["este_mes", "fin.periodo.este_mes"],
  ["mes_anterior", "fin.periodo.mes_anterior"],
  ["ultimos_30_dias", "fin.periodo.ultimos_30_dias"],
  ["ultimos_3_meses", "fin.periodo.ultimos_3_meses"],
  ["ultimos_6_meses", "fin.periodo.ultimos_6_meses"],
  ["ultimos_12_meses", "fin.periodo.ultimos_12_meses"],
  ["este_anio", "fin.periodo.este_anio"],
  ["personalizado", "fin.periodo.personalizado"],
];

function mfPeriodoOpciones() {
  return MF_PERIODOS.map(([id, clave]) => (
    `<option value="${id}"${mfEstado.periodo === id ? " selected" : ""}>${esc(mfTraducir(clave))}</option>`
  )).join("");
}

function mfPeriodoEtiqueta() {
  const actual = MF_PERIODOS.find(([id]) => id === mfEstado.periodo);
  return actual ? mfTraducir(actual[1]) : mfTraducir("fin.periodo");
}

function mfQueryFiltros() {
  const q = new URLSearchParams();
  if (mfEstado.periodo !== "personalizado") {
    q.set("periodo", mfEstado.periodo);
  } else {
    // El backend ya recibe el rango explícito; enviar además
    // «periodo=personalizado» intenta resolver un rango sin objeto anidado.
    if (mfEstado.desde) q.set("desde", mfEstado.desde);
    if (mfEstado.hasta) q.set("hasta", mfEstado.hasta);
  }
  if (mfEstado.texto) q.set("texto", mfEstado.texto);
  if (mfEstado.tipo) q.set("tipo", mfEstado.tipo);
  if (mfEstado.estadoFiltro) q.set("estado", mfEstado.estadoFiltro);
  if (mfEstado.cuenta) q.set("cuenta_id", mfEstado.cuenta);
  return q.toString();
}

function mfBarra(datos, campo, etiqueta, color) {
  const filas = (datos || []).slice(0, 8);
  if (!filas.length) {
    return `<p class="fin-vacio">${esc(mfTraducir("fin.vacio.datos_periodo"))}</p>`;
  }
  const max = Math.max(...filas.map((f) => Math.abs(Number(f[campo]) || 0)), 1);
  return `<div class="fin-barras" role="list" aria-label="${esc(etiqueta)}">` + filas.map((f) => {
    const alto = Math.max(2, Math.round(Math.abs(Number(f[campo]) || 0) / max * 100));
    const nombre = f.categoria || f.periodo || f.moneda || "#";
    const importe = mfDinero(f[campo], mfDatos.estado?.monedaPrincipal || "COP");
    return `<div class="fin-barra" role="listitem" aria-label="${esc(`${nombre}: ${importe}`)}">
      <div class="fin-barra-pista"><span style="width:${alto}%;background:${esc(color || "var(--brand-500)")}"></span></div>
      <small title="${esc(nombre)}">${esc(String(nombre).slice(0, 14))}</small>
      <span class="fin-barra-valor">${esc(importe)}</span>
    </div>`;
  }).join("") + `</div>`;
}

/** Texto breve que explica para qué sirve cada sección: sólo clave i18n. */
function mfAyudaHtml(clave) {
  return `<p class="fin-ayuda">${esc(mfTraducir(clave))}</p>`;
}

/** Estado vacío con una salida real: nunca una caja Dead-end sin contexto. */
function mfEstadoVacioHtml(titulo, detalle, icono = "inbox", accion = "") {
  return `<div class="fin-vacio-estado">
    <span class="fin-vacio-icono" aria-hidden="true">${icon(icono, 'class="fin-icono"')}</span>
    <span class="fin-vacio-copy"><strong>${esc(titulo)}</strong>${detalle ? `<small>${esc(detalle)}</small>` : ""}</span>
    ${accion || ""}
  </div>`;
}

/** Los formularios sólo ofrecen categorías activas; archivar no borra historial. */
function mfCategoriasActivas() {
  return (mfDatos.categorias || []).filter((c) => c.estado !== "archivada");
}

/** Un gasto (o pago de deuda) sólo ve categorías de gasto; un ingreso, de ingreso. */
function mfCategoriasParaTipo(tipo) {
  const esperado = tipo === "ingreso" ? "ingreso" : "gasto";
  return mfCategoriasActivas().filter((c) => c.tipo === esperado);
}

function mfOpcionesCategoria(tipo, seleccionado = "") {
  return mfOpciones(mfCategoriasParaTipo(tipo), seleccionado, (c) => c.nombre);
}

/**
 * Gráfica de líneas SVG con datos reales de `reportes.evolucion`.
 * No hay librerías externas: la tabla incluida hace la serie accesible y
 * el estado vacío nunca inventa ceros cuando no hay movimientos.
 */
function mfLineasHtml(serie, opciones = {}) {
  const moneda = opciones.moneda || mfDatos.estado?.monedaInformes || "COP";
  const id = String(opciones.id || "lineas").replace(/[^A-Za-z0-9_-]/g, "");
  const filas = (serie || []).filter((f) => Number(f?.ingresos) || Number(f?.gastos));
  if (!filas.length) {
    return `<p class="fin-vacio">${esc(mfTraducir("fin.grafica.vacio"))}</p>`;
  }
  const ancho = 720;
  const alto = 260;
  const izquierda = 12;
  const derecha = 12;
  const arriba = 16;
  const abajo = 32;
  const area = ancho - izquierda - derecha;
  const alturaGrafica = alto - arriba - abajo;
  const maximo = Math.max(...filas.map((f) => Math.max(Number(f.ingresos) || 0, Number(f.gastos) || 0)), 1);
  const posicion = (indice) => filas.length === 1
    ? izquierda + area / 2
    : izquierda + (indice * area) / (filas.length - 1);
  const alturaDe = (valor) => arriba + alturaGrafica
    - ((Number(valor) || 0) / maximo) * alturaGrafica;
  const puntosDe = (campo) => filas.map((f, i) => `${posicion(i).toFixed(1)},${alturaDe(f[campo]).toFixed(1)}`).join(" ");
  const etiquetaIngresos = mfTraducir("fin.grafica.ingresos");
  const etiquetaGastos = mfTraducir("fin.grafica.gastos");
  const titulo = opciones.titulo || mfTraducir("fin.grafica.ingresos_gastos");
  const descripcion = mfTraducir("fin.grafica.descripcion");
  const pasoEtiquetas = filas.length > 6 ? 2 : 1;
  return `<figure class="fin-grafica-lineas">
    <figcaption>${esc(titulo)}</figcaption>
    <div class="fin-grafica-leyenda" aria-hidden="true">
      <span><i class="fin-punto-ingresos"></i>${esc(etiquetaIngresos)}</span>
      <span><i class="fin-punto-gastos"></i>${esc(etiquetaGastos)}</span>
    </div>
    <svg class="fin-grafica-svg" viewBox="0 0 ${ancho} ${alto}" preserveAspectRatio="none" role="img" aria-labelledby="fin-grafica-${id}-titulo fin-grafica-${id}-desc">
      <title id="fin-grafica-${id}-titulo">${esc(titulo)}</title>
      <desc id="fin-grafica-${id}-desc">${esc(descripcion)}</desc>
      ${[0, 0.5, 1].map((fraccion) => {
        const y = arriba + alturaGrafica - fraccion * alturaGrafica;
        return `<line class="fin-grafica-rejilla" x1="${izquierda}" y1="${y.toFixed(1)}" x2="${ancho - derecha}" y2="${y.toFixed(1)}"></line>`;
      }).join("")}
      <polyline class="fin-linea-ingresos" points="${puntosDe("ingresos")}"></polyline>
      <polyline class="fin-linea-gastos" points="${puntosDe("gastos")}"></polyline>
      ${filas.map((f, i) => {
        const x = posicion(i).toFixed(1);
        return `<circle class="fin-punto-serie is-ingresos" cx="${x}" cy="${alturaDe(f.ingresos).toFixed(1)}" r="4"><title>${esc(f.periodo)} · ${esc(etiquetaIngresos)}: ${esc(mfDinero(f.ingresos, moneda))}</title></circle>`
          + `<circle class="fin-punto-serie is-gastos" cx="${x}" cy="${alturaDe(f.gastos).toFixed(1)}" r="4"><title>${esc(f.periodo)} · ${esc(etiquetaGastos)}: ${esc(mfDinero(f.gastos, moneda))}</title></circle>`
          + (i % pasoEtiquetas === 0 || i === filas.length - 1
            ? `<text class="fin-grafica-etiqueta" x="${x}" y="${alto - 10}" text-anchor="middle">${esc(String(f.periodo).slice(5))}</text>`
            : "");
      }).join("")}
    </svg>
    <details class="fin-grafica-datos">
      <summary>${esc(mfTraducir("fin.grafica.tabla"))}</summary>
      <div class="fin-tabla-wrap" tabindex="0" role="region" aria-label="${esc(mfTraducir("fin.grafica.tabla_aria"))}"><table class="fin-tabla fin-tabla-datos">
        <thead><tr><th scope="col">${esc(mfTraducir("fin.mes"))}</th><th scope="col">${esc(etiquetaIngresos)}</th><th scope="col">${esc(etiquetaGastos)}</th></tr></thead>
        <tbody>${filas.map((f) => `<tr><td>${esc(f.periodo)}</td><td class="fin-num is-ingreso">${esc(mfDinero(f.ingresos, moneda))}</td><td class="fin-num is-gasto">${esc(mfDinero(f.gastos, moneda))}</td></tr>`).join("")}</tbody>
      </table></div>
    </details>
  </figure>`;
}

// ------------------------------------------------------------------
// Gráfica de flujo (ingresos vs gastos) con escala y zoom.
// Agrupa en el navegador los movimientos reales; no inventa datos.
// ------------------------------------------------------------------
var MF_GRAFICA_VENTANAS = {
  hora: [6, 12, 24, 48],
  dia: [7, 14, 30, 60, 90],
  mes: [3, 6, 12, 24],
  anio: [3, 5, 10],
};
var MF_GRAFICA_ESCALAS = [
  ["hora", "fin.grafica.horas"],
  ["dia", "fin.grafica.dias"],
  ["mes", "fin.grafica.meses"],
  ["anio", "fin.grafica.anios"],
];

/** Trae hasta cinco años de movimientos, página a página, sin filtros de la vista. */
async function mfCargarSerieMovimientos() {
  const hoy = new Date();
  const desde = `${String(hoy.getFullYear() - 5).padStart(4, "0")}-01-01`;
  const filas = [];
  const tamano = 200;
  try {
    for (let pagina = 1; pagina <= 25; pagina += 1) {
      const q = `desde=${desde}&hasta=${mfHoy()}&pagina=${pagina}&tamano=${tamano}`;
      const respuesta = await api(`/finanzas/movimientos?${q}`);
      const lote = respuesta?.filas || [];
      filas.push(...lote);
      if (!lote.length || filas.length >= Number(respuesta?.total || 0)) break;
    }
  } catch {
    // Sin serie la gráfica muestra su estado vacío; el resto del resumen sigue.
  }
  return filas;
}

function mfGraficaMovimientos() {
  const moneda = mfDatos.resumen?.monedaInformes || mfDatos.resumen?.moneda || "COP";
  const lista = [];
  (mfDatos.serieMovimientos || []).forEach((f) => {
    const t = Number(f.fecha);
    if (!Number.isFinite(t)) return;
    const importe = Number(f.equivalente ?? f.importe);
    if (!Number.isFinite(importe)) return;
    if (f.tipo === "ingreso" && (f.estado === "recibido" || f.estado === "pagado")) lista.push({ t, ingreso: importe, gasto: 0 });
    else if ((f.tipo === "gasto" || f.tipo === "pago_deuda") && f.estado === "pagado") lista.push({ t, ingreso: 0, gasto: importe });
  });
  return { lista, moneda };
}

function mfInicioTramo(t, escala) {
  const d = new Date(t);
  // Las claves de tramo son medianoche UTC del día/mes/año LOCAL. Usar los
  // getters UTC hacía que un movimiento de "hoy" cayera en el tramo de ayer
  // (o mañana) según la zona horaria y desapareciera de la gráfica.
  if (escala === "hora") { d.setMinutes(0, 0, 0); return d.getTime(); }
  if (escala === "dia") return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  if (escala === "mes") return Date.UTC(d.getFullYear(), d.getMonth(), 1);
  return Date.UTC(d.getFullYear(), 0, 1);
}

function mfTramoAnterior(inicio, escala, n) {
  const d = new Date(inicio);
  if (escala === "hora") return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() - n).getTime();
  if (escala === "dia") return inicio - n * 86400000;
  if (escala === "mes") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1);
  return Date.UTC(d.getUTCFullYear() - n, 0, 1);
}

function mfEtiquetaTramo(inicio, escala, completa) {
  const idioma = typeof currentLang !== "undefined" && currentLang === "en" ? "en" : "es";
  const d = new Date(inicio);
  const f = (opciones, utc = true) => new Intl.DateTimeFormat(idioma, utc ? { ...opciones, timeZone: "UTC" } : opciones).format(d);
  if (escala === "hora") return completa ? f({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }, false) : f({ hour: "2-digit", minute: "2-digit" }, false);
  if (escala === "dia") return f(completa ? { day: "numeric", month: "short", year: "numeric" } : { day: "numeric", month: "short" });
  if (escala === "mes") return f(completa ? { month: "long", year: "numeric" } : { month: "short", year: "2-digit" });
  return f({ year: "numeric" });
}

function mfCompacto(unidadesMenores, moneda) {
  const decimales = Number(mfMonedaInfo(moneda).decimales || 0);
  const idioma = typeof currentLang !== "undefined" && currentLang === "en" ? "en" : "es";
  return new Intl.NumberFormat(idioma, { notation: "compact", maximumFractionDigits: 1 })
    .format(unidadesMenores / (10 ** decimales));
}

function mfGraficaFlujoHtml() {
  const { lista, moneda } = mfGraficaMovimientos();
  const hayHora = lista.some((m) => m.t % 86400000 !== 0);
  let escala = mfEstado.graficaEscala;
  if (escala === "hora" && !hayHora) escala = "dia";
  const ventanas = MF_GRAFICA_VENTANAS[escala];
  const nivel = Math.min(Math.max(mfEstado.graficaZoom[escala] ?? 0, 0), ventanas.length - 1);
  const cantidad = ventanas[nivel];
  const desplazo = Math.max(0, mfEstado.graficaDesplazo);
  const ahora = mfInicioTramo(Date.now(), escala);
  const tramos = [];
  for (let i = cantidad - 1; i >= 0; i -= 1) {
    tramos.push({ inicio: mfTramoAnterior(ahora, escala, i + desplazo * cantidad), ingresos: 0, gastos: 0 });
  }
  const indice = new Map(tramos.map((t, i) => [t.inicio, i]));
  lista.forEach((m) => {
    const i = indice.get(mfInicioTramo(m.t, escala));
    if (i !== undefined) { tramos[i].ingresos += m.ingreso; tramos[i].gastos += m.gasto; }
  });
  const hayDatos = tramos.some((t) => t.ingresos || t.gastos);
  const maximo = Math.max(...tramos.flatMap((t) => [t.ingresos, t.gastos]), 1);
  const ancho = 600;
  const alto = 200;
  const n = tramos.length;
  const paso = n > 1 ? ancho / (n - 1) : 0;
  const x = (i) => (n > 1 ? i * paso : ancho / 2);
  const y = (v) => alto - (v / maximo) * alto;
  const puntos = (campo) => tramos.map((t, i) => `${x(i).toFixed(1)},${y(t[campo]).toFixed(1)}`).join(" ");
  const nIngresos = mfTraducir("fin.grafica.ingresos");
  const nGastos = mfTraducir("fin.grafica.gastos");
  const rango = `${mfEtiquetaTramo(tramos[0].inicio, escala, true)} – ${mfEtiquetaTramo(tramos[n - 1].inicio, escala, true)}`;
  const banda = n > 1 ? paso : ancho;
  const zonas = tramos.map((t, i) => {
    const izq = n > 1 ? Math.max(0, x(i) - banda / 2) : 0;
    const dato = `${mfEtiquetaTramo(t.inicio, escala, true)} · ${nIngresos}: ${mfDinero(Math.round(t.ingresos), moneda)} · ${nGastos}: ${mfDinero(Math.round(t.gastos), moneda)}`;
    return `<rect class="fin-flujo-zona" x="${izq.toFixed(1)}" y="0" width="${banda.toFixed(1)}" height="${alto}"><title>${esc(dato)}</title></rect>`;
  }).join("");
  // Puntos de tamaño fijo: un trazo de largo cero con extremo redondo no se deforma.
  const dots = (campo, clase) => (n > 31 ? "" : tramos.map((t, i) => `<path class="fin-flujo-punto ${clase}" d="M${x(i).toFixed(1)} ${y(t[campo]).toFixed(1)}h0"></path>`).join(""));
  const marcas = Math.min(n, 6);
  const etiquetasX = Array.from({ length: marcas }, (_, k) => (marcas > 1 ? Math.round((k * (n - 1)) / (marcas - 1)) : 0))
    .filter((v, i, a) => a.indexOf(v) === i)
    .map((i) => `<span style="left:${(x(i) / ancho * 100).toFixed(2)}%">${esc(mfEtiquetaTramo(tramos[i].inicio, escala, false))}</span>`).join("");
  const fracciones = [1, 0.75, 0.5, 0.25, 0];
  const etiquetasY = fracciones.map((f) => `<span style="top:${((1 - f) * 100).toFixed(0)}%">${esc(mfCompacto(maximo * f, moneda))}</span>`).join("");
  const rejilla = fracciones.map((f) => `<line class="fin-grafica-rejilla" x1="0" x2="${ancho}" y1="${(alto - f * alto).toFixed(1)}" y2="${(alto - f * alto).toFixed(1)}"></line>`).join("");
  const botonEscala = MF_GRAFICA_ESCALAS.map(([id, clave]) => {
    const bloqueada = id === "hora" && !hayHora;
    return `<button type="button" class="fin-flujo-escala${id === escala ? " is-activo" : ""}" data-fin-action="grafica-escala" data-escala="${id}" aria-pressed="${id === escala}"${bloqueada ? ` disabled title="${esc(mfTraducir("fin.grafica.sin_hora"))}"` : ""}>${esc(mfTraducir(clave))}</button>`;
  }).join("");
  const control = (accion, dir, icono, texto, bloqueado) => `<button type="button" class="fin-flujo-control" data-fin-action="${accion}" data-dir="${dir}" aria-label="${esc(texto)}" title="${esc(texto)}"${bloqueado ? " disabled" : ""}>${icono}</button>`;
  const cuerpo = hayDatos
    ? `<div class="fin-flujo-plano">
        <div class="fin-flujo-y" aria-hidden="true">${etiquetasY}</div>
        <svg class="fin-flujo-svg" viewBox="0 0 ${ancho} ${alto}" preserveAspectRatio="none" role="img" aria-label="${esc(`${nIngresos} / ${nGastos} · ${rango}`)}">
          ${rejilla}
          <polyline class="fin-flujo-linea is-ingresos" points="${puntos("ingresos")}"></polyline>
          <polyline class="fin-flujo-linea is-gastos" points="${puntos("gastos")}"></polyline>
          ${dots("ingresos", "is-ingresos")}${dots("gastos", "is-gastos")}
          ${zonas}
        </svg>
        <div class="fin-flujo-x" aria-hidden="true">${etiquetasX}</div>
      </div>`
    : `<p class="fin-flujo-vacio">${esc(lista.length
      ? mfTraducir("fin.grafica.sin_tramo")
      : mfTraducir("fin.grafica.sin_datos"))}</p>`;
  return `<section class="fin-bloque fin-flujo-card" aria-label="${esc(mfTraducir("fin.grafica.titulo"))}">
    <header class="fin-bloque-head">
      <div class="fin-flujo-titulo">
        <h3>${esc(mfTraducir("fin.grafica.titulo"))}</h3>
        <p class="fin-bloque-subtitulo">${esc(rango)}</p>
      </div>
      <div class="fin-flujo-meta" aria-hidden="true">
        <span class="fin-flujo-leyenda"><i class="fin-punto-ingresos"></i>${esc(nIngresos)}</span>
        <span class="fin-flujo-leyenda"><i class="fin-flujo-punto-gastos"></i>${esc(nGastos)}</span>
      </div>
    </header>
    <div class="fin-bloque-body">
      <div class="fin-flujo-barra">
        <div class="fin-flujo-escalas" role="group" aria-label="${esc(mfTraducir("fin.grafica.escala"))}">${botonEscala}</div>
        <div class="fin-flujo-controles" role="group" aria-label="${esc(mfTraducir("fin.grafica.zoom"))}">
          ${control("grafica-mover", "-1", "‹", mfTraducir("fin.grafica.anterior"))}
          ${control("grafica-mover", "1", "›", mfTraducir("fin.grafica.siguiente"), desplazo === 0)}
          ${control("grafica-zoom", "out", "−", mfTraducir("fin.grafica.alejar"), nivel >= ventanas.length - 1)}
          ${control("grafica-zoom", "in", "+", mfTraducir("fin.grafica.acercar"), nivel <= 0)}
        </div>
      </div>
      ${cuerpo}
    </div>
  </section>`;
}

/** Porcentaje ya hecho sobre (hecho + pendiente). Solo para dibujar la barra. */
function mfPorcentajeAvance(hecho, pendiente) {
  const a = Number(hecho) || 0;
  const b = Number(pendiente) || 0;
  return a + b > 0 ? Math.round((a / (a + b)) * 100) : 0;
}

/** Entra / Sale / Neto del período, con lo que falta por recibir o pagar. */
function mfEntradasSalidasHtml(totales, moneda) {
  const neto = totales.balanceNeto ?? 0;
  const negativo = String(neto).trim().startsWith("-");
  const tarjeta = (clase, signo, etiqueta, valor, extra) => `<article class="fin-es-card ${clase}">
    <span class="fin-es-etiqueta"><i aria-hidden="true">${signo}</i>${esc(etiqueta)}</span>
    <strong class="fin-es-valor">${esc(valor)}</strong>
    ${extra}
  </article>`;
  return `<section class="fin-es" aria-label="${esc(mfTraducir("fin.es.titulo"))}">
    ${tarjeta("is-entra", "↓", mfTraducir("fin.es.entra"), mfDinero(totales.ingresosRecibidos || 0, moneda), `
      ${mfProgreso(mfPorcentajeAvance(totales.ingresosRecibidos, totales.ingresosEsperados), mfTraducir("fin.es.recibido"))}
      <small>${esc(mfTraducir("fin.es.por_recibir"))}: ${esc(mfDinero(totales.ingresosEsperados || 0, moneda))}</small>`)}
    ${tarjeta("is-sale", "↑", mfTraducir("fin.es.sale"), mfDinero(totales.gastosPagados || 0, moneda), `
      ${mfProgreso(mfPorcentajeAvance(totales.gastosPagados, totales.gastosPendientes), mfTraducir("fin.es.pagado"))}
      <small>${esc(mfTraducir("fin.es.por_pagar"))}: ${esc(mfDinero(totales.gastosPendientes || 0, moneda))}</small>`)}
    ${tarjeta(`is-neto${negativo ? " is-negativo" : ""}`, "=", mfTraducir("fin.resumen.neto"), mfDinero(neto, moneda), `
      <small>${esc(mfTraducir("fin.es.neto_detalle"))} · ${esc(mfPeriodoEtiqueta())}</small>`)}
  </section>`;
}

/** Próximos cobros y pagos con fecha: responde «cuándo» entra o sale el dinero. */
function mfProximosMovimientosHtml(moneda) {
  const titulo = mfTraducir("fin.proximos_movimientos");
  const idioma = typeof currentLang !== "undefined" && currentLang === "en" ? "en" : "es";
  const hoy = new Date();
  const base = Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const items = (mfDatos.ocurrencias || [])
    .filter((o) => !["pagado", "cancelado", "anulado"].includes(o.estado_calculado))
    .map((o) => ({ o, t: Number(o.vencimiento) }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t)
    .slice(0, 6);
  if (!items.length) {
    return mfBloque(titulo, mfEstadoVacioHtml(
      mfTraducir("fin.proximos.vacio"),
      mfTraducir("fin.proximos.vacio_detalle"),
      "calendarDays",
    ));
  }
  const filas = items.map(({ o, t }) => {
    const dias = Math.round((t - base) / 86400000);
    const cuando = dias === 0 ? mfTraducir("fin.hoy")
      : dias === 1 ? mfTraducir("fin.manana")
        : dias > 1 ? `${mfTraducir("fin.en")} ${dias} ${mfTraducir("fin.dias")}`
          : `${mfTraducir("fin.vencido_hace")} ${-dias} ${mfTraducir("fin.dias")}`;
    const fecha = new Date(t);
    const mes = new Intl.DateTimeFormat(idioma, { month: "short", timeZone: "UTC" }).format(fecha);
    const entra = o.tipo === "ingreso";
    return `<li class="fin-prox-item${dias < 0 ? " is-vencido" : ""}">
      <span class="fin-prox-fecha" aria-hidden="true"><strong>${fecha.getUTCDate()}</strong><small>${esc(mes)}</small></span>
      <span class="fin-prox-cuerpo"><strong>${esc(o.nombre)}</strong><small>${esc(cuando)}</small></span>
      <span class="fin-prox-importe ${entra ? "is-ingreso" : "is-gasto"}">${entra ? "+" : "−"}${esc(mfDinero(o.importe_real ?? o.importe_estimado ?? 0, o.moneda || moneda))}</span>
      <button type="button" class="btn btn-outline btn-xs" data-fin-action="pagar" data-id="${esc(o.id)}">${esc(entra ? mfTraducir("fin.recibir") : mfTraducir("fin.pagar"))}</button>
    </li>`;
  }).join("");
  return mfBloque(titulo, `<ul class="fin-prox">${filas}</ul>`,
    `<button type="button" class="btn btn-ghost btn-xs" data-fin-action="tab" data-tab="recurrentes">${esc(mfTraducir("fin.ver_todos"))}</button>`);
}

function mfTarjeta(label, valor, tono, icono, accion) {
  const nombre = icono || "info";
  return `<div class="fin-metrica${tono ? ` is-${esc(tono)}` : ""}">
    <span class="fin-metrica-icono" aria-hidden="true">${icon(nombre, 'class="fin-icono"')}</span>
    <span class="fin-metrica-cuerpo"><span>${esc(label)}${accion ? `<span class="fin-metrica-accion">${accion}</span>` : ""}</span><strong>${esc(valor)}</strong></span>
  </div>`;
}

/** Clases cerradas: el tipo viene de la API y nunca se interpola sin filtrar. */
function mfClaseImporte(tipo) {
  if (tipo === "ingreso") return "is-ingreso";
  if (tipo === "gasto" || tipo === "pago_deuda") return "is-gasto";
  return "is-neutro";
}

function mfClaseEstado(estado) {
  if (estado === "recibido" || estado === "pagado") return "is-pagado";
  if (estado === "esperado" || estado === "pendiente" || estado === "proximo") return "is-pendiente";
  if (estado === "vencido" || estado === "anulado" || estado === "cancelado") return "is-vencido";
  return "";
}

function mfProgreso(valor, contexto) {
  const pct = Math.max(0, Math.min(100, Number(valor) || 0));
  const etiqueta = contexto
    ? `${contexto}: ${pct}%`
    : `${mfTraducir("fin.progreso")}: ${pct}%`;
  return `<progress class="fin-progreso" max="100" value="${pct}" aria-label="${esc(etiqueta)}"></progress>`;
}

function mfEstadoTexto(estado) {
  const claves = {
    recibido: "fin.estado.recibido",
    esperado: "fin.estado.esperado",
    pagado: "fin.estado.pagado",
    pendiente: "fin.estado.pendiente",
    proximo: "fin.estado.proximo",
    vencido: "fin.estado.vencido",
    anulado: "fin.estado.anulado",
    cancelado: "fin.estado.cancelado",
  };
  const clave = claves[estado];
  return esc(clave ? mfTraducir(clave) : String(estado || "—"));
}

function mfEtiquetaTipo(tipo) {
  const claves = {
    gasto: "fin.tipo.gasto",
    ingreso: "fin.tipo.ingreso",
    transferencia: "fin.tipo.transferencia",
    conversion: "fin.tipo.conversion",
    aporte_meta: "fin.tipo.aporte_meta",
    retiro_meta: "fin.tipo.retiro_meta",
    pago_deuda: "fin.tipo.pago_deuda",
  };
  const clave = claves[tipo];
  return esc(clave ? mfTraducir(clave) : String(tipo || "—"));
}

function mfBloque(titulo, contenido, acciones) {
  return `<section class="fin-bloque">
    <header class="fin-bloque-head"><h3>${esc(titulo)}</h3>${acciones || ""}</header>
    <div class="fin-bloque-body">${contenido}</div>
  </section>`;
}

/** Disclosure nativo: se puede buscar con Ctrl+F y no necesita JS para abrir. */
function mfBloquePlegable(titulo, contenido, opciones = {}) {
  const clave = opciones.clave || "plegable";
  return `<details class="fin-bloque fin-bloque-plegable" data-fin-seccion="${esc(clave)}"${opciones.abierto ? " open" : ""}>
    <summary class="fin-bloque-head">
      <span class="fin-bloque-titulo">${esc(titulo)}</span>
      <span class="fin-bloque-chevron" aria-hidden="true"></span>
    </summary>
    <div class="fin-bloque-body">${contenido}</div>
  </details>`;
}

/** El período es un contexto global de la vista; los filtros finerros quedan debajo. */
function mfContextoHtml() {
  if (!["resumen", "movimientos", "informes"].includes(mfEstado.tab)) return "";
  return `<div class="fin-contexto">
    <div class="fin-contexto-copy">
      <span class="eyebrow">${esc(mfTraducir("fin.contexto.periodo"))}</span>
      <strong>${esc(mfPeriodoEtiqueta())}</strong>
    </div>
    <label class="fin-contexto-control">
      <span class="sr-only">${esc(mfTraducir("fin.periodo"))}</span>
      <select name="periodo" data-fin-cambio="periodo" aria-label="${esc(mfTraducir("fin.periodo"))}">${mfPeriodoOpciones()}</select>
    </label>
  </div>`;
}

function mfFiltrosHtml() {
  const activos = [mfEstado.texto, mfEstado.tipo, mfEstado.estadoFiltro, mfEstado.cuenta].filter(Boolean).length;
  return `<details class="fin-filtros" data-fin-filtros${mfEstado.filtrosAbiertos ? " open" : ""}>
    <summary class="fin-filtros-head">
      <span class="fin-icon-frame" aria-hidden="true">${icon("filter", 'class="fin-icono"')}</span>
      <span><strong>${esc(mfTraducir("fin.filtros"))}${activos ? ` <span class="fin-filtros-conteo">${activos}</span>` : ""}</strong><small>${esc(mfTraducir("fin.filtros.ayuda"))}</small></span>
    </summary>
    <form class="fin-filtros-form" data-fin-form="filtros">
      <input type="hidden" name="periodo" value="${esc(mfEstado.periodo)}">
      ${mfEstado.periodo === "personalizado" ? `
        <label>${esc(mfTraducir("fin.desde"))}<input type="date" name="desde" value="${esc(mfEstado.desde)}" required></label>
        <label>${esc(mfTraducir("fin.hasta"))}<input type="date" name="hasta" value="${esc(mfEstado.hasta)}" required></label>` : ""}
      <label>${esc(mfTraducir("fin.buscar"))}
        <input type="search" name="texto" value="${esc(mfEstado.texto)}" placeholder="${esc(mfTraducir("fin.descripcion"))}">
      </label>
      <label>${esc(mfTraducir("fin.tipo"))}
        <select name="tipo"><option value="">—</option>
          <option value="ingreso"${mfEstado.tipo === "ingreso" ? " selected" : ""}>${esc(mfTraducir("fin.tipo.ingreso"))}</option>
          <option value="gasto"${mfEstado.tipo === "gasto" ? " selected" : ""}>${esc(mfTraducir("fin.tipo.gasto"))}</option>
          <option value="transferencia"${mfEstado.tipo === "transferencia" ? " selected" : ""}>${esc(mfTraducir("fin.tipo.transferencia"))}</option>
          </select>
      </label>
      <label>${esc(mfTraducir("fin.estado"))}
        <select name="estadoFiltro"><option value="">—</option>
          <option value="recibido"${mfEstado.estadoFiltro === "recibido" ? " selected" : ""}>${esc(mfTraducir("fin.estado.recibido"))}</option>
          <option value="esperado"${mfEstado.estadoFiltro === "esperado" ? " selected" : ""}>${esc(mfTraducir("fin.estado.esperado"))}</option>
          <option value="pagado"${mfEstado.estadoFiltro === "pagado" ? " selected" : ""}>${esc(mfTraducir("fin.estado.pagado"))}</option>
          <option value="pendiente"${mfEstado.estadoFiltro === "pendiente" ? " selected" : ""}>${esc(mfTraducir("fin.estado.pendiente"))}</option>
        </select>
      </label>
      <div class="fin-campo">
        <label for="fin-filtro-cuenta">${esc(mfTraducir("fin.cuenta"))}</label>
        <select id="fin-filtro-cuenta" name="cuenta"${!(mfDatos.cuentas || []).length ? ` aria-describedby="fin-filtro-cuenta-ayuda"` : ""}><option value="">${esc(mfTraducir("fin.cuenta.todas"))}</option>${(mfDatos.cuentas || []).map((c) => `<option value="${esc(c.id)}"${String(mfEstado.cuenta) === String(c.id) ? " selected" : ""}>${esc(`${c.nombre} (${c.moneda})`)}</option>`).join("")}</select>
        ${!(mfDatos.cuentas || []).length ? `<small class="fin-ayuda-campo" id="fin-filtro-cuenta-ayuda">${esc(mfTraducir("fin.cuenta.vacia"))}</small>` : ""}
      </div>
      <div class="fin-filtros-acciones">
        <button type="button" class="btn btn-ghost btn-sm" data-fin-action="filtros-limpiar"${activos ? "" : " disabled"}>${esc(mfTraducir("fin.filtros.limpiar"))}</button>
        <button type="submit" class="btn btn-outline btn-sm">${esc(mfTraducir("fin.filtros.aplicar"))}</button>
      </div>
    </form>
  </details>`;
}

var MF_GRUPOS_5020 = ["necesidades", "deseos", "ahorro"];

function mfPct5020(config, clave, defecto) {
  const valor = Number(config?.[clave]);
  return Number.isInteger(valor) && valor >= 0 && valor <= 100 ? valor : defecto;
}

/** Convierte el importe canónico del servidor al formato local de la moneda. */
function mfConfigANumeroLocal(texto, info) {
  const decimales = Math.max(0, Number(info?.decimales) || 0);
  const bruto = String(texto ?? "0").trim();
  const [entero, fraccion = ""] = bruto.split(".");
  const digitos = (entero.match(/\d/g) || []).join("") || "0";
  if (!decimales) return digitos;
  const parte = (fraccion.match(/\d/g) || []).join("").padEnd(decimales, "0").slice(0, decimales);
  return `${digitos}${info.decimal || "."}${parte}`;
}

/** Sólo para la vista previa: el registro real se valida en el servidor. */
function mfUnidadesMenores(texto, info) {
  const decimales = Math.max(0, Number(info?.decimales) || 0);
  const plano = mfNumeroPlano(texto, info);
  const [entero = "0", fraccion = ""] = plano.split(".");
  const digitos = (entero.match(/\d/g) || []).join("") || "0";
  const parte = (fraccion.match(/\d/g) || []).join("").padEnd(decimales, "0").slice(0, decimales);
  return BigInt(`${digitos}${parte}`);
}

function mfRepartir5020(total, porcentajes) {
  const partes = {
    necesidades: (total * BigInt(porcentajes.necesidades)) / 100n,
    deseos: (total * BigInt(porcentajes.deseos)) / 100n,
    ahorro: (total * BigInt(porcentajes.ahorro)) / 100n,
  };
  const asignado = partes.necesidades + partes.deseos + partes.ahorro;
  partes.ahorro += total - asignado; // el residuo del redondeo nunca se pierde
  return partes;
}

var MF_REGLA_DEFAULT = Object.freeze({ necesidades: 50, deseos: 30, ahorro: 20 });
var MF_REGLA_CLAVES = Object.freeze({
  necesidades: "FIN_5020_NECESIDADES",
  deseos: "FIN_5020_DESEOS",
  ahorro: "FIN_5020_AHORRO",
});
var mfReglaArrastre = null;

/** Normaliza una configuración antigua o incompleta sin cambiar valores válidos. */
function mfPorcentajes5020(config) {
  const necesidades = Math.max(0, Math.min(100, mfPct5020(config, "FIN_5020_NECESIDADES", 50)));
  const deseosGuardados = Math.max(0, Math.min(100, mfPct5020(config, "FIN_5020_DESEOS", 30)));
  const deseos = Math.min(deseosGuardados, 100 - necesidades);
  const ahorro = Math.max(0, 100 - necesidades - deseos);
  return { necesidades, deseos, ahorro };
}

/**
 * Editor dinámico compartido por el wizard y por Ajustes. La barra tiene dos
 * límites: mover el primero redistribuye necesidades y ocio; mover el segundo,
 * ocio y ahorro. El tercer segmento nunca se desplaza por accidente.
 */
function mfReglaHtml(config, opciones) {
  const soloDistribucion = Boolean(opciones?.soloDistribucion);
  const porcentajes = mfPorcentajes5020(config);
  const moneda = config?.FIN_MONEDA_PRINCIPAL || mfDatos.estado?.monedaPrincipal || "COP";
  const info = mfMonedaInfo(moneda);
  const ingresoConfigurado = config?.FIN_INGRESO_MENSUAL_REFERENCIA;
  const ingresoLocal = mfConfigANumeroLocal(ingresoConfigurado || "0", info);
  const ingresos = mfUnidadesMenores(ingresoLocal, info);
  const faltaIngreso = ingresos <= 0n;
  const ingresoTexto = faltaIngreso ? "" : mfMascaraDinero(ingresoLocal, info);
  const partes = mfRepartir5020(ingresos, porcentajes);
  const etiquetas = {
    necesidades: mfTraducir("fin.regla.necesidades"),
    deseos: mfTraducir("fin.regla.deseos"),
    ahorro: mfTraducir("fin.regla.ahorro"),
  };
  const resumenImportes = faltaIngreso ? "" : MF_GRUPOS_5020
    .map((grupo) => `${etiquetas[grupo]}: ${mfDinero(partes[grupo], moneda)}`)
    .join(" · ");
  const manillaUno = mfTraducir("fin.regla.manilla.necesidades");
  const manillaDos = mfTraducir("fin.regla.manilla.deseos");
  const limiteDos = porcentajes.necesidades + porcentajes.deseos;
  return `<div class="fin-regla${soloDistribucion ? " fin-regla-compacta" : ""}" data-fin-regla data-moneda="${esc(moneda)}" data-ingresos="${ingresos}">
    <input type="hidden" name="FIN_REGLA_5020" value="1">
    ${MF_GRUPOS_5020.map((grupo) => `<input type="hidden" name="${MF_REGLA_CLAVES[grupo]}" value="${porcentajes[grupo]}" data-fin-regla-hidden="${grupo}">`).join("")}
    ${faltaIngreso ? `<label class="fin-regla-ingresos fin-regla-ingreso-pendiente">
      <span>${esc(mfTraducir("fin.regla.ingreso_pendiente"))}</span>
      <input name="FIN_INGRESO_MENSUAL_REFERENCIA" data-fin-ingresos inputmode="decimal" value="${esc(ingresoTexto)}" min="0.01" required${mfAtributosDinero(info)}>
      <small>${esc(mfTraducir("fin.regla.ingreso_pendiente_ayuda"))}</small>
    </label>` : ""}
    <p class="fin-regla-referencia"><span>${esc(mfTraducir("fin.regla.referencia"))}</span><strong data-fin-regla-total>${faltaIngreso ? "—" : esc(mfDinero(ingresos, moneda))}</strong></p>
    <div class="fin-regla-cabecera">
      <span class="fin-regla-cabecera-copy">
        <strong>${esc(mfTraducir("fin.regla.barra"))}</strong>
        <small>${esc(mfTraducir("fin.regla.arrastre"))}</small>
      </span>
      <button type="button" class="btn btn-ghost btn-xs" data-fin-action="regla-reiniciar">${icon("refresh", 'class="fin-icono"')}${esc(mfTraducir("fin.regla.reiniciar"))}</button>
    </div>
    <div class="fin-regla-barra fin-regla-barra-editor" data-fin-regla-barra role="group" aria-label="${esc(mfTraducir("fin.regla.barra"))}">
      <div class="fin-regla-segmentos">
        ${MF_GRUPOS_5020.map((grupo) => `<span class="fin-regla-seg fin-regla-${grupo}" data-seg="${grupo}" style="width:${porcentajes[grupo]}%" title="${esc(etiquetas[grupo])}: ${porcentajes[grupo]}%">
          <span class="fin-regla-seg-nombre">${esc(etiquetas[grupo])}</span>
          <strong><span data-fin-regla-valor="${grupo}">${porcentajes[grupo]}%</span></strong>
        </span>`).join("")}
      </div>
      <div class="fin-regla-manillas">
        <span class="fin-regla-asa" role="slider" tabindex="0" aria-orientation="horizontal" aria-valuemin="0" aria-valuemax="${limiteDos}" aria-valuenow="${porcentajes.necesidades}" aria-valuetext="${esc(`${etiquetas.necesidades} ${porcentajes.necesidades}%, ${etiquetas.deseos} ${porcentajes.deseos}%`)}" aria-label="${esc(manillaUno)}" data-fin-regla-manilla="1" style="left:${porcentajes.necesidades}%"></span>
        <span class="fin-regla-asa" role="slider" tabindex="0" aria-orientation="horizontal" aria-valuemin="${porcentajes.necesidades}" aria-valuemax="100" aria-valuenow="${limiteDos}" aria-valuetext="${esc(`${etiquetas.deseos} ${porcentajes.deseos}%, ${etiquetas.ahorro} ${porcentajes.ahorro}%`)}" aria-label="${esc(manillaDos)}" data-fin-regla-manilla="2" style="left:${limiteDos}%"></span>
      </div>
    </div>
    <p class="fin-regla-importes" data-fin-regla-importes>${esc(resumenImportes)}</p>
    <p class="fin-regla-ayuda">${esc(mfTraducir("fin.regla.ayuda"))}</p>
  </div>`;
}

function mfActualizarRegla(raiz) {
  if (!raiz) return;
  const moneda = raiz.dataset.moneda || "COP";
  const porcentajes = {};
  for (const grupo of MF_GRUPOS_5020) {
    porcentajes[grupo] = Number(raiz.querySelector(`[data-fin-regla-hidden="${grupo}"]`)?.value || 0);
  }
  const etiquetas = {
    necesidades: mfTraducir("fin.regla.necesidades"),
    deseos: mfTraducir("fin.regla.deseos"),
    ahorro: mfTraducir("fin.regla.ahorro"),
  };
  for (const grupo of MF_GRUPOS_5020) {
    const valor = porcentajes[grupo];
    const segmento = raiz.querySelector(`[data-seg="${grupo}"]`);
    if (segmento) {
      segmento.style.width = `${valor}%`;
      segmento.title = `${etiquetas[grupo]}: ${valor}%`;
    }
    const salida = raiz.querySelector(`[data-fin-regla-valor="${grupo}"]`);
    if (salida) salida.textContent = `${valor}%`;
  }

  const limiteDos = porcentajes.necesidades + porcentajes.deseos;
  const primera = raiz.querySelector('[data-fin-regla-manilla="1"]');
  const segunda = raiz.querySelector('[data-fin-regla-manilla="2"]');
  if (primera) {
    primera.style.left = `${porcentajes.necesidades}%`;
    primera.setAttribute("aria-valuemin", "0");
    primera.setAttribute("aria-valuemax", String(limiteDos));
    primera.setAttribute("aria-valuenow", String(porcentajes.necesidades));
    primera.setAttribute("aria-valuetext", `${etiquetas.necesidades} ${porcentajes.necesidades}%, ${etiquetas.deseos} ${porcentajes.deseos}%`);
  }
  if (segunda) {
    segunda.style.left = `${limiteDos}%`;
    segunda.setAttribute("aria-valuemin", String(porcentajes.necesidades));
    segunda.setAttribute("aria-valuemax", "100");
    segunda.setAttribute("aria-valuenow", String(limiteDos));
    segunda.setAttribute("aria-valuetext", `${etiquetas.deseos} ${porcentajes.deseos}%, ${etiquetas.ahorro} ${porcentajes.ahorro}%`);
  }

  const ingresoActual = BigInt(raiz.dataset.ingresos || "0");
  const partes = mfRepartir5020(ingresoActual, porcentajes);
  const resumen = raiz.querySelector("[data-fin-regla-importes]");
  if (resumen) {
    resumen.textContent = ingresoActual > 0n ? MF_GRUPOS_5020
      .map((grupo) => `${etiquetas[grupo]}: ${mfDinero(partes[grupo], moneda)}`)
      .join(" · ") : "";
  }
  const total = raiz.querySelector("[data-fin-regla-total]");
  if (total) total.textContent = ingresoActual > 0n ? mfDinero(ingresoActual, moneda) : "—";
  raiz.dataset.porcentajes = JSON.stringify(porcentajes);
  raiz.dataset.limites = `${porcentajes.necesidades},${limiteDos}`;
}

/** Fija un reparto válido; el servidor vuelve a validar los tres porcentajes. */
function mfFijarRegla(raiz, necesidades, deseos) {
  if (!raiz) return;
  const totalDos = Math.max(0, Math.min(100, Math.round(Number(necesidades) || 0) + Math.round(Number(deseos) || 0)));
  const needs = Math.max(0, Math.min(totalDos, Math.round(Number(necesidades) || 0)));
  const wants = Math.max(0, totalDos - needs);
  const valores = { necesidades: needs, deseos: wants, ahorro: 100 - totalDos };
  for (const grupo of MF_GRUPOS_5020) {
    const campo = raiz.querySelector(`[data-fin-regla-hidden="${grupo}"]`);
    if (campo) campo.value = String(valores[grupo]);
  }
  mfActualizarRegla(raiz);
}

/** Mover un límite conserva el tercer segmento y ajusta sus dos vecinos. */
function mfMoverRegla(raiz, manilla, valor) {
  if (!raiz) return;
  const actuales = {};
  for (const grupo of MF_GRUPOS_5020) {
    actuales[grupo] = Number(raiz.querySelector(`[data-fin-regla-hidden="${grupo}"]`)?.value || 0);
  }
  const limiteUno = actuales.necesidades;
  const limiteDos = actuales.necesidades + actuales.deseos;
  if (String(manilla) === "1") {
    const nuevo = Math.max(0, Math.min(limiteDos, Math.round(Number(valor) || 0)));
    mfFijarRegla(raiz, nuevo, limiteDos - nuevo);
  } else {
    const nuevo = Math.max(limiteUno, Math.min(100, Math.round(Number(valor) || 0)));
    mfFijarRegla(raiz, limiteUno, nuevo - limiteUno);
  }
}

function mfPosicionRegla(evento, barra) {
  const rect = barra.getBoundingClientRect();
  if (!rect.width) return 0;
  return Math.max(0, Math.min(100, ((evento.clientX - rect.left) / rect.width) * 100));
}

function mfLimitesRegla(raiz) {
  return String(raiz.dataset.limites || "50,80").split(",").map(Number);
}

function mfAlPointerDown(evento) {
  if (evento.button !== undefined && evento.button !== 0) return;
  const barra = evento.target?.closest?.("[data-fin-regla-barra]");
  if (!barra) return;
  const raiz = barra.closest("[data-fin-regla]");
  if (!raiz) return;
  evento.preventDefault();
  const posicion = mfPosicionRegla(evento, barra);
  const [limiteUno, limiteDos] = mfLimitesRegla(raiz);
  const asa = evento.target?.closest?.("[data-fin-regla-manilla]");
  let manilla = null;
  // Si los dos puntos coinciden, la dirección del arrastre decide cuál se toma.
  if (limiteUno !== limiteDos) {
    manilla = asa?.dataset?.finReglaManilla
      || (Math.abs(posicion - limiteUno) <= Math.abs(posicion - limiteDos) ? "1" : "2");
  }
  mfReglaArrastre = { raiz, barra, manilla, pointerId: evento.pointerId };
  try { barra.setPointerCapture(evento.pointerId); } catch { /* el navegador ya cerró el gesto */ }
  if (manilla) {
    mfMoverRegla(raiz, manilla, posicion);
    raiz.querySelector(`[data-fin-regla-manilla="${manilla}"]`)?.focus({ preventScroll: true });
  }
}

function mfAlPointerMove(evento) {
  if (!mfReglaArrastre || evento.pointerId !== mfReglaArrastre.pointerId) return;
  evento.preventDefault();
  const estado = mfReglaArrastre;
  const posicion = mfPosicionRegla(evento, estado.barra);
  if (!estado.manilla) {
    const [limiteUno] = mfLimitesRegla(estado.raiz);
    if (Math.round(posicion) === limiteUno) return; // todavía sin dirección
    estado.manilla = posicion > limiteUno ? "2" : "1";
    estado.raiz.querySelector(`[data-fin-regla-manilla="${estado.manilla}"]`)?.focus({ preventScroll: true });
  }
  mfMoverRegla(estado.raiz, estado.manilla, posicion);
}

function mfAlPointerFin(evento) {
  if (!mfReglaArrastre || evento.pointerId !== mfReglaArrastre.pointerId) return;
  try { mfReglaArrastre.barra.releasePointerCapture(evento.pointerId); } catch { /* ya liberado */ }
  mfReglaArrastre = null;
}

/** Teclado: flechas ±1, RePág/AvPág ±10, Inicio/Fin hasta el extremo permitido. */
function mfAlKeydownRegla(evento) {
  const asa = evento.target?.closest?.("[data-fin-regla-manilla]");
  if (!asa) return;
  const raiz = asa.closest("[data-fin-regla]");
  if (!raiz) return;
  const actual = Number(asa.getAttribute("aria-valuenow") || 0);
  const paso = {
    ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10,
  }[evento.key];
  let nuevo;
  if (paso !== undefined) nuevo = actual + paso;
  else if (evento.key === "Home") nuevo = Number(asa.getAttribute("aria-valuemin") || 0);
  else if (evento.key === "End") nuevo = Number(asa.getAttribute("aria-valuemax") || 100);
  else return;
  evento.preventDefault();
  mfMoverRegla(raiz, asa.dataset.finReglaManilla, nuevo);
}

function mfAlInput(evento) {
  const enmascarado = evento.target?.closest?.("[data-fin-mascara]");
  if (enmascarado) mfMascaraEnVivo(enmascarado);
  const ingreso = evento.target?.closest?.("[data-fin-ingresos]");
  if (ingreso) {
    const raizIngreso = ingreso.closest("[data-fin-regla]");
    if (raizIngreso) {
      raizIngreso.dataset.ingresos = mfUnidadesMenores(
        ingreso.value, mfMonedaInfo(raizIngreso.dataset.moneda),
      ).toString();
      mfActualizarRegla(raizIngreso);
    }
  }
}

// Las etiquetas enumeradas se resuelven desde el catálogo de idioma; aquí no
// se guarda ninguna copia del texto para que nuevos idiomas no exijan tocar
// esta vista.
function mfOpcionesEnumeradas(valores, seleccionado, base) {
  return valores.map((valor) => {
    const clave = `${base}.${valor}`;
    return `<option value="${valor}"${seleccionado === valor ? " selected" : ""}>`
      + `${esc(mfTraducir(clave))}</option>`;
  }).join("");
}

function mfWizardHtml() {
  const config = { ...(mfDatos.estado?.configuracion || {}), ...(mfEstado.wizardDatos || {}) };
  const paso = Number(mfEstado.wizardPaso || 1);
  if (config.FIN_WIZARD === "completado" || config.FIN_WIZARD === "omitido") return "";
  const moneda = mfMonedaInicial(config);
  const info = mfMonedaInfo(moneda);
  const traza = `<ol class="fin-wizard-traza" aria-hidden="true">${[1, 2, 3].map((n) => (
    `<li class="${n < paso ? "is-hecho" : n === paso ? "is-actual" : ""}"></li>`
  )).join("")}</ol>`;
  const pasoUno = `<div class="fin-wizard-paso">
    <label class="fin-campo">
      <span>${esc(mfTraducir("fin.moneda_principal"))}</span>
      <select name="FIN_MONEDA_PRINCIPAL" aria-describedby="fin-moneda-ayuda">${mfMonedasOpciones(moneda)}</select>
      <small class="fin-ayuda-campo" id="fin-moneda-ayuda">${esc(mfTraducir("fin.moneda_automatica_ayuda"))}</small>
    </label>
    <p class="fin-aviso-legal">${esc(mfTraducir("fin.moneda_unica"))}</p>
  </div>`;
  const pasoDos = `<div class="fin-wizard-paso fin-wizard-paso-ingresos">
    ${mfAyudaHtml("fin.paso2.ayuda")}
    <div class="fin-wizard-campos">
      <div class="fin-campo">
        <label for="fin-wizard-ingreso">${esc(mfTraducir("fin.ingreso_mensual"))}</label>
        <input id="fin-wizard-ingreso" name="FIN_INGRESO_MENSUAL_REFERENCIA" inputmode="decimal" value="${esc(mfMascaraDinero(config.FIN_INGRESO_MENSUAL_REFERENCIA || "0", info))}"${mfAtributosDinero(info)} aria-describedby="fin-ingreso-ayuda">
        <small class="fin-ayuda-campo" id="fin-ingreso-ayuda">${esc(mfTraducir("fin.ingreso_mensual_ayuda"))}</small>
      </div>
      <div class="fin-campo">
        <label for="fin-wizard-tipo-ingreso">${esc(mfTraducir("fin.tipo_ingresos"))}</label>
        <select id="fin-wizard-tipo-ingreso" name="FIN_TIPO_INGRESO" aria-describedby="fin-tipo-ingresos-ayuda">${mfOpcionesEnumeradas(
          ["fijo", "variable", "mixto"], config.FIN_TIPO_INGRESO || "fijo", "fin.tipo",
        )}</select>
        <small class="fin-ayuda-campo" id="fin-tipo-ingresos-ayuda">${esc(mfTraducir("fin.tipo_ingresos_ayuda"))}</small>
      </div>
      <div class="fin-campo">
        <label for="fin-wizard-frecuencia">${esc(mfTraducir("fin.frecuencia_ingresos"))}</label>
        <select id="fin-wizard-frecuencia" name="FIN_FRECUENCIA_PAGO" aria-describedby="fin-frecuencia-ayuda">${mfOpcionesEnumeradas(
          ["semanal", "quincenal", "mensual", "bimestral", "trimestral", "anual"],
          config.FIN_FRECUENCIA_PAGO || "mensual", "fin.frecuencia",
        )}</select>
        <small class="fin-ayuda-campo" id="fin-frecuencia-ayuda">${esc(mfTraducir("fin.frecuencia_ayuda"))}</small>
      </div>
      <div class="fin-campo">
        <label for="fin-wizard-saldo">${esc(mfTraducir("fin.saldo_actual"))}</label>
        <input id="fin-wizard-saldo" name="FIN_DINERO_DISPONIBLE" inputmode="decimal" value="${esc(mfMascaraDinero(config.FIN_DINERO_DISPONIBLE || "0", info))}"${mfAtributosDinero(info)} aria-describedby="fin-saldo-ayuda">
        <small class="fin-ayuda-campo" id="fin-saldo-ayuda">${esc(mfTraducir("fin.disponible_ayuda"))}</small>
      </div>
    </div>
  </div>`;
  const pasoTres = `<div class="fin-wizard-paso fin-wizard-paso-regla">
    <h4>${esc(mfTraducir("fin.regla.titulo"))}</h4>
    ${mfReglaHtml(config, { soloDistribucion: true })}
  </div>`;
  return `<section class="fin-wizard" aria-labelledby="fin-wizard-title">
    <div class="fin-wizard-cabecera">
      <div><span class="fin-eyebrow">${esc(mfTraducir("fin.config_inicial"))}</span>
      <h3 id="fin-wizard-title">${esc(mfTraducir("fin.wizard.titulo"))}</h3></div>
      <span class="fin-wizard-paso">${esc(mfTraducir("fin.paso"))} ${paso}/3</span>
    </div>
    ${traza}
    <form data-fin-form="wizard">
      ${paso === 1 ? pasoUno : paso === 2 ? pasoDos : pasoTres}
      <div class="fin-wizard-acciones">
        ${paso > 1 ? `<button type="button" class="btn btn-ghost btn-sm" data-fin-action="wizard-atras">${esc(mfTraducir("fin.atras"))}</button>` : ""}
        <button type="button" class="btn btn-ghost btn-sm" data-fin-action="wizard-omitir">${esc(mfTraducir("fin.omitir"))}</button>
        <button type="submit" class="btn btn-primary btn-sm">${paso === 3 ? esc(mfTraducir("fin.finalizar")) : esc(mfTraducir("fin.continuar"))}</button>
      </div>
    </form>
  </section>`;
}

function mfReferenciasHtml() {
  const config = mfDatos.estado?.configuracion || {};
  const info = mfMonedaInfo(config.FIN_MONEDA_PRINCIPAL || "COP");
  const abierto = mfEstado.referenciasAbiertas;
  const ingreso = mfDinero(config.FIN_INGRESO_MENSUAL_REFERENCIA || 0, info.codigo);
  const gasto = mfDinero(config.FIN_GASTO_MENSUAL_REFERENCIA || 0, info.codigo);
  const accion = `<button type="button" class="btn btn-ghost btn-xs" data-fin-action="referencias-toggle" aria-expanded="${abierto}"${abierto ? ` aria-controls="fin-referencias-formulario"` : ""}>${icon("pencil", 'class="fin-icono"')}${esc(mfTraducir("fin.referencias.editar"))}</button>`;
  const formulario = abierto ? `<form class="fin-formulario fin-referencias-formulario" id="fin-referencias-formulario" data-fin-form="referencias">
    ${mfAyudaHtml("fin.referencias.ayuda")}
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.ingreso_mensual"))}
        <input name="FIN_INGRESO_MENSUAL_REFERENCIA" inputmode="decimal" value="${esc(mfMascaraDinero(config.FIN_INGRESO_MENSUAL_REFERENCIA || "0", info))}"${mfAtributosDinero(info)}>
      </label>
      <label>${esc(mfTraducir("fin.gasto_mensual"))}
        <input name="FIN_GASTO_MENSUAL_REFERENCIA" inputmode="decimal" value="${esc(mfMascaraDinero(config.FIN_GASTO_MENSUAL_REFERENCIA || "0", info))}"${mfAtributosDinero(info)}>
      </label>
    </div>
    <div class="fin-wizard-acciones">
      <button type="submit" class="btn btn-primary btn-sm">${esc(mfTraducir("fin.guardar"))}</button>
      <button type="button" class="btn btn-ghost btn-sm" data-fin-action="referencias-cancelar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
    </div>
  </form>` : "";
  return `${mfBloque(mfTraducir("fin.referencias"), `
    <div class="fin-referencias-resumen">
      <span><small>${esc(mfTraducir("fin.ingreso_mensual"))}</small><strong>${esc(ingreso)}</strong></span>
      <span><small>${esc(mfTraducir("fin.gasto_mensual"))}</small><strong>${esc(gasto)}</strong></span>
    </div>
    ${formulario}`, accion)}`;
}

function mfResumenHtml() {
  const r = mfDatos.resumen;
  if (!r) return mfEstadoVacioHtml(
    mfTraducir("fin.vacio.resumen.titulo"),
    mfTraducir("fin.vacio.resumen"),
    "wallet",
    `<button type="button" class="btn btn-primary btn-sm" data-fin-action="movimiento-abrir">${icon("plus", 'class="fin-icono"')}${esc(mfTraducir("fin.nuevo_movimiento"))}</button>`,
  );

  const moneda = r.monedaInformes || r.moneda || "COP";
  const saldos = r.saldos || {};
  const totales = r.totales || {};
  const avisos = mfDatos.avisos || [];
  const recomendaciones = (mfDatos.recomendaciones?.recomendaciones || []).slice(0, 4);
  const cuentas = mfDatos.cuentas || [];
  const cantidadMovimientos = Number(totales.cantidadMovimientos || 0);
  const pasos = [];

  if (!cantidadMovimientos) {
    pasos.push({
      icono: "plus",
      titulo: mfTraducir("fin.paso.movimiento"),
      detalle: mfTraducir("fin.paso.movimiento_detalle"),
      accion: `<button type="button" class="btn btn-primary btn-sm" data-fin-action="movimiento-abrir">${esc(mfTraducir("fin.nuevo_movimiento"))}</button>`,
    });
  }
  if (!cuentas.length) {
    pasos.push({
      icono: "wallet",
      titulo: mfTraducir("fin.paso.cuenta"),
      detalle: mfTraducir("fin.paso.cuenta_detalle"),
      accion: `<button type="button" class="btn btn-outline btn-sm" data-fin-action="cuenta-abrir">${esc(mfTraducir("fin.nueva_cuenta"))}</button>`,
    });
  }
  if (avisos.length) {
    pasos.push({
      icono: "bell",
      titulo: mfTraducir("fin.paso.avisos"),
      detalle: `${avisos.length} ${avisos.length === 1 ? mfTraducir("fin.paso.avisos_detalle_uno") : mfTraducir("fin.paso.avisos_detalle_varios")}`,
      accion: `<button type="button" class="btn btn-outline btn-sm" data-fin-action="procesar-avisos">${esc(mfTraducir("fin.procesar_avisos"))}</button>`,
    });
  }

  const proximos = pasos.length
    ? `<ol class="fin-pasos">${pasos.map((paso) => `<li>
        <span class="fin-paso-icono" aria-hidden="true">${icon(paso.icono, 'class="fin-icono"')}</span>
        <span class="fin-paso-copy"><strong>${esc(paso.titulo)}</strong><small>${esc(paso.detalle)}</small></span>
        ${paso.accion}
      </li>`).join("")}</ol>`
    : mfEstadoVacioHtml(
      mfTraducir("fin.paso.al_dia"),
      mfTraducir("fin.paso.al_dia_detalle"),
      "circleCheck",
    );

  const cuentasHtml = cuentas.length
    ? `<ul class="fin-lista fin-lista-cuentas">${cuentas.map((c) => `<li>
        <span><strong>${esc(c.nombre)}</strong><small>${esc(c.moneda)}${c.tipo ? ` · ${esc(mfTraducir(`fin.cuenta_tipo.${c.tipo}`, c.tipo, c.tipo))}` : ""}</small></span>
        <strong>${esc(mfDinero((saldos.porCuenta || {})[c.id] ?? saldos[c.id] ?? 0, c.moneda))}</strong>
      </li>`).join("")}</ul>`
    : mfEstadoVacioHtml(
      mfTraducir("fin.cuentas.vacias"),
      mfTraducir("fin.cuentas.vacias_detalle"),
      "wallet",
      `<button type="button" class="btn btn-outline btn-sm" data-fin-action="cuenta-abrir">${esc(mfTraducir("fin.nueva_cuenta"))}</button>`,
    );

  const presupuestosHtml = (r.presupuestos || []).length
    ? `<ul class="fin-lista fin-lista-amplia">${r.presupuestos.map((p) => `<li>
        <span><strong>${esc(p.categoria_nombre || mfTraducir("fin.presupuesto_general"))}</strong><small>${esc(p.periodo)}</small></span>
        <span class="fin-lista-valor">${esc(mfDinero(p.gastado || 0, p.moneda))} / ${esc(mfDinero(p.limite, p.moneda))}</span>
        ${mfProgreso(p.porcentaje, p.categoria_nombre || mfTraducir("fin.presupuesto_general"))}
      </li>`).join("")}</ul>`
    : mfEstadoVacioHtml(
      mfTraducir("fin.presupuestos.vacias"),
      mfTraducir("fin.presupuestos.vacias_detalle"),
      "activity",
      `<button type="button" class="btn btn-outline btn-sm" data-fin-action="presupuesto-abrir">${esc(mfTraducir("fin.nuevo_presupuesto"))}</button>`,
    );

  const graficaCategoria = (r.graficos?.porCategoria || []).length
    ? mfBarra(r.graficos?.porCategoria, "total", mfTraducir("fin.por_categoria"), "var(--fin-gasto)")
    : mfEstadoVacioHtml(
      mfTraducir("fin.categoria.vacia"),
      mfTraducir("fin.categoria.vacia_detalle"),
      "activity",
    );

  return `<div class="fin-resumen">
    <section class="fin-snapshot" aria-labelledby="fin-snapshot-title">
      <div class="fin-snapshot-principal">
        <span class="eyebrow" id="fin-snapshot-title">${esc(mfTraducir("fin.snapshot.disponible"))}</span>
        <strong class="fin-snapshot-saldo">${esc(mfDinero(saldos.disponible || 0, moneda))}</strong>
        <p>${esc(`${mfTraducir("fin.snapshot.periodo")} · ${mfPeriodoEtiqueta()}`)}</p>
      </div>
      <dl class="fin-snapshot-stats">
        <div><dt>${esc(mfTraducir("fin.reservado"))}</dt><dd>${esc(mfDinero(saldos.reservado || 0, moneda))}</dd></div>
        <div><dt>${esc(mfTraducir("fin.comprometido"))}</dt><dd class="is-gasto">${esc(mfDinero(r.obligaciones?.comprometido || 0, moneda))}</dd></div>
        <div><dt>${esc(mfTraducir("fin.proyectado"))}</dt><dd>${esc(mfDinero(saldos.proyectado || 0, moneda))}</dd></div>
      </dl>
      <div class="fin-snapshot-acciones">
        <button type="button" class="btn btn-primary btn-sm" data-fin-action="movimiento-abrir">${icon("plus", 'class="fin-icono"')}${esc(mfTraducir("fin.nuevo_movimiento"))}</button>
        <button type="button" class="btn btn-ghost btn-sm" data-fin-action="tab" data-tab="informes">${esc(mfTraducir("fin.ver_informes"))}</button>
      </div>
    </section>

    ${mfEntradasSalidasHtml(totales, moneda)}

    ${mfGraficaFlujoHtml()}

    <div class="fin-resumen-layout">
      <div class="fin-resumen-principal">
        <div class="fin-dos-col">
          ${mfProximosMovimientosHtml(moneda)}
          ${mfBloque(mfTraducir("fin.por_categoria"), graficaCategoria)}
        </div>
        ${mfBloque(mfTraducir("fin.mas_periodo"), `
          <div class="fin-metricas fin-metricas-livianas fin-metricas-fusion">
            ${mfTarjeta(mfTraducir("fin.capacidad"), mfDinero(r.capacidad?.capacidad || 0, moneda), "bueno", "wallet")}
            ${mfTarjeta(mfTraducir("fin.internos"), mfDinero(totales.movimientosInternos || 0, moneda), "neutro", "repeat")}
          </div>`)}
        <div class="fin-dos-col">
          ${mfBloque(mfTraducir("fin.cuentas"), cuentasHtml)}
          ${mfBloque(mfTraducir("fin.presupuestos"), presupuestosHtml)}
        </div>
      </div>
      <aside class="fin-resumen-lateral">
        ${mfBloque(mfTraducir("fin.proximos_pasos"), proximos)}
        ${mfBloque(mfTraducir("fin.avisos"), avisos.length ? `<ul class="fin-lista">
          ${avisos.slice(0, 6).map((a) => `<li><span>${esc(a.titulo)}</span><span class="fin-pill ${mfClaseEstado(a.estado)}">${mfEstadoTexto(a.estado)}</span><small>${esc(mfFecha(a.creado_en))}</small></li>`).join("")}
        </ul>` : `<p class="fin-vacio">${esc(mfTraducir("fin.avisos.vacios"))}</p>`,
          `<button type="button" class="btn btn-ghost btn-xs" data-fin-action="procesar-avisos">${esc(mfTraducir("fin.procesar_avisos"))}</button>`)}
        ${mfBloque(mfTraducir("fin.recomendaciones"), recomendaciones.length ? `<ul class="fin-recomendaciones">
          ${recomendaciones.map((rec) => `<li><strong>${esc(rec.titulo)}</strong><p>${esc(rec.texto)}</p><small>${esc(rec.origen || "")}</small></li>`).join("")}
        </ul>` : `<p class="fin-vacio">${esc(mfTraducir("fin.recomendaciones.vacias"))}</p>`)}
      </aside>
    </div>

    ${mfReferenciasHtml()}
    <p class="fin-aviso-legal">${esc(mfTraducir("fin.aviso_no_asesoramiento"))}</p>
  </div>`;
}

function mfMovimientosHtml() {
  const m = mfDatos.movimientos;
  const filas = m?.filas || [];
  const moneda = mfDatos.estado?.monedaInformes || "COP";
  const neto = Number(m?.totales?.neto || 0);
  const cuentas = mfDatos.cuentas || [];
  const categorias = mfDatos.categorias || [];
  return `<div class="fin-movimientos">
    ${mfAyudaHtml("fin.movimientos.ayuda")}
    ${cuentas.length >= 2 ? `<div class="fin-acciones-secundarias"><button type="button" class="btn btn-outline btn-sm" data-fin-action="transferencia-abrir">${icon("repeat", 'class="fin-icono"')}${esc(mfTraducir("fin.transferir_accion"))}</button></div>` : ""}
    ${mfFiltrosHtml()}
    <div class="fin-metricas fin-metricas-livianas">
      ${mfTarjeta(mfTraducir("fin.resumen.registros"), String(m?.total || 0), "neutro", "list")}
      ${mfTarjeta(mfTraducir("fin.resumen.neto"), mfDinero(m?.totales?.neto || 0, moneda), neto < 0 ? "aviso" : "bueno", "wallet")}
    </div>
    ${mfBloque(mfTraducir("fin.tab.movimientos"), `
      <div class="fin-tabla-wrap" tabindex="0" role="region" aria-label="${esc(mfTraducir("fin.tab.movimientos"))}" aria-busy="${mfEstado.cargando ? "true" : "false"}">
        <table class="fin-tabla fin-tabla-apilable">
          <thead><tr><th scope="col">${esc(mfTraducir("fin.fecha"))}</th>
            <th scope="col">${esc(mfTraducir("fin.descripcion"))}</th>
            <th scope="col">${esc(mfTraducir("fin.tipo"))}</th>
            <th scope="col">${esc(mfTraducir("fin.categoria"))}</th>
            <th scope="col">${esc(mfTraducir("fin.importe"))}</th>
            <th scope="col">${esc(mfTraducir("fin.cuenta"))}</th>
            <th scope="col">${esc(mfTraducir("fin.estado"))}</th>
            <th scope="col"><span class="sr-only">${esc(mfTraducir("ui.acciones"))}</span></th></tr></thead>
          <tbody>${filas.length ? filas.map((f) => {
            const categoria = categorias.find((c) => c.id === f.categoria_id);
            const cuenta = cuentas.find((c) => c.id === f.cuenta_id);
            return `<tr data-id="${f.id}">
              <td data-label="${esc(mfTraducir("fin.fecha"))}">${esc(mfFecha(f.fecha))}</td>
              <td data-label="${esc(mfTraducir("fin.descripcion"))}"><strong>${esc(f.descripcion)}</strong>${f.notas ? `<small>${esc(String(f.notas).slice(0, 80))}</small>` : ""}</td>
              <td data-label="${esc(mfTraducir("fin.tipo"))}">${mfEtiquetaTipo(f.tipo)}</td>
              <td data-label="${esc(mfTraducir("fin.categoria"))}">${categoria ? `<span class="fin-etiqueta-categoria">${esc(categoria.nombre)}</span>` : "—"}</td>
              <td class="fin-num ${mfClaseImporte(f.tipo)}" data-label="${esc(mfTraducir("fin.importe"))}">${esc(mfDinero(f.importe, f.moneda))}${f.moneda !== moneda ? `<small>≈ ${esc(mfDinero(f.equivalente, moneda))}</small>` : ""}</td>
              <td data-label="${esc(mfTraducir("fin.cuenta"))}">${cuenta ? esc(cuenta.nombre) : `<small>${esc(mfTraducir("fin.cuenta.sin"))}</small>`}</td>
              <td data-label="${esc(mfTraducir("fin.estado"))}"><span class="fin-pill ${mfClaseEstado(f.estado)}">${mfEstadoTexto(f.estado)}</span></td>
              <td class="fin-acciones">
                ${f.estado !== "anulado" ? `<button type="button" class="btn-icon" data-fin-action="anular" data-id="${f.id}" title="${esc(mfTraducir("fin.anular"))}" aria-label="${esc(mfTraducir("fin.anular"))} · ${esc(f.descripcion)}">${icon("ban", 'class="fin-icono"')}</button>` : ""}
                ${!f.ocurrencia_id ? `<button type="button" class="btn-icon" data-fin-action="eliminar-movimiento" data-id="${f.id}" title="${esc(mfTraducir("fin.eliminar"))}" aria-label="${esc(mfTraducir("fin.eliminar"))} · ${esc(f.descripcion)}">${icon("trash", 'class="fin-icono"')}</button>` : ""}
              </td></tr>`;
          }).join("") : `<tr><td colspan="8" class="fin-vacio">${esc(mfTraducir("fin.vacio.movimientos"))}</td></tr>`}</tbody>
        </table>
      </div>
      <div class="fin-pie">
        <span>${m?.total || 0} ${esc(mfTraducir("fin.unidad_movimientos"))} · ${esc(mfDinero(m?.totales?.neto || 0, moneda))} ${esc(mfTraducir("fin.neto"))}</span>
        <span class="fin-paginacion">
          <button type="button" class="btn btn-ghost btn-xs" data-fin-action="pagina" data-pagina="${Math.max(1, (m?.pagina || 1) - 1)}" aria-label="${esc(mfTraducir("fin.pagina.anterior"))}"${(m?.pagina || 1) <= 1 ? " disabled" : ""}>←</button>
          <strong>${m?.pagina || 1} / ${m?.paginas || 1}</strong>
          <button type="button" class="btn btn-ghost btn-xs" data-fin-action="pagina" data-pagina="${Math.min(m?.paginas || 1, (m?.pagina || 1) + 1)}" aria-label="${esc(mfTraducir("fin.pagina.siguiente"))}"${(m?.pagina || 1) >= (m?.paginas || 1) ? " disabled" : ""}>→</button>
        </span>
      </div>`)}
  </div>`;
}

function mfCategoriasHtml() {
  const categorias = mfDatos.categorias || [];
  const editando = mfEstado.categoriaEditando ? categorias.find((c) => String(c.id) === String(mfEstado.categoriaEditando)) : null;
  return `<section class="fin-categorias" id="fin-categorias">
    ${mfAyudaHtml("fin.categorias.ayuda")}
    <div class="fin-tabla-wrap" tabindex="0" role="region" aria-label="${esc(mfTraducir("fin.categorias"))}"><table class="fin-tabla">
      <thead><tr><th scope="col">${esc(mfTraducir("fin.nombre"))}</th><th scope="col">${esc(mfTraducir("fin.tipo"))}</th><th scope="col">${esc(mfTraducir("fin.uso"))}</th><th scope="col">${esc(mfTraducir("fin.estado"))}</th><th scope="col"><span class="sr-only">${esc(mfTraducir("ui.acciones"))}</span></th></tr></thead>
      <tbody>${categorias.length ? categorias.map((c) => `<tr>
        <td>${esc(c.nombre)}${c.descripcion ? `<small>${esc(c.descripcion)}</small>` : ""}</td>
        <td>${esc(mfEtiquetaTipo(c.tipo))}</td>
        <td>${Number(c.usos) || 0}</td>
        <td><span class="fin-pill ${c.estado === "archivada" ? "is-anulado" : "is-pagado"}">${esc(c.estado === "archivada" ? mfTraducir("fin.estado.archivada") : mfTraducir("fin.estado.activa"))}</span></td>
        <td class="fin-acciones"><button type="button" class="btn btn-ghost btn-xs" data-fin-action="categoria-editar" data-id="${c.id}">${esc(mfTraducir("fin.editar"))}</button>
          <button type="button" class="btn btn-ghost btn-xs" data-fin-action="categoria-archivar" data-id="${c.id}">${esc(c.estado === "archivada" ? mfTraducir("fin.reactivar") : mfTraducir("fin.archivar"))}</button></td>
      </tr>`).join("") : `<tr><td colspan="5" class="fin-vacio">${esc(mfTraducir("fin.vacio.categorias"))}</td></tr>`}</tbody>
    </table></div>
    <form class="fin-formulario" data-fin-form="categoria">
      <h4>${esc(editando ? mfTraducir("fin.editar") : mfTraducir("fin.nueva_categoria"))}</h4>
      ${editando ? `<input type="hidden" name="id" value="${esc(editando.id)}">` : ""}
      <div class="fin-form-grid">
        <label>${esc(mfTraducir("fin.nombre"))}<input name="nombre" maxlength="100" value="${esc(editando?.nombre || "")}" required data-fin-dialog-focus></label>
        ${editando
          ? `<label>${esc(mfTraducir("fin.tipo"))}<span class="fin-pill">${esc(mfEtiquetaTipo(editando.tipo))}</span><input type="hidden" name="tipo" value="${esc(editando.tipo)}"></label>`
          : `<label>${esc(mfTraducir("fin.tipo"))}<select name="tipo" required><option value="">—</option>${["gasto", "ingreso"].map((v) => `<option value="${v}">${esc(mfEtiquetaTipo(v))}</option>`).join("")}</select></label>`}
        <label class="fin-campo-ancho">${esc(mfTraducir("fin.descripcion"))}<input name="descripcion" maxlength="200" value="${esc(editando?.descripcion || "")}"></label>
      </div>
      <div class="fin-form-acciones">
        ${editando ? `<button type="button" class="btn btn-ghost" data-fin-action="categoria-cancelar">${esc(mfTraducir("fin.cancelar_accion"))}</button>` : `<button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>`}
        <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.guardar"))}</button>
      </div>
    </form>
  </section>`;
}

function mfFormMovimientoHtml() {
  const principal = mfDatos.estado?.monedaPrincipal || "COP";
  const info = mfMonedaInfo(principal);
  const cuentas = mfDatos.cuentas || [];
  return `<form class="fin-formulario" id="fin-form-movimiento" data-fin-form="movimiento">
    <h4>${esc(mfTraducir("fin.nuevo_movimiento"))}</h4>
    ${mfAyudaHtml("fin.movimiento.ayuda")}
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.tipo"))}<select name="tipo" required data-fin-dialog-focus>
        <option value="gasto">${esc(mfTraducir("fin.tipo.gasto"))}</option>
        <option value="ingreso">${esc(mfTraducir("fin.tipo.ingreso"))}</option>
        <option value="pago_deuda">${esc(mfTraducir("fin.tipo.pago_deuda"))}</option>
      </select></label>
      <label>${esc(mfTraducir("fin.estado"))}<select name="estado">
        <option value="pagado">${esc(mfTraducir("fin.estado.pagado"))}</option>
        <option value="pendiente">${esc(mfTraducir("fin.estado.pendiente"))}</option>
        <option value="recibido">${esc(mfTraducir("fin.estado.recibido"))}</option>
        <option value="esperado">${esc(mfTraducir("fin.estado.esperado"))}</option>
      </select></label>
      <label>${esc(mfTraducir("fin.descripcion"))}<input name="descripcion" maxlength="300" required></label>
      <div class="fin-campo">
        <label for="fin-movimiento-importe">${esc(mfTraducir("fin.importe"))}</label>
        <input id="fin-movimiento-importe" name="importe" inputmode="decimal" required${mfAtributosDinero(info)} aria-describedby="fin-importe-ayuda">
        <small class="fin-ayuda-campo" id="fin-importe-ayuda">${esc(mfTraducir("fin.importe.ayuda"))}</small>
      </div>
      <label>${esc(mfTraducir("fin.fecha"))}<input type="date" name="fecha" value="${mfHoy()}" required></label>
      <div class="fin-campo">
        <label for="fin-movimiento-categoria">${esc(mfTraducir("fin.categoria"))}</label>
        <select id="fin-movimiento-categoria" name="categoria_id" data-fin-categoria-tipo aria-describedby="fin-categoria-ayuda">${mfOpcionesCategoria("gasto")}</select>
        <small class="fin-ayuda-campo" id="fin-categoria-ayuda">${esc(mfTraducir("fin.categoria.filtro_tipo"))}</small>
      </div>
      <div class="fin-campo">
        <label for="fin-movimiento-cuenta">${esc(mfTraducir("fin.cuenta"))}</label>
        <select id="fin-movimiento-cuenta" name="cuenta_id" aria-describedby="fin-cuenta-ayuda">${mfOpciones(cuentas, "", (c) => `${c.nombre} (${c.moneda})`, undefined, mfTraducir("fin.cuenta.opcional"))}</select>
        <small class="fin-ayuda-campo" id="fin-cuenta-ayuda">${esc(cuentas.length ? mfTraducir("fin.cuenta.ayuda") : mfTraducir("fin.cuenta.vacia"))}</small>
      </div>
      <label>${esc(mfTraducir("fin.moneda"))}<select name="moneda">${mfMonedasOpciones(principal)}</select></label>
      <div class="fin-campo">
        <label for="fin-movimiento-tasa">${esc(mfTraducir("fin.tasa.origen_destino"))}</label>
        <input id="fin-movimiento-tasa" name="tasa" inputmode="decimal" placeholder="${esc(mfTraducir("fin.tasa.placeholder"))}" data-fin-mascara="tasa" aria-describedby="fin-tasa-ayuda">
        <small class="fin-ayuda-campo" id="fin-tasa-ayuda">${esc(mfTraducir("fin.tasa.ayuda"))}</small>
      </div>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.guardar_movimiento"))}</button>
    </div>
  </form>`;
}

function mfFormTransferenciaHtml() {
  if ((mfDatos.cuentas || []).length < 2) return "";
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<form class="fin-formulario" data-fin-form="transferencia">
    <h4>${esc(mfTraducir("fin.transferir_titulo"))}</h4>
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.origen"))}<select name="cuenta_id" required data-fin-dialog-focus>${mfOpciones(mfDatos.cuentas, "", (c) => `${c.nombre} (${c.moneda})`)}</select></label>
      <label>${esc(mfTraducir("fin.destino"))}<select name="cuenta_destino_id" required>${mfOpciones(mfDatos.cuentas, "", (c) => `${c.nombre} (${c.moneda})`)}</select></label>
      <label>${esc(mfTraducir("fin.importe"))}<input name="importe" inputmode="decimal" required${mfAtributosDinero(info)}></label>
      <label>${esc(mfTraducir("fin.fecha"))}<input type="date" name="fecha" value="${mfHoy()}" required></label>
      <label>${esc(mfTraducir("fin.tasa.origen_destino"))}<input name="tasa" inputmode="decimal" placeholder="${esc(mfTraducir("fin.tasa.ratio_placeholder"))}" data-fin-mascara="tasa"></label>
      <label>${esc(mfTraducir("fin.descripcion"))}<input name="descripcion"></label>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.transferir_accion"))}</button>
    </div>
  </form>`;
}

function mfFormCuentaHtml() {
  const config = mfDatos.estado?.configuracion || {};
  const principal = config.FIN_MONEDA_PRINCIPAL || mfDatos.estado?.monedaPrincipal || "COP";
  const info = mfMonedaInfo(principal);
  return `<form class="fin-formulario fin-formulario-dialogo" data-fin-form="cuenta">
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.nombre"))}<input name="nombre" maxlength="120" required data-fin-dialog-focus></label>
      <label>${esc(mfTraducir("fin.moneda"))}<select name="moneda">${mfMonedasOpciones(principal)}</select></label>
      <label>${esc(mfTraducir("fin.tipo"))}<select name="tipo">${mfOpcionesEnumeradas(["efectivo", "banco", "digital", "inversion", "otro"], "efectivo", "fin.cuenta_tipo")}</select></label>
      <label>${esc(mfTraducir("fin.saldo_inicial"))}<input name="saldo_inicial" inputmode="decimal" value="0"${mfAtributosDinero(info)}></label>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.nueva_cuenta"))}</button>
    </div>
  </form>`;
}

function mfFormTasaHtml() {
  return `<form class="fin-formulario fin-formulario-dialogo" data-fin-form="tasa">
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.origen"))}<input name="origen" value="COP" maxlength="3" required data-fin-dialog-focus></label>
      <label>${esc(mfTraducir("fin.destino"))}<input name="destino" value="USD" maxlength="3" required></label>
      <label>${esc(mfTraducir("fin.tasa.valor"))}<input name="tasa" inputmode="decimal" placeholder="${esc(mfTraducir("fin.tasa.ratio_placeholder"))}" data-fin-mascara="tasa" required></label>
      <label>${esc(mfTraducir("fin.fecha"))}<input type="date" name="fecha" value="${mfHoy()}" required></label>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.guardar_tasa"))}</button>
    </div>
  </form>`;
}

function mfRecurrentesHtml() {
  const automaticos = mfDatos.ocurrencias || [];
  const pendientes = automaticos.filter((o) => ["pendiente", "proximo", "vencido"].includes(o.estado_calculado)).length;
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<div class="fin-recurrentes">
    <div class="fin-metricas fin-metricas-livianas fin-metricas-fusion">
      ${mfTarjeta(mfTraducir("fin.proximos_pagos"), String(automaticos.length), "neutro", "calendarDays")}
      ${mfTarjeta(mfTraducir("fin.estado.pendiente"), String(pendientes), pendientes ? "aviso" : "bueno", "clock")}
    </div>
    ${mfBloque(mfTraducir("fin.proximos_pagos"), automaticos.length ? `<div class="fin-tabla-wrap" tabindex="0" role="region" aria-label="${esc(mfTraducir("fin.proximos_pagos"))}"><table class="fin-tabla fin-tabla-apilable">
      <thead><tr><th scope="col">${esc(mfTraducir("fin.fecha"))}</th><th scope="col">${esc(mfTraducir("fin.descripcion"))}</th>
        <th scope="col">${esc(mfTraducir("fin.importe"))}</th><th scope="col">${esc(mfTraducir("fin.estado"))}</th><th scope="col"><span class="sr-only">${esc(mfTraducir("ui.acciones"))}</span></th></tr></thead>
      <tbody>${automaticos.map((o) => `<tr>
        <td data-label="${esc(mfTraducir("fin.fecha"))}">${esc(mfFecha(o.vencimiento))}</td>
        <td data-label="${esc(mfTraducir("fin.descripcion"))}"><strong>${esc(o.nombre)}</strong><small>${esc(o.periodo)}</small></td>
        <td class="fin-num" data-label="${esc(mfTraducir("fin.importe"))}">${esc(mfDinero(o.importe_real ?? o.importe_estimado, o.moneda))}</td>
        <td data-label="${esc(mfTraducir("fin.estado"))}"><span class="fin-pill ${mfClaseEstado(o.estado_calculado)}">${mfEstadoTexto(o.estado_calculado)}</span></td>
        <td class="fin-acciones">
          ${o.estado_calculado !== "pagado" ? `<button type="button" class="btn btn-outline btn-xs" data-fin-action="pagar" data-id="${o.id}">${esc(mfTraducir(o.tipo === "ingreso" ? "fin.recibir" : "fin.pagar"))}</button>` : `<button type="button" class="btn btn-ghost btn-xs" data-fin-action="corregir" data-id="${o.id}">${esc(mfTraducir("fin.corregir"))}</button>`}
          ${o.estado_calculado !== "pagado" ? `<button type="button" class="btn-icon" data-fin-action="cancelar-ocurrencia" data-id="${o.id}" title="${esc(mfTraducir("fin.cancelar_accion"))}" aria-label="${esc(mfTraducir("fin.cancelar_accion"))}">${icon("close", 'class="fin-icono"')}</button>` : ""}
        </td></tr>`).join("")}</tbody></table></div>` : `<p class="fin-vacio">${esc(mfTraducir("fin.vacio.recurrentes"))}</p>`)}
    ${mfBloque(mfTraducir("fin.recurrentes"), (mfDatos.recurrentes || []).length ? `<ul class="fin-lista">
      ${mfDatos.recurrentes.map((r) => `<li class="fin-lista-item">
        <span class="fin-item-icono" aria-hidden="true">${icon("repeat", 'class="fin-icono"')}</span>
        <span class="fin-item-cuerpo"><strong>${esc(r.nombre)}</strong><small>${esc(mfTraducir(`fin.frecuencia.${r.frecuencia}`, r.frecuencia, r.frecuencia))}</small></span>
        <span class="fin-lista-valor">${esc(mfDinero(r.importe_estimado, r.moneda))}</span>
        <span class="fin-pill ${mfClaseEstado(r.estado)}">${mfEstadoTexto(r.estado)}</span>
      </li>`).join("")}
    </ul>` : `<p class="fin-vacio">${esc(mfTraducir("fin.vacio.recurrentes"))}</p>`)}
  </div>`;
}

function mfFormRecurrenteHtml() {
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<form class="fin-formulario fin-formulario-dialogo" data-fin-form="recurrente">
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.nombre"))}<input name="nombre" required data-fin-dialog-focus></label>
      <label>${esc(mfTraducir("fin.tipo"))}<select name="tipo"><option value="gasto">${esc(mfTraducir("fin.tipo.gasto"))}</option><option value="ingreso">${esc(mfTraducir("fin.tipo.ingreso"))}</option></select></label>
      <label>${esc(mfTraducir("fin.importe_estimado"))}<input name="importe_estimado" inputmode="decimal" required${mfAtributosDinero(info)}></label>
      <label>${esc(mfTraducir("fin.frecuencia"))}<select name="frecuencia">
        ${mfOpcionesEnumeradas(["semanal", "quincenal", "mensual", "bimestral", "trimestral", "semestral", "anual", "personalizada"], "mensual", "fin.frecuencia")}
      </select></label>
      <label>${esc(mfTraducir("fin.fecha_inicio"))}<input type="date" name="fecha_inicio" value="${mfHoy()}" required></label>
      <label>${esc(mfTraducir("fin.dia_vencimiento"))}<input type="text" inputmode="numeric" name="dia" value="${new Date().getUTCDate()}" data-fin-mascara="entero"></label>
      <div class="fin-campo">
        <label for="fin-recurrente-categoria">${esc(mfTraducir("fin.categoria"))}</label>
        <select id="fin-recurrente-categoria" name="categoria_id" data-fin-categoria-tipo aria-describedby="fin-recurrente-categoria-ayuda">${mfOpcionesCategoria("gasto")}</select>
        <small class="fin-ayuda-campo" id="fin-recurrente-categoria-ayuda">${esc(mfTraducir("fin.categoria.filtro_tipo"))}</small>
      </div>
      <label>${esc(mfTraducir("fin.cuenta"))}<select name="cuenta_id">${mfOpciones(mfDatos.cuentas, "", (c) => c.nombre)}</select></label>
      <label>${esc(mfTraducir("fin.moneda"))}<select name="moneda">${mfMonedasOpciones(mfDatos.estado?.monedaPrincipal || "COP")}</select></label>
      <label>${esc(mfTraducir("fin.recordatorios"))}<input name="recordatorios" value="1,3,7"></label>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.guardar"))}</button>
    </div>
  </form>`;
}

function mfPresupuestosHtml() {
  const presupuestos = mfDatos.presupuestos || [];
  const excedidos = presupuestos.filter((p) => p.excedido).length;
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<div class="fin-presupuestos">
    ${mfAyudaHtml("fin.presupuestos.ayuda")}
    <div class="fin-metricas fin-metricas-livianas fin-metricas-fusion">
      ${mfTarjeta(mfTraducir("fin.presupuestos"), String(presupuestos.length), "neutro", "wallet")}
      ${mfTarjeta(mfTraducir("fin.excedido"), String(excedidos), excedidos ? "aviso" : "bueno", "triangleAlert")}
    </div>
    ${mfBloque(mfTraducir("fin.presupuestos"), presupuestos.length ? `<ul class="fin-lista fin-lista-amplia">
      ${presupuestos.map((p) => `<li>
        <span><strong>${esc(p.categoria_nombre || mfTraducir("fin.presupuesto_general"))}</strong> <small>${esc(p.periodo)}</small></span>
        <span class="fin-lista-valor">${esc(mfDinero(p.gastado || 0, p.moneda))} / ${esc(mfDinero(p.limite, p.moneda))} · ${esc(String(p.porcentaje ?? 0))}%</span>
        ${mfProgreso(p.porcentaje, p.categoria_nombre || mfTraducir("fin.presupuesto_general"))}
        ${p.excedido ? `<span class="fin-etiqueta-alerta">${esc(mfTraducir("fin.excedido"))}</span>` : ""}
      </li>`).join("")}</ul>` : mfEstadoVacioHtml(
        mfTraducir("fin.presupuestos.vacias"),
        mfTraducir("fin.presupuestos.vacias_detalle"),
        "activity",
        `<button type="button" class="btn btn-outline btn-sm" data-fin-action="presupuesto-abrir">${esc(mfTraducir("fin.nuevo_presupuesto"))}</button>`,
      ))}
  </div>`;
}

function mfFormPresupuestoHtml() {
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<form class="fin-formulario fin-formulario-dialogo" data-fin-form="presupuesto">
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.periodo_mes"))}<input type="month" name="periodo" value="${new Date().toISOString().slice(0, 7)}" required data-fin-dialog-focus></label>
      <label>${esc(mfTraducir("fin.categoria"))}<select name="categoria_id">${mfOpciones(mfCategoriasActivas().filter((c) => c.tipo === "gasto"), "")}</select></label>
      <label>${esc(mfTraducir("fin.limite"))}<input name="limite" inputmode="decimal" required${mfAtributosDinero(info)}></label>
      <label>${esc(mfTraducir("fin.moneda"))}<select name="moneda">${mfMonedasOpciones(mfDatos.estado?.monedaPrincipal || "COP")}</select></label>
      <label>${esc(mfTraducir("fin.umbrales"))}<input name="umbrales" value="50,75,90,100"></label>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.guardar"))}</button>
    </div>
  </form>`;
}

function mfMetasHtml() {
  const metas = mfDatos.metas || [];
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<div class="fin-metas">
    ${mfAyudaHtml("fin.metas.ayuda")}
    <div class="fin-metricas fin-metricas-livianas fin-metricas-fusion">
      ${mfTarjeta(mfTraducir("fin.metas"), String(metas.length), "bueno", "archive")}
      ${mfTarjeta(mfTraducir("fin.objetivo"), String(metas.filter((m) => Number(m.objetivo) > 0).length), "neutro", "circleCheck")}
    </div>
    ${mfBloque(mfTraducir("fin.metas"), metas.length ? `<ul class="fin-lista fin-lista-amplia">
      ${metas.map((meta) => {
        const c = meta.calculo || {};
        return `<li>
          <span><strong>${esc(meta.nombre)}</strong> <small>${esc(mfTraducir(`fin.prioridad.${meta.prioridad}`, meta.prioridad, meta.prioridad))} · ${esc(mfFecha(meta.fecha_objetivo))}</small></span>
          <span class="fin-lista-valor">${esc(mfDinero(c.ahorrado ?? meta.ahorrado, meta.moneda))} / ${esc(mfDinero(meta.objetivo, meta.moneda))}</span>
          ${mfProgreso(c.progreso, meta.nombre)}
          <small>${esc(c.mensualNecesario ? `${mfDinero(c.mensualNecesario, meta.moneda)} ${mfTraducir("fin.por_mes")}` : "")} ${c.vencida ? `· ${mfTraducir("fin.meta.vencida")}` : ""}</small>
          <span class="fin-acciones">
            <button type="button" class="btn btn-outline btn-xs" data-fin-action="aporte-abrir" data-id="${meta.id}" data-tipo="aporte">${esc(mfTraducir("fin.aportar"))}</button>
            <button type="button" class="btn btn-ghost btn-xs" data-fin-action="aporte-abrir" data-id="${meta.id}" data-tipo="retiro">${esc(mfTraducir("fin.retirar"))}</button>
          </span>
        </li>`;
      }).join("")}</ul>` : mfEstadoVacioHtml(
        mfTraducir("fin.metas.vacias"),
        mfTraducir("fin.metas.vacias_detalle"),
        "archive",
        `<button type="button" class="btn btn-outline btn-sm" data-fin-action="meta-abrir">${esc(mfTraducir("fin.nueva_meta"))}</button>`,
      ))}
  </div>`;
}

function mfFormAporteHtml() {
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<form class="fin-formulario fin-formulario-dialogo" data-fin-form="aporte">
    <input type="hidden" name="meta_id" value="${esc(mfEstado.aporteMeta || "")}">
    <input type="hidden" name="tipo" value="${esc(mfEstado.aporteTipo || "aporte")}">
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.importe"))}<input name="importe" inputmode="decimal" required${mfAtributosDinero(info)} data-fin-dialog-focus></label>
      <label>${esc(mfTraducir("fin.fecha"))}<input type="date" name="fecha" value="${mfHoy()}"></label>
      <label>${esc(mfTraducir("fin.cuenta"))}<select name="cuenta_id">${mfOpciones(mfDatos.cuentas, "", (c) => c.nombre)}</select></label>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.guardar"))}</button>
    </div>
  </form>`;
}

function mfFormMetaHtml() {
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<form class="fin-formulario fin-formulario-dialogo" data-fin-form="meta">
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.nombre"))}<input name="nombre" required data-fin-dialog-focus></label>
      <label>${esc(mfTraducir("fin.objetivo"))}<input name="objetivo" inputmode="decimal" required${mfAtributosDinero(info)}></label>
      <label>${esc(mfTraducir("fin.ahorrado"))}<input name="ahorrado" inputmode="decimal" value="0"${mfAtributosDinero(info)}></label>
      <label>${esc(mfTraducir("fin.moneda"))}<select name="moneda">${mfMonedasOpciones(mfDatos.estado?.monedaPrincipal || "COP")}</select></label>
      <label>${esc(mfTraducir("fin.fecha_objetivo"))}<input type="date" name="fecha_objetivo"></label>
      <label>${esc(mfTraducir("fin.prioridad"))}<select name="prioridad">${mfOpcionesEnumeradas(["alta", "media", "baja"], "media", "fin.prioridad")}</select></label>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.guardar"))}</button>
    </div>
  </form>`;
}

function mfFormDistribuirHtml() {
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<form class="fin-formulario fin-formulario-dialogo" data-fin-form="distribuir">
    <div class="fin-form-grid">
      <label>${esc(mfTraducir("fin.importe"))}<input name="importe" inputmode="decimal" required${mfAtributosDinero(info)} data-fin-dialog-focus></label>
      <label>${esc(mfTraducir("fin.moneda"))}<select name="moneda">${mfMonedasOpciones(mfDatos.estado?.monedaPrincipal || "COP")}</select></label>
    </div>
    <div class="fin-form-acciones">
      <button type="button" class="btn btn-ghost" data-fin-action="dialogo-cerrar">${esc(mfTraducir("fin.cancelar_accion"))}</button>
      <button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.distribuir_accion"))}</button>
    </div>
  </form>`;
}

function mfSimuladorHtml() {
  const r = mfEstado.simulacion;
  const info = mfMonedaInfo(mfDatos.estado?.monedaPrincipal || "COP");
  return `<div class="fin-simulador">
    ${mfAyudaHtml("fin.simulador.ayuda")}
    <div class="fin-metricas fin-metricas-livianas fin-metricas-fusion">
      ${mfTarjeta(mfTraducir("fin.simulaciones_guardadas"), String((mfDatos.simulaciones || []).length), "neutro", "history")}
    </div>
    <div class="fin-simulador-layout">
      <section class="fin-calculadora" aria-labelledby="fin-calculadora-titulo">
        <header class="fin-calculadora-head"><span class="eyebrow">${esc(mfTraducir("fin.simulador.entradas"))}</span><h3 id="fin-calculadora-titulo">${esc(mfTraducir("fin.simulador"))}</h3></header>
        <form class="fin-formulario" data-fin-form="simular">
      <div class="fin-form-grid">
        <label>${esc(mfTraducir("fin.nombre"))}<input name="nombre" placeholder="${esc(mfTraducir("fin.simulador.nombre_placeholder"))}"></label>
        <label>${esc(mfTraducir("fin.capital"))}<input name="importe" inputmode="decimal" required${mfAtributosDinero(info)}></label>
        <label>${esc(mfTraducir("fin.tasa.anual"))}<input name="tasa" inputmode="decimal" value="0" data-fin-mascara="tasa" required></label>
        <div class="fin-campo">
          <label for="fin-simulador-plazo">${esc(mfTraducir("fin.plazo"))}</label>
          <input id="fin-simulador-plazo" type="text" inputmode="numeric" name="plazo" value="12" data-fin-mascara="entero" required aria-describedby="fin-plazo-ayuda">
          <small class="fin-ayuda-campo" id="fin-plazo-ayuda">${esc(mfTraducir("fin.plazo.ayuda"))}</small>
        </div>
        <div class="fin-campo">
          <label for="fin-simulador-frecuencia">${esc(mfTraducir("fin.cuotas_anio"))}</label>
          <input id="fin-simulador-frecuencia" type="text" inputmode="numeric" name="frecuencia" value="12" data-fin-mascara="entero" required aria-describedby="fin-frecuencia-cuotas-ayuda">
          <small class="fin-ayuda-campo" id="fin-frecuencia-cuotas-ayuda">${esc(mfTraducir("fin.frecuencia.cuotas.ayuda"))}</small>
        </div>
        <div class="fin-campo">
          <label for="fin-simulador-sistema">${esc(mfTraducir("fin.sistema"))}</label>
          <select id="fin-simulador-sistema" name="sistema" aria-describedby="fin-sistema-ayuda">
            <option value="frances">${esc(mfTraducir("fin.sistema.frances"))}</option>
            <option value="aleman">${esc(mfTraducir("fin.sistema.aleman"))}</option>
          </select>
          <small class="fin-ayuda-campo" id="fin-sistema-ayuda">${esc(mfTraducir("fin.sistema.ayuda"))}</small>
        </div>
        <label>${esc(mfTraducir("fin.moneda"))}<select name="moneda">${mfMonedasOpciones(mfDatos.estado?.monedaPrincipal || "COP")}</select></label>
        <label>${esc(mfTraducir("fin.comision_inicial"))}<input name="comisionInicial" inputmode="decimal" value="0"${mfAtributosDinero(info)}></label>
        <label>${esc(mfTraducir("fin.seguro_por_cuota"))}<input name="segurosPorPeriodo" inputmode="decimal" value="0"${mfAtributosDinero(info)}></label>
      </div>
      <div class="fin-form-acciones"><button type="submit" class="btn btn-primary">${esc(mfTraducir("fin.simular"))}</button></div>
        </form>
      </section>
      <div class="fin-simulador-salida">
    ${r ? mfBloque(mfTraducir("fin.resultado"), `
      <div class="fin-metricas fin-metricas-livianas">
        ${mfTarjeta(mfTraducir("fin.cuota"), mfDinero(r.cuotaInicial, r.moneda), "bueno")}
        ${mfTarjeta(mfTraducir("fin.intereses"), mfDinero(r.totalIntereses, r.moneda), "aviso")}
        ${mfTarjeta(mfTraducir("fin.total"), mfDinero(r.totalPagado, r.moneda), "neutro")}
        ${mfTarjeta(mfTraducir("fin.plazo"), `${r.tabla.length} ${mfTraducir("fin.cuotas")}`, "neutro")}
      </div>
      <details class="fin-detalle"><summary>${esc(mfTraducir("fin.tabla"))}</summary>
        <div class="fin-tabla-wrap" tabindex="0" role="region" aria-label="${esc(mfTraducir("fin.tabla"))}"><table class="fin-tabla"><thead><tr><th scope="col">#</th><th scope="col">${esc(mfTraducir("fin.pago"))}</th><th scope="col">${esc(mfTraducir("fin.interes"))}</th><th scope="col">${esc(mfTraducir("fin.capital"))}</th><th scope="col">${esc(mfTraducir("fin.saldo"))}</th></tr></thead>
        <tbody>${r.tabla.slice(0, 60).map((f) => `<tr><td>${f.periodo}</td><td class="fin-num">${esc(mfDinero(f.pago, r.moneda))}</td><td class="fin-num">${esc(mfDinero(f.interes, r.moneda))}</td><td class="fin-num">${esc(mfDinero(f.capital, r.moneda))}</td><td class="fin-num">${esc(mfDinero(f.saldo, r.moneda))}</td></tr>`).join("")}</tbody></table></div>
      </details>
      <ul class="fin-supuestos">${(r.supuestos || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ul>`) : mfEstadoVacioHtml(
        mfTraducir("fin.simulador.sin_resultado"),
        mfTraducir("fin.simulador.sin_resultado_detalle"),
        "wand",
      )}
    ${mfBloque(mfTraducir("fin.simulaciones_guardadas"), (mfDatos.simulaciones || []).length ? `<ul class="fin-lista">
      ${mfDatos.simulaciones.map((s) => `<li><span>${esc(s.nombre)} <small>${esc(mfFecha(s.creado_en))}</small></span>
        <button type="button" class="btn btn-ghost btn-xs" data-fin-action="ver-simulacion" data-id="${s.id}">${esc(mfTraducir("fin.ver_tabla"))}</button></li>`).join("")}
    </ul>` : `<p class="fin-vacio">${esc(mfTraducir("fin.vacio.simulaciones"))}</p>`)}
      </div>
    </div>
    <p class="fin-aviso-legal">${esc(mfTraducir("fin.simulador.aviso"))}</p>
  </div>`;
}

function mfInformesHtml() {
  const info = mfDatos.informes;
  const comparacion = mfDatos.comparacion;
  const respuesta = mfDatos.respuestaIA;
  const moneda = mfDatos.estado?.monedaInformes || "COP";
  const filtrosActivos = [mfEstado.texto, mfEstado.tipo, mfEstado.estadoFiltro, mfEstado.cuenta].filter(Boolean).length;
  const resumenFiltros = `${mfPeriodoEtiqueta()}${filtrosActivos ? ` · ${filtrosActivos} ${mfTraducir("fin.filtros")}` : ""}`;
  return `<div class="fin-informes">
    ${mfAyudaHtml("fin.informes.ayuda")}
    ${mfFiltrosHtml()}
    ${mfBloque(mfTraducir("fin.evolucion"), mfLineasHtml(mfDatos.evolucion || info?.evolucion, { id: "informes", moneda }))}
    ${mfBloque(mfTraducir("fin.exportar_filtros"), `
      <div class="fin-exportar">
        <button type="button" class="btn btn-outline btn-sm" data-fin-action="exportar" data-formato="csv">${esc(mfTraducir("fin.csv"))}</button>
        <button type="button" class="btn btn-outline btn-sm" data-fin-action="exportar" data-formato="excel">${esc(mfTraducir("fin.excel"))}</button>
        <button type="button" class="btn btn-outline btn-sm" data-fin-action="exportar" data-formato="pdf">${esc(mfTraducir("fin.pdf"))}</button>
        <small>${esc(resumenFiltros)}</small>
      </div>`)}
    ${mfBloque(mfTraducir("fin.regla5020"), (() => {
      const regla = info?.regla5020;
      if (!regla || regla.activa === false) {
        return `<p class="fin-vacio">${esc(regla?.motivo || mfTraducir("fin.regla.inactiva"))}</p>`;
      }
      const p = regla.porcentajes || {};
      const etiquetas = {
        necesidades: mfTraducir("fin.regla.necesidades"),
        deseos: mfTraducir("fin.regla.deseos"),
        ahorro: mfTraducir("fin.regla.ahorro"),
      };
      const porcentajes = {
        necesidades: Number(p.necesidades) >= 0 && Number(p.necesidades) <= 100 ? Number(p.necesidades) : 50,
        deseos: Number(p.deseos) >= 0 && Number(p.deseos) <= 100 ? Number(p.deseos) : 30,
        ahorro: Number(p.ahorro) >= 0 && Number(p.ahorro) <= 100 ? Number(p.ahorro) : 20,
      };
      const observado = mfTraducir("fin.regla.observado");
      return `<div class="fin-regla-informe">
        <div class="fin-regla-barra" role="img" aria-label="${esc(mfTraducir("fin.regla.barra"))}: ${esc(MF_GRUPOS_5020.map((g) => `${etiquetas[g]} ${porcentajes[g]}%`).join(", "))}">
          ${MF_GRUPOS_5020.map((g) => `<span class="fin-regla-seg fin-regla-${g}" style="width:${porcentajes[g]}%" title="${esc(etiquetas[g])}: ${porcentajes[g]}%"><b>${porcentajes[g]}%</b></span>`).join("")}
        </div>
        <div class="fin-regla-informe-bloques">
          ${MF_GRUPOS_5020.map((g) => `<div class="fin-regla-bloque is-${g}">
            <span>${porcentajes[g]}% ${esc(etiquetas[g])}</span>
            <strong>${esc(mfDinero(regla.objetivos?.[g] || 0, moneda))}</strong>
            <small>${esc(observado)}: ${esc(mfDinero(regla.observado?.[g] || 0, moneda))}</small>
          </div>`).join("")}
        </div>
      </div>`;
    })())}
    ${mfBloque(mfTraducir("fin.comparacion_periodos"), comparacion ? `<div class="fin-tabla-wrap" tabindex="0" role="region" aria-label="${esc(mfTraducir("fin.comparacion_periodos"))}"><table class="fin-tabla">
      <thead><tr><th scope="col"><span class="sr-only">${esc(mfTraducir("fin.metrica"))}</span></th><th scope="col">${esc(comparacion.periodos.actual)}</th><th scope="col">${esc(comparacion.periodos.anterior)}</th><th scope="col">Δ</th></tr></thead>
      <tbody>
        <tr><td>${esc(mfTraducir("fin.ingresos"))}</td><td class="fin-num">${esc(mfDinero(comparacion.ingresos.actual, moneda))}</td><td class="fin-num">${esc(mfDinero(comparacion.ingresos.anterior, moneda))}</td><td>${esc(String(comparacion.ingresos.porcentaje ?? "—"))}%</td></tr>
        <tr><td>${esc(mfTraducir("fin.gastos"))}</td><td class="fin-num">${esc(mfDinero(comparacion.gastos.actual, moneda))}</td><td class="fin-num">${esc(mfDinero(comparacion.gastos.anterior, moneda))}</td><td>${esc(String(comparacion.gastos.porcentaje ?? "—"))}%</td></tr>
        <tr><td>${esc(mfTraducir("fin.balance"))}</td><td class="fin-num">${esc(mfDinero(comparacion.balance.actual, moneda))}</td><td class="fin-num">${esc(mfDinero(comparacion.balance.anterior, moneda))}</td><td>${esc(String(comparacion.balance.porcentaje ?? "—"))}%</td></tr>
      </tbody></table></div><small>${esc(comparacion.nota)}</small>` : `<p class="fin-vacio">—</p>`)}
    ${mfBloque(mfTraducir("fin.preguntar"), `
      <form data-fin-form="ia" class="fin-forma-ia">
        <label class="sr-only" for="fin-pregunta-ia">${esc(mfTraducir("fin.preguntar.accion"))}</label>
        <textarea id="fin-pregunta-ia" name="pregunta" rows="2" placeholder="${esc(mfTraducir("fin.preguntar.placeholder"))}" required></textarea>
        <button type="submit" class="btn btn-outline btn-sm">${esc(mfTraducir("fin.preguntar.accion"))}</button>
      </form>
      ${respuesta ? `<div class="fin-respuesta"><p>${esc(respuesta.texto)}</p><small>${esc(respuesta.origen)}</small></div>` : ""}
      <p class="fin-aviso-legal">${esc(mfTraducir("fin.privacidad"))}</p>`)}
  </div>`;
}

function mfConversionHtml() {
  const c = mfDatos.conversion;
  if (!c) return `<p class="fin-vacio">—</p>`;
  if (c.requiereTasa) return `<p class="fin-aviso-error" role="alert">${esc(c.mensaje || mfTraducir("fin.conversion_requiere_tasa"))}</p>`;
  const fuente = c.fuenteTasa ? mfTraducir("fin.tasa_" + c.fuenteTasa, c.fuenteTasa, c.fuenteTasa) : "";
  const fecha = c.fechaTasa ? new Date(c.fechaTasa).toLocaleString() : "";
  return `<p><strong data-fin-conversion>${esc(mfDinero(c.convertido, c.destino))}</strong>
    <small>${esc(mfDinero(c.importe, c.origen))} · ${esc(c.tasa || "—")}${fuente ? ` · ${esc(fuente)}` : ""}${fecha ? ` · ${esc(mfTraducir("fin.actualizado"))} ${esc(fecha)}` : ""}</small></p>`;
}

function mfAjustesHtml() {
  const config = mfDatos.estado?.configuracion || {};
  const avisos = mfDatos.avisos || [];
  const tasas = (mfDatos.tasas || []).slice(0, 8);
  const principal = config.FIN_MONEDA_PRINCIPAL || mfDatos.estado?.monedaPrincipal || "COP";
  const info = mfMonedaInfo(principal);
  return `<div class="fin-ajustes">
    ${mfBloque(mfTraducir("fin.ajustes.preferencias"), `<form class="fin-formulario" data-fin-form="config">
      <div class="fin-form-grid">
        <label>${esc(mfTraducir("fin.moneda_principal"))}<select name="FIN_MONEDA_PRINCIPAL">${mfMonedasOpciones(principal)}</select></label>
        <label>${esc(mfTraducir("fin.umbrales_alerta"))}<input name="FIN_UMBRALES_ALERTA" value="${esc(config.FIN_UMBRALES_ALERTA || "[50,75,90,100]")}"></label>
      </div>
      <p class="fin-aviso-legal">${esc(mfTraducir("fin.moneda_unica"))}</p>
      ${mfReglaHtml(config)}
      <div class="fin-form-acciones">
        <button type="submit" class="btn btn-primary btn-sm">${esc(mfTraducir("fin.guardar_accion"))}</button>
      </div>
    </form><p class="fin-aviso-legal">${esc(mfTraducir("fin.privacidad"))}</p>`)}
    ${mfBloquePlegable(mfTraducir("fin.conversion_titulo"), `
      <p class="fin-aviso-legal">${esc(mfTraducir("fin.conversion_ayuda"))}</p>
      ${mfDatos.proveedorTasas ? `<p class="fin-aviso-legal" data-fin-proveedor>${esc(mfTraducir("fin.proveedor_tasas"))}: ${esc(mfDatos.proveedorTasas)} · ${esc(mfTraducir("fin.actualizado"))} ${esc(mfDatos.fechaTasas ? new Date(mfDatos.fechaTasas).toLocaleString() : "—")}${mfDatos.avisoTasas ? ` · ${esc(mfDatos.avisoTasas)}` : ""}</p>` : ""}
      <form class="fin-formulario" data-fin-form="convertir">
        <div class="fin-form-grid">
          <label>${esc(mfTraducir("fin.importe"))}<input name="importe" inputmode="decimal" required${mfAtributosDinero(info)}></label>
          <label>${esc(mfTraducir("fin.origen"))}<select name="origen">${mfMonedasOpciones(principal)}</select></label>
          <label>${esc(mfTraducir("fin.destino"))}<select name="destino">${mfMonedasOpciones(principal)}</select></label>
        </div>
        <div class="fin-form-acciones">
          <button type="submit" class="btn btn-outline btn-sm">${esc(mfTraducir("fin.convertir"))}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-fin-action="tasas-actualizar">${esc(mfTraducir("fin.tasas_actualizar"))}</button>
        </div>
      </form>
      ${mfConversionHtml()}`, { clave: "conversion", abierto: !!mfEstado.conversionAbierta })}
    ${mfBloque(mfTraducir("fin.config_inicial"), `<button type="button" class="btn btn-outline btn-sm" data-fin-action="reiniciar-wizard">${esc(mfTraducir("fin.reabrir_configuracion"))}</button>`)}
    ${mfBloque(mfTraducir("fin.cuentas"), (mfDatos.cuentas || []).length ? `<ul class="fin-lista">${mfDatos.cuentas.map((c) => `<li><span>${esc(c.nombre)} <small>${esc(c.moneda)} · ${esc(mfTraducir(`fin.cuenta_tipo.${c.tipo}`, c.tipo, c.tipo))}</small></span><strong>${esc(mfTraducir(c.activa ? "fin.cuenta.activa" : "fin.cuenta.inactiva"))}</strong></li>`).join("")}</ul>` : mfEstadoVacioHtml(
      mfTraducir("fin.cuentas.vacias"),
      mfTraducir("fin.cuentas.vacias_detalle"),
      "wallet",
    ), `<button type="button" class="btn btn-ghost btn-xs" data-fin-action="cuenta-abrir">${icon("plus", 'class="fin-icono"')}${esc(mfTraducir("fin.nueva_cuenta"))}</button>`)}
    ${mfBloque(mfTraducir("fin.tasas_historicas"), tasas.length ? `<div class="fin-tabla-wrap" tabindex="0" role="region" aria-label="${esc(mfTraducir("fin.tasas_historicas"))}"><table class="fin-tabla">
      <thead><tr><th scope="col">${esc(mfTraducir("fin.par"))}</th><th scope="col">${esc(mfTraducir("fin.tasa.valor"))}</th><th scope="col">${esc(mfTraducir("fin.fecha"))}</th><th scope="col">${esc(mfTraducir("fin.fuente"))}</th></tr></thead>
      <tbody>${tasas.map((t) => `<tr>
        <td><strong>${esc(t.origen)} → ${esc(t.destino)}</strong></td>
        <td class="fin-num">${esc(t.tasa || "—")}</td>
        <td>${esc(Number(t.fecha) ? mfFecha(t.fecha) : "—")}</td>
        <td>${esc(t.fuente ? mfTraducir(`fin.tasa_${t.fuente}`, t.fuente, t.fuente) : "—")}</td>
      </tr>`).join("")}</tbody>
    </table></div>` : mfEstadoVacioHtml(
      mfTraducir("fin.tasas.vacias"),
      mfTraducir("fin.tasas.vacias_detalle"),
      "repeat",
    ), `<button type="button" class="btn btn-ghost btn-xs" data-fin-action="tasa-abrir">${icon("plus", 'class="fin-icono"')}${esc(mfTraducir("fin.nueva_tasa"))}</button>`)}
    ${mfBloque(mfTraducir("fin.avisos"), `<button type="button" class="btn btn-outline btn-sm" data-fin-action="procesar-avisos">${esc(mfTraducir("fin.procesar_avisos"))}</button>
      ${avisos.length ? `<ul class="fin-lista">${avisos.slice(0, 20).map((a) => `<li><span>${esc(a.titulo)}<small>${esc(a.mensaje)}</small></span>
        <span>${esc(mfEstadoTexto(a.estado))}${a.estado === "pendiente" ? ` <button type="button" class="btn btn-ghost btn-xs" data-fin-action="leido" data-id="${a.id}">${esc(mfTraducir("fin.marcar_leido"))}</button>` : ""}</span></li>`).join("")}</ul>` : `<p class="fin-vacio">${esc(mfTraducir("fin.avisos_vacios_registro"))}</p>`}`)}
  </div>`;
}

/** Esqueletos del sistema: decorativos; el <progress> anuncia la espera. */
function mfEsqueletoHtml() {
  const etiqueta = mfTraducir("fin.cargando");
  return `<div class="fin-carga" aria-busy="true">
    ${skeletonTarjetas(4)} ${skeletonTabla(5, 4)}
    <progress class="fin-carga-progreso" aria-label="${esc(etiqueta)}"></progress>
  </div>`;
}

function mfDetalleError(detalle) {
  if (!detalle) return "";
  if (/error\s*404|\b404\b/i.test(detalle)) return mfMensajeError({ status: 404 });
  return detalle;
}

function mfErrorHtml() {
  const detalle = esc(mfDetalleError(mfEstado.error || ""));
  return `<section class="fin-error" role="alert">
    <h3>${esc(mfTraducir("fin.error.titulo"))}</h3>
    <p>${esc(mfTraducir("fin.error.cuerpo"))}</p>
    ${detalle ? `<p class="fin-error-detalle">${detalle}</p>` : ""}
    <button type="button" class="btn btn-outline btn-sm" data-fin-action="reintentar">${esc(mfTraducir("fin.reintentar"))}</button>
  </section>`;
}

function mfDatosTab() {
  switch (mfEstado.tab) {
    case "movimientos": return mfDatos.movimientos;
    case "recurrentes": return mfDatos.recurrentes;
    case "presupuestos": return mfDatos.presupuestos;
    case "metas": return mfDatos.metas;
    case "simulador": return mfDatos.simulaciones;
    case "informes": return mfDatos.informes;
    case "ajustes": return mfDatos.avisos;
    default: return mfDatos.resumen;
  }
}

function mfContenidoHtml() {
  const cabecera = typeof mfPanelCabeceraHtml === "function" ? mfPanelCabeceraHtml() : "";
  const contexto = mfContextoHtml();
  if (mfEstado.cargando) return `${cabecera}${contexto}<section class="fin-panel-contenido" id="fin-panel">${mfEsqueletoHtml()}</section>`;
  let contenido = (() => {
    switch (mfEstado.tab) {
      case "movimientos": return mfMovimientosHtml();
      case "recurrentes": return mfRecurrentesHtml();
      case "presupuestos": return mfPresupuestosHtml();
      case "metas": return mfMetasHtml();
      case "simulador": return mfSimuladorHtml();
      case "informes": return mfInformesHtml();
      case "ajustes": return mfAjustesHtml();
      default: return mfResumenHtml();
    }
  })();
  if (mfEstado.error) {
    contenido = mfDatosTab()
      ? `<section class="fin-aviso-error" role="alert">
          <span>${esc(mfTraducir("fin.error.parcial"))} ${esc(mfEstado.error)}</span>
          <button type="button" class="btn btn-ghost btn-xs" data-fin-action="reintentar">${esc(mfTraducir("fin.reintentar"))}</button>
        </section>${contenido}`
      : mfErrorHtml();
  }
  return `${cabecera}${contexto}<section class="fin-panel-contenido" id="fin-panel" tabindex="-1">${contenido}</section>`;
}

function mfPintar() {
  const root = document.getElementById("fin-view");
  if (!root) return;
  root.querySelectorAll("[data-fin-tab]").forEach((boton) => {
    const activo = boton.dataset.finTab === mfEstado.tab;
    boton.classList.toggle("is-activo", activo);
    boton.setAttribute("aria-current", activo ? "page" : "false");
  });
  const contenido = document.getElementById("fin-contenido");
  if (contenido) {
    contenido.setAttribute("aria-busy", mfEstado.cargando ? "true" : "false");
    contenido.innerHTML = mfContenidoHtml();
  }
  const wizard = document.getElementById("fin-wizard");
  if (wizard) wizard.innerHTML = mfWizardHtml();
  if (typeof mfMontarDialogo === "function") mfMontarDialogo();
  root.querySelectorAll("[data-fin-mascara]").forEach((entrada) => {
    entrada.value = mfMascaraSegun(entrada, entrada.value);
  });
  root.querySelectorAll("[data-fin-regla]").forEach(mfActualizarRegla);
  root.querySelectorAll("details[data-fin-seccion]").forEach((detalle) => {
    detalle.addEventListener("toggle", () => {
      if (detalle.dataset.finSeccion === "conversion") mfEstado.conversionAbierta = detalle.open;
    });
  });
  root.querySelectorAll("details[data-fin-filtros]").forEach((detalle) => {
    detalle.addEventListener("toggle", () => {
      mfEstado.filtrosAbiertos = detalle.open;
    });
  });
}

async function mfCargarAuxiliares() {
  const [estado, cuentas, categorias, monedas, tasas] = await Promise.all([
    api("/finanzas/estado"),
    api("/finanzas/cuentas"),
    api("/finanzas/categorias?activas=1"),
    api("/finanzas/monedas").catch(() => null),
    api("/finanzas/tasas").catch(() => []),
  ]);
  mfDatos.estado = estado;
  mfDatos.monedas = monedas?.monedas || estado.monedas || [];
  mfDatos.tasas = Array.isArray(tasas) ? tasas : [];
  mfDatos.proveedorTasas = monedas?.proveedorTasas || estado.proveedorTasas || null;
  mfDatos.fechaTasas = monedas?.fechaTasas || null;
  mfDatos.avisoTasas = monedas?.avisoTasas || null;
  mfDatos.cuentas = cuentas || [];
  mfDatos.categorias = categorias || [];
}

/** `gestionarEstado=false` lo usa mfRecargarTodo para no repintar dos veces. */
async function mfCargarTab(opciones = {}) {
  const gestionarEstado = opciones.gestionarEstado !== false;
  if (gestionarEstado) {
    mfEstado.cargando = true;
    mfEstado.error = "";
    mfPintar();
  }
  try {
    const q = mfQueryFiltros();
    switch (mfEstado.tab) {
      case "movimientos":
        mfDatos.movimientos = await api(`/finanzas/movimientos?${q}&pagina=${mfEstado.pagina}&tamano=${mfEstado.tamano}`);
        break;
      case "recurrentes": {
        const [recurrentes, ocurrencias] = await Promise.all([
          api("/finanzas/recurrentes"),
          api("/finanzas/ocurrencias?tamano=100").then((r) => mfFilas(r)).catch(() => mfDatos.ocurrencias || []),
        ]);
        mfDatos.recurrentes = recurrentes;
        mfDatos.ocurrencias = ocurrencias;
        break;
      }
      case "presupuestos":
        mfDatos.presupuestos = await api(`/finanzas/presupuestos?periodo=${encodeURIComponent(new Date().toISOString().slice(0, 7))}`);
        break;
      case "metas":
        mfDatos.metas = await api("/finanzas/metas");
        break;
      case "simulador":
        mfDatos.simulaciones = await api("/finanzas/simulaciones?limite=30");
        break;
      case "informes":
        [mfDatos.informes, mfDatos.comparacion, mfDatos.evolucion] = await Promise.all([
          api(`/finanzas/informes?${q}`),
          api("/finanzas/informes/comparar?actual=este_mes&anterior=mes_anterior"),
          api("/finanzas/informes?periodo=ultimos_12_meses").then((r) => r.evolucion).catch(() => mfDatos.informes?.evolucion || []),
        ]);
        break;
      case "ajustes":
        mfDatos.avisos = await api("/finanzas/avisos?limite=50");
        break;
      default: {
        // El resumen es la petición crítica. Un fallo en avisos,
        // recomendaciones u ocurrencias no debe impedir asignarlo: antes, un
        // solo Promise.all dejaba mfDatos.resumen en null y la página parecía
        // no cargar aunque /finanzas/resumen hubiera respondido correctamente.
        const [resumen, avisos, recomendaciones, ocurrencias, serie] = await Promise.all([
          api(`/finanzas/resumen?${q}`),
          api("/finanzas/avisos?limite=20").catch(() => mfDatos.avisos || []),
          api("/finanzas/recomendaciones").catch(() => mfDatos.recomendaciones || null),
          api("/finanzas/ocurrencias?tamano=100").then((r) => mfFilas(r)).catch(() => mfDatos.ocurrencias || []),
          mfCargarSerieMovimientos().catch(() => mfDatos.serieMovimientos || null),
        ]);
        mfDatos.resumen = resumen;
        mfDatos.avisos = avisos;
        mfDatos.recomendaciones = recomendaciones;
        mfDatos.ocurrencias = ocurrencias;
        mfDatos.serieMovimientos = serie;
        break;
      }
    }
  } catch (error) {
    mfEstado.error = mfMensajeError(error);
    if (gestionarEstado) {
      toast(`${mfTraducir("fin.error")}: ${mfEstado.error}`, true);
    }
  } finally {
    if (gestionarEstado) {
      mfEstado.cargando = false;
      mfPintar();
    }
  }
}

async function mfRecargarTodo() {
  mfEstado.cargando = true;
  mfEstado.error = "";
  mfPintar();
  try {
    // Los auxiliares no pueden dejar el resumen sin pintar: si fallan, se
    // conserva lo ya cargado y se muestra el error con opción de reintento.
    try {
      await mfCargarAuxiliares();
    } catch (error) {
      mfEstado.error = mfMensajeError(error);
      toast(`${mfTraducir("fin.error")}: ${mfEstado.error}`, true);
    }
    await mfCargarTab({ gestionarEstado: false });
  } finally {
    mfEstado.cargando = false;
    mfPintar();
  }
}

/** Un 404 aquí significa código mixto: panel nuevo contra servidor viejo. */
function mfMensajeError(error) {
  if (Number(error?.status) === 404) {
    return mfTraducir("fin.error.404");
  }
  const codigo = String(error?.data?.codigo || error?.codigo || error?.code || "");
  if (["fin.error.categoria_tipo", "fin.error.categoria_tipo_bloqueado"].includes(codigo)) {
    return mfTraducir(codigo);
  }
  const base = mfTraducir("fin.error");
  const detalle = mfTraducirErrorBackend(error?.data?.error || error?.message);
  return detalle ? `${base} ${detalle}` : base;
}

var mfErrorSecuencia = 0;

/** Quita el aviso anterior y sus asociaciones ARIA antes de un nuevo intento. */
function mfLimpiarErrorFormulario(form) {
  if (!form?.querySelectorAll) return;
  const region = form.querySelector("[data-fin-form-error]");
  const id = region?.id || "";
  if (id) {
    form.querySelectorAll("[aria-describedby]").forEach((control) => {
      const ids = new Set((control.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
      ids.delete(id);
      if (ids.size) control.setAttribute("aria-describedby", [...ids].join(" "));
      else control.removeAttribute("aria-describedby");
    });
    form.querySelectorAll("[aria-errormessage]").forEach((control) => {
      if (control.getAttribute("aria-errormessage") === id) control.removeAttribute("aria-errormessage");
    });
  }
  form.querySelectorAll("[aria-invalid='true']").forEach((control) => {
    control.removeAttribute("aria-invalid");
    control.removeAttribute("data-fin-error-campo");
  });
  region?.remove();
}

function mfControlErrorFormulario(form, nombre) {
  if (!form?.elements || !nombre) return null;
  const control = form.elements.namedItem(String(nombre));
  const candidato = control && typeof control.focus === "function" ? control : control?.[0];
  if (!candidato || candidato.type === "hidden") return null;
  return candidato;
}

function mfCampoErrorFormulario(form, error) {
  const data = error?.data || {};
  let nombre = data.campo || data.field || "";
  if (!nombre) {
    const campos = data.campos || data.fields;
    if (campos && typeof campos === "object") nombre = Object.keys(campos)[0] || "";
  }
  if (!nombre) {
    const mensaje = String(error?.message || "");
    nombre = [...(form?.elements || [])]
      .map((control) => control?.name || "")
      .find((candidate) => candidate && mensaje.includes(candidate)) || "";
  }
  if (String(nombre).startsWith("FIN_5020_") || nombre === "FIN_REGLA_5020") {
    return form?.querySelector("[data-fin-regla-manilla]") || null;
  }
  return mfControlErrorFormulario(form, nombre);
}

/** Muestra un error persistente junto al formulario y lo anuncia sin depender del toast. */
function mfMostrarErrorFormulario(form, error) {
  if (!form?.querySelector || !form.isConnected) return;
  mfLimpiarErrorFormulario(form);
  const region = document.createElement("div");
  region.className = "fin-form-error";
  region.id = `fin-error-form-${++mfErrorSecuencia}`;
  region.dataset.finFormError = "";
  region.setAttribute("role", "alert");
  region.setAttribute("aria-live", "polite");
  region.tabIndex = -1;
  const titulo = mfTraducir("fin.form.error");
  const codigo = String(error?.codigo || error?.data?.codigo || "");
  const detalle = /^fin\./.test(codigo)
    ? mfTraducir(codigo)
    : mfTraducirErrorBackend(error?.data?.error || error?.message);
  region.textContent = detalle ? `${titulo} ${detalle}` : titulo;
  form.prepend(region);

  let control = mfCampoErrorFormulario(form, error);
  if (!control) control = form.querySelector(":invalid");
  if (control && typeof control.focus === "function") {
    control.setAttribute("aria-invalid", "true");
    control.dataset.finErrorCampo = "";
    const ids = new Set((control.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
    ids.add(region.id);
    control.setAttribute("aria-describedby", [...ids].join(" "));
    control.setAttribute("aria-errormessage", region.id);
    control.focus({ preventScroll: false });
  } else {
    region.focus({ preventScroll: false });
  }
}

async function mfEnviar(form, datos, mensaje, opciones) {
  const boton = form.querySelector?.('button[type="submit"]');
  mfLimpiarErrorFormulario(form);
  if (boton) boton.disabled = true;
  try {
    const resultado = await api(datos.url, { method: datos.metodo || "POST", body: datos.cuerpo });
    mfEstado.ultimoError = null;
    mfLimpiarErrorFormulario(form);
    if (resultado?.requiereTasa) {
      toast(resultado.mensaje || mfTraducir("fin.conversion_requiere_tasa"), true);
      mfEstado.tab = "ajustes";
      await mfCargarTab();
      return resultado;
    }
    toast(mensaje || mfTraducir("fin.guardado"));
    await mfRecargarTodo();
    return resultado;
  } catch (error) {
    mfEstado.ultimoError = { status: Number(error?.status) || null, mensaje: error?.message || "" };
    mfMostrarErrorFormulario(form, error);
    if (!opciones?.silenciarError) toast(mfMensajeError(error), true);
    return null;
  } finally {
    if (boton) boton.disabled = false;
  }
}

function mfNumeros(form, campos) {
  const salida = {};
  for (const campo of campos) {
    const elemento = form.elements[campo];
    if (elemento?.type === "checkbox") {
      salida[campo] = elemento.checked ? "1" : "0";
    } else {
      const valor = mfValorSegun(elemento);
      if (valor !== undefined && valor !== "") salida[campo] = valor;
    }
  }
  return salida;
}

/** FormData con los valores canónicos de los campos enmascarados. */
function mfCuerpoFormulario(form) {
  const salida = {};
  if (typeof FormData === "function") {
    for (const [clave, valor] of new FormData(form).entries()) salida[clave] = valor;
  }
  if (typeof form.querySelectorAll === "function") {
    form.querySelectorAll("[data-fin-mascara]").forEach((entrada) => {
      if (entrada.name) salida[entrada.name] = mfValorSegun(entrada);
    });
  }
  return salida;
}

async function mfAlEnviar(evento) {
  const form = evento.target.closest("[data-fin-form]");
  if (!form || !form.dataset.finForm) return;
  evento.preventDefault();
  const tipo = form.dataset.finForm;
  const cuerpo = mfCuerpoFormulario(form);
  switch (tipo) {
    case "filtros":
      Object.assign(mfEstado, {
        periodo: cuerpo.periodo || "este_mes",
        desde: cuerpo.desde || "", hasta: cuerpo.hasta || "",
        texto: cuerpo.texto || "", tipo: cuerpo.tipo || "",
        estadoFiltro: cuerpo.estadoFiltro || "", cuenta: cuerpo.cuenta || "", pagina: 1,
      });
      await mfCargarTab();
      break;
    case "wizard": {
      const config = mfNumeros(form, ["FIN_MONEDA_PRINCIPAL", "FIN_INGRESO_MENSUAL_REFERENCIA", "FIN_DINERO_DISPONIBLE", "FIN_TIPO_INGRESO", "FIN_FRECUENCIA_PAGO", "FIN_REGLA_5020", "FIN_5020_NECESIDADES", "FIN_5020_DESEOS", "FIN_5020_AHORRO"]);
      mfEstado.wizardDatos = { ...(mfEstado.wizardDatos || {}), ...config };
      if ((mfEstado.wizardPaso || 1) < 3) {
        // Avance local: sin petición, sin 404 y sin perder lo ya escrito.
        mfEstado.wizardPaso += 1;
        mfPintar();
        break;
      }
      const completo = { ...mfEstado.wizardDatos, FIN_WIZARD: "completado" };
      const guardado = await mfEnviar(form, { url: "/finanzas/config", metodo: "PUT", cuerpo: completo });
      if (guardado !== null) {
        mfEstado.wizardDatos = {};
        mfEstado.wizardPaso = 3;
        await mfRecargarTodo();
      }
      break;
    }
    case "referencias": {
      const guardado = await mfEnviar(form, { url: "/finanzas/config", metodo: "PUT", cuerpo }, undefined, { silenciarError: false });
      if (guardado !== null) {
        mfEstado.referenciasAbiertas = false;
        mfPintar();
      }
      break;
    }
    case "categoria": {
      const id = cuerpo.id;
      delete cuerpo.id;
      const url = id ? `/finanzas/categorias/${encodeURIComponent(id)}` : "/finanzas/categorias";
      const guardado = await mfEnviar(form, { url, metodo: id ? "PUT" : "POST", cuerpo: { ...cuerpo, origen: "panel" } });
      if (guardado !== null) {
        mfEstado.categoriaEditando = null;
        mfCerrarDialogo();
      }
      break;
    }
    case "movimiento": {
      const guardado = await mfEnviar(form, { url: "/finanzas/movimientos", cuerpo: { ...cuerpo, origen: "panel" } });
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "transferencia": {
      const guardado = await mfEnviar(form, { url: "/finanzas/cuentas/transferir", cuerpo: { ...cuerpo, origen: "panel" } });
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "cuenta": {
      const guardado = await mfEnviar(form, { url: "/finanzas/cuentas", cuerpo: { ...cuerpo, origen: "panel" } });
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "tasa": {
      const guardado = await mfEnviar(form, { url: "/finanzas/tasas", cuerpo });
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "config":
      await mfEnviar(form, { url: "/finanzas/config", metodo: "PUT", cuerpo });
      break;
    case "convertir": {
      try {
        mfDatos.conversion = await api("/finanzas/monedas/convertir", {
          method: "POST",
          body: cuerpo,
        });
        mfPintar();
      } catch (error) {
        mfMostrarErrorFormulario(form, error);
        toast(mfTraducirErrorBackend(error?.message || error), true);
      }
      break;
    }
    case "tasas-actualizar": {
      try {
        const resultado = await api("/finanzas/monedas/actualizar", { method: "POST", body: {} });
        mfDatos.proveedorTasas = resultado?.proveedor || mfDatos.proveedorTasas;
        mfDatos.fechaTasas = resultado?.fecha || mfDatos.fechaTasas;
        mfDatos.avisoTasas = resultado?.aviso || null;
        toast(mfTraducir("fin.tasas_actualizadas"));
        mfPintar();
      } catch (error) {
        toast(mfTraducirErrorBackend(error?.message || error), true);
      }
      break;
    }
    case "recurrente": {
      const guardado = await mfEnviar(form, { url: "/finanzas/recurrentes", cuerpo: { ...cuerpo, recordatorios: String(cuerpo.recordatorios || "").split(",").map((x) => Number(x.trim())).filter(Number.isFinite), origen: "panel" } });
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "presupuesto": {
      const guardado = await mfEnviar(form, { url: "/finanzas/presupuestos", cuerpo: { ...cuerpo, umbrales: String(cuerpo.umbrales || "").split(",").map((x) => Number(x.trim())).filter(Number.isFinite), origen: "panel" } });
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "meta": {
      const guardado = await mfEnviar(form, { url: "/finanzas/metas", cuerpo: { ...cuerpo, origen: "panel" } });
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "aporte": {
      const guardado = await mfEnviar(form, { url: `/finanzas/metas/${cuerpo.meta_id}/aportes`, cuerpo: { ...cuerpo, origen: "panel" } });
      mfEstado.aporteMeta = null;
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "distribuir": {
      const guardado = await mfEnviar(form, { url: "/finanzas/metas/distribuir", cuerpo });
      if (guardado !== null) mfCerrarDialogo();
      break;
    }
    case "simular": {
      const resultado = await mfEnviar(form, { url: "/finanzas/simular", cuerpo: { ...cuerpo, origen: "panel" } });
      if (resultado?.tabla) mfEstado.simulacion = resultado;
      mfPintar();
      break;
    }
    case "ia": {
      try {
        const respuesta = await api("/finanzas/preguntar", { method: "POST", body: { pregunta: cuerpo.pregunta, origen: "panel" } });
        mfDatos.respuestaIA = respuesta;
        mfPintar();
      } catch (error) {
        mfMostrarErrorFormulario(form, error);
        toast(mfTraducirErrorBackend(error?.message || error), true);
      }
      break;
    }
    default:
      break;
  }
}

async function mfAlCambiar(evento) {
  const objetivo = evento.target;
  if (objetivo?.name === "tipo") {
    const form = objetivo.form;
    const categorias = form?.elements?.namedItem("categoria_id");
    if (form && ["movimiento", "recurrente"].includes(form.dataset.finForm)
      && categorias?.tagName === "SELECT") {
      const anterior = categorias.value;
      categorias.innerHTML = mfOpcionesCategoria(objetivo.value, anterior);
      if (![...categorias.options].some((opcion) => opcion.value === anterior && opcion.value)) {
        categorias.value = "";
      }
    }
    if (form?.dataset.finForm === "recurrente" && typeof document !== "undefined") {
      const titulo = document.getElementById("fin-dialogo-titulo");
      if (titulo) {
        titulo.textContent = mfTraducir(objetivo.value === "ingreso"
          ? "fin.recurrente.agregar_ingreso"
          : "fin.nueva_obligacion");
      }
    }
  }
  if (["moneda", "FIN_MONEDA_PRINCIPAL", "origen"].includes(objetivo?.name)) {
    const form = objetivo.form;
    if (form && typeof form.querySelectorAll === "function") {
      const info = mfMonedaInfo(objetivo.value);
      form.querySelectorAll("[data-fin-mascara='dinero']").forEach((entrada) => {
        const datos = mfDatosMascara(entrada);
        entrada.dataset.finDecimales = String(info.decimales);
        entrada.dataset.finAgrupador = info.agrupador;
        entrada.dataset.finDecimal = info.decimal;
        entrada.value = mfMascaraDinero(mfNumeroPlano(entrada.value, datos), info);
      });
    }
  }
  const destino = objetivo?.dataset?.finCambio;
  if (destino !== "periodo") return;
  mfEstado.periodo = evento.target.value;
  mfEstado.pagina = 1;
  if (mfEstado.periodo === "personalizado") {
    const inicial = mfPeriodoPersonalizadoInicial();
    if (!mfEstado.desde) mfEstado.desde = inicial.desde;
    if (!mfEstado.hasta) mfEstado.hasta = inicial.hasta;
    mfEstado.filtrosAbiertos = true;
  }
  await mfCargarTab();
}

async function mfAlClick(evento) {
  const boton = evento.target.closest("[data-fin-action]");
  if (!boton) return;
  const accion = boton.dataset.finAction;
  const id = boton.dataset.id;
  if (accion.endsWith("-abrir") && typeof mfCapturarRetornoDialogo === "function") {
    mfCapturarRetornoDialogo(boton);
  }
  switch (accion) {
    case "tab":
      mfEstado.tab = boton.dataset.tab || "resumen";
      await mfCargarTab();
      window.dispatchEvent(new CustomEvent("vexi-finanzas:tab", { detail: { tab: mfEstado.tab } }));
      requestAnimationFrame(() => document.getElementById("fin-panel")?.focus({ preventScroll: true }));
      break;
    case "grafica-escala":
      if (MF_GRAFICA_VENTANAS[boton.dataset.escala]) {
        mfEstado.graficaEscala = boton.dataset.escala;
        mfEstado.graficaDesplazo = 0;
        mfPintar();
      }
      break;
    case "grafica-zoom": {
      const escala = mfEstado.graficaEscala;
      const maxNivel = MF_GRAFICA_VENTANAS[escala].length - 1;
      const actual = mfEstado.graficaZoom[escala] ?? 0;
      mfEstado.graficaZoom[escala] = Math.min(maxNivel, Math.max(0, actual + (boton.dataset.dir === "out" ? 1 : -1)));
      mfEstado.graficaDesplazo = 0;
      mfPintar();
      break;
    }
    case "grafica-mover":
      // -1 = un tramo más atrás; 1 = un tramo hacia el presente.
      mfEstado.graficaDesplazo = Math.max(0, mfEstado.graficaDesplazo - Number(boton.dataset.dir || 0));
      mfPintar();
      break;
    case "reintentar":
      await mfRecargarTodo();
      break;
    case "wizard-atras":
      mfEstado.wizardPaso = Math.max(1, (mfEstado.wizardPaso || 1) - 1);
      mfPintar();
      break;
    case "wizard-omitir": {
      const form = document.querySelector('[data-fin-form="wizard"]');
      const config = { ...(mfEstado.wizardDatos || {}), FIN_WIZARD: "omitido" };
      if (form) Object.assign(config, mfNumeros(form, ["FIN_MONEDA_PRINCIPAL"]));
      const guardado = await mfEnviar(
        form || document.createElement("form"),
        { url: "/finanzas/config", metodo: "PUT", cuerpo: config },
        undefined,
        { silenciarError: true },
      );
      if (guardado !== null) {
        mfEstado.wizardDatos = {};
        await mfRecargarTodo();
      } else if (mfEstado.ultimoError?.status === 404) {
        // Servidor desactualizado: no bloqueamos a la persona con un 404
        // opaco. La omisión queda aplicada en memoria y se explica el paso.
        mfDatos.estado = mfDatos.estado || {};
        mfDatos.estado.configuracion = {
          ...(mfDatos.estado.configuracion || {}),
          FIN_WIZARD: "omitido",
          FIN_MONEDA_PRINCIPAL: config.FIN_MONEDA_PRINCIPAL
            || mfDatos.estado.configuracion?.FIN_MONEDA_PRINCIPAL || "COP",
        };
        mfEstado.wizardDatos = {};
        mfPintar();
        toast(mfTraducir("fin.omitido.sesion"), true);
      }
      break;
    }
    case "reiniciar-wizard":
      mfEstado.wizardPaso = 1;
      mfEstado.wizardDatos = {};
      await mfEnviar(document.createElement("form"), { url: "/finanzas/config", metodo: "PUT", cuerpo: { FIN_WIZARD: "pendiente" } });
      break;
    case "referencias-toggle":
      mfEstado.referenciasAbiertas = !mfEstado.referenciasAbiertas;
      mfPintar();
      break;
    case "referencias-cancelar":
      mfEstado.referenciasAbiertas = false;
      mfPintar();
      break;
    case "regla-reiniciar": {
      const raiz = boton.closest("[data-fin-regla]");
      if (raiz) mfFijarRegla(raiz, MF_REGLA_DEFAULT.necesidades, MF_REGLA_DEFAULT.deseos);
      break;
    }
    case "filtros-limpiar":
      Object.assign(mfEstado, {
        texto: "", tipo: "", estadoFiltro: "", cuenta: "", pagina: 1,
      });
      await mfCargarTab();
      break;
    case "dialogo-cerrar":
      mfCerrarDialogo();
      break;
    case "movimiento-abrir":
      mfAbrirDialogo("movimiento");
      break;
    case "transferencia-abrir":
      mfAbrirDialogo("transferencia");
      break;
    case "categorias-abrir":
      mfEstado.categoriaEditando = null;
      mfAbrirDialogo("categorias");
      break;
    case "recurrente-abrir":
      mfAbrirDialogo("recurrente");
      break;
    case "presupuesto-abrir":
      mfAbrirDialogo("presupuesto");
      break;
    case "meta-abrir":
      mfAbrirDialogo("meta");
      break;
    case "cuenta-abrir":
      mfAbrirDialogo("cuenta");
      break;
    case "tasa-abrir":
      mfAbrirDialogo("tasa");
      break;
    case "distribuir-abrir":
      mfAbrirDialogo("distribuir");
      break;
    case "aporte-abrir":
      mfEstado.aporteMeta = id;
      mfEstado.aporteTipo = boton.dataset.tipo || "aporte";
      mfAbrirDialogo("aporte", { metaId: id, aporteTipo: mfEstado.aporteTipo });
      break;
    case "categoria-editar":
      mfEstado.categoriaEditando = id;
      mfPintar();
      break;
    case "categoria-cancelar":
      mfEstado.categoriaEditando = null;
      mfPintar();
      break;
    case "categoria-archivar": {
      const categoria = (mfDatos.categorias || []).find((c) => String(c.id) === String(id));
      const archivar = categoria?.estado !== "archivada";
      const url = `/finanzas/categorias/${encodeURIComponent(id)}/archivar`;
      await mfEnviar(document.createElement("form"), { url, cuerpo: { archivar, origen: "panel" } });
      break;
    }
    case "pagina":
      mfEstado.pagina = Number(boton.dataset.pagina || 1);
      await mfCargarTab();
      break;
    case "anular":
      if (await confirmarAccion({ mensaje: mfTraducir("fin.confirmar_anular") })) {
        await mfEnviar(document.createElement("form"), { url: `/finanzas/movimientos/${id}/anular`, cuerpo: { motivo: "panel", origen: "panel" } });
      }
      break;
    case "eliminar-movimiento":
      if (await confirmarAccion({ mensaje: mfTraducir("fin.confirmar_eliminar"), peligro: true })) {
        await mfEnviar(document.createElement("form"), { url: `/finanzas/movimientos/${id}?confirmar=true`, metodo: "DELETE", cuerpo: { confirmar: true, origen: "panel" } });
      }
      break;
    case "pagar":
      await mfEnviar(document.createElement("form"), { url: `/finanzas/ocurrencias/${id}/pagar`, cuerpo: { origen: "panel" } });
      break;
    case "corregir":
      if (await confirmarAccion({ mensaje: mfTraducir("fin.confirmar_corregir"), peligro: true })) {
        await mfEnviar(document.createElement("form"), { url: `/finanzas/ocurrencias/${id}/corregir`, cuerpo: { origen: "panel" } });
      }
      break;
    case "cancelar-ocurrencia":
      if (await confirmarAccion({ mensaje: mfTraducir("fin.confirmar_cancelar") })) {
        await mfEnviar(document.createElement("form"), { url: `/finanzas/ocurrencias/${id}/cancelar`, cuerpo: { origen: "panel" } });
      }
      break;
    case "ver-simulacion": {
      try {
        mfEstado.simulacion = await api(`/finanzas/simulaciones/${id}`);
      } catch (error) { toast(mfTraducirErrorBackend(error?.message || error), true); }
      mfPintar();
      break;
    }
    case "exportar": {
      const enlace = document.createElement("a");
      enlace.href = `/api/finanzas/exportar?${mfQueryFiltros()}&formato=${encodeURIComponent(boton.dataset.formato)}`;
      enlace.download = "";
      document.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      break;
    }
    case "procesar-avisos": {
      boton.disabled = true;
      try {
        const resultado = await api("/finanzas/avisos/procesar", { method: "POST", body: {} });
        toast(`${resultado.entregados.length} ${mfTraducir("fin.avisos_entregados")}`);
        await mfRecargarTodo();
      } catch (error) { toast(mfTraducirErrorBackend(error?.message || error), true); } finally { boton.disabled = false; }
      break;
    }
    case "leido":
      await mfEnviar(document.createElement("form"), { url: `/finanzas/avisos/${id}/leido`, metodo: "POST", cuerpo: {} });
      break;
    default:
      break;
  }
}

async function vistaMisFinanzas() {
  setView(
    mfTraducir("fin.titulo"),
    mfTraducir("fin.lede"),
    `<div class="fin-view" id="fin-view">
      <div id="fin-wizard"></div>
      <div class="fin-shell">
        <aside class="fin-lateral" aria-label="${esc(mfTraducir("fin.nav.label"))}">
          ${typeof mfNavegacionHtml === "function" ? mfNavegacionHtml() : ""}
        </aside>
        <section class="fin-main" id="fin-main">
          <div id="fin-contenido" class="fin-contenido" aria-live="polite" aria-busy="false"></div>
        </section>
      </div>
      <div id="fin-dialog-host"></div>
    </div>`,
    `<button type="button" class="btn btn-ghost" id="fin-refrescar-top">${icon("refresh")}${esc(mfTraducir("fin.actualizar"))}</button>`,
    [{ label: mfTraducir("fin.titulo") }],
  );

  const root = document.getElementById("fin-view");
  root.addEventListener("click", mfAlClick);
  root.addEventListener("submit", mfAlEnviar);
  root.addEventListener("change", mfAlCambiar);
  root.addEventListener("input", mfAlInput);
  root.addEventListener("keydown", mfAlKeydownRegla);
  root.addEventListener("pointerdown", mfAlPointerDown);
  root.addEventListener("pointermove", mfAlPointerMove);
  root.addEventListener("pointerup", mfAlPointerFin);
  root.addEventListener("pointercancel", mfAlPointerFin);
  const recargar = () => mfRecargarTodo();
  const superior = document.getElementById("fin-refrescar-top");
  if (superior) superior.onclick = recargar;

  mfEstado.wizardPaso = mfEstado.wizardPaso || 1;
  await recargar();
  window.dispatchEvent(new CustomEvent("vexi-finanzas:tab", { detail: { tab: mfEstado.tab } }));
}

// ==================================================================
// MIS FINANZAS — PARCHE: gráfica interactiva + nuevo panel de Informes
// ------------------------------------------------------------------
// Cárgalo DESPUÉS del script de Mis Finanzas (mismo ámbito global).
// Redefine / envuelve funciones existentes; no necesita tocar el archivo
// original. Cuando quieras, puedes integrar cada bloque en su sitio y
// borrar este archivo.
//
// 1) Gráfica «Ingresos vs Gastos»: arrastrar con clic izquierdo,
//    Ctrl + rueda = zoom (anclado al cursor), Shift + rueda = desplazar.
// 2) La regla 50/30/20 YA NO está escrita a mano en el informe: títulos,
//    «Recomendado: X%» y barras salen de la configuración guardada.
// 3) Pestaña Informes rediseñada según la imagen de referencia.
// ==================================================================
(function () {
  // El parche es exclusivamente DOM: en pruebas sin documento se conservan
  // las funciones base, que son las que ejercita la suite de regresión.
  if (typeof document === "undefined") return;
  if (window.__mfParcheInformesCargado) return;
  window.__mfParcheInformesCargado = true;

  const tr = (clave) => mfTraducir(clave);
  const idioma = () => (typeof currentLang !== "undefined" && currentLang === "en" ? "en" : "es");
  const limitar = (v, a, b) => Math.min(b, Math.max(a, v));
  const big = (v) => {
    try { return BigInt(String(v ?? 0).split(".")[0] || "0"); } catch { return 0n; }
  };
  const pctDe = (parte, total) => {
    const t = big(total);
    if (t <= 0n) return 0;
    return Number((big(parte) * 1000n) / t) / 10;
  };
  const nf = (dec) => new Intl.NumberFormat(idioma(), { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const fmtPct = (n, dec = 1) => `${nf(dec).format(n)}%`;
  const fmtPuntos = (n) => `${n < 0 ? "−" : "+"}${nf(1).format(Math.abs(n))} ${tr("fin.puntos")}`;
  const plantilla = (texto, p) => String(texto)
    .replace("{a}", p.necesidades).replace("{b}", p.deseos).replace("{c}", p.ahorro);

  // ================================================================
  // 1. GRÁFICA DE FLUJO: arrastrar, zoom con rueda y desplazamiento
  // ================================================================
  // graficaDesplazo ahora se cuenta en TRAMOS (antes en ventanas completas).

  function efectivaEscala(lista) {
    const hayHora = lista.some((m) => m.t % 86400000 !== 0);
    return mfEstado.graficaEscala === "hora" && !hayHora ? "dia" : mfEstado.graficaEscala;
  }

  function ahoraTramo(escala) {
    const hoy = new Date();
    return mfInicioTramo(
      escala === "hora" ? Date.now() : Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()),
      escala,
    );
  }

  /** Cuántos tramos hacia atrás hay datos: evita perderse en el vacío. */
  function maxDesplazo(lista, escala, ahora) {
    if (!lista.length) return 0;
    const minimo = mfInicioTramo(Math.min(...lista.map((m) => m.t)), escala);
    let tramos = 0;
    if (escala === "hora") tramos = Math.round((ahora - minimo) / 3600000);
    else if (escala === "dia") tramos = Math.round((ahora - minimo) / 86400000);
    else {
      const a = new Date(ahora);
      const b = new Date(minimo);
      tramos = escala === "mes"
        ? (a.getUTCFullYear() - b.getUTCFullYear()) * 12 + (a.getUTCMonth() - b.getUTCMonth())
        : a.getUTCFullYear() - b.getUTCFullYear();
    }
    return Math.max(0, tramos);
  }

  mfGraficaFlujoHtml = function () {
    const { lista, moneda } = mfGraficaMovimientos();
    const escala = efectivaEscala(lista);
    const hayHora = lista.some((m) => m.t % 86400000 !== 0);
    const ventanas = MF_GRAFICA_VENTANAS[escala];
    const nivel = Math.min(Math.max(mfEstado.graficaZoom[escala] ?? 0, 0), ventanas.length - 1);
    const cantidad = ventanas[nivel];
    const ahora = ahoraTramo(escala);
    const maximo_desplazo = maxDesplazo(lista, escala, ahora);
    mfEstado.graficaDesplazo = limitar(Math.max(0, mfEstado.graficaDesplazo), 0, maximo_desplazo);
    const desplazo = mfEstado.graficaDesplazo;
    const tramos = [];
    for (let i = cantidad - 1; i >= 0; i -= 1) {
      tramos.push({ inicio: mfTramoAnterior(ahora, escala, i + desplazo), ingresos: 0, gastos: 0 });
    }
    const indice = new Map(tramos.map((t, i) => [t.inicio, i]));
    lista.forEach((m) => {
      const i = indice.get(mfInicioTramo(m.t, escala));
      if (i !== undefined) { tramos[i].ingresos += m.ingreso; tramos[i].gastos += m.gasto; }
    });
    const hayDatos = tramos.some((t) => t.ingresos || t.gastos);
    const maximo = Math.max(...tramos.flatMap((t) => [t.ingresos, t.gastos]), 1);
    const ancho = 600;
    const alto = 200;
    const n = tramos.length;
    const paso = n > 1 ? ancho / (n - 1) : 0;
    const x = (i) => (n > 1 ? i * paso : ancho / 2);
    const y = (v) => alto - (v / maximo) * alto;
    const puntos = (campo) => tramos.map((t, i) => `${x(i).toFixed(1)},${y(t[campo]).toFixed(1)}`).join(" ");
    const nIngresos = mfTraducir("fin.grafica.ingresos");
    const nGastos = mfTraducir("fin.grafica.gastos");
    const rango = `${mfEtiquetaTramo(tramos[0].inicio, escala, true)} – ${mfEtiquetaTramo(tramos[n - 1].inicio, escala, true)}`;
    const banda = n > 1 ? paso : ancho;
    const zonas = tramos.map((t, i) => {
      const izq = n > 1 ? Math.max(0, x(i) - banda / 2) : 0;
      const dato = `${mfEtiquetaTramo(t.inicio, escala, true)} · ${nIngresos}: ${mfDinero(Math.round(t.ingresos), moneda)} · ${nGastos}: ${mfDinero(Math.round(t.gastos), moneda)}`;
      return `<rect class="fin-flujo-zona" x="${izq.toFixed(1)}" y="0" width="${banda.toFixed(1)}" height="${alto}"><title>${esc(dato)}</title></rect>`;
    }).join("");
    const dots = (campo, clase) => (n > 31 ? "" : tramos.map((t, i) => `<path class="fin-flujo-punto ${clase}" d="M${x(i).toFixed(1)} ${y(t[campo]).toFixed(1)}h0"></path>`).join(""));
    const marcas = Math.min(n, 6);
    const etiquetasX = Array.from({ length: marcas }, (_, k) => (marcas > 1 ? Math.round((k * (n - 1)) / (marcas - 1)) : 0))
      .filter((v, i, a) => a.indexOf(v) === i)
      .map((i) => `<span style="left:${(x(i) / ancho * 100).toFixed(2)}%">${esc(mfEtiquetaTramo(tramos[i].inicio, escala, false))}</span>`).join("");
    const fracciones = [1, 0.75, 0.5, 0.25, 0];
    const etiquetasY = fracciones.map((f) => `<span style="top:${((1 - f) * 100).toFixed(0)}%">${esc(mfCompacto(maximo * f, moneda))}</span>`).join("");
    const rejilla = fracciones.map((f) => `<line class="fin-grafica-rejilla" x1="0" x2="${ancho}" y1="${(alto - f * alto).toFixed(1)}" y2="${(alto - f * alto).toFixed(1)}"></line>`).join("");
    const botonEscala = MF_GRAFICA_ESCALAS.map(([id, clave]) => {
      const bloqueada = id === "hora" && !hayHora;
      return `<button type="button" class="fin-flujo-escala${id === escala ? " is-activo" : ""}" data-fin-action="grafica-escala" data-escala="${id}" aria-pressed="${id === escala}"${bloqueada ? ` disabled title="${esc(mfTraducir("fin.grafica.sin_hora"))}"` : ""}>${esc(mfTraducir(clave))}</button>`;
    }).join("");
    const control = (accion, dir, icono, texto, bloqueado) => `<button type="button" class="fin-flujo-control" data-fin-action="${accion}" data-dir="${dir}" aria-label="${esc(texto)}" title="${esc(texto)}"${bloqueado ? " disabled" : ""}>${icono}</button>`;
    const cuerpo = hayDatos
      ? `<div class="fin-flujo-plano">
        <div class="fin-flujo-y" aria-hidden="true">${etiquetasY}</div>
        <svg class="fin-flujo-svg" viewBox="0 0 ${ancho} ${alto}" preserveAspectRatio="none" role="img" aria-label="${esc(`${nIngresos} / ${nGastos} · ${rango}`)}">
          ${rejilla}
          <polyline class="fin-flujo-linea is-ingresos" points="${puntos("ingresos")}"></polyline>
          <polyline class="fin-flujo-linea is-gastos" points="${puntos("gastos")}"></polyline>
          ${dots("ingresos", "is-ingresos")}${dots("gastos", "is-gastos")}
          ${zonas}
        </svg>
        <div class="fin-flujo-x" aria-hidden="true">${etiquetasX}</div>
      </div>`
      : `<div class="fin-flujo-plano fin-flujo-plano-vacio"><p class="fin-flujo-vacio">${esc(lista.length
        ? mfTraducir("fin.grafica.sin_tramo")
        : mfTraducir("fin.grafica.sin_datos"))}</p></div>`;
    return `<section class="fin-bloque fin-flujo-card" data-fin-flujo data-escala="${escala}" data-n="${n}" data-max="${maximo_desplazo}" aria-label="${esc(mfTraducir("fin.grafica.titulo"))}">
    <header class="fin-bloque-head">
      <div class="fin-flujo-titulo">
        <h3>${esc(mfTraducir("fin.grafica.titulo"))}</h3>
        <p class="fin-bloque-subtitulo">${esc(rango)}</p>
      </div>
      <div class="fin-flujo-meta" aria-hidden="true">
        <span class="fin-flujo-leyenda"><i class="fin-punto-ingresos"></i>${esc(nIngresos)}</span>
        <span class="fin-flujo-leyenda"><i class="fin-flujo-punto-gastos"></i>${esc(nGastos)}</span>
      </div>
    </header>
    <div class="fin-bloque-body">
      <div class="fin-flujo-barra">
        <div class="fin-flujo-escalas" role="group" aria-label="${esc(mfTraducir("fin.grafica.escala"))}">${botonEscala}</div>
        <div class="fin-flujo-controles" role="group" aria-label="${esc(mfTraducir("fin.grafica.zoom"))}">
          ${control("grafica-mover", "-1", "‹", mfTraducir("fin.grafica.anterior"), desplazo >= maximo_desplazo)}
          ${control("grafica-mover", "1", "›", mfTraducir("fin.grafica.siguiente"), desplazo === 0)}
          ${control("grafica-zoom", "out", "−", mfTraducir("fin.grafica.alejar"), nivel >= ventanas.length - 1)}
          ${control("grafica-zoom", "in", "+", mfTraducir("fin.grafica.acercar"), nivel <= 0)}
        </div>
      </div>
      ${cuerpo}
      ${hayDatos || lista.length ? `<p class="fin-flujo-ayuda">${esc(mfTraducir("fin.grafica.ayuda_interaccion"))}</p>` : ""}
    </div>
  </section>`;
  };

  /** Repinta solo la tarjeta de la gráfica (no todo el panel). */
  function repintarGrafica() {
    const actual = document.querySelector("[data-fin-flujo]");
    if (!actual) return;
    const molde = document.createElement("template");
    molde.innerHTML = mfGraficaFlujoHtml().trim();
    const nueva = molde.content.firstElementChild;
    if (nueva) actual.replaceWith(nueva);
  }
  window.mfRepintarGrafica = repintarGrafica;

  function zoomEn(card, delta, fraccion) {
    const escala = card.dataset.escala;
    const ventanas = MF_GRAFICA_VENTANAS[escala];
    if (!ventanas) return;
    const n = Number(card.dataset.n) || ventanas[0];
    const max = Number(card.dataset.max) || 0;
    const nivel = limitar(mfEstado.graficaZoom[escala] ?? 0, 0, ventanas.length - 1);
    const nuevo = limitar(nivel + delta, 0, ventanas.length - 1);
    if (nuevo === nivel) return;
    const n2 = ventanas[nuevo];
    // El tramo bajo el cursor se queda bajo el cursor tras el zoom.
    const idx = Math.round(fraccion * (n - 1));
    const distancia = mfEstado.graficaDesplazo + (n - 1 - idx);
    const idx2 = Math.round(fraccion * (n2 - 1));
    mfEstado.graficaZoom[escala] = nuevo;
    mfEstado.graficaDesplazo = limitar(distancia - (n2 - 1 - idx2), 0, max);
    repintarGrafica();
  }

  let arrastre = null;

  function alMoverArrastre(e) {
    if (!arrastre || e.pointerId !== arrastre.id) return;
    const nuevo = limitar(arrastre.base + Math.round((e.clientX - arrastre.x0) / arrastre.paso), 0, arrastre.max);
    if (nuevo !== mfEstado.graficaDesplazo) {
      mfEstado.graficaDesplazo = nuevo;
      repintarGrafica();
    }
  }

  function alSoltarArrastre(e) {
    if (!arrastre || e.pointerId !== arrastre.id) return;
    arrastre.raiz.classList.remove("is-arrastrando-grafica");
    document.removeEventListener("pointermove", alMoverArrastre);
    document.removeEventListener("pointerup", alSoltarArrastre);
    document.removeEventListener("pointercancel", alSoltarArrastre);
    arrastre = null;
  }

  function alPointerDownGrafica(e) {
    if (e.button !== undefined && e.button !== 0) return;
    const plano = e.target?.closest?.(".fin-flujo-plano");
    const card = plano?.closest?.("[data-fin-flujo]");
    const svg = plano?.querySelector?.(".fin-flujo-svg");
    if (!card || !svg) return;
    const n = Number(card.dataset.n) || 0;
    const ancho = svg.getBoundingClientRect().width;
    if (n < 2 || !ancho) return;
    e.preventDefault();
    const raiz = document.getElementById("fin-view");
    arrastre = {
      id: e.pointerId,
      x0: e.clientX,
      base: mfEstado.graficaDesplazo,
      paso: Math.max(2, ancho / (n - 1)),
      max: Number(card.dataset.max) || 0,
      raiz,
    };
    raiz?.classList.add("is-arrastrando-grafica");
    document.addEventListener("pointermove", alMoverArrastre);
    document.addEventListener("pointerup", alSoltarArrastre);
    document.addEventListener("pointercancel", alSoltarArrastre);
  }

  const rueda = { t: 0, acumulado: 0 };

  function alWheelGrafica(e) {
    if (!e.ctrlKey && !e.shiftKey) return; // sin modificadores: la página se desplaza normal
    const plano = e.target?.closest?.(".fin-flujo-plano");
    const card = plano?.closest?.("[data-fin-flujo]");
    if (!card) return;
    e.preventDefault();
    const n = Number(card.dataset.n) || 0;
    const max = Number(card.dataset.max) || 0;
    if (e.ctrlKey) {
      const ahora = performance.now();
      if (ahora - rueda.t < 70) return; // el trackpad dispara decenas de eventos
      rueda.t = ahora;
      const svg = plano.querySelector(".fin-flujo-svg") || plano;
      const rect = svg.getBoundingClientRect();
      const fraccion = rect.width ? limitar((e.clientX - rect.left) / rect.width, 0, 1) : 0.5;
      zoomEn(card, e.deltaY < 0 ? -1 : 1, fraccion);
      return;
    }
    const bruto = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    rueda.acumulado += e.deltaMode === 1 ? bruto * 33 : bruto;
    const muescas = Math.trunc(rueda.acumulado / 100);
    if (!muescas) return;
    rueda.acumulado -= muescas * 100;
    const porMuesca = Math.max(1, Math.round(n / 10));
    // Rueda hacia abajo/derecha = hacia el presente; hacia arriba/izquierda = pasado.
    mfEstado.graficaDesplazo = limitar(mfEstado.graficaDesplazo - muescas * porMuesca, 0, max);
    repintarGrafica();
  }

  // ================================================================
  // 2. INFORMES: estado, consultas y envoltorios
  // ================================================================
  mfEstado.informeMes = mfEstado.informeMes || mfHoy().slice(0, 7);
  mfEstado.informeHistorialAbierto = false;
  mfEstado.informesMasAbierto = false;
  mfDatos.informeResumen = null;

  function rangoMes(mes) {
    const [a, m] = String(mes).split("-").map(Number);
    const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
    const finMes = `${mes}-${String(ultimo).padStart(2, "0")}`;
    const hoy = mfHoy();
    // Como en el resto de Mis Finanzas, el rango nunca llega a una fecha futura.
    return { desde: `${mes}-01`, hasta: finMes > hoy ? hoy : finMes };
  }

  /**
   * Formas de pedir el mes, de la más segura a la más general. Primero los
   * períodos con nombre (los mismos del selector de Mis Finanzas) y después el
   * rango explícito. Se usa la primera que el servidor acepte.
   */
  function consultasInforme() {
    const mes = mfEstado.informeMes;
    const [a, m] = mfHoy().slice(0, 7).split("-").map(Number);
    const mesActual = `${a}-${String(m).padStart(2, "0")}`;
    const mesPrevio = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
    const { desde, hasta } = rangoMes(mes);
    const lista = [];
    if (mes === mesActual) lista.push("periodo=este_mes");
    else if (mes === mesPrevio) lista.push("periodo=mes_anterior");
    lista.push(`desde=${desde}&hasta=${hasta}`);
    lista.push(`periodo=personalizado&desde=${desde}&hasta=${hasta}`);
    return lista;
  }

  function queryInforme() {
    return mfEstado.informeQuery || consultasInforme()[0];
  }

  async function pedirInforme(ruta) {
    let ultimo;
    for (const q of consultasInforme()) {
      try {
        const respuesta = await api(`${ruta}?${q}`);
        mfEstado.informeQuery = q; // el export usa la misma forma que ya funcionó
        return respuesta;
      } catch (error) {
        ultimo = error;
      }
    }
    throw ultimo;
  }

  // El export usa mfQueryFiltros: en Informes exporta el mes consultado.
  const queryFiltrosBase = mfQueryFiltros;
  mfQueryFiltros = function () {
    return mfEstado.tab === "informes" ? queryInforme() : queryFiltrosBase();
  };

  // El selector de mes sustituye al selector de período en esta pestaña.
  const contextoBase = mfContextoHtml;
  mfContextoHtml = function () {
    return mfEstado.tab === "informes" ? "" : contextoBase();
  };

  const lineasBase = mfLineasHtml;
  mfLineasHtml = function (serie, opciones = {}) {
    const html = lineasBase(serie, opciones);
    return opciones.sinTitulo ? html.replace(/<figcaption>[\s\S]*?<\/figcaption>/, "") : html;
  };

  const cargarTabBase = mfCargarTab;
  mfCargarTab = async function (opciones = {}) {
    if (mfEstado.tab !== "informes") return cargarTabBase(opciones);
    const gestionar = opciones.gestionarEstado !== false;
    if (gestionar) {
      mfEstado.cargando = true;
      mfEstado.error = "";
      mfPintar();
    }
    try {
      mfEstado.informeQuery = "";
      [mfDatos.informes, mfDatos.informeResumen, mfDatos.comparacion, mfDatos.evolucion] = await Promise.all([
        pedirInforme("/finanzas/informes"),
        pedirInforme("/finanzas/resumen").catch((error) => {
          // Sin resumen el informe se dibuja igual con lo demás; el error se avisa.
          if (gestionar) toast(`${tr("fin.error")}: ${mfMensajeError(error)}`, true);
          return null;
        }),
        api("/finanzas/informes/comparar?actual=este_mes&anterior=mes_anterior").catch(() => null),
        api("/finanzas/informes?periodo=ultimos_12_meses").then((r) => r.evolucion).catch(() => []),
      ]);
    } catch (error) {
      mfEstado.error = mfMensajeError(error);
      if (gestionar) toast(`${tr("fin.error")}: ${mfEstado.error}`, true);
    } finally {
      if (gestionar) {
        mfEstado.cargando = false;
        mfPintar();
      }
    }
  };

  // ================================================================
  // 3. INFORMES: porcentajes de la regla (nada quemado)
  // ================================================================
  /** Porcentajes de la regla del usuario: informe del servidor o, si no vienen, su configuración. */
  function porcentajesRegla() {
    const p = mfDatos.informes?.regla5020?.porcentajes;
    const valido = (x) => x !== null && x !== undefined && x !== "" && Number.isFinite(Number(x)) && Number(x) >= 0 && Number(x) <= 100;
    if (p && valido(p.necesidades) && valido(p.deseos) && valido(p.ahorro)) {
      return { necesidades: Number(p.necesidades), deseos: Number(p.deseos), ahorro: Number(p.ahorro) };
    }
    return mfPorcentajes5020(mfDatos.estado?.configuracion || {});
  }

  const etiquetasGrupo = () => ({
    necesidades: tr("fin.regla.necesidades"),
    deseos: tr("fin.regla.deseos"),
    ahorro: tr("fin.regla.ahorro"),
  });

  /** Bloque de la regla al que pertenece una categoría (si el dato existe en la categoría). */
  function bloqueDeCategoria(nombre) {
    const c = (mfDatos.categorias || []).find((x) => x.nombre === nombre);
    const v = String(c?.bloque ?? c?.grupo_5020 ?? c?.regla_5020 ?? c?.grupo ?? "").toLowerCase();
    if (v.startsWith("necesid")) return "necesidades";
    if (v.startsWith("deseo") || v.startsWith("discrec") || v.startsWith("ocio")) return "deseos";
    if (v.startsWith("ahorr") || v.startsWith("inver")) return "ahorro";
    return "";
  }

  function etiquetaMes(mes) {
    const [a, m] = String(mes).split("-").map(Number);
    if (!a || !m) return String(mes);
    const nombre = new Intl.DateTimeFormat(idioma(), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(a, m - 1, 1)));
    return `${nombre.charAt(0).toUpperCase()}${nombre.slice(1)} ${a}`;
  }

  function ultimosMeses(cantidad) {
    const hoy = mfHoy();
    let a = Number(hoy.slice(0, 4));
    let m = Number(hoy.slice(5, 7));
    const salida = [];
    for (let i = 0; i < cantidad; i += 1) {
      salida.push(`${String(a).padStart(4, "0")}-${String(m).padStart(2, "0")}`);
      m -= 1;
      if (m === 0) { m = 12; a -= 1; }
    }
    return salida;
  }

  // ----------------------------------------------------------------
  // Piezas del informe
  // ----------------------------------------------------------------
  function cabeceraInforme(p) {
    const titulo = plantilla(tr("fin.informe.titulo"), p);
    const exportar = (formato, texto, clase) => `<button type="button" class="fin-inf-exp ${clase}" data-fin-action="exportar" data-formato="${formato}" title="${esc(tr("fin.exportar"))} ${esc(texto)}" aria-label="${esc(tr("fin.exportar"))} ${esc(texto)}">${esc(texto)}</button>`;
    return `<header class="fin-inf-head">
      <div class="fin-inf-titulo">
        <h2>${esc(titulo)}</h2>
        <p>${esc(tr("fin.informe.subtitulo"))}</p>
      </div>
      <div class="fin-inf-head-acciones">
        <span class="fin-inf-chip">${icon("calendarDays", 'class="fin-icono"')}${esc(etiquetaMes(mfEstado.informeMes))}</span>
        ${exportar("csv", "CSV", "is-csv")}${exportar("excel", "Excel", "is-excel")}${exportar("pdf", "PDF", "is-pdf")}
      </div>
    </header>`;
  }

  function selectorMes() {
    const meses = ultimosMeses(12);
    const evolucion = new Map((mfDatos.evolucion || mfDatos.informes?.evolucion || []).map((f) => [String(f.periodo), f]));
    const moneda = mfDatos.estado?.monedaInformes || "COP";
    const historial = mfEstado.informeHistorialAbierto ? `<div class="fin-inf-historial" id="fin-inf-historial">
      <ul>${meses.map((mes) => {
        const fila = evolucion.get(mes);
        const detalle = fila ? `${tr("fin.gastos")}: ${mfDinero(fila.gastos || 0, moneda)}` : tr("fin.informe.sin_datos_mes");
        return `<li><button type="button" class="fin-inf-mes${mes === mfEstado.informeMes ? " is-activo" : ""}" data-fin-action="informe-mes" data-mes="${mes}"${mes === mfEstado.informeMes ? ' aria-current="true"' : ""}><strong>${esc(etiquetaMes(mes))}</strong><small>${esc(detalle)}</small></button></li>`;
      }).join("")}</ul>
    </div>` : "";
    return `<section class="fin-bloque fin-inf-selector">
      <header class="fin-bloque-head"><h3>${esc(tr("fin.informe.selecciona_mes"))}</h3></header>
      <form class="fin-inf-selector-form" data-fin-form="informe-mes">
        <label>${esc(tr("fin.informe.mes_label"))}
          <input type="month" name="mes" value="${esc(mfEstado.informeMes)}" max="${esc(mfHoy().slice(0, 7))}" required>
        </label>
        <button type="submit" class="btn btn-primary btn-sm">${esc(tr("fin.informe.consultar"))}</button>
        <button type="button" class="btn btn-outline btn-sm fin-inf-historial-btn" data-fin-action="informe-historial" aria-expanded="${mfEstado.informeHistorialAbierto}"${mfEstado.informeHistorialAbierto ? ' aria-controls="fin-inf-historial"' : ""}>${icon("calendarDays", 'class="fin-icono"')}${esc(tr("fin.informe.anteriores"))}</button>
      </form>
      ${historial}
    </section>`;
  }

  function resumenMes(totales, moneda) {
    const ingreso = big(totales.ingresosRecibidos);
    const gastado = big(totales.gastosPagados);
    const usado = pctDe(gastado, ingreso);
    const tile = (icono, etiqueta, valor) => `<div class="fin-inf-tile">
      <span class="fin-inf-tile-icono" aria-hidden="true">${icon(icono, 'class="fin-icono"')}</span>
      <span class="fin-inf-tile-cuerpo"><small>${esc(etiqueta)}</small><strong>${esc(valor)}</strong></span>
    </div>`;
    return mfBloque(tr("fin.informe.resumen_mes"), `
      <div class="fin-inf-hero">${tile("wallet", tr("fin.informe.ingreso_total"), mfDinero(ingreso, moneda))}</div>
      <div class="fin-inf-tiles">
        ${tile("inbox", tr("fin.informe.total_gastado"), mfDinero(gastado, moneda))}
        ${tile("wallet", tr("fin.informe.saldo_disponible"), mfDinero(ingreso - gastado, moneda))}
        ${tile("activity", tr("fin.informe.ingreso_usado"), fmtPct(usado))}
      </div>
      <div class="fin-inf-uso">
        <p><span>${esc(tr("fin.informe.has_usado"))} <strong>${esc(fmtPct(usado))}</strong> ${esc(tr("fin.informe.de_tu_ingreso"))}</span>
          <span>${esc(mfDinero(gastado, moneda))} ${esc(tr("fin.de"))} ${esc(mfDinero(ingreso, moneda))}</span></p>
        ${mfProgreso(limitar(usado, 0, 100), tr("fin.informe.ingreso_usado"))}
      </div>`);
  }

  function distribucion(p, regla, ingresoMes, moneda) {
    const titulo = tr("fin.informe.real_vs_recomendada");
    if (!regla || regla.activa === false) {
      return mfBloque(titulo, `<p class="fin-vacio">${esc(regla?.motivo || tr("fin.regla.inactiva"))}</p>`);
    }
    const nombres = etiquetasGrupo();
    const sumaObjetivos = MF_GRUPOS_5020.reduce((acc, g) => acc + big(regla.objetivos?.[g]), 0n);
    const base = ingresoMes > 0n ? ingresoMes : sumaObjetivos;
    const tarjetas = MF_GRUPOS_5020.map((g) => {
      const observado = big(regla.observado?.[g]);
      const real = pctDe(observado, base);
      const recomendado = p[g];
      const dif = Math.round((real - recomendado) * 10) / 10;
      const mensaje = g === "ahorro"
        ? (dif >= 0
          ? tr("fin.informe.ahorro_ok")
          : tr("fin.informe.ahorro_bajo"))
        : (dif <= 0
          ? tr("fin.informe.gasto_ok")
          : tr("fin.informe.gasto_excedido"));
      const alerta = g === "ahorro" ? dif < 0 : dif > 0;
      return `<article class="fin-dist-card is-${g}">
        <h4>${esc(nombres[g])}</h4>
        <p class="fin-dist-valor"><strong>${esc(fmtPct(real))}</strong><small>${esc(tr("fin.informe.de_tu_ingreso"))}</small></p>
        <div class="fin-dist-pista" role="img" aria-label="${esc(`${nombres[g]}: ${fmtPct(real)} · ${tr("fin.informe.recomendado")}: ${recomendado}%`)}">
          <span class="fin-dist-relleno" style="width:${limitar(real, 0, 100)}%"></span>
          <i class="fin-dist-marca" style="left:${limitar(recomendado, 0, 100)}%"></i>
        </div>
        <p class="fin-dist-meta"><span>${esc(tr("fin.informe.recomendado"))}: <b>${recomendado}%</b></span><span>${esc(tr("fin.informe.diferencia"))}: <b>${esc(fmtPuntos(dif))}</b></span></p>
        <p class="fin-dist-gastado"><span>${esc(g === "ahorro" ? tr("fin.informe.ahorrado") : tr("fin.informe.gastado"))}</span><strong>${esc(mfDinero(observado, moneda))}</strong></p>
        <p class="fin-dist-mensaje${alerta ? " is-alerta" : ""}">${esc(mensaje)}</p>
      </article>`;
    }).join("");
    return mfBloque(titulo, `
      <p class="fin-dist-leyenda"><span><i class="fin-dist-punto"></i>${esc(tr("fin.informe.real"))}</span><span><i class="fin-dist-raya"></i>${esc(tr("fin.informe.recomendado_pct"))}</span></p>
      <div class="fin-dist-grid">${tarjetas}</div>`);
  }

  function dona(regla, moneda) {
    const nombres = etiquetasGrupo();
    const valores = MF_GRUPOS_5020.map((g) => big(regla?.observado?.[g]));
    const total = valores.reduce((a, b) => a + b, 0n);
    if (total <= 0n) {
      return mfEstadoVacioHtml(
        tr("fin.informe.sin_gastos"),
        tr("fin.informe.sin_gastos_detalle"),
        "activity",
      );
    }
    let acumulado = 0;
    const segmentos = MF_GRUPOS_5020.map((g, i) => {
      const fraccion = Number((valores[i] * 10000n) / total) / 100;
      const circulo = fraccion > 0
        ? `<circle class="fin-dona-seg is-${g}" cx="21" cy="21" r="15.9155" pathLength="100" stroke-dasharray="${fraccion} ${100 - fraccion}" stroke-dashoffset="${(25 - acumulado).toFixed(2)}"><title>${esc(nombres[g])}: ${esc(mfDinero(valores[i], moneda))}</title></circle>`
        : "";
      acumulado += fraccion;
      return circulo;
    }).join("");
    const leyenda = MF_GRUPOS_5020.map((g, i) => `<li><i class="fin-cat-punto is-${g}"></i><span>${esc(nombres[g])}</span><strong>${esc(mfDinero(valores[i], moneda))}</strong><small>${esc(fmtPct(pctDe(valores[i], total)))}</small></li>`).join("");
    return `<div class="fin-dona-wrap">
      <svg class="fin-dona" viewBox="0 0 42 42" role="img" aria-label="${esc(tr("fin.informe.distribucion_gastos"))}">
        <circle class="fin-dona-fondo" cx="21" cy="21" r="15.9155"></circle>${segmentos}
      </svg>
      <ul class="fin-dona-leyenda">${leyenda}</ul>
    </div>`;
  }

  function categoriasTop(cats, gastado, moneda) {
    if (!cats.length) {
      return mfEstadoVacioHtml(
        tr("fin.categoria.vacia"),
        tr("fin.categoria.vacia_detalle"),
        "activity",
      );
    }
    const max = Number(cats[0].total) || 1;
    return `<ul class="fin-cat-barras">${cats.slice(0, 5).map((c) => {
      const bloque = bloqueDeCategoria(c.nombre);
      return `<li>
        <div class="fin-cat-fila"><span class="fin-cat-nombre"><i class="fin-cat-punto${bloque ? ` is-${bloque}` : ""}"></i>${esc(c.nombre)}</span>
          <span class="fin-cat-valor"><b>${esc(mfDinero(c.total, moneda))}</b><em>${esc(fmtPct(pctDe(c.total, gastado)))}</em></span></div>
        <div class="fin-cat-pista"><span class="${bloque ? `is-${bloque}` : ""}" style="width:${Math.max(2, Math.round((Number(c.total) / max) * 100))}%"></span></div>
      </li>`;
    }).join("")}</ul>`;
  }

  function comparativa(totales, moneda) {
    const barras = [
      ["is-ingreso", tr("fin.es.recibido"), totales.ingresosRecibidos],
      ["is-ingreso-pendiente", tr("fin.es.por_recibir"), totales.ingresosEsperados],
      ["is-gasto", tr("fin.es.pagado"), totales.gastosPagados],
      ["is-gasto-pendiente", tr("fin.es.por_pagar"), totales.gastosPendientes],
    ].map(([clase, etiqueta, valor]) => ({ clase, etiqueta, valor: big(valor) }));
    const max = barras.reduce((m, b) => (b.valor > m ? b.valor : m), 0n);
    if (max <= 0n) {
      return mfEstadoVacioHtml(
        tr("fin.informe.sin_flujo"),
        tr("fin.informe.sin_flujo_detalle"),
        "activity",
      );
    }
    return `<div class="fin-comp" role="list">${barras.map((b) => {
      const alto = Math.max(1, Math.round(Number((b.valor * 1000n) / max) / 10));
      return `<div class="fin-comp-col" role="listitem" aria-label="${esc(`${b.etiqueta}: ${mfDinero(b.valor, moneda)}`)}">
        <span class="fin-comp-valor">${esc(mfCompacto(Number(b.valor), moneda))}</span>
        <div class="fin-comp-pista"><span class="fin-comp-barra ${b.clase}" style="height:${alto}%"></span></div>
        <small>${esc(b.etiqueta)}</small>
      </div>`;
    }).join("")}</div>`;
  }

  function tarjetaGrafica(icono, titulo, subtitulo, contenido) {
    return `<section class="fin-bloque fin-inf-card">
      <header class="fin-inf-card-head"><span class="fin-inf-card-titulo">${icon(icono, 'class="fin-icono"')}${esc(titulo)}</span>${subtitulo ? `<p>${esc(subtitulo)}</p>` : ""}</header>
      <div class="fin-bloque-body">${contenido}</div>
    </section>`;
  }

  function detalleCategorias(cats, ingreso, moneda) {
    const nombres = etiquetasGrupo();
    if (!cats.length) {
      return mfBloque(tr("fin.informe.detalle"), `<p class="fin-vacio">${esc(tr("fin.informe.sin_categorias"))}</p>`);
    }
    return mfBloque(tr("fin.informe.detalle"), `<ul class="fin-detalle-cat">${cats.map((c) => {
      const bloque = bloqueDeCategoria(c.nombre);
      const partes = [];
      if (bloque) partes.push(`${tr("fin.informe.bloque")}: ${nombres[bloque]}`);
      partes.push(`${tr("fin.informe.pct_ingreso")}: ${fmtPct(pctDe(c.total, ingreso))}`);
      return `<li>
        <div class="fin-detalle-fila"><span class="fin-cat-nombre"><i class="fin-cat-punto${bloque ? ` is-${bloque}` : ""}"></i>${esc(c.nombre)}</span><strong>${esc(mfDinero(c.total, moneda))}</strong></div>
        <small>${esc(partes.join(" · "))}</small>
      </li>`;
    }).join("")}</ul>`);
  }

  /** Comparación y pregunta a la IA: siguen disponibles, plegadas al final. */
  function masHerramientas(moneda) {
    const comparacion = mfDatos.comparacion;
    const respuesta = mfDatos.respuestaIA;
    const tabla = comparacion ? `<div class="fin-tabla-wrap" tabindex="0" role="region" aria-label="${esc(tr("fin.comparacion_periodos"))}"><table class="fin-tabla">
      <thead><tr><th scope="col"><span class="sr-only">${esc(tr("fin.metrica"))}</span></th><th scope="col">${esc(comparacion.periodos.actual)}</th><th scope="col">${esc(comparacion.periodos.anterior)}</th><th scope="col">Δ</th></tr></thead>
      <tbody>${[["fin.ingresos", "ingresos"], ["fin.gastos", "gastos"], ["fin.balance", "balance"]].map(([k, campo]) => `<tr><td>${esc(tr(k))}</td><td class="fin-num">${esc(mfDinero(comparacion[campo].actual, moneda))}</td><td class="fin-num">${esc(mfDinero(comparacion[campo].anterior, moneda))}</td><td>${esc(String(comparacion[campo].porcentaje ?? "—"))}%</td></tr>`).join("")}</tbody>
    </table></div><small>${esc(comparacion.nota)}</small>` : `<p class="fin-vacio">—</p>`;
    const contenido = `
      <h4 class="fin-inf-sub">${esc(tr("fin.comparacion_periodos"))}</h4>${tabla}
      <h4 class="fin-inf-sub">${esc(tr("fin.preguntar"))}</h4>
      <form data-fin-form="ia" class="fin-forma-ia">
        <label class="sr-only" for="fin-pregunta-ia">${esc(tr("fin.preguntar.accion"))}</label>
        <textarea id="fin-pregunta-ia" name="pregunta" rows="2" placeholder="${esc(tr("fin.preguntar.placeholder"))}" required></textarea>
        <button type="submit" class="btn btn-outline btn-sm">${esc(tr("fin.preguntar.accion"))}</button>
      </form>
      ${respuesta ? `<div class="fin-respuesta"><p>${esc(respuesta.texto)}</p><small>${esc(respuesta.origen)}</small></div>` : ""}
      <p class="fin-aviso-legal">${esc(tr("fin.privacidad"))}</p>`;
    return mfBloquePlegable(tr("fin.informe.mas"), contenido, { clave: "informes-mas", abierto: !!mfEstado.informesMasAbierto });
  }

  mfInformesHtml = function () {
    const info = mfDatos.informes;
    const resumen = mfDatos.informeResumen;
    const moneda = resumen?.monedaInformes || resumen?.moneda || mfDatos.estado?.monedaInformes || "COP";
    const p = porcentajesRegla();
    const totales = resumen?.totales || {};
    const ingreso = big(totales.ingresosRecibidos);
    const gastado = big(totales.gastosPagados);
    const cats = (resumen?.graficos?.porCategoria || [])
      .map((f) => ({ nombre: f.categoria || "—", total: big(f.total) }))
      .filter((f) => f.total > 0n)
      .sort((a, b) => (a.total === b.total ? 0 : a.total < b.total ? 1 : -1));
    const seccion = (icono, texto) => `<h3 class="fin-inf-seccion">${icon(icono, 'class="fin-icono"')}${esc(texto)}</h3>`;
    const evolucion = mfDatos.evolucion || info?.evolucion;

    return `<div class="fin-informes fin-inf">
      ${cabeceraInforme(p)}
      ${selectorMes()}
      ${resumen ? resumenMes(totales, moneda) : mfBloque(tr("fin.informe.resumen_mes"), `<p class="fin-vacio">${esc(tr("fin.vacio.datos_periodo"))}</p>`)}
      ${distribucion(p, info?.regla5020, ingreso, moneda)}
      ${seccion("activity", tr("fin.informe.analisis"))}
      <div class="fin-inf-par">
        ${tarjetaGrafica("activity", tr("fin.informe.distribucion_gastos"), tr("fin.informe.distribucion_sub"), dona(info?.regla5020, moneda))}
        ${tarjetaGrafica("inbox", tr("fin.informe.top_categorias"), tr("fin.informe.top_sub"), categoriasTop(cats, gastado, moneda))}
      </div>
      ${seccion("activity", tr("fin.informe.ingresos_vs_gastos"))}
      <div class="fin-inf-par">
        ${tarjetaGrafica("inbox", tr("fin.informe.comparativa"), tr("fin.informe.comparativa_sub"), comparativa(totales, moneda))}
        ${tarjetaGrafica("activity", tr("fin.informe.tendencia"), tr("fin.informe.tendencia_sub"), mfLineasHtml(evolucion, { id: "informes", moneda: mfDatos.estado?.monedaInformes || moneda, sinTitulo: true }))}
      </div>
      ${detalleCategorias(cats, ingreso, moneda)}
      ${masHerramientas(moneda)}
    </div>`;
  };

  // ================================================================
  // 4. ENGANCHES: clics, formulario del mes, toggles y listeners
  // ================================================================
  const alClickBase = mfAlClick;
  mfAlClick = async function (evento) {
    const boton = evento.target.closest("[data-fin-action]");
    if (boton) {
      const accion = boton.dataset.finAction;
      if (accion === "informe-historial") {
        mfEstado.informeHistorialAbierto = !mfEstado.informeHistorialAbierto;
        mfPintar();
        return;
      }
      if (accion === "informe-mes") {
        if (/^\d{4}-\d{2}$/.test(boton.dataset.mes || "")) {
          mfEstado.informeMes = boton.dataset.mes;
          mfEstado.informeHistorialAbierto = false;
          await mfCargarTab();
        }
        return;
      }
      if (accion === "grafica-zoom" || accion === "grafica-mover") {
        const card = document.querySelector("[data-fin-flujo]");
        if (!card) return;
        if (accion === "grafica-zoom") {
          zoomEn(card, boton.dataset.dir === "out" ? 1 : -1, 0.5);
        } else {
          const n = Number(card.dataset.n) || 1;
          const max = Number(card.dataset.max) || 0;
          // dir -1 = un tramo completo hacia el pasado; 1 = hacia el presente.
          mfEstado.graficaDesplazo = limitar(mfEstado.graficaDesplazo - Number(boton.dataset.dir || 0) * n, 0, max);
          repintarGrafica();
        }
        return;
      }
    }
    return alClickBase(evento);
  };

  const alEnviarBase = mfAlEnviar;
  mfAlEnviar = async function (evento) {
    const form = evento.target.closest("[data-fin-form]");
    if (form?.dataset?.finForm === "informe-mes") {
      evento.preventDefault();
      const mes = form.elements.mes?.value || "";
      if (/^\d{4}-\d{2}$/.test(mes)) {
        mfEstado.informeMes = mes;
        mfEstado.informeHistorialAbierto = false;
        await mfCargarTab();
      }
      return;
    }
    return alEnviarBase(evento);
  };

  // Recuerda si «Comparación y preguntas» estaba abierto al repintar.
  const pintarBase = mfPintar;
  mfPintar = function () {
    pintarBase();
    document.querySelectorAll('details[data-fin-seccion="informes-mas"]').forEach((detalle) => {
      detalle.addEventListener("toggle", () => { mfEstado.informesMasAbierto = detalle.open; });
    });
  };

  // Delegados en document (una sola vez): funcionan aunque el router ya tenga
  // guardada la función original de la vista, y sobreviven a cada repintado.
  document.addEventListener("pointerdown", alPointerDownGrafica);
  document.addEventListener("wheel", alWheelGrafica, { passive: false });
})();
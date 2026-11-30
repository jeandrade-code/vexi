// ============================================================
// MEMORIA PERSISTENTE (opt-in)
// Recuerdos explícitos que la voz y el panel comparten. Nada se
// infiere silenciosamente: el usuario guarda, consulta y olvida.
// ============================================================
"use strict";

const util = require("./util");
const i18n = require("../../database/i18n-backend");

const ORIGENES = ["panel", "voz", "texto", "sistema"];
const CATEGORIAS = ["general", "persona", "preferencia", "trabajo", "casa", "salud"];

function estaActivo(db) {
  return util.esVerdadero(util.leerConfig(db, "MEMORIA_ACTIVA", "1"));
}

function mapear(fila) {
  if (!fila) return fila;
  return { ...fila, activo: !!fila.activo };
}

function obtenerRecuerdos(db, opciones) {
  const opts = opciones || {};
  const limite = util.numeroConfig(db, "MEMORIA_MAX_RECUERDOS", 200);
  const partes = [];
  const args = [];
  if (!opts.incluirInactivos) partes.push("activo = 1");
  if (opts.categoria) { partes.push("categoria = ?"); args.push(String(opts.categoria)); }
  if (opts.q) {
    const like = "%" + util.escaparLike(opts.q) + "%";
    partes.push("(clave LIKE ? ESCAPE '\\' OR valor LIKE ? ESCAPE '\\')");
    args.push(like, like);
  }
  const sql = "SELECT * FROM memoria" +
    (partes.length ? " WHERE " + partes.join(" AND ") : "") +
    " ORDER BY actualizado_en DESC LIMIT ?";
  args.push(Math.min(Number(opts.limite) || limite, limite));
  return db.prepare(sql).all(...args).map(mapear);
}

function guardarRecuerdo(db, datos, idioma) {
  const lang = idioma === "en" ? "en" : "es";
  const claveOriginal = String(datos.clave || "").trim();
  const valor = String(datos.valor || "").trim();
  if (!claveOriginal || !valor) {
    return {
      ok: false,
      pregunta: i18n.t("voz.memoria.error.pregunta", {}, lang),
    };
  }
  const clave = util.normalizarClave(claveOriginal);
  const categoria = CATEGORIAS.includes(datos.categoria) ? datos.categoria : "general";
  const origen = ORIGENES.includes(datos.origen) ? datos.origen : "panel";
  const confianzaRaw = Number(datos.confianza);
  const confianza = Number.isFinite(confianzaRaw)
    ? Math.min(1, Math.max(0, confianzaRaw)) : 1;

  db.prepare(`
    INSERT INTO memoria (clave, valor, categoria, origen, confianza, activo)
    VALUES (?, ?, ?, ?, ?, 1)
    ON CONFLICT(clave) DO UPDATE SET
      valor = excluded.valor,
      categoria = excluded.categoria,
      origen = excluded.origen,
      confianza = excluded.confianza,
      activo = 1,
      actualizado_en = CAST(strftime('%s','now') AS INTEGER) * 1000
  `).run(clave, util.limitarTexto(valor, 2000), categoria, origen, confianza);

  return {
    ok: true,
    recuerdo: mapear(db.prepare("SELECT * FROM memoria WHERE clave = ?").get(clave)),
    mensaje: `Lo recuerdo: ${clave} = ${valor}.`,
  };
}

function actualizarRecuerdo(db, id, datos) {
  const actual = db.prepare("SELECT * FROM memoria WHERE id = ?").get(id);
  if (!actual) return { ok: false, error: "No existe ese recuerdo" };
  const clave = datos.clave == null ? actual.clave : util.normalizarClave(datos.clave);
  const valor = datos.valor == null ? actual.valor : String(datos.valor).trim();
  if (!clave || !valor) return { ok: false, error: "Clave y valor son obligatorios" };
  const otro = db.prepare("SELECT id FROM memoria WHERE clave = ? AND id <> ?").get(clave, id);
  if (otro) return { ok: false, error: "Ya existe un recuerdo con esa clave" };
  const categoria = CATEGORIAS.includes(datos.categoria) ? datos.categoria : actual.categoria;
  const confianzaRaw = Number(datos.confianza);
  const confianza = Number.isFinite(confianzaRaw)
    ? Math.min(1, Math.max(0, confianzaRaw)) : actual.confianza;
  db.prepare(`
    UPDATE memoria SET clave=?, valor=?, categoria=?, confianza=?, activo=1, actualizado_en=?
    WHERE id = ?
  `).run(clave, util.limitarTexto(valor, 2000), categoria, confianza, util.ahoraMs(db), id);
  return { ok: true, recuerdo: mapear(db.prepare("SELECT * FROM memoria WHERE id = ?").get(id)) };
}

function olvidarRecuerdo(db, id) {
  const info = db.prepare("UPDATE memoria SET activo = 0, actualizado_en = ? WHERE id = ? AND activo = 1")
    .run(util.ahoraMs(db), id);
  return { ok: info.changes > 0 };
}

function incrementarUsos(db, ids) {
  if (!ids.length) return;
  const sql = "UPDATE memoria SET usos = usos + 1 WHERE id = ?";
  for (const id of ids) db.prepare(sql).run(id);
}

/** Recuerdos con solapamiento de palabras; si no hay, los más recientes. */
function relevantes(db, texto, max) {
  const tope = Math.min(Number(max) || 5, util.numeroConfig(db, "MEMORIA_MAX_PARA_PROMPT", 5));
  const candidatos = obtenerRecuerdos(db, { limite: util.numeroConfig(db, "MEMORIA_MAX_RECUERDOS", 200) });
  if (!candidatos.length) return [];
  const palabras = new Set(
    String(texto || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((p) => p.length >= 4)
  );
  const puntuados = candidatos.map((r) => {
    const textoRecuerdo = `${r.clave} ${r.valor}`.toLowerCase();
    let puntos = 0;
    for (const p of palabras) if (textoRecuerdo.includes(p)) puntos++;
    return { ...r, puntos };
  }).sort((a, b) => b.puntos - a.puntos || b.actualizado_en - a.actualizado_en);
  const elegidos = puntuados.slice(0, tope);
  incrementarUsos(db, elegidos.filter((r) => r.puntos > 0).map((r) => r.id));
  return elegidos;
}

function formatoParaPrompt(db, texto, max) {
  if (!estaActivo(db)) return "";
  const elegidos = relevantes(db, texto, max);
  if (!elegidos.length) return "";
  return "DATOS QUE EL USUARIO PIDIÓ RECORDAR (úsalos si aplica):\n" +
    elegidos.map((r) => `- ${r.clave}: ${r.valor}`).join("\n");
}

const ALIAS_CATEGORIA = {
  persona: "persona", contacto: "persona", familia: "persona", amigo: "persona", nombre: "persona",
  preferencia: "preferencia", gusto: "preferencia", gustos: "preferencia", favorito: "preferencia",
  trabajo: "trabajo", laboral: "trabajo", oficina: "trabajo", empleo: "trabajo",
  casa: "casa", hogar: "casa", domicilio: "casa",
  salud: "salud", medico: "salud", médico: "salud", medicina: "salud",
  general: "general", otros: "general", otro: "general",
  person: "persona", people: "persona", family: "persona", friend: "persona", name: "persona",
  preference: "preferencia", preferences: "preferencia", favourite: "preferencia", favorite: "preferencia",
  work: "trabajo", office: "trabajo", job: "trabajo",
  home: "casa", house: "casa", address: "casa",
  health: "salud", doctor: "salud", medicine: "salud",
};

function normalizarCategoria(valor) {
  const texto = String(valor || "").trim().toLowerCase();
  if (!texto) return null;
  if (CATEGORIAS.includes(texto)) return texto;
  return ALIAS_CATEGORIA[texto] || null;
}

function inferirCategoria(texto) {
  const s = String(texto || "").toLowerCase();
  if (/\b(trabajo|laboral|oficina|empleo|jefe|empresa|work|office|job|boss)\b/.test(s)) return "trabajo";
  if (/\b(casa|hogar|domicilio|dirección|direccion|home|house|address)\b/.test(s)) return "casa";
  if (/\b(salud|médic|medic|hospital|alergia|medicamento|health|doctor|medicine|allergy)\b/.test(s)) return "salud";
  if (/\b(nombre|me llamo|familia|amigo|contacto|esposa|esposo|hijo|hija)\b/.test(s)) return "persona";
  if (/\b(favorit|me gusta|prefiero|preferencia|gustos?|favorite|favourite|preference|prefer)\b/.test(s)) return "preferencia";
  if (/\b(name|friend|family|wife|husband|son|daughter)\b/.test(s)) return "persona";
  return null;
}

function limpiarParte(texto) {
  return String(texto || "")
    .replace(/^(?:vexi\s*,?\s*)?/i, "")
    .replace(/^(?:que\s+)/i, "")
    .replace(/[.!?]+$/, "")
    .trim();
}

const INTENTO_RECUERDO = /^(?:vexi\s*,?\s*)?(?:recuerda|recuérdame|recuerdame|guarda|anota|memoriza|acuérdate|acuerdate|apunta|remember|remind me)\b/i;

/** Extrae un recuerdo de una frase natural; si faltan datos, los pide. */
function crearDesdeTexto(db, entrada, idioma) {
  const lang = idioma === "en" ? "en" : "es";
  const textoOriginal = String(entrada.texto || entrada.comando || "").trim();
  const texto = textoOriginal.replace(/\s+/g, " ").replace(/[“”"]/g, '"');
  const origen = entrada.origen || "texto";
  let clave = entrada.clave ? limpiarParte(entrada.clave) : null;
  let valor = entrada.valor ? limpiarParte(entrada.valor) : null;
  let categoria = normalizarCategoria(entrada.categoria) || inferirCategoria(`${texto} ${clave || ""}`);

  const tieneIntento = INTENTO_RECUERDO.test(texto)
    || /^(?:mi\s+|me\s+|my\s+|i\s+|recuerda\s+que\s+(?:mi|me)\b)/i.test(texto);

  if (!clave || !valor) {
    let m = /^(?:vexi\s*,?\s*)?(?:recuerda|recuérdame|recuerdame|guarda|anota|memoriza|acuérdate|acuerdate|apunta)\s+(?:me\s+)?que\s+(.+?)\s+(?:es|sería|seria|=)\s+(.+)$/i.exec(texto);
    if (m) { clave = clave || limpiarParte(m[1]); valor = valor || limpiarParte(m[2]); }
    if (!clave || !valor) {
      m = /^(?:vexi\s*,?\s*)?(?:recuerda|recuérdame|recuerdame|guarda|anota|memoriza)\s+(?:me\s+)?(.+?)\s*[:=]\s*(.+)$/i.exec(texto);
      if (m) { clave = clave || limpiarParte(m[1]); valor = valor || limpiarParte(m[2]); }
    }
    if (!clave || !valor) {
      m = /^(?:vexi\s*,?\s*)?(?:recuerda|recuérdame|recuerdame|guarda|anota|memoriza)\s+(?:me\s+)?que\s+(.+)$/i.exec(texto);
      if (m && !clave) clave = limpiarParte(m[1]);
    }
    if (!clave || !valor) {
      m = /^(?:vexi\s*,?\s*)?(?:remember|remind me)\s+(?:that\s+)?(.+?)\s+(?:is|=)\s+(.+)$/i.exec(texto);
      if (m) { clave = clave || limpiarParte(m[1]); valor = valor || limpiarParte(m[2]); }
    }
    if (!clave || !valor) {
      m = /^(?:vexi\s*,?\s*)?(?:remember|remind me)\s+(?:that\s+)?(.+)$/i.exec(texto);
      if (m && !clave) clave = limpiarParte(m[1]);
    }
    if (!clave || !valor) {
      m = /^(?:my\s+)?name\s+is\s+(.+)$/i.exec(texto);
      if (m) { clave = clave || "my name"; valor = valor || limpiarParte(m[1]); }
    }
    if (!clave || !valor) {
      m = /^mi\s+nombre\s+es\s+(.+)$/i.exec(texto);
      if (m) { clave = clave || "mi nombre"; valor = valor || limpiarParte(m[1]); }
    }
    if (!clave || !valor) {
      m = /^mi\s+(.+?)\s+favorit[oa]\s+es\s+(.+)$/i.exec(texto);
      if (m) { clave = clave || `mi ${m[1]} favorito`; valor = valor || limpiarParte(m[2]); }
    }
    if (!clave || !valor) {
      m = /^(?:me\s+)?(?:gusta|gustan|encanta|encantan)\s+(.+)$/i.exec(texto);
      if (m) { clave = clave || "me gusta"; valor = valor || limpiarParte(m[1]); }
    }
    if (!clave || !valor) {
      m = /^my\s+favou?rite\s+(.+?)\s+is\s+(.+)$/i.exec(texto);
      if (m) { clave = clave || `my favorite ${m[1]}`; valor = valor || limpiarParte(m[2]); }
    }
    if (!clave && tieneIntento) {
      m = /^(?:vexi\s*,?\s*)?(?:recuerda|recuérdame|recuerdame|guarda|anota|memoriza|acuérdate|acuerdate|apunta)\s+(?:me\s+)?(.+)$/i.exec(texto);
      if (m) clave = limpiarParte(m[1]);
    }
  }

  // «Recuerda que» sin contenido no es un dato: pedimos la clave en vez de
  // guardar literalmente la palabra «que».
  if (clave && /^que$/i.test(clave)) clave = null;

  const slots = { clave, valor, categoria, origen };

  if (!clave) {
    return {
      ok: false, requiereDatos: true, faltante: "clave", slots,
      pregunta: i18n.t("voz.memoria.pregunta.clave", {}, lang),
    };
  }
  if (!valor) {
    return {
      ok: false, requiereDatos: true, faltante: "valor", slots,
      pregunta: i18n.t("voz.memoria.pregunta.valor", { clave }, lang),
    };
  }
  if (!categoria) {
    return {
      ok: false, requiereDatos: true, faltante: "categoria", slots,
      pregunta: i18n.t("voz.memoria.pregunta.categoria", { clave }, lang),
    };
  }

  const guardado = guardarRecuerdo(db, {
    clave, valor, categoria, origen, confianza: entrada.confianza,
  }, lang);
  if (!guardado.ok) return guardado;
  return {
    ...guardado,
    slots,
    respuesta: i18n.t("voz.memoria.guardado", {
      clave, valor, categoria,
    }, lang),
  };
}

function responderConsulta(db, texto, idioma) {
  const lang = idioma === "en" ? "en" : "es";
  const recuerdos = obtenerRecuerdos(db, { q: texto, limite: 10 });
  if (!recuerdos.length) {
    return {
      ok: true,
      respuesta: i18n.t("voz.memoria.vacio", {}, lang),
      recuerdos: [],
    };
  }
  return {
    ok: true,
    respuesta: i18n.t("voz.memoria.consulta", {
      lista: recuerdos.map((r) => `${r.clave} es ${r.valor}`).join("; "),
    }, lang),
    recuerdos,
  };
}

module.exports = {
  estaActivo,
  obtenerRecuerdos,
  guardarRecuerdo,
  actualizarRecuerdo,
  olvidarRecuerdo,
  relevantes,
  formatoParaPrompt,
  crearDesdeTexto,
  responderConsulta,
  normalizarCategoria,
  inferirCategoria,
  mapear,
};

"use strict";

const path = require("node:path");
const { resolverAppWindows } = require("./apps-windows");
const i18nAcciones = require(path.join(__dirname, "..", "..", "database", "i18n-acciones"));

function normalizar(texto) {
  return String(texto || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¿?¡!.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function idiomaDe(lang) {
  return String(lang || "").toLowerCase().startsWith("en") ? "en" : "es";
}

function slug(nombre) {
  return normalizar(nombre)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
}

function extraerApp(texto) {
  const original = String(texto || "").trim();
  const patrones = [
    /^(?:hey\s+\w+[\s,.:;-]*)?(?:por favor\s+)?(?:abre|abrir|inicia|iniciar|ejecuta|ejecutar|lanza|lanzar|open|launch|start|run)\s+(.+)$/i,
    /^(?:hey\s+\w+[\s,.:;-]*)?(?:por favor\s+)?(?:cierra|cerrar|close|quit|exit)\s+(.+)$/i,
  ];
  for (const re of patrones) {
    const m = original.match(re);
    if (!m) continue;
    let app = String(m[1] || "").trim();
    app = app.replace(/^(?:la app|la aplicacion|la aplicación|el programa|el app|app|application|programa)\s+/i, "").trim();
    app = app.replace(/[.!?]+$/g, "").trim();
    if (app) return app;
  }
  return null;
}

function detectarIntencion(texto) {
  const t = normalizar(texto);
  if (!t) return null;
  if (/^(hey\s+\w+\s+)?(por favor\s+)?(abre|abrir|inicia|iniciar|ejecuta|ejecutar|lanza|lanzar|open|launch|start|run)\b/.test(t)) {
    return "abrir";
  }
  if (/^(hey\s+\w+\s+)?(por favor\s+)?(cierra|cerrar|close|quit|exit)\b/.test(t)) {
    return "cerrar";
  }
  return null;
}

function detectarMultiplesApps(texto) {
  const t = normalizar(texto);
  if (!t) return false;
  // Señales claras de varias apps en una misma orden.
  if (/\b(y tambien|y también|and also)\b/.test(t)) return true;
  const separadores = (t.match(/\s+y\s+|,|;|\s+\+\s+/g) || []).length;
  const verbos = (t.match(/\b(abre|abrir|inicia|iniciar|ejecuta|ejecutar|lanza|lanzar|open|launch|start|run|cierra|cerrar|close|quit|exit)\b/g) || []).length;
  return separadores >= 1 && verbos >= 1;
}

function buscarAccionExistente(db, appNombre) {
  const n = normalizar(appNombre);
  if (!n) return null;
  const filas = db.prepare(`
    SELECT id, nombre_accion, nombre_accion_i18n, categoria, comando, activa,
           frases_ejemplo, frases_ejemplo_i18n, confirmacion_voz, confirmacion_voz_i18n
    FROM acciones
  `).all();
  for (const fila of filas) {
    const candidatos = [fila.nombre_accion, fila.categoria, fila.comando];
    const i18n = (() => { try { return JSON.parse(fila.nombre_accion_i18n || "{}"); } catch { return {}; }})();
    candidatos.push(...Object.values(i18n || {}));
    const frases = (() => { try { return JSON.parse(fila.frases_ejemplo_i18n || fila.frases_ejemplo || "{}"); } catch { return []; }})();
    if (Array.isArray(frases)) candidatos.push(...frases);
    else if (frases && typeof frases === "object") Object.values(frases).forEach((arr) => Array.isArray(arr) && candidatos.push(...arr));
    const hit = candidatos.some((c) => {
      const cn = normalizar(c);
      return cn && (cn === n || cn.includes(n) || n.includes(cn));
    });
    if (hit) return fila;
  }
  return null;
}

function nombreAccionDisponible(db, base) {
  let nombre = base;
  let i = 2;
  while (db.prepare("SELECT 1 FROM acciones WHERE nombre_accion = ?").get(nombre)) {
    nombre = `${base}_${i++}`;
    if (i > 50) throw new Error("No se pudo generar nombre de acción único");
  }
  return nombre;
}

async function proponerAccionApp(db, texto, lang = "es") {
  const idioma = idiomaDe(lang);
  const intencion = detectarIntencion(texto);
  const app = extraerApp(texto);
  if (!intencion || !app) return null;

  if (detectarMultiplesApps(texto)) {
    return {
      ok: true,
      tipo: "multiples",
      respuesta: idioma === "en"
        ? "I can create app actions one at a time for now. Please ask me for one app, for example: \"open Excel\"."
        : "Por ahora puedo crear acciones de apps de una en una. Pídeme una sola app, por ejemplo: \"abre Excel\".",
    };
  }

  const existente = buscarAccionExistente(db, app);
  if (existente) {
    return {
      ok: true,
      tipo: "existente",
      accion: existente,
      respuesta: idioma === "en"
        ? `I already have an action related to "${app}" (${existente.nombre_accion}). You can ask me to use it.`
        : `Ya tengo una acción relacionada con "${app}" (${existente.nombre_accion}). Puedes pedírmela directamente.`,
    };
  }

  let resuelta;
  try {
    resuelta = await resolverAppWindows(app, { preferir: intencion });
  } catch (error) {
    return {
      ok: true,
      tipo: "error-resolucion",
      respuesta: idioma === "en"
        ? `I couldn't inspect Windows apps to create that action: ${error.message}`
        : `No pude inspeccionar las apps de Windows para crear esa acción: ${error.message}`,
    };
  }
  if (!resuelta?.ok) {
    if (intencion === "cerrar") {
      return {
        ok: true,
        tipo: "no-encontrada-cerrar",
        respuesta: idioma === "en"
          ? `I couldn't find an installed app matching "${app}", so I can't safely create a close action.`
          : `No encontré una app instalada que coincida con "${app}", así que no puedo crear una acción de cierre segura.`,
      };
    }
    return {
      ok: true,
      tipo: "no-encontrada",
      respuesta: idioma === "en"
        ? `I couldn't find an installed app matching "${app}". Check the exact name and ask me again.`
        : `No encontré una app instalada que coincida con "${app}". Revisa el nombre exacto y pídemelo de nuevo.`,
    };
  }

  const baseSlug = slug(resuelta.nombre || app) || "app";
  const nombreAccion = nombreAccionDisponible(db, `${intencion}_${baseSlug}`);
  const comando = intencion === "abrir" ? resuelta.comandoAbrir : resuelta.comandoCerrar;
  if (!comando) {
    return {
      ok: true,
      tipo: "sin-cierre",
      respuesta: idioma === "en"
        ? `I found "${resuelta.nombre}", but I couldn't safely determine how to close it. I can create an open action if you want.`
        : `Encontré "${resuelta.nombre}", pero no pude determinar de forma segura cómo cerrarla. Si quieres, puedo crear solo la acción para abrirla.`,
      propuesta: {
        nombreAccion: nombreAccionDisponible(db, `abrir_${baseSlug}`),
        intencion: "abrir",
        app: resuelta.nombre,
        comando: resuelta.comandoAbrir,
        proceso: resuelta.proceso || null,
        fuente: resuelta.fuente,
        confianza: resuelta.confianza,
        aproximado: !!resuelta.aproximado,
      },
    };
  }

  const propuesta = {
    nombreAccion,
    intencion,
    app: resuelta.nombre || app,
    comando,
    comandoCerrar: resuelta.comandoCerrar || null,
    proceso: resuelta.proceso || null,
    fuente: resuelta.fuente,
    confianza: resuelta.confianza || 0,
    aproximado: !!resuelta.aproximado,
    appId: resuelta.appId || null,
    ruta: resuelta.ruta || null,
  };

  const detalleCmd = propuesta.comando;
  const avisoAproximado = propuesta.aproximado
    ? (idioma === "en"
      ? " I couldn't verify it in Start Menu or PATH, so this is a best-effort command."
      : " No pude verificarla en el Menú Inicio ni en PATH; este comando es un intento aproximado.")
    : "";
  const respuesta = idioma === "en"
    ? `I don't have an action for "${propuesta.app}" yet. I can create "${propuesta.nombreAccion}" (${intencion}) using: ${detalleCmd}.${avisoAproximado} Do you want me to create it? Reply yes or no.`
    : `Todavía no tengo una acción para "${propuesta.app}". Puedo crear "${propuesta.nombreAccion}" (${intencion}) usando: ${detalleCmd}.${avisoAproximado} ¿Quieres que la cree? Responde sí o no.`;

  return { ok: true, tipo: "propuesta", propuesta, respuesta };
}

function crearAccionDesdePropuesta(db, propuesta, lang = "es") {
  const idioma = idiomaDe(lang);
  const intencion = propuesta.intencion === "cerrar" ? "cerrar" : "abrir";
  const nombre = String(propuesta.nombreAccion || "").trim();
  if (!nombre) throw new Error("Propuesta sin nombre de acción");
  if (!propuesta.comando) throw new Error("Propuesta sin comando");

  const existente = db.prepare("SELECT id FROM acciones WHERE nombre_accion = ?").get(nombre);
  if (existente) {
    return { ok: true, yaExistia: true, nombreAccion: nombre };
  }

  const app = String(propuesta.app || nombre).trim();
  const categoria = `Apps/${app}`;
  const tipo = intencion; // 'abrir' | 'cerrar' son tipos válidos en schema
  const frasesEs = intencion === "abrir"
    ? [`abre ${app}`, `abrir ${app}`, `inicia ${app}`, `lanza ${app}`]
    : [`cierra ${app}`, `cerrar ${app}`, `sal de ${app}`];
  const frasesEn = intencion === "abrir"
    ? [`open ${app}`, `launch ${app}`, `start ${app}`]
    : [`close ${app}`, `quit ${app}`, `exit ${app}`];
  const confirmEs = intencion === "abrir" ? `Abriendo ${app}.` : `Cerrando ${app}.`;
  const confirmEn = intencion === "abrir" ? `Opening ${app}.` : `Closing ${app}.`;

  const nombreI18n = { es: nombre, en: nombre };
  const frasesI18n = { es: frasesEs, en: frasesEn };
  const confirmI18n = { es: confirmEs, en: confirmEn };
  const frasesLegacy = idioma === "en" ? frasesEn : frasesEs;
  const confirmLegacy = idioma === "en" ? confirmEn : confirmEs;

  db.prepare(`
    INSERT INTO acciones (
      nombre_accion, nombre_accion_i18n, tipo, categoria, comando,
      frases_ejemplo, confirmacion_voz, frases_ejemplo_i18n, confirmacion_voz_i18n, activa
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    nombre,
    JSON.stringify(nombreI18n),
    tipo,
    categoria,
    propuesta.comando,
    JSON.stringify(frasesLegacy),
    confirmLegacy,
    JSON.stringify(frasesI18n),
    JSON.stringify(confirmI18n)
  );

  // Si tenemos cierre conocido y creamos la de abrir, también creamos la de cerrar.
  let nombreCerrar = null;
  if (intencion === "abrir" && propuesta.comandoCerrar) {
    const slugBase = slug(app) || "app";
    nombreCerrar = nombreAccionDisponible(db, `cerrar_${slugBase}`);
    const cerrarEs = [`cierra ${app}`, `cerrar ${app}`, `sal de ${app}`];
    const cerrarEn = [`close ${app}`, `quit ${app}`, `exit ${app}`];
    db.prepare(`
      INSERT INTO acciones (
        nombre_accion, nombre_accion_i18n, tipo, categoria, comando,
        frases_ejemplo, confirmacion_voz, frases_ejemplo_i18n, confirmacion_voz_i18n, activa
      ) VALUES (?, ?, 'cerrar', ?, ?, ?, ?, ?, ?, 1)
    `).run(
      nombreCerrar,
      JSON.stringify({ es: nombreCerrar, en: nombreCerrar }),
      categoria,
      propuesta.comandoCerrar,
      JSON.stringify(idioma === "en" ? cerrarEn : cerrarEs),
      idioma === "en" ? `Closing ${app}.` : `Cerrando ${app}.`,
      JSON.stringify({ es: cerrarEs, en: cerrarEn }),
      JSON.stringify({ es: `Cerrando ${app}.`, en: `Closing ${app}.` })
    );
  }

  return { ok: true, nombreAccion: nombre, nombreCerrar, app, intencion };
}

module.exports = {
  proponerAccionApp,
  crearAccionDesdePropuesta,
  detectarIntencion,
  extraerApp,
  _interno: { normalizar, slug },
};

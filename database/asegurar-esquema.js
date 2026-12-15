// ============================================================
// Asegura que la base activa tenga todas las tablas de schema.sql.
//
// Las bases creadas con una versión anterior del panel pueden quedarse
// sin tablas nuevas (por ejemplo, las de rutinas). db.js abre la base
// existente sin aplicar el esquema, así que el panel comprobaba en
// tiempo de ejecución y devolvía "no such table".
//
// Sólo se ejecuta schema.sql cuando falta alguna tabla esperada: así
// no se reinsertan filas de configuración en cada arranque. El esquema
// usa IF NOT EXISTS, por lo que es seguro repetirlo.
// ============================================================
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const RUTA_ESQUEMA = path.join(__dirname, "schema.sql");
const PATRON_TABLA = /CREATE\s+(?:VIRTUAL\s+)?TABLE\s+IF\s+NOT\s+EXISTS\s+([A-Za-z0-9_]+)/gi;

// Acciones del núcleo que el prompt del clasificador ya conoce. Una BD
// creada antes de que existieran no las tiene: se insertan sin tocar ninguna
// fila existente (ni las que el usuario haya desactivado o borrado después).
const ACCIONES_EMBEBIDAS = ["modo_xbox", "salir_modo_xbox"];

// Índices que no existían en bases creadas antes de que se agregaran al
// esquema. Se aplican siempre (IF NOT EXISTS) porque asegurarEsquema sólo
// reejecuta schema.sql cuando falta una tabla.
const INDICES = [
  "CREATE INDEX IF NOT EXISTS idx_chat_mensajes_chat ON chat_mensajes(chat_id, id)",
  "CREATE INDEX IF NOT EXISTS idx_chat_archivos_mensaje ON chat_archivos(mensaje_id)",
];

// Columnas agregadas después de la primera versión de una tabla. El
// CREATE TABLE IF NOT EXISTS no las agrega a bases existentes, así que
// se aplican con ALTER TABLE sólo cuando faltan.
const COLUMNAS = [
  {
    tabla: "rutina_ejecuciones",
    columna: "iniciado_en",
    definicion: "INTEGER",
    // Marca cuándo se reclamó la ejecución: recuperar huérfanas por
    // creado_en podía liberar una ejecución recién arrancada.
  },
  {
    tabla: "recordatorios_entregas",
    columna: "reclamado_en",
    definicion: "INTEGER",
    // Lease de entrega: impide que el scheduler y el botón «procesar»
    // notifiquen la misma ocurrencia por duplicado.
  },
];

function asegurarColumnas(db, { registrar = console } = {}) {
  for (const cambio of COLUMNAS) {
    try {
      const columnas = db.prepare(`PRAGMA table_info(${cambio.tabla})`).all();
      if (!columnas.length) continue; // tabla nueva: schema.sql ya la crea completa
      if (columnas.some((c) => c.name === cambio.columna)) continue;
      db.exec(`ALTER TABLE ${cambio.tabla} ADD COLUMN ${cambio.columna} ${cambio.definicion};`);
      registrar.log(`[db] Columna añadida: ${cambio.tabla}.${cambio.columna}`);
    } catch (error) {
      registrar.error(
        `[db] No se pudo añadir ${cambio.tabla}.${cambio.columna}:`,
        error.message
      );
    }
  }
}

function asegurarIndices(db, { registrar = console } = {}) {
  if (!db || (typeof db.dbExiste === "function" && !db.dbExiste())) {
    return { aplicado: false, motivo: "sin_bd" };
  }
  try {
    for (const sql of INDICES) db.exec(sql + ";");
    return { aplicado: true };
  } catch (error) {
    registrar.error("[db] No se pudieron crear los índices:", error.message);
    return { aplicado: false, motivo: "error", error };
  }
}

function tablasDelEsquema(schema) {
  const tablas = [];
  let coincidencia;
  PATRON_TABLA.lastIndex = 0;
  while ((coincidencia = PATRON_TABLA.exec(schema)) !== null) {
    if (!tablas.includes(coincidencia[1])) tablas.push(coincidencia[1]);
  }
  return tablas;
}

function tablasExistentes(db) {
  const filas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all();
  return new Set(filas.map((fila) => fila.name));
}

/**
 * @param {object} db conexión de database/db.js
 * @param {{ registrar?: Pick<Console, "log" | "error"> }} opciones
 * @returns {{ aplicado: boolean, motivo?: string, tablas?: string[], error?: Error }}
 */
function asegurarEsquema(db, { registrar = console } = {}) {
  if (!db || (typeof db.dbExiste === "function" && !db.dbExiste())) {
    return { aplicado: false, motivo: "sin_bd", tablas: [] };
  }

  let schema;
  try {
    schema = fs.readFileSync(RUTA_ESQUEMA, "utf8");
  } catch (error) {
    registrar.error("[db] No se pudo leer schema.sql:", error.message);
    return { aplicado: false, motivo: "sin_esquema", error, tablas: [] };
  }

  const esperadas = tablasDelEsquema(schema);
  let existentes;
  try {
    existentes = tablasExistentes(db);
  } catch (error) {
    registrar.error("[db] No se pudieron listar las tablas:", error.message);
    return { aplicado: false, motivo: "consulta", error, tablas: [] };
  }

  const faltantes = esperadas.filter((tabla) => !existentes.has(tabla));
  if (!faltantes.length) {
    asegurarColumnas(db, { registrar });
    asegurarIndices(db, { registrar });
    return { aplicado: false, motivo: "completo", tablas: [] };
  }

  try {
    db.exec("BEGIN IMMEDIATE;");
    try {
      db.exec(schema);
      db.exec("COMMIT;");
    } catch (error) {
      try { db.exec("ROLLBACK;"); } catch { /* la transacción ya no existe */ }
      throw error;
    }
    asegurarColumnas(db, { registrar });
    asegurarIndices(db, { registrar });
  } catch (error) {
    registrar.error(
      `[db] No se pudo actualizar el esquema (${faltantes.join(", ")}):`,
      error.message
    );
    return { aplicado: false, motivo: "error", error, tablas: [] };
  }

  const despues = tablasExistentes(db);
  const creadas = faltantes.filter((tabla) => despues.has(tabla));
  if (creadas.length) {
    registrar.log(`[db] Tablas añadidas: ${creadas.join(", ")}`);
  }
  return { aplicado: true, tablas: creadas };
}

/**
 * Instala las acciones del núcleo que faltan en una BD ya existente.
 * Idempotente y no destructiva: `INSERT OR IGNORE` nunca sobrescribe una
 * acción creada por el usuario ni reactiva una que él desactivó.
 */
function asegurarAccionesEmbebidas(db, { registrar = console } = {}) {
  if (!db || typeof db.prepare !== "function") {
    return { insertadas: [], error: null };
  }
  if (typeof db.dbExiste === "function" && !db.dbExiste()) {
    return { insertadas: [], error: null };
  }
  try {
    const catalogo = require("./catalogo/motor");
    const filaIdioma = db.prepare(
      "SELECT valor FROM configuracion WHERE clave = 'IDIOMA'"
    ).get();
    const idioma = filaIdioma?.valor === "en" ? "en" : "es";
    const insertar = db.prepare(`
      INSERT OR IGNORE INTO acciones (
        nombre_accion, nombre_accion_i18n, tipo, categoria, comando,
        frases_ejemplo, confirmacion_voz,
        frases_ejemplo_i18n, confirmacion_voz_i18n, activa
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const insertadas = [];
    for (const nombre of ACCIONES_EMBEBIDAS) {
      if (db.prepare("SELECT 1 FROM acciones WHERE nombre_accion = ?").get(nombre)) continue;
      const acc = catalogo.getAccionCompleta(nombre);
      if (!acc) continue;
      insertar.run(
        acc.nombre_accion,
        JSON.stringify(acc.nombre_accion_i18n),
        acc.tipo,
        acc.categoria,
        acc.comando,
        JSON.stringify(acc.frases_i18n[idioma] || acc.frases_i18n.es || []),
        acc.confirm_i18n[idioma] || acc.confirm_i18n.es || "Listo.",
        JSON.stringify(acc.frases_i18n),
        JSON.stringify(acc.confirm_i18n)
      );
      insertadas.push(nombre);
    }
    // El catálogo reemplazó el .bat local de Riot por el protocolo oficial.
    // Sólo se migra el valor exacto anterior: si el usuario ya personalizó
    // el comando, se respeta.
    const migradas = db.prepare(`
      UPDATE acciones
         SET comando = ?
       WHERE nombre_accion = ?
         AND comando = ?
    `).run(
      'start "" "riotclient://"',
      "abrir_riotgames",
      "C:\\Scripts\\abrir-league.bat"
    );
    if (migradas?.changes) {
      registrar.log("[db] Comando de abrir_riotgames actualizado al protocolo riotclient://");
    }

    if (insertadas.length) registrar.log(`[db] Acciones añadidas: ${insertadas.join(", ")}`);
    return { insertadas, migradas: migradas?.changes || 0, error: null };
  } catch (error) {
    registrar.error("[db] No se pudieron añadir las acciones del núcleo:", error.message);
    return { insertadas: [], error };
  }
}

module.exports = {
  asegurarEsquema,
  asegurarAccionesEmbebidas,
  asegurarColumnas,
  asegurarIndices,
  tablasDelEsquema,
};

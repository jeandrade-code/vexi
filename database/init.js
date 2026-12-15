// ============================================================
// Crea las tablas de vexi.db a partir de schema.sql.
// Se puede correr las veces que quieras: usa "IF NOT EXISTS",
// así que no borra nada si ya existían.
//
// Uso:  cd <raíz>\database  &&  node init.js
// (la base se crea en <raíz>\data\vexi.db; la ruta sale de rutas.js)
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const rutas = require("../rutas");
const db = require("./db");
const { aplicarIndicesTardios } = require("./indices");

const schemaPath = path.join(__dirname, "schema.sql");
const schema = fs.readFileSync(schemaPath, "utf8");

// Mismo pipeline que seed.js: schema.sql crea tablas e índices propios
// de cada tabla; los índices que dependen de columnas migradas se aplican
// después, cuando la base nueva ya tiene todas las columnas.
db.exec(schema);
aplicarIndicesTardios(db);

console.log("Tablas creadas (o ya existían). Base de datos lista en:");
console.log(rutas.DB_PATH);
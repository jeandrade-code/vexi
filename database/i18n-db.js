// ============================================================
// i18n para módulos que reciben una base de datos inyectada.
//
// A diferencia de i18n-servicio, este helper NO abre la BD global:
// lee `IDIOMA` de la conexión que recibe cada ruta o servicio.
// Así las pruebas y las rutas no tocan la BD real sólo por traducir.
// ============================================================
"use strict";

const path = require("node:path");
const i18n = require(path.join(__dirname, "i18n-backend"));

function crearTraductor(db) {
  // El tercer argumento es opcional: los avisos pueden venir de una
  // petición con idioma explícito y no deben depender del IDIOMA guardado.
  return function t(clave, params = {}, idiomaFijado) {
    let idioma = idiomaFijado;
    if (idioma !== "es" && idioma !== "en") {
      idioma = "es";
      try {
        const fila = db?.prepare(
          "SELECT valor FROM configuracion WHERE clave = 'IDIOMA'"
        ).get();
        if (fila?.valor === "en") idioma = "en";
      } catch { /* sin BD o sin tabla: se usa español */ }
    }
    return i18n.t(clave, params, idioma);
  };
}

module.exports = crearTraductor;

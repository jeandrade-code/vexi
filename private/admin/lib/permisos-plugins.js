// ============================================================
// CATÁLOGO DE PERMISOS DE PLUGINS
// ------------------------------------------------------------
// Los manifiestos siguen siendo autodeclarados: Vexi no puede
// demostrar qué hace el código de un tercero. Lo que sí hace este
// módulo es convertir esa declaración en un contrato verificable:
//   - rechaza permisos mal formados o de namespaces desconocidos;
//   - marca las capacidades críticas (shell, input, archivos,
//     sistema, finanzas:escritura) y exige confirmación explícita
//     antes de activarlas;
//   - expone el catálogo para que el panel explique cada permiso.
// Las claves pueden ser un namespace ("red") o un subpermiso
// ("finanzas:lectura"): el nivel se resuelve por la clave completa
// antes de caer al namespace genérico.
// ============================================================
"use strict";

const CATALOGO = Object.freeze({
  audio: { nivel: 1, es: "Control de audio del sistema", en: "System audio control" },
  notificaciones: { nivel: 1, es: "Notificaciones de Windows", en: "Windows notifications" },
  memoria: { nivel: 1, es: "Lectura de la memoria compartida", en: "Read shared memory" },
  red: { nivel: 2, es: "Conexiones de red (local o externa)", en: "Network access (local or external)" },
  screen: { nivel: 2, es: "Captura de pantalla", en: "Screen capture" },
  "finanzas:lectura": { nivel: 2, es: "Consultar Mis Finanzas (movimientos, cuentas, metas e informes)", en: "Read Mis Finanzas (transactions, accounts, goals and reports)" },
  "finanzas:escritura": { nivel: 3, es: "Registrar movimientos, metas y pagos en Mis Finanzas", en: "Record transactions, goals and payments in Mis Finanzas" },
  input: { nivel: 3, es: "Control de ratón y teclado", en: "Mouse and keyboard control" },
  shell: { nivel: 3, es: "Ejecución de comandos del sistema", en: "Run system commands" },
  archivos: { nivel: 3, es: "Acceso a archivos del equipo", en: "Access local files" },
  sistema: { nivel: 3, es: "Control del sistema operativo", en: "Operating system control" },
});

const FORMATO = /^[a-z][a-z0-9_-]{1,30}(?::[a-z0-9._-]{1,60})?$/i;

function clasificar(permisos) {
  const lista = Array.isArray(permisos) ? permisos : [];
  const validas = [];
  const invalidas = [];
  const criticas = [];
  for (const permiso of lista) {
    const texto = String(permiso || "").trim();
    const namespace = texto.split(":")[0].toLowerCase();
    // Un subpermiso declarado en el catálogo manda sobre su namespace:
    // finanzas:lectura es nivel 2, finanzas:escritura es nivel 3.
    const entrada = CATALOGO[texto.toLowerCase()] || CATALOGO[namespace];
    if (!FORMATO.test(texto) || !entrada) {
      invalidas.push(texto || "(vacío)");
      continue;
    }
    validas.push(texto);
    if (entrada.nivel >= 3) criticas.push(texto);
  }
  return { validas, invalidas, criticas };
}

function revisarActivacion(plugin, { confirmarPermisos = false, lang = "es" } = {}) {
  const permisos = plugin?.permisos;
  const { invalidas, criticas } = clasificar(permisos);
  if (invalidas.length) {
    return {
      ok: false,
      error: `El plugin declara permisos no reconocidos: ${invalidas.join(", ")}.`,
      permisosInvalidos: invalidas,
    };
  }
  if (criticas.length && !confirmarPermisos) {
    return {
      ok: false,
      requiereConfirmacion: true,
      pregunta: lang === "en"
        ? `This plugin requests sensitive permissions: ${criticas.join(", ")}. Enable it anyway?`
        : `Este plugin pide permisos sensibles: ${criticas.join(", ")}. ¿Querés habilitarlo igual?`,
      permisosCriticos: criticas,
    };
  }
  return { ok: true };
}

module.exports = { CATALOGO, clasificar, revisarActivacion };

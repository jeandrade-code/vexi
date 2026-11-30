// ============================================================
// RED DE SEGURIDAD: CREAR NOTA EN LENGUAJE NATURAL
//
// El clasificador remoto respondió «ninguna» ante frases tan claras como
// «Quiero que crees una nota. La nota va a decir lo siguiente. …» y luego la
// conversación libre inventó «Nota creada» sin tocar la base de datos. Igual
// que las redes de seguridad de hora/contactos, esto NO interpreta libremente:
// sólo elige una acción tipada ya registrada (`crear_nota`) y extrae el texto.
// ============================================================

function normalizar(texto) {
  return String(texto || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¿?¡!.,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TIENE_NOTA = /\b(nota|notas|note|notes)\b/;
const PIDE_CREAR = /\b(crea|crear|crees|guarda|guardar|guardes|anota|anotar|anotes|apunta|apuntar|toma|tomar|escribe|escribir|agrega|agregar|add|create|save|write|down|remember)\b/;
const NO_ES_CREAR = /\b(borra|borrar|eliminar|elimina|quita|quitar|cancela|cancelar|consulta|consultar|muestra|muestrame|ver|leer|lista|listar|busca|buscar|delete|remove|cancel|show|check|list|find|read|dime|decime|explicame|tell|explain|como|podes|puedes|sabes|para que|por que|how)\b|\bno\s+(guardes|crees|anotes|apuntes|escribas)\b/;

// Marcadores en orden de especificidad. Se aplican sobre el texto original
// (ya transcrito con tildes) para no deformar lo que el usuario quiere guardar.
const MARCADORES = [
  /(?:la\s+nota\s+)?(?:va\s+a\s+)?(?:decir|dig[aá])\s+(?:lo\s+siguiente\s*)?[.:,]?\s*/i,
  /(?:la\s+nota\s+)?(?:que\s+)?(?:diga|dig[aá])\s*[.:,]?\s*/i,
  /\bnotas?\s+(?:de|sobre|con|:)\s*/i,
  /\bnotes?\s+(?:that|que)\s+(?:says?|dice|diga|dig[aá]|saying)\s*[.:,]?\s*/i,
  /\b(?:toma\s+nota|guarda\s+(?:esta\s+)?nota|anota|apunta|crea\s+(?:una\s+)?nota|crear\s+(?:una\s+)?nota|create\s+(?:a\s+)?note|take\s+(?:a\s+)?note|note\s+down|save\s+(?:this\s+)?note|write\s+down|remember\s+that)\s*[.:,]?\s*/i,
];

function extraerContenido(texto) {
  const original = String(texto || "").trim();

  for (const marcador of MARCADORES) {
    const coincide = marcador.exec(original);
    if (!coincide) continue;
    const contenido = original.slice(coincide.index + coincide[0].length).trim();
    if (contenido) return contenido;
  }

  // Sin marcador explícito: descartamos la frase de apertura y guardamos el
  // resto. «Crea una nota con esto: X» ya fue resuelto por los marcadores.
  const sinApertura = original.replace(/^.*?\bnotas?\b\s*[.:,]?\s*/i, "").trim();
  return sinApertura || original;
}

/**
 * Si la frase pide crear una nota, devuelve la acción canónica y su texto.
 * En cualquier otro caso devuelve null para no pisar al clasificador.
 */
function detectarCrearNota(texto) {
  const norm = normalizar(texto);
  if (!TIENE_NOTA.test(norm) || !PIDE_CREAR.test(norm)) return null;
  if (NO_ES_CREAR.test(norm)) return null;

  const contenido = extraerContenido(texto);
  if (!contenido) return null;

  return { accion: "crear_nota", parametros: { texto: contenido } };
}

module.exports = { detectarCrearNota };

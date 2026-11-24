/**
 * Validación y plantilla para proveedores de IA personalizados.
 */

const vm = require("node:vm");

function validarCodigoProveedor(codigo) {
    if (!codigo || !codigo.trim()) {
        return "Falta el código del proveedor";
    }
    try {
        new vm.Script(codigo, { filename: "proveedor-personalizado.js" });
    } catch (error) {
        return "Error de sintaxis en el código: " + error.message;
    }
    if (!/async\s+function\s+llamar\s*\(/.test(codigo) && !/(?:^|\s)llamar\s*=\s*async/.test(codigo)) {
        return 'El código debe definir: async function llamar(ctx) { ... return "texto"; }';
    }
    return null;
}

const CODIGO_EJEMPLO = `// Este código corre en vexIA  cada vez que le toca el turno a
// este proveedor en la cadena de fallback. Debe definir una función
// llamada "llamar" (async) que reciba el contexto y devuelva un
// string con la respuesta (o lance un error si algo falla).
//
// Contexto disponible: proveedor.{nombre,modelo,url,apiKey}, pregunta,
// promptSistema, historial (array de {role, content}), fetch.

async function llamar({ proveedor, pregunta, promptSistema, historial, fetch }) {
  const resp = await fetch(proveedor.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": \`Bearer \${proveedor.apiKey}\`,
    },
    body: JSON.stringify({
      model: proveedor.modelo,
      messages: [
        { role: "system", content: promptSistema },
        ...historial,
        { role: "user", content: pregunta },
      ],
    }),
  });

  const data = await resp.json();
  if (!resp.ok) throw new Error(data?.error?.message || \`HTTP \${resp.status}\`);
  return data?.choices?.[0]?.message?.content;
}
`;

module.exports = { validarCodigoProveedor, CODIGO_EJEMPLO };

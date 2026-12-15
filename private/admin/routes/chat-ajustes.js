/**
 * Ajustes específicos del chat con IA.
 */
const path = require("node:path");
const i18nServicio = require(path.join(__dirname, "..", "..", "..", "database", "i18n-servicio"));

function registrar(app, { db }) {
    app.get("/api/chat-ajustes", (req, res) => {
        res.json(db.prepare("SELECT * FROM chat_ajustes").all());
    });

    const MAX_VALOR = 20000;

    // El tipo declarado en la fila manda: no se guarda "abc" en un ajuste
    // int ni un objeto convertido a "[object Object]" en uno string.
    function normalizarValor(tipo, bruto) {
        if (tipo === "int" || tipo === "float") {
            if (bruto === "" || bruto === null || bruto === undefined) return { error: "El valor numérico es obligatorio." };
            const numero = Number(bruto);
            if (!Number.isFinite(numero)) return { error: "El valor debe ser numérico." };
            if (tipo === "int" && !Number.isInteger(numero)) return { error: "El valor debe ser un entero." };
            return { valor: String(numero) };
        }
        if (tipo === "bool") {
            if (bruto === true || bruto === 1 || bruto === "1" || bruto === "true") return { valor: "1" };
            if (bruto === false || bruto === 0 || bruto === "0" || bruto === "false") return { valor: "0" };
            return { error: "El valor debe ser booleano (0 o 1)." };
        }
        // string
        if (typeof bruto === "object" && bruto !== null) {
            return { error: "El valor debe ser texto." };
        }
        const texto = String(bruto ?? "");
        if (texto.length > MAX_VALOR) return { error: "El valor es demasiado largo." };
        return { valor: texto };
    }

    app.put("/api/chat-ajustes/:clave", (req, res) => {
        const fila = db.prepare("SELECT clave, tipo FROM chat_ajustes WHERE clave = ?").get(req.params.clave);
        if (!fila) return res.status(404).json({ error: i18nServicio.t("backend.err.ajuste_no_existe") });
        const normalizado = normalizarValor(fila.tipo || "string", req.body?.valor);
        if (normalizado.error) return res.status(400).json({ error: normalizado.error });
        db.prepare("UPDATE chat_ajustes SET valor = ? WHERE clave = ?").run(normalizado.valor, req.params.clave);
        res.json(db.prepare("SELECT * FROM chat_ajustes WHERE clave = ?").get(req.params.clave));
    });
}

module.exports = registrar;

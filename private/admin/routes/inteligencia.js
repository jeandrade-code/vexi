// ============================================================
// Rutas de inteligencia / memoria (fase 2).
// La misma BD alimenta panel, voz y texto. Sin cachés propias.
// ============================================================
"use strict";

const path = require("node:path");
function modulo(nombre) {
  return require(path.join(__dirname, "..", "..", "inteligencia", nombre));
}
const memoria = modulo("memoria");
const contactos = modulo("contactos");
const historial = modulo("historial");
const buscador = modulo("buscador");
const crearTraductor = require(path.join(__dirname, "..", "..", "..", "database", "i18n-db"));

function registrar(app, { db }) {
  const t = crearTraductor(db);
  // La columna canónica se agrega también al iniciar el panel; el módulo la
  // migra de forma perezosa para los callers que no pasan por estas rutas.
  try {
    historial.asegurarEsquemaCanonico(db);
  } catch (error) {
    console.warn("[inteligencia] No se pudo migrar el historial canónico:", error.message);
  }
  // ---------------- MEMORIA ----------------
  app.get("/api/memoria", (req, res) => {
    res.json(memoria.obtenerRecuerdos(db, {
      q: req.query.q, categoria: req.query.categoria,
      incluirInactivos: req.query.incluirInactivos === "1",
      limite: req.query.limite,
    }));
  });

  app.get("/api/memoria/para-prompt", (req, res) => {
    res.json({
      activa: memoria.estaActivo(db),
      texto: memoria.formatoParaPrompt(db, req.query.q || "", req.query.max),
    });
  });

  app.post("/api/memoria/desde-texto", (req, res) => {
    const resultado = memoria.crearDesdeTexto(db, {
      texto: req.body?.texto, clave: req.body?.clave, valor: req.body?.valor,
      categoria: req.body?.categoria, origen: req.body?.origen || "panel",
    });
    if (!resultado.ok) return res.status(400).json({ ok: false, ...resultado });
    res.status(201).json(resultado);
  });

  app.post("/api/memoria", (req, res) => {
    const resultado = memoria.guardarRecuerdo(db, { ...(req.body || {}), origen: "panel" });
    if (!resultado.ok) return res.status(400).json({ ok: false, ...resultado });
    res.status(201).json(resultado.recuerdo);
  });

  app.put("/api/memoria/:id", (req, res) => {
    const resultado = memoria.actualizarRecuerdo(db, req.params.id, req.body || {});
    if (!resultado.ok) return res.status(400).json({ ok: false, ...resultado });
    res.json(resultado.recuerdo);
  });

  app.delete("/api/memoria/:id", (req, res) => {
    const resultado = memoria.olvidarRecuerdo(db, req.params.id);
    if (!resultado.ok) return res.status(404).json({ ok: false, error: t("err.no_existe_recuerdo") });
    res.json({ ok: true, olvidado: true });
  });

  // ---------------- CONTACTOS ----------------
  app.get("/api/contactos/buscar", (req, res) => {
    res.json(contactos.listarContactos(db, { q: req.query.q || "", limite: req.query.limite }));
  });

  app.get("/api/contactos", (req, res) => {
    res.json(contactos.listarContactos(db, {
      q: req.query.q, favoritos: req.query.favoritos === "1", limite: req.query.limite,
    }));
  });

  app.post("/api/contactos", (req, res) => {
    const resultado = contactos.crearContacto(db, req.body || {});
    if (!resultado.ok) return res.status(400).json({ ok: false, ...resultado });
    res.status(201).json(resultado.contacto);
  });

  app.put("/api/contactos/:id", (req, res) => {
    const resultado = contactos.actualizarContacto(db, req.params.id, req.body || {});
    if (!resultado.ok) return res.status(400).json({ ok: false, ...resultado });
    res.json(resultado.contacto);
  });

  app.delete("/api/contactos/:id", (req, res) => {
    const resultado = contactos.eliminarContacto(db, req.params.id);
    if (!resultado.ok) return res.status(404).json({ ok: false, error: t("err.no_existe_contacto") });
    res.json({ ok: true });
  });

  // ---------------- HISTORIAL ----------------
  app.get("/api/historial/resumen", (req, res) => {
    res.json(req.query.turnos === "1"
      ? historial.resumenTurnos(db)
      : historial.resumen(db));
  });

  app.get("/api/historial", (req, res) => {
    const opciones = {
      canal: req.query.canal, rol: req.query.rol, q: req.query.q,
      antes: req.query.antes, limite: req.query.limite,
    };
    res.json(req.query.agrupar === "1"
      ? historial.obtenerTurnosAgrupados(db, opciones)
      : historial.obtenerTurnos(db, opciones));
  });

  app.post("/api/historial", (req, res) => {
    const resultado = historial.registrarTurno(db, req.body || {});
    if (!resultado.ok) return res.status(400).json({ ok: false, ...resultado });
    res.status(201).json(resultado);
  });

  app.delete("/api/historial", (req, res) => {
    const resultado = historial.eliminarTurnos(db, req.body || {});
    if (!resultado.ok) return res.status(400).json({ ok: false, ...resultado });
    res.json(resultado);
  });

  app.delete("/api/historial/:id", (req, res) => {
    const resultado = historial.eliminarTurno(db, req.params.id);
    if (!resultado.ok) return res.status(404).json({ ok: false, ...resultado });
    res.json(resultado);
  });

  // ---------------- BUSCADOR ----------------
  app.get("/api/buscar", (req, res) => {
    res.json(buscador.buscar(db, req.query.q || "", {
      limite: req.query.limite,
      tipo: req.query.tipo || req.query.tipos,
      fuente: req.query.fuente || req.query.fuentes,
    }));
  });
}

module.exports = registrar;

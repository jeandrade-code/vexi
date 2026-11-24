function registerHealthRoute(app) {
  app.get("/", (req, res) => {
    res.json({ ok: true, servicio: "Vexi AI", estado: "funcionando" });
  });
}

module.exports = { registerHealthRoute };
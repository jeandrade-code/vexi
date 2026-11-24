const { registerChatRoutes } = require("./chat");
const { registerVexiRoutes } = require("./vexi");
const { registerConfigRoutes } = require("./config");
const { registerProviderRoutes } = require("./providers");
const { registerActionRoutes } = require("./actions");
const { registerHealthRoute } = require("./health");

function registerRoutes(app, deps) {
  registerChatRoutes(app, deps);
  registerVexiRoutes(app, deps);
  registerConfigRoutes(app, deps);
  registerProviderRoutes(app, deps);
  registerActionRoutes(app, deps);
  registerHealthRoute(app);
}

module.exports = { registerRoutes };
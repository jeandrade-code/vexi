/**
 * Metadatos por prompt: categoría + placeholders requeridos.
 * Los idiomas disponibles se detectan solos desde es.js/en.js/pt.js…
 * (no hace falta declararlos acá).
 */
module.exports = {
  // generales
  conversacional:                 { categoria: "general",       placeholders: [] },
  chat_texto:                     { categoria: "general",       placeholders: [] },

  // clasificador
  sistema_clasificador:           { categoria: "clasificador",  placeholders: [] },
  "clasificador.acciones_header": { categoria: "clasificador",  placeholders: [] },
  "clasificador.accion_formato":  { categoria: "clasificador",  placeholders: ["accion_nombre"] },
  "clasificador.accion_sufijo_ejemplos": { categoria: "clasificador", placeholders: ["accion_ejemplos"] },
  "clasificador.ninguna_accion":  { categoria: "clasificador",  placeholders: [] },
  "clasificador.plugins_header":  { categoria: "clasificador",  placeholders: [] },
  "clasificador.plugin_formato":  { categoria: "clasificador",  placeholders: ["plugin_id", "plugin_nombre", "plugin_instrucciones"] },

  // chat
  instruccion_archivos:           { categoria: "chat",          placeholders: [] },
  instruccion_imagen:             { categoria: "chat",          placeholders: [] },
  instruccion_pensamiento:        { categoria: "chat",          placeholders: [] },
  "chat.instrucciones_usuario_wrapper": { categoria: "chat",    placeholders: ["instrucciones_usuario"] },
  "chat.skill_wrapper":           { categoria: "chat",          placeholders: ["skill_nombre", "skill_contenido"] },
  "chat.skill_wrapper_con_desc":  { categoria: "chat",          placeholders: ["skill_nombre", "skill_desc", "skill_contenido"] },
  "chat.adjunto_texto_wrapper":   { categoria: "chat",          placeholders: ["adjunto_nombre", "adjunto_contenido"] },
  "chat.adjunto_no_leible":       { categoria: "chat",          placeholders: ["adjunto_nombre", "adjunto_tipo"] },

  // títulos
  titulo_conversacion:            { categoria: "titulos",       placeholders: [] },

  // wakeword
  wakeword_fonetico:              { categoria: "wakeword",      placeholders: [] },

  // ollama prompt-style
  "ollama.historial_header":      { categoria: "ollama",        placeholders: [] },
  "ollama.historial_linea":       { categoria: "ollama",        placeholders: ["hist_rol", "hist_contenido"] },

  // agentes en chat con ia
  "agente.reglas_sistema":        { categoria: "general",       placeholders: ["herramientas", "workspace", "modo"] },
  "agente.planificador":          { categoria: "general",       placeholders: ["workspace", "agents_md", "objetivo"] },
  "agente.empujon":               { categoria: "general",       placeholders: [] },
  "agente.pregunta_post_tarea":   { categoria: "general",       placeholders: ["objetivo"] },
  "agente.informe_vacio":         { categoria: "general",       placeholders: [] },
  "proveedor.fallback_json":      { categoria: "general",       placeholders: [] },
  "agente.simulacro_herramienta": { categoria: "general",       placeholders: [] },
};
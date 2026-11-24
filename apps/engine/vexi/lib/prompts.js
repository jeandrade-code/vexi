const path = require("node:path");
const rutas = require(path.join(__dirname, "..", "..", "..", "..", "rutas"));
const promptsMotor = require(path.join(rutas.DB_DIR, "prompts", "motor"));

function createPromptService(db, getConfig) {
  // ------------------------------------------------------------
  // IDIOMA ACTIVO Y LECTURA MULTIIDIOMA
  // ------------------------------------------------------------
  function _idiomaActivo() {
    try {
      const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
      return (fila?.valor === "en") ? "en" : "es";
    } catch { return "es"; }
  }

  function _leerContenidoPrompt(nombre) {
    const lang = _idiomaActivo();

    // 1. Idioma activo
    let fila = db.prepare(
      "SELECT contenido FROM prompts WHERE nombre = ? AND idioma = ?"
    ).get(nombre, lang);

    // 2. Fallback a español
    if (!fila) {
      fila = db.prepare(
        "SELECT contenido FROM prompts WHERE nombre = ? AND idioma = 'es'"
      ).get(nombre);
    }

    if (fila && fila.contenido?.trim()) return fila.contenido;

    // 3. Fallback al JSON de defaults
    return promptsMotor.getDefault(nombre, lang) || promptsMotor.getDefault(nombre, "es");
  }

  // ------------------------------------------------------------
  // NOMBRE DINÁMICO DEL ASISTENTE
  // ------------------------------------------------------------
  function _obtenerNombreAsistente() {
    try {
      const cfg = db.prepare(
        "SELECT valor FROM configuracion WHERE clave = 'WAKEWORD_ACTIVA'"
      ).get();
      if (!cfg || !cfg.valor) return "Vexi";

      const fila = db.prepare(
        "SELECT nombre FROM wakewords WHERE frase_config = ?"
      ).get(cfg.valor);
      if (fila && fila.nombre && fila.nombre.trim()) {
        return fila.nombre.trim();
      }

      const limpio = cfg.valor
        .replace(/^(hey|oye|ok|okay|hi|hello|ey|hola)[\s_]+/i, "")
        .replace(/_/g, " ")
        .trim();
      if (!limpio) return "Vexi";
      const nombre = limpio
        .split(/\s+/)
        .map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
        .join(" ");
      // "hey_jarvis" es un modelo legítimo de openWakeWord, pero el
      // asistente es Vexi: no debe presentarse como "Jarvis".
      return /^jarvis$/i.test(nombre) ? "Vexi" : nombre;
    } catch (e) {
      console.error("[prompts] no se pudo resolver el nombre del asistente:", e.message);
      return "Vexi";
    }
  }

  function _inyectarNombre(texto) {
    if (!texto) return texto;
    return texto.replace(/{{NOMBRE}}/g, _obtenerNombreAsistente());
  }

  // ------------------------------------------------------------
  // VALIDACIÓN DE PLACEHOLDERS
  // ------------------------------------------------------------
  function _validarPlaceholders(nombre, contenido) {
    const meta = promptsMotor.getMeta(nombre);
    if (!meta.placeholders || meta.placeholders.length === 0) return true;
    const faltantes = meta.placeholders.filter(p => !contenido.includes(`{${p}}`));
    if (faltantes.length > 0) {
      console.warn(
        `[prompts] "${nombre}" perdió placeholders: ${faltantes.join(", ")}. Usando default.`
      );
      return false;
    }
    return true;
  }

  // ------------------------------------------------------------
  // LECTURA
  // ------------------------------------------------------------
  function obtenerPrompt(nombre) {
    const contenido = _leerContenidoPrompt(nombre);
    if (!contenido || !String(contenido).trim()) {
      throw new Error(`El prompt "${nombre}" no existe en ningún idioma ni tiene default`);
    }
    return _inyectarNombre(contenido);
  }

  function obtenerPromptODefault(nombre) {
    let contenido = _leerContenidoPrompt(nombre);

    if (!contenido || !_validarPlaceholders(nombre, contenido)) {
      contenido = promptsMotor.getDefault(nombre, _idiomaActivo())
               || promptsMotor.getDefault(nombre, "es");
    }
    if (!contenido) {
      throw new Error(`El prompt "${nombre}" no existe, está vacío y no tiene default.`);
    }
    return _inyectarNombre(contenido);
  }

  function aplicarPrompt(nombre, params = {}) {
    let texto = obtenerPromptODefault(nombre);
    for (const [k, v] of Object.entries(params)) {
      texto = texto.split(`{${k}}`).join(String(v ?? ""));
    }
    return texto;
  }

  // ------------------------------------------------------------
  // RESTABLECER (por idioma)
  // ------------------------------------------------------------
  function restablecerPrompt(nombre, idioma = null) {
    const lang = idioma || _idiomaActivo();
    const porDefecto = promptsMotor.getDefault(nombre, lang);
    if (!porDefecto) {
      throw new Error(`El prompt "${nombre}" no tiene default para idioma "${lang}".`);
    }
    const meta = promptsMotor.getMeta(nombre);
    db.prepare(`
      INSERT INTO prompts (nombre, idioma, contenido, categoria, placeholders, actualizado_en)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(nombre, idioma) DO UPDATE SET
        contenido = excluded.contenido,
        categoria = excluded.categoria,
        placeholders = excluded.placeholders,
        actualizado_en = datetime('now')
    `).run(nombre, lang, porDefecto, meta.categoria, meta.placeholders.join(","));
    return _inyectarNombre(porDefecto);
  }

  // ------------------------------------------------------------
  // CHAT
  // ------------------------------------------------------------
  function obtenerAjusteChat(clave, porDefecto) {
    const fila = db.prepare("SELECT valor, tipo FROM chat_ajustes WHERE clave = ?").get(clave);
    if (!fila) return porDefecto;
    if (fila.tipo === "int") return parseInt(fila.valor, 10);
    if (fila.tipo === "float") return parseFloat(fila.valor);
    if (fila.tipo === "bool") return ["1", "true"].includes(String(fila.valor).toLowerCase());
    return fila.valor;
  }

  function obtenerPromptChatCompleto() {
    const partes = [obtenerPromptODefault("chat_texto")];

    const personalizado = String(obtenerAjusteChat("prompt_personalizado", "") || "").trim();
    if (personalizado) {
      partes.push(aplicarPrompt("chat.instrucciones_usuario_wrapper", {
        instrucciones_usuario: personalizado,
      }));
    }

    if (obtenerAjusteChat("skills_activadas", true)) {
      const skills = db.prepare(`
        SELECT nombre, descripcion, contenido_md FROM chat_skills
        WHERE activa = 1 ORDER BY nombre ASC
      `).all();

      for (const s of skills) {
        const plantilla = s.descripcion
          ? "chat.skill_wrapper_con_desc"
          : "chat.skill_wrapper";
        partes.push(aplicarPrompt(plantilla, {
          skill_nombre: s.nombre,
          skill_desc: s.descripcion || "",
          skill_contenido: s.contenido_md,
        }));
      }
    }

    return _inyectarNombre(partes.join("\n\n"));
  }

  return {
    obtenerPrompt,
    obtenerPromptODefault,
    aplicarPrompt,
    restablecerPrompt,
    obtenerAjusteChat,
    obtenerPromptChatCompleto,
  };
}

module.exports = { createPromptService };
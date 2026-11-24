const { ejecutarProveedorCustom } = require("./custom-provider");
const { requestJSON } = require("./http");
const path = require("node:path");
const rutas = require(path.join(__dirname, "..", "..", "..", "..", "rutas"));
const promptsMotor = require(path.join(rutas.DB_DIR, "prompts", "motor"));

function createProviderService({ db, TIMEOUT_CLOUD }) {

  // ------------------------------------------------------------
  // IDIOMA Y LECTURA MULTIIDIOMA
  // ------------------------------------------------------------
  function _idiomaActivo() {
    try {
      const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
      return (fila?.valor === "en") ? "en" : "es";
    } catch { return "es"; }
  }

  function _leerContenidoPrompt(nombre) {
    const lang = _idiomaActivo();
    let fila = db.prepare(
      "SELECT contenido FROM prompts WHERE nombre = ? AND idioma = ?"
    ).get(nombre, lang);
    if (!fila) {
      fila = db.prepare(
        "SELECT contenido FROM prompts WHERE nombre = ? AND idioma = 'es'"
      ).get(nombre);
    }
    if (fila && fila.contenido?.trim()) return fila.contenido;
    return promptsMotor.getDefault(nombre, lang) || promptsMotor.getDefault(nombre, "es");
  }

  // ------------------------------------------------------------
  // NOMBRE DINÁMICO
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
      if (fila && fila.nombre && fila.nombre.trim()) return fila.nombre.trim();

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
      console.error("[providers] no se pudo resolver el nombre del asistente:", e.message);
      return "Vexi";
    }
  }

  function _inyectarNombre(texto) {
    if (!texto) return texto;
    return texto.replace(/{{NOMBRE}}/g, _obtenerNombreAsistente());
  }

  function _validarPlaceholders(nombre, contenido) {
    const meta = promptsMotor.getMeta(nombre);
    if (!meta.placeholders || meta.placeholders.length === 0) return true;
    const faltantes = meta.placeholders.filter(p => !contenido.includes(`{${p}}`));
    if (faltantes.length > 0) {
      console.warn(`[providers] "${nombre}" perdió placeholders: ${faltantes.join(", ")}. Usando default.`);
      return false;
    }
    return true;
  }

  function obtenerPrompt(nombre) {
    let contenido = _leerContenidoPrompt(nombre);
    if (!contenido || !_validarPlaceholders(nombre, contenido)) {
      contenido = promptsMotor.getDefault(nombre, _idiomaActivo())
               || promptsMotor.getDefault(nombre, "es");
    }
    if (!contenido) {
      throw new Error(`El prompt "${nombre}" no existe ni tiene default.`);
    }
    return _inyectarNombre(contenido);
  }

  function aplicarPrompt(nombre, params = {}) {
    let texto = obtenerPrompt(nombre);
    for (const [k, v] of Object.entries(params)) {
      texto = texto.split(`{${k}}`).join(String(v ?? ""));
    }
    return texto;
  }

  // ----------------------------------------------------------
  // llamarProveedor
  // ----------------------------------------------------------
  async function llamarProveedor(proveedor, pregunta, promptSistema, historial = [], adjuntos = []) {
    const timeout = proveedor.timeout_ms || TIMEOUT_CLOUD;

    const imagenes = adjuntos.filter((a) => a.esImagen && a.contenidoBase64);
    const documentosTexto = adjuntos.filter((a) => !a.esImagen && a.contenidoTexto);
    const documentosBinarios = adjuntos.filter((a) => !a.esImagen && !a.contenidoTexto && a.contenidoBase64);
    const pdfsParaGemini = proveedor.formato === "gemini"
      ? documentosBinarios.filter((d) => d.tipoMime === "application/pdf")
      : [];
    const documentosSinLeer = documentosBinarios.filter((d) => !pdfsParaGemini.includes(d));

    let preguntaConAdjuntos = pregunta;

    if (documentosTexto.length) {
      preguntaConAdjuntos += "\n\n" + documentosTexto
        .map((d) => aplicarPrompt("chat.adjunto_texto_wrapper", {
          adjunto_nombre: d.nombre,
          adjunto_contenido: d.contenidoTexto,
        }))
        .join("\n\n");
    }

    if (documentosSinLeer.length) {
      preguntaConAdjuntos += "\n\n" + documentosSinLeer
        .map((d) => aplicarPrompt("chat.adjunto_no_leible", {
          adjunto_nombre: d.nombre,
          adjunto_tipo: d.tipoMime,
        }))
        .join("\n\n");
    }

    if (proveedor.formato === "custom") {
      const texto = await ejecutarProveedorCustom(proveedor, preguntaConAdjuntos, promptSistema, historial, timeout);
      return { texto, uso: null };
    }

    if (proveedor.formato === "openai") {
      const headers = { "Content-Type": "application/json" };
      if (proveedor.api_key) headers["Authorization"] = `Bearer ${proveedor.api_key}`;

      const contenidoUsuario = imagenes.length
        ? [
            { type: "text", text: preguntaConAdjuntos },
            ...imagenes.map((img) => ({
              type: "image_url",
              image_url: { url: `data:${img.tipoMime};base64,${img.contenidoBase64}` },
            })),
          ]
        : preguntaConAdjuntos;

      const messages = [
        { role: "system", content: promptSistema },
        ...historial,
        { role: "user", content: contenidoUsuario },
      ];

      const data = await requestJSON(proveedor.url, {
        method: "POST",
        headers,
        body: JSON.stringify({ model: proveedor.modelo, messages }),
      }, timeout);

      const texto = data?.choices?.[0]?.message?.content?.trim();
      const usage = data?.usage;
      const uso = usage ? {
        prompt_tokens: usage.prompt_tokens ?? null,
        completion_tokens: usage.completion_tokens ?? null,
        total_tokens: usage.total_tokens ?? null,
        modelo: proveedor.modelo,
      } : null;

      return { texto, uso };
    }

    if (proveedor.formato === "gemini") {
      const url = `${proveedor.url}?key=${encodeURIComponent(proveedor.api_key || "")}`;
      const contents = historial.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      }));

      const partesUsuario = [{ text: preguntaConAdjuntos }];
      for (const img of imagenes) {
        partesUsuario.push({ inlineData: { mimeType: img.tipoMime, data: img.contenidoBase64 } });
      }
      contents.push({ role: "user", parts: partesUsuario });

      const data = await requestJSON(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: promptSistema }] },
          contents,
        }),
      }, timeout);

      const texto = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      const meta = data?.usageMetadata;
      const uso = meta ? {
        prompt_tokens: meta.promptTokenCount ?? null,
        completion_tokens: meta.candidatesTokenCount ?? null,
        total_tokens: meta.totalTokenCount ?? null,
        modelo: proveedor.modelo,
      } : null;

      return { texto, uso };
    }

    if (proveedor.formato === "ollama") {
      const isChatEndpoint = proveedor.url.includes("/api/chat");

      if (isChatEndpoint) {
        const mensajeUsuario = { role: "user", content: preguntaConAdjuntos };
        if (imagenes.length) mensajeUsuario.images = imagenes.map((img) => img.contenidoBase64);

        const messages = [
          { role: "system", content: promptSistema },
          ...historial,
          mensajeUsuario,
        ];

        const data = await requestJSON(proveedor.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: proveedor.modelo, messages, stream: false }),
        }, timeout);

        const texto = data?.message?.content?.trim();
        const uso = (data?.prompt_eval_count != null || data?.eval_count != null) ? {
          prompt_tokens: data.prompt_eval_count ?? null,
          completion_tokens: data.eval_count ?? null,
          total_tokens: (data.prompt_eval_count ?? 0) + (data.eval_count ?? 0),
          modelo: proveedor.modelo,
        } : null;

        return { texto, uso };
      }

      // Prompt-style
      const nombreAsistente = _obtenerNombreAsistente();
      const rolUsuario = _idiomaActivo() === "en" ? "User" : "Usuario";
      let promptContextual = "";
      if (historial.length > 0) {
        promptContextual += aplicarPrompt("ollama.historial_header") + "\n";
        historial.forEach((m) => {
          promptContextual += aplicarPrompt("ollama.historial_linea", {
            hist_rol: m.role === "user" ? rolUsuario : nombreAsistente,
            hist_contenido: m.content,
          }) + "\n";
        });
        promptContextual += "\n";
      }
      promptContextual += `${rolUsuario}: ${preguntaConAdjuntos}`;

      const data = await requestJSON(proveedor.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: proveedor.modelo,
          system: promptSistema,
          prompt: promptContextual,
          stream: false,
          ...(imagenes.length ? { images: imagenes.map((img) => img.contenidoBase64) } : {}),
        }),
      }, timeout);

      const texto = data?.response?.trim();
      const uso = (data?.prompt_eval_count != null || data?.eval_count != null) ? {
        prompt_tokens: data.prompt_eval_count ?? null,
        completion_tokens: data.eval_count ?? null,
        total_tokens: (data.prompt_eval_count ?? 0) + (data.eval_count ?? 0),
        modelo: proveedor.modelo,
      } : null;

      return { texto, uso };
    }

    throw new Error(`Formato de proveedor desconocido: "${proveedor.formato}"`);
  }

  // ----------------------------------------------------------
  // responder (voz)
  // ----------------------------------------------------------
  async function responder(pregunta, historial = []) {
    const promptSistema = obtenerPrompt("conversacional");
    const proveedores = db.prepare(`
      SELECT * FROM proveedores_ia
      WHERE activo = 1
      ORDER BY orden ASC
    `).all();

    for (const proveedor of proveedores) {
      try {
        console.log(`→ Probando ${proveedor.nombre}`);
        if (proveedor.tipo === "cloud" && !proveedor.api_key) {
          console.log(`✗ ${proveedor.nombre}: sin API key configurada, se salta`);
          continue;
        }

        const r = await llamarProveedor(proveedor, pregunta, promptSistema, historial);
        if (r && r.texto) {
          console.log(`✓ Respondió ${proveedor.nombre}`);
          if (r.uso) {
            console.log(`  [uso] ${r.uso.modelo} · prompt=${r.uso.prompt_tokens} completion=${r.uso.completion_tokens} total=${r.uso.total_tokens}`);
          }
          return { respuesta: r.texto, uso: r.uso, proveedor: proveedor.nombre };
        }
      } catch (error) {
        console.log(`✗ ${proveedor.nombre}: ${error.message}`);
      }
    }

    throw new Error("Todos los proveedores fallaron");
  }

  async function probarProveedor(proveedor, pregunta) {
    const promptSistema = obtenerPrompt("conversacional");
    const r = await llamarProveedor(proveedor, pregunta, promptSistema, []);
    return r?.texto || "";
  }

  return { llamarProveedor, responder, probarProveedor };
}

module.exports = { createProviderService };
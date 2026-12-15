function createChatService({ db, obtenerPromptChatCompleto, obtenerPromptODefault, llamarProveedor, generarImagenParaChat, extraerSolicitudesImagen }) {

  // OPT-02: keep_alive de Ollama configurable. El default sigue siendo -1
  // (comportamiento actual intacto); un perfil de ahorro puede fijar "15m"
  // para liberar VRAM al dejar de usar el modelo.
  function keepAliveOllama() {
    try {
      const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'OLLAMA_KEEP_ALIVE'").get();
      const valor = String(fila?.valor ?? "").trim();
      if (!valor) return -1;
      if (/^-?\d+$/.test(valor)) return Number(valor);
      if (/^\d+(ms|s|m|h|d)$/i.test(valor)) return valor;
      return -1;
    } catch {
      return -1;
    }
  }

  function extraerArchivosChat(texto) {
    // PASO 0: la IA a veces se olvida del prefijo "archivo:" y devuelve
    // solo ```nombre.docx. Lo normalizamos acá para que el resto del
    // flujo lo capture igual.
    const EXT_OFICINA_SIMPLE = /^(docx?|xlsx?|pptx?|pdf|odt|ods|odp|rtf)$/i;
    texto = texto.replace(
      /```([^\n`]+?\.([a-z0-9]{1,8}))\r?\n([\s\S]*?)```/gi,
      (match, nombre, ext, contenido) => {
        if (!EXT_OFICINA_SIMPLE.test(ext)) return match; // no es oficina
        return "```archivo:" + nombre + "\n" + contenido + "```";
      }
    );

    const regex = /```archivo:([^\n`]+)\n([\s\S]*?)```/g;

    // Extensiones de CÓDIGO: se dejan como bloque ```lenguaje para
    // que el frontend las muestre con Vista previa / Copiar / Descargar.
    const EXT_CODIGO = {
      html: "html", htm: "html",
      css: "css", scss: "scss", sass: "sass", less: "less",
      js: "javascript", mjs: "javascript", cjs: "javascript",
      jsx: "jsx", tsx: "tsx", ts: "typescript",
      svg: "svg", xml: "xml",
      json: "json", json5: "json5",
      yml: "yaml", yaml: "yaml",
      py: "python", rb: "ruby", go: "go", rs: "rust",
      java: "java", kt: "kotlin", swift: "swift",
      c: "c", h: "c", cpp: "cpp", hpp: "cpp", cs: "csharp",
      php: "php", lua: "lua", pl: "perl", r: "r",
      sql: "sql",
      sh: "bash", bash: "bash", zsh: "bash",
      ps1: "powershell",
      vue: "vue", svelte: "svelte",
      graphql: "graphql", gql: "graphql",
      txt: "text", log: "text", md: "markdown",
      csv: "csv", tsv: "tsv",
      ini: "ini", conf: "conf", env: "env", toml: "toml",
    };

    const archivos = [];
    const bloques = [];
    let m;

    while ((m = regex.exec(texto)) !== null) {
      bloques.push({
        match: m[0],
        nombre: m[1].trim(),
        contenido: m[2],
        index: m.index,
      });
    }

    let resultado = texto;
    for (let i = bloques.length - 1; i >= 0; i--) {
      const b = bloques[i];
      const ext = (b.nombre.split(".").pop() || "").toLowerCase();
      const lang = EXT_CODIGO[ext];

      if (lang) {
        const bloqueNormal = "```" + lang + "\n" + b.contenido + "```";
        resultado = resultado.slice(0, b.index) + bloqueNormal + resultado.slice(b.index + b.match.length);
      } else {
        archivos.push({ nombre: b.nombre, contenido: b.contenido });
        resultado = resultado.slice(0, b.index) + resultado.slice(b.index + b.match.length);
      }
    }

    let limpio = resultado.replace(/\n{3,}/g, "\n\n").trim();

    if (!archivos.length && !/```/.test(limpio)) {
      const match = limpio.match(/(^|\n)\s*archivo:([^\n`]+?\.[a-z0-9]{1,8})\s*\n+([\s\S]*)$/i);
      if (match) {
        const antes = limpio.slice(0, match.index).trim();
        const nombre = match[2].trim();
        const contenido = match[3].trim();
        const ext = (nombre.split(".").pop() || "").toLowerCase();
        if (!EXT_CODIGO[ext] && contenido) {
          archivos.push({ nombre, contenido });
          limpio = antes;
        }
      }
    }

    return { limpio, archivos };
  }

  // ============================================================
  // DETECCIÓN DINÁMICA DE VISIÓN EN MODELOS OLLAMA
  // ============================================================
  // Ollama local es el único caso donde "intentar y fallar" no sirve:
  // un modelo de texto puro no devuelve error con imágenes, las ignora
  // y alucina. Se consulta /api/show (endpoint oficial de Ollama) para
  // leer las capacidades reales del modelo. Cacheado en memoria para
  // no pedirlo en cada mensaje.
  // OPT-06: TTL de 5 minutos. Antes el resultado vivía para siempre en el
  // proceso, aunque el usuario cambiara el modelo en Ollama.
  const _ollamaVisionCache = new Map();
  const _VISION_CACHE_TTL_MS = 5 * 60 * 1000;

  async function ollamaSoportaVision(url, modelo) {
    const clave = `${url}|${modelo}`;
    const entradas = _ollamaVisionCache.get(clave);
    if (entradas && Date.now() < entradas.hasta) return entradas.valor;

    function guardar(valor) {
      _ollamaVisionCache.set(clave, { valor, hasta: Date.now() + _VISION_CACHE_TTL_MS });
      return valor;
    }

    try {
      const baseUrl = String(url || "").replace(/\/api\/(chat|generate).*$/, "");
      const resp = await fetch(`${baseUrl}/api/show`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: modelo }),
      });

      if (!resp.ok) {
        // No pudimos saber → asumimos sí y dejamos que falle natural.
        return guardar(true);
      }

      const data = await resp.json().catch(() => ({}));
      const caps = Array.isArray(data.capabilities) ? data.capabilities : [];
      return guardar(caps.includes("vision"));
    } catch {
      // Ollama no responde o modelo inexistente → asumimos sí.
      return guardar(true);
    }
  }

  // ============================================================
  // RESPUESTA NO-STREAMING (endpoint original /jarvis/chat)
  // ============================================================
  async function responderChat(pregunta, historial = [], proveedorPreferidoId = null, adjuntos = [], promptExtra = null, modoPensamiento = false) {
    // Orden de armado del system prompt:
    //   1. Prompt base (chat conversacional + ajustes globales + skills).
    //   2. Prompt personalizado de ESTE chat (si lo tiene).
    //   3. Instrucciones técnicas fijas (archivos, generación de imagen).
    //
    // El prompt del chat va ANTES de las instrucciones técnicas a
    // propósito: esas últimas son para que el parseo de bloques
    // ```archivo: siga funcionando, y no queremos que un prompt
    // personalizado las pise sin querer.
    const promptSistema = obtenerPromptChatCompleto()
      + (promptExtra ? "\n\n" + promptExtra : "")
      + (modoPensamiento ? "\n\n" + obtenerPromptODefault("instruccion_pensamiento") : "")
      + "\n\n"
      + obtenerPromptODefault("instruccion_archivos")
      + "\n\n"
      + obtenerPromptODefault("instruccion_imagen");

    let proveedores = db.prepare(`
      SELECT * FROM proveedores_ia WHERE activo = 1 ORDER BY orden ASC
    `).all();

    if (proveedorPreferidoId) {
      const idx = proveedores.findIndex((p) => p.id === Number(proveedorPreferidoId));
      if (idx > 0) {
        const [elegido] = proveedores.splice(idx, 1);
        proveedores.unshift(elegido);
      }
    }

    const avisos = [];
    const hayImagenes = adjuntos.some((a) => a.esImagen);

    console.log(
      `→ [chat] Proveedor elegido: ${proveedorPreferidoId || "automático"} | orden de prueba: ${proveedores.map((p) => p.nombre).join(" > ")}`
      + `${adjuntos.length ? ` | adjuntos: ${adjuntos.length}` : ""}`
    );

    for (const proveedor of proveedores) {
      if (proveedor.tipo === "cloud" && !proveedor.api_key) {
        avisos.push(`${proveedor.nombre} no tiene API key configurada — se saltea.`);
        continue;
      }

      // Detección de visión:
      //   - Cloud: no se pre-chequea. Se intenta; si el proveedor no
      //     soporta imágenes, devuelve HTTP 400/422 y el catch de abajo
      //     lo saltea automáticamente.
      //   - Ollama local: se consulta /api/show para leer las capacidades
      //     reales del modelo. Un modelo de texto puro NO falla con
      //     imágenes (las ignora y alucina), así que hay que pre-chequear.
      if (hayImagenes && proveedor.formato === "ollama") {
        const soporta = await ollamaSoportaVision(proveedor.url, proveedor.modelo);
        if (!soporta) {
          avisos.push(`${proveedor.nombre} (${proveedor.modelo}) no soporta imágenes — se saltea.`);
          continue;
        }
      }

      try {
        console.log(`→ [chat] Probando ${proveedor.nombre}`);
        const { texto: respuestaCruda, uso } = await llamarProveedor(proveedor, pregunta, promptSistema, historial, adjuntos);

        if (respuestaCruda) {
          const { limpio: sinArchivos, archivos } = extraerArchivosChat(respuestaCruda);
          const { limpio, solicitudesImagen } = extraerSolicitudesImagen(sinArchivos);
          const fallosImagen = [];

          for (const promptImagen of solicitudesImagen) {
            try {
              const { contenidoBase64, tipoMime, proveedorImagen } = await generarImagenParaChat(proveedores, promptImagen);
              const ext = tipoMime === "image/jpeg" ? "jpg" : "png";
              archivos.push({
                nombre: `imagen-${Date.now()}-${archivos.length + 1}.${ext}`,
                contenidoBase64,
                tipoMime,
              });
              console.log(`✓ [chat] Imagen generada con ${proveedorImagen}`);
            } catch (error) {
              console.log(`✗ [chat] Ningún proveedor pudo generar la imagen: ${error.message}`);
              fallosImagen.push(
                `No pude generar la imagen (probé ${error.fallosDetalle?.length || 0} proveedor/es): ${error.message}.`
              );
            }
          }

          let respuestaFinal = [limpio, ...fallosImagen].filter(Boolean).join("\n\n");
          if (!respuestaFinal) {
            respuestaFinal = archivos.length
              ? "Listo, ahí tenés."
              : "(el modelo devolvió solo archivos, sin texto adicional)";
          }

          return { respuesta: respuestaFinal, proveedor: proveedor.nombre, archivos, avisos, uso };
        }

        avisos.push(`${proveedor.nombre} devolvió una respuesta vacía.`);
      } catch (error) {
        console.log(`✗ [chat] ${proveedor.nombre}: ${error.message}`);
        avisos.push(`${proveedor.nombre} falló: ${error.message}`);
      }
    }

    const error = new Error(
      proveedores.length
        ? "Todos los proveedores fallaron o ninguno soporta lo que pediste."
        : "No hay proveedores activos."
    );
    error.avisos = avisos;
    throw error;
  }

  // ============================================================
  // RESPUESTA CON STREAMING (endpoint /jarvis/chat/stream)
  // ============================================================
  // Generador asíncrono que emite:
  //   { type: "inicio", proveedor }
  //   { type: "chunk", text }
  //   { type: "fin", respuesta, proveedor, archivos, avisos, uso }
  //   { type: "error", avisos }

  // El streaming no puede colgarse para siempre: si el proveedor no manda
  // headers o deja de mandar chunks, se aborta. El temporizador se reinicia
  // con cada chunk, así que una generación larga pero viva no se corta.
  const TIMEOUT_STREAM_INACTIVIDAD_MS = 60000;
  function timeoutStream(proveedor) {
    const configurado = Number(proveedor.timeout_ms) || 0;
    return Math.min(Math.max(configurado, TIMEOUT_STREAM_INACTIVIDAD_MS), 600000);
  }

  function crearGuardiaStream(controller, ms) {
    let temporizador = setTimeout(() => controller.abort(), ms);
    temporizador.unref?.();
    return {
      tocar() {
        clearTimeout(temporizador);
        temporizador = setTimeout(() => controller.abort(), ms);
        temporizador.unref?.();
      },
      detener() {
        clearTimeout(temporizador);
      },
    };
  }

  function textoConAdjuntos(user, adjuntos) {
    const documentos = adjuntos.filter((a) => !a.esImagen && a.contenidoTexto);
    if (!documentos.length) return user;
    return user + "\n\n" + documentos
      .map((a) => `[${a.nombre}]\n${a.contenidoTexto}`)
      .join("\n\n");
  }

  async function* llamarProveedorStream(proveedor, system, user, historial, adjuntos) {
    const formato = (proveedor.formato || "ollama").toLowerCase();
    const headersJson = { "Content-Type": "application/json" };
    let uso = null;

    // -------- OpenAI-compatible (Groq, OpenRouter, OpenAI) --------
    if (formato === "openai") {
      const messages = [{ role: "system", content: system }];
      for (const h of historial) {
        if (h.role === "user" || h.role === "assistant") {
          messages.push({ role: h.role, content: h.content });
        }
      }

      const partesUsuario = [{ type: "text", text: user }];
      for (const a of adjuntos) {
        if (a.esImagen && a.contenidoBase64) {
          partesUsuario.push({
            type: "image_url",
            image_url: { url: `data:${a.tipoMime};base64,${a.contenidoBase64}` }
          });
        } else if (a.contenidoTexto) {
          partesUsuario.push({ type: "text", text: `[${a.nombre}]\n${a.contenidoTexto}` });
        }
      }
      const soloTexto = partesUsuario.length === 1 && partesUsuario[0].type === "text";
      messages.push({ role: "user", content: soloTexto ? partesUsuario[0].text : partesUsuario });

      const controller = new AbortController();
      const guardia = crearGuardiaStream(controller, timeoutStream(proveedor));
      try {
        const resp = await fetch(proveedor.url, {
          method: "POST",
          headers: { ...headersJson, "Authorization": `Bearer ${proveedor.api_key || ""}` },
          body: JSON.stringify({
            model: proveedor.modelo,
            messages,
            temperature: 0.7,
            stream: true,
            stream_options: { include_usage: true }
          }),
          signal: controller.signal,
        });
        if (!resp.ok) {
          const err = await resp.text().catch(() => "");
          throw new Error(`${proveedor.nombre} HTTP ${resp.status}: ${err.slice(0, 200)}`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          guardia.tocar();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lineas = buffer.split("\n");
          buffer = lineas.pop();
          for (const linea of lineas) {
            const limpia = linea.trim();
            if (!limpia.startsWith("data:")) continue;
            const payload = limpia.slice(5).trim();
            if (payload === "[DONE]") return uso;
            try {
              const json = JSON.parse(payload);
              const delta = json.choices?.[0]?.delta?.content;
              if (delta) yield delta;
              if (json.usage) {
                uso = {
                  prompt_tokens: json.usage.prompt_tokens ?? null,
                  completion_tokens: json.usage.completion_tokens ?? null,
                  total_tokens: json.usage.total_tokens ?? null,
                  modelo: proveedor.modelo,
                };
              }
            } catch { /* chunk parcial */ }
          }
        }
        return uso;
      } finally {
        guardia.detener();
      }
    }

    // -------- Ollama --------
    if (formato === "ollama") {
      const keepAlive = keepAliveOllama();
      const usaChat = /\/api\/chat\b/.test(proveedor.url);
      const imagenes = adjuntos.filter((a) => a.esImagen && a.contenidoBase64);
      const preguntaConAdjuntos = textoConAdjuntos(user, adjuntos);
      const body = usaChat
        ? {
            model: proveedor.modelo,
            messages: [
              { role: "system", content: system },
              ...historial.filter((h) => h.role === "user" || h.role === "assistant"),
              {
                role: "user",
                content: preguntaConAdjuntos,
                ...(imagenes.length ? { images: imagenes.map((img) => img.contenidoBase64) } : {}),
              }
            ],
            stream: true,
            keep_alive: keepAlive,
            options: { temperature: 0.7 }
          }
        : {
            model: proveedor.modelo,
            system,
            prompt: preguntaConAdjuntos,
            stream: true,
            keep_alive: keepAlive,
            options: { temperature: 0.7 },
            ...(imagenes.length ? { images: imagenes.map((img) => img.contenidoBase64) } : {}),
          };

      const controller = new AbortController();
      const guardia = crearGuardiaStream(controller, timeoutStream(proveedor));
      try {
        const resp = await fetch(proveedor.url, {
          method: "POST",
          headers: headersJson,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!resp.ok) {
          const err = await resp.text().catch(() => "");
          throw new Error(`Ollama HTTP ${resp.status}: ${err.slice(0, 200)}`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          guardia.tocar();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lineas = buffer.split("\n");
          buffer = lineas.pop();
          for (const linea of lineas) {
            const limpia = linea.trim();
            if (!limpia) continue;
            try {
              const json = JSON.parse(limpia);
              const txt = json.response || json.message?.content;
              if (txt) yield txt;
              if (json.prompt_eval_count != null || json.eval_count != null) {
                uso = {
                  prompt_tokens: json.prompt_eval_count ?? null,
                  completion_tokens: json.eval_count ?? null,
                  total_tokens: (json.prompt_eval_count ?? 0) + (json.eval_count ?? 0),
                  modelo: proveedor.modelo,
                };
              }
              if (json.done) return uso;
            } catch { /* ignorar */ }
          }
        }
        return uso;
      } finally {
        guardia.detener();
      }
    }

    // -------- Gemini --------
    if (formato === "gemini") {
      let baseUrl = proveedor.url.replace(/\/$/, "");
      baseUrl = baseUrl.replace(/:generateContent.*$/, "");
      const url = `${baseUrl}:streamGenerateContent?alt=sse&key=${encodeURIComponent(proveedor.api_key || "")}`;

      const contents = [];
      for (const h of historial) {
        if (h.role === "user" || h.role === "assistant") {
          contents.push({
            role: h.role === "assistant" ? "model" : "user",
            parts: [{ text: h.content }]
          });
        }
      }
      const partesUsuario = [{ text: user }];
      for (const a of adjuntos) {
        // La API de Gemini usa camelCase (inlineData/mimeType). Con
        // inline_data el proveedor ignoraba la imagen en silencio.
        if (a.contenidoBase64 && (a.esImagen || a.tipoMime === "application/pdf")) {
          partesUsuario.push({
            inlineData: { mimeType: a.tipoMime, data: a.contenidoBase64 }
          });
        } else if (a.contenidoTexto) {
          partesUsuario.push({ text: `[${a.nombre}]\n${a.contenidoTexto}` });
        }
      }
      contents.push({ role: "user", parts: partesUsuario });

      const controller = new AbortController();
      const guardia = crearGuardiaStream(controller, timeoutStream(proveedor));
      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: headersJson,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents,
            generationConfig: { temperature: 0.7 }
          }),
          signal: controller.signal,
        });
        if (!resp.ok) {
          const err = await resp.text().catch(() => "");
          throw new Error(`Gemini HTTP ${resp.status}: ${err.slice(0, 200)}`);
        }

        const reader = resp.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          guardia.tocar();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lineas = buffer.split("\n");
          buffer = lineas.pop();
          for (const linea of lineas) {
            const limpia = linea.trim();
            if (!limpia.startsWith("data:")) continue;
            const payload = limpia.slice(5).trim();
            try {
              const json = JSON.parse(payload);
              const partes = json.candidates?.[0]?.content?.parts || [];
              for (const p of partes) {
                if (p.text) yield p.text;
              }
              if (json.usageMetadata) {
                uso = {
                  prompt_tokens: json.usageMetadata.promptTokenCount ?? null,
                  completion_tokens: json.usageMetadata.candidatesTokenCount ?? null,
                  total_tokens: json.usageMetadata.totalTokenCount ?? null,
                  modelo: proveedor.modelo,
                };
              }
            } catch { /* ignorar */ }
          }
        }
        return uso;
      } finally {
        guardia.detener();
      }
    }

    throw new Error(`Formato de streaming no soportado: ${formato}`);
  }

  async function* responderChatStream(pregunta, historial = [], proveedorPreferidoId = null, adjuntos = [], promptExtra = null, modoPensamiento = false) {
    const promptSistema = obtenerPromptChatCompleto()
      + (promptExtra ? "\n\n" + promptExtra : "")
      + (modoPensamiento ? "\n\n" + obtenerPromptODefault("instruccion_pensamiento") : "")
      + "\n\n"
      + obtenerPromptODefault("instruccion_archivos")
      + "\n\n"
      + obtenerPromptODefault("instruccion_imagen");

    let proveedores = db.prepare(`
      SELECT * FROM proveedores_ia WHERE activo = 1 ORDER BY orden ASC
    `).all();

    if (proveedorPreferidoId) {
      const idx = proveedores.findIndex((p) => p.id === Number(proveedorPreferidoId));
      if (idx > 0) {
        const [elegido] = proveedores.splice(idx, 1);
        proveedores.unshift(elegido);
      }
    }

    const avisos = [];
    const hayImagenes = adjuntos.some((a) => a.esImagen);

    console.log(
      `→ [chat stream] Proveedor elegido: ${proveedorPreferidoId || "automático"} | orden: ${proveedores.map((p) => p.nombre).join(" > ")}`
      + `${adjuntos.length ? ` | adjuntos: ${adjuntos.length}` : ""}`
    );

    for (const proveedor of proveedores) {
      if (proveedor.tipo === "cloud" && !proveedor.api_key) {
        avisos.push(`${proveedor.nombre} no tiene API key configurada — se saltea.`);
        continue;
      }

      // Detección de visión (misma lógica que responderChat).
      // Cloud: intentar y confiar en el fallback natural del catch.
      // Ollama local: preguntarle al propio Ollama por las capacidades.
      if (hayImagenes && proveedor.formato === "ollama") {
        const soporta = await ollamaSoportaVision(proveedor.url, proveedor.modelo);
        if (!soporta) {
          avisos.push(`${proveedor.nombre} (${proveedor.modelo}) no soporta imágenes — se saltea.`);
          continue;
        }
      }

      let acumulado = "";
      let primerChunkEnviado = false;
      let uso = null;

      try {
        const generador = llamarProveedorStream(proveedor, promptSistema, pregunta, historial, adjuntos);
        while (true) {
          const { value: chunk, done } = await generador.next();
          if (done) {
            uso = chunk || null;  // el generador devuelve el `uso` al terminar
            break;
          }
          if (!primerChunkEnviado) {
            yield { type: "inicio", proveedor: proveedor.nombre };
            primerChunkEnviado = true;
          }
          acumulado += chunk;
          yield { type: "chunk", text: chunk };
        }

        if (!acumulado.trim()) {
          avisos.push(`${proveedor.nombre} devolvió una respuesta vacía.`);
          if (!primerChunkEnviado) continue;
          yield { type: "fin", respuesta: "(sin texto)", proveedor: proveedor.nombre, archivos: [], avisos };
          return;
        }

        const { limpio: sinArchivos, archivos } = extraerArchivosChat(acumulado);
        const { limpio, solicitudesImagen } = extraerSolicitudesImagen(sinArchivos);
        const fallosImagen = [];

        for (const promptImagen of solicitudesImagen) {
          try {
            const { contenidoBase64, tipoMime } = await generarImagenParaChat(proveedores, promptImagen);
            const ext = tipoMime === "image/jpeg" ? "jpg" : "png";
            archivos.push({
              nombre: `imagen-${Date.now()}-${archivos.length + 1}.${ext}`,
              contenidoBase64,
              tipoMime,
            });
          } catch (error) {
            fallosImagen.push(`No pude generar la imagen: ${error.message}.`);
          }
        }

        let respuestaFinal = [limpio, ...fallosImagen].filter(Boolean).join("\n\n");
        if (!respuestaFinal) {
          respuestaFinal = archivos.length
            ? "Listo, ahí tenés."
            : "(el modelo devolvió solo archivos, sin texto adicional)";
        }

        yield {
          type: "fin",
          respuesta: respuestaFinal,
          proveedor: proveedor.nombre,
          archivos,
          avisos,
          uso
        };
        return;
      } catch (error) {
        console.log(`✗ [chat stream] ${proveedor.nombre}: ${error.message}`);
        avisos.push(`${proveedor.nombre} falló: ${error.message}`);

        if (primerChunkEnviado) {
          yield {
            type: "fin",
            respuesta: acumulado + `\n\n[interrumpido: ${error.message}]`,
            proveedor: proveedor.nombre,
            archivos: [],
            avisos,
            uso
          };
          return;
        }
      }
    }

    yield { type: "error", avisos };
  }

  // ============================================================
  // TÍTULO CORTO PARA UNA CONVERSACIÓN
  // ============================================================
  // Recibe el primer mensaje del usuario y devuelve un título de
  // 3-5 palabras para el sidebar del chat. Usa el mismo proveedor
  // preferido si se pasa, si no, la cadena en orden.
  async function generarTitulo(textoUsuario, proveedorPreferidoId = null) {
    const promptSistema = obtenerPromptODefault("titulo_conversacion");

    const pregunta = `Generá un título para esta conversación:\n\n"${textoUsuario.slice(0, 400)}"`;

    let proveedores = db.prepare(`
        SELECT * FROM proveedores_ia WHERE activo = 1 ORDER BY orden ASC
    `).all();

    if (proveedorPreferidoId) {
        const idx = proveedores.findIndex((p) => p.id === Number(proveedorPreferidoId));
        if (idx > 0) {
            const [elegido] = proveedores.splice(idx, 1);
            proveedores.unshift(elegido);
        }
    }

    for (const proveedor of proveedores) {
        if (proveedor.tipo === "cloud" && !proveedor.api_key) continue;
        try {
            const { texto: respuestaCruda } = await llamarProveedor(proveedor, pregunta, promptSistema, [], []);
            if (!respuestaCruda) continue;

            // Limpieza defensiva: sacar comillas, asteriscos, saltos
            let titulo = String(respuestaCruda).trim()
                .replace(/^["'«»`]+|["'«»`]+$/g, "")
                .replace(/[*_#]+/g, "")
                .replace(/\s+/g, " ")
                .slice(0, 60)
                .trim();

            if (titulo) return titulo;
        } catch (error) {
            console.log(`✗ [titulo] ${proveedor.nombre}: ${error.message}`);
        }
    }

    return null; // todos fallaron
  }

  return {
    extraerArchivosChat,
    responderChat,
    responderChatStream,
    generarTitulo,
  };
}

module.exports = { createChatService };
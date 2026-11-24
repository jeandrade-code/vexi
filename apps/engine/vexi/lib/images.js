const { requestJSON } = require("./http");

function createImageService({ requestTimeout = null, TIMEOUT_CLOUD, getConfig = null }) {
  // ------------------------------------------------------------
  // Config con fallback (inyección opcional para tests / standalone)
  // ------------------------------------------------------------
  function _cfg(clave, fallback) {
    if (typeof getConfig === "function") {
      try {
        const v = getConfig(clave, fallback);
        return v != null ? v : fallback;
      } catch { return fallback; }
    }
    return fallback;
  }

  function extraerSolicitudesImagen(texto) {
    const regex = /```generar-imagen\n([\s\S]*?)```/g;
    const solicitudesImagen = [];
    let m;
    while ((m = regex.exec(texto)) !== null) {
      solicitudesImagen.push(m[1].trim());
    }
    const limpio = texto.replace(regex, "").replace(/\n{3,}/g, "\n\n").trim();
    return { limpio, solicitudesImagen };
  }

  async function generarImagenParaChat(proveedores, promptImagen) {
    const fallos = [];
    for (const proveedor of proveedores) {
      if (proveedor.tipo === "cloud" && !proveedor.api_key) continue;
      try {
        const resultado = await generarImagenConProveedor(proveedor, promptImagen);
        return { ...resultado, proveedorImagen: proveedor.nombre };
      } catch (error) {
        fallos.push(`${proveedor.nombre}: ${error.message}`);
      }
    }

    const error = new Error(
      fallos.length ? fallos.join(" | ") : "no hay proveedores activos para generar imágenes"
    );
    error.fallosDetalle = fallos;
    throw error;
  }

  async function generarImagenConProveedor(proveedor, promptImagen) {
    const timeout = proveedor.timeout_ms || TIMEOUT_CLOUD;

    if (proveedor.formato === "openai") {
      if (!proveedor.api_key) throw new Error("no tiene API key configurada");

      const urlImagenes = proveedor.url.includes("/chat/completions")
        ? proveedor.url.replace("/chat/completions", "/images/generations")
        : proveedor.url.replace(/\/[^/]*$/, "/images/generations");

      const modeloImagen = proveedor.modelo_imagen || proveedor.modelo;
      const tamano = _cfg("IMAGEN_TAMANO_DEFAULT", "1024x1024");

      const data = await requestJSON(urlImagenes, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${proveedor.api_key}`,
        },
        body: JSON.stringify({ model: modeloImagen, prompt: promptImagen, n: 1, size: tamano }),
      }, timeout);

      const item = data?.data?.[0];
      if (item?.b64_json) return { contenidoBase64: item.b64_json, tipoMime: "image/png" };

      if (item?.url) {
        const descarga = await fetch(item.url);
        if (!descarga.ok) {
          throw new Error(`no se pudo descargar la imagen generada (HTTP ${descarga.status})`);
        }
        const buffer = Buffer.from(await descarga.arrayBuffer());
        return {
          contenidoBase64: buffer.toString("base64"),
          tipoMime: descarga.headers.get("content-type") || "image/png",
        };
      }

      throw new Error("la API respondió pero sin imagen (este modelo probablemente no genera imágenes)");
    }

    if (proveedor.formato === "gemini") {
      if (!proveedor.api_key) throw new Error("no tiene API key configurada");

      const urlBase = proveedor.url.replace(/\/models\/[^/:]+(?::[^/]+)?$/, "");
      const modeloImagen = proveedor.modelo_imagen
        || (proveedor.modelo && /-image\b/i.test(proveedor.modelo) ? proveedor.modelo : null)
        || _cfg("IMAGEN_MODELO_DEFAULT", "gemini-3.1-flash-image");

      const url = `${urlBase}/models/${modeloImagen}:generateContent?key=${encodeURIComponent(proveedor.api_key)}`;
      let data;
      try {
        data = await requestJSON(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: promptImagen }] }],
            generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
          }),
        }, timeout);
      } catch (error) {
        if (/HTTP 429/.test(error.message) && /free_tier/i.test(error.message)) {
          throw new Error(
            "tu API key de Gemini está en el plan gratuito, que da 0 de cupo para generar imágenes (no es un límite temporal, es que el free tier no incluye esto). Para que funcione hay que activar facturación en el proyecto de Google Cloud de esa API key en https://aistudio.google.com/apikey"
          );
        }
        throw error;
      }

      const partes = data?.candidates?.[0]?.content?.parts || [];
      const parteImagen = partes.find((p) => p.inlineData?.data);
      if (!parteImagen) {
        const motivo = data?.error?.message
          || data?.promptFeedback?.blockReason
          || "la API respondió pero sin imagen (revisá si el modelo configurado genera imágenes)";
        throw new Error(motivo);
      }

      return {
        contenidoBase64: parteImagen.inlineData.data,
        tipoMime: parteImagen.inlineData.mimeType || "image/png",
      };
    }

    throw new Error(`el formato "${proveedor.formato}" todavía no tiene generación de imágenes implementada`);
  }

  return {
    extraerSolicitudesImagen,
    generarImagenParaChat,
    generarImagenConProveedor,
  };
}

module.exports = { createImageService };
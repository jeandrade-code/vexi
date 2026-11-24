"use strict";

/**
 * Traducciones compartidas para las pantallas propias de plugins.
 *
 * El archivo se carga localmente desde /plugin-settings-i18n.js. No depende de
 * window.LOCALES ni de ningún paquete externo: cada iframe sandbox puede usar
 * su propio diccionario sin compartir storage con el panel.
 */
(function inicializarPluginSettingsI18n(global) {
  const COMUN = {
    es: {
      "common.actions": "Acciones",
      "common.reload": "Recargar",
      "common.save": "Guardar cambios",
      "common.loading": "Cargando configuración…",
      "common.saving": "Guardando configuración…",
      "common.reloading": "Recargando configuración…",
      "common.loaded": "Configuración cargada",
      "common.saved": "Configuración guardada",
      "common.show": "Mostrar",
      "common.hide": "Ocultar",
      "common.errorPrefix": "Error: {error}",
      "common.invalidFields": "Revisá los campos marcados",
      "common.urlRequired": "Indicá la URL de {product}.",
      "common.urlComplete": "Usá una URL completa, por ejemplo {example}.",
      "server.invalidBody": "Se esperaba un objeto de configuración.",
      "server.tooManyKeys": "Demasiadas claves de configuración (máximo 100).",
      "server.invalidValues": "Algunos valores de configuración no son válidos.",
      "server.saveFailed": "No se pudo guardar la configuración.",
    },
    en: {
      "common.actions": "Actions",
      "common.reload": "Reload",
      "common.save": "Save changes",
      "common.loading": "Loading settings…",
      "common.saving": "Saving settings…",
      "common.reloading": "Reloading settings…",
      "common.loaded": "Settings loaded",
      "common.saved": "Settings saved",
      "common.show": "Show",
      "common.hide": "Hide",
      "common.errorPrefix": "Error: {error}",
      "common.invalidFields": "Review the highlighted fields",
      "common.urlRequired": "Enter the {product} URL.",
      "common.urlComplete": "Use a complete URL, for example {example}.",
      "server.invalidBody": "A settings object was expected.",
      "server.tooManyKeys": "Too many settings keys (maximum 100).",
      "server.invalidValues": "Some settings values are invalid.",
      "server.saveFailed": "The settings could not be saved.",
    },
  };

  const PLUGINS = {
    "media-player": {
      es: {
        "document.title": "Reproductor multimedia — Configuración",
        "hero.eyebrow": "Entretenimiento · Búsqueda",
        "hero.title": "Reproductor multimedia",
        "hero.lede": "Definí las plataformas donde Vexi busca música, series o vídeos y cuál se usa por defecto cuando la orden no lo aclara.",
        "section.preferences.number": "01 · Preferencias",
        "section.preferences.title": "Plataforma por defecto",
        "section.preferences.description": "Se aplica cuando pedís contenido sin mencionar un servicio concreto.",
        "section.platforms.number": "02 · Plataformas",
        "section.platforms.title": "Servicios disponibles",
        "section.platforms.description": "El identificador es interno; los alias son las palabras que Vexi reconoce en lenguaje natural.",
        "info.queryTemplate": "La plantilla de cada plataforma usa <code>{query}</code> como marcador de búsqueda; Vexi lo reemplaza con el texto de la orden.",
        "legend.defaultPlatform": "Selección de plataforma por defecto",
        "label.defaultPlatform": "Plataforma por defecto",
        "option.noPlatforms": "(sin plataformas)",
        "hint.defaultPlatform": "Si no hay plataformas cargadas, se usa la primera de la lista al guardar.",
        "button.addPlatform": "Nueva plataforma",
        "caption.platforms": "Plataformas de búsqueda configuradas",
        "table.identifier": "Identificador",
        "table.urlTemplate": "Plantilla de URL",
        "table.aliases": "Alias (separados por coma)",
        "empty.platforms": "Todavía no hay plataformas. Agregá una con «Nueva plataforma».",
        "placeholder.identifier": "youtube",
        "placeholder.urlTemplate": "https://sitio.com/search?q={query}",
        "placeholder.aliases": "yt, video",
        "row.remove": "Eliminar plataforma {n}",
        "count.platforms.one": "{n} plataforma registrada",
        "count.platforms.other": "{n} plataformas registradas",
        "error.needPlatform": "Agregá al menos una plataforma con identificador y URL",
      },
      en: {
        "document.title": "Media player — Settings",
        "hero.eyebrow": "Entertainment · Search",
        "hero.title": "Media player",
        "hero.lede": "Choose where Vexi looks for music, series, or videos, and which service to use by default when a command does not specify one.",
        "section.preferences.number": "01 · Preferences",
        "section.preferences.title": "Default platform",
        "section.preferences.description": "Used when you request content without naming a specific service.",
        "section.platforms.number": "02 · Platforms",
        "section.platforms.title": "Available services",
        "section.platforms.description": "The identifier is internal; aliases are the words Vexi recognizes in natural language.",
        "info.queryTemplate": "Each platform template uses <code>{query}</code> as its search placeholder; Vexi replaces it with the command text.",
        "legend.defaultPlatform": "Default platform selection",
        "label.defaultPlatform": "Default platform",
        "option.noPlatforms": "(no platforms)",
        "hint.defaultPlatform": "If no platforms are loaded, the first one in the list is used when saving.",
        "button.addPlatform": "New platform",
        "caption.platforms": "Configured search platforms",
        "table.identifier": "Identifier",
        "table.urlTemplate": "URL template",
        "table.aliases": "Aliases (comma-separated)",
        "empty.platforms": "There are no platforms yet. Add one with “New platform”.",
        "placeholder.identifier": "youtube",
        "placeholder.urlTemplate": "https://site.com/search?q={query}",
        "placeholder.aliases": "yt, video",
        "row.remove": "Remove platform {n}",
        "count.platforms.one": "{n} platform registered",
        "count.platforms.other": "{n} platforms registered",
        "error.needPlatform": "Add at least one platform with an identifier and URL",
      },
    },

    "home-assistant": {
      es: {
        "document.title": "Home Assistant — Configuración",
        "hero.eyebrow": "Integración · Hogar inteligente",
        "hero.lede": "Conectá Vexi con tu instancia y declará las entidades que querés controlar por voz. Los cambios se guardan al confirmar.",
        "section.connection.number": "01 · Conexión",
        "section.connection.title": "Datos de acceso",
        "section.connection.description": "Vexi usa un token de larga duración para consultar y accionar tus entidades.",
        "info.getToken": "<strong>Cómo obtener el token:</strong> en Home Assistant, abrí tu perfil (abajo a la izquierda) → pestaña <strong>Long-Lived Access Tokens</strong> → <strong>Create Token</strong>. Copialo y pegalo acá; se muestra una sola vez.",
        "legend.connection": "URL y token de Home Assistant",
        "label.url": "URL de Home Assistant",
        "hint.url": "Dirección local o cloud, con esquema <code>http://</code> o <code>https://</code>. Sin barra al final.",
        "label.token": "Long-Lived Access Token",
        "placeholder.token": "eyJ0eXAiOiJKV1Qi...",
        "hint.token": "Se envía como <code>Authorization: Bearer</code>. Si aparece <code>••••</code>, se conserva el valor guardado.",
        "section.devices.number": "02 · Dispositivos",
        "section.devices.title": "Entidades expuestas",
        "section.devices.description": "Cada entidad necesita un <code>entity_id</code>. El nombre y los alias son opcionales y ayudan a que Vexi la reconozca.",
        "info.entityId": "Copiá el <code>entity_id</code> desde <strong>Herramientas de desarrollador → Estados</strong>. Ejemplo: <code>light.cocina</code>.",
        "button.addDevice": "Nuevo dispositivo",
        "caption.devices": "Dispositivos configurados de Home Assistant",
        "table.entityId": "entity_id",
        "table.name": "Nombre",
        "table.aliases": "Alias (separados por coma)",
        "empty.devices": "Todavía no hay dispositivos. Agregá uno con «Nuevo dispositivo».",
        "placeholder.entityId": "light.cocina",
        "placeholder.name": "Luz de la cocina",
        "placeholder.aliases": "cocina, luz cocina",
        "row.remove": "Eliminar dispositivo {n}",
        "count.devices.one": "{n} dispositivo configurado",
        "count.devices.other": "{n} dispositivos configurados",
        "error.needDevice": "Agregá al menos un dispositivo con entity_id",
      },
      en: {
        "document.title": "Home Assistant — Settings",
        "hero.eyebrow": "Integration · Smart home",
        "hero.lede": "Connect Vexi to your instance and declare the entities you want to control by voice. Changes are saved when you confirm.",
        "section.connection.number": "01 · Connection",
        "section.connection.title": "Access details",
        "section.connection.description": "Vexi uses a long-lived token to query and control your entities.",
        "info.getToken": "<strong>How to get the token:</strong> in Home Assistant, open your profile (bottom left) → <strong>Long-Lived Access Tokens</strong> tab → <strong>Create Token</strong>. Copy it and paste it here; it is shown only once.",
        "legend.connection": "Home Assistant URL and token",
        "label.url": "Home Assistant URL",
        "hint.url": "Local or cloud address, using <code>http://</code> or <code>https://</code>. No trailing slash.",
        "label.token": "Long-Lived Access Token",
        "placeholder.token": "eyJ0eXAiOiJKV1Qi...",
        "hint.token": "Sent as <code>Authorization: Bearer</code>. If <code>••••</code> is shown, the saved value is preserved.",
        "section.devices.number": "02 · Devices",
        "section.devices.title": "Exposed entities",
        "section.devices.description": "Every entity needs an <code>entity_id</code>. The name and aliases are optional and help Vexi recognize it.",
        "info.entityId": "Copy the <code>entity_id</code> from <strong>Developer Tools → States</strong>. Example: <code>light.kitchen</code>.",
        "button.addDevice": "New device",
        "caption.devices": "Configured Home Assistant devices",
        "table.entityId": "entity_id",
        "table.name": "Name",
        "table.aliases": "Aliases (comma-separated)",
        "empty.devices": "There are no devices yet. Add one with “New device”.",
        "placeholder.entityId": "light.kitchen",
        "placeholder.name": "Kitchen light",
        "placeholder.aliases": "kitchen, kitchen light",
        "row.remove": "Remove device {n}",
        "count.devices.one": "{n} device configured",
        "count.devices.other": "{n} devices configured",
        "error.needDevice": "Add at least one device with an entity_id",
      },
    },

    "node-red": {
      es: {
        "document.title": "Node-RED — Configuración",
        "hero.eyebrow": "Automatización · Flujos",
        "hero.lede": "Registrá los endpoints HTTP que Vexi puede invocar y la credencial opcional. Los cambios se guardan al confirmar.",
        "section.connection.number": "01 · Conexión",
        "section.connection.title": "Datos de acceso",
        "section.connection.description": "Vexi llama a los endpoints declarados con la URL base indicada y envía el token como <code>Bearer</code>.",
        "info.defaultPort": "El puerto por defecto de Node-RED es <code>1880</code>. La URL se guarda sin barra al final.",
        "legend.connection": "URL y token de Node-RED",
        "label.url": "URL de Node-RED",
        "hint.url": "Dirección local o cloud, con esquema <code>http://</code> o <code>https://</code>.",
        "label.token": "Token (opcional)",
        "placeholder.token": "solo si usás adminAuth",
        "hint.token": "Se envía como <code>Authorization: Bearer</code>. Dejalo vacío si no usás <code>adminAuth</code>.",
        "section.flows.number": "02 · Automatizaciones",
        "section.flows.title": "Flujos disponibles",
        "section.flows.description": "Cada flujo necesita un identificador y un <code>path</code> HTTP. El método y la descripción son opcionales.",
        "info.flowPath": "Copiá el <code>path</code> desde el nodo <strong>http in</strong> de Node-RED, por ejemplo <code>/jarvis/noche</code>.",
        "button.addFlow": "Nuevo flujo",
        "caption.flows": "Flujos de Node-RED configurados",
        "table.identifier": "Identificador",
        "table.path": "Path HTTP",
        "table.method": "Método",
        "table.description": "Descripción",
        "empty.flows": "Todavía no hay flujos. Agregá uno con «Nuevo flujo».",
        "placeholder.identifier": "rutina-noche",
        "placeholder.path": "/jarvis/noche",
        "placeholder.description": "Apaga las luces",
        "row.remove": "Eliminar flujo {n}",
        "count.flows.one": "{n} flujo configurado",
        "count.flows.other": "{n} flujos configurados",
      },
      en: {
        "document.title": "Node-RED — Settings",
        "hero.eyebrow": "Automation · Flows",
        "hero.lede": "Register the HTTP endpoints Vexi can call and the optional credential. Changes are saved when you confirm.",
        "section.connection.number": "01 · Connection",
        "section.connection.title": "Access details",
        "section.connection.description": "Vexi calls the declared endpoints with the given base URL and sends the token as <code>Bearer</code>.",
        "info.defaultPort": "Node-RED’s default port is <code>1880</code>. The URL is saved without a trailing slash.",
        "legend.connection": "Node-RED URL and token",
        "label.url": "Node-RED URL",
        "hint.url": "Local or cloud address, using <code>http://</code> or <code>https://</code>.",
        "label.token": "Token (optional)",
        "placeholder.token": "only if you use adminAuth",
        "hint.token": "Sent as <code>Authorization: Bearer</code>. Leave it empty if you do not use <code>adminAuth</code>.",
        "section.flows.number": "02 · Automations",
        "section.flows.title": "Available flows",
        "section.flows.description": "Every flow needs an identifier and an HTTP <code>path</code>. The method and description are optional.",
        "info.flowPath": "Copy the <code>path</code> from Node-RED’s <strong>http in</strong> node, for example <code>/jarvis/night</code>.",
        "button.addFlow": "New flow",
        "caption.flows": "Configured Node-RED flows",
        "table.identifier": "Identifier",
        "table.path": "HTTP path",
        "table.method": "Method",
        "table.description": "Description",
        "empty.flows": "There are no flows yet. Add one with “New flow”.",
        "placeholder.identifier": "night-routine",
        "placeholder.path": "/jarvis/night",
        "placeholder.description": "Turns off the lights",
        "row.remove": "Remove flow {n}",
        "count.flows.one": "{n} flow configured",
        "count.flows.other": "{n} flows configured",
      },
    },

    n8n: {
      es: {
        "document.title": "n8n — Configuración",
        "hero.eyebrow": "Automatización · Workflows",
        "hero.lede": "Registrá los webhooks que Vexi puede invocar y la credencial HTTP necesaria. Los cambios se guardan al confirmar.",
        "section.connection.number": "01 · Conexión",
        "section.connection.title": "Datos de acceso",
        "section.connection.description": "Vexi llama a los webhooks declarados con la URL base indicada y envía la credencial en cada petición.",
        "info.defaultPort": "El puerto por defecto de n8n es <code>5678</code>. La URL se guarda sin barra al final.",
        "legend.connection": "URL y credencial de n8n",
        "label.url": "URL de n8n",
        "hint.url": "Sólo se permite <code>http://localhost:5678</code> o <code>https://<subdominio>.app.n8n.cloud</code>.",
        "label.token": "API Key (opcional)",
        "placeholder.token": "tu api key de n8n",
        "hint.token": "Se envía como <code>X-N8N-API-KEY</code> y <code>Authorization: Bearer</code> únicamente al destino validado. Dejalo vacío si no usás autenticación.",
        "n8n.invalidDestination": "La URL debe apuntar a http://localhost:5678 o a https://<subdominio>.app.n8n.cloud.",
        "n8n.invalidPath": "El path debe ser relativo o una URL del mismo destino n8n configurado.",
        "n8n.destinationMismatch": "La URL del workflow debe usar el mismo destino n8n configurado.",
        "n8n.invalidMethod": "El método del workflow debe ser GET o POST.",
        "n8n.secretSaved": "Guardado",
        "n8n.secretPending": "Se guardará al confirmar",
        "n8n.secretEmpty": "Sin configurar",
        "section.workflows.number": "02 · Automatizaciones",
        "section.workflows.title": "Workflows disponibles",
        "section.workflows.description": "Cada workflow necesita un identificador y un <code>path</code> HTTP. El método y la descripción son opcionales.",
        "info.workflowPath": "Copiá el <code>path</code> desde el nodo <strong>Webhook</strong> de n8n, por ejemplo <code>/webhook/ventas</code>.",
        "button.addWorkflow": "Nuevo workflow",
        "caption.workflows": "Workflows de n8n configurados",
        "table.identifier": "Identificador",
        "table.path": "Path HTTP",
        "table.method": "Método",
        "table.description": "Descripción",
        "empty.workflows": "Todavía no hay workflows. Agregá uno con «Nuevo workflow».",
        "placeholder.identifier": "ventas",
        "placeholder.path": "/webhook/ventas",
        "placeholder.description": "Genera reporte de ventas",
        "row.remove": "Eliminar workflow {n}",
        "count.workflows.one": "{n} workflow configurado",
        "count.workflows.other": "{n} workflows configurados",
      },
      en: {
        "document.title": "n8n — Settings",
        "hero.eyebrow": "Automation · Workflows",
        "hero.lede": "Register the webhooks Vexi can call and the required HTTP credential. Changes are saved when you confirm.",
        "section.connection.number": "01 · Connection",
        "section.connection.title": "Access details",
        "section.connection.description": "Vexi calls the declared webhooks with the given base URL and sends the credential with every request.",
        "info.defaultPort": "n8n’s default port is <code>5678</code>. The URL is saved without a trailing slash.",
        "legend.connection": "n8n URL and credential",
        "label.url": "n8n URL",
        "hint.url": "Only <code>http://localhost:5678</code> or <code>https://<subdomain>.app.n8n.cloud</code> is allowed.",
        "label.token": "API Key (optional)",
        "placeholder.token": "your n8n API key",
        "hint.token": "Sent as <code>X-N8N-API-KEY</code> and <code>Authorization: Bearer</code> only to the validated destination. Leave it empty if you do not use authentication.",
        "n8n.invalidDestination": "The URL must use http://localhost:5678 or https://<subdomain>.app.n8n.cloud.",
        "n8n.invalidPath": "The path must be relative or a URL for the same configured n8n destination.",
        "n8n.destinationMismatch": "The workflow URL must use the same n8n destination configured here.",
        "n8n.invalidMethod": "The workflow method must be GET or POST.",
        "n8n.secretSaved": "Saved",
        "n8n.secretPending": "Will be saved when confirmed",
        "n8n.secretEmpty": "Not configured",
        "section.workflows.number": "02 · Automations",
        "section.workflows.title": "Available workflows",
        "section.workflows.description": "Every workflow needs an identifier and an HTTP <code>path</code>. The method and description are optional.",
        "info.workflowPath": "Copy the <code>path</code> from n8n’s <strong>Webhook</strong> node, for example <code>/webhook/sales</code>.",
        "button.addWorkflow": "New workflow",
        "caption.workflows": "Configured n8n workflows",
        "table.identifier": "Identifier",
        "table.path": "HTTP path",
        "table.method": "Method",
        "table.description": "Description",
        "empty.workflows": "There are no workflows yet. Add one with “New workflow”.",
        "placeholder.identifier": "sales",
        "placeholder.path": "/webhook/sales",
        "placeholder.description": "Generate a sales report",
        "row.remove": "Remove workflow {n}",
        "count.workflows.one": "{n} workflow configured",
        "count.workflows.other": "{n} workflows configured",
      },
    },
  };

  const IDIOMAS = new Set(["es", "en"]);

  function normalizarIdioma(idioma) {
    const codigo = String(idioma || "").toLowerCase().split("-")[0];
    return IDIOMAS.has(codigo) ? codigo : "es";
  }

  function diccionario(pluginId, idioma) {
    const lang = normalizarIdioma(idioma);
    const comun = COMUN[lang] || COMUN.es;
    const propio = PLUGINS[pluginId]?.[lang] || {};
    return { ...comun, ...propio };
  }

  function normalizarParams(params) {
    return params && typeof params === "object" && !Array.isArray(params) ? params : {};
  }

  function interpolar(texto, params) {
    let resultado = String(texto ?? "");
    for (const [clave, valor] of Object.entries(normalizarParams(params))) {
      const patron = new RegExp(`\\{${clave.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\}`, "g");
      resultado = resultado.replace(patron, String(valor ?? ""));
    }
    return resultado;
  }

  function traducir(pluginId, idioma, clave, params = {}) {
    const lang = normalizarIdioma(idioma);
    const texto = diccionario(pluginId, lang)[clave];
    return typeof texto === "string" ? interpolar(texto, params) : clave;
  }

  function traducirPlural(pluginId, idioma, clave, cantidad, params = {}) {
    const sufijo = Number(cantidad) === 1 ? "one" : "other";
    return traducir(pluginId, idioma, `${clave}.${sufijo}`, { n: cantidad, ...params });
  }

  function leerParams(elemento) {
    const serializado = elemento.getAttribute("data-plugin-i18n-params");
    if (!serializado) return {};
    try {
      const valor = JSON.parse(serializado);
      return valor && typeof valor === "object" && !Array.isArray(valor) ? valor : {};
    } catch {
      return {};
    }
  }

  /**
   * Puente seguro para iframes sandbox de configuración.
   *
   * El iframe sólo anuncia `vexi:ready` por ventana, siempre hacia el origen
   * exacto del panel. El padre responde transfiriendo un MessagePort. A
   * partir de ese handshake, configuración, tema, idioma y credenciales
   * viajan exclusivamente por el canal privado: nunca hay un fallback que
   * copie esos datos con postMessage de ventana.
   */
  function crearPuenteConfiguracion(opciones = {}) {
    const parametros = new URLSearchParams(global.location?.search || "");
    const MAX_MENSAJES_ESPERADOS = 50;

    function normalizarOrigen(candidato) {
      try {
        const url = new URL(String(candidato || ""));
        if (!["http:", "https:"].includes(url.protocol)) return "";
        if (url.username || url.password) return "";
        return url.origin;
      } catch {
        return "";
      }
    }

    const nonce = String(opciones.nonce || "");
    const nonceEsperado = String(parametros.get("nonce") || "");
    const parentOrigin = normalizarOrigen(opciones.parentOrigin);
    const parentOriginEsperado = normalizarOrigen(parametros.get("parentOrigin") || "");
    const parentWindow = opciones.parentWindow || global.parent || null;
    const getIdioma = typeof opciones.getIdioma === "function"
      ? opciones.getIdioma
      : () => opciones.idioma || "es";
    const onMensaje = typeof opciones.onMensaje === "function"
      ? opciones.onMensaje
      : () => {};
    const onConectar = typeof opciones.onConectar === "function"
      ? opciones.onConectar
      : () => {};

    function sinCanal() {
      return Object.freeze({
        enviar() { return false; },
        cerrar() {},
        get conectado() { return false; },
      });
    }

    // El nonce y el origen esperado deben estar fijados tanto en la URL
    // como en las opciones del script. Si no coinciden, el puente falla
    // cerrado y no acepta ningún mensaje.
    if (!nonce
      || nonce !== nonceEsperado
      || !parentOrigin
      || parentOrigin !== parentOriginEsperado
      || !parentWindow
      || parentWindow === global) {
      return sinCanal();
    }

    let port = null;
    let cerrado = false;
    let conectado = false;
    const esperados = [];

    function mensajeValido(data) {
      return !!data
        && typeof data === "object"
        && !Array.isArray(data)
        && typeof data.type === "string"
        && data.type.startsWith("vexi:")
        && data.nonce === nonce;
    }

    function procesar(data) {
      try {
        onMensaje(data);
      } catch (error) {
        if (typeof opciones.onError === "function") opciones.onError(error);
      }
    }

    function enviarPorPuerto(payload) {
      if (!port) return false;
      try {
        port.postMessage(payload);
        return true;
      } catch {
        return false;
      }
    }

    function vaciarEsperados() {
      while (esperados.length) {
        const payload = esperados.shift();
        if (!enviarPorPuerto(payload)) return;
      }
    }

    function manejarVentana(event) {
      if (cerrado || !parentWindow) return;
      // El padre tiene un origen concreto y comprobable. source evita que
      // otra ventana con el mismo origen suplante al padre del iframe.
      if (event.source !== parentWindow || event.origin !== parentOrigin) return;

      const data = event.data;
      if (!mensajeValido(data) || data.type !== "vexi:connect" || port) return;

      const puertos = event.ports;
      if (!puertos || puertos.length !== 1) return;
      const puerto = puertos[0];
      if (!puerto || typeof puerto.postMessage !== "function") return;

      port = puerto;
      port.onmessage = (messageEvent) => {
        if (cerrado) return;
        const payload = messageEvent.data;
        if (!mensajeValido(payload)) return;
        procesar(payload);
      };
      port.onmessageerror = () => {};
      if (typeof port.start === "function") port.start();
      conectado = true;

      try {
        onConectar();
      } catch (error) {
        if (typeof opciones.onError === "function") opciones.onError(error);
      }
      vaciarEsperados();
    }

    global.addEventListener("message", manejarVentana);

    function enviar(mensaje) {
      if (cerrado || !parentWindow || !nonce || !parentOrigin) return false;
      const payload = {
        ...mensaje,
        lang: mensaje.lang ?? getIdioma(),
        nonce,
      };
      if (!mensajeValido(payload)) return false;

      if (port) return enviarPorPuerto(payload);

      // `ready` es el único mensaje permitted por ventana y no contiene
      // configuración ni secretos. El resto espera al MessagePort.
      if (payload.type === "vexi:ready") {
        try {
          parentWindow.postMessage(payload, parentOrigin);
          return true;
        } catch {
          return false;
        }
      }

      if (esperados.length >= MAX_MENSAJES_ESPERADOS) esperados.shift();
      esperados.push(payload);
      return true;
    }

    function cerrar() {
      if (cerrado) return;
      cerrado = true;
      esperados.length = 0;
      global.removeEventListener("message", manejarVentana);
      if (port) {
        port.onmessage = null;
        port.onmessageerror = null;
        if (typeof port.close === "function") port.close();
        port = null;
      }
      conectado = false;
    }

    return Object.freeze({
      enviar,
      cerrar,
      get conectado() { return conectado; },
    });
  }

  function aplicar(root, pluginId, idioma) {
    const lang = normalizarIdioma(idioma);
    const doc = root?.ownerDocument || root;
    if (!doc?.documentElement) return lang;
    doc.documentElement.setAttribute("lang", lang);

    root.querySelectorAll("[data-plugin-i18n]").forEach((elemento) => {
      const clave = elemento.getAttribute("data-plugin-i18n");
      if (!clave) return;
      const texto = traducir(pluginId, lang, clave, leerParams(elemento));
      if (elemento.getAttribute("data-plugin-i18n-html") === "1") elemento.innerHTML = texto;
      else elemento.textContent = texto;
    });

    root.querySelectorAll("[data-plugin-i18n-placeholder]").forEach((elemento) => {
      const clave = elemento.getAttribute("data-plugin-i18n-placeholder");
      if (!clave) return;
      elemento.setAttribute("placeholder", traducir(pluginId, lang, clave, leerParams(elemento)));
    });

    root.querySelectorAll("[data-plugin-i18n-aria]").forEach((elemento) => {
      const clave = elemento.getAttribute("data-plugin-i18n-aria");
      if (!clave) return;
      elemento.setAttribute("aria-label", traducir(pluginId, lang, clave, leerParams(elemento)));
    });

    root.querySelectorAll("[data-plugin-i18n-label]").forEach((elemento) => {
      const clave = elemento.getAttribute("data-plugin-i18n-label");
      if (!clave) return;
      elemento.setAttribute("data-label", traducir(pluginId, lang, clave, leerParams(elemento)));
    });

    const titulo = doc.querySelector("title[data-plugin-i18n]");
    if (titulo) {
      const clave = titulo.getAttribute("data-plugin-i18n");
      titulo.textContent = traducir(pluginId, lang, clave, leerParams(titulo));
    }
    doc.title = traducir(pluginId, lang, "document.title");

    return lang;
  }

  global.PluginSettingsI18n = Object.freeze({
    normalizarIdioma,
    traducir,
    traducirPlural,
    aplicar,
    crearPuenteConfiguracion,
    obtenerDiccionario: diccionario,
    idiomas: Object.freeze(["es", "en"]),
  });
})(typeof window !== "undefined" ? window : globalThis);

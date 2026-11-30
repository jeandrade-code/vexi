/* ==========================================================================
   Vexi — Motor de atajos de teclado
   --------------------------------------------------------------------------
   Módulo reusable, sin dependencias y compatible con scripts clásicos.
   La integración en Configuración debe:

     1. Incluir este archivo después de app/nucleo/i18n.js.
     2. Incluir css/pages/atajos.css (o importarlo desde la hoja principal).
     3. Llamar window.AtajosTeclado.iniciar().
     4. Montar la lista con window.AtajosTeclado.renderizar(contenedor).

   API principal:
     window.AtajosTeclado = {
       iniciar, obtenerConfiguracion, establecer, limpiar, restaurar,
       renderizar, registrarAccion, capturar, detectarDuplicados,
       normalizarAtajo, formatearAtajo, detener
     };

   Formato de un atajo:
     {
       type: "single",                         // una tecla o una combinación
       steps: [{ key: "b", ctrl: true, meta: false, alt: false, shift: false }]
     }

     {
       type: "sequence",                       // serie de 2 a 4 pasos
       steps: [
         { key: "k", ctrl: true, meta: false, alt: false, shift: false },
         { key: "c", ctrl: false, meta: false, alt: false, shift: false }
       ]
     }

   Un callback puede ser:
     - una función;
     - el nombre de una función global ("irASeccion");
     - una ruta global ("panel.irASeccion");
     - { path, args };
     - { resolver: fn | "nombreGlobal" };
     - { event: "nombre-del-evento" }.

   Las funciones globales y los resolvers se consultan al ejecutar, nunca al
   registrar. Esto permite que atajos.js se cargue antes que los módulos que
   implementan las acciones.

   I18N:
   Las claves públicas se mantienen en CLAVES_I18N_SUGERIDAS y existen con el
   mismo nombre en lang/es.js y lang/en.js. El motor Traduce al mostrarlas y
   las usa como contrato para detectar una integración incompleta.
   ========================================================================== */

(function (scope) {
  "use strict";

  const VERSION = "1.1.0";
  const STORAGE_VERSION = 1;
  const DEFAULT_STORAGE_KEY = "vexi-atajos-teclado";
  const MAX_SEQUENCE_STEPS = 4;
  const SEQUENCE_TIMEOUT_MS = 1600;

  const MODIFIERS = ["ctrl", "meta", "alt", "shift"];
  const MODIFIER_LABELS = {
    ctrl: "Ctrl",
    meta: "Meta",
    alt: "Alt",
    shift: "Shift",
  };

  const MODIFIER_KEYS = new Set([
    "control", "ctrl", "meta", "command", "cmd", "os", "super",
    "alt", "option", "shift",
  ]);

  /* Chat conserva prioridad contextual para sus atajos locales. El motor
     global no los secuestra cuando la conversación está activa. */
  const RESERVED_CHAT_KEYS = Object.freeze(["f", "enter", "l", "c", "escape"]);

  const CODE_TO_KEY = Object.freeze({
    Space: "space",
    Enter: "enter",
    NumpadEnter: "enter",
    Escape: "escape",
    Esc: "escape",
    Backspace: "backspace",
    Tab: "tab",
    Delete: "delete",
    Del: "delete",
    Insert: "insert",
    Ins: "insert",
    Home: "home",
    End: "end",
    PageUp: "pageup",
    PageDown: "pagedown",
    ArrowUp: "arrowup",
    ArrowDown: "arrowdown",
    ArrowLeft: "arrowleft",
    ArrowRight: "arrowright",
    Semicolon: ";",
    Equal: "=",
    Comma: ",",
    Minus: "-",
    Period: ".",
    Slash: "/",
    Backquote: "`",
    BracketLeft: "[",
    Backslash: "\\",
    BracketRight: "]",
    Quote: "'",
    IntlBackslash: "\\",
    IntlRo: "\\",
    IntlYen: "\\",
  });

  const KEY_LABELS = Object.freeze({
    space: "Space",
    enter: "Enter",
    escape: "Escape",
    backspace: "Backspace",
    tab: "Tab",
    delete: "Delete",
    insert: "Insert",
    home: "Home",
    end: "End",
    pageup: "PageUp",
    pagedown: "PageDown",
    arrowup: "↑",
    arrowdown: "↓",
    arrowleft: "←",
    arrowright: "→",
  });

  /* Contrato de textos públicos. La misma lista existe en ES y EN. */
  const CLAVES_I18N_SUGERIDAS = Object.freeze([
    "atajos.titulo",
    "atajos.descripcion",
    "atajos.hub_desc",
    "atajos.vacio",
    "atajos.editar",
    "atajos.eliminar",
    "atajos.restablecer",
    "atajos.restablecer_todos",
    "atajos.confirm.restablecer_todos",
    "atajos.limpiar",
    "atajos.atajo",
    "atajos.sin_atajo",
    "atajos.luego",
    "atajos.estado.predeterminado",
    "atajos.estado.personalizado",
    "atajos.tabla.accion",
    "atajos.tabla.descripcion",
    "atajos.tabla.atajo",
    "atajos.tabla.acciones",
    "atajos.captura.titulo",
    "atajos.captura.descripcion",
    "atajos.captura.instrucciones",
    "atajos.captura.esperando",
    "atajos.captura.registrado",
    "atajos.captura.maximo",
    "atajos.captura.actual",
    "atajos.captura.confirmar",
    "atajos.captura.cancelar",
    "atajos.captura.limpiar",
    "atajos.error.duplicado",
    "atajos.error.ejecucion",
    "atajos.error.callback",
    "atajos.error.invalido",
    "atajos.error.accion",
    "atajos.error.captura",
    "atajos.error.guardado",
    "atajos.error.voz_core",
    "atajos.accion.toggleSidebar.label",
    "atajos.accion.toggleSidebar.description",
    "atajos.accion.openChat.label",
    "atajos.accion.openChat.description",
    "atajos.accion.toggleTheme.label",
    "atajos.accion.toggleTheme.description",
    "atajos.accion.openSearch.label",
    "atajos.accion.openSearch.description",
    "atajos.accion.openCalendar.label",
    "atajos.accion.openCalendar.description",
    "atajos.accion.openActions.label",
    "atajos.accion.openActions.description",
    "atajos.accion.toggleCore.label",
    "atajos.accion.toggleCore.description",
    "atajos.accion.toggleVoice.label",
    "atajos.accion.toggleVoice.description",
    "atajos.accion.refreshCurrentView.label",
    "atajos.accion.refreshCurrentView.description",
  ]);

  const ACCIONES_SUGERIDAS = Object.freeze([
    Object.freeze({
      id: "toggleSidebar",
      labelKey: "atajos.accion.toggleSidebar.label",
      descriptionKey: "atajos.accion.toggleSidebar.description",
      defaultShortcut: "Ctrl+B",
      order: 10,
    }),
    Object.freeze({
      id: "openChat",
      labelKey: "atajos.accion.openChat.label",
      descriptionKey: "atajos.accion.openChat.description",
      defaultShortcut: null,
      order: 20,
    }),
    Object.freeze({
      id: "toggleTheme",
      labelKey: "atajos.accion.toggleTheme.label",
      descriptionKey: "atajos.accion.toggleTheme.description",
      defaultShortcut: null,
      order: 30,
    }),
    Object.freeze({
      id: "openSearch",
      labelKey: "atajos.accion.openSearch.label",
      descriptionKey: "atajos.accion.openSearch.description",
      defaultShortcut: null,
      order: 40,
    }),
    Object.freeze({
      id: "openCalendar",
      labelKey: "atajos.accion.openCalendar.label",
      descriptionKey: "atajos.accion.openCalendar.description",
      defaultShortcut: null,
      order: 50,
    }),
    Object.freeze({
      id: "openActions",
      labelKey: "atajos.accion.openActions.label",
      descriptionKey: "atajos.accion.openActions.description",
      defaultShortcut: null,
      order: 60,
    }),
    Object.freeze({
      id: "toggleCore",
      labelKey: "atajos.accion.toggleCore.label",
      descriptionKey: "atajos.accion.toggleCore.description",
      defaultShortcut: null,
      order: 70,
    }),
    Object.freeze({
      id: "toggleVoice",
      labelKey: "atajos.accion.toggleVoice.label",
      descriptionKey: "atajos.accion.toggleVoice.description",
      defaultShortcut: null,
      order: 80,
    }),
    Object.freeze({
      id: "refreshCurrentView",
      labelKey: "atajos.accion.refreshCurrentView.label",
      descriptionKey: "atajos.accion.refreshCurrentView.description",
      defaultShortcut: null,
      order: 90,
    }),
  ]);

  class AtajoError extends Error {
    constructor(code, message, details = {}) {
      super(message);
      this.name = "AtajoError";
      this.code = code;
      this.details = details;
    }
  }

  function tienePropiedad(objeto, propiedad) {
    return Object.prototype.hasOwnProperty.call(objeto, propiedad);
  }

  function esObjeto(valor) {
    return !!valor && typeof valor === "object" && !Array.isArray(valor);
  }

  function callbackAdmisible(callback) {
    if (typeof callback === "function") return true;
    if (typeof callback === "string") return !!callback.trim();
    if (!esObjeto(callback)) return false;
    if (typeof callback.resolver === "function") return true;
    if (typeof callback.resolver === "string") return !!callback.resolver.trim();
    if (typeof callback.path === "string") return !!callback.path.trim();
    if (typeof callback.event === "string") return !!callback.event.trim();
    return false;
  }

  function clonarAtajo(atajo) {
    if (!atajo) return null;
    return {
      type: atajo.type,
      steps: atajo.steps.map((paso) => ({
        key: paso.key,
        ctrl: paso.ctrl,
        meta: paso.meta,
        alt: paso.alt,
        shift: paso.shift,
      })),
    };
  }

  function canonicalizarNombreTecla(nombre) {
    let clave = String(nombre ?? "").trim().toLowerCase();
    if (!clave) return "";
    if (clave === " ") return "space";
    if (clave === "esc") return "escape";
    if (clave === "del") return "delete";
    if (clave === "ins") return "insert";
    if (clave === "pgup") return "pageup";
    if (clave === "pgdown") return "pagedown";
    if (clave === "return") return "enter";
    if (clave === "plus") return "+";
    return clave;
  }

  function normalizarKeyDesdeEvento(evento) {
    const codigo = String(evento?.code || "");
    if (codigo && Object.prototype.hasOwnProperty.call(CODE_TO_KEY, codigo)) {
      return CODE_TO_KEY[codigo];
    }
    if (/^Key[A-Z]$/.test(codigo)) return codigo.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(codigo)) return codigo.slice(5);
    if (/^F([1-9]|1\d|2[0-4])$/.test(codigo)) return codigo.toLowerCase();
    if (/^Numpad[0-9]$/.test(codigo)) return codigo.toLowerCase();

    const tecla = String(evento?.key || "").trim();
    if (!tecla || tecla === "Unidentified") return "";
    return canonicalizarNombreTecla(tecla);
  }

  function esTeclaModificadora(evento) {
    const codigo = String(evento?.code || "").toLowerCase();
    if (["controlleft", "controlright", "metaleft", "metaright", "altleft", "altright", "shiftleft", "shiftright"].includes(codigo)) {
      return true;
    }
    const tecla = String(evento?.key || "").trim().toLowerCase();
    return MODIFIER_KEYS.has(tecla);
  }

  function normalizarPasoEntrada(paso) {
    let key = "";
    const modificadores = {};

    if (typeof paso === "string") {
      const partes = paso.trim().split(/\s*\+\s*/);
      if (partes.length && partes[partes.length - 1] === "" && paso.trim().endsWith("+")) {
        partes.pop();
        partes.push("+");
      }

      let tecla = "";
      for (const parte of partes) {
        const token = parte.trim().toLowerCase();
        if (!token) continue;
        if (token === "ctrl" || token === "control") modificadores.ctrl = true;
        else if (token === "meta" || token === "cmd" || token === "command" || token === "os" || token === "super") modificadores.meta = true;
        else if (token === "alt" || token === "option") modificadores.alt = true;
        else if (token === "shift") modificadores.shift = true;
        else if (!tecla) tecla = parte.trim();
        else throw new AtajoError("INVALID", "Un paso contiene más de una tecla principal.");
      }
      key = canonicalizarNombreTecla(tecla);
    } else if (esObjeto(paso)) {
      key = paso.key !== undefined
        ? canonicalizarNombreTecla(paso.key)
        : normalizarKeyDesdeEvento(paso);
      for (const modificador of MODIFIERS) {
        if (paso[modificador] !== undefined && typeof paso[modificador] !== "boolean") {
          throw new AtajoError("INVALID", `El modificador ${modificador} debe ser booleano.`);
        }
        modificadores[modificador] = paso[modificador] === true;
      }
    } else {
      throw new AtajoError("INVALID", "Un paso de atajo no es válido.");
    }

    if (!key || key.length > 32 || /\s/.test(key)) {
      throw new AtajoError("INVALID", "La tecla del atajo no es válida.");
    }
    if (MODIFIER_KEYS.has(key)) {
      throw new AtajoError("INVALID", "Un atajo debe incluir una tecla además de sus modificadores.");
    }

    return {
      key,
      ctrl: modificadores.ctrl === true,
      meta: modificadores.meta === true,
      alt: modificadores.alt === true,
      shift: modificadores.shift === true,
    };
  }

  function validarAtajoPersistido(atajo) {
    if (!esObjeto(atajo)) return null;
    if (atajo.type !== "single" && atajo.type !== "sequence") return null;
    if (!Array.isArray(atajo.steps)) return null;
    if (atajo.type === "single" && atajo.steps.length !== 1) return null;
    if (atajo.type === "sequence" && (atajo.steps.length < 2 || atajo.steps.length > MAX_SEQUENCE_STEPS)) return null;

    const steps = [];
    for (const paso of atajo.steps) {
      if (!esObjeto(paso) || typeof paso.key !== "string") return null;
      for (const modificador of MODIFIERS) {
        if (typeof paso[modificador] !== "boolean") return null;
      }
      const key = canonicalizarNombreTecla(paso.key);
      if (!key || key.length > 32 || /\s/.test(key) || MODIFIER_KEYS.has(key)) return null;
      steps.push({
        key,
        ctrl: paso.ctrl,
        meta: paso.meta,
        alt: paso.alt,
        shift: paso.shift,
      });
    }

    return { type: atajo.type, steps };
  }

  function normalizarAtajoInterno(valor) {
    if (valor === null || valor === undefined) return null;

    if (typeof valor === "string") {
      const bruto = valor.trim();
      if (!bruto) throw new AtajoError("INVALID", "El atajo está vacío.");
      const partes = bruto.split(/\s+(?:then|→)\s+/i);
      const pasos = partes.map((parte) => normalizarPasoEntrada(parte));
      if (pasos.length === 1) return { type: "single", steps: pasos };
      if (pasos.length > MAX_SEQUENCE_STEPS) {
        throw new AtajoError("INVALID", `Una serie admite hasta ${MAX_SEQUENCE_STEPS} teclas.`);
      }
      return { type: "sequence", steps: pasos };
    }

    if (Array.isArray(valor)) {
      if (!valor.length || valor.length > MAX_SEQUENCE_STEPS) {
        throw new AtajoError("INVALID", `Una serie admite entre 1 y ${MAX_SEQUENCE_STEPS} teclas.`);
      }
      const pasos = valor.map((paso) => normalizarPasoEntrada(paso));
      return { type: pasos.length === 1 ? "single" : "sequence", steps: pasos };
    }

    if (!esObjeto(valor)) throw new AtajoError("INVALID", "El atajo no es válido.");

    if (Array.isArray(valor.steps)) {
      if (!valor.steps.length || valor.steps.length > MAX_SEQUENCE_STEPS) {
        throw new AtajoError("INVALID", `Una serie admite entre 1 y ${MAX_SEQUENCE_STEPS} teclas.`);
      }
      const pasos = valor.steps.map((paso) => normalizarPasoEntrada(paso));
      let tipo;
      if (valor.type === undefined) {
        tipo = pasos.length === 1 ? "single" : "sequence";
      } else if (valor.type === "single" || valor.type === "sequence") {
        tipo = valor.type;
      } else {
        throw new AtajoError("INVALID", "El tipo de atajo debe ser \"single\" o \"sequence\".");
      }
      if (tipo === "single" && pasos.length !== 1) {
        throw new AtajoError("INVALID", "Un atajo simple debe contener exactamente una tecla.");
      }
      if (tipo === "sequence" && pasos.length < 2) {
        throw new AtajoError("INVALID", "Una serie debe contener al menos dos teclas.");
      }
      return { type: tipo, steps: pasos };
    }

    if (valor.key !== undefined || valor.code !== undefined) {
      return { type: "single", steps: [normalizarPasoEntrada(valor)] };
    }

    throw new AtajoError("INVALID", "El atajo no contiene pasos.");
  }

  function pasosIguales(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    return a.every((paso, indice) => {
      const otro = b[indice];
      return paso.key === otro.key
        && paso.ctrl === otro.ctrl
        && paso.meta === otro.meta
        && paso.alt === otro.alt
        && paso.shift === otro.shift;
    });
  }

  function esPrefijo(pasos, otros) {
    if (!pasos || !otros || pasos.length > otros.length) return false;
    return pasos.every((paso, indice) => {
      const otro = otros[indice];
      return paso.key === otro.key
        && paso.ctrl === otro.ctrl
        && paso.meta === otro.meta
        && paso.alt === otro.alt
        && paso.shift === otro.shift;
    });
  }

  function pasoTieneModificadores(paso) {
    return !!paso && (paso.ctrl === true || paso.meta === true || paso.alt === true || paso.shift === true);
  }

  function crearAtajos(opciones = {}) {
    const win = opciones.window || opciones.scope || (typeof globalThis !== "undefined" ? globalThis : {});
    const doc = Object.prototype.hasOwnProperty.call(opciones, "document")
      ? opciones.document
      : win.document;
    const storageKey = opciones.storageKey || DEFAULT_STORAGE_KEY;
    const storage = Object.prototype.hasOwnProperty.call(opciones, "storage")
      ? opciones.storage
      : (() => {
          try { return win.localStorage || null; } catch { return null; }
        })();

    const acciones = new Map();
    const overrides = new Map();
    const contenedores = new Set();
    let iniciado = false;
    let captura = null;
    let secuenciaActiva = null;
    let temporizadorSecuencia = null;
    let contadorDialogos = 0;
    let contadorRenderizados = 0;

    function traducir(clave, params = {}) {
      const traductor = typeof opciones.translate === "function"
        ? opciones.translate
        : (typeof win.t === "function" ? win.t.bind(win) : null);
      if (!traductor) return clave;
      try {
        const valor = traductor(clave, params);
        return valor === undefined || valor === null || valor === "" ? clave : String(valor);
      } catch {
        return clave;
      }
    }

    function mostrarToast(mensaje, esError = false) {
      const toastGlobal = typeof win.toast === "function" ? win.toast : null;
      if (toastGlobal) {
        try {
          toastGlobal(mensaje, esError);
          return true;
        } catch {
          // Si el panel todavía no montó su toast, se usa el fallback local.
        }
      }

      if (!doc?.body || typeof doc.createElement !== "function") return false;
      try {
        const region = doc.createElement("div");
        region.className = "atajos-teclado-toast";
        region.setAttribute("role", esError ? "alert" : "status");
        region.setAttribute("aria-live", esError ? "assertive" : "polite");
        region.textContent = mensaje;
        doc.body.appendChild(region);
        const quitar = () => region.remove();
        const timer = typeof win.setTimeout === "function"
          ? win.setTimeout.bind(win)
          : setTimeout;
        timer(quitar, 3600);
        return true;
      } catch {
        return false;
      }
    }

    function leerStorage() {
      if (!storage || typeof storage.getItem !== "function") return null;
      try { return storage.getItem(storageKey); } catch { return null; }
    }

    function guardarStorage(candidatos = overrides) {
      if (!storage || typeof storage.setItem !== "function") return false;
      const payload = {
        version: STORAGE_VERSION,
        assignments: {},
      };
      for (const [id, atajo] of candidatos.entries()) {
        payload.assignments[id] = atajo === null ? null : clonarAtajo(atajo);
      }
      try {
        storage.setItem(storageKey, JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }

    function persistirOAvisar(candidatos = overrides) {
      const guardado = guardarStorage(candidatos);
      if (!guardado) {
        mostrarToast(traducir("atajos.error.guardado", {
          error: "localStorage",
        }), true);
      }
      return guardado;
    }

    function reemplazarOverrides(candidatos) {
      overrides.clear();
      for (const [id, atajo] of candidatos.entries()) {
        overrides.set(id, atajo === null ? null : clonarAtajo(atajo));
      }
    }

    /*
     * Un payload manipulado puede contener dos asignaciones incompatibles.
     * Los valores por defecto tienen prioridad sobre un override colisional;
     * entre dos overrides gana el primero por orden de acción. La asignación
     * descartada no entra en memoria, por lo que nunca queda ambigua en
     * ejecución. Los overrides de acciones aún no registradas se conservan
     * hasta que exista una acción que permita validarlos.
     */
    function reconciliarColisionesPersistidas() {
      let cambio = true;
      let rondas = 0;

      while (cambio && rondas++ < acciones.size + 1) {
        cambio = false;
        const candidatas = accionesOrdenadas().map((accion) => {
          const tieneOverride = overrides.has(accion.id);
          const atajo = tieneOverride
            ? overrides.get(accion.id)
            : (accion.defaultShortcut ? clonarAtajo(accion.defaultShortcut) : null);
          return {
            accion,
            atajo,
            origen: tieneOverride ? "override" : "default",
          };
        });

        for (let indice = 0; indice < candidatas.length && !cambio; indice++) {
          for (let otroIndice = indice + 1; otroIndice < candidatas.length; otroIndice++) {
            const primera = candidatas[indice];
            const segunda = candidatas[otroIndice];
            if (!primera.atajo || !segunda.atajo) continue;

            const colision = pasosIguales(primera.atajo.steps, segunda.atajo.steps)
              || esPrefijo(primera.atajo.steps, segunda.atajo.steps)
              || esPrefijo(segunda.atajo.steps, primera.atajo.steps);
            if (!colision) continue;

            let idA_descartar = null;
            if (primera.origen === "override" && segunda.origen === "default") {
              idA_descartar = primera.accion.id;
            } else if (primera.origen === "default" && segunda.origen === "override") {
              idA_descartar = segunda.accion.id;
            } else if (primera.origen === "override" && segunda.origen === "override") {
              idA_descartar = segunda.accion.id;
            }

            if (idA_descartar && overrides.has(idA_descartar)) {
              overrides.delete(idA_descartar);
              cambio = true;
              break;
            }
          }
        }
      }
    }

    function cargarPersistencia() {
      const bruto = leerStorage();
      if (bruto === null) {
        overrides.clear();
        return false;
      }

      let datos;
      try { datos = JSON.parse(bruto); } catch {
        overrides.clear();
        return false;
      }

      if (!esObjeto(datos)
        || datos.version !== STORAGE_VERSION
        || !esObjeto(datos.assignments)) {
        overrides.clear();
        return false;
      }

      overrides.clear();
      for (const [id, valor] of Object.entries(datos.assignments)) {
        if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(id)) continue;
        if (valor === null) {
          overrides.set(id, null);
          continue;
        }
        const atajo = validarAtajoPersistido(valor);
        if (atajo) overrides.set(id, atajo);
      }
      reconciliarColisionesPersistidas();
      return true;
    }

    function resolverRuta(ruta) {
      if (!ruta || typeof ruta !== "string") return null;
      const partes = ruta.split(".").filter(Boolean);
      let actual = win;
      for (const parte of partes) {
        if (actual === null || actual === undefined) return null;
        actual = actual[parte];
      }
      return typeof actual === "function" ? actual : null;
    }

    function contextoEjecucion(accion, atajo, evento) {
      return {
        actionId: accion.id,
        action: accion,
        shortcut: atajo ? clonarAtajo(atajo) : null,
        event: evento,
        window: win,
      };
    }

    function resolverCallback(callback, contexto) {
      if (typeof callback === "function") return callback(contexto);

      if (typeof callback === "string") {
        const fn = resolverRuta(callback);
        if (!fn) {
          throw new AtajoError("CALLBACK_NOT_FOUND", `No existe la función global ${callback}.`);
        }
        return fn.apply(win, [contexto]);
      }

      if (esObjeto(callback)) {
        if (typeof callback.resolver === "function") return callback.resolver(contexto);
        if (typeof callback.resolver === "string") {
          const fn = resolverRuta(callback.resolver);
          if (!fn) {
            throw new AtajoError("CALLBACK_NOT_FOUND", `No existe la función global ${callback.resolver}.`);
          }
          return fn.call(win, contexto);
        }
        if (typeof callback.path === "string") {
          const fn = resolverRuta(callback.path);
          if (!fn) {
            throw new AtajoError("CALLBACK_NOT_FOUND", `No existe la función global ${callback.path}.`);
          }
          const args = Array.isArray(callback.args) ? callback.args.slice() : [];
          return fn.apply(win, args);
        }
        if (typeof callback.event === "string") {
          const evento = crearEvento(callback.event, contexto);
          if (typeof win.dispatchEvent === "function") win.dispatchEvent(evento);
          return true;
        }
      }

      throw new AtajoError("CALLBACK_NOT_FOUND", "La acción no tiene un callback válido.");
    }

    function crearEvento(nombre, detail) {
      const Constructor = win.CustomEvent || (typeof CustomEvent !== "undefined" ? CustomEvent : null);
      if (typeof Constructor === "function") {
        try { return new Constructor(nombre, { detail }); } catch { /* fallback */ }
      }
      return { type: nombre, detail };
    }

    function idAccionValido(id) {
      return typeof id === "string" && /^[A-Za-z][A-Za-z0-9_.-]*$/.test(id);
    }

    function atajoEfectivo(id) {
      if (overrides.has(id)) {
        const override = overrides.get(id);
        return override === null ? null : clonarAtajo(override);
      }
      const accion = acciones.get(id);
      return accion?.defaultShortcut ? clonarAtajo(accion.defaultShortcut) : null;
    }

    function accionesOrdenadas() {
      return [...acciones.values()].sort((a, b) => {
        const orden = (a.order ?? 1000) - (b.order ?? 1000);
        return orden || a.id.localeCompare(b.id);
      });
    }

    function configuracionPublica() {
      const assignments = {};
      const actions = [];
      for (const accion of accionesOrdenadas()) {
        const atajo = atajoEfectivo(accion.id);
        assignments[accion.id] = atajo ? clonarAtajo(atajo) : null;
        actions.push({
          id: accion.id,
          labelKey: accion.labelKey,
          descriptionKey: accion.descriptionKey,
          shortcut: atajo ? clonarAtajo(atajo) : null,
          defaultShortcut: accion.defaultShortcut ? clonarAtajo(accion.defaultShortcut) : null,
          overridden: overrides.has(accion.id),
          allowInEditable: accion.allowInEditable === true,
        });
      }
      return {
        version: STORAGE_VERSION,
        storageKey,
        assignments,
        actions,
      };
    }

    function detectarDuplicadosInterno(atajo, exceptoId = null) {
      const candidato = normalizarAtajoInterno(atajo);
      if (!candidato) return [];
      const duplicados = [];

      for (const accion of accionesOrdenadas()) {
        if (accion.id === exceptoId) continue;
        const actual = atajoEfectivo(accion.id);
        if (!actual) continue;

        if (pasosIguales(actual.steps, candidato.steps)) {
          duplicados.push({ actionId: accion.id, labelKey: accion.labelKey, relationship: "exact" });
        } else if (esPrefijo(actual.steps, candidato.steps) || esPrefijo(candidato.steps, actual.steps)) {
          duplicados.push({ actionId: accion.id, labelKey: accion.labelKey, relationship: "prefix" });
        }
      }
      return duplicados;
    }

    function registrarAccion(definicion) {
      if (!esObjeto(definicion) || !idAccionValido(definicion.id)) {
        throw new AtajoError("INVALID_ACTION", "El id de la acción no es válido.");
      }

      const existente = acciones.get(definicion.id);
      const labelKey = definicion.labelKey || existente?.labelKey || `atajos.accion.${definicion.id}.label`;
      const descriptionKey = definicion.descriptionKey || existente?.descriptionKey || `atajos.accion.${definicion.id}.description`;
      if (typeof labelKey !== "string" || !labelKey.trim()
        || typeof descriptionKey !== "string" || !descriptionKey.trim()) {
        throw new AtajoError("INVALID_ACTION", "La acción necesita claves i18n de etiqueta y descripción.");
      }

      let callback = definicion.callback !== undefined ? definicion.callback : existente?.callback;
      if (!callbackAdmisible(callback)) {
        throw new AtajoError("INVALID_ACTION", "La acción necesita un callback válido.");
      }

      let defaultShortcut = existente?.defaultShortcut || null;
      if (tienePropiedad(definicion, "defaultShortcut")) {
        defaultShortcut = normalizarAtajoInterno(definicion.defaultShortcut);
      }
      if (defaultShortcut) {
        const duplicados = detectarDuplicadosInterno(defaultShortcut, definicion.id);
        if (duplicados.length) {
          throw new AtajoError("DUPLICATE", "El atajo por defecto entra en colisión.", { duplicates: duplicados });
        }
      }

      const allowInEditable = tienePropiedad(definicion, "allowInEditable")
        ? definicion.allowInEditable === true
        : (existente?.allowInEditable === true);

      acciones.set(definicion.id, {
        id: definicion.id,
        labelKey: labelKey.trim(),
        descriptionKey: descriptionKey.trim(),
        callback,
        defaultShortcut: defaultShortcut ? clonarAtajo(defaultShortcut) : null,
        allowInEditable,
        order: Number.isFinite(Number(definicion.order)) ? Number(definicion.order) : (existente?.order ?? 1000),
      });
      reconciliarColisionesPersistidas();
      refrescarRenderizados();

      return {
        id: definicion.id,
        labelKey: labelKey.trim(),
        descriptionKey: descriptionKey.trim(),
        defaultShortcut: defaultShortcut ? clonarAtajo(defaultShortcut) : null,
      };
    }

    function refrescarRenderizados() {
      for (const registro of [...contenedores]) {
        if (registro.element?.isConnected === false) {
          contenedores.delete(registro);
          continue;
        }
        try { pintarContenedor(registro); } catch { /* un contenedor retirado no debe romper el motor */ }
      }
    }

    function notificarCambio(actionId, atajo) {
      const configuracion = configuracionPublica();
      const evento = crearEvento("vexi:atajos:cambio", {
        actionId,
        shortcut: atajo ? clonarAtajo(atajo) : null,
        config: configuracion,
      });
      if (typeof win.dispatchEvent === "function") {
        try { win.dispatchEvent(evento); } catch { /* la integración puede observar el evento */ }
      }
      for (const registro of contenedores) {
        if (typeof registro.options.onChange === "function") {
          try { registro.options.onChange(actionId, atajo ? clonarAtajo(atajo) : null, configuracion); } catch { /* noop */ }
        }
      }
    }

    function establecer(actionId, atajo, opciones = {}) {
      if (!acciones.has(actionId)) {
        throw new AtajoError("UNKNOWN_ACTION", `No existe la acción ${actionId}.`);
      }
      if (atajo === null) return limpiar(actionId, opciones);

      const normalizado = normalizarAtajoInterno(atajo);
      if (!normalizado) throw new AtajoError("INVALID", "El atajo no es válido.");

      const duplicados = detectarDuplicadosInterno(normalizado, actionId);
      if (duplicados.length) {
        throw new AtajoError("DUPLICATE", "El atajo ya está asignado a otra acción.", { duplicates: duplicados });
      }

      const candidatos = new Map(overrides);
      candidatos.set(actionId, clonarAtajo(normalizado));
      if (opciones.persistir !== false && !persistirOAvisar(candidatos)) {
        throw new AtajoError("PERSIST_FAILED", "No se pudo guardar el atajo.");
      }
      reemplazarOverrides(candidatos);
      if (opciones.renderizar !== false) refrescarRenderizados();
      if (opciones.notificar !== false) notificarCambio(actionId, normalizado);
      return clonarAtajo(normalizado);
    }

    function limpiar(actionId = null, opciones = {}) {
      const candidatos = new Map(overrides);
      if (actionId !== null) {
        if (!acciones.has(actionId)) {
          throw new AtajoError("UNKNOWN_ACTION", `No existe la acción ${actionId}.`);
        }
        candidatos.set(actionId, null);
      } else {
        for (const accion of accionesOrdenadas()) candidatos.set(accion.id, null);
      }

      if (opciones.persistir !== false && !persistirOAvisar(candidatos)) {
        throw new AtajoError("PERSIST_FAILED", "No se pudo guardar el atajo.");
      }
      reemplazarOverrides(candidatos);
      if (opciones.renderizar !== false) refrescarRenderizados();
      if (opciones.notificar !== false) notificarCambio(actionId, null);
      return configuracionPublica();
    }

    function restaurar(actionId = null, opciones = {}) {
      if (actionId !== null && !acciones.has(actionId)) {
        throw new AtajoError("UNKNOWN_ACTION", `No existe la acción ${actionId}.`);
      }

      const candidatos = new Map(overrides);
      if (actionId !== null) {
        const accion = acciones.get(actionId);
        if (accion.defaultShortcut) {
          const duplicados = detectarDuplicadosInterno(accion.defaultShortcut, actionId);
          if (duplicados.length) {
            throw new AtajoError("DUPLICATE", "El atajo por defecto entra en colisión.", {
              duplicates: duplicados,
            });
          }
        }
        candidatos.delete(actionId);
      } else {
        candidatos.clear();
      }

      if (opciones.persistir !== false && !persistirOAvisar(candidatos)) {
        throw new AtajoError("PERSIST_FAILED", "No se pudo guardar el atajo.");
      }
      reemplazarOverrides(candidatos);
      if (opciones.renderizar !== false) refrescarRenderizados();
      if (opciones.notificar !== false) {
        notificarCambio(actionId, actionId ? atajoEfectivo(actionId) : null);
      }
      return configuracionPublica();
    }

    function obtenerConfiguracion(actionId = null) {
      if (actionId === null) return configuracionPublica();
      if (!acciones.has(actionId)) {
        throw new AtajoError("UNKNOWN_ACTION", `No existe la acción ${actionId}.`);
      }
      return atajoEfectivo(actionId);
    }

    function etiquetaTecla(key) {
      if (KEY_LABELS[key]) return KEY_LABELS[key];
      if (/^[a-z]$/.test(key)) return key.toUpperCase();
      if (/^f([1-9]|1\d|2[0-4])$/.test(key)) return key.toUpperCase();
      if (/^numpad[0-9]$/.test(key)) return key.toUpperCase();
      return key;
    }

    function formatearPaso(paso) {
      const partes = [];
      for (const modificador of MODIFIERS) {
        if (paso[modificador]) partes.push(MODIFIER_LABELS[modificador]);
      }
      partes.push(etiquetaTecla(paso.key));
      return partes.join(" + ");
    }

    function formatearAtajo(atajo) {
      if (!atajo) return traducir("atajos.sin_atajo");
      return atajo.steps.map((paso) => formatearPaso(paso)).join(" → ");
    }

    function crearElemento(tagName, className, texto = null) {
      const elemento = doc.createElement(tagName);
      if (className) elemento.className = className;
      if (texto !== null) elemento.textContent = texto;
      return elemento;
    }

    function crearSeparadorSecuencia() {
      const separador = crearElemento("span", "atajos-teclado-separator");
      const flecha = crearElemento("span", null, "→");
      flecha.setAttribute("aria-hidden", "true");
      separador.appendChild(flecha);
      separador.appendChild(crearElemento("span", "visually-hidden", traducir("atajos.luego")));
      return separador;
    }

    function crearAtajoDOM(atajo, estado = "") {
      const contenedor = crearElemento("span", "atajos-teclado-atajo");
      if (!atajo) {
        contenedor.classList.add("is-empty");
        contenedor.textContent = traducir("atajos.sin_atajo");
        return contenedor;
      }

      atajo.steps.forEach((paso, indice) => {
        if (indice > 0) contenedor.appendChild(crearSeparadorSecuencia());
        const grupo = crearElemento("span", "atajos-teclado-paso");
        for (const modificador of MODIFIERS) {
          if (!paso[modificador]) continue;
          grupo.appendChild(crearElemento("kbd", "atajos-teclado-kbd", MODIFIER_LABELS[modificador]));
          grupo.appendChild(crearElemento("span", "atajos-teclado-mas", "+"));
        }
        grupo.appendChild(crearElemento("kbd", "atajos-teclado-kbd", etiquetaTecla(paso.key)));
        contenedor.appendChild(grupo);
      });

      if (estado) {
        const etiquetaEstado = crearElemento("span", "atajos-teclado-estado", estado);
        contenedor.appendChild(etiquetaEstado);
      }
      return contenedor;
    }

    function estadoAtajo(actionId, atajo) {
      if (!atajo) return "";
      return traducir(overrides.has(actionId)
        ? "atajos.estado.personalizado"
        : "atajos.estado.predeterminado");
    }

    function conservarFoco(registro) {
      const activo = doc?.activeElement;
      const actionId = activo?.getAttribute?.("data-atajos-action");
      const tipo = activo?.getAttribute?.("data-atajos-action-kind");
      return actionId ? { actionId, tipo } : null;
    }

    function restaurarFoco(registro, focoPrevio) {
      if (!focoPrevio) return;
      const controles = registro.element.querySelectorAll("[data-atajos-action]");
      let alternativa = null;

      for (const control of controles) {
        if (control.getAttribute("data-atajos-action") !== focoPrevio.actionId) continue;
        if (control.disabled) continue;
        if (!focoPrevio.tipo || control.getAttribute("data-atajos-action-kind") === focoPrevio.tipo) {
          try { control.focus({ preventScroll: true }); } catch { control.focus(); }
          return;
        }
        if (!alternativa) alternativa = control;
      }

      // Si el control que originó el cambio quedó deshabilitado —por
      // ejemplo, Limpiar tras dejar la acción sin atajo— el foco sigue en la
      // misma acción, sobre Editar.
      if (alternativa) {
        try { alternativa.focus({ preventScroll: true }); } catch { alternativa.focus(); }
      }
    }

    function crearBotonAccion(tipo, actionId, etiquetaAccion, habilitado = true) {
      const estilos = {
        editar: "outline",
        eliminar: "ghost",
        restablecer: "ghost",
      };
      const claves = {
        editar: "atajos.editar",
        eliminar: "atajos.eliminar",
        restablecer: "atajos.restablecer",
      };
      const boton = crearElemento("button", `btn btn-${estilos[tipo] || "ghost"} btn-xs atajos-teclado-btn`);
      boton.type = "button";
      boton.textContent = traducir(claves[tipo] || "atajos.editar");
      boton.setAttribute("data-atajos-action", actionId);
      boton.setAttribute("data-atajos-action-kind", tipo);
      boton.setAttribute("aria-label", `${boton.textContent}: ${etiquetaAccion}`);
      boton.disabled = !habilitado;
      return boton;
    }

    function pintarContenedor(registro) {
      const { element, options } = registro;
      const focoPrevio = conservarFoco(registro);
      element.replaceChildren();

      const ids = Array.isArray(options.acciones)
        ? opciones.acciones
        : accionesOrdenadas().map((accion) => accion.id);
      const validos = [...new Set(ids)].filter((id) => acciones.has(id));

      if (options.variant === "table") {
        pintarTabla(registro, validos);
      } else {
        pintarLista(registro, validos);
      }
      restaurarFoco(registro, focoPrevio);
    }

    function pintarLista(registro, ids) {
      const { element, options } = registro;
      const renderId = `atajos-teclado-${++contadorRenderizados}`;
      const seccion = crearElemento("section", "atajos-teclado atajos-teclado-lista");
      seccion.setAttribute("aria-labelledby", `${renderId}-titulo`);

      const titulo = crearElemento("h2", "atajos-teclado-titulo", traducir("atajos.titulo"));
      titulo.id = `${renderId}-titulo`;
      const descripcion = crearElemento("p", "atajos-teclado-descripcion", traducir("atajos.descripcion"));
      seccion.appendChild(titulo);
      seccion.appendChild(descripcion);

      if (!ids.length) {
        const vacio = crearElemento("p", "atajos-teclado-vacio", traducir("atajos.vacio"));
        vacio.setAttribute("role", "status");
        seccion.appendChild(vacio);
        element.appendChild(seccion);
        return;
      }

      const lista = crearElemento("ul", "atajos-teclado-items");
      // Safari puede retirar la semántica de lista cuando display:flex la
      // aplica; role=list la conserva sin duplicar el rol en otros motores.
      lista.setAttribute("role", "list");
      for (const id of ids) {
        const accion = acciones.get(id);
        const etiqueta = traducir(accion.labelKey);
        const atajo = atajoEfectivo(id);
        const item = crearElemento("li", "atajos-teclado-item");

        const copia = crearElemento("div", "atajos-teclado-item-copy");
        const nivel = Math.min(6, Math.max(2, Number(options.headingLevel) || 3));
        const encabezado = crearElemento(`h${nivel}`, "atajos-teclado-accion", etiqueta);
        copia.appendChild(encabezado);
        copia.appendChild(crearElemento("p", "atajos-teclado-accion-descripcion", traducir(accion.descriptionKey)));

        const atajoVisual = crearAtajoDOM(atajo, estadoAtajo(id, atajo));
        const accionesVisual = crearElemento("div", "atajos-teclado-acciones");
        const botonEditar = crearBotonAccion("editar", id, etiqueta, true);
        const botonEliminar = crearBotonAccion("eliminar", id, etiqueta, !!atajo);
        const botonRestablecer = crearBotonAccion("restablecer", id, etiqueta, overrides.has(id));

        botonEditar.addEventListener("click", () => {
          capturar(id).catch(() => { /* capturar ya informa el error */ });
        });
        botonEliminar.addEventListener("click", () => {
          try { limpiar(id); } catch (error) { informarFallo(error, etiqueta); }
        });
        botonRestablecer.addEventListener("click", () => {
          try { restaurar(id); } catch (error) { informarFallo(error, etiqueta); }
        });

        accionesVisual.appendChild(botonEditar);
        accionesVisual.appendChild(botonEliminar);
        accionesVisual.appendChild(botonRestablecer);
        item.appendChild(copia);
        item.appendChild(atajoVisual);
        item.appendChild(accionesVisual);
        lista.appendChild(item);
      }
      seccion.appendChild(lista);
      element.appendChild(seccion);
    }

    function pintarTabla(registro, ids) {
      const { element } = registro;
      const renderId = `atajos-teclado-${++contadorRenderizados}`;
      const wrap = crearElemento("div", "atajos-teclado-table-wrap");
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-labelledby", `${renderId}-caption`);
      wrap.tabIndex = 0;

      const tabla = crearElemento("table", "atajos-teclado-tabla");
      const caption = crearElemento("caption", "atajos-teclado-caption", traducir("atajos.titulo"));
      caption.id = `${renderId}-caption`;
      tabla.appendChild(caption);

      const thead = doc.createElement("thead");
      const trHead = doc.createElement("tr");
      for (const clave of ["atajos.tabla.accion", "atajos.tabla.descripcion", "atajos.tabla.atajo", "atajos.tabla.acciones"]) {
        const th = crearElemento("th", null, traducir(clave));
        th.setAttribute("scope", "col");
        trHead.appendChild(th);
      }
      thead.appendChild(trHead);
      tabla.appendChild(thead);

      const tbody = doc.createElement("tbody");
      if (!ids.length) {
        const tr = doc.createElement("tr");
        const td = crearElemento("td", "atajos-teclado-vacio", traducir("atajos.vacio"));
        td.colSpan = 4;
        td.setAttribute("role", "status");
        tr.appendChild(td);
        tbody.appendChild(tr);
      }

      for (const id of ids) {
        const accion = acciones.get(id);
        const etiqueta = traducir(accion.labelKey);
        const atajo = atajoEfectivo(id);
        const tr = doc.createElement("tr");

        const th = crearElemento("th", "atajos-teclado-accion", etiqueta);
        th.setAttribute("scope", "row");
        tr.appendChild(th);
        const celdaDescripcion = crearElemento("td", "atajos-teclado-accion-descripcion", traducir(accion.descriptionKey));
        celdaDescripcion.setAttribute("data-label", traducir("atajos.tabla.descripcion"));
        tr.appendChild(celdaDescripcion);

        const celdaAtajo = doc.createElement("td");
        celdaAtajo.setAttribute("data-label", traducir("atajos.tabla.atajo"));
        celdaAtajo.appendChild(crearAtajoDOM(atajo, estadoAtajo(id, atajo)));
        tr.appendChild(celdaAtajo);

        const celdaAcciones = crearElemento("td", "atajos-teclado-acciones");
        celdaAcciones.setAttribute("data-label", traducir("atajos.tabla.acciones"));
        const botonEditar = crearBotonAccion("editar", id, etiqueta, true);
        const botonEliminar = crearBotonAccion("eliminar", id, etiqueta, !!atajo);
        const botonRestablecer = crearBotonAccion("restablecer", id, etiqueta, overrides.has(id));
        botonEditar.addEventListener("click", () => {
          capturar(id).catch(() => { /* capturar ya informa el error */ });
        });
        botonEliminar.addEventListener("click", () => {
          try { limpiar(id); } catch (error) { informarFallo(error, etiqueta); }
        });
        botonRestablecer.addEventListener("click", () => {
          try { restaurar(id); } catch (error) { informarFallo(error, etiqueta); }
        });
        celdaAcciones.appendChild(botonEditar);
        celdaAcciones.appendChild(botonEliminar);
        celdaAcciones.appendChild(botonRestablecer);
        tr.appendChild(celdaAcciones);
        tbody.appendChild(tr);
      }

      tabla.appendChild(tbody);
      wrap.appendChild(tabla);
      element.appendChild(wrap);
    }

    function renderizar(contenedor, opciones = {}) {
      if (!doc || typeof doc.querySelector !== "function") {
        throw new AtajoError("NO_DOM", "No hay un documento disponible para renderizar los atajos.");
      }
      const element = typeof contenedor === "string" ? doc.querySelector(contenedor) : contenedor;
      if (!element) throw new AtajoError("NO_CONTAINER", "No se encontró el contenedor de atajos.");

      const registro = {
        element,
        options: {
          variant: opciones.variant === "table" ? "table" : "list",
          acciones: Array.isArray(opciones.acciones) ? opciones.acciones.slice() : null,
          headingLevel: opciones.headingLevel,
          onChange: typeof opciones.onChange === "function" ? opciones.onChange : null,
        },
      };
      for (const existente of contenedores) {
        if (existente.element === element) {
          contenedores.delete(existente);
          break;
        }
      }
      contenedores.add(registro);
      pintarContenedor(registro);
      return element;
    }

    function desmontar(contenedor) {
      const element = typeof contenedor === "string" ? doc?.querySelector?.(contenedor) : contenedor;
      if (!element) return false;
      let retirado = false;
      for (const registro of [...contenedores]) {
        if (registro.element === element) {
          contenedores.delete(registro);
          retirado = true;
        }
      }
      try { element.replaceChildren(); } catch { /* noop */ }
      return retirado;
    }

    function focoEnCampoEditable() {
      const activo = doc?.activeElement;
      if (!activo) return false;
      const tag = String(activo.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
      if (activo.isContentEditable === true) return true;
      const editable = String(activo.getAttribute?.("contenteditable") || "").toLowerCase();
      return editable === "true" || editable === "plaintext-only";
    }

    function eventoAPaso(evento) {
      if (!evento || evento.isComposing === true || evento.keyCode === 229) return null;
      if (esTeclaModificadora(evento)) return null;
      const key = normalizarKeyDesdeEvento(evento);
      if (!key || MODIFIER_KEYS.has(key)) return null;
      return {
        key,
        ctrl: evento.ctrlKey === true,
        meta: evento.metaKey === true,
        alt: evento.altKey === true,
        shift: evento.shiftKey === true,
      };
    }

    function secuenciasQueEmpiecenCon(pasos) {
      const candidatas = [];
      for (const accion of accionesOrdenadas()) {
        const atajo = atajoEfectivo(accion.id);
        if (!atajo || atajo.type !== "sequence") continue;
        if (esPrefijo(pasos, atajo.steps)) candidatas.push({ accion, atajo });
      }
      return candidatas;
    }

    function reiniciarSecuencia() {
      secuenciaActiva = null;
      if (temporizadorSecuencia !== null) {
        const cancelar = typeof win.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;
        cancelar(temporizadorSecuencia);
        temporizadorSecuencia = null;
      }
    }

    function programarReinicioSecuencia() {
      if (temporizadorSecuencia !== null) {
        const cancelar = typeof win.clearTimeout === "function" ? win.clearTimeout.bind(win) : clearTimeout;
        cancelar(temporizadorSecuencia);
      }
      const programar = typeof win.setTimeout === "function" ? win.setTimeout.bind(win) : setTimeout;
      temporizadorSecuencia = programar(() => {
        secuenciaActiva = null;
        temporizadorSecuencia = null;
      }, SEQUENCE_TIMEOUT_MS);
    }

    function impedirEvento(evento) {
      try { evento.preventDefault?.(); } catch { /* noop */ }
      try { evento.stopPropagation?.(); } catch { /* noop */ }
    }

    function informarFallo(error, etiquetaAccion = "") {
      if (error?.code === "PERSIST_FAILED") return;
      const mensajeError = error?.message || String(error || "Error desconocido");
      const mensaje = traducir("atajos.error.ejecucion", {
        accion: etiquetaAccion || error?.details?.actionId || "",
        error: mensajeError,
      });
      mostrarToast(mensaje, true);
    }

    function ejecutarAccion(actionId, atajo, evento) {
      const accion = acciones.get(actionId);
      if (!accion) return;
      try {
        const resultado = resolverCallback(accion.callback, contextoEjecucion(accion, atajo, evento));
        if (resultado && typeof resultado.then === "function") {
          Promise.resolve(resultado).catch((error) => informarFallo(error, traducir(accion.labelKey)));
        }
      } catch (error) {
        informarFallo(error, traducir(accion.labelKey));
      }
    }

    function atajoReservadoEnChat(paso) {
      if (win.seccionActual !== "chat" || !paso) return false;
      const modificadorPrincipal = paso.ctrl || paso.meta;
      if (!RESERVED_CHAT_KEYS.includes(paso.key)) return false;
      if (paso.key === "escape") return !modificadorPrincipal;
      if (paso.key === "c") return modificadorPrincipal && paso.shift;
      return modificadorPrincipal;
    }

    function accionPermiteCampoEditable(accion) {
      return accion?.allowInEditable === true;
    }

    function hayDialogoAbierto() {
      try { return !!doc?.querySelector?.("dialog[open]"); } catch { return false; }
    }

    function manejarTeclaGlobal(evento) {
      if (captura) return;
      if (hayDialogoAbierto()) return;
      if (evento.defaultPrevented || evento.repeat) return;
      const paso = eventoAPaso(evento);
      if (!paso) return;
      if (atajoReservadoEnChat(paso)) return;

      const editable = focoEnCampoEditable();

      if (secuenciaActiva) {
        const candidatos = [...secuenciaActiva.steps, paso];
        const coincidencias = secuenciasQueEmpiecenCon(candidatos);
        if (coincidencias.length) {
          const completa = coincidenciaExacta(coincidencias, candidatos);
          if (editable && !coincidencias.some((coincidencia) => accionPermiteCampoEditable(coincidencia.accion))) {
            reiniciarSecuencia();
            return;
          }

          impedirEvento(evento);
          if (completa) {
            reiniciarSecuencia();
            ejecutarAccion(completa.accion.id, completa.atajo, evento);
          } else {
            secuenciaActiva = { steps: candidatos };
            programarReinicioSecuencia();
          }
          return;
        }
        reiniciarSecuencia();
      }

      for (const accion of accionesOrdenadas()) {
        const atajo = atajoEfectivo(accion.id);
        if (!atajo || atajo.type !== "single") continue;
        if (!pasosIguales(atajo.steps, [paso])) continue;
        // Una tecla simple nunca secuestra texto editable. Las combinaciones
        // sólo se ejecutan si la acción lo permite de forma explícita.
        if (editable && (!accionPermiteCampoEditable(accion) || !pasoTieneModificadores(paso))) return;
        impedirEvento(evento);
        ejecutarAccion(accion.id, atajo, evento);
        return;
      }

      const secuencias = secuenciasQueEmpiecenCon([paso]);
      if (secuencias.length) {
        // En un campo editable la serie debe comenzar con modificadores para
        // no convertir una pulsación normal en el primer paso ambiguo.
        if (editable && (!pasoTieneModificadores(paso)
          || !secuencias.some((coincidencia) => accionPermiteCampoEditable(coincidencia.accion)))) return;
        impedirEvento(evento);
        secuenciaActiva = { steps: [paso] };
        programarReinicioSecuencia();
      }
    }

    function coincidenciaExacta(coincidencias, pasos) {
      for (const coincidencia of coincidencias) {
        if (pasosIguales(coincidencia.atajo.steps, pasos)) return coincidencia;
      }
      return null;
    }

    function manejarStorage(evento) {
      if (!evento || (evento.key !== storageKey && evento.key !== null)) return;
      cargarPersistencia();
      refrescarRenderizados();
      notificarCambio(null, null);
    }

    function iniciar(opcionesInicio = {}) {
      if (Array.isArray(opcionesInicio.acciones)) {
        for (const definicion of opcionesInicio.acciones) registrarAccion(definicion);
      }
      cargarPersistencia();
      if (!iniciado) {
        win.addEventListener("keydown", manejarTeclaGlobal, true);
        win.addEventListener("storage", manejarStorage);
        iniciado = true;
      }
      return api;
    }

    function detener() {
      if (iniciado) {
        win.removeEventListener("keydown", manejarTeclaGlobal, true);
        win.removeEventListener("storage", manejarStorage);
        iniciado = false;
      }
      reiniciarSecuencia();
      if (captura) cerrarCaptura(null);
      return api;
    }

    function actualizarCapturaUI(estado) {
      if (!estado.dialog.isConnected && estado.dialog.ownerDocument?.contains?.(estado.dialog) === false) return;
      const pasos = estado.steps.map((paso) => formatearPaso(paso));
      estado.actual.replaceChildren();
      if (!pasos.length) {
        estado.actual.textContent = traducir("atajos.captura.esperando");
      } else {
        pasos.forEach((paso, indice) => {
          if (indice > 0) estado.actual.appendChild(crearSeparadorSecuencia());
          estado.actual.appendChild(crearElemento("kbd", "atajos-teclado-kbd", paso));
        });
        estado.estado.textContent = traducir("atajos.captura.registrado", { atajo: pasos.join(" → ") });
      }
      if (estado.steps.length >= MAX_SEQUENCE_STEPS) {
        estado.estado.textContent = traducir("atajos.captura.maximo", { maximo: MAX_SEQUENCE_STEPS });
      }
      estado.confirmar.disabled = estado.steps.length === 0;
    }

    function mostrarErrorCaptura(estado, mensaje) {
      // La región role=alert permanece en el DOM para que el cambio de texto
      // sea anunciado de forma fiable por lectores de pantalla.
      estado.error.textContent = mensaje;
      try { estado.error.focus({ preventScroll: true }); } catch { /* noop */ }
    }

    function cerrarCaptura(resultado) {
      const estado = captura;
      if (!estado) return;
      captura = null;
      estado.dialog.removeEventListener("keydown", estado.onKeyDown, true);
      estado.dialog.removeEventListener("cancel", estado.onCancel);
      if (estado.dialog.open) {
        try { estado.dialog.close(); } catch { /* ya cerrado */ }
      }
      estado.resolve(resultado || null);
    }

    function confirmarCaptura() {
      const estado = captura;
      if (!estado || !estado.steps.length) return;
      const atajo = {
        type: estado.steps.length === 1 ? "single" : "sequence",
        steps: estado.steps.map((paso) => ({ ...paso })),
      };

      const duplicados = detectarDuplicadosInterno(atajo, estado.actionId);
      if (duplicados.length) {
        const etiqueta = traducir(acciones.get(estado.actionId)?.labelKey || estado.actionId);
        const mensaje = traducir("atajos.error.duplicado", {
          atajo: formatearAtajo(atajo),
          accion: etiqueta,
        });
        mostrarErrorCaptura(estado, mensaje);
        mostrarToast(mensaje, true);
        return;
      }

      try {
        establecer(estado.actionId, atajo, { renderizar: false, notificar: false });
      } catch (error) {
        if (error?.code === "PERSIST_FAILED") {
          mostrarErrorCaptura(estado, traducir("atajos.error.guardado", { error: "localStorage" }));
          return;
        }
        const mensaje = traducir("atajos.error.invalido", { error: error?.message || "" });
        mostrarErrorCaptura(estado, mensaje);
        mostrarToast(mensaje, true);
        return;
      }

      cerrarCaptura(atajo);
      refrescarRenderizados();
      notificarCambio(estado.actionId, atajo);
    }

    function limpiarCaptura() {
      const estado = captura;
      if (!estado) return;
      estado.steps = [];
      estado.error.textContent = "";
      actualizarCapturaUI(estado);
    }

    function eventoEnControlInteractivo(evento) {
      const objetivo = evento?.target;
      if (!objetivo || typeof objetivo.closest !== "function") return false;
      return !!objetivo.closest("button, a[href], input, select, textarea");
    }

    function manejarCapturaTecla(evento) {
      const estado = captura;
      if (!estado) return;
      const codigo = String(evento.code || "").toLowerCase();
      const tecla = String(evento.key || "").toLowerCase();
      const enControl = eventoEnControlInteractivo(evento);

      // Los botones conservan Enter, Espacio y Backspace nativos. Escape y Tab
      // permanecen reservados para cancelar y mover el foco. Enter y
      // Backspace sin modificador confirman o vacían la captura; sus formas
      // modificadas sí pueden formar parte de un atajo.
      if (enControl && (tecla === "enter" || codigo === "enter" || codigo === "numpadenter")) return;
      if (enControl && (tecla === " " || codigo === "space")) return;
      if (enControl && (tecla === "backspace" || codigo === "backspace")) return;
      if (tecla === "escape" || codigo === "escape" || codigo === "esc") return;
      if (tecla === "tab" || codigo === "tab") return;

      const esEnter = tecla === "enter" || codigo === "enter" || codigo === "numpadenter";
      const esBackspace = tecla === "backspace" || codigo === "backspace";
      const tieneModificadores = evento.ctrlKey === true || evento.metaKey === true
        || evento.altKey === true || evento.shiftKey === true;
      if (esEnter && !tieneModificadores) {
        impedirEvento(evento);
        confirmarCaptura();
        return;
      }
      if (esBackspace && !tieneModificadores) {
        impedirEvento(evento);
        limpiarCaptura();
        return;
      }

      if (esTeclaModificadora(evento)) {
        impedirEvento(evento);
        return;
      }
      if (evento.repeat) {
        impedirEvento(evento);
        return;
      }

      const paso = eventoAPaso(evento);
      if (!paso) return;
      impedirEvento(evento);
      if (estado.steps.length >= MAX_SEQUENCE_STEPS) {
        estado.estado.textContent = traducir("atajos.captura.maximo", { maximo: MAX_SEQUENCE_STEPS });
        return;
      }
      estado.steps.push(paso);
      estado.error.textContent = "";
      actualizarCapturaUI(estado);
    }

    function capturar(actionId) {
      if (!acciones.has(actionId)) {
        return Promise.reject(new AtajoError("UNKNOWN_ACTION", `No existe la acción ${actionId}.`));
      }
      if (!doc?.body || typeof doc.createElement !== "function") {
        const error = new AtajoError("NO_DOM", "No hay un documento disponible para capturar atajos.");
        mostrarToast(traducir("atajos.error.captura", { error: error.message }), true);
        return Promise.reject(error);
      }
      if (typeof doc.createElement("dialog").showModal !== "function") {
        const error = new AtajoError("NO_DIALOG", "Este navegador no admite el diálogo nativo de captura.");
        mostrarToast(traducir("atajos.error.captura", { error: error.message }), true);
        return Promise.reject(error);
      }
      if (captura) {
        if (captura.actionId === actionId) return captura.promise;
        const error = new AtajoError("CAPTURE_ACTIVE", "Ya hay una captura de atajo en curso.");
        mostrarToast(traducir("atajos.error.captura", { error: error.message }), true);
        return Promise.reject(error);
      }

      const dialogId = `atajos-teclado-dialogo-${++contadorDialogos}`;
      const dialog = doc.createElement("dialog");
      dialog.className = "atajos-teclado-dialog";
      dialog.id = dialogId;
      dialog.setAttribute("aria-labelledby", `${dialogId}-titulo`);
      dialog.setAttribute("aria-describedby", `${dialogId}-instrucciones`);

      const cabecera = crearElemento("header", "atajos-teclado-dialog-head");
      const titulo = crearElemento("h2", "atajos-teclado-dialog-title", traducir("atajos.captura.titulo"));
      titulo.id = `${dialogId}-titulo`;
      cabecera.appendChild(titulo);

      const cuerpo = crearElemento("div", "atajos-teclado-dialog-body");
      const descripcion = crearElemento("p", "atajos-teclado-dialog-description", traducir("atajos.captura.descripcion"));
      const instrucciones = crearElemento("p", "atajos-teclado-dialog-instructions", traducir("atajos.captura.instrucciones"));
      instrucciones.id = `${dialogId}-instrucciones`;
      const actual = crearElemento("div", "atajos-teclado-dialog-actual");
      actual.tabIndex = -1;
      actual.setAttribute("role", "group");
      actual.setAttribute("aria-label", traducir("atajos.captura.actual"));
      const estado = crearElemento("p", "atajos-teclado-dialog-status", traducir("atajos.captura.esperando"));
      estado.setAttribute("role", "status");
      estado.setAttribute("aria-live", "polite");
      const error = crearElemento("p", "atajos-teclado-dialog-error");
      error.setAttribute("role", "alert");
      error.tabIndex = -1;
      cuerpo.appendChild(descripcion);
      cuerpo.appendChild(instrucciones);
      cuerpo.appendChild(actual);
      cuerpo.appendChild(estado);
      cuerpo.appendChild(error);

      const pie = crearElemento("footer", "atajos-teclado-dialog-actions");
      const limpiarBoton = crearElemento("button", "btn btn-ghost", traducir("atajos.captura.limpiar"));
      limpiarBoton.type = "button";
      const cancelar = crearElemento("button", "btn btn-outline", traducir("atajos.captura.cancelar"));
      cancelar.type = "button";
      const confirmar = crearElemento("button", "btn btn-primary", traducir("atajos.captura.confirmar"));
      confirmar.type = "button";
      confirmar.disabled = true;
      pie.appendChild(limpiarBoton);
      pie.appendChild(cancelar);
      pie.appendChild(confirmar);

      dialog.appendChild(cabecera);
      dialog.appendChild(cuerpo);
      dialog.appendChild(pie);

      let resolver;
      const promise = new Promise((resolve) => { resolver = resolve; });
      const estadoCaptura = {
        actionId,
        steps: [],
        dialog,
        actual,
        estado,
        error,
        confirmar,
        resolve: resolver,
        promise,
        onKeyDown: null,
        onCancel: null,
      };
      estadoCaptura.onKeyDown = (evento) => manejarCapturaTecla(evento);
      estadoCaptura.onCancel = () => {
        // Escape usa el evento cancel nativo del <dialog>; no se implemente
        // un atajo de Escape paralelo al comportamiento del navegador.
        cerrarCaptura(null);
      };

      dialog.addEventListener("keydown", estadoCaptura.onKeyDown, true);
      dialog.addEventListener("cancel", estadoCaptura.onCancel);
      dialog.addEventListener("close", () => {
        if (captura === estadoCaptura) cerrarCaptura(null);
        dialog.remove();
      }, { once: true });

      limpiarBoton.addEventListener("click", limpiarCaptura);
      cancelar.addEventListener("click", () => cerrarCaptura(null));
      confirmar.addEventListener("click", confirmarCaptura);

      doc.body.appendChild(dialog);
      captura = estadoCaptura;
      try {
        dialog.showModal();
      } catch (error) {
        captura = null;
        dialog.remove();
        mostrarToast(traducir("atajos.error.captura", { error: error?.message || "" }), true);
        return Promise.reject(error);
      }
      actualizarCapturaUI(estadoCaptura);
      try {
        if (typeof estadoCaptura.actual.focus === "function") {
          estadoCaptura.actual.focus({ preventScroll: true });
        }
      } catch { /* el navegador ya enfoquetó un control del diálogo */ }
      return promise;
    }

    function registrarAccionesIniciales() {
      const callbacks = {
        toggleSidebar: { path: "ciclarEstadoNav" },
        openChat: { path: "irASeccion", args: ["chat"] },
        toggleTheme: {
          resolver: () => {
            const efectivo = resolverRuta("temaEfectivo");
            const cambiar = resolverRuta("setTema");
            if (!efectivo || !cambiar) {
              throw new AtajoError("CALLBACK_NOT_FOUND", "El motor de tema todavía no está disponible.");
            }
            return cambiar.call(win, efectivo.call(win) === "dark" ? "light" : "dark");
          },
        },
        openSearch: { path: "irASeccion", args: ["buscador"] },
        openCalendar: { path: "irASeccion", args: ["calendario"] },
        openActions: { path: "irASeccion", args: ["acciones"] },
        toggleCore: { path: "toggleMotorVexi" },
        toggleVoice: {
          resolver: async () => {
            const pedirEstado = resolverRuta("api");
            const parsearEstado = resolverRuta("_parsearEstado");
            const mostrar = resolverRuta("toast");
            if (!pedirEstado || !parsearEstado) {
              throw new AtajoError("CALLBACK_NOT_FOUND", "El control de voz todavía no está disponible.");
            }
            const estado = parsearEstado.call(win, await pedirEstado.call(win, "/estado"));
            if (!estado.coreCorriendo) {
              throw new AtajoError("CORE_OFF", traducir("atajos.error.voz_core"));
            }
            const detener = estado.vozCorriendo === true;
            const respuesta = await pedirEstado.call(win, `/sistema/voz/${detener ? "detener" : "iniciar"}`, {
              method: "POST",
            });
            if (mostrar) {
              const clave = detener ? "motor.apagada" : (respuesta?.ya_corria ? "toast.voz_ya_corria" : "toast.voz_encendida");
              mostrar.call(win, traducir(clave));
            }
            const refrescar = resolverRuta("actualizarMotorVexi");
            if (refrescar) await refrescar.call(win);
          },
        },
        refreshCurrentView: { path: "cargarSeccion" },
      };

      for (const sugerida of ACCIONES_SUGERIDAS) {
        registrarAccion({
          id: sugerida.id,
          labelKey: sugerida.labelKey,
          descriptionKey: sugerida.descriptionKey,
          defaultShortcut: sugerida.defaultShortcut,
          callback: callbacks[sugerida.id],
          allowInEditable: true,
          order: sugerida.order,
        });
      }
    }

    registrarAccionesIniciales();
    cargarPersistencia();

    const api = {
      version: VERSION,
      storageKey,
      clavesI18nSugeridas: CLAVES_I18N_SUGERIDAS,
      accionesSugeridas: ACCIONES_SUGERIDAS,
      iniciar,
      detener,
      obtenerConfiguracion,
      obtener: obtenerConfiguracion,
      establecer,
      asignar: establecer,
      limpiar,
      eliminar: limpiar,
      restaurar,
      registrarAccion,
      renderizar,
      desmontar,
      capturar,
      detectarDuplicados: (atajo, exceptoId = null) => detectarDuplicadosInterno(atajo, exceptoId),
      normalizarAtajo: (atajo) => normalizarAtajoInterno(atajo),
      formatearAtajo,
      crear: (opcionesNuevas = {}) => crearAtajos(opcionesNuevas),
    };

    return Object.freeze(api);
  }

  if (scope && typeof scope === "object") {
    scope.AtajosTeclado = crearAtajos();
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      createAtajos: crearAtajos,
      crear: crearAtajos,
      AtajoError,
      CLAVES_I18N_SUGERIDAS,
      ACCIONES_SUGERIDAS,
      STORAGE_VERSION,
      MAX_SEQUENCE_STEPS,
    };
  }
})(typeof window !== "undefined" ? window : null);

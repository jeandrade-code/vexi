// ==================================================================
// PRODUCTIVIDAD — navegación y utilidades compartidas
// ------------------------------------------------------------------
// La sección reúne Notas, Recordatorios y Agenda sin duplicar sus
// contratos de datos. Este archivo decide qué vista está activa y ofrece
// los primitivos accesibles que comparten sus formularios modales.
// ==================================================================

var PROD_PANEL_META = {
  notas: {
    titulo: "prod.panel.notas.titulo",
    lede: "prod.panel.notas.lede",
    icono: "notebook",
  },
  recordatorios: {
    titulo: "prod.panel.recordatorios.titulo",
    lede: "prod.panel.recordatorios.lede",
    icono: "bell",
  },
  agenda: {
    titulo: "prod.panel.agenda.titulo",
    lede: "prod.panel.agenda.lede",
    icono: "calendarDays",
  },
  tareas: {
    titulo: "prod.panel.tareas.titulo",
    lede: "prod.panel.tareas.lede",
    icono: "listChecks",
  },
};

var PROD_TABS_VALIDOS = ["notas", "recordatorios", "agenda", "tareas"];

function prodNavegacionHtml() {
  return `<nav class="prod-switcher" id="prod-tabs" aria-label="${esc(t("prod.nav.label"))}">
    <div class="prod-switcher-list" role="tablist" aria-orientation="horizontal"
      aria-label="${esc(t("prod.nav.label"))}">
      ${PROD_TABS_VALIDOS.map((id) => {
        const meta = PROD_PANEL_META[id];
        const activo = productividadEstado.tab === id;
        return `<button type="button" id="prod-tab-${id}" role="tab"
          class="prod-switcher-item${activo ? " is-activo" : ""}"
          data-prod-action="tab" data-prod-tab="${id}"
          aria-selected="${activo ? "true" : "false"}"
          aria-controls="prod-contenido" tabindex="${activo ? "0" : "-1"}">
          <span class="prod-switcher-icon" aria-hidden="true">${icon(meta.icono)}</span>
          <span>${esc(t("prod.tab." + id))}</span>
        </button>`;
      }).join("")}
    </div>
  </nav>`;
}

/* Los diálogos nativos aportan top layer, inertie, foco contenido, Escape y
   retorno de foco. No se duplica ninguna de esas capacidades a mano. */
function prodAbrirDialogo(dialog) {
  if (!dialog || typeof dialog.showModal !== "function") return false;
  if (!dialog.open) dialog.showModal();
  return true;
}

function prodCerrarDialogo(dialog) {
  if (!dialog) return;
  if (dialog.open && typeof dialog.close === "function") dialog.close();
}

/* El diálogo nativo resuelve el foco inicial a partir de `autofocus`.
   Se prepara justo antes de abrirlo para no desplazar el foco mientras la
   vista aún está en reposo y para respetar el campo que cambia según el
   flujo (por ejemplo, reprogramar un recordatorio). */
function prodPrepararFocoInicial(dialog, campo) {
  if (!dialog) return;
  dialog.querySelectorAll("[autofocus]").forEach((elemento) => {
    elemento.removeAttribute("autofocus");
  });
  if (campo) campo.setAttribute("autofocus", "");
}

function prodCampoErrorId(campo) {
  return campo?.dataset?.error || "";
}

function prodEnlazarErrorCampo(campo, mensaje, recortar) {
  if (!campo) return;
  const errorId = prodCampoErrorId(campo);
  const error = errorId ? document.getElementById(errorId) : null;
  const recortarValor = recortar !== false;

  const mostrar = (texto) => {
    if (!errorId) return;
    const ids = String(campo.getAttribute("aria-describedby") || "")
      .split(/\s+/)
      .filter((id) => id && id !== errorId);
    if (texto) ids.push(errorId);
    if (ids.length) campo.setAttribute("aria-describedby", ids.join(" "));
    else campo.removeAttribute("aria-describedby");
    if (error) {
      error.textContent = texto || "";
      error.hidden = !texto;
    }
  };

  const revisar = () => {
    const valor = recortarValor ? String(campo.value || "").trim() : String(campo.value || "");
    if (!valor) {
      campo.setCustomValidity(mensaje);
      campo.setAttribute("aria-invalid", "true");
      mostrar(mensaje);
      return false;
    }
    campo.setCustomValidity("");
    if (!campo.checkValidity()) {
      campo.setCustomValidity(mensaje);
      campo.setAttribute("aria-invalid", "true");
      mostrar(mensaje);
      return false;
    }
    campo.setAttribute("aria-invalid", "false");
    mostrar("");
    return true;
  };

  campo.setAttribute("aria-invalid", "false");
  campo.addEventListener("input", () => {
    campo.dataset.tocado = "1";
    if (campo.getAttribute("aria-invalid") === "true" || campo.validationMessage) revisar();
  });
  campo.addEventListener("change", () => {
    campo.dataset.tocado = "1";
    if (campo.getAttribute("aria-invalid") === "true" || campo.validationMessage) revisar();
  });
  campo.addEventListener("blur", () => {
    if (campo.dataset.tocado === "1" || campo.getAttribute("aria-invalid") === "true") revisar();
  });

  return revisar;
}

function prodFormularioLimpiar(form) {
  if (!form) return;
  form.reset();
  form.querySelectorAll("[aria-invalid]").forEach((campo) => {
    campo.setAttribute("aria-invalid", "false");
    campo.removeAttribute("aria-describedby");
    campo.setCustomValidity("");
  });
  form.querySelectorAll("[data-error]").forEach((campo) => {
    const error = document.getElementById(prodCampoErrorId(campo));
    if (error) {
      error.textContent = "";
      error.hidden = true;
    }
  });
}

/* Menú contextual compartido. El Popover API ofrece light-dismiss y top
   layer; el respaldo conserva escape, foco y un posición visible. */
function prodMenuSoltarDialogo(menu) {
  const dialogo = menu?.__prodDialogo;
  const cerrar = menu?.__prodDialogoCerrar;
  if (dialogo && cerrar) dialogo.removeEventListener("close", cerrar);
  if (menu) {
    menu.__prodDialogo = null;
    menu.__prodDialogoCerrar = null;
  }
}

function prodMenuRestaurarContenedor(menu) {
  if (!menu) return;
  prodMenuSoltarDialogo(menu);
  const origen = menu.__prodMenuOrigen;
  if (origen?.isConnected && menu.parentElement !== origen) {
    origen.appendChild(menu);
  }
}

/* Un <dialog> modal vuelve inerte el resto del documento. Un popover creado
   fuera de él puede verse, pero no recibir foco ni clics; dentro del diálogo
   conserva top layer, light-dismiss y la semántica de menú compartida. */
function prodMenuPrepararContenedor(menu, trigger) {
  if (!menu || !trigger) return;
  if (!menu.__prodMenuOrigen?.isConnected) {
    menu.__prodMenuOrigen = menu.parentElement;
  }
  const dialogo = trigger.closest?.("dialog[open]");
  prodMenuSoltarDialogo(menu);
  if (!dialogo) {
    prodMenuRestaurarContenedor(menu);
    return;
  }
  if (menu.parentElement !== dialogo) dialogo.appendChild(menu);
  menu.__prodDialogo = dialogo;
  menu.__prodDialogoCerrar = () => prodMenuCerrar(menu, false);
  dialogo.addEventListener("close", menu.__prodDialogoCerrar, { once: true });
}

function prodMenuCerrar(menu, restaurar) {
  if (!menu) return;
  const trigger = menu.__prodTrigger;
  if (menu.matches?.(":popover-open") && typeof menu.hidePopover === "function") {
    menu.hidePopover();
  } else {
    menu.hidden = true;
  }
  trigger?.setAttribute("aria-expanded", "false");
  menu.__prodTrigger = null;
  prodMenuRestaurarContenedor(menu);
  if (restaurar && trigger?.isConnected) {
    trigger.focus({ preventScroll: true });
  }
}

function prodMenuPosicionar(menu, trigger) {
  if (CSS.supports?.("position-area: block-end")) return;
  const margen = 8;
  const ancla = trigger?.getBoundingClientRect();
  const rect = menu.getBoundingClientRect();
  if (!ancla || !rect.width || !rect.height) return;
  const left = Math.max(margen, Math.min(
    ancla.right - rect.width,
    window.innerWidth - rect.width - margen
  ));
  const abajo = ancla.bottom;
  const arriba = ancla.top - rect.height;
  const top = Math.max(margen, Math.min(
    abajo + rect.height > window.innerHeight - margen ? arriba : abajo,
    window.innerHeight - rect.height - margen
  ));
  menu.style.left = left + "px";
  menu.style.top = top + "px";
}

function prodMenuAbrir(menu, trigger, acciones) {
  if (!menu || !trigger || !Array.isArray(acciones) || !acciones.length) return;
  const yaAbierto = menu.__prodTrigger === trigger;
  if (yaAbierto) {
    prodMenuCerrar(menu, true);
    return;
  }
  if (menu.__prodTrigger) prodMenuCerrar(menu, false);
  const nombreMenu = trigger.getAttribute("aria-label") || "";
  menu.innerHTML = `<div class="prod-menu-group" focusgroup="menu nomemory"
    aria-label="${esc(nombreMenu)}">
    ${acciones.map((accion, indice) => `<button type="button"
      data-prod-menu-indice="${indice}" class="prod-menu-item${accion.peligro ? " is-danger" : ""}"
      ${accion.deshabilitado ? "disabled" : ""}>
      ${accion.icono ? `<span aria-hidden="true">${icon(accion.icono)}</span>` : ""}
      <span>${esc(accion.texto)}</span>
    </button>`).join("")}
  </div>`;
  menu.__prodAcciones = acciones;
  menu.__prodTrigger = trigger;
  prodMenuAplicarRoles(menu);
  prodMenuPrepararContenedor(menu, trigger);
  menu.hidden = false;
  menu.style.left = "";
  menu.style.top = "";
  trigger.setAttribute("aria-expanded", "true");
  if (typeof menu.showPopover === "function") {
    if (menu.matches(":popover-open")) menu.hidePopover();
    menu.showPopover({ source: trigger });
  }
  prodMenuPosicionar(menu, trigger);
  menu.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}

function prodMenuCerrarTodos() {
  document.querySelectorAll(".prod-context-menu[popover]").forEach((menu) => {
    if (menu.matches?.(":popover-open") || !menu.hidden) prodMenuCerrar(menu, false);
  });
}

/* El grupo se recrea en cada apertura: los roles se aplican entonces, no
   al conectar el menú (aún vacío), para que la semántica de menú exista
   siempre en el DOM. */
function prodMenuAplicarRoles(menu) {
  const grupo = menu?.querySelector(".prod-menu-group");
  if (!grupo) return;
  grupo.setAttribute("role", "menu");
  grupo.querySelectorAll("button:not([role])").forEach((item) => {
    item.setAttribute("role", "menuitem");
  });
}

function prodMenuInstalarTeclado(menu) {
  if (!menu || menu.dataset.prodTeclado === "1") return;
  menu.dataset.prodTeclado = "1";
  prodMenuAplicarRoles(menu);
  const soportaFocusgroup = "focusGroup" in HTMLElement.prototype;
  menu.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      prodMenuCerrar(menu, true);
      return;
    }
    if (ev.key === "Tab") {
      prodMenuCerrar(menu, true);
      return;
    }
    if (soportaFocusgroup) return;
    const grupo = menu.querySelector(".prod-menu-group");
    if (!grupo) return;
    const items = [...grupo.querySelectorAll("button:not(:disabled)")];
    const actual = items.indexOf(document.activeElement);
    if (!items.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(ev.key)) return;
    if (actual < 0) return;
    ev.preventDefault();
    const siguiente = ev.key === "Home" ? 0
      : ev.key === "End" ? items.length - 1
      : (actual + (ev.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[siguiente].focus({ preventScroll: true });
  });
  menu.addEventListener("click", (ev) => {
    const item = ev.target.closest("[data-prod-menu-indice]");
    if (!item) return;
    const acciones = menu.__prodAcciones || [];
    const accion = acciones[Number(item.getAttribute("data-prod-menu-indice"))];
    const trigger = menu.__prodTrigger;
    prodMenuCerrar(menu, false);
    // El foco vuelve al disparador antes de ejecutar la acción: si la acción
    // abre un diálogo, el diálogo lo toma; si repinta la lista, cada módulo
    // devuelve el foco a su fila equivalente.
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    if (typeof accion?.accion === "function") accion.accion();
  });
}

function prodMenuConectar(menu, alAbrir) {
  if (!menu) return;
  prodMenuInstalarTeclado(menu);
  menu.addEventListener("toggle", (ev) => {
    if (ev.newState === "closed") {
      if (menu.__prodTrigger) {
        menu.__prodTrigger.setAttribute("aria-expanded", "false");
        menu.__prodTrigger = null;
      }
      prodMenuRestaurarContenedor(menu);
    }
  });
  if (typeof alAbrir === "function") alAbrir(menu);
}

// ==================================================================
// MIS FINANZAS — navegación y superposiciones
// ------------------------------------------------------------------
// Esta capa no toca la API ni calcula importes. Separa la arquitectura
// visual del módulo en dos piezas:
//   · mfNavegacionHtml: mapa de trabajo agrupado por intención.
//   · mfDialogoHtml: un único <dialog> nativo para crear, editar y revisar.
//
// El <dialog> nativo aporta top layer, inertie, Escape, foco contenido y
// retorno de foco. El marcado sólo define jerarquía, scroll ySkin visual.
// ==================================================================

var MF_PANEL_META = {
  resumen: {
    grupo: "panorama",
    titulo: ["fin.panel.resumen.titulo"],
    lede: ["fin.panel.resumen.lede"],
  },
  movimientos: {
    grupo: "actividad",
    titulo: ["fin.panel.movimientos.titulo"],
    lede: ["fin.panel.movimientos.lede"],
  },
  recurrentes: {
    grupo: "actividad",
    titulo: ["fin.panel.recurrentes.titulo"],
    lede: ["fin.panel.recurrentes.lede"],
  },
  presupuestos: {
    grupo: "plan",
    titulo: ["fin.panel.presupuestos.titulo"],
    lede: ["fin.panel.presupuestos.lede"],
  },
  metas: {
    grupo: "plan",
    titulo: ["fin.panel.metas.titulo"],
    lede: ["fin.panel.metas.lede"],
  },
  simulador: {
    grupo: "analisis",
    titulo: ["fin.panel.simulador.titulo"],
    lede: ["fin.panel.simulador.lede"],
  },
  informes: {
    grupo: "analisis",
    titulo: ["fin.panel.informes.titulo"],
    lede: ["fin.panel.informes.lede"],
  },
  ajustes: {
    grupo: "administracion",
    titulo: ["fin.panel.ajustes.titulo"],
    lede: ["fin.panel.ajustes.lede"],
  },
};

var MF_NAV_GRUPOS = [
  {
    id: "panorama",
    etiqueta: ["fin.nav.panorama"],
    items: [
      ["resumen", "fin.tab.resumen", "wallet"],
    ],
  },
  {
    id: "actividad",
    etiqueta: ["fin.nav.actividad"],
    items: [
      ["movimientos", "fin.tab.movimientos", "list"],
      ["recurrentes", "fin.tab.recurrentes", "repeat"],
    ],
  },
  {
    id: "plan",
    etiqueta: ["fin.nav.plan"],
    items: [
      ["presupuestos", "fin.tab.presupuestos", "activity"],
      ["metas", "fin.tab.metas", "archive"],
    ],
  },
  {
    id: "analisis",
    etiqueta: ["fin.nav.analisis"],
    items: [
      ["simulador", "fin.tab.simulador", "wand"],
      ["informes", "fin.tab.informes", "document"],
    ],
  },
  {
    id: "administracion",
    etiqueta: ["fin.nav.administracion"],
    items: [
      ["ajustes", "fin.tab.ajustes", "settings"],
    ],
  },
];

function mfNavegacionHtml() {
  return `<nav class="fin-navegacion" id="fin-tabs" aria-label="${esc(mfTraducir("fin.nav.label"))}">
    ${MF_NAV_GRUPOS.map((grupo) => `<section class="fin-nav-grupo" aria-labelledby="fin-nav-${grupo.id}">
      <h2 class="fin-nav-grupo-titulo" id="fin-nav-${grupo.id}">${esc(mfTraducir(grupo.etiqueta[0]))}</h2>
      <div class="fin-nav-items">
        ${grupo.items.map(([id, clave, icono]) => {
          const activo = mfEstado.tab === id;
          return `<button type="button" class="fin-nav-item${activo ? " is-activo" : ""}" data-fin-action="tab" data-tab="${id}" data-fin-tab="${id}" aria-current="${activo ? "page" : "false"}" aria-controls="fin-panel">
            <span class="fin-nav-icono" aria-hidden="true">${icon(icono, 'class="fin-icono"')}</span>
            <span>${esc(mfTraducir(clave))}</span>
          </button>`;
        }).join("")}
      </div>
    </section>`).join("")}
    <div class="fin-nav-privacidad">
      <span class="fin-nav-icono" aria-hidden="true">${icon("shieldCheck", 'class="fin-icono"')}</span>
      <span><strong>${esc(mfTraducir("fin.nav.privacidad"))}</strong><small>${esc(mfTraducir("fin.nav.privacidad_ayuda"))}</small></span>
    </div>
  </nav>`;
}

function mfPanelCabeceraHtml() {
  const meta = MF_PANEL_META[mfEstado.tab] || MF_PANEL_META.resumen;
  const grupo = MF_NAV_GRUPOS.find((item) => item.id === meta.grupo);
  const acciones = [];
  if (mfEstado.tab === "movimientos") {
    acciones.push(`<button type="button" class="btn btn-primary btn-sm" data-fin-action="movimiento-abrir">${icon("plus", 'class="fin-icono"')}${esc(mfTraducir("fin.nuevo_movimiento"))}</button>`);
    acciones.push(`<button type="button" class="btn btn-ghost btn-sm" data-fin-action="categorias-abrir">${icon("list", 'class="fin-icono"')}${esc(mfTraducir("fin.categorias.gestionar"))}</button>`);
  } else if (mfEstado.tab === "recurrentes") {
    acciones.push(`<button type="button" class="btn btn-primary btn-sm" data-fin-action="recurrente-abrir">${icon("plus", 'class="fin-icono"')}${esc(mfTraducir("fin.nueva_obligacion"))}</button>`);
  } else if (mfEstado.tab === "presupuestos") {
    acciones.push(`<button type="button" class="btn btn-primary btn-sm" data-fin-action="presupuesto-abrir">${icon("plus", 'class="fin-icono"')}${esc(mfTraducir("fin.nuevo_presupuesto"))}</button>`);
  } else if (mfEstado.tab === "metas") {
    acciones.push(`<button type="button" class="btn btn-primary btn-sm" data-fin-action="meta-abrir">${icon("plus", 'class="fin-icono"')}${esc(mfTraducir("fin.nueva_meta"))}</button>`);
    if ((mfDatos.metas || []).length) {
      acciones.push(`<button type="button" class="btn btn-ghost btn-sm" data-fin-action="distribuir-abrir">${icon("repeat", 'class="fin-icono"')}${esc(mfTraducir("fin.distribuir"))}</button>`);
    }
  }
  return `<header class="fin-panel-head">
    <div class="fin-panel-copy">
      <span class="eyebrow">${esc(mfTraducir(grupo?.etiqueta?.[0] || "fin.nav.panorama"))}</span>
      <h2>${esc(mfTraducir(meta.titulo[0]))}</h2>
      <p>${esc(mfTraducir(meta.lede[0]))}</p>
    </div>
    ${acciones.length ? `<div class="fin-panel-acciones" id="fin-panel-acciones">${acciones.join("")}</div>` : ""}
  </header>`;
}

function mfDialogoContenido(tipo) {
  switch (tipo) {
    case "movimiento":
      return {
        eyebrow: mfTraducir("fin.nav.actividad"),
        title: mfTraducir("fin.nuevo_movimiento"),
        description: mfTraducir("fin.dialogo.movimiento"),
        content: mfFormMovimientoHtml(),
      };
    case "categorias":
      return {
        eyebrow: mfTraducir("fin.tab.ajustes"),
        title: mfTraducir("fin.categorias.gestionar"),
        description: mfTraducir("fin.dialogo.categorias"),
        content: mfCategoriasHtml(),
      };
    case "transferencia":
      return {
        eyebrow: mfTraducir("fin.nav.actividad"),
        title: mfTraducir("fin.transferir_titulo"),
        description: mfTraducir("fin.dialogo.transferencia"),
        content: mfFormTransferenciaHtml(),
      };
    case "cuenta":
      return {
        eyebrow: mfTraducir("fin.nav.administracion"),
        title: mfTraducir("fin.nueva_cuenta"),
        description: mfTraducir("fin.dialogo.cuenta"),
        content: mfFormCuentaHtml(),
      };
    case "tasa":
      return {
        eyebrow: mfTraducir("fin.nav.administracion"),
        title: mfTraducir("fin.nueva_tasa"),
        description: mfTraducir("fin.dialogo.tasa"),
        content: mfFormTasaHtml(),
      };
    case "recurrente":
      return {
        eyebrow: mfTraducir("fin.nav.plan"),
        title: mfTraducir("fin.nueva_obligacion"),
        description: mfTraducir("fin.dialogo.recurrente"),
        content: mfFormRecurrenteHtml(),
      };
    case "presupuesto":
      return {
        eyebrow: mfTraducir("fin.nav.plan"),
        title: mfTraducir("fin.nuevo_presupuesto"),
        description: mfTraducir("fin.dialogo.presupuesto"),
        content: mfFormPresupuestoHtml(),
      };
    case "meta":
      return {
        eyebrow: mfTraducir("fin.nav.plan"),
        title: mfTraducir("fin.nueva_meta"),
        description: mfTraducir("fin.dialogo.meta"),
        content: mfFormMetaHtml(),
      };
    case "aporte":
      return {
        eyebrow: mfTraducir("fin.nav.plan"),
        title: mfTraducir(mfEstado.aporteTipo === "retiro" ? "fin.retirar" : "fin.aportar"),
        description: mfTraducir("fin.dialogo.aporte"),
        content: mfFormAporteHtml(),
      };
    case "distribuir":
      return {
        eyebrow: mfTraducir("fin.nav.plan"),
        title: mfTraducir("fin.distribuir"),
        description: mfTraducir("fin.dialogo.distribuir"),
        content: mfFormDistribuirHtml(),
      };
    default:
      return null;
  }
}

function mfDialogoHtml() {
  const estado = mfEstado.dialogo;
  if (!estado?.tipo) return "";
  const config = mfDialogoContenido(estado.tipo);
  if (!config) return "";
  return `<dialog class="ui-dialog fin-dialogo" id="fin-dialogo" data-fin-dialogo-tipo="${esc(estado.tipo)}" aria-labelledby="fin-dialogo-titulo" aria-describedby="fin-dialogo-descripcion">
    <div class="ui-dialog-card">
      <header class="ui-dialog-head">
        <div class="ui-dialog-copy">
          <span class="eyebrow">${esc(config.eyebrow)}</span>
          <h2 class="ui-dialog-title" id="fin-dialogo-titulo">${esc(config.title)}</h2>
          <p class="ui-dialog-description" id="fin-dialogo-descripcion">${esc(config.description)}</p>
        </div>
        <button type="button" class="btn-icon" data-fin-action="dialogo-cerrar" aria-label="${esc(mfTraducir("fin.dialogo.cerrar"))}">${icon("close", 'class="fin-icono"')}</button>
      </header>
      <div class="ui-dialog-body fin-dialogo-body">${config.content}</div>
    </div>
  </dialog>`;
}

function mfMontarDialogo() {
  const host = document.getElementById("fin-dialog-host");
  if (!host) return;
  const debeAbrir = Boolean(mfEstado.dialogo?.tipo);
  if (!debeAbrir) {
    const abierto = document.getElementById("fin-dialogo");
    if (abierto?.open) {
      mfEstado.dialogo = null;
      try { abierto.close(); } catch { /* ya estaba cerrado */ }
    }
    host.innerHTML = "";
    return;
  }

  const anterior = document.getElementById("fin-dialogo");
  if (anterior) {
    anterior.dataset.finDescartado = "true";
    try { if (anterior.open) anterior.close(); } catch { /* ya estaba cerrado */ }
  }
  host.innerHTML = mfDialogoHtml();
  const dialog = document.getElementById("fin-dialogo");
  if (!dialog) return;

  dialog.addEventListener("cancel", (evento) => {
    evento.preventDefault();
    mfCerrarDialogo();
  });
  dialog.addEventListener("close", () => {
    // Si el nodo ya no es el diálogo activo, el evento pertenece al
    // diálogo anterior que estamos reemplazando y no debe cerrar el nuevo.
    if (dialog.dataset.finDescartado === "true") return;
    if (dialog !== document.getElementById("fin-dialogo")) return;
    if (!mfEstado.dialogo) return;
    mfCerrarDialogo();
  });
  dialog.addEventListener("click", (evento) => {
    if (evento.target === dialog) mfCerrarDialogo();
  });

  if (!dialog.open) {
    try { dialog.showModal(); } catch { /* navegador sin soporte modal */ }
  }
  const foco = dialog.querySelector("[data-fin-dialog-focus]");
  if (foco) requestAnimationFrame(() => foco.focus({ preventScroll: true }));
}

/** Guarda una referencia lógica al control de origen, no el nodo que será reemplazado. */
function mfCapturarRetornoDialogo(elemento) {
  const accion = String(elemento?.dataset?.finAction || "");
  if (!accion) return;
  mfEstado.dialogoRetorno = {
    accion,
    id: String(elemento?.dataset?.id || ""),
    tipo: String(elemento?.dataset?.tipo || ""),
    tab: String(mfEstado?.tab || ""),
  };
}

/** Devuelve el foco a un control equivalente después de cerrar o guardar. */
function mfRestaurarFocoDialogo(descriptor) {
  let destino = null;
  if (descriptor?.accion) {
    const candidatos = [...document.querySelectorAll("[data-fin-action]")].filter((elemento) => (
      elemento.dataset.finAction === descriptor.accion
      && (!descriptor.id || String(elemento.dataset.id || "") === descriptor.id)
      && (!descriptor.tipo || String(elemento.dataset.tipo || "") === descriptor.tipo)
    ));
    destino = candidatos.find((elemento) => elemento.getClientRects().length > 0) || candidatos[0] || null;
  }
  if (!destino && descriptor?.tab) {
    destino = document.querySelector(`[data-fin-tab="${descriptor.tab}"]`);
  }
  if (!destino) destino = document.getElementById("fin-panel");
  if (!destino || typeof destino.focus !== "function") return;
  requestAnimationFrame(() => destino.focus({ preventScroll: true }));
}

function mfAbrirDialogo(tipo, opciones = {}) {
  if (!tipo) return;
  if (!mfEstado.dialogoRetorno) mfCapturarRetornoDialogo(document.activeElement);
  mfEstado.dialogo = { tipo, ...opciones };
  if (tipo === "aporte") mfEstado.aporteMeta = opciones.metaId || mfEstado.aporteMeta;
  if (tipo === "aporte") mfEstado.aporteTipo = opciones.aporteTipo || mfEstado.aporteTipo || "aporte";
  mfPintar();
}

function mfCerrarDialogo() {
  const dialog = document.getElementById("fin-dialogo");
  const retorno = mfEstado.dialogoRetorno;
  mfEstado.dialogo = null;
  mfEstado.dialogoRetorno = null;
  mfEstado.aporteMeta = null;
  mfEstado.categoriaEditando = null;
  if (dialog?.open) {
    dialog.dataset.finDescartado = "true";
    try { dialog.close(); } catch { /* ya estaba cerrado */ }
  }
  mfPintar();
  mfRestaurarFocoDialogo(retorno);
}

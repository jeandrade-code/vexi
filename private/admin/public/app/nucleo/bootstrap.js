// ==================================================================
// VEXI — arranque de la interfaz
// ==================================================================

let _atajosTecladoIniciado = false;

function iniciarAtajosTeclado() {
    if (_atajosTecladoIniciado) return;
    const motor = window.AtajosTeclado;
    if (!motor || typeof motor.iniciar !== "function") return;
    try {
        motor.iniciar();
        _atajosTecladoIniciado = true;
    } catch (error) {
        console.warn(t("atajos.error.ejecucion", {
            accion: t("atajos.titulo"),
            error: error?.message || String(error),
        }));
    }
}

(async function arrancar() {
    await cargarIdentidad();

    const sel = document.getElementById("cfg-lang-select");
    if (sel) sel.value = currentLang;

    try {
        const r = await fetch("/api/setup/estado", { cache: "no-store" });
        const data = await r.json();
        if (!data.dbExiste) {
            await mostrarWizard();
            return;
        }
    } catch (e) {
        console.warn(t("bootstrap.estado_bd_error", { err: e.message }));
    }

    if (typeof restaurarSeccionActual === "function") restaurarSeccionActual();
    iniciarAtajosTeclado();
    render_nav();
    cargarSeccion();
    if (typeof notifAbrirDesdeUrl === "function") await notifAbrirDesdeUrl();

    // El tour de Inicio sólo puede arrancar en Inicio: lanzarlo desde otra
    // página obligaba al motor a navegar y rompía el recorrido de esa página.
    if (window.VexiOnboarding && seccionActual === 'inicio') {
        VexiOnboarding.autoStart('inicio');
    }
})();

// ==================================================================
// WIZARD DE SETUP
// ==================================================================
async function mostrarWizard() {
    const screen = document.getElementById("setup-screen");
    if (!screen) return;
    screen.style.display = "flex";
    // Mientras el asistente está visible, el panel de fondo no debe exponer
    // su propio h1 ni recibir Tab: sería un segundo documento accesible.
    const shell = document.getElementById("app-shell");
    if (shell) {
        shell.inert = true;
        shell.setAttribute("aria-hidden", "true");
    }

    const estado = {
        paso: 0,
        catalogo: null,
        acciones: new Set(),
        accionesCustom: [],
        plugins: new Set(),
        prompts: new Set(),
        // NUEVO: { nombre: { es: "...", en: "..." } }
        promptsContenido: {},
        idioma: localStorage.getItem("vexi-lang") || "es",
        autostart: "core",
        moneda: "COP",
        onboardingMode: "normal",
        extrasAvanzados: false,
    };

    try {
        const r = await fetch("/api/setup/catalogo-completo");
        if (!r.ok) throw new Error("HTTP " + r.status);
        estado.catalogo = await r.json();
    } catch (e) {
        estado.catalogo = {
            acciones: [], plugins: [], prompts: [],
            idiomas: [
                { id: "es", nombre: t("wz.idioma.es"), default: true },
                { id: "en", nombre: t("wz.idioma.en"), default: false },
            ],
            autostart: [{ id: "core", nombre: t("wz.autostart.core"), hint: t("wz.autostart.core_hint"), default: true }],
            onboarding: [{ id: "normal", default: true }, { id: "avanzado", default: false }],
        };
    }

    if (!estado.catalogo.idiomas.some(i => i.id === estado.idioma)) {
        estado.idioma = "es";
    }
    const monedasCatalogo = estado.catalogo.monedas || [];
    if (monedasCatalogo.length && !monedasCatalogo.some(m => m.codigo === estado.moneda)) {
        estado.moneda = monedasCatalogo.find(m => m.default)?.codigo || "COP";
    }

    for (const grupo of estado.catalogo.acciones || []) {
        for (const item of grupo.items) if (item.default) estado.acciones.add(item.id);
    }
    for (const p of estado.catalogo.plugins || []) {
        if (p.default) estado.plugins.add(p.id);
    }
    // CAMBIO: contenido multiidioma por prompt
    for (const p of estado.catalogo.prompts || []) {
        if (p.default) estado.prompts.add(p.id);
        estado.promptsContenido[p.id] = _contenidoDefaultPrompt(p);
    }
    const autostartDefault = (estado.catalogo.autostart || []).find(a => a.default);
    if (autostartDefault) estado.autostart = autostartDefault.id;
    const onboardingDefault = (estado.catalogo.onboarding || []).find(o => o.default);
    if (onboardingDefault && ["normal", "avanzado"].includes(onboardingDefault.id)) {
        estado.onboardingMode = onboardingDefault.id;
    }
    localStorage.setItem("vexi-onboarding-mode", estado.onboardingMode);

    // Helper: contenido default de un prompt (compatible legacy + multiidioma)
    function _contenidoDefaultPrompt(p) {
        if (p.contenidoI18n && typeof p.contenidoI18n === "object") {
            return {
                es: p.contenidoI18n.es || "",
                en: p.contenidoI18n.en || "",
            };
        }
        // Legacy: contenido era un solo string (solo español)
        return { es: p.contenido || "", en: "" };
    }

    // --- SELECTOR DE IDIOMA EN EL PASO 1 ---
    const selectIdioma = document.getElementById("wz-select-idioma");
    if (selectIdioma) {
        const idiomasDisp = estado.catalogo.idiomas || [
            { id: "es", nombre: t("wz.idioma.es") }, { id: "en", nombre: t("wz.idioma.en") }
        ];
        selectIdioma.innerHTML = idiomasDisp.map(i => 
            `<option value="${i.id}" ${estado.idioma === i.id ? "selected" : ""}>${i.id === "es" ? "🇪🇸 " : i.id === "en" ? "🇺🇸 " : ""}${escapeHtml(i.nombre)}</option>`
        ).join("");

        selectIdioma.addEventListener("change", async (e) => {
            const nuevoLang = e.target.value;
            estado.idioma = nuevoLang;
            currentLang = nuevoLang;
            document.documentElement.setAttribute("lang", nuevoLang);
            localStorage.setItem("vexi-lang", nuevoLang);

            // cargar el diccionario ANTES de traducir.
            // Sin esto, t() cae al fallback "es" y no se ve cambio.
            try {
                if (typeof i18nListo !== "undefined") await i18nListo;
                if (typeof cargarIdioma === "function") await cargarIdioma(nuevoLang);
            } catch (err) {
                console.warn(t("bootstrap.idioma_error"), nuevoLang, err);
            }

            // Re-traducir [data-i18n] (con soporte para data-i18n-html).
            const NOMBRE_DEFAULT = "Vexi";
            screen.querySelectorAll("[data-i18n]").forEach(el => {
                const key = el.getAttribute("data-i18n");
                const val = t(key, { nombre: NOMBRE_DEFAULT });   // ← param
                if (el.tagName === "INPUT" && el.hasAttribute("placeholder")) {
                    el.placeholder = val;
                } else if (el.getAttribute("data-i18n-html") === "1") {
                    el.innerHTML = val;
                } else {
                    el.textContent = val;
                }
            });

            // Re-render dinámico (los nombres los resuelve t() con currentLang).
            actualizarTextosWizard();
            renderListaAcciones();
            renderListaPlugins();
            renderListaPrompts();
            renderAutostart();
            renderOnboarding();
            irA(estado.paso);
        });
    }

    // --- SELECTOR DE MONEDA EN EL PASO DE PREFERENCIAS ---
    const selectMoneda = document.getElementById("wz-select-moneda");
    if (selectMoneda) {
        const opcionesMoneda = monedasCatalogo.length
            ? monedasCatalogo
            : [{ codigo: "COP", nombre: "Peso colombiano" }];
        selectMoneda.innerHTML = opcionesMoneda.map(m =>
            `<option value="${escapeHtml(m.codigo)}"${estado.moneda === m.codigo ? " selected" : ""}>${escapeHtml(m.codigo)} — ${escapeHtml(m.nombre)}</option>`
        ).join("");
        selectMoneda.addEventListener("change", (e) => { estado.moneda = e.target.value; });
    }

    function actualizarTextosWizard() {
        const NOMBRE_DEFAULT = "Vexi";
        const h1Bienvenida = screen.querySelector('[data-pantalla="0"] .setup-title');
        if (h1Bienvenida) h1Bienvenida.textContent = t("wz.titulo", { nombre: NOMBRE_DEFAULT });
        const ledeBienvenida = screen.querySelector('[data-pantalla="0"] .setup-lede');
        if (ledeBienvenida) ledeBienvenida.textContent = t("wz.lede");
        
        const listaItems = screen.querySelectorAll('[data-pantalla="0"] .setup-lista-item span');
        if (listaItems[0]) listaItems[0].textContent = t("wz.item.acciones");
        if (listaItems[1]) listaItems[1].textContent = t("wz.item.plugins");
        if (listaItems[2]) listaItems[2].textContent = t("wz.item.prompts");
        if (listaItems[3]) listaItems[3].textContent = t("wz.item.preferencias");
        if (listaItems[4]) listaItems[4].textContent = t("wz.item.todo_modificable");

        const pasosNombres = screen.querySelectorAll(".wz-paso em");
        if (pasosNombres[0]) pasosNombres[0].textContent = t("wz.paso.inicio");
        if (pasosNombres[1]) pasosNombres[1].textContent = t("wz.paso.acciones");
        if (pasosNombres[2]) pasosNombres[2].textContent = t("wz.paso.plugins");
        if (pasosNombres[3]) pasosNombres[3].textContent = t("wz.paso.prompts");
        if (pasosNombres[4]) pasosNombres[4].textContent = t("wz.paso.preferencias");

        const h2Acciones = screen.querySelector('[data-pantalla="1"] .wz-titulo');
        if (h2Acciones) h2Acciones.textContent = t("wz.acciones_titulo");
        const ledeAcciones = screen.querySelector('[data-pantalla="1"] .wz-lede');
        if (ledeAcciones) ledeAcciones.textContent = t("wz.acciones_lede");

        const h2Plugins = screen.querySelector('[data-pantalla="2"] .wz-titulo');
        if (h2Plugins) h2Plugins.textContent = t("wz.plugins_titulo");
        const ledePlugins = screen.querySelector('[data-pantalla="2"] .wz-lede');
        if (ledePlugins) ledePlugins.textContent = t("wz.plugins_lede");

        const h2Prompts = screen.querySelector('[data-pantalla="3"] .wz-titulo');
        if (h2Prompts) h2Prompts.textContent = t("wz.prompts_titulo");
        const ledePrompts = screen.querySelector('[data-pantalla="3"] .wz-lede');
        if (ledePrompts) ledePrompts.innerHTML = t("wz.prompts_lede");

        const h2Prefs = screen.querySelector('[data-pantalla="4"] .wz-titulo');
        if (h2Prefs) h2Prefs.textContent = t("wz.preferencias_titulo");
        const ledePrefs = screen.querySelector('[data-pantalla="4"] .wz-lede');
        if (ledePrefs) ledePrefs.textContent = t("wz.preferencias_lede");

        const labelAutostart = screen.querySelector('[data-pantalla="4"] .wz-grupo:nth-child(1) .wz-grupo-titulo');
        if (labelAutostart) labelAutostart.textContent = t("wz.autostart");

        const btnTodoAcc = screen.querySelector('[data-accion="todo-acc"]');
        if (btnTodoAcc) btnTodoAcc.textContent = t("wz.seleccionar_todo");
        const btnNadaAcc = screen.querySelector('[data-accion="nada-acc"]');
        if (btnNadaAcc) btnNadaAcc.textContent = t("wz.deseleccionar_todo");
        const btnTodoPlg = screen.querySelector('[data-accion="todo-plg"]');
        if (btnTodoPlg) btnTodoPlg.textContent = t("wz.seleccionar_todo");
        const btnNadaPlg = screen.querySelector('[data-accion="nada-plg"]');
        if (btnNadaPlg) btnNadaPlg.textContent = t("wz.deseleccionar_todo");

        const btnAtras = screen.querySelector("#wz-atras");
        const btnDefaults = screen.querySelector("#wz-defaults");
        if (btnAtras) btnAtras.textContent = t("wz.btn_atras");
        if (btnDefaults) btnDefaults.textContent = t("wz.btn_defaults");
    }

    actualizarTextosWizard();

    const btnAtras = screen.querySelector("#wz-atras");
    const btnSig = screen.querySelector("#wz-siguiente");
    const btnDefaults = screen.querySelector("#wz-defaults");
    const detalle = screen.querySelector("#setup-detalle");

    renderListaAcciones();
    renderListaPlugins();
    renderListaPrompts();
    renderAutostart();
    renderOnboarding();

    function renderListaAcciones() {
        const cont = screen.querySelector("#wz-acciones");
        cont.innerHTML = "";
        const textoCatalogo = (objeto, clave, campo) =>
            objeto[`${campo}_i18n`] ? t(objeto[`${campo}_i18n`]) : (objeto[campo] || "");

        for (const grupo of estado.catalogo.acciones || []) {
            const titulo = document.createElement("div");
            titulo.className = "wz-grupo-titulo-wz";
            titulo.textContent = textoCatalogo(grupo, "grupo", "grupo");
            cont.appendChild(titulo);

            for (const item of grupo.items) {
                const label = document.createElement("label");
                label.className = "wz-item";
                const checked = estado.acciones.has(item.id) ? "checked" : "";
                label.innerHTML = `
                    <input type="checkbox" data-id="${item.id}" ${checked}>
                    <div class="wz-item-texto">
                        <div class="wz-item-nombre">${escapeHtml(textoCatalogo(item, "nombre", "nombre"))}</div>
                        <div class="wz-item-desc">${escapeHtml(textoCatalogo(item, "descripcion", "descripcion"))}</div>
                    </div>
                `;
                const cb = label.querySelector("input");
                cb.addEventListener("change", () => {
                    if (cb.checked) estado.acciones.add(item.id);
                    else estado.acciones.delete(item.id);
                });
                cont.appendChild(label);
            }
        }

        if (estado.accionesCustom.length > 0) {
            const tituloCustom = document.createElement("div");
            tituloCustom.className = "wz-grupo-titulo-wz";
            tituloCustom.textContent = t("wz.custom.titulo");
            cont.appendChild(tituloCustom);

            estado.accionesCustom.forEach((acc, idx) => {
                const card = document.createElement("div");
                card.className = "wz-custom-card";
                card.innerHTML = `
                    <div class="wz-custom-card-info">
                        <div class="wz-item-nombre">
                            ${escapeHtml(acc.nombre_display || acc.nombre_accion)}
                            <span class="wz-tag-custom">${t("wz.custom.tag")}</span>
                        </div>
                        <div class="wz-item-desc"><span class="mono">${escapeHtml(acc.comando)}</span></div>
                        <div class="wz-item-desc wz-custom-card-examples">
                            ${acc.frases_ejemplo.slice(0, 2).map(f => `"${escapeHtml(f)}"`).join(" · ")}
                            ${acc.frases_ejemplo.length > 2 ? ` · +${acc.frases_ejemplo.length - 2}` : ""}
                        </div>
                    </div>
                    <button type="button" class="btn-icon wz-custom-card-del" aria-label="${t("ui.eliminar")}">×</button>
                `;
                card.querySelector(".wz-custom-card-del").addEventListener("click", () => {
                    estado.accionesCustom.splice(idx, 1);
                    renderListaAcciones();
                });
                cont.appendChild(card);
            });
        }

        const bloqueAdd = document.createElement("div");
        bloqueAdd.className = "wz-custom-add-block";
        bloqueAdd.innerHTML = `
            <button type="button" class="wz-btn-agregar" id="wz-btn-add-custom">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>
                ${t("wz.custom.agregar")}
            </button>

            <div class="wz-custom-form" id="wz-custom-form" hidden>
                <div class="wz-custom-form-title">${t("wz.custom.nueva")}</div>

                <div class="wz-custom-form-row two-col">
                    <label>
                        <span>${t("wz.custom.nombre_id")}</span>
                        <input type="text" class="input mono" id="wz-custom-nombre" placeholder="abrir_spotify" autocomplete="off" />
                        <small>${t("wz.custom.nombre_id_hint")}</small>
                    </label>
                    <label>
                        <span>${t("wz.custom.categoria")}</span>
                        <input type="text" class="input" id="wz-custom-categoria" placeholder="${t("wz.custom.categoria.ph")}" />
                        <small>${t("wz.custom.categoria_hint")}</small>
                    </label>
                </div>

                <div class="wz-custom-form-row two-col">
                    <label>
                        <span>${t("wz.custom.nombre_visible")}</span>
                        <input type="text" class="input" id="wz-custom-display" placeholder="${t("wz.custom.display.ph")}" />
                        <small>${t("wz.custom.nombre_visible_hint")}</small>
                    </label>
                    <label>
                        <span>${t("wz.custom.tipo")}</span>
                        <select class="input" id="wz-custom-tipo" name="tipo">
                            <option value="abrir">${t("wz.custom.tipo_abrir")}</option>
                            <option value="cerrar">${t("wz.custom.tipo_cerrar")}</option>
                            <option value="especial">${t("wz.custom.tipo_especial")}</option>
                        </select>
                        <small>${t("wz.custom.tipo_hint")}</small>
                    </label>
                </div>

                <div class="wz-custom-form-row">
                    <label>
                        <span>${t("wz.custom.comando")}</span>
                        <input type="text" class="input mono" id="wz-custom-comando" placeholder="${t("wz.custom.comando.ph")}" autocomplete="off" />
                        <small>${t("wz.custom.comando_hint")}</small>
                    </label>
                </div>

                <div class="wz-custom-form-row">
                    <label>
                        <span>${t("wz.custom.frases")}</span>
                        <textarea class="input" id="wz-custom-frases" rows="3" placeholder="${t("wz.custom.frases.ph").replace(/\n/g, "&#10;")}"></textarea>
                        <small>${t("wz.custom.frases_hint")}</small>
                    </label>
                </div>

                <div class="wz-custom-form-row">
                    <label>
                        <span>${t("wz.custom.confirm")}</span>
                        <input type="text" class="input" id="wz-custom-confirm" placeholder="${t("wz.custom.confirm.ph")}" />
                        <small>${t("wz.custom.confirm_hint")}</small>
                    </label>
                </div>

                <div class="wz-custom-form-error" id="wz-custom-error" hidden></div>

                <div class="wz-custom-form-actions">
                    <button type="button" class="wz-btn wz-btn-secundario" id="wz-custom-cancelar">${t("wz.custom.cancelar")}</button>
                    <button type="button" class="wz-btn wz-btn-primario" id="wz-custom-guardar">${t("wz.custom.guardar")}</button>
                </div>
            </div>
        `;
        cont.appendChild(bloqueAdd);

        const btnAdd = cont.querySelector("#wz-btn-add-custom");
        const form = cont.querySelector("#wz-custom-form");
        const err = cont.querySelector("#wz-custom-error");

        btnAdd.addEventListener("click", () => {
            form.hidden = !form.hidden;
            btnAdd.hidden = !form.hidden;
            if (!form.hidden) cont.querySelector("#wz-custom-nombre").focus();
        });

        cont.querySelector("#wz-custom-cancelar").addEventListener("click", () => {
            form.hidden = true;
            btnAdd.hidden = false;
            limpiarFormCustom();
        });

        cont.querySelector("#wz-custom-guardar").addEventListener("click", () => {
            const nombre = cont.querySelector("#wz-custom-nombre").value.trim().toLowerCase();
            const display = cont.querySelector("#wz-custom-display").value.trim();
            const categoria = cont.querySelector("#wz-custom-categoria").value.trim();
            const tipo = cont.querySelector("#wz-custom-tipo").value;
            const comando = cont.querySelector("#wz-custom-comando").value.trim();
            const frasesTxt = cont.querySelector("#wz-custom-frases").value;
            const confirmacion = cont.querySelector("#wz-custom-confirm").value.trim();

            const errores = [];
            if (!nombre) errores.push(t("wz.custom.err_nombre_obligatorio"));
            else if (!/^[a-z][a-z0-9_]{1,60}$/.test(nombre)) errores.push(t("wz.custom.err_nombre_formato"));
            if (estado.accionesCustom.some(a => a.nombre_accion === nombre)) errores.push(t("wz.custom.err_nombre_duplicado", { nombre }));
            if (accionDelCatalogo(nombre)) errores.push(t("wz.custom.err_nombre_catalogo", { nombre }));
            if (!comando) errores.push(t("wz.custom.err_comando_obligatorio"));
            const frases = frasesTxt.split("\n").map(l => l.trim()).filter(Boolean);
            if (frases.length === 0) errores.push(t("wz.custom.err_frases_obligatorias"));

            if (errores.length) {
                err.hidden = false;
                err.innerHTML = errores.map(e => "• " + escapeHtml(e)).join("<br>");
                return;
            }
            err.hidden = true;

            estado.accionesCustom.push({
                nombre_accion: nombre,
                nombre_display: display || nombre,
                categoria: categoria || t("wz.custom.categoria_default"),
                tipo,
                comando,
                frases_ejemplo: frases,
                confirmacion_voz: confirmacion || t("wz.custom.confirm_default"),
            });

            renderListaAcciones();
        });

        function limpiarFormCustom() {
            ["#wz-custom-nombre", "#wz-custom-display", "#wz-custom-categoria", "#wz-custom-comando", "#wz-custom-frases", "#wz-custom-confirm"]
                .forEach(sel => { const el = cont.querySelector(sel); if (el) el.value = ""; });
            cont.querySelector("#wz-custom-tipo").value = "abrir";
            cont.querySelector("#wz-custom-error").hidden = true;
        }
    }

    function accionDelCatalogo(nombre) {
        for (const grupo of estado.catalogo.acciones || []) {
            for (const item of grupo.items) if (item.id === nombre) return true;
        }
        if (nombre.startsWith("cerrar_")) {
            const abrirId = nombre.replace("cerrar_", "abrir_");
            for (const grupo of estado.catalogo.acciones || []) {
                for (const item of grupo.items) if (item.id === abrirId) return true;
            }
        }
        return false;
    }

    function renderListaPlugins() {
        const cont = screen.querySelector("#wz-plugins");
        cont.innerHTML = "";
        for (const p of estado.catalogo.plugins || []) {
            const label = document.createElement("label");
            label.className = "wz-item";
            const checked = estado.plugins.has(p.id) ? "checked" : "";
            label.innerHTML = `
                <input type="checkbox" data-id="${p.id}" ${checked}>
                <div class="wz-item-texto">
                    <div class="wz-item-nombre">${escapeHtml(p.nombre)}</div>
                    <div class="wz-item-desc">${escapeHtml(p.descripcion || "")}</div>
                </div>
            `;
            const cb = label.querySelector("input");
            cb.addEventListener("change", () => {
                if (cb.checked) estado.plugins.add(p.id);
                else estado.plugins.delete(p.id);
            });
            cont.appendChild(label);
        }
    }

    // ─── CAMBIO: prompts con tabs ES/EN ───
    function renderListaPrompts() {
        const cont = screen.querySelector("#wz-prompts");
        cont.innerHTML = "";

        for (const p of estado.catalogo.prompts || []) {
            const seleccionado = estado.prompts.has(p.id);

            // Contenido multiidioma del estado
            if (!estado.promptsContenido[p.id]) {
                estado.promptsContenido[p.id] = _contenidoDefaultPrompt(p);
            }
            const contenido = estado.promptsContenido[p.id];
            const idiomaActivo = estado.idioma === "en" ? "en" : "es";
            const altura = p.altura || 100;

            const wrapper = document.createElement("div");
            wrapper.className = "wz-prompt";
            wrapper.dataset.id = p.id;

            wrapper.innerHTML = `
                <div class="wz-prompt-head ${p.bloqueado ? "wz-item-bloqueado" : ""}">
                    <input type="checkbox" data-id="${p.id}" aria-label="${escapeHtml(tDB("prompts.meta." + p.id + ".t", p.nombre))}" ${seleccionado ? "checked" : ""} ${p.bloqueado ? "disabled" : ""}>
                    <div class="wz-prompt-info">
                        <div class="wz-prompt-nombre">
                            ${escapeHtml(tDB("prompts.meta." + p.id + ".t", p.nombre))}
                            ${p.bloqueado ? `<span class="wz-tag-requerido">${t("wz.requerido")}</span>` : ''}
                        </div>
                        <div class="wz-prompt-desc">${escapeHtml(tDB("prompts.meta." + p.id + ".h", p.descripcion || ""))}</div>
                    </div>
                    <div class="wz-prompt-lang-tabs">
                        <button type="button" class="wz-prompt-lang-tab ${idiomaActivo === 'es' ? 'active' : ''}" data-lang="es" aria-pressed="${idiomaActivo === 'es'}">ES</button>
                        <button type="button" class="wz-prompt-lang-tab ${idiomaActivo === 'en' ? 'active' : ''}" data-lang="en" aria-pressed="${idiomaActivo === 'en'}">EN</button>
                    </div>
                </div>
                <div class="wz-prompt-textarea-wrapper"${seleccionado ? "" : " hidden"}>
                    <div class="wz-prompt-lang-content ${idiomaActivo === 'es' ? 'active' : ''}" data-lang="es">
                        <textarea class="wz-prompt-textarea" data-idioma="es" spellcheck="false"
                            placeholder="${escapeHtml(tDB("wz.prompt.ph_es", p.ejemplo || ""))}">${escapeHtml(contenido.es || "")}</textarea>
                    </div>
                    <div class="wz-prompt-lang-content ${idiomaActivo === 'en' ? 'active' : ''}" data-lang="en">
                        <textarea class="wz-prompt-textarea" data-idioma="en" spellcheck="false"
                            placeholder="${escapeHtml(tDB("wz.prompt.ph_en", p.ejemploEn || p.ejemplo || ""))}">${escapeHtml(contenido.en || "")}</textarea>
                    </div>
                </div>
            `;

            // La altura es un dato del catálogo, no un token de diseño. Se
            // aplica como dimensión lógica para conservar el tamaño previsto.
            const textarea = wrapper.querySelector(".wz-prompt-textarea");
            if (textarea) textarea.style.blockSize = `${altura}px`;

            // Checkbox
            if (!p.bloqueado) {
                const cb = wrapper.querySelector("input[type=checkbox]");
                cb.addEventListener("change", () => {
                    if (cb.checked) estado.prompts.add(p.id);
                    else estado.prompts.delete(p.id);
                    const wrapperContent = wrapper.querySelector(".wz-prompt-textarea-wrapper");
                    wrapperContent.hidden = !cb.checked;
                });
            }

            // Tabs
            wrapper.querySelectorAll(".wz-prompt-lang-tab").forEach(tab => {
                tab.addEventListener("click", (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const lang = tab.dataset.lang;
                    wrapper.querySelectorAll(".wz-prompt-lang-tab").forEach(t => {
                        const active = t.dataset.lang === lang;
                        t.classList.toggle("active", active);
                        t.setAttribute("aria-pressed", String(active));
                    });
                    wrapper.querySelectorAll(".wz-prompt-lang-content").forEach(c => {
                        c.classList.toggle("active", c.dataset.lang === lang);
                    });
                });
            });

            // Textareas: guardar en estado al tipear
            wrapper.querySelectorAll(".wz-prompt-textarea").forEach(ta => {
                ta.addEventListener("input", () => {
                    const lang = ta.dataset.idioma;
                    estado.promptsContenido[p.id][lang] = ta.value;
                });
            });

            // Ocultar si no está seleccionado
            if (!p.bloqueado && !seleccionado) {
                wrapper.querySelector(".wz-prompt-textarea-wrapper").hidden = true;
            }

            cont.appendChild(wrapper);
        }
    }

    function renderAutostart() {
        const cont = screen.querySelector("#wz-autostart");
        cont.innerHTML = "";
        for (const a of estado.catalogo.autostart || []) {
            const label = document.createElement("label");
            const checked = estado.autostart === a.id ? "checked" : "";
            label.innerHTML = `
                <input type="radio" name="wz-autostart" value="${a.id}" ${checked}>
                <div class="wz-item-texto">
                    <div class="wz-item-nombre">${escapeHtml(a.nombre)}</div>
                    <div class="wz-item-desc">${escapeHtml(a.hint || "")}</div>
                </div>
            `;
            const rb = label.querySelector("input");
            rb.addEventListener("change", () => { estado.autostart = a.id; });
            cont.appendChild(label);
        }
    }

    // El modo avanzado no cambia la seguridad: sólo preselecciona las
    // opciones que el recorrido detallado da por supuestas.
    const EXTRAS_AVANZADOS = {
        acciones: ["abrir_vscode", "abrir_teams"],
        plugins: ["control-pc"],
        autostart: "core_voz",
    };

    function aplicarModoOnboarding(modo) {
        if (!["normal", "avanzado"].includes(modo)) return;
        estado.onboardingMode = modo;
        localStorage.setItem("vexi-onboarding-mode", modo);
        if (window.VexiOnboarding && typeof window.VexiOnboarding.setModo === "function") {
            window.VexiOnboarding.setModo(modo, true);
        }
        if (modo === "avanzado" && !estado.extrasAvanzados) {
            EXTRAS_AVANZADOS.acciones.forEach(id => estado.acciones.add(id));
            EXTRAS_AVANZADOS.plugins.forEach(id => estado.plugins.add(id));
            estado.autostart = EXTRAS_AVANZADOS.autostart;
            estado.extrasAvanzados = true;
        } else if (modo === "normal" && estado.extrasAvanzados) {
            EXTRAS_AVANZADOS.acciones.forEach(id => estado.acciones.delete(id));
            EXTRAS_AVANZADOS.plugins.forEach(id => estado.plugins.delete(id));
            estado.autostart = (estado.catalogo.autostart || []).find(a => a.default)?.id || "core";
            estado.extrasAvanzados = false;
        }
        renderListaAcciones();
        renderListaPlugins();
        renderAutostart();
        renderOnboarding();
    }

    function renderOnboarding() {
        const cont = screen.querySelector("#wz-onboarding");
        if (!cont) return;
        cont.querySelectorAll("input").forEach((input) => {
            input.checked = input.value === estado.onboardingMode;
            if (!input.dataset.listener) {
                input.dataset.listener = "1";
                input.addEventListener("change", () => aplicarModoOnboarding(input.value));
            }
        });
    }

    function irA(paso) {
        const anterior = estado.paso;
        estado.paso = paso;
        const pantallas = screen.querySelectorAll(".wz-pantalla");
        const pasos = screen.querySelectorAll(".wz-paso");
        
        pantallas.forEach(p => { p.hidden = parseInt(p.getAttribute("data-pantalla"), 10) !== paso; });
        pasos.forEach(p => {
            const n = parseInt(p.getAttribute("data-paso"), 10);
            p.classList.toggle("activo", n === paso);
            p.classList.toggle("hecho", n < paso);
            if (n === paso) p.setAttribute("aria-current", "step");
            else p.removeAttribute("aria-current");
        });

        // El foco sigue al cambio de paso: los lectores de pantalla anuncian
        // el nuevo encabezado en vez de quedarse en el botón "Continuar".
        if (paso !== anterior && paso < 5) {
            const pantalla = screen.querySelector(`.wz-pantalla[data-pantalla="${paso}"]`);
            const titular = pantalla && (pantalla.querySelector(".wz-titulo") || pantalla.querySelector(".setup-title"));
            if (titular) {
                titular.setAttribute("tabindex", "-1");
                titular.focus({ preventScroll: true });
            }
        }

        btnAtras.disabled = paso === 0 || paso === 5;
        btnDefaults.style.visibility = paso === 5 ? "hidden" : "";

        btnSig.style.display = "";
        if (paso === 0) btnSig.textContent = t("wz.btn_empezar");
        else if (paso >= 1 && paso <= 3) btnSig.textContent = t("wz.btn_continuar");
        else if (paso === 4) btnSig.textContent = t("wz.btn_crear");
        else btnSig.style.display = "none";
    }

    btnAtras.addEventListener("click", () => { if (estado.paso > 0 && estado.paso < 5) irA(estado.paso - 1); });
    btnSig.addEventListener("click", async () => {
        if (estado.paso < 4) { irA(estado.paso + 1); return; }
        await crearBaseDeDatos();
    });

    btnDefaults.addEventListener("click", () => {
        estado.acciones.clear();
        estado.plugins.clear();
        estado.prompts.clear();
        estado.promptsContenido = {};
        estado.accionesCustom = [];

        for (const grupo of estado.catalogo.acciones || []) {
            for (const item of grupo.items) if (item.default) estado.acciones.add(item.id);
        }
        for (const p of estado.catalogo.plugins || []) if (p.default) estado.plugins.add(p.id);
        // CAMBIO: contenido multiidioma
        for (const p of estado.catalogo.prompts || []) {
            if (p.default) estado.prompts.add(p.id);
            estado.promptsContenido[p.id] = _contenidoDefaultPrompt(p);
        }
        const idiomaDefault = (estado.catalogo.idiomas || []).find(i => i.default);
        if (idiomaDefault) {
            estado.idioma = idiomaDefault.id;
            if (selectIdioma) selectIdioma.value = estado.idioma;
        }
        const autostartDefault = (estado.catalogo.autostart || []).find(a => a.default);
        if (autostartDefault) estado.autostart = autostartDefault.id;
        const monedaDefault = monedasCatalogo.find(m => m.default) || monedasCatalogo[0];
        estado.moneda = monedaDefault ? monedaDefault.codigo : "COP";
        if (selectMoneda) selectMoneda.value = estado.moneda;

        renderListaAcciones();
        renderListaPlugins();
        renderListaPrompts();
        estado.extrasAvanzados = false;
        aplicarModoOnboarding(onboardingDefault ? onboardingDefault.id : "normal");
        renderOnboarding();
        irA(4);
    });

    screen.querySelector('[data-accion="todo-acc"]').addEventListener("click", () => {
        for (const grupo of estado.catalogo.acciones || []) {
            for (const item of grupo.items) estado.acciones.add(item.id);
        }
        renderListaAcciones();
    });
    screen.querySelector('[data-accion="nada-acc"]').addEventListener("click", () => {
        estado.acciones.clear();
        renderListaAcciones();
    });
    screen.querySelector('[data-accion="todo-plg"]').addEventListener("click", () => {
        for (const p of estado.catalogo.plugins || []) estado.plugins.add(p.id);
        renderListaPlugins();
    });
    screen.querySelector('[data-accion="nada-plg"]').addEventListener("click", () => {
        estado.plugins.clear();
        renderListaPlugins();
    });

    async function crearBaseDeDatos() {
        irA(5);
        const titulo = screen.querySelector("#wz-creando-titulo");
        const sub = screen.querySelector("#wz-creando-sub");
        titulo.textContent = t("wz.creando_titulo");
        sub.textContent = t("wz.creando_sub");
        if (detalle) { detalle.style.display = "none"; detalle.textContent = ""; }

        const prevRetry = sub.parentElement.querySelector(".wz-btn-retry");
        if (prevRetry) prevRetry.remove();

        try {
            const r = await fetch("/api/setup/inicializar", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    acciones: Array.from(estado.acciones),
                    accionesCustom: estado.accionesCustom,
                    plugins: Array.from(estado.plugins),
                    prompts: Array.from(estado.prompts),
                    // CAMBIO: ahora es { nombre: { es, en } }
                    promptsContenido: estado.promptsContenido,
                    idioma: estado.idioma,
                    autostart: estado.autostart,
                    onboardingMode: estado.onboardingMode,
                    monedaPrincipal: estado.moneda,
                }),
            });
            const data = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);

            titulo.innerHTML = `${t("wz.exito_titulo")}
            <svg class="wz-success-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5.5-6.5"/></svg>`;
            sub.textContent = t("wz.exito_sub");
            setTimeout(() => location.reload(), 1500);
        } catch (e) {
            titulo.textContent = t("wz.error_titulo");
            sub.textContent = t("wz.error_sub");
            if (detalle) { detalle.style.display = "block"; detalle.textContent = t("error.generico", { err: e.message }); }

            const btnVolver = document.createElement("button");
            btnVolver.type = "button";
            btnVolver.className = "wz-btn wz-btn-secundario wz-btn-retry";
            btnVolver.textContent = t("wz.btn_volver");
            btnVolver.classList.add("wz-btn-retry");
            btnVolver.addEventListener("click", () => { btnVolver.remove(); irA(4); });
            sub.parentElement.appendChild(btnVolver);
        }
    }

    irA(0);

    function escapeHtml(s) {
        return String(s ?? "").replace(/[&<>"']/g, c => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
        }[c]));
    }
}
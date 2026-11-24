/*
 * ==============================================================================
 * VEXI — Tour guiado (onboarding) con multi-idioma
 * ==============================================================================
 * Motor adaptado a Vexi (Nordic Intellect).
 *
 * v4:
 *   - Tours para TODAS las secciones del panel.
 *   - startCurrentSection(): lanza el tour de la sección actual.
 *   - Botón "Ver tour" del sidebar usa data-tour-start="current".
 *   - Seguimiento continuo por RAF; el spotlight y el tooltip siguen al
 *     target mientras el usuario scrollea (ventana o contenedores internos).
 *   - Doble anillo (--card + --text) visible en light Y dark.
 *   - minSize=56 en el spotlight para targets chicos (iconos, pills).
 * ==============================================================================
 */
(function () {
    'use strict';

    var STORAGE_PREFIX = 'vexi-tour:';
    var MOBILE_QUERY = '(max-width: 767px), (max-height: 500px) and (max-width: 1024px)';
    var DEBUG = window.location.search.indexOf('debug-tour') !== -1;

    var SVG_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    var SVG_BACK  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>';
    var SVG_NEXT  = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14M12 5l7 7-7 7"/></svg>';

    function log() {
        if (!DEBUG) return;
        var args = Array.prototype.slice.call(arguments);
        args.unshift('[tour]');
        console.log.apply(console, args);
    }

    function isMobile() {
        try { return window.matchMedia(MOBILE_QUERY).matches; }
        catch (e) { return window.innerWidth <= 767; }
    }

    function isElementVisible(el) {
        if (!el) return false;
        return el.offsetWidth > 0 || el.offsetHeight > 0;
    }

    /* ================================================================== */
    /* TOURS                                                              */
    /* ================================================================== */
    var tours = {

        // ─── Dashboard principal ──────────────────────────────────────
        inicio: {
            section: 'inicio',
            waitFor: '#in-core',
            steps: [
                { target: null, titleKey: 'tour.inicio.welcome.title', bodyKey: 'tour.inicio.welcome.body' },
                { target: '#in-core-btn-iniciar', titleKey: 'tour.inicio.motor.title', bodyKey: 'tour.inicio.motor.body', position: 'top' },
                { target: '#global-status', titleKey: 'tour.inicio.status.title', bodyKey: 'tour.inicio.status.body', position: 'bottom' },
                { target: '#theme-toggle', titleKey: 'tour.inicio.tema.title', bodyKey: 'tour.inicio.tema.body', position: 'bottom' },
                {
                    target: '#nav', mobileTarget: '#btn-menu',
                    titleKey: 'tour.inicio.nav.title', bodyKey: 'tour.inicio.nav.body',
                    mobileBodyKey: 'tour.inicio.nav.bodyMobile', position: 'right',
                },
                {
                    target: '#btn-sidebar-configuracion', mobileTarget: '#btn-menu',
                    titleKey: 'tour.inicio.idioma.title', bodyKey: 'tour.inicio.idioma.body',
                    mobileBodyKey: 'tour.inicio.idioma.bodyMobile', position: 'right',
                },
                { target: '#in-core', titleKey: 'tour.inicio.core.title', bodyKey: 'tour.inicio.core.body', position: 'bottom' },
                { target: '#in-voz', titleKey: 'tour.inicio.voz.title', bodyKey: 'tour.inicio.voz.body', position: 'bottom' },
                { target: '#in-plugins-card', titleKey: 'tour.inicio.plugins.title', bodyKey: 'tour.inicio.plugins.body', position: 'top' },
                { target: '#in-acciones-tabla', titleKey: 'tour.inicio.acciones.title', bodyKey: 'tour.inicio.acciones.body', position: 'top' },
            ],
        },

        // ─── Servicios ───────────────────────────────────────────────
        servicios: {
            section: 'servicios',
            waitFor: '#servicios-lista',
            steps: [
                { target: null, titleKey: 'tour.servicios.welcome.title', bodyKey: 'tour.servicios.welcome.body' },
                { target: '#servicios-lista', titleKey: 'tour.servicios.lista.title', bodyKey: 'tour.servicios.lista.body', position: 'top' },
                { target: '#servicios-refresh-top', titleKey: 'tour.servicios.refresh.title', bodyKey: 'tour.servicios.refresh.body', position: 'bottom' },
            ],
        },

        // ─── Consola ─────────────────────────────────────────────────
        consola: {
            section: 'consola',
            waitFor: '#panel-actividad',
            steps: [
                { target: null, titleKey: 'tour.consola.welcome.title', bodyKey: 'tour.consola.welcome.body' },
                { target: '#panel-actividad', titleKey: 'tour.consola.actividad.title', bodyKey: 'tour.consola.actividad.body', position: 'right' },
                { target: '#btn-modo-json', titleKey: 'tour.consola.json.title', bodyKey: 'tour.consola.json.body', position: 'bottom' },
                { target: '#btn-modo-avanzado', titleKey: 'tour.consola.raw.title', bodyKey: 'tour.consola.raw.body', position: 'bottom' },
                { target: '#panel-probar', titleKey: 'tour.consola.probar.title', bodyKey: 'tour.consola.probar.body', position: 'left' },
                { target: '#probar-input', titleKey: 'tour.consola.input.title', bodyKey: 'tour.consola.input.body', position: 'top' },
                { target: '#btn-mic', titleKey: 'tour.consola.mic.title', bodyKey: 'tour.consola.mic.body', position: 'top' },
            ],
        },

        // ─── Chat con IA ─────────────────────────────────────────────
        chat: {
            section: 'chat',
            waitFor: '#chat-list',
            steps: [
                { target: null, titleKey: 'tour.chat.welcome.title', bodyKey: 'tour.chat.welcome.body' },
                { target: '#chat-btn-nuevo', titleKey: 'tour.chat.nuevo.title', bodyKey: 'tour.chat.nuevo.body', position: 'bottom' },
                { target: '#chat-search-input', titleKey: 'tour.chat.busqueda.title', bodyKey: 'tour.chat.busqueda.body', position: 'bottom' },
                { target: '#chat-list', titleKey: 'tour.chat.lista.title', bodyKey: 'tour.chat.lista.body', position: 'right' },
                { target: '#chat-main', titleKey: 'tour.chat.main.title', bodyKey: 'tour.chat.main.body', position: 'left' },
            ],
        },

        // ─── Acciones ────────────────────────────────────────────────
        acciones: {
            section: 'acciones',
            waitFor: '#ac-stats',
            steps: [
                { target: null, titleKey: 'tour.acciones.welcome.title', bodyKey: 'tour.acciones.welcome.body' },
                { target: '#ac-stats', titleKey: 'tour.acciones.stats.title', bodyKey: 'tour.acciones.stats.body', position: 'bottom' },
                { target: '#ac-search', titleKey: 'tour.acciones.busqueda.title', bodyKey: 'tour.acciones.busqueda.body', position: 'bottom' },
                { target: '#ac-filter-btn', titleKey: 'tour.acciones.filtro.title', bodyKey: 'tour.acciones.filtro.body', position: 'bottom' },
                { target: '#btn-nueva', titleKey: 'tour.acciones.nueva.title', bodyKey: 'tour.acciones.nueva.body', position: 'bottom' },
                { target: '#btn-nueva-app', titleKey: 'tour.acciones.nueva_app.title', bodyKey: 'tour.acciones.nueva_app.body', position: 'bottom' },
                { target: '#grupos', titleKey: 'tour.acciones.grupos.title', bodyKey: 'tour.acciones.grupos.body', position: 'top' },
            ],
        },

        // ─── Prompts ─────────────────────────────────────────────────
        prompts: {
            section: 'prompts',
            waitFor: '#prompts-holder',
            steps: [
                { target: null, titleKey: 'tour.prompts.welcome.title', bodyKey: 'tour.prompts.welcome.body' },
                { target: '#prompts-holder', titleKey: 'tour.prompts.holder.title', bodyKey: 'tour.prompts.holder.body', position: 'top' },
                { target: '[data-grupo="chat"]', titleKey: 'tour.prompts.grupos.title', bodyKey: 'tour.prompts.grupos.body', position: 'bottom' },
                { target: '[data-grupo="frases-accion"]', titleKey: 'tour.prompts.frases.title', bodyKey: 'tour.prompts.frases.body', position: 'bottom' },
            ],
        },

        // ─── Proveedores IA ──────────────────────────────────────────
        proveedores: {
            section: 'proveedores',
            waitFor: '#prov-body',
            steps: [
                { target: null, titleKey: 'tour.proveedores.welcome.title', bodyKey: 'tour.proveedores.welcome.body' },
                { target: '#btn-prov-toggle', titleKey: 'tour.proveedores.nuevo.title', bodyKey: 'tour.proveedores.nuevo.body', position: 'bottom' },
                { target: '#prov-body', titleKey: 'tour.proveedores.tabla.title', bodyKey: 'tour.proveedores.tabla.body', position: 'top' },
            ],
        },

        // ─── Plugins ─────────────────────────────────────────────────
        plugins: {
            section: 'plugins',
            waitFor: '#plugins-panel-instalados',
            steps: [
                { target: null, titleKey: 'tour.plugins.welcome.title', bodyKey: 'tour.plugins.welcome.body' },
                { target: '#btn-tab-instalados', titleKey: 'tour.plugins.tabs.title', bodyKey: 'tour.plugins.tabs.body', position: 'bottom' },
                { target: '#btn-check-updates', titleKey: 'tour.plugins.updates.title', bodyKey: 'tour.plugins.updates.body', position: 'bottom' },
                { target: '#plugin-zip', titleKey: 'tour.plugins.zip.title', bodyKey: 'tour.plugins.zip.body', position: 'bottom' },
            ],
        },

        // ─── Wakewords ───────────────────────────────────────────────
        wakewords: {
            section: 'wakewords',
            waitFor: '#inp-wakeword',
            steps: [
                { target: null, titleKey: 'tour.wakewords.welcome.title', bodyKey: 'tour.wakewords.welcome.body' },
                { target: '#inp-wakeword', titleKey: 'tour.wakewords.input.title', bodyKey: 'tour.wakewords.input.body', position: 'bottom' },
                { target: '#btn-train-wakeword', titleKey: 'tour.wakewords.train.title', bodyKey: 'tour.wakewords.train.body', position: 'bottom' },
                { target: '#btn-open-settings', titleKey: 'tour.wakewords.settings.title', bodyKey: 'tour.wakewords.settings.body', position: 'bottom' },
                { target: '#wakeword-list', titleKey: 'tour.wakewords.lista.title', bodyKey: 'tour.wakewords.lista.body', position: 'top' },
            ],
        },

        // ─── Voces ───────────────────────────────────────────────────
        voces: {
            section: 'voces',
            waitFor: '#btn-subir-voz',
            steps: [
                { target: null, titleKey: 'tour.voces.welcome.title', bodyKey: 'tour.voces.welcome.body' },
                { target: '#btn-subir-voz', titleKey: 'tour.voces.subir.title', bodyKey: 'tour.voces.subir.body', position: 'bottom' },
                { target: '#voz-body', titleKey: 'tour.voces.lista.title', bodyKey: 'tour.voces.lista.body', position: 'top' },
            ],
        },

        // ─── Frases alucinadas ───────────────────────────────────────
        frases: {
            section: 'frases',
            waitFor: '#nueva-frase',
            steps: [
                { target: null, titleKey: 'tour.frases.welcome.title', bodyKey: 'tour.frases.welcome.body' },
                { target: '#nueva-frase', titleKey: 'tour.frases.input.title', bodyKey: 'tour.frases.input.body', position: 'bottom' },
                { target: '#frases-body', titleKey: 'tour.frases.lista.title', bodyKey: 'tour.frases.lista.body', position: 'top' },
            ],
        },

        // ─── Configuración avanzada ──────────────────────────────────
        // ─── Agentes ─────────────────────────────────────────────────
        agentes: {
            section: 'agentes',
            waitFor: '#agentes-servicio-estado',
            steps: [
                { target: null, titleKey: 'tour.agentes.welcome.title', bodyKey: 'tour.agentes.welcome.body' },
                { target: '#agentes-servicio-estado', titleKey: 'tour.agentes.servicio.title', bodyKey: 'tour.agentes.servicio.body', position: 'bottom' },
                { target: '#agentes-tabs', titleKey: 'tour.agentes.tabs.title', bodyKey: 'tour.agentes.tabs.body', position: 'bottom' },
                { target: '#agentes-body', titleKey: 'tour.agentes.seguridad.title', bodyKey: 'tour.agentes.seguridad.body', position: 'top' },
            ],
        },

        configuracion: {
            section: 'configuracion',
            waitFor: '.cfg-hub-grid',
            steps: [
                { target: null, titleKey: 'tour.configuracion.welcome.title', bodyKey: 'tour.configuracion.welcome.body' },
                { target: '.cfg-hub-grid', titleKey: 'tour.configuracion.grupos.title', bodyKey: 'tour.configuracion.grupos.body', position: 'top' },
                { target: '.cfg-subpages', titleKey: 'tour.configuracion.recursos.title', bodyKey: 'tour.configuracion.recursos.body', position: 'top' },
            ],
        },
    };

    /* ================================================================== */
    /* Estado                                                             */
    /* ================================================================== */
    var state = {
        active: null,
        $tip: null,
        $spot: null,
        bound: false,
        currentPos: null,
        currentTarget: null,
        rendering: false,
        lastKey: null,
        renderId: 0,
        sidebarAbiertoPorTour: false,
        observer: null,
        _autoTimer: null,
        _tipAnimTimer: null,
    };

    /* ================================================================== */
    /* Persistencia                                                       */
    /* ================================================================== */
    function isDone(name) {
        try { return localStorage.getItem(STORAGE_PREFIX + name) === '1'; }
        catch (e) { return false; }
    }
    function markDone(name) {
        try { localStorage.setItem(STORAGE_PREFIX + name, '1'); } catch (e) { }
    }
    function reset(name) {
        try { localStorage.removeItem(STORAGE_PREFIX + name); } catch (e) { }
    }
    function resetAll() {
        try {
            Object.keys(localStorage).forEach(function (k) {
                if (k.indexOf(STORAGE_PREFIX) === 0) localStorage.removeItem(k);
            });
            return true;
        } catch (e) { return false; }
    }

    /* ================================================================== */
    /* DOM helpers                                                        */
    /* ================================================================== */
    function el(tag, cls, html) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (html != null) n.innerHTML = html;
        return n;
    }

    /* ================================================================== */
    /* Build / destroy                                                    */
    /* ================================================================== */
    function build() {
        destroy();
        state.$spot = el('div', 'cc-tour__spot');
        state.$tip = el('div', 'cc-tour__tip');
        /* El tour es una capa no modal: el usuario puede seguir usando el
           control resaltado. Por eso se modela como grupo información y no
           como diálogo; no se atrapa el foco ni se bloquea la página. */
        state.$tip.setAttribute('role', 'group');
        state.$tip.setAttribute('aria-labelledby', 'cc-tour-title');
        state.$tip.setAttribute('aria-describedby', 'cc-tour-text');
        state.$tip.tabIndex = -1;
        state.$tip.style.visibility = 'hidden';
        document.documentElement.appendChild(state.$spot);
        document.documentElement.appendChild(state.$tip);
    }

    function destroy() {
        clearTimeout(state._tipAnimTimer);
        [state.$tip, state.$spot].forEach(function (n) {
            if (n && n.parentNode) n.parentNode.removeChild(n);
        });
        state.$tip = state.$spot = null;
        state.currentPos = null;
        state.currentTarget = null;
        state.rendering = false;
    }

    /* ================================================================== */
    /* Resolver target (con fallback mobile)                              */
    /* ================================================================== */
    function resolveTarget(step) {
        if (!step) return null;
        var mob = isMobile();
        var el = null;
        if (step.element && document.documentElement.contains(step.element) && isElementVisible(step.element)) {
            return step.element;
        }
        if (mob && step.mobileTarget) {
            el = document.querySelector(step.mobileTarget);
            if (el && !isElementVisible(el)) el = null;
        }
        if (!el && step.target) {
            el = document.querySelector(step.target);
            if (mob && el && !isElementVisible(el)) el = null;
        }
        return el;
    }

    /* ================================================================== */
    /* Render                                                             */
    /* ================================================================== */
    function render(opts) {
        opts = opts || {};
        if (!state.active || state.rendering) return;
        state.rendering = true;
        var myId = ++state.renderId;

        var steps = state.active.steps;
        var i = state.active.index;
        var step = steps[i];
        if (!step) { state.rendering = false; return finish(); }

        var total = steps.length;
        var isFirst = i === 0;
        var isLast = i === total - 1;
        var pct = Math.round(((i + 1) / total) * 100);
        var mob = isMobile();

        state.currentPos = null;
        state.currentTarget = null;
        state.lastKey = null;

        state.$tip.style.visibility = 'hidden';
        state.$tip.innerHTML = '';

        var bar = el('div', 'cc-tour__bar');
        bar.setAttribute('role', 'progressbar');
        bar.setAttribute('aria-label', t('tour.progress'));
        bar.setAttribute('aria-valuemin', '1');
        bar.setAttribute('aria-valuemax', String(total));
        bar.setAttribute('aria-valuenow', String(i + 1));
        bar.setAttribute('aria-valuetext', t('tour.step_of', { n: i + 1, total: total }));
        bar.appendChild(el('div', 'cc-tour__bar-fill')).style.width = pct + '%';
        state.$tip.appendChild(bar);

        var head = el('div', 'cc-tour__head');
        head.appendChild(el('span', 'cc-tour__step',
            t('tour.step_of', { n: i + 1, total: total })));

        var close = el('button', 'cc-tour__close', SVG_CLOSE);
        close.type = 'button';
        close.setAttribute('aria-label', t('tour.close'));
        close.addEventListener('click', skipAll);
        head.appendChild(close);
        state.$tip.appendChild(head);

        var title = step.title || t(step.titleKey || '');
        var bodyKey = (mob && step.mobileBodyKey) ? step.mobileBodyKey : step.bodyKey;
        var bodyText = step.body || t(bodyKey || '');

        var body = el('div', 'cc-tour__body');
        var titleEl = el('h3', 'cc-tour__title', title);
        titleEl.id = 'cc-tour-title';
        var textEl = el('p', 'cc-tour__text', bodyText);
        textEl.id = 'cc-tour-text';
        body.appendChild(titleEl);
        body.appendChild(textEl);
        state.$tip.appendChild(body);

        var foot = el('div', 'cc-tour__foot');
        var skip = el('button', 'cc-tour__skip', t('tour.skip'));
        skip.type = 'button';
        skip.addEventListener('click', skipAll);
        foot.appendChild(skip);

        var nav = el('div', 'cc-tour__nav');

        var prev = el('button', 'btn btn-outline', SVG_BACK + t('tour.prev'));
        prev.type = 'button';
        if (isFirst) prev.disabled = true;
        prev.addEventListener('click', prevStep);
        nav.appendChild(prev);

        var nextLabel = isLast ? t('tour.finish') : t('tour.next');
        var next = el('button', 'btn btn-primary', nextLabel + (isLast ? '' : SVG_NEXT));
        next.type = 'button';
        next.addEventListener('click', isLast ? finish : nextStep);
        nav.appendChild(next);

        foot.appendChild(nav);
        state.$tip.appendChild(foot);

        state.$tip.style.visibility = '';

        // Mover el foco al diálogo la primera vez que se muestra, no en cada
        // paso (así no se pierde el foco del botón "Siguiente").
        // Sólo reclamamos el foco cuando la persona abre el tour. En el
        // arranque automático de la carga el globo es información supplemental:
        // mover el foco ahí secuestraría la navegación antes de cualquier gesto.
        if (!state.focusMoved && state.moverFoco !== false) {
            state.focusMoved = true;
            state.focoPrevio = document.activeElement;
            state.$tip.focus({ preventScroll: true });
        }

        var targetEl = resolveTarget(step);
        state.currentTarget = targetEl;

        syncSidebarMovil(targetEl, mob);

        if (!targetEl) {
            log(t('onboarding.paso_sin_target'));
            placeFull();
            if (!opts.silent) showTipWithAnimation();
            state.rendering = false;
            return;
        }

        scrollAndWait(targetEl, mob, function () {
            if (!state.active || myId !== state.renderId) return;
            placeSpot(targetEl);
            state.currentPos = choosePosition(targetEl, step.position || 'auto');
            applyTipPosition(targetEl, state.currentPos);

            if (DEBUG) {
                var sr = getSpotRect(targetEl);
                log('target rect:', targetEl.getBoundingClientRect());
                log('spot rect:', sr, '| pos:', state.currentPos);
                log('tip top/left:', state.$tip.style.top, state.$tip.style.left,
                    '| theme:', document.documentElement.getAttribute('data-theme') || 'auto');
            }

            if (!opts.silent) showTipWithAnimation();
            state.rendering = false;
        });
    }

    /* ================================================================== */
    /* Scroll + estabilización                                            */
    /* ================================================================== */
    function esFijo(node) {
        return !!(node && node.closest && node.closest('#sidebar, #topbar, .topbar, .mobile-topbar'));
    }

    function scrollAndWait(targetEl, mob, callback) {
        var html = document.documentElement;

        var styleEl = document.getElementById('cc-tour-nosmooth');
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = 'cc-tour-nosmooth';
            styleEl.textContent = 'html, body, * { scroll-behavior: auto !important; }';
            document.head.appendChild(styleEl);
        }

        var topbar = document.querySelector('.topbar') || document.querySelector('header');
        var offset = topbar ? topbar.offsetHeight : 0;

        if (!esFijo(targetEl)) {
            var alto = targetEl.getBoundingClientRect().height;
            var tall = alto > window.innerHeight * 0.6;
            var prevMargin = targetEl.style.scrollMarginTop;
            targetEl.style.scrollMarginTop = (offset + 16) + 'px';
            try {
                targetEl.scrollIntoView({ block: tall ? 'start' : 'center', inline: 'nearest', behavior: 'auto' });
            } catch (e) {
                targetEl.scrollIntoView();
            }
            targetEl.style.scrollMarginTop = prevMargin;
        } else {
            try { targetEl.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'auto' }); } catch (e) { }
        }

        var lastTop = null, lastLeft = null, lastW = null, lastH = null;
        var stableFrames = 0;
        var attempts = 0;
        var MAX_ATTEMPTS = 90;

        function done() {
            if (!esFijo(targetEl)) {
                var rr = targetEl.getBoundingClientRect();
                var fuera = rr.bottom < offset || rr.top > window.innerHeight;
                if (fuera) {
                    window.scrollBy(0, rr.top - (window.innerHeight / 2 - Math.min(rr.height, window.innerHeight * 0.6) / 2));
                }
            }
            if (styleEl && styleEl.parentNode) styleEl.parentNode.removeChild(styleEl);
            requestAnimationFrame(callback);
        }

        function check() {
            attempts++;
            if (!state.active) { done(); return; }
            var r = targetEl.getBoundingClientRect();
            var stable = lastTop !== null
                && Math.abs(r.top - lastTop) < 0.5
                && Math.abs(r.left - lastLeft) < 0.5
                && Math.abs(r.width - lastW) < 0.5
                && Math.abs(r.height - lastH) < 0.5;

            if (stable) {
                stableFrames++;
                if (stableFrames >= 5 || attempts >= MAX_ATTEMPTS) { done(); return; }
            } else {
                stableFrames = 0;
                lastTop = r.top;
                lastLeft = r.left;
                lastW = r.width;
                lastH = r.height;
                if (attempts >= MAX_ATTEMPTS) { done(); return; }
            }
            requestAnimationFrame(check);
        }
        requestAnimationFrame(check);
    }

    function syncSidebarMovil(targetEl, mob) {
        if (!mob) return;
        var enSidebar = !!(targetEl && targetEl.closest && targetEl.closest('#sidebar'));
        if (enSidebar && typeof abrirSidebarMovil === 'function') {
            abrirSidebarMovil();
            state.sidebarAbiertoPorTour = true;
        } else if (!enSidebar && state.sidebarAbiertoPorTour && typeof cerrarSidebarMovil === 'function') {
            cerrarSidebarMovil();
            state.sidebarAbiertoPorTour = false;
        }
    }

    function showTipWithAnimation() {
        if (!state.$tip) return;
        state.$tip.classList.remove('cc-tour__tip--entering');
        void state.$tip.offsetWidth;
        state.$tip.classList.add('cc-tour__tip--entering');
        clearTimeout(state._tipAnimTimer);
        state._tipAnimTimer = setTimeout(function () {
            if (state.$tip) state.$tip.classList.remove('cc-tour__tip--entering');
        }, 400);
    }

    /* ================================================================== */
    /* Posicionamiento                                                    */
    /* ================================================================== */
    var SPOT_PAD      = 8;
    var SPOT_MIN_SIZE = 56;
    var SPOT_RING     = 4;

    function getSpotRect(target) {
        var r = target.getBoundingClientRect();
        var w = Math.max(r.width  + SPOT_PAD * 2, SPOT_MIN_SIZE);
        var h = Math.max(r.height + SPOT_PAD * 2, SPOT_MIN_SIZE);
        var cx = r.left + r.width  / 2;
        var cy = r.top  + r.height / 2;
        return {
            top:    cy - h / 2,
            left:   cx - w / 2,
            width:  w,
            height: h,
            bottom: cy + h / 2,
            right:  cx + w / 2,
        };
    }

    function placeSpot(target) {
        if (!state.$spot) return;
        var r = getSpotRect(target);
        var radius = Math.min(parseInt(getComputedStyle(target).borderRadius, 10) || 10, 20);
        state.$spot.classList.remove('cc-tour__spot--full');
        state.$spot.style.top    = r.top    + 'px';
        state.$spot.style.left   = r.left   + 'px';
        state.$spot.style.width  = r.width  + 'px';
        state.$spot.style.height = r.height + 'px';
        state.$spot.style.borderRadius = radius + 'px';
    }

    function choosePosition(target, prefer) {
        var r = getSpotRect(target);
        var tip = state.$tip;
        var tw = tip.offsetWidth;
        var th = tip.offsetHeight;
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var gap  = isMobile() ? 20 : 16;
        var eff  = gap + SPOT_RING;

        var topbar = document.querySelector('.topbar') || document.querySelector('header');
        var topbarHeight = topbar ? topbar.offsetHeight : 0;

        var candidates = {
            bottom: { top: r.bottom + eff, left: r.left + r.width / 2 - tw / 2 },
            top:    { top: r.top - th - eff, left: r.left + r.width / 2 - tw / 2 },
            right:  { top: r.top + r.height / 2 - th / 2, left: r.right + eff },
            left:   { top: r.top + r.height / 2 - th / 2, left: r.left - tw - eff },
        };
        var order = prefer && candidates[prefer]
            ? [prefer, 'bottom', 'top', 'right', 'left']
            : ['bottom', 'top', 'right', 'left'];

        for (var k = 0; k < order.length; k++) {
            var p = candidates[order[k]];
            if (!p) continue;
            if (p.top >= topbarHeight + 8
                && p.top + th <= vh - 8
                && p.left >= 8
                && p.left + tw <= vw - 8) {
                return order[k];
            }
        }
        return 'bottom';
    }

    function applyTipPosition(target, pos) {
        if (!state.$tip || !target || !pos) return;
        var r = getSpotRect(target);
        var tip = state.$tip;
        var tw = tip.offsetWidth;
        var th = tip.offsetHeight;
        var vw = window.innerWidth;
        var vh = window.innerHeight;
        var gap = isMobile() ? 20 : 16;
        var eff = gap + SPOT_RING;

        var topbar = document.querySelector('.topbar') || document.querySelector('header');
        var topbarHeight = topbar ? topbar.offsetHeight : 0;

        var p;
        if (pos === 'top') {
            p = { top: r.top - th - eff, left: r.left + r.width / 2 - tw / 2 };
        } else if (pos === 'right') {
            p = { top: r.top + r.height / 2 - th / 2, left: r.right + eff };
        } else if (pos === 'left') {
            p = { top: r.top + r.height / 2 - th / 2, left: r.left - tw - eff };
        } else {
            p = { top: r.bottom + eff, left: r.left + r.width / 2 - tw / 2 };
        }

        var left = Math.max(8, Math.min(p.left, vw - tw - 8));
        var top  = Math.max(topbarHeight + 8, Math.min(p.top, vh - th - 8));

        function solapa(t, l) {
            return l < r.right + SPOT_RING && l + tw > r.left - SPOT_RING
                && t < r.bottom + SPOT_RING && t + th > r.top - SPOT_RING;
        }
        if (solapa(top, left)) {
            var arriba = r.top - th - eff;
            var abajo  = r.bottom + eff;
            if (arriba >= topbarHeight + 8) {
                top = arriba;
            } else if (abajo + th <= vh - 8) {
                top = abajo;
            } else if (r.right + eff + tw <= vw - 8) {
                left = r.right + eff;
            } else if (r.left - tw - eff >= 8) {
                left = r.left - tw - eff;
            }
        }

        tip.style.top  = top  + 'px';
        tip.style.left = left + 'px';
    }

    function placeFull() {
        if (!state.$spot || !state.$tip) return;
        state.$spot.style.cssText = '';
        state.$spot.classList.add('cc-tour__spot--full');

        var tip = state.$tip;
        tip.style.top = '';
        tip.style.left = '';
        var left = (window.innerWidth - tip.offsetWidth) / 2;
        var top  = (window.innerHeight - tip.offsetHeight) / 2;
        tip.style.left = Math.max(8, left) + 'px';
        tip.style.top  = Math.max(8, top)  + 'px';
    }

    /* ================================================================== */
    /* Navegación                                                         */
    /* ================================================================== */
    function nombreSeccionActual() {
        var id = (typeof seccionActual !== 'undefined' && seccionActual) || 'inicio';
        var sec = (typeof SECCIONES !== 'undefined')
            ? SECCIONES.find(function (s) { return s.id === id; })
            : null;
        return (sec && t(sec.label)) || id;
    }

    /* Tour genérico para páginas sin guion propio: describe sólo la página
       visible, sin navegar a Inicio ni tocar el estado de la aplicación. */
    function construirTourSeccionActual() {
        var nombre = nombreSeccionActual();
        var vista = document.getElementById('view-region') || document.getElementById('view');
        var control = null;
        var controles = vista
            ? Array.prototype.slice.call(vista.querySelectorAll('button, input, select, [role="button"], table'))
            : [];
        for (var i = 0; i < controles.length; i++) {
            if (isElementVisible(controles[i]) && controles[i].getAttribute('aria-hidden') !== 'true') {
                control = controles[i];
                break;
            }
        }
        var subnav = document.getElementById('subnav');
        var navegacion = (subnav && !subnav.hidden && isElementVisible(subnav))
            ? subnav : document.getElementById('topbar-actions');
        var cuerpo = document.getElementById('view') || vista;
        var pasos = [{
            target: '#view-title',
            title: t('tour.generico.title', { seccion: nombre }),
            body: t('tour.generico.body', { seccion: nombre }),
            position: 'bottom',
        }];
        if (navegacion) {
            pasos.push({
                element: navegacion,
                title: t('tour.generico.navegacion.title'),
                body: t('tour.generico.navegacion.body', { seccion: nombre }),
                position: 'bottom',
            });
        }
        if (control) {
            pasos.push({
                element: control,
                title: t('tour.generico.control.title'),
                body: t('tour.generico.control.body', { seccion: nombre }),
                position: 'bottom',
            });
        }
        if (cuerpo) {
            pasos.push({
                element: cuerpo,
                title: t('tour.generico.contenido.title', { seccion: nombre }),
                body: t('tour.generico.contenido.body', { seccion: nombre }),
                position: 'top',
            });
        }
        return { section: null, steps: pasos };
    }

    function start(name, opts) {
        opts = opts || {};
        var tour = opts.tour || tours[name];
        if (!tour) { log(t('onboarding.tour_no_encontrado', { id: name })); return; }
        if (state.active) finish();

        var go = function () {
            state.active = { name: name, steps: tour.steps, index: 0 };
            state.moverFoco = opts.autostart !== true;
            document.documentElement.classList.add('cc-tour-active');
            build();
            render();
            bindGlobal();
        };

        var enOtraSeccion = !opts.stay && tour.section
            && typeof irASeccion === 'function'
            && typeof seccionActual !== 'undefined'
            && seccionActual !== tour.section;

        if (enOtraSeccion) irASeccion(tour.section);

        var esperar = tour.waitFor
            || (tour.steps.find(function (s) { return s.target; }) || {}).target;
        if ((enOtraSeccion || tour.waitFor) && esperar) {
            waitForElement(esperar, 3000, go);
            return;
        }
        go();
    }

    /* Lanza el tour de la sección actual. Si no hay guion propio, lo genera
       en caliente para recorrer la página donde está el usuario. */
    function startCurrentSection() {
        var sec = (typeof seccionActual !== 'undefined' && seccionActual) || 'inicio';
        var tour = tours[sec];
        if (!tour || (tour.section && tour.section !== sec)) {
            tour = construirTourSeccionActual();
        }
        start(sec, { stay: true, tour: tour });
    }

    function waitForElement(selector, timeoutMs, cb) {
        var t0 = Date.now();
        (function tick() {
            var el = document.querySelector(selector);
            if (el && isElementVisible(el)) return cb();
            if (Date.now() - t0 > timeoutMs) return cb();
            requestAnimationFrame(tick);
        })();
    }

    function goTo(i) {
        if (!state.active) return;
        if (i < 0 || i >= state.active.steps.length) return;
        state.active.index = i;
        state.rendering = false;
        render();
    }
    function nextStep() { goTo(state.active.index + 1); }
    function prevStep() { goTo(state.active.index - 1); }

    function finish() {
        var tourName = state.active ? state.active.name : null;
        if (state.active) markDone(state.active.name);
        state.active = null;
        document.documentElement.classList.remove('cc-tour-active');
        if (state.sidebarAbiertoPorTour && typeof cerrarSidebarMovil === 'function') cerrarSidebarMovil();
        state.sidebarAbiertoPorTour = false;
        var focoPrevio = state.focoPrevio;
        state.focoPrevio = null;
        state.focusMoved = false;
        destroy();
        unbindGlobal();
        if (focoPrevio && typeof focoPrevio.focus === 'function' && document.documentElement.contains(focoPrevio)) {
            focoPrevio.focus({ preventScroll: true });
        }
        if (tourName) {
            document.dispatchEvent(new CustomEvent('vexi-tour:finished', {
                detail: { name: tourName }
            }));
        }
    }
    function skipAll() { finish(); }

    /* ================================================================== */
    /* Seguimiento                                                        */
    /* ================================================================== */
    var trackId = null;

    function reposition(force) {
        if (!state.active || state.rendering) return;
        var step = state.active.steps[state.active.index];
        if (!step) return;

        var targetEl = state.currentTarget;
        if (!targetEl || !document.documentElement.contains(targetEl)) {
            targetEl = resolveTarget(step);
            state.currentTarget = targetEl;
        }

        var vp = window.innerWidth + 'x' + window.innerHeight;

        if (!targetEl) {
            if (force || state.lastKey !== 'full|' + vp) {
                state.lastKey = 'full|' + vp;
                placeFull();
            }
            return;
        }

        var r = targetEl.getBoundingClientRect();
        var key = r.top + '|' + r.left + '|' + r.width + '|' + r.height + '|' + vp;
        if (!force && key === state.lastKey) return;
        state.lastKey = key;

        placeSpot(targetEl);
        state.currentPos = choosePosition(targetEl, step.position || 'auto');
        applyTipPosition(targetEl, state.currentPos);
    }

    function onScrollOrResize() { reposition(true); }

    function trackLoop() {
        if (!state.active) { trackId = null; return; }
        reposition(false);
        trackId = requestAnimationFrame(trackLoop);
    }
    function startTracking() {
        if (trackId) return;
        trackId = requestAnimationFrame(trackLoop);
    }
    function stopTracking() {
        if (trackId) cancelAnimationFrame(trackId);
        trackId = null;
    }

    function bindGlobal() {
        if (state.bound) return;
        window.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true });
        window.addEventListener('resize', onScrollOrResize);
        window.addEventListener('orientationchange', onScrollOrResize);
        document.addEventListener('keydown', onKey);
        var vista = document.getElementById('view');
        if (vista && typeof MutationObserver !== 'undefined') {
            state.observer = new MutationObserver(onScrollOrResize);
            state.observer.observe(vista, { childList: true, subtree: true, characterData: true });
        }
        state.bound = true;
        startTracking();
    }
    function unbindGlobal() {
        if (!state.bound) return;
        window.removeEventListener('scroll', onScrollOrResize, true);
        stopTracking();
        window.removeEventListener('resize', onScrollOrResize);
        window.removeEventListener('orientationchange', onScrollOrResize);
        document.removeEventListener('keydown', onKey);
        if (state.observer) { state.observer.disconnect(); state.observer = null; }
        state.bound = false;
    }
    function onKey(e) {
        if (!state.active) return;
        var tag = (e.target && e.target.tagName || '').toLowerCase();
        var escribiendo = tag === 'input' || tag === 'textarea' || tag === 'select'
            || (e.target && e.target.isContentEditable);
        if (escribiendo && e.key !== 'Escape') return;
        if (e.key === 'Escape') skipAll();
        if (e.key === 'ArrowRight') nextStep();
        if (e.key === 'ArrowLeft') prevStep();
    }

    /* ================================================================== */
    /* Cambio de idioma                                                   */
    /* ================================================================== */
    function refreshLanguage() {
        if (!state.active) return;
        requestAnimationFrame(function () {
            requestAnimationFrame(function () { render({ silent: true }); });
        });
    }

    /* ================================================================== */
    /* Auto-start                                                         */
    /* ================================================================== */
    function autoStart(name) {
        if (!tours[name]) return;
        if (isDone(name)) return;
        if (state.active) return;
        clearTimeout(state._autoTimer);
        var run = function () {
            state._autoTimer = setTimeout(function () {
                if (!state.active && !isDone(name)) start(name, { autostart: true });
            }, 600);
        };
        if (typeof i18nListo !== 'undefined' && i18nListo && i18nListo.then) {
            i18nListo.then(run);
        } else {
            run();
        }
    }

    function arranqueAutomatico() {
        var intentos = 0;
        (function esperar() {
            intentos++;
            var setup = document.getElementById('setup-screen');
            var wizardVisible = setup && getComputedStyle(setup).display !== 'none';
            if (wizardVisible) return;
            var listo = document.getElementById('in-core');
            if (listo || intentos > 80) {
                var enInicio = typeof seccionActual === 'undefined' || seccionActual === 'inicio';
                if (listo && enInicio) autoStart('inicio');
                return;
            }
            setTimeout(esperar, 100);
        })();
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', arranqueAutomatico, { once: true });
    } else {
        arranqueAutomatico();
    }

    /* ================================================================== */
    /* Triggers [data-tour-start]                                         */
    /*  - "current"  → startCurrentSection()                              */
    /*  - "<seccion>"→ start(seccion)                                     */
    /* ================================================================== */
    document.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-tour-start]');
        if (!btn) return;
        var name = btn.getAttribute('data-tour-start');
        if (!name) return;
        e.preventDefault();
        if (name === 'current') {
            startCurrentSection();
        } else {
            start(name);
        }
    });

    /* ================================================================== */
    /* API pública                                                        */
    /* ================================================================== */
    window.VexiOnboarding = {
        start: start,
        startCurrentSection: startCurrentSection,
        autoStart: autoStart,
        isDone: isDone,
        reset: reset,
        resetAll: resetAll,
        restart: function (name) { reset(name); start(name); },
        refreshLanguage: refreshLanguage,
        isActive: function () { return !!state.active; },
        tours: tours,
        isMobile: isMobile,
    };
    window.CCOnboarding = window.VexiOnboarding;
})();
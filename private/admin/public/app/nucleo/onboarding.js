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
    var MODO_STORAGE_KEY = 'vexi-onboarding-mode';
    var MODO_POR_PAGINA_KEY = 'vexi-onboarding-modos-por-pagina';
    var MODOS = ['normal', 'avanzado'];
    var MOBILE_QUERY = '(max-width: 767px), (max-height: 500px) and (max-width: 1024px)';
    var DEBUG = window.location.search.indexOf('debug-tour') !== -1;

    /* El modo puede venir del wizard inicial (ONBOARDING_MODE en la BD) o
       cambiarse desde Preferencias. El espejo en localStorage permite leerlo
       de forma síncrona antes de que llegue la respuesta de la API. */
    var modoOnboarding = 'normal';
    try {
        var modoGuardado = localStorage.getItem(MODO_STORAGE_KEY);
        if (MODOS.indexOf(modoGuardado) >= 0) modoOnboarding = modoGuardado;
    } catch (e) { /* sin persistencia: se usa el modo normal */ }
    function getModo() { return modoOnboarding; }
    /* aplicarATodas=true lo usan Preferencias y el wizard: una decisión global
       debe sustituir las elecciones que se tomaron página por página. La
       sincronización con la BD y el guardado local llaman sin esa bandera. */
    function setModo(modo, aplicarATodas) {
        if (MODOS.indexOf(modo) < 0) return false;
        modoOnboarding = modo;
        try { localStorage.setItem(MODO_STORAGE_KEY, modo); } catch (e) { }
        if (aplicarATodas === true) {
            try { localStorage.removeItem(MODO_POR_PAGINA_KEY); } catch (e) { }
        }
        return true;
    }
    function modoEfectivo(name) { return modoGuardadoPagina(name) || modoOnboarding; }
    function claveProgreso(name) { return name + ':' + modoEfectivo(name); }
    function guion(name) {
        return (modoEfectivo(name) === 'avanzado' && toursAvanzados[name])
            ? toursAvanzados[name] : tours[name];
    }

    /* El modo global sigue siendo el de Preferencias/el wizard, pero cada
       página recuerda el que la persona eligió la primera vez que entró. */
    function modosPorPagina() {
        try {
            var guardado = JSON.parse(localStorage.getItem(MODO_POR_PAGINA_KEY) || '{}');
            return (guardado && typeof guardado === 'object' && !Array.isArray(guardado)) ? guardado : {};
        } catch (e) { return {}; }
    }
    function modoGuardadoPagina(name) {
        var modo = modosPorPagina()[name];
        return MODOS.indexOf(modo) >= 0 ? modo : null;
    }
    function guardarModoPagina(name, modo) {
        if (!name || MODOS.indexOf(modo) < 0) return false;
        var todos = modosPorPagina();
        todos[name] = modo;
        try { localStorage.setItem(MODO_POR_PAGINA_KEY, JSON.stringify(todos)); } catch (e) { }
        setModo(modo);
        return true;
    }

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
    /* Paso compartido por los recorridos de página: el texto se traduce
       al renderizar, así que sigue al cambio de idioma sin recrear tours. */
    function pg(label, target, titleKey, bodyKey, position) {
        return {
            target: target, titleKey: titleKey, bodyKey: bodyKey,
            params: { seccionKey: label }, position: position || 'bottom',
        };
    }
    function tourPagina(seccion, label, waitFor, pasos) {
        return {
            section: seccion,
            waitFor: waitFor,
            steps: [{ target: null, titleKey: 'tour.generico.title', bodyKey: 'tour.generico.body', params: { seccionKey: label } }]
                .concat(pasos),
        };
    }
    /* Los recorridos por pestaña pertenecen a Mis finanzas, pero sólo se
       lanzan cuando esa pestaña está activa: nunca navegan solos. */
    function finTour(tab, label, waitFor, pasos) {
        var tour = tourPagina('mis-finanzas', label, waitFor, pasos);
        tour.tab = tab;
        return tour;
    }
    /* Igual que Mis finanzas, pero para las pestañas de Productividad. */
    function prodTour(tab, label, waitFor, pasos) {
        var tour = tourPagina('productividad', label, waitFor, pasos);
        tour.tab = tab;
        return tour;
    }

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
                { target: '#in-stats', titleKey: 'tour.inicio.plugins.title', bodyKey: 'tour.inicio.plugins.body', position: 'top' },
                { target: '#in-acciones-tabla', titleKey: 'tour.inicio.acciones.title', bodyKey: 'tour.inicio.acciones.body', position: 'top' },
            ],
        },

        // ─── Páginas de productividad e inteligencia ─────────────────
        'mi-dia': tourPagina('mi-dia', 'nav.mi_dia', '#md-title', [
            pg('nav.mi_dia', '#md-nuevo-recordatorio', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('nav.mi_dia', '#md-proximos', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
            pg('nav.mi_dia', '#md-cal-grid', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
        ]),

        'mis-finanzas': tourPagina('mis-finanzas', 'nav.mis_finanzas', '#fin-tabs', [
            pg('nav.mis_finanzas', '#fin-tabs', 'tour.fin.pestanas.title', 'tour.fin.pestanas.body'),
            pg('nav.mis_finanzas', '#fin-wizard', 'tour.fin.configuracion.title', 'tour.fin.configuracion.body'),
            pg('nav.mis_finanzas', '#fin-contenido', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
            pg('nav.mis_finanzas', '#fin-refrescar-top', 'tour.generico.control.title', 'tour.generico.control.body'),
        ]),

        notas: tourPagina('notas', 'nav.notas', '#nt-lista', [
            pg('nav.notas', '#prod-crear', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('nav.notas', '#nt-lista', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
            pg('nav.notas', '#nt-archivadas', 'tour.generico.contenido.title', 'tour.generico.contenido.body'),
        ]),

        recordatorios: tourPagina('recordatorios', 'nav.recordatorios', '#rc-lista', [
            pg('nav.recordatorios', '#prod-crear', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('nav.recordatorios', '#rc-abrir-texto', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('nav.recordatorios', '#rc-estado', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('nav.recordatorios', '#rc-lista', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
        ]),

        notificaciones: tourPagina('notificaciones', 'nav.notificaciones', '#notif-filtros', [
            pg('nav.notificaciones', '#notif-filtros', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('nav.notificaciones', '#notif-tabla', 'tour.pagina.lista.title', 'tour.pagina.lista.body', 'top'),
        ]),

        calendario: tourPagina('calendario', 'nav.calendario', '#cal-grid', [
            pg('nav.calendario', '[data-cal-vista="mes"]', 'tour.generico.navegacion.title', 'tour.generico.navegacion.body'),
            pg('nav.calendario', '#cal-periodo', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('nav.calendario', '#cal-grid', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
            pg('nav.calendario', '#cal-detalle-agregar', 'tour.generico.control.title', 'tour.generico.control.body'),
        ]),

        // Notas + Recordatorios + Agenda son una sola sección; los tours
        // antiguos se conservan como alias y éstos son los guiones canónicos.
        productividad: tourPagina('productividad', 'nav.productividad', '#prod-tabs', [
            pg('nav.productividad', '#prod-tabs', 'tour.fin.pestanas.title', 'tour.fin.pestanas.body'),
            pg('nav.productividad', '#prod-crear', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('nav.productividad', '#prod-contenido', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
            pg('nav.productividad', '#prod-refrescar-top', 'tour.generico.control.title', 'tour.generico.control.body'),
        ]),
        'productividad:notas': prodTour('notas', 'prod.tab.notas', '#nt-lista', [
            pg('prod.tab.notas', '#prod-crear', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('prod.tab.notas', '#nt-lista', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
            pg('prod.tab.notas', '#nt-archivadas', 'tour.generico.contenido.title', 'tour.generico.contenido.body'),
        ]),
        'productividad:recordatorios': prodTour('recordatorios', 'prod.tab.recordatorios', '#rc-lista', [
            pg('prod.tab.recordatorios', '#prod-crear', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('prod.tab.recordatorios', '#rc-abrir-texto', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('prod.tab.recordatorios', '#rc-estado', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('prod.tab.recordatorios', '#rc-lista', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
        ]),
        'productividad:agenda': prodTour('agenda', 'prod.tab.agenda', '#cal-grid', [
            pg('prod.tab.agenda', '[data-cal-vista="mes"]', 'tour.generico.navegacion.title', 'tour.generico.navegacion.body'),
            pg('prod.tab.agenda', '#cal-periodo', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('prod.tab.agenda', '#cal-grid', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
            pg('prod.tab.agenda', '#cal-detalle-agregar', 'tour.generico.control.title', 'tour.generico.control.body'),
        ]),
        'productividad:tareas': prodTour('tareas', 'prod.tab.tareas', '#tar-lista', [
            pg('prod.tab.tareas', '#prod-tabs', 'tour.fin.pestanas.title', 'tour.fin.pestanas.body'),
            pg('prod.tab.tareas', '#prod-crear', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('prod.tab.tareas', '#tar-estado', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('prod.tab.tareas', '#tar-estado-filtro', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('prod.tab.tareas', '#tar-espacio-filtro', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('prod.tab.tareas', '#tar-buscar', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('prod.tab.tareas', '#tar-lista', 'tour.pagina.lista.title', 'tour.pagina.lista.body', 'top'),
        ]),

        memoria: tourPagina('memoria', 'nav.memoria', '#int-mem-form', [
            pg('nav.memoria', '#int-mem-form', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('nav.memoria', '#int-mem-lista', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
        ]),

        contactos: tourPagina('contactos', 'nav.contactos', '#int-con-form', [
            pg('nav.contactos', '#int-con-form', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('nav.contactos', '#int-con-tabla', 'tour.pagina.lista.title', 'tour.pagina.lista.body', 'top'),
        ]),

        historial: tourPagina('historial', 'nav.historial', '#int-his-tabla', [
            pg('nav.historial', '#int-his-q', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('nav.historial', '#int-his-tabla', 'tour.pagina.lista.title', 'tour.pagina.lista.body', 'top'),
        ]),

        buscador: tourPagina('buscador', 'nav.buscador', '#int-bus-form', [
            pg('nav.buscador', '#int-bus-form', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('nav.buscador', '#int-bus-lista', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
        ]),

        rutinas: tourPagina('rutinas', 'nav.rutinas', '#rt-form', [
            pg('nav.rutinas', '#rt-form', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('nav.rutinas', '#rt-buscar', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('nav.rutinas', '#rt-lista', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
        ]),

        // ─── Cada página dentro de Mis Finanzas tiene su propio tour ──
        'finanzas:resumen': finTour('resumen', 'fin.tab.resumen', '#fin-panel', [
            pg('fin.tab.resumen', '#fin-panel', 'tour.fin.contenido.title', 'tour.fin.contenido.body', 'top'),
        ]),
        'finanzas:movimientos': finTour('movimientos', 'fin.tab.movimientos', '#fin-contenido [data-fin-filtros] .fin-filtros-head', [
            pg('fin.tab.movimientos', '#fin-contenido [data-fin-filtros] .fin-filtros-head', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('fin.tab.movimientos', '#fin-panel-acciones [data-fin-action="movimiento-abrir"]', 'tour.generico.control.title', 'tour.generico.control.body'),
        ]),
        'finanzas:recurrentes': finTour('recurrentes', 'fin.tab.recurrentes', '#fin-panel-acciones [data-fin-action="recurrente-abrir"]', [
            pg('fin.tab.recurrentes', '#fin-panel-acciones [data-fin-action="recurrente-abrir"]', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('fin.tab.recurrentes', '#fin-contenido', 'tour.pagina.lista.title', 'tour.pagina.lista.body', 'top'),
        ]),
        'finanzas:presupuestos': finTour('presupuestos', 'fin.tab.presupuestos', '#fin-panel-acciones [data-fin-action="presupuesto-abrir"]', [
            pg('fin.tab.presupuestos', '#fin-panel-acciones [data-fin-action="presupuesto-abrir"]', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('fin.tab.presupuestos', '#fin-contenido', 'tour.pagina.lista.title', 'tour.pagina.lista.body', 'top'),
        ]),
        'finanzas:metas': finTour('metas', 'fin.tab.metas', '#fin-panel-acciones [data-fin-action="meta-abrir"]', [
            pg('fin.tab.metas', '#fin-panel-acciones [data-fin-action="meta-abrir"]', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('fin.tab.metas', '#fin-contenido', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
        ]),
        'finanzas:simulador': finTour('simulador', 'fin.tab.simulador', '#fin-contenido [data-fin-form="simular"]', [
            pg('fin.tab.simulador', '#fin-contenido [data-fin-form="simular"]', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('fin.tab.simulador', '#fin-contenido', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
        ]),
        'finanzas:informes': finTour('informes', 'fin.tab.informes', '#fin-contenido [data-fin-filtros] .fin-filtros-head', [
            pg('fin.tab.informes', '#fin-contenido [data-fin-filtros] .fin-filtros-head', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('fin.tab.informes', '#fin-contenido [data-fin-action="exportar"][data-formato="csv"]', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('fin.tab.informes', '#fin-contenido [data-fin-form="ia"]', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
        ]),
        'finanzas:ajustes': finTour('ajustes', 'fin.tab.ajustes', '#fin-contenido [data-fin-form="config"]', [
            pg('fin.tab.ajustes', '#fin-contenido [data-fin-form="config"]', 'tour.fin.configuracion.title', 'tour.fin.configuracion.body'),
            pg('fin.tab.ajustes', '#fin-contenido [data-fin-action="tasa-abrir"]', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('fin.tab.ajustes', '#fin-contenido [data-fin-action="reiniciar-wizard"]', 'tour.generico.contenido.title', 'tour.generico.contenido.body'),
        ]),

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
            waitFor: '[data-grupo="chat"]',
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

        // Subpáginas de Configuración: antes compartían el guion del hub y el
        // botón «Ver tour» no explicaba lo que había en pantalla.
        'config:preferencias': tourPagina('configuracion', 'cfg.hub.prefs_title', '[data-cfg-select]', [
            pg('cfg.hub.prefs_title', '[data-cfg-select]', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('cfg.hub.prefs_title', '[data-cfg-save]', 'tour.generico.control.title', 'tour.generico.control.body'),
        ]),
        'config:avanzado': tourPagina('configuracion', 'cfg.hub.advanced_title', '[data-cfg-select]', [
            pg('cfg.hub.advanced_title', '[data-cfg-select]', 'tour.generico.control.title', 'tour.generico.control.body'),
            pg('cfg.hub.advanced_title', '.cfg-hub-grid', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
        ]),
        'config:limpieza': tourPagina('configuracion', 'cfg.limpieza.title', '#cfg-limpieza', [
            pg('cfg.limpieza.title', '#cfg-limpieza-select-all', 'tour.pagina.filtros.title', 'tour.pagina.filtros.body'),
            pg('cfg.limpieza.title', '#cfg-limpieza-groups', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
            pg('cfg.limpieza.title', '#cfg-limpieza-clean-selected', 'tour.generico.control.title', 'tour.generico.control.body'),
        ]),
        'config:atajos': tourPagina('configuracion', 'atajos.titulo', '#cfg-atajos', [
            pg('atajos.titulo', '#cfg-atajos-holder', 'tour.pagina.lista.title', 'tour.pagina.lista.body'),
            pg('atajos.titulo', '#cfg-atajos', 'tour.generico.contenido.title', 'tour.generico.contenido.body', 'top'),
        ]),
    };

    /* ================================================================== */
    /* MODO AVANZADO                                                      */
    /* ------------------------------------------------------------------ */
    /* Mismo recorrido, con pasos añadidos que explican qué se guarda,
       cómo se usa desde la voz y qué atajos tiene cada pantalla. Se
       construye a partir del guion normal para que ninguna página se
       quede sin versión avanzada. */
    /* ================================================================== */
    var toursAvanzados = {};
    (function construirToursAvanzados() {
        var DETALLES = [
            ['tour.avanzado.control.title', 'tour.avanzado.control.body'],
            ['tour.avanzado.datos.title', 'tour.avanzado.datos.body'],
            ['tour.avanzado.voz.title', 'tour.avanzado.voz.body'],
            ['tour.avanzado.atajos.title', 'tour.avanzado.atajos.body'],
        ];
        Object.keys(tours).forEach(function (nombre) {
            var base = tours[nombre];
            var pasos = (base.steps || []).slice();
            var primera = base.steps && base.steps[0];
            var etiqueta = (primera && primera.params && primera.params.seccionKey) || 'nav.inicio';
            var objetivos = [];
            pasos.forEach(function (paso) {
                if (paso.target && objetivos.indexOf(paso.target) < 0) objetivos.push(paso.target);
            });
            var vistos = {};
            function anadir(target, par, position) {
                if (!target || vistos[target]) return;
                vistos[target] = true;
                pasos.push(pg(etiqueta, target, par[0], par[1], position));
            }
            anadir('#view-title', ['tour.avanzado.intro.title', 'tour.avanzado.intro.body'], 'top');
            anadir('#view-header-actions', DETALLES[0], 'bottom');
            objetivos.forEach(function (selector, i) {
                anadir(selector, DETALLES[(i % (DETALLES.length - 1)) + 1], i === objetivos.length - 1 ? 'top' : 'bottom');
            });
            var avanzado = {
                section: base.section,
                waitFor: base.waitFor,
                steps: pasos,
            };
            if (base.tab) avanzado.tab = base.tab;
            toursAvanzados[nombre] = avanzado;
        });
    })();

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
        ultimaPagina: null,
        preguntaDialog: null,
        navPreviaTour: null,
        navExpandidaPorTour: false,
    };

    /* ================================================================== */
    /* Persistencia                                                       */
    /* ================================================================== */
    function isDone(name) {
        try { return localStorage.getItem(STORAGE_PREFIX + claveProgreso(name)) === '1'; }
        catch (e) { return false; }
    }
    function markDone(name) {
        try { localStorage.setItem(STORAGE_PREFIX + claveProgreso(name), '1'); } catch (e) { }
    }
    /* «Ahora no» no elige modo: marca la página como vista en los dos para
       que un cambio global de modo no la haga reaparecer. */
    function markDoneSinModo(name) {
        if (!name) return;
        MODOS.forEach(function (modo) {
            try { localStorage.setItem(STORAGE_PREFIX + name + ':' + modo, '1'); } catch (e) { }
        });
    }
    function reset(name) {
        if (!name) return;
        MODOS.forEach(function (modo) {
            try { localStorage.removeItem(STORAGE_PREFIX + name + ':' + modo); } catch (e) { }
        });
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
        head.appendChild(el('span', 'cc-tour__modo',
            t('tour.modo.badge', { modo: t('tour.modo.' + (state.active.modo || getModo())) })));

        var close = el('button', 'cc-tour__close', SVG_CLOSE);
        close.type = 'button';
        close.setAttribute('aria-label', t('tour.close'));
        close.addEventListener('click', skipAll);
        head.appendChild(close);
        state.$tip.appendChild(head);

        var params = Object.assign({}, step.params || {});
        /* Los textos de los pasos se traducen aquí, nunca al construir el
           guion: así un cambio de idioma con el recorrido abierto se aplica
           también a las explicaciones ya generadas. */
        Object.keys(params).forEach(function (clave) {
            var valor = params[clave];
            if (valor && typeof valor === 'object' && valor.key) {
                params[clave] = t(valor.key, valor.params || {});
            } else if (/Key$/.test(clave)) {
                params[clave.slice(0, -3)] = t(String(valor));
            }
        });
        var title = step.title || t(step.titleKey || '', params);
        var bodyKey = (mob && step.mobileBodyKey) ? step.mobileBodyKey : step.bodyKey;
        var bodyText = step.body || t(bodyKey || '', params);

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

        asegurarNavParaPaso(step);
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

    /* ------------------------------------------------------------------ */
    /* Menú expandido / compacto                                          */
    /* ------------------------------------------------------------------ */
    /* El tour no asume que la navegación está abierta: si un paso apunta
       al sidebar, lo expande sin persistir el cambio y lo devuelve a su
       estado al terminar. En móvil syncSidebarMovil abre el cajón. */
    function estadoNavTour() {
        try {
            var nodo = document.getElementById('app-shell') || document.documentElement;
            var estado = nodo && nodo.getAttribute ? nodo.getAttribute('data-nav-state') : null;
            if (estado === 'compact' || estado === 'expanded') return estado;
            var guardado = localStorage.getItem('vexi-nav-state');
            return guardado === 'compact' ? 'compact' : 'expanded';
        } catch (e) { return 'expanded'; }
    }

    function elementoDelMenu(selector) {
        if (!selector || typeof document.querySelector !== 'function') return null;
        try {
            var el = document.querySelector(selector);
            return (el && el.closest && el.closest('#sidebar')) ? el : null;
        } catch (e) { return null; }
    }

    function pasoApuntaAlMenu(step) {
        if (!step) return false;
        if (step.element && step.element.closest && step.element.closest('#sidebar')) return true;
        return !!elementoDelMenu(step.target);
    }

    function aplicarNavTour(estado) {
        var shell = document.getElementById('app-shell');
        var root = document.documentElement;
        if (typeof aplicarEstadoNav === 'function') {
            aplicarEstadoNav(estado, false);
            return;
        }
        if (shell && shell.setAttribute) shell.setAttribute('data-nav-state', estado);
        if (root && root.setAttribute) root.setAttribute('data-nav-state', estado);
    }

    function prepararNavParaGuion(guion) {
        if (!guion || !guion.steps || estadoNavTour() !== 'compact') return;
        var necesita = false;
        guion.steps.forEach(function (step) {
            if (pasoApuntaAlMenu(step)) necesita = true;
        });
        if (!necesita) return;
        state.navPreviaTour = 'compact';
        state.navExpandidaPorTour = true;
        aplicarNavTour('expanded');
    }

    function asegurarNavParaPaso(step) {
        if (estadoNavTour() !== 'compact' || !pasoApuntaAlMenu(step)) return;
        if (!state.navExpandidaPorTour) {
            state.navPreviaTour = 'compact';
            state.navExpandidaPorTour = true;
        }
        aplicarNavTour('expanded');
    }

    function restaurarNavTour() {
        if (!state.navExpandidaPorTour) return;
        state.navExpandidaPorTour = false;
        aplicarNavTour(state.navPreviaTour === 'compact' ? 'compact' : 'expanded');
        state.navPreviaTour = null;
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

    /* ================================================================== */
    /* MODO AVANZADO DETALLADO                                            */
    /* ------------------------------------------------------------------ */
    /* El recorrido avanzado no se limita a explicar el contenedor: crea un
       paso por cada control visible de la página y describe su etiqueta,
       tipo técnico, acción probable, estado y grupo al que pertenece. Así
       nadie tiene que adivinar qué hace un icono o un campo sin rótulo. */
    /* ================================================================== */
    function textoVisible(el) {
        var texto = el.getAttribute('aria-label') || el.getAttribute('title') ||
            el.getAttribute('placeholder') || (el.textContent || '') ||
            el.getAttribute('name') || el.getAttribute('id') || el.tagName;
        return String(texto).replace(/\s+/g, ' ').trim().slice(0, 90) || el.tagName.toLowerCase();
    }

    function tipoControl(el) {
        var tag = el.tagName.toLowerCase();
        var role = el.getAttribute('role') || '';
        if (tag === 'button' || role === 'button' || role === 'tab') return 'boton';
        if (tag === 'input') {
            var tipo = (el.getAttribute('type') || 'text').toLowerCase();
            return (tipo === 'checkbox' || tipo === 'radio' || tipo === 'switch' || role === 'switch')
                ? 'opcion' : 'campo';
        }
        if (tag === 'textarea') return 'campo';
        if (tag === 'select') return 'lista';
        if (tag === 'table') return 'tabla';
        if (tag === 'a') return 'enlace';
        return 'control';
    }

    function detallesTecnicos(el) {
        var tag = el.tagName.toLowerCase();
        var tipo = el.getAttribute('type') || 'text';
        if (tag === 'input') return 'input[type="' + tipo + '"]';
        if (tag === 'select') return 'select' + (el.multiple ? ' multiple' : '');
        if (tag === 'textarea') return 'textarea';
        if (tag === 'table') return 'table';
        if (tag === 'a') return 'a[href]';
        return tag + (el.getAttribute('role') ? '[role="' + el.getAttribute('role') + '"]' : '');
    }

    /* Estas funciones devuelven CLAVES de idioma, no texto ya traducido. Así
       el cuerpo del paso se traduce en render() y sigue al cambio de idioma
       aunque el tour esté abierto. */
    function accionControl(el) {
        var tag = el.tagName.toLowerCase();
        var dato = el.getAttribute('data-fin-action') || el.getAttribute('data-prod-tab') ||
            el.getAttribute('data-cal-vista') || el.getAttribute('data-cfg-select') || '';
        var cadena = [el.id || '', textoVisible(el), el.className || '', dato].join(' ').toLowerCase();
        if (tag === 'select' || tag === 'input' || tag === 'textarea') {
            if (/buscar|search|filtr|filtro/.test(cadena)) return 'tour.detalle.accion.buscar';
            if (/checkbox|radio|switch/.test(cadena)) return 'tour.detalle.accion.elegir';
            return 'tour.detalle.accion.escribir';
        }
        if (/buscar|search|filtr|filtro/.test(cadena)) return 'tour.detalle.accion.buscar';
        if (/nuev|crear|agregar|añadir|add|alta/.test(cadena)) return 'tour.detalle.accion.crear';
        if (/guardar|save|aplicar|apply|confirmar/.test(cadena)) return 'tour.detalle.accion.guardar';
        if (/eliminar|borrar|delete|remove|limpiar/.test(cadena)) return 'tour.detalle.accion.eliminar';
        if (/detener|stop|apagar|pausar|pause/.test(cadena)) return 'tour.detalle.accion.detener';
        if (/iniciar|start|encender|reanudar/.test(cadena)) return 'tour.detalle.accion.iniciar';
        if (/refrescar|recargar|actualizar|refresh/.test(cadena)) return 'tour.detalle.accion.actualizar';
        if (/exportar|descargar|export|download/.test(cadena)) return 'tour.detalle.accion.exportar';
        if (/subir|upload|importar/.test(cadena)) return 'tour.detalle.accion.subir';
        if (/cerrar|close/.test(cadena)) return 'tour.detalle.accion.cerrar';
        if (/abrir|open|ver|toggle|desplegar/.test(cadena)) return 'tour.detalle.accion.abrir';
        return 'tour.detalle.accion.general';
    }

    function estadoControl(el) {
        if (el.disabled) return 'tour.detalle.estado.deshabilitado';
        if (el.getAttribute('aria-expanded') === 'true') return 'tour.detalle.estado.abierto';
        if (el.checked) return 'tour.detalle.estado.marcado';
        var clase = String(el.className || '');
        if (el.getAttribute('aria-current') === 'page' || /is-activo|(^|\s)active(\s|$)|activo/.test(clase)) {
            return 'tour.detalle.estado.activo';
        }
        return 'tour.detalle.estado.habilitado';
    }

    function contextoControl(el) {
        if (!el.closest) return { key: 'tour.detalle.contexto.pagina' };
        var grupo = el.closest('form, [data-fin-form], [data-fin-filtros], #view-header-actions, .cfg-hub-grid, #subnav, #topbar-actions');
        if (!grupo) return { key: 'tour.detalle.contexto.pagina' };
        var id = grupo.id || grupo.getAttribute('data-fin-form') ||
            grupo.getAttribute('data-fin-filtros') || grupo.getAttribute('data-cfg-select') || '';
        return id ? { key: 'tour.detalle.contexto.con_id', params: { id: id } }
            : { key: 'tour.detalle.contexto.grupo' };
    }

    function esVisibleParaTour(el) {
        if (!el || el.getAttribute('aria-hidden') === 'true') return false;
        if ((el.getAttribute('type') || '').toLowerCase() === 'hidden') return false;
        try { return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length); }
        catch (e) { return true; }
    }

    function selectorRespaldo(el) {
        if (el.id && /^[A-Za-z][A-Za-z0-9_-]*$/.test(el.id)) return '#' + el.id;
        var accion = el.getAttribute('data-fin-action');
        if (accion && /^[A-Za-z][A-Za-z0-9_-]*$/.test(accion)) {
            return '[data-fin-action="' + accion + '"]';
        }
        return null;
    }

    function controlesDePagina() {
        var selector = 'button, input:not([type="hidden"]), select, textarea, a[href], ' +
            '[role="button"], [role="switch"], [role="checkbox"], [role="tab"], table, ' +
            '[data-fin-action], [data-cfg-select], [data-cfg-save]';
        var bases = [
            document.getElementById('view-region'),
            document.getElementById('subnav'),
            document.getElementById('sidebar'),
            document.getElementById('topbar-actions'),
        ];
        var nodos = [];
        bases.forEach(function (base) {
            if (!base || !base.querySelectorAll) return;
            Array.prototype.forEach.call(base.querySelectorAll(selector), function (n) {
                if (nodos.indexOf(n) < 0) nodos.push(n);
            });
        });
        return nodos.filter(esVisibleParaTour);
    }

    function firmaControl(el) {
        return tipoControl(el) + '|' + textoVisible(el).toLowerCase() + '|' + detallesTecnicos(el);
    }

    function pasoDetallado(el, seccion, repeticiones) {
        var tipo = tipoControl(el);
        return {
            target: selectorRespaldo(el),
            element: el,
            titleKey: 'tour.detalle.' + tipo + '.title',
            bodyKey: 'tour.detalle.' + tipo + '.body',
            params: {
                seccionKey: seccion,
                control: textoVisible(el),
                tipoKey: 'tour.detalle.tipo.' + tipo,
                tecnico: detallesTecnicos(el),
                accionKey: accionControl(el),
                estadoKey: estadoControl(el),
                contexto: contextoControl(el),
                repeticiones: String(repeticiones || 1),
            },
            position: 'auto',
        };
    }

    function pasosDetalladosDePagina(seccion) {
        var controles = controlesDePagina();
        var conteos = {};
        controles.forEach(function (el) {
            var firma = firmaControl(el);
            conteos[firma] = (conteos[firma] || 0) + 1;
        });
        var pasos = [{
            target: null,
            titleKey: 'tour.detalle.intro.title',
            bodyKey: 'tour.detalle.intro.body',
            params: { seccionKey: seccion, total: String(controles.length) },
        }];
        controles.forEach(function (el) {
            pasos.push(pasoDetallado(el, seccion, conteos[firmaControl(el)]));
        });
        pasos.push({
            target: null,
            titleKey: 'tour.detalle.fin.title',
            bodyKey: 'tour.detalle.fin.body',
            params: { seccionKey: seccion, total: String(controles.length) },
        });
        return pasos;
    }

    function construirTourAvanzadoDetallado(name, base) {
        var normal = tours[name] || base || toursAvanzados[name];
        if (!normal) return null;
        var detallado = {
            section: normal.section,
            waitFor: normal.waitFor,
            steps: (normal.steps || []).slice().concat(pasosDetalladosDePagina(nombreSeccionActual())),
        };
        if (normal.tab) detallado.tab = normal.tab;
        return detallado;
    }

    /* ================================================================== */
    /* PREGUNTA DE MODO POR PÁGINA                                         */
    /* ------------------------------------------------------------------ */
    /* Se muestra una sola vez por página. El native <dialog> aporta foco,
       capa superior, Escape y semántica; no hace falta reimplementarlos. */
    /* ================================================================== */
    function preguntarModo(name, callback, opts) {
        opts = opts || {};
        if (typeof callback !== 'function') callback = function () { };
        var guardado = modoGuardadoPagina(name);
        /* «Ahora no» cuenta como vista. Sólo «Ver tour» (forzar) puede volver
           a abrirla sin borrar la marca. */
        if (!name || guardado || (opts.forzar !== true && isDone(name)) ||
            state.preguntaDialog || setupVisible() ||
            typeof document.createElement !== 'function') {
            callback(null);
            return;
        }
        var seccion = nombreSeccionActual();
        var dialog = document.createElement('dialog');
        if (!dialog || typeof dialog.addEventListener !== 'function' ||
            typeof dialog.querySelector !== 'function') {
            callback(null);
            return;
        }
        dialog.id = 'cc-tour-modo-dialog';
        dialog.className = 'cc-tour__modo-dialog';
        dialog.setAttribute('aria-labelledby', 'cc-tour-modo-title');
        dialog.setAttribute('aria-describedby', 'cc-tour-modo-texto');
        /* El form con method="dialog" es lo que fija returnValue al pulsar
           cada opción; sin él, los botones type="submit" no harían nada. */
        dialog.innerHTML =
            '<h1 id="cc-tour-modo-title">' + t('tour.elegir.title', { seccion: seccion }) + '</h1>' +
            '<p id="cc-tour-modo-texto" class="cc-tour__modo-texto">' +
                t('tour.elegir.body', { seccion: seccion }) + '</p>' +
            '<form method="dialog" class="cc-tour__modo-form">' +
                '<div class="cc-tour__modo-opciones">' +
                    '<button type="submit" name="modo" value="normal" class="cc-tour__modo-opcion" autofocus>' +
                        '<strong>' + t('tour.elegir.normal') + '</strong>' +
                        '<span>' + t('tour.elegir.normal_detalle') + '</span>' +
                    '</button>' +
                    '<button type="submit" name="modo" value="avanzado" class="cc-tour__modo-opcion cc-tour__modo-opcion--avanzado">' +
                        '<strong>' + t('tour.elegir.avanzado') + '</strong>' +
                        '<span>' + t('tour.elegir.avanzado_detalle') + '</span>' +
                    '</button>' +
                '</div>' +
                '<div class="cc-tour__modo-foot">' +
                    '<span>' + t('tour.elegir.nota') + '</span>' +
                    '<button type="submit" value="cancelar" class="cc-tour__modo-cancelar">' +
                        t('tour.elegir.cancelar') + '</button>' +
                '</div>' +
            '</form>';

        dialog.addEventListener('close', function () {
            var elegido = dialog.returnValue;
            dialog.returnValue = '';
            var valido = MODOS.indexOf(elegido) >= 0 ? elegido : null;
            /* "Ahora no" marca la página como vista (en ambos modos) para que
               no vuelva a aparecer; «Ver tour» sigue abriéndola cuando se pide. */
            if (valido) {
                guardarModoPagina(name, valido);
            } else {
                markDoneSinModo(name);
            }
            if (dialog.parentNode) dialog.parentNode.removeChild(dialog);
            state.preguntaDialog = null;
            callback(valido);
        });

        document.documentElement.appendChild(dialog);
        state.preguntaDialog = dialog;
        if (typeof dialog.showModal === 'function') {
            dialog.showModal();
        } else {
            /* WebView antiguo sin <dialog>: el form method="dialog" tampoco
               cierra, así que cerramos explícitamente desde cada botón. */
            Array.prototype.forEach.call(dialog.querySelectorAll('button'), function (btn) {
                btn.addEventListener('click', function () { dialog.close(btn.value); });
            });
            dialog.setAttribute('open', '');
        }
        var primero = dialog.querySelector('[autofocus]') || dialog.querySelector('button');
        if (primero && typeof primero.focus === 'function') primero.focus();
    }

    function preguntarYEmpezar(name, opts) {
        opts = opts || {};
        if (!name || state.active || state.preguntaDialog || setupVisible()) return;
        if (state.ultimaPagina === name && opts.forzar !== true) return;
        state.ultimaPagina = name;
        var tour = guion(name);
        if (!tour) return;
        function preguntar() {
            preguntarModo(name, function (modo) {
                if (modo && (opts.forzar === true || !isDone(name))) {
                    start(name, { autostart: opts.autostart === true, modo: modo });
                }
            }, { forzar: opts.forzar === true });
        }
        if (tour.waitFor && (!document.querySelector || !document.querySelector(tour.waitFor))) {
            waitForElement(tour.waitFor, 3000, preguntar);
        } else {
            preguntar();
        }
    }

    function observarCambiosDePagina() {
        if (typeof setInterval !== 'function') return;
        setInterval(function () {
            if (state.active || state.preguntaDialog || setupVisible()) return;
            var nombre = nombreTourSeccionActual();
            if (nombre && nombre !== state.ultimaPagina) preguntarYEmpezar(nombre, { autostart: false });
        }, 250);
    }

    function start(name, opts) {
        opts = opts || {};
        var modo = MODOS.indexOf(opts.modo) >= 0 ? opts.modo : modoEfectivo(name);
        var tour = opts.tour || ((modo === 'avanzado' && toursAvanzados[name])
            ? toursAvanzados[name] : tours[name]);
        if (!tour) { log(t('onboarding.tour_no_encontrado', { id: name })); return; }
        if (state.active) finish();
        var guionBase = tours[name] || tour;

        var go = function () {
            prepararNavParaGuion(tour);
            var guionFinal = tour;
            if (modo === 'avanzado' && !opts.tour && tours[name]) {
                guionFinal = construirTourAvanzadoDetallado(name, guionBase) || tour;
            }
            state.active = { name: name, steps: guionFinal.steps, index: 0, modo: modo };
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

    /* Lanza el tour de la sección actual. Mis finanzas y Productividad eligen
       el guion de la pestaña activa; las subpáginas de Configuración, el suyo.
       Si no hay guion propio, se genera uno en caliente sin navegar. */
    function pestanaActiva(section, atributo) {
        var activa = document.querySelector('#' + section + '-tabs [' + atributo + '].is-activo')
            || document.querySelector('#' + section + '-tabs [' + atributo + '][aria-current="page"]');
        return activa ? activa.getAttribute(atributo) : null;
    }

    function nombreTourSeccionActual() {
        var sec = (typeof seccionActual !== 'undefined' && seccionActual) || 'inicio';
        if (sec === 'mis-finanzas') {
            var tabFin = pestanaActiva('fin', 'data-fin-tab') || 'resumen';
            return tours['finanzas:' + tabFin] ? 'finanzas:' + tabFin : sec;
        }
        if (sec === 'productividad') {
            var tabProd = pestanaActiva('prod', 'data-prod-tab') || 'notas';
            return tours['productividad:' + tabProd] ? 'productividad:' + tabProd : sec;
        }
        if (sec === 'configuracion' && typeof configuracionVista !== 'undefined'
            && configuracionVista !== 'hub' && tours['config:' + configuracionVista]) {
            return 'config:' + configuracionVista;
        }
        return sec;
    }

    function startCurrentSection() {
        var sec = (typeof seccionActual !== 'undefined' && seccionActual) || 'inicio';
        var name = nombreTourSeccionActual();
        var modo = modoGuardadoPagina(name);
        if (!modo) {
            /* «Ver tour» se invoca explícitamente: debe mostrarse aunque
               «Ahora no» haya marcado la página como vista. */
            preguntarYEmpezar(name, { autostart: false, forzar: true });
            return;
        }
        var tour = guion(name);
        if (!tour || (tour.section && tour.section !== sec)) {
            start(name, { stay: true, tour: construirTourSeccionActual(), modo: modo });
        } else {
            /* No pasar `tour`: en avanzado start() construye el recorrido
               detallado leyendo los controles reales de esta página. */
            start(name, { stay: true, modo: modo });
        }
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
        restaurarNavTour();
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
            requestAnimationFrame(function () {
                /* Al cambiar de idioma se vuelve a renderizar la sección y los
                   nodos que señalaban los pasos detallados pueden desaparecer.
                   Reconstruimos esos pasos contra el DOM nuevo. */
                if (state.active && state.active.modo === 'avanzado' && tours[state.active.name]) {
                    var nuevo = construirTourAvanzadoDetallado(state.active.name, tours[state.active.name]);
                    if (nuevo && nuevo.steps.length) {
                        state.active.steps = nuevo.steps;
                        state.active.index = Math.min(state.active.index, nuevo.steps.length - 1);
                    }
                }
                if (state.active) render({ silent: true });
            });
        });
    }

    /* ================================================================== */
    /* Auto-start                                                         */
    /* ================================================================== */
    function setupVisible() {
        var setup = document.getElementById('setup-screen');
        return !!(setup && getComputedStyle(setup).display !== 'none');
    }

    function autoStart(name) {
        if (!guion(name)) return;
        if (isDone(name)) return;
        if (state.active) return;
        if (setupVisible()) return;
        clearTimeout(state._autoTimer);
        var run = function () {
            state._autoTimer = setTimeout(function () {
                if (!state.active && !isDone(name) && !setupVisible()) {
                    preguntarYEmpezar(name, { autostart: true });
                }
            }, 600);
        };
        if (typeof i18nListo !== 'undefined' && i18nListo && i18nListo.then) {
            i18nListo.then(run);
        } else {
            run();
        }
    }

    /* La BD es la fuente de verdad; localStorage es sólo el espejo síncrono.
       Se consulta antes del auto-start para que el primer tour use el guion
       elegido en el wizard o en Preferencias. */
    function sincronizarModoBD() {
        if (typeof fetch !== 'function') return Promise.resolve();
        try {
            return fetch('/api/configuracion')
                .then(function (r) { return r.ok ? r.json() : null; })
                .then(function (filas) {
                    if (!Array.isArray(filas)) return;
                    for (var i = 0; i < filas.length; i++) {
                        if (filas[i].clave === 'ONBOARDING_MODE' && MODOS.indexOf(filas[i].valor) >= 0) {
                            setModo(filas[i].valor);
                            return;
                        }
                    }
                })
                .catch(function () { /* sin API: se conserva el espejo local */ });
        } catch (e) { return Promise.resolve(); /* entorno sin fetch */ }
    }

    function arranqueAutomatico() {
        var modoListo = sincronizarModoBD();
        function iniciar() {
            var intentos = 0;
            (function esperar() {
                intentos++;
                if (setupVisible()) {
                    // El wizard de primera instalación manda: el tour de Inicio
                    // nunca debe aparecer encima ni robar el foco mientras se
                    // está creando la base de datos.
                    if (intentos > 400) return;
                    setTimeout(esperar, 100);
                    return;
                }
                var listo = document.getElementById('in-core');
                if (listo || intentos > 80) {
                    var enInicio = typeof seccionActual === 'undefined' || seccionActual === 'inicio';
                    if (listo && enInicio) autoStart('inicio');
                    return;
                }
                setTimeout(esperar, 100);
            })();
        }
        if (modoListo && typeof modoListo.then === 'function') {
            modoListo.then(iniciar, iniciar);
        } else {
            iniciar();
        }
    }
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', arranqueAutomatico, { once: true });
    } else {
        arranqueAutomatico();
    }
    observarCambiosDePagina();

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
        tourActual: nombreTourSeccionActual,
        autoStart: autoStart,
        isDone: isDone,
        reset: reset,
        resetAll: resetAll,
        restart: function (name) { reset(name); start(name); },
        refreshLanguage: refreshLanguage,
        isActive: function () { return !!state.active; },
        tours: tours,
        isMobile: isMobile,
        getModo: getModo,
        setModo: setModo,
        modoPagina: modoGuardadoPagina,
        preguntarModo: preguntarModo,
        toursAvanzados: toursAvanzados,
        guion: guion,
        claveProgreso: claveProgreso,
    };
    window.CCOnboarding = window.VexiOnboarding;
})();
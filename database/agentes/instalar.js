/**
 * Instalación idempotente del sistema de agentes sobre una BD existente.
 * - Registra el catálogo de herramientas.
 * - Crea los agentes de plantilla si no existen.
 *
 * Se usa desde database/seed.js y desde el botón "Iniciar servicio"
 * del panel (después de aplicar schema.sql con init.js).
 */
const fs = require("node:fs");
const path = require("node:path");
const herramientas = require("../../private/agents/herramientas");
const motor = require("./motor");

function instalar(db, { verbose = false } = {}) {
    const log = (msg) => { if (verbose) console.log(msg); };

    const insertHerramienta = db.prepare(`
        INSERT INTO herramientas (nombre, nivel, descripcion_i18n, esquema_args)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(nombre) DO UPDATE SET
            nivel = excluded.nivel,
            descripcion_i18n = excluded.descripcion_i18n,
            esquema_args = excluded.esquema_args
    `);
    for (const nombre of herramientas.listarNombres()) {
        const h = herramientas.get(nombre);
        insertHerramienta.run(
            nombre,
            h.nivel,
            JSON.stringify(h.descripcion || {}),
            JSON.stringify(h.esquema || {})
        );
    }
    log(`[agentes] ${herramientas.listarNombres().length} herramientas registradas.`);

    // Comandos globales por defecto (la lista blanca base).
    // Los agentes pueden sumar los suyos en agentes_comandos_permitidos.
    try {
        const comandos = require("../../private/agents/comandos");
        const yaHay = db.prepare(
            "SELECT COUNT(*) AS n FROM agentes_comandos_permitidos WHERE agente_id IS NULL"
        ).get().n;
        if (!yaHay) {
            const insertar = db.prepare(`
                INSERT INTO agentes_comandos_permitidos
                    (agente_id, ejecutable, patron_args, nivel, activo)
                VALUES (NULL, ?, ?, ?, 1)
            `);
            for (const c of comandos.PERMITIDOS_POR_DEFECTO) {
                insertar.run(c.ejecutable, c.patron_args, c.nivel);
            }
            log(`[agentes] ${comandos.PERMITIDOS_POR_DEFECTO.length} comandos globales registrados.`);
        }
    } catch (e) {
        log(`[agentes] No se pudieron sembrar comandos: ${e.message}`);
    }

    const insertAgente = db.prepare(`
        INSERT OR IGNORE INTO agentes
            (nombre, descripcion, activo, workspace_id, modo, max_pasos, max_preguntas,
             requiere_aprobacion_nivel, permite_datos_sensibles, iniciable_por_voz, plan_obligatorio)
        VALUES (?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertPrompt = db.prepare(`
        INSERT OR IGNORE INTO agentes_prompts (agente_id, idioma, prompt_sistema)
        VALUES (?, ?, ?)
    `);
    const insertHerramientaAgente = db.prepare(`
        INSERT OR IGNORE INTO agentes_herramientas (agente_id, herramienta)
        VALUES (?, ?)
    `);

    let creados = 0;
    for (const plantilla of motor.listarPlantillas()) {
        const r = insertAgente.run(
            plantilla.nombre,
            plantilla.descripcion,
            plantilla.modo,
            plantilla.max_pasos,
            plantilla.max_preguntas || 5,
            plantilla.requiere_aprobacion_nivel,
            plantilla.permite_datos_sensibles ? 1 : 0,
            plantilla.iniciable_por_voz ? 1 : 0,
            plantilla.plan_obligatorio ? 1 : 0
        );
        if (!r.changes) continue;

        const agente = db.prepare("SELECT id FROM agentes WHERE nombre = ?").get(plantilla.nombre);
        if (!agente) continue;
        for (const idioma of motor.idiomasDisponibles(plantilla.id)) {
            const prompt = motor.getDefault(plantilla.id, idioma);
            if (prompt) insertPrompt.run(agente.id, idioma, prompt);
        }
        for (const h of plantilla.herramientas || []) {
            insertHerramientaAgente.run(agente.id, h);
        }
        creados++;
    }
    log(`[agentes] ${creados} agentes de plantilla creados.`);
    return { herramientas: herramientas.listarNombres().length, agentes: creados };
}

module.exports = { instalar };

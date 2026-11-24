/**
 * Invalidación de caches remotos.
 *
 * El panel admin corre en :4002. Cerebro corre en :4000 y vexIA en
 * :3000. Cada uno tiene su propio cache de:
 *   - cerebro  → prompt del clasificador + cadena de proveedores (30s TTL)
 *   - vexIA   → config de plugins + proveedores con roles (30s TTL)
 *
 * Cuando el admin escribe en la BD (prompts, plugins, proveedores), esos
 * caches quedan stale hasta que expire el TTL. Este helper notifica a
 * ambos servicios para que invaliden inmediatamente.
 *
 * Los fetch son fire-and-forget: si un servicio está caído, no rompe
 * el handler del admin. El TTL de 30s actúa como red de seguridad.
 */

function crearInvalidacionCaches({
    cerebroUrl,
    vexIAUrl,
    logger = console,
    timeoutMs = 2000,
    fetchImpl = fetch,
    localInvalidar = null,
}) {
    /**
     * @param {string} motivo - texto corto para el log ("prompt", "plugin config", etc.)
     */
    function invalidar(motivo = "") {
        // Cache en proceso del scheduler de rutinas: se limpia siempre,
        // incluso si los servicios remotos están caídos.
        if (typeof localInvalidar === "function") {
            try { localInvalidar(); } catch (e) {
                logger.warn(`[cache] no se pudo invalidar la cache local: ${e.message}`);
            }
        }
        const urls = [
            { servicio: "cerebro", url: `${cerebroUrl}/refrescar-cache` },
            { servicio: "vexIA", url: `${vexIAUrl}/refrescar-cache` },
        ];

        const tareas = urls.map(({ servicio, url }) =>
            fetchImpl(url, {
                method: "POST",
                signal: AbortSignal.timeout(timeoutMs),
            })
                .then((r) => ({ servicio, ok: r.ok, status: r.status }))
                .catch((e) => ({ servicio, ok: false, error: e.message }))
        );

        return Promise.allSettled(tareas).then((resultados) => {
            const valores = resultados.map((r) => r.value || r.reason);
            const exitos = valores.filter((v) => v && v.ok).length;
            if (exitos < urls.length) {
                const fallidos = valores
                    .filter((v) => v && !v.ok)
                    .map((v) => v.servicio)
                    .join(", ");
                logger.warn(`[cache] invalidación parcial (${motivo}): ${exitos}/${urls.length} (falló: ${fallidos})`);
            } else if (motivo) {
                logger.log(`[cache] invalidado (${motivo}): ${exitos}/${urls.length}`);
            }
        });
    }

    return { invalidar };
}

module.exports = { crearInvalidacionCaches };
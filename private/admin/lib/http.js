/**
 * Utilidades HTTP compartidas.
 */

/**
 * Consulta un endpoint local y devuelve información real de la respuesta.
 * `acceptAnyStatus` sirve para servicios que exponen un puerto HTTP pero no
 * implementan GET en la ruta raíz (por ejemplo, el servidor de transcripción).
 */
async function probe(url, { acceptAnyStatus = false, timeoutMs = 1500 } = {}) {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const r = await fetch(url, {
            signal: controller.signal,
            redirect: "manual",
        });
        const status = Number(r.status);
        return {
            reachable: true,
            ok: r.ok || acceptAnyStatus,
            http_ok: r.ok,
            status,
            error: null,
            latency_ms: Date.now() - startedAt,
        };
    } catch (error) {
        return {
            reachable: false,
            ok: false,
            http_ok: false,
            status: null,
            error: error?.name === "AbortError"
                ? `Timeout de ${timeoutMs} ms`
                : String(error?.message || error),
            latency_ms: Date.now() - startedAt,
        };
    } finally {
        clearTimeout(timer);
    }
}

async function ping(url) {
    const resultado = await probe(url);
    return resultado.ok;
}

module.exports = { ping, probe };

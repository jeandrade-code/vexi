/**
 * Bucle del agente: modelo -> herramienta -> resultado -> modelo.
 *
 * El modelo nunca toca archivos. Solo propone llamadas a herramientas;
 * el ejecutor las valida y las corre. Todo queda registrado.
 */
const path = require("node:path");
const { leerAgentsMd, mapaProyecto, resumirHistorial } = require("./contexto");
const herramientas = require("./herramientas");
const ejecutor = require("./ejecutor");
const proveedorAgente = require("./proveedor-agente");
const config = require("./config");

// Nunca guardar en logs/pasos una URL con la API key del proveedor.
const _seguro = (e) => proveedorAgente.sanitizarError(e?.message || e);
const { crearServicioPrompts } = require("./prompts");

function idiomaActivo(db) {
    try {
        const fila = db.prepare("SELECT valor FROM configuracion WHERE clave = 'IDIOMA'").get();
        return fila?.valor === "en" ? "en" : "es";
    } catch {
        return "es";
    }
}

function promptAgente(db, agenteId, idioma) {
    try {
        let fila = db.prepare(
            "SELECT prompt_sistema FROM agentes_prompts WHERE agente_id = ? AND idioma = ?"
        ).get(agenteId, idioma);
        if (!fila) {
            fila = db.prepare(
                "SELECT prompt_sistema FROM agentes_prompts WHERE agente_id = ? AND idioma = 'es'"
            ).get(agenteId);
        }
        return fila?.prompt_sistema || "";
    } catch {
        return "";
    }
}

function construirSistema({ db, rutas, agente, tarea, rutaTrabajo, permitidas, idioma }) {
    const prompts = crearServicioPrompts(db, rutas);
    const rol = promptAgente(db, agente.id, idioma);
    const agentsMd = leerAgentsMd(rutaTrabajo);
    const mapa = mapaProyecto(rutaTrabajo);
    const reglas = prompts.obtenerAplicado("agente.reglas_sistema", {
        herramientas: permitidas.join(", "),
        workspace: rutaTrabajo,
        modo: agente.modo === "solo_lectura" ? "SOLO LECTURA" : "ESCRITURA",
    }, idioma);

    return [
        rol,
        "",
        reglas,
        "",
        "",
        `Workspace: ${rutaTrabajo}`,
        agente.modo === "solo_lectura"
            ? "Modo: SOLO LECTURA. No modifiques archivos ni ejecutes comandos que escriban."
            : "Modo: ESCRITURA. Trabajá solo dentro del workspace y verificá tus cambios.",
        "",
        agentsMd ? `=== AGENTS.md DEL PROYECTO ===\n${agentsMd}` : "",
        "",
        mapa ? `=== MAPA DEL PROYECTO ===\n${mapa}` : "",
        "",
        `=== OBJETIVO DE LA TAREA #${tarea.id} ===`,
        tarea.objetivo,
    ].filter((x) => x !== null && x !== undefined).join("\n");
}

async function llamarCadena({ db, agente, sistema, mensajes, esquemas, timeoutMs, registro, tareaId }) {
    const cadena = proveedorAgente.obtenerCadena(db, agente.id);
    if (!cadena.length) {
        throw new Error("No hay proveedores de IA activos configurados.");
    }

    const enfriamientoMs = Math.max(0, config.entero(db, "AGENTES_PROVEEDOR_ENFRIAMIENTO_MS", 60000));
    const errores = [];
    let huboEnfriados = false;

    for (const proveedor of cadena) {
        const enfriado = proveedorAgente.estaEnfriado(proveedor.id);
        if (enfriado) {
            huboEnfriados = true;
            registro?.evento(tareaId, `Proveedor ${proveedor.nombre} en enfriamiento, se salta (${Math.ceil((enfriado.hasta - Date.now()) / 1000)} s): ${enfriado.motivo}`);
            continue;
        }

        const timeoutProveedor = Math.max(
            5000,
            Math.min(timeoutMs, Number(proveedor.timeout_ms) || timeoutMs)
        );
        try {
            const r = await proveedorAgente.llamarProveedor({
                proveedor,
                modelo: proveedor.modelo,
                sistema,
                mensajes,
                herramientas: esquemas,
                timeoutMs: timeoutProveedor,
            });
            return { ...r, proveedor };
        } catch (e) {
            errores.push(`${proveedor.nombre}: ${_seguro(e)}`);
            registro?.evento(tareaId, `Proveedor ${proveedor.nombre} falló: ${_seguro(e)}`);
            if (enfriamientoMs > 0) {
                proveedorAgente.enfriar(proveedor.id, enfriamientoMs, _seguro(e));
            }
        }
    }

    if (!errores.length && huboEnfriados) {
        registro?.evento(tareaId, "Todos los proveedores estaban en enfriamiento; reintento forzado.");
        for (const proveedor of cadena) {
            const timeoutProveedor = Math.max(
                5000,
                Math.min(timeoutMs, Number(proveedor.timeout_ms) || timeoutMs)
            );
            try {
                const r = await proveedorAgente.llamarProveedor({
                    proveedor,
                    modelo: proveedor.modelo,
                    sistema,
                    mensajes,
                    herramientas: esquemas,
                    timeoutMs: timeoutProveedor,
                });
                return { ...r, proveedor };
            } catch (e) {
                errores.push(`${proveedor.nombre}: ${_seguro(e)}`);
                registro?.evento(tareaId, `Proveedor ${proveedor.nombre} falló (reintento): ${_seguro(e)}`);
            }
        }
    }

    throw new Error(`Todos los proveedores fallaron:\n${errores.join("\n")}`);
}

async function generarPlan({ db, rutas, agente, tarea, rutaTrabajo, idioma, timeoutMs, registro }) {
    const prompts = crearServicioPrompts(db, rutas);
    const sistema = prompts.obtenerAplicado("agente.planificador", {
        workspace: rutaTrabajo,
        agents_md: leerAgentsMd(rutaTrabajo) || "",
        objetivo: tarea.objetivo,
    }, idioma);

    const r = await llamarCadena({
        db,
        agente,
        sistema,
        mensajes: [{ role: "user", content: `Objetivo: ${tarea.objetivo}` }],
        esquemas: [],
        timeoutMs,
        registro,
        tareaId: tarea.id,
    });
    return r.texto || "(El modelo no devolvió un plan.)";
}

async function ejecutarTarea({ db, rutas, registro, orquestador, respaldos, agente, tarea, workspace, rutaTrabajo }) {
    const idioma = idiomaActivo(db);
    const maxPasos = Math.max(1, Number(agente.max_pasos) || config.entero(db, "AGENTES_MAX_PASOS_DEFECTO", 25));
    const timeoutPaso = Math.max(5000, config.entero(db, "AGENTES_TIMEOUT_PASO_MS", 90000));
    const timeoutTarea = Math.max(timeoutPaso, config.entero(db, "AGENTES_TIMEOUT_TAREA_MS", 900000));
    const maxBytes = Math.max(1000, config.entero(db, "AGENTES_MAX_BYTES_LECTURA", 200000));
    const maxResultado = Math.max(1000, config.entero(db, "AGENTES_MAX_RESULTADO_CHARS", 12000));
    const maxLlamadas = Math.max(maxPasos, config.entero(db, "AGENTES_PRESUPUESTO_LLAMADAS", 200));
    const inicio = Date.now();

    const permitidas = ejecutor.cargarPermitidas(db, agente);
    const esquemas = herramientas.esquemasParaModelo(permitidas, idioma);
    const sistema = construirSistema({ db, rutas, agente, tarea, rutaTrabajo, permitidas, idioma });

    const ctx = {
        db,
        rutas,
        agente,
        tarea,
        workspace,
        rutaTrabajo,
        respaldos: respaldos || { conResp: async (_c, _s, fn) => fn() },
        prompts: crearServicioPrompts(db, rutas),
        equipo: orquestador?.equipo || null,
        registro,
        maxBytesLectura: maxBytes,
        maxResultadoChars: maxResultado,
        timeoutComandoMs: Math.min(timeoutPaso, 120000),
        timeoutRegexMs: Math.max(500, config.entero(db, "AGENTES_BUSCAR_TIMEOUT_MS", 3000)),
        herramientasPermitidas: permitidas,
        comandosPermitidos: ejecutor.cargarComandos(db, agente),
        pedirAprobacion: (accion, detalle) => orquestador.solicitarAprobacion(tarea.id, accion, detalle),
        preguntarAgente: (destino, pregunta) => orquestador.preguntarAgente({
            tarea, agente, destino, pregunta, profundidad: tarea.profundidad || 0,
        }),
        delegarTarea: (destino, objetivo) => orquestador.delegarTarea({
            tarea, agente, destino, objetivo, profundidad: tarea.profundidad || 0,
        }),
        notas: [],
        terminado: false,
        resumenFinal: null,
        // Estado para la pregunta post-tarea
        ultimoEstadoTarea: null,
        preguntaRealizada: false,
        escuchaActiva: true,
        tareaFinal: null,
        objetivoOriginal: tarea.objetivo,
    };

    let mensajes = [
        { role: "user", content: `Objetivo de la tarea:\n${tarea.objetivo}\n\nEmpezá explorando el workspace.` },
    ];

    if (agente.plan_obligatorio) {
        const plan = await generarPlan({ db, rutas, agente, tarea, rutaTrabajo, idioma, timeoutMs: timeoutPaso, registro });
        registro?.publicar?.("agente_plan", {
            tareaId: tarea.id,
            items: String(plan).split(/\r?\n/).filter((l) => /^\s*[-*\d]+[.)]?\s+/.test(l)).slice(0, 20)
                .map((texto, i) => ({ numero: i + 1, texto: texto.replace(/^\s*[-*\d]+[.)]?\s+/, "").slice(0, 300), estado: "pendiente" })),
            resumen: "Plan propuesto",
        });
        const aprobado = await orquestador.solicitarAprobacion(tarea.id, "plan", plan);
        if (!aprobado) {
            ctx.ultimoEstadoTarea = "cancelada";
            return {
                estado: "cancelada",
                resumen: "El usuario rechazó el plan.",
                tienePreguntaPostTarea: false,
            };
        }
        mensajes = [
            { role: "user", content: `Objetivo de la tarea:\n${tarea.objetivo}` },
            { role: "assistant", content: `Plan aprobado por el usuario:\n${plan}` },
            { role: "user", content: "Ejecutá el plan aprobado. Usá las herramientas disponibles y terminá con terminar_tarea." },
        ];
    }

    let llamadas = 0;
    let numero = 0;
    let ultimoError = null;
    let usoHerramienta = false;
    let empujones = 0;
    const MAX_EMPUJONES = 1;

    for (let paso = 1; paso <= maxPasos; paso++) {
        if (Date.now() - inicio > timeoutTarea) {
            ctx.ultimoEstadoTarea = "limite_alcanzado";
            return {
                estado: "limite_alcanzado",
                resumen: "Se alcanzó el tiempo máximo de la tarea.",
                tienePreguntaPostTarea: ctx.preguntaRealizada,
            };
        }
        if (llamadas >= maxLlamadas || (orquestador?.consumirLlamada && !orquestador.consumirLlamada(tarea.id))) {
            ctx.ultimoEstadoTarea = "limite_alcanzado";
            return {
                estado: "limite_alcanzado",
                resumen: "Se alcanzó el presupuesto de llamadas al modelo.",
                tienePreguntaPostTarea: ctx.preguntaRealizada,
            };
        }

        const actual = db.prepare("SELECT estado FROM agentes_tareas WHERE id = ?").get(tarea.id);
        if (!actual || actual.estado === "cancelada") {
            ctx.ultimoEstadoTarea = "cancelada";
            return {
                estado: "cancelada",
                resumen: "Tarea cancelada por el usuario.",
                tienePreguntaPostTarea: false,
            };
        }

        numero++;
        llamadas++;
        const t0 = Date.now();
        let respuesta;
        try {
            respuesta = await llamarCadena({
                db,
                agente,
                sistema,
                mensajes: resumirHistorial(mensajes, Math.floor(maxResultado * 1.5)),
                esquemas,
                timeoutMs: timeoutPaso,
                registro,
                tareaId: tarea.id,
            });
        } catch (e) {
            // Guardar el mensaje ya saneado: el error crudo puede incluir
            // la URL del proveedor con la API key en querystring.
            ultimoError = { message: _seguro(e) };
            ctx.ultimoEstadoTarea = "fallida";
            registro.paso({
                tareaId: tarea.id,
                numero,
                respuesta: null,
                error: _seguro(e),
                ok: false,
                duracionMs: Date.now() - t0,
            });
            return {
                estado: "fallida",
                resumen: `Error de proveedor: ${_seguro(e)}`,
                tienePreguntaPostTarea: ctx.preguntaRealizada,
            };
        }

        const duracion = Date.now() - t0;
        const toolCalls = respuesta.toolCalls || [];

        if (!toolCalls.length) {
            const texto = String(respuesta.texto || "").trim();
            registro.paso({
                tareaId: tarea.id,
                numero,
                proveedor: respuesta.proveedorNombre,
                modelo: respuesta.modelo,
                tokensEntrada: respuesta.uso?.entrada,
                tokensSalida: respuesta.uso?.salida,
                duracionMs: duracion,
                respuesta: texto || "(sin texto)",
                ok: true,
            });

            // Política: responder solo texto NO cierra la tarea inmediatamente.
            if (!usoHerramienta && empujones < MAX_EMPUJONES) {
                empujones++;
                if (texto) mensajes.push({ role: "assistant", content: texto });
                mensajes.push({
                    role: "user",
                    content: ctx.prompts.obtener("agente.empujon", idioma),
                });
                registro.evento(tarea.id, "Respuesta solo-texto sin herramientas; se pide un empujón al modelo.");
                continue;
            }

            if (!texto && !usoHerramienta) {
                ctx.ultimoEstadoTarea = "fallida";
                return {
                    estado: "fallida",
                    resumen: "El modelo no devolvió contenido útil (ni herramientas ni informe) después de múltiples empujones.",
                    tienePreguntaPostTarea: ctx.preguntaRealizada,
                };
            }

            if (texto) mensajes.push({ role: "assistant", content: texto });
            ctx.ultimoEstadoTarea = "terminada";
            ctx.tareaFinal = texto || "El agente no devolvió un informe.";
            ctx.terminado = true;

            // === PREGUNTA POST-TAREA (terminada) ===
            if (ctx.escuchaActiva && !ctx.preguntaRealizada && ctx.ultimoEstadoTarea !== "cancelada") {
                ctx.preguntaRealizada = true;
                const objetivoResumido = ctx.objetivoOriginal ? ctx.objetivoOriginal.slice(0, 50) + (ctx.objetivoOriginal.length > 50 ? "..." : "") : "la tarea";
                const pregunta = ctx.prompts.obtenerAplicado("agente.pregunta_post_tarea", { objetivo: objetivoResumido }, idioma);
                mensajes.push({ role: "user", content: pregunta });
            }
            return {
                estado: "terminada",
                resumen: ctx.tareaFinal,
                tienePreguntaPostTarea: ctx.preguntaRealizada,
            };
        }

        usoHerramienta = true;

        // Un modelo puede devolver varias tool_calls en un solo turno.
        // Ejecutar solo la primera dejaba la tarea "terminada" a medias.
        const listaLlamadas = toolCalls.slice(0, 5);
        let llamadasEjecutadas = 0;
        for (const [indice, llamada] of listaLlamadas.entries()) {
            let resultado = "";
            let ok = true;
            let error = null;

            try {
                if (!permitidas.includes(llamada.nombre)) {
                    throw new Error(`Herramienta no permitida: ${llamada.nombre}`);
                }
                resultado = await ejecutor.ejecutar({
                    ctx,
                    nombre: llamada.nombre,
                    args: llamada.args || {},
                });
            } catch (e) {
                ok = false;
                error = _seguro(e);
                resultado = `ERROR: ${_seguro(e)}`;
            }

            registro.paso({
                tareaId: tarea.id,
                numero: numero + indice,
                proveedor: respuesta.proveedorNombre,
                modelo: respuesta.modelo,
                tokensEntrada: respuesta.uso?.entrada,
                tokensSalida: respuesta.uso?.salida,
                duracionMs: duracion,
                respuesta: indice === 0 ? respuesta.texto || null : null,
                herramienta: llamada.nombre,
                args: llamada.args || {},
                resultado,
                ok,
                error,
            });

            mensajes.push({
                role: "assistant",
                content: indice === 0 && respuesta.texto
                    ? `${respuesta.texto}\n\n[Herramienta: ${llamada.nombre} ${JSON.stringify(llamada.args || {})}]`
                    : `[Herramienta: ${llamada.nombre} ${JSON.stringify(llamada.args || {})}]`,
            });
            mensajes.push({
                role: "user",
                content: `RESULTADO DE ${llamada.nombre}:\n${resultado}`,
            });

            llamadasEjecutadas++;
            // terminar_tarea marca ctx.terminado desde dentro de la herramienta:
            // las llamadas posteriores de la misma tanda NO deben ejecutarse.
            if (ctx.terminado) break;
        }
        // `numero` cuenta turnos del modelo; cada llamada ejecutada de la
        // tanda ocupó un número de paso. Correr el contador evita repetir
        // 2,3,4... en la siguiente iteración (auditoría y UI duplicadas).
        numero += Math.max(0, llamadasEjecutadas - 1);

        // Si la tarea terminó vía ctx.terminado (desde dentro de la herramienta control)
        if (ctx.terminado) {
            ctx.ultimoEstadoTarea = "terminada";
            ctx.tareaFinal = ctx.tareaFinal || ctx.resumenFinal;

            // === PREGUNTA POST-TAREA (terminada vía herramienta) ===
            if (ctx.escuchaActiva && !ctx.preguntaRealizada && ctx.ultimoEstadoTarea !== "cancelada") {
                ctx.preguntaRealizada = true;
                const objetivoResumido = ctx.objetivoOriginal ? ctx.objetivoOriginal.slice(0, 50) + (ctx.objetivoOriginal.length > 50 ? "..." : "") : "la tarea";
                const pregunta = ctx.prompts.obtenerAplicado("agente.pregunta_post_tarea", { objetivo: objetivoResumido }, idioma);
                mensajes.push({ role: "user", content: pregunta });
            }

            return {
                estado: "terminada",
                resumen: ctx.tareaFinal || "Tarea terminada.",
                tienePreguntaPostTarea: ctx.preguntaRealizada,
            };
        }
    }

    ctx.ultimoEstadoTarea = "limite_alcanzado";
    return {
        estado: "limite_alcanzado",
        resumen: ultimoError
            ? `Se agotaron los pasos. Último error: ${ultimoError.message}`
            : `Se agotaron los ${maxPasos} pasos sin que el agente terminara. Últimas notas: ${ctx.notas.join(" | ") || "(sin notas)"}`,
        tienePreguntaPostTarea: ctx.preguntaRealizada,
    };
}

module.exports = { ejecutarTarea, idiomaActivo, promptAgente, construirSistema };

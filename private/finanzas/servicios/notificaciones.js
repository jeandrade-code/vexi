// ============================================================
// Mis Finanzas — avisos reales (bandeja + Windows opcional)
// ------------------------------------------------------------
// Reutiliza la bandeja persistente de Vexi y su dedupe. No crea
// notificaciones ficticias: cada aviso nace de una ocurrencia, un
// presupuesto o una meta con datos almacenados.
// ============================================================
"use strict";

const ctx = require("./contexto");
const obligaciones = require("./obligaciones");
const presupuestos = require("./presupuestos");
const { leerFlag } = require("../../organizacion/config-notificaciones");

function listar(db, filtros = {}) {
  const where = [];
  const valores = [];
  if (filtros.estado) { where.push("estado = ?"); valores.push(String(filtros.estado)); }
  if (filtros.tipo) { where.push("tipo = ?"); valores.push(String(filtros.tipo)); }
  return db.prepare(`
    SELECT * FROM fin_avisos ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY creado_en DESC LIMIT ?
  `).all(...valores, Math.min(Number(filtros.limite || 100), 500));
}

function marcar(db, id, estado) {
  const permitidos = ["pendiente", "enviado", "leido", "descartado"];
  if (!permitidos.includes(estado)) throw new Error("Estado de aviso inválido");
  const columna = estado === "enviado" ? ", enviado_en = ?" : "";
  const valores = estado === "enviado" ? [estado, ctx.ahora(), Number(id)] : [estado, Number(id)];
  db.prepare(`UPDATE fin_avisos SET estado = ? ${columna} WHERE id = ?`).run(...valores);
  return db.prepare("SELECT * FROM fin_avisos WHERE id = ?").get(Number(id));
}

/**
 * Ciclo completo: generar avisos desde datos reales, entregarlos por la
// bandeja (y opcionalmente Windows) y marcarlos como enviados.
 */
async function procesar(db, dependencias = {}) {
  const ahora = ctx.ahora();
  const generados = [
    ...obligaciones.generarAvisos(db, ahora),
    ...presupuestos.generarAlertas(db),
  ];
  const bandeja = dependencias.bandeja;
  const notificarWindows = dependencias.notificarWindows;
  const entregados = [];
  const fallidos = [];

  for (const aviso of listar(db, { estado: "pendiente", limite: 200 })) {
    let enBandeja = { emitida: false, motivo: "sin_bandeja" };
    if (bandeja && typeof bandeja.emitir === "function") {
      enBandeja = bandeja.emitir({
        tipo: "sistema",
        origen_id: `finanzas:${aviso.tipo}`,
        clave_dedup: aviso.clave_dedup,
        titulo: aviso.titulo,
        mensaje: aviso.mensaje,
        nivel: aviso.nivel,
        destino: "finanzas",
      });
    }
    let enWindows = { enviado: false, motivo: "no_solicitado" };
    // Esta opción vive en la configuración global de Vexi, no en fin_config.
    // Leerla del ámbito financiero hacía que desactivarla no sirviera.
    // La regla de valores válidos es la misma que en el resto de Vexi:
    // 1, true, si, sí, on (y variantes de mayúsculas y espacios).
    const configurado = leerFlag(db, "NOTIFICACIONES_WINDOWS", true);
    if (enBandeja.emitida && configurado && typeof notificarWindows === "function") {
      try {
        const resultado = await notificarWindows({ titulo: aviso.titulo, mensaje: aviso.mensaje, hablar: false });
        // Un notificador que no devuelve nada se toma como entregado; si
        // devuelve estado, se respeta: el aviso no puede marcarse como
        // enviado si el toast falló.
        const ok = resultado == null ? true : resultado.ok === true;
        enWindows = {
          enviado: ok,
          canal: resultado?.visual?.canal || null,
          motivo: ok ? null : (resultado?.visual?.error || "No se pudo mostrar el aviso"),
        };
      } catch (error) {
        enWindows = { enviado: false, motivo: error.message };
      }
    }
    if (enBandeja.emitida || enBandeja.motivo === "duplicada") {
      marcar(db, aviso.id, "enviado");
      entregados.push({ id: aviso.id, bandeja: enBandeja, windows: enWindows });
    } else {
      fallidos.push({ id: aviso.id, motivo: enBandeja.motivo });
    }
  }
  return { generados, entregados, fallidos };
}

module.exports = { listar, marcar, procesar };

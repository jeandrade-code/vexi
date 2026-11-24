// ============================================================
// BUSCADOR GLOBAL — una sola consulta a todas las fuentes de
// fábrica: notas, recordatorios, memoria, contactos, historial
// de voz, mensajes de chat y fragmentos de documentos indexados.
// ============================================================
"use strict";

const util = require("./util");

function fragmento(texto, q, antes, despues) {
  const s = String(texto || "").replace(/\s+/g, " ").trim();
  const i = s.toLowerCase().indexOf(String(q).toLowerCase());
  if (i < 0) return util.limitarTexto(s, (antes || 60) + (despues || 100));
  const inicio = Math.max(0, i - (antes || 60));
  return (inicio ? "…" : "") + s.slice(inicio, i + (despues || 100)) + (s.length > i + (despues || 100) ? "…" : "");
}

function buscarTabla(db, cfg, q, limite) {
  const like = "%" + util.escaparLike(q) + "%";
  const where = cfg.columnas.map((c) => `IFNULL(${c},'') LIKE ? ESCAPE '\\'`).join(" OR ");
  const sql = `SELECT ${cfg.campos.join(", ")} FROM ${cfg.tabla} WHERE ${where} ORDER BY ${cfg.orden} LIMIT ?`;
  return db.prepare(sql).all(...cfg.columnas.map(() => like), limite);
}

const ALIAS_FILTRO = {
  notas: "nota",
  nota: "nota",
  recordatorios: "recordatorio",
  recordatorio: "recordatorio",
  agenda: "agenda",
  eventos: "agenda",
  evento: "agenda",
  memoria: "memoria",
  datos: "memoria",
  contactos: "contacto",
  contacto: "contacto",
  historial: "historial",
  chat: "chat",
  mensajes: "chat",
  documentos: "documento",
  documento: "documento",
  rutinas: "rutina",
  rutina: "rutina",
};

function filtrosBusqueda(opciones) {
  const crudo = opciones.tipo ?? opciones.tipos ?? opciones.fuente ?? opciones.fuentes ?? "todo";
  const valores = (Array.isArray(crudo) ? crudo : String(crudo).split(","))
    .map((s) => ALIAS_FILTRO[String(s).trim().toLowerCase()] || String(s).trim().toLowerCase())
    .filter(Boolean);
  return new Set(valores);
}

function coincideFiltro(resultado, filtros) {
  if (!filtros.size || filtros.has("todo") || filtros.has("todos")) return true;
  return filtros.has(resultado.fuente) || filtros.has(resultado.tipo);
}

function fechaAgenda(f) {
  const base = String(f.fecha_local || "").trim();
  const hora = String(f.hora_local || "00:00").trim() || "00:00";
  const ms = Date.parse(`${base}T${hora.length === 5 ? `${hora}:00` : hora}`);
  return Number.isFinite(ms) ? ms : 0;
}

function buscar(db, entrada, opciones) {
  const q = String(entrada == null ? "" : (entrada.q ?? entrada.texto ?? entrada)).trim();
  if (q.length < 2) return [];
  const opts = opciones || {};
  const filtros = filtrosBusqueda(opts);
  const tope = Math.min(Number(opts.limite) || util.numeroConfig(db, "BUSCADOR_MAX_RESULTADOS", 50), 200);
  const porFuente = Math.max(5, Math.ceil(tope / 4));
  const resultados = [];

  function agregar(filas, mapa, fuente) {
    for (const fila of filas) {
      const r = mapa(fila);
      if (!r) continue;
      const completo = { ...r, fuente };
      if (!coincideFiltro(completo, filtros)) continue;
      resultados.push({ ...completo, fragmento: fragmento(r.texto || r.fragmento || "", q) });
    }
  }

  const fuentes = [
    {
      nombre: "notas",
      cfg: { tabla: "notas", campos: ["id", "titulo", "contenido", "actualizado_en"],
        columnas: ["titulo", "contenido"], orden: "actualizado_en DESC" },
      mapa: (f) => ({ tipo: "nota", id: f.id, titulo: f.titulo || "(nota sin título)",
        texto: f.contenido, fecha_epoch_ms: f.actualizado_en, seccion: "notas" }),
      fuente: "nota",
    },
    {
      nombre: "recordatorios",
      cfg: { tabla: "recordatorios", campos: ["id", "titulo", "descripcion", "fecha_epoch_ms"],
        columnas: ["titulo", "descripcion"], orden: "fecha_epoch_ms DESC" },
      mapa: (f) => ({ tipo: "recordatorio", id: f.id, titulo: f.titulo,
        texto: f.descripcion, fecha_epoch_ms: f.fecha_epoch_ms, seccion: "recordatorios" }),
      fuente: "recordatorio",
    },
    {
      nombre: "agenda",
      cfg: { tabla: "agenda_eventos", campos: ["id", "titulo", "descripcion", "categoria", "fecha_local", "hora_local", "actualizado_en"],
        columnas: ["titulo", "descripcion", "categoria"], orden: "fecha_local DESC" },
      mapa: (f) => ({ tipo: "agenda", id: f.id, titulo: f.titulo,
        texto: [f.descripcion, f.categoria, f.fecha_local, f.hora_local].filter(Boolean).join(" · "),
        fecha_epoch_ms: fechaAgenda(f) || f.actualizado_en || 0, seccion: "calendario" }),
      fuente: "agenda",
    },
    {
      nombre: "memoria",
      cfg: { tabla: "memoria", campos: ["id", "clave", "valor", "actualizado_en"],
        columnas: ["clave", "valor"], orden: "actualizado_en DESC" },
      mapa: (f) => ({ tipo: "memoria", id: f.id, titulo: f.clave,
        texto: f.valor, fecha_epoch_ms: f.actualizado_en, seccion: "memoria" }),
      fuente: "memoria",
    },
    {
      nombre: "contactos",
      cfg: { tabla: "contactos", campos: ["id", "nombre", "alias", "telefono", "email", "notas", "actualizado_en"],
        columnas: ["nombre", "alias", "telefono", "email", "notas"], orden: "actualizado_en DESC" },
      mapa: (f) => ({ tipo: "contacto", id: f.id, titulo: f.nombre,
        texto: [f.alias, f.telefono, f.email, f.notas].filter(Boolean).join(" · "),
        fecha_epoch_ms: f.actualizado_en, seccion: "contactos" }),
      fuente: "contacto",
    },
    {
      nombre: "historial",
      cfg: { tabla: "historial_turnos", campos: ["id", "contenido", "canal", "rol", "fecha_epoch_ms"],
        columnas: ["contenido"], orden: "fecha_epoch_ms DESC" },
      mapa: (f) => ({ tipo: `historial:${f.canal}`, id: f.id, titulo: f.rol === "user" ? "Dijiste" : "Vexi respondió",
        texto: f.contenido, fecha_epoch_ms: f.fecha_epoch_ms, seccion: "historial" }),
      fuente: "historial",
    },
    {
      nombre: "chat",
      cfg: { tabla: "chat_mensajes", campos: ["id", "chat_id", "content", "role", "creado_en"],
        columnas: ["content"], orden: "creado_en DESC" },
      mapa: (f) => ({ tipo: "chat", id: f.id, titulo: f.role === "user" ? "Mensaje enviado" : "Respuesta del chat",
        texto: f.content, fecha_epoch_ms: f.creado_en, chat_id: f.chat_id, seccion: "chat" }),
      fuente: "chat",
    },
    {
      nombre: "rutinas",
      cfg: { tabla: "rutinas", campos: ["id", "nombre", "descripcion", "accion", "actualizado_en"],
        columnas: ["nombre", "descripcion", "accion"], orden: "actualizado_en DESC" },
      mapa: (f) => ({ tipo: "rutina", id: f.id, titulo: f.nombre,
        texto: [f.descripcion, f.accion].filter(Boolean).join(" · "),
        fecha_epoch_ms: f.actualizado_en, seccion: "rutinas" }),
      fuente: "rutina",
    },
    {
      nombre: "documentos",
      cfg: { tabla: "docs_chunks", campos: ["id", "doc_id", "contenido"],
        columnas: ["contenido"], orden: "id DESC" },
      mapa: (f) => ({ tipo: "documento", id: f.id, titulo: "Documento indexado",
        texto: f.contenido, fecha_epoch_ms: 0, doc_id: f.doc_id, seccion: "chat" }),
      fuente: "documento",
    },
  ];

  for (const fuente of fuentes) {
    try { agregar(buscarTabla(db, fuente.cfg, q, porFuente), fuente.mapa, fuente.fuente); }
    catch { /* una fuente ausente no rompe la búsqueda global */ }
  }

  return resultados
    .sort((a, b) => (b.fecha_epoch_ms || 0) - (a.fecha_epoch_ms || 0))
    .slice(0, tope)
    .map(({ texto, ...resto }) => resto);
}

module.exports = { buscar, fragmento };

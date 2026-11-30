-- ============================================================
-- TAREAS (Productividad)
-- Espacios independientes con tareas detalladas, checklist,
-- anotaciones, adjuntos locales, historial y vÃ­nculos opcionales
-- con Recordatorios/Agenda. Tablas NUEVAS: nunca se reutiliza
-- `workspaces`/`agentes_tareas`, que pertenecen a Agentes.
-- Las fechas son epoch-ms (texto local derivado) como en OrganizaciÃ³n.
-- ============================================================

CREATE TABLE IF NOT EXISTS tareas_espacios (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre        TEXT NOT NULL,
    descripcion   TEXT,
    icono         TEXT NOT NULL DEFAULT 'listChecks',
    color         TEXT NOT NULL DEFAULT '#9fa0fd',
    fecha_inicio  INTEGER,
    fecha_limite  INTEGER,
    estado        TEXT NOT NULL DEFAULT 'activo'
                  CHECK (estado IN ('activo','archivado')),
    archivado_en  INTEGER,
    creado_en     INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS tareas (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    espacio_id        INTEGER NOT NULL REFERENCES tareas_espacios(id) ON DELETE CASCADE,
    titulo            TEXT NOT NULL,
    descripcion       TEXT,
    estado            TEXT NOT NULL DEFAULT 'pendiente'
                      CHECK (estado IN ('pendiente','en_progreso','completada','cancelada')),
    prioridad         TEXT NOT NULL DEFAULT 'normal'
                      CHECK (prioridad IN ('baja','normal','alta','urgente')),
    etiquetas         TEXT NOT NULL DEFAULT '[]',
    fecha_inicio      INTEGER,
    fecha_limite      INTEGER,
    completada_en     INTEGER,
    recordatorio_id   INTEGER REFERENCES recordatorios(id) ON DELETE SET NULL,
    agenda_evento_id  INTEGER REFERENCES agenda_eventos(id) ON DELETE SET NULL,
    creado_en         INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS tareas_checklist (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id    INTEGER NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
    texto       TEXT NOT NULL,
    descripcion TEXT,
    completado  INTEGER NOT NULL DEFAULT 0 CHECK (completado IN (0,1)),
    orden       INTEGER NOT NULL DEFAULT 0,
    creado_en   INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS tareas_anotaciones (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id    INTEGER NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
    texto       TEXT NOT NULL,
    creado_en   INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS tareas_adjuntos (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id      INTEGER NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
    nombre        TEXT NOT NULL,
    nombre_interno TEXT NOT NULL UNIQUE,
    ruta          TEXT NOT NULL,
    tipo_mime     TEXT NOT NULL,
    tamano        INTEGER NOT NULL CHECK (tamano >= 0),
    creado_en     INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS tareas_historial (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id    INTEGER NOT NULL REFERENCES tareas(id) ON DELETE CASCADE,
    espacio_id  INTEGER REFERENCES tareas_espacios(id) ON DELETE SET NULL,
    accion      TEXT NOT NULL,
    detalle     TEXT,
    creado_en   INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS tareas_avisos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    clave_dedup TEXT NOT NULL UNIQUE,
    tarea_id    INTEGER REFERENCES tareas(id) ON DELETE CASCADE,
    espacio_id  INTEGER REFERENCES tareas_espacios(id) ON DELETE CASCADE,
    tipo        TEXT NOT NULL CHECK (tipo IN ('tarea','espacio')),
    evento      TEXT NOT NULL CHECK (evento IN ('proximo','vencido')),
    creado_en   INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_tareas_espacio ON tareas(espacio_id, estado);
CREATE INDEX IF NOT EXISTS idx_tareas_limite ON tareas(fecha_limite);
CREATE INDEX IF NOT EXISTS idx_tareas_checklist ON tareas_checklist(tarea_id, orden);
CREATE INDEX IF NOT EXISTS idx_tareas_anotaciones ON tareas_anotaciones(tarea_id, creado_en);
CREATE INDEX IF NOT EXISTS idx_tareas_adjuntos ON tareas_adjuntos(tarea_id, creado_en);
CREATE INDEX IF NOT EXISTS idx_tareas_historial ON tareas_historial(tarea_id, creado_en);

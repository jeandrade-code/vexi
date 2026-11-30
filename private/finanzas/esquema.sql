-- ============================================================
-- Mis Finanzas — migración ADITIVA sobre la BD existente de Vexi
-- ------------------------------------------------------------
-- Ninguna sentencia DROP, DELETE ni UPDATE sobre tablas existentes.
-- Todo se aplica con CREATE TABLE IF NOT EXISTS / INSERT OR IGNORE.
-- Los importes se guardan como enteros en unidades menores de su
-- propia moneda (ver private/finanzas/lib/dinero.js). Nunca REAL.
-- Las fechas son epoch-ms; `fin_presupuestos.periodo` es 'YYYY-MM' y
-- `fin_ocurrencias.periodo` es 'YYYY-MM-DD' (soporta semanales/quincenales).
-- ============================================================

CREATE TABLE IF NOT EXISTS fin_monedas (
    codigo     TEXT PRIMARY KEY CHECK (length(codigo) = 3),
    nombre     TEXT NOT NULL,
    simbolo    TEXT NOT NULL,
    decimales  INTEGER NOT NULL CHECK (decimales BETWEEN 0 AND 6),
    agrupador  TEXT NOT NULL DEFAULT ',',
    decimal    TEXT NOT NULL DEFAULT '.',
    activa     INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0,1)),
    personalizada INTEGER NOT NULL DEFAULT 0 CHECK (personalizada IN (0,1)),
    creado_en  INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_config (
    clave         TEXT PRIMARY KEY,
    valor         TEXT,
    actualizado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_tasas (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    origen       TEXT NOT NULL,
    destino      TEXT NOT NULL,
    tasa         TEXT NOT NULL,
    numerador    TEXT NOT NULL,
    denominador  TEXT NOT NULL,
    fecha        INTEGER NOT NULL,
    fuente       TEXT NOT NULL CHECK (fuente IN ('manual','local','externa','operacion')),
    referencia   TEXT,
    creado_en    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_cuentas (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre         TEXT NOT NULL,
    tipo           TEXT NOT NULL CHECK (tipo IN ('efectivo','banco','digital','inversion','otro')),
    moneda         TEXT NOT NULL,
    saldo_inicial  INTEGER NOT NULL DEFAULT 0,
    saldo_inicial_equivalente INTEGER,
    saldo_inicial_moneda_principal TEXT,
    saldo_inicial_tasa_texto TEXT,
    activa         INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0,1)),
    notas          TEXT,
    creado_en      INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_categorias (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre      TEXT NOT NULL,
    tipo        TEXT NOT NULL CHECK (tipo IN ('ingreso','gasto')),
    padre_id    INTEGER REFERENCES fin_categorias(id) ON DELETE SET NULL,
    icono       TEXT,
    color       TEXT,
    descripcion TEXT,
    estado      TEXT NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa','archivada')),
    orden       INTEGER NOT NULL DEFAULT 0,
    creado_en   INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_recurrentes (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre           TEXT NOT NULL,
    tipo             TEXT NOT NULL CHECK (tipo IN ('gasto','ingreso')),
    importe_estimado INTEGER NOT NULL,
    moneda           TEXT NOT NULL,
    moneda_principal TEXT,
    tasa_texto       TEXT,
    categoria_id     INTEGER REFERENCES fin_categorias(id) ON DELETE SET NULL,
    frecuencia       TEXT NOT NULL DEFAULT 'mensual'
                     CHECK (frecuencia IN ('semanal','quincenal','mensual','bimestral','trimestral','semestral','anual','personalizada')),
    dias_personalizada INTEGER,
    dia              INTEGER CHECK (dia IS NULL OR dia BETWEEN 1 AND 31),
    fecha_inicio     INTEGER NOT NULL,
    fecha_fin        INTEGER,
    recordatorios    TEXT NOT NULL DEFAULT '[]',
    metodo_pago      TEXT,
    cuenta_id        INTEGER REFERENCES fin_cuentas(id) ON DELETE SET NULL,
    variable         INTEGER NOT NULL DEFAULT 0 CHECK (variable IN (0,1)),
    estado           TEXT NOT NULL DEFAULT 'activa'
                     CHECK (estado IN ('activa','pausada','cancelada','finalizada')),
    notas            TEXT,
    creado_en        INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en   INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_movimientos (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    fecha             INTEGER NOT NULL,
    tipo              TEXT NOT NULL
                      CHECK (tipo IN ('ingreso','gasto','transferencia','aporte_meta','retiro_meta','pago_deuda','conversion')),
    descripcion       TEXT NOT NULL,
    categoria_id      INTEGER REFERENCES fin_categorias(id) ON DELETE SET NULL,
    importe           INTEGER NOT NULL,
    moneda            TEXT NOT NULL,
    equivalente       INTEGER NOT NULL,
    moneda_principal  TEXT NOT NULL,
    tasa_id           INTEGER REFERENCES fin_tasas(id) ON DELETE SET NULL,
    tasa_texto        TEXT,
    tasa_operacion_texto TEXT,
    grupo_id          TEXT,
    sentido           TEXT CHECK (sentido IS NULL OR sentido IN ('entrada','salida')),
    cuenta_id         INTEGER REFERENCES fin_cuentas(id) ON DELETE SET NULL,
    cuenta_destino_id INTEGER REFERENCES fin_cuentas(id) ON DELETE SET NULL,
    metodo_pago       TEXT,
    estado            TEXT NOT NULL DEFAULT 'pagado'
                      CHECK (estado IN ('esperado','recibido','pendiente','pagado','cancelado','anulado')),
    etiquetas         TEXT NOT NULL DEFAULT '[]',
    notas             TEXT,
    recurrente_id     INTEGER REFERENCES fin_recurrentes(id) ON DELETE SET NULL,
    ocurrencia_id     INTEGER,
    meta_id           INTEGER,
    origen            TEXT NOT NULL DEFAULT 'panel'
                      CHECK (origen IN ('panel','voz','ia','sistema','import')),
    clave_idempotencia TEXT UNIQUE,
    creado_en         INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_ocurrencias (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    recurrente_id    INTEGER NOT NULL REFERENCES fin_recurrentes(id) ON DELETE CASCADE,
    periodo          TEXT NOT NULL,
    vencimiento      INTEGER NOT NULL,
    importe_estimado INTEGER NOT NULL,
    -- Moneda nativa de esta cuota. No cambia aunque la plantilla cambie de
    -- moneda: es el snapshot que permite interpretar correctamente el
    -- historial ya pagado o parcialmente pagado.
    moneda          TEXT,
    importe_real     INTEGER,
    importe_equivalente INTEGER,
    importe_pagado_equivalente INTEGER,
    moneda_principal TEXT,
    tasa_texto       TEXT,
    estado           TEXT NOT NULL DEFAULT 'proximo'
                     CHECK (estado IN ('proximo','pendiente','vencido','pagado','cancelado')),
    pagado_en        INTEGER,
    movimiento_id    INTEGER REFERENCES fin_movimientos(id) ON DELETE SET NULL,
    notas            TEXT,
    creado_en        INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    UNIQUE(recurrente_id, periodo)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_presupuestos (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    periodo      TEXT NOT NULL,
    categoria_id INTEGER REFERENCES fin_categorias(id) ON DELETE CASCADE,
    limite       INTEGER NOT NULL,
    moneda       TEXT NOT NULL,
    rollover     INTEGER NOT NULL DEFAULT 0 CHECK (rollover IN (0,1)),
    umbrales     TEXT NOT NULL DEFAULT '[50,75,90,100]',
    creado_en    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    UNIQUE(periodo, categoria_id)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_metas (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre         TEXT NOT NULL,
    descripcion    TEXT,
    objetivo       INTEGER NOT NULL,
    ahorrado       INTEGER NOT NULL DEFAULT 0,
    moneda         TEXT NOT NULL,
    objetivo_equivalente INTEGER,
    moneda_principal TEXT,
    -- Tasa histórica usada para valorar el objetivo. Se conserva al editar
    -- campos que no cambian el objetivo ni su moneda.
    objetivo_tasa_texto TEXT,
    fecha_creacion INTEGER NOT NULL,
    fecha_objetivo INTEGER,
    prioridad      TEXT NOT NULL DEFAULT 'media' CHECK (prioridad IN ('alta','media','baja')),
    categoria      TEXT,
    estado         TEXT NOT NULL DEFAULT 'activa'
                   CHECK (estado IN ('activa','pausada','completada','cancelada')),
    notas          TEXT,
    creado_en      INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_aportes (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    meta_id           INTEGER NOT NULL REFERENCES fin_metas(id) ON DELETE CASCADE,
    tipo              TEXT NOT NULL CHECK (tipo IN ('aporte','retiro')),
    importe           INTEGER NOT NULL,
    moneda            TEXT NOT NULL,
    equivalente       INTEGER,
    moneda_principal  TEXT,
    equivalente_meta  INTEGER,
    tasa_texto        TEXT,
    estado            TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo','anulado')),
    fecha             INTEGER NOT NULL,
    cuenta_id         INTEGER REFERENCES fin_cuentas(id) ON DELETE SET NULL,
    movimiento_id     INTEGER REFERENCES fin_movimientos(id) ON DELETE SET NULL,
    notas             TEXT,
    clave_idempotencia TEXT UNIQUE,
    creado_en         INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_simulaciones (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre     TEXT,
    parametros TEXT NOT NULL,
    resultado  TEXT NOT NULL,
    creado_en  INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS fin_avisos (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo         TEXT NOT NULL CHECK (tipo IN ('vencimiento','presupuesto','meta','sistema')),
    referencia   TEXT NOT NULL,
    clave_dedup  TEXT NOT NULL UNIQUE,
    titulo       TEXT NOT NULL,
    mensaje      TEXT,
    nivel        TEXT NOT NULL DEFAULT 'info' CHECK (nivel IN ('info','aviso','error')),
    estado       TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','enviado','leido','descartado')),
    creado_en    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    enviado_en   INTEGER
) STRICT;

CREATE TABLE IF NOT EXISTS fin_auditoria (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    entidad     TEXT NOT NULL,
    entidad_id  INTEGER,
    accion      TEXT NOT NULL,
    detalle     TEXT,
    origen      TEXT NOT NULL DEFAULT 'panel',
    creado_en   INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_fin_movimientos_fecha ON fin_movimientos(fecha);
CREATE INDEX IF NOT EXISTS idx_fin_movimientos_tipo ON fin_movimientos(tipo);
CREATE INDEX IF NOT EXISTS idx_fin_movimientos_categoria ON fin_movimientos(categoria_id);
CREATE INDEX IF NOT EXISTS idx_fin_movimientos_moneda ON fin_movimientos(moneda);
CREATE INDEX IF NOT EXISTS idx_fin_movimientos_estado ON fin_movimientos(estado);
CREATE INDEX IF NOT EXISTS idx_fin_movimientos_cuenta ON fin_movimientos(cuenta_id);
CREATE INDEX IF NOT EXISTS idx_fin_ocurrencias_vencimiento ON fin_ocurrencias(vencimiento);
CREATE INDEX IF NOT EXISTS idx_fin_ocurrencias_estado ON fin_ocurrencias(estado);
CREATE INDEX IF NOT EXISTS idx_fin_aportes_meta ON fin_aportes(meta_id);
CREATE INDEX IF NOT EXISTS idx_fin_auditoria_entidad ON fin_auditoria(entidad, entidad_id);

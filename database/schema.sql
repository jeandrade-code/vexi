-- ============================================================
-- VEXI - Esquema de base de datos (SQLite)
-- Reemplaza: system_prompt.txt, actions.txt, respuestas.txt,
-- confirmaciones.json, y las constantes hardcodeadas de
-- vexi.py / vexi.js
-- ============================================================

PRAGMA foreign_keys = ON;

-- ------------------------------------------------------------
-- CONFIGURACION: cualquier valor escalar (número, texto, bool)
-- que hoy vive como constante en vexi.py o vexi.js.
-- "tipo" le dice a quien lee el dato cómo convertirlo.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS configuracion (
    clave        TEXT PRIMARY KEY,
    valor        TEXT NOT NULL,
    tipo         TEXT NOT NULL DEFAULT 'string' CHECK (tipo IN ('string','int','float','bool')),
    categoria    TEXT NOT NULL DEFAULT 'general',
    descripcion  TEXT
) STRICT;

-- ------------------------------------------------------------
-- PROMPTS: instrucciones para la IA. Multiidioma.
-- Cada fila es (nombre, idioma). Un prompt disponible en varios
-- idiomas tiene N filas.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS prompts (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre          TEXT NOT NULL,
    idioma          TEXT NOT NULL DEFAULT 'es'
                    CHECK (idioma IN ('es','en')),
    contenido       TEXT NOT NULL,
    categoria       TEXT NOT NULL DEFAULT 'general'
                    CHECK (categoria IN ('general','clasificador','chat','titulos','wakeword','ollama')),
    placeholders    TEXT NOT NULL DEFAULT '',
    actualizado_en  TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (nombre, idioma)
) STRICT;

-- ------------------------------------------------------------
-- VOCES: las voces de Piper disponibles. Solo una "activa" a
-- la vez (la que usa vexi.py para hablar).
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS voces (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre     TEXT UNIQUE NOT NULL,
    ruta_onnx  TEXT NOT NULL,
    idioma     TEXT,
    activa     INTEGER NOT NULL DEFAULT 0 CHECK (activa IN (0,1))
) STRICT;

-- ------------------------------------------------------------
-- PROVEEDORES_IA: la cadena de fallback de la rama conversacional
-- (Groq -> Gemini -> OpenRouter -> Ollama local, en el orden que
-- definas). "formato" le dice a vexi.js qué forma de request/
-- response usar (son distintas entre proveedores).
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS proveedores_ia (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre      TEXT UNIQUE NOT NULL,
    tipo        TEXT NOT NULL CHECK (tipo IN ('cloud','local')),
    formato     TEXT NOT NULL CHECK (formato IN ('openai','gemini','ollama','custom')),
    modelo      TEXT NOT NULL,
    url         TEXT NOT NULL,
    api_key     TEXT,                 -- NULL para proveedores locales
    codigo      TEXT,                 -- solo formato='custom': código JS que define async function llamar(ctx)
    orden       INTEGER NOT NULL DEFAULT 0,
    activo      INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0,1)),
    timeout_ms  INTEGER NOT NULL DEFAULT 5000
) STRICT;

-- ------------------------------------------------------------
-- PROVEEDORES_ROLES: qué rol cumple cada proveedor de IA.
-- Un mismo proveedor puede tener varios roles a la vez.
--
-- Reemplaza la columna `es_clasificador` de `proveedores_ia`.
-- Esa columna se conserva durante la migración por compatibilidad,
-- pero el código ya no la lee ni la escribe.
--
-- Roles actuales:
--   'acciones'  -> clasifica las órdenes de voz (cerebro)
--   'intencion' -> clasifica si hace falta mirar la pantalla
--                  (lo usa el plugin control-pc)
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS proveedores_roles (
    proveedor_id  INTEGER NOT NULL,
    rol           TEXT    NOT NULL CHECK (rol IN ('acciones','intencion')),
    PRIMARY KEY (proveedor_id, rol),
    FOREIGN KEY (proveedor_id) REFERENCES proveedores_ia(id) ON DELETE CASCADE
) STRICT;

-- ------------------------------------------------------------
-- ACCIONES: catálogo ejecutable. Multiidioma (frases y confirm).
-- nombre_accion es el identificador TÉCNICO y NO se traduce.
-- Solo las frases_ejemplo y la confirmacion_voz cambian por idioma.
-- Se guardan como JSON para flexibilidad ({"es": [...], "en": [...]}).
-- Las columnas viejas (frases_ejemplo, confirmacion_voz) se mantienen
-- como fallback por compatibilidad con código legado.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS acciones (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre_accion         TEXT UNIQUE NOT NULL,
    nombre_accion_i18n    TEXT,
    tipo                  TEXT NOT NULL CHECK (tipo IN ('abrir','cerrar','especial','plugin')),
    categoria             TEXT,
    comando               TEXT,
    frases_ejemplo        TEXT,
    confirmacion_voz      TEXT,
    frases_ejemplo_i18n   TEXT,
    confirmacion_voz_i18n TEXT,
    activa                INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0,1))
) STRICT;

-- ------------------------------------------------------------
-- PLUGINS: metadatos de cada plugin instalado en <raíz>\plugins\.
-- No confundir con `acciones` (tipo='plugin'): esta tabla es el
-- registro del PAQUETE (versión, origen, permisos declarados);
-- `acciones` sigue siendo el catálogo de comandos que Ollama
-- clasifica, igual que cualquier acción nativa.
--
-- "id" es el nombre de la carpeta dentro de plugins/ (normalmente
-- igual al nombre del paquete npm, ej: vexi-plugin-n8n) y es el
-- mismo valor que aparece en `acciones.comando` como
-- "plugin:<id>:<nombre_accion>".
--
-- Poblada y actualizada por database\registrar_plugin.js, que lee
-- el manifiesto (campo vexiPlugin en package.json) tras cada
-- instalación o actualización.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plugins (
    id                   TEXT PRIMARY KEY,
    nombre               TEXT NOT NULL,
    version              TEXT NOT NULL,
    origen               TEXT NOT NULL CHECK (origen IN ('oficial','comunidad')),
    activo               INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0,1)),
    permisos             TEXT NOT NULL DEFAULT '[]',
    prompt_clasificador  TEXT,       -- instrucciones de clasificación propias del plugin
    settings_mode        TEXT CHECK (settings_mode IS NULL OR settings_mode IN ('auto','custom')),
    config_schema        TEXT,
    instalado_en         TEXT NOT NULL DEFAULT (datetime('now')),
    actualizado_en       TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

-- ------------------------------------------------------------
-- PLUGINS_CONFIG: configuración propia de cada plugin (tokens, URLs,
-- credenciales), separada a propósito de `configuracion` (esa es
-- solo del núcleo: puertos, timeouts, rutas). Así un plugin roto o
-- de terceros nunca mezcla sus claves con las del sistema, y se
-- puede borrar entera al desinstalar el plugin (ON DELETE CASCADE).
--
-- Clave/valor plano: el "modo automático" (configSchema) y el
-- puente postMessage del "modo personalizado" (settings.html en
-- iframe) escriben acá por igual, cada uno a través del panel
-- admin — nunca directo desde el propio plugin (ver propuesta §6.2).
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plugins_config (
    plugin_id       TEXT NOT NULL REFERENCES plugins(id) ON DELETE CASCADE,
    clave           TEXT NOT NULL,
    valor           TEXT,
    actualizado_en  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (plugin_id, clave)
) STRICT;

-- ------------------------------------------------------------
-- FRASES_ALUCINADAS: lista negra de frases que Whisper inventa
-- con audio silencioso/ruido.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS frases_alucinadas (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    frase  TEXT UNIQUE NOT NULL
) STRICT;

-- ------------------------------------------------------------
-- PLATAFORMAS_BUSQUEDA: catálogo real de plataformas para la
-- acción reproducir_busqueda (streaming/video/música). Cada
-- plataforma tiene su propio conjunto de "alias" (JSON array)
-- para que se pueda reconocer aunque el usuario no diga el
-- nombre exacto (ej: "pelis"/"peliculas" -> netflix, "musica" ->
-- spotify). "url_busqueda" usa el placeholder {query}.
--
-- Reemplaza la idea anterior de guardar esto como un JSON dentro
-- de la clave de configuracion PLATAFORMAS_BUSQUEDA (esa clave
-- sigue existiendo por compatibilidad con la vista Plataformas
-- del panel, pero reproductor.js ya no la lee: la fuente real es
-- esta tabla).
--
-- No sigue la convención STRICT del resto del esquema porque fue
-- creada por una migración aparte (database\migrar_plataformas.js);
-- se documenta tal cual existe hoy en vexi.db.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plataformas_busqueda (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre        VARCHAR(50) UNIQUE NOT NULL,
    alias         TEXT NOT NULL,   -- JSON array de palabras alternativas para detectarla por voz
    url_busqueda  TEXT NOT NULL,   -- plantilla de URL con el placeholder {query}
    activa        INTEGER DEFAULT 1
);

-- ------------------------------------------------------------
-- CHAT_SKILLS: bloques de instrucciones en Markdown, reutilizables,
-- que se arman desde el engranaje de Ajustes dentro de "Chat con IA"
-- en el panel. Cada skill activa se agrega al prompt de sistema de
-- ESE chat de texto (vexi.js → obtenerPromptChatCompleto(), usado
-- solo por /vexi/chat) — igual que un SKILL.md: "nombre" y
-- "descripcion" le dicen a la IA cuándo conviene aplicarla, y
-- "contenido_md" son las instrucciones en sí, en Markdown. No afecta
-- a la voz (vexi.py / cerebro.js), que sigue usando nomás el
-- prompt "conversacional" de la tabla `prompts`.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chat_skills (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre          TEXT UNIQUE NOT NULL,
    descripcion     TEXT,              -- opcional: cuándo conviene usarla
    contenido_md    TEXT NOT NULL,     -- el SKILL.md en sí (Markdown)
    activa          INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0,1)),
    creado_en       TEXT NOT NULL DEFAULT (datetime('now')),
    actualizado_en  TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

-- ------------------------------------------------------------
-- CHAT_AJUSTES: ajustes propios del Chat con IA (texto), separados
-- de `configuracion` (esa sigue siendo la config general del
-- sistema: puertos, timeouts, rutas). Pensada para que cualquiera
-- pueda editarla desde el panel sin tocar SQL a mano. Incluye el
-- prompt personalizado del chat (se suma al prompt "conversacional",
-- ver chat_skills más arriba) y el interruptor general de skills.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chat_ajustes (
    clave        TEXT PRIMARY KEY,
    valor        TEXT NOT NULL DEFAULT '',
    tipo         TEXT NOT NULL DEFAULT 'string' CHECK (tipo IN ('string','int','float','bool')),
    descripcion  TEXT
) STRICT;

-- ------------------------------------------------------------
-- PLUGINS_TERMINOS: registro de aceptación de los términos y
-- condiciones de uso de plugins de comunidad (§7.6 de la propuesta).
-- No es lo mismo que los permisos declarados de un plugin específico:
-- los términos se aceptan UNA VEZ, los permisos se muestran SIEMPRE.
--
-- "version" es un string definido en el código del panel (constante
-- TERMINOS_VERSION en plugins-routes.js). Si el texto de
-- DISCLAIMER_PLUGINS.md cambia y se sube la versión, la fila vieja
-- deja de considerarse válida automáticamente.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plugins_terminos (
    version      TEXT PRIMARY KEY,
    aceptado_en  TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

-- ------------------------------------------------------------
-- PLUGINS_BLOQUEADOS: lista negra local de paquetes npm que no
-- deben aparecer en la Tienda ni poder instalarse (§7.2 de la
-- propuesta). Se puebla a mano desde el panel cuando un plugin
-- se reporta como malicioso.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plugins_bloqueados (
    paquete      TEXT PRIMARY KEY,     -- nombre npm del paquete
    motivo       TEXT,                 -- por qué se bloqueó
    bloqueado_en TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

INSERT OR IGNORE INTO chat_ajustes (clave, valor, tipo, descripcion) VALUES
    ('prompt_personalizado', '', 'string', 'Instrucciones extra que se suman al prompt "conversacional" SOLO en el Chat con IA de texto. No afecta la voz. Vacío = no se agrega nada.'),
    ('skills_activadas', '1', 'bool', 'Interruptor general: si está apagado, no se agrega ninguna skill al prompt aunque estén marcadas como activas individualmente.');

-- Los puertos/URLs por defecto NO se repiten aquí: viven en
-- <raíz>/config-defaults.js y los siembra seed.js, respetando
-- VEXI_HOST / VEXI_*_PORT / VEXI_*_URL.
INSERT OR IGNORE INTO configuracion (clave, valor, tipo, categoria, descripcion) VALUES
('CONTEXTO_VISUAL_SEGUNDOS', '60', 'int', 'cerebro', 'Cuántos segundos dura el "contexto visual reciente". Si el usuario hace una pregunta referencial ("¿y eso qué significa?", "explicalo") dentro de esta ventana después de haber mirado la pantalla, cerebro redirige la pregunta al plugin de visión como si fuera una nueva consulta. 0 = desactivado.');

-- ------------------------------------------------------------
-- FRASES_CONTEXTO_VISUAL: listas de palabras y frases que
-- cerebro usa para detectar cuándo el usuario está haciendo
-- una pregunta de seguimiento sobre algo que acaba de ver en
-- pantalla. Antes vivían hardcodeadas en cerebro.js — ahora se
-- editan desde el panel, así no hay que tocar código para
-- agregar un idioma nuevo o una variante.
--
-- "referenciales": palabras que, si aparecen solas en una frase
-- corta, indican referencia a algo previo ("eso", "esto", "lo
-- anterior"). Se comparan como palabra completa.
--
-- "seguimiento": frases que, si aparecen en cualquier parte del
-- texto, indican una pregunta de seguimiento ("el análisis que",
-- "otras pestañas"). Se comparan como substring.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS frases_contexto_visual (
    clave           TEXT NOT NULL,
    idioma          TEXT NOT NULL DEFAULT 'es'
                    CHECK (idioma IN ('es','en')),
    contenido       TEXT NOT NULL DEFAULT '',
    descripcion     TEXT,
    actualizado_en  TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (clave, idioma)
) STRICT;
INSERT OR IGNORE INTO frases_contexto_visual (clave, contenido, descripcion) VALUES
(
'referenciales',
'eso
esa
ese
esos
esas
esto
esta
este
estos
estas
lo de antes
lo anterior
lo mismo',
'Palabras que sugieren que el usuario se refiere a algo ya visto en pantalla. Una por línea. Se comparan como palabra completa dentro de la frase.'
),
(
'seguimiento',
'por qué falla
por que falla
por qué no funciona
por que no funciona
explicalo
explicala
explicamelo
explicamela
explicame eso
explicame esto
explicame lo de antes
cómo lo arreglo
como lo arreglo
cómo se arregla
como se arregla
cómo respondo
como respondo
qué hago
que hago
qué significa eso
que significa eso
qué quiere decir eso
que quiere decir eso
el análisis que
lo que analizaste
lo que viste
lo que analizó
lo que dijiste
lo que dijo
esa pantalla
la pantalla que
en la pantalla
de la pantalla
ese código
el código que
ese documento
el documento que
otras pestañas
otras ventanas
otros programas
pestañas abiertas
pestañas que
ventanas abiertas
ventanas que
programas abiertos
programas que
qué más hay
qué más se ve
a qué te referís
a que te referis
de qué hablás
de que hablas',
'Frases que indican seguimiento sobre algo mostrado. Una por línea. Se buscan como substring dentro del texto del usuario.'
);

-- ========================================================
-- TABLAS PARA EL ENTRENADOR DE WAKEWORDS (WAKE-WORD-TRAINER)
-- ========================================================

CREATE TABLE IF NOT EXISTS wakewords (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT UNIQUE NOT NULL,             -- Display name, SIN "hey". Ej: "Vexi", "Jarvis", "Computer"
    texto_tts TEXT NOT NULL,                 -- Ej: "hey vek see" (con "hey " para TTS)
    frase_config TEXT NOT NULL,              -- Ej: "hey_vexi" (con "hey_" para openWakeWord)
    ruta_onnx TEXT,                          -- Ej: "resources/wakewords/hey_vexi.onnx"
    estado TEXT DEFAULT 'pendiente',         -- 'pendiente', 'entrenando', 'listo', 'error'
    dataset_usado TEXT DEFAULT NULL,         -- 'local' | 'light' | 'full' — qué dataset se usó al entrenar
    creado_en TEXT DEFAULT (datetime('now')),
    actualizado_en TEXT DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE IF NOT EXISTS wakeword_config (
    clave TEXT PRIMARY KEY,
    valor TEXT NOT NULL,
    descripcion TEXT
) STRICT;

-- ------------------------------------------------------------
-- CHATS / CHAT_MENSAJES / CHAT_ARCHIVOS
-- Persistencia del chat de texto del panel (apps/chat/server.js).
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chats (
    id                       INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo                   TEXT,
    proveedor_preferido_id   INTEGER,
    espacio_id               INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
    modo_agente              TEXT NOT NULL DEFAULT 'preguntar'
                             CHECK (modo_agente IN ('solo_lectura','preguntar','auto')),
    creado_en                INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en           INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    fijado_en                INTEGER,
    prompt_sistema           TEXT,
    modo_pensamiento         INTEGER NOT NULL DEFAULT 0 CHECK (modo_pensamiento IN (0,1))
) STRICT;

CREATE TABLE IF NOT EXISTS chat_mensajes (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id            INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    role               TEXT NOT NULL CHECK (role IN ('user','assistant','sistema')),
    content            TEXT,
    proveedor          TEXT,
    creado_en          INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    tokens_prompt      INTEGER,
    tokens_completion  INTEGER,
    tokens_total       INTEGER,
    modelo             TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS chat_archivos (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    mensaje_id      INTEGER NOT NULL REFERENCES chat_mensajes(id) ON DELETE CASCADE,
    nombre_archivo  TEXT NOT NULL,
    ruta            TEXT NOT NULL,
    tipo_mime       TEXT,
    creado_en       INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

-- SQLite no indexa las claves foráneas automáticamente. Estas consultas
-- son las más frecuentes del chat (historial y adjuntos por mensaje).
CREATE INDEX IF NOT EXISTS idx_chat_mensajes_chat ON chat_mensajes(chat_id, id);
CREATE INDEX IF NOT EXISTS idx_chat_archivos_mensaje ON chat_archivos(mensaje_id);


-- ------------------------------------------------------------
-- CONFIGURACION_DEFECTO: valores de fábrica para restablecer.
-- Antes vivía solo en una migración suelta; ahora va acá para
-- que crearDbTest() y el wizard la tengan siempre.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS configuracion_defecto (
    clave        TEXT PRIMARY KEY,
    valor        TEXT NOT NULL,
    tipo         TEXT NOT NULL DEFAULT 'string' CHECK (tipo IN ('string','int','float','bool')),
    categoria    TEXT NOT NULL DEFAULT 'general',
    descripcion  TEXT
) STRICT;

-- ============================================================
-- SISTEMA DE AGENTES (v1)
-- ============================================================

CREATE TABLE IF NOT EXISTS workspaces (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre        TEXT UNIQUE NOT NULL,
    ruta_absoluta TEXT NOT NULL,
    es_repo_git   INTEGER NOT NULL DEFAULT 0 CHECK (es_repo_git IN (0,1)),
    rama_base     TEXT NOT NULL DEFAULT 'main',
    activo        INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0,1)),
    es_defecto    INTEGER NOT NULL DEFAULT 0 CHECK (es_defecto IN (0,1)),
    indexar       INTEGER NOT NULL DEFAULT 1 CHECK (indexar IN (0,1)),
    ultimo_indexado TEXT,
    creado_en     TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE IF NOT EXISTS agentes (
    id                        INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre                    TEXT UNIQUE NOT NULL,
    descripcion               TEXT,
    activo                    INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0,1)),
    workspace_id              INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
    modo                      TEXT NOT NULL DEFAULT 'solo_lectura'
                              CHECK (modo IN ('solo_lectura','escritura')),
    max_pasos                 INTEGER NOT NULL DEFAULT 25,
    max_preguntas             INTEGER NOT NULL DEFAULT 5,
    requiere_aprobacion_nivel INTEGER NOT NULL DEFAULT 3,
    permite_datos_sensibles   INTEGER NOT NULL DEFAULT 0 CHECK (permite_datos_sensibles IN (0,1)),
    iniciable_por_voz         INTEGER NOT NULL DEFAULT 0 CHECK (iniciable_por_voz IN (0,1)),
    plan_obligatorio          INTEGER NOT NULL DEFAULT 0 CHECK (plan_obligatorio IN (0,1)),
    padre_agente_id           INTEGER REFERENCES agentes(id) ON DELETE SET NULL,
    chat_id                   INTEGER REFERENCES chats(id) ON DELETE SET NULL,
    efimero                   INTEGER NOT NULL DEFAULT 0 CHECK (efimero IN (0,1)),
    autoborrar                INTEGER NOT NULL DEFAULT 1 CHECK (autoborrar IN (0,1)),
    estado_vida               TEXT NOT NULL DEFAULT 'activo'
                              CHECK (estado_vida IN ('activo','terminado','fallido','cancelado','archivado','purgado')),
    archivado_en              TEXT,
    creado_en                 TEXT NOT NULL DEFAULT (datetime('now')),
    actualizado_en            TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_prompts (
    agente_id      INTEGER NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    idioma         TEXT NOT NULL DEFAULT 'es' CHECK (idioma IN ('es','en')),
    prompt_sistema TEXT NOT NULL,
    PRIMARY KEY (agente_id, idioma)
) STRICT;

CREATE TABLE IF NOT EXISTS herramientas (
    nombre           TEXT PRIMARY KEY,
    nivel            INTEGER NOT NULL CHECK (nivel IN (0,1,2,3)),
    descripcion_i18n TEXT NOT NULL DEFAULT '{}',
    esquema_args     TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_herramientas (
    agente_id  INTEGER NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    herramienta TEXT NOT NULL REFERENCES herramientas(nombre) ON DELETE CASCADE,
    PRIMARY KEY (agente_id, herramienta)
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_proveedores (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    agente_id    INTEGER NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    proveedor_id INTEGER NOT NULL REFERENCES proveedores_ia(id) ON DELETE CASCADE,
    orden        INTEGER NOT NULL DEFAULT 0,
    modelo       TEXT,
    rol          TEXT NOT NULL DEFAULT 'principal'
                 CHECK (rol IN ('principal','respaldo','local')),
    UNIQUE (agente_id, proveedor_id, rol)
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_comandos_permitidos (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    agente_id   INTEGER REFERENCES agentes(id) ON DELETE CASCADE,
    ejecutable  TEXT NOT NULL,
    patron_args TEXT NOT NULL DEFAULT '*',
    nivel       INTEGER NOT NULL DEFAULT 2 CHECK (nivel IN (2,3)),
    activo      INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0,1))
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_tareas (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    agente_id       INTEGER NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    workspace_id    INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
    chat_id         INTEGER REFERENCES chats(id) ON DELETE SET NULL,
    mensaje_id      INTEGER REFERENCES chat_mensajes(id) ON DELETE SET NULL,
    objetivo        TEXT NOT NULL,
    estado          TEXT NOT NULL DEFAULT 'en_cola'
                    CHECK (estado IN ('en_cola','planificando','esperando_plan',
                                      'ejecutando','esperando_aprobacion',
                                      'esperando_agente','terminada','fallida',
                                      'cancelada','limite_alcanzado')),
    rama_git        TEXT,
    ruta_trabajo    TEXT,
    tarea_padre_id  INTEGER REFERENCES agentes_tareas(id) ON DELETE SET NULL,
    profundidad     INTEGER NOT NULL DEFAULT 0,
    resumen_final   TEXT,
    contexto        TEXT,
    creado_en       TEXT NOT NULL DEFAULT (datetime('now')),
    iniciado_en     TEXT,
    terminado_en    TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_pasos (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id         INTEGER NOT NULL REFERENCES agentes_tareas(id) ON DELETE CASCADE,
    numero           INTEGER NOT NULL,
    proveedor_usado  TEXT,
    modelo           TEXT,
    tokens_entrada   INTEGER,
    tokens_salida    INTEGER,
    duracion_ms      INTEGER,
    respuesta_modelo TEXT,
    herramienta      TEXT,
    args             TEXT,
    resultado        TEXT,
    ok               INTEGER,
    error            TEXT,
    creado_en        TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_mensajes (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id      INTEGER NOT NULL REFERENCES agentes_tareas(id) ON DELETE CASCADE,
    de_agente_id  INTEGER NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    a_agente_id   INTEGER NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    pregunta      TEXT NOT NULL,
    respuesta     TEXT,
    estado        TEXT NOT NULL DEFAULT 'pendiente'
                  CHECK (estado IN ('pendiente','respondida','rechazada','expirada')),
    creado_en     TEXT NOT NULL DEFAULT (datetime('now')),
    respondido_en TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_aprobaciones (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id    INTEGER NOT NULL REFERENCES agentes_tareas(id) ON DELETE CASCADE,
    paso_id     INTEGER REFERENCES agentes_pasos(id) ON DELETE SET NULL,
    accion      TEXT NOT NULL,
    detalle     TEXT,
    estado      TEXT NOT NULL DEFAULT 'pendiente'
                CHECK (estado IN ('pendiente','aprobada','rechazada','expirada')),
    decidido_por TEXT,
    creado_en   TEXT NOT NULL DEFAULT (datetime('now')),
    decidido_en TEXT
) STRICT;

INSERT OR IGNORE INTO configuracion (clave, valor, tipo, categoria, descripcion) VALUES
('AGENTES_PORT', '4030', 'int', 'agentes', 'Puerto del servicio de agentes'),
('AGENTES_MAX_PASOS_DEFECTO', '25', 'int', 'agentes', 'Máximo de pasos por tarea'),
('AGENTES_MAX_PREGUNTAS_DEFECTO', '5', 'int', 'agentes', 'Máximo de preguntas a otros agentes por tarea'),
('AGENTES_MAX_PROFUNDIDAD', '2', 'int', 'agentes', 'Profundidad máxima de delegación entre agentes'),
('AGENTES_TIMEOUT_TAREA_MS', '900000', 'int', 'agentes', 'Timeout total de una tarea'),
('AGENTES_TIMEOUT_PASO_MS', '90000', 'int', 'agentes', 'Timeout de cada llamada al modelo'),
('AGENTES_TIMEOUT_APROBACION_MS', '300000', 'int', 'agentes', 'Timeout de una aprobación pendiente'),
('AGENTES_HEALTH_TIMEOUT_MS', '1200', 'int', 'agentes', 'Timeout al consultar el estado del servicio'),
('AGENTES_PROXY_TIMEOUT_MS', '30000', 'int', 'agentes', 'Timeout de las peticiones al servicio de agentes'),
('AGENTES_MAX_BYTES_LECTURA', '200000', 'int', 'agentes', 'Máximo de bytes leídos por archivo'),
('AGENTES_MAX_RESULTADO_CHARS', '12000', 'int', 'agentes', 'Máximo de caracteres devueltos al modelo'),
('AGENTES_PRESUPUESTO_LLAMADAS', '150', 'int', 'agentes', 'Llamadas al modelo compartidas por tarea raíz y subagentes'),
('AGENTES_APROBAR_NIVEL_DEFECTO', '2', 'int', 'agentes', 'Nivel desde el que se pide aprobación'),
('AGENTES_USAR_WORKTREES', '0', 'bool', 'agentes', 'Usar git worktree por tarea (1) o rama en el workspace (0)'),
('AGENTES_MAX_CONCURRENTES', '2', 'int', 'agentes', 'Tareas de agente simultáneas'),
('AGENTES_SONDEO_CAPACIDADES', '0', 'bool', 'agentes', 'Sondear capacidades de los proveedores (opt-in, gasta cuota)');

INSERT OR IGNORE INTO configuracion_defecto (clave, valor, tipo, categoria, descripcion)
SELECT clave, valor, tipo, categoria, descripcion FROM configuracion WHERE categoria = 'agentes';

-- Zona horaria y ubicación. "auto" usa la zona del sistema (Windows vía Intl).
-- La ubicación sólo se guarda cuando el usuario la detecta o la escribe.
INSERT OR IGNORE INTO configuracion (clave, valor, tipo, categoria, descripcion) VALUES
('ZONA_HORARIA', 'auto', 'string', 'organizacion', 'Zona IANA; auto usa la del sistema'),
('UBICACION_LATITUD', '', 'string', 'organizacion', 'Latitud de la ubicación configurada'),
('UBICACION_LONGITUD', '', 'string', 'organizacion', 'Longitud de la ubicación configurada'),
('UBICACION_NOMBRE', '', 'string', 'organizacion', 'Nombre legible de la ubicación');

INSERT OR IGNORE INTO configuracion_defecto (clave, valor, tipo, categoria, descripcion)
SELECT clave, valor, tipo, categoria, descripcion FROM configuracion
WHERE clave IN ('ZONA_HORARIA','UBICACION_LATITUD','UBICACION_LONGITUD','UBICACION_NOMBRE');

-- ============================================================
-- TABLAS DEL SISTEMA DE DOCUMENTOS (ETAPA 1)
-- ============================================================

CREATE TABLE IF NOT EXISTS docs_indice (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    espacio_id      INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    ruta_relativa   TEXT NOT NULL,
    nombre          TEXT NOT NULL,
    tipo_mime       TEXT,
    tamaño_bytes    INTEGER NOT NULL DEFAULT 0,
    hash_sha256     TEXT NOT NULL DEFAULT '',
    mtime_ms        INTEGER NOT NULL DEFAULT 0,
    ultima_indexada_en TEXT,
    chunks          INTEGER NOT NULL DEFAULT 0,
    UNIQUE (espacio_id, ruta_relativa)
) STRICT;

CREATE TABLE IF NOT EXISTS docs_chunks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id      INTEGER NOT NULL REFERENCES docs_indice(id) ON DELETE CASCADE,
    indice      INTEGER NOT NULL,
    contenido   TEXT NOT NULL,
    inicio      INTEGER NOT NULL DEFAULT 0,
    fin         INTEGER NOT NULL DEFAULT 0,
    UNIQUE (doc_id, indice)
) STRICT;

CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts USING fts5(
    contenido,
    content='docs_chunks',
    content_rowid='id',
    tokenize='unicode61 remove_diacritics 2'
);

-- ============================================================
-- TABLAS DEL SISTEMA DE RESPALDOS Y DESHACER (ETAPA 2)
-- ============================================================

CREATE TABLE IF NOT EXISTS agentes_cambios (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    tarea_id       INTEGER NOT NULL REFERENCES agentes_tareas(id) ON DELETE CASCADE,
    workspace_id   INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
    paso_id        INTEGER REFERENCES agentes_pasos(id) ON DELETE SET NULL,
    accion         TEXT NOT NULL,              -- crear_archivo, editar_archivo, reescribir_archivo, mover_archivo, borrar_archivo, escribir_excel
    ruta           TEXT NOT NULL,              -- ruta relativa al workspace
    ruta_respaldo  TEXT,                        -- ruta del archivo de respaldo bajo data/agentes/respaldos
    hash_antes     TEXT,
    hash_despues   TEXT,
    metadatos      TEXT NOT NULL DEFAULT '{}', -- JSON: destino/ruta original, etc.
    creado_en      TEXT NOT NULL DEFAULT (datetime('now')),
    deshecho       INTEGER NOT NULL DEFAULT 0 CHECK (deshecho IN (0,1)),
    deshecho_en    TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS agentes_propuestas (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id          INTEGER REFERENCES chats(id) ON DELETE SET NULL,
    tarea_id         INTEGER REFERENCES agentes_tareas(id) ON DELETE SET NULL,
    tarea_origen_id  INTEGER REFERENCES agentes_tareas(id) ON DELETE SET NULL,
    autor_id         INTEGER REFERENCES agentes(id) ON DELETE SET NULL,
    agente_dueno_id  INTEGER REFERENCES agentes(id) ON DELETE SET NULL, -- NULL = decide el usuario
    titulo           TEXT,
    descripcion      TEXT,
    objetivo         TEXT NOT NULL,
    agente_sugerido  TEXT,
    estado           TEXT NOT NULL DEFAULT 'pendiente'
                     CHECK (estado IN ('pendiente','aceptada','rechazada','descartada','expirada')),
    motivo           TEXT,
    tarea_creada_id  INTEGER REFERENCES agentes_tareas(id) ON DELETE SET NULL,
    decidido_por     TEXT,
    decidido_en      TEXT,
    creado_en        TEXT NOT NULL DEFAULT (datetime('now'))
) STRICT;

CREATE TABLE IF NOT EXISTS proveedores_capacidades (
    proveedor_id INTEGER NOT NULL REFERENCES proveedores_ia(id) ON DELETE CASCADE,
    modelo       TEXT NOT NULL,
    soporta_herramientas INTEGER NOT NULL DEFAULT 0 CHECK (soporta_herramientas IN (0,1)),
    soporta_vision INTEGER NOT NULL DEFAULT 0 CHECK (soporta_vision IN (0,1)),
    max_tokens   INTEGER,
    verificado_en TEXT,
    PRIMARY KEY (proveedor_id, modelo)
) STRICT;

-- Los índices se crean al FINAL de seed.js, después de todas las
-- migraciones: en una BD antigua las columnas referenciadas todavía no
-- existen cuando se aplica este archivo por primera vez.

-- ============================================================
-- ORGANIZACIÓN ESENCIAL — NOTAS Y RECORDATORIOS
-- Las fechas se guardan en epoch-ms (instante) y, además, como texto
-- local para que el panel y la voz muestren exactamente lo mismo.
-- ============================================================

CREATE TABLE IF NOT EXISTS notas (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo          TEXT,
    contenido       TEXT NOT NULL,
    categoria       TEXT,
    etiquetas       TEXT NOT NULL DEFAULT '[]',   -- JSON array de strings
    fijada          INTEGER NOT NULL DEFAULT 0 CHECK (fijada IN (0,1)),
    archivada       INTEGER NOT NULL DEFAULT 0 CHECK (archivada IN (0,1)),
    creado_en       INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en  INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS recordatorios (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    nota_id          INTEGER REFERENCES notas(id) ON DELETE SET NULL,
    titulo           TEXT NOT NULL,
    descripcion      TEXT,
    fecha_epoch_ms   INTEGER NOT NULL,
    fecha_local      TEXT NOT NULL,                -- YYYY-MM-DD (hora local)
    hora_local       TEXT NOT NULL,                -- HH:MM (hora local)
    recurrencia      TEXT NOT NULL DEFAULT '{"tipo":"ninguna","dias":[],"hora_local":null}',
    estado           TEXT NOT NULL DEFAULT 'pendiente'
                     CHECK (estado IN ('pendiente','notificado','completado','cancelado')),
    notificado_en    INTEGER,
    completado_en    INTEGER,
    origen           TEXT NOT NULL DEFAULT 'panel'
                     CHECK (origen IN ('panel','voz','texto','sistema')),
    creado_en        INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en   INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

-- Cola persistente de entregas: si Vexi estaba cerrada cuando vencía un
-- recordatorio, la fila sigue aquí y se entrega al volver a iniciar.
CREATE TABLE IF NOT EXISTS recordatorios_entregas (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    recordatorio_id      INTEGER NOT NULL REFERENCES recordatorios(id) ON DELETE CASCADE,
    ocurrencia_epoch_ms  INTEGER NOT NULL,
    canal                TEXT NOT NULL CHECK (canal IN ('windows','voz','panel')),
    estado               TEXT NOT NULL DEFAULT 'pendiente'
                         CHECK (estado IN ('pendiente','entregado','fallido')),
    creado_en            INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    entregado_en         INTEGER,
    -- Marca de reclamo: dos procesos no pueden entregar la misma fila a la
    -- vez. Si el proceso muere, el lease expira y la fila vuelve a la cola.
    reclamado_en         INTEGER,
    error                TEXT,
    UNIQUE (recordatorio_id, ocurrencia_epoch_ms, canal)
) STRICT;

-- Bandeja persistente de notificaciones del panel. Es aditiva: los
-- toasts siguen siendo efímeros y las entregas de Windows/voz siguen
-- viviendo en recordatorios_entregas. `clave_dedup` evita duplicados
-- aunque el scheduler se ejecute dos veces o Vexi se reinicie.
CREATE TABLE IF NOT EXISTS notificaciones (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    tipo           TEXT NOT NULL
                   CHECK (tipo IN ('recordatorio','agenda','plugin','sistema')),
    origen_id      TEXT,
    clave_dedup    TEXT NOT NULL UNIQUE,
    titulo         TEXT NOT NULL,
    mensaje        TEXT,
    nivel          TEXT NOT NULL DEFAULT 'info'
                   CHECK (nivel IN ('info','aviso','error')),
    destino        TEXT,
    leida          INTEGER NOT NULL DEFAULT 0 CHECK (leida IN (0,1)),
    creado_en      INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    leida_en       INTEGER
) STRICT;

-- ============================================================
-- FASE 4 — AUTOMATIZACIONES / RUTINAS
-- Una rutina define qué acción ejecutar; los disparadores cuándo.
-- La tabla de ejecuciones es la cola idempotente: la UNIQUE evita
-- duplicados aunque el scheduler se ejecute dos veces o Vexi se
-- reinicie antes de drenar la cola.
-- ============================================================

CREATE TABLE IF NOT EXISTS rutinas (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre               TEXT NOT NULL,
    descripcion          TEXT,
    accion               TEXT NOT NULL,                 -- nombre_accion canónico
    parametros           TEXT NOT NULL DEFAULT '{}',    -- JSON object
    activa               INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0,1)),
    origen               TEXT NOT NULL DEFAULT 'panel'
                         CHECK (origen IN ('panel','voz','texto','sistema')),
    creado_en            INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en       INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    ultima_ejecucion_en  INTEGER,
    UNIQUE (nombre)
) STRICT;

CREATE TABLE IF NOT EXISTS rutina_disparadores (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    rutina_id          INTEGER NOT NULL REFERENCES rutinas(id) ON DELETE CASCADE,
    tipo               TEXT NOT NULL
                       CHECK (tipo IN ('hora','diario','semanal','intervalo','evento')),
    valor              TEXT NOT NULL,   -- HH:MM | D:HH:MM | minutos | nombre de evento
    activo             INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0,1)),
    ultimo_disparo_en  INTEGER,
    creado_en          INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    UNIQUE (rutina_id, tipo, valor)
) STRICT;

CREATE TABLE IF NOT EXISTS rutina_ejecuciones (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    rutina_id            INTEGER NOT NULL REFERENCES rutinas(id) ON DELETE CASCADE,
    disparador_id        INTEGER NOT NULL REFERENCES rutina_disparadores(id) ON DELETE CASCADE,
    ocurrencia_epoch_ms  INTEGER NOT NULL,
    estado               TEXT NOT NULL DEFAULT 'pendiente'
                         CHECK (estado IN ('pendiente','en_curso','ejecutada','fallida','omitida')),
    resultado            TEXT,
    error                TEXT,
    creado_en            INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    iniciado_en          INTEGER,
    ejecutado_en         INTEGER,
    UNIQUE (rutina_id, disparador_id, ocurrencia_epoch_ms)
) STRICT;

-- ------------------------------------------------------------
-- Constructor de rutinas: una rutina puede encadenar varias
-- acciones. Se guarda un snapshot del nombre/comando para que
-- desinstalar un plugin nunca borre ni reescriba una rutina.
-- `rutinas.accion`/`parametros` siguen siendo el espejo de la
-- primera acción para voz y clientes antiguos.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rutina_acciones (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    rutina_id         INTEGER NOT NULL REFERENCES rutinas(id) ON DELETE CASCADE,
    accion            TEXT NOT NULL,                  -- nombre_accion canónico
    parametros        TEXT NOT NULL DEFAULT '{}',     -- JSON object por acción
    orden             INTEGER NOT NULL DEFAULT 0,     -- ejecución secuencial
    activa            INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0,1)),
    plugin_id         TEXT,                           -- NULL = acción nativa
    comando_snapshot  TEXT,
    creado_en         INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    UNIQUE (rutina_id, orden)
) STRICT;

CREATE TABLE IF NOT EXISTS rutina_ejecucion_acciones (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    ejecucion_id       INTEGER NOT NULL REFERENCES rutina_ejecuciones(id) ON DELETE CASCADE,
    rutina_accion_id   INTEGER REFERENCES rutina_acciones(id) ON DELETE SET NULL,
    accion             TEXT NOT NULL,                  -- snapshot
    orden              INTEGER NOT NULL,
    estado             TEXT NOT NULL DEFAULT 'pendiente'
                       CHECK (estado IN ('pendiente','ejecutada','fallida','omitida')),
    resultado          TEXT,
    error              TEXT,
    ejecutado_en       INTEGER,
    UNIQUE (ejecucion_id, orden)
) STRICT;

-- Calendario: eventos creados explícitamente desde la vista Calendario.
-- Es aditivo: no sustituye recordatorios ni rutinas, que también se pintan.
CREATE TABLE IF NOT EXISTS agenda_eventos (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo        TEXT NOT NULL,
    descripcion   TEXT,
    fecha_local   TEXT NOT NULL,
    hora_local    TEXT NOT NULL DEFAULT '09:00',
    recurrencia   TEXT NOT NULL DEFAULT 'ninguna'
                  CHECK (recurrencia IN ('ninguna','diaria','semanal','mensual')),
    categoria     TEXT NOT NULL DEFAULT 'agenda'
                  CHECK (categoria IN ('agenda','alerta','reunion','otro')),
    creado_en     INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
);
CREATE INDEX IF NOT EXISTS idx_agenda_eventos_fecha ON agenda_eventos(fecha_local);

-- ============================================================
-- FASE 2 — INTELIGENCIA / MEMORIA
-- Recuerdos explícitos, agenda de contactos e historial de voz.
-- La memoria es opt-in: el usuario puede olvidar cada dato.
-- ============================================================

CREATE TABLE IF NOT EXISTS memoria (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    clave             TEXT NOT NULL,
    valor             TEXT NOT NULL,
    categoria         TEXT NOT NULL DEFAULT 'general',
    origen            TEXT NOT NULL DEFAULT 'panel'
                      CHECK (origen IN ('panel','voz','texto','sistema')),
    confianza         REAL NOT NULL DEFAULT 1
                      CHECK (confianza >= 0 AND confianza <= 1),
    activo            INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0,1)),
    usos              INTEGER NOT NULL DEFAULT 0,
    creado_en         INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    UNIQUE (clave)
) STRICT;

CREATE TABLE IF NOT EXISTS contactos (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre            TEXT NOT NULL,
    alias             TEXT NOT NULL DEFAULT '[]',   -- JSON array de strings
    telefono          TEXT,
    email             TEXT,
    relacion          TEXT,
    notas             TEXT,
    favorito          INTEGER NOT NULL DEFAULT 0 CHECK (favorito IN (0,1)),
    creado_en         INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    actualizado_en    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

CREATE TABLE IF NOT EXISTS historial_turnos (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    canal             TEXT NOT NULL CHECK (canal IN ('voz','texto','panel','sistema')),
    rol               TEXT NOT NULL CHECK (rol IN ('user','assistant','sistema')),
    contenido         TEXT NOT NULL,
    respuesta         TEXT,
    accion            TEXT,
    chat_id           INTEGER,
    fecha_epoch_ms    INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000),
    creado_en         INTEGER NOT NULL DEFAULT (CAST(strftime('%s','now') AS INTEGER) * 1000)
) STRICT;

-- ============================================================
-- TAREAS (Productividad)
-- Espacios independientes con tareas detalladas, checklist,
-- anotaciones, adjuntos locales, historial y vínculos opcionales
-- con Recordatorios/Agenda. Tablas NUEVAS: nunca se reutiliza
-- `workspaces`/`agentes_tareas`, que pertenecen a Agentes.
-- Las fechas son epoch-ms (texto local derivado) como en Organización.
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

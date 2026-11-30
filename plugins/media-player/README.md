# Reproductor multimedia

> Los ejemplos con `http://127.0.0.1:3000` usan los valores por defecto. En una
> instalación portable reemplazá el host y el puerto por `VEXI_HOST` y
> `VEXI_AI_PORT` (ver `config-defaults.js`).

Plugin oficial de Vexi que busca y reproduce contenido multimedia
en plataformas de streaming (YouTube, Spotify, Netflix y más) por voz.

## Qué hace

Cuando le pedís algo a Vexi tipo "pon música de X", el plugin:

1. Identifica qué querés buscar (canción, artista, película, etc.).
2. Detecta en qué plataforma buscarlo (o usa la de por defecto).
3. Abre el navegador con la búsqueda ya hecha en esa plataforma.

**No reproduce audio dentro de Vexi.** Lo que hace es abrir la
plataforma correspondiente en tu navegador (YouTube, Spotify, Netflix,
etc.) con la búsqueda cargada, para que la reproducción la maneje la
plataforma misma.

## Acciones disponibles

| Acción | Qué hace |
|---|---|
| `play_search` | Busca y abre contenido multimedia en la plataforma elegida |

## Ejemplos de comandos por voz

- "Hey Vexi, pon música de Maluma"
- "Hey Vexi, buscá lofi hip hop en youtube"
- "Hey Vexi, poné una peli de Star Wars en netflix"
- "Hey Vexi, quiero ver algo en disney"
- "Hey Vexi, poné Spotify"

## Cómo se configura

En el panel: **Plugins → Reproductor multimedia → Configurar**.

Ahí vas a ver:

### Plataforma por defecto

Si el usuario no menciona ninguna plataforma al pedir algo, se usa esta.
Por defecto: `youtube`.

### Lista de plataformas

Una tabla donde cada fila tiene:

| Campo | Descripción | Ejemplo |
|---|---|---|
| **Identificador** | Nombre corto de la plataforma | `youtube` |
| **Plantilla de URL** | La URL de búsqueda, con `{query}` en lugar del texto | `https://www.youtube.com/results?search_query={query}` |
| **Alias** | Palabras alternativas para reconocerla por voz | `yt, video, videos` |

### Cómo agregar una plataforma nueva

1. Click en **Nueva plataforma**.
2. Completá:
   - **Identificador**: un nombre corto en minúsculas (ej: `crunchyroll`).
   - **Plantilla de URL**: la URL de búsqueda de esa plataforma, con
     `{query}` donde va lo que buscás. En general podés copiarla
     haciendo una búsqueda manual y reemplazando el término buscado por
     `{query}`.
   - **Alias**: palabras alternativas separadas por coma (ej: `crunchy, anime`).
3. Guardar cambios.

### Plataformas pre-cargadas

El plugin viene con tres de ejemplo (youtube, spotify, netflix). Podés
editar, agregar o borrar las que quieras.

## Cómo se usa desde el panel de desarrollo (curl)

**Buscar Videos en YouTube:**

```
curl -X POST "http://127.0.0.1:3000/accion/play_search" ^
     -H "Content-Type: application/json" ^
     -d "{\"parametros\":{\"busqueda\":\"videos\",\"plataforma\":\"youtube\"}}"
```

**Buscar Star Wars sin especificar plataforma (usa la de defecto):**

```
curl -X POST "http://127.0.0.1:3000/accion/play_search" ^
     -H "Content-Type: application/json" ^
     -d "{\"parametros\":{\"busqueda\":\"star wars\"}}"
```

Respuesta esperada:

```json
{"ok":true,"respuesta":"Buscando maluma en youtube."}
```

## Cómo funciona por dentro

1. Vexi clasifica la orden y extrae:
   - `busqueda`: qué querés buscar.
   - `plataforma`: en cuál buscarlo (opcional).
2. El plugin busca la plataforma en su lista (por identificador o alias).
3. Construye la URL reemplazando `{query}` con el texto buscado.
4. Ejecuta `start "" "URL"` — el comando de Windows que abre una URL
   en el navegador por defecto.

**Matching inteligente:** el plugin reconoce la plataforma por su
identificador exacto o por cualquiera de sus alias. Así que si pedís
"poné pelis en netflix" y configuraste `pelis` como alias de netflix,
va a funcionar.

## Ejemplos de configuración útil

### Solo YouTube y Spotify

| Identificador | URL | Alias |
|---|---|---|
| youtube | `https://www.youtube.com/results?search_query={query}` | `yt, video, videos` |
| spotify | `https://open.spotify.com/search/{query}` | `musica, music` |

### Con plataformas de video

Agregá netflix, disney, hbo max, amazon prime, etc.

## Requisitos

- Windows (usa `start` para abrir el navegador).
- Un navegador por defecto configurado en el sistema.

## Problemas comunes

**No se abre ninguna pestaña**
- Verificá que el navegador por defecto esté bien configurado.
- Revisá los logs de vexIA.

**Abre YouTube pero busca algo diferente**
- Es un tema de clasificación. Cuanto más específico sea el comando,
  mejor. "Buscá lofi hip hop en youtube" funciona mejor que "poné música".

**No reconoce una plataforma nueva**
- Verificá que el identificador y los alias estén bien escritos.
- Reiniciá vexIA después de guardar cambios.

**No reconoce el comando por voz**
- Verificá que el plugin esté **activo** en el panel de Plugins.

## Estructura del plugin

```
media-player/
├── package.json    Manifiesto del plugin
├── index.js        Lógica de búsqueda y reproducción
├── settings.html   Interfaz de configuración personalizada
└── README.md       Este archivo
```

## Autor

Plugin oficial de Vexi.
# n8n

> Los ejemplos con `http://127.0.0.1:3000` usan los valores por defecto. En una
> instalación portable reemplazá el host y el puerto por `VEXI_HOST` y
> `VEXI_AI_PORT` (ver `config-defaults.js`). Las URLs `localhost:5678` son las
> de tu instalación de n8n, no las de Vexi.

Plugin oficial de Vexi que conecta el asistente con **n8n**. Permite
disparar cualquier workflow de n8n por voz.

## Qué es n8n

[n8n](https://n8n.io) es una herramienta de automatización de flujos
de trabajo. Conectás nodos visualmente y armás workflows que hacen
cosas: mandar mails, procesar datos, llamar a APIs, integrarte con
más de 400 servicios, lo que necesites.

Este plugin hace de puente: cuando le decís algo a Vexi, Vexi
dispara un workflow de n8n, y ese workflow hace el trabajo real.

## Qué hace este plugin

- Escucha una orden de voz tipo "disparar workflow de ventas".
- Busca el workflow correspondiente en su lista configurada.
- Le manda un POST HTTP a ese webhook en n8n.
- n8n ejecuta el workflow.
- Vexi confirma por voz que se disparó.

**El plugin no decide qué hace el workflow.** Solo lo dispara. La
lógica vive en n8n.

## Uso con n8n local vs n8n cloud

El plugin funciona igual en ambos casos. Solo cambia la URL base:

| Modo | URL base |
|---|---|
| **Local** | `http://localhost:5678` |
| **Cloud** | `https://<tu-subdominio>.app.n8n.cloud` |

### Diferencias entre local y cloud

**Local:**
- No requiere autenticación para webhooks.
- El endpoint `/healthz` responde siempre.
- Es gratis y sin límites.

**Cloud:**
- Los webhooks pueden requerir autenticación (depende de cómo los configures).
- La API Key se genera en **Settings → n8n API → Create an API key**.
- Si el workflow tiene webhook público (Authentication: None), no hace falta API Key.
- Los workflows tienen que estar **activos** para que el webhook `/webhook/...` funcione. Si no están activos, solo funciona `/webhook-test/...` mientras el editor está abierto.

## Acciones disponibles

| Acción | Qué hace |
|---|---|
| `n8n_trigger` | Dispara un workflow de n8n por su identificador |
| `n8n_status` | Chequea si n8n está respondiendo |

## Ejemplos de comandos por voz

- "Hey Vexi, disparar workflow de ventas"
- "Hey Vexi, ejecutá el flujo de mails"
- "Hey Vexi, corré el workflow de reportes"
- "Hey Vexi, activar workflow"
- "Hey Vexi, ¿está n8n arriba?"

## Instalación

Si estás leyendo esto desde el panel de Vexi, ya está instalado.
Aparece como plugin oficial "n8n".

## Cómo se configura

### Del lado del panel de Vexi

En **Plugins → n8n → Configurar**:

1. **URL de n8n**: la dirección donde corre tu n8n.
   Por defecto: `http://localhost:5678`.

2. **API Key** (opcional): si en n8n tenés habilitada la API pública
   con autenticación. Se envía como header `X-N8N-API-KEY` y también
   como `Authorization: Bearer <token>`.

3. **Workflows**: una tabla donde agregás cada workflow que querés
   poder disparar por voz. Cada fila tiene:

   | Campo | Descripción | Ejemplo |
   |---|---|---|
   | **Identificador** | Cómo lo vas a nombrar por voz | `ventas` |
   | **Path HTTP** | La ruta del webhook en n8n | `/webhook/ventas` |
   | **Método** | POST (default) o GET | POST |
   | **Descripción** | Para tu referencia (opcional) | Genera reporte |

### Del lado de n8n

Para cada workflow que quieras exponer a Vexi:

1. Agregá un nodo **Webhook** al comienzo del workflow.
2. Configuralo:
   - **HTTP Method**: POST (o el que hayas elegido)
   - **Path**: el que pusiste en el plugin (ej. `ventas`)
   - **Authentication**: None (o la que corresponda)
   - **Response Mode**: "When Last Node Finishes" o "Immediately"
3. Guardá y **activá el workflow** (toggle arriba a la derecha).

n8n expone automáticamente el webhook en:
```
http://localhost:5678/webhook/ventas
```

Si el workflow no está activo, n8n usa la ruta de test:
```
http://localhost:5678/webhook-test/ventas
```

**Recomendación:** usá la ruta `/webhook/` (producción) en el plugin,
no la de test. La ruta de test solo funciona mientras el editor de
n8n está abierto en modo test.

## Ejemplo completo paso a paso

### Caso: workflow que manda un mail

Querés que cuando digas "Hey Vexi, disparar workflow de mail",
n8n te mande un mail predefinido.

### 1. En n8n

Armá este workflow:

```
[Webhook: POST /webhook/mail]  →  [Gmail: Send]  →  [Respond to Webhook]
```

- El nodo **Webhook** recibe el POST de Vexi.
- El nodo **Gmail** manda el mail (podés configurar destinatario,
  asunto, cuerpo, o extraerlos de `$json.body`).
- El nodo **Respond to Webhook** devuelve 200.

Activá el workflow con el toggle.

### 2. En el panel de Vexi

Plugins → n8n → Configurar → agregar un workflow:

| Identificador | Path | Método |
|---|---|---|
| `mail` | `/webhook/mail` | POST |

Guardar cambios.

### 3. Probar por curl

```
curl -X POST "http://127.0.0.1:3000/accion/n8n_trigger" ^
     -H "Content-Type: application/json" ^
     -d "{\"parametros\":{\"workflow\":\"mail\"}}"
```

Debería mandar el mail.

### 4. Probar por voz

Decí: **"Hey Vexi, disparar workflow de mail"**.

Vexi va a:
1. Clasificar como `n8n_trigger` con `workflow: "mail"`.
2. Encontrar el workflow en su lista.
3. Hacerle POST a `http://localhost:5678/webhook/mail`.
4. Confirmar: "Workflow mail disparado".

## Qué le llega a n8n

Cuando Vexi dispara un workflow, n8n recibe este JSON en el body:

```json
{
  "origen": "vexi",
  "ts": 1735000000000,
  "texto": "disparar workflow de mail",
  "parametros": {
    "workflow": "mail",
    "texto": "disparar workflow de mail",
    "config": { ... },
    "lang": "es"
  }
}
```

En cualquier nodo de n8n, podés acceder con:

- `{{ $json.body.texto }}` — el texto exacto que dijo el usuario.
- `{{ $json.body.parametros.workflow }}` — el identificador.
- `{{ $json.body.origen }}` — siempre `"vexi"`.

## Ejemplos de workflows útiles

### Mandar un mensaje a Telegram

```
[Webhook] → [Telegram: Send Message] → [Respond to Webhook]
```

### Guardar algo en Google Sheets

```
[Webhook] → [Google Sheets: Append] → [Respond to Webhook]
```

### Publicar en redes sociales

```
[Webhook] → [Twitter/LinkedIn/...] → [Respond to Webhook]
```

### Ejecutar un script en tu PC

```
[Webhook] → [Execute Command] → [Respond to Webhook]
```

## Matching inteligente

El plugin reconoce el workflow por su identificador o path, con
normalización. Todos estos matchean contra `ventas`:

- "ventas" (exacto)
- "VENTAS" (mayúsculas)
- "workflow de ventas" (contiene)
- "disparar el flujo de ventas" (contiene)

Si no matchea exacto, busca por substring en ambos sentidos.

## Requisitos

- **n8n** corriendo y accesible desde la máquina donde corre Vexi.
- Los workflows que quieras exponer deben tener un nodo Webhook
  configurado y el workflow debe estar **activado**.
- Si usás HTTPS con certificado autofirmado, hay que configurar
  NODE_TLS_REJECT_UNAUTHORIZED (no recomendado en producción).

## Problemas comunes

**"n8n no respondió a tiempo"**
- Verificá que n8n esté corriendo: abrí `http://localhost:5678`.
- Verificá que el workflow esté activo (toggle verde en n8n).

**"No hay ningún workflow llamado X"**
- Revisá el identificador en la configuración del plugin.

**El workflow se dispara pero no hace lo que esperaba**
- El problema está en n8n, no en Vexi.
- En n8n: agregá un nodo después del Webhook que muestre `$json.body`
  para ver qué está llegando.
- Verificá que el workflow esté activo (toggle arriba a la derecha).

**"Webhook not registered"**
- El workflow no está activo. Activá el toggle en n8n.

**Uso la ruta `/webhook-test/` y no funciona**
- Esa ruta solo funciona mientras el editor de n8n está abierto
  y en modo test. Usá `/webhook/` para producción.

**"Falta configurar la URL de n8n"**
- Andá a Plugins → n8n → Configurar y poné la URL correcta.

## Seguridad

- El token (si lo configurás) se guarda en `plugins_config` con el
  mismo tratamiento que las API keys del núcleo de Vexi.
- Todas las llamadas tienen **timeout de 10 segundos**.
- El plugin solo hace peticiones HTTP al host que configures.

## Estructura del plugin

```
n8n/
├── package.json    Manifiesto del plugin
├── index.js        Lógica de disparo de workflows
├── settings.html   Interfaz de configuración personalizada
└── README.md       Este archivo
```

## Autor

Plugin oficial de Vexi.
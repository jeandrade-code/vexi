# Node-RED

> Los ejemplos con `http://127.0.0.1:3000` usan los valores por defecto. En una
> instalación portable reemplazá el host y el puerto por `VEXI_HOST` y
> `VEXI_AI_PORT` (ver `config-defaults.js`). Las URLs `localhost:1880` son las
> de tu instalación de Node-RED, no las de Vexi.

Plugin oficial de Vexi que conecta el asistente con **Node-RED**.
Permite disparar cualquier flujo de Node-RED por voz.

## Qué es Node-RED

[Node-RED](https://nodered.org) es una herramienta visual de
automatización: arrastrás nodos, los conectás con cables y armás flujos
que hacen cosas — prender luces, mandar mensajes, activar servicios,
controlar dispositivos, lo que quieras.

Este plugin hace de puente: cuando le decís algo a Vexi, Vexi
dispara un flujo de Node-RED, y ese flujo hace el trabajo real.

## Qué hace este plugin

- Escucha una orden de voz tipo "disparar rutina de noche".
- Busca el flujo correspondiente en su lista de endpoints configurados.
- Le manda un POST HTTP a ese flujo en Node-RED.
- Node-RED ejecuta el flujo.
- Vexi confirma por voz que se disparó.

**El plugin no decide qué hace el flujo.** Solo lo dispara. La lógica
vive en Node-RED.

## Acciones disponibles

| Acción | Qué hace |
|---|---|
| `nodered_trigger` | Dispara un flujo de Node-RED por su identificador |
| `nodered_status` | Chequea si Node-RED está respondiendo |

## Ejemplos de comandos por voz

- "Hey Vexi, disparar rutina de noche"
- "Hey Vexi, activá el modo cine"
- "Hey Vexi, ejecutá el flujo de la mañana"
- "Hey Vexi, decile a Node-RED que prenda las luces"
- "Hey Vexi, ¿está Node-RED arriba?"

## Instalación

Si estás leyendo esto desde el panel de Vexi, **ya está instalado**.
Aparece como plugin oficial "Node-RED".

## Cómo se configura

### Del lado del panel de Vexi

En **Plugins → Node-RED → Configurar**:

1. **URL de Node-RED**: la dirección donde corre tu Node-RED.
   Por defecto: `http://localhost:1880`.

2. **Token** (opcional): solo si tenés configurado `adminAuth` en
   Node-RED. Se envía como header `Authorization: Bearer <token>`.
   Si no usás autenticación, dejalo vacío.

3. **Flujos**: una tabla donde agregás cada flujo que querés poder
   disparar por voz. Cada fila tiene:

   | Campo | Descripción | Ejemplo |
   |---|---|---|
   | **Identificador** | Cómo lo vas a nombrar por voz | `rutina-noche` |
   | **Path HTTP** | La ruta del nodo `http in` en Node-RED | `/vexi/noche` |
   | **Método** | POST (default) o GET | POST |
   | **Descripción** | Para tu referencia (opcional) | Apaga todas las luces |

### Del lado de Node-RED

Para cada flujo que quieras exponer a Vexi, armá algo así:

```
[http in] → [lo que haga tu flujo] → [http response]
```

**Nodo `http in`:**
- Method: `POST` (o el que hayas elegido en el plugin)
- URL: la ruta que pusiste en el plugin (ej. `/vexi/noche`)
- Name: lo que quieras, para reconocerlo en el editor

**Nodo `http response`:**
- Status code: `200`
- Headers: `Content-Type: application/json`
- Body: opcional, por ejemplo `{"ok":true}`

Entre esos dos nodos va toda tu lógica: prender luces, mandar MQTT,
llamar a una API, mover un servo, lo que necesites.

## Ejemplo completo paso a paso

### Caso: rutina "modo cine"

Querés que cuando digas "Hey Vexi, modo cine", se abran Netflix y
Paramount+ en el navegador.

### 1. En Node-RED

Arrastrá tres nodos:

**Nodo `http in`:**
- Method: `POST`
- URL: `/vexi/cine`

**Nodo `exec`:**
- Command: `cmd /c start "" "https://www.netflix.com" & start "" "https://www.paramountplus.com"`
- Name: `Abrir streaming`

**Nodo `http response`:**
- Status code: `200`
- Headers: `Content-Type` = `application/json`
- Body: `{"ok":true}`

Conectá: `http in` → `exec` → `http response`. Dale **Deploy**.

### 2. En el panel de Vexi

Plugins → Node-RED → Configurar → agregar un flujo:

| Identificador | Path | Método |
|---|---|---|
| `cine` | `/vexi/cine` | POST |

Guardar cambios.

### 3. Probar por curl

```
curl -X POST "http://127.0.0.1:3000/accion/nodered_trigger" ^
     -H "Content-Type: application/json" ^
     -d "{\"parametros\":{\"endpoint\":\"cine\"}}"
```

Debería abrirse Netflix y Paramount+.

### 4. Probar por voz

Decí: **"Hey Vexi, disparar cine"**.

Vexi va a:
1. Clasificar como `nodered_trigger` con `endpoint: "cine"`.
2. Encontrar el flujo en su lista.
3. Hacerle POST a `http://localhost:1880/vexi/cine`.
4. Confirmar: "Flujo cine disparado".

## Qué le llega a Node-RED

Cuando Vexi dispara un flujo, Node-RED recibe este JSON en
`msg.payload`:

```json
{
  "origen": "vexi",
  "ts": 1735000000000,
  "texto": "disparar cine",
  "parametros": {
    "endpoint": "cine",
    "texto": "disparar cine",
    "config": { ... },
    "lang": "es"
  }
}
```

En tu flujo podés acceder a:

- `msg.payload.texto` — el texto exacto que dijo el usuario.
- `msg.payload.parametros.endpoint` — el identificador del flujo.
- `msg.payload.origen` — siempre `"vexi"` (útil si el mismo flujo
  puede ser disparado por otras fuentes).

## Ejemplos de flujos útiles

### Prender una luz

```
[http in: POST /vexi/luz-on] → [http request: GET http://mi-enchufe.local/on] → [http response]
```

Después en el panel de Vexi:

| Identificador | Path |
|---|---|
| `luz on` | `/vexi/luz-on` |
| `luz off` | `/vexi/luz-off` |

Y por voz: "Hey Vexi, prender luz on".

### Mandar un mensaje a Telegram

```
[http in] → [telegram sender] → [http response]
```

En el nodo `http in` configurás el path `/vexi/telegram`.

### Silenciar el celular

```
[http in] → [http request a la API de Tasker/IFTTT] → [http response]
```

## Matching inteligente

El plugin reconoce el flujo por su identificador o path, con
normalización. Así que todos estos matchean contra `rutina-noche`:

- "rutina-noche" (exacto)
- "rutina de noche" (normalizado)
- "RUTINA NOCHE" (mayúsculas)
- "rutina_noche" (guion bajo)
- "disparar rutina de noche" (con frase extra)

Si no matchea exacto, busca por substring en ambos sentidos.

## Requisitos

- **Node-RED** corriendo y accesible desde la máquina donde corre Vexi.
- Los flujos que quieras exponer deben tener un nodo `http in` con
  método y URL configurados.
- Si usás HTTPS con certificado autofirmado, ajustá `NODE_TLS_REJECT_UNAUTHORIZED`
  (no recomendado en producción).

## Problemas comunes

**"Node-RED no respondió a tiempo"**
- Verificá que Node-RED esté corriendo: abrí `http://localhost:1880`
  en el navegador.
- Verificá que el `http in` del flujo tenga el mismo path configurado
  en el plugin.

**"No hay ningún flujo llamado X"**
- Revisá el identificador en la configuración del plugin.
- El matching es flexible, pero si no hay nada parecido, no matchea.

**El flujo se dispara pero no hace lo que esperaba**
- El problema está en Node-RED, no en Vexi. Agregá un nodo `debug`
  después del `http in` y mirá la pestaña de debug en Node-RED.
- Verificá que el flujo esté **deployado** (botón rojo arriba a la derecha).

**El nodo exec no ejecuta el comando**
- En Windows, `start` requiere `cmd /c` al principio.
- Verificá que la opción "Use spawn mode" esté **desmarcada** en el
  nodo exec. `start` no funciona con spawn.

**"Falta configurar la URL de Node-RED"**
- Andá a Plugins → Node-RED → Configurar y poné la URL correcta.

## Seguridad

- El token (si lo configurás) se guarda en `plugins_config` con el
  mismo tratamiento que las API keys del núcleo de Vexi.
- Todas las llamadas tienen **timeout de 10 segundos**. Si Node-RED no
  responde, Vexi no se queda colgado.
- El plugin solo hace peticiones HTTP al host que configures. No tiene
  acceso al sistema de archivos ni ejecuta comandos locales.

## Estructura del plugin

```
node-red/
├── package.json    Manifiesto del plugin
├── index.js        Lógica de disparo de flujos
├── settings.html   Interfaz de configuración personalizada
└── README.md       Este archivo
```

## Autor

Plugin oficial de Vexi.
# Home Assistant

> Los ejemplos con `http://127.0.0.1:3000` usan los valores por defecto. En una
> instalación portable reemplazá el host y el puerto por `VEXI_HOST` y
> `VEXI_AI_PORT` (ver `config-defaults.js`).

Plugin oficial de Vexi que controla dispositivos de **Home Assistant**
por voz: luces, enchufes, ventiladores, termostatos, y todo lo que
tengas configurado en tu instalación.

## Qué hace

- Enciende dispositivos por voz.
- Apaga dispositivos.
- Alterna el estado (toggle).
- Consulta el estado actual (prendido/apagado/etc).

**No** controla directamente los dispositivos: le pide a Home Assistant
que lo haga a través de su API REST.

## Acciones disponibles

| Acción | Qué hace |
|---|---|
| `ha_turn_on` | Enciende un dispositivo |
| `ha_turn_off` | Apaga un dispositivo |
| `ha_toggle` | Alterna el estado |
| `ha_status` | Devuelve el estado actual |

## Ejemplos de comandos por voz

- "Hey Vexi, prende la luz del living"
- "Hey Vexi, encendé el ventilador"
- "Hey Vexi, apagá las luces del dormitorio"
- "Hey Vexi, alterná el enchufe"
- "Hey Vexi, está prendida la luz de la cocina"

## Requisitos

- Una instalación de Home Assistant (local o en la nube).
- Un **Long-Lived Access Token** de HA.

### Cómo generar el token

1. Abrí Home Assistant.
2. Click en tu perfil (abajo a la izquierda).
3. Pestaña **"Long-Lived Access Tokens"**.
4. Click en **"Create Token"**.
5. Poné un nombre como "Vexi" y copiá el token.
6. **Se muestra una sola vez** — guardalo.

## Cómo se configura

En el panel: **Plugins → Home Assistant → Configurar**.

### Conexión

| Campo | Descripción | Ejemplo |
|---|---|---|
| **URL** | Dónde corre Home Assistant | `http://homeassistant.local:8123` |
| **Token** | El Long-Lived Access Token | `eyJ0eXAi...` |

### Dispositivos

Una tabla donde agregás cada dispositivo que querés controlar por voz.
Cada fila tiene:

| Campo | Descripción | Ejemplo |
|---|---|---|
| **entity_id** | El ID de la entidad en HA | `light.living_room` |
| **Nombre** | Cómo lo llamás vos | `Luz del living` |
| **Alias** | Alternativas separadas por coma | `living, sala, principal` |

**¿De dónde saco el entity_id?** En Home Assistant: **Herramientas
de desarrollador → Estados**. Buscá el dispositivo que querés y
copiá su `entity_id`.

## Ejemplo completo

### Caso: controlar la luz del living

**1. En Home Assistant:**

Tu luz ya tiene un `entity_id` como `light.living_room`. Confirmalo en
Herramientas de desarrollador → Estados.

**2. En el plugin:**

Agregá un dispositivo:

| entity_id | Nombre | Alias |
|---|---|---|
| `light.living_room` | `Luz del living` | `living, sala` |

Guardá.

**3. Por voz:**

- "Hey Vexi, prende la luz del living" → se enciende.
- "Hey Vexi, apagá el living" → se apaga (matchea por alias).
- "Hey Vexi, está prendida la luz del living" → "Sí, está prendido" / "Está apagado".

## Matching inteligente

El plugin reconoce cada dispositivo por su `entity_id`, su `nombre`, o
cualquiera de sus `alias`. Con normalización (sin acentos, sin
mayúsculas). Todos estos matchean contra `Luz del living`:

- "luz del living" (exacto)
- "LUZ DEL LIVING" (mayúsculas)
- "la luz del living" (contiene)
- "living" (por alias)

## Dominios soportados

El plugin puede controlar cualquier dominio de HA que tenga servicios
`turn_on` / `turn_off`. Los más comunes:

- `light` — luces
- `switch` — enchufes, interruptores
- `fan` — ventiladores
- `climate` — termostatos
- `media_player` — televisores, parlantes
- `cover` — persianas, cortinas
- `scene` — escenas
- `script` — scripts
- `automation` — automatizaciones
- `lock` — cerraduras
- `vacuum` — aspiradoras robot

## Uso con HA local vs cloud

Igual que con n8n, solo cambia la URL:

| Modo | URL |
|---|---|
| Local | `http://homeassistant.local:8123` o la IP |
| Nabu Casa (cloud) | `https://xxxxx.ui.nabu.casa` |
| Cloudflare/dominio propio | `https://ha.tudominio.com` |

## Probar por curl

Con vexIA corriendo:

```
curl -X POST "http://127.0.0.1:3000/accion/ha_turn_on" ^
     -H "Content-Type: application/json" ^
     -d "{\"parametros\":{\"dispositivo\":\"luz del living\"}}"
```

Respuesta esperada:
```json
{"ok":true,"respuesta":"\"Luz del living\" encendido."}
```

## Problemas comunes

**"Falta el token"**
- Andá a Plugins → Home Assistant → Configurar y poné el token.

**"Token inválido o vencido"**
- Regenerá el token en HA y actualizalo en la config.

**"No hay ningún dispositivo X"**
- Verificá el nombre en la configuración.
- Si dijiste un alias que no está cargado, agregalo a la lista.

**"No pude controlar X"**
- Verificá que el `entity_id` exista en HA.
- Verificá que la URL sea accesible desde esta PC.

**"Home Assistant no respondió a tiempo"**
- Verificá que HA esté corriendo.
- Si HA está en otra PC de la red, probá abrir la URL en el navegador.

## Seguridad

- El token se guarda en `plugins_config` con el mismo tratamiento que
  las API keys del núcleo de Vexi.
- Todas las llamadas tienen timeout de 10 segundos.
- El plugin solo hace peticiones HTTP al host que configures.
- El token tiene los mismos permisos que tu usuario de HA — usalo
  con cuidado.

## Estructura del plugin

```
home-assistant/
├── package.json    Manifiesto del plugin
├── index.js        Lógica de control
├── settings.html   Interfaz de configuración
└── README.md       Este archivo
```

## Autor

Plugin oficial de Vexi.
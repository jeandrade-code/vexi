# Control de volumen

> Los ejemplos con `http://127.0.0.1:3000` usan los valores por defecto. En una
> instalación portable reemplazá el host y el puerto por `VEXI_HOST` y
> `VEXI_AI_PORT` (ver `config-defaults.js`).

Plugin oficial de Vexi para controlar el volumen del sistema y
silenciar el audio por voz.

## Qué hace

Permite subir, bajar, poner al valor exacto y silenciar el volumen de
Windows. Todo por voz, sin tocar el teclado.

## Acciones disponibles

| Acción | Qué hace |
|---|---|
| `volume_set` | Ajusta el volumen a un nivel específico (0–100) |
| `volume_mute` | Silencia el equipo |

## Ejemplos de comandos por voz

- "Hey Vexi, subí el volumen al 70"
- "Hey Vexi, bajá el volumen"
- "Hey Vexi, poné el volumen al 30"
- "Hey Vexi, volumen al máximo"
- "Hey Vexi, silenciá"
- "Hey Vexi, muteá el audio"

## Cómo se configura

En el panel: **Plugins → Control de volumen → Configurar**.

Hay tres opciones:

| Campo | Qué hace | Valor por defecto |
|---|---|---|
| **Nivel por defecto (0-100)** | Si el usuario no dice un número, se usa este | 50 |
| **Límite máximo de volumen (0-100)** | Tope de seguridad — nunca sube más de acá | 98 |
| **Desmutear al cambiar el volumen** | Si estaba silenciado, desmutea automáticamente al ajustar | Activado |

**Ejemplo:** si el límite máximo es 90, aunque el usuario diga "volumen
al 100", Vexi lo va a poner al 90. Es una protección para no dañar
los parlantes ni asustarte.

## Cómo se usa desde el panel de desarrollo (curl)

**Subir al 70:**

```
curl -X POST "http://127.0.0.1:3000/accion/volume_set" ^
     -H "Content-Type: application/json" ^
     -d "{\"parametros\":{\"nivel\":70}}"
```

**Silenciar:**

```
curl -X POST "http://127.0.0.1:3000/accion/volume_mute" ^
     -H "Content-Type: application/json" ^
     -d "{}"
```

Respuesta esperada:

```json
{"ok":true,"respuesta":"Volumen ajustado al 70 por ciento."}
```

## Cómo funciona por dentro

El plugin usa la librería [`loudness`](https://www.npmjs.com/package/loudness)
para controlar el volumen. Si por algún motivo esa librería falla,
tiene un fallback que usa PowerShell para enviar la tecla de silencio
de Windows.

No hace llamadas a internet. No ejecuta comandos que el usuario digite
— solo ajusta el volumen con la API del sistema.

## Requisitos

- Windows (usa APIs específicas de Windows).
- Node.js 18 o superior (ya viene con Vexi).

## Problemas comunes

**"No pude cambiar el volumen del sistema"**
- Verificá que el servicio de audio de Windows esté funcionando.
- Probá manualmente con las teclas de volumen del teclado.
- Revisá los logs de vexIA (`node vexi.js` en una terminal visible).

**El volumen no llega al 100%**
- Es por el límite máximo configurado. Subilo en la configuración si
  querés llegar más alto (no se recomienda pasar de 95).

**No reconoce el comando por voz**
- Verificá que el plugin esté **activo** en el panel de Plugins.
- Si dijiste una frase muy rara, probá con una de las frases de ejemplo.

## Estructura del plugin

```
volume/
├── package.json    Manifiesto del plugin
├── index.js        Lógica de control de volumen
└── README.md       Este archivo
```

## Autor

Plugin oficial de Vexi.
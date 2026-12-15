# Instalador de Vexi

Aplicación gráfica (PowerShell + WPF) que prepara Windows para correr Vexi:
instala Node.js 24.10.0, Python 3.13.15, Ollama, WebView2 Runtime, las
dependencias npm/pip de cada carpeta, los modelos de openWakeWord, la voz Piper
`es_MX-claude-high` (artefacto de bootstrap con hash fijado) y un modelo chico
de IA (`qwen2.5:0.5b-instruct`, cambiable con `VEXI_OLLAMA_MODELO`). El MSI de
Node se verifica con el SHA-256 publicado en `SHASUMS256.txt` y las descargas se
reintentan hasta 3 veces.

## Uso normal

**No hace falta abrir este instalador.** Buscá `Vexi.exe` en la raíz de la
carpeta portable (junto a `rutas.js`) y hacé doble click: si detecta dependencias
faltantes, lanza `install.bat -Auto`, instala lo que falta y vuelve a abrir Vexi
automáticamente. Para no entrar en bucle, limita los intentos automáticos a uno
cada 30 minutos (marca en `data\.auto-install-attempt`). Si Node es anterior a
24 o falta WebView2, `private/admin/server.js` también pide el instalador antes
de cargar la BD (marca `data\.node-upgrade-attempt`, mismo enfriamiento).

Nota: la comprobación del launcher cubre Node, Python, módulos npm, Ollama y su
modelo; WebView2 y la voz Piper se instalan cuando el instalador se ejecuta por
cualquier otra dependencia o manualmente. No se implementa un exe único: la
portabilidad es de la carpeta completa. Repositorio oficial:
https://github.com/jeandrade-code/vexi.

## Uso manual (opcional)

Doble click en `install.bat`. Sirve para elegir el modo **Personalizado**
(componente por componente) o para reparar una instalación. Al terminar abre
`Vexi.exe`. Equivale a:

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File installer\install.ps1
```

El selector **ES / EN** del encabezado cambia el idioma en caliente. También
repinta el pie («Instalacion en curso...» / «Installation in progress...»), el
botón «Salir» / «Exit», el paso actual y el resumen aunque la instalación ya
esté en marcha: esos textos se guardan por clave del diccionario, no como
literal del idioma anterior. La elección vale sólo para esa ejecución; el
idioma inicial viene de `VEXI_LANG` o, si no está, de `LANG`.

El inicio automático de Windows **no lo configura este instalador**: lo elige
el usuario en Configuración → Preferencias. El panel escribe
`HKCU\...\Run\Vexi` con la raza portable de `vexi.exe` (y `--background` para
segundo plano); mover la carpeta no deja rutas fijas en C:.

## Base de datos y wizard

El instalador NO crea la base de datos. `Vexi.exe` ejecuta `database/init.js` y
`database/seed.js` con valores por defecto si `data\vexi.db` no existe, sin
mostrar el wizard. El wizard de 5 pasos aparece sólo si se inicia
`private/admin/server.js` directamente y no hay base de datos.

## Requisitos

- Windows 10 v2004+ o Windows 11 (WebView2 Runtime se instala si falta).
- PowerShell 5.1+ (viene preinstalado).
- .NET Framework 4.5+ (viene preinstalado en Win10/11).
- Conexión a internet (sólo durante la instalación).

## Variables de entorno

Se persisten a nivel User `VEXI_HOME` (raíz portable) y `OLLAMA_MODELS`. Las
rutas `VEXI_NODE_PATH`, `VEXI_PYTHON_PATH` y `VEXI_OLLAMA_PATH` se fijan sólo en
la sesión del instalador para el `Vexi.exe` que abre a continuación: nunca se
guardan en el perfil, porque al mover la carpeta quedarían apuntando a binarios
de otra máquina. `rutas.js` ignora además cualquier `VEXI_*_PATH` heredado cuyo
archivo ya no exista. El host y los puertos se resuelven desde
`config-defaults.js`: `VEXI_HOST` (default `127.0.0.1`), `ADMIN_PORT` (default
`4002`) y las variables `VEXI_*_PORT` / `VEXI_*_URL`.

## Modelos de Ollama

Se guardan en `<raíz>\data\ollama\models` mediante `OLLAMA_MODELS`, para que
la carpeta siga siendo portable. Si ya tenés modelos en
`%USERPROFILE%\.ollama\models`, se respetan y no se mueve nada. Una variable
heredada que apunte a **otra instalación** (por ejemplo `OTRA_RAIZ\data\...`)
se ignora sin borrar archivos: el instalador no persiste rutas ajenas a esta
copia.

El modelo de bootstrap se puede cambiar con `VEXI_OLLAMA_MODELO` antes de
ejecutar el instalador. En runtime manda `OLLAMA_MODELO` guardado en
`configuracion` (editable en el panel); si la clave no existe todavía, los
consumidores usan `config-defaults.js` (`models.OLLAMA_MODELO`).

## Wakeword Trainer (opcional)

Este instalador **no** instala PyTorch ni crea el venv de entrenamiento
(~1,5 GB). Esa parte se instala bajo demanda desde **Panel → Wakewords**
(“Descargar y Instalar Entorno”). Para detectar la wakeword incluida
(`hey_vexi.onnx`) no hace falta nada extra.

El código del entrenador está en `apps\wakeword-trainer\`. Usa
`python -m pip` dentro del venv (no depende de `Scripts\pip.exe`).

## Modelos de voz y wakeword

El wakeword `resources\wakewords\hey_vexi.onnx` **sí se versiona** y funciona sin
instalar el entrenador. La voz Piper (`resources\voice\es_MX-claude-high.onnx`)
**no se versiona** por su licencia y tamaño (~63 MB): el instalador la descarga
del repositorio oficial de Piper en esa misma ruta y verifica el hash remoto.
Es un artefacto de bootstrap fijo; después de la instalación, las voces se
administran desde **Panel → Configuración → Voces** (tabla `voces`). El seed
registra el `.onnx` que realmente encuentre en `resources\voice` y no reactiva
una voz existente si ya hay filas. Podés reemplazarla o sumar otras; verificá la
licencia del dataset antes de redistribuirla. Ver `THIRD_PARTY_NOTICES.md`.

## Si no abre

- `install.bat` usa `%~dp0`, `-STA` y `-ExecutionPolicy Bypass`; no depende del
  directorio actual ni de permisos de ejecución de PowerShell.
- Si cancelás el diálogo de UAC, el instalador continúa sin permisos de
  administrador (decisión deliberada: `catch { }`); las partes que requieren
  elevación, como el MSI de Node, pueden fallar y quedan registradas en el log.
- El `install.ps1` de la raíz es sólo un atajo de compatibilidad; el real es
  este `installer\install.ps1`.
- Si falla WebView2 o la descarga de la voz Piper, revisá
  `installer\logs\installer.log`: ambas aparecen en el resumen final. El
  launcher prefiere `installer\install.vbs` si existe, aunque no está versionado.
- Ambos `.ps1` van en UTF-8 con BOM y CRLF (necesario para PowerShell 5.1).

## Log

Todo el progreso queda guardado en `installer\logs\installer.log`. Los MSI/EXE
descargados quedan en `%TEMP%\vexi-installer`; el instalador sólo borra la
descarga cuyo SHA-256 no coincide.

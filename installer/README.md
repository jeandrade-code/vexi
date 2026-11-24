# Instalador de Vexi

Aplicación gráfica (PowerShell + WPF) que prepara Windows para correr Vexi:
instala Node.js, Python, Ollama, las dependencias npm/pip de cada carpeta y
descarga un modelo chico de IA (`qwen2.5:0.5b-instruct`).

## Uso normal

**No hace falta abrir este instalador.** Buscá `Vexi.exe` en la raíz y hacé
doble click: si detecta dependencias faltantes, lanza este instalador con
`-Auto`, instala lo que falta y vuelve a abrir Vexi automáticamente. Para no
entrar en bucle, limita los intentos automáticos a uno cada 30 minutos
(marca en `data\.auto-install-attempt`).

## Uso manual (opcional)

Doble click en `install.bat`. Sirve para elegir el modo **Personalizado**
(componente por componente) o para reparar una instalación. Al terminar abre
`Vexi.exe`. Equivale a:

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File installer\install.ps1
```

## Base de datos y wizard

El instalador NO crea la base de datos. `Vexi.exe` ejecuta `database/init.js` y
`database/seed.js` con valores por defecto si `data\vexi.db` no existe, sin
mostrar el wizard. El wizard de 5 pasos aparece sólo si se inicia
`private/admin/server.js` directamente y no hay base de datos.

## Requisitos

- Windows 10 v2004+ o Windows 11.
- PowerShell 5.1+ (viene preinstalado).
- .NET Framework 4.5+ (viene preinstalado en Win10/11).
- Conexión a internet (sólo durante la instalación).

## Modelos de Ollama

Se guardan en `<raíz>\data\ollama\models` mediante `OLLAMA_MODELS`, para que
la carpeta siga siendo portable. Si ya tenés modelos en
`%USERPROFILE%\.ollama\models`, se respetan y no se mueve nada. Una variable
heredada que apunte a **otra instalación** (por ejemplo `OTRA_RAIZ\data\...`)
se ignora sin borrar archivos: el instalador no persiste rutas ajenas a esta
copia.

## Wakeword Trainer (opcional)

Este instalador **no** instala PyTorch ni crea el venv de entrenamiento
(~1,5 GB). Esa parte se instala bajo demanda desde **Panel → Wakewords**
(“Descargar y Instalar Entorno”). Para detectar la wakeword incluida
(`hey_vexi.onnx`) no hace falta nada extra.

El código del entrenador está en `apps\wakeword-trainer\`. Usa
`python -m pip` dentro del venv (no depende de `Scripts\pip.exe`).

## Modelos de voz y wakeword

El wakeword `resources\wakewords\hey_vexi.onnx` **sí se incluye** y funciona sin
instalar el entrenador. La voz Piper (`resources\voice\es_MX-claude-high.onnx`)
**no se incluye** por su licencia y tamaño (60 MB): colocá la tuya en esa ruta;
ver `THIRD_PARTY_NOTICES.md`.

## Si no abre

- `install.bat` usa `%~dp0`, `-STA` y `-ExecutionPolicy Bypass`; no depende del
  directorio actual ni de permisos de ejecución de PowerShell.
- Si cancelás el diálogo de UAC, el instalador se detiene con código 2 y deja
  un aviso en el log (antes seguía sin permisos y fallaba al instalar Node).
- El `install.ps1` de la raíz es sólo un atajo de compatibilidad; el real es
  este `installer\install.ps1`.
- Ambos `.ps1` van en UTF-8 con BOM y CRLF (necesario para PowerShell 5.1).

## Log

Todo el progreso queda guardado en `installer\logs\installer.log`. Los MSI/EXE
descargados se borran de `%TEMP%\vexi-installer` al terminar.

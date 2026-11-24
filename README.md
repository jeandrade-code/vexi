# Vexi

Asistente de voz local para Windows, construido con Node.js, Python, Ollama y
un panel de administración propio. Permite configurar proveedores de IA,
acciones, rutinas, recordatorios, plugins y actualizaciones desde la interfaz.

> Estado: desarrollo activo. El código fuente es público; algunos plugins y
> modelos de voz se entregan por separado (ver licencias más abajo).

---

## Contents / Contenido

- [English](#english)
- [Español](#español)
- [License & legal](#license--legal)

---

## English

### What is included

- `installer/` — graphical installer (`install.bat` → `install.ps1`, WPF) that
  installs Node.js, Python, Ollama and their dependencies.
- `private/admin/` — local admin panel: configuration, providers, prompts,
  actions, plugins, routines, organization, notifications and updates.
- `apps/` — voice, wake word, chat and engine sources (the Tauri desktop
  launcher is distributed as a release binary, not as source here).
- `database/` — schema, seed, migrations and i18n.
- `plugins/` — optional integrations (the unfinished `control-pc` plugin and
  the `test/`, `documentation/` and `apps/desktop/` folders are not published).
- `resources/wakewords/hey_vexi.onnx` — ready-to-use wake-word model.

### Requirements

- Windows 10 v2004+ or Windows 11.
- PowerShell 5.1+ and .NET Framework 4.5+ (both preinstalled).
- Internet access during installation (Node.js, Python, Ollama, pip/npm deps).
- Node.js 24 LTS and Python 3.13 are installed by the installer if missing.
- Ollama is optional but recommended for local AI (`qwen2.5:0.5b-instruct`).

### Install from source

```powershell
git clone <your-repository-url> Vexi
cd Vexi\installer
.\install.bat
```

Equivalent manual command (keeps the window open if something fails):

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File installer\install.ps1
```

The installer writes a log to `installer\logs\installer.log`, sets portable
`VEXI_*` variables, and opens `Vexi.exe` when it finishes. **The executable and
the Tauri launcher source are not in this repository**: download `Vexi.exe`
from GitHub Releases.

For a development-only start, after installing dependencies:

```powershell
cd private\admin
npm start
```

On first run the database is created under `data/`; that folder is ignored by
Git and belongs to the user. API keys are entered in **Settings → Providers**
and stored locally — never in the repository.

### Updates

The update button at the bottom-left of the sidebar checks GitHub Releases:

- configure `owner/repo` in **Settings → Advanced → VEXI_UPDATES_REPOSITORY**
  (or set the environment variable before starting the panel);
- results are cached (15 min by default) to respect GitHub rate limits;
- **hovering or focusing the button forces a fresh check** (60 s cooldown per
  tab), and the tooltip shows `checking`, `up to date`, `new version`,
  `no releases`, `not configured` or `error`;
- a yellow dot appears on the button when a newer version exists;
- clicking opens the release/download page. Vexi never downloads or runs an
  update automatically.

### Privacy and security

Vexi runs locally, but configured providers receive the prompts you send.
There is no telemetry. Do not commit databases, logs, `.env` files, tokens or
API keys. Community plugins can execute code with your privileges: read
`DISCLAIMER_PLUGINS.md` before enabling them. Report security issues privately
to the maintainer rather than opening a public issue.

### Models

The wake-word model `resources/wakewords/hey_vexi.onnx` **is included** and
works out of the box (Apache-2.0 openWakeWord; license copy in
`THIRD_PARTY_LICENSES/`). Piper voice models are **not** included: place your own
in `resources/voice/` (ignored by Git). Panel, chat, routines and text answers
work without a voice model. See `THIRD_PARTY_NOTICES.md` for sources and terms.

---

## Español

### Qué incluye

- `installer/` — instalador gráfico (`install.bat` → `install.ps1`, WPF) que
  instala Node.js, Python, Ollama y sus dependencias.
- `private/admin/` — panel local: configuración, proveedores, prompts, acciones,
  plugins, rutinas, organización, notificaciones y actualizaciones.
- `apps/` — fuente de voz, wakeword, chat y motor (el launcher Tauri se entrega
  compilado en Releases, no como fuente aquí).
- `database/` — esquema, seed, migraciones e i18n (es/en).
- `plugins/` — integraciones opcionales; `control-pc` no se sube todavía.
- `resources/wakewords/hey_vexi.onnx` — modelo de wakeword listo para usar.
- No se publican `apps/desktop/`, `documentation/` ni `test/`.

### Requisitos

- Windows 10 v2004+ o Windows 11, PowerShell 5.1+ y .NET Framework 4.5+.
- Internet durante la instalación.
- Node.js 24 LTS y Python 3.13 se instalan solos si faltan; Ollama es opcional
  (recomendado para IA local, modelo `qwen2.5:0.5b-instruct`).

### Instalar desde el código

```powershell
git clone <URL-del-repositorio> Vexi
cd Vexi\installer
.\install.bat
```

Equivalente manual:

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File installer\install.ps1
```

El instalador deja el log en `installer\logs\installer.log`, fija variables
`VEXI_*` portables y abre `Vexi.exe`. **El ejecutable y la fuente del launcher
Tauri no están en el repo**: descargá `Vexi.exe` de GitHub Releases.
Para desarrollo, después de instalar dependencias: `cd private\admin; npm start`.

La BD se crea en `data/` (ignorado por Git). Las claves se cargan en
**Configuración → Proveedores** y se guardan localmente.

### Actualizaciones

El botón del pie del menú lateral consulta GitHub Releases:

- configurá `owner/repo` en **Configuración → Avanzado → VEXI_UPDATES_REPOSITORY**
  o la variable de entorno antes de arrancar el panel;
- el resultado se cachea 15 min para no golpear el límite de la API;
- **al pasar el mouse o enfocar el botón se fuerza una consulta nueva**
  (enfriamiento de 60 s por pestaña) y el tooltip indica «buscando», «al día»,
  «nueva versión», «sin releases», «sin configurar» o «error»;
- aparece un puntito amarillo si hay versión nueva;
- el clic abre la página de descarga. Nunca descarga ni ejecuta updates sola.

### Privacidad y modelos

Vexi corre localmente, pero los proveedores configurados reciben los prompts.
No hay telemetría. No subas BDs, logs, `.env`, tokens ni claves. Los plugins de
comunidad ejecutan código con tus permisos: leé `DISCLAIMER_PLUGINS.md`.
El wakeword `resources\wakewords\hey_vexi.onnx` sí se incluye (openWakeWord,
Apache-2.0); la voz Piper no. Ver `THIRD_PARTY_NOTICES.md`.

---

## License & legal

- Source code: [MIT License](./LICENSE), copyright 2026 Juan Esteban Andrade
  Bernal, unless a file says otherwise.
- Third-party libraries, trademarks and model terms:
  [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md); full upstream licenses in
  [THIRD_PARTY_LICENSES/](./THIRD_PARTY_LICENSES/).
- Plugin risk terms: [DISCLAIMER_PLUGINS.md](./DISCLAIMER_PLUGINS.md) (Spanish;
  English summary in the sections above).
- Vexi/Wexite and the names of third-party services are trademarks of their
  owners. Vexi is not affiliated with or endorsed by them.
- Provided "as is", without warranty. You are responsible for reviewing
  configuration, plugins and automations before running them.

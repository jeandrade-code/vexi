# Vexi

Asistente de voz local para Windows, construido con Node.js, Python, Ollama y
un panel de administración propio. Permite configurar proveedores de IA,
acciones, rutinas, recordatorios, plugins y actualizaciones desde la interfaz.

> Estado: desarrollo activo. El código fuente es público; los modelos de voz no
> se versionan y el instalador los descarga (ver licencias más abajo). El flujo
> de uso es **carpeta portable + doble clic en `Vexi.exe`**, no un exe único.
>
> Versión de producto: **1.0.4** (15/12/2026).
> Suite: **813 pruebas** (810 pass, 0 fail, 3 skipped).

---

## Contents / Contenido

- [English](#english)
- [Español](#español)
- [License & legal](#license--legal)

---

## English

### What is included

Current product version: **1.0.4** (2026-12-15).
Test suite: **813 tests** (810 pass, 0 fail, 3 skipped).

- `installer/` — graphical installer (`install.bat` → `install.ps1`, WPF) that
  installs Node.js 24.10.0, Python 3.13.15, Ollama, WebView2 Runtime, npm/pip
  dependencies, the Piper voice and the `qwen2.5:0.5b-instruct` model.
- `private/admin/` — local admin panel: configuration, agents, providers,
  prompts, actions, plugins, routines, organization, notifications, updates
  and Mis Finanzas.
- `apps/` — voice, wake word, chat and engine sources. The Tauri launcher
  (`apps/desktop/`) and `Vexi.exe` are local build artifacts ignored by Git,
  not published as source; the launcher finds the portable root by looking for
  `rutas.js` next to the executable.
- `database/` — schema, seed, migrations and i18n.
- `plugins/` — optional integrations (the unfinished `control-pc` plugin and
  the `test/`, `documentation/` and `apps/desktop/` folders are not published).
- `resources/wakewords/hey_vexi.onnx` — ready-to-use wake-word model.

### Requirements

- Windows 10 v2004+ or Windows 11, with WebView2 Runtime (installed by the
  installer if missing).
- PowerShell 5.1+ and .NET Framework 4.5+ (both preinstalled).
- Internet access once during installation: Node.js 24.10.0, Python 3.13.15,
  Ollama, WebView2, npm/pip packages and models.
- Ollama and a chat model are required by `Vexi.exe`; the launcher starts the
  installer when either is missing. The bootstrap default is
  `qwen2.5:0.5b-instruct`; after setup the model comes from `OLLAMA_MODELO` in
  Configuración (the installer accepts `VEXI_OLLAMA_MODELO`). The panel can be
  started by hand with `npm start` without Ollama.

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
`VEXI_HOME` and `OLLAMA_MODELS`, and opens `Vexi.exe` when it finishes. Only
`VEXI_HOME` and `OLLAMA_MODELS` are persisted; `VEXI_*_PATH` values are set for
that session only so moving the folder never points to binaries from another
machine. **The executable is not versioned in this repository**: download
`Vexi.exe` from GitHub Releases or keep the local ignored artifact.

### Portable use: folder + double-click (standalone exe self-installs)

Copy the whole folder and double-click `Vexi.exe` in the project root (next to
`rutas.js`). The launcher checks Node, Python, npm modules, Ollama and its
model; if anything is missing it runs `installer\install.bat -Auto`, installs
what is missing and reopens Vexi on its own. Automatic attempts are limited to
one every 30 minutes via `data\.auto-install-attempt`. If Node is older than 24
or WebView2 is missing, `private/admin/server.js` also requests the installer
before loading the database. `database/init.js` and `database/seed.js` create
and seed `data/vexi.db` on first run without the setup wizard. A `VEXI_HOME`
inherited from another folder is ignored unless it contains `rutas.js`.
The panel host is `VEXI_ADMIN_HOST` (loopback only, default
`127.0.0.1`); ports and the remaining URLs come from `config-defaults.js`
(`ADMIN_PORT` default `4002`, `CHAT_PORT`, `VOZ_PORT`, `HELPER_PORT` and the
`VEXI_*_URL` variables). `VEXI_HOST` is reserved for the engine. All user
data stays in `data/`. From **Settings →
Preferences → Windows startup** the user can pick `no`, `panel` or `fondo`
(background, no window); Vexi writes only `HKCU\...\Run\Vexi` pointing at the
executable in the portable root, with `--background` for background mode.

The executable is meant to run from the portable folder, next to `rutas.js`;
a standalone exe is not supported.

For a development-only start, after installing dependencies:

```powershell
cd private\admin
npm start
```

With `Vexi.exe` the database is created and seeded under `data/` by
`database/init.js` and `database/seed.js`, without the wizard. The five-step
setup wizard only appears when `private/admin/server.js` is started directly
with no database. `data/` is ignored by Git and belongs to the user. API keys
are entered in **Settings → Providers** and stored locally — never in the
repository.

### Updates

The update button at the bottom-left of the sidebar checks GitHub Releases:

- the official repository `jeandrade-code/vexi` is preloaded; change
  **Settings → Advanced → VEXI_UPDATES_REPOSITORY** (or the environment
  variable before starting the panel) only to point at another fork;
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

- The admin panel binds only to loopback (`127.0.0.1`); a non-loopback
  `VEXI_ADMIN_HOST` is ignored. Remote access requires an authenticated
  reverse proxy.
- Browser mutations to `/api` require the double-submit CSRF token issued by
  `GET /api/csrf`; the panel requests it automatically.
- The installer verifies Authenticode signatures for Node, Python, Ollama and
  WebView2, and remote hashes for the Piper voice.
- Plugin ZIPs are extracted in staging with path, symlink and size checks,
  then dependency-audited before replacing the installed plugin.

### Models

The wake-word model `resources/wakewords/hey_vexi.onnx` **is versioned** and
works out of the box (Apache-2.0 openWakeWord; license copy in
`THIRD_PARTY_LICENSES/`). The Piper voice `es_MX-claude-high.onnx` is **not
versioned** (license and ~63 MB size); the installer downloads it from the
official Piper voices repository into `resources/voice/`, and you may replace
it with your own. Panel, chat, routines and text answers work without a voice
model. See `THIRD_PARTY_NOTICES.md` for sources and terms.

### Mis Finanzas

A built-in finance section under Productividad: eight tabs (summary,
transactions, fixed entries, budgets, goals, simulator, reports and settings),
a three-step wizard, a 50/30/20 rule editor, own SVG charts, categories filtered
by entry type, real notifications and exchange rates from live APIs with a
local fallback. Everything is bilingual (es/en) and stored in 14 `fin_*` tables;
eight `fin_*` voice actions are available. See `private/finanzas/INFORME.md`
(internal) for the verification record.

---

## Español

### Qué incluye

- `installer/` — instalador gráfico (`install.bat` → `install.ps1`, WPF) que
  instala Node.js 24.10.0, Python 3.13.15, Ollama, WebView2 Runtime,
  dependencias npm/pip, la voz Piper y el modelo `qwen2.5:0.5b-instruct`.
- `private/admin/` — panel local: configuración, agentes, proveedores, prompts,
  acciones, plugins, rutinas, organización, notificaciones, actualizaciones y
  Mis Finanzas.
- `apps/` — fuente de voz, wakeword, chat y motor. El launcher Tauri
  (`apps/desktop/`) y `Vexi.exe` son artefactos locales ignorados por Git; el
  launcher encuentra la raíz portable buscando `rutas.js` junto al ejecutable.
- `database/` — esquema, seed, migraciones e i18n (es/en).
- `plugins/` — integraciones opcionales; `control-pc` no se sube todavía.
- `resources/wakewords/hey_vexi.onnx` — modelo de wakeword listo para usar.
- No se publican `apps/desktop/`, `documentation/` ni `test/`.

### Requisitos

- Windows 10 v2004+ o Windows 11 con WebView2 Runtime (el instalador lo pone
  si falta), PowerShell 5.1+ y .NET Framework 4.5+.
- Internet una vez durante la instalación: Node.js 24.10.0, Python 3.13.15,
  Ollama, WebView2, paquetes npm/pip y modelos.
- Ollama y un modelo de chat son obligatorios para `Vexi.exe`: el launcher
  lanza el instalador si falta cualquiera. El bootstrap usa
  `qwen2.5:0.5b-instruct`; después de la instalación manda `OLLAMA_MODELO` de
  Configuración (el instalador acepta `VEXI_OLLAMA_MODELO`). El panel puede
  iniciarse a mano con `npm start` sin Ollama.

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

El instalador deja el log en `installer\logs\installer.log`, fija `VEXI_HOME` y
`OLLAMA_MODELS` y abre `Vexi.exe`. Sólo esas dos variables se persisten: las
rutas `VEXI_*_PATH` se fijan únicamente en la sesión para que mover la carpeta
no apunte a binarios de otra máquina. **El ejecutable no se versiona en el
repo**: descargá `Vexi.exe` de GitHub Releases o conservá el artefacto local
ignorado. Para desarrollo: `cd private\admin; npm start`.

### Uso portable: carpeta + doble clic (sin exe único)

Copiá toda la carpeta y hacé doble clic en `Vexi.exe` en la raíz (junto a
`rutas.js`). El launcher verifica Node, Python, módulos npm, Ollama y su modelo;
si falta algo ejecuta `installer\install.bat -Auto`, instala lo necesario y
vuelve a abrir Vexi solo. Los intentos automáticos se limitan a uno cada
30 minutos mediante `data\.auto-install-attempt`. Si Node es anterior a 24 o
falta WebView2, `private/admin/server.js` también pide el instalador antes de
cargar la BD. `database/init.js` y `database/seed.js` crean y siembran
`data/vexi.db` en el primer arranque sin wizard. Un `VEXI_HOME` heredado de otra
carpeta se ignora si no contiene `rutas.js`. El host del panel es
`VEXI_ADMIN_HOST` (sólo loopback; default `127.0.0.1`); los puertos y demás
URLs salen de `config-defaults.js` (`ADMIN_PORT` default `4002`, `CHAT_PORT`,
`VOZ_PORT`, `HELPER_PORT` y las variables `VEXI_*_URL`). `VEXI_HOST` se
reserva para el motor. Los datos quedan en `data/`. En **Configuración → Preferencias → Inicio automático de Windows** se
elige `no`, `panel` o `fondo` (segundo plano sin ventana): Vexi escribe sólo
`HKCU\...\Run\Vexi` apuntando al ejecutable de la raíz portable, con
`--background` en el modo fondo.

El ejecutable está pensado para usarse desde la carpeta portable, junto a
`rutas.js`; no se soporta un exe suelto.

La BD se crea y siembra con `Vexi.exe` (sin wizard); el wizard de 5 pasos sólo
aparece si se inicia `private/admin/server.js` directamente sin BD. Las claves
se cargan en **Configuración → Proveedores** y se guardan localmente.

### Actualizaciones

El botón del pie del menú lateral consulta GitHub Releases:

- el repositorio oficial `jeandrade-code/vexi` viene precargado; cambiá
  **Configuración → Avanzado → VEXI_UPDATES_REPOSITORY** (o la variable de
  entorno antes de arrancar el panel) sólo para apuntar a otro fork;
- el resultado se cachea 15 min para no golpear el límite de la API;
- **al pasar el mouse o enfocar el botón se fuerza una consulta nueva**
  (enfriamiento de 60 s por pestaña) y el tooltip indica «buscando», «al día»,
  «nueva versión», «sin releases», «sin configurar» o «error»;
- aparece un puntito amarillo si hay versión nueva;
- el clic abre la página de descarga. Nunca descarga ni ejecuta updates sola.

### Seguridad

- El panel queda en loopback (`127.0.0.1`); un `VEXI_ADMIN_HOST` externo se
  ignora. Para acceso remoto hace falta un proxy inverso con autenticación.
- Las mutaciones de `/api` desde el navegador exigen el token CSRF de doble
  envío que emite `GET /api/csrf`; el panel lo pide solo.
- El instalador verifica la firma Authenticode de Node, Python, Ollama y
  WebView2, y hashes remotos de la voz Piper.
- Los ZIP de plugins se extraen en staging con validación de rutas, symlinks y
  tamaños, y se auditan antes de reemplazar el plugin instalado.

### Privacidad y modelos

Vexi corre localmente, pero los proveedores configurados reciben los prompts.
No hay telemetría. No subas BDs, logs, `.env`, tokens ni claves. Los plugins de
comunidad ejecutan código con tus permisos: leé `DISCLAIMER_PLUGINS.md`.
El wakeword `resources\wakewords\hey_vexi.onnx` sí se versiona (openWakeWord,
Apache-2.0). La voz Piper `es_MX-claude-high.onnx` no se versiona por licencia
y tamaño (~63 MB): el instalador la descarga del repositorio oficial de Piper
en `resources\voice\`. Podés reemplazarla por la tuya. Ver
`THIRD_PARTY_NOTICES.md`.

### Mis Finanzas

Sección de finanzas dentro de Productividad: ocho pestañas (resumen,
movimientos, fijos, presupuestos, metas, simulador, informes y ajustes), wizard
de 3 pasos, editor de regla 50/30/20, gráficas SVG propias, categorías según el
tipo de movimiento, avisos reales en notificaciones y conversión con APIs
reales con respaldo local. Todo bilingüe es/en y guardado en 14 tablas `fin_*`,
con 8 acciones de voz `fin_*`. El registro de verificación está en
`private/finanzas/INFORME.md` (documentación interna).

---

## License & legal

- Source code: [MIT License](./LICENSE), copyright 2026 Juan Esteban Andrade
  Bernal, unless a file says otherwise.
- Third-party libraries, trademarks and model terms:
  [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md); full upstream licenses in
  [THIRD_PARTY_LICENSES/](./THIRD_PARTY_LICENSES/).
- Plugin risk terms: [DISCLAIMER_PLUGINS.md](./DISCLAIMER_PLUGINS.md) (Spanish;
  full English translation in [DISCLAIMER_PLUGINS.en.md](./DISCLAIMER_PLUGINS.en.md)).
- Vexi/Wexite and the names of third-party services are trademarks of their
  owners. Vexi is not affiliated with or endorsed by them.
- Provided "as is", without warranty. You are responsible for reviewing
  configuration, plugins and automations before running them.

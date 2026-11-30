# Third-party notices / Avisos de terceros

Vexi is licensed under the [MIT License](./LICENSE). The components below are
not Vexi original work and keep their own licenses. This notice covers the
source tree; installed dependencies under `node_modules/`, `venv/` or
`apps/desktop/src-tauri/target/` are fetched at install time and are governed
by their own license files.

## 1. Bundled JavaScript libraries (vendored, shipped in the repo)

| Library | Version | License | Files in this repo | Upstream |
| --- | --- | --- | --- | --- |
| marked | 12.0.2 | MIT | `apps/windows-chat/js/marked.min.js` | https://github.com/markedjs/marked |
| marked | 12.0.0 | MIT | `private/admin/public/lib/marked.min.js` | https://github.com/markedjs/marked |
| DOMPurify | 3.4.16 | Apache-2.0 OR MPL-2.0 | `apps/windows-chat/js/purify.min.js` | https://github.com/cure53/DOMPurify |
| DOMPurify | 3.1.0 | Apache-2.0 OR MPL-2.0 | `private/admin/public/lib/purify.min.js` | https://github.com/cure53/DOMPurify |

Their copyright notices and licenses are available in the upstream projects.
They are used only to render Markdown safely inside the local panel/chat.

## 2. Dependencies installed by the installer

- Node packages are declared in the `package.json` / `package-lock.json` files of
  `private/admin`, `private/brain`, `apps/engine`, `apps/chat` and each plugin.
  The local launcher source under `apps/desktop/` is gitignored and is shipped
  only as a compiled executable via GitHub Releases; its Node declarations are
  not part of this source tree. Each package keeps its own license
  (MIT, ISC, Apache-2.0, etc.).
- Python packages are listed in `installer/install.ps1` and in the on-demand
  trainer flow at `private/admin/routes/wakewords.js` (`requirements.txt` is
  generated locally and ignored by Git). Notable ones: sounddevice, requests,
  openwakeword, silero-vad, faster-whisper, piper-tts, pywebview, Pillow, torch.
- Rust/Tauri dependencies are declared in the gitignored launcher source at
  `apps/desktop/src-tauri/Cargo.toml` and `Cargo.lock`, which are **not**
  published here; only the compiled launcher from GitHub Releases is delivered
  (Tauri is Apache-2.0/MIT).
- The legacy catalog `plugins/package.json` references `jarvis-test-plugin`
  (ISC) and `jarvis-weather` (ISC) from npm; it is not required by Vexi at runtime.

### Runtime and models downloaded by the installer

The installer (`installer/install.ps1`) fetches these components on first
install; they are **not** redistributed in the repository and keep their own
terms:

| Component | Source | Terms |
| --- | --- | --- |
| Node.js 24.10.0 MSI | https://nodejs.org/dist/v24.10.0/ (SHA-256 verified against `SHASUMS256.txt`) | MIT |
| Python 3.13.15 | https://www.python.org/ftp/python/3.13.15/ | PSF License |
| Ollama | https://ollama.com/download | MIT (engine); model terms apply separately |
| WebView2 Runtime | https://go.microsoft.com/fwlink/p/?LinkId=2124703 | Microsoft WebView2 Runtime terms |
| Piper voice `es_MX-claude-high` | https://huggingface.co/rhasspy/piper-voices | Piper engine MIT; check the voice dataset license |
| openWakeWord models | `openwakeword.utils.download_models()` | Apache-2.0 |
| `qwen2.5:0.5b-instruct` | `ollama pull` | Terms published by the model author on Ollama |

PyTorch is only installed on demand from the Wakewords tab in the panel.

No `node_modules/`, virtualenv, wheel, MSI or compiled binary is redistributed
in this repository.

## 3. Models and voice assets

### Included: `hey_vexi` wake-word model

`resources/wakewords/hey_vexi.onnx` (≈304 KB) **is included** in this repository.
It is a wake-word model trained with the openWakeWord workflow and exported by
Vexi's trainer (`apps/wakeword-trainer/train.py`).

- openWakeWord is **Apache-2.0**: https://github.com/dscripka/openWakeWord
- A copy of the Apache-2.0 license is included at
  [`THIRD_PARTY_LICENSES/Apache-2.0.txt`](./THIRD_PARTY_LICENSES/Apache-2.0.txt).
- openWakeWord has no `NOTICE` file at the version used, so there are no
  additional attribution notices to reproduce.
- If the training audio came from a third-party dataset, check that dataset's
  terms before redistributing or commercialising derived weights. Vexi does not
  grant rights over third-party training data.

### Not versioned: Piper voice model (downloaded by the installer)

`resources/voice/es_MX-claude-high.onnx` and other `.onnx` voices are **not
versioned in Git**: their license depends on the original dataset and this one
is ~63 MB. The installer downloads it from the official Piper voices repository
into `resources/voice/`; only the text configuration
(`resources/voice/*.onnx.json`) is versioned.

- Piper is MIT-licensed: https://github.com/rhasspy/piper
- Piper voices are distributed separately from the engine; check the license of
  the specific voice/dataset at its source before redistributing it.
- A Piper voice model trained on a third-party dataset may carry additional
  attribution or non-commercial terms. **Vexi does not grant rights over those
  weights.** If you publish a binary release that bundles one, verify the
  upstream license and add the exact attribution to your release notes.

The installer already places `es_MX-claude-high.onnx` in `resources/voice/`.
You may replace it with your own voice or choose a user-provided replacement in
**Settings → Voices**. Wake-word detection works out of the box with the
versioned model. Panel, chat, routines and text answers do not need either
binary.

## 4. External services

Vexi can connect to services configured by the user: AI providers (Ollama,
OpenAI-compatible, Gemini, Groq, OpenRouter, custom endpoints), GitHub Releases
for the update check, and optional plugins for Home Assistant, Node-RED, n8n,
media players, etc. Those services are governed by their own terms and privacy
policies. Vexi does not claim rights over them and ships no credentials.

## 5. Trademarks

Vexi, Wexite and the Vexi/Wexite marks belong to their respective owner and are
not licensed for reuse by this MIT license. Windows, Microsoft, GitHub, Google,
OpenAI, Groq, OpenRouter, Ollama, n8n, Home Assistant, Node-RED, Spotify,
YouTube, Netflix, Steam, Epic and Riot are trademarks of their respective
owners. Vexi is not affiliated with, endorsed by or sponsored by any of them.
Names are used only to describe optional integrations.

## 6. Plugins

Plugins are optional third-party code and may have their own licenses. Read
[DISCLAIMER_PLUGINS.md](./DISCLAIMER_PLUGINS.md) (full English translation in
[DISCLAIMER_PLUGINS.en.md](./DISCLAIMER_PLUGINS.en.md)) before enabling community
plugins. The unfinished
`plugins/control-pc` directory and its ZIP are excluded from this repository.

---

If you find a missing attribution, open an issue with the upstream source and
license text so it can be added here.

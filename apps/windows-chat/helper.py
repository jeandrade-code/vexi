"""
Helper de control-pc. Corre como proceso aparte en el HELPER_PORT configurado.
Captura la pantalla, la manda al proveedor de visión configurado
(Ollama local / Gemini / OpenAI-compatible), devuelve el texto, y
opcionalmente abre el overlay.

WARMUP: cuando el plugin manda POST /config, el helper precalienta el
modelo de visión en background (imagen 1x1 dummy). El endpoint /health
devuelve {ok: false, warming: true} hasta que termina. El plugin debe
esperar a /health={ok: true} antes de mandar /analizar.

STREAMING: /analizar/stream emite SSE con eventos:
    {"type": "label", ...}
    {"type": "chunk", "text": "..."}
    {"type": "fin",   "uso": {...}, ...}
    {"type": "error", "error": "..."}

MONITORES: /monitores devuelve la lista de monitores detectados.
capturar_pantalla_b64 acepta:
    "principal"  -> monitor primario
    "activa"     -> monitor donde está el cursor
    "monitor:N"  -> monitor N (0-indexed)
    "todas"      -> todos los monitores juntos

OVERLAY (30/09/2026): el helper ya no renderiza el markdown en Python.
El overlay recibe el markdown crudo y lo renderiza con marked + DOMPurify
en su propio HTML.
"""

import base64
import ctypes
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
from ctypes import wintypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# Defaults centralizados (B5): espejo de config-defaults.js.
_RAIZ_VEXI = Path(__file__).resolve().parents[2]
if str(_RAIZ_VEXI) not in sys.path:
    sys.path.insert(0, str(_RAIZ_VEXI))
import rutas as _rutas

# DPI awareness per-monitor: sin esto Windows devuelve coordenadas escaladas
# (p.ej. 864x1536 en vez de 1080x1920 al 125 %) y la captura sale negra o
# recortada en monitores secundarios. Debe ejecutarse antes de cualquier captura.
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

# ------------------------------------------------------------------
# i18n de logs: el idioma viene de VEXI_IDIOMA (lo pasa window.py,
# que lo leyó de la configuración de Vexi). Ningún mensaje queda
# quemado en un solo idioma.
# ------------------------------------------------------------------
IDIOMA = os.environ.get("VEXI_IDIOMA", "es")

_LOG_TEXTOS = {
    "es": {
        "falta_dep": "Falta dependencia: {err}. Instalá con: pip install pillow requests pywebview",
        "enum_monitores": "EnumDisplayMonitors falló: {err}",
        "identificar_uno": "Identificar monitores: solo hay 1 monitor, no se hace nada.",
        "script_no_encontrado": "no encontré {ruta}",
        "script_error": "Error en numerous_monitors.py: {err}",
        "script_comunicacion": "Falló al comunicar con el script de monitores: {err}",
        "mostrar_numeros": "mostrar_numeros_monitores falló: {err}",
        "label_respuesta": "{label} falló, respondió {resp}",
        "label_error": "{label} falló: {err}",
        "stream_cortado": "stream {label} se cortó a mitad: {err}",
        "stream_fallo": "stream {label} falló: {err}",
        "warmup_no_aplica": "warmup: no aplica para '{tipo}'",
        "warmup_precargando": "warmup: precargando {modelo} en Ollama...",
        "warmup_completado": "warmup completado en {seg}s",
        "warmup_fallo": "warmup falló tras {seg}s: {err} — se reintentará",
        "overlay_no": "abrir_overlay: no hay overlay.py en esta copia, se ignora",
        "overlay_no_paso": "No se pudo pasar contenido al overlay: {err}",
        "clasificar_fallo": "clasificar-intencion IA falló: {err}",
        "stream_overlay_corte": "stream: el overlay cortó la conexión (tras {n} eventos); se aborta",
        "stream_terminado": "stream terminado: {n} eventos en {seg}s",
        "stream_error": "stream con error: {err}",
        "control_pc": "control-pc en http://{host}:{puerto} (modelo={modelo}, proveedor={proveedor})",
        "monitores": "monitores detectados: {lista}",
        "sin_proveedor_vision": "Ningún proveedor de visión respondió:",
        "proveedor_label": "proveedor: {nombre}",
        "error_proveedor": "error del proveedor: {err}",
        "sin_proveedor_intencion": "sin proveedor de intención configurado",
    },
    "en": {
        "falta_dep": "Missing dependency: {err}. Install with: pip install pillow requests pywebview",
        "enum_monitores": "EnumDisplayMonitors failed: {err}",
        "identificar_uno": "Identify monitors: there is only 1 monitor, nothing to do.",
        "script_no_encontrado": "could not find {ruta}",
        "script_error": "Error in numerous_monitors.py: {err}",
        "script_comunicacion": "Could not communicate with the monitor script: {err}",
        "mostrar_numeros": "show_monitor_numbers failed: {err}",
        "label_respuesta": "{label} failed, replied {resp}",
        "label_error": "{label} failed: {err}",
        "stream_cortado": "stream {label} was cut short: {err}",
        "stream_fallo": "stream {label} failed: {err}",
        "warmup_no_aplica": "warmup: not applicable for '{tipo}'",
        "warmup_precargando": "warmup: preloading {modelo} in Ollama...",
        "warmup_completado": "warmup completed in {seg}s",
        "warmup_fallo": "warmup failed after {seg}s: {err} — will retry",
        "overlay_no": "open_overlay: no overlay.py in this copy, ignoring",
        "overlay_no_paso": "Could not pass content to the overlay: {err}",
        "clasificar_fallo": "AI intent classification failed: {err}",
        "stream_overlay_corte": "stream: the overlay closed the connection (after {n} events); aborting",
        "stream_terminado": "stream finished: {n} events in {seg}s",
        "stream_error": "stream error: {err}",
        "control_pc": "control-pc at http://{host}:{puerto} (model={modelo}, provider={proveedor})",
        "monitores": "detected monitors: {lista}",
        "sin_proveedor_vision": "No vision provider responded:",
        "proveedor_label": "provider: {nombre}",
        "error_proveedor": "provider error: {err}",
        "sin_proveedor_intencion": "no intent provider configured",
    },
}


def _tlog(clave, **params):
    texto = _LOG_TEXTOS.get(IDIOMA, _LOG_TEXTOS["es"]).get(clave, clave)
    try:
        return texto.format(**params)
    except Exception:
        return texto


try:
    import requests
    from PIL import Image, ImageGrab
except ImportError as e:
    print(f"[helper] {_tlog('falta_dep', err=e)}", file=sys.stderr)
    sys.exit(1)

HOST = os.environ.get("VEXI_HOST") or "127.0.0.1"
PORT = int(os.environ.get("CONTROL_PC_PORT") or _rutas.PUERTOS["HELPER_PORT"])

HELPER_DIR = Path(__file__).parent
OVERLAY_SCRIPT = HELPER_DIR / "overlay.py"
# (la ventana flotante no usa el overlay; usa los endpoints de captura e intención)
# OVERLAY_SCRIPT = None

CONFIG = {
    "modelo": "qwen2.5vl:3b",
    "proveedor_tipo": "ollama",
    "proveedor_url": _rutas.URLS["OLLAMA_CHAT_URL"],
    "proveedor_api_key": None,
    "proveedor_actual_id": "local",
    "proveedores_disponibles": [],
    "overlay_ancho": 900,
    "overlay_alto": 700,
    "prompt_extra": "",
    "pantalla_modo": "principal",
    "max_ancho": 1920,
    "calidad_jpg": 75,
    "keep_alive": "30m",
    "max_tokens": 0,
    "proveedor_intencion": None,
    "intencion_palabras_nueva":  "",
    "intencion_palabras_ultima": "",
    "intencion_palabras_no":     "",
}

# ============================================================
# MEMORIA DE CORTO PLAZO POR SESIÓN
# ============================================================
_MAX_TURNOS = 10
_historiales = {}
_historial_lock = threading.Lock()


def _historial_obtener(sesion_id):
    if not sesion_id:
        return []
    with _historial_lock:
        return list(_historiales.get(sesion_id, []))


def _historial_agregar(sesion_id, rol, texto):
    if not sesion_id or not texto:
        return
    with _historial_lock:
        if sesion_id not in _historiales:
            _historiales[sesion_id] = []
        lista = _historiales[sesion_id]
        lista.append({"rol": rol, "texto": str(texto).strip()})
        max_mensajes = _MAX_TURNOS * 2
        if len(lista) > max_mensajes:
            _historiales[sesion_id] = lista[-max_mensajes:]


def _historial_como_contexto(sesion_id):
    historial = _historial_obtener(sesion_id)
    if not historial:
        return ""
    lineas = []
    for m in historial:
        prefijo = "Usuario" if m["rol"] == "user" else "Asistente"
        lineas.append(f"{prefijo}: {m['texto']}")
    return "\n".join(lineas)

_overlay_proc = None
_overlay_lock = threading.Lock()

_warmup_event = threading.Event()
_warmup_started = False
_warmup_lock = threading.Lock()


# ============================================================
# Monitores
# ============================================================
def listar_monitores():
    monitores = []

    try:
        MonitorEnumProc = ctypes.WINFUNCTYPE(
            ctypes.c_bool,
            wintypes.HMONITOR,
            wintypes.HDC,
            ctypes.POINTER(wintypes.RECT),
            wintypes.LPARAM,
        )

        def _cb(hMonitor, hdcMonitor, lprcMonitor, dwData):
            r = lprcMonitor.contents
            idx = len(monitores)
            ancho = int(r.right - r.left)
            alto = int(r.bottom - r.top)
            monitores.append({
                "id": idx,
                "nombre": f"Monitor {idx + 1} ({ancho}×{alto})",
                "x": int(r.left),
                "y": int(r.top),
                "ancho": ancho,
                "alto": alto,
            })
            return True

        ctypes.windll.user32.EnumDisplayMonitors(
            None, None, MonitorEnumProc(_cb), 0
        )
    except Exception as e:
        print(f"[helper] {_tlog('enum_monitores', err=e)}", file=sys.stderr, flush=True)

    if not monitores:
        try:
            user32 = ctypes.windll.user32
            ancho = user32.GetSystemMetrics(0)
            alto = user32.GetSystemMetrics(1)
            monitores.append({
                "id": 0,
                "nombre": f"Principal ({ancho}×{alto})",
                "x": 0, "y": 0,
                "ancho": ancho, "alto": alto,
            })
        except Exception:
            monitores.append({
                "id": 0, "nombre": "Principal",
                "x": 0, "y": 0, "ancho": 1920, "alto": 1080,
            })

    return monitores


# ============================================================
# Identificar monitores
# ============================================================
_numeros_lock = threading.Lock()
_numeros_activo = False


def _mostrar_numeros_monitores_worker(duracion_ms):
    global _numeros_activo
    with _numeros_lock:
        if _numeros_activo:
            return
        _numeros_activo = True
    try:
        monitores = listar_monitores()
        if len(monitores) < 2:
            print(f"[helper] {_tlog('identificar_uno')}", flush=True)
            return

        script = HELPER_DIR / "numerous_monitors.py"
        if not script.exists():
            print(f"[helper] {_tlog('script_no_encontrado', ruta=script)}", file=sys.stderr, flush=True)
            return

        payload = json.dumps({
            "monitores": monitores,
            "duracion_ms": duracion_ms,
        }).encode("utf-8")

        proc = subprocess.Popen(
            [sys.executable, str(script)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        try:
            stdout, stderr = proc.communicate(input=payload, timeout=5)
            if stderr:
                print(f"[helper] {_tlog('script_error', err=stderr.decode())}", flush=True)
        except Exception as e:
            print(f"[helper] {_tlog('script_comunicacion', err=e)}", flush=True)
    except Exception as e:
        print(f"[helper] {_tlog('mostrar_numeros', err=e)}", file=sys.stderr, flush=True)
    finally:
        with _numeros_lock:
            _numeros_activo = False


def _bbox_para_modo(modo):
    modo = (modo or "principal").strip().lower()

    if modo == "todas":
        try:
            mons = listar_monitores()
            if not mons:
                return None
            left   = min(m["x"] for m in mons)
            top    = min(m["y"] for m in mons)
            right  = max(m["x"] + m["ancho"] for m in mons)
            bottom = max(m["y"] + m["alto"] for m in mons)
            return (left, top, right, bottom)
        except Exception:
            return None

    if modo.startswith("monitor:"):
        try:
            idx = int(modo.split(":", 1)[1])
            mons = listar_monitores()
            if 0 <= idx < len(mons):
                m = mons[idx]
                return (m["x"], m["y"], m["x"] + m["ancho"], m["y"] + m["alto"])
        except Exception:
            pass
        return None

    if modo == "activa":
        try:
            class POINT(ctypes.Structure):
                _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]
            pt = POINT()
            ctypes.windll.user32.GetCursorPos(ctypes.byref(pt))
            hmon = ctypes.windll.user32.MonitorFromPoint(pt, 2)
            class RECT(ctypes.Structure):
                _fields_ = [
                    ("left", ctypes.c_long), ("top", ctypes.c_long),
                    ("right", ctypes.c_long), ("bottom", ctypes.c_long),
                ]
            r = RECT()
            ctypes.windll.user32.GetMonitorInfoW(hmon, ctypes.byref(r))
            return (r.left, r.top, r.right, r.bottom)
        except Exception:
            return None

    try:
        user32 = ctypes.windll.user32
        ancho = user32.GetSystemMetrics(0)
        alto  = user32.GetSystemMetrics(1)
        return (0, 0, ancho, alto)
    except Exception:
        return None


# ============================================================
# Captura de pantalla
# ============================================================
def _max_tokens(url=""):
    if "groq.com" in (url or "").lower():
        return None
    try:
        n = int(CONFIG.get("max_tokens") or 0)
    except Exception:
        n = 0
    return n if n > 0 else None


def capturar_pantalla_b64(modo="principal"):
    bbox = _bbox_para_modo(modo)
    try:
        if bbox:
            img = ImageGrab.grab(bbox=bbox, all_screens=True)
        else:
            img = ImageGrab.grab(all_screens=True)
    except Exception:
        img = ImageGrab.grab(all_screens=True)

    max_ancho = int(CONFIG.get("max_ancho", 1920))
    if img.width > max_ancho:
        ratio = max_ancho / img.width
        img = img.resize((max_ancho, int(img.height * ratio)), Image.LANCZOS)

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=int(CONFIG.get("calidad_jpg", 75)), optimize=True)
    datos = buf.getvalue()
    try:
        (HELPER_DIR / "ultima_captura.jpg").write_bytes(datos)
    except Exception:
        pass
    return base64.b64encode(datos).decode("ascii"), img.size


# ============================================================
# Análisis NO-streaming
# ============================================================
def _analizar_ollama(pregunta, imagen_b64, system_prompt):
    payload = {
        "model": CONFIG["modelo"],
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user",   "content": pregunta, "images": [imagen_b64]},
        ],
        "stream": False,
        "keep_alive": CONFIG.get("keep_alive", "30m"),
        **({"options": {"num_predict": _max_tokens()}} if _max_tokens() else {}),
    }
    r = requests.post(CONFIG["proveedor_url"], json=payload, timeout=180)
    r.raise_for_status()
    data = r.json()
    texto = (data.get("message", {}).get("content") or "").strip()

    uso = None
    if data.get("prompt_eval_count") is not None or data.get("eval_count") is not None:
        p = data.get("prompt_eval_count") or 0
        c = data.get("eval_count") or 0
        uso = {"prompt_tokens": p, "completion_tokens": c,
               "total_tokens": p + c, "modelo": CONFIG["modelo"]}
    return texto, uso


def _analizar_openai(pregunta, imagen_b64, system_prompt):
    headers = {"Content-Type": "application/json"}
    if CONFIG.get("proveedor_api_key"):
        headers["Authorization"] = f"Bearer {CONFIG['proveedor_api_key']}"

    payload = {
        "model": CONFIG["modelo"],
        "messages": [
            {"role": "system", "content": system_prompt},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": pregunta},
                    {"type": "image_url",
                     "image_url": {"url": f"data:image/jpeg;base64,{imagen_b64}"}},
                ],
            },
        ],
        "stream": False,
        **({"max_tokens": _max_tokens(CONFIG.get("proveedor_url"))}
           if _max_tokens(CONFIG.get("proveedor_url")) else {}),
    }
    r = requests.post(CONFIG["proveedor_url"], json=payload, headers=headers, timeout=90)
    r.raise_for_status()
    data = r.json()
    texto = (data.get("choices", [{}])[0].get("message", {}).get("content") or "").strip()

    uso = None
    u = data.get("usage")
    if u:
        uso = {"prompt_tokens": u.get("prompt_tokens"),
               "completion_tokens": u.get("completion_tokens"),
               "total_tokens": u.get("total_tokens"),
               "modelo": CONFIG["modelo"]}
    return texto, uso


def _analizar_gemini(pregunta, imagen_b64, system_prompt):
    sep = "&" if "?" in CONFIG["proveedor_url"] else "?"
    url = f"{CONFIG['proveedor_url']}{sep}key={CONFIG['proveedor_api_key']}"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        **({"generationConfig": {"maxOutputTokens": _max_tokens()}} if _max_tokens() else {}),
        "contents": [{
            "role": "user",
            "parts": [
                {"text": pregunta},
                {"inline_data": {"mime_type": "image/jpeg", "data": imagen_b64}},
            ],
        }],
    }
    r = requests.post(url, json=payload, timeout=90)
    r.raise_for_status()
    data = r.json()
    try:
        texto = data["candidates"][0]["content"]["parts"][0]["text"].strip()
    except (KeyError, IndexError):
        texto = ""

    uso = None
    meta = data.get("usageMetadata")
    if meta:
        uso = {"prompt_tokens": meta.get("promptTokenCount"),
               "completion_tokens": meta.get("candidatesTokenCount"),
               "total_tokens": meta.get("totalTokenCount"),
               "modelo": CONFIG["modelo"]}
    return texto, uso


def analizar_con_vision(pregunta, imagen_b64, system_prompt=None):
    if not system_prompt:
        system_prompt = ("Sos un asistente que mira la pantalla de un usuario. "
                         "Respondé en español, sé concreto.")
    if CONFIG.get("prompt_extra"):
        system_prompt += "\n\n" + CONFIG["prompt_extra"]

    tipo = CONFIG.get("proveedor_tipo", "ollama")
    if tipo == "ollama":
        return _analizar_ollama(pregunta, imagen_b64, system_prompt)
    if tipo == "openai":
        return _analizar_openai(pregunta, imagen_b64, system_prompt)
    if tipo == "gemini":
        return _analizar_gemini(pregunta, imagen_b64, system_prompt)
    raise ValueError(f"Proveedor de visión desconocido: {tipo}")


_BLOQUEOS = {}
_FALLOS_PERMANENTES = ("HTTP 400", "HTTP 401", "HTTP 403", "HTTP 404")
_SEGUNDOS_BLOQUEO = 30 * 60


def _clave_prov(prov):
    return f"{prov.get('id') or prov.get('label') or ''}|{prov.get('modelo')}"


def _registrar_fallo(prov, e):
    if str(e).startswith(_FALLOS_PERMANENTES):
        _BLOQUEOS[_clave_prov(prov)] = time.time() + _SEGUNDOS_BLOQUEO


def _omitir(prov, restantes):
    hasta = _BLOQUEOS.get(_clave_prov(prov), 0)
    return restantes > 0 and time.time() < hasta


def _orden_proveedores(proveedores, actual_id):
    elegido = next((p for p in proveedores if p.get("id") == actual_id), None)
    if elegido is None:
        return list(proveedores), None
    resto = [p for p in proveedores if p is not elegido]
    resto.sort(key=lambda p: p.get("tipo") == "ollama")
    return [elegido] + resto, elegido


def _con_fallback_vision(pregunta, imagen_b64, system_prompt,
                         proveedores, proveedor_actual_id):
    orden, elegido = _orden_proveedores(proveedores, proveedor_actual_id)
    label_elegido = (elegido.get("label") or elegido.get("id")) if elegido else None

    errores = []
    for i, prov in enumerate(orden):
        label = prov.get("label") or prov.get("id") or "?"
        if _omitir(prov, len(orden) - i - 1):
            errores.append(f"{label}: omitido (falló con error de configuración hace poco)")
            continue
        config_prov = {
            "proveedor_tipo": prov.get("tipo"),
            "proveedor_url": prov.get("url"),
            "proveedor_api_key": prov.get("api_key"),
            "modelo": prov.get("modelo"),
        }
        config_previo = {k: CONFIG.get(k) for k in config_prov}
        CONFIG.update(config_prov)
        try:
            texto, uso = analizar_con_vision(pregunta, imagen_b64, system_prompt)
            hubo_fallback = (elegido is not None and i > 0)
            if hubo_fallback:
                print(f"[helper] {_tlog('label_respuesta', label=label_elegido, resp=label)}", flush=True)
            return texto, label, hubo_fallback, errores, uso
        except Exception as e:
            errores.append(f"{label}: {e}")
            _registrar_fallo(prov, e)
            print(f"[helper] {_tlog('label_error', label=label, err=e)}", file=sys.stderr, flush=True)
        finally:
            CONFIG.update(config_previo)

    raise RuntimeError(_tlog("sin_proveedor_vision") + "\n" + "\n".join(errores))


# ============================================================
# STREAMING
# ============================================================
def _lineas_stream(r):
    r.encoding = "utf-8"
    for raw in r.iter_lines():
        if not raw:
            continue
        yield raw.decode("utf-8", errors="replace")


def _raise_con_cuerpo(r):
    if r.status_code >= 400:
        try:
            cuerpo = (r.text or "")[:300].replace("\n", " ")
        except Exception:
            cuerpo = ""
        raise RuntimeError(f"HTTP {r.status_code}: {cuerpo}")


def _stream_ollama(prov, pregunta, system, imagen):
    payload = {
        "model": prov["modelo"],
        "messages": [
            {"role": "system", "content": system},
            {"role": "user",   "content": pregunta, "images": [imagen]},
        ],
        "stream": True,
        "keep_alive": CONFIG.get("keep_alive", "30m"),
        **({"options": {"num_predict": _max_tokens()}} if _max_tokens() else {}),
    }
    uso = None
    with requests.post(prov["url"], json=payload, stream=True, timeout=300) as r:
        _raise_con_cuerpo(r)
        for line in _lineas_stream(r):
            try:
                j = json.loads(line)
            except Exception:
                continue
            msg = j.get("message") or {}
            if msg.get("content"):
                yield msg["content"]
            if j.get("prompt_eval_count") is not None or j.get("eval_count") is not None:
                p = j.get("prompt_eval_count") or 0
                c = j.get("eval_count") or 0
                uso = {"prompt_tokens": p, "completion_tokens": c,
                       "total_tokens": p + c, "modelo": prov["modelo"]}
            if j.get("done"):
                break
    yield ("__USO__", uso)


def _stream_openai(prov, pregunta, system, imagen):
    headers = {"Content-Type": "application/json"}
    if prov.get("api_key"):
        headers["Authorization"] = f"Bearer {prov['api_key']}"
    payload = {
        "model": prov["modelo"],
        "messages": [
            {"role": "system", "content": system},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": pregunta},
                    {"type": "image_url",
                     "image_url": {"url": f"data:image/jpeg;base64,{imagen}"}},
                ],
            },
        ],
        "stream": True,
        "stream_options": {"include_usage": True},
        **({"max_tokens": _max_tokens(prov.get("url"))}
           if _max_tokens(prov.get("url")) else {}),
    }
    uso = None
    with requests.post(prov["url"], json=payload, headers=headers, stream=True, timeout=300) as r:
        _raise_con_cuerpo(r)
        for line in _lineas_stream(r):
            if not line.startswith("data: "):
                continue
            data = line[6:].strip()
            if data == "[DONE]":
                break
            try:
                j = json.loads(data)
            except Exception:
                continue
            delta = (j.get("choices") or [{}])[0].get("delta", {}) or {}
            if delta.get("content"):
                yield delta["content"]
            if j.get("usage"):
                u = j["usage"]
                uso = {"prompt_tokens": u.get("prompt_tokens"),
                       "completion_tokens": u.get("completion_tokens"),
                       "total_tokens": u.get("total_tokens"),
                       "modelo": prov["modelo"]}
    yield ("__USO__", uso)


def _stream_gemini(prov, pregunta, system, imagen):
    base = (prov.get("url") or "").replace(":generateContent", "").replace(":streamGenerateContent", "")
    url = f"{base}:streamGenerateContent?alt=sse&key={prov.get('api_key') or ''}"
    payload = {
        "systemInstruction": {"parts": [{"text": system}]},
        **({"generationConfig": {"maxOutputTokens": _max_tokens()}} if _max_tokens() else {}),
        "contents": [{
            "role": "user",
            "parts": [
                {"text": pregunta},
                {"inline_data": {"mime_type": "image/jpeg", "data": imagen}},
            ],
        }],
    }
    uso = None
    with requests.post(url, json=payload, stream=True, timeout=300) as r:
        _raise_con_cuerpo(r)
        for line in _lineas_stream(r):
            if not line.startswith("data: "):
                continue
            data = line[6:].strip()
            try:
                j = json.loads(data)
            except Exception:
                continue
            for p in ((j.get("candidates") or [{}])[0].get("content", {}) or {}).get("parts", []) or []:
                if p.get("text"):
                    yield p["text"]
            if j.get("usageMetadata"):
                m = j["usageMetadata"]
                uso = {"prompt_tokens": m.get("promptTokenCount"),
                       "completion_tokens": m.get("candidatesTokenCount"),
                       "total_tokens": m.get("totalTokenCount"),
                       "modelo": prov["modelo"]}
    yield ("__USO__", uso)


def _stream_proveedor(prov, pregunta, system, imagen):
    tipo = prov.get("tipo")
    if tipo == "ollama":
        yield from _stream_ollama(prov, pregunta, system, imagen)
    elif tipo == "openai":
        yield from _stream_openai(prov, pregunta, system, imagen)
    elif tipo == "gemini":
        yield from _stream_gemini(prov, pregunta, system, imagen)
    else:
        raise ValueError(f"Proveedor desconocido: {tipo}")


def _stream_con_fallback(pregunta, system, imagen, proveedores, actual_id):
    orden, elegido = _orden_proveedores(proveedores, actual_id)
    label_elegido = (elegido.get("label") or elegido.get("id")) if elegido else None

    errores = []
    for i, prov in enumerate(orden):
        label = prov.get("label") or prov.get("id") or "?"
        hubo_fallback = (elegido is not None and i > 0)
        emitio_texto = False
        if _omitir(prov, len(orden) - i - 1):
            errores.append(f"{label}: omitido (falló con error de configuración hace poco)")
            continue
        prov_dict = {
            "tipo": prov.get("tipo"),
            "modelo": prov.get("modelo"),
            "url": prov.get("url"),
            "api_key": prov.get("api_key"),
        }
        try:
            gen = _stream_proveedor(prov_dict, pregunta, system, imagen)

            primer = None
            uso_inicial = None
            for item in gen:
                if isinstance(item, tuple) and item[0] == "__USO__":
                    uso_inicial = item[1]
                    break
                primer = item
                break

            if primer is None:
                raise RuntimeError("respuesta vacía")

            yield ("__LABEL__", {
                "label": label,
                "hubo_fallback": hubo_fallback,
                "intentado": label_elegido if hubo_fallback else None,
                "motivo": " || ".join(errores)[:1200],
            })
            yield ("__CHUNK__", primer)
            emitio_texto = True

            uso = uso_inicial
            for item in gen:
                if isinstance(item, tuple) and item[0] == "__USO__":
                    uso = item[1]
                else:
                    yield ("__CHUNK__", item)
            yield ("__FIN__", {"uso": uso, "label": label,
                               "hubo_fallback": hubo_fallback})
            return
        except Exception as e:
            if emitio_texto:
                print(f"[helper] {_tlog('stream_cortado', label=label, err=e)}", file=sys.stderr, flush=True)
                raise RuntimeError(f"{label}: la respuesta se cortó ({e})")
            errores.append(f"{label}: {e}")
            _registrar_fallo(prov, e)
            print(f"[helper] {_tlog('stream_fallo', label=label, err=e)}", file=sys.stderr, flush=True)

    raise RuntimeError("Ningún proveedor respondió:\n" + "\n".join(errores))


# ============================================================
# Warmup
# ============================================================
def _warmup():
    global _warmup_started
    with _warmup_lock:
        if _warmup_started:
            return
        _warmup_started = True

    tipo = CONFIG.get("proveedor_tipo", "ollama")
    if tipo != "ollama":
        print(f"[helper] {_tlog('warmup_no_aplica', tipo=tipo)}", flush=True)
        _warmup_event.set()
        return

    print(f"[helper] {_tlog('warmup_precargando', modelo=CONFIG.get('modelo'))}", flush=True)
    t0 = time.time()
    try:
        img_dummy = (
            "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsL"
            "DBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/"
            "wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAA"
            "AAAAAAAAAAAAAP/aAAgBAQABPwA="
        )
        r = requests.post(CONFIG["proveedor_url"], json={
            "model": CONFIG["modelo"],
            "messages": [{"role": "user", "content": "ok", "images": [img_dummy]}],
            "stream": False,
            "keep_alive": "30m",
        }, timeout=180)
        r.raise_for_status()
        dt = time.time() - t0
        print(f"[helper] {_tlog('warmup_completado', seg=f'{dt:.1f}')}", flush=True)
        _warmup_event.set()
    except Exception as e:
        dt = time.time() - t0
        print(f"[helper] {_tlog('warmup_fallo', seg=f'{dt:.1f}', err=e)}", flush=True)
        with _warmup_lock:
            _warmup_started = False


# ============================================================
# Overlay
# ============================================================
def _modelo_label_para_overlay():
    modelo = (CONFIG.get("modelo") or "").strip() or "(sin modelo)"
    tipo = CONFIG.get("proveedor_tipo", "ollama")
    etiquetas = {"ollama": "Local (Ollama)", "openai": "OpenAI-compatible", "gemini": "Gemini"}
    etiqueta = etiquetas.get(tipo, tipo)
    return f"{modelo} · {etiqueta}"


def cerrar_overlay_actual():
    global _overlay_proc
    with _overlay_lock:
        if _overlay_proc and _overlay_proc.poll() is None:
            try:
                _overlay_proc.kill()
            except Exception:
                pass
        _overlay_proc = None


def abrir_overlay(titulo, markdown, imagen_b64=None, system_prompt=None,
                  proveedor_label=None, uso=None):
    global _overlay_proc

    if not OVERLAY_SCRIPT or not os.path.isfile(OVERLAY_SCRIPT):
        print(f"[helper] {_tlog('overlay_no')}", flush=True)
        return

    cerrar_overlay_actual()

    provider = {
        "tipo": CONFIG.get("proveedor_tipo", "ollama"),
        "modelo": CONFIG["modelo"],
        "url": CONFIG["proveedor_url"],
        "api_key": CONFIG.get("proveedor_api_key"),
        "keep_alive": CONFIG.get("keep_alive", "30m"),
    }

    payload = {
        "titulo": titulo or "Vexi",
        "markdown": markdown,
        "ancho": CONFIG["overlay_ancho"],
        "alto": CONFIG["overlay_alto"],
        "imagen_b64": imagen_b64,
        "system_prompt": system_prompt,
        "provider": provider,
        "helper_url": f"http://{HOST}:{PORT}",
        "modelo_label": _modelo_label_para_overlay(),
        "proveedores_disponibles": CONFIG.get("proveedores_disponibles", []),
        "proveedor_actual_id": CONFIG.get("proveedor_actual_id", "local"),
        "proveedor_label": proveedor_label or "",
        "uso": uso,
        "monitores_disponibles": listar_monitores(),
        "monitor_actual": CONFIG.get("pantalla_modo", "principal"),
    }

    with _overlay_lock:
        _overlay_proc = subprocess.Popen(
            [sys.executable, str(OVERLAY_SCRIPT)],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        try:
            _overlay_proc.stdin.write(json.dumps(payload).encode("utf-8"))
            _overlay_proc.stdin.close()
        except Exception as e:
            print(f"[helper] {_tlog('overlay_no_paso', err=e)}", file=sys.stderr)


# ============================================================
# CLASIFICADOR DE INTENCIÓN
# ============================================================
def _intencion_palabras(clave):
    raw = CONFIG.get(clave) or ""
    if isinstance(raw, list):
        lineas = [str(x) for x in raw]
    else:
        lineas = str(raw).splitlines()
    return [l.strip().lower() for l in lineas if l.strip()]


def _clasificar_intencion_local(texto):
    t = (texto or "").lower().strip()
    if not t:
        return None

    for k in _intencion_palabras("intencion_palabras_no"):
        if k in t:
            return "NO"

    for k in _intencion_palabras("intencion_palabras_nueva"):
        if k in t:
            return "NUEVA"

    for k in _intencion_palabras("intencion_palabras_ultima"):
        if k in t:
            return "ULTIMA"

    return None


def _clasificar_intencion_ia(texto, prov):
    system = (
        "Sos un clasificador de intención para un asistente que mira la "
        "pantalla del usuario. Dado un mensaje, decidí si necesita ver "
        "la pantalla. Respondé SOLO con un JSON de la forma "
        '{"intencion": "NUEVA"|"ULTIMA"|"NO"|"DUDA"}.\n\n'
        "NUEVA  = el usuario pide una captura fresca (\"mira ahora\", \"¿qué dice esto?\")\n"
        "ULTIMA = puede usar la captura anterior (\"¿y eso qué significa?\")\n"
        "NO     = no necesita ver la pantalla (\"¿cuánto es 2+2?\", \"poné música\")\n"
        "DUDA   = no estás seguro, conviene preguntarle al usuario"
    )
    user = f'Mensaje del usuario: "{texto}"\n\nRespondé con el JSON.'

    formato = (prov.get("formato") or "ollama").lower()

    if formato == "ollama":
        payload = {
            "model": prov.get("modelo"),
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "stream": False,
            "format": "json",
            "keep_alive": CONFIG.get("keep_alive", "30m"),
            "options": {"temperature": 0, "num_predict": 40, "num_ctx": 2048},
        }
        r = requests.post(prov["url"], json=payload, timeout=30)
        r.raise_for_status()
        txt = (r.json().get("message", {}).get("content") or "").strip()

    elif formato == "openai":
        headers = {"Content-Type": "application/json"}
        if prov.get("api_key"):
            headers["Authorization"] = f"Bearer {prov['api_key']}"
        payload = {
            "model": prov.get("modelo"),
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "stream": False,
            "response_format": {"type": "json_object"},
            "temperature": 0,
            "max_tokens": 60,
        }
        r = requests.post(prov["url"], json=payload, headers=headers, timeout=30)
        r.raise_for_status()
        txt = (r.json().get("choices", [{}])[0].get("message", {}).get("content") or "").strip()

    elif formato == "gemini":
        base = (prov.get("url") or "").rstrip("/")
        sep = "&" if "?" in base else "?"
        url = f"{base}{sep}key={prov.get('api_key') or ''}"
        payload = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {
                "temperature": 0,
                "maxOutputTokens": 60,
                "responseMimeType": "application/json",
            },
        }
        r = requests.post(url, json=payload, timeout=30)
        r.raise_for_status()
        try:
            txt = r.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
        except (KeyError, IndexError):
            txt = ""

    else:
        return "DUDA"

    try:
        obj = json.loads(txt)
    except Exception:
        m = re.search(r"\{[\s\S]*\}", txt)
        if m:
            try:
                obj = json.loads(m.group(0))
            except Exception:
                return "DUDA"
        else:
            return "DUDA"

    val = str(obj.get("intencion") or "").upper().strip()
    return val if val in ("NUEVA", "ULTIMA", "NO", "DUDA") else "DUDA"


# ============================================================
# HTTP
# ============================================================
class Handler(BaseHTTPRequestHandler):
    def _json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except Exception:
            pass

    def _leer_body(self):
        n = int(self.headers.get("Content-Length", 0))
        if n <= 0:
            return {}
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except Exception:
            return {}

    def _sse_iniciar(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "close")
        self.end_headers()

    def _sse_enviar(self, obj):
        try:
            payload = json.dumps(obj, ensure_ascii=False)
            self.wfile.write(f"data: {payload}\n\n".encode("utf-8"))
            self.wfile.flush()
            return True
        except Exception:
            return False

    def do_GET(self):
        if self.path == "/health":
            warmed = _warmup_event.is_set()
            self._json(200, {
                "ok": warmed,
                "warming": not warmed,
                "modelo": CONFIG["modelo"],
                "proveedor_tipo": CONFIG.get("proveedor_tipo"),
            })
            return
        if self.path == "/monitores":
            self._json(200, {
                "ok": True,
                "monitores": listar_monitores(),
                "actual": CONFIG.get("pantalla_modo", "principal"),
            })
            return
        if self.path == "/info":
            proveedores = []
            for p in CONFIG.get("proveedores_disponibles", []):
                proveedores.append({
                    "id": p.get("id"),
                    "label": p.get("label"),
                    "tipo": p.get("tipo"),
                    "modelo": p.get("modelo"),
                })
            self._json(200, {
                "ok": True,
                "proveedores": proveedores,
                "proveedor_actual_id": CONFIG.get("proveedor_actual_id", "local"),
                "monitores": listar_monitores(),
                "monitor_actual": CONFIG.get("pantalla_modo", "principal"),
            })
            return
        self._json(404, {"error": "ruta desconocida"})

    def do_POST(self):
        try:
            if self.path == "/config":
                data = self._leer_body()
                for k in ("modelo", "proveedor_tipo", "proveedor_url",
                        "proveedor_api_key", "overlay_ancho", "overlay_alto",
                        "prompt_extra", "pantalla_modo", "max_ancho",
                        "calidad_jpg", "keep_alive", "max_tokens",
                        "proveedor_actual_id", "proveedores_disponibles",
                        "proveedor_intencion",
                        "intencion_palabras_nueva", "intencion_palabras_ultima",
                        "intencion_palabras_no"):
                    if k in data:
                        CONFIG[k] = data[k]
                threading.Thread(target=_warmup, daemon=True).start()
                self._json(200, {"ok": True, "config": CONFIG})
                return

            if self.path == "/identificar-monitores":
                data = self._leer_body()
                duracion = int(data.get("duracion_ms") or 2000)
                duracion = max(800, min(duracion, 10000))
                threading.Thread(
                    target=_mostrar_numeros_monitores_worker,
                    args=(duracion,),
                    daemon=True,
                ).start()
                self._json(200, {"ok": True})
                return

            if self.path == "/clasificar-intencion":
                data = self._leer_body()
                texto = (data.get("texto") or "").strip()
                if not texto:
                    self._json(400, {"ok": False, "error": "Falta 'texto'"})
                    return

                intencion = _clasificar_intencion_local(texto)
                motivo = "heurística local" if intencion else None

                if not intencion:
                    prov = CONFIG.get("proveedor_intencion")
                    if prov and prov.get("url"):
                        try:
                            intencion = _clasificar_intencion_ia(texto, prov)
                            motivo = _tlog("proveedor_label", nombre=prov.get("nombre") or "?")
                        except Exception as e:
                            print(f"[helper] {_tlog('clasificar_fallo', err=e)}",
                                file=sys.stderr, flush=True)
                            intencion = "DUDA"
                            motivo = _tlog("error_proveedor", err=e)
                    else:
                        intencion = "DUDA"
                        motivo = _tlog("sin_proveedor_intencion")

                self._json(200, {"ok": True, "intencion": intencion, "motivo": motivo})
                return

            if self.path == "/monitor":
                data = self._leer_body()
                nuevo = (data.get("monitor") or "").strip()
                if not nuevo:
                    self._json(400, {"ok": False, "error": "Falta 'monitor'"})
                    return
                CONFIG["pantalla_modo"] = nuevo
                self._json(200, {"ok": True, "actual": nuevo})
                return

            if self.path == "/cambiar-proveedor":
                data = self._leer_body()
                nuevo_id = (data.get("id") or "").strip()
                if not nuevo_id:
                    self._json(400, {"ok": False, "error": "Falta 'id'"})
                    return
                elegido = next(
                    (p for p in CONFIG.get("proveedores_disponibles", [])
                     if p.get("id") == nuevo_id),
                    None,
                )
                if not elegido:
                    self._json(404, {
                        "ok": False,
                        "error": f"No existe la opción '{nuevo_id}'",
                    })
                    return
                CONFIG["proveedor_actual_id"] = nuevo_id
                CONFIG["proveedor_tipo"] = elegido.get("tipo")
                CONFIG["proveedor_url"] = elegido.get("url")
                CONFIG["proveedor_api_key"] = elegido.get("api_key")
                CONFIG["modelo"] = elegido.get("modelo")
                self._json(200, {
                    "ok": True,
                    "actual": nuevo_id,
                    "label": elegido.get("label"),
                    "tipo": elegido.get("tipo"),
                    "modelo": elegido.get("modelo"),
                })
                return

            if self.path == "/limpiar-memoria":
                data = self._leer_body()
                sesion_id = data.get("sesion_id") or None
                with _historial_lock:
                    if sesion_id:
                        _historiales.pop(sesion_id, None)
                    else:
                        _historiales.clear()
                self._json(200, {"ok": True, "sesion": sesion_id or "(todas)"})
                return

            if self.path == "/capturar":
                img_b64, (ancho, alto) = capturar_pantalla_b64(
                    CONFIG.get("pantalla_modo", "principal")
                )
                self._json(200, {"ok": True, "imagen_b64": img_b64,
                                 "ancho": ancho, "alto": alto})
                return

            if self.path == "/analizar":
                data = self._leer_body()
                pregunta = (data.get("pregunta") or "¿Qué ves en mi pantalla?").strip()
                system_prompt = data.get("system_prompt") or None
                mostrar_overlay = bool(data.get("overlay", False))
                titulo = data.get("titulo") or "Vexi"
                sesion_id = data.get("sesion_id") or None

                img_b64 = data.get("imagen_b64")
                if img_b64:
                    ancho = alto = 0
                else:
                    img_b64, (ancho, alto) = capturar_pantalla_b64(
                        CONFIG.get("pantalla_modo", "principal")
                    )

                contexto = _historial_como_contexto(sesion_id)
                if contexto and system_prompt:
                    system_prompt = (
                        f"{system_prompt}\n\n"
                        f"CONVERSACIÓN PREVIA (más reciente al final):\n"
                        f"{contexto}\n\n"
                        f"Continuá la conversación teniendo en cuenta lo anterior."
                    )

                proveedores = CONFIG.get("proveedores_disponibles") or []
                actual_id = CONFIG.get("proveedor_actual_id") or "local"

                if proveedores:
                    texto, label, hubo_fallback, errores, uso = _con_fallback_vision(
                        pregunta, img_b64, system_prompt, proveedores, actual_id,
                    )
                else:
                    texto, uso = analizar_con_vision(pregunta, img_b64, system_prompt)
                    label = CONFIG.get("modelo", "?")
                    hubo_fallback = False

                if sesion_id and texto:
                    _historial_agregar(sesion_id, "user", pregunta)
                    _historial_agregar(sesion_id, "assistant", texto)

                if mostrar_overlay and texto:
                    abrir_overlay(titulo, texto, img_b64, system_prompt,
                                  proveedor_label=label, uso=uso)

                self._json(200, {"ok": True, "texto": texto, "ancho": ancho,
                                 "alto": alto, "overlay": mostrar_overlay, "uso": uso})
                return

            if self.path == "/analizar/stream":
                data = self._leer_body()
                pregunta = (data.get("pregunta") or "¿Qué ves en mi pantalla?").strip()
                system_prompt = data.get("system_prompt") or None
                if not system_prompt:
                    system_prompt = ("Sos un asistente que mira la pantalla de un usuario. "
                                     "Respondé en español, breve y concreto.")
                if CONFIG.get("prompt_extra"):
                    system_prompt += "\n\n" + CONFIG["prompt_extra"]

                self._sse_iniciar()

                try:
                    img_b64 = data.get("imagen_b64")
                    if not img_b64:
                        img_b64, _ = capturar_pantalla_b64(CONFIG.get("pantalla_modo", "principal"))
                    proveedores = CONFIG.get("proveedores_disponibles") or []
                    actual_id = CONFIG.get("proveedor_actual_id") or "local"

                    if proveedores:
                        gen = _stream_con_fallback(
                            pregunta, system_prompt, img_b64, proveedores, actual_id
                        )
                    else:
                        prov_simple = {
                            "tipo": CONFIG.get("proveedor_tipo"),
                            "modelo": CONFIG.get("modelo"),
                            "url": CONFIG.get("proveedor_url"),
                            "api_key": CONFIG.get("proveedor_api_key"),
                        }
                        label_simple = CONFIG.get("modelo") or "?"

                        def gen_simple():
                            yield ("__LABEL__", {"label": label_simple,
                                                 "hubo_fallback": False, "intentado": None})
                            uso = None
                            for item in _stream_proveedor(prov_simple, pregunta, system_prompt, img_b64):
                                if isinstance(item, tuple):
                                    uso = item[1]
                                else:
                                    yield ("__CHUNK__", item)
                            yield ("__FIN__", {"uso": uso, "label": label_simple, "hubo_fallback": False})
                        gen = gen_simple()

                    t0_stream = time.time()
                    n_eventos = 0
                    for ev in gen:
                        if not isinstance(ev, tuple):
                            continue
                        tipo, payload = ev
                        if tipo == "__LABEL__":
                            ok_envio = self._sse_enviar({"type": "label", **payload})
                        elif tipo == "__CHUNK__":
                            ok_envio = self._sse_enviar({"type": "chunk", "text": payload})
                        elif tipo == "__FIN__":
                            ok_envio = self._sse_enviar({"type": "fin", **payload})
                        else:
                            ok_envio = True
                        n_eventos += 1
                        if not ok_envio:
                            print(f"[helper] {_tlog('stream_overlay_corte', n=n_eventos)}", flush=True)
                            try:
                                gen.close()
                            except Exception:
                                pass
                            break
                    else:
                        print(f"[helper] {_tlog('stream_terminado', n=n_eventos, seg=f'{time.time() - t0_stream:.1f}')}", flush=True)
                except Exception as e:
                    print(f"[helper] {_tlog('stream_error', err=e)}", file=sys.stderr, flush=True)
                    self._sse_enviar({"type": "error", "error": str(e)})
                return

            if self.path == "/overlay":
                data = self._leer_body()
                abrir_overlay(
                    data.get("titulo") or "Vexi",
                    data.get("markdown") or "",
                    data.get("imagen_b64"),
                    data.get("system_prompt"),
                    proveedor_label=data.get("proveedor_label"),
                    uso=data.get("uso"),
                )
                self._json(200, {"ok": True})
                return

            if self.path == "/parar":
                cerrar_overlay_actual()
                self._json(200, {"ok": True})
                return

            self._json(404, {"error": "ruta desconocida"})
        except requests.exceptions.RequestException as e:
            try:
                self._sse_enviar({"type": "error", "error": f"Proveedor no respondió: {e}"})
            except Exception:
                pass
        except Exception as e:
            try:
                self._sse_enviar({"type": "error", "error": str(e)})
            except Exception:
                pass

    def log_message(self, fmt, *args):
        return


def main():
    print(f"[helper] {_tlog('control_pc', host=HOST, puerto=PORT, modelo=CONFIG['modelo'], proveedor=CONFIG['proveedor_tipo'])}", flush=True)
    print(f"[helper] {_tlog('monitores', lista=listar_monitores())}", flush=True)
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        cerrar_overlay_actual()


if __name__ == "__main__":
    main()
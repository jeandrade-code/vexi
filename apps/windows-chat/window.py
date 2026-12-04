"""
Ventana flotante del Chat con IA (proceso propio).

Corre en el host y puerto derivados de `rutas.url_local()` (B5).
Sirve la UI y hace de proxy a:
  - chat/server.js      (CHAT_URL)   ->  /api/chat/*  y  /api/archivos/*
  - helper control-pc   (HELPER_URL) ->  /vision/*
  - admin               (ADMIN_URL)  ->  /admin/*

El proxy reescribe rutas cuando hace falta:
  - /api/chat/chats        -> /api/chats           (chat/server.js no tiene "chat")
  - /api/chat/chats/1/...  -> /api/chats/1/...     (idem)
  - /admin/algo            -> /algo                (el admin no tiene prefijo)

La ventana se abre con pywebview frameless. El drag lo hace la API de
Windows (SetWindowPos) desde un handler JS en la titlebar, NO con
easy_drag (que hace que cualquier click mueva la ventana y deja la
UI sorda).

Atributos privados del Api (con guión bajo) por un motivo concreto:
pywebview serializa TODOS los atributos públicos al pasarlos a JS.
Si guardo `self._ventana` como público, intenta serializar el control
WinForms entero y crashea con "maximum recursion depth exceeded".

No lee vexi.db: toda la persistencia la hace chat/server.js.

Arranque:
    python apps/windows-chat/window.py [--chat-id N]
"""

import argparse
import base64 as _b64
import ctypes
import json
import os
import re
import sys
import threading
import time
from ctypes import wintypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import requests
import webview

# Defaults centralizados (B5): espejo de config-defaults.js.
_RAIZ_VEXI = Path(__file__).resolve().parents[2]
if str(_RAIZ_VEXI) not in sys.path:
    sys.path.insert(0, str(_RAIZ_VEXI))
import rutas as _rutas

# ------------------------------------------------------------------
# Config
# ------------------------------------------------------------------
HERE = Path(__file__).resolve().parent

# La ventana solo debe escuchar en loopback. Si hace falta exponerla en
# una red local, se usa VEXI_WINDOW_HOST de forma explícita; VEXI_HOST
# queda reservado para el motor, que sí tiene token de acceso.
HOST = os.environ.get("VEXI_WINDOW_HOST") or "127.0.0.1"
PORT = int(os.environ.get("WINDOWS_CHAT_PORT") or _rutas.PUERTOS["WINDOWS_CHAT_PORT"])

MAX_BODY_BYTES = 64 * 1024 * 1024
HOSTS_LOCALES = {"127.0.0.1", "localhost", "::1"}


def _url_loopback(url):
    """Normaliza URLs construidas con VEXI_HOST=0.0.0.0 a loopback."""
    return url.replace("//0.0.0.0", "//127.0.0.1").replace("//[::]", "//[::1]")


CHAT_URL = _url_loopback(_rutas.URLS["CHAT_URL"]).rstrip("/")
ADMIN_URL = _url_loopback(_rutas.URLS["ADMIN_URL"]).rstrip("/")
HELPER_URL = _url_loopback(
    os.environ.get("CONTROL_PC_URL") or _rutas.URLS["HELPER_URL"]
).rstrip("/")

# helper.py es un lanzador: el helper canónico vive en
# plugins/control-pc/helper/helper.py, el mismo que arranca el plugin.
HELPER_SCRIPT = os.environ.get(
    "CONTROL_PC_SCRIPT",
    str(HERE / "helper.py"),
)

# ------------------------------------------------------------------
# i18n de la ventana (logs y título)
# El idioma se lee de la configuración de Vexi a través del admin,
# igual que el título: nunca queda quemado en un solo idioma.
# ------------------------------------------------------------------
IDIOMA = os.environ.get("VEXI_IDIOMA", "es")

_LOG_TEXTOS = {
    "es": {
        "prefs_leer": "no pude leer {ruta}: {err}",
        "prefs_guardar": "no pude guardar {ruta}: {err}",
        "idioma_leer": "no pude leer IDIOMA: {err}",
        "identidad_leer": "no pude leer identidad: {err}",
        "enum_child": "EnumChildWindows falló: {err}",
        "hwnd": "_get_hwnd falló: {err}",
        "titulo": "Título: {valor}",
        "helper_no_existe": "No existe {ruta}",
    },
    "en": {
        "prefs_leer": "could not read {ruta}: {err}",
        "prefs_guardar": "could not save {ruta}: {err}",
        "idioma_leer": "could not read IDIOMA: {err}",
        "identidad_leer": "could not read identity: {err}",
        "enum_child": "EnumChildWindows failed: {err}",
        "hwnd": "_get_hwnd failed: {err}",
        "titulo": "Title: {valor}",
        "helper_no_existe": "{ruta} does not exist",
    },
}


def _tlog(clave, **params):
    """Texto de log en el idioma activo (es/en), sin literales quemados."""
    texto = _LOG_TEXTOS.get(IDIOMA, _LOG_TEXTOS["es"]).get(clave, clave)
    try:
        return texto.format(**params)
    except Exception:
        return texto


def _cargar_idioma():
    global IDIOMA
    try:
        r = requests.get(f"{ADMIN_URL}/api/configuracion", timeout=2)
        if r.ok:
            for item in r.json():
                if item.get("clave") == "IDIOMA":
                    valor = (item.get("valor") or "").strip().lower()
                    if valor in ("es", "en"):
                        IDIOMA = valor
                    break
    except Exception as e:
        print(f"[window] {_tlog('idioma_leer', err=e)}", flush=True)

# ------------------------------------------------------------------
# Preferencias locales de la ventana
# ------------------------------------------------------------------
PREFS_PATH = HERE / "prefs.json"


def _leer_prefs():
    try:
        if PREFS_PATH.exists():
            return json.loads(PREFS_PATH.read_text(encoding="utf-8")) or {}
    except Exception as e:
        print(f"[window] {_tlog('prefs_leer', ruta=PREFS_PATH, err=e)}", flush=True)
    return {}


def _guardar_prefs(data):
    try:
        PREFS_PATH.write_text(
            json.dumps(data, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
    except Exception as e:
        print(f"[window] {_tlog('prefs_guardar', ruta=PREFS_PATH, err=e)}", flush=True)


# ------------------------------------------------------------------
# Chequeo de vida del helper de control-pc
# ------------------------------------------------------------------
def _helper_vivo():
    try:
        r = requests.get(f"{HELPER_URL}/health", timeout=1.5)
        return r.status_code == 200
    except Exception:
        return False


# ------------------------------------------------------------------
# Título de la ventana (multiidioma)
# ------------------------------------------------------------------
# La ventana flotante NO tiene i18n.js propio: el JS que corre
# adentro (ui-bootstrap.js + chat-core.js) usa el i18n del panel
# vía proxy. Pero el título de la ventana NATIVA lo setea Python
# antes de que JS arranque, así que hay que leerlo acá también.
#
# Prioridad:
#   1. GET /admin/api/configuracion → buscar IDIOMA.
#   2. GET /admin/api/identidad → buscar nombre.
#   3. Fallback: "Vexi" + "Chat con IA".
def _cargar_titulo_ventana() -> str:
    lang = "es"
    nombre = "Vexi"

    try:
        r = requests.get(f"{ADMIN_URL}/api/configuracion", timeout=2)
        if r.ok:
            for item in r.json():
                if item.get("clave") == "IDIOMA":
                    v = (item.get("valor") or "").strip().lower()
                    if v in ("es", "en"):
                        lang = v
                    break
    except Exception as e:
        print(f"[window] {_tlog('idioma_leer', err=e)}", flush=True)

    try:
        r = requests.get(f"{ADMIN_URL}/api/identidad", timeout=2)
        if r.ok:
            data = r.json()
            n = (data.get("nombre") or "").strip()
            if n:
                nombre = n
    except Exception as e:
        print(f"[window] {_tlog('identidad_leer', err=e)}", flush=True)

    subtitulo = "AI Chat" if lang == "en" else "Chat con IA"
    return f"{nombre} — {subtitulo}"

# ------------------------------------------------------------------
# Diálogo nativo de guardado
# ------------------------------------------------------------------
def _tipo_dialogo_guardado():
    """Usa la API moderna de pywebview y conserva el fallback antiguo."""
    try:
        return webview.FileDialog.SAVE
    except AttributeError:
        return webview.SAVE_DIALOG


# ------------------------------------------------------------------
# API expuesta a JS
# ------------------------------------------------------------------
class Api:
    _WDA_NONE = 0x00000000
    _WDA_EXCLUDEFROMCAPTURE = 0x00000011

    def __init__(self):
        self._ventana = None
        self._titulo = ""
        self._hwnd_cache = None
        self._oculto_grabacion = bool(_leer_prefs().get("oculto_grabacion", False))

    # ---------- Helper de control-pc ----------
    def asegurar_helper(self):
        import subprocess as _sp
        from urllib.parse import urlparse

        if _helper_vivo():
            return {"ok": True, "yaEstaba": True}

        if not os.path.isfile(HELPER_SCRIPT):
            return {"ok": False, "error": _tlog("helper_no_existe", ruta=HELPER_SCRIPT)}

        helper_dir = os.path.dirname(HELPER_SCRIPT)

        # NUEVO: extraer el puerto de CONTROL_PC_URL y pasarlo como CONTROL_PC_PORT
        # al subproceso Python, para que el helper escuche en el puerto correcto.
        helper_port = ""
        try:
            parsed = urlparse(HELPER_URL)
            if parsed.port:
                helper_port = str(parsed.port)
        except Exception:
            pass

        env_hijo = {
            **os.environ,
            "PYTHONIOENCODING": "utf-8",
            "VEXI_IDIOMA": IDIOMA,
        }
        if helper_port:
            env_hijo["CONTROL_PC_PORT"] = helper_port

        try:
            if sys.platform == "win32":
                creationflags = 0x00000008 | 0x00000200 | 0x08000000
                proc = _sp.Popen(
                    [sys.executable, HELPER_SCRIPT],
                    cwd=helper_dir,
                    creationflags=creationflags,
                    stdout=_sp.DEVNULL,
                    stderr=_sp.DEVNULL,
                    stdin=_sp.DEVNULL,
                    env=env_hijo,          # ← usa el env enriquecido
                    close_fds=True,
                )
            else:
                proc = _sp.Popen(
                    [sys.executable, HELPER_SCRIPT],
                    cwd=helper_dir,
                    stdout=_sp.DEVNULL,
                    stderr=_sp.DEVNULL,
                    stdin=_sp.DEVNULL,
                    env=env_hijo,          # ← usa el env enriquecido
                    close_fds=True,
                )
        except Exception as e:
            return {"ok": False, "error": f"No se pudo lanzar: {e}"}

        for _ in range(50):
            time.sleep(0.5)
            if _helper_vivo():
                return {"ok": True, "arrancado": True, "pid": proc.pid}

        return {"ok": False, "error": "El helper no respondió en 25 s"}

    # ---------- Descarga de archivos ----------
    def descargar_archivo(self, url, nombre_sugerido=""):
        if not url:
            return {"ok": False, "error": "URL vacía"}
        if url.startswith("/"):
            target_url = CHAT_URL + url
        elif url.startswith("http://") or url.startswith("https://"):
            target_url = url
        else:
            return {"ok": False, "error": f"URL no reconocida: {url}"}

        try:
            r = requests.get(target_url, timeout=120)
        except Exception as e:
            return {"ok": False, "error": f"no se pudo descargar: {e}"}
        if not r.ok:
            return {"ok": False, "error": f"HTTP {r.status_code}"}

        nombre = (nombre_sugerido or "").strip()
        if not nombre:
            cd = r.headers.get("Content-Disposition", "")
            m = re.search(r'filename\*?=(?:UTF-8\'\')?"?([^";]+)"?', cd)
            if m:
                nombre = unquote(m.group(1))
        if not nombre:
            nombre = target_url.rsplit("/", 1)[-1].split("?")[0] or "descarga"

        try:
            resultado = self._ventana.create_file_dialog(
                _tipo_dialogo_guardado(),
                save_filename=nombre,
            )
        except Exception as e:
            return {"ok": False, "error": f"diálogo falló: {e}"}
        if not resultado:
            return {"ok": False, "cancelado": True}

        ruta = resultado if isinstance(resultado, str) else resultado[0]
        try:
            with open(ruta, "wb") as f:
                f.write(r.content)
        except Exception as e:
            return {"ok": False, "error": f"no se pudo escribir: {e}"}
        return {"ok": True, "ruta": ruta}

    def guardar_blob_base64(self, b64, nombre="descarga"):
        try:
            data = _b64.b64decode(b64 or "")
        except Exception as e:
            return {"ok": False, "error": f"base64 inválido: {e}"}

        try:
            resultado = self._ventana.create_file_dialog(
                _tipo_dialogo_guardado(),
                save_filename=(nombre or "descarga"),
            )
        except Exception as e:
            return {"ok": False, "error": f"diálogo falló: {e}"}
        if not resultado:
            return {"ok": False, "cancelado": True}

        ruta = resultado if isinstance(resultado, str) else resultado[0]
        try:
            with open(ruta, "wb") as f:
                f.write(data)
        except Exception as e:
            return {"ok": False, "error": f"no se pudo escribir: {e}"}
        return {"ok": True, "ruta": ruta}

    # ---------- Visibilidad ante grabadores ----------
    def _aplicar_afinidad_arbol(self, hwnd, afinidad):
        user32 = ctypes.windll.user32
        resultados = []

        def aplicar_a(h):
            try:
                ok = user32.SetWindowDisplayAffinity(
                    ctypes.c_void_p(h), ctypes.c_uint32(afinidad)
                )
                resultados.append({"hwnd": int(h), "ok": bool(ok)})
            except Exception as e:
                resultados.append({"hwnd": int(h), "error": str(e)})

        aplicar_a(hwnd)

        WNDENUMPROC = ctypes.WINFUNCTYPE(
            ctypes.c_bool, wintypes.HWND, wintypes.LPARAM
        )

        def cb(child, _lp):
            aplicar_a(child)
            return True

        try:
            user32.EnumChildWindows(hwnd, WNDENUMPROC(cb), 0)
        except Exception as e:
            print(f"[window] {_tlog('enum_child', err=e)}", flush=True)

        return resultados

    def _aplicar_afinidad(self):
        hwnd = self._get_hwnd()
        if not hwnd:
            return {"ok": False, "error": "sin hwnd",
                    "oculto": self._oculto_grabacion}

        afinidad = (self._WDA_EXCLUDEFROMCAPTURE
                    if self._oculto_grabacion else self._WDA_NONE)

        try:
            resultados = self._aplicar_afinidad_arbol(hwnd, afinidad)
        except Exception as e:
            return {"ok": False, "error": str(e),
                    "oculto": self._oculto_grabacion}

        exitosos = sum(1 for r in resultados if r.get("ok"))
        total = len(resultados)

        if exitosos == 0:
            return {
                "ok": False,
                "error": ("SetWindowDisplayAffinity falló en TODAS las ventanas."),
                "oculto": self._oculto_grabacion,
                "ventanas_totales": total,
            }

        return {
            "ok": True,
            "oculto": self._oculto_grabacion,
            "ventanas_tocadas": exitosos,
            "ventanas_totales": total,
        }

    def aplicar_preferencias_ventana(self):
        return self._aplicar_afinidad()

    def estado_oculto_grabacion(self):
        return {"ok": True, "oculto": self._oculto_grabacion}

    def alternar_oculto_grabacion(self):
        self._oculto_grabacion = not self._oculto_grabacion
        prefs = _leer_prefs()
        prefs["oculto_grabacion"] = self._oculto_grabacion
        _guardar_prefs(prefs)
        return self._aplicar_afinidad()

    # ---------- Controles de ventana ----------
    def cerrar(self):
        try:
            self._ventana.destroy()
            return {"ok": True}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def minimizar(self):
        try:
            hwnd = self._get_hwnd()
            if not hwnd:
                return {"ok": False, "error": "sin hwnd"}
            ctypes.windll.user32.ShowWindow(ctypes.c_void_p(hwnd), 6)
            return {"ok": True}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def alternar_maximizado(self):
        try:
            hwnd = self._get_hwnd()
            if not hwnd:
                return {"ok": False, "error": "sin hwnd"}
            user32 = ctypes.windll.user32
            SW_MAXIMIZE = 3
            SW_RESTORE = 9
            esta_max = user32.IsZoomed(ctypes.c_void_p(hwnd)) != 0
            user32.ShowWindow(ctypes.c_void_p(hwnd), SW_RESTORE if esta_max else SW_MAXIMIZE)
            return {"ok": True, "maximizado": not esta_max}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def esta_maximizado(self):
        try:
            hwnd = self._get_hwnd()
            if not hwnd:
                return False
            return ctypes.windll.user32.IsZoomed(ctypes.c_void_p(hwnd)) != 0
        except Exception:
            return False

    # ---------- Drag nativo ----------
    def _get_hwnd(self):
        if self._hwnd_cache:
            return self._hwnd_cache
        try:
            user32 = ctypes.windll.user32
            pid = os.getpid()
            encontrados = []
            WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)

            def cb(hwnd, _lp):
                p = wintypes.DWORD()
                user32.GetWindowThreadProcessId(hwnd, ctypes.byref(p))
                if p.value != pid or not user32.IsWindowVisible(hwnd):
                    return True
                r = wintypes.RECT()
                user32.GetWindowRect(hwnd, ctypes.byref(r))
                area = max(0, r.right - r.left) * max(0, r.bottom - r.top)
                if area <= 0:
                    return True
                buf = ctypes.create_unicode_buffer(256)
                user32.GetWindowTextW(hwnd, buf, 256)
                coincide = bool(self._titulo) and buf.value == self._titulo
                encontrados.append((coincide, area, hwnd))
                return True

            user32.EnumWindows(WNDENUMPROC(cb), 0)
            if encontrados:
                encontrados.sort(reverse=True)
                coincide, _area, hwnd = encontrados[0]
                if coincide:
                    self._hwnd_cache = hwnd
                return hwnd
        except Exception as e:
            print(f"[window] {_tlog('hwnd', err=e)}", flush=True)
        return None

    def inicio_arrastre(self):
        hwnd = self._get_hwnd()
        if not hwnd:
            return {"ok": False, "error": "sin hwnd"}
        try:
            class RECT(ctypes.Structure):
                _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long),
                            ("right", ctypes.c_long), ("bottom", ctypes.c_long)]
            r = RECT()
            ctypes.windll.user32.GetWindowRect(ctypes.c_void_p(hwnd), ctypes.byref(r))
            return {"ok": True, "x": r.left, "y": r.top}
        except Exception as e:
            return {"ok": False, "error": str(e)}

    def mover_ventana(self, x, y):
        hwnd = self._get_hwnd()
        if not hwnd:
            return {"ok": False}
        try:
            ctypes.windll.user32.SetWindowPos(
                ctypes.c_void_p(hwnd), None, int(x), int(y), 0, 0,
                0x0001 | 0x0004 | 0x0010 | 0x4000,
            )
            return {"ok": True}
        except Exception as e:
            return {"ok": False, "error": str(e)}


# ------------------------------------------------------------------
# Seguridad del servidor local
# ------------------------------------------------------------------
def _host_permitido(host_header):
    """Solo acepta Host loopback y, si viene, el puerto de esta ventana."""
    if not host_header:
        return False
    try:
        partes = urlsplit("//" + host_header)
        hostname = (partes.hostname or "").lower()
        puerto = partes.port
    except ValueError:
        return False
    if hostname not in HOSTS_LOCALES:
        return False
    return puerto in (None, PORT)


def _origen_permitido(origin):
    """Valida Origin/Referer contra el propio origen de la ventana."""
    if not origin:
        return True
    try:
        partes = urlsplit(origin)
        hostname = (partes.hostname or "").lower()
        puerto = partes.port
    except ValueError:
        return False
    if partes.scheme not in ("http", "https"):
        return False
    if hostname not in HOSTS_LOCALES:
        return False
    if puerto is None:
        puerto = 443 if partes.scheme == "https" else 80
    return puerto == PORT


# La ventana no necesita el panel entero: solo estos endpoints. Cualquier
# otra ruta /admin/* se rechaza antes de llegar al proxy.
_ADMIN_RUTAS = (
    ({"GET"}, re.compile(r"^/app/nucleo/i18n\.js$")),
    ({"GET"}, re.compile(r"^/app/conversacion/chat-comun\.js$")),
    # La ventana importa el CSS del panel y i18n carga /lang/<idioma>.js.
    ({"GET"}, re.compile(r"^/css/[A-Za-z0-9_./-]+\.css$")),
    ({"GET"}, re.compile(r"^/lang/[A-Za-z0-9_-]+\.js$")),
    ({"GET"}, re.compile(r"^/api/identidad$")),
    ({"GET"}, re.compile(r"^/api/configuracion$")),
    ({"PUT"}, re.compile(r"^/api/configuracion/[^/]+$")),
    ({"GET"}, re.compile(r"^/api/proveedores$")),
    ({"GET", "POST"}, re.compile(r"^/api/skills$")),
    ({"POST"}, re.compile(r"^/api/skills/importar$")),
    ({"GET"}, re.compile(r"^/api/skills/[^/]+/descargar$")),
    ({"GET", "PUT", "PATCH", "DELETE"}, re.compile(r"^/api/skills/[^/]+$")),
    ({"GET", "PUT"}, re.compile(r"^/api/chat-ajustes$")),
    ({"PUT"}, re.compile(r"^/api/chat-ajustes/prompt_personalizado$")),
    ({"PUT"}, re.compile(r"^/api/chat-ajustes/skills_activadas$")),
    ({"POST"}, re.compile(r"^/api/windows-chat/propagar-config-helper$")),
)


def _admin_permitido(path, method):
    if ".." in path:
        return False
    metodo = (method or "GET").upper()
    return any(
        metodo in metodos and patron.match(path)
        for metodos, patron in _ADMIN_RUTAS
    )


# ------------------------------------------------------------------
# Proxy HTTP
# ------------------------------------------------------------------
def _proxy(target_base, path, method, body, headers_in):
    url = f"{target_base}{path}"
    headers_out = {"Content-Type": "application/json"}
    if headers_in.get("Accept"):
        headers_out["Accept"] = headers_in["Accept"]

    try:
        r = requests.request(
            method,
            url,
            data=body if body else None,
            headers=headers_out,
            timeout=180,
        )
        ct = r.headers.get("Content-Type", "application/json")
        return r.status_code, ct, r.content
    except requests.exceptions.RequestException as e:
        err = json.dumps({"error": f"proxy a {target_base} falló: {e}"}).encode("utf-8")
        return 502, "application/json", err


def _proxy_sse(target_base, path, method, body, headers_in, wfile):
    url = f"{target_base}{path}"
    headers_out = {"Content-Type": "application/json"}
    if headers_in.get("Accept"):
        headers_out["Accept"] = headers_in["Accept"]

    try:
        with requests.request(
            method,
            url,
            data=body if body else None,
            headers=headers_out,
            timeout=180,
            stream=True,
        ) as r:
            for chunk in r.iter_content(chunk_size=None):
                if not chunk:
                    continue
                try:
                    wfile.write(chunk)
                    wfile.flush()
                except (BrokenPipeError, ConnectionResetError):
                    return
    except requests.exceptions.RequestException as e:
        try:
            wfile.write(f"data: {json.dumps({'type':'error','error':str(e)})}\n\n".encode("utf-8"))
            wfile.flush()
        except Exception:
            pass


def _resolver_destino(path, full_path_con_query, method="GET"):
    if path.startswith("/api/chat"):
        base = CHAT_URL
        full_path = path.replace("/api/chat", "/api", 1)
        if "?" in full_path_con_query:
            full_path += "?" + full_path_con_query.split("?", 1)[1]
        return base, full_path

    if path.startswith("/api/archivos"):
        return CHAT_URL, full_path_con_query

    if path.startswith("/vision"):
        base = HELPER_URL
        resto = path[len("/vision"):] or "/"
        if "?" in full_path_con_query:
            resto += "?" + full_path_con_query.split("?", 1)[1]
        return base, resto

    if path.startswith("/admin"):
        resto = path[len("/admin"):] or "/"
        if not _admin_permitido(resto, method):
            return None, None
        base = ADMIN_URL
        if "?" in full_path_con_query:
            resto += "?" + full_path_con_query.split("?", 1)[1]
        return base, resto

    return None, None


# ------------------------------------------------------------------
# Servidor HTTP
# ------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    def _servir_archivo(self, nombre, mime):
        ruta = HERE / nombre
        if not ruta.exists():
            self._responder(404, "text/plain", b"no existe")
            return
        datos = ruta.read_bytes()
        self._responder(200, mime, datos)

    def _responder(self, status, mime, datos):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(datos)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        try:
            self.wfile.write(datos)
        except Exception:
            pass

    def _peticion_permitida(self):
        if not _host_permitido(self.headers.get("Host")):
            return False
        origen = (self.headers.get("Origin") or "").strip()
        if origen and not _origen_permitido(origen):
            return False
        if (self.headers.get("Sec-Fetch-Site") or "").lower() == "cross-site":
            return False
        # Algunos navegadores viejos no mandan Origin en formularios. El
        # Referer cubre ese hueco para los métodos que mutan estado.
        if self.command not in ("GET", "HEAD", "OPTIONS"):
            referer = (self.headers.get("Referer") or "").strip()
            if not origen and referer and not _origen_permitido(referer):
                return False
        return True

    def _cuerpo(self):
        try:
            n = int(self.headers.get("Content-Length", 0))
        except (TypeError, ValueError):
            return None
        if n > MAX_BODY_BYTES:
            self._responder(
                413, "application/json",
                b'{"error":"cuerpo demasiado grande"}',
            )
            return None
        if n <= 0:
            return b""
        return self.rfile.read(n)

    def do_GET(self):
        if not self._peticion_permitida():
            return self._responder(403, "application/json",
                                   b'{"error":"origen no permitido"}')
        path = self.path.split("?", 1)[0]

        if path in ("/", "/ui", "/ui.html"):
            return self._servir_archivo("ui.html", "text/html; charset=utf-8")
        if path == "/styles.css":
            return self._servir_archivo("styles.css", "text/css; charset=utf-8")
        if path == "/window-helpers.js":
            return self._servir_archivo("window-helpers.js", "application/javascript; charset=utf-8")
        if path == "/chat-core.js":
            return self._servir_archivo("chat-core.js", "application/javascript; charset=utf-8")
        if path == "/ui-bootstrap.js":
            return self._servir_archivo("ui-bootstrap.js", "application/javascript; charset=utf-8")
        if path == "/js/marked.min.js":
            return self._servir_archivo("js/marked.min.js", "application/javascript; charset=utf-8")
        if path == "/js/purify.min.js":
            return self._servir_archivo("js/purify.min.js", "application/javascript; charset=utf-8")
        if path == "/health":
            return self._responder(200, "application/json", b'{"ok":true}')

        base, full_path = _resolver_destino(path, self.path, "GET")
        if base is None:
            return self._responder(404, "application/json",
                                   b'{"error":"ruta desconocida"}')

        status, mime, datos = _proxy(base, full_path, "GET", b"", self.headers)
        self._responder(status, mime, datos)

    def do_POST(self):
        if not self._peticion_permitida():
            return self._responder(403, "application/json",
                                   b'{"error":"origen no permitido"}')
        path = self.path.split("?", 1)[0]

        if path == "/enfocar":
            try:
                hwnd = self.server.api_ref._get_hwnd() if hasattr(self.server, "api_ref") else None
                if hwnd:
                    user32 = ctypes.windll.user32
                    SW_RESTORE = 9
                    user32.ShowWindow(ctypes.c_void_p(hwnd), SW_RESTORE)
                    user32.SetForegroundWindow(ctypes.c_void_p(hwnd))
                return self._responder(200, "application/json", b'{"ok":true}')
            except Exception as e:
                return self._responder(500, "application/json",
                                       json.dumps({"ok": False, "error": str(e)}).encode("utf-8"))

        self._proxy_con_body()

    def do_PUT(self):
        if not self._peticion_permitida():
            return self._responder(403, "application/json",
                                   b'{"error":"origen no permitido"}')
        self._proxy_con_body()

    def do_PATCH(self):
        if not self._peticion_permitida():
            return self._responder(403, "application/json",
                                   b'{"error":"origen no permitido"}')
        self._proxy_con_body()

    def do_DELETE(self):
        if not self._peticion_permitida():
            return self._responder(403, "application/json",
                                   b'{"error":"origen no permitido"}')
        self._proxy_con_body()

    def _proxy_con_body(self):
        path = self.path.split("?", 1)[0]
        body = self._cuerpo()
        if body is None:
            return

        base, full_path = _resolver_destino(path, self.path, self.command)
        if base is None:
            return self._responder(404, "application/json",
                                   b'{"error":"ruta desconocida"}')

        acepta = (self.headers.get("Accept") or "").lower()
        es_sse_pedido = "text/event-stream" in acepta

        if es_sse_pedido:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "keep-alive")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            _proxy_sse(base, full_path, self.command, body, self.headers, self.wfile)
            return

        status, mime, datos = _proxy(base, full_path, self.command, body, self.headers)
        self._responder(status, mime, datos)

    def log_message(self, fmt, *args):
        return


# ------------------------------------------------------------------
# Main
# ------------------------------------------------------------------
def main():
    _cargar_idioma()
    parser = argparse.ArgumentParser()
    parser.add_argument("--chat-id", type=int, default=None)
    args = parser.parse_args()

    chat_id = args.chat_id

    api = Api()

    def _servidor_con_ref():
        srv = ThreadingHTTPServer((HOST, PORT), Handler)
        srv.api_ref = api
        srv.serve_forever()

    threading.Thread(target=_servidor_con_ref, daemon=True).start()
    time.sleep(0.3)

    url = f"http://{HOST}:{PORT}/ui"
    if chat_id:
        url += f"?chatId={chat_id}"

    titulo_ventana = _cargar_titulo_ventana()
    print(f"[window] {_tlog('titulo', valor=titulo_ventana)}", flush=True)

    ventana = webview.create_window(
        titulo_ventana,         
        url=url,
        width=1100,
        height=760,
        min_size=(720, 480),
        frameless=True,
        easy_drag=False,
        resizable=True,
        text_select=True,
        js_api=api,
    )
    api._ventana = ventana
    api._titulo = titulo_ventana          

    webview.start()
    # webview.start(debug=True)


if __name__ == "__main__":
    main()
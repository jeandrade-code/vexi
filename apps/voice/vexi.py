import io
import wave
import subprocess
import os
import sys
import time
import threading
import atexit
import http.server
import socketserver
import json
import base64
import tempfile
import re
from collections import deque
import unicodedata
import sqlite3

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', line_buffering=True, write_through=True)
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', line_buffering=True, write_through=True)

import numpy as np
import sounddevice as sd
import torch
import requests
from piper import PiperVoice
from openwakeword.model import Model as WakeWordModel
from silero_vad import load_silero_vad
from faster_whisper import WhisperModel

_DIRECTORIO = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, _DIRECTORIO)
sys.path.insert(0, os.path.abspath(os.path.join(_DIRECTORIO, "..", "..")))
import rutas  # noqa: E402
# Guardias puras anti-bucle: viven aparte para poder probarlas sin cargar
# Whisper, Piper ni abrir el micrófono.
from audio_guardias import (  # noqa: E402
    DetectorBargeIn,
    VentanaEco,
    normalizar_texto,
    es_respuesta_propia as _es_respuesta_propia,
    es_eco as _es_eco,
)
from tts_control import ControlTTS  # noqa: E402
from isla_voz import IslaVoz  # noqa: E402
from respuesta_voz import (  # noqa: E402
    detalle_error_http,
    es_silencio,
    hay_pregunta_pendiente,
    limpiar_para_voz,
    mensaje as mensaje_voz,
)
# Python 3.13 no resuelve objetos pathlib.Path dentro de sys.path:
# insertar rutas.DB_DIR directamente hacía que 'db_config' no se encontrara
# aunque el archivo existiera. Convertir a str lo hace portable.
sys.path.insert(0, str(rutas.DB_DIR))
from db_config import cargar_configuracion, voz_activa, frases_alucinadas, frases_salida_voz  # noqa: E402

os.system('')

# El panel lee la salida de este proceso desde un archivo, no desde una
# terminal: los escapes de color no se interpretan y ensucian el registro.
# En una consola interactiva se mantienen; NO_COLOR los desactiva también.
_USAR_COLOR = sys.stdout.isatty() and not os.environ.get("NO_COLOR")


class Colores:
    VERDE = '\033[92m' if _USAR_COLOR else ''
    AMARILLO = '\033[93m' if _USAR_COLOR else ''
    CYAN = '\033[96m' if _USAR_COLOR else ''
    ROJO = '\033[91m' if _USAR_COLOR else ''
    BLANCO = '\033[97m' if _USAR_COLOR else ''
    RESET = '\033[0m' if _USAR_COLOR else ''
    NEGRITA = '\033[1m' if _USAR_COLOR else ''

# ============================================================
# CONFIGURACIÓN
# ============================================================
CFG = cargar_configuracion()
IDIOMA_VOZ = str(CFG.get("IDIOMA") or "es")

# La isla se crea dentro de este proceso: no hay segunda ventana, ni otro
# ejecutable, ni entrada nueva en la barra de tareas. Si Tkinter no está
# disponible, `emitir()` queda inerte y la voz sigue igual.
isla = IslaVoz()
isla.iniciar()


def cfg_actual():
    """Configuración vigente: el panel puede cambiarla sin reiniciar Vexi."""
    try:
        return cargar_configuracion()
    except Exception:
        return CFG


def idioma_voz_actual():
    return str(cfg_actual().get("IDIOMA") or IDIOMA_VOZ)


def idioma_transcripcion_actual():
    return str(cfg_actual().get("WHISPER_LANGUAGE") or idioma_voz_actual())


def cfg_num(clave, default, convertir=float):
    """Valor numérico de la BD con default seguro si está vacío o corrupto."""
    valor = CFG.get(clave)
    if valor is None or valor == "":
        return default
    try:
        return convertir(valor)
    except (TypeError, ValueError, OverflowError):
        print(f"{Colores.AMARILLO}[config] {clave} inválido; uso {default}.{Colores.RESET}")
        return default


def cfg_bool(clave, default=False):
    """Booleano de la BD aceptando las variantes que guarda el panel.

    `bool("0")` es True en Python: sin esta normalización, poner
    REARMAR_SOLO_CON_WAKEWORD=0 seguía activando la escucha multi-turno.
    """
    valor = CFG.get(clave)
    if valor is None or valor == "":
        return default
    return str(valor).strip().lower() in ("1", "true", "on", "si", "sí", "yes")


# ------------------------------------------------------------
# MICRÓFONO ELEGIDO EN EL PANEL
# ------------------------------------------------------------
def _limpiar_nombre_dispositivo(valor):
    """Igual limpieza que listar_microfonos.py: nulos y caracteres de control."""
    return "".join(ch for ch in str(valor or "") if ch.isprintable()).strip()


def dispositivo_entrada():
    """Índice del micrófono configurado; None = predeterminado de Windows.

    Guardamos "nombre|hostapi", no el índice: el orden cambia al conectar o
    desconectar hardware y un mismo nombre puede repetirse entre APIs de
    audio. La resolución es en caliente: un cambio desde Ajustes generales no
    exige reiniciar Vexi.
    """
    try:
        elegido = str(cfg_actual().get("MICROFONO") or "default").strip()
    except Exception:
        elegido = "default"
    if not elegido or elegido.lower() == "default":
        return None

    nombre, separador, api_texto = elegido.rpartition("|")
    if not separador:
        nombre, hostapi = elegido, None
    else:
        try:
            hostapi = int(api_texto)
        except ValueError:
            hostapi = None
    nombre = _limpiar_nombre_dispositivo(nombre)

    try:
        dispositivos = sd.query_devices()
    except Exception as exc:
        print(f"{Colores.AMARILLO}[Audio] No se pudieron listar micrófonos: {exc}. "
              f"Uso el predeterminado.{Colores.RESET}")
        return None

    def coincide(info):
        if int(info.get("max_input_channels") or 0) <= 0:
            return False
        if hostapi is not None and int(info.get("hostapi") or 0) != hostapi:
            return False
        return True

    for indice, info in enumerate(dispositivos):
        if coincide(info) and _limpiar_nombre_dispositivo(info.get("name")) == nombre:
            return indice
    # Windows puede añadir sufijos al nombre; buscamos también por substring.
    for indice, info in enumerate(dispositivos):
        if coincide(info) and nombre.lower() in _limpiar_nombre_dispositivo(info.get("name")).lower():
            return indice
    print(f"{Colores.AMARILLO}[Audio] Micrófono '{nombre}' no disponible; "
          f"uso el predeterminado de Windows.{Colores.RESET}")
    return None


def abrir_input(**kwargs):
    """Abre el micrófono elegido y cae al predeterminado si falla."""
    elegido = dispositivo_entrada()
    if elegido is not None:
        try:
            return sd.InputStream(device=elegido, **kwargs)
        except Exception as exc:
            print(f"{Colores.AMARILLO}[Audio] No se pudo abrir '{elegido}': {exc}. "
                  f"Uso el predeterminado.{Colores.RESET}")
    return sd.InputStream(**kwargs)

# ------------------------------------------------------------
# Nombre dinámico del asistente
# ------------------------------------------------------------
# Fuentes, en orden:
#   1. wakewords.nombre (display name editable, ej: "Vexi", "Computer")
#   2. Deriva de WAKEWORD_ACTIVA quitando "hey_"/"oye_"/etc.
#   3. Fallback "Vexi"
def obtener_nombre_asistente():
    try:
        wakeword = CFG.get("WAKEWORD_ACTIVA", "") or ""
        if not wakeword:
            return "Vexi"
        # 1. Buscar display name en wakewords
        try:
            conn = sqlite3.connect(rutas.DB_PATH)
            try:
                row = conn.execute(
                    "SELECT nombre FROM wakewords WHERE frase_config = ?",
                    (wakeword,)
                ).fetchone()
                if row and row[0] and str(row[0]).strip():
                    return str(row[0]).strip()
            finally:
                conn.close()
        except Exception:
            pass
        # 2. Derivar del wakeword (acepta "_" y " ")
        limpio = re.sub(r"^(hey|oye|ok|okay|hi|hello|ey|hola)[\s_]+", "", wakeword, flags=re.IGNORECASE)
        limpio = limpio.replace("_", " ").strip()
        if not limpio:
            return "Vexi"
        return " ".join(p.capitalize() for p in limpio.split())
    except Exception:
        return "Vexi"

NOMBRE_ASISTENTE = obtener_nombre_asistente()

# ------------------------------------------------------------
# Helper: resolver el script del motor (vexi.js)
# ------------------------------------------------------------
# Acepta VEXI_AI_* desde la config.
# Si el config apunta a "jarvis.js" pero el archivo ya fue
# renombrado a "vexi.js" (o viceversa), lo resuelve solo.
def _resolver_script_ai():
    dir_val = CFG.get("VEXI_AI_DIR") or "apps/engine"
    js_val = CFG.get("VEXI_AI_JS") or "vexi.js"
    vdir = rutas.resolver_ruta(dir_val)
    js_path = os.path.join(vdir, js_val)
    if not os.path.exists(js_path):
        if js_val == "jarvis.js" and os.path.exists(os.path.join(vdir, "vexi.js")):
            js_val = "vexi.js"
        elif js_val == "vexi.js" and os.path.exists(os.path.join(vdir, "jarvis.js")):
            js_val = "jarvis.js"
    return vdir, os.path.join(vdir, js_val)

VEXI_AI_DIR, VEXI_AI_JS = _resolver_script_ai()
VEXI_AI_PORT = int(CFG.get("VEXI_AI_PORT") or rutas.PUERTOS["VEXI_AI_PORT"])
# La URL guardada en la BD manda; si no existe la fila, se deriva del puerto
# editable. Antes se usaba siempre rutas.URLS y el cambio de puerto/URL en el
# panel no llegaba a este proceso.
VEXI_AI_URL_BASE = str(
    CFG.get("VEXI_AI_URL") or rutas.url_local(VEXI_AI_PORT)
).rstrip("/")

# ============================================================
# CONTROL Y LIMPIEZA DE SUBPROCESOS
# ============================================================
vexi_ai_process = None
cerebro_process = None

def limpiar_subprocesos():
    global vexi_ai_process, cerebro_process
    try:
        if vexi_ai_process and vexi_ai_process.poll() is None:
            vexi_ai_process.terminate()
        if cerebro_process and cerebro_process.poll() is None:
            cerebro_process.terminate()
    except Exception:
        pass

atexit.register(limpiar_subprocesos)

# ============================================================
# SANITIZACIÓN Y GESTIÓN DE DISPOSITIVOS DE AUDIO
# ============================================================
def sanitizar_dispositivos_audio():
    try:
        input_dev = sd.query_devices(kind='input')
        output_dev = sd.query_devices(kind='output')
        print(f"{Colores.CYAN}[Audio Init] Entradas activa: '{input_dev['name']}' ({int(input_dev['default_samplerate'])} Hz){Colores.RESET}")
        print(f"{Colores.CYAN}[Audio Init] Salida activa:  '{output_dev['name']}' ({int(output_dev['default_samplerate'])} Hz){Colores.RESET}")
        sd.stop()
        return input_dev['index'], output_dev['index']
    except Exception as e:
        print(f"{Colores.ROJO}[!] Error al validar dispositivos de audio: {e}{Colores.RESET}")
        return None, None

# ============================================================
# CONTROL DE ESTADO DE REPRODUCCIÓN (BARGE-IN)
# ============================================================
# Un solo objeto dueño del flag, del hilo y del evento de parada. Antes
# había tres globales sueltos y dos `hablar()` seguidos podían solapar
# audios: el segundo limpiaba la orden de parada del primero y `hilo_voz`
# apuntaba sólo al último. `ControlTTS` serializa y usa generaciones.
_stream_salida_actual = None
tts = ControlTTS()

def detener_reproduccion_actual():
    """Pide cortar la reproducción actual, sin bajar el flag a mano."""
    tts.pedir_detencion()
    if tts.hablando:
        print(f"\n{Colores.ROJO}{Colores.NEGRITA}[Barge-in] ⏹ Reproducción de voz interrumpida por el usuario.{Colores.RESET}")

# ============================================================
# FIX-BARGEIN: BUFFER DE REFERENCIA + AEC POR CORRELACIÓN
# ============================================================
_REF_BUFFER_SEGUNDOS = 4
_ref_playback = np.zeros(16000 * _REF_BUFFER_SEGUNDOS, dtype=np.float32)
_ref_pos = 0
_ref_lock = threading.Lock()
_ref_ultimo_escritura = 0.0

_BARGEIN_CHUNK = 1024
# Más exigente que la correlación de grabación: si el usuario habla encima
# del parlante (double-talk), la correlación baja y debe contar como voz.
_BARGEIN_ECO_CORRELACION_MIN = 0.75
_ECO_ENERGIA_MIN = 0.015

# Estos tres se ajustan desde la configuración (ver más abajo). Los valores
# de aquí son sólo el respaldo seguro.
_BARGEIN_FRAMES_NECESARIOS = 8
_BARGEIN_ENERGIA_MIN = 0.03
_BARGEIN_VAD_MIN = 0.55



def _ref_reset():
    global _ref_pos
    with _ref_lock:
        _ref_playback.fill(0.0)
        _ref_pos = 0


def _ref_escribir(chunk):
    global _ref_pos, _ref_ultimo_escritura
    if chunk is None or len(chunk) == 0:
        return
    _ref_ultimo_escritura = time.time()
    chunk = np.asarray(chunk, dtype=np.float32).flatten()
    n = len(chunk)
    with _ref_lock:
        cap = len(_ref_playback)
        if n >= cap:
            _ref_playback[:] = chunk[-cap:]
            _ref_pos = 0
            return
        end = (_ref_pos + n) % cap
        if end > _ref_pos:
            _ref_playback[_ref_pos:end] = chunk
        else:
            _ref_playback[_ref_pos:] = chunk[:cap - _ref_pos]
            _ref_playback[:end] = chunk[cap - _ref_pos:]
        _ref_pos = end


def _ref_leer(n, delay=0):
    with _ref_lock:
        cap = len(_ref_playback)
        if n > cap:
            return np.zeros(n, dtype=np.float32)
        end = (_ref_pos - delay) % cap
        if end >= n:
            return _ref_playback[end - n:end].copy()
        else:
            return np.concatenate([
                _ref_playback[-(n - end):],
                _ref_playback[:end],
            ]).copy()


def _en_guarda_eco():
    """¿Estamos todavía dentro del margen posterior a la reproducción?"""
    return tts.en_guarda(ECO_GUARDA_SEGUNDOS)


def es_eco(audio, corr_min=None):
    """¿Este pedazo de micrófono es en realidad la voz de Vexi?

    Compara contra el buffer de referencia en todos los retardos posibles
    (resolución de una muestra). Un altavoz Bluetooth / Echo Dot introduce
    latencia acústica que el viejo cálculo de un solo retardo (64 ms) no
    alcanzaba: el eco parecía "voz del usuario" y se disparaba el bucle. La
    lógica pura está en `audio_guardias.py` para poder probarla sin abrir el
    micrófono.

    `audio` debe ser una ventana de 128 ms (ver `VentanaEco`). Con bloques
    de 64 ms dos vocales distintas pueden correlacionar alto por azar y la
    voz del usuario se descartaría como eco.
    """
    ahora = time.time()
    if not _ref_ultimo_escritura:
        return False
    edad = ahora - _ref_ultimo_escritura
    # Mientras Vexi habla la referencia siempre es válida. Cuando calla, sólo
    # la cola de reverberación puede confundirse con eco: pasado ese margen,
    # comparar contra audio viejo sólo produce falsos positivos con la voz
    # del usuario (y haría que se descartaran trozos de su orden).
    limite = _REF_BUFFER_SEGUNDOS if tts.hablando else max(ECO_GUARDA_SEGUNDOS, 0.3)
    if edad > limite:
        return False
    return _es_eco(
        audio,
        lambda n, retardo: _ref_leer(n, delay=retardo),
        retardo_max_ms=ECO_RETARDO_MAX_MS,
        corr_min=ECO_CORRELACION_MIN if corr_min is None else corr_min,
        energia_min=_ECO_ENERGIA_MIN,
    )


def _thread_bargein(generacion, fin):
    """Corta la reproducción cuando el usuario habla por encima de Vexi.

    Importante: este hilo YA NO guarda audio para procesarlo como orden.
    Antes lo hacía y ese audio (muchas veces el propio eco de Vexi) se
    enviaba al cerebro como si fuera una frase del usuario. Ahora sólo
    intercepta; la orden siempre empieza con el wakeword y se graba con
    `grabar_orden()`.

    La generación evita que un detector viejo corte una respuesta nueva,
    y `fin` permite esperar a que el micrófono se cierre antes del siguiente
    turno (un `join(timeout=2)` podía dejarlo abierto y pisar la grabación).
    """
    detector = DetectorBargeIn(
        frames_necesarios=_BARGEIN_FRAMES_NECESARIOS,
        energia_min=_BARGEIN_ENERGIA_MIN,
        vad_min=_BARGEIN_VAD_MIN,
    )
    # El eco se mide sobre 128 ms, no sobre los 64 ms del bloque: con 64 ms
    # dos vocales distintas pueden parecerse y la voz del usuario quedaría
    # descartada como si fuera el parlante.
    ventana_eco = VentanaEco()

    try:
        if tts.debe_cortar(generacion):
            return
        _reset_vad(vad_bargein)
        with abrir_input(samplerate=16000, channels=1, dtype="int16",
                         blocksize=_BARGEIN_CHUNK) as stream:
            while tts.hablando and not tts.debe_cortar(generacion):
                chunk, _ = stream.read(_BARGEIN_CHUNK)
                audio = chunk[:, 0].astype(np.float32) / 32768.0

                # Eco de nuestra propia voz: nunca cuenta como interrupción.
                # Para barge-in usamos una correlación más exigente que la de
                # grabación: así una voz mezclada con el eco (double-talk)
                # sigue contando como usuario.
                if es_eco(ventana_eco.agregar(audio),
                          corr_min=_BARGEIN_ECO_CORRELACION_MIN):
                    # No borrar toda la evidencia: en double-talk el eco
                    # fuerte vuelve a correlacionar alto en algunas tramas.
                    detector.penalizar(1)
                    continue

                energia = float(np.sqrt(np.mean(audio ** 2)))
                prob_vad = _prob_vad(vad_bargein, audio)
                if detector.observar(energia, prob_vad):
                    print(f"\n{Colores.AMARILLO}{Colores.NEGRITA}[Barge-in] "
                          f"Voz del usuario detectada "
                          f"(energia={energia:.3f}, vad={prob_vad:.2f}). "
                          f"Cortando a {NOMBRE_ASISTENTE}.{Colores.RESET}")
                    detener_reproduccion_actual()
                    break

    except Exception as e:
        print(f"{Colores.ROJO}[Barge-in] Error: {e}{Colores.RESET}")
    finally:
        fin.set()


# ============================================================
# SEÑALES SONORAS (BEEPS)
# ============================================================
def _info_dispositivo_salida():
    try:
        info = sd.query_devices(kind="output")
        return info["name"], int(info["default_samplerate"])
    except Exception as e:
        print(f"{Colores.AMARILLO}[!] No se pudo consultar el dispositivo de salida: {e}{Colores.RESET}")
        return "default del sistema", 44100

_cache_dispositivo_beep = {"rate": 44100, "nombre": None, "ts": 0.0}
_CACHE_DISPOSITIVO_TTL_SEGUNDOS = 30

def _dispositivo_beep_cacheado():
    ahora = time.time()
    if (ahora - _cache_dispositivo_beep["ts"]) < _CACHE_DISPOSITIVO_TTL_SEGUNDOS and _cache_dispositivo_beep["ts"] != 0.0:
        return _cache_dispositivo_beep["rate"], _cache_dispositivo_beep["nombre"]
    nombre, rate = _info_dispositivo_salida()
    _cache_dispositivo_beep.update(rate=rate, nombre=nombre, ts=ahora)
    return rate, nombre

_ultimo_nombre_beep_logueado = None

def _tono(frecuencia, duracion_ms, volumen=0.3):
    global _ultimo_nombre_beep_logueado
    sample_rate, nombre_actual = _dispositivo_beep_cacheado()
    if nombre_actual != _ultimo_nombre_beep_logueado:
        print(f"{Colores.CYAN}[i] Beep saliendo por '{nombre_actual}' a {sample_rate} Hz.{Colores.RESET}")
        _ultimo_nombre_beep_logueado = nombre_actual
    t = np.linspace(0, duracion_ms / 1000, int(sample_rate * duracion_ms / 1000), False)
    onda = (np.sin(2 * np.pi * frecuencia * t) * volumen).astype(np.float32)
    sd.play(onda, samplerate=sample_rate, blocking=True)

def play_beep_activado():
    try: _tono(1200, 300, volumen=0.2)
    except Exception as e: print(f"{Colores.AMARILLO}[!] Beep activación: {e}{Colores.RESET}")

def play_beep_activado_async():
    threading.Thread(target=play_beep_activado, daemon=True).start()

def play_beep_desactivado():
    try: _tono(800, 100)
    except Exception as e: print(f"{Colores.AMARILLO}[!] Beep desactivación: {e}{Colores.RESET}")

# ---------------- CONFIGURACIÓN RESTANTE ----------------
RATE = int(cfg_num("RATE", 16000, int))
WAKEWORD_CHUNK = int(cfg_num("WAKEWORD_CHUNK", 1280, int))
VAD_CHUNK = int(cfg_num("VAD_CHUNK", 512, int))
WAKEWORD_THRESHOLD = min(1.0, max(0.0, cfg_num("WAKEWORD_THRESHOLD", 0.1)))
VAD_THRESHOLD = min(1.0, max(0.0, cfg_num("VAD_THRESHOLD", 0.3)))
COOLDOWN_SEGUNDOS = max(0.0, cfg_num("COOLDOWN_SEGUNDOS", 3.0))
SILENCIO_MAX_SEGUNDOS = max(0.3, cfg_num("SILENCIO_MAX_SEGUNDOS", 1.5))
GRABACION_MAX_SEGUNDOS = max(1.0, cfg_num("GRABACION_MAX_SEGUNDOS", 15.0))
ESCUCHA_ACTIVA_SEGUNDOS = max(1.0, cfg_num("ESCUCHA_ACTIVA_SEGUNDOS", 15.0))
# Cuánto esperamos a que el usuario empiece a hablar después del wakeword.
# Antes el silencio se contaba desde el primer chunk: una pausa de 1.5 s
# antes de la orden cerraba la grabación y la orden se perdía.
ESPERA_VOZ_MAX_SEGUNDOS = max(1.0, cfg_num("ESPERA_VOZ_MAX_SEGUNDOS", 6.0))

# ------------------------------------------------------------
# ANTES DE HABLAR / DESPUÉS DE HABLAR
# ------------------------------------------------------------
# El problema que estamos corrigiendo: el parlante suena, el micrófono
# vuelve a captar esa misma respuesta y el clasificador la toma como una
# orden nueva. Esto produce el típico "se pisa los talones" en bucle.
#
# Reglas nuevas:
#   1. Después de una orden SIEMPRE volvemos a esperar el wakeword. No
#      existe una "escucha activa" permanente salvo que se active a mano.
#   2. Mientras Vexi habla (y unos instantes después) el audio del micro
#      se compara con lo que se está reproduciendo: si coincide, se
#      descarta como eco.
#   3. Si aún así algo llega a transcribirse, se compara con las últimas
#      respuestas dichas y se descarta cuando es prácticamente igual.
REARMAR_SOLO_CON_WAKEWORD = cfg_bool("REARMAR_SOLO_CON_WAKEWORD", True)
ECO_GUARDA_SEGUNDOS = min(5.0, max(0.0, cfg_num("ECO_GUARDA_SEGUNDOS", 0.6)))
ECO_CORRELACION_MIN = min(1.0, max(0.0, cfg_num("ECO_CORRELACION_MIN", 0.70)))
# 800 ms cubre altavoces Bluetooth/Echo Dot; antes 400 ms dejaba fuera
# parte del eco y el detector lo confundía con voz del usuario.
ECO_RETARDO_MAX_MS = min(2000, max(0, int(cfg_num("ECO_RETARDO_MAX_MS", 800, int))))

# Barge-in: interrumpir a Vexi hablando encima. Es opcional; si sigue
# cortando respuestas en un equipo ruidoso se puede desactivar y usar
# sólo el wakeword para interrumpir.
BARGEIN_ACTIVO = cfg_bool("BARGEIN_ACTIVO", True)
_BARGEIN_FRAMES_NECESARIOS = max(1, int(cfg_num("BARGEIN_FRAMES", 8, int)))
_BARGEIN_ENERGIA_MIN = min(1.0, max(0.0, cfg_num("BARGEIN_ENERGIA_MIN", 0.03)))
_BARGEIN_VAD_MIN = min(1.0, max(0.0, cfg_num("BARGEIN_VAD_THRESHOLD", 0.55)))

CEREBRO_URL = str(CFG.get("CEREBRO_URL") or rutas.URLS["CEREBRO_URL"])
CEREBRO_URL_BASE = CEREBRO_URL.replace("/orden", "").rstrip("/")
CEREBRO_TIMEOUT = cfg_num("CEREBRO_TIMEOUT", 45.0)
WHISPER_DEVICE = str(CFG.get("WHISPER_DEVICE") or "cuda")
WHISPER_COMPUTE_TYPE = str(CFG.get("WHISPER_COMPUTE_TYPE") or "float16")
WHISPER_MODEL = str(CFG.get("WHISPER_MODEL") or "large-v3-turbo")
WHISPER_LANGUAGE = str(CFG.get("WHISPER_LANGUAGE") or IDIOMA_VOZ)
CEREBRO_DIR = rutas.resolver_ruta(str(CFG.get("CEREBRO_DIR") or "private/brain"))
CEREBRO_JS = os.path.join(CEREBRO_DIR, str(CFG.get("CEREBRO_JS") or "cerebro.js"))

VOICE_PATH = rutas.resolver_ruta(voz_activa())
if not VOICE_PATH:
    raise RuntimeError("No hay ninguna voz marcada como 'activa' en la base de datos.")

FRASES_ALUCINADAS = frases_alucinadas()
FRASES_SALIDA_VOZ = frases_salida_voz()
print(f"{Colores.CYAN}[i] Frases de salida de voz cargadas: {len(FRASES_SALIDA_VOZ)}{Colores.RESET}")

# ---------------- VOZ (Piper TTS) ASÍNCRONA ----------------
tts_voice = PiperVoice.load(VOICE_PATH)

def _proceso_sintesis_y_reproduccion(texto, generacion):
    global _stream_salida_actual
    try:
        # Si nos cancelaron mientras Piper sintetizaba, ni abrimos el
        # altavoz. La generación evita que un hilo viejo suene encima del
        # nuevo aunque `preparar()` haya tenido que forzar la espera.
        if tts.debe_cortar(generacion):
            return

        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as wav_file:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(tts_voice.config.sample_rate)
            for audio_chunk in tts_voice.synthesize(texto):
                # Piper tarda varios segundos en frases largas: si el usuario
                # interrumpe, dejamos de consumir el generador enseguida.
                if tts.debe_cortar(generacion):
                    return
                wav_file.writeframes(audio_chunk.audio_int16_bytes)
        buffer.seek(0)

        with wave.open(buffer, "rb") as wav_read:
            sample_rate = wav_read.getframerate()
            audio_data = wav_read.readframes(wav_read.getnframes())
            audio_np = np.frombuffer(audio_data, dtype=np.int16).astype(np.float32) / 32768.0

        if tts.debe_cortar(generacion):
            return

        sd.stop()
        _ref_reset()
        fin_bargein = threading.Event()
        hilo_bargein = None
        if BARGEIN_ACTIVO:
            hilo_bargein = threading.Thread(
                target=_thread_bargein, args=(generacion, fin_bargein), daemon=True
            )
            hilo_bargein.start()

        with sd.OutputStream(samplerate=sample_rate, channels=1, dtype='float32') as stream:
            _stream_salida_actual = stream

            # Trozos de 1024 muestras: el nivel real de salida llega a la isla
            # a ritmo suficiente para que la forma de onda no dé saltos, sin
            # crear tareas ni procesos adicionales.
            tamano_trozo = 1024
            total = len(audio_np)
            i = 0
            while i < total:
                if tts.debe_cortar(generacion):
                    print(f"{Colores.AMARILLO}[Barge-in] Escritura de audio detenida en sample {i}/{total}.{Colores.RESET}")
                    break
                trozo = audio_np[i:i + tamano_trozo]
                stream.write(trozo)
                _ref_escribir(trozo)
                rms_salida = float(np.sqrt(np.mean(np.square(trozo))))
                isla.emitir("hablando", nivel=min(1.0, rms_salida * 8.0))
                i += tamano_trozo

        # Cerramos el stream de salida antes de soltar el micrófono. Pedir la
        # parada despierta al detector (está esperando en `stream.read`) y
        # `fin` confirma que cerró su InputStream: así no queda abierto al
        # empezar la siguiente grabación, aunque Piper tarde más de 2 s.
        tts.pedir_detencion()
        if hilo_bargein is not None:
            fin_bargein.wait(timeout=1.0)

    except Exception as e:
        print(f"{Colores.ROJO}[X] Error durante la reproducción de voz: {e}{Colores.RESET}")
    finally:
        # Un hilo cancelado no debe apagar el altavoz ni la guarda de eco
        # de una respuesta más nueva.
        if tts.es_actual(generacion):
            _stream_salida_actual = None
            try: sd.stop()
            except Exception: pass
        tts.finalizar(generacion)
        # La isla baja cuando la frase termina. Si el cerebro pidió otro
        # turno, o el usuario interrumpió con el wakeword, el siguiente
        # estado ya es «escuchando»: no apagamos y encendemos a la vez.
        if tts.es_actual(generacion):
            if esperando_respuesta or wakeword_detectado:
                isla.emitir("escuchando", idioma=idioma_voz_actual())
            else:
                isla.ocultar()


ULTIMAS_RESPUESTAS = deque(maxlen=4)

# El cerebro respondió con una pregunta (memoria, contacto, etc.). Sólo en
# ese caso abrimos el micrófono sin wakeword para oír la respuesta; en
# cuanto la frase ya no pide un dato volvemos a escuchar "Vexi".
esperando_respuesta = False


def registrar_respuesta(texto):
    norm = normalizar_texto(texto)
    if norm and norm not in ULTIMAS_RESPUESTAS:
        ULTIMAS_RESPUESTAS.append(norm)


def es_respuesta_propia(texto):
    """¿La transcripción es (casi) literalmente algo que acabamos de decir?"""
    return _es_respuesta_propia(texto, ULTIMAS_RESPUESTAS)


def hablar(texto):
    if not texto:
        return
    registrar_respuesta(texto)
    # La misma limpieza que el panel (private/admin/lib/text.js): sin esto,
    # Piper leía en voz alta asteriscos, corchetes y bloques de código.
    texto = limpiar_para_voz(texto, idioma_voz_actual())
    if not texto:
        return
    # Preparar cancela y espera a la reproducción anterior. Sin esto, dos
    # respuestas seguidas podían hablar al mismo tiempo y el evento de
    # parada de la primera se limpiaba solo.
    generacion = tts.preparar()
    isla.emitir("hablando", idioma=idioma_voz_actual())
    print(f"{Colores.CYAN}{Colores.NEGRITA}{NOMBRE_ASISTENTE} dice:{Colores.RESET} \"{texto}\"")
    hilo = threading.Thread(
        target=_proceso_sintesis_y_reproduccion,
        args=(texto, generacion),
        daemon=True
    )
    hilo.start()
    tts.registrar_hilo(hilo)

# ---------------- WARMUP DEL CLASIFICADOR ----------------
def _warmup_clasificador():
    listo = False
    for _ in range(60):
        try:
            r = requests.get(CEREBRO_URL_BASE + "/", timeout=2)
            if r.status_code == 200:
                listo = True
                break
        except requests.exceptions.RequestException:
            pass
        time.sleep(0.5)

    if not listo:
        print(f"{Colores.AMARILLO}[Warmup] Cerebro no respondió a tiempo.{Colores.RESET}")
        return

    t0 = time.time()
    try:
        r = requests.post(CEREBRO_URL, json={"text": "hola"}, timeout=60)
        ms = int((time.time() - t0) * 1000)
        if r.status_code == 200:
            data = r.json()
            print(f"{Colores.VERDE}[Warmup] Clasificador precalentado en "
                  f"{ms}ms (acción={data.get('accion')}).{Colores.RESET}")
        else:
            print(f"{Colores.AMARILLO}[Warmup] Cerebro devolvió {r.status_code} tras {ms}ms.{Colores.RESET}")
    except requests.exceptions.RequestException as e:
        ms = int((time.time() - t0) * 1000)
        print(f"{Colores.AMARILLO}[Warmup] No pude precalentar tras {ms}ms: {e}{Colores.RESET}")

# ---------------- CARGA DE MODELOS ----------------
print(f"\n{Colores.CYAN}{Colores.NEGRITA}===================================================={Colores.RESET}")
print(f"{Colores.CYAN}{Colores.NEGRITA}          VEXI VOICE SYSTEM — INICIANDO          {Colores.RESET}")
print(f"{Colores.CYAN}{Colores.NEGRITA}===================================================={Colores.RESET}\n")

sanitizar_dispositivos_audio()

startupinfo = subprocess.STARTUPINFO()
startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
startupinfo.wShowWindow = 0

# ============================================================
# CORE (cerebro + vexIA): reusar si ya están corriendo,
# arrancarlos solo si no hay nada.
# ============================================================
def _esta_vivo(url, timeout=2):
    try:
        r = requests.get(url, timeout=timeout)
        return r.status_code == 200
    except Exception:
        return False

def asegurar_core():
    cerebro_ok = _esta_vivo(CEREBRO_URL_BASE)
    vexi_ai_ok = _esta_vivo(VEXI_AI_URL_BASE + "/")

    if cerebro_ok and vexi_ai_ok:
        print(f"{Colores.VERDE}[i] Core ya estaba corriendo (cerebro + vexIA). "
              f"No arranco nada.{Colores.RESET}")
        return None, None

    global vexi_ai_process, cerebro_process

    if not vexi_ai_ok:
        print(f"{Colores.VERDE}[i] Iniciando servidor Vexi AI...{Colores.RESET}")
        vexi_ai_process = subprocess.Popen(
            [rutas.binario("node"), VEXI_AI_JS],
            cwd=VEXI_AI_DIR,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW,
            startupinfo=startupinfo
        )
        time.sleep(2)
        print(f"{Colores.VERDE}[i] vexIA iniciado.{Colores.RESET}")
    else:
        print(f"{Colores.VERDE}[i] vexIA ya estaba corriendo.{Colores.RESET}")

    if not cerebro_ok:
        print(f"{Colores.VERDE}[i] Iniciando el cerebro...{Colores.RESET}")
        cerebro_process = subprocess.Popen(
            [rutas.binario("node"), CEREBRO_JS],
            cwd=CEREBRO_DIR,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW,
            startupinfo=startupinfo
        )
        time.sleep(2)
        print(f"{Colores.VERDE}[i] Cerebro iniciado.{Colores.RESET}")
    else:
        print(f"{Colores.VERDE}[i] Cerebro ya estaba corriendo.{Colores.RESET}")

    return vexi_ai_process, cerebro_process

asegurar_core()

print(f"{Colores.CYAN}[i] Precalentando clasificador en background...{Colores.RESET}")
threading.Thread(target=_warmup_clasificador, daemon=True).start()

# Determinar qué wakeword usar (desde la BD o por defecto)
wakeword_activa = CFG.get("WAKEWORD_ACTIVA", "hey_vexi")

# Normalizar: aceptar "hey jarvis", "hey_jarvis" y "Hey Jarvis"
wakeword_norm = str(wakeword_activa).strip().lower().replace(" ", "_")
wakeword_display = wakeword_norm.replace("_", " ").title()

# Modelos predefinidos de openWakeWord (no se entrenan, se cargan)
MODELOS_PREDEFINIDOS = {"hey_jarvis", "alexa", "hey_mycroft", "hey_rhasspy"}

if wakeword_norm in MODELOS_PREDEFINIDOS:
    print(f"{Colores.VERDE}[i] Cargando modelo predefinido de openWakeWord ({wakeword_norm})...{Colores.RESET}")
    try:
        wakeword_model = WakeWordModel(wakeword_models=[wakeword_norm])
        wakeword_key = wakeword_norm
    except Exception as e:
        print(f"{Colores.AMARILLO}[!] Error cargando {wakeword_norm}: {e}")
        print(f"{Colores.AMARILLO}[!] Usando hey_jarvis por defecto.{Colores.RESET}")
        wakeword_model = WakeWordModel(wakeword_models=["hey_jarvis"])
        wakeword_key = "hey_jarvis"
else:
    nombre_archivo = wakeword_norm
    ruta_custom = rutas.resolver_ruta(os.path.join("resources", "wakewords", f"{nombre_archivo}.onnx"))

    if os.path.exists(ruta_custom):
        print(f"{Colores.VERDE}[i] Cargando modelo personalizado ({wakeword_activa})...{Colores.RESET}")
        wakeword_model = WakeWordModel(wakeword_models=[ruta_custom])
        wakeword_key = nombre_archivo
    else:
        print(f"{Colores.AMARILLO}[!] No se encontró {ruta_custom}. Usando hey_jarvis por defecto.{Colores.RESET}")
        wakeword_model = WakeWordModel(wakeword_models=["hey_jarvis"])
        wakeword_key = "hey_jarvis"

print(f"{Colores.VERDE}[i] Cargando modelo VAD (Silero)...{Colores.RESET}")
vad_model = load_silero_vad()
# Instancia aparte para el barge-in: así el hilo que detecta la interrupción
# no comparte estado interno con la grabación de la orden.
vad_bargein = load_silero_vad()

def _reset_vad(modelo):
    """Limpia el estado interno de Silero entre grabaciones."""
    try:
        modelo.reset_states()
    except Exception:
        pass


def _prob_vad(modelo, audio, rate=16000):
    """Máxima probabilidad de voz de Silero en un bloque de audio.

    Silero exige exactamente 512 muestras a 16 kHz (256 a 8 kHz). Antes se
    le pasaba el chunk entero: con VAD_CHUNK distinto de 512 el modelo
    lanzaba una excepción y la detección se caía. Ahora se trocea y se
    rellena el último tramo si hace falta.
    """
    audio = np.asarray(audio, dtype=np.float32).flatten()
    if audio.size == 0:
        return 0.0
    frame = 512 if int(rate) >= 16000 else 256
    probabilidades = []
    for inicio in range(0, audio.size, frame):
        trozo = audio[inicio:inicio + frame]
        if trozo.size < frame:
            trozo = np.pad(trozo, (0, frame - trozo.size))
        try:
            probabilidades.append(float(modelo(torch.from_numpy(trozo), int(rate)).item()))
        except Exception:
            return 0.0
    return max(probabilidades) if probabilidades else 0.0

print(f"{Colores.VERDE}[i] Cargando modelo de transcripción (Faster-Whisper '{WHISPER_MODEL}')...{Colores.RESET}")
whisper_model = WhisperModel(WHISPER_MODEL, device=WHISPER_DEVICE, compute_type=WHISPER_COMPUTE_TYPE)
# El micrófono y el endpoint /transcribir del chat comparten el modelo.
# faster-whisper no promete seguridad entre hilos en el mismo objeto.
whisper_lock = threading.Lock()

# ============================================================
# SERVIDOR HTTP INTERNO PARA TRANSCRIPCIÓN
# ============================================================
TRANSCRIPCION_PORT = int(CFG.get("VOZ_PORT") or rutas.PUERTOS["VOZ_PORT"])


def prompt_transcripcion(idioma=None):
    """Prompt neutro y en el idioma activo: Whisper no debe inventar órdenes."""
    if str(idioma or idioma_transcripcion_actual() or "").lower().startswith("en"):
        return ("Literal dictation in English for a text chat. "
                "The user speaks naturally; do not invent commands.")
    return ("Dictado por voz en español para chat de texto. "
            "El usuario habla de forma natural; no inventes comandos.")


# El endpoint es interno, pero un request enorme o un formato inventado no
# puede tumbar al proceso que también sostiene el micrófono.
MAX_CUERPO_BYTES = 40 * 1024 * 1024      # JSON con base64 (~30 MB de audio)
MAX_AUDIO_BYTES = 30 * 1024 * 1024
FORMATOS_AUDIO = {
    "webm", "wav", "ogg", "oga", "opus", "mp3", "mpeg", "mp4", "m4a",
    "x-m4a", "x-wav", "aac", "flac", "amr", "3gp", "3gpp", "caf", "wma",
}


class _TranscripcionHandler(http.server.BaseHTTPRequestHandler):
    def _responder_json(self, status, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try: self.wfile.write(body)
        except Exception: pass

    def do_GET(self):
        # El panel sondea GET / para decidir si el servicio de voz está
        # sano. Sin este handler, BaseHTTPRequestHandler devuelve 501 y el
        # panel lo marca como "degraded" aunque el micrófono esté activo.
        if self.path in ("/", "/health", "/healthz"):
            self._responder_json(200, {"ok": True, "servicio": "voz"})
            return
        self._responder_json(404, {"error": "Ruta no encontrada"})

    def do_POST(self):
        if self.path != "/transcribir":
            self._responder_json(404, {"error": "Ruta no encontrada"}); return
        try:
            try:
                n = int(self.headers.get("Content-Length", 0))
            except (TypeError, ValueError):
                self._responder_json(400, {"error": "Content-Length inválido"}); return
            if n <= 0:
                self._responder_json(400, {"error": "Falta el cuerpo"}); return
            if n > MAX_CUERPO_BYTES:
                self._responder_json(413, {"error": "Audio demasiado grande"}); return

            data = json.loads(self.rfile.read(n) or b"{}")
            audio_b64 = data.get("audioBase64") or ""
            formato = str(data.get("formato") or "webm").strip().lstrip(".").lower()
            if not audio_b64:
                self._responder_json(400, {"error": "Falta audioBase64"}); return
            # Whitelist: el formato termina en el nombre de un archivo
            # temporal; no puede traer rutas, puntos ni separadores.
            if formato not in FORMATOS_AUDIO:
                self._responder_json(400, {"error": "Formato de audio no soportado"}); return

            try:
                audio_bytes = base64.b64decode(audio_b64, validate=True)
            except Exception:
                self._responder_json(400, {"error": "audioBase64 inválido"}); return
            if not audio_bytes:
                self._responder_json(400, {"error": "Audio vacío"}); return
            if len(audio_bytes) > MAX_AUDIO_BYTES:
                self._responder_json(413, {"error": "Audio demasiado grande"}); return

            with tempfile.NamedTemporaryFile(suffix="." + formato, delete=False) as tmp:
                tmp.write(audio_bytes); tmp_path = tmp.name

            try:
                try:
                    import wave as _wave_mod
                    with _wave_mod.open(tmp_path, "rb") as wf:
                        duracion_s = wf.getnframes() / wf.getframerate()
                except Exception:
                    duracion_s = 999

                if duracion_s < 0.8:
                    texto = ""
                else:
                    idioma = idioma_transcripcion_actual()
                    with whisper_lock:
                        segments, _info = whisper_model.transcribe(
                            tmp_path, language=idioma, vad_filter=True,
                            condition_on_previous_text=False,
                            initial_prompt=prompt_transcripcion(idioma),
                        )
                        texto = " ".join(seg.text.strip() for seg in segments).strip()
                    texto_min = texto.lower().strip().strip("¡!.,;:")
                    if texto_min in [f.lower() for f in frases_alucinadas()]:
                        texto = ""
            finally:
                try: os.unlink(tmp_path)
                except Exception: pass

            self._responder_json(200, {"texto": texto})
        except Exception as e:
            self._responder_json(500, {"error": str(e)})

    def log_message(self, format, *args): return

class _ServidorTranscripcion(socketserver.ThreadingMixIn, http.server.HTTPServer):
    # Un request lento (subida grande o health-check trabado) no debe
    # bloquear la transcripción de los demás: cada conexión va a su hilo.
    daemon_threads = True
    allow_reuse_address = True


def _iniciar_servidor_transcripcion():
    try:
        with _ServidorTranscripcion(("127.0.0.1", TRANSCRIPCION_PORT), _TranscripcionHandler) as httpd:
            httpd.serve_forever()
    except OSError as e:
        print(f"{Colores.ROJO}[X] Puerto {TRANSCRIPCION_PORT}: {e}{Colores.RESET}")

threading.Thread(target=_iniciar_servidor_transcripcion, daemon=True).start()
print(f"{Colores.CYAN}[i] Servidor de transcripción en http://127.0.0.1:{TRANSCRIPCION_PORT}{Colores.RESET}")

# ---------------- WARM-UP ----------------
def warmup():
    print(f"{Colores.CYAN}[Warm-up] Precalentando modelos...{Colores.RESET}")
    t0 = time.time()
    try:
        silencio = np.zeros(RATE // 2, dtype=np.float32)
        with whisper_lock:
            list(whisper_model.transcribe(
                silencio, language=idioma_transcripcion_actual(), vad_filter=False
            )[0])
    except Exception as e:
        print(f"{Colores.AMARILLO}[Warm-up] Whisper: {e}{Colores.RESET}")
    try:
        for _ in tts_voice.synthesize("listo"): pass
    except Exception as e:
        print(f"{Colores.AMARILLO}[Warm-up] Piper: {e}{Colores.RESET}")
    print(f"{Colores.VERDE}[Warm-up] Listo en {int((time.time() - t0) * 1000)}ms.{Colores.RESET}")

warmup()

print(f"\n{Colores.VERDE}{Colores.NEGRITA}Listo. Escuchando... di '{wakeword_display}' seguido de tu orden.{Colores.RESET}\n")

ultima_deteccion = 0
wakeword_detectado = False

def grabar_orden():
    print(f"{Colores.CYAN}[O] Escuchando tu orden...{Colores.RESET}")
    # Este mismo camino cubre el wakeword y la escucha de una respuesta
    # pendiente: la isla aparece en cuanto el micrófono pasa a captar voz.
    isla.emitir("escuchando", idioma=idioma_voz_actual())
    # Nunca grabamos mientras Vexi está hablando. No hacemos una espera
    # fija acá: el usuario dice la orden justo después del wakeword y una
    # pausa se comería la primera palabra. El filtro `es_eco` descarta la
    # cola del altavoz chunk por chunk.
    esperar_fin_habla()

    audio_completo = []
    silencio_acumulado = 0.0
    tiempo_inicio = time.time()
    inicio_voz = None
    hubo_voz = False
    voz_consecutiva = 0
    ultimo_nivel_isla = 0.0
    ventana_eco = VentanaEco()

    _reset_vad(vad_model)

    with abrir_input(samplerate=RATE, channels=1, dtype="int16", blocksize=VAD_CHUNK) as stream:
        while True:
            chunk, _ = stream.read(VAD_CHUNK)
            audio_float = chunk[:, 0].astype(np.float32) / 32768.0

            # Cola de nuestra propia respuesta: no va al archivo de audio,
            # pero sí cuenta como silencio para los topes de tiempo. Antes un
            # `continue` acá podía dejar el bucle girando sin límite mientras
            # durara el eco.
            eco = es_eco(ventana_eco.agregar(audio_float))

            # La forma de onda de la isla sigue la voz real, no un patrón
            # decorativo. 30 fps son suficientes y no inundan la cola.
            ahora_isla = time.monotonic()
            if ahora_isla - ultimo_nivel_isla >= 0.033:
                rms = float(np.sqrt(np.mean(np.square(audio_float))))
                isla.emitir("escuchando", nivel=rms * 10.0)
                ultimo_nivel_isla = ahora_isla

            # El VAD se actualiza siempre para no cortar su estado recurrente;
            # el eco se ignora después, pero el modelo ya vio el audio real.
            prob_vad = _prob_vad(vad_model, audio_float, RATE)
            speech_prob = 0.0 if eco else prob_vad
            if not eco:
                audio_completo.append(chunk.copy())
            duracion_chunk = VAD_CHUNK / RATE

            if speech_prob > VAD_THRESHOLD:
                voz_consecutiva += 1
                # Exigimos dos tramas para dar por iniciada la voz: una
                # única trama ruidosa no debe abrir el contador de grabación.
                if not hubo_voz and voz_consecutiva >= 2:
                    hubo_voz = True
                    inicio_voz = time.time()
                silencio_acumulado = 0.0
            else:
                voz_consecutiva = 0
                if hubo_voz:
                    silencio_acumulado += duracion_chunk
                    if silencio_acumulado >= SILENCIO_MAX_SEGUNDOS:
                        break
                elif (time.time() - tiempo_inicio) >= ESPERA_VOZ_MAX_SEGUNDOS:
                    # Antes el silencio inicial cerraba la grabación a los
                    # 1.5 s y la orden se perdía si el usuario se tomaba una
                    # pausa después del wakeword.
                    print(f"{Colores.AMARILLO}(no se detectó voz a tiempo, se omite){Colores.RESET}")
                    break

            if hubo_voz and inicio_voz is not None:
                if (time.time() - inicio_voz) >= GRABACION_MAX_SEGUNDOS:
                    print(f"{Colores.AMARILLO}(límite de tiempo alcanzado){Colores.RESET}")
                    break

    play_beep_desactivado()
    if hubo_voz:
        print(f"{Colores.VERDE}[OK] Fin de la orden detectado. Transcribiendo...{Colores.RESET}")
    else:
        print(f"{Colores.ROJO}(no se detectó voz real, se omite){Colores.RESET}")

    if not hubo_voz:
        # Wakeword con ruido pero sin orden: la isla no se queda colgada.
        isla.ocultar()
    if not audio_completo:
        return np.zeros(0, dtype=np.int16), False
    return np.concatenate(audio_completo, axis=0), hubo_voz

def escuchar_activa(timeout_seg):
    """Modo de varias órdenes seguidas (desactivado por defecto).

    Se conserva para quien activate `REARMAR_SOLO_CON_WAKEWORD=0`. Igual
    que `grabar_orden`, filtra el eco y espera a que el parlante calle.
    """
    esperar_fin_habla()

    print(f"{Colores.CYAN}[Escucha activa] Micrófono abierto "
          f"(máx {timeout_seg}s)...{Colores.RESET}")
    isla.emitir("escuchando", idioma=idioma_voz_actual())

    audio_completo = []
    silencio_acumulado = 0.0
    voz_detectada = False
    inicio_timeout = time.time()
    ventana_eco = VentanaEco()

    _reset_vad(vad_model)

    with abrir_input(samplerate=RATE, channels=1, dtype="int16",
                     blocksize=VAD_CHUNK) as stream:
        while True:
            # Tope duro: antes, una vez disparada la voz, el único límite
            # era el silencio y un ruido continuo podía dejar el micro
            # abierto indefinidamente.
            if (time.time() - inicio_timeout) >= max(timeout_seg, GRABACION_MAX_SEGUNDOS):
                print(f"{Colores.CYAN}[Escucha activa] Tiempo máximo alcanzado, "
                      f"vuelvo al wakeword.{Colores.RESET}")
                isla.ocultar()
                return None

            chunk, _ = stream.read(VAD_CHUNK)
            audio_float = chunk[:, 0].astype(np.float32) / 32768.0
            eco = es_eco(ventana_eco.agregar(audio_float))
            # El eco no es voz del usuario, pero tampoco debe congelar el
            # contador de silencio: si no, la escucha activa no cerraría.
            prob_vad = _prob_vad(vad_model, audio_float, RATE)
            speech_prob = 0.0 if eco else prob_vad

            if speech_prob > VAD_THRESHOLD:
                if not voz_detectada:
                    voz_detectada = True
                    print(f"{Colores.VERDE}[Escucha activa] Voz detectada.{Colores.RESET}")
                    play_beep_activado_async()
                audio_completo.append(chunk.copy())
                silencio_acumulado = 0.0
            else:
                if voz_detectada:
                    if not eco:
                        audio_completo.append(chunk.copy())
                    silencio_acumulado += VAD_CHUNK / RATE
                    if silencio_acumulado >= SILENCIO_MAX_SEGUNDOS:
                        print(f"{Colores.VERDE}[Escucha activa] Fin de la orden.{Colores.RESET}")
                        play_beep_desactivado()
                        break

    if not audio_completo:
        return None
    return np.concatenate(audio_completo, axis=0)

def transcribir(audio_np):
    audio_float = audio_np.flatten().astype(np.float32) / 32768.0
    idioma = idioma_transcripcion_actual()
    with whisper_lock:
        segments, _info = whisper_model.transcribe(
            audio_float, language=idioma, vad_filter=True,
            condition_on_previous_text=False,
            # Prompt neutro: el anterior listaba apps y "órdenes", lo que
            # sesgaba a Whisper a transcribir el eco como una orden.
            initial_prompt=prompt_transcripcion(idioma),
        )
        return " ".join(segment.text.strip() for segment in segments).strip()

def es_alucinacion(texto):
    return texto.lower().strip().strip("¡!.") in frases_alucinadas()

def es_frase_salida(texto):
    """¿La frase pide callar/despedirse? Las frases se releen de la BD."""
    frases = frases_salida_voz()
    if not frases:
        return False
    t = (texto or "").lower().strip()
    if not t:
        return False
    t_limpio = re.sub(r"[¡!¿?.,;:\"'\-_]+", " ", t)
    palabras = [p for p in t_limpio.split() if p]
    if not palabras or len(palabras) > 5:
        return False
    frase_completa = " ".join(palabras)
    # Sólo frase exacta (o una palabra repetida). Antes, "all words in list"
    # podía cortar la sesión con una oración legítima hecha de esas palabras.
    return frase_completa in frases or (
        len(set(palabras)) == 1 and palabras[0] in frases
    )

# ---------------- LÓGICA DE WAKE WORD ----------------
# El callback entrega bloques de WAKEWORD_CHUNK (80 ms por defecto). El
# detector de eco necesita 128 ms, así que se acumulan entre callbacks.
_ventana_wakeword = VentanaEco()


def callback_wakeword(indata, frames, time_info, status):
    global ultima_deteccion, wakeword_detectado
    if status:
        print(f"{Colores.AMARILLO}[Audio Status] {status}{Colores.RESET}")
    audio_chunk = indata[:, 0].astype(np.int16)
    # La ventana se actualiza en TODOS los callbacks, no sólo cuando el
    # wakeword supera el umbral: si no, el detector de eco miraría audio
    # viejo justo en el momento de decidir.
    ventana_audio = _ventana_wakeword.agregar(audio_chunk)
    prediction = wakeword_model.predict(audio_chunk)
    score = prediction.get(wakeword_key, 0)
    ahora = time.time()
    if score <= WAKEWORD_THRESHOLD or (ahora - ultima_deteccion) <= COOLDOWN_SEGUNDOS:
        return
    # No aceptar el wakeword si lo que suena es la cola de nuestra propia
    # respuesta (reverberación en el micrófono). Es la causa principal del
    # bucle "se pisa los talones".
    if _en_guarda_eco() or es_eco(ventana_audio):
        return
    ultima_deteccion = ahora
    wakeword_detectado = True
    # Primer fotograma visible de la isla: antes de cortar la respuesta y
    # antes de abrir el micrófono, para que el usuario vea que se le oyó.
    # El callback corre en el hilo de audio: nada de leer la BD aquí.
    isla.emitir("escuchando", idioma=IDIOMA_VOZ)
    detener_reproduccion_actual()
    print(f"\n{Colores.AMARILLO}{Colores.NEGRITA}+--------------------------------------------------------+{Colores.RESET}")
    print(f"{Colores.AMARILLO}{Colores.NEGRITA}| [!] ¡{wakeword_activa.upper()} DETECTADO! (Confianza: {score:.2f}){Colores.RESET}")
    print(f"{Colores.AMARILLO}{Colores.NEGRITA}+--------------------------------------------------------+{Colores.RESET}")

def escuchar_wakeword():
    global wakeword_detectado
    wakeword_detectado = False
    wakeword_model.reset()
    _ventana_wakeword.reiniciar()
    # OPT-03: WAKEWORD_CHUNK ya estaba en la configuración pero no se usaba
    # (el blocksize era un literal 1280). Default 1280 = comportamiento actual;
    # subirlo reduce las inferencias/s del modelo de wakeword.
    blocksize_wakeword = int(CFG.get("WAKEWORD_CHUNK") or 1280)
    with abrir_input(samplerate=16000, channels=1, dtype="int16",
                     blocksize=blocksize_wakeword, callback=callback_wakeword) as stream:
        while stream.active and not wakeword_detectado:
            sd.sleep(10)
    wakeword_model.reset()

# ---------------- PROCESAMIENTO DE UNA ORDEN ----------------
def procesar_orden(audio_np):
    global esperando_respuesta
    esperando_respuesta = False
    isla.emitir("procesando", idioma=idioma_voz_actual())
    t_whisper_inicio = time.time()
    texto = transcribir(audio_np)
    ms_whisper = int((time.time() - t_whisper_inicio) * 1000)
    if texto:
        print(f"{Colores.CYAN}Transcripción:{Colores.RESET} {texto}")
    print(f"{Colores.CYAN}[PERF] whisper={ms_whisper}ms{Colores.RESET}")

    # Devuelve (texto_oído, hay_salida, respuesta_ya_preparada). La tercera
    # clave evita perder la frase que el cerebro mandó decir al cortar sesión.
    if not texto:
        isla.ocultar()
        return "", False, ""
    if es_alucinacion(texto):
        print(f"{Colores.ROJO}(alucinación){Colores.RESET}")
        isla.ocultar()
        return "", False, ""
    # Redes contra el eco. Primero la comparación con lo que acabamos de
    # decir: si el eco se pareciera a una frase de salida, queremos
    # descartarlo como eco y no como una orden del usuario.
    if es_respuesta_propia(texto):
        print(f"{Colores.AMARILLO}(eco de mi propia respuesta, se ignora){Colores.RESET}")
        isla.ocultar()
        return "", False, ""
    if es_frase_salida(texto):
        return texto, True, ""

    print(f"{Colores.VERDE}{Colores.NEGRITA}>> Orden captada:{Colores.RESET} \"{texto}\"")
    print(f"{Colores.CYAN}[->] Enviando al cerebro...{Colores.RESET}")

    t0 = time.time()
    try:
        resp = requests.post(
            CEREBRO_URL,
            json={"text": texto, "origen": "voz"},
            timeout=CEREBRO_TIMEOUT,
        )
        if resp.status_code >= 400:
            # `raise_for_status` tiraba el cuerpo del error: el usuario sólo
            # oía un fallo genérico y el detalle se perdía en la consola.
            detalle = detalle_error_http(resp)
            print(f"{Colores.ROJO}[X] HTTP {resp.status_code}: {detalle}{Colores.RESET}")
            # Las preguntas de confirmación llegan como 4xx con una
            # `respuesta` lista para hablar: no las disfracemos de error.
            datos_error = None
            try: datos_error = resp.json()
            except Exception: pass
            hablado = ""
            if isinstance(datos_error, dict):
                hablado = str(datos_error.get("respuesta") or datos_error.get("pregunta") or "")
            esperando_respuesta = hay_pregunta_pendiente(datos_error)
            respuesta = hablado or mensaje_voz("servidor", idioma_voz_actual(), detalle=detalle)
        else:
            datos = resp.json()
            respuesta = datos.get("respuesta", "")
            esperando_respuesta = hay_pregunta_pendiente(datos)
            if datos.get("detenerSesion"):
                # El cerebro pidió cortar la sesión de escucha: devolvemos su
                # respuesta en vez de perderla, y no seguimos oyendo órdenes
                # sueltas hasta un nuevo wakeword.
                esperando_respuesta = False
                return texto, True, str(respuesta or "")
    except requests.exceptions.RequestException as e:
        print(f"{Colores.ROJO}[X] Error: {e}{Colores.RESET}")
        respuesta = mensaje_voz("conexion", idioma_voz_actual())
    ms = int((time.time() - t0) * 1000)
    print(f"{Colores.CYAN}[PERF] cerebro→respuesta: {ms}ms{Colores.RESET}")
    try: hablar(respuesta)
    except Exception as e:
        # Si no se pudo decir la pregunta, no abrimos el micro esperando
        # una respuesta que el usuario nunca oyó.
        esperando_respuesta = False
        print(f"{Colores.ROJO}[X] Error: {e}{Colores.RESET}")
    return texto, False, ""

# ---------------- BUCLE PRINCIPAL ----------------
def esperar_fin_habla(timeout_seg=4.0):
    """Espera a que el hilo de TTS termine de verdad.

    La condición del `ControlTTS` cubre el flag y el hilo a la vez; así nunca
    abrimos el micrófono encima de la última sílaba de la respuesta.
    """
    if not tts.esperar(timeout_seg):
        print(f"{Colores.AMARILLO}[voz] Timeout esperando a que termine la reproducción.{Colores.RESET}")


def despedirse():
    hablar(mensaje_voz("despedida", idioma_voz_actual()))
    esperar_fin_habla()


def salir_de_escucha(texto, respuesta=None):
    """Corta el audio y dice la salida correcta, sin duplicar respuestas.

    `respuesta` es la frase que el cerebro ya preparó al pedir `detenerSesion`.
    Si no hay frase preparada, "detente" calla y una despedida se contesta.
    """
    global esperando_respuesta
    esperando_respuesta = False
    detener_reproduccion_actual()
    if respuesta and not es_silencio(respuesta, idioma_voz_actual()):
        hablar(respuesta)
        esperar_fin_habla()
    elif not es_silencio(texto, idioma_voz_actual()):
        despedirse()
    # Turno terminal: aunque no haya habido frase que decir, la isla debe
    # cerrarse. El hilo de TTS ya la cerró en los casos con audio.
    isla.ocultar()


def _listo_para_wakeword():
    wakeword_model.reset()
    print(f"\n{Colores.VERDE}Listo. Escuchando... di '{wakeword_display}' seguido de tu orden.{Colores.RESET}\n")


try:
    while True:
        # Pregunta pendiente: escuchamos SIN wakeword, pero sólo este turno.
        # El altavoz ya calló y pasó la ventana de reverberación antes de
        # abrir el micrófono: así Vexi no se oye a sí misma ni se pisa.
        if esperando_respuesta:
            esperar_fin_habla()
            while tts.en_guarda(ECO_GUARDA_SEGUNDOS):
                sd.sleep(20)
            play_beep_activado_async()
            audio_respuesta, hubo_voz = grabar_orden()
            if hubo_voz:
                texto, es_salida, respuesta_salida = procesar_orden(audio_respuesta)
                if es_salida:
                    print(f"{Colores.AMARILLO}{Colores.NEGRITA}[Escucha activa] Frase de salida: \"{texto}\".{Colores.RESET}")
                    salir_de_escucha(texto, respuesta_salida)
            else:
                esperando_respuesta = False
                isla.ocultar()
            continue

        # Punto de partida de CADA turno: sólo el wakeword abre el micrófono
        # para una orden. Ya no queda una "escucha activa" permanente que
        # reinterpreta la respuesta de Vexi como una frase del usuario.
        _listo_para_wakeword()
        escuchar_wakeword()
        # El flag ya cumplió su misión (salir del bucle de escucha). A partir
        # de aquí sólo significa «nueva interrupción» mientras se habla.
        wakeword_detectado = False

        # Si el usuario interrumpió una respuesta, esperamos a que el
        # altavoz calle del todo antes de abrir el micrófono. El resto del
        # eco lo filtra `es_eco` durante la grabación.
        esperar_fin_habla()
        play_beep_activado_async()

        t_grabacion_inicio = time.time()
        audio_orden, hubo_voz = grabar_orden()
        ms_grabacion = int((time.time() - t_grabacion_inicio) * 1000)

        if not hubo_voz:
            isla.ocultar()
            continue

        print(f"{Colores.CYAN}[PERF] grabación={ms_grabacion}ms{Colores.RESET}")

        texto, es_salida, respuesta_salida = procesar_orden(audio_orden)

        if es_salida:
            print(f"{Colores.AMARILLO}{Colores.NEGRITA}[Escucha activa] Frase de salida: \"{texto}\".{Colores.RESET}")
            salir_de_escucha(texto, respuesta_salida)
            continue

        # Modo multi-turno: sigue siendo opt-in. Con la configuración
        # por defecto volvemos directo al wakeword, que es lo que pide el
        # usuario: hablar de nuevo sólo cuando diga "Vexi".
        if not REARMAR_SOLO_CON_WAKEWORD:
            while True:
                audio = escuchar_activa(ESCUCHA_ACTIVA_SEGUNDOS)
                if audio is None:
                    break
                texto, es_salida, respuesta_salida = procesar_orden(audio)
                if es_salida:
                    print(f"{Colores.AMARILLO}{Colores.NEGRITA}[Escucha activa] Frase de salida: \"{texto}\".{Colores.RESET}")
                    salir_de_escucha(texto, respuesta_salida)
                    break

except KeyboardInterrupt:
    print(f"\n{Colores.ROJO}[!] Deteniendo {NOMBRE_ASISTENTE}...{Colores.RESET}")
    detener_reproduccion_actual()
    sd.stop()
    limpiar_subprocesos()
finally:
    isla.cerrar()
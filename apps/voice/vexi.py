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
    normalizar_texto,
    es_respuesta_propia as _es_respuesta_propia,
    es_eco as _es_eco,
)
from respuesta_voz import (  # noqa: E402
    detalle_error_http,
    es_silencio,
    limpiar_para_voz,
    mensaje as mensaje_voz,
)
# Python 3.13 no resuelve objetos pathlib.Path dentro de sys.path:
# insertar rutas.DB_DIR directamente hacía que 'db_config' no se encontrara
# aunque el archivo existiera. Convertir a str lo hace portable.
sys.path.insert(0, str(rutas.DB_DIR))
from db_config import cargar_configuracion, voz_activa, frases_alucinadas, frases_salida_voz  # noqa: E402

os.system('')

class Colores:
    VERDE = '\033[92m'
    AMARILLO = '\033[93m'
    CYAN = '\033[96m'
    ROJO = '\033[91m'
    BLANCO = '\033[97m'
    RESET = '\033[0m'
    NEGRITA = '\033[1m'

# ============================================================
# CONFIGURACIÓN
# ============================================================
CFG = cargar_configuracion()
IDIOMA_VOZ = str(CFG.get("IDIOMA") or "es")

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
VEXI_AI_URL_BASE = rutas.URLS["VEXI_AI_URL"]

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
esta_hablando = False
hilo_voz = None
_stream_salida_actual = None
_detener_playback = threading.Event()

def detener_reproduccion_actual():
    """Pide cortar la reproducción actual.

    Ojo: NO baja `esta_hablando` acá. Antes se hacía, y eso creaba una
    carrera: si el wakeword llegaba justo cuando `hablar()` estaba por
    arrancar el hilo, el flag se apagaba antes de prenderse y el hilo de
    barge-in moría sin motivo. El hilo de TTS es el único que limpia el
    flag, en su `finally`.
    """
    _detener_playback.set()
    if esta_hablando:
        print(f"\n{Colores.ROJO}{Colores.NEGRITA}[Barge-in] ⏹ Reproducción de voz interrumpida por el usuario.{Colores.RESET}")

# ============================================================
# FIX-BARGEIN: BUFFER DE REFERENCIA + AEC POR CORRELACIÓN
# ============================================================
_REF_BUFFER_SEGUNDOS = 4
_ref_playback = np.zeros(16000 * _REF_BUFFER_SEGUNDOS, dtype=np.float32)
_ref_pos = 0
_ref_lock = threading.Lock()
_ref_ultimo_escritura = 0.0
_ultimo_fin_habla = 0.0

_BARGEIN_CHUNK = 1024
_BARGEIN_FRAMES_NECESARIOS = 3
_BARGEIN_ENERGIA_MIN = 0.015

_bargein_lock = threading.Lock()
_bargein_activo = False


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


def _correlacion_maxima(a, b):
    a = np.asarray(a, dtype=np.float32).flatten()
    b = np.asarray(b, dtype=np.float32).flatten()
    if len(a) == 0 or len(b) == 0:
        return 0.0, 0
    a = a - np.mean(a)
    b = b - np.mean(b)
    va = float(np.sum(a * a))
    vb = float(np.sum(b * b))
    if va < 1e-10 or vb < 1e-10:
        return 0.0, 0
    n = len(a) + len(b) - 1
    nfft = 1 << (n - 1).bit_length()
    A = np.fft.rfft(a, n=nfft)
    B = np.fft.rfft(b, n=nfft)
    corr = np.fft.irfft(A * np.conj(B), n=nfft)[:len(b)]
    corr = corr / np.sqrt(va * vb)
    idx = int(np.argmax(np.abs(corr)))
    return float(corr[idx]), idx


def _en_guarda_eco():
    """¿Estamos todavía dentro del margen posterior a la reproducción?"""
    if not _ultimo_fin_habla:
        return False
    return (time.time() - _ultimo_fin_habla) < ECO_GUARDA_SEGUNDOS


def es_eco(audio):
    """¿Este pedazo de micrófono es en realidad la voz de Vexi?

    Compara contra el buffer de referencia en varios retardos. Un altavoz
    Bluetooth / Echo Dot introduce latencia acústica que el viejo cálculo
    de un solo retardo (64 ms) no alcanzaba: el eco parecía "voz del
    usuario" y se disparaba el bucle. La lógica pura está en
    `audio_guardias.py` para poder probarla sin abrir el micrófono.
    """
    ahora = time.time()
    # Si hace mucho que no reproducimos nada, la referencia ya es vieja.
    if not _ref_ultimo_escritura or (ahora - _ref_ultimo_escritura) > (_REF_BUFFER_SEGUNDOS + 2.0):
        return False
    return _es_eco(
        audio,
        lambda n, retardo: _ref_leer(n, delay=retardo),
        retardo_max_ms=ECO_RETARDO_MAX_MS,
        corr_min=ECO_CORRELACION_MIN,
        energia_min=_BARGEIN_ENERGIA_MIN,
    )


def _thread_bargein():
    """Corta la reproducción cuando el usuario habla por encima de Vexi.

    Importante: este hilo YA NO guarda audio para procesarlo como orden.
    Antes lo hacía y ese audio (muchas veces el propio eco de Vexi) se
    enviaba al cerebro como si fuera una frase del usuario. Ahora sólo
    intercepta; la orden siempre empieza con el wakeword y se graba con
    `grabar_orden()`.
    """
    global _bargein_activo

    with _bargein_lock:
        _bargein_activo = True

    frames_consecutivos = 0

    try:
        with sd.InputStream(samplerate=16000, channels=1, dtype="int16",
                            blocksize=_BARGEIN_CHUNK) as stream:
            while esta_hablando:
                chunk, _ = stream.read(_BARGEIN_CHUNK)
                audio = chunk[:, 0].astype(np.float32) / 32768.0

                # Eco de nuestra propia voz: nunca cuenta como interrupción.
                if es_eco(audio):
                    frames_consecutivos = 0
                    continue

                energia = float(np.sqrt(np.mean(audio ** 2)))
                if energia < _BARGEIN_ENERGIA_MIN:
                    frames_consecutivos = 0
                    continue

                frames_consecutivos += 1
                if frames_consecutivos >= _BARGEIN_FRAMES_NECESARIOS:
                    print(f"\n{Colores.AMARILLO}{Colores.NEGRITA}[Barge-in] "
                          f"Voz del usuario detectada "
                          f"(energia={energia:.3f}). "
                          f"Cortando a {NOMBRE_ASISTENTE}.{Colores.RESET}")
                    detener_reproduccion_actual()
                    break

    except Exception as e:
        print(f"{Colores.ROJO}[Barge-in] Error: {e}{Colores.RESET}")
    finally:
        with _bargein_lock:
            _bargein_activo = False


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
RATE = CFG["RATE"]
WAKEWORD_CHUNK = CFG["WAKEWORD_CHUNK"]
VAD_CHUNK = CFG["VAD_CHUNK"]
WAKEWORD_THRESHOLD = CFG["WAKEWORD_THRESHOLD"]
VAD_THRESHOLD = CFG["VAD_THRESHOLD"]
COOLDOWN_SEGUNDOS = CFG["COOLDOWN_SEGUNDOS"]
SILENCIO_MAX_SEGUNDOS = CFG["SILENCIO_MAX_SEGUNDOS"]
GRABACION_MAX_SEGUNDOS = CFG["GRABACION_MAX_SEGUNDOS"]
ESCUCHA_ACTIVA_SEGUNDOS = CFG.get("ESCUCHA_ACTIVA_SEGUNDOS") or 15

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
REARMAR_SOLO_CON_WAKEWORD = CFG.get("REARMAR_SOLO_CON_WAKEWORD", None)
REARMAR_SOLO_CON_WAKEWORD = True if REARMAR_SOLO_CON_WAKEWORD is None else bool(REARMAR_SOLO_CON_WAKEWORD)
ECO_GUARDA_SEGUNDOS = float(CFG.get("ECO_GUARDA_SEGUNDOS") or 0.6)
ECO_CORRELACION_MIN = float(CFG.get("ECO_CORRELACION_MIN") or 0.45)
ECO_RETARDO_MAX_MS = int(CFG.get("ECO_RETARDO_MAX_MS") or 400)

CEREBRO_URL = CFG["CEREBRO_URL"]
CEREBRO_URL_BASE = CEREBRO_URL.replace("/orden", "").rstrip("/")
CEREBRO_TIMEOUT = CFG["CEREBRO_TIMEOUT"]
WHISPER_DEVICE = CFG["WHISPER_DEVICE"]
WHISPER_COMPUTE_TYPE = CFG["WHISPER_COMPUTE_TYPE"]
WHISPER_MODEL = CFG["WHISPER_MODEL"]
WHISPER_LANGUAGE = CFG["WHISPER_LANGUAGE"]
CEREBRO_DIR = rutas.resolver_ruta(CFG["CEREBRO_DIR"])
CEREBRO_JS = os.path.join(CEREBRO_DIR, CFG["CEREBRO_JS"])

VOICE_PATH = rutas.resolver_ruta(voz_activa())
if not VOICE_PATH:
    raise RuntimeError("No hay ninguna voz marcada como 'activa' en la base de datos.")

FRASES_ALUCINADAS = frases_alucinadas()
FRASES_SALIDA_VOZ = frases_salida_voz()
print(f"{Colores.CYAN}[i] Frases de salida de voz cargadas: {len(FRASES_SALIDA_VOZ)}{Colores.RESET}")

# ---------------- VOZ (Piper TTS) ASÍNCRONA ----------------
tts_voice = PiperVoice.load(VOICE_PATH)

def _proceso_sintesis_y_reproduccion(texto):
    global esta_hablando, _stream_salida_actual, _ultimo_fin_habla
    try:
        esta_hablando = True
        _detener_playback.clear()

        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as wav_file:
            wav_file.setnchannels(1)
            wav_file.setsampwidth(2)
            wav_file.setframerate(tts_voice.config.sample_rate)
            for audio_chunk in tts_voice.synthesize(texto):
                wav_file.writeframes(audio_chunk.audio_int16_bytes)
        buffer.seek(0)

        with wave.open(buffer, "rb") as wav_read:
            sample_rate = wav_read.getframerate()
            audio_data = wav_read.readframes(wav_read.getnframes())
            audio_np = np.frombuffer(audio_data, dtype=np.int16).astype(np.float32) / 32768.0

            sd.stop()

            _ref_reset()
            hilo_bargein = threading.Thread(target=_thread_bargein, daemon=True)
            hilo_bargein.start()

            with sd.OutputStream(samplerate=sample_rate, channels=1, dtype='float32') as stream:
                _stream_salida_actual = stream

                tamano_trozo = 4096
                total = len(audio_np)
                i = 0
                while i < total:
                    if _detener_playback.is_set():
                        print(f"{Colores.AMARILLO}[Barge-in] Escritura de audio detenida en sample {i}/{total}.{Colores.RESET}")
                        break
                    trozo = audio_np[i:i + tamano_trozo]
                    stream.write(trozo)
                    _ref_escribir(trozo)
                    i += tamano_trozo

            hilo_bargein.join(timeout=2.0)

    except Exception as e:
        print(f"{Colores.ROJO}[X] Error durante la reproducción de voz: {e}{Colores.RESET}")
    finally:
        _stream_salida_actual = None
        try: sd.stop()
        except Exception: pass
        esta_hablando = False
        # Marca el inicio de la "guarda de eco": unos cientos de ms en los
        # que la reverberación de la respuesta todavía llega al micrófono.
        _ultimo_fin_habla = time.time()


ULTIMAS_RESPUESTAS = deque(maxlen=4)


def registrar_respuesta(texto):
    norm = normalizar_texto(texto)
    if norm and norm not in ULTIMAS_RESPUESTAS:
        ULTIMAS_RESPUESTAS.append(norm)


def es_respuesta_propia(texto):
    """¿La transcripción es (casi) literalmente algo que acabamos de decir?"""
    return _es_respuesta_propia(texto, ULTIMAS_RESPUESTAS)


def hablar(texto):
    global hilo_voz, esta_hablando
    if not texto:
        return
    registrar_respuesta(texto)
    # La misma limpieza que el panel (private/admin/lib/text.js): sin esto,
    # Piper leía en voz alta asteriscos, corchetes y bloques de código.
    texto = limpiar_para_voz(texto, IDIOMA_VOZ)
    if not texto:
        return
    # Antes el flag se prendía dentro del hilo, demasiado tarde: la
    # escucha podía arrancar antes de que el AEC existiera.
    esta_hablando = True
    # Limpiamos el evento directamente: llamar a detener_reproduccion_actual()
    # acá imprimía un "interrumpida por el usuario" falso en cada respuesta.
    _detener_playback.clear()
    print(f"{Colores.CYAN}{Colores.NEGRITA}{NOMBRE_ASISTENTE} dice:{Colores.RESET} \"{texto}\"")
    hilo_voz = threading.Thread(
        target=_proceso_sintesis_y_reproduccion,
        args=(texto,),
        daemon=True
    )
    hilo_voz.start()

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

print(f"{Colores.VERDE}[i] Cargando modelo de transcripción (Faster-Whisper '{WHISPER_MODEL}')...{Colores.RESET}")
whisper_model = WhisperModel(WHISPER_MODEL, device=WHISPER_DEVICE, compute_type=WHISPER_COMPUTE_TYPE)

# ============================================================
# SERVIDOR HTTP INTERNO PARA TRANSCRIPCIÓN
# ============================================================
TRANSCRIPCION_PORT = int(CFG.get("VOZ_PORT") or rutas.PUERTOS["VOZ_PORT"])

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
            n = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(n) or b"{}")
            audio_b64 = data.get("audioBase64") or ""
            formato = (data.get("formato") or "webm").lstrip(".")
            if not audio_b64:
                self._responder_json(400, {"error": "Falta audioBase64"}); return

            audio_bytes = base64.b64decode(audio_b64)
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
                    segments, _info = whisper_model.transcribe(
                        tmp_path, language=WHISPER_LANGUAGE, vad_filter=True,
                        condition_on_previous_text=False,
                        initial_prompt=("Dictado por voz en español para chat de texto. "
                                        "El usuario habla de forma natural."),
                    )
                    texto = " ".join(seg.text.strip() for seg in segments).strip()
                    texto_min = texto.lower().strip().strip("¡!.,;:")
                    if texto_min in [f.lower() for f in FRASES_ALUCINADAS]:
                        texto = ""
            finally:
                try: os.unlink(tmp_path)
                except Exception: pass

            self._responder_json(200, {"texto": texto})
        except Exception as e:
            self._responder_json(500, {"error": str(e)})

    def log_message(self, format, *args): return

def _iniciar_servidor_transcripcion():
    try:
        socketserver.TCPServer.allow_reuse_address = True
        with socketserver.TCPServer(("127.0.0.1", TRANSCRIPCION_PORT), _TranscripcionHandler) as httpd:
            httpd.allow_reuse_address = True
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
        list(whisper_model.transcribe(silencio, language=WHISPER_LANGUAGE, vad_filter=False)[0])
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
    # Nunca grabamos mientras Vexi está hablando. No hacemos una espera
    # fija acá: el usuario dice la orden justo después del wakeword y una
    # pausa se comería la primera palabra. El filtro `es_eco` descarta la
    # cola del altavoz chunk por chunk.
    esperar_fin_habla()

    audio_completo = []
    silencio_acumulado = 0.0
    tiempo_inicio = time.time()
    hubo_voz = False

    with sd.InputStream(samplerate=RATE, channels=1, dtype="int16", blocksize=VAD_CHUNK) as stream:
        while True:
            chunk, _ = stream.read(VAD_CHUNK)
            audio_float = chunk[:, 0].astype(np.float32) / 32768.0

            # Cola de nuestra propia respuesta: no va al archivo de audio.
            if es_eco(audio):
                continue

            audio_completo.append(chunk.copy())
            audio_tensor = torch.from_numpy(audio_float)
            speech_prob = vad_model(audio_tensor, RATE).item()
            duracion_chunk = VAD_CHUNK / RATE
            if speech_prob > VAD_THRESHOLD:
                silencio_acumulado = 0.0
                hubo_voz = True
            else:
                silencio_acumulado += duracion_chunk
            if silencio_acumulado >= SILENCIO_MAX_SEGUNDOS:
                break
            if (time.time() - tiempo_inicio) >= GRABACION_MAX_SEGUNDOS:
                print(f"{Colores.AMARILLO}(límite de tiempo alcanzado){Colores.RESET}")
                break

    play_beep_desactivado()
    if hubo_voz:
        print(f"{Colores.VERDE}[OK] Fin de la orden detectado. Transcribiendo...{Colores.RESET}")
    else:
        print(f"{Colores.ROJO}(no se detectó voz real, se omite){Colores.RESET}")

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

    audio_completo = []
    silencio_acumulado = 0.0
    voz_detectada = False
    inicio_timeout = time.time()

    with sd.InputStream(samplerate=RATE, channels=1, dtype="int16",
                        blocksize=VAD_CHUNK) as stream:
        while True:
            # Tope duro: antes, una vez disparada la voz, el único límite
            # era el silencio y un ruido continuo podía dejar el micro
            # abierto indefinidamente.
            if (time.time() - inicio_timeout) >= max(timeout_seg, GRABACION_MAX_SEGUNDOS):
                print(f"{Colores.CYAN}[Escucha activa] Tiempo máximo alcanzado, "
                      f"vuelvo al wakeword.{Colores.RESET}")
                return None

            chunk, _ = stream.read(VAD_CHUNK)
            audio_float = chunk[:, 0].astype(np.float32) / 32768.0
            if es_eco(audio):
                continue
            speech_prob = vad_model(torch.from_numpy(audio_float), RATE).item()

            if speech_prob > VAD_THRESHOLD:
                if not voz_detectada:
                    voz_detectada = True
                    print(f"{Colores.VERDE}[Escucha activa] Voz detectada.{Colores.RESET}")
                    play_beep_activado_async()
                audio_completo.append(chunk.copy())
                silencio_acumulado = 0.0
            else:
                if voz_detectada:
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
    segments, info = whisper_model.transcribe(
        audio_float, language=WHISPER_LANGUAGE, vad_filter=True,
        condition_on_previous_text=False,
        # Prompt neutro: el anterior listaba apps y "órdenes", lo que sesgaba
        # a Whisper a transcribir el eco de la respuesta como una orden.
        initial_prompt="Transcripción literal de una frase dicha en voz alta. No inventes comandos.",
    )
    return " ".join(segment.text.strip() for segment in segments).strip()

def es_alucinacion(texto):
    return texto.lower().strip().strip("¡!.") in FRASES_ALUCINADAS

def es_frase_salida(texto):
    if not FRASES_SALIDA_VOZ:
        return False
    t = (texto or "").lower().strip()
    if not t:
        return False
    t_limpio = re.sub(r"[¡!¿?.,;:\"'\-_]+", " ", t)
    palabras = [p for p in t_limpio.split() if p]
    if not palabras or len(palabras) > 5:
        return False
    frase_completa = " ".join(palabras)
    if frase_completa in FRASES_SALIDA_VOZ:
        return True
    if len(set(palabras)) == 1 and palabras[0] in FRASES_SALIDA_VOZ:
        return True
    if all(p in FRASES_SALIDA_VOZ for p in palabras):
        return True
    return False

# ---------------- LÓGICA DE WAKE WORD ----------------
def callback_wakeword(indata, frames, time_info, status):
    global ultima_deteccion, wakeword_detectado
    if status:
        print(f"{Colores.AMARILLO}[Audio Status] {status}{Colores.RESET}")
    audio_chunk = indata[:, 0].astype(np.int16)
    prediction = wakeword_model.predict(audio_chunk)
    score = prediction.get(wakeword_key, 0)
    ahora = time.time()
    if score <= WAKEWORD_THRESHOLD or (ahora - ultima_deteccion) <= COOLDOWN_SEGUNDOS:
        return
    # No aceptar el wakeword si lo que suena es la cola de nuestra propia
    # respuesta (reverberación en el micrófono). Es la causa principal del
    # bucle "se pisa los talones".
    if _en_guarda_eco() or es_eco(indata[:, 0]):
        return
    ultima_deteccion = ahora
    wakeword_detectado = True
    detener_reproduccion_actual()
    print(f"\n{Colores.AMARILLO}{Colores.NEGRITA}+--------------------------------------------------------+{Colores.RESET}")
    print(f"{Colores.AMARILLO}{Colores.NEGRITA}| [!] ¡{wakeword_activa.upper()} DETECTADO! (Confianza: {score:.2f}){Colores.RESET}")
    print(f"{Colores.AMARILLO}{Colores.NEGRITA}+--------------------------------------------------------+{Colores.RESET}")

def escuchar_wakeword():
    global wakeword_detectado
    wakeword_detectado = False
    wakeword_model.reset()
    # OPT-03: WAKEWORD_CHUNK ya estaba en la configuración pero no se usaba
    # (el blocksize era un literal 1280). Default 1280 = comportamiento actual;
    # subirlo reduce las inferencias/s del modelo de wakeword.
    blocksize_wakeword = int(CFG.get("WAKEWORD_CHUNK") or 1280)
    with sd.InputStream(samplerate=16000, channels=1, dtype="int16",
                        blocksize=blocksize_wakeword, callback=callback_wakeword) as stream:
        while stream.active and not wakeword_detectado:
            sd.sleep(10)
    wakeword_model.reset()

# ---------------- PROCESAMIENTO DE UNA ORDEN ----------------
def procesar_orden(audio_np):
    t_whisper_inicio = time.time()
    texto = transcribir(audio_np)
    ms_whisper = int((time.time() - t_whisper_inicio) * 1000)
    if texto:
        print(f"{Colores.CYAN}Transcripción:{Colores.RESET} {texto}")
    print(f"{Colores.CYAN}[PERF] whisper={ms_whisper}ms{Colores.RESET}")

    if not texto: return "", False
    if es_alucinacion(texto):
        print(f"{Colores.ROJO}(alucinación){Colores.RESET}"); return "", False
    # Redes contra el eco. Primero la comparación con lo que acabamos de
    # decir: si el eco se pareciera a una frase de salida, queremos
    # descartarlo como eco y no como una orden del usuario.
    if es_respuesta_propia(texto):
        print(f"{Colores.AMARILLO}(eco de mi propia respuesta, se ignora){Colores.RESET}")
        return "", False
    if es_frase_salida(texto):
        return texto, True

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
            respuesta = hablado or mensaje_voz("servidor", IDIOMA_VOZ, detalle=detalle)
        else:
            datos = resp.json()
            respuesta = datos.get("respuesta", "")
            if datos.get("detenerSesion"):
                # El cerebro pidió cortar la sesión de escucha: no seguimos
                # oyendo órdenes sueltas hasta un nuevo wakeword.
                return texto, True
    except requests.exceptions.RequestException as e:
        print(f"{Colores.ROJO}[X] Error: {e}{Colores.RESET}")
        respuesta = mensaje_voz("conexion", IDIOMA_VOZ)
    ms = int((time.time() - t0) * 1000)
    print(f"{Colores.CYAN}[PERF] cerebro→respuesta: {ms}ms{Colores.RESET}")
    try: hablar(respuesta)
    except Exception as e: print(f"{Colores.ROJO}[X] Error: {e}{Colores.RESET}")
    return texto, False

# ---------------- BUCLE PRINCIPAL ----------------
def esperar_fin_habla(timeout_seg=4.0):
    """Espera a que el hilo de TTS termine de verdad.

    `esta_hablando` puede bajar antes de que el stream de salida se cierre;
    por eso también miramos si el hilo sigue vivo. Así nunca abrimos el
    micrófono encima de la última sílaba de la respuesta.
    """
    inicio = time.time()
    time.sleep(0.05)
    while (esta_hablando or (hilo_voz and hilo_voz.is_alive())):
        if (time.time() - inicio) >= timeout_seg:
            print(f"{Colores.AMARILLO}[voz] Timeout esperando a que termine la reproducción.{Colores.RESET}")
            break
        time.sleep(0.05)


def despedirse():
    hablar(mensaje_voz("despedida", IDIOMA_VOZ))
    esperar_fin_habla()


def salir_de_escucha(texto):
    """Corta el audio y calla si pidió 'detente'; si se despide, responde."""
    detener_reproduccion_actual()
    if not es_silencio(texto, IDIOMA_VOZ):
        despedirse()


def _listo_para_wakeword():
    wakeword_model.reset()
    print(f"\n{Colores.VERDE}Listo. Escuchando... di '{wakeword_display}' seguido de tu orden.{Colores.RESET}\n")


try:
    while True:
        # Punto de partida de CADA turno: sólo el wakeword abre el micrófono
        # para una orden. Ya no queda una "escucha activa" permanente que
        # reinterpreta la respuesta de Vexi como una frase del usuario.
        _listo_para_wakeword()
        escuchar_wakeword()

        # Si el usuario interrumpió una respuesta, esperamos a que el
        # altavoz calle del todo antes de abrir el micrófono. El resto del
        # eco lo filtra `es_eco` durante la grabación.
        esperar_fin_habla()
        play_beep_activado_async()

        t_grabacion_inicio = time.time()
        audio_orden, hubo_voz = grabar_orden()
        ms_grabacion = int((time.time() - t_grabacion_inicio) * 1000)

        if not hubo_voz:
            continue

        print(f"{Colores.CYAN}[PERF] grabación={ms_grabacion}ms{Colores.RESET}")

        texto, es_salida = procesar_orden(audio_orden)

        if es_salida:
            print(f"{Colores.AMARILLO}{Colores.NEGRITA}[Escucha activa] Frase de salida: \"{texto}\".{Colores.RESET}")
            salir_de_escucha(texto)
            continue

        # Modo multi-turno: sigue siendo opt-in. Con la configuración
        # por defecto volvemos directo al wakeword, que es lo que pide el
        # usuario: hablar de nuevo sólo cuando diga "Vexi".
        if not REARMAR_SOLO_CON_WAKEWORD:
            while True:
                audio = escuchar_activa(ESCUCHA_ACTIVA_SEGUNDOS)
                if audio is None:
                    break
                texto, es_salida = procesar_orden(audio)
                if es_salida:
                    print(f"{Colores.AMARILLO}{Colores.NEGRITA}[Escucha activa] Frase de salida: \"{texto}\".{Colores.RESET}")
                    salir_de_escucha(texto)
                    break

except KeyboardInterrupt:
    print(f"\n{Colores.ROJO}[!] Deteniendo {NOMBRE_ASISTENTE}...{Colores.RESET}")
    detener_reproduccion_actual()
    sd.stop()
    limpiar_subprocesos()
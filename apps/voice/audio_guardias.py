"""Guardias puras contra el bucle de escucha de Vexi.

Este módulo no abre micrófono, no carga modelos y no hace requests. Se usa
desde `vexi.py` y se puede probar con pytest/unittest directamente.

Dos problemas concretos que resuelve:

1. El parlante suena, el micrófono captura esa misma señal y el clasificador
   la toma como una orden nueva (`se pisa los talones`). Para eso está
   `es_eco()`, que compara el audio capturado con lo que se está
   reproduciendo en varios retardos (un altavoz Bluetooth introduce mucha
   latencia acústica).
2. Aunque el eco se cuele, la transcripción puede ser idéntica a la frase
   que acabamos de decir. Para eso está `es_respuesta_propia()`.
"""

from __future__ import annotations

import difflib
import re
import unicodedata

import numpy as np

# Valores por defecto; `vexi.py` los sobrescribe con la configuración.
CORRELACION_MIN = 0.45
ENERGIA_MIN = 0.015
RETARDO_MAX_MS = 400
MIN_CARACTERES = 18

# Retardos en samples a 16 kHz. El primer tramo denso cubre la latencia
# típica de altavoces USB; el segundo llega hasta 400 ms para Echo Dot y
# Bluetooth.
RETARDOS_SAMPLES = tuple(range(0, 6401, 256))


def normalizar_texto(texto) -> str:
    """Minúsculas, sin tildes ni puntuación. Para comparar frases dichas."""
    t = unicodedata.normalize("NFKD", str(texto or "").lower())
    t = "".join(c for c in t if not unicodedata.combining(c))
    t = re.sub(r"[^\w\s]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def _preparar_fft(a):
    """Prepara una señal para correlacionarla muchas veces por FFT."""
    a = np.asarray(a, dtype=np.float32).flatten()
    if len(a) == 0:
        return None
    a = a - np.mean(a)
    norma = float(np.sqrt(np.sum(a * a)))
    if norma < 1e-5:
        return None
    nfft = 1 << (2 * len(a) - 1).bit_length()
    return np.fft.rfft(a, n=nfft), norma, nfft, len(a)


def _correlacion_preparada(prep, b):
    if prep is None:
        return 0.0, 0
    fft_a, norma_a, nfft, n = prep
    b = np.asarray(b, dtype=np.float32).flatten()
    if len(b) != n:
        a = np.fft.irfft(fft_a, n=nfft)[:n]
        nfft_b = 1 << (n + len(b) - 1).bit_length()
        bb = b - np.mean(b)
        norma_b = float(np.sqrt(np.sum(bb * bb)))
        if norma_b < 1e-5:
            return 0.0, 0
        corr = np.fft.irfft(
            np.fft.rfft(a, n=nfft_b) * np.conj(np.fft.rfft(bb, n=nfft_b)),
            n=nfft_b,
        )[:len(b)]
        corr = corr / (norma_a * norma_b)
        idx = int(np.argmax(np.abs(corr)))
        return float(corr[idx]), idx
    b = b - np.mean(b)
    norma_b = float(np.sqrt(np.sum(b * b)))
    if norma_b < 1e-5:
        return 0.0, 0
    corr = np.fft.irfft(fft_a * np.conj(np.fft.rfft(b, n=nfft)), n=nfft)[:n]
    corr = corr / (norma_a * norma_b)
    idx = int(np.argmax(np.abs(corr)))
    return float(corr[idx]), idx


def correlacion_maxima(a, b):
    """Correlación normalizada máxima (en magnitud) entre dos señales.

    Se usa FFT para que el costo sea aceptable incluso buscando en muchos
    retardos. Devuelve `(corr, indice)`.
    """
    return _correlacion_preparada(_preparar_fft(a), b)


def es_respuesta_propia(texto, respuestas, min_caracteres=MIN_CARACTERES) -> bool:
    """¿La transcripción coincide con algo que Vexi acaba de decir?

    Se exige una longitud mínima para no descartar respuestas legítimas
    como «sí», «listo» o «abre Word».
    """
    norm = normalizar_texto(texto)
    if not norm or len(norm) < 4:
        return False
    for respuesta in respuestas:
        resp = normalizar_texto(respuesta)
        if not resp:
            continue
        if norm == resp:
            return True
        # Antes cualquier substring largo bastaba: una frase legítima que
        # citaba parte de una respuesta quedaba descartada como eco. Exigimos
        # similitud de frase completa, no de fragmento.
        if len(norm) >= min_caracteres and len(resp) >= min_caracteres:
            if difflib.SequenceMatcher(None, norm, resp).ratio() >= 0.88:
                return True
    return False


def es_eco(audio, leer_referencia, retardo_max_ms=RETARDO_MAX_MS,
           corr_min=CORRELACION_MIN, energia_min=ENERGIA_MIN) -> bool:
    """¿Este chunk del micrófono es en realidad la voz de Vexi?

    `leer_referencia(n, retardo)` debe devolver `n` samples de lo que se
    reprodujo `retardo` samples antes de "ahora". Lo provee `vexi.py` con
    su buffer circular.
    """
    if audio is None or len(audio) == 0 or leer_referencia is None:
        return False
    crudo = np.asarray(audio).flatten()
    audio = crudo.astype(np.float32)
    # El micrófono entrega int16; el buffer de referencia ya está en
    # float32 [-1, 1]. Normalizar antes de medir energía evita que un chunk
    # silencioso int16 parezca ruidoso sólo por la escala.
    if np.issubdtype(crudo.dtype, np.integer):
        audio = audio / 32768.0
    energia = float(np.sqrt(np.mean(audio ** 2)))
    if energia < energia_min:
        return False

    prep = _preparar_fft(audio)
    if prep is None:
        return False
    n = len(audio)
    limite = int(retardo_max_ms * 16000 / 1000)
    for retardo in RETARDOS_SAMPLES:
        if retardo > limite:
            break
        ref = leer_referencia(n, retardo)
        corr, _ = _correlacion_preparada(prep, ref)
        if abs(corr) >= corr_min:
            return True
    return False

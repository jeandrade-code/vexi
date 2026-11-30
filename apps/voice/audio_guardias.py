"""Guardias puras contra el bucle de escucha de Vexi.

Este módulo no abre micrófono, no carga modelos y no hace requests. Se usa
desde `vexi.py` y se puede probar con pytest/unittest directamente.

Dos problemas concretos que resuelve:

1. El parlante suena, el micrófono captura esa misma señal y el clasificador
   la toma como una orden nueva (`se pisa los talones`). Para eso está
   `es_eco()`, que compara el audio capturado con lo que se está
   reproduciendo en todos los retardos posibles (un altavoz Bluetooth
   introduce mucha latencia acústica).
2. Aunque el eco se cuele, la transcripción puede ser idéntica a la frase
   que acabamos de decir. Para eso está `es_respuesta_propia()`.
"""

from __future__ import annotations

import difflib
import re
import unicodedata

import numpy as np

# Valores por defecto; `vexi.py` los sobrescribe con la configuración.
#
# 0.70 y ventanas de 2048 muestras (128 ms) salen de medir voz real de Piper
# contra otra frase distinta: el eco verdadero correlaciona siempre >0.78,
# mientras que la voz del usuario casi nunca pasa de 0.65. Con ventanas de
# 64 ms dos vocales distintas podían correlacionar >0.9 por pura periodicidad
# y la voz del usuario se descartaba como eco.
CORRELACION_MIN = 0.70
ENERGIA_MIN = 0.015
RETARDO_MAX_MS = 800
MIN_CARACTERES = 18
VENTANA_ECO = 2048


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


class VentanaEco:
    """Últimas muestras del micrófono, para analizar eco en ventanas largas.

    El detector de eco necesita al menos 2048 muestras (128 ms) para no
    confundir dos vocales distintas con el parlante. Los bucles de voz leen
    bloques más chicos (512 o 1024), así que esta ventana deslizante acumula
    los últimos 2048 y normaliza int16 a [-1, 1] para que todos los caminos
    midan igual.
    """

    def __init__(self, tamano=VENTANA_ECO):
        self.tamano = max(256, int(tamano))
        self.buffer = np.zeros(self.tamano, dtype=np.float32)

    def reiniciar(self) -> None:
        self.buffer.fill(0.0)

    def agregar(self, audio):
        audio = np.asarray(audio).flatten()
        if audio.size == 0:
            return self.buffer
        if np.issubdtype(audio.dtype, np.integer):
            audio = audio.astype(np.float32) / 32768.0
        else:
            audio = audio.astype(np.float32)
        if audio.size >= self.tamano:
            self.buffer[:] = audio[-self.tamano:]
        else:
            self.buffer[:-audio.size] = self.buffer[audio.size:]
            self.buffer[-audio.size:] = audio
        return self.buffer


def analizar_eco(audio, leer_referencia, retardo_max_ms=RETARDO_MAX_MS,
                 energia_min=ENERGIA_MIN):
    """Busca el mejor ajuste de eco en una sola pasada.

    Devuelve ``(correlacion, retardo_ms)``. La correlación es la normalizada
    máxima entre el trozo del micrófono y todas las ventanas de la
    referencia, con resolución de una muestra (no en saltos de 16 ms como
    antes). El retardo es cuántos milisegundos atrás se reprodujo esa
    ventana.

    Conviene pasarle una ventana de 2048 muestras (ver `VentanaEco`): con
    bloques de 64 ms la voz del usuario puede correlacionar alto por azar.

    Antes se probaban retardos fijos cada 256 muestras y sólo hasta 400 ms.
    Un altavoz Bluetooth/Echo Dot podía quedar fuera del rango y, peor aún,
    un retardo intermedio (por ejemplo 237 ms) no coincidía con ningún
    salto: la correlación caía y el eco se colaba como voz del usuario.
    Esta versión calcula la correlación deslizada completa con una sola FFT
    y normaliza cada ventana por su propia energía.
    """
    if audio is None or len(audio) == 0 or leer_referencia is None:
        return 0.0, 0.0

    crudo = np.asarray(audio).flatten()
    if crudo.size == 0:
        return 0.0, 0.0
    audio = crudo.astype(np.float32)
    # El micrófono entrega int16; el buffer de referencia ya está en
    # float32 [-1, 1]. Normalizar antes de medir energía evita que un chunk
    # silencioso int16 parezca ruidoso sólo por la escala.
    if np.issubdtype(crudo.dtype, np.integer):
        audio = audio / 32768.0

    energia = float(np.sqrt(np.mean(audio ** 2)))
    if energia < energia_min:
        return 0.0, 0.0

    n = len(audio)
    try:
        max_retardo = max(0, int(round(float(retardo_max_ms) * 16000 / 1000)))
    except (TypeError, ValueError):
        max_retardo = int(RETARDO_MAX_MS * 16000 / 1000)

    esperado = n + max_retardo
    try:
        referencia = np.asarray(leer_referencia(esperado, 0), dtype=np.float32).flatten()
    except Exception:
        return 0.0, 0.0
    if referencia.size < esperado:
        return 0.0, 0.0
    referencia = referencia[-esperado:]

    a = audio.astype(np.float64)
    a -= float(np.mean(a))
    norma_a = float(np.sqrt(np.sum(a * a)))
    if norma_a < 1e-5:
        return 0.0, 0.0

    # Correlación cruzada completa: numerador[k] = sum(referencia[k:k+n] * a)
    # para k = 0..max_retardo. La ventana k=0 es la más antigua y
    # k=max_retardo la más reciente; el retardo real es max_retardo-k.
    nfft = 1 << (esperado + n - 1).bit_length()
    correlacion_completa = np.fft.irfft(
        np.fft.rfft(referencia, n=nfft) * np.conj(np.fft.rfft(a, n=nfft)),
        n=nfft,
    )
    numeradores = correlacion_completa[:max_retardo + 1]

    cuadrados = np.concatenate((
        np.zeros(1, dtype=np.float64),
        np.cumsum(referencia.astype(np.float64) ** 2),
    ))
    energias = cuadrados[n:n + max_retardo + 1] - cuadrados[:max_retardo + 1]
    normas = np.sqrt(np.maximum(energias, 0.0))
    denominadores = norma_a * normas
    correlaciones = np.divide(
        numeradores,
        denominadores,
        out=np.zeros_like(numeradores),
        where=denominadores > 1e-10,
    )

    indice = int(np.argmax(np.abs(correlaciones)))
    correlacion = float(correlaciones[indice])
    retardo_muestras = max_retardo - indice
    return correlacion, retardo_muestras * 1000.0 / 16000.0


def es_eco(audio, leer_referencia, retardo_max_ms=RETARDO_MAX_MS,
           corr_min=CORRELACION_MIN, energia_min=ENERGIA_MIN) -> bool:
    """¿Este chunk del micrófono es en realidad la voz de Vexi?

    ``leer_referencia(n, retardo)`` debe devolver ``n`` samples de lo que se
    reprodujo ``retardo`` samples antes de "ahora". Lo provee `vexi.py` con
    su buffer circular.
    """
    correlacion, _retardo = analizar_eco(
        audio,
        leer_referencia,
        retardo_max_ms=retardo_max_ms,
        energia_min=energia_min,
    )
    return abs(correlacion) >= corr_min


class DetectorBargeIn:
    """Confirma que la voz del usuario se sostiene sobre la reproducción.

    El detector anterior cortaba con tres tramas de 64 ms y energía RMS
    mayor a 0.015. Eso es apenas -36 dBFS: un ventilador, un teclado o el
    propio eco del parlante lo disparaban. Ahora la decisión combina dos
    señales durante varias tramas (no necesariamente consecutivas):

    * energía por encima del ruido de fondo,
    * probabilidad de voz del VAD (Silero).

    El eco se descarta antes de llamar a `observar()`. En vez de reiniciar
    la cuenta con cualquier trama dudosa, se penaliza: durante el double-talk
    el eco fuerte hace que algunas tramas vuelvan a correlacionar alto, y un
    reinicio brusco impedía que el usuario interrumpiera nunca. Un golpe
    aislado o una palabra suelta tampoco alcanzan porque el silencio resta
    más de lo que suma una trama.
    """

    def __init__(self, frames_necesarios=8, energia_min=0.03, vad_min=0.55):
        self.frames_necesarios = max(1, int(frames_necesarios))
        self.energia_min = float(energia_min)
        self.vad_min = float(vad_min)
        self._puntaje = 0

    def reiniciar(self) -> None:
        self._puntaje = 0

    def penalizar(self, cantidad=1) -> None:
        """Resta evidencia por una trama de eco o dudosa, sin borrar todo."""
        self._puntaje = max(0, self._puntaje - max(1, int(cantidad)))

    def observar(self, energia, prob_vad) -> bool:
        """Suma una trama y devuelve True cuando hay voz sostenida."""
        if energia < self.energia_min or prob_vad < self.vad_min:
            # El silencio o el ruido sin voz restan dos: una trama fuerte
            # aislada no debe acercar el contador al disparo.
            self.penalizar(2)
            return False
        self._puntaje += 1
        return self._puntaje >= self.frames_necesarios

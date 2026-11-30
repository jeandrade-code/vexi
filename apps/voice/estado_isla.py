"""Estado puro de la isla flotante de voz.

No abre ventanas, no importa Tkinter y no toca el micrófono: sólo normaliza
los estados que `vexi.py` publica y decide el texto y el color de cada uno.
Así se puede probar con ``python -m unittest apps.voice.test_estado_isla``
sin modelos, sin audio y sin pantalla.
"""

from __future__ import annotations

import math

ESTADOS = ("escuchando", "procesando", "hablando", "ocultar")

# Alias de los nombres que ya usa el pipeline de voz. Mantenerlos aquí evita
# que un «wake» o un «idle» suelto apague la isla en el momento equivocado.
_ALIAS = {
    "wake": "escuchando",
    "wakeword": "escuchando",
    "listening": "escuchando",
    "grabando": "escuchando",
    "pensando": "procesando",
    "processing": "procesando",
    "transcribiendo": "procesando",
    "speaking": "hablando",
    "hablado": "hablando",
    "idle": "ocultar",
    "oculto": "ocultar",
    "off": "ocultar",
    "": "ocultar",
}

_TEXTO = {
    "es": {
        "escuchando": "Escuchando…",
        "procesando": "Procesando…",
        "hablando": "Hablando…",
    },
    "en": {
        "escuchando": "Listening…",
        "procesando": "Processing…",
        "hablando": "Speaking…",
    },
}

# Acentos semánticos del tema oscuro de Vexi. La marca `#9FA0FD` se reserva
# para la firma V de la isla; estos tonos distinguen el glifo de cada estado
# sin convertir el componente en una luz de neón.
_COLOR = {
    "escuchando": "#6FD09A",
    "procesando": "#E3B568",
    "hablando": "#7EC7E2",
    "ocultar": "#2A2A3C",
}


def idioma_valido(idioma):
    """Sólo es/en, como el resto del i18n de Vexi."""
    return "en" if str(idioma or "").lower().startswith("en") else "es"


def normalizar(estado):
    """Devuelve uno de `ESTADOS`; cualquier valor desconocido oculta la isla."""
    clave = str(estado or "").strip().lower()
    clave = _ALIAS.get(clave, clave)
    return clave if clave in ESTADOS else "ocultar"


def visible(estado):
    return normalizar(estado) != "ocultar"


def texto(estado, idioma=None):
    return _TEXTO[idioma_valido(idioma)].get(normalizar(estado), "")


def color(estado):
    return _COLOR[normalizar(estado)]


def nivel_audio(valor):
    """Nivel 0..1 para la forma de onda; descarta None, NaN e infinitos."""
    if isinstance(valor, bool) or valor is None:
        return 0.0
    try:
        numero = float(valor)
    except (TypeError, ValueError, OverflowError):
        return 0.0
    if not math.isfinite(numero):
        return 0.0
    return min(1.0, max(0.0, numero))

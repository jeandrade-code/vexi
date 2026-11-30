"""Utilidades puras de respuesta de voz (sin modelos ni micrófono).

Espejo en Python de ``private/admin/lib/text.js``: el TTS de Piper lee
esta limpieza antes de sintetizar, y los errores HTTP del cerebro se
convierten en un mensaje hablado en el idioma activo. Se mantiene sin
dependencias para poder probarlo con ``python -m unittest``.
"""

import json
import re
import unicodedata

_BLOQUE_CODIGO = re.compile(r"```[\s\S]*?```")
_CODIGO_EN_LINEA = re.compile(r"`([^`]+)`")
_ENLACE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_ESPECIALES = re.compile(r"[*_~#><|\\/@$%&=+^\"{}:;()]")
_NO_PERMITIDO = re.compile(r"[^\w\s\dÁÉÍÓÚáéíóúÑñ,.']")
_REPETIDOS_PUNTO = re.compile(r"\.{2,}")
_REPETIDOS_COMA = re.compile(r",{2,}")
_ESPACIOS = re.compile(r"\s+")
_ESPACIO_ANTES_PUNTO = re.compile(r"\s+([.,])")
_PUNTO_PEGADO = re.compile(r"\.([^\s\d])")
_VOCATIVOS = {
    "es": {"vexi", "por", "favor", "vale", "bueno", "ok"},
    "en": {"vexi", "please", "ok", "okay", "now"},
}

MENSAJES = {
    "es": {
        "despedida": "Listo, apago el micrófono hasta que me llames.",
        "conexion": "Tuve un problema para conectarme, intentá de nuevo.",
        "servidor": "El cerebro devolvió un error: {detalle}",
        "error": "Tuve un problema, intentá de nuevo.",
    },
    "en": {
        "despedida": "Done, I'll turn off the mic until you call me.",
        "conexion": "I couldn't connect, please try again.",
        "servidor": "The brain returned an error: {detalle}",
        "error": "Something went wrong, please try again.",
    },
}

# Frases que significan "calla / detente", no "adiós". Para éstas Vexi
# debe cortar el audio y quedarse en silencio, sin despedirse hablando.
SILENCIO = {
    "es": {
        "para", "pará", "para ya", "para ahora", "parar", "detente", "deténte",
        "detenete", "detener", "basta", "basta ya", "silencio", "silencio total",
        "callate", "cállate", "no hables", "no hables mas", "no hables más",
        "ya no hables", "deja de hablar", "dejá de hablar", "dejá de escuchar",
        "deja de escuchar", "quieto", "quieta",
    },
    "en": {
        "stop", "stop it", "stop now", "stop talking", "stop listening",
        "quiet", "be quiet", "silence", "enough", "shut up", "shut it",
        "no more", "no more talking", "hold on", "hold up", "wait",
    },
}


def idioma_valido(idioma):
    return "en" if str(idioma or "").lower().startswith("en") else "es"


def limpiar_para_voz(texto, idioma=None):
    """Deja el texto listo para Piper: Markdown fuera, pausas naturales."""
    if not texto:
        return ""
    limpio = str(texto)
    limpio = _BLOQUE_CODIGO.sub("", limpio)
    limpio = _CODIGO_EN_LINEA.sub(r"\1", limpio)
    limpio = _ENLACE.sub(r"\1", limpio)
    limpio = limpio.replace("¡", "").replace("!", "")
    # El signo de apertura no es una pausa: sólo el cierre se lee como punto.
    limpio = limpio.replace("¿", "").replace("?", ".")
    limpio = _ESPECIALES.sub(" ", limpio)
    limpio = _NO_PERMITIDO.sub(" ", limpio)
    limpio = re.sub(r"[\r\n]+", ". ", limpio)
    limpio = _REPETIDOS_PUNTO.sub(".", limpio)
    limpio = _REPETIDOS_COMA.sub(",", limpio)
    limpio = _ESPACIO_ANTES_PUNTO.sub(r"\1", limpio)
    limpio = _PUNTO_PEGADO.sub(r". \1", limpio)
    limpio = _ESPACIOS.sub(" ", limpio).strip()
    return limpio


def detalle_error_http(respuesta, limite=240):
    """Extrae el ``error`` del JSON de una respuesta 4xx/5xx.

    ``requests`` guarda el cuerpo aunque ``raise_for_status`` lance; leerlo
    antes permite explicar al usuario qué falló en vez de tragar el error.
    """
    datos = None
    try:
        datos = respuesta.json()
    except Exception:
        pass
    if isinstance(datos, dict):
        for clave in ("error", "mensaje", "message", "detail", "detalle", "respuesta", "pregunta"):
            valor = datos.get(clave)
            if isinstance(valor, str) and valor.strip():
                return _ESPACIOS.sub(" ", valor.strip())[:limite]
    texto = (getattr(respuesta, "text", "") or "").strip()
    if texto:
        return _ESPACIOS.sub(" ", texto)[:limite]
    return "HTTP " + str(getattr(respuesta, "status_code", "desconocido"))


def hay_pregunta_pendiente(datos):
    """¿El cerebro pidió un dato o una confirmación y espera la próxima respuesta?

    Sólo estos casos abren el micrófono sin wakeword. Una respuesta normal
    vuelve a escuchar "Vexi"; así Vexi nunca se oye a sí misma ni se pisa
    la reproducción anterior.
    """
    if not isinstance(datos, dict):
        return False
    return (
        bool(datos.get("requiereDatos"))
        or bool(datos.get("faltante"))
        or bool(datos.get("requiereConfirmacion"))
    )


def mensaje(clave, idioma=None, **params):
    plantilla = MENSAJES[idioma_valido(idioma)].get(clave, "")
    for nombre, valor in params.items():
        plantilla = plantilla.replace("{" + nombre + "}", str(valor))
    return plantilla


def es_silencio(texto, idioma=None):
    """¿La frase de salida pide callar (detente) en vez de despedirse?"""
    if not texto:
        return False
    normalizado = unicodedata.normalize("NFKD", str(texto).lower())
    normalizado = "".join(c for c in normalizado if not unicodedata.combining(c))
    normalizado = re.sub(r"[¡!¿?.,;:\"'\-_]+", " ", normalizado)
    lang = idioma_valido(idioma)
    vocativos = _VOCATIVOS[lang]
    palabras = [p for p in normalizado.split() if p and p not in vocativos]
    if not palabras or len(palabras) > 5:
        return False
    frase = " ".join(palabras)
    return frase in SILENCIO[lang]

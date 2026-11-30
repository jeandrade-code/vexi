#!/usr/bin/env python3
"""Lista sólo los micrófonos que se pueden usar AHORA mismo.

La invoca el panel admin en GET /api/microfonos. Es un proceso corto e
independiente de vexi.py: el selector debe funcionar aunque la voz esté
apagada. Escribe SOLO JSON en stdout para que el panel pueda parsearlo.

`sd.query_devices()` conserva entradas de hardware que ya no está conectado
(y en Windows añade nodos WDM-KS que no son micrófonos). Para no ofrecer un
dispositivo que luego fallaría, cada candidato se prueba con los mismos
parámetros que usa vexi.py (16000 Hz, 1 canal, int16): primero se valida el
formato y después se abre y se cierra el stream. Si no se puede abrir, no se
muestra. Escritura de audio: ninguna, la apertura dura milisegundos.
"""

import json


TASA_VOZ = 16000
CANALES = 1
TIPO = "int16"
BLOQUE = 128


def limpiar_nombre(valor):
    """PortAudio devuelve nombres con NUL y caracteres de control en Windows."""
    return "".join(ch for ch in str(valor or "") if ch.isprintable()).strip()


def opciones_api(nombre_api):
    """WASAPI necesita compartir el dispositivo para no expulsar a Vexi."""
    if "WASAPI" not in nombre_api.upper():
        return None
    try:
        return sd.WasapiSettings(exclusive=False)
    except Exception:
        return None


def tasa_utilizable(indice, nombre_api, es_default):
    """Comprueba que abra a 16 kHz, que es la tasa fija de la detección.

    Un dispositivo que sólo abre a 44,1/48 kHz sirve para otras cosas, pero
    vexi.py no podría usarlo para «Vexi» ni para barge-in: se descarta.
    """
    extra = opciones_api(nombre_api)
    try:
        sd.check_input_settings(
            device=indice, channels=CANALES, dtype=TIPO,
            samplerate=TASA_VOZ, extra_settings=extra,
        )
    except Exception:
        return None
    try:
        with sd.InputStream(
            device=indice, channels=CANALES, dtype=TIPO,
            samplerate=TASA_VOZ, blocksize=BLOQUE, extra_settings=extra,
        ):
            pass
        return TASA_VOZ
    except Exception:
        # El micrófono por defecto puede estar ya abierto por Vexi: el formato
        # es válido, así que sigue siendo un dispositivo usable.
        return TASA_VOZ if es_default else None


try:
    import sounddevice as sd

    dispositivos = []
    descartados = 0
    prediccion = None
    try:
        prediccion = int(sd.query_devices(kind="input")["index"])
    except Exception:
        prediccion = None

    try:
        hostapis = sd.query_hostapis()
    except Exception:
        hostapis = []

    for indice, info in enumerate(sd.query_devices()):
        try:
            canales = int(info.get("max_input_channels") or 0)
        except (TypeError, ValueError):
            canales = 0
        if canales <= 0:
            continue
        nombre = limpiar_nombre(info.get("name")) or f"Dispositivo {indice}"
        try:
            hostapi = int(info.get("hostapi") or 0)
        except (TypeError, ValueError):
            hostapi = 0
        if 0 <= hostapi < len(hostapis):
            api_nombre = limpiar_nombre(hostapis[hostapi].get("name"))
        else:
            api_nombre = ""
        es_default = indice == prediccion
        tasa = tasa_utilizable(indice, api_nombre, es_default)
        if tasa is None:
            descartados += 1
            continue
        dispositivos.append({
            # El nombre solo puede repetirse entre APIs de host: el id lo
            # desambigua y vexi.py lo resuelve al abrir el micrófono.
            "id": f"{nombre}|{hostapi}",
            "nombre": nombre,
            "hostapi": hostapi,
            "hostapi_nombre": api_nombre,
            "indice": indice,
            "sample_rate": tasa,
            "es_default": es_default,
        })

    # Windows imprime en cp1252: con caracteres literales el panel leería
    # "Micr?fono". Escapar cada carácter como \uXXXX hace que JSON.parse
    # restaure las tildes sea cual sea la codepage de la consola.
    print(json.dumps({
        "ok": True,
        "dispositivos": dispositivos,
        "descartados": descartados,
    }, ensure_ascii=True))
except Exception as exc:  # sounddevice ausente, sin dispositivos, etc.
    print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=True))

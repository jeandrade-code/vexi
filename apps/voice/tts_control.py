"""Control serializado de la reproducción de voz (sin modelos ni audio).

`vexi.py` sintetiza en un hilo y reproduce en ese mismo hilo. Si llegara a
hablarse dos veces seguidas (por ejemplo, «detente» y una respuesta nueva),
los hilos podían solaparse: el segundo limpiaba el evento de parada del
primero, `hilo_voz` apuntaba sólo al último y el flag `esta_hablando` podía
bajar antes de que el audio viejo terminara.

Este módulo concentra ese estado en un solo objeto con condición:

* `preparar()` cancela y espera la reproducción anterior antes de autorizar
  una nueva;
* cada hilo recibe una generación y sale si deja de ser la actual;
* `finalizar()` sólo limpia el estado si pertenece a la generación vigente;
* `esperar()` bloquea hasta que el hilo actual termina de verdad.

No importa `sounddevice`, `piper` ni la base de datos: se prueba con
`python -m unittest apps.voice.test_tts_control`.
"""

from __future__ import annotations

import threading
import time


class ControlTTS:
    """Estado compartido de una sola reproducción de voz a la vez."""

    def __init__(self, timeout_cancelacion: float = 10.0):
        self.timeout_cancelacion = float(timeout_cancelacion)
        self._cond = threading.Condition()
        self._evento_detener = threading.Event()
        self._generacion = 0
        self._hilo = None
        self._hablando = False
        self._ultimo_fin = 0.0

    @property
    def evento_detener(self):
        return self._evento_detener

    @property
    def hablando(self) -> bool:
        with self._cond:
            return self._hablando

    @property
    def hilo(self):
        with self._cond:
            return self._hilo

    @property
    def generacion(self) -> int:
        with self._cond:
            return self._generacion

    @property
    def ultimo_fin(self) -> float:
        with self._cond:
            return self._ultimo_fin

    def pedir_detencion(self) -> None:
        """Pide cortar la reproducción actual (barge-in / «detente»)."""
        self._evento_detener.set()

    def preparar(self) -> int:
        """Cancela lo anterior, espera y devuelve la nueva generación.

        Se llama desde el hilo que quiere hablar, antes de crear el hilo de
        síntesis. La espera se hace con `Condition.wait`, así que el hilo
        viejo puede notificar su `finalizar()` sin bloquearse.
        """
        with self._cond:
            anterior = self._hilo
            if anterior is not None and anterior.is_alive():
                self._evento_detener.set()
                limite = time.monotonic() + self.timeout_cancelacion
                while (self._hilo is anterior and anterior.is_alive()
                       and time.monotonic() < limite):
                    self._cond.wait(0.05)
            self._generacion += 1
            generacion = self._generacion
            self._evento_detener.clear()
            self._hablando = True
            return generacion

    def registrar_hilo(self, hilo) -> None:
        """Publica el hilo creado para la generación ya preparada."""
        with self._cond:
            self._hilo = hilo
            self._cond.notify_all()

    def es_actual(self, generacion: int) -> bool:
        with self._cond:
            return generacion == self._generacion

    def debe_cortar(self, generacion: int) -> bool:
        """¿Este hilo debe dejar de escribir audio?"""
        return self._evento_detener.is_set() or not self.es_actual(generacion)

    def finalizar(self, generacion: int) -> None:
        """Cierra una generación. Una vieja nunca apaga a la nueva."""
        with self._cond:
            if generacion == self._generacion:
                self._hablando = False
                self._ultimo_fin = time.time()
                self._hilo = None
            self._cond.notify_all()

    def esperar(self, timeout: float = 4.0) -> bool:
        """Espera a que termine el hilo vigente. Devuelve False si expira."""
        limite = time.monotonic() + max(0.0, float(timeout))
        with self._cond:
            while True:
                actual = self._hilo
                if not self._hablando and not (actual is not None and actual.is_alive()):
                    return True
                restante = limite - time.monotonic()
                if restante <= 0:
                    return False
                self._cond.wait(min(0.05, restante))

    def en_guarda(self, segundos: float) -> bool:
        """¿Estamos en la ventana de reverberación posterior al habla?"""
        if not self._ultimo_fin:
            return False
        return (time.time() - self._ultimo_fin) < float(segundos)

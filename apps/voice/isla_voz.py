"""Isla flotante de voz: indicador nativo, sin ventana de navegador.

Vive dentro del proceso de `vexi.py`, en un hilo daemon de Tkinter. Al no
crear una segunda ventana top-level de la app ni un proceso extra, no aparece
en la barra de tareas ni en Alt+Tab: es una herramienta (``WS_EX_TOOLWINDOW``),
sin activación (``WS_EX_NOACTIVATE``), siempre encima y con el fondo recortado
(``-transparentcolor``).

El hilo principal de voz sólo llama a `emitir()`, `ocultar()` y `cerrar()`.
Tkinter se importa de forma perezosa: si no hay pantalla o el sistema no puede
crear la ventana, los eventos se descartan y la voz sigue funcionando igual.
"""

from __future__ import annotations

import math
import os
import queue
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from estado_isla import color, normalizar, nivel_audio, texto, visible  # noqa: E402

# -----------------------------------------------------------------------------
# Tokens del componente. Son un subconjunto de los tokens reales del panel:
# grafito frío, lavanda de Wexite y acentos semánticos, no un tema nuevo.
# -----------------------------------------------------------------------------
FRAME_MS = 33
IDLE_FRAME_MS = 100
ALTO = 56
ANCHO_MINIMO = 58
ANCHO_MAXIMO = 252
MARGEN_SUPERIOR = 18
MARGEN_LATERAL = 12

TRANSPARENTE = "#010203"       # clave de transparencia; nunca se dibuja
MARCA = "#9FA0FD"              # lavanda oficial: identidad del logotipo
SUPERFICIE = "#121219"         # grafito profundo, opaco para no depender del fondo
APERTURA = "#181820"
BORDE = "#48485A"              # filo definido, sin halo ni sombra dura
BORDE_SUAVE = "#30303F"
TEXTO = "#F3F3F7"

# Composición: núcleo de marca, cámara de señal y etiqueta a la derecha.
NUCLEO_X = 28.0
NUCLEO_RADIO = 18.5
SENAL_X = 72.0
SENAL_ESPACIO = 8.0
SENAL_BARRAS = 5
RADIO_DERECHO_BASE = 15.0
SENAL_EXTREMO = SENAL_X + (SENAL_BARRAS - 1) * SENAL_ESPACIO + 3.0
CONTENIDO_MARGEN = 8.0
ETIQUETA_PADDING = 18.0
ETIQUETA_SEPARACION = 14.0
ETIQUETA_X = SENAL_X + (SENAL_BARRAS - 1) * SENAL_ESPACIO + ETIQUETA_SEPARACION
RUTA_LOGO = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "assets", "logo_isla.png"
)

# Movimiento: 30 fps visible y 10 fps en reposo. Las tasas son exponenciales
# y se aplican una sola vez: no hay easing cúbico encadenado encima.
_TASA_APERTURA = 13.0
_TASA_CIERRE = 15.0
_TASA_CONTENIDO_ENTRADA = 19.2
_TASA_CONTENIDO_SALIDA = 21.0
_TASA_ANCHO = 10.5
_TASA_ANCHO_CIERRE = 12.8
_TASA_CAMBIO = 16.0
_TASA_NIVEL_ATAQUE = 24.0
_TASA_NIVEL_SUELTO = 7.0
_TASA_NIVEL_EXPIRADO = 18.0
_NIVEL_VIGENCIA_S = 0.35
_REFRESCO_MONITOR_S = 1.0


def _suavizado_salida(valor):
    """Ease-out exponencial, acotado y sin rebote."""
    t = min(1.0, max(0.0, float(valor)))
    return 1 - (1 - t) ** 3


def _suavizado_rebote(valor):
    """Compatibilidad histórica; el rediseño no usa rebote visual."""
    t = min(1.0, max(0.0, float(valor)))
    c = 1.70158 * 0.45
    p = t - 1
    return 1 + (c + 1) * p ** 3 + c * p ** 2


_RGB_CACHE = {}


def _hex_a_rgb(valor):
    clave = str(valor)
    if clave not in _RGB_CACHE:
        hexadecimal = clave.lstrip("#")
        _RGB_CACHE[clave] = tuple(
            int(hexadecimal[i:i + 2], 16) for i in (0, 2, 4)
        )
    return _RGB_CACHE[clave]


def _mezclar(uno, dos, proporcion):
    """Mezcla dos colores hex; también sirve para simular opacidad."""
    p = min(1.0, max(0.0, float(proporcion)))
    a, b = _hex_a_rgb(uno), _hex_a_rgb(dos)
    return "#%02X%02X%02X" % tuple(
        int(round(a[i] + (b[i] - a[i]) * p)) for i in range(3)
    )


def _color_borde(profundidad):
    """Disuelve el filo antes de que la silueta termine de cerrarse.

    Durante la salida, el borde deja de competir con el cuerpo y se funde
    con la superficie. Así la contracción termina como una desaparición
    limpia, sin un marco luminoso que se encoge y deja un resto duro.
    """
    return _mezclar(SUPERFICIE, BORDE, profundidad)


def _acercar(actual, objetivo, dt, tasa):
    """Suavizado exponencial independiente de la frecuencia de fotogramas."""
    factor = 1 - math.exp(-max(0.0, float(dt)) * max(0.0, float(tasa)))
    return actual + (objetivo - actual) * factor


def _monitor_preferido(monitor_cursor, monitor_ventana):
    """Prioriza la pantalla bajo el cursor y usa la activa como respaldo."""
    return monitor_cursor or monitor_ventana


def _suavizar_nivel(actual, objetivo, dt):
    """Envolvente con ataque rápido y caída suave para evitar saltos."""
    actual = min(1.0, max(0.0, float(actual)))
    objetivo = min(1.0, max(0.0, float(objetivo)))
    velocidad = _TASA_NIVEL_ATAQUE if objetivo >= actual else _TASA_NIVEL_SUELTO
    return _acercar(actual, objetivo, dt, velocidad)


def _puntos_capsula(x0, y0, x1, y1, radio_izquierdo, radio_derecho, pasos=32):
    """Muestra una silueta continua mediante curvas Bézier cúbicas.

    Las curvas usan los puntos de control reales de un cuarto de círculo; los
    anteriores tiraban del borde hacia dentro y producían pequeños dientes
    al contraerse la isla. Los segmentos rectos quedan perfectamente
    horizontales y los cuatro remates fluyen sin cambios de curvatura.
    """
    x0, y0, x1, y1 = map(float, (x0, y0, x1, y1))
    alto = max(2.0, y1 - y0)
    r = max(1.0, min(float(radio_izquierdo), alto / 2))
    rd = max(1.0, min(float(radio_derecho), alto / 2))
    pasos = max(8, int(pasos))
    constante = 0.5522847498307936
    puntos = []

    def agregar(x, y):
        if puntos:
            ultimo_x, ultimo_y = puntos[-1]
            if abs(ultimo_x - x) < 0.0001 and abs(ultimo_y - y) < 0.0001:
                return
        puntos.append((x, y))

    def cubica(inicio, control_a, control_b, final):
        for indice in range(1, pasos + 1):
            t = indice / pasos
            u = 1 - t
            agregar(
                u ** 3 * inicio[0] + 3 * u * u * t * control_a[0]
                + 3 * u * t * t * control_b[0] + t ** 3 * final[0],
                u ** 3 * inicio[1] + 3 * u * u * t * control_a[1]
                + 3 * u * t * t * control_b[1] + t ** 3 * final[1],
            )

    # Superior: recta impecable y cuarto de círculo exacto.
    agregar(x0 + r, y0)
    agregar(x1 - rd, y0)
    cubica(
        (x1 - rd, y0),
        (x1 - rd + constante * rd, y0),
        (x1, y0 + rd - constante * rd),
        (x1, y0 + rd),
    )

    # Lateral derecho, inferior y semicírculo izquierdo.
    agregar(x1, y1 - rd)
    cubica(
        (x1, y1 - rd),
        (x1, y1 - rd + constante * rd),
        (x1 - rd + constante * rd, y1),
        (x1 - rd, y1),
    )
    agregar(x0 + r, y1)
    cubica(
        (x0 + r, y1),
        (x0 + r - constante * r, y1),
        (x0, y1 - r + constante * r),
        (x0, y1 - r),
    )
    agregar(x0, y0 + r)
    cubica(
        (x0, y0 + r),
        (x0, y0 + r - constante * r),
        (x0 + r - constante * r, y0),
        (x0 + r, y0),
    )
    # Tk cierra el polígono automáticamente: no repetimos el primer punto.
    if abs(puntos[-1][0] - puntos[0][0]) < 0.0001 and abs(
        puntos[-1][1] - puntos[0][1]
    ) < 0.0001:
        puntos.pop()
    return puntos


def _ancho_para_etiqueta(ancho_texto):
    """Convierte la medida de una etiqueta en un ancho estable y legible."""
    base = SENAL_X + (SENAL_BARRAS - 1) * SENAL_ESPACIO
    base += ETIQUETA_SEPARACION + ETIQUETA_PADDING
    return float(max(ANCHO_MINIMO, min(ANCHO_MAXIMO, base + float(ancho_texto))))


def _radio_derecho_para_ancho(ancho, radio_izquierdo):
    """Convierte el remate estrecho en un círculo al llegar al tamaño mínimo."""
    rango = max(1.0, ANCHO_MAXIMO - ANCHO_MINIMO)
    progreso = min(1.0, max(0.0, (float(ancho) - ANCHO_MINIMO) / rango))
    return float(radio_izquierdo) + (
        RADIO_DERECHO_BASE - float(radio_izquierdo)
    ) * progreso


def _cobertura_contenido(ancho, extremo_derecho, margen=CONTENIDO_MARGEN):
    """Oculta contenido antes de que el borde pueda recortarlo.

    La cobertura llega a cero exactamente cuando el borde exterior alcanza
    el último píxel del indicador o de la etiqueta. Así el Canvas nunca
    muestra fragmentos de texto o barras cortados durante la contracción.
    """
    margen = max(0.001, float(margen))
    borde_derecho = float(ancho) - 3.0
    return min(1.0, max(0.0, (borde_derecho - float(extremo_derecho)) / margen))


class IslaVoz:
    """Publica estados de voz en una isla visual sin bloquear el pipeline."""

    def __init__(self, frame_ms=FRAME_MS):
        self._cola = queue.Queue(maxsize=256)
        self._listo = threading.Event()
        self._activa = threading.Event()
        self._cerrar = threading.Event()
        self._bloqueo = threading.Lock()
        self._secuencia = 0
        self._ultima_secuencia = -1
        self._hilo = None
        self._hwnd = None
        self.frame_ms = max(8, int(frame_ms))

        self._root = None
        self._canvas = None
        self._fuente = None
        self._estado = None
        self._estado_anterior = None
        self._idioma = "es"
        self._nivel = 0.0
        self._nivel_suave = 0.0
        self._tiene_nivel = False
        self._ultimo_nivel = 0.0
        self._apertura = 0.0
        self._contenido = 0.0
        self._cambio = 1.0
        self._ancho = float(ANCHO_MINIMO)
        self._ancho_objetivo = float(ANCHO_MINIMO)
        self._etiqueta = ""
        self._etiqueta_saliente = ""
        self._ancho_etiqueta = 0.0
        self._ancho_etiqueta_saliente = 0.0
        self._ultimo = time.monotonic()
        self._ultimo_refresco_monitor = 0.0
        self._area_trabajo = None
        self._geometria_actual = None
        self._ventana_visible = False
        self._alfa_nativo = None
        self._capsulas = {}
        self._logo = None
        self._fallo_grafico = False
        self._fallo_reportado = False
        self._ids = {}
        self._borde_actual = None
        self._borde_nucleo_actual = None

    # ---------------- API USADA POR vexi.py ----------------
    def iniciar(self):
        """Arranca el hilo de la isla. Nunca lanza una excepción a la voz."""
        if os.environ.get("VEXI_ISLA_VOZ", "1").strip().lower() in ("0", "false", "no"):
            return False
        if self._hilo is not None and self._hilo.is_alive():
            return self._activa.is_set() and not self._cerrar.is_set()
        try:
            self._cerrar.clear()
            self._activa.clear()
            self._listo.clear()
            self._fallo_grafico = False
            self._fallo_reportado = False
            self._borde_actual = None
            self._borde_nucleo_actual = None
            self._estado = None
            self._estado_anterior = None
            self._etiqueta = ""
            self._etiqueta_saliente = ""
            self._ancho_etiqueta = 0.0
            self._ancho_etiqueta_saliente = 0.0
            self._apertura = 0.0
            self._contenido = 0.0
            self._cambio = 1.0
            self._nivel = 0.0
            self._nivel_suave = 0.0
            self._tiene_nivel = False
            self._ultimo_nivel = 0.0
            self._ventana_visible = False
            self._alfa_nativo = None
            self._geometria_actual = None
            self._hilo = threading.Thread(
                target=self._bucle_tk, name="isla-voz", daemon=True
            )
            self._hilo.start()
            if not self._listo.wait(2):
                self._cerrar.set()
                self._hilo.join(timeout=0.25)
                print("[isla] la interfaz no respondió a tiempo; la voz continúa sin indicador")
                return False
        except Exception as exc:
            print(f"[isla] no se pudo iniciar; la voz continúa sin indicador: {exc}")
            return False
        return self._activa.is_set()

    def emitir(self, estado, nivel=None, idioma=None):
        """Encola un estado. Los niveles se pueden enviar a 30 fps sin bloquear."""
        try:
            with self._bloqueo:
                self._secuencia += 1
                evento = {
                    "seq": self._secuencia,
                    "estado": normalizar(estado),
                    "nivel": nivel_audio(nivel) if nivel is not None else None,
                    "idioma": idioma,
                }
                if self._cerrar.is_set():
                    return
                hilo_vivo = (
                    self._hilo is not None and self._hilo.is_alive()
                )
                if not self._activa.is_set() and not hilo_vivo:
                    return
                self._encolar_evento(evento)
        except Exception:
            # La señalización visual es best-effort: nunca debe romper la voz.
            return

    def _encolar_evento(self, evento):
        """Encola sin bloquear y conserva el último dato útil si se llena."""
        try:
            self._cola.put_nowait(evento)
            return
        except queue.Full:
            pass

        pendientes = []
        while True:
            try:
                pendientes.append(self._cola.get_nowait())
            except queue.Empty:
                break

        # El evento entrante siempre contiene el estado más reciente. Sólo se
        # recuperan nivel e idioma de eventos del mismo estado; así una cola
        # saturada no puede mezclar una medición vieja con un estado nuevo.
        if evento.get("nivel") is None:
            for anterior in reversed(pendientes):
                if anterior.get("estado") == evento.get("estado"):
                    nivel = anterior.get("nivel")
                    if nivel is not None:
                        evento["nivel"] = nivel
                        break
        if not evento.get("idioma"):
            for anterior in reversed(pendientes):
                if anterior.get("estado") == evento.get("estado"):
                    idioma = anterior.get("idioma")
                    if idioma:
                        evento["idioma"] = idioma
                        break
        self._cola.put_nowait(evento)

    def mostrar(self, estado, nivel=None, idioma=None):
        """Adaptador compatible con la API histórica documentada.

        El pipeline actual usa `emitir()`. Este alias evita romper consumidores
        antiguos que todavía llamaban `mostrar(estado)`.
        """
        self.emitir(estado, nivel=nivel, idioma=idioma)

    def ocultar(self):
        self.emitir("ocultar")

    def cerrar(self):
        """Pide ocultar y cerrar el hilo al apagar la voz."""
        self._cerrar.set()
        self._activa.clear()
        hilo = self._hilo
        if hilo is not None and hilo is not threading.current_thread():
            hilo.join(timeout=0.75)

    # ---------------- HILO DE LA INTERFAZ ----------------
    def _bucle_tk(self):
        root = None
        try:
            import tkinter as tk
            import tkinter.font as tkfont

            self._preparar_dpi()
            root = tk.Tk()
            root.withdraw()
            root.overrideredirect(True)
            root.resizable(False, False)
            root.attributes("-topmost", True)
            if not root.attributes("-topmost"):
                raise RuntimeError("Windows no confirmó topmost")
            if sys.platform == "win32":
                # En Windows son invariantes: si no pueden garantizarse, la
                # isla no debe aparecer ni arriesgar el foco o la taskbar.
                root.attributes("-toolwindow", True)
                root.attributes("-transparentcolor", TRANSPARENTE)
            else:
                # Segunda barrera contra la barra de tareas, aunque
                # overrideredirect ya basta en Windows.
                try:
                    root.attributes("-toolwindow", True)
                except tk.TclError:
                    pass
                try:
                    root.attributes("-transparentcolor", TRANSPARENTE)
                except tk.TclError:
                    pass
            root.configure(bg=TRANSPARENTE)

            canvas = tk.Canvas(
                root, width=1, height=1, bg=TRANSPARENTE,
                highlightthickness=0, bd=0, takefocus=False,
            )
            canvas.pack(fill="both", expand=True)
            canvas.bind("<Button-1>", self._al_pulsar)

            self._root = root
            self._canvas = canvas
            self._fuente = self._crear_fuente(root, tkfont)
            self._logo = self._cargar_logo(root, tk)
            self._crear_escena(canvas)
            self._ancho_objetivo = float(ANCHO_MINIMO)
            root.update_idletasks()
            self._estilo_nativo(root)
            self._ultimo = time.monotonic()
            self._activa.set()
            self._listo.set()
            self._tick()
            root.mainloop()
        except Exception as exc:
            print(f"[isla] interfaz no disponible; la voz sigue sin indicador: {exc}")
            self._listo.set()
        finally:
            self._activa.clear()
            if root is not None:
                try:
                    root.destroy()
                except Exception:
                    pass
            self._root = None
            self._canvas = None
            self._fuente = None
            self._logo = None
            self._ventana_visible = False

    def _crear_fuente(self, root, tkfont):
        """Segoe UI Variable cuando existe; nunca depende de una fuente web."""
        for familia in (
            "Segoe UI Variable Text Semibold",
            "Segoe UI Semibold",
            "Segoe UI",
        ):
            try:
                fuente = tkfont.Font(root=root, family=familia, size=11)
                if str(fuente.actual("family")).lower() == familia.lower():
                    return fuente
            except Exception:
                continue
        return tkfont.Font(root=root, family="Segoe UI", size=11)

    def _cargar_logo(self, root, tk):
        """Carga el PNG derivado exactamente de `images/logo.svg`.

        Tk 8.6 no dibuja SVG de forma nativa. El asset conserva el trazo
        lavanda oficial y evita una dependencia de renderizado en runtime.
        """
        try:
            logo = tk.PhotoImage(master=root, file=RUTA_LOGO)
        except Exception:
            return None
        return logo

    def _preparar_dpi(self):
        """Coordenadas físicas en pantallas con escalado de Windows."""
        if sys.platform != "win32":
            return
        try:
            import ctypes
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            try:
                import ctypes
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass

    def _estilo_nativo(self, root):
        """Herramienta sin activación: ni taskbar, ni robo de foco."""
        if sys.platform != "win32":
            return
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        user32.GetParent.argtypes = [wintypes.HWND]
        user32.GetParent.restype = wintypes.HWND
        user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
        user32.GetWindowLongW.restype = ctypes.c_long
        user32.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_long]
        user32.SetWindowLongW.restype = ctypes.c_long

        identificador = root.winfo_id()
        valor = int(identificador, 0) if isinstance(identificador, str) else int(identificador)
        padre = int(user32.GetParent(wintypes.HWND(valor)) or 0)
        self._hwnd = padre or valor
        hwnd = wintypes.HWND(self._hwnd)
        gwl_exstyle = -20
        ws_ex_toolwindow = 0x00000080
        ws_ex_noactivate = 0x08000000
        actual = int(user32.GetWindowLongW(hwnd, gwl_exstyle)) & 0xFFFFFFFF
        user32.SetWindowLongW(
            hwnd, gwl_exstyle,
            actual | ws_ex_toolwindow | ws_ex_noactivate,
        )
        confirmado = int(user32.GetWindowLongW(hwnd, gwl_exstyle)) & 0xFFFFFFFF
        required = ws_ex_toolwindow | ws_ex_noactivate
        if confirmado & required != required:
            raise RuntimeError("Windows no confirmó toolwindow/noactivate")

    def _al_pulsar(self, _evento):
        """Punto de extensión: hoy no hace nada a propósito.

        La interacción se decidirá después; mientras tanto la isla no cambia
        el foco ni cancela la voz. No se usa `WS_EX_TRANSPARENT` para poder
        añadir acciones sin recrear la ventana.
        """
        return None

    # ---------------- EVENTOS Y ANIMACIÓN ----------------
    def _aplicar_eventos(self):
        """Consolida la cola sin mezclar niveles de estados distintos."""
        secuencia = self._ultima_secuencia
        estado_final = None
        nivel_final = None
        idioma_final = None
        recibio_nivel = False

        while True:
            try:
                evento = self._cola.get_nowait()
            except queue.Empty:
                break
            if evento.get("seq", 0) <= secuencia:
                continue
            secuencia = evento["seq"]
            estado_evento = evento.get("estado")
            if estado_evento is not None:
                if estado_evento != estado_final:
                    # Un nivel pertenece al estado que lo acompaña. Si cambió el
                    # estado en el mismo tick, el nivel anterior no se filtra.
                    nivel_final = None
                estado_final = estado_evento
            if evento.get("nivel") is not None:
                nivel_final = evento["nivel"]
                recibio_nivel = True
            if evento.get("idioma"):
                idioma_final = evento["idioma"]

        self._ultima_secuencia = secuencia
        if estado_final is None:
            return recibio_nivel

        cambio_estado = estado_final != self._estado
        cambio_idioma = idioma_final is not None and idioma_final != self._idioma

        if cambio_estado:
            anterior = self._estado
            self._estado_anterior = anterior if visible(anterior) else None
            self._cambio = 0.0 if self._estado_anterior else 1.0
            self._nivel = 0.0
            self._nivel_suave = 0.0
            self._tiene_nivel = False
            self._ultimo_nivel = 0.0
            self._estado = estado_final
            if visible(self._estado):
                self._refrescar_area_trabajo()

        if cambio_idioma:
            self._idioma = idioma_final

        if cambio_estado or cambio_idioma:
            etiqueta_anterior = self._etiqueta
            self._etiqueta = texto(self._estado, self._idioma)
            self._etiqueta_saliente = etiqueta_anterior
            self._ancho_etiqueta_saliente = self._medir_etiqueta(
                etiqueta_anterior
            )
            self._cambio = 0.0 if etiqueta_anterior and self._etiqueta != etiqueta_anterior else 1.0
            if not cambio_estado:
                # Un cambio de idioma no debe volver a mezclar dos indicadores.
                self._estado_anterior = None
            self._ancho_objetivo = self._calcular_ancho_objetivo()

        if nivel_final is not None:
            self._nivel = nivel_final
            self._tiene_nivel = True
            self._ultimo_nivel = time.monotonic()
        elif cambio_estado:
            self._nivel = 0.0
            self._nivel_suave = 0.0
            self._tiene_nivel = False
            self._ultimo_nivel = 0.0
        return recibio_nivel

    def _medir_etiqueta(self, etiqueta):
        """Mide una etiqueta sin hacer que el dibujo dependa de la fuente."""
        if not etiqueta:
            return 0.0
        if self._fuente is None:
            return 76.0
        try:
            return float(self._fuente.measure(etiqueta))
        except Exception:
            return 76.0

    def _extremo_etiqueta(self):
        """Extremo derecho seguro de la etiqueta que entra."""
        return ETIQUETA_X + self._ancho_etiqueta + 6.0

    def _extremo_etiqueta_saliente(self):
        """Extremo derecho seguro de la etiqueta que sale."""
        return ETIQUETA_X + self._ancho_etiqueta_saliente + 6.0

    def _calcular_ancho_objetivo(self):
        """Ancho estable por estado e idioma; la etiqueta nunca se recorta."""
        if self._fuente is None or not visible(self._estado):
            self._ancho_etiqueta = 0.0
            return float(ANCHO_MINIMO)
        etiqueta = self._etiqueta or texto(self._estado, self._idioma)
        medida = self._medir_etiqueta(etiqueta)
        self._ancho_etiqueta = medida
        return _ancho_para_etiqueta(medida)

    def _tick(self):
        root = self._root
        if root is None:
            return

        objetivo = 0.0
        try:
            if self._cerrar.is_set():
                self._destruir_root(root)
                return

            ahora = time.monotonic()
            dt = min(0.1, max(0.0, ahora - self._ultimo))
            self._ultimo = ahora
            recibio_nivel = self._aplicar_eventos()

            objetivo = 1.0 if visible(self._estado) else 0.0
            if objetivo:
                self._apertura = _acercar(
                    self._apertura, 1.0, dt, _TASA_APERTURA
                )
                self._contenido = _acercar(
                    self._contenido, 1.0, dt, _TASA_CONTENIDO_ENTRADA
                )
            else:
                self._apertura = _acercar(
                    self._apertura, 0.0, dt, _TASA_CIERRE
                )
                self._contenido = _acercar(
                    self._contenido, 0.0, dt, _TASA_CONTENIDO_SALIDA
                )
            self._cambio = _acercar(self._cambio, 1.0, dt, _TASA_CAMBIO)
            self._actualizar_nivel(dt, ahora, recibio_nivel)

            ancho_destino = self._ancho_objetivo if objetivo else float(ANCHO_MINIMO)
            tasa_ancho = _TASA_ANCHO if objetivo else _TASA_ANCHO_CIERRE
            self._ancho = _acercar(
                self._ancho, ancho_destino, dt, tasa_ancho
            )
            if abs(self._ancho - ancho_destino) < 0.25:
                self._ancho = ancho_destino

            # Una sola curva gobierna el alfa. El contenido y el ancho tienen
            # su propio progreso, pero nunca se suavizan dos veces.
            alfa = 0.985 * max(0.0, min(1.0, self._apertura))
            if alfa <= 0.01 and not objetivo:
                if self._ventana_visible:
                    try:
                        root.withdraw()
                    except Exception:
                        pass
                    self._ventana_visible = False
                    self._alfa_nativo = None
            else:
                try:
                    if not self._ventana_visible:
                        root.deiconify()
                        root.lift()
                        self._ventana_visible = True
                    alfa_render = round(max(0.01, min(1.0, alfa)), 3)
                    if (
                        self._alfa_nativo is None
                        or abs(self._alfa_nativo - alfa_render) >= 0.002
                    ):
                        root.attributes("-alpha", alfa_render)
                        self._alfa_nativo = alfa_render
                except Exception:
                    pass
                self._ubicar(ahora)
                if not self._fallo_grafico:
                    try:
                        self._dibujar(ahora)
                    except Exception as exc:
                        self._fallo_grafico = True
                        self._reportar_fallo(exc)
                        try:
                            root.withdraw()
                        except Exception:
                            pass
                        self._ventana_visible = False
                        self._alfa_nativo = None
        except Exception as exc:
            self._fallo_grafico = True
            self._reportar_fallo(exc)
        finally:
            # `cerrar()` puede activarse durante el propio frame. En ese caso
            # se destruye la ventana aquí; sin esta rama, mainloop podría
            # quedar esperando sin otro callback.
            if self._cerrar.is_set():
                self._destruir_root(root)
                return
            if self._root is not None:
                animando = (
                    bool(objetivo)
                    or self._apertura > 0.01
                    or self._contenido > 0.01
                    or self._cambio < 0.999
                )
                intervalo = self.frame_ms if animando else IDLE_FRAME_MS
                try:
                    self._root.after(intervalo, self._tick)
                except Exception:
                    pass

    def _actualizar_nivel(self, dt, ahora, recibio_nivel):
        """Mantiene el nivel sólo mientras llegan muestras recientes."""
        if recibio_nivel:
            self._tiene_nivel = True
            self._ultimo_nivel = ahora
        elif (
            self._tiene_nivel
            and ahora - self._ultimo_nivel > _NIVEL_VIGENCIA_S
        ):
            self._tiene_nivel = False

        if not self._tiene_nivel and self._nivel > 0.0:
            self._nivel = _acercar(
                self._nivel, 0.0, dt, _TASA_NIVEL_EXPIRADO
            )
        self._nivel_suave = _suavizar_nivel(
            self._nivel_suave, self._nivel, dt
        )

    def _destruir_root(self, root):
        try:
            root.destroy()
        except Exception:
            pass
        self._root = None
        self._canvas = None
        self._ventana_visible = False

    def _reportar_fallo(self, exc):
        if self._fallo_reportado:
            return
        self._fallo_reportado = True
        print(f"[isla] se desactivó el indicador gráfico; la voz continúa: {exc}")

    def _refrescar_area_trabajo(self):
        """Obtiene el área útil del monitor donde está el cursor."""
        root = self._root
        if root is None:
            return
        if sys.platform != "win32":
            self._area_trabajo = (
                0, 0, int(root.winfo_screenwidth()), int(root.winfo_screenheight())
            )
            return
        try:
            import ctypes
            from ctypes import wintypes

            class MONITORINFO(ctypes.Structure):
                _fields_ = [
                    ("cbSize", wintypes.DWORD),
                    ("rcMonitor", wintypes.RECT),
                    ("rcWork", wintypes.RECT),
                    ("dwFlags", wintypes.DWORD),
                ]

            user32 = ctypes.windll.user32
            user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
            user32.GetCursorPos.restype = wintypes.BOOL
            user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
            user32.MonitorFromPoint.restype = wintypes.HANDLE
            user32.GetForegroundWindow.restype = wintypes.HWND
            user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
            user32.MonitorFromWindow.restype = wintypes.HANDLE
            user32.GetMonitorInfoW.argtypes = [
                wintypes.HANDLE, ctypes.POINTER(MONITORINFO)
            ]
            user32.GetMonitorInfoW.restype = wintypes.BOOL

            # El cursor manda: la isla sigue la pantalla que el usuario está
            # mirando, aunque la ventana activa pertenezca a otro monitor.
            monitor_cursor = None
            punto = wintypes.POINT()
            if user32.GetCursorPos(ctypes.byref(punto)):
                monitor_cursor = user32.MonitorFromPoint(punto, 2)

            monitor_ventana = None
            foreground = int(user32.GetForegroundWindow() or 0)
            if foreground and foreground != self._hwnd:
                monitor_ventana = user32.MonitorFromWindow(
                    wintypes.HWND(foreground), 2  # MONITOR_DEFAULTTONEAREST
                )

            monitor = _monitor_preferido(monitor_cursor, monitor_ventana)
            if not monitor:
                return

            info = MONITORINFO()
            info.cbSize = ctypes.sizeof(MONITORINFO)
            if not user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
                return
            area = info.rcWork
            self._area_trabajo = (
                int(area.left), int(area.top), int(area.right), int(area.bottom)
            )
        except Exception:
            self._area_trabajo = None

    def _ubicar(self, ahora=None):
        """Centro superior del monitor del cursor, dentro del área útil."""
        root = self._root
        if root is None:
            return
        if ahora is None:
            ahora = time.monotonic()
        if ahora - self._ultimo_refresco_monitor >= _REFRESCO_MONITOR_S:
            self._ultimo_refresco_monitor = ahora
            self._refrescar_area_trabajo()

        area = self._area_trabajo
        if area is None:
            area = (0, 0, int(root.winfo_screenwidth()), int(root.winfo_screenheight()))
        izquierda, arriba, derecha, abajo = area
        area_ancho = max(1, derecha - izquierda)
        area_alto = max(1, abajo - arriba)
        ancho = self._ancho_render()
        x = izquierda + max(MARGEN_LATERAL, (area_ancho - ancho) // 2)
        x = min(x, izquierda + area_ancho - ancho - MARGEN_LATERAL)
        y = arriba + min(MARGEN_SUPERIOR, max(0, area_alto - ALTO))
        geometria = f"{ancho}x{ALTO}{_signo(x)}{_signo(y)}"
        if geometria != self._geometria_actual:
            try:
                root.geometry(geometria)
                self._geometria_actual = geometria
            except Exception:
                pass

    def _ancho_render(self):
        """Cuantiza a pares de píxeles para evitar cambios nativos por frame."""
        return int(max(ANCHO_MINIMO, min(ANCHO_MAXIMO, round(self._ancho / 2) * 2)))

    # ---------------- DIBUJO ----------------
    def _crear_escena(self, canvas):
        """Crea los objetos una sola vez; el ancho nunca reconstruye el Canvas."""
        # Un único cuerpo con un filo contrastado evita acumular sombras,
        # brillos y líneas parciales que ensuciaban el borde.
        self._ids["cuerpo"] = canvas.create_polygon(
            0, 0, 0, 0, fill=SUPERFICIE, outline=BORDE, width=1
        )
        self._ids["nucleo"] = canvas.create_oval(
            0, 0, 0, 0, fill=APERTURA, outline=BORDE_SUAVE, width=1
        )
        if self._logo is not None:
            self._ids["logo"] = canvas.create_image(
                NUCLEO_X, ALTO / 2, image=self._logo, state="normal"
            )
        self._ids["texto_saliente"] = canvas.create_text(
            0, 0, text="", anchor="w", font=self._fuente, fill=TEXTO
        )
        self._ids["texto_entrada"] = canvas.create_text(
            0, 0, text="", anchor="w", font=self._fuente, fill=TEXTO
        )

        self._ids["escucha"] = [
            canvas.create_line(0, 0, 0, 0, width=2, capstyle="round")
            for _ in range(SENAL_BARRAS)
        ]
        self._ids["proceso_lineas"] = [
            canvas.create_line(0, 0, 0, 0, width=1, capstyle="round")
            for _ in range(2)
        ]
        self._ids["proceso"] = [
            canvas.create_oval(0, 0, 0, 0, fill=TEXTO, outline="")
            for _ in range(3)
        ]
        self._ids["habla"] = [
            canvas.create_line(0, 0, 0, 0, width=1.6, capstyle="round")
            for _ in range(3)
        ]

    def _dibujar(self, ahora):
        canvas = self._canvas
        if canvas is None:
            return
        self._actualizar_escena(ahora)

    def _actualizar_escena(self, ahora):
        canvas = self._canvas
        if canvas is None or not self._ids:
            return

        apertura = max(0.0, min(1.0, self._apertura))
        contenido = max(0.0, min(1.0, self._contenido))
        transicion = max(0.0, min(1.0, self._cambio))
        ancho = self._ancho_render()
        centro_y = ALTO / 2

        x0, y0, x1, y1 = 3.0, 3.0, float(ancho - 3), float(ALTO - 3)
        radio_izquierdo = (y1 - y0) / 2
        radio_derecho = _radio_derecho_para_ancho(
            ancho, radio_izquierdo
        )
        if ancho not in self._capsulas:
            self._capsulas[ancho] = _puntos_capsula(
                x0, y0, x1, y1, radio_izquierdo, radio_derecho
            )
        puntos = self._capsulas[ancho]
        canvas.coords(
            self._ids["cuerpo"], *sum(([x, y] for x, y in puntos), [])
        )

        # El borde acompaña la vida del contenido: aparece con la isla y se
        # desvanece durante el cierre antes de que el cuerpo se contraiga.
        # Evita que quede un aro brillante reducido en la transición final.
        # El color se cachea para no reconfigurar el Canvas en reposo.
        profundidad_borde = min(apertura, contenido)
        color_borde = _color_borde(profundidad_borde)
        if color_borde != self._borde_actual:
            canvas.itemconfigure(self._ids["cuerpo"], outline=color_borde)
            self._borde_actual = color_borde

        canvas.coords(
            self._ids["nucleo"],
            NUCLEO_X - NUCLEO_RADIO, centro_y - NUCLEO_RADIO,
            NUCLEO_X + NUCLEO_RADIO, centro_y + NUCLEO_RADIO,
        )
        color_borde_nucleo = _mezclar(
            APERTURA, BORDE_SUAVE, profundidad_borde
        )
        if color_borde_nucleo != self._borde_nucleo_actual:
            canvas.itemconfigure(
                self._ids["nucleo"], outline=color_borde_nucleo
            )
            self._borde_nucleo_actual = color_borde_nucleo

        # Nada puede quedar recortado por el borde. Indicadores y texto se
        # desvanecen una zona de seguridad antes de que el Canvas los corte.
        cobertura_indicador = _cobertura_contenido(ancho, SENAL_EXTREMO)
        cobertura_texto_entrada = _cobertura_contenido(
            ancho, self._extremo_etiqueta()
        )
        cobertura_texto_saliente = _cobertura_contenido(
            ancho, self._extremo_etiqueta_saliente()
        )

        self._ocultar_indicadores()
        if visible(self._estado):
            if self._estado_anterior and self._estado_anterior != self._estado:
                self._actualizar_indicador(
                    self._estado_anterior,
                    contenido * (1 - transicion) * cobertura_indicador,
                    ahora,
                )
                alfa_entrada = contenido * transicion * cobertura_indicador
            else:
                alfa_entrada = contenido * cobertura_indicador
            self._actualizar_indicador(self._estado, alfa_entrada, ahora)
        elif self._estado_anterior:
            self._actualizar_indicador(
                self._estado_anterior,
                contenido * cobertura_indicador,
                ahora,
            )

        self._actualizar_texto(
            centro_y,
            contenido,
            cobertura_texto_entrada,
            cobertura_texto_saliente,
        )

    def _ocultar_indicadores(self):
        canvas = self._canvas
        if canvas is None:
            return
        for grupo in ("escucha", "proceso", "proceso_lineas", "habla"):
            for identificador in self._ids.get(grupo, []):
                canvas.itemconfigure(identificador, state="hidden")

    def _actualizar_texto(
        self,
        centro_y,
        contenido,
        cobertura_entrada=1.0,
        cobertura_saliente=1.0,
    ):
        canvas = self._canvas
        if canvas is None:
            return
        transicion = max(0.0, min(1.0, self._cambio))
        cobertura_entrada = max(0.0, min(1.0, float(cobertura_entrada)))
        cobertura_saliente = max(0.0, min(1.0, float(cobertura_saliente)))

        if visible(self._estado):
            etiqueta_saliente = self._etiqueta_saliente
            etiqueta_entrada = self._etiqueta
            if etiqueta_saliente and transicion < 0.999:
                alfa_saliente = (
                    contenido * (1 - transicion) * cobertura_saliente
                )
                alfa_entrada = contenido * transicion * cobertura_entrada
            else:
                alfa_saliente = 0.0
                alfa_entrada = contenido * cobertura_entrada
        else:
            etiqueta_saliente = self._etiqueta_saliente or self._etiqueta
            etiqueta_entrada = ""
            alfa_saliente = contenido * cobertura_saliente
            alfa_entrada = 0.0

        if etiqueta_saliente and alfa_saliente > 0.015:
            canvas.itemconfigure(
                self._ids["texto_saliente"],
                text=etiqueta_saliente,
                fill=_mezclar(SUPERFICIE, TEXTO, alfa_saliente),
                state="normal",
            )
            canvas.coords(
                self._ids["texto_saliente"],
                ETIQUETA_X + 3.0 * (1 - transicion), centro_y + 1,
            )
        else:
            canvas.itemconfigure(self._ids["texto_saliente"], state="hidden")

        if etiqueta_entrada and alfa_entrada > 0.015:
            canvas.itemconfigure(
                self._ids["texto_entrada"],
                text=etiqueta_entrada,
                fill=_mezclar(SUPERFICIE, TEXTO, alfa_entrada),
                state="normal",
            )
            canvas.coords(
                self._ids["texto_entrada"],
                ETIQUETA_X - 4.0 * (1 - transicion), centro_y + 1,
            )
        else:
            canvas.itemconfigure(self._ids["texto_entrada"], state="hidden")

    def _actualizar_indicador(self, estado, alfa, ahora):
        canvas = self._canvas
        if canvas is None or alfa <= 0.01:
            return
        centro_y = ALTO / 2
        acento = color(estado)

        if estado == "escuchando":
            # La amplitud depende del nivel real suavizado. La respiración es
            # sólo un mínimo de atención y se desvanece con el nivel, sin
            # fingir una medición cuando el origen deja de publicar muestras.
            base = 0.16 + 0.84 * math.sqrt(max(0.0, self._nivel_suave))
            respiracion = 0.025 * (0.5 + 0.5 * math.sin(ahora * 1.35))
            base = min(1.0, base + respiracion * (1.0 - base))
            envolvente = (0.34, 0.68, 1.0, 0.76, 0.46)
            for indice, identificador in enumerate(self._ids["escucha"]):
                x = SENAL_X + indice * SENAL_ESPACIO
                altura = 3.5 + 16.0 * base * envolvente[indice]
                color_barra = _mezclar(
                    SUPERFICIE, acento, alfa * (0.52 + 0.48 * envolvente[indice])
                )
                canvas.coords(
                    identificador, x, centro_y - altura / 2,
                    x, centro_y + altura / 2,
                )
                canvas.itemconfigure(
                    identificador, fill=color_barra, state="normal"
                )
            return

        if estado == "procesando":
            # Una constelación de tres nodos comunica trabajo sin rueda de
            # carga, porcentaje ni tiempo simulado.
            fase = ahora * 2.15
            posiciones = []
            for indice in range(3):
                x = SENAL_X + 2 + indice * 13
                y = centro_y + 2.2 * math.sin(fase - indice * 0.95)
                posiciones.append((x, y))
            for indice, identificador in enumerate(self._ids["proceso_lineas"]):
                x0, y0 = posiciones[indice]
                x1, y1 = posiciones[indice + 1]
                canvas.coords(identificador, x0, y0, x1, y1)
                canvas.itemconfigure(
                    identificador,
                    fill=_mezclar(SUPERFICIE, acento, alfa * 0.26),
                    state="normal",
                )
            for indice, identificador in enumerate(self._ids["proceso"]):
                x, y = posiciones[indice]
                brillo = (0.5 + 0.5 * math.sin(fase * 1.18 - indice * 1.55)) ** 2
                radio = 1.7 + 1.05 * brillo
                tono = _mezclar(SUPERFICIE, acento, alfa * (0.30 + 0.70 * brillo))
                canvas.coords(
                    identificador, x - radio, y - radio,
                    x + radio, y + radio,
                )
                canvas.itemconfigure(
                    identificador, fill=tono, state="normal"
                )
            return

        if estado == "hablando":
            # Tres huellas de onda, no barras: el habla se distingue de la
            # escucha incluso sin depender del color. La salida real modula la
            # amplitud cuando el pipeline la publica; la fase sólo comunica
            # avance y no pretende medir el volumen.
            amplitud = 2.0 + 8.0 * math.sqrt(max(0.0, self._nivel_suave))
            fase = ahora * 3.05
            for fila, identificador in enumerate(self._ids["habla"]):
                y_centro = centro_y + (fila - 1) * 5.0
                puntos = []
                for paso in range(9):
                    x = SENAL_X + paso * 4.0
                    onda = math.sin(fase - paso * 0.82 + fila * 0.72)
                    y = y_centro + onda * amplitud * (0.72 + fila * 0.10)
                    puntos.extend((x, y))
                brillo = 0.5 + 0.5 * math.sin(fase * 0.82 + fila * 0.9)
                tono = _mezclar(
                    SUPERFICIE, acento, alfa * (0.48 + 0.42 * brillo)
                )
                canvas.coords(identificador, *puntos)
                canvas.itemconfigure(
                    identificador, fill=tono, state="normal"
                )


def _signo(valor):
    return f"+{valor}" if valor >= 0 else str(valor)

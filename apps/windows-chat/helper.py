"""
Lanzador del helper de la ventana flotante.

La implementación completa vive en plugins/control-pc/helper/helper.py:
ahí están la captura, el grounding/UIA, el overlay y el streaming. Este
archivo sólo la carga para que la ventana arranque el mismo helper que usa
el plugin, sin mantener una segunda copia que se desincronice.

La ventana no usa el overlay, pero el helper completo no lo abre si no se
lo piden; los recursos (overlay.py, numerous_monitors.py) se resuelven
desde la carpeta del helper canónico.
"""

import importlib.util
import sys
from pathlib import Path

_RAIZ = Path(__file__).resolve().parents[2]
_CANONICO = _RAIZ / "plugins" / "control-pc" / "helper" / "helper.py"


def _cargar():
    if not _CANONICO.is_file():
        print(f"[helper] No existe el helper canónico: {_CANONICO}", file=sys.stderr)
        raise SystemExit(1)

    especificacion = importlib.util.spec_from_file_location(
        "control_pc_helper", _CANONICO
    )
    if especificacion is None or especificacion.loader is None:
        print(f"[helper] No se pudo cargar {_CANONICO}", file=sys.stderr)
        raise SystemExit(1)

    modulo = importlib.util.module_from_spec(especificacion)
    sys.modules[especificacion.name] = modulo
    especificacion.loader.exec_module(modulo)
    return modulo


if __name__ == "__main__":
    _cargar().main()

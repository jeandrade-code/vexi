"""
Lee la configuración de Vexi desde vexi.db (la ruta la define rutas.py:
<raíz>\\data\\vexi.db, o VEXI_DATA_DIR si está definida).

Usa sqlite3, que viene incluido en Python (no requiere pip install).
Como SQLite es un solo archivo, esto lee exactamente la misma base
que escriben vexi.js e init.js/seed.js con node:sqlite - no hace
falta ningún tipo de sincronización manual entre Python y Node.

v3 (30/10/2026): multiidioma en frases_contexto_visual.
    - frases_salida_voz() ahora filtra por el IDIOMA activo.
    - Fallback a 'es' si el idioma no tiene fila o está vacío.
"""
import sqlite3
import sys
from pathlib import Path

# rutas.py vive en la raíz del proyecto (un nivel arriba de database/).
_RAIZ = Path(__file__).resolve().parent.parent
if str(_RAIZ) not in sys.path:
    sys.path.insert(0, str(_RAIZ))
import rutas  # noqa: E402

DB_PATH = Path(rutas.DB_PATH)


def _convertir(valor, tipo):
    """Convierte un valor de `configuracion` tolerando NULL y strings vacíos.

    Una fila vacía o corrupta no debe tumbar todo vexi.py: para tipos
    numéricos se devuelve None y el módulo que lo use aplica su default.
    """
    if valor is None:
        return None
    texto = str(valor).strip()
    if tipo == "int":
        try:
            return int(float(texto))
        except (TypeError, ValueError):
            return None
    if tipo == "float":
        try:
            return float(texto)
        except (TypeError, ValueError):
            return None
    if tipo == "bool":
        return texto.lower() in ("1", "true", "si", "sí")
    return valor  # string, tal cual


def _conectar():
    # sqlite3.connect() crea un archivo vacío si no existe; mejor fallar claro.
    if not DB_PATH.exists():
        raise FileNotFoundError(
            f"No encuentro la base de datos en {DB_PATH}. "
            "Muévela (con vexi.db-wal y vexi.db-shm) a esa carpeta, o define VEXI_DATA_DIR."
        )
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def cargar_configuracion() -> dict:
    """Devuelve un dict {clave: valor_ya_convertido} de toda la tabla configuracion."""
    conn = _conectar()
    try:
        filas = conn.execute("SELECT clave, valor, tipo FROM configuracion").fetchall()
        return {fila["clave"]: _convertir(fila["valor"], fila["tipo"]) for fila in filas}
    finally:
        conn.close()


def voz_activa() -> str | None:
    """Devuelve la ruta .onnx de la voz marcada como activa."""
    conn = _conectar()
    try:
        fila = conn.execute(
            "SELECT ruta_onnx FROM voces WHERE activa = 1 LIMIT 1"
        ).fetchone()
        return fila["ruta_onnx"] if fila else None
    finally:
        conn.close()


def frases_alucinadas() -> list[str]:
    """Devuelve la lista negra de frases que Whisper inventa con silencio."""
    conn = _conectar()
    try:
        filas = conn.execute("SELECT frase FROM frases_alucinadas").fetchall()
        return [fila["frase"] for fila in filas]
    finally:
        conn.close()


def _idioma_activo(conn) -> str:
    """Lee el IDIOMA de configuracion. Fallback: 'es'."""
    try:
        fila = conn.execute(
            "SELECT valor FROM configuracion WHERE clave = 'IDIOMA'"
        ).fetchone()
        if fila and fila["valor"] in ("es", "en"):
            return fila["valor"]
    except Exception:
        pass
    return "es"


def frases_salida_voz() -> list[str]:
    """Lista de frases que cortan la escucha activa por voz.

    Las edita el usuario desde el panel admin, tabla
    frases_contexto_visual, clave 'salida_voz'. Con multiidioma, hay
    una fila por (clave, idioma). Se elige la del IDIOMA activo; si
    no existe o está vacía, se cae a 'es'.

    Devuelve minúsculas, sin líneas vacías. Si no existe la fila o
    la tabla, devuelve [].
    """
    try:
        conn = _conectar()
        try:
            idioma = _idioma_activo(conn)

            # 1. Idioma activo
            fila = conn.execute(
                "SELECT contenido FROM frases_contexto_visual "
                "WHERE clave = 'salida_voz' AND idioma = ?",
                (idioma,),
            ).fetchone()

            # 2. Fallback a español
            if not fila or not fila["contenido"]:
                fila = conn.execute(
                    "SELECT contenido FROM frases_contexto_visual "
                    "WHERE clave = 'salida_voz' AND idioma = 'es'"
                ).fetchone()

            if fila and fila["contenido"]:
                return [
                    l.strip().lower()
                    for l in fila["contenido"].splitlines()
                    if l.strip()
                ]
        finally:
            conn.close()
    except Exception:
        pass
    return []
"""
RUTAS CENTRALES DE VEXI (Python)  —  <raíz>\\rutas.py

Es la ÚNICA fuente de verdad de dónde vive cada cosa.
Si cambiás algo aquí, cambialo también en rutas.js.

Variables de entorno opcionales:
    VEXI_HOME      -> raíz del programa (por defecto, la carpeta de este archivo)
    VEXI_DATA_DIR  -> carpeta de datos del usuario (por defecto <raíz>/data)
"""

import os
import re
from pathlib import Path

# ────────────────────────────────────────────────────────────
# RAÍZ Y DATOS
# ────────────────────────────────────────────────────────────
# Igual que rutas.js: un VEXI_HOME de la carpeta anterior se ignora si ya
# no contiene rutas.js. Así mover/copiar Vexi no abre la BD vieja.
_RAIZ_LOCAL = Path(__file__).resolve().parent
_HOME = os.environ.get("VEXI_HOME")
_HOME_INVALIDO = bool(_HOME and not (_HOME and (Path(_HOME) / "rutas.js").exists()))
ROOT = _RAIZ_LOCAL if (not _HOME or _HOME_INVALIDO) else Path(_HOME).resolve()
DATA_DIR = (ROOT / "data").resolve() if _HOME_INVALIDO else Path(os.environ.get("VEXI_DATA_DIR") or (ROOT / "data")).resolve()

# Los subprocesos heredan estas variables de entorno.
os.environ["VEXI_HOME"] = str(ROOT)
os.environ["VEXI_DATA_DIR"] = str(DATA_DIR)

# ────────────────────────────────────────────────────────────
# SELECCIÓN DEL ARCHIVO DE BASE DE DATOS
# ────────────────────────────────────────────────────────────
# Misma lógica que rutas.js:
#   1. Si existe `vexi.db`            → usar `vexi.db`.
#   2. Si NO existe `vexi.db` pero
#      SÍ existe `jarvis.db`          → usar `jarvis.db` (instalación
#                                        vieja, pendiente de migrar).
#   3. Si NINGUNO existe              → usar `vexi.db` (instalación
#                                        nueva; el wizard lo crea).
#
# Antes el código hacía:
#     DB_PATH = DATA_DIR / ("vexi.db" if (DATA_DIR / "vexi.db").exists() else "jarvis.db")
# que en instalación nueva caía a jarvis.db. Esto lo corrige.
_vexi_db_path = DATA_DIR / "vexi.db"
_jarvis_db_path = DATA_DIR / "jarvis.db"

if _vexi_db_path.exists():
    _db_file_name = "vexi.db"
elif _jarvis_db_path.exists():
    _db_file_name = "jarvis.db"
    print(
        f"[rutas] ADVERTENCIA: encontré {_jarvis_db_path} pero no {_vexi_db_path}.\n"
        f"[rutas] Se usará jarvis.db (instalación vieja sin migrar).\n"
        f"[rutas] Para migrar: cerrá todo y renombrá el archivo a vexi.db "
        f"(junto con -wal y -shm)."
    )
else:
    _db_file_name = "vexi.db"
    # Instalación nueva: no existe ninguno. El panel mostrará el wizard
    # y db.js / seed.js crearán vexi.db.

DB_PATH = DATA_DIR / _db_file_name

# ────────────────────────────────────────────────────────────
# RUTAS DE CÓDIGO
# ────────────────────────────────────────────────────────────
DB_DIR          = ROOT / "database"
PLUGINS_DIR     = ROOT / "plugins"
ENGINE_DIR      = ROOT / "apps" / "engine"
VOICE_APP_DIR   = ROOT / "apps" / "voice"
CHAT_DIR        = ROOT / "apps" / "chat"
BRAIN_DIR       = ROOT / "private" / "brain"
ADMIN_DIR       = ROOT / "private" / "admin"
AGENTS_DIR      = ROOT / "private" / "agents"
WAKEWORD_TRAINER_DIR = ROOT / "apps" / "wakeword-trainer"

# ────────────────────────────────────────────────────────────
# RUTAS DE DATOS DEL USUARIO
# ────────────────────────────────────────────────────────────
VOICES_DIR      = DATA_DIR / "voice"
ARCHIVOS_DIR    = DATA_DIR / "archives"
TAREAS_DIR      = DATA_DIR / "tareas"
TAREAS_ADJUNTOS_DIR = DATA_DIR / "tareas" / "adjuntos"
LOGS_DIR        = DATA_DIR / "logs"
RESPALDOS_DIR   = DATA_DIR / "respaldos"
OLLAMA_DIR      = DATA_DIR / "ollama"
# Ollama espera que OLLAMA_MODELS apunte al directorio con blobs\ y manifests\.
OLLAMA_MODELS_DIR = DATA_DIR / "ollama" / "models"
AGENTS_DATA_DIR = DATA_DIR / "agentes"
AGENTS_RESPALDOS_DIR = DATA_DIR / "agentes" / "respaldos"
AGENTS_INDICE_DIR = DATA_DIR / "agentes" / "indice"

# ────────────────────────────────────────────────────────────
# RECURSOS VERSIONABLES
# ────────────────────────────────────────────────────────────
RESOURCES_DIR          = ROOT / "resources"
VOICE_RESOURCES_DIR    = ROOT / "resources" / "voice"
WAKEWORDS_RESOURCES_DIR = ROOT / "resources" / "wakewords"

# ────────────────────────────────────────────────────────────
# CREAR CARPETAS DE DATOS SI FALTAN
# ────────────────────────────────────────────────────────────
for _dir in (DATA_DIR, VOICES_DIR, ARCHIVOS_DIR, TAREAS_DIR, TAREAS_ADJUNTOS_DIR, LOGS_DIR, RESPALDOS_DIR, OLLAMA_DIR, OLLAMA_MODELS_DIR, AGENTS_DATA_DIR, AGENTS_DATA_DIR / "logs", AGENTS_RESPALDOS_DIR, AGENTS_INDICE_DIR):
    try:
        _dir.mkdir(parents=True, exist_ok=True)
    except Exception:
        # Si falla, el módulo que la use lo reportará al abrirla.
        pass

# ────────────────────────────────────────────────────────────
# RESOLVER RUTAS (equivalente a resolverRuta de rutas.js)
# ────────────────────────────────────────────────────────────
def url_local(puerto, ruta=""):
    """Construye una URL local desde VEXI_HOST y el puerto dado."""
    host = os.environ.get("VEXI_HOST") or "127.0.0.1"
    sufijo = ("/" + str(ruta).lstrip("/")) if ruta else ""
    return f"http://{host}:{puerto}{sufijo}"


def puerto_entorno(clave, por_defecto):
    """Lee un puerto del entorno; ignora valores vacíos o no numéricos."""
    valor = os.environ.get(clave)
    if not valor:
        return por_defecto
    try:
        numero = int(valor)
    except (TypeError, ValueError):
        return por_defecto
    return numero if numero > 0 else por_defecto


# defaults B5: una sola fuente de puertos y URLs locales (espejo de
# config-defaults.js). Respetan VEXI_HOST y VEXI_*_PORT / VEXI_*_URL.
PUERTOS = {
    "VEXI_AI_PORT":      puerto_entorno("VEXI_AI_PORT", 3000),
    "CEREBRO_PORT":      puerto_entorno("CEREBRO_PORT", 4000),
    "ADMIN_PORT":        puerto_entorno("ADMIN_PORT", 4002),
    "CHAT_PORT":         puerto_entorno("CHAT_PORT", 4500),
    "VOZ_PORT":          puerto_entorno("VOZ_PORT", 4010),
    "HELPER_PORT":       puerto_entorno("HELPER_PORT", 4011),
    "WINDOWS_CHAT_PORT": puerto_entorno("WINDOWS_CHAT_PORT", 4020),
    "AGENTES_PORT":      puerto_entorno("AGENTES_PORT", 4030),
    "OLLAMA_PORT":       puerto_entorno("VEXI_OLLAMA_PORT", puerto_entorno("OLLAMA_PORT", 11434)),
}


def _url_entorno(clave, puerto, ruta=""):
    return os.environ.get(clave) or url_local(puerto, ruta)


URLS = {
    "VEXI_AI_URL":      _url_entorno("VEXI_AI_URL", PUERTOS["VEXI_AI_PORT"]),
    "CEREBRO_URL":      _url_entorno("CEREBRO_URL", PUERTOS["CEREBRO_PORT"], "orden"),
    "ADMIN_URL":        _url_entorno("VEXI_ADMIN_URL", PUERTOS["ADMIN_PORT"]),
    "CHAT_URL":         _url_entorno("VEXI_CHAT_URL", PUERTOS["CHAT_PORT"]),
    "VOZ_URL":          _url_entorno("VEXI_VOZ_URL", PUERTOS["VOZ_PORT"]),
    "HELPER_URL":       _url_entorno("VEXI_HELPER_URL", PUERTOS["HELPER_PORT"]),
    "WINDOWS_CHAT_URL": _url_entorno("VEXI_WINDOWS_CHAT_URL", PUERTOS["WINDOWS_CHAT_PORT"]),
    "AGENTES_URL":      _url_entorno("VEXI_AGENTES_URL", PUERTOS["AGENTES_PORT"]),
    "OLLAMA_BASE_URL":     _url_entorno("VEXI_OLLAMA_BASE_URL", PUERTOS["OLLAMA_PORT"]),
    "OLLAMA_CHAT_URL":     _url_entorno("VEXI_OLLAMA_URL", PUERTOS["OLLAMA_PORT"], "api/chat"),
    "OLLAMA_GENERATE_URL": _url_entorno("VEXI_OLLAMA_GENERATE_URL", PUERTOS["OLLAMA_PORT"], "api/generate"),
}


def binario(nombre):
    """Resuelve un ejecutable desde el entorno antes de usar el PATH."""
    claves = {
        "python": ("VEXI_PYTHON_PATH", "PYTHON_PATH"),
        "node": ("VEXI_NODE_PATH",),
        "piper": ("VEXI_PIPER_PATH", "PIPER_PATH"),
        "ollama": ("VEXI_OLLAMA_PATH",),
    }.get(nombre, ())
    for clave in claves:
        valor = os.environ.get(clave)
        # Un VEXI_*_PATH persistido en otro equipo puede quedar huérfano al
        # mover la carpeta. Sólo se usa si el archivo sigue existiendo.
        if valor and os.path.exists(valor):
            return valor
    return nombre


def resolver_ruta(valor):
    """
    Convierte una ruta guardada en la BD (o en la configuración) a una
    ruta absoluta.

      - Acepta los tokens %VEXI_HOME% y %VEXI_DATA_DIR% (case-insensitive).
      - Una ruta relativa se interpreta desde la RAÍZ del programa
        (igual que path.resolve(ROOT, v) en rutas.js), NO desde el CWD.
      - Una ruta absoluta se respeta tal cual (normalizada).
      - None / "" devuelve el valor tal cual.
    """
    if not valor:
        return valor

    v = re.sub(r"%VEXI_HOME%", lambda _m: str(ROOT), str(valor), flags=re.IGNORECASE)
    v = re.sub(r"%VEXI_DATA_DIR%", lambda _m: str(DATA_DIR), v, flags=re.IGNORECASE)
    perfil = os.environ.get("USERPROFILE") or os.path.expanduser("~")
    v = re.sub(r"%USERPROFILE%", lambda _m: perfil, v, flags=re.IGNORECASE)
    v = re.sub(r"%HOME%", lambda _m: perfil, v, flags=re.IGNORECASE)

    p = Path(v)
    if p.is_absolute():
        return os.path.normpath(str(p))
    return str((ROOT / p).resolve())


def resolver_ruta_portable(valor, fallback=None):
    """
    Como resolver_ruta, pero reubica rutas absolutas escritas por otra PC.
    Sólo interviene si la original YA NO EXISTE y encuentra un equivalente
    bajo la raíz actual. Nunca reescribe datos del usuario: si no hay
    equivalente devuelve `fallback` (o la ruta resuelta original).
    """
    original = str(valor or "")
    resuelto = resolver_ruta(valor)
    if not resuelto:
        return resuelto
    if os.path.exists(resuelto):
        return resuelto

    perfil = os.environ.get("USERPROFILE") or os.path.expanduser("~")
    m = re.match(r"^[A-Za-z]:[\\/]Users[\\/][^\\/]+([\\/].*)$", original)
    if perfil and m:
        candidato = os.path.join(perfil, m.group(1).lstrip("\\/"))
        if os.path.exists(candidato):
            return candidato

    partes = [p for p in re.split(r"[\\/]+", original) if p]
    marca = partes[1] if re.match(r"^[A-Za-z]:$", partes[0]) and len(partes) > 1 else (partes[0] if partes else "")
    if marca:
        for i, parte in enumerate(partes):
            if i > 0 and parte.lower() == marca.lower():
                candidato = str(ROOT.joinpath(*partes[i + 1:]))
                if os.path.exists(candidato):
                    return candidato

    return fallback or resuelto


def ruta_para_guardar(absoluta):
    """
    Inversa de resolver_ruta: cómo guardar una ruta en la BD para que
    siga valiendo aunque el programa o los datos cambien de lugar.
    """
    abs_path = Path(absoluta).resolve()

    def _dentro(base: Path):
        try:
            rel = abs_path.relative_to(base)
        except ValueError:
            return None
        s = str(rel).replace(os.sep, "/")
        return None if s in ("", ".") else s

    en_datos = _dentro(DATA_DIR)
    if en_datos:
        return f"%VEXI_DATA_DIR%/{en_datos}"

    en_raiz = _dentro(ROOT)
    if en_raiz:
        return en_raiz

    return str(abs_path)


# Alias en camelCase por si algún módulo los llama así (compatibilidad).
resolverRuta = resolver_ruta
resolverRutaPortable = resolver_ruta_portable
rutaParaGuardar = ruta_para_guardar

# Igual que rutas.js y el launcher: los modelos van dentro de la carpeta que
# se mueve, pero no escondemos una instalación previa en el perfil.
if not os.environ.get("OLLAMA_MODELS"):
    _perfil = os.environ.get("USERPROFILE") or os.path.expanduser("~")
    _anterior = os.path.join(_perfil, ".ollama", "models") if _perfil else ""
    _anterior_tiene = bool(_anterior and os.path.isdir(os.path.join(_anterior, "manifests")))
    _portable_tiene = os.path.isdir(OLLAMA_MODELS_DIR / "manifests")
    if (not _anterior_tiene) or _portable_tiene:
        os.environ["OLLAMA_MODELS"] = str(OLLAMA_MODELS_DIR)
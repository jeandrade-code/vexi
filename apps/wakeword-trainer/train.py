import os
import sys
import argparse
import asyncio
import subprocess
import yaml
import edge_tts
from tqdm import tqdm
import random
import wave
import imageio_ffmpeg
import json
import shutil
import urllib.request
import time
import re
import zipfile

ffmpeg_path = imageio_ffmpeg.get_ffmpeg_exe()

PALABRAS_NEGATIVAS_DEFAULT = ["hello", "yes", "no", "okay", "hey there", "computer", "the", "and", "what", "where", "how", "this", "that", "one", "two", "three", "ok", "right", "well", "now", "next"]

# ============================================================
# OPTIMIZACIÓN: Voces separadas para TRAIN y TEST
# ============================================================
VOCES_TRAIN = [
    "es-MX-DaliaNeural",
    "es-MX-JorgeNeural",
    "es-ES-ElviraNeural",
    "es-ES-AlvaroNeural",
    "es-AR-ElenaNeural",
    "es-AR-TomasNeural",
    "es-CO-SalomeNeural",
    "es-CO-GonzaloNeural",
    "es-CL-CatalinaNeural",
    "es-CL-LorenzoNeural",
    "en-US-AriaNeural",
    "en-US-GuyNeural",
]

VOCES_TEST = [
    "es-MX-CeciliaNeural",
    "es-ES-AbrilNeural",
    "es-ES-ArnauNeural",
    "es-PE-CamilaNeural",
    "es-PE-AlexNeural",
    "en-US-JennyNeural",
    "en-GB-RyanNeural",
]


def log(msg):
    print(msg, file=sys.stderr, flush=True)


_lock_entrenamiento = None


def adquirir_lock_entrenamiento():
    """
    Evita dos entrenamientos a la vez. Si dos procesos corren juntos, el segundo
    borra los .npy del primero y este falla con FileNotFoundError.
    El candado lo suelta el sistema operativo solo cuando el proceso termina
    (aunque se cierre a la fuerza), así que no quedan candados huérfanos.
    """
    global _lock_entrenamiento
    ruta = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".training.lock")
    f = open(ruta, "a+")
    try:
        if os.name == "nt":
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        msg = ("Ya hay otro entrenamiento en curso. Espera a que termine "
               "(o cierra el proceso python.exe que quedó abierto) y vuelve a intentarlo.")
        log(msg)
        print(json.dumps({"status": "error", "message": msg}), flush=True)
        sys.exit(1)
    _lock_entrenamiento = f  # mantener la referencia: cerrar el archivo suelta el candado


def parchear_openwakeword_trim_mmap():
    """
    Fix Windows: np.save en trim_mmap falla con [Errno 22] porque el mmap
    mantiene el archivo bloqueado. Solución: copiar a RAM, cerrar el mmap,
    guardar a un .tmp y renombrar (con retry por si Windows lo sigue bloqueando).
    """
    try:
        import openwakeword
    except ImportError:
        log("openwakeword no instalado, no se puede parchear")
        return False

    data_path = os.path.join(os.path.dirname(openwakeword.__file__), "data.py")
    if not os.path.exists(data_path):
        log(f"No se encontro {data_path}")
        return False

    with open(data_path, "r", encoding="utf-8") as f:
        content = f.read()

    # Idempotencia: si ya tiene nuestro parche, no tocarlo
    if "VEXI-PATCH trim_mmap Windows-safe v3" in content:
        log("openWakeWord ya parcheado previamente (trim_mmap v3)")
        return True

    # Buscar la definición actual de trim_mmap
    old_match = re.search(r'def trim_mmap\(mmap_path\):.*?(?=\n\S|\Z)', content, re.DOTALL)
    if not old_match:
        log("No se encontro trim_mmap en data.py para parchear")
        return False

    new_func = '''def trim_mmap(mmap_path):
    # VEXI-PATCH trim_mmap Windows-safe v3 (fallback)
    import gc
    import os as _os
    import time as _time
    data = np.load(mmap_path, mmap_mode="r")
    i = -1
    while np.all(data[i, :, :] == 0):
        i -= 1
    N_new = data.shape[0] + i + 1
    trimmed = np.array(data[:N_new])
    try:
        data._mmap.close()
    except Exception:
        pass
    del data
    gc.collect()
    tmp_path = str(mmap_path) + ".trimmed_tmp"
    # FIX: usar open() + np.save(file_obj) para que NO agregue .npy
    with open(tmp_path, "wb") as _f:
        np.save(_f, trimmed)
    del trimmed
    gc.collect()
    for _intento in range(10):
        try:
            if _os.path.exists(mmap_path):
                _os.remove(mmap_path)
            _os.rename(tmp_path, mmap_path)
            break
        except PermissionError:
            _time.sleep(0.3)
        except Exception:
            if _intento == 9:
                raise
            _time.sleep(0.3)
    gc.collect()
'''
    content = content.replace(old_match.group(0), new_func)

    try:
        with open(data_path, "w", encoding="utf-8") as f:
            f.write(content)
        log("openWakeWord data.py parcheado (trim_mmap v3)")
        return True
    except Exception as e:
        log(f"No se pudo parchear data.py: {e}")
        return False


def descargar_repo_openwakeword():
    """Descarga y extrae el repositorio openWakeWord en ./openWakeWord."""
    enviar_progreso("Descargando repositorio openWakeWord", 25, "Faltan los archivos de entrenamiento base...")
    try:
        zip_path = "oww_temp.zip"
        urllib.request.urlretrieve(
            "https://github.com/dscripka/openWakeWord/archive/refs/heads/main.zip", zip_path)
        with zipfile.ZipFile(zip_path, 'r') as zip_ref:
            zip_ref.extractall(".")
        if os.path.exists("openWakeWord-main"):
            shutil.move("openWakeWord-main", "openWakeWord")
        os.remove(zip_path)
        log("[train] Repositorio openWakeWord descargado y extraído correctamente.")
    except Exception as e:
        log(f"[train] Error al descargar openWakeWord: {e}")
        print(json.dumps({"status": "error", "message": f"No se pudo descargar el repositorio de openWakeWord: {e}"}), flush=True)
        sys.exit(1)


RUTA_VAL = r'config\["false_positive_validation_data_path"\]'
RE_LINEA_ORIGINAL = re.compile(
    r'^([ \t]*)X_val_fp = np\.load\(' + RUTA_VAL + r'\)[ \t]*$', re.MULTILINE)
# Bloque roto que dejó la versión anterior del parche
RE_BLOQUE_ROTO = re.compile(
    r'^([ \t]*)try:[ \t]*\n[ \t]*X_val_fp = np\.load\(' + RUTA_VAL + r'\)[ \t]*\n.*?# VEXI-PATCH: validation_load[ \t]*$',
    re.MULTILINE | re.DOTALL)


# DataLoader de train.py: en Windows los workers usan 'spawn' y fallan al serializar
RE_WORKERS = re.compile(r'num_workers=n_cpus,\s*prefetch_factor=16')

# Versión 1 del parche de validation_set (ya aplicada en instalaciones existentes).
# Se actualiza a la v2, que muestra el error real en vez de ocultarlo.
RE_PARCHE_V1 = re.compile(
    r'^([ \t]*)# VEXI-PATCH: validation_load[ \t]*\n'
    r'\1try:[ \t]*\n'
    r'\1    X_val_fp = np\.load\(' + RUTA_VAL + r'\)[ \t]*\n'
    r'\1except ValueError:[ \t]*\n'
    r'\1    import warnings[ \t]*\n'
    r'\1    warnings\.warn\("Archivo de validación corrupto o truncado\. Generando dummy\.\.\."\)[ \t]*\n'
    r'\1    X_val_fp = np\.zeros\(\(481345, 96\), dtype=np\.float32\)[ \t]*$',
    re.MULTILINE)


def _bloque_validacion(ind):
    """Bloque de carga de validation_set (v2), con la indentación de la línea original."""
    return "\n".join([
        ind + '# VEXI-PATCH: validation_load v2',
        ind + 'try:',
        ind + '    X_val_fp = np.load(config["false_positive_validation_data_path"])',
        ind + 'except ValueError as _vexi_err:',
        ind + '    import warnings',
        ind + '    warnings.warn(f"No se pudo leer el archivo de validación ({_vexi_err}). Usando datos vacíos...")',
        ind + '    X_val_fp = np.zeros((481345, 96), dtype=np.float32)',
    ])


# Validación de falsos positivos de train.py: arma TODAS las ventanas en un solo array
# (~4.4 GB con ventanas de 24x96) y luego las apila en un único batch (otros ~4.4 GB),
# lo que revienta la RAM. Se reemplaza por ventanas generadas por lotes: el resultado
# es el mismo, porque train.py suma los falsos positivos de todos los lotes.
RE_VAL_FP_BLOQUE = re.compile(
    r'^([ \t]*)X_val_fp = np\.array\(\[X_val_fp\[i:i\+input_shape\[0\]\] '
    r'for i in range\(0, X_val_fp\.shape\[0\]-input_shape\[0\], 1\)\]\)[^\n]*\n'
    r'[ \t]*X_val_fp_labels = np\.zeros\(X_val_fp\.shape\[0\]\)\.astype\(np\.float32\)[ \t]*\n'
    r'[ \t]*X_val_fp = torch\.utils\.data\.DataLoader\([ \t]*\n'
    r'[ \t]*torch\.utils\.data\.TensorDataset\(torch\.from_numpy\(X_val_fp\), '
    r'torch\.from_numpy\(X_val_fp_labels\)\),[ \t]*\n'
    r'[ \t]*batch_size=len\(X_val_fp_labels\)[ \t]*\n'
    r'[ \t]*\)[ \t]*$',
    re.MULTILINE)

VAL_FP_LAZY = '''# VEXI-PATCH: val_fp_lazy
class _VexiFPWindows:
    """Ventanas deslizantes de validación generadas por lotes (evita ~9 GB de RAM)."""
    def __init__(self, feats, n, batch=50000):
        self.feats = torch.from_numpy(np.ascontiguousarray(feats, dtype=np.float32))
        self.total = max(self.feats.shape[0] - n, 0)
        self.batch = batch
        self.windows = self.feats.unfold(0, n, 1).permute(0, 2, 1)  # vista (N-n+1, n, 96)

    def __len__(self):
        return (self.total + self.batch - 1) // self.batch

    def __iter__(self):
        for s in range(0, self.total, self.batch):
            e = min(s + self.batch, self.total)
            yield self.windows[s:e].contiguous(), torch.zeros(e - s, dtype=torch.float32)

X_val_fp = _VexiFPWindows(X_val_fp, input_shape[0])'''


def _compila(codigo, ruta):
    try:
        compile(codigo, ruta, "exec")
        return True
    except SyntaxError as e:
        log(f"train.py no compila: {e}")
        return False


def parchear_imports_openwakeword():
    """
    Deja train.py de openWakeWord en un estado válido:
      - Si quedó roto por un parche anterior, lo repara (o re-descarga el repo).
      - Aplica el parche de validation_set respetando la indentación.
      - Crea generate_samples.py dummy si falta.
    """
    oww_dir = os.path.join("openWakeWord", "openwakeword")
    oww_train_path = os.path.join(oww_dir, "train.py")

    # --- 1. Asegurar que train.py exista y sea Python válido ---
    if not os.path.exists(oww_train_path):
        descargar_repo_openwakeword()

    with open(oww_train_path, "r", encoding="utf-8") as f:
        codigo = f.read()

    if not _compila(codigo, oww_train_path):
        # Intento 1: deshacer el bloque roto del parche viejo
        reparado = RE_BLOQUE_ROTO.sub(
            lambda m: f'{m.group(1)}X_val_fp = np.load(config["false_positive_validation_data_path"])',
            codigo, count=1)
        if reparado != codigo and _compila(reparado, oww_train_path):
            codigo = reparado
            with open(oww_train_path, "w", encoding="utf-8") as f:
                f.write(codigo)
            log("train.py reparado (bloque roto del parche anterior revertido).")
        else:
            # Intento 2: repo limpio
            log("No se pudo reparar train.py, re-descargando openWakeWord...")
            shutil.rmtree("openWakeWord", ignore_errors=True)
            descargar_repo_openwakeword()
            with open(oww_train_path, "r", encoding="utf-8") as f:
                codigo = f.read()

    # --- 2. generate_samples.py dummy ---
    dst = os.path.join(oww_dir, "generate_samples.py")
    if not os.path.exists(dst):
        try:
            with open(dst, "w", encoding="utf-8") as f:
                f.write(
                    "def generate_samples(*args, **kwargs):\n"
                    "    raise NotImplementedError('Piper está desactivado.')\n"
                )
            log("FIX aplicado: generate_samples.py dummy creado.")
        except Exception as e:
            log(f"No se pudo crear generate_samples.py dummy: {e}")

    # --- 3. Parches (cada uno es idempotente; se valida la sintaxis antes de escribir) ---
    nuevo = codigo
    cambios = []

    # 3a. Windows usa 'spawn' para los workers del DataLoader y el generador/lambdas
    #     de train.py no se pueden serializar (PicklingError). Se usa num_workers=0.
    if os.name == "nt" and RE_WORKERS.search(nuevo):
        nuevo = RE_WORKERS.sub("num_workers=0", nuevo, count=1)
        cambios.append("DataLoader con num_workers=0 (fix pickle en Windows)")

    # 3b. Carga de validation_set (con indentación correcta)
    m_v1 = RE_PARCHE_V1.search(nuevo)
    if m_v1:
        # Actualizar el parche viejo (v1) al nuevo (v2)
        nuevo = nuevo[:m_v1.start()] + _bloque_validacion(m_v1.group(1)) + nuevo[m_v1.end():]
        cambios.append("parche de validation_set actualizado a v2")
    elif "VEXI-PATCH: validation_load" not in nuevo:
        m = RE_LINEA_ORIGINAL.search(nuevo)
        if m:
            nuevo = nuevo[:m.start()] + _bloque_validacion(m.group(1)) + nuevo[m.end():]
            cambios.append("carga de validation_set")
        else:
            log("No se encontró la línea de carga de validation_set en train.py")

    # 3c. Validación de falsos positivos por lotes (evita el MemoryError de ~9 GB)
    if "VEXI-PATCH: val_fp_lazy" not in nuevo:
        m_fp = RE_VAL_FP_BLOQUE.search(nuevo)
        if m_fp:
            import textwrap
            nuevo = nuevo[:m_fp.start()] + textwrap.indent(VAL_FP_LAZY, m_fp.group(1)) + nuevo[m_fp.end():]
            cambios.append("validación de falsos positivos por lotes (menos RAM)")
        else:
            log("No se encontró el bloque de ventanas de validación en train.py")

    # 3d. Desactivar conversión a TFLite (evita error de onnx_tf)
    if "VEXI-PATCH: no_tflite" not in nuevo:
        target_tflite = 'def convert_onnx_to_tflite(onnx_model_path, output_path):'
        if target_tflite in nuevo:
            start_idx = nuevo.find(target_tflite)
            end_idx = nuevo.find("if __name__ == '__main__':")
            if start_idx != -1 and end_idx != -1 and start_idx < end_idx:
                dummy = (
                    "def convert_onnx_to_tflite(onnx_model_path, output_path):\n"
                    "    # VEXI-PATCH: no_tflite\n"
                    "    import logging\n"
                    "    logging.info('VEXI: Conversion a TFLite desactivada (no se necesita onnx_tf).')\n"
                    "    return None\n\n\n"
                )
                nuevo = nuevo[:start_idx] + dummy + nuevo[end_idx:]
                cambios.append("conversión a tflite desactivada")
            else:
                log("No se encontró la función convert_onnx_to_tflite en train.py")

    if nuevo == codigo:
        return  # nada que cambiar

    if not _compila(nuevo, oww_train_path):
        log("Los parches generarían código inválido; no se aplican.")
        return

    with open(oww_train_path, "w", encoding="utf-8") as f:
        f.write(nuevo)
    log("FIX aplicado en train.py: " + ", ".join(cambios))


def format_eta(segundos):
    """Convierte segundos a formato humano: '45s', '2m 30s', '1h 15m'."""
    if segundos is None or segundos < 0 or segundos > 86400 * 2:
        return None
    segundos = int(segundos)
    if segundos < 60:
        return f"{segundos}s"
    mins = segundos // 60
    segs = segundos % 60
    if mins < 60:
        return f"{mins}m {segs}s"
    horas = mins // 60
    mins = mins % 60
    return f"{horas}h {mins}m"


def enviar_progreso(mensaje, porcentaje, detalle="", eta=None):
    data = {"status": "progress", "message": mensaje, "percent": int(porcentaje), "detail": detalle}
    if eta:
        data["eta"] = eta
    print(json.dumps(data), flush=True)


def es_wav_valido(filepath):
    """OPTIMIZACIÓN: solo verifica existencia y tamaño > 1000 bytes."""
    try:
        return os.path.exists(filepath) and os.path.getsize(filepath) > 1000
    except Exception:
        return False


def extraer_progreso_tqdm(linea):
    """Parsea una línea de tqdm tipo 'Training: 75%|...| 7497/10000 [02:40<00:50, 49.83it/s]'."""
    match = re.search(r'(\d+)%\|[^|]*\|\s*(\d+)/(\d+)', linea)
    if match:
        porcentaje = int(match.group(1))
        actual = int(match.group(2))
        total = int(match.group(3))
        eta_match = re.search(r'<\s*([^,\]]+)', linea)
        eta = eta_match.group(1).strip() if eta_match else None
        return {"porcentaje": porcentaje, "actual": actual, "total": total, "eta": eta}
    return None


def validation_set_es_valido(archivo):
    """Comprueba que el .npy se pueda abrir y tenga forma (N, 96) con N grande."""
    arr = None
    try:
        import numpy as np
        arr = np.load(archivo, mmap_mode="r")
        ok = arr.ndim == 2 and arr.shape[1] == 96 and arr.shape[0] > 100000
        if not ok:
            log(f"{archivo}: forma inesperada {arr.shape}")
        return ok
    except Exception as e:
        log(f"{archivo} no se pudo leer: {e}")
        return False
    finally:
        del arr  # soltar el mmap (Windows bloquea el archivo mientras esté abierto)


def asegurar_validation_set():
    archivo = "validation_set_features.npy"
    if os.path.exists(archivo) and not validation_set_es_valido(archivo):
        log("validation_set_features.npy está corrupto o incompleto; se vuelve a descargar.")
        try:
            os.remove(archivo)
        except Exception as e:
            log(f"No se pudo borrar el archivo dañado: {e}")
    if not os.path.exists(archivo):
        enviar_progreso("Descargando archivo de validación", 0, "Es necesario para medir falsos positivos...")
        url = "https://huggingface.co/datasets/davidscripka/openwakeword_features/resolve/main/validation_set_features.npy"

        inicio = time.time()
        def reportar(block_num, block_size, total_size):
            if total_size > 0:
                descargado = block_num * block_size
                porcentaje = min(int(descargado * 100 / total_size), 100)
                mb = descargado / (1024 * 1024)
                total_mb = total_size / (1024 * 1024)
                elapsed = time.time() - inicio
                if porcentaje > 0:
                    eta_seg = elapsed * (100 - porcentaje) / porcentaje
                    eta_str = format_eta(eta_seg)
                else:
                    eta_str = None
                enviar_progreso("Descargando validation_set_features.npy", porcentaje,
                                f"{mb:.1f} MB / {total_mb:.1f} MB", eta=eta_str)

        try:
            tmp = archivo + ".part"
            urllib.request.urlretrieve(url, tmp, reporthook=reportar)
            if not validation_set_es_valido(tmp):
                raise RuntimeError("el archivo descargado está incompleto o dañado")
            os.replace(tmp, archivo)
        except Exception as e:
            log(f"Error descargando validation_set: {e}")
            print(json.dumps({"status": "error", "message": f"No se pudo descargar validation_set_features.npy: {e}"}), flush=True)
            sys.exit(1)
    else:
        enviar_progreso("Archivo de validación encontrado", 2, "Ya existe.")


async def generar_audios(textos, output_dir, cantidad_total, es_positivo=True,
                         inicio_porcentaje=0, fin_porcentaje=20, voces=None):
    """
    Genera `cantidad_total` audios con TTS.
    """
    if voces is None:
        voces = VOCES_TRAIN

    os.makedirs(output_dir, exist_ok=True)

    inicio = time.time()
    for i in range(cantidad_total):
        if es_positivo:
            texto = textos[0]
        else:
            texto = random.choice(textos)

        voz = voces[i % len(voces)]
        rate = f"{(i % 20) - 10:+d}%"

        temp_mp3 = os.path.join(output_dir, f"temp_{i:05d}.mp3")
        final_wav = os.path.join(output_dir, f"clip_{i:05d}.wav")

        if es_wav_valido(final_wav):
            continue

        for intento in range(3):
            try:
                communicate = edge_tts.Communicate(texto, voz, rate=rate)
                await communicate.save(temp_mp3)
                comando_ffmpeg = [ffmpeg_path, "-y", "-i", temp_mp3, "-ar", "16000", "-ac", "1", final_wav]
                subprocess.run(comando_ffmpeg, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
                try:
                    os.remove(temp_mp3)
                except PermissionError:
                    pass
                break
            except Exception as e:
                if os.path.exists(temp_mp3):
                    try:
                        os.remove(temp_mp3)
                    except:
                        pass
                await asyncio.sleep(1)

        if i % 5 == 0 and i > 0:
            porcentaje_actual = inicio_porcentaje + int((i / cantidad_total) * (fin_porcentaje - inicio_porcentaje))
            elapsed = time.time() - inicio
            eta_seg = elapsed * (cantidad_total - i) / i
            eta_str = format_eta(eta_seg)
            enviar_progreso(f"Generando audios {os.path.basename(output_dir)}", porcentaje_actual,
                            f"Audio {i}/{cantidad_total}", eta=eta_str)
        await asyncio.sleep(0.01)

    enviar_progreso(f"Generando audios {os.path.basename(output_dir)}", fin_porcentaje,
                    f"Completado: {cantidad_total} audios")


def ejecutar_subproceso_con_progreso(cmd, cwd, fase_nombre, pct_inicio, pct_fin):
    """Ejecuta un comando externo y lee tqdm de stderr para reportar progreso."""
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}

    # FIX de seguridad extra: pasamos la ruta absoluta también en PYTHONPATH
    examples_dir = os.path.abspath(os.path.join("openWakeWord", "examples"))
    env["PYTHONPATH"] = examples_dir + os.pathsep + env.get("PYTHONPATH", "")

    log(f"CMD: {subprocess.list2cmdline(cmd)}")
    log(f"CWD: {cwd}")

    proceso = subprocess.Popen(
        cmd, cwd=cwd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True, bufsize=1,
        encoding='utf-8', errors='replace',
        env=env
    )

    ultimas_lineas = []

    for linea in iter(proceso.stdout.readline, ''):
        parsed = extraer_progreso_tqdm(linea)
        if parsed:
            pct_local = parsed["porcentaje"] / 100.0
            pct_global = pct_inicio + (pct_fin - pct_inicio) * pct_local
            enviar_progreso(fase_nombre, int(pct_global),
                            f"{parsed['actual']}/{parsed['total']}",
                            eta=parsed["eta"])
        else:
            linea_limpia = linea.strip()
            if linea_limpia and not linea_limpia.startswith('WARNING'):
                log(linea_limpia)
                ultimas_lineas.append(linea_limpia)
                if len(ultimas_lineas) > 20:
                    ultimas_lineas.pop(0)

    proceso.wait()

    if proceso.returncode != 0:
        detalle = "\n".join(ultimas_lineas[-15:]) if ultimas_lineas else "Sin salida."
        raise RuntimeError(
            f"Fase '{fase_nombre}' falló con código {proceso.returncode}.\n"
            f"Últimas líneas del proceso:\n{detalle}"
        )


def limpiar_despues_de_entrenar(output_dir, model_name, base_dir):
    """Mueve el .onnx al nivel superior y borra los archivos temporales."""
    enviar_progreso("Limpiando archivos temporales", 98, "Eliminando temporales...")

    trainer_dir = os.path.dirname(os.path.abspath(__file__))

    # --- ONNX: mover de la subcarpeta a la carpeta de salida ---
    onnx_top = os.path.join(output_dir, f"{model_name}.onnx")
    onnx_in_folder = os.path.join(base_dir, f"{model_name}.onnx")

    if os.path.exists(onnx_in_folder) and not os.path.exists(onnx_top):
        shutil.move(onnx_in_folder, onnx_top)
        log(f"ONNX movido a: {onnx_top}")

    if not os.path.exists(onnx_top):
        log(f"ADVERTENCIA: No se encontró el .onnx en {onnx_top}")
        return False

    # --- Carpeta temporal del entrenamiento ---
    if os.path.exists(base_dir):
        try:
            shutil.rmtree(base_dir)
            log(f"Carpeta eliminada: {base_dir}")
        except Exception as e:
            log(f"No se pudo eliminar {base_dir}: {e}")

    # --- YAML temporal ---
    for f in [f"{model_name}_config.yaml", "temp_config.yaml", "my_model.yaml"]:
        p = os.path.join(trainer_dir, f)
        if os.path.exists(p):
            try:
                os.remove(p)
                log(f"Archivo eliminado: {f}")
            except Exception as e:
                log(f"No se pudo eliminar {f}: {e}")

    # --- Error persistido del wakeword actual (si existía de un intento previo) ---
    for nombre_err in [model_name, model_name.replace("_", " ")]:
        errFile = os.path.join(trainer_dir, f".training_error_{nombre_err}.json")
        if os.path.exists(errFile):
            try:
                os.remove(errFile)
                log(f"Archivo eliminado: .training_error_{nombre_err}.json")
            except Exception as e:
                log(f"No se pudo eliminar {errFile}: {e}")

    # --- requirements.txt (se regenera en la próxima instalación) ---
    reqFile = os.path.join(trainer_dir, "requirements.txt")
    if os.path.exists(reqFile):
        try:
            os.remove(reqFile)
            log("Archivo eliminado: requirements.txt")
        except Exception as e:
            log(f"No se pudo eliminar requirements.txt: {e}")

    # --- .install_state.json (huérfano de una instalación que falló) ---
    stateFile = os.path.join(trainer_dir, ".install_state.json")
    if os.path.exists(stateFile):
        try:
            os.remove(stateFile)
            log("Archivo eliminado: .install_state.json")
        except Exception as e:
            log(f"No se pudo eliminar .install_state.json: {e}")

    return True


def entrenar_modelo(wakeword, config_phrase, output_dir, n_samples=500, steps=10000,
                    penalty=1500, dataset="local", palabras_negativas=None):
    # Instancia única: antes de tocar cualquier archivo compartido.
    adquirir_lock_entrenamiento()

    # FIX WINDOWS: parchear trim_mmap de openwakeword antes de cualquier otra cosa.
    parchear_openwakeword_trim_mmap()

    if not palabras_negativas:
        palabras_negativas = PALABRAS_NEGATIVAS_DEFAULT

    asegurar_validation_set()

    # Sanitizar: el wakeword viene del texto TTS generado por IA. Nunca
    # debe poder escapar de output_dir (..\, /, etc.) ni provocar un
    # rmtree fuera de resources/wakewords.
    model_name = "".join(
        c if (c.isalnum() or c in "._-") else "_"
        for c in str(wakeword).replace(" ", "_")
    ).strip("._-")
    if not model_name or model_name in (".", ".."):
        raise ValueError(f"Nombre de wakeword inválido: {wakeword!r}")
    base_dir = os.path.join(output_dir, model_name)

    pos_train = os.path.join(base_dir, "positive_train")
    pos_test = os.path.join(base_dir, "positive_test")
    neg_train = os.path.join(base_dir, "negative_train")
    neg_test = os.path.join(base_dir, "negative_test")
    n_samples_val = max(50, int(n_samples * 0.1))

    # ============================================================
    # FASE 1: GENERACIÓN DE AUDIOS
    # ============================================================
    enviar_progreso("Iniciando generación de audios", 5, "Preparando directorios...")

    asyncio.run(generar_audios([wakeword], pos_train, n_samples, True, 5, 10, voces=VOCES_TRAIN))
    asyncio.run(generar_audios([wakeword], pos_test, n_samples_val, True, 10, 13, voces=VOCES_TEST))
    asyncio.run(generar_audios(palabras_negativas, neg_train, n_samples, False, 13, 20, voces=VOCES_TRAIN))
    asyncio.run(generar_audios(palabras_negativas, neg_test, n_samples_val, False, 20, 25, voces=VOCES_TEST))

    # ============================================================
    # FASE 2: PREPARACIÓN DEL YAML
    # ============================================================
    enviar_progreso("Preparando configuración del modelo", 25, "Generando archivo YAML...")

    # Auto-descarga del repositorio openWakeWord si falta
    if not os.path.exists("openWakeWord"):
        descargar_repo_openwakeword()

    # Autorreparación + parches de train.py (valida sintaxis antes de escribir)
    parchear_imports_openwakeword()

    oww_yaml_path = os.path.join("openWakeWord", "examples", "custom_model.yml")
    with open(oww_yaml_path, 'r') as f:
        config = yaml.safe_load(f)

    config["target_phrase"] = [config_phrase]
    config["model_name"] = model_name
    config["n_samples"] = n_samples
    config["n_samples_val"] = n_samples_val
    config["steps"] = steps
    config["max_negative_weight"] = penalty
    config["output_dir"] = output_dir

    # ============================================================
    # DATASET DE FONDO: validación fail-fast + log explícito
    # ============================================================
    if dataset in ("light", "full"):
        npy_name = (
            "openwakeword_features_ACAV100M_200_hrs_16bit.npy"
            if dataset == "light"
            else "openwakeword_features_ACAV100M_2000_hrs_16bit.npy"
        )
        if not os.path.exists(npy_name):
            enviar_progreso(
                f"❌ Dataset '{dataset}' seleccionado pero falta el archivo",
                25,
                f"No existe: {npy_name}. Descargalo desde el panel."
            )
            print(json.dumps({
                "status": "error",
                "message": (
                    f"Dataset '{dataset}' seleccionado pero no existe "
                    f"el archivo '{npy_name}'.\n\n"
                    f"Descargalo desde: panel → Wakewords → Ajustes → Gestión de Datasets → "
                    f"Dataset {'Ligero' if dataset == 'light' else 'Completo'}."
                )
            }), flush=True)
            sys.exit(1)

    if dataset == "local":
        config["feature_data_files"] = {}
        if "batch_n_per_class" in config:
            config["batch_n_per_class"].pop("ACAV100M_sample", None)
        config["background_paths"] = [neg_train]
        if os.path.exists("mis_ruidos"):
            config["background_paths"].append("mis_ruidos")
        enviar_progreso(
            "Dataset de fondo: LOCAL (0 MB)",
            25,
            f"background_paths={config['background_paths']} (solo audios TTS)"
        )
    elif dataset == "light":
        config["feature_data_files"] = {"ACAV100M_sample": "openwakeword_features_ACAV100M_200_hrs_16bit.npy"}
        config["background_paths"] = []
        tam_mb = os.path.getsize("openwakeword_features_ACAV100M_200_hrs_16bit.npy") / 1024 / 1024
        enviar_progreso(
            "Dataset de fondo: LIGHT (ACAV100M 200h)",
            25,
            f"Archivo: openwakeword_features_ACAV100M_200_hrs_16bit.npy ({tam_mb:.0f} MB)"
        )
    elif dataset == "full":
        config["feature_data_files"] = {"ACAV100M_sample": "openwakeword_features_ACAV100M_2000_hrs_16bit.npy"}
        config["background_paths"] = []
        tam_mb = os.path.getsize("openwakeword_features_ACAV100M_2000_hrs_16bit.npy") / 1024 / 1024
        enviar_progreso(
            "Dataset de fondo: FULL (ACAV100M 2000h)",
            25,
            f"Archivo: openwakeword_features_ACAV100M_2000_hrs_16bit.npy ({tam_mb:.0f} MB)"
        )

    config["rir_paths"] = []
    config["background_paths_duplication_rate"] = [1] * len(config["background_paths"]) if config["background_paths"] else []
    config["piper_sample_generator_path"] = ""
    config["custom_negative_phrases"] = []

    yaml_path = f"{model_name}_config.yaml"
    with open(yaml_path, "w") as f:
        yaml.dump(config, f)

    # Limpiar features viejos por si quedaron de un intento anterior corrupto
    for f in ["positive_features_train.npy", "positive_features_test.npy",
              "negative_features_train.npy", "negative_features_test.npy"]:
        p = os.path.join(base_dir, f)
        if os.path.exists(p):
            try:
                os.unlink(p)
                log(f"Eliminado {f} obsoleto")
            except Exception as e:
                log(f"No se pudo eliminar {f}: {e}")

    oww_script = os.path.join("openWakeWord", "openwakeword", "train.py")

    try:
        ejecutar_subproceso_con_progreso(
            [sys.executable, oww_script, "--training_config", yaml_path, "--augment_clips", "--overwrite"],
            cwd=os.getcwd(),
            fase_nombre="Extrayendo características (Augmentation)",
            pct_inicio=25, pct_fin=45
        )

        # VERIFICACIÓN: comprobar que la augmentación realmente generó los features
        features_esperados = [
            "positive_features_train.npy",
            "positive_features_test.npy",
            "negative_features_train.npy",
            "negative_features_test.npy"
        ]
        features_faltantes = []
        for f in features_esperados:
            p = os.path.join(base_dir, f)
            if not os.path.exists(p):
                features_faltantes.append(f)

        if features_faltantes:
            try:
                contenido = os.listdir(base_dir) if os.path.isdir(base_dir) else ["(directorio no existe)"]
            except Exception as e:
                contenido = [f"(error al listar: {e})"]
            raise RuntimeError(
                f"La augmentación terminó sin generar los features esperados.\n"
                f"Faltantes: {features_faltantes}\n"
                f"Contenido de {base_dir}: {contenido}\n"
                f"Esto suele pasar cuando openWakeWord no encuentra audios válidos "
                f"en background_paths={config.get('background_paths')} "
                f"o cuando piper_sample_generator_path tiene un valor inesperado."
            )
        log("Augmentación OK: 4 archivos .npy generados")

        ejecutar_subproceso_con_progreso(
            [sys.executable, oww_script, "--training_config", yaml_path, "--train_model"],
            cwd=os.getcwd(),
            fase_nombre="Entrenando red neuronal",
            pct_inicio=45, pct_fin=95
        )

        enviar_progreso("Entrenamiento completado", 96, "Limpiando archivos temporales...")

        exito = limpiar_despues_de_entrenar(output_dir, model_name, base_dir)

        if exito:
            onnx_path = os.path.join(output_dir, f"{model_name}.onnx")
            print(json.dumps({
                "status": "success",
                "path": os.path.abspath(onnx_path),
                "message": f"Modelo {model_name} generado y archivos temporales eliminados."
            }), flush=True)
        else:
            print(json.dumps({
                "status": "error",
                "message": f"No se encontró el .onnx generado para {model_name}."
            }), flush=True)
            sys.exit(1)

    except subprocess.CalledProcessError as e:
        print(json.dumps({"status": "error", "message": f"Fallo en openWakeWord: {e.returncode}"}), flush=True)
        sys.exit(1)
    except RuntimeError as e:
        print(json.dumps({"status": "error", "message": str(e)}), flush=True)
        sys.exit(1)
    except Exception as e:
        print(json.dumps({"status": "error", "message": f"Error inesperado: {e}"}), flush=True)
        sys.exit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--wakeword", required=True, help="Ej: hey vexi")
    parser.add_argument("--phrase", required=True, help="Ej: hey_vek_see")
    parser.add_argument("--output", default="./output", help="Carpeta de salida")
    parser.add_argument("--samples", type=int, default=500, help="Cantidad de muestras")
    parser.add_argument("--steps", type=int, default=10000, help="Pasos de entrenamiento")
    parser.add_argument("--penalty", type=int, default=1500, help="Penalización de falsos positivos")
    parser.add_argument("--dataset", default="local", choices=["local", "light", "full"], help="Modo de dataset")
    parser.add_argument("--negative-phrases", default="[]", help="JSON array de palabras negativas")
    args = parser.parse_args()

    negs = []
    try:
        negs = json.loads(args.negative_phrases)
    except:
        pass

    entrenar_modelo(
        args.wakeword, args.phrase, args.output,
        n_samples=args.samples, steps=args.steps,
        penalty=args.penalty, dataset=args.dataset,
        palabras_negativas=negs
    )
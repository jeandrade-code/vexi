"""
Muestra el número de cada monitor en pantalla durante N milisegundos.
Se lanza como proceso aparte desde helper.py.

Reescrito con Tkinter para evitar fallos de WebView2 en subprocesos.
"""

import json
import sys
import threading
import time
import ctypes
import tkinter as tk

def main():
    raw = sys.stdin.read() or "{}"
    try:
        data = json.loads(raw)
    except Exception:
        data = {}

    monitores = data.get("monitores") or []
    duracion_ms = int(data.get("duracion_ms") or 2000)
    
    if len(monitores) < 2:
        return

    ventanas = []
    
    for m in monitores:
        num = m["id"] + 1
        
        # Crear ventana de Tkinter
        root = tk.Tk()
        root.overrideredirect(True) # Sin bordes (frameless)
        
        # Posicionar en el monitor correspondiente
        root.geometry(f"{m['ancho']}x{m['alto']}+{m['x']}+{m['y']}")
        
        # Configurar transparencia y color de fondo
        root.attributes("-topmost", True)
        root.attributes("-alpha", 0.85) # Transparencia
        root.configure(bg="#0a0a0c")
        
        # El número gigante
        lbl = tk.Label(
            root, 
            text=str(num), 
            font=("Segoe UI", 250, "bold"), 
            fg="#7fb88f", 
            bg="#0a0a0c"
        )
        lbl.pack(expand=True)
        
        # Hacer que los clicks pasen a través de la ventana (Windows específico)
        try:
            hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
            styles = ctypes.windll.user32.GetWindowLongW(hwnd, -20)
            # WS_EX_TRANSPARENT (0x20) | WS_EX_LAYERED (0x80000)
            ctypes.windll.user32.SetWindowLongW(hwnd, -20, styles | 0x00000020 | 0x00080000)
        except Exception:
            pass

        ventanas.append(root)

    # Hilo para cerrar las ventanas tras la duración
    def cerrar():
        time.sleep(duracion_ms / 1000)
        for v in ventanas:
            try:
                v.quit()
                v.destroy()
            except Exception:
                pass

    threading.Thread(target=cerrar, daemon=True).start()
    
    # Mantener el loop principal de Tkinter activo
    if ventanas:
        ventanas[0].mainloop()

if __name__ == "__main__":
    main()
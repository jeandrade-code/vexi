// ==================================================================
// NOTIFICACIONES DE WINDOWS SIN DEPENDENCIAS NUEVAS
// Toast nativo (WinRT) con respaldo NotifyIcon y voz opcional SAPI.
// Todo se pasa como script de PowerShell: nunca como argumento de
// shell, para que el texto del recordatorio no pueda inyectar comandos.
// ==================================================================
"use strict";

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const MAX_TITULO = 200;
const MAX_MENSAJE = 2000;
const MAX_ACCION = 40;
const MAX_URL = 2048;
const MAX_SALIDA = 8192;
const ESPERA_VISUAL_MS = 20000;
const ESPERA_VOZ_MS = 60000;

/** Canales que el transporte sabe identificar en la salida de PowerShell. */
const CANALES = new Set(["toast", "balloon", "speech"]);

/**
 * Caracteres de control que no pueden viajar dentro de un literal de
 * PowerShell (NUL, BEL, ESC…). Se sustituyen por un espacio: un texto
 * con un NUL rompía el script entero y el aviso se perdía.
 */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Normaliza el texto que viajará a Windows: unifica saltos de línea y
 * elimina caracteres de control. No toca tildes, eñes ni emojis.
 */
function sanearTexto(texto) {
  return String(texto == null ? "" : texto)
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(CONTROL, " ");
}

/** Texto limpio y acotado al máximo que admite el toast. */
function limitar(texto, maximo) {
  const limpio = sanearTexto(texto).trim();
  if (limpio.length <= maximo) return limpio;
  return limpio.slice(0, maximo).replace(/\s+$/, "");
}

/**
 * Literal seguro de PowerShell. El texto SIEMPRE viaja como literal
 * entre comillas simples con las comillas internas duplicadas: nunca
 * como argumento ejecutable, así que un mensaje no puede inyectar
 * comandos.
 */
function psLiteral(texto) {
  return "'" + String(texto == null ? "" : texto).replace(/'/g, "''") + "'";
}

/** ¿El host es la propia máquina? */
function esHostLocal(host) {
  const limpio = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (limpio === "localhost" || limpio === "::1") return true;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(limpio);
}

/** Host del panel configurado (para instalaciones en red local). */
function hostDelPanel() {
  try {
    const base = new URL(require("../../config-defaults").urls.ADMIN_URL);
    return String(base.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

/**
 * Sólo se aceptan destinos http(s) del equipo local.
 *
 * El botón del toast se activa por protocolo y el globo usa
 * `Start-Process`: un enlace con otro esquema (file:, ms-settings:,
 * javascript:…) podría ejecutar cualquier programa. Por eso la URL se
 * valida por separado del texto y se descarta si no apunta al panel.
 */
function urlAccionPermitida(url) {
  const texto = String(url == null ? "" : url).trim();
  if (!texto || texto.length > MAX_URL) return null;
  let analizada;
  try {
    analizada = new URL(texto);
  } catch {
    return null;
  }
  if (analizada.protocol !== "http:" && analizada.protocol !== "https:") return null;
  const host = String(analizada.hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!esHostLocal(host) && host !== hostDelPanel()) return null;
  return analizada.toString();
}

/**
 * PowerShell del sistema, por ruta absoluta: no se busca en el PATH,
 * donde un ejecutable con el mismo nombre colocado antes sería el que
 * ejecutase nuestro script.
 */
function rutaPowerShell() {
  const raices = [];
  if (process.env.SystemRoot) raices.push(process.env.SystemRoot);
  if (process.env.SystemW6432 && !raices.includes(process.env.SystemW6432)) {
    raices.push(process.env.SystemW6432);
  }
  raices.push("C:\\Windows");
  for (const raiz of raices) {
    const candidata = path.join(raiz, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    try {
      if (fs.existsSync(candidata)) return candidata;
    } catch { /* se prueba la siguiente */ }
  }
  return "powershell";
}

/**
 * Script del proceso auxiliar del globo. Es FIJO: el título, el
 * mensaje y la URL llegan por variables de entorno, así que ningún dato
 * del usuario vuelve a interpolarse como código.
 */
function scriptGloboAuxiliar() {
  return `
$ErrorActionPreference = 'Stop'
$icono = $null
try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $icono = New-Object System.Windows.Forms.NotifyIcon
  $icono.Icon = [System.Drawing.SystemIcons]::Information
  $icono.BalloonTipTitle = $env:VEXI_GLOBO_TITULO
  $icono.BalloonTipText = $env:VEXI_GLOBO_MENSAJE
  $icono.Visible = $true
  if ($env:VEXI_GLOBO_URL) {
    $destino = $env:VEXI_GLOBO_URL
    $icono.add_BalloonTipClicked({ Start-Process $destino })
  }
  $icono.ShowBalloonTip(10000)
  Start-Sleep -Milliseconds 10500
} catch {
  exit 1
} finally {
  if ($icono) { $icono.Dispose() }
}
`;
}

/** Ruta absoluta del logo rasterizado que lleva el toast de Windows. */
function rutaImagenToast() {
  try {
    return path.resolve(__dirname, "..", "admin", "public", "images", "logo-toast.png");
  } catch {
    return "";
  }
}

/** La misma imagen en formato URI, que es lo que WinRT espera en `src`. */
function srcImagenToast() {
  const absoluta = rutaImagenToast();
  return absoluta ? "file:///" + absoluta.replace(/\\/g, "/").replace(/ /g, "%20") : "";
}

const AUMID_VEXI = "Vexi";

/** vexi.exe de esta instalación (la ruta puede cambiar en cada equipo). */
function rutaExeVexi() {
  return path.resolve(__dirname, "..", "..", "vexi.exe");
}

/** Menú Inicio del usuario que corre Vexi, sea cual sea la unidad. */
function rutaAccesoDirectoVexi() {
  const roaming = process.env.APPDATA
    || path.join(process.env.USERPROFILE || "", "AppData", "Roaming");
  return path.join(roaming, "Microsoft", "Windows", "Start Menu", "Programs", "Vexi.lnk");
}

/**
 * El toast lo muestra un PowerShell hijo, no vexi.exe: con Vexi cerrado en
 * segundo plano ese hijo no hereda la identidad de la app y Windows descarta
 * el banner. Además, si el acceso directo perdió su AppUserModelID (al
 * recompilar o reinstalar), el toast se acepta pero tampoco se ve.
 *
 * Este bloque fija el AUMID del proceso que llama a WinRT y deja Vexi.lnk
 * listo en CUALQUIER equipo, sin depender de un paso manual de instalación.
 */
const PS_IDENTIDAD = String.raw`
Add-Type -TypeDefinition @'
using System;
using System.Reflection;
using System.Runtime.InteropServices;
namespace VexiNotificaciones {
  public static class Identidad {
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    public static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string appid);
    public static void Fijar(string appid) { SetCurrentProcessExplicitAppUserModelID(appid); }
  }
  [StructLayout(LayoutKind.Sequential)] public struct PROPERTYKEY { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Sequential)] public struct PROPVARIANT {
    public ushort vt; public ushort r1; public ushort r2; public ushort r3; public IntPtr pwszVal;
  }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPropertyStore {
    uint GetCount(out uint cProps);
    uint GetAt(uint iProp, out PROPERTYKEY pkey);
    uint GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
    uint SetValue(ref PROPERTYKEY key, ref PROPVARIANT propvar);
    uint Commit();
  }
  [ComImport, Guid("0000010b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IPersistFile {
    void GetClassID(out Guid pClassID);
    void IsDirty();
    void Load([MarshalAs(UnmanagedType.LPWStr)] string fileName, uint mode);
    void Save([MarshalAs(UnmanagedType.LPWStr)] string fileName, bool remember);
    void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string fileName);
    void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string fileName);
  }
  public static class AccesoDirecto {
    [DllImport("ole32.dll")] static extern int CoCreateInstance(ref Guid clsid, IntPtr outer, uint ctx, ref Guid iid, out IntPtr ppv);
    [DllImport("ole32.dll")] static extern int CoInitializeEx(IntPtr reserved, uint init);
    public static void Asegurar(string lnk, string exe, string aumid) {
      CoInitializeEx(IntPtr.Zero, 2); // apartment-threaded
      if (!System.IO.File.Exists(lnk)) {
        object shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        object sc = shell.GetType().InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnk });
        BindingFlags set = BindingFlags.SetProperty;
        sc.GetType().InvokeMember("TargetPath", set, null, sc, new object[] { exe });
        sc.GetType().InvokeMember("IconLocation", set, null, sc, new object[] { exe + ",0" });
        sc.GetType().InvokeMember("Description", set, null, sc, new object[] { "Vexi - asistente local" });
        sc.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
      }
      Guid clsid = new Guid("00021401-0000-0000-C000-000000000046");
      Guid iidFile = new Guid("0000010b-0000-0000-C000-000000000046");
      Guid iidStore = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
      IntPtr pFile = IntPtr.Zero, pStore = IntPtr.Zero;
      try {
        if (CoCreateInstance(ref clsid, IntPtr.Zero, 1, ref iidFile, out pFile) != 0) return;
        IPersistFile file = (IPersistFile)Marshal.GetObjectForIUnknown(pFile);
        file.Load(lnk, 2); // STGM_READWRITE
        if (Marshal.QueryInterface(pFile, ref iidStore, out pStore) != 0) return;
        IPropertyStore store = (IPropertyStore)Marshal.GetObjectForIUnknown(pStore);
        PROPERTYKEY key = new PROPERTYKEY { fmtid = new Guid("F29F85E0-4FF9-1068-AB91-08072B336A5D"), pid = 53 };
        PROPVARIANT val = new PROPVARIANT();
        val.vt = 31; // VT_LPWSTR
        val.pwszVal = Marshal.StringToHGlobalUni(aumid);
        try {
          store.SetValue(ref key, ref val);
          store.Commit();
          file.Save(lnk, true);
        } finally { Marshal.FreeHGlobal(val.pwszVal); }
      } catch { } finally {
        if (pStore != IntPtr.Zero) Marshal.Release(pStore);
        if (pFile != IntPtr.Zero) Marshal.Release(pFile);
      }
    }
  }
}
'@
[void][VexiNotificaciones.Identidad]::Fijar(${AUMID_VEXI ? psLiteral(AUMID_VEXI) : "'Vexi'"})
[VexiNotificaciones.AccesoDirecto]::Asegurar(${psLiteral(rutaAccesoDirectoVexi())}, ${psLiteral(rutaExeVexi())}, ${psLiteral(AUMID_VEXI)})
$regAumid = 'HKCU:\Software\Classes\AppUserModelId\Vexi'
if (-not (Test-Path $regAumid)) { New-Item -Path $regAumid -Force | Out-Null }
Set-ItemProperty -Path $regAumid -Name 'DisplayName' -Value 'Vexi' -ErrorAction SilentlyContinue
Set-ItemProperty -Path $regAumid -Name 'IconUri' -Value ${psLiteral(srcImagenToast())} -ErrorAction SilentlyContinue
$regAvisos = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\Vexi'
if (-not (Test-Path $regAvisos)) { New-Item -Path $regAvisos -Force | Out-Null }
Set-ItemProperty -Path $regAvisos -Name 'Enabled' -Value 1 -ErrorAction SilentlyContinue
Set-ItemProperty -Path $regAvisos -Name 'ShowInActionCenter' -Value 1 -ErrorAction SilentlyContinue
`;

/**
 * Genera el script que muestra el aviso visual.
 * `url` debe venir ya validada por `urlAccionPermitida`.
 */
function scriptVisual(titulo, mensaje, url, accion) {
  const t = psLiteral(titulo);
  const m = psLiteral(mensaje);
  const destino = url ? urlAccionPermitida(url) : null;
  // El logo se muestra una sola vez: lo dibuja Windows junto al nombre de
  // la app usando el IconUri del AUMID (ver PS_IDENTIDAD). Meter además un
  // <image> en el toast duplicaría el logo dentro del cuerpo del mensaje.
  const xmlBase = `<toast duration="long"><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>`;
  // La acción es opcional: si el equipo no acepta activación por
  // protocolo, el toast sigue mostrándose igual que antes.
  const abrir = limitar(accion, MAX_ACCION) || "Abrir";
  const accionToast = destino ? `
  try {
    $xml.DocumentElement.SetAttribute('launch', ${psLiteral(destino)})
    $ns = $xml.DocumentElement.NamespaceURI
    $actions = $xml.CreateElement('actions', $ns)
    $action = $xml.CreateElement('action', $ns)
    $action.SetAttribute('activationType','protocol')
    $action.SetAttribute('arguments',${psLiteral(destino)})
    $action.SetAttribute('content',${psLiteral(abrir)})
    $actions.AppendChild($action) | Out-Null
    $xml.DocumentElement.AppendChild($actions) | Out-Null
  } catch { }` : "";
  // El globo se lanza en un proceso auxiliar para que Vexi no espere los
  // 10 segundos que Windows mantiene visible la burbuja. Si ni así se
  // puede lanzar, se muestra en este proceso como último recurso.
  const auxiliar = Buffer.from(scriptGloboAuxiliar(), "utf16le").toString("base64");
  return `
$ErrorActionPreference = 'Stop'
try {
${PS_IDENTIDAD}
  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
  [void][Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType=WindowsRuntime]
  [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType=WindowsRuntime]
  $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
  $xml.LoadXml(${psLiteral(xmlBase)})
  $xml.DocumentElement.SetAttribute('duration','long')
  $nodos = $xml.GetElementsByTagName('text')
  $nodos.Item(0).AppendChild($xml.CreateTextNode(${t})) | Out-Null
  $nodos.Item(1).AppendChild($xml.CreateTextNode(${m})) | Out-Null${accionToast}
  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
  $toast.ExpirationTime = [DateTimeOffset]::Now.AddMinutes(10)
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Vexi').Show($toast)
  Write-Output 'toast'
} catch {
  $env:VEXI_GLOBO_TITULO = ${t}
  $env:VEXI_GLOBO_MENSAJE = ${m}
  $env:VEXI_GLOBO_URL = ${destino ? psLiteral(destino) : "''"}
  try {
    Start-Process -FilePath ${psLiteral(rutaPowerShell())} -ArgumentList '-NoProfile','-NonInteractive','-WindowStyle','Hidden','-EncodedCommand',${psLiteral(auxiliar)} -WindowStyle Hidden
    Write-Output 'balloon'
  } catch {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $icono = New-Object System.Windows.Forms.NotifyIcon
    try {
      $icono.Icon = [System.Drawing.SystemIcons]::Information
      $icono.BalloonTipTitle = $env:VEXI_GLOBO_TITULO
      $icono.BalloonTipText = $env:VEXI_GLOBO_MENSAJE
      $icono.Visible = $true
      if ($env:VEXI_GLOBO_URL) {
        $destinoGlobo = $env:VEXI_GLOBO_URL
        $icono.add_BalloonTipClicked({ Start-Process $destinoGlobo })
      }
      $icono.ShowBalloonTip(10000)
      Start-Sleep -Milliseconds 10500
    } finally {
      $icono.Dispose()
    }
    Write-Output 'balloon'
  }
}
`;
}

function scriptVoz(texto) {
  return `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$voz = New-Object System.Speech.Synthesis.SpeechSynthesizer
try { $voz.Speak(${psLiteral(texto)}) } finally { $voz.Dispose() }
Write-Output 'speech'
`;
}

/** Identifica el canal real en la salida de PowerShell. */
function canalDeSalida(salida) {
  const lineas = String(salida || "").split(/\r?\n/).map((linea) => linea.trim()).filter(Boolean);
  for (let i = lineas.length - 1; i >= 0; i--) {
    if (CANALES.has(lineas[i])) return lineas[i];
  }
  return lineas.length ? lineas[lineas.length - 1] : null;
}

function ejecutarPowerShell(script, timeoutMs) {
  return new Promise((resolve) => {
    let proceso;
    try {
      proceso = spawn(rutaPowerShell(), [
        "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script,
      ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ ok: false, canal: null, error: error.message });
      return;
    }

    let salida = "";
    let errorSalida = "";
    let terminado = false;
    // La salida se acota: un script que se descontrolara no puede
    // acumular memoria en el proceso que lo lanzó.
    proceso.stdout.on("data", (c) => {
      if (salida.length < MAX_SALIDA) salida += c.toString();
    });
    proceso.stderr.on("data", (c) => {
      if (errorSalida.length < MAX_SALIDA) errorSalida += c.toString();
    });

    const temporizador = setTimeout(() => {
      if (terminado) return;
      terminado = true;
      try { proceso.kill(); } catch { /* nada */ }
      resolve({ ok: false, canal: null, error: "Timeout al mostrar la notificación" });
    }, timeoutMs || ESPERA_VISUAL_MS);

    proceso.on("error", (error) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      resolve({ ok: false, canal: null, error: error.message });
    });

    proceso.on("close", (codigo) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      resolve({
        ok: codigo === 0,
        canal: codigo === 0 ? canalDeSalida(salida) : null,
        error: codigo === 0 ? null : (errorSalida.trim() || `código ${codigo}`),
      });
    });
  });
}

/**
 * Muestra un aviso visual de Windows y, si `hablar` es true, lo lee en voz alta.
 * `visual: false` permite los canales sólo de voz (o sólo de bandeja) sin
 * lanzar un toast cuando el usuario desactivó las notificaciones de Windows.
 *
 * Contrato de retorno:
 *   ok       → resultado del canal principal (visual si se pidió; si no, voz)
 *   okVisual → true/false si se pidió canal visual; null si no se pidió
 *   okVoz    → true/false si se pidió voz; null si no se pidió
 *   visual   → { ok, canal: "toast"|"balloon", error } o null
 *   voz      → { ok, canal: "speech", error } o null
 *
 * Un fallo de SAPI no deshace un toast ya mostrado y un fallo del toast
 * no marca la voz como entregada: cada canal se informa por separado.
 */
async function notificar({ titulo, mensaje, hablar, visual: conVisual, url, accion }) {
  const textoTitulo = limitar(titulo, MAX_TITULO);
  const textoMensaje = limitar(mensaje, MAX_MENSAJE);
  const pideVisual = conVisual !== false;
  const pideVoz = Boolean(hablar && textoMensaje);
  const destino = urlAccionPermitida(url);

  const visual = pideVisual
    ? await ejecutarPowerShell(scriptVisual(textoTitulo, textoMensaje, destino, accion), ESPERA_VISUAL_MS)
    : null;
  let voz = null;
  if (pideVoz) {
    voz = await ejecutarPowerShell(scriptVoz(textoMensaje), ESPERA_VOZ_MS);
  }

  const okVisual = visual ? visual.ok === true : null;
  const okVoz = voz ? voz.ok === true : null;
  // `ok` resume la entrega: manda el canal visual cuando se pidió y, si
  // sólo se pidió voz, manda la voz. Así una entrega sólo de voz que
  // falla nunca se reporta como éxito, y un fallo de SAPI no invalida
  // un toast que ya se mostró.
  const ok = okVisual === null ? (okVoz === null ? true : okVoz) : okVisual;
  return {
    ok,
    okVisual,
    okVoz,
    visual,
    voz,
  };
}

module.exports = {
  notificar,
  scriptVisual,
  psLiteral,
  sanearTexto,
  limitar,
  urlAccionPermitida,
  rutaPowerShell,
  MAX_TITULO,
  MAX_MENSAJE,
};

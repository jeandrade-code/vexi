// ==================================================================
// NOTIFICACIONES DE WINDOWS SIN DEPENDENCIAS NUEVAS
// Toast nativo (WinRT) con respaldo NotifyIcon y voz opcional SAPI.
// Todo se pasa como script de PowerShell: nunca como argumento de
// shell, para que el texto del recordatorio no pueda inyectar comandos.
// ==================================================================
"use strict";

const { spawn } = require("node:child_process");

function psLiteral(texto) {
  return "'" + String(texto == null ? "" : texto).replace(/'/g, "''") + "'";
}

function scriptVisual(titulo, mensaje) {
  const t = psLiteral(titulo);
  const m = psLiteral(mensaje);
  return `
$ErrorActionPreference = 'Stop'
try {
  [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
  [void][Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType=WindowsRuntime]
  [void][Windows.UI.Notifications.ToastTemplateType, Windows.UI.Notifications, ContentType=WindowsRuntime]
  $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
  $nodos = $xml.GetElementsByTagName('text')
  $nodos.Item(0).AppendChild($xml.CreateTextNode(${t})) | Out-Null
  $nodos.Item(1).AppendChild($xml.CreateTextNode(${m})) | Out-Null
  $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Vexi').Show($toast)
  Write-Output 'toast'
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  $icono = New-Object System.Windows.Forms.NotifyIcon
  $icono.Icon = [System.Drawing.SystemIcons]::Information
  $icono.BalloonTipTitle = ${t}
  $icono.BalloonTipText = ${m}
  $icono.Visible = $true
  $icono.ShowBalloonTip(10000)
  Start-Sleep -Milliseconds 11000
  $icono.Dispose()
  Write-Output 'balloon'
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

function ejecutarPowerShell(script, timeoutMs) {
  return new Promise((resolve) => {
    let proceso;
    try {
      proceso = spawn("powershell", [
        "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script,
      ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      resolve({ ok: false, error: error.message });
      return;
    }

    let salida = "";
    let errorSalida = "";
    let terminado = false;
    proceso.stdout.on("data", (c) => { salida += c.toString(); });
    proceso.stderr.on("data", (c) => { errorSalida += c.toString(); });

    const temporizador = setTimeout(() => {
      if (terminado) return;
      terminado = true;
      try { proceso.kill(); } catch { /* nada */ }
      resolve({ ok: false, error: "Timeout al mostrar la notificación" });
    }, timeoutMs || 15000);

    proceso.on("error", (error) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      resolve({ ok: false, error: error.message });
    });

    proceso.on("close", (codigo) => {
      if (terminado) return;
      terminado = true;
      clearTimeout(temporizador);
      resolve({
        ok: codigo === 0,
        canal: salida.trim() || null,
        error: codigo === 0 ? null : (errorSalida.trim() || `código ${codigo}`),
      });
    });
  });
}

/**
 * Muestra un aviso visual de Windows y, si `hablar` es true, lo lee en voz alta.
 */
async function notificar({ titulo, mensaje, hablar }) {
  const visual = await ejecutarPowerShell(scriptVisual(titulo, mensaje), 15000);
  let voz = null;
  if (hablar && String(mensaje || "").trim()) {
    voz = await ejecutarPowerShell(scriptVoz(mensaje), 60000);
  }
  return {
    ok: visual.ok && (!hablar || (voz && voz.ok)),
    visual,
    voz,
  };
}

module.exports = { notificar, psLiteral };

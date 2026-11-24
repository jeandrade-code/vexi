@echo off
REM ============================================================
REM  VEXI - Instalador
REM  Doble click en este archivo.
REM ============================================================

REM WPF necesita un hilo STA. En Windows PowerShell 5.1 el default es MTA.
REM -WindowStyle Hidden oculta la consola de PowerShell.
REM start "" desacopla el proceso y evita que el .bat espere.

start "" powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
exit
﻿# ============================================================
#  VEXI - Instalador grafico (WPF) — v2 multiidioma con selector
# ============================================================
param([switch]$Auto)

# --- Auto-elevacion: msiexec (Node.js) necesita permisos de administrador ---
$esAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $esAdmin -and $PSCommandPath) {
    try {
        $exePS = (Get-Process -Id $PID).Path
        $a = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
        if ($Auto) { $a += " -Auto" }
        Start-Process -FilePath $exePS -ArgumentList $a -Verb RunAs -WindowStyle Hidden
        exit
    } catch {
        # Cancelar el UAC no puede dejar el instalador corriendo sin permisos:
        # msiexec fallaría después sin explicación y parecería que "no abre".
        try {
            Add-Type -AssemblyName PresentationFramework
            [System.Windows.MessageBox]::Show("Se cancelo el permiso de administrador. El instalador se detiene.", "Vexi - Instalador", "OK", "Warning") | Out-Null
        } catch { }
        try {
            $dirLog = Join-Path (Split-Path -Parent $PSScriptRoot) "installer\logs"
            if (-not (Test-Path $dirLog)) { New-Item -ItemType Directory -Path $dirLog -Force | Out-Null }
            Add-Content -Path (Join-Path $dirLog "installer.log") -Value ("[{0}] [WARN] UAC cancelado: se detiene el instalador." -f (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")) -Encoding UTF8
        } catch { }
        exit 2
    }
}

# --- Si algo falla con la consola oculta, mostrarlo en una ventana ---
trap {
    try {
        Add-Type -AssemblyName PresentationFramework
        [System.Windows.MessageBox]::Show("Error: $($_.Exception.Message)`n`nLinea: $($_.InvocationInfo.ScriptLineNumber)", "Vexi - Instalador", "OK", "Error") | Out-Null
    } catch { }
    exit 1
}

# --- Ocultar la consola azul de PowerShell ---
try {
    Add-Type -Name Win -Namespace VexiNative -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
'@
    $hCons = [VexiNative.Win]::GetConsoleWindow()
    if ($hCons -ne [IntPtr]::Zero) { [VexiNative.Win]::ShowWindow($hCons, 0) | Out-Null }
} catch { }

Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# ============================================================
# DICCIONARIOS DE STRINGS
# ============================================================
# Se definen como funciones que devuelven hashtables. Set-Installer-Lang
# los intercambia en caliente cuando el usuario toca el selector.
function Get-T-ES {
    return @{
        WindowTitle          = "Vexi - Instalador"
        HeaderTitle          = "Vexi - Instalador"
        HeaderSub            = "Preparamos todo lo necesario para que Vexi funcione en tu PC."
        StatusTitle          = "ESTADO DEL SISTEMA"
        Verifying            = "Verificando..."
        NotInstalled         = "No instalado"
        ModeTitle            = "COMO QUERES INSTALAR?"
        ModeSub              = "Elegi un modo. Podes cancelar antes de empezar."
        AutoTitle            = "Automatico"
        AutoSub              = "instala todo lo que falte"
        CustomTitle          = "Personalizado"
        CustomSub            = "te pregunto componente por componente"
        Preparing            = "Preparando..."
        ToggleHide           = "[ - ]  Ocultar detalles"
        ToggleShow           = "[ + ]  Mostrar detalles"
        FooterReady          = "Listo para empezar."
        FooterInstalling     = "Instalacion en curso..."
        FooterCustom         = "Instalacion personalizada..."
        FooterDone           = "Instalacion completada"
        FooterWarnings       = "{0} advertencia(s)"
        BtnExit              = "Salir"
        BtnExitNoOpen        = "Salir sin abrir"
        BtnOpen              = "Abrir Vexi"
        AllSet               = "Todo listo!"
        AllSetSub            = "Vexi quedo preparado. Ahora abrimos el panel para crear la base de datos."
        WithWarnings         = "Terminamos con avisos"
        WithWarningsSub      = "{0} componente(s) no se completaron. Podes seguir igual, o revisar el log."
        SummaryHeader        = "-------- Resumen --------"
        DepsNode             = "Dependencias Node"
        DepsPython           = "Dependencias Python"
        OllamaModel          = "Modelo de Ollama"
        NodeInstalling       = "Instalando Node.js 24"
        NodeDownloading      = "Descargando instalador..."
        NodeRunning          = "Ejecutando instalador (1-2 min)..."
        PythonInstalling     = "Instalando Python 3.13"
        PythonRunning        = "Ejecutando instalador (1-2 min)..."
        OllamaInstalling     = "Instalando Ollama"
        OllamaRunning        = "Ejecutando instalador (1-2 min)..."
        NodeDepsInstalling   = "Instalando dependencias de Node"
        NodeDepsPreparing    = "Preparando carpetas..."
        PipDepsInstalling    = "Instalando dependencias de Python"
        PipUpdating          = "Actualizando pip..."
        OllamaModelStep      = "Descargando modelo de Ollama"
        WakeModelsStep       = "Descargando modelos de wakeword"
        Started              = "Instalador de Vexi iniciado"
        RootMsg              = "Raiz del proyecto: {0}"
        ReadyLog             = "Listo. Elegi un modo arriba."
        UnexpectedError      = "Error inesperado: {0}"
        NodeAlreadyOk        = "Node.js ya estaba instalado"
        PythonAlreadyOk      = "Python ya estaba instalado"
        OllamaAlreadyOk      = "Ollama ya estaba instalado"
        NodeInstalled        = "Node.js {0} instalado"
        PythonInstalled      = "Python {0} instalado"
        OllamaInstalled      = "Ollama instalado ({0})"
        NodeNotDetected      = "Node.js: no se detecto tras la instalacion"
        PythonNotDetected    = "Python: no se detecto tras la instalacion"
        OllamaNotDetected    = "Ollama: no se detecto tras la instalacion"
        NodeDownloadFail     = "Node.js: descarga fallida."
        PythonDownloadFail   = "Python: descarga fallida."
        OllamaDownloadFail   = "Ollama: descarga fallida."
        DownloadFailGeneric  = "Fallo la descarga de {0}: {1}"
        InstallerCode        = "{0}: el instalador devolvio codigo {1}"
        NodeNotAvailable     = "Node no esta disponible."
        PythonNotAvailable   = "Python no disponible."
        OllamaNotAvailable   = "Ollama no disponible."
        CantFindNpm          = "No encontre npm en {0}"
        NpmStart             = "npm install en cada carpeta..."
        NpmFolderOk          = "  {0} OK"
        NpmFolderMissing     = "  {0} - no existe"
        NpmFolderNoPackage   = "  {0} - sin package.json"
        NpmFolderErr         = "  {0} - npm devolvio {1}"
        NpmFolderError       = "  {0} - {1}"
        NpmAllOk             = "Todas las dependencias Node instaladas"
        NpmSomeFailed        = "{0} carpeta(s) fallaron"
        PipStart             = "pip install de las librerias Python..."
        PipPkgOk             = "  {0} OK"
        PipPkgErr            = "  {0} - pip devolvio {1}"
        PipPkgError          = "  {0} - {1}"
        PipAllOk             = "Todas las librerias Python instaladas"
        PipSomeFailed        = "{0} paquete(s) fallaron"
        WakeModelsOk         = "Modelos de openwakeword descargados"
        WakeModelsWarn       = "No se pudieron bajar los modelos de openwakeword"
        OllamaModelDownloadingMsg = "Descargando modelo de Ollama (400 MB)..."
        OllamaModelOk        = "Modelo {0} descargado"
        OllamaModelErr       = "ollama pull devolvio codigo {0}"
        OllamaModelFail      = "Error al descargar el modelo: {0}"
        OllamaModelWarn      = "Modelo no descargado. Podes hacerlo con: ollama pull {0}"
        NodeSkipped          = "Node.js salteado"
        PythonSkipped        = "Python salteado"
        OllamaSkipped        = "Ollama salteado"
        NpmSkipped           = "npm install salteado"
        PipSkipped           = "pip install salteado"
        ModelSkipped         = "Modelo salteado"
        WithoutNode          = "Sin Node"
        ConfirmNodeTitle     = "Node.js"
        ConfirmNodeMsg       = "Node.js no esta instalado.`n`nEs necesario para cerebro, vexiAI, el panel y el chat.`n`nInstalarlo ahora?"
        ConfirmPythonMsg     = "Python no esta instalado.`n`nEs necesario para la voz y el helper de vision.`n`nInstalarlo ahora?"
        ConfirmOllamaMsg     = "Ollama no esta instalado.`n`nEs el fallback local de IA.`n`nInstalarlo ahora?"
        ConfirmNpmMsg        = "Correr 'npm install' en cada carpeta del proyecto?"
        ConfirmPipMsg        = "Correr 'pip install' de las librerias Python?"
        ConfirmModelMsg      = "Descargar el modelo qwen2.5:0.5b-instruct (~400 MB)?"
        VexiExeMissing       = "Falta Vexi.exe"
        VexiExeMissingMsg    = "No encontre Vexi.exe.`n`nPodes abrir el panel con:`n  cd {0}\private\admin`n  node server.js"
        ConfirmExitTitle     = "Salir"
        ConfirmExitMsg       = "La instalacion esta en curso. Seguro que queres salir?"
        InstallerClosed      = "Instalador cerrado."
        LangSwitched         = "Idioma cambiado a {0}"
    }
}

function Get-T-EN {
    return @{
        WindowTitle          = "Vexi - Installer"
        HeaderTitle          = "Vexi - Installer"
        HeaderSub            = "We set up everything Vexi needs on your PC."
        StatusTitle          = "SYSTEM STATUS"
        Verifying            = "Checking..."
        NotInstalled         = "Not installed"
        ModeTitle            = "HOW DO YOU WANT TO INSTALL?"
        ModeSub              = "Pick a mode. You can cancel before starting."
        AutoTitle            = "Automatic"
        AutoSub              = "installs whatever is missing"
        CustomTitle          = "Custom"
        CustomSub            = "asks you component by component"
        Preparing            = "Preparing..."
        ToggleHide           = "[ - ]  Hide details"
        ToggleShow           = "[ + ]  Show details"
        FooterReady          = "Ready to start."
        FooterInstalling     = "Installation in progress..."
        FooterCustom         = "Custom installation..."
        FooterDone           = "Installation complete"
        FooterWarnings       = "{0} warning(s)"
        BtnExit              = "Exit"
        BtnExitNoOpen        = "Exit without opening"
        BtnOpen              = "Open Vexi"
        AllSet               = "All set!"
        AllSetSub            = "Vexi is ready. Opening the panel now so you can create the database."
        WithWarnings         = "Done with warnings"
        WithWarningsSub      = "{0} component(s) were not completed. You can still continue, or check the log."
        SummaryHeader        = "-------- Summary --------"
        DepsNode             = "Node dependencies"
        DepsPython           = "Python dependencies"
        OllamaModel          = "Ollama model"
        NodeInstalling       = "Installing Node.js 24"
        NodeDownloading      = "Downloading installer..."
        NodeRunning          = "Running installer (1-2 min)..."
        PythonInstalling     = "Installing Python 3.13"
        PythonRunning        = "Running installer (1-2 min)..."
        OllamaInstalling     = "Installing Ollama"
        OllamaRunning        = "Running installer (1-2 min)..."
        NodeDepsInstalling   = "Installing Node dependencies"
        NodeDepsPreparing    = "Preparing folders..."
        PipDepsInstalling    = "Installing Python dependencies"
        PipUpdating          = "Updating pip..."
        OllamaModelStep      = "Downloading Ollama model"
        WakeModelsStep       = "Downloading wakeword models"
        Started              = "Vexi installer started"
        RootMsg              = "Project root: {0}"
        ReadyLog             = "Ready. Pick a mode above."
        UnexpectedError      = "Unexpected error: {0}"
        NodeAlreadyOk        = "Node.js already installed"
        PythonAlreadyOk      = "Python already installed"
        OllamaAlreadyOk      = "Ollama already installed"
        NodeInstalled        = "Node.js {0} installed"
        PythonInstalled      = "Python {0} installed"
        OllamaInstalled      = "Ollama installed ({0})"
        NodeNotDetected      = "Node.js: not detected after installation"
        PythonNotDetected    = "Python: not detected after installation"
        OllamaNotDetected    = "Ollama: not detected after installation"
        NodeDownloadFail     = "Node.js: download failed."
        PythonDownloadFail   = "Python: download failed."
        OllamaDownloadFail   = "Ollama: download failed."
        DownloadFailGeneric  = "Failed to download {0}: {1}"
        InstallerCode        = "{0}: installer returned code {1}"
        NodeNotAvailable     = "Node is not available."
        PythonNotAvailable   = "Python not available."
        OllamaNotAvailable   = "Ollama not available."
        CantFindNpm          = "Couldn't find npm at {0}"
        NpmStart             = "npm install in each folder..."
        NpmFolderOk          = "  {0} OK"
        NpmFolderMissing     = "  {0} - doesn't exist"
        NpmFolderNoPackage   = "  {0} - no package.json"
        NpmFolderErr         = "  {0} - npm returned {1}"
        NpmFolderError       = "  {0} - {1}"
        NpmAllOk             = "All Node dependencies installed"
        NpmSomeFailed        = "{0} folder(s) failed"
        PipStart             = "pip install of Python libraries..."
        PipPkgOk             = "  {0} OK"
        PipPkgErr            = "  {0} - pip returned {1}"
        PipPkgError          = "  {0} - {1}"
        PipAllOk             = "All Python libraries installed"
        PipSomeFailed        = "{0} package(s) failed"
        WakeModelsOk         = "openwakeword models downloaded"
        WakeModelsWarn       = "Could not download openwakeword models"
        OllamaModelDownloadingMsg = "Downloading Ollama model (400 MB)..."
        OllamaModelOk        = "Model {0} downloaded"
        OllamaModelErr       = "ollama pull returned code {0}"
        OllamaModelFail      = "Error downloading model: {0}"
        OllamaModelWarn      = "Model not downloaded. You can do it with: ollama pull {0}"
        NodeSkipped          = "Node.js skipped"
        PythonSkipped        = "Python skipped"
        OllamaSkipped        = "Ollama skipped"
        NpmSkipped           = "npm install skipped"
        PipSkipped           = "pip install skipped"
        ModelSkipped         = "Model skipped"
        WithoutNode          = "Without Node"
        ConfirmNodeTitle     = "Node.js"
        ConfirmNodeMsg       = "Node.js is not installed.`n`nRequired for brain, vexai, the panel and chat.`n`nInstall it now?"
        ConfirmPythonMsg     = "Python is not installed.`n`nRequired for voice and the vision helper.`n`nInstall it now?"
        ConfirmOllamaMsg     = "Ollama is not installed.`n`nLocal AI fallback.`n`nInstall it now?"
        ConfirmNpmMsg        = "Run 'npm install' in each project folder?"
        ConfirmPipMsg        = "Run 'pip install' for the Python libraries?"
        ConfirmModelMsg      = "Download model qwen2.5:0.5b-instruct (~400 MB)?"
        VexiExeMissing       = "Vexi.exe not found"
        VexiExeMissingMsg    = "Couldn't find Vexi.exe.`n`nYou can open the panel with:`n  cd {0}\private\admin`n  node server.js"
        ConfirmExitTitle     = "Exit"
        ConfirmExitMsg       = "Installation is in progress. Are you sure you want to exit?"
        InstallerClosed      = "Installer closed."
        LangSwitched         = "Language changed to {0}"
    }
}

# ============================================================
# PATHS
# ============================================================
if ($env:VEXI_HOME -and (Test-Path (Join-Path $env:VEXI_HOME "rutas.js"))) {
    $VEXI_ROOT = $env:VEXI_HOME
} elseif ($env:JARVIS_HOME -and (Test-Path (Join-Path $env:JARVIS_HOME "rutas.js"))) {
    $VEXI_ROOT = $env:JARVIS_HOME
} else {
    # $PSScriptRoot es <raiz>\installer. Un nivel arriba está rutas.js.
    # Usar dos Split-Path sobre $PSCommandPath daba "C:\" al ejecutar el
    # duplicado de la raíz, rompiendo logs, npm install y "Abrir Vexi".
    $desdeScript = Split-Path -Parent $PSScriptRoot
    if ($desdeScript -and (Test-Path (Join-Path $desdeScript "rutas.js"))) {
        $VEXI_ROOT = $desdeScript
    } else {
        $VEXI_ROOT = Split-Path -Parent $PSCommandPath
    }
}

$INSTALLER_DIR = Join-Path $VEXI_ROOT "installer"
$LOG_DIR = Join-Path $INSTALLER_DIR "logs"
$LOG_FILE = Join-Path $LOG_DIR "installer.log"
$TEMP_DIR = Join-Path $env:TEMP "vexi-installer"

if (-not (Test-Path $LOG_DIR)) { New-Item -ItemType Directory -Path $LOG_DIR -Force | Out-Null }
if (-not (Test-Path $TEMP_DIR)) { New-Item -ItemType Directory -Path $TEMP_DIR -Force | Out-Null }

$script:ultimoErrorProceso = ""
$script:enEjecucion = $false

$Estado = @{
    NodePath = $null;       NodeVersion = $null
    PythonPath = $null;     PythonVersion = $null
    OllamaPath = $null;     OllamaVersion = $null
    NpmDepsInstaladas = $false
    PipDepsInstaladas = $false
    ModeloOllamaDescargado = $false
    Errores = @()
}

function Write-Log {
    param([string]$Mensaje, [string]$Nivel = "INFO")
    $ts = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss")
    Add-Content -Path $LOG_FILE -Value "[$ts] [$Nivel] $Mensaje" -Encoding UTF8
}

# ============================================================
# XAML — con botones de idioma en el header
# ============================================================
$XAML = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Vexi - Instalador"
        Width="800" Height="690"
        WindowStartupLocation="CenterScreen"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        ResizeMode="CanMinimize" FontFamily="Segoe UI"
        UseLayoutRounding="True" SnapsToDevicePixels="True">
  <Window.Resources>
    <SolidColorBrush x:Key="BgCanvas" Color="#0d0d12"/>
    <SolidColorBrush x:Key="BgCard" Color="#15151c"/>
    <SolidColorBrush x:Key="BgFill" Color="#1c1c26"/>
    <SolidColorBrush x:Key="Border" Color="#24242f"/>
    <SolidColorBrush x:Key="BorderStrong" Color="#383848"/>
    <SolidColorBrush x:Key="Text" Color="#f4f4f8"/>
    <SolidColorBrush x:Key="TextMuted" Color="#b0b0c0"/>
    <SolidColorBrush x:Key="TextFaint" Color="#7e7e92"/>
    <SolidColorBrush x:Key="Accent" Color="#9fa0fc"/>
    <SolidColorBrush x:Key="AccentStrong" Color="#7d7ef0"/>
    <SolidColorBrush x:Key="OnAccent" Color="#0d0d12"/>
    <SolidColorBrush x:Key="Ok" Color="#4ade80"/>
    <SolidColorBrush x:Key="Warn" Color="#fbbf24"/>
    <SolidColorBrush x:Key="Err" Color="#f87171"/>
    <SolidColorBrush x:Key="LogBg" Color="#09090c"/>
    <LinearGradientBrush x:Key="AccentGrad" StartPoint="0,0" EndPoint="1,1">
      <GradientStop Color="#8f90ff" Offset="0"/>
      <GradientStop Color="#b58cff" Offset="1"/>
    </LinearGradientBrush>

    <!-- Selector de idioma -->
    <Style x:Key="LangBtn" TargetType="Button">
      <Setter Property="Width" Value="34"/>
      <Setter Property="Height" Value="22"/>
      <Setter Property="Margin" Value="0"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Foreground" Value="{StaticResource TextFaint}"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="FontSize" Value="10.5"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border Background="{TemplateBinding Background}" CornerRadius="6">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
      <Style.Triggers>
        <Trigger Property="IsMouseOver" Value="True">
          <Setter Property="Foreground" Value="{StaticResource Text}"/>
        </Trigger>
      </Style.Triggers>
    </Style>
    <Style x:Key="LangBtnActive" TargetType="Button" BasedOn="{StaticResource LangBtn}">
      <Setter Property="Background" Value="{StaticResource Accent}"/>
      <Setter Property="Foreground" Value="{StaticResource OnAccent}"/>
    </Style>

    <!-- Tarjetas de modo -->
    <Style x:Key="ModePrimary" TargetType="Button">
      <Setter Property="Background" Value="{StaticResource AccentGrad}"/>
      <Setter Property="Foreground" Value="{StaticResource OnAccent}"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Padding" Value="20,16"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border Background="{TemplateBinding Background}" CornerRadius="10" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Left" VerticalAlignment="Center"/>
            </Border>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
      <Style.Triggers>
        <Trigger Property="IsMouseOver" Value="True"><Setter Property="Opacity" Value="0.92"/></Trigger>
        <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.4"/><Setter Property="Cursor" Value="Arrow"/></Trigger>
      </Style.Triggers>
    </Style>
    <Style x:Key="ModeSecondary" TargetType="Button">
      <Setter Property="Background" Value="{StaticResource BgFill}"/>
      <Setter Property="Foreground" Value="{StaticResource Text}"/>
      <Setter Property="BorderBrush" Value="{StaticResource Border}"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Padding" Value="20,16"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="10" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Left" VerticalAlignment="Center"/>
            </Border>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
      <Style.Triggers>
        <Trigger Property="IsMouseOver" Value="True"><Setter Property="BorderBrush" Value="{StaticResource Accent}"/></Trigger>
        <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.4"/><Setter Property="Cursor" Value="Arrow"/></Trigger>
      </Style.Triggers>
    </Style>

    <!-- Botones del pie -->
    <Style x:Key="BtnPrimary" TargetType="Button">
      <Setter Property="Background" Value="{StaticResource AccentGrad}"/>
      <Setter Property="Foreground" Value="{StaticResource OnAccent}"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Padding" Value="22,9"/>
      <Setter Property="FontSize" Value="13"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border Background="{TemplateBinding Background}" CornerRadius="8" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
      <Style.Triggers>
        <Trigger Property="IsMouseOver" Value="True"><Setter Property="Opacity" Value="0.92"/></Trigger>
        <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.4"/><Setter Property="Cursor" Value="Arrow"/></Trigger>
      </Style.Triggers>
    </Style>
    <Style x:Key="BtnSecondary" TargetType="Button">
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Foreground" Value="{StaticResource TextMuted}"/>
      <Setter Property="BorderBrush" Value="{StaticResource BorderStrong}"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Padding" Value="20,9"/>
      <Setter Property="FontSize" Value="13"/>
      <Setter Property="FontWeight" Value="Medium"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="8" Padding="{TemplateBinding Padding}">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
      <Style.Triggers>
        <Trigger Property="IsMouseOver" Value="True"><Setter Property="Background" Value="{StaticResource BgFill}"/><Setter Property="Foreground" Value="{StaticResource Text}"/></Trigger>
        <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.4"/><Setter Property="Cursor" Value="Arrow"/></Trigger>
      </Style.Triggers>
    </Style>

    <!-- Botones de ventana -->
    <Style x:Key="WinBtn" TargetType="Button">
      <Setter Property="Width" Value="38"/>
      <Setter Property="Height" Value="28"/>
      <Setter Property="Margin" Value="2,0,0,0"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Foreground" Value="{StaticResource TextMuted}"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border Background="{TemplateBinding Background}" CornerRadius="6"><ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/></Border>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
      <Style.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter Property="Background" Value="{StaticResource BgFill}"/><Setter Property="Foreground" Value="{StaticResource Text}"/></Trigger></Style.Triggers>
    </Style>
    <Style x:Key="WinBtnClose" TargetType="Button" BasedOn="{StaticResource WinBtn}">
      <Style.Triggers><Trigger Property="IsMouseOver" Value="True"><Setter Property="Background" Value="{StaticResource Err}"/><Setter Property="Foreground" Value="{StaticResource OnAccent}"/></Trigger></Style.Triggers>
    </Style>
  </Window.Resources>

  <Border Margin="14" CornerRadius="14" Background="{StaticResource BgCanvas}" BorderBrush="{StaticResource Border}" BorderThickness="1">
    <Border.Effect><DropShadowEffect BlurRadius="26" ShadowDepth="0" Opacity="0.55" Color="#000000"/></Border.Effect>
    <Grid>
      <Grid.RowDefinitions>
        <RowDefinition Height="46"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="*"/>
        <RowDefinition Height="Auto"/>
      </Grid.RowDefinitions>

      <!-- Barra de titulo -->
      <Grid Grid.Row="0">
        <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
        <Border x:Name="titlebarDrag" Grid.Column="0" Background="Transparent">
          <StackPanel Orientation="Horizontal" VerticalAlignment="Center" Margin="22,0,0,0">
            <Border Width="10" Height="10" CornerRadius="5" Background="{StaticResource AccentGrad}" Margin="0,0,10,0"/>
            <TextBlock x:Name="lblWindowTitle" Text="Vexi - Instalador" FontSize="12" FontWeight="Medium" Foreground="{StaticResource TextMuted}" VerticalAlignment="Center"/>
          </StackPanel>
        </Border>
        <StackPanel Grid.Column="1" Orientation="Horizontal" VerticalAlignment="Center" Margin="0,0,12,0">
          <Border Background="{StaticResource BgCard}" BorderBrush="{StaticResource Border}" BorderThickness="1" CornerRadius="8" Padding="2" Margin="0,0,10,0">
            <StackPanel Orientation="Horizontal">
              <Button x:Name="btnLangES" Style="{StaticResource LangBtnActive}" Content="ES" ToolTip="Espa&#241;ol"/>
              <Button x:Name="btnLangEN" Style="{StaticResource LangBtn}" Content="EN" ToolTip="English"/>
            </StackPanel>
          </Border>
          <Button x:Name="btnWinMin" Style="{StaticResource WinBtn}"><TextBlock Text="&#xE921;" FontFamily="Segoe MDL2 Assets" FontSize="10"/></Button>
          <Button x:Name="btnWinClose" Style="{StaticResource WinBtnClose}"><TextBlock Text="&#xE8BB;" FontFamily="Segoe MDL2 Assets" FontSize="10"/></Button>
        </StackPanel>
      </Grid>

      <!-- Encabezado -->
      <StackPanel Grid.Row="1" Margin="34,8,34,22">
        <TextBlock x:Name="lblHeaderTitle" Text="Vexi - Instalador" FontSize="28" FontWeight="Bold" Foreground="{StaticResource Text}"/>
        <TextBlock x:Name="lblHeaderSub" Text="Preparamos todo lo necesario para que Vexi funcione en tu PC." FontSize="13.5" Foreground="{StaticResource TextMuted}" Margin="0,6,0,0" TextWrapping="Wrap"/>
      </StackPanel>

      <!-- Estado del sistema -->
      <StackPanel Grid.Row="2" Margin="34,0,34,20">
        <TextBlock x:Name="lblEstadoTitle" Text="ESTADO DEL SISTEMA" FontSize="10.5" FontWeight="SemiBold" Foreground="{StaticResource TextFaint}" Margin="0,0,0,10"/>
        <Grid>
          <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="*"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
          <Border Grid.Column="0" Background="{StaticResource BgCard}" BorderBrush="{StaticResource Border}" BorderThickness="1" CornerRadius="10" Padding="16,13" Margin="0,0,8,0">
            <StackPanel Orientation="Horizontal">
              <Ellipse x:Name="dotNode" Width="9" Height="9" Fill="{StaticResource TextFaint}" VerticalAlignment="Center" Margin="0,0,12,0"/>
              <StackPanel><TextBlock Text="Node.js" FontSize="13" FontWeight="SemiBold" Foreground="{StaticResource Text}"/><TextBlock x:Name="lblNode" Text="Verificando..." FontSize="11.5" Foreground="{StaticResource TextMuted}" Margin="0,3,0,0"/></StackPanel>
            </StackPanel>
          </Border>
          <Border Grid.Column="1" Background="{StaticResource BgCard}" BorderBrush="{StaticResource Border}" BorderThickness="1" CornerRadius="10" Padding="16,13" Margin="4,0,4,0">
            <StackPanel Orientation="Horizontal">
              <Ellipse x:Name="dotPython" Width="9" Height="9" Fill="{StaticResource TextFaint}" VerticalAlignment="Center" Margin="0,0,12,0"/>
              <StackPanel><TextBlock Text="Python" FontSize="13" FontWeight="SemiBold" Foreground="{StaticResource Text}"/><TextBlock x:Name="lblPython" Text="Verificando..." FontSize="11.5" Foreground="{StaticResource TextMuted}" Margin="0,3,0,0"/></StackPanel>
            </StackPanel>
          </Border>
          <Border Grid.Column="2" Background="{StaticResource BgCard}" BorderBrush="{StaticResource Border}" BorderThickness="1" CornerRadius="10" Padding="16,13" Margin="8,0,0,0">
            <StackPanel Orientation="Horizontal">
              <Ellipse x:Name="dotOllama" Width="9" Height="9" Fill="{StaticResource TextFaint}" VerticalAlignment="Center" Margin="0,0,12,0"/>
              <StackPanel><TextBlock Text="Ollama" FontSize="13" FontWeight="SemiBold" Foreground="{StaticResource Text}"/><TextBlock x:Name="lblOllama" Text="Verificando..." FontSize="11.5" Foreground="{StaticResource TextMuted}" Margin="0,3,0,0"/></StackPanel>
            </StackPanel>
          </Border>
        </Grid>
      </StackPanel>

      <!-- Acciones / progreso / resumen -->
      <Border Grid.Row="3" Margin="34,0,34,18" Background="{StaticResource BgCard}" BorderBrush="{StaticResource Border}" BorderThickness="1" CornerRadius="12" Padding="22,20">
        <StackPanel>
          <StackPanel x:Name="panelEleccion">
            <TextBlock x:Name="lblModoTitle" Text="COMO QUERES INSTALAR?" FontSize="10.5" FontWeight="SemiBold" Foreground="{StaticResource TextFaint}" Margin="0,0,0,6"/>
            <TextBlock x:Name="lblModoSub" Text="Elegi un modo. Podes cancelar antes de empezar." FontSize="13" Foreground="{StaticResource TextMuted}" Margin="0,0,0,16"/>
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
              <Button x:Name="btnAuto" Grid.Column="0" Style="{StaticResource ModePrimary}" Margin="0,0,8,0">
                <StackPanel Orientation="Horizontal">
                  <TextBlock Text="&#xE768;" FontFamily="Segoe MDL2 Assets" FontSize="18" VerticalAlignment="Center" Margin="0,0,14,0"/>
                  <StackPanel>
                    <TextBlock x:Name="txtAutoTitle" Text="Automatico" FontWeight="Bold" FontSize="14"/>
                    <TextBlock x:Name="txtAutoSub" Text="instala todo lo que falte" FontSize="11.5" Opacity="0.7" Margin="0,3,0,0"/>
                  </StackPanel>
                </StackPanel>
              </Button>
              <Button x:Name="btnPersonalizado" Grid.Column="1" Style="{StaticResource ModeSecondary}" Margin="8,0,0,0">
                <StackPanel Orientation="Horizontal">
                  <TextBlock Text="&#xE713;" FontFamily="Segoe MDL2 Assets" FontSize="18" VerticalAlignment="Center" Margin="0,0,14,0" Foreground="{StaticResource Accent}"/>
                  <StackPanel>
                    <TextBlock x:Name="txtCustomTitle" Text="Personalizado" FontWeight="Bold" FontSize="14"/>
                    <TextBlock x:Name="txtCustomSub" Text="te pregunto componente por componente" FontSize="11.5" Opacity="0.6" Margin="0,3,0,0"/>
                  </StackPanel>
                </StackPanel>
              </Button>
            </Grid>
          </StackPanel>

          <StackPanel x:Name="panelProgreso" Visibility="Collapsed">
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
              <TextBlock x:Name="lblPasoActual" Grid.Column="0" Text="Preparando..." FontSize="14" FontWeight="SemiBold" Foreground="{StaticResource Text}"/>
              <TextBlock x:Name="lblPorcentaje" Grid.Column="1" Text="0%" FontSize="13" Foreground="{StaticResource Accent}" FontFamily="Consolas"/>
            </Grid>
            <Border Height="8" Background="{StaticResource BgFill}" CornerRadius="4" Margin="0,12,0,0">
              <Border x:Name="barraProgreso" Background="{StaticResource AccentGrad}" CornerRadius="4" HorizontalAlignment="Left" Width="0"/>
            </Border>
            <TextBlock x:Name="lblSubtarea" Text="" FontSize="12" Foreground="{StaticResource TextFaint}" Margin="0,10,0,0"/>
          </StackPanel>

          <StackPanel x:Name="panelResumen" Visibility="Collapsed">
            <TextBlock x:Name="lblResumenTitulo" Text="Todo listo!" FontSize="20" FontWeight="Bold" Foreground="{StaticResource Text}" Margin="0,0,0,8"/>
            <TextBlock x:Name="lblResumenSub" Text="Vexi quedo preparado." FontSize="13" Foreground="{StaticResource TextMuted}" TextWrapping="Wrap"/>
          </StackPanel>
        </StackPanel>
      </Border>

      <!-- Registro -->
      <Grid Grid.Row="4" Margin="34,0,34,16">
        <Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="*"/></Grid.RowDefinitions>
        <Button x:Name="btnToggleLog" Grid.Row="0" HorizontalAlignment="Left" Background="Transparent" BorderThickness="0" Foreground="{StaticResource TextFaint}" FontSize="11.5" Cursor="Hand" Padding="0" Margin="0,0,0,8">
          <TextBlock x:Name="lblToggleLog" Text="[ - ]  Ocultar detalles"/>
        </Button>
        <Border x:Name="panelLog" Grid.Row="1" Background="{StaticResource LogBg}" BorderBrush="{StaticResource Border}" BorderThickness="1" CornerRadius="10">
          <ScrollViewer x:Name="scrollLog" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled" Padding="14,12">
            <TextBlock x:Name="txtLog" FontFamily="Consolas" FontSize="11.5" Foreground="{StaticResource TextMuted}" TextWrapping="Wrap"/>
          </ScrollViewer>
        </Border>
      </Grid>

      <!-- Pie -->
      <Border Grid.Row="5" Background="{StaticResource BgCard}" BorderBrush="{StaticResource Border}" BorderThickness="0,1,0,0" CornerRadius="0,0,13,13" Padding="34,15">
        <Grid>
          <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
          <TextBlock x:Name="lblFooterStatus" Grid.Column="0" Text="Listo para empezar." FontSize="12.5" Foreground="{StaticResource TextFaint}" VerticalAlignment="Center"/>
          <StackPanel Grid.Column="1" Orientation="Horizontal">
            <Button x:Name="btnSalir" Style="{StaticResource BtnSecondary}" Margin="0,0,10,0">Salir</Button>
            <Button x:Name="btnContinuar" Style="{StaticResource BtnPrimary}" IsEnabled="False" Visibility="Collapsed">Abrir Vexi</Button>
          </StackPanel>
        </Grid>
      </Border>
    </Grid>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader ([xml]$XAML)
$window = [Windows.Markup.XamlReader]::Load($reader)

# ============================================================
# FindName
# ============================================================
$dotNode       = $window.FindName("dotNode")
$dotPython     = $window.FindName("dotPython")
$dotOllama     = $window.FindName("dotOllama")
$lblNode       = $window.FindName("lblNode")
$lblPython     = $window.FindName("lblPython")
$lblOllama     = $window.FindName("lblOllama")
$panelEleccion = $window.FindName("panelEleccion")
$panelProgreso = $window.FindName("panelProgreso")
$panelResumen  = $window.FindName("panelResumen")
$lblPasoActual = $window.FindName("lblPasoActual")
$lblSubtarea   = $window.FindName("lblSubtarea")
$lblPorcentaje = $window.FindName("lblPorcentaje")
$barraProgreso = $window.FindName("barraProgreso")
$lblResumenTitulo = $window.FindName("lblResumenTitulo")
$lblResumenSub    = $window.FindName("lblResumenSub")
$txtLog        = $window.FindName("txtLog")
$scrollLog     = $window.FindName("scrollLog")
$btnToggleLog  = $window.FindName("btnToggleLog")
$lblToggleLog  = $window.FindName("lblToggleLog")
$panelLog      = $window.FindName("panelLog")
$lblFooterStatus = $window.FindName("lblFooterStatus")
$btnSalir      = $window.FindName("btnSalir")
$btnContinuar  = $window.FindName("btnContinuar")
$btnAuto       = $window.FindName("btnAuto")
$btnPersonalizado = $window.FindName("btnPersonalizado")
$lblWindowTitle  = $window.FindName("lblWindowTitle")
$lblHeaderTitle  = $window.FindName("lblHeaderTitle")
$lblHeaderSub    = $window.FindName("lblHeaderSub")
$lblEstadoTitle  = $window.FindName("lblEstadoTitle")
$lblModoTitle    = $window.FindName("lblModoTitle")
$lblModoSub      = $window.FindName("lblModoSub")
$txtAutoTitle    = $window.FindName("txtAutoTitle")
$txtAutoSub      = $window.FindName("txtAutoSub")
$txtCustomTitle  = $window.FindName("txtCustomTitle")
$txtCustomSub    = $window.FindName("txtCustomSub")
$btnLangES       = $window.FindName("btnLangES")
$btnLangEN       = $window.FindName("btnLangEN")

# ============================================================
# Set-Installer-Lang — cambia el idioma en caliente
# ============================================================
function Set-Installer-Lang {
    param([string]$lang)
    if ($lang -notin @("es","en")) { $lang = "es" }

    $cambio = ($script:LANG -ne $lang)

    $script:LANG = $lang
    if ($lang -eq "en") { $script:T = Get-T-EN } else { $script:T = Get-T-ES }

    # Actualizar estilos de los botones ES/EN
    if ($btnLangES -and $btnLangEN) {
        try {
            if ($lang -eq "es") {
                $btnLangES.Style = $window.FindResource("LangBtnActive")
                $btnLangEN.Style = $window.FindResource("LangBtn")
            } else {
                $btnLangES.Style = $window.FindResource("LangBtn")
                $btnLangEN.Style = $window.FindResource("LangBtnActive")
            }
        } catch {
            # Los estilos viven en Window.Resources; si no se pueden aplicar,
            # no pintamos a mano para no duplicar la paleta fuera del XAML.
        }
    }

    return $cambio
}
# ============================================================
# Detección inicial
# ============================================================
$langInicial = "es"
if ($env:VEXI_LANG) {
    $l = $env:VEXI_LANG.Trim().ToLower()
    if ($l -eq "en") { $langInicial = "en" }
    elseif ($l -eq "es") { $langInicial = "es" }
} elseif ($env:LANG -and $env:LANG.ToLower().StartsWith("en")) {
    $langInicial = "en"
}

Set-Installer-Lang $langInicial | Out-Null

# ============================================================
# Apply-Language — aplica textos a los controles XAML
# ============================================================
function Apply-Language {
    $window.Title = $script:T.WindowTitle
    $lblWindowTitle.Text  = $script:T.WindowTitle
    $lblHeaderTitle.Text  = $script:T.HeaderTitle
    $lblHeaderSub.Text    = $script:T.HeaderSub
    $lblEstadoTitle.Text  = $script:T.StatusTitle
    $lblModoTitle.Text    = $script:T.ModeTitle
    $lblModoSub.Text      = $script:T.ModeSub
    $txtAutoTitle.Text    = $script:T.AutoTitle
    $txtAutoSub.Text      = $script:T.AutoSub
    $txtCustomTitle.Text  = $script:T.CustomTitle
    $txtCustomSub.Text    = $script:T.CustomSub
    $lblToggleLog.Text    = if ($script:logVisible) { $script:T.ToggleHide } else { $script:T.ToggleShow }
    $btnContinuar.Content = $script:T.BtnOpen
    if (-not $script:enEjecucion) {
        $lblFooterStatus.Text = $script:T.FooterReady
        $btnSalir.Content     = $script:T.BtnExit
    }
}

$script:logVisible = $true
Apply-Language

# ============================================================
# Resto del código
# ============================================================
function Update-UI {
    try {
        $frame = New-Object System.Windows.Threading.DispatcherFrame
        $callback = [System.Windows.Threading.DispatcherOperationCallback]{ param($f) $f.Continue = $false; return $null }
        [System.Windows.Threading.Dispatcher]::CurrentDispatcher.BeginInvoke([System.Windows.Threading.DispatcherPriority]::Background, $callback, $frame) | Out-Null
        [System.Windows.Threading.Dispatcher]::PushFrame($frame)
    } catch { }
}

function Add-LogLine {
    param([string]$Mensaje, [string]$Nivel = "info")
    $ts = (Get-Date).ToString("HH:mm:ss")
    $prefijo = switch ($Nivel) { "ok" { "[OK] " } "warn" { "[!]  " } "err" { "[X]  " } "step" { ">>   " } default { "-    " } }
    $linea = "[$ts] $prefijo$Mensaje"
    $txtLog.Text = $txtLog.Text + $linea + "`n"
    $scrollLog.ScrollToEnd()
    Write-Log $Mensaje ($Nivel.ToUpper())
    Update-UI
}

function Set-Paso { param([string]$Texto, [string]$Subtarea = "") $lblPasoActual.Text = $Texto; $lblSubtarea.Text = $Subtarea; Update-UI }
function Set-Progreso { param([int]$Porcentaje)
    $pct = [Math]::Max(0, [Math]::Min(100, $Porcentaje))
    $lblPorcentaje.Text = "$pct%"
    $anchoTotal = $barraProgreso.Parent.ActualWidth
    if ($anchoTotal -gt 0) { $barraProgreso.Width = $anchoTotal * ($pct / 100) } else { $barraProgreso.Width = 0 }
    Update-UI
}
function Set-Footer { param([string]$Texto) $lblFooterStatus.Text = $Texto; Update-UI }

$btnToggleLog.Add_Click({
    $script:logVisible = -not $script:logVisible
    if ($script:logVisible) { $panelLog.Visibility = "Visible"; $lblToggleLog.Text = $script:T.ToggleHide }
    else { $panelLog.Visibility = "Collapsed"; $lblToggleLog.Text = $script:T.ToggleShow }
})

function Actualizar-Path {
    $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath    = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machinePath;$userPath"
}

function Buscar-Ejecutable {
    param([string]$Nombre, [string[]]$RutasCandidatas)
    $cmd = Get-Command $Nombre -ErrorAction SilentlyContinue |
        Where-Object { $_.Source -and $_.Source -notmatch 'WindowsApps' } | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    foreach ($ruta in $RutasCandidatas) { if (Test-Path $ruta) { return $ruta } }
    return $null
}

function Detectar-Node {
    $rutas = @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe", "$env:LOCALAPPDATA\Programs\nodejs\node.exe")
    $node = Buscar-Ejecutable "node" $rutas
    if ($node) { $Estado.NodePath = $node; $Estado.NodeVersion = & $node --version 2>$null; return $true }
    return $false
}

function Detectar-Python {
    $rutas = @()
    $basePy = "$env:LOCALAPPDATA\Programs\Python"
    if (Test-Path $basePy) {
        Get-ChildItem $basePy -Directory -ErrorAction SilentlyContinue | ForEach-Object {
            $cand = Join-Path $_.FullName "python.exe"
            if (Test-Path $cand) { $rutas += $cand }
        }
    }
    $rutas += @("$env:ProgramFiles\Python313\python.exe", "$env:ProgramFiles\Python312\python.exe", "$env:ProgramFiles\Python311\python.exe")
    foreach ($n in 310..320) { $rutas += "$env:ProgramFiles\Python$n\python.exe" }
    $py = Buscar-Ejecutable "python" $rutas
    if (-not $py) { $py = Buscar-Ejecutable "python3" $rutas }
    if ($py) {
        try { $ver = (& $py --version 2>&1 | Select-Object -First 1) } catch { return $false }
        if ("$ver" -notmatch 'Python\s+\d') { return $false }
        $Estado.PythonPath = $py; $Estado.PythonVersion = "$ver"; return $true
    }
    return $false
}

function Detectar-Ollama {
    $rutas = @("$env:LOCALAPPDATA\Programs\Ollama\ollama.exe", "$env:ProgramFiles\Ollama\ollama.exe")
    $ollama = Buscar-Ejecutable "ollama" $rutas
    if ($ollama) { $Estado.OllamaPath = $ollama; $Estado.OllamaVersion = (& $ollama --version 2>$null | Select-Object -First 1); return $true }
    return $false
}

function PintarDeteccion {
    if ($Estado.NodePath) { $dotNode.Fill = $window.FindResource("Ok"); $lblNode.Text = "v$($Estado.NodeVersion -replace '^v','')" } else { $dotNode.Fill = $window.FindResource("TextFaint"); $lblNode.Text = $script:T.NotInstalled }
    if ($Estado.PythonPath) { $dotPython.Fill = $window.FindResource("Ok"); $lblPython.Text = "$($Estado.PythonVersion)" } else { $dotPython.Fill = $window.FindResource("TextFaint"); $lblPython.Text = $script:T.NotInstalled }
    if ($Estado.OllamaPath) { $dotOllama.Fill = $window.FindResource("Ok"); $lblOllama.Text = "$($Estado.OllamaVersion)" } else { $dotOllama.Fill = $window.FindResource("TextFaint"); $lblOllama.Text = $script:T.NotInstalled }
    Update-UI
}

function Fijar-VariablesEntorno {
    # El launcher Tauri y los servicios leen VEXI_*_PATH desde el entorno.
    # Persistirlas a nivel User las deja disponibles en futuros inicios;
    # fijarlas en $env: las hace heredables por el Vexi.exe que abrimos
    # justo después (SetEnvironmentVariable User no alcanza al hijo actual).
    $pares = @{
        VEXI_HOME        = $VEXI_ROOT
        VEXI_NODE_PATH   = $Estado.NodePath
        VEXI_PYTHON_PATH = $Estado.PythonPath
        VEXI_OLLAMA_PATH = $Estado.OllamaPath
    }

    # Modelos dentro de la carpeta portable. Una ruta heredada de OTRA
    # instalación (p. ej. OTRA_RAIZ\data\ollama\models) no se respeta: dejaría
    # los modelos fuera de la carpeta que se va a compartir. No se mueve ni
    # borra nada del usuario; sólo se deja de persistir esa variable.
    $modelosPortables = Join-Path $VEXI_ROOT "data\ollama\models"
    $modelosPerfil = Join-Path $env:USERPROFILE ".ollama\models"
    $modelosActuales = [Environment]::GetEnvironmentVariable("OLLAMA_MODELS", "User")
    if (-not $modelosActuales) { $modelosActuales = $env:OLLAMA_MODELS }

    $esPortable = $false
    if ($modelosActuales) {
        try {
            $raizPortable = [IO.Path]::GetFullPath((Join-Path $VEXI_ROOT "data")).TrimEnd('\') + '\'
            $fullModelos = [IO.Path]::GetFullPath($modelosActuales)
            $esPortable = $fullModelos.StartsWith($raizPortable, [StringComparison]::OrdinalIgnoreCase)
        } catch { $esPortable = $false }
    }
    if ($modelosActuales -and -not (Test-Path $modelosActuales)) {
        # Ruta inexistente: dejar de persistirla.
        try { [Environment]::SetEnvironmentVariable("OLLAMA_MODELS", $null, "User") } catch { }
        Remove-Item -Path "env:OLLAMA_MODELS" -ErrorAction SilentlyContinue
        $modelosActuales = $null
    }
    if ($modelosActuales -and $esPortable) {
        $pares.OLLAMA_MODELS = $modelosActuales
    } elseif ($modelosActuales) {
        Write-Log "OLLAMA_MODELS apuntaba fuera de esta instalacion ($modelosActuales): se ignora sin mover archivos."
        try { [Environment]::SetEnvironmentVariable("OLLAMA_MODELS", $null, "User") } catch { }
        Remove-Item -Path "env:OLLAMA_MODELS" -ErrorAction SilentlyContinue
        $modelosActuales = $null
    }
    if (-not $modelosActuales -and (Test-Path (Join-Path $modelosPerfil "manifests")) -and
        -not (Test-Path (Join-Path $modelosPortables "manifests"))) {
        Write-Log "Modelos Ollama existentes en el perfil: se respetan."
    } elseif (-not $modelosActuales) {
        New-Item -ItemType Directory -Force -Path $modelosPortables | Out-Null
        $pares.OLLAMA_MODELS = $modelosPortables
    }

    foreach ($clave in $pares.Keys) {
        $valor = $pares[$clave]
        if (-not $valor) { continue }
        try { [Environment]::SetEnvironmentVariable($clave, $valor, "User") } catch { }
        Set-Item -Path "env:$clave" -Value $valor
    }
}

function Refrescar-Deteccion {
    Actualizar-Path
    Detectar-Node | Out-Null
    Detectar-Python | Out-Null
    Detectar-Ollama | Out-Null
    Fijar-VariablesEntorno
    PintarDeteccion
}

function Ejecutar-Proceso {
    param([string]$Exe, [string[]]$Argumentos, [string]$Carpeta = $null, [int]$TimeoutSeg = 0)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    if ($Exe -match '\.(cmd|bat)$') {
        $psi.FileName = "cmd.exe"
        $argLine = "/C `"`"$Exe`"`""
        foreach ($a in $Argumentos) { if ($a -match '\s') { $argLine += " `"$a`"" } else { $argLine += " $a" } }
        $psi.Arguments = $argLine
    } else {
        $psi.FileName = $Exe
        $argLine = ""
        foreach ($a in $Argumentos) { if ($a -match '\s') { $argLine += "`"$a`" " } else { $argLine += "$a " } }
        $psi.Arguments = $argLine.TrimEnd()
    }
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    if ($Carpeta) { $psi.WorkingDirectory = $Carpeta }
    $proc = [System.Diagnostics.Process]::Start($psi)
    $inicio = Get-Date
    $stdoutTask = $proc.StandardOutput.ReadToEndAsync()
    $stderrTask = $proc.StandardError.ReadToEndAsync()
    while (-not $proc.HasExited) {
        Update-UI
        Start-Sleep -Milliseconds 80
        if ($TimeoutSeg -gt 0 -and ((Get-Date) - $inicio).TotalSeconds -gt $TimeoutSeg) { try { $proc.Kill() } catch { }; throw "Timeout" }
    }
    $stdout = ""; $stderr = ""
    try { $stdout = $stdoutTask.Result } catch { }
    try { $stderr = $stderrTask.Result } catch { }
    $code = $proc.ExitCode
    $proc.Dispose()
    $script:ultimoErrorProceso = ""
    if ($code -ne 0) {
        $fuente = if ($stderr) { $stderr } else { $stdout }
        if ($fuente) {
            $lineas = $fuente -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -Last 6
            if ($lineas) { $script:ultimoErrorProceso = ($lineas -join " | ").Trim() }
        }
    }
    return $code
}

function Descargar-Archivo {
    param([string]$Url, [string]$Destino, [string]$Nombre)
    Add-LogLine "Downloading $Nombre..." "step"
    $prev = $ProgressPreference
    try {
        $ProgressPreference = 'SilentlyContinue'
        Invoke-WebRequest -Uri $Url -OutFile $Destino -UseBasicParsing
        return $true
    } catch {
        Add-LogLine ($script:T.DownloadFailGeneric -f $Nombre, $_.Exception.Message) "err"; return $false
    } finally {
        $ProgressPreference = $prev
    }
}

function Instalar-Node {
    Set-Paso $script:T.NodeInstalling $script:T.NodeDownloading
    Add-LogLine "Installing Node.js..." "step"
    $v = "v24.10.0"; $arch = if ([Environment]::Is64BitOperatingSystem) { "x64" } else { "x86" }
    $msi = Join-Path $TEMP_DIR "node-$v-$arch.msi"; $url = "https://nodejs.org/dist/$v/node-$v-$arch.msi"
    if (-not (Descargar-Archivo $url $msi "Node.js")) { Add-LogLine $script:T.NodeDownloadFail "err"; $Estado.Errores += "Node.js"; return $false }
    Set-Paso $script:T.NodeInstalling $script:T.NodeRunning
    $code = Ejecutar-Proceso "msiexec.exe" @("/i", $msi, "/qn", "/norestart")
    if ($code -ne 0 -and $code -ne 3010) { Add-LogLine ($script:T.InstallerCode -f "Node.js", $code) "err"; $Estado.Errores += "Node.js"; return $false }
    Start-Sleep -Seconds 2; Refrescar-Deteccion
    if ($Estado.NodePath) { Add-LogLine ($script:T.NodeInstalled -f $Estado.NodeVersion) "ok"; return $true }
    Add-LogLine $script:T.NodeNotDetected "err"; $Estado.Errores += "Node.js"; return $false
}

function Instalar-Python {
    Set-Paso $script:T.PythonInstalling $script:T.NodeDownloading
    Add-LogLine "Installing Python 3.13..." "step"
    $v = "3.13.15"; $arch = if ([Environment]::Is64BitOperatingSystem) { "amd64" } else { "" }
    $nombreExe = if ($arch) { "python-$v-$arch.exe" } else { "python-$v.exe" }
    $exe = Join-Path $TEMP_DIR $nombreExe
    $url = "https://www.python.org/ftp/python/$v/$nombreExe"
    if (-not (Descargar-Archivo $url $exe "Python")) { Add-LogLine $script:T.PythonDownloadFail "err"; $Estado.Errores += "Python"; return $false }
    Set-Paso $script:T.PythonInstalling $script:T.PythonRunning
    $argumentos = @("/quiet", "InstallAllUsers=0", "PrependPath=1", "Include_pip=1", "Include_test=0", "Include_doc=0", "Include_launcher=1")
    $code = Ejecutar-Proceso $exe $argumentos
    if ($code -ne 0) { Add-LogLine ($script:T.InstallerCode -f "Python", $code) "err"; $Estado.Errores += "Python"; return $false }
    Start-Sleep -Seconds 2; Refrescar-Deteccion
    if ($Estado.PythonPath) { Add-LogLine ($script:T.PythonInstalled -f $Estado.PythonVersion) "ok"; return $true }
    Add-LogLine $script:T.PythonNotDetected "err"; $Estado.Errores += "Python"; return $false
}

function Instalar-Ollama {
    Set-Paso $script:T.OllamaInstalling $script:T.NodeDownloading
    Add-LogLine "Installing Ollama..." "step"
    $exe = Join-Path $TEMP_DIR "OllamaSetup.exe"; $url = "https://ollama.com/download/OllamaSetup.exe"
    if (-not (Descargar-Archivo $url $exe "Ollama")) { Add-LogLine $script:T.OllamaDownloadFail "err"; $Estado.Errores += "Ollama"; return $false }
    Set-Paso $script:T.OllamaInstalling $script:T.OllamaRunning
    $code = Ejecutar-Proceso $exe @("/VERYSILENT", "/NORESTART", "/SP-")
    if ($code -ne 0) { Add-LogLine ($script:T.InstallerCode -f "Ollama", $code) "warn" }
    Start-Sleep -Seconds 3; Refrescar-Deteccion
    if ($Estado.OllamaPath) {
        Add-LogLine ($script:T.OllamaInstalled -f $Estado.OllamaVersion) "ok"
        try { Start-Process $Estado.OllamaPath -ArgumentList "serve" -WindowStyle Hidden; Start-Sleep -Seconds 3 } catch { }
        return $true
    }
    Add-LogLine $script:T.OllamaNotDetected "warn"; $Estado.Errores += "Ollama"; return $false
}

function Instalar-NpmDeps {
    Set-Paso $script:T.NodeDepsInstalling $script:T.NodeDepsPreparing
    Add-LogLine $script:T.NpmStart "step"
    if (-not $Estado.NodePath) { Add-LogLine $script:T.NodeNotAvailable "err"; return $false }
    $carpetas = @("private\brain", "apps\engine", "apps\chat", "private\admin")
    $pluginsDir = Join-Path $VEXI_ROOT "plugins"
    if (Test-Path $pluginsDir) {
        foreach ($d in (Get-ChildItem $pluginsDir -Directory -ErrorAction SilentlyContinue)) {
            if ($d.Name -match '\s-\s' -or $d.Name -match '\.bak$' -or $d.Name -match '^_') { continue }
            if (Test-Path (Join-Path $d.FullName "package.json")) {
                $rel = "plugins\$($d.Name)"
                if ($carpetas -notcontains $rel) { $carpetas += $rel }
            }
        }
    }
    $npmCmd = Join-Path (Split-Path $Estado.NodePath) "npm.cmd"
    if (-not (Test-Path $npmCmd)) { Add-LogLine ($script:T.CantFindNpm -f $npmCmd) "err"; return $false }
    $total = $carpetas.Count; $actual = 0; $fallos = 0
    foreach ($carpeta in $carpetas) {
        $actual++; $rutaCompleta = Join-Path $VEXI_ROOT $carpeta; $pct = [int](($actual - 1) * 100 / $total)
        Set-Progreso $pct; Set-Paso $script:T.NodeDepsInstalling "$carpeta ($actual/$total)"
        if (-not (Test-Path $rutaCompleta)) { Add-LogLine ($script:T.NpmFolderMissing -f $carpeta) "warn"; continue }
        if (-not (Test-Path (Join-Path $rutaCompleta "package.json"))) { Add-LogLine ($script:T.NpmFolderNoPackage -f $carpeta) "warn"; continue }
        try {
            $code = Ejecutar-Proceso $npmCmd @("install", "--no-fund", "--no-audit", "--loglevel=error") $rutaCompleta
            if ($code -ne 0) { Add-LogLine ($script:T.NpmFolderErr -f $carpeta, $code) "warn"; $fallos++ }
            else { Add-LogLine ($script:T.NpmFolderOk -f $carpeta) "ok" }
        } catch { Add-LogLine ($script:T.NpmFolderError -f $carpeta, $_.Exception.Message) "warn"; $fallos++ }
        Update-UI
    }
    Set-Progreso 100
    if ($fallos -eq 0) { $Estado.NpmDepsInstaladas = $true; Add-LogLine $script:T.NpmAllOk "ok"; return $true }
    Add-LogLine ($script:T.NpmSomeFailed -f $fallos) "warn"; return $false
}

function Instalar-PipDeps {
    Set-Paso $script:T.PipDepsInstalling $script:T.PipUpdating
    Add-LogLine $script:T.PipStart "step"
    if (-not $Estado.PythonPath) { Add-LogLine $script:T.PythonNotAvailable "err"; return $false }
    try {
        $codigoPip = Ejecutar-Proceso $Estado.PythonPath @("-m", "pip", "install", "--upgrade", "pip", "--quiet")
        if ($codigoPip -ne 0) { Add-LogLine ("pip upgrade exited with code $codigoPip") "warn" }
    } catch { Add-LogLine ("pip upgrade failed: $($_.Exception.Message)") "warn" }
    $paquetes = @("sounddevice", "requests", "openwakeword", "silero-vad", "faster-whisper", "piper-tts", "pywebview", "Pillow")
    $total = $paquetes.Count; $actual = 0; $fallos = 0
    foreach ($paquete in $paquetes) {
        $actual++; $pct = [int](($actual - 1) * 100 / $total)
        Set-Progreso $pct; Set-Paso $script:T.PipDepsInstalling "$paquete ($actual/$total)"
        try {
            $code = Ejecutar-Proceso $Estado.PythonPath @("-m", "pip", "install", "--quiet", "--no-cache-dir", "--disable-pip-version-check", $paquete)
            if ($code -ne 0) { Add-LogLine ($script:T.PipPkgErr -f $paquete, $code) "warn"; $fallos++ }
            else { Add-LogLine ($script:T.PipPkgOk -f $paquete) "ok" }
        } catch { Add-LogLine ($script:T.PipPkgError -f $paquete, $_.Exception.Message) "warn"; $fallos++ }
        Update-UI
    }
    Set-Paso $script:T.WakeModelsStep "openwakeword..."
    try {
        $code = Ejecutar-Proceso $Estado.PythonPath @("-c", "import openwakeword; openwakeword.utils.download_models()")
        if ($code -eq 0) { Add-LogLine $script:T.WakeModelsOk "ok" }
        else { Add-LogLine $script:T.WakeModelsWarn "warn" }
    } catch { }
    Set-Progreso 100
    if ($fallos -eq 0) { $Estado.PipDepsInstaladas = $true; Add-LogLine $script:T.PipAllOk "ok"; return $true }
    Add-LogLine ($script:T.PipSomeFailed -f $fallos) "warn"; return $false
}

function Instalar-ModeloOllama {
    Set-Paso $script:T.OllamaModelStep "qwen2.5:0.5b-instruct..."
    Add-LogLine $script:T.OllamaModelDownloadingMsg "step"
    if (-not $Estado.OllamaPath) { Add-LogLine $script:T.OllamaNotAvailable "err"; return $false }
    try { if (-not (Get-Process ollama -ErrorAction SilentlyContinue)) { Start-Process $Estado.OllamaPath -ArgumentList "serve" -WindowStyle Hidden; Start-Sleep -Seconds 3 } } catch { }
    $modelo = "qwen2.5:0.5b-instruct"; Set-Progreso 20
    try {
        $code = Ejecutar-Proceso $Estado.OllamaPath @("pull", $modelo); Set-Progreso 100
        if ($code -eq 0) { Add-LogLine ($script:T.OllamaModelOk -f $modelo) "ok"; $Estado.ModeloOllamaDescargado = $true; return $true }
        else { Add-LogLine ($script:T.OllamaModelErr -f $code) "warn" }
    } catch { Add-LogLine ($script:T.OllamaModelFail -f $_.Exception.Message) "warn" }
    Add-LogLine ($script:T.OllamaModelWarn -f $modelo) "warn"; return $false
}

function Limpiar-Temporales {
    # Los MSI/EXE descargados ya se instalaron: no dejar cientos de MB en %TEMP%.
    Get-ChildItem -Path $TEMP_DIR -File -ErrorAction SilentlyContinue |
        Where-Object { $_.Extension -match '^\.(msi|exe)$' } |
        Remove-Item -Force -ErrorAction SilentlyContinue
}

function Correr-Automatico {
    $script:enEjecucion = $true
    $btnAuto.IsEnabled = $false; $btnPersonalizado.IsEnabled = $false
    $panelEleccion.Visibility = "Collapsed"; $panelProgreso.Visibility = "Visible"; $panelResumen.Visibility = "Collapsed"
    Set-Footer $script:T.FooterInstalling
    try {
        if (-not $Estado.NodePath)   { Instalar-Node | Out-Null } else { Add-LogLine $script:T.NodeAlreadyOk "ok" }
        if (-not $Estado.PythonPath) { Instalar-Python | Out-Null } else { Add-LogLine $script:T.PythonAlreadyOk "ok" }
        if (-not $Estado.OllamaPath) { Instalar-Ollama | Out-Null } else { Add-LogLine $script:T.OllamaAlreadyOk "ok" }
        Instalar-NpmDeps | Out-Null
        Instalar-PipDeps | Out-Null
        if ($Estado.OllamaPath) { Instalar-ModeloOllama | Out-Null }
    } catch { Add-LogLine ($script:T.UnexpectedError -f $_.Exception.Message) "err" }
    finally { Limpiar-Temporales }
    Mostrar-Resumen
}

function Preguntar-SN {
    param([string]$Titulo, [string]$Mensaje)
    $r = [System.Windows.MessageBox]::Show($Mensaje, $Titulo, [System.Windows.MessageBoxButton]::YesNo, [System.Windows.MessageBoxImage]::Question)
    return ($r -eq [System.Windows.MessageBoxResult]::Yes)
}

function Correr-Personalizado {
    $script:enEjecucion = $true
    $btnAuto.IsEnabled = $false; $btnPersonalizado.IsEnabled = $false
    $panelEleccion.Visibility = "Collapsed"; $panelProgreso.Visibility = "Visible"; $panelResumen.Visibility = "Collapsed"
    Set-Footer $script:T.FooterCustom
    try {
        if (-not $Estado.NodePath) {
            $r = Preguntar-SN $script:T.ConfirmNodeTitle $script:T.ConfirmNodeMsg
            if ($r) { Instalar-Node | Out-Null } else { Add-LogLine $script:T.NodeSkipped "warn"; $Estado.Errores += $script:T.WithoutNode }
        } else { Add-LogLine $script:T.NodeAlreadyOk "ok" }
        if (-not $Estado.PythonPath) {
            $r = Preguntar-SN "Python" $script:T.ConfirmPythonMsg
            if ($r) { Instalar-Python | Out-Null } else { Add-LogLine $script:T.PythonSkipped "warn" }
        } else { Add-LogLine $script:T.PythonAlreadyOk "ok" }
        if (-not $Estado.OllamaPath) {
            $r = Preguntar-SN "Ollama" $script:T.ConfirmOllamaMsg
            if ($r) { Instalar-Ollama | Out-Null } else { Add-LogLine $script:T.OllamaSkipped "warn" }
        } else { Add-LogLine $script:T.OllamaAlreadyOk "ok" }
        $r = Preguntar-SN "npm" $script:T.ConfirmNpmMsg
        if ($r) { Instalar-NpmDeps | Out-Null } else { Add-LogLine $script:T.NpmSkipped "warn" }
        $r = Preguntar-SN "pip" $script:T.ConfirmPipMsg
        if ($r) { Instalar-PipDeps | Out-Null } else { Add-LogLine $script:T.PipSkipped "warn" }
        if ($Estado.OllamaPath) {
            $r = Preguntar-SN "Ollama" $script:T.ConfirmModelMsg
            if ($r) { Instalar-ModeloOllama | Out-Null } else { Add-LogLine $script:T.ModelSkipped "warn" }
        }
    } catch { Add-LogLine ($script:T.UnexpectedError -f $_.Exception.Message) "err" }
    Mostrar-Resumen
}

function Mostrar-Resumen {
    $panelProgreso.Visibility = "Collapsed"; $panelResumen.Visibility = "Visible"
    $errores = $Estado.Errores.Count
    if ($errores -eq 0) {
        $lblResumenTitulo.Text = $script:T.AllSet
        $lblResumenSub.Text = $script:T.AllSetSub
        Set-Footer $script:T.FooterDone
    } else {
        $lblResumenTitulo.Text = $script:T.WithWarnings
        $lblResumenSub.Text = ($script:T.WithWarningsSub -f $errores)
        Set-Footer ($script:T.FooterWarnings -f $errores)
    }
    Add-LogLine "" "info"
    Add-LogLine $script:T.SummaryHeader "info"
    $checks = @(
        @{ Ok = ($Estado.NodePath -ne $null);       Texto = "Node.js $($Estado.NodeVersion)" }
        @{ Ok = ($Estado.PythonPath -ne $null);     Texto = "$($Estado.PythonVersion)" }
        @{ Ok = ($Estado.OllamaPath -ne $null);     Texto = "Ollama $($Estado.OllamaVersion)" }
        @{ Ok = $Estado.NpmDepsInstaladas;          Texto = $script:T.DepsNode }
        @{ Ok = $Estado.PipDepsInstaladas;          Texto = $script:T.DepsPython }
        @{ Ok = $Estado.ModeloOllamaDescargado;     Texto = $script:T.OllamaModel }
    )
    foreach ($c in $checks) {
        $icono = if ($c.Ok) { "[OK]" } else { "[--]" }
        $nivel = if ($c.Ok) { "ok" } else { "warn" }
        Add-LogLine "  $icono $($c.Texto)" $nivel
    }
    $btnContinuar.Visibility = "Visible"; $btnContinuar.IsEnabled = $true
    $btnSalir.Content = $script:T.BtnExitNoOpen
    Update-UI
}

function Abrir-Vexi {
    Fijar-VariablesEntorno
    $exe = Join-Path $VEXI_ROOT "Vexi.exe"
    if (-not (Test-Path $exe)) {
        $exeLegacy = Join-Path $VEXI_ROOT "Jarvis.exe"
        if (Test-Path $exeLegacy) { $exe = $exeLegacy }
    }
    if (Test-Path $exe) {
        Add-LogLine "Opening Vexi.exe..." "step"
        Start-Process -FilePath $exe
        return $true
    }
    Add-LogLine "Vexi.exe not found." "warn"
    if (-not $Auto) {
        [System.Windows.MessageBox]::Show(($script:T.VexiExeMissingMsg -f $VEXI_ROOT), $script:T.VexiExeMissing, "OK", "Warning") | Out-Null
    }
    return $false
}

# ============================================================
# Controles de ventana + selector de idioma
# ============================================================
$titlebarDrag = $window.FindName("titlebarDrag")
$btnWinMin    = $window.FindName("btnWinMin")
$btnWinClose  = $window.FindName("btnWinClose")

$titlebarDrag.Add_MouseLeftButtonDown({ try { $window.DragMove() } catch { } })
$btnWinMin.Add_Click({ $window.WindowState = [System.Windows.WindowState]::Minimized })
$btnWinClose.Add_Click({ $window.Close() })

# ---- Selector de idioma ----
$btnLangES.Add_Click({
    $cambio = Set-Installer-Lang "es"
    if ($cambio) {
        Apply-Language
        Add-LogLine ($script:T.LangSwitched -f "Español") "step"
    }
})

$btnLangEN.Add_Click({
    $cambio = Set-Installer-Lang "en"
    if ($cambio) {
        Apply-Language
        Add-LogLine ($script:T.LangSwitched -f "English") "step"
    }
})

# ---- Modos de instalación ----
$btnAuto.Add_Click({ if ($script:enEjecucion) { return }; Correr-Automatico })
$btnPersonalizado.Add_Click({ if ($script:enEjecucion) { return }; Correr-Personalizado })

$btnContinuar.Add_Click({
    Limpiar-Temporales
    if (Abrir-Vexi) { $window.Close() }
})

$btnSalir.Add_Click({ $window.Close() })
$window.Add_Closing({
    param($s, $e)
    if ($script:enEjecucion -and $panelResumen.Visibility -ne "Visible") {
        $r = [System.Windows.MessageBox]::Show($script:T.ConfirmExitMsg, $script:T.ConfirmExitTitle, "YesNo", "Warning")
        if ($r -ne [System.Windows.MessageBoxResult]::Yes) { $e.Cancel = $true }
    }
})

# ============================================================
# Arranque
# ============================================================
Add-LogLine $script:T.Started "step"
Add-LogLine ($script:T.RootMsg -f $VEXI_ROOT)
Add-LogLine ""
Refrescar-Deteccion

if ($Auto) {
    # Vexi.exe lanza el instalador con -Auto: instalar y reabrir Vexi sin
    # que el usuario tenga que hacer click en ningún botón.
    $window.Show()
    Add-LogLine "Modo automático solicitado por Vexi.exe" "step"
    Correr-Automatico
    Abrir-Vexi | Out-Null
    Write-Log $script:T.InstallerClosed
    $window.Close()
    exit 0
}

Add-LogLine $script:T.ReadyLog "info"
$window.ShowDialog() | Out-Null
Write-Log $script:T.InstallerClosed
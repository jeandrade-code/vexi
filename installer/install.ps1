# ============================================================
#  VEXI - Instalador grafico (WPF) - v2 multiidioma con selector
# ============================================================
param([switch]$Auto)

# --- Auto-elevacion: msiexec (Node.js) necesita permisos de administrador ---
$esAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $esAdmin -and $PSCommandPath) {
    try {
        $exePS = (Get-Process -Id $PID).Path
        $a = "-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`""
        if ($Auto) { $a += " -Auto" }
        Start-Process -FilePath $exePS -ArgumentList $a -Verb RunAs -WindowStyle Hidden
        exit
    } catch { }   # si cancelan el UAC seguimos sin admin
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
        HeaderTitle          = "Instalador"
        HeaderSub            = "Preparamos todo lo necesario para que Vexi funcione en tu PC."
        StatusTitle          = "Estado del sistema"
        StatusSub            = "{0} de 3 componentes instalados"
        Verifying            = "Verificando..."
        NotInstalled         = "No instalado"
        ModeTitle            = "Como queres instalar?"
        ModeSub              = "Elegi un modo. Podes cancelar antes de empezar."
        AutoTitle            = "Automatico"
        AutoSub              = "instala todo lo que falte"
        CustomTitle          = "Personalizado"
        CustomSub            = "te pregunto componente por componente"
        Preparing            = "Preparando..."
        ToggleHide           = "Ocultar detalles"
        ToggleShow           = "Mostrar detalles"
        FooterReady          = "Listo para empezar."
        FooterInstalling     = "Instalacion en curso..."
        FooterCustom         = "Instalacion personalizada..."
        FooterDone           = "Instalacion completada"
        FooterWarnings       = "{0} advertencia(s)"
        BtnExit              = "Salir"
        BtnExitNoOpen        = "Salir sin abrir"
        BtnOpen              = "Abrir Vexi"
        AllSet               = "Todo listo!"
        AllSetSub            = "Vexi quedo preparado. Vexi.exe crea la base de datos si falta y abre el panel."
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
        NodeOldVersion       = "Node.js {0} es anterior a 24; se instalara v24.10.0"
        WebViewInstalling    = "Instalando WebView2 Runtime..."
        WebViewDownloading   = "Descargando WebView2 Runtime..."
        WebViewAlreadyOk     = "WebView2 Runtime ya estaba instalado"
        WebViewInstalled     = "WebView2 Runtime instalado"
        WebViewNotDetected   = "WebView2 Runtime: no se detecto tras la instalacion"
        VoiceModelInstalling = "Descargando voz Piper (63 MB)..."
        VoiceModelDownloading = "Descargando modelos de voz..."
        VoiceModelAlreadyOk  = "La voz Piper ya estaba instalada"
        VoiceModelInstalled  = "Voz Piper instalada"
        VoiceModelSkip       = "Voz Piper no descargada. La voz no funcionara hasta instalarla."
        HashMismatch         = "Descarga de {0} rechazada: el SHA-256 no coincide."
        FirmaInvalida        = "Descarga de {0} rechazada: la firma digital no es válida."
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
        ConfirmModelMsg      = "Descargar el modelo {0} (~400 MB)?"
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
        HeaderTitle          = "Installer"
        HeaderSub            = "We set up everything Vexi needs on your PC."
        StatusTitle          = "System status"
        StatusSub            = "{0} of 3 components installed"
        Verifying            = "Checking..."
        NotInstalled         = "Not installed"
        ModeTitle            = "How do you want to install?"
        ModeSub              = "Pick a mode. You can cancel before starting."
        AutoTitle            = "Automatic"
        AutoSub              = "installs whatever is missing"
        CustomTitle          = "Custom"
        CustomSub            = "asks you component by component"
        Preparing            = "Preparing..."
        ToggleHide           = "Hide details"
        ToggleShow           = "Show details"
        FooterReady          = "Ready to start."
        FooterInstalling     = "Installation in progress..."
        FooterCustom         = "Custom installation..."
        FooterDone           = "Installation complete"
        FooterWarnings       = "{0} warning(s)"
        BtnExit              = "Exit"
        BtnExitNoOpen        = "Exit without opening"
        BtnOpen              = "Open Vexi"
        AllSet               = "All set!"
        AllSetSub            = "Vexi is ready. Vexi.exe creates the database if missing and opens the panel."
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
        NodeOldVersion       = "Node.js {0} is older than 24; installing v24.10.0"
        WebViewInstalling    = "Installing WebView2 Runtime..."
        WebViewDownloading   = "Downloading WebView2 Runtime..."
        WebViewAlreadyOk     = "WebView2 Runtime already installed"
        WebViewInstalled     = "WebView2 Runtime installed"
        WebViewNotDetected   = "WebView2 Runtime: not detected after installation"
        VoiceModelInstalling = "Downloading Piper voice (63 MB)..."
        VoiceModelDownloading = "Downloading voice models..."
        VoiceModelAlreadyOk  = "Piper voice already installed"
        VoiceModelInstalled  = "Piper voice installed"
        VoiceModelSkip       = "Piper voice not downloaded. Voice will not work until it is installed."
        HashMismatch         = "Download of {0} rejected: SHA-256 mismatch."
        FirmaInvalida        = "Download of {0} rejected: the digital signature is not valid."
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
        ConfirmModelMsg      = "Download model {0} (~400 MB)?"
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
    # $PSScriptRoot es <raiz>\installer. Un nivel arriba esta rutas.js.
    # Usar dos Split-Path sobre $PSCommandPath daba "C:\" al ejecutar el
    # duplicado de la raiz, rompiendo logs, npm install y "Abrir Vexi".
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

# Modelo chico que descarga el instalador. Todavía no existe la BD, así que
# este valor es el bootstrap; en runtime el panel usa OLLAMA_MODELO de la BD.
# VEXI_OLLAMA_MODELO permite cambiarlo sin editar el script.
$script:ModeloOllama = if ($env:VEXI_OLLAMA_MODELO) { $env:VEXI_OLLAMA_MODELO } else { "qwen2.5:0.5b-instruct" }

# Voz Piper de bootstrap: el instalador descarga este artefacto fijo y lo
# verifica contra el hash remoto de HuggingFace. Todavía no existe la BD; en
# runtime las voces se administran desde el panel y la tabla `voces`.
$script:VozPiperArchivo = "es_MX-claude-high.onnx"
$script:VozPiperBase = "https://huggingface.co/rhasspy/piper-voices/resolve/main/es/es_MX/claude/high"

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
# XAML - con botones de idioma en el header
# ============================================================
$XAML = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Vexi - Instalador"
        Width="900" Height="800"
        WindowStartupLocation="CenterScreen"
        WindowStyle="None" AllowsTransparency="True" Background="Transparent"
        ResizeMode="CanMinimize" FontFamily="Segoe UI"
        UseLayoutRounding="True" SnapsToDevicePixels="True">
  <Window.Resources>
    <SolidColorBrush x:Key="BgCanvas" Color="#0b0b10"/>
    <SolidColorBrush x:Key="BgCard" Color="#111118"/>
    <SolidColorBrush x:Key="BgFill" Color="#181821"/>
    <SolidColorBrush x:Key="Border" Color="#22222c"/>
    <SolidColorBrush x:Key="BorderStrong" Color="#33333f"/>
    <SolidColorBrush x:Key="Text" Color="#f3f3f7"/>
    <SolidColorBrush x:Key="TextMuted" Color="#a6a6b8"/>
    <SolidColorBrush x:Key="TextFaint" Color="#70708a"/>
    <SolidColorBrush x:Key="Accent" Color="#a5a6f7"/>
    <SolidColorBrush x:Key="AccentStrong" Color="#8e90ee"/>
    <SolidColorBrush x:Key="OnAccent" Color="#12121c"/>
    <SolidColorBrush x:Key="Ok" Color="#4ade80"/>
    <SolidColorBrush x:Key="OkBg" Color="#0f2a1c"/>
    <SolidColorBrush x:Key="OkBorder" Color="#1f6b45"/>
    <SolidColorBrush x:Key="Warn" Color="#fbbf24"/>
    <SolidColorBrush x:Key="WarnBg" Color="#2a210c"/>
    <SolidColorBrush x:Key="WarnBorder" Color="#6b4f12"/>
    <SolidColorBrush x:Key="Err" Color="#f87171"/>
    <SolidColorBrush x:Key="LogBg" Color="#08080c"/>

    <Style x:Key="Card" TargetType="Border">
      <Setter Property="Background" Value="{StaticResource BgCard}"/>
      <Setter Property="BorderBrush" Value="{StaticResource Border}"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="CornerRadius" Value="14"/>
    </Style>
    <Style x:Key="IconTile" TargetType="Border">
      <Setter Property="Width" Value="36"/>
      <Setter Property="Height" Value="36"/>
      <Setter Property="CornerRadius" Value="9"/>
      <Setter Property="Background" Value="{StaticResource BgFill}"/>
      <Setter Property="BorderBrush" Value="{StaticResource BorderStrong}"/>
      <Setter Property="BorderThickness" Value="1"/>
    </Style>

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
            <Border Background="{TemplateBinding Background}" CornerRadius="6" Padding="0">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
      <Style.Triggers>
        <Trigger Property="IsMouseOver" Value="True"><Setter Property="Foreground" Value="{StaticResource Text}"/></Trigger>
      </Style.Triggers>
    </Style>
    <Style x:Key="LangBtnActive" TargetType="Button" BasedOn="{StaticResource LangBtn}">
      <Setter Property="Background" Value="{StaticResource Accent}"/>
      <Setter Property="Foreground" Value="{StaticResource OnAccent}"/>
    </Style>

    <Style x:Key="ModePrimary" TargetType="Button">
      <Setter Property="Background" Value="{StaticResource Accent}"/>
      <Setter Property="Foreground" Value="{StaticResource OnAccent}"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Padding" Value="20,15"/>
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
        <Trigger Property="IsMouseOver" Value="True"><Setter Property="Background" Value="{StaticResource AccentStrong}"/></Trigger>
        <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.4"/><Setter Property="Cursor" Value="Arrow"/></Trigger>
      </Style.Triggers>
    </Style>
    <Style x:Key="ModeSecondary" TargetType="Button">
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Foreground" Value="{StaticResource Text}"/>
      <Setter Property="BorderBrush" Value="{StaticResource BorderStrong}"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Padding" Value="20,15"/>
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
        <Trigger Property="IsMouseOver" Value="True"><Setter Property="Background" Value="{StaticResource BgFill}"/><Setter Property="BorderBrush" Value="{StaticResource Accent}"/></Trigger>
        <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.4"/><Setter Property="Cursor" Value="Arrow"/></Trigger>
      </Style.Triggers>
    </Style>

    <Style x:Key="BtnPrimary" TargetType="Button">
      <Setter Property="Background" Value="{StaticResource Accent}"/>
      <Setter Property="Foreground" Value="{StaticResource OnAccent}"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Padding" Value="22,10"/>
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
        <Trigger Property="IsMouseOver" Value="True"><Setter Property="Background" Value="{StaticResource AccentStrong}"/></Trigger>
        <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.4"/><Setter Property="Cursor" Value="Arrow"/></Trigger>
      </Style.Triggers>
    </Style>
    <Style x:Key="BtnSecondary" TargetType="Button">
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Foreground" Value="{StaticResource TextMuted}"/>
      <Setter Property="BorderBrush" Value="{StaticResource BorderStrong}"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Padding" Value="20,10"/>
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

    <Style x:Key="WinBtn" TargetType="Button">
      <Setter Property="Width" Value="36"/>
      <Setter Property="Height" Value="28"/>
      <Setter Property="Margin" Value="2,0,0,0"/>
      <Setter Property="Background" Value="Transparent"/>
      <Setter Property="Foreground" Value="{StaticResource TextMuted}"/>
      <Setter Property="BorderThickness" Value="0"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border Background="{TemplateBinding Background}" CornerRadius="6" Padding="0">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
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
        <RowDefinition Height="54"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition Height="Auto"/>
        <RowDefinition x:Name="rowLog" Height="*" MinHeight="60"/>
        <RowDefinition Height="Auto"/>
      </Grid.RowDefinitions>

      <!-- Barra superior -->
      <Grid Grid.Row="0">
        <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
        <Border x:Name="titlebarDrag" Grid.Column="0" Background="Transparent">
          <StackPanel Orientation="Horizontal" VerticalAlignment="Center" Margin="30,0,0,0">
            <TextBlock Text="vexi" FontSize="22" FontWeight="Light" Foreground="{StaticResource Accent}" Margin="0,-3,12,0"/>
            <TextBlock Text="/" FontSize="13" Foreground="{StaticResource TextFaint}" Margin="0,0,10,0" VerticalAlignment="Center"/>
            <TextBlock x:Name="lblWindowTitle" Text="Instalador" FontSize="13" FontWeight="SemiBold" Foreground="{StaticResource Text}" VerticalAlignment="Center"/>
          </StackPanel>
        </Border>
        <StackPanel Grid.Column="1" Orientation="Horizontal" VerticalAlignment="Center" Margin="0,0,14,0">
          <Border x:Name="pillStatus" Background="{StaticResource OkBg}" BorderBrush="{StaticResource OkBorder}" BorderThickness="1" CornerRadius="14" Padding="12,5" Margin="0,0,14,0" VerticalAlignment="Center">
            <StackPanel Orientation="Horizontal">
              <Ellipse x:Name="dotStatus" Width="7" Height="7" Fill="{StaticResource Ok}" Margin="0,0,8,0" VerticalAlignment="Center"/>
              <TextBlock x:Name="lblFooterStatus" Text="Listo para empezar." FontSize="12" Foreground="{StaticResource Ok}"/>
            </StackPanel>
          </Border>
          <Border Background="{StaticResource BgCard}" BorderBrush="{StaticResource Border}" BorderThickness="1" CornerRadius="8" Padding="2" Margin="0,0,10,0">
            <StackPanel Orientation="Horizontal">
              <Button x:Name="btnLangES" Style="{StaticResource LangBtnActive}" Content="ES" ToolTip="Espa&#241;ol"/>
              <Button x:Name="btnLangEN" Style="{StaticResource LangBtn}" Content="EN" ToolTip="English"/>
            </StackPanel>
          </Border>
          <Button x:Name="btnWinMin" Style="{StaticResource WinBtn}"><TextBlock Text="&#xE921;" FontFamily="Segoe MDL2 Assets" FontSize="10"/></Button>
          <Button x:Name="btnWinClose" Style="{StaticResource WinBtnClose}"><TextBlock Text="&#xE8BB;" FontFamily="Segoe MDL2 Assets" FontSize="10"/></Button>
        </StackPanel>
        <Border Grid.ColumnSpan="2" VerticalAlignment="Bottom" Height="1" Background="{StaticResource Border}"/>
      </Grid>

      <!-- Titulo de pagina -->
      <StackPanel Grid.Row="1" Margin="34,26,34,22">
        <TextBlock x:Name="lblHeaderTitle" Text="Instalador" FontSize="32" FontWeight="Bold" Foreground="{StaticResource Text}"/>
        <TextBlock x:Name="lblHeaderSub" Text="Preparamos todo lo necesario para que Vexi funcione en tu PC." FontSize="14" Foreground="{StaticResource TextMuted}" Margin="0,6,0,0" TextWrapping="Wrap"/>
      </StackPanel>

      <!-- Estado del sistema -->
      <Border Grid.Row="2" Style="{StaticResource Card}" Margin="34,0,34,16">
        <StackPanel>
          <Grid Margin="20,16">
            <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
            <Border Style="{StaticResource IconTile}"><Canvas Width="16" Height="16" HorizontalAlignment="Center" VerticalAlignment="Center"><Path Data="M1.5,8 L4.5,8 L6,4 L9,12 L10.5,8 L14.5,8" Stroke="{StaticResource Accent}" StrokeThickness="1.5" StrokeLineJoin="Round" StrokeStartLineCap="Round" StrokeEndLineCap="Round" /></Canvas></Border>
            <StackPanel Grid.Column="1" Margin="14,0,0,0" VerticalAlignment="Center">
              <TextBlock x:Name="lblEstadoTitle" Text="Estado del sistema" FontSize="15" FontWeight="Bold" Foreground="{StaticResource Text}"/>
              <TextBlock x:Name="lblEstadoSub" Text="" FontSize="12.5" Foreground="{StaticResource TextMuted}" Margin="0,2,0,0"/>
            </StackPanel>
          </Grid>
          <Border Height="1" Background="{StaticResource Border}"/>
          <Grid Margin="20,0" Height="54">
            <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <Border Style="{StaticResource IconTile}" Width="32" Height="32" CornerRadius="8"><Canvas Width="16" Height="16" HorizontalAlignment="Center" VerticalAlignment="Center"><Path Data="M8,1.5 L13.5,4.75 L13.5,11.25 L8,14.5 L2.5,11.25 L2.5,4.75 Z" Stroke="{StaticResource Accent}" StrokeThickness="1.5" StrokeLineJoin="Round" StrokeStartLineCap="Round" StrokeEndLineCap="Round" /></Canvas></Border>
            <TextBlock Grid.Column="1" Text="Node.js" FontSize="14" Foreground="{StaticResource Text}" VerticalAlignment="Center" Margin="14,0,0,0"/>
            <Border x:Name="badgeNode" Grid.Column="2" Background="{StaticResource BgFill}" BorderBrush="{StaticResource BorderStrong}" BorderThickness="1" CornerRadius="12" Padding="11,4" VerticalAlignment="Center">
              <StackPanel Orientation="Horizontal">
                <Ellipse x:Name="dotNode" Width="7" Height="7" Fill="{StaticResource TextFaint}" VerticalAlignment="Center" Margin="0,0,8,0"/>
                <TextBlock x:Name="lblNode" Text="Verificando..." FontSize="12" Foreground="{StaticResource TextMuted}"/>
              </StackPanel>
            </Border>
          </Grid>
          <Border Height="1" Background="{StaticResource Border}"/>
          <Grid Margin="20,0" Height="54">
            <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <Border Style="{StaticResource IconTile}" Width="32" Height="32" CornerRadius="8"><Canvas Width="16" Height="16" HorizontalAlignment="Center" VerticalAlignment="Center"><Path Data="M3,5 L7,8.5 L3,12 M9,12 L13,12" Stroke="{StaticResource Accent}" StrokeThickness="1.5" StrokeLineJoin="Round" StrokeStartLineCap="Round" StrokeEndLineCap="Round" /></Canvas></Border>
            <TextBlock Grid.Column="1" Text="Python" FontSize="14" Foreground="{StaticResource Text}" VerticalAlignment="Center" Margin="14,0,0,0"/>
            <Border x:Name="badgePython" Grid.Column="2" Background="{StaticResource BgFill}" BorderBrush="{StaticResource BorderStrong}" BorderThickness="1" CornerRadius="12" Padding="11,4" VerticalAlignment="Center">
              <StackPanel Orientation="Horizontal">
                <Ellipse x:Name="dotPython" Width="7" Height="7" Fill="{StaticResource TextFaint}" VerticalAlignment="Center" Margin="0,0,8,0"/>
                <TextBlock x:Name="lblPython" Text="Verificando..." FontSize="12" Foreground="{StaticResource TextMuted}"/>
              </StackPanel>
            </Border>
          </Grid>
          <Border Height="1" Background="{StaticResource Border}"/>
          <Grid Margin="20,0" Height="54">
            <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
            <Border Style="{StaticResource IconTile}" Width="32" Height="32" CornerRadius="8"><Canvas Width="16" Height="16" HorizontalAlignment="Center" VerticalAlignment="Center"><Path Data="M5,5 L11,5 Q12.5,5 12.5,6.5 L12.5,11 Q12.5,12.5 11,12.5 L5,12.5 Q3.5,12.5 3.5,11 L3.5,6.5 Q3.5,5 5,5 Z M8,5 L8,2.5 M6.3,8.5 L6.3,9.2 M9.7,8.5 L9.7,9.2" Stroke="{StaticResource Accent}" StrokeThickness="1.5" StrokeLineJoin="Round" StrokeStartLineCap="Round" StrokeEndLineCap="Round" /></Canvas></Border>
            <TextBlock Grid.Column="1" Text="Ollama" FontSize="14" Foreground="{StaticResource Text}" VerticalAlignment="Center" Margin="14,0,0,0"/>
            <Border x:Name="badgeOllama" Grid.Column="2" Background="{StaticResource BgFill}" BorderBrush="{StaticResource BorderStrong}" BorderThickness="1" CornerRadius="12" Padding="11,4" VerticalAlignment="Center">
              <StackPanel Orientation="Horizontal">
                <Ellipse x:Name="dotOllama" Width="7" Height="7" Fill="{StaticResource TextFaint}" VerticalAlignment="Center" Margin="0,0,8,0"/>
                <TextBlock x:Name="lblOllama" Text="Verificando..." FontSize="12" Foreground="{StaticResource TextMuted}"/>
              </StackPanel>
            </Border>
          </Grid>
        </StackPanel>
      </Border>

      <!-- Modo / progreso / resumen -->
      <Border Grid.Row="3" Style="{StaticResource Card}" Margin="34,0,34,16">
        <StackPanel Margin="20,18">
          <StackPanel x:Name="panelEleccion">
            <Grid Margin="0,0,0,16">
              <Grid.ColumnDefinitions><ColumnDefinition Width="Auto"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
              <Border Style="{StaticResource IconTile}"><Canvas Width="16" Height="16" HorizontalAlignment="Center" VerticalAlignment="Center"><Path Data="M5,3.5 L12,8 L5,12.5 Z" Stroke="{StaticResource Accent}" StrokeThickness="1.5" StrokeLineJoin="Round" StrokeStartLineCap="Round" StrokeEndLineCap="Round" /></Canvas></Border>
              <StackPanel Grid.Column="1" Margin="14,0,0,0" VerticalAlignment="Center">
                <TextBlock x:Name="lblModoTitle" Text="Como queres instalar?" FontSize="15" FontWeight="Bold" Foreground="{StaticResource Text}"/>
                <TextBlock x:Name="lblModoSub" Text="Elegi un modo. Podes cancelar antes de empezar." FontSize="12.5" Foreground="{StaticResource TextMuted}" Margin="0,2,0,0"/>
              </StackPanel>
            </Grid>
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
              <Button x:Name="btnAuto" Grid.Column="0" Style="{StaticResource ModePrimary}" Margin="0,0,7,0">
                <StackPanel Orientation="Horizontal">
                  <Canvas Width="16" Height="16" VerticalAlignment="Center" Margin="0,0,14,0"><Path Data="M5,3.5 L12,8 L5,12.5 Z" Stroke="#12121c" StrokeThickness="1.6" StrokeLineJoin="Round" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/></Canvas>
                  <StackPanel>
                    <TextBlock x:Name="txtAutoTitle" Text="Automatico" FontWeight="Bold" FontSize="14"/>
                    <TextBlock x:Name="txtAutoSub" Text="instala todo lo que falte" FontSize="11.5" Opacity="0.65" Margin="0,3,0,0"/>
                  </StackPanel>
                </StackPanel>
              </Button>
              <Button x:Name="btnPersonalizado" Grid.Column="1" Style="{StaticResource ModeSecondary}" Margin="7,0,0,0">
                <StackPanel Orientation="Horizontal">
                  <Canvas Width="16" Height="16" VerticalAlignment="Center" Margin="0,0,14,0"><Path Data="M3,5 L13,5 M3,11 L13,11 M6,3 L6,7 M10,9 L10,13" Stroke="#a5a6f7" StrokeThickness="1.6" StrokeLineJoin="Round" StrokeStartLineCap="Round" StrokeEndLineCap="Round"/></Canvas>
                  <StackPanel>
                    <TextBlock x:Name="txtCustomTitle" Text="Personalizado" FontWeight="Bold" FontSize="14"/>
                    <TextBlock x:Name="txtCustomSub" Text="te pregunto componente por componente" FontSize="11.5" Opacity="0.65" Margin="0,3,0,0"/>
                  </StackPanel>
                </StackPanel>
              </Button>
            </Grid>
          </StackPanel>

          <StackPanel x:Name="panelProgreso" Visibility="Collapsed">
            <Grid>
              <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="Auto"/></Grid.ColumnDefinitions>
              <TextBlock x:Name="lblPasoActual" Grid.Column="0" Text="Preparando..." FontSize="15" FontWeight="Bold" Foreground="{StaticResource Text}"/>
              <TextBlock x:Name="lblPorcentaje" Grid.Column="1" Text="0%" FontSize="13" Foreground="{StaticResource Accent}" FontFamily="Consolas"/>
            </Grid>
            <Border Height="6" Background="{StaticResource BgFill}" CornerRadius="3" Margin="0,14,0,0">
              <Border x:Name="barraProgreso" Background="{StaticResource Accent}" CornerRadius="3" HorizontalAlignment="Left" Width="0"/>
            </Border>
            <TextBlock x:Name="lblSubtarea" Text="" FontSize="12" Foreground="{StaticResource TextFaint}" Margin="0,12,0,0"/>
          </StackPanel>

          <StackPanel x:Name="panelResumen" Visibility="Collapsed">
            <TextBlock x:Name="lblResumenTitulo" Text="Todo listo!" FontSize="20" FontWeight="Bold" Foreground="{StaticResource Text}" Margin="0,0,0,6"/>
            <TextBlock x:Name="lblResumenSub" Text="Vexi quedo preparado." FontSize="13" Foreground="{StaticResource TextMuted}" TextWrapping="Wrap"/>
          </StackPanel>
        </StackPanel>
      </Border>

      <!-- Detalles -->
      <Border Grid.Row="4" Style="{StaticResource Card}" Margin="34,0,34,16">
        <Grid>
          <Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="*"/></Grid.RowDefinitions>
          <Grid Grid.Row="0" Margin="20,12">
            <StackPanel Orientation="Horizontal" VerticalAlignment="Center">
              <Border Style="{StaticResource IconTile}" Width="28" Height="28" CornerRadius="7"><Canvas Width="16" Height="16" HorizontalAlignment="Center" VerticalAlignment="Center"><Path Data="M3,5 L7,8.5 L3,12 M9,12 L13,12" Stroke="{StaticResource Accent}" StrokeThickness="1.5" StrokeLineJoin="Round" StrokeStartLineCap="Round" StrokeEndLineCap="Round" /></Canvas></Border>
              <Button x:Name="btnToggleLog" Background="Transparent" BorderThickness="0" Foreground="{StaticResource TextMuted}" FontSize="13" FontWeight="SemiBold" Cursor="Hand" Padding="0" Margin="12,0,0,0" VerticalAlignment="Center">
                <TextBlock x:Name="lblToggleLog" Text="Ocultar detalles"/>
              </Button>
            </StackPanel>
          </Grid>
          <Border x:Name="panelLog" Grid.Row="1" Background="{StaticResource LogBg}" BorderBrush="{StaticResource Border}" BorderThickness="1" CornerRadius="10" Margin="20,0,20,18">
            <ScrollViewer x:Name="scrollLog" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled" Padding="14,12">
              <TextBlock x:Name="txtLog" FontFamily="Consolas" FontSize="11.5" Foreground="{StaticResource TextMuted}" TextWrapping="Wrap"/>
            </ScrollViewer>
          </Border>
        </Grid>
      </Border>

      <!-- Botones -->
      <StackPanel Grid.Row="5" Orientation="Horizontal" HorizontalAlignment="Right" Margin="34,0,34,24">
        <Button x:Name="btnSalir" Style="{StaticResource BtnSecondary}" Margin="0,0,10,0">Salir</Button>
        <Button x:Name="btnContinuar" Style="{StaticResource BtnPrimary}" IsEnabled="False" Visibility="Collapsed">Abrir Vexi</Button>
      </StackPanel>
    </Grid>
  </Border>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader ([xml]$XAML)
$window = [Windows.Markup.XamlReader]::Load($reader)
$areaTrabajo = [System.Windows.SystemParameters]::WorkArea
if ($window.Height -gt $areaTrabajo.Height) { $window.Height = $areaTrabajo.Height }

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
$lblEstadoSub    = $window.FindName("lblEstadoSub")
$badgeNode       = $window.FindName("badgeNode")
$badgePython     = $window.FindName("badgePython")
$badgeOllama     = $window.FindName("badgeOllama")
$pillStatus      = $window.FindName("pillStatus")
$dotStatus       = $window.FindName("dotStatus")
$rowLog          = $window.FindName("rowLog")

# ============================================================
# Set-Installer-Lang - cambia el idioma en caliente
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
# Deteccion inicial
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
# Textos dinámicos: se guarda la CLAVE del diccionario, no el literal.
# Así Apply-Language puede repintarlos al cambiar de idioma aunque la
# instalación ya esté en marcha (antes el pie y "Salir" se congelaban).
# ============================================================
$script:pasoClave    = "Preparing"
$script:pasoSub      = ""
$script:pasoSubClave = ""
$script:footerClave  = "ready"
$script:footerDato   = $null
$script:salirClave   = "exit"
$script:resumenClave = ""
$script:resumenDato  = 0

function Repintar-Paso {
    $lblPasoActual.Text = $script:T.$script:pasoClave
    if ($script:pasoSubClave) { $lblSubtarea.Text = $script:T.$script:pasoSubClave }
    else { $lblSubtarea.Text = $script:pasoSub }
}
function Repintar-Footer {
    switch ($script:footerClave) {
        "installing" { $lblFooterStatus.Text = $script:T.FooterInstalling }
        "custom"     { $lblFooterStatus.Text = $script:T.FooterCustom }
        "done"       { $lblFooterStatus.Text = $script:T.FooterDone }
        "warnings"   { $lblFooterStatus.Text = ($script:T.FooterWarnings -f $script:footerDato) }
        default      { $lblFooterStatus.Text = $script:T.FooterReady }
    }
}
function Repintar-Salir {
    if ($script:salirClave -eq "exit_no_open") { $btnSalir.Content = $script:T.BtnExitNoOpen }
    else { $btnSalir.Content = $script:T.BtnExit }
}
function Repintar-Resumen {
    if (-not $script:resumenClave) { return }
    if ($script:resumenClave -eq "warnings") {
        $lblResumenTitulo.Text = $script:T.WithWarnings
        $lblResumenSub.Text    = ($script:T.WithWarningsSub -f $script:resumenDato)
    } else {
        $lblResumenTitulo.Text = $script:T.AllSet
        $lblResumenSub.Text    = $script:T.AllSetSub
    }
}
function Set-Paso-Clave { param([string]$Clave, [string]$Subtarea = "")
    $script:pasoClave = $Clave
    # Si el subtítulo llega como clave del diccionario, se guarda la clave;
    # si es texto dinámico ("carpeta (1/3)"), se guarda tal cual.
    if ($Subtarea -and $script:T.ContainsKey($Subtarea)) {
        $script:pasoSubClave = $Subtarea; $script:pasoSub = ""
    } else {
        $script:pasoSubClave = ""; $script:pasoSub = $Subtarea
    }
    Repintar-Paso; Update-UI
}
function Set-Footer-Clave { param([string]$Clave, $Dato = $null)
    $script:footerClave = $Clave; $script:footerDato = $Dato
    Repintar-Footer; Update-UI
}
function Set-Salir-Clave { param([string]$Clave)
    $script:salirClave = $Clave
    Repintar-Salir
}
function Set-Resumen-Clave { param([string]$Clave, $Dato = 0)
    $script:resumenClave = $Clave; $script:resumenDato = $Dato
    Repintar-Resumen
}

# ============================================================
# Apply-Language - aplica textos a los controles XAML
# ============================================================
function Apply-Language {
    $window.Title = $script:T.WindowTitle
    $lblWindowTitle.Text  = $script:T.HeaderTitle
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
    Repintar-Paso
    Repintar-Footer
    Repintar-Salir
    Repintar-Resumen
    if (Get-Command PintarDeteccion -ErrorAction SilentlyContinue) { PintarDeteccion }
}

$script:logVisible = $true
Apply-Language

# ============================================================
# Resto del codigo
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

function Set-Progreso { param([int]$Porcentaje)
    $pct = [Math]::Max(0, [Math]::Min(100, $Porcentaje))
    $lblPorcentaje.Text = "$pct%"
    $anchoTotal = $barraProgreso.Parent.ActualWidth
    if ($anchoTotal -gt 0) { $barraProgreso.Width = $anchoTotal * ($pct / 100) } else { $barraProgreso.Width = 0 }
    Update-UI
}

$btnToggleLog.Add_Click({
    $script:logVisible = -not $script:logVisible
    if ($script:logVisible) {
        $panelLog.Visibility = "Visible"; $lblToggleLog.Text = $script:T.ToggleHide
        $rowLog.Height = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Star)
    } else {
        $panelLog.Visibility = "Collapsed"; $lblToggleLog.Text = $script:T.ToggleShow
        $rowLog.Height = [System.Windows.GridLength]::Auto
    }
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
    if ($node) {
        $version = (& $node --version 2>$null | Select-Object -First 1)
        # database/db.js usa node:sqlite: Node 20/22 responde --version pero
        # no puede abrir el panel. Sólo cuenta como instalado si es >= 24.
        $mayor = 0
        if ("$version" -match '^v?(\d+)') { $mayor = [int]$Matches[1] }
        if ($mayor -ge 24) {
            $Estado.NodePath = $node; $Estado.NodeVersion = $version; return $true
        }
        if ($version) { Add-LogLine ($script:T.NodeOldVersion -f $version) "warn" }
    }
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

function Detectar-WebView2 {
    $guid = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    $claves = @(
        "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$guid",
        "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$guid",
        "HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$guid"
    )
    foreach ($clave in $claves) {
        try {
            $prop = Get-ItemProperty -Path $clave -Name pv -ErrorAction Stop
            if ($prop.pv) { return $true }
        } catch { }
    }
    return $false
}

function Set-Badge {
    param($Badge, $Dot, $Label, [bool]$Ok, [string]$Texto)
    if ($Ok) {
        $Badge.Background = $window.FindResource("OkBg");   $Badge.BorderBrush = $window.FindResource("OkBorder")
        $Dot.Fill = $window.FindResource("Ok");             $Label.Foreground = $window.FindResource("Ok")
    } else {
        $Badge.Background = $window.FindResource("WarnBg"); $Badge.BorderBrush = $window.FindResource("WarnBorder")
        $Dot.Fill = $window.FindResource("Warn");           $Label.Foreground = $window.FindResource("Warn")
    }
    $Label.Text = $Texto
}

function PintarDeteccion {
    $n = 0
    if ($Estado.NodePath)   { $n++; Set-Badge $badgeNode $dotNode $lblNode $true ("v" + ("$($Estado.NodeVersion)" -replace '^v','')) }
    else                    { Set-Badge $badgeNode $dotNode $lblNode $false $script:T.NotInstalled }
    if ($Estado.PythonPath) { $n++; Set-Badge $badgePython $dotPython $lblPython $true "$($Estado.PythonVersion)" }
    else                    { Set-Badge $badgePython $dotPython $lblPython $false $script:T.NotInstalled }
    if ($Estado.OllamaPath) { $n++; Set-Badge $badgeOllama $dotOllama $lblOllama $true "$($Estado.OllamaVersion)" }
    else                    { Set-Badge $badgeOllama $dotOllama $lblOllama $false $script:T.NotInstalled }
    $lblEstadoSub.Text = ($script:T.StatusSub -f $n)
    Update-UI
}

function Fijar-VariablesEntorno {
    # Sólo VEXI_HOME y OLLAMA_MODELS se persisten a nivel User: son rutas
    # dentro de la carpeta que se mueve. Las rutas a node/python/ollama NO
    # se guardan en el perfil, porque al copiar la carpeta a otro equipo
    # quedarían apuntando a binarios de la máquina anterior. Se fijan sólo
    # en $env: para el Vexi.exe que abrimos a continuación; en el próximo
    # inicio el launcher y rutas.js las descubren por PATH/Program Files.
    $pares = @{ VEXI_HOME = $VEXI_ROOT }
    $binarios = @{
        VEXI_NODE_PATH   = $Estado.NodePath
        VEXI_PYTHON_PATH = $Estado.PythonPath
        VEXI_OLLAMA_PATH = $Estado.OllamaPath
    }

    # Modelos dentro de la carpeta portable. Si el usuario ya tiene modelos
    # en %USERPROFILE%\.ollama\models, NO los movemos ni los escondemos.
    $modelosPortables = Join-Path $VEXI_ROOT "data\ollama\models"
    $modelosPerfil = Join-Path $env:USERPROFILE ".ollama\models"
    $modelosActuales = [Environment]::GetEnvironmentVariable("OLLAMA_MODELS", "User")
    if (-not $modelosActuales) { $modelosActuales = $env:OLLAMA_MODELS }
    if ($modelosActuales -and -not (Test-Path $modelosActuales)) {
        # Ruta de una ubicacion anterior: dejar de persistirla.
        try { [Environment]::SetEnvironmentVariable("OLLAMA_MODELS", $null, "User") } catch { }
        Remove-Item -Path "env:OLLAMA_MODELS" -ErrorAction SilentlyContinue
        $modelosActuales = $null
    }
    if ($modelosActuales -and (Test-Path $modelosActuales)) {
        $pares.OLLAMA_MODELS = $modelosActuales
    } elseif ((Test-Path (Join-Path $modelosPerfil "manifests")) -and
              -not (Test-Path (Join-Path $modelosPortables "manifests"))) {
        Write-Log "Modelos Ollama existentes en el perfil: se respetan."
    } else {
        New-Item -ItemType Directory -Force -Path $modelosPortables | Out-Null
        $pares.OLLAMA_MODELS = $modelosPortables
    }

    foreach ($clave in $pares.Keys) {
        $valor = $pares[$clave]
        if (-not $valor) { continue }
        try { [Environment]::SetEnvironmentVariable($clave, $valor, "User") } catch { }
        Set-Item -Path "env:$clave" -Value $valor
    }
    foreach ($clave in $binarios.Keys) {
        $valor = $binarios[$clave]
        if ($valor -and (Test-Path $valor)) {
            Set-Item -Path "env:$clave" -Value $valor
        } else {
            # Valor heredado de otro equipo: dejar de usarlo ya.
            try { [Environment]::SetEnvironmentVariable($clave, $null, "User") } catch { }
            Remove-Item -Path "env:$clave" -ErrorAction SilentlyContinue
        }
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

function Obtener-Hash-Archivo {
    param([string]$Ruta)
    try { return (Get-FileHash -Algorithm SHA256 -LiteralPath $Ruta).Hash.ToLowerInvariant() }
    catch { return $null }
}

# SHA-1 del objeto git (`blob <tamaño>\0<contenido>`). HuggingFace publica
# ese valor en ETag para los archivos que no usan LFS.
function Obtener-GitBlobSha1 {
    param([string]$Ruta)
    try {
        $bytes = [IO.File]::ReadAllBytes($Ruta)
        $cabecera = [Text.Encoding]::ASCII.GetBytes("blob $($bytes.Length)`0")
        $sha = [Security.Cryptography.SHA1]::Create()
        try {
            $buffer = New-Object byte[] $cabecera.Length
            $sha.TransformBlock($cabecera, 0, $cabecera.Length, $buffer, 0) | Out-Null
            $sha.TransformFinalBlock($bytes, 0, $bytes.Length) | Out-Null
            return ([BitConverter]::ToString($sha.Hash) -replace '-', '').ToLowerInvariant()
        } finally { $sha.Dispose() }
    } catch { return $null }
}

# HuggingFace responde en ETag el SHA-256 de los archivos LFS y el SHA-1
# del blob git para el resto. Se usa para verificar la descarga sin fijar
# hashes que cambian cuando el repositorio publica una revisión nueva.
function Obtener-HashRemoto {
    param([string]$Url)
    $prev = $ProgressPreference; $ProgressPreference = 'SilentlyContinue'
    try {
        $r = Invoke-WebRequest -Uri $Url -Method Head -UseBasicParsing -MaximumRedirection 5 -TimeoutSec 60
        $etag = ([string]$r.Headers['ETag']).Trim('"')
        if ($etag -match '^[0-9a-fA-F]{64}$') {
            return @{ Algoritmo = 'SHA256'; Hash = $etag.ToLowerInvariant() }
        }
        if ($etag -match '^[0-9a-fA-F]{40}$') {
            return @{ Algoritmo = 'GITBLOB'; Hash = $etag.ToLowerInvariant() }
        }
    } catch { }
    finally { $ProgressPreference = $prev }
    return $null
}

function Descargar-Archivo {
    param(
        [string]$Url, [string]$Destino, [string]$Nombre,
        [string]$Sha256 = $null, [string]$GitSha1 = $null,
        [switch]$VerificarFirma
    )
    Add-LogLine "Downloading $Nombre..." "step"
    $prev = $ProgressPreference; $ProgressPreference = 'SilentlyContinue'
    try {
        for ($intento = 1; $intento -le 3; $intento++) {
            try {
                Invoke-WebRequest -Uri $Url -OutFile $Destino -UseBasicParsing -TimeoutSec 300
                if ((Test-Path $Destino) -and ((Get-Item $Destino).Length -gt 0)) {
                    if ($Sha256 -and ((Obtener-Hash-Archivo $Destino) -ne $Sha256.ToLowerInvariant())) {
                        Remove-Item $Destino -Force -ErrorAction SilentlyContinue
                        Add-LogLine ($script:T.HashMismatch -f $Nombre) "err"
                        return $false
                    }
                    if ($GitSha1 -and ((Obtener-GitBlobSha1 $Destino) -ne $GitSha1.ToLowerInvariant())) {
                        Remove-Item $Destino -Force -ErrorAction SilentlyContinue
                        Add-LogLine ($script:T.HashMismatch -f $Nombre) "err"
                        return $false
                    }
                    if ($VerificarFirma) {
                        $firma = Get-AuthenticodeSignature -LiteralPath $Destino
                        if ($firma.Status -ne 'Valid') {
                            Remove-Item $Destino -Force -ErrorAction SilentlyContinue
                            Add-LogLine ($script:T.FirmaInvalida -f $Nombre) "err"
                            return $false
                        }
                    }
                    return $true
                }
            } catch {
                if ($intento -eq 3) { throw }
                Start-Sleep -Seconds (2 * $intento)
            }
        }
        return $false
    } catch { Add-LogLine ($script:T.DownloadFailGeneric -f $Nombre, $_.Exception.Message) "err"; return $false }
    finally { $ProgressPreference = $prev }
}

function Instalar-Node {
    Set-Paso-Clave "NodeInstalling" "NodeDownloading"
    Add-LogLine "Installing Node.js..." "step"
    $v = "v24.10.0"; $arch = if ([Environment]::Is64BitOperatingSystem) { "x64" } else { "x86" }
    $base = "https://nodejs.org/dist/$v"
    $nombre = "node-$v-$arch.msi"
    $msi = Join-Path $TEMP_DIR $nombre; $url = "$base/$nombre"
    $hash = $null
    try {
        $sumas = Join-Path $TEMP_DIR "SHASUMS256.txt"
        if (Descargar-Archivo "$base/SHASUMS256.txt" $sumas "Node.js SHASUMS256") {
            $linea = Get-Content $sumas | Where-Object { $_ -match "\s$([regex]::Escape($nombre))$" } | Select-Object -First 1
            if ($linea -and $linea -match '^([0-9a-fA-F]{64})\s') { $hash = $Matches[1] }
        }
    } catch { }
    if (-not (Descargar-Archivo $url $msi "Node.js" $hash -VerificarFirma)) { Add-LogLine $script:T.NodeDownloadFail "err"; $Estado.Errores += "Node.js"; return $false }
    Set-Paso-Clave "NodeInstalling" "NodeRunning"
    $code = Ejecutar-Proceso "msiexec.exe" @("/i", $msi, "/qn", "/norestart")
    if ($code -ne 0 -and $code -ne 3010) { Add-LogLine ($script:T.InstallerCode -f "Node.js", $code) "err"; $Estado.Errores += "Node.js"; return $false }
    Start-Sleep -Seconds 2; Refrescar-Deteccion
    if ($Estado.NodePath) { Add-LogLine ($script:T.NodeInstalled -f $Estado.NodeVersion) "ok"; return $true }
    Add-LogLine $script:T.NodeNotDetected "err"; $Estado.Errores += "Node.js"; return $false
}

function Instalar-Python {
    Set-Paso-Clave "PythonInstalling" "NodeDownloading"
    Add-LogLine "Installing Python 3.13..." "step"
    $v = "3.13.15"; $arch = if ([Environment]::Is64BitOperatingSystem) { "amd64" } else { "exe" }
    $exe = Join-Path $TEMP_DIR "python-$v-$arch.exe"; $url = "https://www.python.org/ftp/python/$v/python-$v-$arch.exe"
    if (-not (Descargar-Archivo $url $exe "Python" -VerificarFirma)) { Add-LogLine $script:T.PythonDownloadFail "err"; $Estado.Errores += "Python"; return $false }
    Set-Paso-Clave "PythonInstalling" "PythonRunning"
    $argumentos = @("/quiet", "InstallAllUsers=0", "PrependPath=1", "Include_pip=1", "Include_test=0", "Include_doc=0", "Include_launcher=1")
    $code = Ejecutar-Proceso $exe $argumentos
    if ($code -ne 0) { Add-LogLine ($script:T.InstallerCode -f "Python", $code) "err"; $Estado.Errores += "Python"; return $false }
    Start-Sleep -Seconds 2; Refrescar-Deteccion
    if ($Estado.PythonPath) { Add-LogLine ($script:T.PythonInstalled -f $Estado.PythonVersion) "ok"; return $true }
    Add-LogLine $script:T.PythonNotDetected "err"; $Estado.Errores += "Python"; return $false
}

function Instalar-Ollama {
    Set-Paso-Clave "OllamaInstalling" "NodeDownloading"
    Add-LogLine "Installing Ollama..." "step"
    $exe = Join-Path $TEMP_DIR "OllamaSetup.exe"; $url = "https://ollama.com/download/OllamaSetup.exe"
    if (-not (Descargar-Archivo $url $exe "Ollama" -VerificarFirma)) { Add-LogLine $script:T.OllamaDownloadFail "err"; $Estado.Errores += "Ollama"; return $false }
    Set-Paso-Clave "OllamaInstalling" "OllamaRunning"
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

function Instalar-WebView2 {
    Set-Paso-Clave "WebViewInstalling" "WebViewDownloading"
    $exe = Join-Path $TEMP_DIR "WebView2Bootstrap.exe"
    $url = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
    if (-not (Descargar-Archivo $url $exe "WebView2" -VerificarFirma)) { Add-LogLine $script:T.WebViewNotDetected "err"; return $false }
    $code = Ejecutar-Proceso $exe @("/silent", "/install")
    if ($code -ne 0 -and $code -ne 3010) { Add-LogLine ($script:T.InstallerCode -f "WebView2", $code) "err" }
    Start-Sleep -Seconds 2
    if (Detectar-WebView2) { Add-LogLine $script:T.WebViewInstalled "ok"; return $true }
    Add-LogLine $script:T.WebViewNotDetected "warn"; return $false
}

function Instalar-VozPiper {
    Set-Paso-Clave "VoiceModelInstalling" "VoiceModelDownloading"
    $destino = Join-Path $VEXI_ROOT "resources\voice"
    New-Item -ItemType Directory -Force -Path $destino | Out-Null
    $base = $script:VozPiperBase
    $fallos = 0
    foreach ($nombre in @($script:VozPiperArchivo, "$($script:VozPiperArchivo).json")) {
        $archivo = Join-Path $destino $nombre
        if ((Test-Path $archivo) -and ((Get-Item $archivo).Length -gt 0)) { continue }
        $remoto = Obtener-HashRemoto "$base/$nombre"
        $sha256 = if ($remoto -and $remoto.Algoritmo -eq 'SHA256') { $remoto.Hash } else { $null }
        $gitSha1 = if ($remoto -and $remoto.Algoritmo -eq 'GITBLOB') { $remoto.Hash } else { $null }
        if (-not $remoto) {
            Add-LogLine "No se pudo obtener el hash remoto de $nombre; se verifica solo el HTTPS." "warn"
        }
        if (-not (Descargar-Archivo "$base/$nombre" $archivo "Voz Piper ($nombre)" -Sha256 $sha256 -GitSha1 $gitSha1)) { $fallos++ }
    }
    if ($fallos -eq 0) { Add-LogLine $script:T.VoiceModelInstalled "ok"; return $true }
    Add-LogLine $script:T.VoiceModelSkip "warn"; return $false
}

function Instalar-NpmDeps {
    Set-Paso-Clave "NodeDepsInstalling" "NodeDepsPreparing"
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
        Set-Progreso $pct; Set-Paso-Clave "NodeDepsInstalling" "$carpeta ($actual/$total)"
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
    Set-Paso-Clave "PipDepsInstalling" "PipUpdating"
    Add-LogLine $script:T.PipStart "step"
    if (-not $Estado.PythonPath) { Add-LogLine $script:T.PythonNotAvailable "err"; return $false }
    try { $code = Ejecutar-Proceso $Estado.PythonPath @("-m", "pip", "install", "--upgrade", "pip", "--quiet") } catch { }
    $paquetes = @("sounddevice", "requests", "openwakeword", "silero-vad", "faster-whisper", "piper-tts", "pywebview", "Pillow")
    $total = $paquetes.Count; $actual = 0; $fallos = 0
    foreach ($paquete in $paquetes) {
        $actual++; $pct = [int](($actual - 1) * 100 / $total)
        Set-Progreso $pct; Set-Paso-Clave "PipDepsInstalling" "$paquete ($actual/$total)"
        try {
            $code = Ejecutar-Proceso $Estado.PythonPath @("-m", "pip", "install", "--quiet", "--no-cache-dir", "--disable-pip-version-check", $paquete)
            if ($code -ne 0) { Add-LogLine ($script:T.PipPkgErr -f $paquete, $code) "warn"; $fallos++ }
            else { Add-LogLine ($script:T.PipPkgOk -f $paquete) "ok" }
        } catch { Add-LogLine ($script:T.PipPkgError -f $paquete, $_.Exception.Message) "warn"; $fallos++ }
        Update-UI
    }
    Set-Paso-Clave "WakeModelsStep" "openwakeword..."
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
    Set-Paso-Clave "OllamaModelStep" "$($script:ModeloOllama)..."
    Add-LogLine $script:T.OllamaModelDownloadingMsg "step"
    if (-not $Estado.OllamaPath) { Add-LogLine $script:T.OllamaNotAvailable "err"; return $false }
    try { if (-not (Get-Process ollama -ErrorAction SilentlyContinue)) { Start-Process $Estado.OllamaPath -ArgumentList "serve" -WindowStyle Hidden; Start-Sleep -Seconds 3 } } catch { }
    $modelo = $script:ModeloOllama; Set-Progreso 20
    try {
        $code = Ejecutar-Proceso $Estado.OllamaPath @("pull", $modelo); Set-Progreso 100
        if ($code -eq 0) { Add-LogLine ($script:T.OllamaModelOk -f $modelo) "ok"; $Estado.ModeloOllamaDescargado = $true; return $true }
        else { Add-LogLine ($script:T.OllamaModelErr -f $code) "warn" }
    } catch { Add-LogLine ($script:T.OllamaModelFail -f $_.Exception.Message) "warn" }
    Add-LogLine ($script:T.OllamaModelWarn -f $modelo) "warn"; return $false
}

function Correr-Automatico {
    $script:enEjecucion = $true
    $btnAuto.IsEnabled = $false; $btnPersonalizado.IsEnabled = $false
    $panelEleccion.Visibility = "Collapsed"; $panelProgreso.Visibility = "Visible"; $panelResumen.Visibility = "Collapsed"
    Set-Footer-Clave "installing"
    try {
        if (-not $Estado.NodePath)   { Instalar-Node | Out-Null } else { Add-LogLine $script:T.NodeAlreadyOk "ok" }
        if (-not $Estado.PythonPath) { Instalar-Python | Out-Null } else { Add-LogLine $script:T.PythonAlreadyOk "ok" }
        if (-not $Estado.OllamaPath) { Instalar-Ollama | Out-Null } else { Add-LogLine $script:T.OllamaAlreadyOk "ok" }
        if (Detectar-WebView2) { Add-LogLine $script:T.WebViewAlreadyOk "ok" } else { Instalar-WebView2 | Out-Null }
        $voz = Join-Path $VEXI_ROOT "resources\voice\$($script:VozPiperArchivo)"
        if ((Test-Path $voz) -and ((Get-Item $voz).Length -gt 0)) { Add-LogLine $script:T.VoiceModelAlreadyOk "ok" } else { Instalar-VozPiper | Out-Null }
        Instalar-NpmDeps | Out-Null
        Instalar-PipDeps | Out-Null
        if ($Estado.OllamaPath) { Instalar-ModeloOllama | Out-Null }
    } catch { Add-LogLine ($script:T.UnexpectedError -f $_.Exception.Message) "err" }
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
    Set-Footer-Clave "custom"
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
        if (Detectar-WebView2) { Add-LogLine $script:T.WebViewAlreadyOk "ok" } else { Instalar-WebView2 | Out-Null }
        $voz = Join-Path $VEXI_ROOT "resources\voice\$($script:VozPiperArchivo)"
        if ((Test-Path $voz) -and ((Get-Item $voz).Length -gt 0)) { Add-LogLine $script:T.VoiceModelAlreadyOk "ok" } else { Instalar-VozPiper | Out-Null }
        $r = Preguntar-SN "npm" $script:T.ConfirmNpmMsg
        if ($r) { Instalar-NpmDeps | Out-Null } else { Add-LogLine $script:T.NpmSkipped "warn" }
        $r = Preguntar-SN "pip" $script:T.ConfirmPipMsg
        if ($r) { Instalar-PipDeps | Out-Null } else { Add-LogLine $script:T.PipSkipped "warn" }
        if ($Estado.OllamaPath) {
            $r = Preguntar-SN "Ollama" ($script:T.ConfirmModelMsg -f $script:ModeloOllama)
            if ($r) { Instalar-ModeloOllama | Out-Null } else { Add-LogLine $script:T.ModelSkipped "warn" }
        }
    } catch { Add-LogLine ($script:T.UnexpectedError -f $_.Exception.Message) "err" }
    Mostrar-Resumen
}

function Mostrar-Resumen {
    $panelProgreso.Visibility = "Collapsed"; $panelResumen.Visibility = "Visible"
    $errores = $Estado.Errores.Count
    if ($errores -eq 0) {
        Set-Resumen-Clave "allset"
        Set-Footer-Clave "done"
    } else {
        Set-Resumen-Clave "warnings" $errores
        Set-Footer-Clave "warnings" $errores
        $pillStatus.Background = $window.FindResource("WarnBg"); $pillStatus.BorderBrush = $window.FindResource("WarnBorder")
        $dotStatus.Fill = $window.FindResource("Warn"); $lblFooterStatus.Foreground = $window.FindResource("Warn")
    }
    Add-LogLine "" "info"
    Add-LogLine $script:T.SummaryHeader "info"
    $vozResumen = Join-Path $VEXI_ROOT "resources\voice\$($script:VozPiperArchivo)"
    $checks = @(
        @{ Ok = ($Estado.NodePath -ne $null);       Texto = "Node.js $($Estado.NodeVersion)" }
        @{ Ok = ($Estado.PythonPath -ne $null);     Texto = "$($Estado.PythonVersion)" }
        @{ Ok = ($Estado.OllamaPath -ne $null);     Texto = "Ollama $($Estado.OllamaVersion)" }
        @{ Ok = (Detectar-WebView2);                Texto = "WebView2 Runtime" }
        @{ Ok = ((Test-Path $vozResumen) -and
                 ((Get-Item $vozResumen).Length -gt 0)); Texto = "Voz Piper" }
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
    Set-Salir-Clave "exit_no_open"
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
        Add-LogLine ($script:T.LangSwitched -f ("Espa" + [char]0xF1 + "ol")) "step"
    }
})

$btnLangEN.Add_Click({
    $cambio = Set-Installer-Lang "en"
    if ($cambio) {
        Apply-Language
        Add-LogLine ($script:T.LangSwitched -f "English") "step"
    }
})

# ---- Modos de instalacion ----
$btnAuto.Add_Click({ if ($script:enEjecucion) { return }; Correr-Automatico })
$btnPersonalizado.Add_Click({ if ($script:enEjecucion) { return }; Correr-Personalizado })

$btnContinuar.Add_Click({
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
    # que el usuario tenga que hacer click en ningun boton.
    $window.Show()
    Add-LogLine "Modo automatico solicitado por Vexi.exe" "step"
    Correr-Automatico
    Abrir-Vexi | Out-Null
    Write-Log $script:T.InstallerClosed
    $window.Close()
    exit 0
}

Add-LogLine $script:T.ReadyLog "info"
$window.ShowDialog() | Out-Null
Write-Log $script:T.InstallerClosed
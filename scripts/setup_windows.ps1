# Run from the repository root. -Offline uses pre-supplied wheels in .venv/wheelhouse.
[CmdletBinding()]
param([switch]$Offline)

$ErrorActionPreference = 'Stop'
$repo = (Get-Item -LiteralPath (Join-Path $PSScriptRoot '..')).FullName
if ((Get-Location).Path -ne $repo) { throw "Run this script from $repo" }
$venv = Join-Path $repo '.venv'
$python = Join-Path $venv 'Scripts/python.exe'
$env:TEMP = (New-Item -ItemType Directory -Force (Join-Path $venv 'setup-temp')).FullName
$env:TMP = $env:TEMP
$env:TMPDIR = $env:TEMP
$env:PYTHONNOUSERSITE = '1'
$env:PIP_CONFIG_FILE = 'NUL'
$env:PIP_DISABLE_PIP_VERSION_CHECK = '1'
$env:PIP_REQUIRE_VIRTUALENV = '1'
$env:PIP_KEYRING_PROVIDER = 'disabled'
$env:NETRC = Join-Path $venv 'empty.netrc'
if (!(Test-Path -LiteralPath $env:NETRC)) { [IO.File]::WriteAllText($env:NETRC, '') }
$env:MPLCONFIGDIR = Join-Path $venv 'matplotlib'
$env:TORCH_HOME = Join-Path $venv 'torch-cache'
$env:HF_HOME = Join-Path $venv 'huggingface'
$env:NO_ALBUMENTATIONS_UPDATE = '1'

if (!(Test-Path -LiteralPath $python)) {
    python -m venv $venv
    if ($LASTEXITCODE) { throw "Could not create $venv" }
}
if (!(Select-String -Quiet -Path (Join-Path $venv 'pyvenv.cfg') -Pattern '^include-system-site-packages\s*=\s*false\s*$')) {
    throw 'The project virtual environment must have include-system-site-packages = false.'
}
. (Join-Path $venv 'Scripts/Activate.ps1')
& $python -I -B -c "import importlib.util, sys; sys.exit(importlib.util.find_spec('pip') is None)"
if ($LASTEXITCODE) {
    & $python -I -B -m ensurepip --default-pip
    if ($LASTEXITCODE) { throw 'Could not bootstrap pip in .venv.' }
}

$logDir = (New-Item -ItemType Directory -Force (Join-Path $repo 'results/local-checks')).FullName
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
function Invoke-LoggedPython([string] $Step, [string[]] $Arguments) {
    $log = Join-Path $logDir "$stamp-$Step.log"
    & $python @Arguments *> $log
    $exitCode = $LASTEXITCODE
    Get-Content -Tail 12 -LiteralPath $log
    if ($exitCode) { throw "$Step exited with $exitCode. Full log at $log" }
}

$pip = @('-I', '-B', '-m', 'pip', '--isolated', '--disable-pip-version-check', 'install',
         '--no-cache-dir', '--no-input', '--keyring-provider', 'disabled', '--retries', '1', '--timeout', '15')
if ($Offline) {
    $wheels = Join-Path $venv 'wheelhouse'
    if (!(Test-Path -LiteralPath $wheels -PathType Container)) { throw "Supply wheels in $wheels" }
    $source = @('--no-index', '--find-links', $wheels)
    $torchSource = $source
} else {
    $source = @('--index-url', 'https://pypi.org/simple')
    $gpu = Get-Command nvidia-smi -ErrorAction SilentlyContinue
    $build = 'cpu'
    if ($gpu) {
        $name = & nvidia-smi --query-gpu=name --format=csv,noheader
        if ($LASTEXITCODE) { throw 'Could not query the GPU. Inspect nvidia-smi before selecting a wheel.' }
        if ($name) {
            $build = 'cu130' # Verified wheel series for this workstation's CUDA 13.3 driver.
            Write-Output "GPU: $name"
        }
    }
    $torchSource = @('--index-url', "https://download.pytorch.org/whl/$build")
}
Invoke-LoggedPython 'torch-install' ($pip + $torchSource + @('torch', 'torchvision'))
Invoke-LoggedPython 'dependencies' ($pip + $source + @('-r', 'requirements.txt'))
Invoke-LoggedPython 'verify-imports' @('-E', '-s', '-B', '-m', 'ml.lock_environment')

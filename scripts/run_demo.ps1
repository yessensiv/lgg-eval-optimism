[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$venv = Join-Path $repo '.venv'
if (!(Test-Path -LiteralPath (Join-Path $venv 'Scripts/python.exe') -PathType Leaf)) {
    throw 'Set up the project Python environment with scripts/setup_windows.ps1 first.'
}
if (!(Test-Path -LiteralPath (Join-Path $repo 'frontend/node_modules/.bin/next.cmd') -PathType Leaf)) {
    throw 'Install the frontend dependencies with the project Python and -m scripts.setup_frontend first.'
}
Get-Command npm.cmd -ErrorAction Stop | Out-Null

$env:LGG_DEMO_CHECKPOINT_DIR = Join-Path $repo 'results/checkpoints'
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:8000'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:NPM_CONFIG_CACHE = Join-Path $venv 'npm-cache'
$env:NPM_CONFIG_UPDATE_NOTIFIER = 'false'
$env:TORCH_HOME = Join-Path $venv 'torch-cache'
$env:MPLCONFIGDIR = Join-Path $venv 'matplotlib'
$env:NO_ALBUMENTATIONS_UPDATE = '1'
$env:TEMP = (New-Item -ItemType Directory -Force (Join-Path $venv 'demo-temp')).FullName
$env:TMP = $env:TEMP
$env:TMPDIR = $env:TEMP

$shell = (Get-Command powershell.exe -ErrorAction Stop).Source
$options = @('-NoLogo', '-NoProfile', '-NoExit', '-Command')
Start-Process -FilePath $shell -WorkingDirectory $repo -WindowStyle Normal -ArgumentList (
    $options + '.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000'
)
Start-Process -FilePath $shell -WorkingDirectory $repo -WindowStyle Normal -ArgumentList (
    $options + 'npm.cmd --prefix frontend run dev -- --port 3000'
)
Write-Host 'Open http://127.0.0.1:3000 when Next.js is ready. Press Ctrl+C in each window to stop.'

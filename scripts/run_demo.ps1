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

function Test-DemoCheckpointPair([string]$Directory) {
    foreach ($model in @('unet', 'attention_unet', 'resnet_unet')) {
        $stem = Join-Path $repo "$Directory/final_$model"
        if ((Test-Path -LiteralPath "$stem.pth" -PathType Leaf) -and
            (Test-Path -LiteralPath "$stem.json" -PathType Leaf)) {
            return $true
        }
    }
    return $false
}

if (!$env:LGG_DEMO_CHECKPOINT_DIR) {
    $env:LGG_DEMO_CHECKPOINT_DIR = 'results/checkpoints'
    if (!(Test-DemoCheckpointPair $env:LGG_DEMO_CHECKPOINT_DIR) -and
        (Test-DemoCheckpointPair 'results/synthetic/checkpoints')) {
        $env:LGG_DEMO_CHECKPOINT_DIR = 'results/synthetic/checkpoints'
    }
}
$env:NEXT_PUBLIC_API_URL = 'http://127.0.0.1:8000'
$env:NEXT_TELEMETRY_DISABLED = '1'
$env:NPM_CONFIG_CACHE = Join-Path $venv 'npm-cache'
$env:NPM_CONFIG_UPDATE_NOTIFIER = 'false'
$env:TORCH_HOME = Join-Path $repo '.cache/torch'
$env:HF_HOME = Join-Path $repo '.cache/hf'
$env:CUBLAS_WORKSPACE_CONFIG = ':4096:8'
$env:MPLCONFIGDIR = Join-Path $venv 'matplotlib'
$env:NO_ALBUMENTATIONS_UPDATE = '1'
$env:TEMP = (New-Item -ItemType Directory -Force (Join-Path $venv 'demo-temp')).FullName
$env:TMP = $env:TEMP
$env:TMPDIR = $env:TEMP

$health = "$env:NEXT_PUBLIC_API_URL/health"

function Test-DemoService([string]$Url) {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 3
    } catch {
        for ($cause = $_.Exception; $cause; $cause = $cause.InnerException) {
            if ($cause -is [System.Net.Sockets.SocketException] -and $cause.NativeErrorCode -eq 10013) {
                throw "Windows denied the local connection to $Url (10013). Run Open-Dashboard.cmd on your desktop."
            }
        }
        if ($_.Exception.Response) { return 'occupied' }
        return $false
    }
    if ($Url -eq $health) {
        $body = $response.Content | ConvertFrom-Json -ErrorAction SilentlyContinue
        if ($body.status -eq 'ok' -and $body.disclaimer -eq 'Research/educational prototype. Not a medical device. Not for diagnosis.' -and $null -ne $body.demo_models) { return $true }
    } elseif ($response.Content -match '<title>LGG Evaluation Study</title>') {
        return $true
    }
    return 'occupied'
}

function Test-LocalPort([int]$Port) {
    $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
    $listener.ExclusiveAddressUse = $true
    try {
        $listener.Start()
        return $true
    } catch [System.Net.Sockets.SocketException] {
        if ($_.Exception.NativeErrorCode -in 10013, 10048) { return $false }
        throw
    } finally {
        $listener.Stop()
    }
}

$jobs = @()
try {
    $apiReady = Test-DemoService $health
    if ('occupied' -eq $apiReady -or (!$apiReady -and !(Test-LocalPort 8000))) {
        throw 'Another service is using API port 8000.'
    }
    if (!$apiReady) {
        Write-Host "Loading demo checkpoints from $env:LGG_DEMO_CHECKPOINT_DIR"
        $apiJob = Start-Job -Name 'LGG-API' -ArgumentList $repo -ScriptBlock {
            param($root)
            Set-Location -LiteralPath $root
            & .\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
        }
        $jobs += $apiJob
    }

    $deadline = (Get-Date).AddMinutes(3)
    $dashboard = $null
    foreach ($port in @(3000, 3200, 3201, 3202)) {
        $candidate = "http://127.0.0.1:$port"
        $pageStatus = Test-DemoService $candidate
        if ('occupied' -eq $pageStatus -or ($pageStatus -eq $false -and !(Test-LocalPort $port))) {
            continue
        }

        $dashboardJob = $null
        if ($pageStatus -eq $false) {
            $dashboardJob = Start-Job -Name 'LGG-Dashboard' -ArgumentList $repo, $port -ScriptBlock {
                param($root, $dashboardPort)
                Set-Location -LiteralPath $root
                $env:LGG_DASHBOARD_LAUNCHER = '1'
                & npm.cmd --prefix frontend run dev -- --port $dashboardPort
            }
            $jobs += $dashboardJob
        }

        while ($true) {
            if ($apiJob -and $apiJob.State -notin @('NotStarted', 'Running')) {
                Receive-Job $apiJob -ErrorAction Continue | Out-Host
                throw "$($apiJob.Name) stopped during startup."
            }
            if ($dashboardJob -and $dashboardJob.State -notin @('NotStarted', 'Running')) {
                $output = Receive-Job $dashboardJob -ErrorAction Continue 2>&1
                if ($output -match '\bEADDRINUSE\b') {
                    Write-Host "Dashboard port $port is in use. Trying the next port."
                    Remove-Job $dashboardJob -Force
                    $jobs = @($jobs | Where-Object { $_ -ne $dashboardJob })
                    break
                }
                $output | Out-Host
                throw "$($dashboardJob.Name) stopped during startup."
            }
            if ($apiReady -eq $true -and $pageStatus -eq $true) {
                $dashboard = $candidate
                break
            }
            if ((Get-Date) -ge $deadline) {
                throw "Startup timed out. API ready: $apiReady. Dashboard status on port ${port}: $pageStatus."
            }
            Start-Sleep -Seconds 1
            if ($apiReady -eq $false) { $apiReady = Test-DemoService $health }
            if ('occupied' -eq $apiReady) { throw 'An unexpected service answered on API port 8000.' }
            if ($pageStatus -ne $true) { $pageStatus = Test-DemoService $candidate }
        }
        if ($dashboard) { break }
    }
    if (!$dashboard) { throw 'No dashboard port is available (3000, 3200, 3201, 3202).' }
    Write-Host "Opening $dashboard"
    Start-Process -FilePath $dashboard
    if ($jobs.Count) {
        Write-Host 'Keep this window open. Press Ctrl+C to stop the services started here.'
        $ended = Wait-Job -Job $jobs -Any
        Receive-Job $ended -ErrorAction Continue | Out-Host
        throw "$($ended.Name) stopped."
    }
} finally {
    foreach ($job in $jobs) { Remove-Job $job -Force }
}

@echo off
cd /d "%~dp0frontend" || exit /b 1
if not defined LGG_REPORT_ROOT set "LGG_REPORT_ROOT=%~dp0..\lgg-eval-optimism"
set "NEXT_TELEMETRY_DISABLED=1"
set "NODE_ENV=development"
set "LGG_DASHBOARD_LAUNCHER=1"
node start-local.cjs
if errorlevel 1 pause

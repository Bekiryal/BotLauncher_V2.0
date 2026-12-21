@echo off
setlocal
cd /d "%~dp0"

echo Laufende Bot-Launcher-Instanzen werden geschlossen ...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Close Bot Launcher.ps1"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 oder neuer wird benoetigt.
  where winget >nul 2>nul
  if errorlevel 1 (
    echo Bitte Node.js LTS von https://nodejs.org installieren und den Launcher erneut starten.
    pause
    exit /b 1
  )
  winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
  echo Falls Node.js gerade installiert wurde, starte diese Datei danach erneut.
  pause
  exit /b 1
)

node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 (
  echo Dieses Programm benoetigt Node.js 22 oder neuer. Bitte Node.js LTS aktualisieren.
  pause
  exit /b 1
)

if exist "node_modules\mineflayer\package.json" if exist "node_modules\prismarine-auth\package.json" goto dependencies_ready

  echo Erforderliche Komponenten werden einmalig eingerichtet ...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo Installation fehlgeschlagen. Pruefe deine Internetverbindung.
    pause
    exit /b 1
  )

:dependencies_ready

call npm start
if errorlevel 1 pause

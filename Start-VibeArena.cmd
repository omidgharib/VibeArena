@echo off
setlocal
cd /d "%~dp0"
set "PORT=43127"
where node.exe >nul 2>&1 || (
  echo Install Node.js 24 or newer first.
  pause
  exit /b 1
)
if not exist "node_modules\esbuild\package.json" (
  echo Run npm ci in this directory first.
  pause
  exit /b 1
)
echo Keep the VibeArena server window open while using the app.
node.exe server.mjs --open
if errorlevel 1 pause

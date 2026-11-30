@echo off
setlocal
cd /d "%~dp0"
where docker >nul 2>&1
if errorlevel 1 (
  echo Docker was not found. Install Docker Desktop with Compose and start it, then run this launcher again.
  goto failed
)
docker info >nul 2>&1
if errorlevel 1 (
  echo The Docker engine is unavailable. Open Docker Desktop, wait for its engine to start, then try again.
  goto failed
)
echo Starting Bhojan Bol. The first build downloads dependencies.
docker compose up --build --detach --wait
if errorlevel 1 (
  docker compose ps -a
  docker compose logs --tail 25 register
  echo If the port is already allocated, see the alternate port instructions in README.md.
  goto failed
)
set "REGISTER_PORT="
for /f "tokens=2 delims=:" %%P in ('docker compose port --index 1 --protocol tcp register 3000 ^| findstr /B "0.0.0.0:"') do set "REGISTER_PORT=%%P"
if not defined REGISTER_PORT (
  echo Docker started the app. Check the published address below.
  docker compose port register 3000
  goto failed
)
powershell -NoProfile -Command "$url='http://127.0.0.1:'+[int]$env:REGISTER_PORT; try { $page=Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 5; if (-not $page.Content.Contains('record-title')) { throw 'Unexpected response on the published port.' }; Write-Host ('Bhojan Bol is ready at '+$url); Start-Process $url } catch { Write-Host $_.Exception.Message; exit 1 }"
if errorlevel 1 goto failed
exit /b 0
:failed
pause
exit /b 1

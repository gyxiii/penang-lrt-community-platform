@echo off
setlocal
cd /d "%~dp0partb" || goto failed
where.exe node >nul 2>&1 || goto missing
node --experimental-sqlite --no-warnings -e "require('node:sqlite')" 2>nul || goto missing
set "HOST=127.0.0.1"
set "PORT=8100"
echo Open http://127.0.0.1:8100/ in your browser. Keep this window open. Press Ctrl+C to stop.
node --experimental-sqlite --no-warnings start-local.cjs
if errorlevel 1 goto failed
exit /b 0
:missing
echo Install Node.js 24 from https://nodejs.org/ and try again.
:failed
pause
exit /b 1

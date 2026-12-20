@echo off
setlocal
cd /d "%~dp0partb" || goto failed
where.exe node >nul 2>&1 || goto missing
where.exe npm.cmd >nul 2>&1 || goto missing
node --experimental-sqlite --no-warnings -e "require('node:sqlite')" 2>nul || goto missing
node -e "for(const name of ['qrcode','jsqr','pdfkit','@fontsource/noto-sans-sc/files/noto-sans-sc-chinese-simplified-400-normal.woff'])require.resolve(name)" >nul 2>&1
if errorlevel 1 (
  echo Installing the locked packages. Internet access is needed on the first run.
  call npm.cmd ci --ignore-scripts --no-fund --no-audit
  if errorlevel 1 goto failed
)
set "HOST=127.0.0.1"
set "PORT=8100"
echo Open http://127.0.0.1:8100/ in your browser. Keep this window open. Press Ctrl+C to stop.
node --experimental-sqlite --no-warnings start-local.cjs
if errorlevel 1 goto failed
exit /b 0
:missing
echo Install Node.js 24 with npm from https://nodejs.org/ and try again.
:failed
pause
exit /b 1

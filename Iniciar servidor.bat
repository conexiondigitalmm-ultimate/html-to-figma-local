@echo off
chcp 65001 >nul
title HTML to Figma - servidor local
cd /d "%~dp0server"

where node >nul 2>nul
if errorlevel 1 (
  echo X Falta Node.js. Instalalo desde https://nodejs.org y vuelve a abrir este archivo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Primera vez: instalando dependencias, puede tardar unos minutos...
  call npm install
  if errorlevel 1 ( echo X Fallo npm install. Revisa tu conexion a internet. & pause & exit /b 1 )
)

if not exist .chromium_ok if not exist .use_chrome (
  echo Descargando Chromium...
  call npx playwright install chromium
  if errorlevel 1 (
    echo No se pudo descargar Chromium; se usara tu Google Chrome instalado.
    echo chrome> .use_chrome
  ) else (
    echo ok> .chromium_ok
  )
)
if exist .use_chrome set H2F_CHANNEL=chrome

for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3939 " ^| findstr "LISTENING"') do taskkill /F /PID %%a >nul 2>nul

cls
echo ============================================
echo   HTML to Figma - servidor local
echo   Deja esta ventana ABIERTA mientras uses el plugin.
echo   Para detenerlo: Ctrl+C o cierra la ventana.
echo ============================================
echo.
node server.js
echo.
echo El servidor se detuvo.
pause

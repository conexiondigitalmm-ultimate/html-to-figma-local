#!/bin/bash
# Doble clic para iniciar el servidor de HTML to Figma (Mac).
# La primera vez instala todo automáticamente.
cd "$(dirname "$0")/server" || { echo "No encuentro la carpeta server"; read -p "Enter para salir"; exit 1; }
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
xattr -dr com.apple.quarantine .. 2>/dev/null

fail() { echo; echo "✖ $1"; read -p "Pulsa Enter para salir"; exit 1; }

command -v node >/dev/null 2>&1 || fail "Falta Node.js. Instálalo desde https://nodejs.org y vuelve a abrir este archivo."

if [ ! -d node_modules ]; then
  echo "Primera vez: instalando dependencias (puede tardar unos minutos)…"
  npm install || fail "Falló npm install. Revisa tu conexión a internet."
fi

if [ ! -f .chromium_ok ] && [ ! -f .use_chrome ]; then
  echo "Descargando Chromium…"
  if npx playwright install chromium; then
    touch .chromium_ok
  elif [ -d "/Applications/Google Chrome.app" ]; then
    echo "No se pudo descargar Chromium; se usará tu Google Chrome instalado."
    touch .use_chrome
  else
    fail "No se pudo descargar Chromium y no encontré Google Chrome instalado."
  fi
fi
[ -f .use_chrome ] && export H2F_CHANNEL=chrome

# Si había una instancia previa en el puerto, la cerramos automáticamente
P=${PORT:-3939}
OLD_PIDS=$(lsof -ti tcp:"$P" 2>/dev/null)
if [ -n "$OLD_PIDS" ]; then
  kill $OLD_PIDS 2>/dev/null
  sleep 0.5
fi

clear
echo "════════════════════════════════════════════"
echo "  HTML to Figma — servidor local"
echo "  Deja esta ventana ABIERTA mientras uses el plugin."
echo "  Para detenerlo: Ctrl+C o cierra la ventana."
echo "════════════════════════════════════════════"
echo
node server.js
echo
read -p "El servidor se detuvo. Pulsa Enter para cerrar."

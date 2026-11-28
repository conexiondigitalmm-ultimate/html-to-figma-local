# HTML to Figma (Local) — Sin límites

> **Creado por Conexión Digital MM**  
> Descarga libre · Código abierto para uso no comercial · **Prohibida su venta**

Importa cualquier página web directamente a **Figma Desktop** como capas editables (frames, textos, imágenes y SVGs) ejecutando todo en tu propia computadora, sin suscripciones ni límites de capturas.

---

## Estructura del proyecto

- `figma-plugin/` → Plugin para **Figma Desktop** (pestañas **Desde URL** y **Archivo .json**, idioma **ES/EN**, **modo oscuro/claro**, iconos lineales y progreso circular con `%`).
- `server/` → Servidor local en Node.js + Playwright que abre las webs, revela animaciones de scroll, captura iconos de fuentes web y devuelve el resultado al plugin.
- `extension/` → Extensión de Chrome v2.0 (alternativa ideal para páginas con inicio de sesión o selección de un elemento puntual, también con **ES/EN**, **modo oscuro/claro** y progreso circular).
- `Iniciar servidor.command` (Mac) / `Iniciar servidor.bat` (Windows) → Lanzadores de doble clic para el servidor local (liberan automáticamente el puerto `3939` si había una instancia previa).
- `PRD-MANUAL.md` y `MANUAL-HTML-to-Figma.pdf` → Manual completo y documento de producto (PRD).
- `LICENSE` → Licencia de uso no comercial.

---

## A. Importar pegando URLs desde Figma (recomendado)

### 1. Requisitos previos
- **Node.js** instalado ([nodejs.org](https://nodejs.org)).
- **Figma Desktop** (los plugins en desarrollo con servidor local requieren la app de escritorio).
- **Google Chrome** instalado (o conexión a internet la primera vez para descargar Chromium).

### 2. Iniciar el servidor local
- **macOS:** doble clic en `Iniciar servidor.command`.  
  - Si macOS lo bloquea por seguridad: clic derecho → **Abrir** → **Abrir**.
  - Si no ejecuta: abre Terminal en esta carpeta y corre `chmod +x "Iniciar servidor.command"`.
- **Windows:** doble clic en `Iniciar servidor.bat`.
- La primera vez instalará dependencias automáticamente. Cuando veas:
  ```text
  Servidor listo en http://localhost:3939
  ```
  **deja esa ventana abierta** mientras usas el plugin.

### 3. Cargar el plugin en Figma Desktop (una sola vez)
1. Abre **Figma Desktop**.
2. Menú **Plugins → Development → Import plugin from manifest…**
3. Selecciona `figma-plugin/manifest.json` *(asegúrate de elegir el de `figma-plugin/`, no el de `extension/`)*.

### 4. Usar el plugin
1. Abre **Plugins → Development → HTML to Figma (local)**.
2. Verifica que arriba a la derecha diga **`servidor conectado`**.
3. En la pestaña **Desde URL**: pega una o varias URLs (una por línea), elige viewports y tema (Claro / Oscuro), y pulsa **Importar**.

### Variables de entorno útiles (opcional)
- `H2F_CHANNEL=chrome` → Usa tu Google Chrome instalado en lugar del Chromium de Playwright.
- `HEADFUL=1` → Muestra la ventana del navegador (útil si alguna web bloquea navegadores sin ventana).
- `PORT=3939` → Si cambias el puerto, actualiza también `devAllowedDomains` en `figma-plugin/manifest.json` y `SERVER` en `figma-plugin/ui.html`.

---

## B. Extensión de Chrome (para páginas con login o intranets)

1. Abre `chrome://extensions`, activa **Modo de desarrollador** y haz clic en **Cargar descomprimida**.
2. Selecciona la carpeta `extension/`.
3. En la web que quieres capturar, abre el icono de la extensión, elige viewports/tema y pulsa **Capturar página completa** o **Capturar selección** (descargará un `.json`).
4. En el plugin de Figma, ve a la pestaña **Archivo .json**, carga el archivo y pulsa **Importar a Figma**.

---

## Límites conocidos

### Límites técnicos
- **CSS no soportado en esta versión:** pseudo-elementos `::before` / `::after` decorativos o de texto *(los **iconos de fuentes web** como Font Awesome, Flaticon, ElementsKit o Elementor Icons en `::before`/`::after` **sí se capturan** automáticamente como PNG transparente a 3×)*, transformaciones (`rotate`, `scale`, `skew`), `filter` / `backdrop-filter`, `mix-blend-mode`, `text-shadow` y `background-clip: text`.
- **Estructura de capas:** se importa con **posicionamiento absoluto** fiel al píxel (Auto Layout aún no está implementado).
- **Fuentes tipográficas:** si la web usa una fuente que no está instalada en tu equipo/Figma, el plugin la sustituye automáticamente por **Inter** y te avisa al finalizar.
- **SVGs externos:** etiquetas `<use href>` que apunten a sprites externos no se resuelven.
- **Protecciones anti-bot (Cloudflare, CAPTCHA, etc.):** pueden bloquear al servidor local en modo headless. En esos casos usa `HEADFUL=1` o captura la página desde tu navegador con la extensión de Chrome (Opción B).
- **Páginas con inicio de sesión:** el servidor local abre una sesión limpia sin tus cookies; para páginas privadas usa la extensión de Chrome (Opción B).
- **Privacidad y seguridad:** el servidor solo escucha en `127.0.0.1` (tu propia máquina) y rechaza peticiones provenientes de sitios web externos. Si abres `http://localhost:3939` en el navegador verás una página confirmando que el servidor está activo.

### Límites de licencia y uso
- **Descarga libre y código abierto** para uso personal, educativo y aprendizaje.
- **Prohibida su venta**, reventa o redistribución comercial como producto o servicio de pago.
- Debe conservarse el crédito de autoría: **Creado por Conexión Digital MM**.

Ver detalles completos en [PRD-MANUAL.md](PRD-MANUAL.md) y [LICENSE](LICENSE).

---

**Creado por Conexión Digital MM**

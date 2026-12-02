# HTML to Figma (Local) — Sin límites

> **Creado por Conexión Digital MM**  
> **Versión:** 2.2 · Descarga libre · Código abierto para uso no comercial · **Prohibida su venta**

Importa cualquier página web, archivo local (`.html`, `.mhtml`, `.zip` / Google Stitch, `.json`) o código HTML/CSS en vivo directamente a **Figma Desktop** como capas editables con **Auto Layout**, estilos locales y texto enriquecido — y conecta tu canvas con **agentes de IA vía MCP** o mediante la **API REST local**, ejecutando todo 100% en tu computadora, sin suscripciones ni límites.

---

## Las 5 pestañas del plugin de Figma

1. **`Web`** — Pega una o varias URLs (una por línea), elige viewports (`1920` por defecto, `1440`, `1024`, `768`, `390`), tema (`Claro` / `Oscuro`), cierre automático de cookies e importa directo al canvas.
2. **`Archivo`** — Arrastra o selecciona archivos locales en formato:
   - `.html` / `.htm`
   - `.mhtml` / `.mht`
   - `.zip` (web completa o exportaciones de **Google Stitch**)
   - `.json` (capturas de la extensión de Chrome, o pegando el JSON directamente)
3. **`Editor`** — Editor integrado dentro del plugin con campos separados de **HTML** y **CSS** (opcional) y botón **Crear en Figma** para prototipar o pegar código y convertirlo al instante en capas editables.
4. **`MCP`** — Conecta Figma Desktop con tu asistente de IA para crear, inspeccionar y editar diseños en vivo:
   - Estado de conexión en tiempo real + registro de actividad.
   - Asistente **"Conectar a tu IA"** con configuración lista para copiar para **Antigravity**, **Claude Desktop**, **ChatGPT (Custom GPT Actions)**, **Cursor**, **VS Code**, **Windsurf**, **Cline**, **Continue**, **Zed**, **Roo Code**, **Claude Code**, **Codex CLI** y clientes MCP genéricos.
   - **6 herramientas MCP:** `check_figma_status`, `import_html_to_figma`, `import_url_to_figma`, `list_figma_frames`, `get_frame_texts` y `edit_figma_nodes`.
5. **`API`** — **API Local para Desarrolladores** lista para usar desde scripts, automatizaciones, ChatGPT Actions o cualquier app:
   - `POST http://localhost:3939/api/send-to-figma` — envía HTML, CSS o URLs directo al canvas abierto.
   - `POST http://localhost:3939/mcp` — endpoint JSON-RPC MCP sobre HTTP.
   - `GET http://localhost:3939/openapi.json` — esquema OpenAPI listo para importar en ChatGPT Actions u otras herramientas.
   - Incluye ejemplo **cURL** con botón de copiado en un clic.

### Configuración de importación y mapeo de fuentes
- **Opciones (icono de engranaje):** **Usar Auto Layout** (con verificación de fidelidad al píxel), **Crear estilos locales**, **Usar estilos locales existentes**, **Imágenes en alta resolución** (`2x` / hasta `4096px`), **Agregar hipervínculos** (`<a href>`) y **Nombres de capas HTML**.
- **Mapeo de fuentes faltantes:** al terminar una importación, si alguna tipografía no está instalada en tu equipo, el plugin te permite sustituirla por cualquier fuente disponible en Figma con un clic.

---

## Estructura del proyecto

- `figma-plugin/` → Plugin para **Figma Desktop** (pestañas **Web**, **Archivo**, **Editor**, **MCP** y **API**, idioma **ES/EN**, **modo oscuro/claro**, Auto Layout, estilos locales, mapeo de fuentes y progreso circular con `%`).
- `server/` → Servidor local en Node.js + Playwright (`server.js`), extractor DOM (`capture.js`) y puente MCP stdio (`mcp.js`).
- `extension/` → Extensión de Chrome v2.0 (ideal para páginas con inicio de sesión o selección de un elemento puntual, con **ES/EN**, **modo oscuro/claro** y progreso circular).
- `Iniciar servidor.command` (Mac) / `Iniciar servidor.bat` (Windows) → Lanzadores de doble clic para el servidor local (liberan automáticamente el puerto `3939` si había una instancia previa).
- `PRD-MANUAL.md` y `MANUAL-HTML-to-Figma.pdf` → Manual completo y documento de producto (PRD).
- `LICENSE` → Licencia de uso no comercial.

---

## A. Instalación y uso rápido

### 1. Requisitos previos
- **Node.js** 18+ instalado ([nodejs.org](https://nodejs.org)).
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
  **deja esa ventana abierta** mientras usas el plugin, el servidor MCP o la API local.

### 3. Cargar el plugin en Figma Desktop (una sola vez)
1. Abre **Figma Desktop**.
2. Menú **Plugins → Development → Import plugin from manifest…**
3. Selecciona `figma-plugin/manifest.json` *(asegúrate de elegir el de `figma-plugin/`, no el de `extension/`)*.

### Variables de entorno útiles (opcional)
- `H2F_CHANNEL=chrome` → Usa tu Google Chrome instalado en lugar del Chromium de Playwright.
- `HEADFUL=1` → Muestra la ventana del navegador (útil si alguna web bloquea navegadores sin ventana).
- `PORT=3939` → Si cambias el puerto, actualiza también `devAllowedDomains` en `figma-plugin/manifest.json` y `SERVER` en `figma-plugin/ui.html`.
- `H2F_SERVER_URL=http://127.0.0.1:3939` → URL usada por `server/mcp.js` para comunicarse con el servidor local.

---

## B. Conectar con Agentes IA vía MCP

1. Mantén activo el servidor local y abierto el plugin **HTML to Figma (local)** en Figma Desktop.
2. En la pestaña **MCP** del plugin pulsa **Conectar a tu IA**, elige tu cliente y copia la configuración, o agrega manualmente en `mcp_config.json`:

```json
{
  "mcpServers": {
    "html-to-figma": {
      "command": "node",
      "args": [
        "/RUTA/COMPLETA/A/html-to-figma-local/server/mcp.js"
      ]
    }
  }
}
```

---

## C. Uso de la API REST local (pestaña API)

Con el servidor local y el plugin abiertos en Figma Desktop, puedes enviar diseños desde cualquier script o automatización:

```bash
curl -X POST http://localhost:3939/api/send-to-figma \
  -H "Content-Type: application/json" \
  -d '{"title":"Hero","viewport":1920,"html":"<section style=\"padding:48px;background:#0f172a;color:#fff\"><h1>Hola Figma</h1></section>"}'
```

Endpoints disponibles:
- `POST http://localhost:3939/api/send-to-figma`
- `POST http://localhost:3939/mcp`
- `GET http://localhost:3939/openapi.json`

---

## D. Extensión de Chrome (para páginas con login o intranets)

1. Abre `chrome://extensions`, activa **Modo de desarrollador** y haz clic en **Cargar descomprimida**.
2. Selecciona la carpeta `extension/`.
3. En la web que quieres capturar, abre el icono de la extensión, elige viewports/tema y pulsa **Capturar página completa** o **Capturar selección** (descargará un `.json`).
4. En el plugin de Figma, ve a la pestaña **Archivo**, carga el `.json` y pulsa **Importar a Figma**.

---

## Límites conocidos

### Límites técnicos
- **CSS parcialmente soportado:** los **iconos de fuentes web** en `::before`/`::after` (Font Awesome, Flaticon, ElementsKit, Elementor Icons) se capturan automáticamente como PNG transparente a 3×, y se soportan `-webkit-text-fill-color` y `-webkit-text-stroke`; aún no se soportan transformaciones complejas (`rotate`, `scale`, `skew`), `filter` / `backdrop-filter`, `mix-blend-mode` ni `text-shadow`.
- **Auto Layout:** se aplica automáticamente en contenedores Flexbox; si un contenedor presenta riesgo de desplazamiento respecto al diseño original, el plugin mantiene posicionamiento absoluto fiel al píxel.
- **Fuentes tipográficas:** si la web usa una fuente no instalada en tu equipo/Figma, el plugin la sustituye por **Inter** y abre el panel de **mapeo de fuentes** al finalizar.
- **SVGs externos:** etiquetas `<use href>` que apunten a sprites externos no se resuelven.
- **Protecciones anti-bot (Cloudflare, CAPTCHA, etc.):** usa `HEADFUL=1` o la extensión de Chrome (Opción D).
- **Privacidad y seguridad:** el servidor solo escucha en `127.0.0.1` (tu propia máquina) y rechaza peticiones provenientes de sitios web externos.

### Límites de licencia y uso
- **Descarga libre y código abierto** para uso personal, educativo y aprendizaje.
- **Prohibida su venta**, reventa o redistribución comercial como producto o servicio de pago.
- Debe conservarse el crédito de autoría: **Creado por Conexión Digital MM**.

Ver detalles completos en [PRD-MANUAL.md](PRD-MANUAL.md) y [LICENSE](LICENSE).

---

**Creado por Conexión Digital MM**

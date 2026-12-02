# HTML to Figma (Local) — Sin límites

> **Creado por Conexión Digital MM**  
> **Versión:** 2.2 · Descarga libre · Código abierto para uso no comercial · **Prohibida su venta**

Importa cualquier página web, archivo HTML/ZIP o código en vivo directamente a **Figma Desktop** como capas editables con **Auto Layout**, estilos locales y texto enriquecido — y conecta tu canvas de Figma con **agentes de IA mediante MCP** para generar, inspeccionar y editar diseños en tiempo real, ejecutando todo 100% en tu propia computadora, sin suscripciones ni límites.

---

## Novedades recientes (v2.1 – v2.2)

- **Servidor MCP para Agentes IA (`server/mcp.js`):** conecta Claude Desktop, Antigravity, Cursor u otros clientes MCP directamente con Figma Desktop para:
  - `check_figma_status` — verificar conexión entre el servidor local y el plugin en Figma.
  - `import_html_to_figma` — renderizar código HTML/CSS e importarlo como capas editables.
  - `import_url_to_figma` — capturar cualquier URL e importarla al canvas abierto.
  - `list_figma_frames` — listar los frames y secciones existentes en la página actual de Figma.
  - `get_frame_texts` — leer todas las capas de texto de un frame para inspeccionarlas o traducirlas.
  - `edit_figma_nodes` — editar nodos directamente en Figma (reemplazar textos conservando fuentes/estilos, cambiar colores de relleno o texto, tamaño, posición, opacidad, visibilidad, renombrar o eliminar capas).
- **Auto Layout con verificación de fidelidad al píxel:** convierte contenedores Flexbox a Auto Layout de Figma y revierte automáticamente cualquier caso donde elementos centrados o con márgenes se desplacen.
- **Nuevas pestañas en el plugin:** **Desde URL**, **Archivo** (`.json`, `.html`, `.zip`), **Editor HTML/CSS** en vivo y **MCP / API**.
- **Estilos locales, enlaces y mapeo de fuentes:** creación/reutilización de estilos de color y texto, hipervínculos nativos y asistente de reemplazo de fuentes faltantes al finalizar la importación.
- **Motor de captura mejorado:** textos inline con rangos mixtos (`runs`), caché de imágenes, soporte de `-webkit-text-fill-color` y `-webkit-text-stroke`, corrección de fallbacks de `background-image`, recorte (`clipping`) preciso y **viewport por defecto en `1920px`** (escritorio).

---

## Estructura del proyecto

- `figma-plugin/` → Plugin para **Figma Desktop** (pestañas **Desde URL**, **Archivo**, **Editor**, **MCP / API**, idioma **ES/EN**, **modo oscuro/claro**, Auto Layout, mapeo de fuentes y progreso circular con `%`).
- `server/` → Servidor local en Node.js + Playwright (`server.js`), extractor DOM (`capture.js`) y puente MCP stdio (`mcp.js`).
- `extension/` → Extensión de Chrome v2.0 (alternativa ideal para páginas con inicio de sesión o selección de un elemento puntual, con **ES/EN**, **modo oscuro/claro** y progreso circular).
- `Iniciar servidor.command` (Mac) / `Iniciar servidor.bat` (Windows) → Lanzadores de doble clic para el servidor local (liberan automáticamente el puerto `3939` si había una instancia previa).
- `PRD-MANUAL.md` y `MANUAL-HTML-to-Figma.pdf` → Manual completo y documento de producto (PRD).
- `LICENSE` → Licencia de uso no comercial.

---

## A. Importar desde Figma Desktop (recomendado)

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
  **deja esa ventana abierta** mientras usas el plugin o el servidor MCP.

### 3. Cargar el plugin en Figma Desktop (una sola vez)
1. Abre **Figma Desktop**.
2. Menú **Plugins → Development → Import plugin from manifest…**
3. Selecciona `figma-plugin/manifest.json` *(asegúrate de elegir el de `figma-plugin/`, no el de `extension/`)*.

### 4. Usar el plugin
1. Abre **Plugins → Development → HTML to Figma (local)**.
2. Verifica que arriba a la derecha diga **`servidor conectado`**.
3. Elige el modo que necesites:
   - **Desde URL:** pega una o varias URLs (una por línea), elige viewports (`1920` por defecto, `1440`, `1024`, `768`, `390`), tema (Claro / Oscuro) y pulsa **Importar**.
   - **Archivo:** importa archivos `.json` (de la extensión), `.html` o `.zip` con sitios completos.
   - **Editor:** pega código HTML + CSS directamente y envíalo al canvas.
   - **MCP / API:** consulta el estado de conexión con agentes IA y copia la configuración lista para pegar.

### Variables de entorno útiles (opcional)
- `H2F_CHANNEL=chrome` → Usa tu Google Chrome instalado en lugar del Chromium de Playwright.
- `HEADFUL=1` → Muestra la ventana del navegador (útil si alguna web bloquea navegadores sin ventana).
- `PORT=3939` → Si cambias el puerto, actualiza también `devAllowedDomains` en `figma-plugin/manifest.json` y `SERVER` en `figma-plugin/ui.html`.
- `H2F_SERVER_URL=http://127.0.0.1:3939` → URL usada por `server/mcp.js` para comunicarse con el servidor local.

---

## B. Conectar con Agentes IA vía MCP (Antigravity, Claude Desktop, Cursor)

1. Inicia el servidor local (`Iniciar servidor.command` / `Iniciar servidor.bat`) y deja abierto el plugin **HTML to Figma (local)** en Figma Desktop.
2. Agrega el servidor a tu `mcp_config.json` (ajustando la ruta real a `server/mcp.js`):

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

3. Desde tu asistente IA ya podrás pedirle:
   - Importar páginas web o crear secciones/componentes HTML + CSS directo en Figma.
   - Listar frames de la página actual (`list_figma_frames`).
   - Leer textos de cualquier frame para revisarlos o traducirlos (`get_frame_texts`).
   - Editar textos, colores, tamaños, posiciones, visibilidad o eliminar capas en vivo (`edit_figma_nodes`).

---

## C. Extensión de Chrome (para páginas con login o intranets)

1. Abre `chrome://extensions`, activa **Modo de desarrollador** y haz clic en **Cargar descomprimida**.
2. Selecciona la carpeta `extension/`.
3. En la web que quieres capturar, abre el icono de la extensión, elige viewports/tema y pulsa **Capturar página completa** o **Capturar selección** (descargará un `.json`).
4. En el plugin de Figma, ve a la pestaña **Archivo**, carga el `.json` y pulsa **Importar a Figma**.

---

## Límites conocidos

### Límites técnicos
- **CSS parcialmente soportado:** los **iconos de fuentes web** en `::before`/`::after` (Font Awesome, Flaticon, ElementsKit, Elementor Icons) se capturan automáticamente como PNG transparente a 3×, y ya se soportan `-webkit-text-fill-color` y `-webkit-text-stroke`; aún no se soportan transformaciones complejas (`rotate`, `scale`, `skew`), `filter` / `backdrop-filter`, `mix-blend-mode` ni `text-shadow`.
- **Auto Layout:** se aplica automáticamente en contenedores Flexbox; si un contenedor presenta riesgo de desplazamiento respecto al diseño original, el plugin mantiene posicionamiento absoluto fiel al píxel.
- **Fuentes tipográficas:** si la web usa una fuente no instalada en tu equipo/Figma, el plugin la sustituye por **Inter**, te indica cuáles faltaron y ofrece mapeo/reemplazo de fuentes.
- **SVGs externos:** etiquetas `<use href>` que apunten a sprites externos no se resuelven.
- **Protecciones anti-bot (Cloudflare, CAPTCHA, etc.):** pueden bloquear al servidor local en modo headless. Usa `HEADFUL=1` o la extensión de Chrome (Opción C).
- **Páginas con inicio de sesión:** para páginas privadas usa la extensión de Chrome (Opción C).
- **Privacidad y seguridad:** el servidor solo escucha en `127.0.0.1` (tu propia máquina) y rechaza peticiones provenientes de sitios web externos.

### Límites de licencia y uso
- **Descarga libre y código abierto** para uso personal, educativo y aprendizaje.
- **Prohibida su venta**, reventa o redistribución comercial como producto o servicio de pago.
- Debe conservarse el crédito de autoría: **Creado por Conexión Digital MM**.

Ver detalles completos en [PRD-MANUAL.md](PRD-MANUAL.md) y [LICENSE](LICENSE).

---

**Creado por Conexión Digital MM**

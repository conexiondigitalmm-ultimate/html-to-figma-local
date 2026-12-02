# PRD y Manual de Usuario — HTML to Figma (Local)

**Autor:** Conexión Digital MM  
**Versión:** 2.2 (Web + Archivo + Editor HTML/CSS + MCP + API REST + Auto Layout + Extensión Chrome)  
**Licencia:** Descarga libre · Código abierto para uso no comercial (**Prohibida su venta**)

---

## 1. Visión del producto

**HTML to Figma (Local)** permite convertir páginas web reales, archivos locales (`.html`, `.mhtml`, `.zip` / Google Stitch, `.json`) y código HTML/CSS en capas editables dentro de **Figma Desktop** (frames con Auto Layout, textos con rangos mixtos, estilos locales, imágenes, gradientes, bordes, sombras y SVGs), y además conecta el canvas de Figma con **agentes de IA mediante MCP** y scripts externos mediante una **API REST local** — todo 100% en tu máquina, sin límites ni suscripciones.

### Objetivos principales
- Reunir en un solo plugin 5 flujos de trabajo: **Web**, **Archivo**, **Editor**, **MCP** y **API**.
- Convertir contenedores Flexbox a **Auto Layout** preservando fidelidad visual al píxel.
- Conectar Figma Desktop con clientes **MCP** (Antigravity, Claude Desktop, Cursor, VS Code, Windsurf, Cline, Continue, Zed, Roo Code, Claude Code, Codex CLI, ChatGPT Actions) para importar diseños y **leer o editar nodos existentes en vivo**.
- Exponer una **API REST local** (`POST /api/send-to-figma`, `POST /mcp`, `GET /openapi.json`) para automatizaciones y scripts propios.
- Mantener la alternativa de **extensión de Chrome** para capturar sitios con inicio de sesión, intranets o elementos puntuales.
- Soportar múltiples viewports (`1920` por defecto, `1440`, `1024`, `768`, `390`) y temas (`light` / `dark`) en una sola ejecución.
- Garantizar privacidad local: el servidor solo escucha en `127.0.0.1` y nunca envía capturas a terceros.

---

## 2. Arquitectura del sistema

Un plugin de Figma corre en un entorno aislado (*sandbox*) y no puede renderizar sitios externos ni abrir sockets locales por sí solo. El sistema se organiza en cuatro módulos coordinados:

```mermaid
flowchart LR
    AI[Agente IA / Cliente MCP / Scripts API] -- "stdio MCP o HTTP REST" --> S[Servidor Local<br/>server/server.js + server/mcp.js]
    U[Usuario en Figma Desktop] --> P[Plugin Figma<br/>Web · Archivo · Editor · MCP · API]
    P -- "HTTP localhost:3939<br/>/capture, /capture-html, /capture-zip, /jobs, /commands" --> S
    S --> PW[Playwright / Chrome<br/>server/capture.js]
    PW -- "JSON (frames + imágenes base64)" --> S
    S --> P
    P -- "API de Figma" --> C[Lienzo de Figma<br/>Capas editables + Auto Layout]
    E[Extensión Chrome<br/>extension/] -- "Descarga .json" --> P
```

### Componentes
1. **`figma-plugin/` (Plugin de Figma Desktop)**
   - `manifest.json`: declara el plugin y habilita `devAllowedDomains: ["http://localhost:3939"]`.
   - `ui.html`: interfaz (`460 × 710 px`) con selector de idioma **ES / EN**, **modo oscuro / claro**, iconos lineales SVG, indicador de estado del servidor en tiempo real (`/ping`), **5 pestañas principales (`Web`, `Archivo`, `Editor`, `MCP`, `API`)**, modal de **Configuración de importación**, modal de **Mapeo de fuentes faltantes**, asistente **Conectar a tu IA** y progreso circular con `%`.
   - `code.js`:
     - Traduce el JSON recibido a nodos nativos de Figma (`FrameNode`, `TextNode`, `createNodeFromSvg`, `createImage`).
     - Aplica **Auto Layout** en contenedores Flexbox con verificación de desplazamiento (*pixel-fidelity drift check*) para no mover elementos centrados o con márgenes.
     - Soporta **textos inline con rangos mixtos (`runs`)**, creación/reutilización de **estilos locales** de color y texto, hipervínculos nativos y **reemplazo de fuentes faltantes**.
     - Ejecuta comandos en vivo sobre el canvas actual (`list_frames`, `get_texts`, `edit_nodes`) enviados desde el servidor MCP.
2. **`server/` (Servidor Local Node.js + Playwright + MCP + API)**
   - `server.js`: servidor HTTP local en `127.0.0.1:3939` con validación de origen (`Origin`), página de estado en `GET /`, endpoints para captura de URLs (`/capture`), HTML (`/capture-html`), ZIP (`/capture-zip`), **API REST** (`/api/send-to-figma`, `/openapi.json`), cola de trabajos y comandos MCP (`/mcp`, `/jobs`, `/commands`), recarga dinámica de `capture.js`, cierre automático de banners de cookies y caché/descarga de imágenes desde Node.
   - `capture.js`: script inyectado que realiza scroll completo, revela animaciones de scroll (`.elementor-invisible`, `[data-aos]`, `.wow`, Web Animations), fuerza imágenes `lazy`, propaga `z-index`, rasteriza iconos de fuentes web (`::before`/`::after`) a PNG 3× transparente, soporta `-webkit-text-fill-color`, `-webkit-text-stroke`, clipping, textos inline y extrae DOM + `Shadow DOM` + imágenes (hasta 4096 px).
   - `mcp.js`: servidor MCP por `stdio` compatible con Antigravity, Claude Desktop, Cursor y cualquier cliente MCP estándar.
3. **`extension/` (Extensión de Chrome v2.0 — Manifest V3)**
   - Permite capturar páginas que requieren autenticación o un elemento puntual con selector visual, exportando un `.json` compatible con la pestaña **Archivo** del plugin de Figma.

---

## 3. Manual de instalación y uso

### Requisitos
- **Node.js** (versión 18 o superior) instalado desde [nodejs.org](https://nodejs.org).
- **Figma Desktop** (no funciona en Figma Web por las restricciones de plugins en desarrollo).
- **Google Chrome** instalado (recomendado) o conexión a internet para descargar Chromium la primera vez.

### Paso 1 — Iniciar el servidor local
- **En macOS:**
  1. Haz doble clic en `Iniciar servidor.command`.
  2. Si macOS muestra un aviso de seguridad: haz clic derecho → **Abrir** → **Abrir**.
  3. Espera a ver el mensaje `Servidor listo en http://localhost:3939` y **mantén esa ventana abierta**.
- **En Windows:**
  1. Haz doble clic en `Iniciar servidor.bat`.
  2. Espera a ver `Servidor listo en http://localhost:3939` y **mantén esa ventana abierta**.

### Paso 2 — Instalar el plugin en Figma Desktop (una sola vez)
1. Abre **Figma Desktop**.
2. Ve al menú **Plugins → Development → Import plugin from manifest…**
3. Selecciona el archivo `figma-plugin/manifest.json`.
   *(Si actualizaste el proyecto desde GitHub, recarga el plugin en Figma).*

### Paso 3 — Uso de las 5 pestañas del plugin

Abre **Plugins → Development → HTML to Figma (local)** y confirma que arriba a la derecha muestre **`servidor conectado`** en verde:

#### 1. Pestaña `Web`
- Pega una o más URLs (una por línea).
- Elige los **Viewports** (`1920` seleccionado por defecto; también `1440`, `1024`, `768`, `390`) y el **Tema** (`Claro` y/o `Oscuro`).
- Activa o desactiva **Cerrar banners de cookies** y pulsa **Importar**.

#### 2. Pestaña `Archivo`
- Arrastra o selecciona archivos locales en cualquiera de estos formatos:
  - **`.html` / `.htm`** (páginas locales)
  - **`.mhtml` / `.mht`** (páginas guardadas completas desde el navegador)
  - **`.zip`** (sitios completos o exportaciones de **Google Stitch**)
  - **`.json`** (capturas locales de la extensión de Chrome, o pegando el JSON en el campo inferior)
- Pulsa **Importar a Figma**.

#### 3. Pestaña `Editor`
- Escribe o pega tu código en el bloque **HTML** y, si lo necesitas, agrega estilos en el bloque **CSS** (opcional).
- Selecciona el viewport y tema deseado en el panel inferior.
- Pulsa **Crear en Figma** para renderizar el código e insertarlo directamente como capas editables con Auto Layout.

#### 4. Pestaña `MCP`
- Muestra el estado de conexión en tiempo real con el servidor local y un registro de las solicitudes entrantes de tu IA.
- Pulsa **Conectar a tu IA** para abrir el selector con configuración lista para copiar para **13 clientes**:
  - **Apps de IA / Desktop:** Antigravity, Claude Desktop, ChatGPT (Custom GPT Actions)
  - **Editores e IDEs:** Cursor, VS Code, Windsurf, Cline, Continue, Zed, Roo Code
  - **Herramientas CLI y otros:** Claude Code, Codex CLI, Cliente MCP genérico
- Configuración estándar para `mcp_config.json`:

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

- **Herramientas MCP disponibles:**

| Herramienta | Descripción |
|---|---|
| `check_figma_status` | Verifica que el servidor local y el plugin en Figma Desktop estén conectados. |
| `import_html_to_figma` | Renderiza código HTML + CSS y lo envía como frame editable con Auto Layout al canvas abierto. |
| `import_url_to_figma` | Captura una URL pública y la importa al canvas abierto en el viewport/tema indicado. |
| `list_figma_frames` | Lista los frames y secciones existentes en la página actual de Figma (nombre, ID, tamaño y selección). |
| `get_frame_texts` | Lee las capas de texto dentro de un frame (por nombre, ID o selección) con búsqueda opcional. |
| `edit_figma_nodes` | Edita capas existentes en Figma: reemplaza textos (conservando fuentes/estilos), cambia colores (`fillHex` / `textColorHex`), tamaño, posición, opacidad, visibilidad, nombre o elimina nodos. |

#### 5. Pestaña `API`
- Expone la **API Local para Desarrolladores** para enviar HTML, CSS o URLs directo al canvas abierto desde scripts, webhooks locales, ChatGPT Actions o cualquier aplicación:

| Método | Endpoint | Uso |
|---|---|---|
| `POST` | `http://localhost:3939/api/send-to-figma` | Renderiza HTML/CSS o una URL y lo envía a la cola del plugin en Figma. |
| `POST` | `http://localhost:3939/mcp` | Endpoint JSON-RPC MCP sobre HTTP. |
| `GET` | `http://localhost:3939/openapi.json` | Especificación OpenAPI lista para importar en ChatGPT Actions u otros clientes. |

- Ejemplo rápido (también disponible con el botón **Copiar ejemplo cURL** dentro de la pestaña):

```bash
curl -X POST http://localhost:3939/api/send-to-figma \
  -H "Content-Type: application/json" \
  -d '{"title":"Hero","viewport":1920,"html":"<section style=\"padding:48px;background:#0f172a;color:#fff\"><h1>Hola Figma</h1></section>"}'
```

### Paso 4 — Configuración de importación y Mapeo de fuentes
- Pulsa el icono de **Configuración** (engranaje arriba a la derecha o enlace inferior) para ajustar:
  - **Usar Auto Layout** (convierte contenedores Flexbox en Auto Layout)
  - **Crear estilos locales** (genera estilos de color y texto en el archivo)
  - **Usar estilos locales existentes** (vincula colores y textos a estilos ya creados)
  - **Imágenes en alta resolución** (captura a 2× / hasta 4096 px)
  - **Agregar hipervínculos** (conserva `<a href>` en los textos)
  - **Nombres de capas HTML** (`div.hero` o nombres limpios)
- Al finalizar una importación, si faltan tipografías en tu equipo, el modal de **Importación completada** muestra el panel **Mapeo de fuentes faltantes** para reemplazarlas en bloque con fuentes disponibles en Figma.

### Paso 5 — Usar la extensión de Chrome (páginas con login o selección puntual)
1. Abre `chrome://extensions` en Google Chrome y activa **Modo de desarrollador**.
2. Haz clic en **Cargar descomprimida** y elige la carpeta `extension/`.
3. Navega a la página que quieras capturar, abre el icono de la extensión y elige **Capturar página completa** o **Capturar selección** (pulsa `Esc` para cancelar).
4. En el plugin de Figma, abre la pestaña **Archivo**, selecciona el `.json` descargado y pulsa **Importar a Figma**.

---

## 4. Solución de problemas frecuentes

| Problema | Causa probable | Solución |
|---|---|---|
| El plugin dice **`servidor apagado`** | No se ha iniciado el servidor o se cerró la ventana de Terminal. | Abre `Iniciar servidor.command` (Mac) o `Iniciar servidor.bat` (Windows) y déjalo abierto. |
| MCP o API indica que el plugin no está conectado | El servidor está corriendo, pero el plugin no está abierto en Figma Desktop. | Abre o recarga **Plugins → Development → HTML to Figma (local)** en Figma Desktop. |
| Figma bloquea la petición a `localhost:3939` | Estás usando un `manifest.json` antiguo. | Elimina el plugin en *Plugins → Development* y vuelve a importar `figma-plugin/manifest.json`. |
| Una web devuelve error o página de verificación | Protección anti-bot (ej. Cloudflare) bloqueando el modo sin ventana. | Ejecuta el servidor en Terminal con `HEADFUL=1 node server.js` o usa la extensión de Chrome. |
| La página aparece pidiendo iniciar sesión | El servidor local abre una sesión limpia sin tus cookies. | Usa la **Extensión de Chrome** estando logueado y carga el `.json` en la pestaña **Archivo**. |
| Las tipografías se ven distintas en Figma | La fuente de la web no está instalada en tu sistema/Figma. | Usa el panel **Mapeo de fuentes faltantes** al finalizar la importación o instala la fuente en tu equipo. |

---

## 5. Límites del producto

### Límites técnicos actuales
1. **Propiedades CSS parcialmente soportadas:** los **iconos de fuentes web** (`::before`/`::after` de Font Awesome, Flaticon, ElementsKit, Elementor Icons) se capturan automáticamente como PNG transparente a 3×, y se soportan `-webkit-text-fill-color` y `-webkit-text-stroke`; aún no se soportan `transform` complejos (`rotate`, `scale`, `skew`), `filter` / `backdrop-filter`, `mix-blend-mode` ni `text-shadow`.
2. **Auto Layout conservador:** cuando un contenedor Flexbox tiene hijos superpuestos o elementos centrados/con márgenes que se desplazarían al aplicar Auto Layout, el plugin conserva el posicionamiento absoluto original para preservar fidelidad visual.
3. **SVGs con referencias externas:** `<use href="...">` que apunten a archivos externos no se resuelven.
4. **Bordes multicolores por lado:** Figma solo permite un color de trazo por frame; aunque sí se respetan grosores individuales por lado, se usa un único color de borde.
5. **Imágenes muy grandes:** Figma limita las imágenes a `4096 × 4096 px`; el extractor redimensiona automáticamente cualquier imagen mayor a ese límite.
6. **Sitios con protecciones anti-bot estrictas o CAPTCHAs:** no se evaden protecciones de seguridad; para esos sitios se debe usar la captura manual con la extensión de Chrome.

### Límites de licencia y uso (Importante)
- **Descarga libre y código abierto:** cualquiera puede descargar, estudiar, usar y modificar el proyecto sin costo.
- **Uso estrictamente NO comercial:** **está prohibido vender**, revender, sublicenciar o comercializar este software (ni como plugin de pago ni como servicio SaaS).
- **Atribución obligatoria:** cualquier copia, bifurcación (*fork*) o distribución debe conservar visible el crédito **"Creado por Conexión Digital MM"** y la licencia original ([LICENSE](LICENSE)).

---

## 6. Roadmap sugerido (futuras mejoras)
- Creación directa de **Components** y variantes nativas de Figma desde comandos MCP.
- Soporte de `transform` (rotación) y `backdrop-filter` (blur de fondo).
- Conversión avanzada de CSS Grid a Auto Layout anidado.
- Inspección completa del árbol de nodos (no solo textos) mediante herramienta MCP dedicada.

---

**Creado por Conexión Digital MM**

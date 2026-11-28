# PRD y Manual de Usuario — HTML to Figma (Local)

**Autor:** Conexión Digital MM  
**Versión:** 2.0 (Modo URL con servidor local + Modo Extensión Chrome)  
**Licencia:** Descarga libre · Código abierto para uso no comercial (**Prohibida su venta**)

---

## 1. Visión del producto

**HTML to Figma (Local)** permite convertir páginas web reales en capas editables dentro de **Figma Desktop** (frames, textos, imágenes, gradientes, bordes, sombras y SVGs) ejecutando todo de forma 100% local en la computadora del usuario, sin límites de capturas ni suscripciones.

### Objetivos principales
- Permitir pegar una o varias URLs directamente dentro de Figma (flujo similar a *html.to.design*).
- Mantener una alternativa mediante extensión de Chrome para capturar sitios con login, intranets o estados interactivos concretos.
- Soportar múltiples viewports (`1920`, `1440`, `1024`, `768`, `390`) y temas (`light` / `dark`) en una sola ejecución.
- Garantizar privacidad local: el servidor solo escucha en `127.0.0.1` y nunca envía capturas a terceros.

---

## 2. Arquitectura del sistema

Un plugin de Figma corre en un entorno aislado (*sandbox*) y no puede renderizar sitios web externos por sí solo. Por eso el sistema se divide en tres módulos independientes:

```mermaid
flowchart LR
    U[Usuario en Figma Desktop] --> P[Plugin Figma<br/>figma-plugin/ui.html + code.js]
    P -- "HTTP POST localhost:3939/capture" --> S[Servidor Local<br/>server/server.js]
    S --> PW[Playwright / Chrome<br/>server/capture.js]
    PW -- "JSON (frames + imágenes base64)" --> S
    S --> P
    P -- "API de Figma" --> C[Lienzo de Figma<br/>Capas editables]
    E[Extensión Chrome<br/>extension/] -- "Descarga .json" --> P
```

### Componentes
1. **`figma-plugin/` (Plugin de Figma Desktop)**
   - `manifest.json`: declara el plugin y habilita `devAllowedDomains: ["http://localhost:3939"]`.
   - `ui.html`: interfaz amplia (`460 × 640 px`) con selector de idioma **ES / EN**, **modo oscuro / claro**, iconos lineales SVG, indicador de estado del servidor en tiempo real (`/ping`), pestañas **Desde URL** y **Archivo .json**, y **animación circular de progreso con `%`** durante la importación.
   - `code.js`: traduce el JSON recibido a nodos nativos de Figma (`FrameNode`, `TextNode`, `createNodeFromSvg`, `createImage`), emite progreso por frame, resuelve fuentes con fallback a `Inter` y posiciona cada importación a la derecha de la anterior.
2. **`server/` (Servidor Local Node.js + Playwright)**
   - `server.js`: servidor HTTP local en `127.0.0.1:3939` con validación de origen (`Origin`), página de estado en `GET /`, endpoints `GET /ping` y `POST /capture`, recarga automática de `capture.js`, cierre automático de banners de cookies y descarga de imágenes desde Node para evitar bloqueos CORS.
   - `capture.js`: script inyectado en la página que realiza scroll instantáneo completo, revela elementos ocultos por animaciones de scroll (`.elementor-invisible`, `[data-aos]`, `.wow`, Web Animations), fuerza la carga de imágenes `lazy`, propaga `z-index` para menús/headers, rasteriza iconos de fuentes web (`::before`/`::after` de Font Awesome, Flaticon, ElementsKit, Elementor Icons, etc.) a PNG 3× transparente, y extrae DOM, `Shadow DOM`, textos, gradientes, bordes, sombras, SVGs e imágenes (hasta 4096 px).
3. **`extension/` (Extensión de Chrome v2.0 — Manifest V3)**
   - Permite capturar páginas que requieren autenticación o un elemento puntual con selector visual, exportando un `.json` compatible con el plugin de Figma. Incluye también **ES / EN**, **modo oscuro / claro**, iconos lineales SVG y **progreso circular con `%`**.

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
   *(Si ya tenías una versión anterior instalada, elimínala primero y vuelve a importarla).*

### Paso 3 — Importar páginas desde URL
1. Abre **Plugins → Development → HTML to Figma (local)**.
2. Confirma que la etiqueta superior derecha muestre **`servidor conectado`** en verde.
3. En la pestaña **Desde URL**:
   - Pega una o más URLs (una por línea).
   - Selecciona los **Viewports** deseados (`1920`, `1440`, `1024`, `768`, `390`).
   - Selecciona el **Tema** (`Claro` y/o `Oscuro`).
   - Deja marcada la opción **Cerrar banners de cookies** si deseas intentar ocultarlos automáticamente.
4. Pulsa **Importar**. Cada página aparecerá en el lienzo de Figma una al lado de la otra.

### Paso 4 — Usar la extensión de Chrome (páginas con login o selección puntual)
1. Abre `chrome://extensions` en Google Chrome y activa **Modo de desarrollador**.
2. Haz clic en **Cargar descomprimida** y elige la carpeta `extension/`.
3. Navega a la página que quieras capturar, abre el icono de la extensión y elige:
   - **Capturar página completa** (puedes combinar viewports y temas; cierra DevTools si usas viewports distintos al actual).
   - **Capturar selección** (haz clic en el bloque específico de la página; pulsa `Esc` para cancelar).
4. En el plugin de Figma, abre la pestaña **Archivo .json**, selecciona el archivo descargado y pulsa **Importar a Figma**.

---

## 4. Solución de problemas frecuentes

| Problema | Causa probable | Solución |
|---|---|---|
| El plugin dice **`servidor apagado`** | No se ha iniciado el servidor o se cerró la ventana de Terminal. | Abre `Iniciar servidor.command` (Mac) o `Iniciar servidor.bat` (Windows) y déjalo abierto. |
| Figma bloquea la petición a `localhost:3939` | Estás usando un `manifest.json` antiguo. | Elimina el plugin en *Plugins → Development* y vuelve a importar `figma-plugin/manifest.json`. |
| Una web devuelve error o página de verificación | Protección anti-bot (ej. Cloudflare) bloqueando el modo sin ventana. | Ejecuta el servidor en Terminal con `HEADFUL=1 node server.js` o usa la extensión de Chrome. |
| La página aparece pidiendo iniciar sesión | El servidor local abre una sesión limpia sin tus cookies. | Usa la **Extensión de Chrome** estando logueado y carga el `.json` en Figma. |
| Las tipografías se ven distintas en Figma | La fuente de la web no está instalada en tu sistema/Figma. | Instala la fuente en tu computadora y vuelve a importar (el plugin te indica exactamente cuáles faltaron). |

---

## 5. Límites del producto

### Límites técnicos actuales
1. **Propiedades CSS no soportadas:** pseudo-elementos `::before` y `::after` decorativos o de texto *(los **iconos de fuentes web** como Font Awesome, Flaticon, ElementsKit o Elementor Icons en `::before`/`::after` **sí se capturan** automáticamente como PNG transparente a 3×)*, `transform` (`rotate`, `scale`, `skew`), `filter` / `backdrop-filter`, `mix-blend-mode`, `text-shadow` y `background-clip: text`.
2. **Sin Auto Layout:** todas las capas se generan con posicionamiento absoluto (`x`, `y`) fiel al píxel.
3. **Texto mixto inline:** párrafos con estilos distintos dentro de la misma línea (`<span>`, `<a>` con otro color/peso) se dividen en nodos de texto separados.
4. **SVGs con referencias externas:** `<use href="...">` que apunten a archivos externos no se resuelven.
5. **Bordes multicolores por lado:** Figma solo permite un color de trazo por frame; aunque sí se respetan grosores individuales por lado, se usa un único color de borde.
6. **Imágenes muy grandes:** Figma limita las imágenes a `4096 × 4096 px`; el extractor redimensiona automáticamente cualquier imagen mayor a ese límite.
7. **Sitios con protecciones anti-bot estrictas o CAPTCHAs:** no se evaden protecciones de seguridad; para esos sitios se debe usar la captura manual con la extensión de Chrome.

### Límites de licencia y uso (Importante)
- **Descarga libre y código abierto:** cualquiera puede descargar, estudiar, usar y modificar el proyecto sin costo.
- **Uso estrictamente NO comercial:** **está prohibido vender**, revender, sublicenciar o comercializar este software (ni como plugin de pago ni como servicio SaaS).
- **Atribución obligatoria:** cualquier copia, bifurcación (*fork*) o distribución debe conservar visible el crédito **"Creado por Conexión Digital MM"** y la licencia original ([LICENSE](LICENSE)).

---

## 6. Roadmap sugerido (futuras mejoras)
- Soporte de pseudo-elementos `::before` / `::after` decorativos (formas y fondos).
- Soporte de `transform` (rotación) y `backdrop-filter` (blur de fondo).
- Detección heurística de **Auto Layout** para contenedores Flex y Grid.
- Fusión de nodos de texto inline en un único `TextNode` con rangos de estilo.

---

**Creado por Conexión Digital MM**

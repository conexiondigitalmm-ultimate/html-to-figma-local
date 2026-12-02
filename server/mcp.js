#!/usr/bin/env node
/**
 * Servidor MCP (stdio) para HTML to Figma (Local)
 * Compatible con Claude Desktop, Antigravity, Cursor y cualquier cliente MCP.
 * Se conecta al servidor local en http://localhost:3939 (configurable con H2F_SERVER_URL).
 */
const readline = require('readline');

const SERVER_URL = (process.env.H2F_SERVER_URL || 'http://127.0.0.1:3939').replace(/\/+$/, '');
const API_TOKEN = (process.env.H2F_API_TOKEN || '').trim();

const TOOLS = [
  {
    name: 'import_html_to_figma',
    description: 'Renderiza código HTML + CSS opcional y lo envía directamente como capas editables (con Auto Layout) al canvas abierto en Figma Desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        html: { type: 'string', description: 'Código HTML completo o fragmento HTML a renderizar e importar a Figma.' },
        css: { type: 'string', description: 'CSS adicional opcional.' },
        title: { type: 'string', description: 'Nombre del frame en Figma.' },
        viewport: { type: 'number', description: 'Ancho del viewport en píxeles (por defecto 1440; ej. 390 para móvil, 1920 para escritorio).' },
        theme: { type: 'string', enum: ['light', 'dark'], description: 'Tema de color (light o dark).' },
        useAutoLayout: { type: 'boolean', description: 'Convertir Flexbox a Auto Layout de Figma (por defecto true).' },
        createStyles: { type: 'boolean', description: 'Crear estilos locales de color y texto en Figma.' }
      },
      required: ['html']
    }
  },
  {
    name: 'import_url_to_figma',
    description: 'Captura una página web pública por URL y la importa directamente como capas editables en el canvas abierto de Figma Desktop.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL de la página web (ej. https://ejemplo.com).' },
        viewport: { type: 'number', description: 'Ancho del viewport en píxeles (por defecto 1440).' },
        theme: { type: 'string', enum: ['light', 'dark'], description: 'Tema de color (light o dark).' },
        closeCookies: { type: 'boolean', description: 'Intentar cerrar banners de cookies automáticamente (por defecto true).' },
        useAutoLayout: { type: 'boolean', description: 'Convertir Flexbox a Auto Layout de Figma (por defecto true).' }
      },
      required: ['url']
    }
  },
  {
    name: 'check_figma_status',
    description: 'Verifica si el servidor local y el plugin "HTML to Figma (local)" en Figma Desktop están conectados y listos para recibir diseños.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'list_figma_frames',
    description: 'Lista los frames y plantillas ya existentes en la página actual de Figma Desktop (nombre, ID, tamaño y selección actual).',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'get_frame_texts',
    description: 'Lee todas las capas de texto dentro de un frame existente en Figma (por frameName, frameId o selección actual) para poder inspeccionar o traducir su contenido.',
    inputSchema: {
      type: 'object',
      properties: {
        frameName: { type: 'string', description: 'Nombre (o parte del nombre) del frame en la página actual de Figma.' },
        frameId: { type: 'string', description: 'ID exacto del frame en Figma (opcional, alternativa a frameName).' },
        search: { type: 'string', description: 'Filtro opcional de texto (no distingue mayúsculas).' },
        limit: { type: 'number', description: 'Máximo de nodos de texto a devolver (por defecto 200).' }
      }
    }
  },
  {
    name: 'edit_figma_nodes',
    description: 'Edita directamente capas dentro de una plantilla o frame ya existente en Figma Desktop: reemplaza textos (conservando estilos y fuentes), cambia colores, tamaños, nombres, posiciones, visibilidad o elimina nodos.',
    inputSchema: {
      type: 'object',
      properties: {
        frameName: { type: 'string', description: 'Nombre (o parte del nombre) del frame a modificar en Figma.' },
        frameId: { type: 'string', description: 'ID exacto del frame en Figma (opcional).' },
        textReplacements: {
          type: 'array',
          description: 'Lista de reemplazos de texto a aplicar.',
          items: {
            type: 'object',
            properties: {
              nodeId: { type: 'string', description: 'ID exacto del nodo TEXT (opcional; si se omite se busca por "find" dentro del frame).' },
              find: { type: 'string', description: 'Texto a buscar (si nodeId se pasa sin find, reemplaza todo el texto del nodo).' },
              replace: { type: 'string', description: 'Texto nuevo.' },
              exact: { type: 'boolean', description: 'Si es true, solo reemplaza nodos cuyo texto completo coincida con "find".' },
              caseSensitive: { type: 'boolean', description: 'Si es true, distingue mayúsculas y minúsculas.' }
            },
            required: ['replace']
          }
        },
        styleUpdates: {
          type: 'array',
          description: 'Cambios visuales o de propiedades en nodos específicos por nodeId.',
          items: {
            type: 'object',
            properties: {
              nodeId: { type: 'string', description: 'ID del nodo a modificar.' },
              name: { type: 'string', description: 'Nuevo nombre de la capa.' },
              fillHex: { type: 'string', description: 'Color sólido de relleno en formato #RRGGBB.' },
              textColorHex: { type: 'string', description: 'Color de texto en formato #RRGGBB.' },
              fontSize: { type: 'number', description: 'Tamaño de fuente en px (solo nodos TEXT).' },
              opacity: { type: 'number', description: 'Opacidad entre 0 y 1.' },
              visible: { type: 'boolean', description: 'Mostrar u ocultar la capa.' },
              x: { type: 'number', description: 'Nueva posición X.' },
              y: { type: 'number', description: 'Nueva posición Y.' },
              width: { type: 'number', description: 'Nuevo ancho.' },
              height: { type: 'number', description: 'Nuevo alto.' }
            },
            required: ['nodeId']
          }
        },
        deleteNodeIds: {
          type: 'array',
          description: 'IDs de nodos a eliminar del frame.',
          items: { type: 'string' }
        }
      }
    }
  },
  {
    name: 'extract_figma_components',
    description: 'Extrae las secciones reales de un frame ya importado en Figma y las convierte en componentes separados (ComponentNode) + extrae su paleta de colores real directamente de las capas del frame.',
    inputSchema: {
      type: 'object',
      properties: {
        frameId: { type: 'string', description: 'ID del frame origen en Figma.' },
        frameName: { type: 'string', description: 'Nombre parcial o exacto del frame origen.' },
        includePalette: { type: 'boolean', description: 'Crear también el frame de paleta de colores real (por defecto true).' },
        createStyles: { type: 'boolean', description: 'Crear estilos locales de color en Figma (por defecto true).' }
      }
    }
  }
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleMessage(rpc) {
  const { id, method, params } = rpc || {};
  if (method === 'notifications/initialized') return;
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: (params && params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'html-to-figma-local', version: '2.1.0' }
      }
    });
  }
  if (method === 'tools/list') {
    return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  }
  if (method === 'tools/call') {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (API_TOKEN) headers['Authorization'] = `Bearer ${API_TOKEN}`;
      const r = await fetch(`${SERVER_URL}/mcp`, {
        method: 'POST',
        headers,
        body: JSON.stringify(rpc),
        signal: AbortSignal.timeout(60000)
      });
      const data = await r.json();
      return send(data);
    } catch (e) {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{
            type: 'text',
            text: `No se pudo conectar al servidor local en ${SERVER_URL}. Abre "Iniciar servidor.command" (Mac) o "Iniciar servidor.bat" (Windows) y deja abierto el plugin "HTML to Figma (local)" en Figma Desktop.`
          }]
        }
      });
    }
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Método no soportado: ${method}` } });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const rpc = JSON.parse(trimmed);
    handleMessage(rpc);
  } catch (e) {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } });
  }
});

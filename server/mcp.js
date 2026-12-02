#!/usr/bin/env node
/**
 * Servidor MCP (stdio) para HTML to Figma (Local)
 * Compatible con Claude Desktop, Antigravity, Cursor y cualquier cliente MCP.
 * Se conecta al servidor local en http://localhost:3939 (configurable con H2F_SERVER_URL).
 */
const readline = require('readline');

const SERVER_URL = (process.env.H2F_SERVER_URL || 'http://127.0.0.1:3939').replace(/\/+$/, '');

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
      const r = await fetch(`${SERVER_URL}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rpc)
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

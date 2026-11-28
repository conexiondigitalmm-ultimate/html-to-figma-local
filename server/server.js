const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const PORT = Number(process.env.PORT) || 3939;
const HOST = '127.0.0.1';
const HEADFUL = process.env.HEADFUL === '1' || process.env.HEADFUL === 'true';
const CHANNEL = process.env.H2F_CHANNEL || '';
const CAPTURE_SCRIPT = fs.readFileSync(path.join(__dirname, 'capture.js'), 'utf8');

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MIME_BY_EXT = {
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif'
};

let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = (async () => {
      const opts = {
        headless: !HEADFUL,
        args: ['--disable-blink-features=AutomationControlled']
      };
      if (CHANNEL) opts.channel = CHANNEL;
      try {
        const b = await chromium.launch(opts);
        b.on('disconnected', () => { browserPromise = null; });
        return b;
      } catch (err) {
        if (!CHANNEL) {
          console.log('Chromium de Playwright no disponible; intentando con Google Chrome instalado…');
          const b = await chromium.launch({ ...opts, channel: 'chrome' });
          b.on('disconnected', () => { browserPromise = null; });
          return b;
        }
        browserPromise = null;
        throw err;
      }
    })();
  }
  return browserPromise;
}

function normalizeUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) throw new Error('URL vacía');
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  const parsed = new URL(u);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se admiten URLs http:// o https://');
  }
  return parsed.href;
}

async function tryCloseCookies(page) {
  try {
    await page.evaluate(() => {
      const selectors = [
        '#onetrust-accept-btn-handler',
        '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
        '#CybotCookiebotDialogBodyButtonAccept',
        '#didomi-notice-agree-button',
        '.cmplz-accept',
        '.cky-btn-accept',
        '.cc-btn.cc-allow',
        '.cc-btn.cc-dismiss',
        '[data-testid="cookie-policy-dialog-accept-button"]',
        '[aria-label*="accept" i][aria-label*="cookie" i]',
        '[aria-label*="aceptar" i][aria-label*="cookie" i]'
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && el.offsetParent !== null) { el.click(); return true; }
      }
      const rx = /^(aceptar( todo| todas)?|accept( all)?|allow all|agree|i agree|got it|entendido|ok|continuar)$/i;
      const btns = [...document.querySelectorAll('button, a[role="button"], input[type="button"], input[type="submit"]')];
      for (const b of btns) {
        if (b.offsetParent === null) continue;
        const txt = (b.innerText || b.value || '').trim().replace(/\s+/g, ' ');
        if (!rx.test(txt)) continue;
        const container = b.closest('[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [class*="consent" i], [id*="gdpr" i], [class*="gdpr" i], [role="dialog"]');
        if (container) { b.click(); return true; }
      }
      return false;
    });
    await page.waitForTimeout(400);
  } catch (e) {}
}

async function fetchImageAsDataUrl(url, cookieHeader, referer) {
  try {
    const headers = { 'User-Agent': USER_AGENT };
    if (cookieHeader) headers['Cookie'] = cookieHeader;
    if (referer) headers['Referer'] = referer;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(url, { headers, redirect: 'follow', signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { ok: false };
    const buf = Buffer.from(await res.arrayBuffer());
    let mime = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!mime || mime === 'application/octet-stream') {
      const ext = (url.split('?')[0].split('.').pop() || '').toLowerCase();
      mime = MIME_BY_EXT[ext] || 'image/png';
    }
    return { ok: true, mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
  } catch (e) {
    return { ok: false };
  }
}

async function captureUrl({ url, viewports = [1440], themes = ['light'], closeCookies = true }) {
  const targetUrl = normalizeUrl(url);
  const vps = (Array.isArray(viewports) && viewports.length ? viewports : [1440]).map(v => Math.max(320, Number(v) || 1440));
  const ths = Array.isArray(themes) && themes.length ? themes : ['light'];

  console.log(`→ Capturando ${targetUrl} (${vps.join(', ')} px | ${ths.join(', ')})`);

  const browser = await getBrowser();
  const context = await browser.newContext({
    userAgent: USER_AGENT,
    viewport: { width: vps[0], height: 900 },
    deviceScaleFactor: 1,
    ignoreHTTPSErrors: true
  });

  const frames = [];
  const images = {};

  try {
    const page = await context.newPage();

    await page.exposeFunction('__h2fFetch', async imgUrl => {
      let cookieHeader = '';
      try {
        const cookies = await context.cookies(imgUrl);
        cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
      } catch (e) {}
      return fetchImageAsDataUrl(imgUrl, cookieHeader, page.url());
    });

    await page.emulateMedia({ colorScheme: ths[0] === 'dark' ? 'dark' : 'light' });
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.waitForTimeout(800);

    if (closeCookies) await tryCloseCookies(page);
    await page.addScriptTag({ content: CAPTURE_SCRIPT });

    for (const v of vps) {
      await page.setViewportSize({ width: v, height: 900 });
      for (const t of ths) {
        await page.emulateMedia({ colorScheme: t === 'dark' ? 'dark' : 'light' });
        await page.waitForTimeout(600);
        const label = `${v}px${ths.length > 1 || t === 'dark' ? ' ' + t : ''}`;
        const res = await page.evaluate(lbl => window.__h2fCapture(lbl), label);
        Object.assign(images, res.images);
        frames.push({ name: res.name, width: res.width, height: res.height, root: res.root });
      }
    }

    console.log(`✔ Listo ${targetUrl} (${frames.length} frame/s, ${Object.keys(images).length} imágenes)`);
    return { ok: true, format: 'html-to-figma-local', version: 1, source: targetUrl, images, frames };
  } finally {
    await context.close().catch(() => {});
  }
}

function isAllowedOrigin(origin) {
  if (!origin || origin === 'null') return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) || /^https:\/\/([a-z0-9-]+\.)?figma\.com$/i.test(origin);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) { reject(new Error('Body demasiado grande')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(new Error('JSON inválido')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data, origin) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': origin && origin !== 'null' ? origin : '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin)) {
    return sendJson(res, 403, { ok: false, error: 'Origen no permitido' }, null);
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': origin && origin !== 'null' ? origin : '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>HTML to Figma — Servidor activo</title>
<style>body{font:14px/1.6 system-ui,sans-serif;max-width:520px;margin:60px auto;padding:0 20px;color:#1f2937}
.card{border:1px solid #d1fae5;background:#ecfdf5;border-radius:12px;padding:20px 24px}
h1{margin:0 0 8px;font-size:18px;color:#065f46}p{margin:6px 0}small{color:#6b7280}</style></head>
<body><div class="card"><h1>✅ Servidor local activo</h1>
<p><strong>HTML to Figma (Local)</strong> está escuchando en <code>http://localhost:${PORT}</code>.</p>
<p>No necesitas usar esta pestaña: abre <strong>Figma Desktop</strong> → <em>Plugins → Development → HTML to Figma (local)</em> y pega tus URLs.</p>
<small>Creado por Conexión Digital MM · Uso no comercial</small></div></body></html>`);
  }

  if (req.method === 'GET' && req.url === '/ping') {
    return sendJson(res, 200, { ok: true }, origin);
  }

  if (req.method === 'POST' && req.url === '/capture') {
    try {
      const body = await readJsonBody(req);
      const data = await captureUrl(body);
      return sendJson(res, 200, data, origin);
    } catch (e) {
      const msg = String((e && e.message) || e);
      console.error('✖ Error capturando:', msg);
      return sendJson(res, 500, { ok: false, error: msg }, origin);
    }
  }

  sendJson(res, 404, { ok: false, error: 'Ruta no encontrada' }, origin);
});

server.listen(PORT, HOST, () => {
  console.log(`Servidor listo en http://localhost:${PORT}`);
  if (HEADFUL) console.log('Modo visible activo (HEADFUL=1)');
  if (CHANNEL) console.log(`Usando navegador: ${CHANNEL}`);
});

async function shutdown() {
  server.close();
  if (browserPromise) {
    try { (await browserPromise).close(); } catch (e) {}
  }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

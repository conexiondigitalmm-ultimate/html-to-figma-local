const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const dns = require('dns').promises;
const net = require('net');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');

const PORT = Number(process.env.PORT) || 3939;
const HOST = '127.0.0.1';
const HEADFUL = process.env.HEADFUL === '1' || process.env.HEADFUL === 'true';
const CHANNEL = process.env.H2F_CHANNEL || '';
const API_TOKEN = (process.env.H2F_API_TOKEN || '').trim();
const ALLOW_LOCAL_URLS = process.env.H2F_ALLOW_LOCAL_URLS === '1';
const CAPTURE_PATH = path.join(__dirname, 'capture.js');

const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const MAX_ZIP_FILES = 5000;
const MAX_ZIP_FILE_BYTES = 150 * 1024 * 1024;
const MAX_ZIP_TOTAL_BYTES = 600 * 1024 * 1024;
const MAX_ZIP_RATIO = 25;
const SKIP_ZIP_EXT = /\.(psd|ai|sketch|fig|xd|mp4|mov|avi|mkv|zip|rar|7z|dmg|exe)$/i;
const MAX_CONCURRENT_CAPTURES = 2;
let activeCaptures = 0;

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const MIME_BY_EXT = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  eot: 'application/vnd.ms-fontobject'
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

function isPrivateIp(ip) {
  if (!ip) return true;
  const clean = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(clean)) {
    const [a, b] = clean.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127);
  }
  const low = clean.toLowerCase();
  return low === '::1' || low === '::' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80');
}

async function normalizeUrl(raw, { allowLocal = ALLOW_LOCAL_URLS } = {}) {
  let u = String(raw || '').trim();
  if (!u) throw new Error('URL vacía');
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  const parsed = new URL(u);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se admiten URLs http:// o https://');
  }
  if (!allowLocal) {
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
      throw new Error('Acceso a hosts locales bloqueado por seguridad (usa H2F_ALLOW_LOCAL_URLS=1 si deseas habilitarlo).');
    }
    if (net.isIP(host)) {
      if (isPrivateIp(host)) throw new Error('Acceso a direcciones IP privadas bloqueado por seguridad.');
    } else {
      try {
        const res = await dns.lookup(host, { all: true });
        if (res.some(r => isPrivateIp(r.address))) {
          throw new Error('El dominio resuelve a una IP privada y fue bloqueado por seguridad.');
        }
      } catch (e) {
        if (e.message && e.message.includes('bloqueado por seguridad')) throw e;
      }
    }
  }
  return parsed.href;
}

function sanitizeViewports(raw) {
  const arr = Array.isArray(raw) && raw.length ? raw : [1920];
  return arr.slice(0, 5).map(v => Math.min(3840, Math.max(320, Number(v) || 1920)));
}

function sanitizeThemes(raw) {
  const arr = Array.isArray(raw) && raw.length ? raw : ['light'];
  const clean = [...new Set(arr.filter(t => t === 'light' || t === 'dark'))];
  return clean.length ? clean : ['light'];
}

async function tryCloseCookies(page) {
  try {
    await page.evaluate(() => {
      const selectors = [
        '#onetrust-accept-btn-handler',
        '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
        '#CybotCookiebotDialogBodyButtonAccept',
        '#didomi-notice-agree-button',
        '#moove_gdpr_cookie_info_bar .moove-gdpr-infobar-allow-all',
        '.moove-gdpr-infobar-close-btn',
        '#cookie-law-info-bar .cli_action_button',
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

function guessImageMime(url, headerMime) {
  let mime = (headerMime || '').split(';')[0].trim().toLowerCase();
  if (!mime || mime === 'application/octet-stream') {
    const ext = (url.split('?')[0].split('#')[0].split('.').pop() || '').toLowerCase();
    mime = (MIME_BY_EXT[ext] || 'image/png').split(';')[0];
  }
  return mime;
}

async function fetchImageAsDataUrl(url, cookieHeader, referer, context) {
  let safeUrl;
  try { safeUrl = await normalizeUrl(url, { allowLocal: true }); } catch (e) { return { ok: false }; }
  // 1. Intentar con context.request (usa el stack de Chromium + cookies + TLS)
  if (context) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const headers = { 'User-Agent': USER_AGENT };
        if (referer && /^https?:\/\//i.test(referer)) headers['Referer'] = referer;
        const resp = await context.request.get(safeUrl, { headers, timeout: 15000 });
        if (resp.ok()) {
          const buf = await resp.body();
          if (buf.length > MAX_IMAGE_BYTES) return { ok: false };
          const mime = guessImageMime(safeUrl, resp.headers()['content-type']);
          return { ok: true, mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
        }
      } catch (e) {}
      if (attempt === 0) await new Promise(r => setTimeout(r, 250));
    }
  }
  // 2. Fallback con fetch nativo de Node
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const headers = { 'User-Agent': USER_AGENT };
      if (cookieHeader) headers['Cookie'] = cookieHeader;
      if (referer && /^https?:\/\//i.test(referer)) headers['Referer'] = referer;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const res = await fetch(safeUrl, { headers, redirect: 'follow', signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return { ok: false };
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_IMAGE_BYTES) return { ok: false };
      const mime = guessImageMime(safeUrl, res.headers.get('content-type'));
      return { ok: true, mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
    } catch (e) {}
    if (attempt === 0) await new Promise(r => setTimeout(r, 250));
  }
  return { ok: false };
}

function attachImageCache(page, cache) {
  page.on('response', async response => {
    try {
      if (!response.ok()) return;
      const url = response.url();
      if (!url || !/^https?:\/\//i.test(url) || cache.has(url)) return;
      const ct = (response.headers()['content-type'] || '').toLowerCase();
      const isImg = ct.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg)(\?|#|$)/i.test(url);
      if (!isImg) return;
      const buf = await response.body();
      if (!buf || !buf.length || buf.length > MAX_IMAGE_BYTES) return;
      const mime = guessImageMime(url, ct);
      cache.set(url, { ok: true, mime, dataUrl: `data:${mime};base64,${buf.toString('base64')}` });
    } catch (e) {}
  });
}

async function runCaptureSession({ loadPage, sourceLabel, viewports = [1920], themes = ['light'], closeCookies = true, highRes = false }) {
  if (activeCaptures >= MAX_CONCURRENT_CAPTURES) {
    throw new Error('Demasiadas capturas simultáneas en curso. Espera un momento e intenta de nuevo.');
  }
  activeCaptures++;
  const vps = sanitizeViewports(viewports);
  const ths = sanitizeThemes(themes);

  console.log(`→ Capturando ${sourceLabel} (${vps.join(', ')} px | ${ths.join(', ')}${highRes ? ' | HiRes' : ''})`);

  let context = null;
  try {
    const browser = await getBrowser();
    context = await browser.newContext({
      userAgent: USER_AGENT,
      viewport: { width: vps[0], height: 900 },
      deviceScaleFactor: highRes ? 2 : 1,
      ignoreHTTPSErrors: true
    });

    const frames = [];
    const images = {};
    const responseCache = new Map();

    const page = await context.newPage();
    attachImageCache(page, responseCache);

    await page.exposeFunction('__h2fFetch', async imgUrl => {
      if (responseCache.has(imgUrl)) return responseCache.get(imgUrl);
      let cookieHeader = '';
      try {
        const cookies = await context.cookies(imgUrl);
        cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
      } catch (e) {}
      const res = await fetchImageAsDataUrl(imgUrl, cookieHeader, page.url(), context);
      if (res && res.ok) responseCache.set(imgUrl, res);
      return res;
    });

    await page.emulateMedia({ colorScheme: ths[0] === 'dark' ? 'dark' : 'light' });
    await loadPage(page);
    await page.waitForLoadState('networkidle', { timeout: 7000 }).catch(() => {});
    await page.waitForTimeout(800);

    if (closeCookies) await tryCloseCookies(page);
    await page.addScriptTag({ content: fs.readFileSync(CAPTURE_PATH, 'utf8') });

    for (const v of vps) {
      await page.setViewportSize({ width: v, height: 900 });
      for (const t of ths) {
        await page.emulateMedia({ colorScheme: t === 'dark' ? 'dark' : 'light' });
        await page.waitForTimeout(550);
        const label = `${v}px${ths.length > 1 || t === 'dark' ? ' ' + t : ''}`;
        const res = await page.evaluate(({ lbl, opts }) => window.__h2fCapture(lbl, opts), { lbl: label, opts: { highRes } });
        Object.assign(images, res.images);
        frames.push({ name: res.name, width: res.width, height: res.height, root: res.root });
      }
    }

    console.log(`✔ Listo ${sourceLabel} (${frames.length} frame/s, ${Object.keys(images).length} imágenes, cache: ${responseCache.size})`);
    return { ok: true, format: 'html-to-figma-local', version: 2, source: sourceLabel, images, frames };
  } finally {
    activeCaptures = Math.max(0, activeCaptures - 1);
    if (context) await context.close().catch(() => {});
  }
}

async function captureUrl({ url, viewports = [1920], themes = ['light'], closeCookies = true, highRes = false }) {
  const targetUrl = await normalizeUrl(url);
  return runCaptureSession({
    sourceLabel: targetUrl,
    viewports,
    themes,
    closeCookies,
    highRes,
    loadPage: async page => {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    }
  });
}

function buildHtmlDocument(html, css, title) {
  const rawHtml = String(html || '');
  const rawCss = String(css || '').trim();
  const styleTag = rawCss ? `<style>\n${rawCss}\n</style>` : '';
  if (/<html[\s>]/i.test(rawHtml) || /<!doctype/i.test(rawHtml)) {
    if (!styleTag) return rawHtml;
    if (/<\/head>/i.test(rawHtml)) return rawHtml.replace(/<\/head>/i, `${styleTag}\n</head>`);
    if (/<body[\s>]/i.test(rawHtml)) return rawHtml.replace(/<body/i, `${styleTag}\n<body`);
    return `${styleTag}\n${rawHtml}`;
  }
  const safeTitle = String(title || 'HTML Editor').replace(/</g, '&lt;');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title>${styleTag}</head><body>${rawHtml}</body></html>`;
}

async function captureHtml({ html, css = '', title = 'HTML', viewports = [1440], themes = ['light'], highRes = false }) {
  if (!String(html || '').trim()) throw new Error('HTML vacío');
  const doc = buildHtmlDocument(html, css, title);
  return runCaptureSession({
    sourceLabel: title || 'HTML Editor',
    viewports,
    themes,
    closeCookies: false,
    highRes,
    loadPage: async page => {
      await page.setContent(doc, { waitUntil: 'load', timeout: 30000 });
    }
  });
}

// ---------- extractor ZIP seguro (protección contra ZIP bombs y path traversal) ----------
function extractZipBuffer(buf, destDir) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Archivo .zip inválido');
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const cdCount = buf.readUInt16LE(eocd + 10);
  if (cdCount > MAX_ZIP_FILES) throw new Error(`El .zip contiene demasiados archivos (máx. ${MAX_ZIP_FILES})`);

  const rootResolved = path.resolve(destDir) + path.sep;
  const extracted = [];
  let totalBytes = 0;
  let pos = cdOffset;
  for (let i = 0; i < cdCount; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.slice(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (!name || name.includes('\0') || name.endsWith('/') || name.includes('__MACOSX/') || path.isAbsolute(name) || name.split(/[\\/]/).includes('..')) continue;
    if (SKIP_ZIP_EXT.test(name)) continue;
    const outPath = path.resolve(destDir, name);
    if (!outPath.startsWith(rootResolved)) continue;
    if (uncompSize > MAX_ZIP_FILE_BYTES) throw new Error(`Archivo demasiado grande dentro del .zip: ${name}`);

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const lhNameLen = buf.readUInt16LE(localOffset + 26);
    const lhExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    if (dataStart + compSize > buf.length) continue;
    const compData = buf.slice(dataStart, dataStart + compSize);

    let fileData;
    if (method === 0) fileData = compData;
    else if (method === 8) fileData = zlib.inflateRawSync(compData, { maxOutputLength: MAX_ZIP_FILE_BYTES });
    else continue;

    totalBytes += fileData.length;
    if (totalBytes > MAX_ZIP_TOTAL_BYTES) throw new Error('El contenido descomprimido del .zip excede el límite permitido (600 MB).');
    if (totalBytes > 50 * 1024 * 1024 && totalBytes > buf.length * MAX_ZIP_RATIO) {
      throw new Error('Se detectó una relación de compresión sospechosa (posible ZIP bomb).');
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, fileData);
    extracted.push(name);
  }
  return extracted;
}

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      try {
        const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
        let filePath = path.resolve(rootDir, '.' + cleanUrl);
        if (!filePath.startsWith(path.resolve(rootDir))) { res.writeHead(403); return res.end(); }
        if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
          filePath = path.join(filePath, 'index.html');
        }
        if (!fs.existsSync(filePath)) { res.writeHead(404); return res.end('Not found'); }
        const ext = path.extname(filePath).slice(1).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
      } catch (e) {
        res.writeHead(500); res.end();
      }
    });
    srv.on('error', reject);
    srv.listen(0, HOST, () => resolve({ server: srv, port: srv.address().port }));
  });
}

async function captureFile({ filename = 'page.html', contentBase64, viewports = [1440], themes = ['light'], highRes = false }) {
  if (!contentBase64) throw new Error('Archivo vacío');
  const buf = Buffer.from(contentBase64, 'base64');
  const ext = (path.extname(filename) || '').toLowerCase();

  if (ext === '.html' || ext === '.htm') {
    return captureHtml({ html: buf.toString('utf8'), title: filename, viewports, themes, highRes });
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'h2f-'));
  let staticSrv = null;
  try {
    if (ext === '.mhtml' || ext === '.mht') {
      const mhtPath = path.join(tmpDir, 'page.mhtml');
      fs.writeFileSync(mhtPath, buf);
      const fileUrl = pathToFileURL(mhtPath).href;
      return await runCaptureSession({
        sourceLabel: filename,
        viewports,
        themes,
        closeCookies: false,
        highRes,
        loadPage: async page => {
          await page.goto(fileUrl, { waitUntil: 'load', timeout: 30000 });
        }
      });
    }

    if (ext === '.zip') {
      const files = extractZipBuffer(buf, tmpDir);
      const htmlFiles = files.filter(f => /\.html?$/i.test(f));
      if (!htmlFiles.length) throw new Error('No se encontró ningún archivo .html dentro del .zip');
      // Priorizar index.html en la raíz o el de menor profundidad
      htmlFiles.sort((a, b) => {
        const aIdx = /(^|\/)index\.html?$/i.test(a) ? 0 : 1;
        const bIdx = /(^|\/)index\.html?$/i.test(b) ? 0 : 1;
        if (aIdx !== bIdx) return aIdx - bIdx;
        return a.split('/').length - b.split('/').length;
      });
      const entry = htmlFiles[0];
      const started = await startStaticServer(tmpDir);
      staticSrv = started.server;
      const entryUrl = `http://${HOST}:${started.port}/${entry.split('/').map(encodeURIComponent).join('/')}`;
      return await runCaptureSession({
        sourceLabel: `${filename} (${entry})`,
        viewports,
        themes,
        closeCookies: false,
        highRes,
        loadPage: async page => {
          await page.goto(entryUrl, { waitUntil: 'load', timeout: 30000 });
        }
      });
    }

    throw new Error(`Formato no soportado: ${ext || 'desconocido'}. Usa .html, .htm, .zip, .mhtml o .json.`);
  } finally {
    if (staticSrv) { try { staticSrv.close(); } catch (e) {} }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
}

// ---------- Puente en vivo con Figma (MCP + API) ----------
let jobSeq = 0;
const figmaQueue = [];
const jobWaiters = new Map();
let lastPluginPoll = 0;

function isPluginConnected() {
  // 35s de tolerancia porque macOS/Electron ralentiza los timers de Figma cuando pasa a segundo plano
  return Date.now() - lastPluginPoll < 35000;
}

function enqueueForFigma(captureData, options = {}, waitMs = 25000) {
  const id = `job_${Date.now()}_${++jobSeq}`;
  const job = {
    id,
    source: captureData.source || 'AI Design',
    frames: captureData.frames,
    images: captureData.images,
    options: Object.assign({
      useAutoLayout: true,
      createStyles: false,
      useExistingStyles: false,
      addHyperlinks: true,
      htmlLayerNames: true
    }, options || {}),
    createdAt: Date.now()
  };
  figmaQueue.push(job);
  if (figmaQueue.length > 20) figmaQueue.shift();

  if (!waitMs || !isPluginConnected()) {
    return Promise.resolve({
      queued: true,
      delivered: false,
      id,
      pluginConnected: isPluginConnected(),
      frameCount: captureData.frames.length,
      message: isPluginConnected()
        ? 'Diseño encolado para Figma.'
        : 'Diseño capturado y encolado. Abre el plugin "HTML to Figma (local)" en Figma Desktop para recibirlo en el canvas.'
    });
  }

  return new Promise(resolve => {
    const timer = setTimeout(() => {
      jobWaiters.delete(id);
      resolve({
        queued: true,
        delivered: false,
        id,
        pluginConnected: isPluginConnected(),
        frameCount: captureData.frames.length,
        message: 'Tiempo de espera agotado; el diseño sigue en cola para cuando el plugin en Figma esté activo.'
      });
    }, waitMs);
    jobWaiters.set(id, result => {
      clearTimeout(timer);
      resolve(Object.assign({ queued: true, delivered: true, id, pluginConnected: true, frameCount: captureData.frames.length }, result));
    });
  });
}

function enqueueCommandForFigma(action, params = {}, waitMs = 25000) {
  if (!isPluginConnected()) {
    return Promise.resolve({
      ok: false,
      pluginConnected: false,
      error: 'El plugin "HTML to Figma (local)" no está conectado en Figma Desktop. Ábrelo o recárgalo en Figma.'
    });
  }
  const id = `cmd_${Date.now()}_${++jobSeq}`;
  const job = {
    id,
    kind: 'command',
    action,
    params: params || {},
    source: `CMD: ${action}`,
    createdAt: Date.now()
  };
  figmaQueue.push(job);
  if (figmaQueue.length > 30) figmaQueue.shift();

  return new Promise(resolve => {
    const timer = setTimeout(() => {
      jobWaiters.delete(id);
      resolve({
        ok: false,
        id,
        pluginConnected: isPluginConnected(),
        error: 'Tiempo de espera agotado esperando respuesta del plugin en Figma Desktop. Si acabas de actualizar el plugin, ciérralo y vuélvelo a abrir en Figma.'
      });
    }, waitMs);
    jobWaiters.set(id, result => {
      clearTimeout(timer);
      if (result && result.ok === false) {
        resolve({ ok: false, id, error: result.error || 'Error ejecutando comando en Figma.' });
      } else {
        resolve(Object.assign({ ok: true, id }, (result && result.data) || {}));
      }
    });
  });
}

async function handleSendToFigma(body) {
  const viewports = body.viewports || (body.viewport ? [Number(body.viewport)] : [1440]);
  const themes = body.themes || (body.theme ? [String(body.theme)] : ['light']);
  const highRes = Boolean(body.highRes);
  const options = {
    useAutoLayout: body.useAutoLayout !== false,
    createStyles: Boolean(body.createStyles),
    useExistingStyles: Boolean(body.useExistingStyles),
    addHyperlinks: body.addHyperlinks !== false,
    htmlLayerNames: body.htmlLayerNames !== false
  };

  let data;
  if (body.url) {
    data = await captureUrl({ url: body.url, viewports, themes, closeCookies: body.closeCookies !== false, highRes });
  } else if (body.html) {
    data = await captureHtml({ html: body.html, css: body.css || '', title: body.title || 'AI Design', viewports, themes, highRes });
  } else {
    throw new Error('Debes enviar "html" o "url".');
  }

  const waitMs = body.async ? 0 : 25000;
  const delivery = await enqueueForFigma(data, options, waitMs);
  return Object.assign({ ok: true, source: data.source, imagesCount: Object.keys(data.images || {}).length }, delivery);
}

// ---------- MCP (JSON-RPC 2.0 sobre HTTP Streamable) ----------
const MCP_TOOLS = [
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
        frameId: { type: 'string', description: 'ID del frame origen en Figma (obtenido con list_figma_frames).' },
        frameName: { type: 'string', description: 'Nombre parcial o exacto del frame origen.' },
        includePalette: { type: 'boolean', description: 'Crear también el frame de paleta de colores extraída de las capas reales (por defecto true).' },
        createStyles: { type: 'boolean', description: 'Crear estilos locales de color en Figma con los colores extraídos (por defecto true).' }
      }
    }
  }
];

async function handleMcpRpc(rpc) {
  const { id, method, params } = rpc || {};
  if (method === 'notifications/initialized') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: (params && params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'html-to-figma-local', version: '2.1.0' }
      }
    };
  }
  if (method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  }
  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    try {
      if (name === 'check_figma_status') {
        const status = {
          serverOnline: true,
          figmaPluginConnected: isPluginConnected(),
          pendingJobs: figmaQueue.length,
          port: PORT
        };
        return {
          jsonrpc: '2.0', id,
          result: { content: [{ type: 'text', text: JSON.stringify(status, null, 2) }] }
        };
      }
      if (name === 'import_html_to_figma' || name === 'import_url_to_figma') {
        const out = await handleSendToFigma(args);
        return {
          jsonrpc: '2.0', id,
          result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] }
        };
      }
      if (name === 'list_figma_frames') {
        const out = await enqueueCommandForFigma('list_frames', args);
        return {
          jsonrpc: '2.0', id,
          result: { isError: out.ok === false, content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] }
        };
      }
      if (name === 'get_frame_texts') {
        const out = await enqueueCommandForFigma('get_texts', args);
        return {
          jsonrpc: '2.0', id,
          result: { isError: out.ok === false, content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] }
        };
      }
      if (name === 'edit_figma_nodes') {
        const out = await enqueueCommandForFigma('edit_nodes', args);
        return {
          jsonrpc: '2.0', id,
          result: { isError: out.ok === false, content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] }
        };
      }
      if (name === 'extract_figma_components') {
        const out = await enqueueCommandForFigma('extract_components', args);
        return {
          jsonrpc: '2.0', id,
          result: { isError: out.ok === false, content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] }
        };
      }
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Tool no encontrada: ${name}` } };
    } catch (e) {
      return {
        jsonrpc: '2.0', id,
        result: { isError: true, content: [{ type: 'text', text: `Error: ${e && e.message ? e.message : e}` }] }
      };
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Método no soportado: ${method}` } };
}

function openApiSpec(baseUrl) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'HTML to Figma (Local) API',
      version: '2.1.0',
      description: 'Convierte código HTML/CSS o URLs en capas editables y las envía directo a Figma Desktop.'
    },
    servers: [{ url: baseUrl }],
    paths: {
      '/api/send-to-figma': {
        post: {
          operationId: 'sendToFigma',
          summary: 'Renderiza HTML/CSS o una URL y lo importa directo en el canvas de Figma Desktop.',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    html: { type: 'string', description: 'Código HTML a importar.' },
                    css: { type: 'string', description: 'CSS opcional.' },
                    url: { type: 'string', description: 'URL pública a capturar (alternativa a html).' },
                    title: { type: 'string', description: 'Nombre del frame en Figma.' },
                    viewport: { type: 'number', default: 1440 },
                    theme: { type: 'string', enum: ['light', 'dark'], default: 'light' },
                    useAutoLayout: { type: 'boolean', default: true }
                  }
                }
              }
            }
          },
          responses: { '200': { description: 'Diseño capturado y enviado a Figma.' } }
        }
      },
      '/bridge/status': {
        get: {
          operationId: 'checkFigmaStatus',
          summary: 'Consulta si el plugin en Figma Desktop está conectado y listo.',
          responses: { '200': { description: 'Estado de conexión.' } }
        }
      }
    }
  };
}

function isAllowedOrigin(origin) {
  if (!origin || origin === 'null') return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    || /^https:\/\/([a-z0-9-]+\.)?figma\.com$/i.test(origin)
    || /^https:\/\/(chat\.openai\.com|chatgpt\.com|claude\.ai)$/i.test(origin);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > MAX_UPLOAD_BYTES) { reject(new Error('Archivo demasiado grande (máx. 500 MB)')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(new Error('JSON inválido')); }
    });
    req.on('error', reject);
  });
}

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer'
};

function isAuthorized(req) {
  if (!API_TOKEN) return true;
  const auth = String(req.headers.authorization || '');
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const a = Buffer.from(m[1]);
  const b = Buffer.from(API_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function corsHeaders(origin) {
  return {
    ...SEC_HEADERS,
    'Access-Control-Allow-Origin': origin && origin !== 'null' ? origin : '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id'
  };
}

function sendJson(res, status, data, origin) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...corsHeaders(origin)
  });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin)) {
    return sendJson(res, 403, { ok: false, error: 'Origen no permitido' }, null);
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(origin));
    return res.end();
  }

  const pathname = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && pathname === '/favicon.png') {
    const iconPath = path.join(__dirname, '..', 'figma-plugin', 'icon-128.png');
    if (fs.existsSync(iconPath)) {
      res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(iconPath).pipe(res);
    }
    res.writeHead(404, SEC_HEADERS); return res.end();
  }

  if (req.method === 'GET' && pathname === '/') {
    res.writeHead(200, {
      ...SEC_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'"
    });
    return res.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>HTML to Figma — Servidor activo</title><link rel="icon" type="image/png" href="/favicon.png">
<style>body{font:14px/1.6 system-ui,sans-serif;max-width:560px;margin:60px auto;padding:0 20px;color:#1f2937}
.card{border:1px solid #d1fae5;background:#ecfdf5;border-radius:12px;padding:20px 24px}
h1{margin:0 0 8px;font-size:18px;color:#065f46}p{margin:6px 0}code{background:#d1fae5;padding:2px 6px;border-radius:4px}small{color:#6b7280}</style></head>
<body><div class="card"><h1>Servidor local activo</h1>
<p><strong>HTML to Figma (Local)</strong> está escuchando en <code>http://localhost:${PORT}</code>.</p>
<p>MCP HTTP: <code>http://localhost:${PORT}/mcp</code> · API: <code>POST /api/send-to-figma</code> · OpenAPI: <a href="/openapi.json">/openapi.json</a></p>
<p>Abre <strong>Figma Desktop</strong> → <em>Plugins → Development → HTML to Figma (local)</em>.</p>
<small>Creado por Conexión Digital MM · Uso no comercial</small></div></body></html>`);
  }

  if ((pathname.startsWith('/api/') || pathname === '/mcp') && !isAuthorized(req)) {
    return sendJson(res, 401, { ok: false, error: 'No autorizado. Envía Authorization: Bearer <H2F_API_TOKEN>.' }, origin);
  }

  if (req.method === 'GET' && pathname === '/ping') {
    return sendJson(res, 200, {
      ok: true,
      version: 2.1,
      pluginConnected: isPluginConnected(),
      mcpUrl: `http://localhost:${PORT}/mcp`,
      mcpScript: path.join(__dirname, 'mcp.js')
    }, origin);
  }

  if (req.method === 'GET' && pathname === '/openapi.json') {
    const hostHdr = req.headers.host || `localhost:${PORT}`;
    const proto = req.headers['x-forwarded-proto'] || 'http';
    return sendJson(res, 200, openApiSpec(`${proto}://${hostHdr}`), origin);
  }

  // ---- Bridge endpoints para el plugin de Figma ----
  if (req.method === 'GET' && pathname === '/bridge/status') {
    return sendJson(res, 200, { ok: true, pluginConnected: isPluginConnected(), pending: figmaQueue.length }, origin);
  }

  if (req.method === 'GET' && pathname === '/bridge/poll') {
    lastPluginPoll = Date.now();
    const job = figmaQueue.length ? figmaQueue.shift() : null;
    return sendJson(res, 200, { ok: true, job }, origin);
  }

  if (req.method === 'POST' && pathname === '/bridge/ack') {
    try {
      const body = await readJsonBody(req);
      const waiter = body.id && jobWaiters.get(body.id);
      if (waiter) {
        jobWaiters.delete(body.id);
        waiter({ ok: body.ok !== false, missing: body.missing || [], error: body.error || null, data: body.data });
      }
      return sendJson(res, 200, { ok: true }, origin);
    } catch (e) {
      return sendJson(res, 400, { ok: false, error: e.message }, origin);
    }
  }

  // ---- API REST para enviar directo a Figma (ChatGPT / apps / curl) ----
  if (req.method === 'POST' && pathname === '/api/send-to-figma') {
    try {
      const body = await readJsonBody(req);
      const out = await handleSendToFigma(body);
      return sendJson(res, 200, out, origin);
    } catch (e) {
      const msg = String((e && e.message) || e);
      console.error('✖ Error en /api/send-to-figma:', msg);
      return sendJson(res, 500, { ok: false, error: msg }, origin);
    }
  }

  // ---- Endpoint MCP sobre HTTP (Antigravity / Cursor / Claude) ----
  if (req.method === 'POST' && pathname === '/mcp') {
    try {
      const rpc = await readJsonBody(req);
      const reply = await handleMcpRpc(rpc);
      if (reply === null) {
        res.writeHead(202, { 'Access-Control-Allow-Origin': origin && origin !== 'null' ? origin : '*' });
        return res.end();
      }
      return sendJson(res, 200, reply, origin);
    } catch (e) {
      return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: String(e.message || e) } }, origin);
    }
  }

  if (req.method === 'POST' && pathname === '/capture') {
    try {
      const body = await readJsonBody(req);
      const data = await captureUrl(body);
      return sendJson(res, 200, data, origin);
    } catch (e) {
      const msg = String((e && e.message) || e);
      console.error('✖ Error capturando URL:', msg);
      return sendJson(res, 500, { ok: false, error: msg }, origin);
    }
  }

  if (req.method === 'POST' && pathname === '/capture-html') {
    try {
      const body = await readJsonBody(req);
      const data = await captureHtml(body);
      return sendJson(res, 200, data, origin);
    } catch (e) {
      const msg = String((e && e.message) || e);
      console.error('✖ Error capturando HTML:', msg);
      return sendJson(res, 500, { ok: false, error: msg }, origin);
    }
  }

  if (req.method === 'POST' && pathname === '/capture-file') {
    try {
      const body = await readJsonBody(req);
      const data = await captureFile(body);
      return sendJson(res, 200, data, origin);
    } catch (e) {
      const msg = String((e && e.message) || e);
      console.error('✖ Error capturando archivo:', msg);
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

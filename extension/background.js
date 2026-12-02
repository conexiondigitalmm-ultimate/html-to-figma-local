const sleep = ms => new Promise(r => setTimeout(r, ms));

function bufToB64(buf) {
  const b = new Uint8Array(buf);
  let s = '';
  const C = 0x8000;
  for (let i = 0; i < b.length; i += C) s += String.fromCharCode.apply(null, b.subarray(i, i + C));
  return btoa(s);
}

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

async function fetchAsDataUrl(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false };
    const res = await fetch(parsed.href, { credentials: 'include', signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { ok: false };
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_IMAGE_BYTES) return { ok: false };
    let mime = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!mime || mime === 'application/octet-stream') {
      const ext = (parsed.pathname.split('.').pop() || '').toLowerCase();
      mime = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' }[ext] || 'image/png';
    }
    return { ok: true, mime, dataUrl: 'data:' + mime + ';base64,' + bufToB64(buf) };
  } catch (e) {
    return { ok: false };
  }
}

const dbg = (target, method, params) => chrome.debugger.sendCommand(target, method, params || {});

async function run({ tabId, viewports, themes }) {
  const tab = await chrome.tabs.get(tabId);
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });

  const target = { tabId };
  const needEmu = viewports.some(v => v !== 'current') || themes.some(t => t !== 'current');
  let attached = false;
  if (needEmu) { await chrome.debugger.attach(target, '1.3'); attached = true; }

  const frames = [];
  let images = {};
  try {
    for (const v of viewports) {
      for (const t of themes) {
        if (attached) {
          if (v === 'current') await dbg(target, 'Emulation.clearDeviceMetricsOverride');
          else await dbg(target, 'Emulation.setDeviceMetricsOverride', { width: v, height: 900, deviceScaleFactor: 1, mobile: v <= 480 });
          await dbg(target, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t === 'current' ? '' : t }] });
          await sleep(1000);
        }
        const label = (v === 'current' ? 'actual' : v + 'px') + (t === 'current' ? '' : ' ' + t);
        const res = await chrome.tabs.sendMessage(tabId, { type: 'capture', label });
        if (!res || !res.ok) throw new Error(res && res.error || 'No se pudo capturar');
        Object.assign(images, res.images);
        frames.push({ name: res.name, width: res.width, height: res.height, root: res.root });
      }
    }
  } finally {
    if (attached) {
      try { await dbg(target, 'Emulation.clearDeviceMetricsOverride'); } catch (e) {}
      try { await dbg(target, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] }); } catch (e) {}
      try { await chrome.debugger.detach(target); } catch (e) {}
    }
  }

  const out = { format: 'html-to-figma-local', version: 1, source: tab.url, images, frames };
  const bytes = new TextEncoder().encode(JSON.stringify(out));
  const host = (() => { try { return new URL(tab.url).hostname; } catch (e) { return 'page'; } })();
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  await chrome.downloads.download({
    url: 'data:application/json;base64,' + bufToB64(bytes.buffer),
    filename: `html-to-figma_${host}_${stamp}.json`
  });
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  if (!sender || sender.id !== chrome.runtime.id || !msg) return;
  if (msg.type === 'fetch') { fetchAsDataUrl(msg.url).then(send); return true; }
  if (msg.type === 'run') {
    run(msg).then(() => send({ ok: true })).catch(e => send({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
});

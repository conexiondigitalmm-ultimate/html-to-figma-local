(() => {
  if (window.__h2fLoaded) return;
  window.__h2fLoaded = true;

  const SKIP = new Set(['script','style','noscript','link','meta','head','template','source','track','title','base']);
  const GENERIC = new Set(['serif','sans-serif','monospace','cursive','fantasy','system-ui','ui-sans-serif','ui-serif','ui-monospace','ui-rounded','-apple-system','blinkmacsystemfont','emoji','math','fangsong']);
  const INLINE_TAGS = new Set(['span','a','strong','b','em','i','u','s','del','ins','mark','small','sub','sup','abbr','cite','code','kbd','q','time','var','wbr','font','bdi','bdo']);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const px = v => { const n = parseFloat(v); return isNaN(n) ? 0 : n; };
  let pending = [];
  let images = {};

  // ---------- utilidades de color ----------
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });

  function parseColor(str) {
    if (!str) return null;
    str = str.trim();
    if (!str || str === 'transparent' || str === 'none') return null;
    let r, g, b, a = 1;
    const m = str.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      const raw = m[1].split(/[\s,\/]+/).filter(Boolean);
      const p = raw.map(parseFloat);
      [r, g, b] = p;
      if (raw.length > 3) a = raw[3].endsWith('%') ? p[3] / 100 : (p[3] > 1 ? p[3] / 100 : p[3]);
    } else {
      if (typeof CSS !== 'undefined' && CSS.supports && !CSS.supports('color', str)) return null;
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = 'rgba(0,0,0,0)';
      cx.fillStyle = str;
      cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data;
      r = d[0]; g = d[1]; b = d[2]; a = d[3] / 255;
    }
    if (!a || isNaN(r)) return null;
    return { r: r / 255, g: g / 255, b: b / 255, a };
  }

  function splitTop(s) {
    const out = []; let d = 0, cur = '';
    for (const ch of s) {
      if (ch === '(') d++; else if (ch === ')') d--;
      if (ch === ',' && d === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function hash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + s.length.toString(36);
  }

  // ---------- gradientes ----------
  function cssAngle(s) {
    const t = s.match(/^to\s+(.+)$/);
    if (t) {
      const w = t[1].split(/\s+/).sort().join(' ');
      const map = { top: 0, right: 90, bottom: 180, left: 270, 'right top': 45, 'bottom right': 135, 'bottom left': 225, 'left top': 315 };
      return map[w] != null ? map[w] : 180;
    }
    const n = parseFloat(s);
    if (/turn/.test(s)) return n * 360;
    if (/grad/.test(s)) return n * 0.9;
    if (/rad/.test(s)) return n * 180 / Math.PI;
    return n;
  }

  function parseGradient(layer) {
    const m = layer.match(/^(?:repeating-)?(linear|radial)-gradient\((.*)\)$/s);
    if (!m) return null;
    const kind = m[1];
    const parts = splitTop(m[2]);
    let angle = 180;
    const first = parts[0] || '';
    const isCfg = /^(to\s|-?[\d.]+(deg|turn|rad|grad))/.test(first) ||
      (kind === 'radial' && /^(circle|ellipse|closest|farthest|at\s)/.test(first));
    if (isCfg) { parts.shift(); if (kind === 'linear') angle = cssAngle(first); }
    const stops = parts.map(p => {
      const mm = p.match(/^(.*?)(?:\s+(-?[\d.]+)(%|px|em|rem))?(?:\s+(-?[\d.]+)(%|px|em|rem))?$/);
      const colStr = (mm ? mm[1] : p).trim();
      const pos = mm && mm[2] !== undefined && mm[3] === '%' ? parseFloat(mm[2]) / 100 : null;
      return { color: parseColor(colStr), pos };
    });
    if (stops.length < 2 || stops.every(s => !s.color)) return null;
    if (stops[0].pos == null) stops[0].pos = 0;
    if (stops[stops.length - 1].pos == null) stops[stops.length - 1].pos = 1;
    let i = 0;
    while (i < stops.length) {
      if (stops[i].pos == null) {
        let j = i; while (stops[j].pos == null) j++;
        const a = stops[i - 1].pos, b = stops[j].pos;
        for (let k = i; k < j; k++) stops[k].pos = a + (b - a) * (k - i + 1) / (j - i + 1);
        i = j;
      } else i++;
    }
    let prev = 0;
    stops.forEach(s => { s.pos = Math.min(1, Math.max(prev, Math.max(0, s.pos))); prev = s.pos; });
    stops.forEach((s, idx) => {
      if (!s.color) {
        const ref = stops.slice(0, idx).reverse().find(x => x.color) || stops.slice(idx + 1).find(x => x.color);
        s.color = ref ? { r: ref.color.r, g: ref.color.g, b: ref.color.b, a: 0 } : { r: 0, g: 0, b: 0, a: 0 };
      }
    });
    return { type: 'GRADIENT', kind, angle, stops: stops.map(s => ({ pos: s.pos, color: s.color })) };
  }

  // ---------- fondos ----------
  function absUrl(u) { try { return new URL(u, document.baseURI).href; } catch (e) { return u; } }

  function bgMode(size, rep) {
    if (size === 'cover') return 'FILL';
    if (size === 'contain') return 'FIT';
    if (/^(repeat|space|round)/.test(rep || '') && (!size || size === 'auto' || size === 'auto auto')) return 'TILE';
    return 'FILL';
  }

  function bgFills(cs) {
    const fills = [];
    const c = parseColor(cs.backgroundColor);
    if (c) fills.push({ type: 'SOLID', color: c });
    const imgs = cs.backgroundImage && cs.backgroundImage !== 'none' ? splitTop(cs.backgroundImage) : [];
    const sizes = splitTop(cs.backgroundSize || 'auto');
    const reps = splitTop(cs.backgroundRepeat || 'repeat');
    const layers = [];
    imgs.forEach((l, i) => {
      const um = l.match(/^url\((["']?)(.*)\1\)$/s);
      if (um && um[2] && !um[2].startsWith('#')) {
        layers.push({ type: 'IMAGE', url: absUrl(um[2]), mode: bgMode(sizes[i % sizes.length], reps[i % reps.length]) });
      } else {
        const g = parseGradient(l);
        if (g) layers.push(g);
      }
    });
    layers.reverse().forEach(l => fills.push(l));
    return fills;
  }

  function parseShadows(v) {
    if (!v || v === 'none') return [];
    return splitTop(v).map(s => {
      const cm = s.match(/rgba?\([^)]*\)|color\([^)]*\)|ok(?:lch|lab)\([^)]*\)|lab\([^)]*\)|lch\([^)]*\)|hsla?\([^)]*\)|#[0-9a-fA-F]{3,8}/);
      const color = cm ? parseColor(cm[0]) : { r: 0, g: 0, b: 0, a: 0.25 };
      if (!color) return null;
      const rest = cm ? s.replace(cm[0], '') : s;
      const nums = (rest.match(/-?[\d.]+/g) || []).map(parseFloat);
      return { inset: /\binset\b/.test(rest), x: nums[0] || 0, y: nums[1] || 0, blur: nums[2] || 0, spread: nums[3] || 0, color };
    }).filter(Boolean);
  }

  function strokeOf(cs, hidden) {
    if (hidden) return null;
    const bw = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
    const bs = [cs.borderTopStyle, cs.borderRightStyle, cs.borderBottomStyle, cs.borderLeftStyle];
    const bc = [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
    for (let i = 0; i < 4; i++) if (bs[i] === 'none' || bs[i] === 'hidden') bw[i] = 0;
    if (!bw.some(v => v > 0)) return null;
    for (let i = 0; i < 4; i++) {
      if (bw[i] > 0) {
        const c = parseColor(bc[i]);
        if (c) return { w: bw, color: c, style: bs[i] };
      }
    }
    return null;
  }

  function radiusOf(cs, w, h) {
    const lim = Math.min(w, h) / 2;
    const one = v => {
      const t = (v || '0').split(' ')[0];
      const n = parseFloat(t) || 0;
      return Math.min(lim, t.endsWith('%') ? Math.min(w, h) * n / 100 : n);
    };
    return [one(cs.borderTopLeftRadius), one(cs.borderTopRightRadius), one(cs.borderBottomRightRadius), one(cs.borderBottomLeftRadius)];
  }

  function cleanLayerName(el, tag) {
    const aria = el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('title'));
    if (aria && aria.trim().length <= 36) return aria.trim();
    const map = {
      header: 'Header', footer: 'Footer', nav: 'Navigation', main: 'Main', section: 'Section',
      article: 'Article', aside: 'Sidebar', button: 'Button', a: 'Link', img: 'Image',
      input: 'Input', textarea: 'Textarea', select: 'Select', form: 'Form',
      ul: 'List', ol: 'List', li: 'List Item', figure: 'Figure', video: 'Video',
      h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', h4: 'Heading 4', h5: 'Heading 5', h6: 'Heading 6', p: 'Paragraph'
    };
    if (map[tag]) return map[tag];
    if (el.id) return el.id.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).slice(0, 32);
    return 'Container';
  }

  function nearestHref(el) {
    try {
      const a = el && el.closest ? el.closest('a[href]') : null;
      if (!a) return null;
      const raw = (a.getAttribute('href') || '').trim();
      if (!raw || raw.startsWith('javascript:') || raw === '#') return null;
      return absUrl(raw);
    } catch (e) { return null; }
  }

  // ---------- texto ----------
  function fontInfo(cs) {
    const fams = cs.fontFamily.split(',').map(f => f.trim().replace(/^["']|["']$/g, '')).filter(f => f && !GENERIC.has(f.toLowerCase()));
    return { families: fams.length ? fams.slice(0, 4) : ['Inter'], weight: parseInt(cs.fontWeight) || 400, italic: /italic|oblique/.test(cs.fontStyle) };
  }

  function transformText(t, cs) {
    const tt = cs.textTransform;
    if (tt === 'uppercase') return t.toUpperCase();
    if (tt === 'lowercase') return t.toLowerCase();
    if (tt === 'capitalize') return t.replace(/(^|\s)(\S)/g, (_, a, b) => a + b.toUpperCase());
    return t;
  }

  function makeText(chars, cs, box, lines, lh, extra) {
    const rawFill = (extra && extra.color) || cs.webkitTextFillColor || cs.color;
    const color = parseColor(rawFill);
    const sw = px(cs.webkitTextStrokeWidth);
    const sc = sw > 0 ? parseColor(cs.webkitTextStrokeColor) : null;
    const textStroke = sc ? { w: sw, color: sc } : null;
    if (!color && !textStroke) return null;
    const align = { start: 'left', end: 'right', left: 'left', right: 'right', center: 'center', justify: 'left' }[cs.textAlign] || 'left';
    return Object.assign({
      type: 'TEXT', name: chars.slice(0, 30), cleanName: chars.slice(0, 30),
      x: box.left, y: box.top, w: box.width, h: box.height,
      chars, font: fontInfo(cs), size: px(cs.fontSize), color, textStroke,
      lineHeight: lh, letterSpacing: cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing),
      align, underline: /underline/.test(cs.textDecorationLine), strike: /line-through/.test(cs.textDecorationLine),
      lines
    }, extra && extra.props || {});
  }

  function hasVisualBox(el, cs) {
    if (bgFills(cs).length > 0) return true;
    if (strokeOf(cs, false)) return true;
    if (parseShadows(cs.boxShadow).length > 0) return true;
    if (cs.display !== 'inline') return true;
    if (cs.position === 'absolute' || cs.position === 'fixed') return true;
    for (const p of ['::before', '::after']) {
      const pcs = getComputedStyle(el, p);
      if (pcs.content && pcs.content !== 'none' && pcs.content !== 'normal' && pcs.display !== 'none') {
        const txt = unquoteCssContent(pcs.content);
        if (isIconGlyph(txt, pcs.fontFamily)) return true;
        if (bgFills(pcs).length > 0) return true;
      }
    }
    return false;
  }

  function canMergeRichText(el) {
    let hasInlineElem = false;
    let hasText = false;
    function inspect(node) {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          if (/\S/.test(c.nodeValue || '')) hasText = true;
        } else if (c.nodeType === 1) {
          const t = c.tagName.toLowerCase();
          if (SKIP.has(t)) continue;
          if (t === 'br') { hasInlineElem = true; continue; }
          const cs = getComputedStyle(c);
          if (cs.display === 'none' || parseFloat(cs.opacity) === 0) continue;
          if (!INLINE_TAGS.has(t)) return false;
          if (hasVisualBox(c, cs)) return false;
          hasInlineElem = true;
          if (!inspect(c)) return false;
        }
      }
      return true;
    }
    if (!inspect(el)) return false;
    return hasInlineElem && hasText;
  }

  function buildRichText(el, elCs) {
    if (elCs.visibility !== 'visible') return null;
    const rawSegs = [];
    function collect(node, curCs, curHref) {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          const v = c.nodeValue || '';
          if (v) rawSegs.push({ text: v, cs: curCs, href: curHref });
        } else if (c.nodeType === 1) {
          const t = c.tagName.toLowerCase();
          if (SKIP.has(t)) continue;
          if (t === 'br') { rawSegs.push({ text: '\n', cs: curCs, href: curHref, br: true }); continue; }
          const cs = getComputedStyle(c);
          if (cs.display === 'none' || cs.visibility !== 'visible' || parseFloat(cs.opacity) === 0) continue;
          const href = t === 'a' && c.getAttribute('href') ? nearestHref(c) : curHref;
          collect(c, cs, href);
        }
      }
    }
    collect(el, elCs, nearestHref(el));

    let full = '';
    const runs = [];
    let prevEndedSpace = true;
    for (const seg of rawSegs) {
      let s = seg.text;
      if (seg.br) {
        full = full.replace(/[ \t]+$/, '') + '\n';
        prevEndedSpace = true;
        continue;
      }
      const ws = seg.cs.whiteSpace;
      if (ws !== 'pre' && ws !== 'pre-wrap' && ws !== 'break-spaces') {
        s = s.replace(/\s+/g, ' ');
        if (prevEndedSpace && s.startsWith(' ')) s = s.slice(1);
      }
      if (!s) continue;
      s = transformText(s, seg.cs);
      const start = full.length;
      full += s;
      const end = full.length;
      prevEndedSpace = /\s$/.test(s);
      const col = parseColor(seg.cs.color);
      if (col && end > start) {
        runs.push({
          start, end,
          font: fontInfo(seg.cs),
          size: px(seg.cs.fontSize),
          color: col,
          letterSpacing: seg.cs.letterSpacing === 'normal' ? 0 : px(seg.cs.letterSpacing),
          underline: /underline/.test(seg.cs.textDecorationLine),
          strike: /line-through/.test(seg.cs.textDecorationLine),
          href: seg.href || null
        });
      }
    }
    full = full.replace(/[ \t]+$/, '');
    if (!full || !/\S/.test(full)) return null;
    for (const r of runs) { if (r.end > full.length) r.end = full.length; }
    const validRuns = runs.filter(r => r.end > r.start);

    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter(r => r.width > 0.5 && r.height > 0.5);
    if (!rects.length) return null;
    rects.sort((a, b) => a.top - b.top || a.left - b.left);
    const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
    const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom));
    let lines = 1, lastTop = rects[0].top;
    const fs = px(elCs.fontSize);
    for (const r of rects) { if (r.top - lastTop > Math.max(3, fs * 0.5)) { lines++; lastTop = r.top; } }
    const lh = elCs.lineHeight === 'normal' ? null : px(elCs.lineHeight);
    let boxTop = top, height = bottom - top;
    if (lh) { boxTop = rects[0].top - (lh - rects[0].height) / 2; height = lines * lh; }

    let boxLeft = left, boxWidth = right - left;
    const align = { start: 'left', end: 'right', left: 'left', right: 'right', center: 'center', justify: 'left' }[elCs.textAlign] || 'left';
    if (lines > 1 && (align === 'center' || align === 'right')) {
      const er = el.getBoundingClientRect();
      const pl = px(elCs.paddingLeft), pr = px(elCs.paddingRight), bl = px(elCs.borderLeftWidth), br = px(elCs.borderRightWidth);
      const innerW = er.width - pl - pr - bl - br;
      if (innerW > boxWidth) { boxLeft = er.left + pl + bl; boxWidth = innerW; }
    }

    return makeText(full, elCs, { left: boxLeft + scrollX, top: boxTop + scrollY, width: boxWidth, height }, lines, lh, {
      props: { runs: validRuns, href: nearestHref(el) }
    });
  }

  function textNode(tn, fallbackEl) {
    const el = tn.parentElement || fallbackEl;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible') return null;
    const ws = cs.whiteSpace;
    let t = tn.nodeValue;
    if (ws === 'pre' || ws === 'pre-wrap' || ws === 'break-spaces') t = t.replace(/\n$/, '');
    else if (ws === 'pre-line') t = t.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim();
    else t = t.replace(/\s+/g, ' ').trim();
    if (!t || !/\S/.test(t)) return null;
    t = transformText(t, cs);

    const range = document.createRange();
    range.selectNodeContents(tn);
    const rects = [...range.getClientRects()].filter(r => r.width > 0 || r.height > 0);
    if (!rects.length) return null;
    rects.sort((a, b) => a.top - b.top || a.left - b.left);
    const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right));
    const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom));
    let lines = 1, lastTop = rects[0].top;
    const fs = px(cs.fontSize);
    for (const r of rects) { if (r.top - lastTop > Math.max(3, fs * 0.5)) { lines++; lastTop = r.top; } }
    const lh = cs.lineHeight === 'normal' ? null : px(cs.lineHeight);
    let boxTop = top, height = bottom - top;
    if (lh) { boxTop = rects[0].top - (lh - rects[0].height) / 2; height = lines * lh; }

    let boxLeft = left, boxWidth = right - left;
    const align = { start: 'left', end: 'right', left: 'left', right: 'right', center: 'center', justify: 'left' }[cs.textAlign] || 'left';
    if (lines > 1 && (align === 'center' || align === 'right') && el.childNodes.length === 1) {
      const er = el.getBoundingClientRect();
      const pl = px(cs.paddingLeft), pr = px(cs.paddingRight), bl = px(cs.borderLeftWidth), br = px(cs.borderRightWidth);
      const innerW = er.width - pl - pr - bl - br;
      if (innerW > boxWidth) { boxLeft = er.left + pl + bl; boxWidth = innerW; }
    }

    return makeText(t, cs, { left: boxLeft + scrollX, top: boxTop + scrollY, width: boxWidth, height }, lines, lh, {
      props: { href: nearestHref(el) }
    });
  }

  function formText(el, cs, r) {
    const tag = el.tagName.toLowerCase();
    let val = '', color = cs.color;
    if (tag === 'select') {
      const o = el.selectedOptions && el.selectedOptions[0];
      val = o ? o.textContent.trim() : '';
    } else {
      const type = (el.type || '').toLowerCase();
      if (['checkbox','radio','range','color','file','hidden','image'].includes(type)) return null;
      val = el.value || '';
      if (type === 'password') val = '•'.repeat(val.length);
      if (!val) { val = el.placeholder || ''; color = getComputedStyle(el, '::placeholder').color; }
    }
    if (!val) return null;
    val = transformText(val, cs);
    const bl = px(cs.borderLeftWidth), br = px(cs.borderRightWidth), bt = px(cs.borderTopWidth), bb = px(cs.borderBottomWidth);
    const pl = px(cs.paddingLeft), pr = px(cs.paddingRight), pt = px(cs.paddingTop), pb = px(cs.paddingBottom);
    const left = r.left + bl + pl, width = r.width - bl - br - pl - pr;
    const top = r.top + bt + pt, height = r.height - bt - bb - pt - pb;
    const fs = px(cs.fontSize);
    const lh = cs.lineHeight === 'normal' ? fs * 1.2 : px(cs.lineHeight);
    const multi = tag === 'textarea';
    const y = multi ? top : top + (height - lh) / 2;
    return makeText(val, cs, { left: left + scrollX, top: y + scrollY, width, height: multi ? height : lh }, multi ? 2 : 1, lh, { color });
  }

  // ---------- SVG ----------
  function svgString(el, w, h) {
    const clone = el.cloneNode(true);
    const src = [el, ...el.querySelectorAll('*')], dst = [clone, ...clone.querySelectorAll('*')];
    const props = ['fill','stroke','stroke-width','opacity','fill-opacity','stroke-opacity','stroke-linecap','stroke-linejoin','stroke-dasharray','fill-rule','clip-rule'];
    src.forEach((s, i) => {
      const d = dst[i], c = getComputedStyle(s);
      for (const p of props) {
        let v = c.getPropertyValue(p);
        if (v) d.setAttribute(p, v.replace(/url\(["']?(.*?)["']?\)/, 'url($1)'));
      }
      if (s.tagName.toLowerCase() === 'stop') {
        d.setAttribute('stop-color', c.getPropertyValue('stop-color'));
        d.setAttribute('stop-opacity', c.getPropertyValue('stop-opacity'));
      }
    });
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    if (!clone.getAttribute('viewBox')) {
      const ow = parseFloat(el.getAttribute('width')), oh = parseFloat(el.getAttribute('height'));
      clone.setAttribute('viewBox', `0 0 ${ow || w} ${oh || h}`);
    }
    clone.setAttribute('width', w); clone.setAttribute('height', h);
    return new XMLSerializer().serializeToString(clone);
  }

  function fixSvg(text, w, h) {
    try {
      const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
      const s = doc.documentElement;
      if (s.tagName.toLowerCase() !== 'svg') return text;
      if (!s.getAttribute('viewBox')) {
        const ow = parseFloat(s.getAttribute('width')), oh = parseFloat(s.getAttribute('height'));
        if (ow && oh) s.setAttribute('viewBox', `0 0 ${ow} ${oh}`);
      }
      s.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      s.setAttribute('width', w); s.setAttribute('height', h);
      return new XMLSerializer().serializeToString(s);
    } catch (e) { return text; }
  }

  // ---------- pseudo-elementos (::before / ::after) ----------
  const ICON_FONT_RX = /awesome|icon|icomoon|flaticon|dashicons|material|feather|remix|tabler|lucide|bootstrap|elementskit|eicons|themify|line-awesome|etmodules|eleganticons|ionicon|fa-/i;

  function unquoteCssContent(c) {
    if (!c || c === 'none' || c === 'normal' || c === '""' || c === "''") return '';
    if ((c.startsWith('"') && c.endsWith('"')) || (c.startsWith("'") && c.endsWith("'"))) {
      try { return JSON.parse('"' + c.slice(1, -1).replace(/\\"/g, '"').replace(/"/g, '\\"') + '"'); }
      catch (e) { return c.slice(1, -1); }
    }
    return '';
  }

  function isIconGlyph(text, fontFamily) {
    if (!text || text.length > 3) return false;
    const code = text.codePointAt(0) || 0;
    if (code >= 0xE000 && code <= 0xF8FF) return true;
    if (ICON_FONT_RX.test(fontFamily || '')) return true;
    return false;
  }

  function rasterizeIcon(text, pcs, w, h) {
    const scale = 3;
    const fs = px(pcs.fontSize) || Math.min(w, h) || 16;
    const cw = Math.max(Math.ceil(w || fs), Math.ceil(fs));
    const ch = Math.max(Math.ceil(h || fs), Math.ceil(fs));
    const c = document.createElement('canvas');
    c.width = Math.min(4096, Math.max(1, cw * scale));
    c.height = Math.min(4096, Math.max(1, ch * scale));
    const ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    ctx.font = `${pcs.fontStyle || 'normal'} ${pcs.fontWeight || '400'} ${fs}px ${pcs.fontFamily}`;
    ctx.fillStyle = pcs.color || '#000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cw / 2, ch / 2);
    return { dataUrl: c.toDataURL('image/png'), w: cw, h: ch };
  }

  function pseudoNode(el, pseudo, cs, r, hasKids) {
    const pcs = getComputedStyle(el, pseudo);
    if (!pcs.content || pcs.content === 'none' || pcs.content === 'normal') return null;
    if (pcs.display === 'none' || pcs.visibility !== 'visible' || parseFloat(pcs.opacity) === 0) return null;

    const txt = unquoteCssContent(pcs.content);
    if (isIconGlyph(txt, pcs.fontFamily)) {
      const col = parseColor(pcs.color);
      if (!col) return null;
      const fs = px(pcs.fontSize) || 16;
      let iw = hasKids ? Math.max(fs, px(pcs.width) || 0) : Math.max(r.width, fs);
      let ih = hasKids ? Math.max(fs, px(pcs.height) || 0) : Math.max(r.height, fs);
      if (iw <= 0 || ih <= 0) return null;
      const { dataUrl, w, h } = rasterizeIcon(txt, pcs, iw, ih);
      let x = r.left + scrollX, y = r.top + scrollY;
      if (hasKids) {
        const pl = px(cs.paddingLeft), pr = px(cs.paddingRight);
        x = pseudo === '::after' ? (r.right - pr - w) + scrollX : (r.left + pl) + scrollX;
        y = r.top + (r.height - h) / 2 + scrollY;
      } else {
        x = r.left + (r.width - w) / 2 + scrollX;
        y = r.top + (r.height - h) / 2 + scrollY;
      }
      const id = 'ic' + hash(txt + '|' + pcs.fontFamily + '|' + pcs.fontWeight + '|' + fs + '|' + pcs.color + '|' + w + 'x' + h);
      images[id] = dataUrl;
      return {
        type: 'FRAME', name: 'icon' + pseudo, cleanName: 'Icon', x, y, w, h,
        fills: [{ type: 'IMAGE', imageId: id, mode: 'FIT' }],
        stroke: null, shadows: [], opacity: parseFloat(pcs.opacity) || 1,
        clip: false, radius: [0, 0, 0, 0], children: [], _z: zKey(pcs), abs: true
      };
    }

    const fills = bgFills(pcs);
    const stroke = strokeOf(pcs, false);
    const shadows = parseShadows(pcs.boxShadow);
    if (!fills.length && !stroke && !shadows.length) return null;

    const isAbs = pcs.position === 'absolute' || pcs.position === 'fixed';
    let pw = px(pcs.width), ph = px(pcs.height);
    if (pw <= 0 && isAbs) {
      const l = pcs.left !== 'auto' ? px(pcs.left) : null;
      const ri = pcs.right !== 'auto' ? px(pcs.right) : null;
      if (l !== null && ri !== null) pw = Math.max(0, r.width - l - ri);
    }
    if (ph <= 0 && isAbs) {
      const t = pcs.top !== 'auto' ? px(pcs.top) : null;
      const b = pcs.bottom !== 'auto' ? px(pcs.bottom) : null;
      if (t !== null && b !== null) ph = Math.max(0, r.height - t - b);
    }
    if (pw <= 0.5 || ph <= 0.5 || (r.width <= 1 && r.height <= 1)) return null;

    let x = r.left + scrollX, y = r.top + scrollY;
    if (isAbs) {
      if (pcs.left !== 'auto') x = r.left + px(pcs.left) + scrollX;
      else if (pcs.right !== 'auto') x = r.right - px(pcs.right) - pw + scrollX;
      if (pcs.top !== 'auto') y = r.top + px(pcs.top) + scrollY;
      else if (pcs.bottom !== 'auto') y = r.bottom - px(pcs.bottom) - ph + scrollY;
    }

    const pNode = {
      type: 'FRAME', name: pseudo, cleanName: pseudo === '::before' ? 'Background Layer' : 'Overlay Layer',
      x, y, w: pw, h: ph, fills, stroke, shadows, opacity: parseFloat(pcs.opacity) || 1,
      clip: false, radius: radiusOf(pcs, pw, ph), children: [],
      _z: isAbs && pcs.zIndex !== 'auto' ? zKey(pcs) : (pseudo === '::before' ? -0.5 : 0.1), abs: true
    };
    if (fills.some(f => f.type === 'IMAGE')) pending.push(pNode);
    return pNode;
  }

  // ---------- recorrido del DOM ----------
  function zKey(cs) {
    if (cs.position === 'static') return 0;
    const z = cs.zIndex === 'auto' ? 0 : parseInt(cs.zIndex) || 0;
    return z < 0 ? z : z + 0.5;
  }

  function childrenOf(el) {
    const out = [];
    let nodes;
    if (el.tagName === 'SLOT') nodes = el.assignedNodes({ flatten: true });
    else if (el.shadowRoot) nodes = el.shadowRoot.childNodes;
    else nodes = el.childNodes;
    for (const c of nodes) {
      if (c.nodeType === 1) out.push(...walk(c));
      else if (c.nodeType === 3) { const t = textNode(c, el); if (t) out.push(t); }
    }
    return out.map((n, i) => [n, i]).sort((a, b) => (a[0]._z || 0) - (b[0]._z || 0) || a[1] - b[1]).map(a => a[0]);
  }

  function flexLayoutInfo(cs) {
    if (cs.display !== 'flex' && cs.display !== 'inline-flex') return null;
    const dir = cs.flexDirection || 'row';
    const vertical = dir.startsWith('column');
    const gap = vertical ? (px(cs.rowGap) || px(cs.gap)) : (px(cs.columnGap) || px(cs.gap));
    const counterGap = vertical ? (px(cs.columnGap) || px(cs.gap)) : (px(cs.rowGap) || px(cs.gap));
    return {
      mode: vertical ? 'VERTICAL' : 'HORIZONTAL',
      reverse: dir.endsWith('reverse'),
      wrap: cs.flexWrap === 'wrap' || cs.flexWrap === 'wrap-reverse',
      gap: Math.max(0, gap),
      counterGap: Math.max(0, counterGap),
      pad: [px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), px(cs.paddingLeft)],
      justify: cs.justifyContent || 'flex-start',
      align: cs.alignItems || 'stretch'
    };
  }

  function walk(el) {
    const tag = el.tagName.toLowerCase();
    if (SKIP.has(tag)) return [];
    const cs = getComputedStyle(el);
    if (cs.display === 'none') return [];
    if (cs.display === 'contents') return childrenOf(el);
    const op = parseFloat(cs.opacity);
    if (op === 0) return [];
    const hidden = cs.visibility !== 'visible';
    const r = el.getBoundingClientRect();
    let x = r.left + scrollX, y = r.top + scrollY, w = r.width, h = r.height;

    const isRootTag = tag === 'html' || tag === 'body';
    if (tag === 'body') {
      w = Math.max(w, el.scrollWidth, innerWidth);
      h = Math.max(h, el.scrollHeight);
    }

    const cls = el.classList && el.classList[0];
    const name = tag + (el.id ? '#' + el.id : cls ? '.' + cls : '');
    const cleanName = cleanLayerName(el, tag);

    if (tag === 'svg') {
      if (hidden || w <= 0 || h <= 0) return [];
      return [{ type: 'SVG', name: el.getAttribute('aria-label') || 'svg', cleanName: 'Vector', x, y, w, h, svg: svgString(el, w, h), opacity: op, _z: zKey(cs), abs: cs.position === 'absolute' || cs.position === 'fixed' }];
    }

    const fills = hidden ? [] : bgFills(cs);
    const stroke = strokeOf(cs, hidden);
    const shadows = hidden ? [] : parseShadows(cs.boxShadow);
    const clipX = ['hidden', 'clip', 'scroll', 'auto'].includes(cs.overflowX);
    const clipY = ['hidden', 'clip', 'scroll', 'auto'].includes(cs.overflowY);
    const clip = isRootTag ? false : (clipY || (clipX && el.scrollHeight <= r.height + 2));

    const node = {
      type: 'FRAME', name, cleanName, x, y, w, h, fills, stroke, shadows, opacity: op,
      clip, radius: radiusOf(cs, w, h), children: [], _z: zKey(cs),
      abs: cs.position === 'absolute' || cs.position === 'fixed',
      layout: isRootTag ? null : flexLayoutInfo(cs),
      href: tag === 'a' ? nearestHref(el) : null
    };

    if (tag === 'img') {
      const src = el.currentSrc || el.src;
      if (src && !hidden) { node.fills.push({ type: 'IMAGE', url: absUrl(src), mode: /contain|scale-down|none/.test(cs.objectFit) ? 'FIT' : 'FILL' }); node.isImgTag = true; node._imgEl = el; pending.push(node); }
    } else if (tag === 'canvas') {
      try { node.fills.push({ type: 'IMAGE', url: el.toDataURL('image/png'), mode: 'FILL' }); pending.push(node); } catch (e) {}
    } else if (tag === 'video') {
      if (el.poster && !hidden) { node.fills.push({ type: 'IMAGE', url: absUrl(el.poster), mode: 'FILL' }); pending.push(node); }
    } else if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      const t = formText(el, cs, r);
      if (t) node.children.push(t);
    } else if (tag !== 'iframe') {
      if (!hidden && canMergeRichText(el)) {
        const rt = buildRichText(el, cs);
        if (rt) node.children.push(rt);
      } else {
        node.children = childrenOf(el);
      }
    }
    if (!hidden && !isRootTag && tag !== 'img' && tag !== 'canvas' && tag !== 'video') {
      const hasKids = node.children.length > 0;
      const beforeNode = pseudoNode(el, '::before', cs, r, hasKids);
      if (beforeNode) node.children.unshift(beforeNode);
      const afterNode = pseudoNode(el, '::after', cs, r, hasKids);
      if (afterNode) node.children.push(afterNode);
      if (beforeNode || afterNode) {
        node.children = node.children.map((n, i) => [n, i]).sort((a, b) => (a[0]._z || 0) - (b[0]._z || 0) || a[1] - b[1]).map(a => a[0]);
      }
    }
    if (node.fills.some(f => f.type === 'IMAGE') && !pending.includes(node)) pending.push(node);

    const hasVisual = node.fills.length || stroke || shadows.length || tag === 'img';
    if (!hasVisual && !node.children.length) return [];
    if (w <= 0.01 && h <= 0.01) return node.children;
    if (cs.position === 'static' && op === 1 && node.children.length) {
      const maxChildZ = Math.max(...node.children.map(c => c._z || 0));
      if (maxChildZ > node._z) node._z = maxChildZ;
    }
    return [node];
  }

  // ---------- imágenes ----------
  function decodeDataUrl(u) {
    const i = u.indexOf(',');
    const head = u.slice(0, i), body = u.slice(i + 1);
    if (/;base64/.test(head)) {
      const bin = atob(body);
      const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    }
    return decodeURIComponent(body);
  }

  function tryDrawDomImg(el) {
    try {
      if (!el || !el.complete || !el.naturalWidth) return null;
      let w = el.naturalWidth, h = el.naturalHeight;
      const k = Math.min(1, 2048 / Math.max(w, h));
      w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(el, 0, 0, w, h);
      return { mime: 'image/png', dataUrl: c.toDataURL('image/png') };
    } catch (e) { return null; }
  }

  async function loadImage(url, domEl) {
    let mime, dataUrl;
    if (url.startsWith('data:')) {
      dataUrl = url; mime = (url.match(/^data:([^;,]+)/) || [, 'image/png'])[1];
    } else if (url.startsWith('blob:')) {
      const blob = await (await fetch(url)).blob();
      dataUrl = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
      mime = blob.type;
    } else {
      const res = await chrome.runtime.sendMessage({ type: 'fetch', url });
      if (res && res.ok) { dataUrl = res.dataUrl; mime = res.mime; }
      else { const fb = tryDrawDomImg(domEl); if (fb) return fb; throw new Error('fetch failed'); }
    }
    return { mime, dataUrl };
  }

  async function toPng(dataUrl) {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
    let w = img.naturalWidth || 512, h = img.naturalHeight || 512;
    const k = Math.min(1, 2048 / Math.max(w, h));
    w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/png');
  }

  async function runPool(items, concurrency, fn) {
    let idx = 0;
    const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (idx < items.length) { const cur = items[idx++]; await fn(cur); }
    });
    await Promise.all(workers);
  }

  async function resolveImages() {
    const cache = new Map();
    const get = (url, domEl) => {
      if (!cache.has(url)) cache.set(url, loadImage(url, domEl).catch(() => null));
      return cache.get(url);
    };
    await runPool(pending, 6, async node => {
      const domEl = node._imgEl;
      delete node._imgEl;
      const out = [];
      for (const f of node.fills) {
        if (f.type !== 'IMAGE') { out.push(f); continue; }
        const r = await get(f.url, domEl);
        if (!r) {
          if (node.isImgTag) out.push({ type: 'SOLID', color: { r: 0.9, g: 0.9, b: 0.9, a: 1 } });
          continue;
        }
        const hasFrameStyle = node.stroke || (node.shadows && node.shadows.length) || (node.radius && node.radius.some(v => v > 0));
        if (r.mime === 'image/svg+xml' && node.isImgTag && !hasFrameStyle) {
          try { node.type = 'SVG'; node.svg = fixSvg(decodeDataUrl(r.dataUrl), node.w, node.h); continue; } catch (e) { node.type = 'FRAME'; }
        }
        let data = r.dataUrl;
        if (!/^data:image\/(png|jpeg|gif);/.test(data)) {
          try { data = await toPng(data); } catch (e) {
            if (node.isImgTag) out.push({ type: 'SOLID', color: { r: 0.9, g: 0.9, b: 0.9, a: 1 } });
            continue;
          }
        }
        const id = 'i' + hash(f.url);
        images[id] = data;
        out.push({ type: 'IMAGE', imageId: id, mode: f.mode });
      }
      node.fills = out;
    });
  }

  // ---------- captura ----------
  function forceEagerImages() {
    for (const img of document.querySelectorAll('img')) {
      try {
        if (img.loading === 'lazy') img.loading = 'eager';
        const ds = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original');
        if (ds && (!img.currentSrc || img.currentSrc.startsWith('data:image/svg') || img.currentSrc.startsWith('data:image/gif'))) img.src = ds;
      } catch (e) {}
    }
    for (const el of document.querySelectorAll('[data-bg],[data-background],[data-background-image],[data-lazy-bg]')) {
      try {
        const bg = el.getAttribute('data-bg') || el.getAttribute('data-background') || el.getAttribute('data-background-image') || el.getAttribute('data-lazy-bg');
        if (bg && getComputedStyle(el).backgroundImage === 'none') el.style.backgroundImage = bg.startsWith('url(') ? bg : `url("${bg}")`;
      } catch (e) {}
    }
  }

  async function autoscroll() {
    forceEagerImages();
    let y = 0, steps = 0;
    const step = Math.max(300, Math.round(innerHeight * 0.65));
    while (steps < 80) {
      const maxH = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
      window.scrollTo({ top: y, left: 0, behavior: 'instant' });
      await sleep(200);
      if (y + innerHeight >= maxH) break;
      y += step;
      steps++;
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    await sleep(450);
    forceEagerImages();
  }

  async function capture(el, label) {
    try { await document.fonts.ready; } catch (e) {}
    const isPage = el === document.documentElement;
    if (isPage) await autoscroll();
    document.querySelectorAll('.elementor-invisible').forEach(e => e.classList.remove('elementor-invisible'));
    try { document.getAnimations().forEach(a => { try { if (a.playState === 'running' || a.playState === 'pending') a.finish(); } catch (e) {} }); } catch (e) {}
    pending = []; images = {};
    const list = walk(el);
    if (!list.length) throw new Error('El elemento no tiene contenido visible.');
    const root = list[0];
    if (isPage) {
      root.x = 0; root.y = 0;
      root.w = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0, innerWidth);
      root.h = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
      root.clip = true;
      root.name = document.title || location.hostname;
      root.cleanName = root.name;
      if (!root.fills.some(f => f.type === 'SOLID')) {
        const bodyBg = parseColor(getComputedStyle(document.body).backgroundColor);
        root.fills.unshift({ type: 'SOLID', color: bodyBg || { r: 1, g: 1, b: 1, a: 1 } });
      }
    }
    await resolveImages();
    return { name: (document.title || location.hostname) + ' — ' + label, width: isPage ? innerWidth : root.w, height: root.h, root, images };
  }

  // ---------- selección ----------
  function toast(msg) {
    const d = document.createElement('div');
    d.textContent = msg;
    d.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#111;color:#fff;padding:10px 14px;border-radius:8px;font:13px system-ui';
    document.documentElement.appendChild(d);
    setTimeout(() => d.remove(), 3000);
  }

  function pick() {
    return new Promise(resolve => {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;outline:2px solid #0d99ff;background:rgba(13,153,255,.15)';
      document.documentElement.appendChild(box);
      toast('Haz clic en el elemento a capturar (Esc para cancelar)');
      let cur = null;
      const move = e => {
        const t = document.elementFromPoint(e.clientX, e.clientY);
        if (!t || t === box) return;
        cur = t;
        const r = t.getBoundingClientRect();
        Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      };
      const cleanup = () => {
        document.removeEventListener('mousemove', move, true);
        document.removeEventListener('click', click, true);
        document.removeEventListener('keydown', key, true);
        box.remove();
      };
      const click = e => { e.preventDefault(); e.stopPropagation(); cleanup(); resolve(cur); };
      const key = e => { if (e.key === 'Escape') { cleanup(); resolve(null); } };
      document.addEventListener('mousemove', move, true);
      document.addEventListener('click', click, true);
      document.addEventListener('keydown', key, true);
    });
  }

  function downloadJSON(obj) {
    const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `html-to-figma_selection_${Date.now()}.json`;
    document.documentElement.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  chrome.runtime.onMessage.addListener((msg, _s, send) => {
    if (msg.type === 'capture') {
      capture(document.documentElement, msg.label)
        .then(r => send({ ok: true, ...r }))
        .catch(e => send({ ok: false, error: String(e && e.message || e) }));
      return true;
    }
    if (msg.type === 'pickAndDownload') {
      pick().then(async el => {
        if (!el) return;
        toast('Capturando…');
        const r = await capture(el, 'selección');
        downloadJSON({ format: 'html-to-figma-local', version: 1, source: location.href, images: r.images, frames: [{ name: r.name, width: r.width, height: r.height, root: r.root }] });
        toast('Listo: archivo .json descargado');
      }).catch(e => toast('Error: ' + e.message));
      send({ ok: true });
    }
  });
})();

figma.showUI(__html__, { width: 460, height: 710 });

const fontCache = {};
const missingFonts = new Set();
const imgHashCache = {};
let imageBytes = {};
let importOpts = {
  useAutoLayout: true,
  createStyles: false,
  useExistingStyles: false,
  addHyperlinks: true,
  htmlLayerNames: true
};

// Seguimiento de nodos con fuentes faltantes para permitir mapeo y reemplazo posterior
let missingFontRefs = [];
let paintStyleMap = new Map();
let textStyleMap = new Map();

const WEIGHTS = {
  100: ['Thin', 'Hairline'],
  200: ['ExtraLight', 'Extra Light', 'UltraLight'],
  300: ['Light'],
  400: ['Regular', 'Book', 'Normal'],
  500: ['Medium'],
  600: ['SemiBold', 'Semi Bold', 'DemiBold', 'Demi Bold'],
  700: ['Bold'],
  800: ['ExtraBold', 'Extra Bold', 'UltraBold'],
  900: ['Black', 'Heavy']
};

async function tryLoad(family, styles) {
  for (const style of styles) {
    try { await figma.loadFontAsync({ family, style }); return { family, style }; } catch (e) {}
  }
  return null;
}

function stylesFor(weight, italic) {
  const w = Math.min(900, Math.max(100, Math.round((weight || 400) / 100) * 100));
  const base = WEIGHTS[w] || WEIGHTS[400];
  const styles = [];
  if (italic) base.forEach(b => { styles.push(b === 'Regular' ? 'Italic' : b + ' Italic'); styles.push(b + ' Italic'); });
  base.forEach(b => styles.push(b));
  return styles;
}

async function pickFont(f) {
  const fams = (f && f.families && f.families.length) ? f.families : ['Inter'];
  const key = fams.join('|') + '|' + f.weight + '|' + f.italic;
  if (fontCache[key]) return fontCache[key];
  const styles = stylesFor(f.weight, f.italic);
  let font = null;
  let fellBack = false;
  const list = fams.concat(['Inter']);
  for (const fam of list) {
    font = await tryLoad(fam, styles);
    if (font) {
      if (fam !== fams[0]) {
        missingFonts.add(fams[0]);
        fellBack = true;
      }
      break;
    }
  }
  if (!font) {
    font = await tryLoad('Inter', ['Regular']);
    missingFonts.add(fams[0]);
    fellBack = true;
  }
  const result = { font, fellBack, requested: fams[0] };
  fontCache[key] = result;
  return result;
}

const rgb = c => ({ r: c.r, g: c.g, b: c.b });
const solid = c => ({ type: 'SOLID', color: rgb(c), opacity: c.a });

function colorKey(c) {
  const r = Math.round(c.r * 255);
  const g = Math.round(c.g * 255);
  const b = Math.round(c.b * 255);
  const a = Math.round((c.a == null ? 1 : c.a) * 100);
  return `${r},${g},${b},${a}`;
}

function colorHex(c) {
  const h = v => Math.round(v * 255).toString(16).padStart(2, '0').toUpperCase();
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

async function initStyles() {
  paintStyleMap = new Map();
  textStyleMap = new Map();
  if (!importOpts.createStyles && !importOpts.useExistingStyles) return;
  try {
    const locals = figma.getLocalPaintStylesAsync ? await figma.getLocalPaintStylesAsync() : figma.getLocalPaintStyles();
    for (const s of locals) {
      if (s.paints && s.paints.length === 1 && s.paints[0].type === 'SOLID') {
        const p = s.paints[0];
        paintStyleMap.set(colorKey({ r: p.color.r, g: p.color.g, b: p.color.b, a: p.opacity == null ? 1 : p.opacity }), s.id);
      }
    }
  } catch (e) {}
  try {
    const tLocals = figma.getLocalTextStylesAsync ? await figma.getLocalTextStylesAsync() : figma.getLocalTextStyles();
    for (const s of tLocals) {
      const k = `${s.fontName.family}|${s.fontName.style}|${Math.round(s.fontSize)}`;
      textStyleMap.set(k, s.id);
    }
  } catch (e) {}
}

function getOrCreatePaintStyleId(c) {
  if (!importOpts.createStyles && !importOpts.useExistingStyles) return null;
  const k = colorKey(c);
  if (paintStyleMap.has(k)) return paintStyleMap.get(k);
  if (!importOpts.createStyles) return null;
  try {
    const s = figma.createPaintStyle();
    s.name = `HTML Colors/${colorHex(c)}${c.a < 0.99 ? ' ' + Math.round(c.a * 100) + '%' : ''}`;
    s.paints = [solid(c)];
    paintStyleMap.set(k, s.id);
    return s.id;
  } catch (e) { return null; }
}

function getOrCreateTextStyleId(fontName, fontSize, lineHeight) {
  if (!importOpts.createStyles && !importOpts.useExistingStyles) return null;
  const k = `${fontName.family}|${fontName.style}|${Math.round(fontSize)}`;
  if (textStyleMap.has(k)) return textStyleMap.get(k);
  if (!importOpts.createStyles) return null;
  try {
    const s = figma.createTextStyle();
    s.name = `HTML Text/${fontName.family} ${fontName.style} ${Math.round(fontSize)}px`;
    s.fontName = fontName;
    s.fontSize = fontSize;
    if (lineHeight) s.lineHeight = { value: lineHeight, unit: 'PIXELS' };
    textStyleMap.set(k, s.id);
    return s.id;
  } catch (e) { return null; }
}

function invert(m) {
  const a = m[0][0], c = m[0][1], e = m[0][2], b = m[1][0], d = m[1][1], f = m[1][2];
  const det = a * d - b * c || 1e-9;
  return [[d / det, -c / det, (c * f - d * e) / det], [-b / det, a / det, (b * e - a * f) / det]];
}

function gradTransform(g, w, h) {
  if (g.kind === 'radial') return [[0.7071, 0, 0.1464], [0, 0.7071, 0.1464]];
  w = Math.max(w, 1); h = Math.max(h, 1);
  const a = g.angle * Math.PI / 180;
  const dx = Math.sin(a), dy = -Math.cos(a);
  const L = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
  const S = { x: (w / 2 - dx * L / 2) / w, y: (h / 2 - dy * L / 2) / h };
  const e = { x: dx * L / w, y: dy * L / h };
  const p = { x: -dy * L / w, y: dx * L / h };
  return invert([[e.x, p.x, S.x - 0.5 * p.x], [e.y, p.y, S.y - 0.5 * p.y]]);
}

function imageHash(id) {
  if (imgHashCache[id]) return imgHashCache[id];
  const bytes = imageBytes[id];
  if (!bytes) return null;
  try { imgHashCache[id] = figma.createImage(bytes).hash; return imgHashCache[id]; } catch (e) { return null; }
}

function convertFill(f, w, h) {
  if (f.type === 'SOLID') return solid(f.color);
  if (f.type === 'GRADIENT') {
    return {
      type: f.kind === 'radial' ? 'GRADIENT_RADIAL' : 'GRADIENT_LINEAR',
      gradientTransform: gradTransform(f, w, h),
      gradientStops: f.stops.map(s => ({ position: s.pos, color: { r: s.color.r, g: s.color.g, b: s.color.b, a: s.color.a } }))
    };
  }
  if (f.type === 'IMAGE') {
    const hash = imageHash(f.imageId);
    if (!hash) return { type: 'SOLID', color: { r: 0.9, g: 0.9, b: 0.9 } };
    const p = { type: 'IMAGE', imageHash: hash, scaleMode: f.mode };
    if (f.mode === 'TILE') p.scalingFactor = 1;
    return p;
  }
  return null;
}

function nodeName(n, fallback) {
  if (importOpts.htmlLayerNames) return n.name || fallback;
  return n.cleanName || n.name || fallback;
}

function buildFrame(n) {
  const fr = figma.createFrame();
  fr.name = nodeName(n, 'frame');
  fr.resize(Math.max(n.w, 0.01), Math.max(n.h, 0.01));
  const rawFills = n.fills || [];
  if (rawFills.length === 1 && rawFills[0].type === 'SOLID') {
    const sid = getOrCreatePaintStyleId(rawFills[0].color);
    if (sid) fr.fillStyleId = sid;
    else fr.fills = [solid(rawFills[0].color)];
  } else {
    fr.fills = rawFills.map(f => convertFill(f, n.w, n.h)).filter(Boolean);
  }
  fr.clipsContent = !!n.clip;
  if (n.opacity != null) fr.opacity = n.opacity;
  const r = n.radius || [0, 0, 0, 0];
  fr.topLeftRadius = r[0]; fr.topRightRadius = r[1]; fr.bottomRightRadius = r[2]; fr.bottomLeftRadius = r[3];
  if (n.stroke) {
    fr.strokes = [solid(n.stroke.color)];
    fr.strokeAlign = 'INSIDE';
    fr.strokeTopWeight = n.stroke.w[0]; fr.strokeRightWeight = n.stroke.w[1];
    fr.strokeBottomWeight = n.stroke.w[2]; fr.strokeLeftWeight = n.stroke.w[3];
    const wmax = Math.max.apply(null, n.stroke.w);
    if (n.stroke.style === 'dashed') fr.dashPattern = [wmax * 3, wmax * 2];
    if (n.stroke.style === 'dotted') fr.dashPattern = [wmax, wmax];
  }
  if (n.shadows && n.shadows.length) {
    fr.effects = n.shadows.map(s => ({
      type: s.inset ? 'INNER_SHADOW' : 'DROP_SHADOW',
      color: { r: s.color.r, g: s.color.g, b: s.color.b, a: s.color.a },
      offset: { x: s.x, y: s.y }, radius: s.blur, spread: s.spread,
      visible: true, blendMode: 'NORMAL'
    }));
  }
  return fr;
}

function buildSvg(n) {
  try {
    const f = figma.createNodeFromSvg(n.svg);
    f.name = nodeName(n, 'svg');
    if (n.opacity != null) f.opacity = n.opacity;
    return f;
  } catch (e) {
    const r = figma.createFrame();
    r.name = 'svg (error)'; r.fills = [];
    r.resize(Math.max(n.w, 1), Math.max(n.h, 1));
    return r;
  }
}

const isSafeHref = u => typeof u === 'string' && /^(https?:\/\/|mailto:)/i.test(u.trim());

async function buildText(n) {
  const t = figma.createText();
  t.name = nodeName(n, 'text');
  const picked = await pickFont(n.font);
  t.fontName = picked.font;
  t.fontSize = Math.max(n.size, 1);
  t.characters = n.chars;

  const hasRuns = Array.isArray(n.runs) && n.runs.length > 0;
  if (!hasRuns) {
    if (n.color) {
      const pSid = getOrCreatePaintStyleId(n.color);
      if (pSid) t.fillStyleId = pSid;
      else t.fills = [solid(n.color)];
    } else {
      t.fills = [];
    }
    const tSid = getOrCreateTextStyleId(picked.font, Math.max(n.size, 1), n.lineHeight);
    if (tSid) t.textStyleId = tSid;
    if (picked.fellBack) {
      missingFontRefs.push({ nodeId: t.id, start: 0, end: n.chars.length, originalFamily: picked.requested, weight: n.font.weight, italic: n.font.italic });
    }
  } else {
    t.fills = n.color ? [solid(n.color)] : [];
  }
  if (n.textStroke && n.textStroke.color && n.textStroke.w > 0) {
    t.strokes = [solid(n.textStroke.color)];
    t.strokeWeight = n.textStroke.w;
    t.strokeAlign = 'CENTER';
  }

  t.letterSpacing = { value: n.letterSpacing || 0, unit: 'PIXELS' };
  t.lineHeight = n.lineHeight ? { value: n.lineHeight, unit: 'PIXELS' } : { unit: 'AUTO' };
  t.textAlignHorizontal = n.align === 'center' ? 'CENTER' : n.align === 'right' ? 'RIGHT' : 'LEFT';
  if (n.underline) t.textDecoration = 'UNDERLINE';
  else if (n.strike) t.textDecoration = 'STRIKETHROUGH';

  if (hasRuns) {
    for (const r of n.runs) {
      if (r.start >= r.end || r.end > n.chars.length) continue;
      const rp = await pickFont(r.font);
      try { t.setRangeFontName(r.start, r.end, rp.font); } catch (e) {}
      if (rp.fellBack) {
        missingFontRefs.push({ nodeId: t.id, start: r.start, end: r.end, originalFamily: rp.requested, weight: r.font.weight, italic: r.font.italic });
      }
      if (r.size) { try { t.setRangeFontSize(r.start, r.end, Math.max(r.size, 1)); } catch (e) {} }
      if (r.color) { try { t.setRangeFills(r.start, r.end, [solid(r.color)]); } catch (e) {} }
      if (r.letterSpacing) { try { t.setRangeLetterSpacing(r.start, r.end, { value: r.letterSpacing, unit: 'PIXELS' }); } catch (e) {} }
      if (r.underline) { try { t.setRangeTextDecoration(r.start, r.end, 'UNDERLINE'); } catch (e) {} }
      else if (r.strike) { try { t.setRangeTextDecoration(r.start, r.end, 'STRIKETHROUGH'); } catch (e) {} }
      if (importOpts.addHyperlinks && isSafeHref(r.href)) {
        try { t.setRangeHyperlink(r.start, r.end, { type: 'URL', value: r.href.trim() }); } catch (e) {}
      }
    }
  } else if (importOpts.addHyperlinks && isSafeHref(n.href) && n.chars.length > 0) {
    try { t.setRangeHyperlink(0, n.chars.length, { type: 'URL', value: n.href.trim() }); } catch (e) {}
  }

  if (n.lines > 1) {
    t.textAutoResize = 'HEIGHT';
    t.resize(Math.max(Math.ceil(n.w) + 4, 1), t.height);
  } else {
    t.textAutoResize = 'WIDTH_AND_HEIGHT';
  }
  return t;
}

function mapJustify(j) {
  if (j === 'center') return 'CENTER';
  if (j === 'flex-end' || j === 'end' || j === 'right') return 'MAX';
  if (j === 'space-between' || j === 'space-around' || j === 'space-evenly') return 'SPACE_BETWEEN';
  return 'MIN';
}

function mapAlign(a) {
  if (a === 'center') return 'CENTER';
  if (a === 'flex-end' || a === 'end') return 'MAX';
  return 'MIN';
}

function tryApplyAutoLayout(fr, n, childPairs) {
  if (!importOpts.useAutoLayout || !n.layout || !childPairs.length) return;
  const flowChildren = childPairs.filter(p => !p.data.abs);
  if (flowChildren.length === 0) return;

  // Verificar que los hijos en flujo no se superpongan significativamente
  if (flowChildren.length > 1) {
    const horiz = n.layout.mode === 'HORIZONTAL';
    const sorted = flowChildren.slice().sort((a, b) => horiz ? (a.data.x - b.data.x) : (a.data.y - b.data.y));
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1].data, cur = sorted[i].data;
      const overlap = horiz ? (prev.x + prev.w - cur.x) : (prev.y + prev.h - cur.y);
      if (overlap > 8 && !n.layout.wrap) return;
    }
  }

  // Guardar posiciones y tamaños originales para verificar fidelidad pixel-a-pixel
  const origW = fr.width, origH = fr.height;
  const snap = childPairs.map(p => ({
    node: p.node,
    abs: !!p.data.abs,
    x: p.node.x,
    y: p.node.y,
    w: p.node.width,
    h: p.node.height
  }));

  try {
    fr.layoutMode = n.layout.mode;
    fr.primaryAxisSizingMode = 'FIXED';
    fr.counterAxisSizingMode = 'FIXED';
    fr.paddingTop = Math.max(0, n.layout.pad[0] || 0);
    fr.paddingRight = Math.max(0, n.layout.pad[1] || 0);
    fr.paddingBottom = Math.max(0, n.layout.pad[2] || 0);
    fr.paddingLeft = Math.max(0, n.layout.pad[3] || 0);
    fr.itemSpacing = Math.max(0, n.layout.gap || 0);
    if (n.layout.wrap && 'layoutWrap' in fr) {
      fr.layoutWrap = 'WRAP';
      fr.counterAxisSpacing = Math.max(0, n.layout.counterGap || 0);
    }

    // Detectar centrado por margin: auto en hijos verticales/horizontales
    let counterAlign = mapAlign(n.layout.align);
    let primaryAlign = mapJustify(n.layout.justify);
    const flowSnaps = snap.filter(s => !s.abs);
    if (n.layout.mode === 'VERTICAL' && flowSnaps.length > 0) {
      const allCenteredX = flowSnaps.every(s => Math.abs((s.x + s.w / 2) - origW / 2) <= 6);
      if (allCenteredX && flowSnaps.some(s => s.x > (n.layout.pad[3] || 0) + 12)) {
        counterAlign = 'CENTER';
      }
    } else if (n.layout.mode === 'HORIZONTAL' && flowSnaps.length === 1) {
      const s = flowSnaps[0];
      if (Math.abs((s.x + s.w / 2) - origW / 2) <= 6 && s.x > (n.layout.pad[3] || 0) + 12) {
        primaryAlign = 'CENTER';
      }
    }

    fr.primaryAxisAlignItems = primaryAlign;
    fr.counterAxisAlignItems = counterAlign;

    for (const s of snap) {
      if (s.abs) {
        try {
          s.node.layoutPositioning = 'ABSOLUTE';
          s.node.x = s.x;
          s.node.y = s.y;
        } catch (e) {}
      }
    }
    fr.resize(Math.max(origW, 0.01), Math.max(origH, 0.01));

    // Verificar si Auto Layout desplazó algún hijo más de 8px respecto a su posición real en el navegador
    let drifted = false;
    for (const s of flowSnaps) {
      if (Math.abs(s.node.x - s.x) > 8 || Math.abs(s.node.y - s.y) > 8) {
        drifted = true;
        break;
      }
    }
    if (drifted) {
      fr.layoutMode = 'NONE';
      fr.resize(Math.max(origW, 0.01), Math.max(origH, 0.01));
      for (const s of snap) {
        s.node.x = s.x;
        s.node.y = s.y;
      }
    }
  } catch (e) {
    try {
      fr.layoutMode = 'NONE';
      fr.resize(Math.max(origW, 0.01), Math.max(origH, 0.01));
      for (const s of snap) {
        s.node.x = s.x;
        s.node.y = s.y;
      }
    } catch (e2) {}
  }
}

async function build(n, parent, parentAbs) {
  let f;
  if (n.type === 'TEXT') f = await buildText(n);
  else if (n.type === 'SVG') f = buildSvg(n);
  else f = buildFrame(n);
  parent.appendChild(f);
  let x = n.x - parentAbs.x, y = n.y - parentAbs.y;
  if (n.type === 'TEXT' && n.lines <= 1) {
    if (n.align === 'center') x += (n.w - f.width) / 2;
    else if (n.align === 'right') x += n.w - f.width;
  }
  f.x = x; f.y = y;
  if (n.type === 'FRAME' && n.children && n.children.length) {
    const pairs = [];
    for (const c of n.children) {
      const cn = await build(c, f, { x: n.x, y: n.y });
      pairs.push({ data: c, node: cn });
    }
    tryApplyAutoLayout(f, n, pairs);
  }
  return f;
}

async function importFrames(frames, images, zoom = true, options = {}) {
  importOpts = Object.assign({
    useAutoLayout: true,
    createStyles: false,
    useExistingStyles: false,
    addHyperlinks: true,
    htmlLayerNames: true
  }, options || {});

  missingFonts.clear();
  missingFontRefs = [];
  imageBytes = images || {};
  await initStyles();

  let startX = 0;
  figma.currentPage.children.forEach(c => { startX = Math.max(startX, c.x + c.width + 100); });
  const created = [];
  for (let i = 0; i < frames.length; i++) {
    const fr = frames[i];
    figma.ui.postMessage({ type: 'progress', current: i + 1, total: frames.length, text: fr.name });
    const node = await build(fr.root, figma.currentPage, { x: fr.root.x, y: fr.root.y });
    node.name = fr.name;
    node.x = startX; node.y = 0;
    startX += node.width + 100;
    created.push(node);
  }
  figma.currentPage.selection = created;
  if (zoom !== false && created.length) figma.viewport.scrollAndZoomIntoView(created);
}

async function getAvailableFontFamilies() {
  try {
    const all = await figma.listAvailableFontsAsync();
    const set = new Set();
    for (const f of all) set.add(f.fontName.family);
    return Array.from(set).sort();
  } catch (e) {
    return ['Inter', 'Roboto', 'Open Sans', 'Poppins', 'Montserrat', 'Lato'];
  }
}

async function replaceFonts(mapping) {
  let updated = 0;
  for (const ref of missingFontRefs) {
    const target = mapping[ref.originalFamily];
    if (!target || target === ref.originalFamily) continue;
    const node = figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(ref.nodeId) : figma.getNodeById(ref.nodeId);
    if (!node || node.type !== 'TEXT') continue;
    const styles = stylesFor(ref.weight, ref.italic);
    let loaded = await tryLoad(target, styles);
    if (!loaded) loaded = await tryLoad(target, ['Regular', 'Medium', 'Bold']);
    if (!loaded) continue;
    try {
      const end = Math.min(ref.end, node.characters.length);
      if (ref.start < end) {
        node.setRangeFontName(ref.start, end, loaded);
        updated++;
      }
    } catch (e) {}
  }
  return updated;
}

async function getNodeByIdCompat(id) {
  if (!id) return null;
  try {
    return figma.getNodeByIdAsync ? await figma.getNodeByIdAsync(id) : figma.getNodeById(id);
  } catch (e) {
    return null;
  }
}

async function loadAllFontsForTextNode(node) {
  if (!node || node.type !== 'TEXT') return;
  const len = node.characters.length;
  if (len === 0) {
    if (node.fontName && node.fontName !== figma.mixed) {
      await figma.loadFontAsync(node.fontName);
    } else {
      await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
    }
    return;
  }
  if (node.fontName && node.fontName !== figma.mixed) {
    await figma.loadFontAsync(node.fontName);
    return;
  }
  if (typeof node.getRangeAllFontNames === 'function') {
    const fonts = node.getRangeAllFontNames(0, len);
    for (const f of fonts) await figma.loadFontAsync(f);
    return;
  }
  const seen = new Set();
  for (let i = 0; i < len; i++) {
    const fn = node.getRangeFontName(i, i + 1);
    if (fn && fn !== figma.mixed) {
      const k = `${fn.family}|${fn.style}`;
      if (!seen.has(k)) {
        seen.add(k);
        await figma.loadFontAsync(fn);
      }
    }
  }
}

function parseHexColor(hex) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16) / 255,
      g: parseInt(clean[1] + clean[1], 16) / 255,
      b: parseInt(clean[2] + clean[2], 16) / 255
    };
  }
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16) / 255,
      g: parseInt(clean.slice(2, 4), 16) / 255,
      b: parseInt(clean.slice(4, 6), 16) / 255
    };
  }
  return null;
}

async function findTargetRoot(params) {
  if (params && params.frameId) {
    const byId = await getNodeByIdCompat(params.frameId);
    if (!byId) throw new Error(`No se encontró ningún nodo con id "${params.frameId}".`);
    return byId;
  }
  if (params && params.frameName) {
    const needle = String(params.frameName).trim().toLowerCase();
    const children = figma.currentPage.children || [];
    const exact = children.find(c => (c.name || '').trim().toLowerCase() === needle);
    if (exact) return exact;
    const partial = children.find(c => (c.name || '').toLowerCase().includes(needle));
    if (partial) return partial;
    throw new Error(`No se encontró ningún frame que coincida con "${params.frameName}" en la página "${figma.currentPage.name}".`);
  }
  if (figma.currentPage.selection && figma.currentPage.selection.length === 1) {
    return figma.currentPage.selection[0];
  }
  return figma.currentPage;
}

function collectTextNodes(root, out = []) {
  if (!root) return out;
  if (root.type === 'TEXT') out.push(root);
  if ('children' in root && Array.isArray(root.children)) {
    for (const child of root.children) collectTextNodes(child, out);
  }
  return out;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function handleCanvasCommand(action, params) {
  if (action === 'list_frames') {
    const selIds = new Set((figma.currentPage.selection || []).map(n => n.id));
    const frames = (figma.currentPage.children || []).map(c => ({
      id: c.id,
      name: c.name,
      type: c.type,
      x: Math.round(c.x || 0),
      y: Math.round(c.y || 0),
      width: Math.round(c.width || 0),
      height: Math.round(c.height || 0),
      visible: c.visible !== false,
      selected: selIds.has(c.id)
    }));
    return {
      pageName: figma.currentPage.name,
      selectionIds: Array.from(selIds),
      frames
    };
  }

  if (action === 'get_texts') {
    const root = await findTargetRoot(params || {});
    const allTexts = collectTextNodes(root, []);
    const search = params && params.search ? String(params.search).toLowerCase() : '';
    const limit = Math.min(500, Math.max(1, Number((params && params.limit) || 200)));
    const filtered = [];
    for (const t of allTexts) {
      const txt = t.characters || '';
      if (search && !txt.toLowerCase().includes(search) && !(t.name || '').toLowerCase().includes(search)) {
        continue;
      }
      filtered.push({
        id: t.id,
        name: t.name,
        text: txt,
        parentName: t.parent ? t.parent.name : '',
        x: Math.round(t.x || 0),
        y: Math.round(t.y || 0),
        width: Math.round(t.width || 0),
        height: Math.round(t.height || 0),
        fontSize: t.fontSize === figma.mixed ? 'mixed' : t.fontSize,
        visible: t.visible !== false
      });
      if (filtered.length >= limit) break;
    }
    return {
      targetId: root.id,
      targetName: root.name,
      totalTextNodes: allTexts.length,
      returned: filtered.length,
      texts: filtered
    };
  }

  if (action === 'edit_nodes') {
    const p = params || {};
    const root = (p.frameId || p.frameName) ? await findTargetRoot(p) : figma.currentPage;
    const updates = [];
    const errors = [];

    if (Array.isArray(p.textReplacements) && p.textReplacements.length) {
      let cachedTexts = null;
      const getTexts = () => {
        if (!cachedTexts) cachedTexts = collectTextNodes(root, []);
        return cachedTexts;
      };

      for (const rep of p.textReplacements) {
        try {
          const newVal = String(rep.replace == null ? '' : rep.replace);
          if (rep.nodeId) {
            const node = await getNodeByIdCompat(rep.nodeId);
            if (!node || node.type !== 'TEXT') {
              errors.push(`Nodo "${rep.nodeId}" no encontrado o no es TEXT.`);
              continue;
            }
            const before = node.characters;
            let after = newVal;
            if (rep.find != null && rep.find !== '') {
              const flags = rep.caseSensitive ? 'g' : 'gi';
              after = before.replace(new RegExp(escapeRegExp(rep.find), flags), newVal);
            }
            if (after !== before) {
              await loadAllFontsForTextNode(node);
              node.characters = after;
              updates.push({ id: node.id, name: node.name, before, after });
            }
          } else if (rep.find != null && rep.find !== '') {
            const findStr = String(rep.find);
            const caseSensitive = Boolean(rep.caseSensitive);
            const exact = Boolean(rep.exact);
            const texts = getTexts();
            let matchedAny = false;
            for (const node of texts) {
              const before = node.characters;
              let after = before;
              if (exact) {
                const a = caseSensitive ? before.trim() : before.trim().toLowerCase();
                const b = caseSensitive ? findStr.trim() : findStr.trim().toLowerCase();
                if (a === b) after = newVal;
              } else {
                const flags = caseSensitive ? 'g' : 'gi';
                after = before.replace(new RegExp(escapeRegExp(findStr), flags), newVal);
              }
              if (after !== before) {
                matchedAny = true;
                await loadAllFontsForTextNode(node);
                node.characters = after;
                updates.push({ id: node.id, name: node.name, before, after });
              }
            }
            if (!matchedAny) {
              errors.push(`No se encontró texto "${findStr}" en "${root.name}".`);
            }
          }
        } catch (e) {
          errors.push(`Error en textReplacement: ${String(e && e.message || e)}`);
        }
      }
    }

    if (Array.isArray(p.styleUpdates) && p.styleUpdates.length) {
      for (const su of p.styleUpdates) {
        try {
          const node = await getNodeByIdCompat(su.nodeId);
          if (!node) {
            errors.push(`Nodo "${su.nodeId}" no encontrado.`);
            continue;
          }
          if (su.name != null) node.name = String(su.name);
          if (typeof su.visible === 'boolean') node.visible = su.visible;
          if (typeof su.opacity === 'number' && 'opacity' in node) node.opacity = Math.max(0, Math.min(1, su.opacity));
          if (typeof su.x === 'number' && 'x' in node) node.x = su.x;
          if (typeof su.y === 'number' && 'y' in node) node.y = su.y;
          if ((typeof su.width === 'number' || typeof su.height === 'number') && typeof node.resize === 'function') {
            node.resize(
              Math.max(0.01, typeof su.width === 'number' ? su.width : node.width),
              Math.max(0.01, typeof su.height === 'number' ? su.height : node.height)
            );
          }
          const hex = su.textColorHex || su.fillHex;
          if (hex && 'fills' in node) {
            const c = parseHexColor(hex);
            if (c) {
              if (node.type === 'TEXT') await loadAllFontsForTextNode(node);
              node.fills = [{ type: 'SOLID', color: c }];
            }
          }
          if (typeof su.fontSize === 'number' && node.type === 'TEXT') {
            await loadAllFontsForTextNode(node);
            node.fontSize = su.fontSize;
          }
          updates.push({ id: node.id, name: node.name, styleUpdated: true });
        } catch (e) {
          errors.push(`Error en styleUpdate (${su.nodeId}): ${String(e && e.message || e)}`);
        }
      }
    }

    if (Array.isArray(p.deleteNodeIds) && p.deleteNodeIds.length) {
      for (const delId of p.deleteNodeIds) {
        try {
          const node = await getNodeByIdCompat(delId);
          if (node && typeof node.remove === 'function') {
            const name = node.name;
            node.remove();
            updates.push({ id: delId, name, deleted: true });
          } else {
            errors.push(`Nodo "${delId}" no encontrado para eliminar.`);
          }
        } catch (e) {
          errors.push(`Error eliminando "${delId}": ${String(e && e.message || e)}`);
        }
      }
    }

    return {
      targetId: root.id,
      targetName: root.name,
      updatedCount: updates.length,
      updates,
      errors
    };
  }

  if (action === 'extract_components') {
    const p = params || {};
    const root = await findTargetRoot(p);
    if (!root || root.type === 'PAGE') throw new Error('Indica un frame específico (frameId o frameName) para extraer sus componentes.');

    const sections = [];
    const WRAPPER_RX = /^(html|body|main|article|div#page|div#content|div\.site|div\.page-content|div\.elementor(\b|$)|div\.entry-content|div\.wp-site-blocks)/i;

    function hasOwnVisuals(node) {
      if ('fills' in node && Array.isArray(node.fills) && node.fills.some(f => f && f.visible !== false && (f.opacity == null || f.opacity > 0.02))) return true;
      if ('strokes' in node && Array.isArray(node.strokes) && node.strokes.some(s => s && s.visible !== false)) return true;
      return false;
    }

    function collectSections(node, depth) {
      if (!node || node.visible === false) return;
      if (/^::(before|after)$/i.test(node.name || '')) return;
      const kids = ('children' in node && Array.isArray(node.children))
        ? node.children.filter(c => c.visible !== false && !/^::(before|after)$/i.test(c.name || '') && c.width >= 80 && c.height >= 24)
        : [];
      if (depth === 0) {
        for (const k of kids) collectSections(k, depth + 1);
        return;
      }
      const isNamedWrapper = WRAPPER_RX.test(node.name || '');
      const isTallMultiContainer = node.height > 1400 && kids.length >= 2 && depth < 5;
      const isEmptySingleWrapper = kids.length === 1 && !hasOwnVisuals(node) && depth < 6;
      if ((isNamedWrapper || isTallMultiContainer || isEmptySingleWrapper) && kids.length > 0 && depth < 6) {
        for (const k of kids) collectSections(k, depth + 1);
        return;
      }
      if (node.width >= 300 && node.height >= 40) {
        sections.push(node);
      }
    }

    collectSections(root, 0);
    // Ordenar por posición Y absoluta en el canvas
    sections.sort((a, b) => {
      const ay = a.absoluteTransform ? a.absoluteTransform[1][2] : a.y;
      const by = b.absoluteTransform ? b.absoluteTransform[1][2] : b.y;
      return ay - by;
    });

    if (!sections.length) throw new Error('No se encontraron secciones separables dentro del frame.');

    const baseX = (root.x || 0) + (root.width || 1920) + 160;
    let curY = root.y || 0;
    const createdComponents = [];

    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      const texts = collectTextNodes(sec, []).filter(t => t.visible !== false && (t.characters || '').trim().length > 1);
      let label = sec.name || `Sección ${i + 1}`;
      if (/header|nav/i.test(sec.name || '')) label = 'Header / Navbar';
      else if (/footer/i.test(sec.name || '')) label = 'Footer';
      else if (texts.length) {
        const heading = texts.slice().sort((a, b) => ((typeof b.fontSize === 'number' ? b.fontSize : 0) - (typeof a.fontSize === 'number' ? a.fontSize : 0)))[0];
        if (heading) label = heading.characters.replace(/\s+/g, ' ').trim().slice(0, 42);
      }

      const comp = figma.createComponent();
      comp.name = `${String(i + 1).padStart(2, '0')} / ${label}`;
      comp.resize(Math.max(sec.width, 1), Math.max(sec.height, 1));
      comp.fills = [];
      comp.clipsContent = !!sec.clipsContent;

      const cloned = sec.clone();
      comp.appendChild(cloned);
      cloned.x = 0;
      cloned.y = 0;

      figma.currentPage.appendChild(comp);
      comp.x = baseX;
      comp.y = curY;
      curY += comp.height + 90;

      createdComponents.push({
        id: comp.id,
        name: comp.name,
        width: Math.round(comp.width),
        height: Math.round(comp.height)
      });
    }

    // Extraer paleta de colores real desde los nodos del frame original
    let paletteFrame = null;
    if (p.includePalette !== false) {
      const colorCounts = new Map();
      function scanColors(node) {
        if (!node || node.visible === false) return;
        const collectPaints = paints => {
          if (!Array.isArray(paints)) return;
          for (const pt of paints) {
            if (pt && pt.type === 'SOLID' && pt.visible !== false && (pt.opacity == null || pt.opacity >= 0.15) && pt.color) {
              const hex = colorHex(pt.color);
              const prev = colorCounts.get(hex);
              colorCounts.set(hex, { color: pt.color, count: (prev ? prev.count : 0) + 1 });
            }
          }
        };
        if ('fills' in node) collectPaints(node.fills);
        if ('strokes' in node) collectPaints(node.strokes);
        if ('children' in node && Array.isArray(node.children)) {
          for (const ch of node.children) scanColors(ch);
        }
      }
      scanColors(root);

      const palette = Array.from(colorCounts.entries())
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, 18);

      if (palette.length) {
        await tryLoad('Inter', ['Bold', 'SemiBold', 'Regular']);
        const boldFont = (await tryLoad('Inter', ['Bold', 'SemiBold', 'Regular'])) || { family: 'Inter', style: 'Regular' };
        const regFont = (await tryLoad('Inter', ['Regular'])) || boldFont;

        const pf = figma.createFrame();
        pf.name = `Paleta de Colores — ${root.name.slice(0, 36)}`;
        pf.layoutMode = 'VERTICAL';
        pf.primaryAxisSizingMode = 'AUTO';
        pf.counterAxisSizingMode = 'FIXED';
        pf.resize(1120, 100);
        pf.paddingTop = 40; pf.paddingRight = 40; pf.paddingBottom = 40; pf.paddingLeft = 40;
        pf.itemSpacing = 24;
        pf.cornerRadius = 16;
        pf.fills = [{ type: 'SOLID', color: { r: 0.97, g: 0.97, b: 0.97 } }];

        const titleNode = figma.createText();
        titleNode.fontName = boldFont;
        titleNode.fontSize = 28;
        titleNode.characters = `Paleta de Colores Real (${palette.length} colores)`;
        titleNode.fills = [{ type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.1 } }];
        pf.appendChild(titleNode);

        const grid = figma.createFrame();
        grid.name = 'Swatches';
        grid.layoutMode = 'HORIZONTAL';
        if ('layoutWrap' in grid) grid.layoutWrap = 'WRAP';
        grid.primaryAxisSizingMode = 'FIXED';
        grid.counterAxisSizingMode = 'AUTO';
        grid.resize(1040, 100);
        grid.itemSpacing = 16;
        if ('counterAxisSpacing' in grid) grid.counterAxisSpacing = 16;
        grid.fills = [];
        pf.appendChild(grid);

        const createdStyleNames = [];
        for (const [hex, info] of palette) {
          const card = figma.createFrame();
          card.name = hex;
          card.layoutMode = 'VERTICAL';
          card.primaryAxisSizingMode = 'AUTO';
          card.counterAxisSizingMode = 'FIXED';
          card.resize(160, 100);
          card.cornerRadius = 12;
          card.clipsContent = true;
          card.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
          card.strokes = [{ type: 'SOLID', color: { r: 0.87, g: 0.87, b: 0.87 } }];
          card.strokeWeight = 1;

          const swatch = figma.createFrame();
          swatch.name = 'Color';
          swatch.resize(160, 86);
          swatch.fills = [{ type: 'SOLID', color: info.color }];
          card.appendChild(swatch);

          const meta = figma.createFrame();
          meta.name = 'Info';
          meta.layoutMode = 'VERTICAL';
          meta.primaryAxisSizingMode = 'AUTO';
          meta.counterAxisSizingMode = 'FIXED';
          meta.resize(160, 48);
          meta.paddingTop = 10; meta.paddingRight = 12; meta.paddingBottom = 10; meta.paddingLeft = 12;
          meta.itemSpacing = 2;
          meta.fills = [];

          const hexTxt = figma.createText();
          hexTxt.fontName = boldFont;
          hexTxt.fontSize = 14;
          hexTxt.characters = hex;
          hexTxt.fills = [{ type: 'SOLID', color: { r: 0.1, g: 0.1, b: 0.1 } }];
          meta.appendChild(hexTxt);

          const cntTxt = figma.createText();
          cntTxt.fontName = regFont;
          cntTxt.fontSize = 11;
          cntTxt.characters = `${info.count} usos`;
          cntTxt.fills = [{ type: 'SOLID', color: { r: 0.42, g: 0.42, b: 0.42 } }];
          meta.appendChild(cntTxt);

          card.appendChild(meta);
          grid.appendChild(card);

          if (p.createStyles !== false) {
            try {
              const st = figma.createPaintStyle();
              st.name = `Merinsa/${hex}`;
              st.paints = [{ type: 'SOLID', color: info.color }];
              createdStyleNames.push(st.name);
            } catch (e) {}
          }
        }

        figma.currentPage.appendChild(pf);
        pf.x = baseX + Math.max(...createdComponents.map(c => c.width), 1200) + 140;
        pf.y = root.y || 0;
        paletteFrame = { id: pf.id, name: pf.name, colors: palette.map(([hex, info]) => ({ hex, count: info.count })), stylesCreated: createdStyleNames.length };
      }
    }

    const allCreatedNodes = [];
    for (const c of createdComponents) {
      const n = await getNodeByIdCompat(c.id);
      if (n) allCreatedNodes.push(n);
    }
    if (paletteFrame) {
      const pn = await getNodeByIdCompat(paletteFrame.id);
      if (pn) allCreatedNodes.push(pn);
    }
    if (allCreatedNodes.length) {
      figma.currentPage.selection = allCreatedNodes;
      figma.viewport.scrollAndZoomIntoView(allCreatedNodes);
    }

    return {
      sourceId: root.id,
      sourceName: root.name,
      componentsCount: createdComponents.length,
      components: createdComponents,
      palette: paletteFrame
    };
  }

  throw new Error(`Acción no soportada: ${action}`);
}

figma.ui.onmessage = async msg => {
  if (msg.type === 'import') {
    try {
      await importFrames(msg.frames, msg.images, msg.zoom, msg.options);
      const missing = Array.from(missingFonts);
      const availableFonts = missing.length ? await getAvailableFontFamilies() : [];
      figma.ui.postMessage({ type: 'imported', reqId: msg.reqId, ok: true, missing, availableFonts });
    } catch (e) {
      figma.ui.postMessage({ type: 'imported', reqId: msg.reqId, ok: false, message: String(e && e.message || e) });
    }
  } else if (msg.type === 'replace-fonts') {
    try {
      const count = await replaceFonts(msg.mapping || {});
      figma.ui.postMessage({ type: 'fonts-updated', reqId: msg.reqId, ok: true, count });
    } catch (e) {
      figma.ui.postMessage({ type: 'fonts-updated', reqId: msg.reqId, ok: false, message: String(e && e.message || e) });
    }
  } else if (msg.type === 'command') {
    try {
      const data = await handleCanvasCommand(msg.action, msg.params || {});
      figma.ui.postMessage({ type: 'command-result', reqId: msg.reqId, ok: true, data });
    } catch (e) {
      figma.ui.postMessage({ type: 'command-result', reqId: msg.reqId, ok: false, message: String(e && e.message || e) });
    }
  }
};

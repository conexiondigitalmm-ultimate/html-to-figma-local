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
      if (importOpts.addHyperlinks && r.href) {
        try { t.setRangeHyperlink(r.start, r.end, { type: 'URL', value: r.href }); } catch (e) {}
      }
    }
  } else if (importOpts.addHyperlinks && n.href && n.chars.length > 0) {
    try { t.setRangeHyperlink(0, n.chars.length, { type: 'URL', value: n.href }); } catch (e) {}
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
  }
};

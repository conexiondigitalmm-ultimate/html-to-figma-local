figma.showUI(__html__, { width: 460, height: 640 });

const fontCache = {};
const missingFonts = new Set();
const imgHashCache = {};
let imageBytes = {};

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

async function pickFont(f) {
  const key = f.families.join('|') + '|' + f.weight + '|' + f.italic;
  if (fontCache[key]) return fontCache[key];
  const w = Math.min(900, Math.max(100, Math.round(f.weight / 100) * 100));
  const base = WEIGHTS[w];
  const styles = [];
  if (f.italic) base.forEach(b => { styles.push(b === 'Regular' ? 'Italic' : b + ' Italic'); styles.push(b + ' Italic'); });
  base.forEach(b => styles.push(b));
  let font = null;
  const list = f.families.concat(['Inter']);
  for (const fam of list) {
    font = await tryLoad(fam, styles);
    if (font) { if (fam !== f.families[0]) missingFonts.add(f.families[0]); break; }
  }
  if (!font) { font = await tryLoad('Inter', ['Regular']); missingFonts.add(f.families[0]); }
  fontCache[key] = font;
  return font;
}

const rgb = c => ({ r: c.r, g: c.g, b: c.b });
const solid = c => ({ type: 'SOLID', color: rgb(c), opacity: c.a });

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

function buildFrame(n) {
  const fr = figma.createFrame();
  fr.name = n.name || 'frame';
  fr.resize(Math.max(n.w, 0.01), Math.max(n.h, 0.01));
  fr.fills = (n.fills || []).map(f => convertFill(f, n.w, n.h)).filter(Boolean);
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
    f.name = n.name || 'svg';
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
  t.name = n.name || 'text';
  t.fontName = await pickFont(n.font);
  t.fontSize = Math.max(n.size, 1);
  t.characters = n.chars;
  t.fills = [solid(n.color)];
  t.letterSpacing = { value: n.letterSpacing || 0, unit: 'PIXELS' };
  t.lineHeight = n.lineHeight ? { value: n.lineHeight, unit: 'PIXELS' } : { unit: 'AUTO' };
  t.textAlignHorizontal = n.align === 'center' ? 'CENTER' : n.align === 'right' ? 'RIGHT' : 'LEFT';
  if (n.underline) t.textDecoration = 'UNDERLINE';
  else if (n.strike) t.textDecoration = 'STRIKETHROUGH';
  if (n.lines > 1) {
    t.textAutoResize = 'HEIGHT';
    t.resize(Math.max(n.w + 1, 1), t.height);
  } else {
    t.textAutoResize = 'WIDTH_AND_HEIGHT';
  }
  return t;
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
  if (n.type === 'FRAME' && n.children) {
    for (const c of n.children) await build(c, f, { x: n.x, y: n.y });
  }
  return f;
}

async function importFrames(frames, images, zoom = true) {
  missingFonts.clear();
  imageBytes = images || {};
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

figma.ui.onmessage = async msg => {
  if (msg.type !== 'import') return;
  try {
    await importFrames(msg.frames, msg.images, msg.zoom);
    figma.ui.postMessage({ type: 'imported', reqId: msg.reqId, ok: true, missing: Array.from(missingFonts) });
  } catch (e) {
    figma.ui.postMessage({ type: 'imported', reqId: msg.reqId, ok: false, message: String(e && e.message || e) });
  }
};

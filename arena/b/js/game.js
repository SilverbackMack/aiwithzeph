/* Ember Arena — a 3D top-down arena survivor. Three.js (vendored), no build step. */
(() => {
'use strict';
const T = THREE;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const params = new URLSearchParams(location.search);

/* =====================================================================
   Constants
   ===================================================================== */
const ARENA = 24;                 // half-size of the playable courtyard (48 x 48: room to slip out of a corner)
const WALL_H = 5, WALL_T = 1.4;
const PILLARS = [[-9.5, -9.5], [9.5, -9.5], [-9.5, 9.5], [9.5, 9.5]];
const OBST = [];                  // {x,z,r} circles that block movement & projectiles
const MAX_ENEMIES = 170, MAX_BOLTS = 80, MAX_ORBS = 80, MAX_GEMS = 420, MAX_PARTICLES = 700;
const WAVE_LEN = 30;

/* =====================================================================
   Renderer / scene / camera
   ===================================================================== */
const canvas = $('game');
const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
renderer.outputColorSpace = T.SRGBColorSpace;
const scene = new T.Scene();
scene.background = new T.Color(0x03040a);
scene.fog = new T.FogExp2(0x070814, 0.011);
const camera = new T.PerspectiveCamera(45, 1, 0.5, 800);
const MAX_ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());

/* =====================================================================
   Procedural textures (all drawn on canvases at load time)
   ===================================================================== */
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h || w; c.getContext('2d', { willReadFrequently: true }); return c; }
function grain(ctx, w, h, amt, rng) {
  const img = ctx.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (rng() - 0.5) * amt; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  ctx.putImageData(img, 0, 0);
}
function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
function blob(ctx, x, y, r, c0, c1) { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, c0); g.addColorStop(1, c1); ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2); }
const grey = v => { v = clamp(v, 0, 255) | 0; return `rgb(${v},${v},${v})`; };
/* Every stone is drawn three times in lock-step:
     C  colour   - albedo only (tone, stains, moss); no painted light or bevels
     Hc height   - joints low, faces high, rounded edges, dents, pits, cracks
     R  rough    - per-stone roughness, polished wear in the middle, rough pits/moss/mortar
   Normal maps are derived from the (blurred) height field, never from the colour. */
function drawStone(C, Hc, R, rng, x, y, w, h, o) {
  const l = o.l + (rng() - 0.5) * o.lv, warm = (rng() - 0.5) * o.hv, t = o.tint;
  const r = clamp(l + warm + t[0], 0, 255) | 0, g = clamp(l + warm * 0.3 + t[1], 0, 255) | 0, b = clamp(l - warm * 0.9 + t[2], 0, 255) | 0;
  const hgt = 150 + rng() * 75, rough = 255 * (o.rough[0] + rng() * (o.rough[1] - o.rough[0]));
  const gx = x + o.gap, gy = y + o.gap, gw = w - o.gap * 2, gh = h - o.gap * 2, all = [C, Hc, R];
  for (const c of all) { c.save(); rrect(c, gx, gy, gw, gh, o.rad); c.clip(); }
  C.fillStyle = `rgb(${r},${g},${b})`; C.fillRect(x, y, w, h);
  Hc.fillStyle = grey(hgt); Hc.fillRect(x, y, w, h);
  R.fillStyle = grey(rough); R.fillRect(x, y, w, h);
  // rounded-off arrises (height only)
  Hc.strokeStyle = 'rgba(0,0,0,.3)';
  for (const lw of [o.bevel * 2, o.bevel]) { Hc.lineWidth = lw; rrect(Hc, gx, gy, gw, gh, o.rad); Hc.stroke(); }
  // foot-polished middle: smoother than the edges
  if (o.wear) blob(R, x + w / 2 + (rng() - 0.5) * w * 0.3, y + h / 2 + (rng() - 0.5) * h * 0.3, Math.max(w, h) * 0.55, `rgba(0,0,0,${o.wear * rng()})`, 'rgba(0,0,0,0)');
  // tonal blotches + the shallow dents/bulges that go with them
  for (let i = 0; i < o.blots; i++) {
    const bx = x + rng() * w, by = y + rng() * h, br = 6 + rng() * 26, dark = rng() < 0.6;
    blob(C, bx, by, br, dark ? 'rgba(0,0,0,.15)' : 'rgba(255,255,255,.07)', 'rgba(0,0,0,0)');
    blob(Hc, bx, by, br * 1.3, dark ? 'rgba(0,0,0,.14)' : 'rgba(255,255,255,.10)', 'rgba(0,0,0,0)');
    if (dark) blob(R, bx, by, br, 'rgba(255,255,255,.18)', 'rgba(255,255,255,0)');
  }
  // pits
  for (let i = 0; i < o.pits; i++) {
    const px = x + rng() * w, py = y + rng() * h, ps = 1 + rng() * 2.5, a = 0.15 + rng() * 0.3;
    C.fillStyle = `rgba(0,0,0,${a})`; C.fillRect(px, py, ps, ps);
    Hc.fillStyle = 'rgba(0,0,0,.22)'; Hc.fillRect(px - 0.5, py - 0.5, ps + 1, ps + 1);
    R.fillStyle = 'rgba(255,255,255,.5)'; R.fillRect(px, py, ps, ps);
  }
  // chipped corners / edges (height + a darker scar in the colour)
  for (let i = 0; i < o.chips; i++) if (rng() < 0.5) {
    const e = rng() * 4 | 0, u = rng(), cx = e < 2 ? gx + u * gw : e === 2 ? gx : gx + gw, cy = e < 2 ? (e ? gy + gh : gy) : gy + u * gh, cr = 5 + rng() * 11;
    blob(Hc, cx, cy, cr, 'rgba(0,0,0,.7)', 'rgba(0,0,0,0)'); blob(C, cx, cy, cr, 'rgba(0,0,0,.2)', 'rgba(0,0,0,0)'); blob(R, cx, cy, cr, 'rgba(255,255,255,.5)', 'rgba(255,255,255,0)');
  }
  // moss
  if (rng() < o.moss) {
    const mx = x + rng() * w, my = y + (rng() < 0.5 ? 0 : h), mr = 18 + rng() * 34;
    blob(C, mx, my, mr, 'rgba(58,84,44,.5)', 'rgba(58,84,44,0)'); blob(R, mx, my, mr, 'rgba(255,255,255,.7)', 'rgba(255,255,255,0)'); blob(Hc, mx, my, mr, 'rgba(255,255,255,.12)', 'rgba(255,255,255,0)');
  }
  // crack
  if (rng() < o.crack) {
    const pts = []; let cx = x + rng() * w, cy = y; pts.push(cx, cy);
    while (cy < y + h) { cx += (rng() - 0.5) * 26; cy += 8 + rng() * 18; pts.push(cx, cy); }
    const lw = 1 + rng() * 1.2;
    for (const [c, st, k] of [[C, 'rgba(0,0,0,.5)', 1], [Hc, 'rgba(0,0,0,.75)', 2], [R, 'rgba(255,255,255,.7)', 1.5]]) {
      c.strokeStyle = st; c.lineWidth = lw * k; c.beginPath(); c.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); c.stroke();
    }
  }
  for (const c of all) c.restore();
  if (o.gap > 0) { C.strokeStyle = 'rgba(0,0,0,.4)'; C.lineWidth = 2; rrect(C, gx, gy, gw, gh, o.rad); C.stroke(); }
}
function heightToNormal(src, strength, blur) {
  const w = src.width, h = src.height, sd = src.getContext('2d').getImageData(0, 0, w, h).data;
  let H = new Float32Array(w * h), B = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) H[i] = sd[i * 4] / 255;
  for (let p = 0; p < blur; p++) { // separable 3-tap blur with wrap-around, so the map stays tileable
    for (let y = 0; y < h; y++) { const y0 = y * w; for (let x = 0; x < w; x++) B[y0 + x] = (H[y0 + (x + w - 1) % w] + H[y0 + x] * 2 + H[y0 + (x + 1) % w]) * 0.25; }
    for (let y = 0; y < h; y++) { const y0 = y * w, yu = ((y + h - 1) % h) * w, yd = ((y + 1) % h) * w; for (let x = 0; x < w; x++) H[y0 + x] = (B[yu + x] + B[y0 + x] * 2 + B[yd + x]) * 0.25; }
  }
  const c = mkCanvas(w, h), ctx = c.getContext('2d'), img = ctx.createImageData(w, h), d = img.data;
  for (let y = 0; y < h; y++) {
    const yu = ((y - 1 + h) % h) * w, yd = ((y + 1) % h) * w, y0 = y * w;
    for (let x = 0; x < w; x++) {
      const dx = (H[y0 + (x + 1) % w] - H[y0 + (x - 1 + w) % w]) * strength, dy = (H[yd + x] - H[yu + x]) * strength, il = 1 / Math.sqrt(dx * dx + dy * dy + 1), i = (y0 + x) * 4;
      d[i] = (-dx * il * 0.5 + 0.5) * 255; d[i + 1] = (dy * il * 0.5 + 0.5) * 255; d[i + 2] = (il * 0.5 + 0.5) * 255; d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0); return c;
}
const STONE = { l: 110, lv: 30, hv: 14, tint: [0, 0, 0], gap: 3, rad: 6, bevel: 5, blots: 5, pits: 30, chips: 2, moss: 0.1, crack: 0.1, wear: 0, grain: 12, rough: [0.8, 0.96], mortar: '#141418', nrm: 5 };
/* Returns { c, n, r }: colour, normal and roughness canvases for a course of stones. regular = one fixed width on a half-offset bond. */
function stoneSet(W, H, rows, minW, maxW, opt, seed, regular) {
  const o = Object.assign({}, STONE, opt), cc = mkCanvas(W, H), hc = mkCanvas(W, H), rc = mkCanvas(W, H), C = cc.getContext('2d'), Hc = hc.getContext('2d'), R = rc.getContext('2d'), rng = mulberry32(seed);
  C.fillStyle = o.mortar; C.fillRect(0, 0, W, H); Hc.fillStyle = grey(38); Hc.fillRect(0, 0, W, H); R.fillStyle = grey(250); R.fillRect(0, 0, W, H);
  const rh = H / rows;
  for (let r = 0; r < rows; r++) {
    const off = regular ? (r % 2) * (minW / 2) : rng() * W;
    const ws = []; let acc = 0;
    while (acc < W - 0.5) { let w = regular ? minW : minW + rng() * (maxW - minW); if (W - acc - w < minW * 0.6) w = W - acc; ws.push(w); acc += w; }
    acc = 0;
    for (const w of ws) {
      const x = (off + acc) % W, state = Math.floor(rng() * 1e9);
      drawStone(C, Hc, R, mulberry32(state), x, r * rh, w, rh, o);
      if (x + w > W) drawStone(C, Hc, R, mulberry32(state), x - W, r * rh, w, rh, o);
      acc += w;
    }
  }
  grain(C, W, H, o.grain, rng); grain(R, W, H, 14, rng);
  return { c: cc, n: heightToNormal(hc, o.nrm, 2), r: rc };
}
function texFrom(canvasEl, rx, ry, srgb = true) {
  const t = new T.CanvasTexture(canvasEl);
  t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = MAX_ANISO;
  if (srgb) t.colorSpace = T.SRGBColorSpace;
  return t;
}
function setMat(set, rx = 1, ry = 1, extra) {
  return new T.MeshStandardMaterial(Object.assign({ map: texFrom(set.c, rx, ry), normalMap: texFrom(set.n, rx, ry, false), roughnessMap: texFrom(set.r, rx, ry, false), roughness: 1, metalness: 0 }, extra));
}
/* The stone families. Each has its own hue so floor, walls and columns read as different materials:
   warm worn flagstones / cold blue-grey wall ashlar / pale limestone columns and copings. */
const TILE = 8;                                       // world units per wall-texture tile -> bricks ~1.1 x 0.5 everywhere
const FLOOR_SET = stoneSet(1024, 1024, 8, 110, 230, { l: 120, lv: 34, hv: 11, tint: [-3, 2, 9], gap: 3, rad: 7, bevel: 6, blots: 7, pits: 26, chips: 3, moss: 0.16, crack: 0.14, wear: 0.55, grain: 14, rough: [0.62, 0.95], mortar: '#15130f' }, 1337, false);
const WALL_SET = stoneSet(1024, 1024, 16, 96, 196, { l: 88, lv: 28, hv: 8, tint: [-12, -3, 16], gap: 2, rad: 4, bevel: 4, blots: 4, pits: 18, chips: 2, moss: 0.09, crack: 0.07, rough: [0.8, 0.97], mortar: '#0d0e13' }, 4242, false);
const DRUM_SET = stoneSet(512, 256, 4, 104, 156, { l: 150, lv: 22, hv: 10, tint: [4, 2, -8], gap: 2, rad: 4, bevel: 4, blots: 4, pits: 16, chips: 2, moss: 0.05, crack: 0.1, rough: [0.7, 0.9], mortar: '#1a1814' }, 911, false);
const COPE_SET = stoneSet(1024, 128, 1, 84, 150, { l: 132, lv: 24, hv: 8, tint: [0, 2, 6], gap: 2, rad: 5, bevel: 5, blots: 4, pits: 18, chips: 2, moss: 0.25, crack: 0.1, rough: [0.75, 0.95], mortar: '#0d0e13' }, 5150, false);
const SLAB_SET = stoneSet(256, 256, 1, 256, 256, { l: 128, lv: 0, hv: 0, tint: [2, 2, 2], gap: 3, rad: 10, bevel: 10, blots: 16, pits: 50, chips: 6, moss: 1, crack: 0, rough: [0.82, 0.9], mortar: '#0d0e13' }, 77, true);
const RING_SET = stoneSet(512, 64, 1, 64, 64, { l: 158, lv: 18, hv: 8, tint: [4, 2, -8], gap: 2, rad: 4, bevel: 5, blots: 2, pits: 8, chips: 2, moss: 0, crack: 0.1, rough: [0.65, 0.85], mortar: '#1a1814' }, 31, true);
const PLAIN_SET = stoneSet(256, 256, 1, 256, 256, { l: 150, lv: 0, hv: 0, tint: [4, 2, -8], gap: -8, rad: 1, bevel: 0, blots: 14, pits: 60, chips: 0, moss: 0, crack: 0, rough: [0.78, 0.86] }, 12, true);

/* Slate shingles for the tower roofs: each shingle's lower edge stands proud of the row below. */
function roofSet() {
  const S = 512, rows = 8, sw = 64, rh = S / rows, cc = mkCanvas(S), hc = mkCanvas(S), rc = mkCanvas(S), C = cc.getContext('2d'), Hc = hc.getContext('2d'), R = rc.getContext('2d'), rng = mulberry32(606);
  C.fillStyle = '#0c0e16'; C.fillRect(0, 0, S, S); Hc.fillStyle = grey(20); Hc.fillRect(0, 0, S, S); R.fillStyle = grey(240); R.fillRect(0, 0, S, S);
  for (let r = 0; r < rows; r++) for (let i = -1; i < S / sw; i++) {
    const x = i * sw + (r % 2) * sw / 2, y = r * rh, l = 52 + rng() * 34, drop = rng() * 5, green = rng() < 0.12 ? 10 : 0;
    C.fillStyle = `rgb(${l - 8 | 0},${l + green | 0},${l + 26 | 0})`; C.fillRect(x + 1.5, y, sw - 3, rh - 2 - drop);
    let g = C.createLinearGradient(0, y, 0, y + rh); g.addColorStop(0, 'rgba(0,0,0,.45)'); g.addColorStop(0.35, 'rgba(0,0,0,0)'); C.fillStyle = g; C.fillRect(x + 1.5, y, sw - 3, rh - 2 - drop);
    g = Hc.createLinearGradient(0, y, 0, y + rh); g.addColorStop(0, grey(70)); g.addColorStop(1, grey(235 - rng() * 30)); Hc.fillStyle = g; Hc.fillRect(x + 1.5, y, sw - 3, rh - 2 - drop);
    R.fillStyle = grey(255 * (0.5 + rng() * 0.3)); R.fillRect(x + 1.5, y, sw - 3, rh - 2 - drop);
    for (let k = 0; k < 3; k++) { const bx = x + rng() * sw, by = y + rng() * rh; blob(C, bx, by, 8 + rng() * 14, 'rgba(0,0,0,.18)', 'rgba(0,0,0,0)'); }
  }
  grain(C, S, S, 12, rng);
  return { c: cc, n: heightToNormal(hc, 4, 1), r: rc };
}
/* Wood: planks with grain. straps=true paints the iron straps of a crate; barrels get real metal hoops instead. */
function woodSet(straps, seed) {
  const S = 256, cc = mkCanvas(S), hc = mkCanvas(S), rc = mkCanvas(S), C = cc.getContext('2d'), Hc = hc.getContext('2d'), R = rc.getContext('2d'), rng = mulberry32(seed), n = straps ? 4 : 8, pw = S / n;
  for (let i = 0; i < n; i++) {
    const l = 66 + rng() * 30; C.fillStyle = `rgb(${l + 30 | 0},${l | 0},${l * 0.58 | 0})`; C.fillRect(i * pw, 0, pw, S);
    Hc.fillStyle = grey(170 + rng() * 40); Hc.fillRect(i * pw, 0, pw, S); R.fillStyle = grey(255 * (0.7 + rng() * 0.2)); R.fillRect(i * pw, 0, pw, S);
    for (let k = 0; k < (straps ? 26 : 12); k++) {
      const x = i * pw + rng() * pw, x1 = x + rng() * 8 - 4, x2 = x + rng() * 8 - 4, x3 = x + rng() * 6 - 3, a = 0.1 + rng() * 0.25;
      for (const [c, st] of [[C, `rgba(30,16,6,${a})`], [Hc, `rgba(0,0,0,${a * 0.8})`]]) { c.strokeStyle = st; c.lineWidth = 1; c.beginPath(); c.moveTo(x, 0); c.bezierCurveTo(x1, 80, x2, 170, x3, S); c.stroke(); }
    }
    if (rng() < 0.5) { const kx = i * pw + pw * (0.3 + rng() * 0.4), ky = rng() * S; blob(C, kx, ky, 7, 'rgba(25,12,4,.7)', 'rgba(25,12,4,0)'); blob(Hc, kx, ky, 7, 'rgba(0,0,0,.4)', 'rgba(0,0,0,0)'); }
    C.fillStyle = 'rgba(0,0,0,.6)'; C.fillRect(i * pw, 0, 2, S); Hc.fillStyle = grey(30); Hc.fillRect(i * pw - 1, 0, 3, S);
  }
  if (straps) for (const y of [26, 214]) {
    C.fillStyle = 'rgba(25,22,24,.92)'; C.fillRect(0, y, S, 16); Hc.fillStyle = grey(250); Hc.fillRect(0, y, S, 16); R.fillStyle = grey(110); R.fillRect(0, y, S, 16);
    for (let x = 16; x < S; x += 32) { C.fillStyle = '#5a5a60'; C.beginPath(); C.arc(x, y + 8, 3, 0, 7); C.fill(); }
  }
  grain(C, S, S, 14, rng);
  return { c: cc, n: heightToNormal(hc, 3, 1), r: rc };
}
/* Moonlit scrub outside the walls, so the world beyond the courtyard is land rather than a void. */
function groundTexture() {
  const S = 512, c = mkCanvas(S), ctx = c.getContext('2d'), rng = mulberry32(808);
  ctx.fillStyle = '#39422f'; ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 520; i++) {
    const x = rng() * S, y = rng() * S, r = 6 + rng() * 34, k = rng();
    const col = k < 0.4 ? '70,92,56' : k < 0.7 ? '30,38,28' : k < 0.9 ? '96,84,58' : '120,130,98';
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) if (x + ox > -r && x + ox < S + r && y + oy > -r && y + oy < S + r) blob(ctx, x + ox, y + oy, r, `rgba(${col},.5)`, `rgba(${col},0)`);
  }
  grain(ctx, S, S, 26, rng);
  return c;
}
/* One large, non-repeating layer of soot, damp and dirt laid over the whole courtyard: breaks up the 10-unit floor tiling and grounds the walls. */
function grimeTexture(size) {
  const S = 1024, c = mkCanvas(S), ctx = c.getContext('2d'), rng = mulberry32(4711), u = S / size, m = WALL_T * u;
  for (let i = 0; i < 70; i++) blob(ctx, m + rng() * (S - m * 2), m + rng() * (S - m * 2), (1.5 + rng() * 5) * u, `rgba(0,0,0,${0.08 + rng() * 0.2})`, 'rgba(0,0,0,0)');
  const band = 3.2 * u; // damp, dark band at the foot of each wall
  const edge = (x0, y0, x1, y1) => { const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, 'rgba(0,0,0,.55)'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, S, S); };
  edge(m, 0, m + band, 0); edge(S - m, 0, S - m - band, 0); edge(0, m, 0, m + band); edge(0, S - m, 0, S - m - band);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}
function skyTexture() {
  const W = 2048, H = 1024, c = mkCanvas(W, H), ctx = c.getContext('2d'), rng = mulberry32(2027);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#01020a'); g.addColorStop(0.28, '#050a22'); g.addColorStop(0.42, '#121640'); g.addColorStop(0.485, '#3a2a5e'); g.addColorStop(0.5, '#6b3d55'); g.addColorStop(0.503, '#05060c'); g.addColorStop(1, '#030308');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // milky band
  for (let i = 0; i < 260; i++) {
    const u = rng(), x = u * W, y = H * (0.22 + 0.12 * Math.sin(u * Math.PI * 2 + 1)) + (rng() - 0.5) * 90, r = 30 + rng() * 80;
    const gg = ctx.createRadialGradient(x, y, 0, x, y, r); gg.addColorStop(0, 'rgba(120,130,210,.05)'); gg.addColorStop(1, 'rgba(120,130,210,0)');
    ctx.fillStyle = gg; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // moon
  const mx = W * MOON_U, my = H * (0.5 - MOON_ELEV / Math.PI), mr = 46;
  let gg = ctx.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * 6); gg.addColorStop(0, 'rgba(170,190,255,.42)'); gg.addColorStop(0.3, 'rgba(120,140,230,.12)'); gg.addColorStop(1, 'rgba(120,140,230,0)');
  ctx.fillStyle = gg; ctx.fillRect(mx - mr * 6, my - mr * 6, mr * 12, mr * 12);
  ctx.save(); ctx.beginPath(); ctx.arc(mx, my, mr, 0, 7); ctx.clip();
  gg = ctx.createRadialGradient(mx - 14, my - 14, 4, mx, my, mr); gg.addColorStop(0, '#fbfdff'); gg.addColorStop(1, '#b9c6e6'); ctx.fillStyle = gg; ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
  for (let i = 0; i < 12; i++) { ctx.fillStyle = `rgba(120,135,175,${0.18 + rng() * 0.25})`; ctx.beginPath(); ctx.arc(mx + (rng() - 0.5) * mr * 1.7, my + (rng() - 0.5) * mr * 1.7, 3 + rng() * 11, 0, 7); ctx.fill(); }
  ctx.restore();
  // distant mountains + keep silhouettes
  ctx.fillStyle = '#05060c'; ctx.beginPath(); ctx.moveTo(0, H * 0.505);
  let hgt = 18; for (let x = 0; x <= W; x += 16) { hgt = clamp(hgt + (rng() - 0.5) * 16, 6, 46); const edge = Math.min(x, W - x) / 160; ctx.lineTo(x, H * 0.5 - hgt * Math.min(1, 0.4 + edge)); }
  ctx.lineTo(W, H * 0.505); ctx.closePath(); ctx.fill();
  for (let i = 0; i < 9; i++) { const x = 80 + rng() * (W - 160), h2 = 26 + rng() * 40, w2 = 10 + rng() * 14; ctx.fillRect(x, H * 0.5 - h2, w2, h2); ctx.beginPath(); ctx.moveTo(x - 3, H * 0.5 - h2); ctx.lineTo(x + w2 / 2, H * 0.5 - h2 - 16); ctx.lineTo(x + w2 + 3, H * 0.5 - h2); ctx.fill(); if (rng() < 0.7) { ctx.fillStyle = '#ffb45a'; ctx.fillRect(x + w2 / 2 - 1, H * 0.5 - h2 * 0.7, 2, 3); ctx.fillStyle = '#05060c'; } }
  return c;
}
function glowTexture(stops) {
  const c = mkCanvas(64), ctx = c.getContext('2d'), g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  stops.forEach(s => g.addColorStop(s[0], s[1])); ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}
function emblemTexture() {
  const c = mkCanvas(512), ctx = c.getContext('2d'); ctx.translate(256, 256);
  ctx.strokeStyle = 'rgba(20,14,12,.85)'; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(0, 0, 236, 0, 7); ctx.stroke();
  ctx.strokeStyle = 'rgba(190,120,50,.55)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(0, 0, 222, 0, 7); ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, 150, 0, 7); ctx.stroke();
  for (let i = 0; i < 8; i++) {
    ctx.save(); ctx.rotate(i * Math.PI / 4); ctx.fillStyle = i % 2 ? 'rgba(140,60,30,.5)' : 'rgba(200,140,60,.5)';
    ctx.beginPath(); ctx.moveTo(0, -214); ctx.lineTo(26, -70); ctx.lineTo(0, -40); ctx.lineTo(-26, -70); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(20,14,12,.7)'; ctx.fillRect(-2, -214, 4, 60); ctx.restore();
  }
  // flame glyph
  ctx.fillStyle = 'rgba(215,120,40,.7)'; ctx.beginPath(); ctx.moveTo(0, -58); ctx.bezierCurveTo(44, -10, 40, 40, 0, 52); ctx.bezierCurveTo(-40, 40, -34, 2, -12, -14); ctx.bezierCurveTo(-8, 6, 6, -6, 0, -58); ctx.fill();
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = MAX_ANISO; return t;
}
function bannerTexture() {
  const c = mkCanvas(128, 256), ctx = c.getContext('2d'), rng = mulberry32(9);
  const g = ctx.createLinearGradient(0, 0, 128, 0); g.addColorStop(0, '#5b0f14'); g.addColorStop(0.5, '#9c1d1f'); g.addColorStop(1, '#5b0f14'); ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 256);
  ctx.strokeStyle = '#d9a441'; ctx.lineWidth = 5; ctx.strokeRect(8, 8, 112, 240);
  ctx.fillStyle = '#e8b24a'; ctx.save(); ctx.translate(64, 120); ctx.scale(0.9, 0.9);
  ctx.beginPath(); ctx.moveTo(0, -58); ctx.bezierCurveTo(44, -10, 40, 40, 0, 52); ctx.bezierCurveTo(-40, 40, -34, 2, -12, -14); ctx.bezierCurveTo(-8, 6, 6, -6, 0, -58); ctx.fill(); ctx.restore();
  grain(ctx, 128, 256, 22, rng);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
}


const MOON_U = 0.72, MOON_ELEV = 0.19; // radians above the horizon
const flameTex = glowTexture([[0, 'rgba(255,255,235,1)'], [0.2, 'rgba(255,214,120,.95)'], [0.5, 'rgba(255,120,30,.45)'], [1, 'rgba(255,60,0,0)']]);
const softTex = glowTexture([[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,.35)'], [1, 'rgba(255,255,255,0)']]);

/* =====================================================================
   World: sky, courtyard, walls, pillars, torches, props
   ===================================================================== */
const sky = new T.Mesh(new T.SphereGeometry(500, 48, 24), new T.MeshBasicMaterial({ map: new T.CanvasTexture(skyTexture()), side: T.BackSide, fog: false, depthWrite: false }));
sky.material.map.colorSpace = T.SRGBColorSpace; sky.renderOrder = -10; scene.add(sky);
{ // crisp stars as screen-space points
  const rng = mulberry32(2027), N = 1700, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const y = 0.02 + rng() * 0.98, a = rng() * Math.PI * 2, r = Math.sqrt(1 - y * y), b = Math.pow(rng(), 2) * 0.7 + 0.3, tint = rng();
    pos[i * 3] = Math.cos(a) * r * 480; pos[i * 3 + 1] = y * 480; pos[i * 3 + 2] = Math.sin(a) * r * 480;
    col[i * 3] = b * (tint > 0.75 ? 1 : 0.82); col[i * 3 + 1] = b * 0.88; col[i * 3 + 2] = b * (tint < 0.25 ? 0.8 : 1);
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('color', new T.BufferAttribute(col, 3));
  const stars = new T.Points(g, new T.PointsMaterial({ size: 3.4, sizeAttenuation: false, vertexColors: true, fog: false, depthWrite: false, transparent: true, map: softTex, blending: T.AdditiveBlending }));
  stars.renderOrder = -9; stars.frustumCulled = false; scene.add(stars);
}

/* =====================================================================
   Geometry helpers for vertex-coloured merged models
   ===================================================================== */
const _m4 = new T.Matrix4(), _q = new T.Quaternion(), _e = new T.Euler(), _v = new T.Vector3(), _s = new T.Vector3(), _c = new T.Color();
function part(geo, hex, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  _m4.compose(_v.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz)); g.applyMatrix4(_m4);
  _c.set(hex); const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new T.BufferAttribute(col, 3));
  return g;
}
const merge = parts => { const g = T.mergeGeometries(parts); g.computeVertexNormals(); return g; };
const sph = (r, w = 10, h = 8) => new T.SphereGeometry(r, w, h), ico = (r, d = 0) => new T.IcosahedronGeometry(r, d), box = (a, b, c) => new T.BoxGeometry(a, b, c),
  cone = (r, h, s = 8) => new T.ConeGeometry(r, h, s), cyl = (a, b, h, s = 8) => new T.CylinderGeometry(a, b, h, s);

const hemi = new T.HemisphereLight(0x7280b2, 0x2a2420, 1.2); scene.add(hemi);
const moon = new T.DirectionalLight(0xa9b9f7, 1.4);
{ const phi = MOON_U * Math.PI * 2, th = Math.PI / 2 - MOON_ELEV; moon.position.set(-Math.cos(phi) * Math.sin(th), Math.cos(th) + 0.35, Math.sin(phi) * Math.sin(th)).multiplyScalar(100); }
// The moon's shadow only ever contains the static castle (walls, towers, columns, props), so it is rendered once and kept.
moon.castShadow = true; moon.shadow.mapSize.set(2048, 2048); moon.shadow.bias = -0.0012; moon.shadow.normalBias = 0.06; moon.shadow.autoUpdate = false;
{ const c = moon.shadow.camera, r = ARENA + 12; c.left = -r; c.right = r; c.top = r; c.bottom = -r; c.near = 20; c.far = 200; c.updateProjectionMatrix(); }
scene.add(moon, moon.target);

const wallM = setMat(WALL_SET), copeM = setMat(COPE_SET), slabM = setMat(SLAB_SET), drumM = setMat(DRUM_SET), ringM = setMat(RING_SET, 1, 1, { flatShading: true }), plainM = setMat(PLAIN_SET);
const roofM = setMat(roofSet(), 6, 2.5, { normalScale: new T.Vector2(1.4, 1.4) });
/* Box-projected UVs in world units: the same brick size on every face of every box, whatever its proportions. */
function worldUV(geo, ox = 0, oy = 0) {
  const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ay > ax && ay > az) uv.setXY(i, (p.getX(i) + ox) / TILE, p.getZ(i) / TILE);
    else if (ax > az) uv.setXY(i, (p.getZ(i) + ox) / TILE, (p.getY(i) + oy) / TILE);
    else uv.setXY(i, (p.getX(i) + ox) / TILE, (p.getY(i) + oy) / TILE);
  }
  return geo;
}
/* A wall-like box: brick courses on the sides (world UVs), a row of coping stones along the top face. */
function wallBox(len, h, t, uOff) {
  const g = worldUV(new T.BoxGeometry(len, h, t), uOff, h / 2), p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) if (n.getY(i) > 0.5) uv.setXY(i, (p.getX(i) + uOff) / (t * 8), p.getZ(i) / t + 0.5);
  return g;
}
const wallMats = [wallM, wallM, copeM, wallM, wallM, wallM];   // BoxGeometry groups: +x -x +y -y +z -z

// floor
const FLOOR_SIZE = ARENA * 2 + WALL_T * 2;
const floorM = setMat(FLOOR_SET, FLOOR_SIZE / 10, FLOOR_SIZE / 10);
const floor = new T.Mesh(new T.PlaneGeometry(FLOOR_SIZE, FLOOR_SIZE), floorM);
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
const grime = new T.Mesh(new T.PlaneGeometry(FLOOR_SIZE, FLOOR_SIZE), new T.MeshBasicMaterial({ map: grimeTexture(FLOOR_SIZE), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
grime.rotation.x = -Math.PI / 2; grime.position.y = 0.006; grime.renderOrder = 1; scene.add(grime);
const ground = new T.Mesh(new T.PlaneGeometry(1200, 1200), new T.MeshStandardMaterial({ map: texFrom(groundTexture(), 80, 80), roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.06; ground.receiveShadow = true; scene.add(ground);
const emblem = new T.Mesh(new T.PlaneGeometry(12, 12), new T.MeshStandardMaterial({ map: emblemTexture(), transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
emblem.rotation.x = -Math.PI / 2; emblem.position.y = 0.012; emblem.receiveShadow = true; emblem.renderOrder = 2; scene.add(emblem);
{ // dark firs well outside the walls (never between the camera and the yard)
  const geo = merge([part(cyl(0.12, 0.16, 0.5, 5), 0x1c140e, 0, 0.25, 0), part(cone(0.5, 0.9, 7), 0x0f1f17, 0, 0.8, 0), part(cone(0.38, 0.8, 7), 0x13261b, 0, 1.25, 0), part(cone(0.24, 0.7, 7), 0x183021, 0, 1.7, 0)]);
  const rng = mulberry32(99), N = 150, im = new T.InstancedMesh(geo, new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), N), d = new T.Object3D();
  for (let i = 0; i < N; i++) {
    let x, z; do { const a = rng() * 6.283, r = 66 + rng() * 90; x = Math.cos(a) * r; z = Math.sin(a) * r; } while (z > 30 && Math.abs(x) < 70);
    d.position.set(x, 0, z); d.rotation.y = rng() * 6.283; const s = 5 + rng() * 6; d.scale.set(s, s * (0.9 + rng() * 0.5), s); d.updateMatrix(); im.setMatrixAt(i, d.matrix);
  }
  scene.add(im);
}

// walls (the south wall + its towers fade out during play so they never hide the knight)
const southGroup = new T.Group(); scene.add(southGroup);
const southMats = [], southCache = new Map();
function southify(mat) { if (southCache.has(mat)) return southCache.get(mat); const m = mat.clone(); m.transparent = true; southMats.push(m); southCache.set(mat, m); return m; }
const wallLen = FLOOR_SIZE;
const merlonGeo = new T.BoxGeometry(1.1, 0.8, WALL_T);      // every merlon is one dressed block (default 0..1 UVs per face)
function addWall(x, z, rotY, parent, south, uOff) {
  const m = new T.Mesh(wallBox(wallLen, WALL_H, WALL_T, uOff), south ? wallMats.map(southify) : wallMats);
  m.position.set(x, WALL_H / 2, z); m.rotation.y = rotY; m.castShadow = m.receiveShadow = true; parent.add(m);
  const n = 23, im = new T.InstancedMesh(merlonGeo, south ? southify(slabM) : slabM, n), d = new T.Object3D();
  for (let i = 0; i < n; i++) { const t = (i - (n - 1) / 2) * 2.1; d.position.set(x + Math.cos(rotY) * t, WALL_H + 0.4, z - Math.sin(rotY) * t); d.rotation.y = rotY; d.updateMatrix(); im.setMatrixAt(i, d.matrix); }
  im.castShadow = im.receiveShadow = true; parent.add(im);
}
const WO = ARENA + WALL_T / 2;
addWall(0, -WO, 0, scene, false, 0); addWall(-WO, 0, Math.PI / 2, scene, false, 2.7); addWall(WO, 0, Math.PI / 2, scene, false, 5.3); addWall(0, WO, 0, southGroup, true, 1.9);
// low curb that stays where the south wall fades away
{ const curb = new T.Mesh(wallBox(wallLen, 0.35, WALL_T, 1.9), wallMats); curb.position.set(0, 0.175, WO); curb.receiveShadow = true; scene.add(curb); }
// corner towers
const windowMat = new T.MeshBasicMaterial({ color: 0xffb055, toneMapped: false });
{
  const towerGeo = new T.CylinderGeometry(2.5, 2.7, 8, 28), uv = towerGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i));          // 16.3 round x 8 high -> 2 x 1 tiles: wall-sized bricks
  const roofGeo = new T.ConeGeometry(3.1, 3.6, 28), eaveGeo = new T.CylinderGeometry(3.0, 2.6, 0.35, 28);
  const eaveM = ringM.clone();
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const par = sz > 0 ? southGroup : scene, S = m => sz > 0 ? southify(m) : m;
    const tw = new T.Mesh(towerGeo, S(wallM)); tw.position.set(sx * (WO + 0.3), 4, sz * (WO + 0.3)); tw.castShadow = tw.receiveShadow = true; par.add(tw);
    const ev = new T.Mesh(eaveGeo, S(eaveM)); ev.position.set(tw.position.x, 8.1, tw.position.z); ev.receiveShadow = true; par.add(ev);
    const rf = new T.Mesh(roofGeo, S(roofM)); rf.position.set(tw.position.x, 10.05, tw.position.z); rf.castShadow = true; par.add(rf);
    const wn = new T.Mesh(new T.PlaneGeometry(0.45, 0.9), S(windowMat)); wn.position.set(tw.position.x - sx * 1.86, 5.6, tw.position.z - sz * 1.86); wn.rotation.y = Math.atan2(-sx, -sz); par.add(wn);
  }
}
// gate in the north wall
{
  const frameMat = drumM.clone(); frameMat.color.set(0xb9b9c4);
  const gz = -ARENA + 0.12, fbox = (w, h, d) => { const g = new T.BoxGeometry(w, h, d), uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.max(w, d) / 4.2, uv.getY(i) * h / 2.1); return g; };
  const l = new T.Mesh(fbox(0.9, 4.4, 0.6), frameMat); l.position.set(-2.4, 2.2, gz); l.castShadow = l.receiveShadow = true; scene.add(l);
  const r = l.clone(); r.position.x = 2.4; scene.add(r);
  const top = new T.Mesh(fbox(5.7, 0.9, 0.7), frameMat); top.position.set(0, 4.5, gz); top.castShadow = top.receiveShadow = true; scene.add(top);
  const dark = new T.Mesh(new T.PlaneGeometry(3.9, 4.1), new T.MeshBasicMaterial({ color: 0x020203 })); dark.position.set(0, 2.05, -ARENA + 0.02); scene.add(dark);
  const iron = new T.MeshStandardMaterial({ color: 0x2b2d33, roughness: 0.5, metalness: 0.7 });
  const bars = new T.InstancedMesh(new T.BoxGeometry(0.12, 1, 0.12), iron, 10), d = new T.Object3D();
  for (let i = 0; i < 7; i++) { d.position.set(-1.65 + i * 0.55, 2.9, gz); d.scale.set(1, 2.6, 1); d.rotation.set(0, 0, 0); d.updateMatrix(); bars.setMatrixAt(i, d.matrix); }
  for (let i = 0; i < 3; i++) { d.position.set(0, 2.0 + i * 0.85, gz); d.rotation.set(0, 0, Math.PI / 2); d.scale.set(1, 3.9, 1); d.updateMatrix(); bars.setMatrixAt(7 + i, d.matrix); }
  scene.add(bars);
  const bt = bannerTexture(), bm = new T.MeshStandardMaterial({ map: bt, roughness: 0.95, side: T.DoubleSide });
  for (const x of [-5.2, 5.2, -(ARENA - 5), ARENA - 5]) { const b = new T.Mesh(new T.PlaneGeometry(1.5, 3), bm); b.position.set(x, 3.1, -ARENA + 0.06); b.receiveShadow = true; scene.add(b); }
}

// flames (animated sprites) -------------------------------------------------
const flames = [];
function addFlame(x, y, z, s) {
  const outer = new T.Sprite(new T.SpriteMaterial({ map: flameTex, color: 0xff7a22, blending: T.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
  const inner = new T.Sprite(new T.SpriteMaterial({ map: flameTex, color: 0xffe2a0, blending: T.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
  outer.position.set(x, y, z); inner.position.set(x, y - 0.08 * s, z); scene.add(outer, inner);
  const f = { outer, inner, x, y, z, s, ph: rnd(100) }; flames.push(f); return f;
}
// pillars with shadow-casting braziers ---------------------------------------
const torchLights = [], TORCH_Y = 6.0, TORCH_POWER = 150;
{
  const ironM = new T.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.55, metalness: 0.6 });
  const coalM = new T.MeshBasicMaterial({ color: 0xff9a3a, toneMapped: false });
  const ringMats = [ringM, plainM, plainM];                  // cylinder groups: side, top, bottom
  for (const m of [drumM, ringM]) { m.emissive.set(0xffb070); m.emissiveMap = m.map; m.emissiveIntensity = 0.07; }   // firelight spill the overhead light cannot give the shafts
  const capMats = ringMats.map(m => { const c = m.clone(); c.color.set(0x6d6a66); return c; });   // soot-darkened: it sits right under the light
  for (const [x, z] of PILLARS) {
    const base = new T.Mesh(new T.CylinderGeometry(1.0, 1.1, 0.4, 8), ringMats); base.position.set(x, 0.2, z); base.receiveShadow = true; scene.add(base);
    // column: 4.2 round x 2.1 high = exactly one drum-texture tile, so its blocks match the ~1.1 x 0.5 wall bricks
    const col = new T.Mesh(new T.CylinderGeometry(0.62, 0.72, 2.1, 16), drumM); col.position.set(x, 1.45, z); col.castShadow = col.receiveShadow = true; scene.add(col);
    const cap = new T.Mesh(new T.CylinderGeometry(0.85, 0.62, 0.3, 8), capMats); cap.position.set(x, 2.65, z); cap.receiveShadow = true; scene.add(cap);
    const bowl = new T.Mesh(new T.CylinderGeometry(0.62, 0.32, 0.38, 10, 1, true), ironM); bowl.material.side = T.DoubleSide; bowl.position.set(x, 2.98, z); scene.add(bowl);
    const coal = new T.Mesh(new T.CircleGeometry(0.56, 10), coalM); coal.rotation.x = -Math.PI / 2; coal.position.set(x, 3.1, z); scene.add(coal);
    addFlame(x, 3.55, z, 1.7);
    // The light hangs well above the flame: from y=6 the column's shadow (r = 0.62 * 6 / 3.5 = 1.06) stays inside its own
    // 1.1-radius plinth, so the ground round a brazier is a pool of light instead of a dark disc.
    const L = new T.PointLight(0xffbe88, TORCH_POWER, 46, 1.7);
    L.position.set(x, TORCH_Y, z); L.castShadow = true; L.shadow.mapSize.set(512, 512); L.shadow.camera.near = 0.4; L.shadow.camera.far = 46; L.shadow.bias = -0.004; L.shadow.normalBias = 0.05; L.shadow.autoUpdate = false;
    scene.add(L); torchLights.push({ L, x, z, ph: rnd(100), base: TORCH_POWER });
    OBST.push({ x, z, r: 1.05 });
  }
}
// wall sconces: flame + fake light pool on the wall (cheap, no real light)
{
  const glowM = new T.MeshBasicMaterial({ map: flameTex, color: 0xff9a48, transparent: true, opacity: 0.34, blending: T.AdditiveBlending, depthWrite: false, fog: false });
  const ironM = new T.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.55, metalness: 0.6 });
  const spots = [], sz = ARENA * 0.6;
  for (const x of [-ARENA / 2, ARENA / 2]) spots.push([x, -ARENA + 0.28, 0]);
  for (const z of [-sz, 0, sz]) { spots.push([-ARENA + 0.28, z, Math.PI / 2]); spots.push([ARENA - 0.28, z, -Math.PI / 2]); }
  for (const [x, z, ry] of spots) {
    const br = new T.Mesh(new T.BoxGeometry(0.16, 0.7, 0.16), ironM); br.position.set(x, 2.75, z); scene.add(br);
    addFlame(x, 3.3, z, 0.95);
    const gl = new T.Mesh(new T.PlaneGeometry(6.5, 5.2), glowM); gl.position.set(x - Math.sin(ry) * 0.24, 3.0, z - Math.cos(ry) * 0.24); gl.rotation.y = ry; scene.add(gl);
  }
}
// props: crates and barrels along the walls
{
  const crateM = setMat(woodSet(true, 77)), barrelM = setMat(woodSet(false, 78));
  const band = new T.MeshStandardMaterial({ color: 0x2a2a30, roughness: 0.45, metalness: 0.7 });
  const E = ARENA - 20, s = v => v + Math.sign(v) * E;       // positions were authored for a 20-unit yard
  const crate = (x, z, sz, ry, y = 0) => { const m = new T.Mesh(new T.BoxGeometry(sz, sz, sz), crateM); m.position.set(s(x), y + sz / 2, s(z)); m.rotation.y = ry; m.castShadow = m.receiveShadow = true; scene.add(m); };
  const barrel = (x, z) => {
    const m = new T.Mesh(new T.CylinderGeometry(0.5, 0.45, 1.15, 12), barrelM); m.position.set(s(x), 0.575, s(z)); m.castShadow = m.receiveShadow = true; scene.add(m);
    for (const y of [0.3, 0.85]) { const b = new T.Mesh(new T.CylinderGeometry(0.52, 0.52, 0.07, 12, 1, true), band); b.position.set(s(x), y, s(z)); scene.add(b); }
  };
  const ob = (x, z, r) => OBST.push({ x: s(x), z: s(z), r });
  crate(-17.6, -17.6, 1.4, 0.2); crate(-17.5, -17.7, 0.9, 0.7, 1.4); crate(-15.9, -18.1, 1.0, -0.3); ob(-17.2, -17.7, 1.7);
  barrel(17.6, -17.8); barrel(16.4, -18.2); barrel(17.9, -16.5); ob(17.3, -17.6, 1.6);
  barrel(-18.2, 6.2); crate(-18.0, 7.7, 1.2, 0.1); ob(-18.1, 7, 1.45);
  crate(18.1, 3.4, 1.3, -0.15); barrel(18.2, 5.0); ob(18.1, 4.2, 1.45);
}
const playerLight = new T.PointLight(0xffe2bc, 4.5, 8, 2); scene.add(playerLight);


/* =====================================================================
   Enemy types (instanced: one lit body mesh + one unlit glow mesh each)
   ===================================================================== */
const TYPES = {
  imp: { name: 'Imp', r: 0.42, hp: 10, speed: 4.4, dmg: 6, xp: 1, score: 10, color: [1, 0.3, 0.2],
    body: () => merge([part(sph(0.34), 0xd23a24, 0, 0.44, 0, 0, 0, 0, 1, 1.1, 0.9), part(sph(0.27), 0xee5236, 0, 0.84, 0.06), part(cone(0.07, 0.3, 6), 0xeadcb4, 0.16, 1.1, 0.02, 0, 0, -0.45), part(cone(0.07, 0.3, 6), 0xeadcb4, -0.16, 1.1, 0.02, 0, 0, 0.45),
      part(box(0.11, 0.3, 0.11), 0x8e2015, 0.38, 0.46, 0.1, 0.5), part(box(0.11, 0.3, 0.11), 0x8e2015, -0.38, 0.46, 0.1, 0.5), part(box(0.13, 0.24, 0.16), 0x7a1a12, 0.15, 0.12, 0), part(box(0.13, 0.24, 0.16), 0x7a1a12, -0.15, 0.12, 0), part(cone(0.05, 0.45, 5), 0x8e2015, 0, 0.36, -0.4, -1.2)]),
    glow: () => merge([part(sph(0.065, 6, 5), 0xffe45a, 0.1, 0.88, 0.29), part(sph(0.065, 6, 5), 0xffe45a, -0.1, 0.88, 0.29)]) },
  brute: { name: 'Golem', r: 0.9, hp: 80, speed: 1.9, dmg: 16, xp: 6, score: 45, color: [0.6, 0.65, 0.75], flat: true,
    body: () => merge([part(ico(0.78, 1), 0x667080, 0, 1.05, 0, 0, 0, 0, 1.15, 1.05, 0.9), part(ico(0.52), 0x4c535f, 0, 0.5, 0), part(ico(0.34), 0x737c8c, 0, 1.8, 0.18), part(ico(0.44), 0x7a8494, 0.88, 1.4, 0), part(ico(0.44), 0x7a8494, -0.88, 1.4, 0, 0, 1, 0),
      part(ico(0.38), 0x59616e, 1.02, 0.62, 0.22), part(ico(0.38), 0x59616e, -1.02, 0.62, 0.22, 0, 2, 0), part(box(0.42, 0.5, 0.48), 0x3f454f, 0.36, 0.25, 0), part(box(0.42, 0.5, 0.48), 0x3f454f, -0.36, 0.25, 0), part(ico(0.2), 0x4f6e3a, 0.7, 1.74, -0.1), part(ico(0.16), 0x4f6e3a, -0.5, 1.6, -0.45)]),
    glow: () => merge([part(sph(0.075, 6, 5), 0xff8a2b, 0.13, 1.83, 0.46), part(sph(0.075, 6, 5), 0xff8a2b, -0.13, 1.83, 0.46), part(box(0.07, 0.55, 0.06), 0xff6a1a, 0.05, 1.1, 0.7, 0, 0, 0.35), part(box(0.06, 0.3, 0.06), 0xff6a1a, -0.14, 0.95, 0.68, 0, 0, -0.6)]) },
  hexer: { name: 'Hexer', r: 0.46, hp: 22, speed: 2.7, dmg: 6, xp: 3, score: 25, color: [0.75, 0.3, 1],
    body: () => merge([part(cone(0.46, 1.15, 10), 0x6a3db0, 0, 0.6, 0), part(sph(0.3), 0x7c4cc8, 0, 1.02, 0, 0, 0, 0, 1.15, 0.8, 0.9), part(sph(0.28), 0x4f2a8a, 0, 1.32, 0), part(cone(0.18, 0.4, 7), 0x4f2a8a, 0, 1.58, -0.12, -0.6), part(sph(0.2), 0x0f0818, 0, 1.3, 0.13),
      part(cyl(0.035, 0.035, 1.5, 5), 0x3b2a1a, 0.52, 0.8, 0.18), part(box(0.1, 0.1, 0.42), 0x7c4cc8, 0.38, 1.0, 0.14, 0, 0.5, 0), part(box(0.1, 0.1, 0.36), 0x7c4cc8, -0.34, 0.98, 0.14, 0, -0.5, 0), part(box(0.5, 0.08, 0.06), 0xd9a441, 0, 0.78, 0.33)]),
    glow: () => merge([part(sph(0.045, 6, 5), 0xff7bff, 0.08, 1.32, 0.3), part(sph(0.045, 6, 5), 0xff7bff, -0.08, 1.32, 0.3), part(ico(0.14), 0xff4dff, 0.52, 1.64, 0.18)]) },
};
const TYPE_KEYS = ['imp', 'brute', 'hexer'];
const glowMat = new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
const shadowOnlyMat = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
const SHADOW_PROXY = {
  imp: () => merge([part(ico(0.37), 0, 0, 0.45, 0), part(ico(0.29), 0, 0, 0.86, 0.05)]),
  brute: () => merge([part(ico(0.82), 0, 0, 1.05, 0, 0, 0, 0, 1.15, 1.05, 0.9), part(ico(0.5), 0, 0, 0.45, 0), part(ico(0.36), 0, 0, 1.8, 0.18), part(ico(0.45), 0, 0.9, 1.35, 0), part(ico(0.45), 0, -0.9, 1.35, 0), part(ico(0.38), 0, 1.02, 0.62, 0.22), part(ico(0.38), 0, -1.02, 0.62, 0.22)]),
  hexer: () => merge([part(cone(0.46, 1.15, 6), 0, 0, 0.6, 0), part(ico(0.31), 0, 0, 1.3, 0)]),
};
for (const k of TYPE_KEYS) {
  const t = TYPES[k];
  t.mesh = new T.InstancedMesh(t.body(), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05, flatShading: !!t.flat, emissive: new T.Color(t.color[0], t.color[1], t.color[2]).multiplyScalar(0.16) }), MAX_ENEMIES);
  t.mesh.castShadow = false; t.mesh.receiveShadow = true; t.mesh.frustumCulled = false; t.mesh.count = 0;
  t.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  t.mesh.setColorAt(0, _c.set(1, 1, 1)); t.mesh.instanceColor.setUsage(T.DynamicDrawUsage);
  t.glowMesh = new T.InstancedMesh(t.glow(), glowMat, MAX_ENEMIES);
  t.glowMesh.instanceMatrix = t.mesh.instanceMatrix; t.glowMesh.frustumCulled = false; t.glowMesh.count = 0;
  // low-poly stand-in that only exists in the shadow passes (keeps 4 cube shadow maps cheap with 150+ foes)
  t.shadowMesh = new T.InstancedMesh(SHADOW_PROXY[k](), shadowOnlyMat, MAX_ENEMIES);
  t.shadowMesh.instanceMatrix = t.mesh.instanceMatrix; t.shadowMesh.frustumCulled = false; t.shadowMesh.count = 0; t.shadowMesh.castShadow = true;
  scene.add(t.mesh, t.glowMesh, t.shadowMesh);
}

/* =====================================================================
   Knight
   ===================================================================== */
const knight = new T.Group(); knight.scale.setScalar(1.3); scene.add(knight);
const K = {};
{
  const steel = new T.MeshStandardMaterial({ color: 0xa9b4c6, roughness: 0.4, metalness: 0.45 });
  const dark = new T.MeshStandardMaterial({ color: 0x5b6577, roughness: 0.45, metalness: 0.4 });
  const cloth = new T.MeshStandardMaterial({ color: 0x2f5fd0, roughness: 0.85 });
  const red = new T.MeshStandardMaterial({ color: 0xc8281e, roughness: 0.8, side: T.DoubleSide });
  const gold = new T.MeshStandardMaterial({ color: 0xe8b24a, roughness: 0.35, metalness: 0.5 });
  const blade = new T.MeshStandardMaterial({ color: 0xf2f6ff, roughness: 0.2, metalness: 0.5, emissive: 0xff8a2b, emissiveIntensity: 0.55 });
  const add = (parent, geo, mat, x, y, z) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
  K.mats = { cloth, cape: red, blade };
  K.body = new T.Group(); knight.add(K.body);
  K.legL = new T.Group(); K.legL.position.set(0.17, 0.52, 0); K.body.add(K.legL); add(K.legL, box(0.22, 0.52, 0.26), dark, 0, -0.26, 0); add(K.legL, box(0.24, 0.12, 0.34), steel, 0, -0.47, 0.05);
  K.legR = new T.Group(); K.legR.position.set(-0.17, 0.52, 0); K.body.add(K.legR); add(K.legR, box(0.22, 0.52, 0.26), dark, 0, -0.26, 0); add(K.legR, box(0.24, 0.12, 0.34), steel, 0, -0.47, 0.05);
  K.torso = new T.Group(); K.torso.position.y = 0.5; K.body.add(K.torso);
  add(K.torso, cyl(0.38, 0.3, 0.62, 10), steel, 0, 0.33, 0);
  add(K.torso, box(0.44, 0.62, 0.05), cloth, 0, 0.26, 0.33); add(K.torso, box(0.12, 0.3, 0.02), gold, 0, 0.34, 0.365); add(K.torso, box(0.28, 0.1, 0.02), gold, 0, 0.4, 0.365);
  add(K.torso, cyl(0.4, 0.4, 0.1, 10), gold, 0, 0.06, 0);
  add(K.torso, sph(0.2), steel, 0.44, 0.6, 0); add(K.torso, sph(0.2), steel, -0.44, 0.6, 0);
  const helm = add(K.torso, sph(0.28, 12, 10), steel, 0, 0.93, 0); helm.scale.set(1, 1.12, 1.05);
  add(K.torso, box(0.34, 0.06, 0.12), new T.MeshBasicMaterial({ color: 0x08080c }), 0, 0.95, 0.24);
  add(K.torso, box(0.05, 0.3, 0.1), dark, 0, 0.9, 0.27);
  const plume = add(K.torso, sph(0.14, 8, 6), red, 0, 1.28, -0.1); plume.scale.set(0.55, 1.3, 1.9);
  K.cape = add(K.torso, new T.PlaneGeometry(0.72, 0.95, 1, 3), red, 0, 0.18, -0.36); K.cape.rotation.x = 0.16;
  K.armR = new T.Group(); K.armR.position.set(-0.5, 0.58, 0); K.torso.add(K.armR);
  add(K.armR, box(0.17, 0.46, 0.17), dark, 0, -0.2, 0);
  const sw = new T.Group(); sw.position.set(0, -0.42, 0.08); sw.rotation.x = Math.PI / 2; K.armR.add(sw);
  add(sw, box(0.07, 0.95, 0.025), blade, 0, 0.58, 0); add(sw, box(0.3, 0.06, 0.07), gold, 0, 0.1, 0); add(sw, cyl(0.035, 0.035, 0.2, 6), dark, 0, 0, 0);
  K.armL = new T.Group(); K.armL.position.set(0.5, 0.58, 0); K.torso.add(K.armL);
  add(K.armL, box(0.17, 0.46, 0.17), dark, 0, -0.2, 0);
  const sh = add(K.armL, cyl(0.4, 0.4, 0.07, 14), cloth, 0.1, -0.25, 0.2); sh.rotation.set(Math.PI / 2, 0, 0.25);
  const boss = add(K.armL, sph(0.12, 8, 6), gold, 0.1, -0.25, 0.25); boss.scale.z = 0.6;
  const rim = add(K.armL, new T.TorusGeometry(0.4, 0.035, 6, 18), gold, 0.1, -0.25, 0.2); rim.rotation.z = 0.25;
}

/* =====================================================================
   Instanced projectiles, gems, orbit blades; pooled potions; particles
   ===================================================================== */
const dummy = new T.Object3D();
function instanced(geo, mat, n, colors) {
  const m = new T.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.count = 0; m.instanceMatrix.setUsage(T.DynamicDrawUsage);
  if (colors) { m.setColorAt(0, _c.set(1, 1, 1)); m.instanceColor.setUsage(T.DynamicDrawUsage); }
  scene.add(m); return m;
}
const boltMesh = instanced(new T.OctahedronGeometry(1).scale(0.08, 0.08, 0.6), new T.MeshBasicMaterial({ color: 0xffc46a, toneMapped: false }), MAX_BOLTS);
const boltGlow = instanced(new T.OctahedronGeometry(1).scale(0.2, 0.12, 0.85), new T.MeshBasicMaterial({ color: 0xff5a10, transparent: true, opacity: 0.3, blending: T.AdditiveBlending, depthWrite: false }), MAX_BOLTS);
boltGlow.instanceMatrix = boltMesh.instanceMatrix;
const orbMesh = instanced(new T.IcosahedronGeometry(0.24, 1), new T.MeshBasicMaterial({ color: 0xff5cf0, toneMapped: false }), MAX_ORBS);
const orbGlow = instanced(new T.IcosahedronGeometry(0.45, 1), new T.MeshBasicMaterial({ color: 0xa020ff, transparent: true, opacity: 0.4, blending: T.AdditiveBlending, depthWrite: false }), MAX_ORBS);
orbGlow.instanceMatrix = orbMesh.instanceMatrix;
const gemMesh = instanced(new T.OctahedronGeometry(0.2).scale(1, 1.35, 1), new T.MeshBasicMaterial({ toneMapped: false }), MAX_GEMS, true);
const bladeMesh = instanced(new T.OctahedronGeometry(1).scale(0.11, 0.05, 0.75), new T.MeshBasicMaterial({ color: 0xffc070 }), 8);
bladeMesh.castShadow = true;

const potionPool = [];
{
  const glass = new T.MeshStandardMaterial({ color: 0xff2a3c, emissive: 0xd01028, emissiveIntensity: 1.3, roughness: 0.25 });
  const neck = new T.MeshStandardMaterial({ color: 0xd8e6ee, roughness: 0.3 }), cork = new T.MeshStandardMaterial({ color: 0x8a5a2c, roughness: 0.9 });
  for (let i = 0; i < 8; i++) {
    const g = new T.Group();
    const b = new T.Mesh(sph(0.27, 10, 8), glass); b.position.y = 0.27; b.castShadow = true; g.add(b);
    const n = new T.Mesh(cyl(0.09, 0.11, 0.22, 8), neck); n.position.y = 0.58; g.add(n);
    const c = new T.Mesh(cyl(0.1, 0.09, 0.1, 6), cork); c.position.y = 0.73; g.add(c);
    const s = new T.Sprite(new T.SpriteMaterial({ map: softTex, color: 0xff3048, blending: T.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 })); s.scale.setScalar(1.9); s.position.y = 0.3; g.add(s);
    g.visible = false; scene.add(g); potionPool.push(g);
  }
}

// golem slam telegraphs: a fixed outline at the blast radius plus a disc that fills it as the slam winds up
const SLAM_WIND = 0.95, SLAM_REC = 0.6, slamR = e => e.elite ? 4.4 : 3.0;
const telePool = [];
{
  const ringG = new T.RingGeometry(0.93, 1, 48), discG = new T.CircleGeometry(1, 40);
  const ringM2 = new T.MeshBasicMaterial({ color: 0xff3b1c, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false, fog: false });
  const discM = new T.MeshBasicMaterial({ color: 0xff2a10, transparent: true, opacity: 0.3, depthWrite: false, toneMapped: false, fog: false });
  for (let i = 0; i < 12; i++) {
    const g = new T.Group(), r = new T.Mesh(ringG, ringM2), d = new T.Mesh(discG, discM);
    r.rotation.x = d.rotation.x = -Math.PI / 2; r.renderOrder = d.renderOrder = 3; g.add(d, r); g.position.y = 0.05; g.visible = false; scene.add(g); telePool.push({ g, r, d });
  }
}

// particles
const PT = { n: MAX_PARTICLES, next: 0, pos: new Float32Array(MAX_PARTICLES * 3), col: new Float32Array(MAX_PARTICLES * 3), size: new Float32Array(MAX_PARTICLES),
  vel: new Float32Array(MAX_PARTICLES * 3), life: new Float32Array(MAX_PARTICLES), max: new Float32Array(MAX_PARTICLES), base: new Float32Array(MAX_PARTICLES * 4), grav: new Float32Array(MAX_PARTICLES) };
const ptGeo = new T.BufferGeometry();
ptGeo.setAttribute('position', new T.BufferAttribute(PT.pos, 3).setUsage(T.DynamicDrawUsage));
ptGeo.setAttribute('pcolor', new T.BufferAttribute(PT.col, 3).setUsage(T.DynamicDrawUsage));
ptGeo.setAttribute('psize', new T.BufferAttribute(PT.size, 1).setUsage(T.DynamicDrawUsage));
const ptMat = new T.ShaderMaterial({
  uniforms: { uScale: { value: 600 } }, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
  vertexShader: 'attribute vec3 pcolor; attribute float psize; varying vec3 vC; uniform float uScale; void main(){ vC=pcolor; vec4 mv=modelViewMatrix*vec4(position,1.0); gl_PointSize=psize*uScale/max(0.1,-mv.z); gl_Position=projectionMatrix*mv; }',
  fragmentShader: 'varying vec3 vC; void main(){ float d=length(gl_PointCoord-0.5); float a=smoothstep(0.5,0.05,d); gl_FragColor=vec4(vC*a,1.0); }',
});
const points = new T.Points(ptGeo, ptMat); points.frustumCulled = false; scene.add(points);
function emit(x, y, z, vx, vy, vz, life, size, r, g, b, grav = 0) {
  const i = PT.next; PT.next = (i + 1) % PT.n;
  PT.pos[i * 3] = x; PT.pos[i * 3 + 1] = y; PT.pos[i * 3 + 2] = z; PT.vel[i * 3] = vx; PT.vel[i * 3 + 1] = vy; PT.vel[i * 3 + 2] = vz;
  PT.life[i] = PT.max[i] = life; PT.base[i * 4] = r; PT.base[i * 4 + 1] = g; PT.base[i * 4 + 2] = b; PT.base[i * 4 + 3] = size; PT.grav[i] = grav;
}
function burst(x, y, z, n, speed, col, life = 0.5, size = 0.3, grav = 6) {
  for (let i = 0; i < n; i++) { const a = rnd(6.283), u = rnd(-0.2, 1), s = speed * rnd(0.35, 1); emit(x, y, z, Math.cos(a) * s, u * s, Math.sin(a) * s, life * rnd(0.6, 1.2), size * rnd(0.6, 1.3), col[0], col[1], col[2], grav); }
}
function updateParticles(dt) {
  for (let i = 0; i < PT.n; i++) {
    if (PT.life[i] <= 0) continue;
    const l = PT.life[i] -= dt;
    if (l <= 0) { PT.size[i] = 0; continue; }
    const k = l / PT.max[i], j = i * 3;
    PT.vel[j + 1] -= PT.grav[i] * dt;
    PT.pos[j] += PT.vel[j] * dt; PT.pos[j + 1] += PT.vel[j + 1] * dt; PT.pos[j + 2] += PT.vel[j + 2] * dt;
    if (PT.pos[j + 1] < 0.05 && PT.grav[i] > 0) { PT.pos[j + 1] = 0.05; PT.vel[j + 1] *= -0.35; }
    PT.col[j] = PT.base[i * 4] * k; PT.col[j + 1] = PT.base[i * 4 + 1] * k; PT.col[j + 2] = PT.base[i * 4 + 2] * k;
    PT.size[i] = PT.base[i * 4 + 3] * (0.4 + 0.6 * k);
  }
  ptGeo.attributes.position.needsUpdate = ptGeo.attributes.pcolor.needsUpdate = ptGeo.attributes.psize.needsUpdate = true;
}

/* =====================================================================
   Skill effects: shockwave rings, light pillar, sword arc, ward bubble, meteors, burning ground, lightning
   ===================================================================== */
const fxMat = (color, opacity, extra) => new T.MeshBasicMaterial(Object.assign({ color, transparent: true, opacity, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, side: T.DoubleSide }, extra));
const fxAll = [];                                   // every effect mesh: drawn once on the first frame so its shader is compiled before play
const fxAdd = m => { m.frustumCulled = false; m.visible = false; m.renderOrder = 4; scene.add(m); fxAll.push(m); return m; };
const ringFx = []; let ringNext = 0;
{
  // a soft-edged band: dark on the inside, brightest just behind the leading edge (vertex colours on an additive material)
  const g = new T.RingGeometry(0.62, 1, 64, 2), p = g.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const r = Math.hypot(p.getX(i), p.getY(i)), mid = r > 0.7 && r < 0.95, k = mid ? 0.93 / r : 1, v = mid ? 1 : r > 0.95 ? 0.12 : 0; if (mid) p.setXY(i, p.getX(i) * k, p.getY(i) * k); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v; }
  g.setAttribute('color', new T.BufferAttribute(col, 3)); g.rotateX(-Math.PI / 2);
  for (let i = 0; i < 16; i++) ringFx.push({ m: fxAdd(new T.Mesh(g, fxMat(0xffffff, 0, { vertexColors: true }))), t: 0, max: 1, r0: 0, r1: 1, a: 1 });
}
function ring(x, z, r0, r1, life, color, a = 0.9, y = 0.14) {
  const f = ringFx[ringNext]; ringNext = (ringNext + 1) % ringFx.length;
  f.t = f.max = life; f.r0 = r0; f.r1 = r1; f.a = a; f.m.position.set(x, y, z); f.m.material.color.setHex(color); f.m.scale.set(r0 || 0.01, 1, r0 || 0.01); f.m.material.opacity = a; f.m.visible = true;
}
const pillar = fxAdd(new T.Mesh(new T.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0), fxMat(0xffc860, 0, { vertexColors: true }))); let pillarT = 0;
{ const p = pillar.geometry.attributes.position, col = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = p.getY(i) < 0.5 ? 1 : 0; pillar.geometry.setAttribute('color', new T.BufferAttribute(col, 3)); }   // fades out with height
const arcMesh = fxAdd(new T.Mesh(new T.RingGeometry(0.42, 1, 40, 1, -1.75, 3.5), fxMat(0xffb14a, 0, { vertexColors: true })));
{ const p = arcMesh.geometry.attributes.position, col = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = Math.hypot(p.getX(i), p.getY(i)) > 0.7 ? 1 : 0; arcMesh.geometry.setAttribute('color', new T.BufferAttribute(col, 3)); } let arcT = 0, arcR = 4;
const wardMesh = fxAdd(new T.Mesh(new T.IcosahedronGeometry(1.32, 2), fxMat(0x4a9cff, 0.17)));
const wardWire = fxAdd(new T.Mesh(new T.IcosahedronGeometry(1.35, 1), fxMat(0x8cc4ff, 0.26, { wireframe: true })));
const meteorPool = [];
for (let i = 0; i < 4; i++) {
  const g = new T.Group(); g.add(new T.Mesh(new T.IcosahedronGeometry(0.55, 1), new T.MeshBasicMaterial({ color: 0xfff0c0, toneMapped: false, fog: false })));
  const s = new T.Sprite(new T.SpriteMaterial({ map: softTex, color: 0xff6a1a, blending: T.AdditiveBlending, depthWrite: false, transparent: true, fog: false })); s.scale.setScalar(4.2); g.add(s);
  meteorPool.push(fxAdd(g));
}
const MAX_PATCH = 48;
const patchMesh = new T.InstancedMesh(new T.CircleGeometry(1, 20).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: softTex, color: 0xff5a14, transparent: true, opacity: 0.8, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), MAX_PATCH);
patchMesh.instanceMatrix.setUsage(T.DynamicDrawUsage); patchMesh.count = 0; patchMesh.position.y = 0.08; fxAdd(patchMesh); patchMesh.visible = true;
const iceMesh = new T.InstancedMesh(new T.IcosahedronGeometry(1, 0), fxMat(0x7fd4ff, 0.4, { side: T.FrontSide }), MAX_ENEMIES);       // a block of ice round every frozen foe
iceMesh.instanceMatrix.setUsage(T.DynamicDrawUsage); iceMesh.count = 0; fxAdd(iceMesh); iceMesh.visible = true;
const ZAP_SEG = 7, ZAP_MAX = 40;
const zapGeo = new T.BufferGeometry(); zapGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(ZAP_MAX * ZAP_SEG * 6), 3).setUsage(T.DynamicDrawUsage)); zapGeo.setDrawRange(0, 0);
const zapLines = fxAdd(new T.LineSegments(zapGeo, new T.LineBasicMaterial({ color: 0xd8f1ff, transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }))); zapLines.visible = true;
const zaps = [];
function zap(x0, z0, x1, z1) {
  if (zaps.length < ZAP_MAX) zaps.push({ x0, z0, x1, z1, t: 0.2 });
  for (let i = 0; i <= 6; i++) { const k = i / 6; emit(lerp(x0, x1, k) + rnd(-0.25, 0.25), 1 + rnd(-0.2, 0.2), lerp(z0, z1, k) + rnd(-0.25, 0.25), rnd(-1, 1), rnd(-0.5, 1.5), rnd(-1, 1), 0.28, 0.42, 0.55, 0.85, 1.6); }
}
function updateFx(dt) {
  for (const f of ringFx) {
    if (f.t <= 0) { f.m.visible = false; continue; }
    f.t -= dt; const k = Math.max(0, f.t / f.max), r = Math.max(0.01, lerp(f.r1, f.r0, k));
    f.m.scale.set(r, 1, r); f.m.material.opacity = f.a * Math.min(1, k * 1.8); f.m.visible = f.t > 0;
  }
  if (pillarT > 0) { pillarT -= dt; const k = Math.max(0, pillarT / 1.2), w = 0.8 + (1 - k) * 2.4; pillar.visible = true; pillar.material.opacity = 0.5 * k; pillar.scale.set(w, 15, w); } else pillar.visible = false;
  if (arcT > 0) { arcT -= dt; const k = Math.max(0, arcT / 0.26), s = arcR * (1 - 0.5 * k); arcMesh.visible = true; arcMesh.scale.set(s, s, 1); arcMesh.material.opacity = 0.85 * k; } else arcMesh.visible = false;
  // lightning: re-jagged every frame so it crackles
  const p = zapGeo.attributes.position.array; let n = 0;
  for (let i = zaps.length - 1; i >= 0; i--) {
    const z = zaps[i]; z.t -= dt; if (z.t <= 0) { zaps[i] = zaps[zaps.length - 1]; zaps.pop(); continue; }
    let px = z.x0, py = 1, pz = z.z0;
    for (let s = 1; s <= ZAP_SEG; s++) {
      const k = s / ZAP_SEG, j = s === ZAP_SEG ? 0 : 0.45, nx = lerp(z.x0, z.x1, k) + rnd(-j, j), ny = 1 + rnd(-j, j), nz = lerp(z.z0, z.z1, k) + rnd(-j, j);
      p[n++] = px; p[n++] = py; p[n++] = pz; p[n++] = nx; p[n++] = ny; p[n++] = nz; px = nx; py = ny; pz = nz;
    }
  }
  zapGeo.setDrawRange(0, n / 3); zapGeo.attributes.position.needsUpdate = true;
}

/* =====================================================================
   Audio (tiny WebAudio synth — nothing downloaded)
   ===================================================================== */
const Snd = {
  ctx: null, out: null, muted: false, vol: 0.8, buf: null, last: {},
  setVol(v) { this.vol = v; if (this.out) this.out.gain.value = 0.4 * v; },
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC(); this.out = this.ctx.createGain(); this.out.gain.value = 0.4 * this.vol; this.out.connect(this.ctx.destination);
      this.buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.5, this.ctx.sampleRate); const d = this.buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) { this.ctx = null; }
  },
  ok(id, gap) { if (!this.ctx || this.muted) return false; const t = this.ctx.currentTime; if (gap && this.last[id] && t - this.last[id] < gap) return false; this.last[id] = t; return true; },
  tone(f, dur, type, vol, f2, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(this.out); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol, freq, q = 1) {
    const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.buf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); s.connect(f).connect(g).connect(this.out); s.start(t); s.stop(t + dur + 0.02);
  },
  shoot() { if (this.ok('s', 0.07)) { this.noise(0.09, 0.22, 2600, 0.8); this.tone(520, 0.08, 'triangle', 0.06, 240); } },
  hit() { if (this.ok('h', 0.05)) this.noise(0.07, 0.3, 900, 1.2); },
  kill() { if (this.ok('k', 0.05)) { this.noise(0.16, 0.34, 420, 0.7); this.tone(180, 0.14, 'square', 0.06, 70); } },
  gem() { if (this.ok('g', 0.04)) { this.gemStep = ((this.gemStep || 0) + 1) % 6; this.tone(880 * Math.pow(1.122, this.gemStep), 0.09, 'sine', 0.11); } },
  potion() { if (this.ok('p')) { this.tone(392, 0.12, 'sine', 0.2); this.tone(523, 0.12, 'sine', 0.2, 0, 0.09); this.tone(784, 0.25, 'sine', 0.2, 0, 0.18); } },
  hurt() { if (this.ok('u', 0.12)) { this.tone(150, 0.2, 'sawtooth', 0.2, 60); this.noise(0.12, 0.3, 300, 0.6); } },
  level() { if (this.ok('l')) [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.18, 0, i * 0.08)); },
  wave() { if (this.ok('w')) { this.tone(110, 0.9, 'sawtooth', 0.12, 82); this.tone(165, 0.9, 'sawtooth', 0.08, 123, 0.05); } },
  orb() { if (this.ok('o', 0.1)) this.tone(700, 0.18, 'sine', 0.07, 260); },
  warn() { if (this.ok('a', 0.15)) { this.tone(70, 0.8, 'sawtooth', 0.13, 150); this.tone(105, 0.8, 'square', 0.04, 225); } },
  slam() { if (this.ok('b', 0.08)) { this.noise(0.4, 0.6, 130, 0.5); this.tone(75, 0.4, 'sine', 0.4, 32); } },
  lunge() { if (this.ok('j', 0.09)) this.tone(520, 0.14, 'square', 0.035, 1100); },
  levelBig() { if (!this.ok('L')) return; [392, 523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.3, 'triangle', 0.17, 0, i * 0.07)); [523, 659, 784, 1047].forEach(f => this.tone(f, 1.1, 'sine', 0.09, 0, 0.46)); this.tone(65, 0.8, 'sine', 0.45, 34); this.noise(0.5, 0.35, 3200, 0.4); },
  pick() { if (this.ok('P')) { this.tone(660, 0.1, 'triangle', 0.16); this.tone(990, 0.22, 'triangle', 0.16, 0, 0.08); this.noise(0.2, 0.18, 5000, 0.6); } },
  zap() { if (this.ok('z', 0.06)) { this.noise(0.12, 0.3, 4200, 2.5); this.tone(1800, 0.1, 'sawtooth', 0.05, 300); } },
  boom() { if (this.ok('B', 0.1)) { this.noise(0.55, 0.7, 180, 0.5); this.tone(90, 0.5, 'sine', 0.45, 30); } },
  fall() { if (this.ok('f', 0.2)) this.tone(1400, 0.7, 'sine', 0.05, 240); },
  freeze() { if (this.ok('F')) { this.noise(0.6, 0.3, 6000, 1.5); [1568, 2093, 2637].forEach((f, i) => this.tone(f, 0.5, 'sine', 0.07, 0, i * 0.05)); } },
  ward() { if (this.ok('W')) { this.tone(880, 0.25, 'sine', 0.22, 220); this.noise(0.18, 0.4, 2400, 1.2); } },
  wardUp() { if (this.ok('V')) { this.tone(440, 0.18, 'sine', 0.1, 880); } },
  nova() { if (this.ok('N', 0.1)) { this.noise(0.35, 0.5, 700, 0.6); this.tone(220, 0.3, 'square', 0.1, 60); } },
  dash() { if (this.ok('D')) { this.noise(0.2, 0.4, 1800, 0.5); this.tone(300, 0.16, 'triangle', 0.1, 900); } },
  sweep() { if (this.ok('S', 0.08)) { this.noise(0.2, 0.42, 1300, 0.7); this.tone(240, 0.16, 'sawtooth', 0.06, 110); } },
  heal() { if (this.ok('H')) { this.tone(523, 0.3, 'sine', 0.1); this.tone(784, 0.4, 'sine', 0.1, 0, 0.1); } },
  exec() { if (this.ok('E', 0.12)) { this.tone(130, 0.22, 'square', 0.12, 50); this.noise(0.12, 0.3, 2800, 2); } },
  phoenix() { if (this.ok('X')) { this.noise(1, 0.7, 500, 0.4); [262, 392, 523, 784, 1047].forEach((f, i) => this.tone(f, 0.6, 'sawtooth', 0.09, 0, i * 0.09)); this.tone(60, 1, 'sine', 0.5, 30); } },
  ui() { if (this.ok('i', 0.03)) this.tone(620, 0.06, 'triangle', 0.09, 820); },
  buy() { if (this.ok('y')) { this.tone(784, 0.1, 'triangle', 0.16); this.tone(1175, 0.1, 'triangle', 0.16, 0, 0.07); this.tone(1568, 0.3, 'triangle', 0.16, 0, 0.14); } },
  deny() { if (this.ok('n', 0.1)) this.tone(160, 0.16, 'square', 0.07, 110); },
  over() { if (this.ok('x')) [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.2, 0, i * 0.22)); },
};

/* =====================================================================
   Game state
   ===================================================================== */
let state = 'title';   // title | playing | levelup | paused | over
const P = { x: 0, z: 0, face: 0, walk: 0, swing: 0, moving: false };
const G = {};
const enemies = [], bolts = [], orbs = [], gems = [], potions = [];
let enemyId = 1;
/* =====================================================================
   Progression data: save file, levels, skill tree, permanent upgrades, knights
   ===================================================================== */
const MAX_LEVEL = 20;
const xpFor = L => 6 + 5 * (L - 1) + Math.floor(0.5 * (L - 1) * (L - 1));   // XP needed to go from level L to L + 1
const ICON = {
  volley: '<path d="M12 21V4M12 21L5 6M12 21l7-15"/><path class="f" d="M12 2l1.6 3h-3.2zM4.2 4l2.6 2-2.7 1.4zM19.8 4l.1 3.4L17.2 6z"/>',
  pierce: '<circle cx="10" cy="12" r="4.5"/><path d="M2 12h20M17 7l5 5-5 5"/>',
  orbit: '<circle cx="12" cy="12" r="2.4" class="f"/><circle cx="12" cy="12" r="8.5" stroke-dasharray="2.5 3"/><path class="f" d="M20.5 8.5l2 3.5-2 3.5-2-3.5zM3.5 8.5l2 3.5-2 3.5-2-3.5z"/>',
  cleave: '<path class="f" d="M3 17A10.5 10.5 0 0 1 21 17 13.5 13.5 0 0 0 3 17z"/><path d="M12 21v-7M9.5 19h5"/>',
  exec: '<path d="M6 11a6 6 0 1 1 12 0v4.5h-2.5V19h-7v-3.5H6z"/><circle cx="9.6" cy="11" r="1.5" class="f"/><circle cx="14.4" cy="11" r="1.5" class="f"/><path d="M12 19v-2"/>',
  aegis: '<path d="M12 3l7.5 2.8V11c0 5-3.2 8.2-7.5 10-4.3-1.8-7.5-5-7.5-10V5.800z"/><path d="M12 7.500v9M8 11.500h8"/>',
  retri: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M4.900 4.900l2.800 2.800M16.300 16.300l2.800 2.800M4.900 19.100l2.800-2.800M16.300 7.700l2.800-2.800"/>',
  mend: '<path d="M12 20.500s-7.500-4.600-7.500-10.300a4.200 4.200 0 0 1 7.500-2.600 4.200 4.200 0 0 1 7.500 2.600c0 5.700-7.500 10.300-7.500 10.300z"/><path d="M12 9.500v5M9.500 12h5"/>',
  dash: '<path d="M10 5l7 7-7 7M15 5l7 7-7 7M2 8h6M2 12h8M2 16h6"/>',
  phoenix: '<path d="M12 2c3 4.200 6.500 6.200 6.500 11.500a6.500 6.500 0 0 1-13 0c0-2.200 1-3.400 2-4.400 0 2 1 3.200 2.200 3.200C9.700 8 10 6 12 2z"/><path class="f" d="M12 21a3 3 0 0 1-3-3c0-1.800 2-2.600 3-5 1 2.400 3 3.200 3 5a3 3 0 0 1-3 3z"/>',
  spark: '<path class="f" d="M13.500 2L5 13.500h5.500L9 22l9.500-12.500h-5.800z"/>',
  frost: '<path d="M12 2v20M3.300 7l17.400 10M3.300 17L20.700 7M9.500 3.500L12 6l2.500-2.500M9.500 20.500L12 18l2.500 2.500M3 11l3.400-.9L5.500 6.700M21 13l-3.400.9.900 3.400M3 13l3.400.9-.9 3.400M21 11l-3.400-.9.900-3.400"/>',
  meteor: '<circle cx="15.500" cy="15.500" r="5" class="f"/><path d="M3 3l7.500 7.500M8.500 3l5.500 6M3 8.500l6 5.500"/>',
  stasis: '<path d="M6 3h12M6 21h12M7.500 3c0 6 9 6.500 9 18M16.500 3c0 6-9 6.500-9 18"/><path class="f" d="M9.500 19.500L12 16l2.500 3.500z"/>',
  wake: '<path d="M2 20c1.500-2.500 1.500-4.500 3.200-7 .8 2.500 2.300 3.500 2.300 7M9 20c2-4 2-7.500 5-12 1 4.500 4 6.500 4 12M19 20c.5-1.500.8-2.500 1.800-4 .5 1.500 1.200 2.500 1.200 4"/>',
  steel: '<path d="M20.500 3.500L9 15M20.500 3.500h-4.500L6.500 13M20.500 3.500V8L11 17.500M5.500 12.500l6 6M3.500 20.500l4-4"/>',
  heart: '<path class="f" d="M12 20.500s-7.500-4.600-7.500-10.300a4.200 4.200 0 0 1 7.500-2.600 4.200 4.200 0 0 1 7.500 2.600c0 5.700-7.500 10.300-7.500 10.300z"/>',
  hands: '<path d="M5.500 12l6.500-6.500 6.500 6.500M5.500 19l6.500-6.500 6.500 6.500"/>',
  feet: '<path d="M8 3v10.500L5 17v3.500h14.500V18c0-2.200-3-3-6-4V3z"/><path d="M8 8h5"/>',
  lode: '<path d="M5 3.500v8.500a7 7 0 0 0 14 0V3.500h-4.500V12a2.500 2.500 0 0 1-5 0V3.500z"/><path d="M5 7.500h4.500M14.500 7.500H19"/>',
  lore: '<path d="M3.500 5c3-1 6.500-1 8.500 1 2-2 5.500-2 8.500-1v13.500c-3-1-6.500-1-8.500 1-2-2-5.500-2-8.500-1zM12 6v13.500"/>',
  greed: '<path d="M12 2.500l7.500 8.500-7.500 10.500L4.500 11zM4.500 11h15M12 2.500L9 11l3 10.500M12 2.500l3 8.500-3 10.500"/>',
  start: '<path class="f" d="M12 2.500l2.800 6 6.500.8-4.800 4.500 1.300 6.500L12 17.100 6.200 20.300l1.300-6.500L2.700 9.300l6.500-.8z"/>',
  ember: '<path class="f" d="M12 2c3 4.200 6.500 6.200 6.500 11.500a6.500 6.500 0 0 1-13 0c0-2.200 1-3.400 2-4.400 0 2 1 3.200 2.200 3.200C9.700 8 10 6 12 2z"/>',
};
const icon = id => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[id] || ''}</svg>`;
const emTxt = n => `${icon('ember')} ${n}`;

const BRANCHES = [
  { id: 'blade', name: 'Blade', sub: 'Offence', color: '#ff9a3c', rgb: [1, 0.55, 0.15] },
  { id: 'bulwark', name: 'Bulwark', sub: 'Defence', color: '#7fb6ff', rgb: [0.4, 0.65, 1] },
  { id: 'arcana', name: 'Arcana', sub: 'Magic', color: '#c98bff', rgb: [0.75, 0.45, 1] },
];
const BR = {}; for (const b of BRANCHES) BR[b.id] = b;
/* slot: 0 root, 1 / 2 second tier (need the root), 3 needs 1, 4 needs 2 */
const SLOT = [[125, 34], [66, 108], [184, 108], [66, 182], [184, 182]];
const SKILLS = [
  { id: 'volley', br: 'blade', slot: 0, req: null, name: 'Ember Volley', ranks: ['Throw 1 more blade with every attack, spread in a fan.', 'A second extra blade.', 'A third extra blade.'] },
  { id: 'pierce', br: 'blade', slot: 1, req: 'volley', name: 'Piercing Edge', ranks: ['Blades grow long and white-hot and pass through 2 more foes.', 'Even longer blades pass through 4 more foes and fly 40% farther.'] },
  { id: 'orbit', br: 'blade', slot: 2, req: 'volley', name: 'Whirling Steel', ranks: ['2 blades circle the knight and cut whatever they touch.', '3 circling blades.', '4 circling blades, spinning faster.'] },
  { id: 'cleave', br: 'blade', slot: 3, req: 'pierce', name: 'Cleaving Arc', ranks: ['Every 3rd attack is also a wide sword sweep that hurls foes back.', 'Every 2nd attack sweeps: wider, and much harder.'] },
  { id: 'exec', br: 'blade', slot: 4, req: 'orbit', name: 'Executioner', ranks: ['1 hit in 5 is a critical strike for triple damage, and foes under 20% health are executed on the spot.'] },
  { id: 'aegis', br: 'bulwark', slot: 0, req: null, name: 'Aegis', ranks: ['A blue ward swallows one hit, then recharges in 12 seconds.', 'The ward recharges in 8 seconds.', 'The ward recharges in 5 seconds.'] },
  { id: 'retri', br: 'bulwark', slot: 1, req: 'aegis', name: 'Retribution', ranks: ['Whenever you are struck, or the ward breaks, a steel shockwave blasts every foe around you.', 'A wider shockwave for double damage.'] },
  { id: 'mend', br: 'bulwark', slot: 2, req: 'aegis', name: 'Mending Light', ranks: ['A green pulse heals 6% of your health every 8 seconds.', 'The pulse comes every 6 seconds.', 'The pulse comes every 4 seconds, and flasks heal you fully.'] },
  { id: 'dash', br: 'bulwark', slot: 3, req: 'retri', name: 'Vaulting Dash', ranks: ['Press SPACE to dash straight through foes, untouchable. 3 second cooldown.', 'The dash cuts everything it passes through. 1.8 second cooldown.'] },
  { id: 'phoenix', br: 'bulwark', slot: 4, req: 'mend', name: 'Phoenix Oath', ranks: ['Once per run a killing blow instead revives you at half health in a blast of fire.'] },
  { id: 'spark', br: 'arcana', slot: 0, req: null, name: 'Chain Spark', ranks: ['Every 3rd blade hit arcs lightning to 2 more foes.', 'The lightning jumps to 4 foes.', 'Every 2nd hit arcs, and the lightning jumps to 6 foes.'] },
  { id: 'frost', br: 'arcana', slot: 1, req: 'spark', name: 'Frostbrand', ranks: ['Blades chill: struck foes turn blue and move 40% slower for 3 seconds.', 'Chilled foes move 60% slower and take 30% more damage.'] },
  { id: 'meteor', br: 'arcana', slot: 2, req: 'spark', name: 'Meteor', ranks: ['Every 6 seconds a meteor crashes into the thickest pack of foes.', 'A bigger meteor every 4.5 seconds.', 'A meteor every 3 seconds.'] },
  { id: 'stasis', br: 'arcana', slot: 3, req: 'frost', name: 'Stasis', ranks: ['Every 14 seconds a frost nova freezes every nearby foe solid for 3 seconds and snuffs out hexer orbs.'] },
  { id: 'wake', br: 'arcana', slot: 4, req: 'meteor', name: 'Cinder Wake', ranks: ['Your footsteps and your meteors leave burning ground that scorches foes.', 'The fire lasts longer and burns twice as hot.'] },
];
const SKILL = {}; for (const s of SKILLS) SKILL[s.id] = s;

const META = [
  { id: 'steel', name: 'Tempered Steel', max: 5, base: 30, desc: '+8% weapon damage per rank', now: r => `+${r * 8}% damage` },
  { id: 'heart', name: 'Stout Heart', max: 5, base: 30, desc: '+12 max health per rank', now: r => `+${r * 12} health` },
  { id: 'hands', name: 'Quick Hands', max: 5, base: 35, desc: '+5% attack speed per rank', now: r => `+${r * 5}% attack speed` },
  { id: 'feet', name: 'Fleet Foot', max: 5, base: 25, desc: '+4% move speed per rank', now: r => `+${r * 4}% move speed` },
  { id: 'lode', name: 'Lodestone', max: 5, base: 20, desc: '+18% gem pick-up reach per rank', now: r => `+${r * 18}% reach` },
  { id: 'lore', name: 'Battle Lore', max: 5, base: 35, desc: '+7% XP from gems per rank', now: r => `+${r * 7}% XP` },
  { id: 'greed', name: 'Ember Hoard', max: 5, base: 40, desc: '+10% embers from every run per rank', now: r => `+${r * 10}% embers` },
  { id: 'start', name: 'Head Start', max: 2, base: 120, desc: 'Begin every run one level higher per rank: a free skill pick at the gate', now: r => `start at level ${1 + r}` },
];
const COST_MUL = [1, 2, 3.5, 5.5, 8];
const metaCost = (u, rank) => Math.round(u.base * COST_MUL[rank] / 5) * 5;
const KNIGHTS = [
  { id: 'ember', name: 'Ember Knight', cost: 0, weapon: 'Ember Blades', desc: 'The balanced veteran. Throws quick ember blades at the nearest foe.',
    hp: 100, dmg: 10, cd: 0.52, speed: 6.4, shots: 1, pierce: 0, chill: 0, bSpeed: 24, bLife: 0.75, bScale: 1, cloth: 0x2f5fd0, cape: 0xc8281e, glow: 0xff8a2b, bolt: 0xffc46a, boltGlow: 0xff5a10, trail: [1, 0.5, 0.12], stats: [5, 5, 5, 5] },
  { id: 'frost', name: 'Frost Warden', cost: 150, weapon: 'Glacier Lance', desc: 'Hurls slow, heavy ice lances that pass through 2 foes and chill them. Tougher, but heavier on his feet.',
    hp: 130, dmg: 15, cd: 0.88, speed: 5.9, shots: 1, pierce: 2, chill: 0.3, bSpeed: 19, bLife: 1.0, bScale: 1.7, cloth: 0xd8ecff, cape: 0x2a6fd8, glow: 0x59c8ff, bolt: 0xd6f4ff, boltGlow: 0x2a8cff, trail: [0.45, 0.8, 1.4], stats: [8, 7, 2, 3] },
  { id: 'storm', name: 'Storm Duelist', cost: 320, weapon: 'Twin Sparks', desc: 'Flicks two crackling sparks at a time, very fast, and starts every run with Chain Spark. Quick but fragile.',
    hp: 85, dmg: 5, cd: 0.34, speed: 7.0, shots: 2, pierce: 0, chill: 0, bSpeed: 28, bLife: 0.6, bScale: 0.8, start: 'spark', cloth: 0x6a2fb0, cape: 0xf2c230, glow: 0xc77dff, bolt: 0xf6e7ff, boltGlow: 0x9a3cff, trail: [0.8, 0.45, 1.5], stats: [3, 3, 9, 8] },
];
const KNIGHT = {}; for (const k of KNIGHTS) KNIGHT[k.id] = k;

const SAVE_KEY = 'emberArenaSave';
const defaultSave = () => ({ v: 1, embers: 0, totalEmbers: 0, up: {}, knights: ['ember'], knight: 'ember', best: 0, runs: 0, bestLevel: 1, bestWave: 1, vol: 0.8, muted: false, quality: 'auto' });
function loadSave() {
  const s = defaultSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) { const o = JSON.parse(raw); if (o && typeof o === 'object') Object.assign(s, o); }
    else s.best = +localStorage.getItem('emberArenaBest') || 0;            // carry the Run 2 best score over
  } catch (e) { /* storage unavailable or corrupt: start fresh */ }
  const num = (v, d, lo, hi) => (typeof v === 'number' && isFinite(v)) ? clamp(v, lo, hi) : d;
  s.embers = Math.floor(num(s.embers, 0, 0, 1e9)); s.totalEmbers = Math.floor(num(s.totalEmbers, 0, 0, 1e12)); s.best = Math.floor(num(s.best, 0, 0, 1e12)); s.runs = Math.floor(num(s.runs, 0, 0, 1e9));
  s.bestLevel = Math.floor(num(s.bestLevel, 1, 1, MAX_LEVEL)); s.bestWave = Math.floor(num(s.bestWave, 1, 1, 1e6)); s.vol = num(s.vol, 0.8, 0, 1); s.muted = !!s.muted;
  const up = {}; if (s.up && typeof s.up === 'object') for (const u of META) up[u.id] = Math.floor(num(s.up[u.id], 0, 0, u.max)); s.up = up;
  s.knights = KNIGHTS.filter(k => k.cost === 0 || (Array.isArray(s.knights) && s.knights.includes(k.id))).map(k => k.id);
  if (!s.knights.includes(s.knight)) s.knight = 'ember';
  if (!['auto', 0, 1, 2, 3].includes(s.quality)) s.quality = 'auto';
  return s;
}
let SAVE = loadSave();
function persist() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(SAVE)); return true; } catch (e) { return false; } }

const GRACE = 2.8;                // quiet seconds after pressing start before anything spawns
const meteors = [], patches = [];
const rk = id => G.sk[id] || 0;
/* Everything the knight's numbers depend on (chosen knight, permanent upgrades, level, skills) is folded together here. */
function recalc() {
  const k = G.knight, m = SAVE.up;
  G.dmg = k.dmg * (1 + 0.08 * m.steel) * (1 + 0.04 * (G.level - 1));
  G.cd = k.cd / (1 + 0.05 * m.hands);
  G.speed = k.speed * (1 + 0.04 * m.feet);
  G.magnet = 2.6 * (1 + 0.18 * m.lode);
  G.xpMul = 1 + 0.07 * m.lore;
  const mh = k.hp + 12 * m.heart + 4 * (G.level - 1);
  if (mh > G.maxHp) G.hp += mh - G.maxHp;
  G.maxHp = mh; G.hp = Math.min(G.hp, mh);
  G.shots = k.shots + rk('volley');
  G.pierce = k.pierce + [0, 2, 4][rk('pierce')];
  G.orbit = rk('orbit') ? rk('orbit') + 1 : 0;
  G.chill = Math.max(k.chill, [0, 0.4, 0.6][rk('frost')]);
}
function applyKnightLook(k) {
  K.mats.cloth.color.setHex(k.cloth); K.mats.cape.color.setHex(k.cape); K.mats.blade.emissive.setHex(k.glow);
  boltMesh.material.color.setHex(k.bolt); boltGlow.material.color.setHex(k.boltGlow); bladeMesh.material.color.setHex(k.bolt);
}
function resetGame() {
  const k = KNIGHT[SAVE.knight] || KNIGHTS[0];
  Object.assign(G, { time: 0, wave: 1, kills: 0, score: 0, hp: k.hp, maxHp: 0, xp: 0, xpAcc: 0, over: 0, bonusEmbers: 0, level: 1, xpNext: xpFor(1), pending: 0, spawnT: GRACE, opening: 3, potionT: 18, atkT: 0.4, hurtT: 0, shake: 0, orbitA: 0,
    knight: k, sk: {}, queue: [], atkN: 0, hitN: 0, aegisUp: false, aegisT: 0, mendT: 3, metT: 2, stasisT: 4, dashT: 0, dashCd: 0, dashX: 0, dashZ: 0, dashHit: null, invT: 0, phoenixUsed: false, wakeD: 0, auto: null });
  G.hp = 0; recalc(); G.hp = G.maxHp;
  if (k.start) { G.sk[k.start] = 1; recalc(); }
  applyKnightLook(k);
  P.x = 0; P.z = 2; P.face = 0; P.swing = 0;
  enemies.length = bolts.length = orbs.length = gems.length = 0; meteors.length = patches.length = zaps.length = 0;
  potions.length = 0; potionPool.forEach(p => p.visible = false);
  PT.life.fill(0); PT.size.fill(0);
  for (const f of ringFx) f.t = 0; pillarT = arcT = 0;
  for (const d of dmgPool) d.t = 0, d.el.style.opacity = 0;
  hudCache = {}; refreshChips();
}
function spawnInterval() { return Math.max(0.2, 1.1 * Math.pow(0.88, G.wave - 1)); }
function enemyCap() { return Math.min(MAX_ENEMIES - 4, 26 + G.wave * 12); }
const countType = k => { let n = 0; for (const e of enemies) if (e.type === k && !e.elite) n++; return n; };
const golemCap = () => Math.min(7, 2 + Math.floor(G.wave / 2));      // 3 at wave 2 ... 7 from wave 10: never a wall of them
function pickType() {
  const w = G.wave, wh = G.time < 10 ? 0 : Math.min(0.45, 0.12 + 0.07 * w), wb = w < 2 ? 0 : Math.min(0.2, 0.06 + 0.02 * w), r = Math.random() * (1 + wh + wb);
  if (r < wb) return countType('brute') < golemCap() ? 'brute' : 'imp';
  if (r < wb + wh) return countType('hexer') < 14 ? 'hexer' : 'imp';
  return 'imp';
}
function spawnEnemy(type, elite) {
  if (enemies.length >= MAX_ENEMIES) return;
  const t = TYPES[type], w = G.wave; let x, z, gate = Math.random() < 0.3, tries = 0;
  do {
    if (gate) { x = rnd(-1.5, 1.5); z = -ARENA + 1.2; }
    else { const side = Math.floor(rnd(4)), u = rnd(-ARENA + 2, ARENA - 2), e = ARENA - 1.6; x = side === 0 ? -e : side === 1 ? e : u; z = side === 2 ? -e : side === 3 ? e : u; }
    gate = false;
  } while (Math.hypot(x - P.x, z - P.z) < 9 && ++tries < 12);
  const hpMul = (1 + 0.2 * (w - 1) + 0.012 * (w - 1) * (w - 1)) * (elite ? 9 : 1), sc = elite ? 1.75 : rnd(0.92, 1.08);
  enemies.push({ id: enemyId++, type, t, x, z, kx: 0, kz: 0, hp: t.hp * hpMul, maxHp: t.hp * hpMul, speed: t.speed * Math.min(1.3, 1 + 0.02 * (w - 1)) * (elite ? 0.8 : rnd(0.9, 1.1)),
    dmg: t.dmg * (1 + 0.08 * (w - 1)) * (elite ? 1.6 : 1), r: t.r * sc, sc, elite: !!elite, ang: 0, ph: rnd(6.28), flash: 0, born: 0.7, atk: 0, shoot: rnd(1, 2.5), orbitCd: 0, strafe: Math.random() < 0.5 ? 1 : -1,
    wp: rnd(6.28), lungeCd: rnd(1.5, 4.5), crouch: 0, lunge: 0, lx: 0, lz: 0, slamCd: rnd(1, 2.5), wind: 0, rec: 0, chill: 0, slow: 0, frozen: 0, dead: false });
  burst(x, 0.3, z, 10, 3, [0.5, 0.15, 0.8], 0.6, 0.4, -2);
}
function startWave() {
  showBanner('WAVE ' + G.wave, G.wave % 5 === 0 ? 'A champion approaches' : G.wave === 2 ? 'Golems join the hunt' : 'The horde grows');
  Snd.wave();
  const n = Math.min(20, 2 + G.wave * 2);
  for (let i = 0; i < n; i++) if (enemies.length < enemyCap() + 10) spawnEnemy(pickType());
  if (G.wave % 5 === 0) spawnEnemy('brute', true);
}

/* ---------- damage / death / pickups ---------- */
function hurtEnemy(e, dmg, kx, kz, quiet) {
  if (e.dead) return;
  let crit = false;
  if (!quiet && rk('exec') && Math.random() < 0.2) { dmg *= 3; crit = true; }
  if (e.chill > 0 && rk('frost') >= 2) dmg *= 1.3;
  e.hp -= dmg; e.flash = 0.12;
  const kb = e.type === 'brute' ? 1.2 : 4.5; e.kx += kx * kb; e.kz += kz * kb;
  if (!quiet || Math.random() < 0.3) floatText(e.x, 1.2 * e.sc + 0.4, e.z, Math.round(dmg) + (crit ? '!' : ''), crit ? '#ffd23a' : '#fff3c9', crit);
  if (e.hp > 0 && rk('exec') && e.hp < e.maxHp * (e.elite ? 0.08 : 0.2)) { e.hp = 0; floatText(e.x, 1.9 * e.sc + 0.5, e.z, 'EXECUTED', '#ff5a4a', true); burst(e.x, 1, e.z, 14, 6, [1, 0.1, 0.1], 0.5, 0.4); Snd.exec(); }
  if (e.hp <= 0) killEnemy(e); else Snd.hit();
}
function killEnemy(e) {
  const i = enemies.indexOf(e); if (i < 0) return;
  enemies[i] = enemies[enemies.length - 1]; enemies.pop(); e.dead = true;
  G.kills++; G.score += e.t.score * (e.elite ? 10 : 1) + G.wave * 2;
  burst(e.x, 0.7 * e.sc, e.z, e.elite ? 50 : e.type === 'brute' ? 22 : 12, e.type === 'brute' ? 6 : 5, e.t.color, 0.6, e.type === 'brute' ? 0.5 : 0.34);
  burst(e.x, 0.5, e.z, 5, 3, [1, 0.6, 0.15], 0.4, 0.25);
  let xp = e.t.xp * (e.elite ? 12 : 1);
  while (xp > 0) { const v = xp >= 10 ? 5 : xp >= 4 ? 2 : 1; xp -= v; dropGem(e.x + rnd(-0.5, 0.5), e.z + rnd(-0.5, 0.5), v); }
  const pc = e.elite ? 1 : e.type === 'brute' ? 0.12 : 0.03;
  if (Math.random() < pc) dropPotion(e.x, e.z);
  G.shake = Math.min(0.5, G.shake + (e.type === 'brute' ? 0.22 : 0.05));
  Snd.kill();
}
function dropGem(x, z, v) {
  if (gems.length >= MAX_GEMS) { gems[Math.floor(rnd(gems.length))].v += v; return; }
  const a = rnd(6.28), s = rnd(1, 3.5);
  gems.push({ x, z, y: 0.5, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: rnd(3, 5), v, ph: rnd(6.28), pull: false });
}
function dropPotion(x, z) {
  if (potions.length >= potionPool.length) return;
  const mesh = potionPool.find(p => !p.visible); if (!mesh) return;
  x = clamp(x, -ARENA + 1.2, ARENA - 1.2); z = clamp(z, -ARENA + 1.2, ARENA - 1.2);
  for (const o of OBST) { const d = Math.hypot(x - o.x, z - o.z); if (d < o.r + 0.6) { const k = (o.r + 0.6) / (d || 1); x = o.x + (x - o.x || 1) * k; z = o.z + (z - o.z) * k; } }
  mesh.visible = true; mesh.position.set(x, 0, z); potions.push({ x, z, mesh, life: 45, ph: rnd(6.28) });
}
function hurtPlayer(dmg, fx, fz) {
  if (G.hurtT > 0 || G.invT > 0 || state !== 'playing') return;
  const ward = rk('aegis') > 0 && G.aegisUp;
  if (ward) {                                   // Aegis: the ward takes the blow instead
    G.aegisUp = false; G.aegisT = [12, 8, 5][rk('aegis') - 1]; G.invT = 0.6; G.shake = Math.min(0.7, G.shake + 0.18);
    ring(P.x, P.z, 1.2, 3.6, 0.4, 0x7fb6ff); burst(P.x, 1.1, P.z, 34, 7, [0.4, 0.7, 1.5], 0.5, 0.36); floatText(P.x, 2.3, P.z, 'BLOCKED', '#9fd0ff', true); Snd.ward();
  } else {
    G.hp -= dmg; G.hurtT = 0.5; G.shake = Math.min(0.7, G.shake + 0.35);
    burst(P.x, 1, P.z, 10, 5, [1, 0.15, 0.1], 0.45, 0.32);
  }
  // guard shove: being hit throws back everything crowding the knight, so a corner is never a death trap
  for (const e of enemies) { const dx = e.x - P.x, dz = e.z - P.z, d = Math.hypot(dx, dz) || 0.01; if (d < 3.6) { const k = (e.type === 'brute' ? 6 : 17) / d; e.kx += dx * k; e.kz += dz * k; if (e.lunge > 0) e.lunge = 0; } }
  for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283; emit(P.x + Math.cos(a) * 0.6, 0.5, P.z + Math.sin(a) * 0.6, Math.cos(a) * 9, 0.4, Math.sin(a) * 9, 0.32, 0.34, 0.75, 0.85, 1); }
  if (rk('retri')) G.queue.push(() => nova(rk('retri')));
  if (ward) return;
  floatText(P.x, 2.2, P.z, '-' + Math.round(dmg), '#ff6a5a');
  Snd.hurt();
  if (G.hp <= 0) {
    if (rk('phoenix') && !G.phoenixUsed) { G.phoenixUsed = true; G.hp = Math.round(G.maxHp * 0.5); G.invT = 2.2; G.queue.push(phoenixBlast); }
    else { G.hp = 0; gameOver(); }
  }
}
function gainXp(v) {
  G.score += v;
  G.xpAcc += v * G.xpMul; const add = Math.floor(G.xpAcc + 1e-6); G.xpAcc -= add;
  if (G.level >= MAX_LEVEL) { G.over += add; while (G.over >= 25) { G.over -= 25; G.bonusEmbers++; } return; }    // past the cap, XP turns into embers
  G.xp += add;
  while (G.level < MAX_LEVEL && G.xp >= G.xpNext) { G.xp -= G.xpNext; G.level++; G.xpNext = xpFor(G.level); G.pending++; }
  if (G.level >= MAX_LEVEL) { G.over += G.xp; G.xp = 0; }
}
function runEmbers() {
  return Math.floor((G.kills * 0.3 + (G.wave - 1) * 8 + (G.level - 1) * 5 + G.time / 5 + G.bonusEmbers) * (1 + 0.1 * SAVE.up.greed));
}
const unlockable = () => SKILLS.filter(s => rk(s.id) < s.ranks.length && (!s.req || rk(s.req) > 0));
function applySkill(s) {
  const r = G.sk[s.id] = rk(s.id) + 1; recalc();
  if (s.id === 'aegis') { G.aegisUp = true; G.aegisT = 0; }
  if (r === 1) { if (s.id === 'meteor') G.metT = 1.2; if (s.id === 'stasis') G.stasisT = 2.5; if (s.id === 'mend') G.mendT = 2; }
  const c = BR[s.br].rgb, hex = new T.Color(c[0], c[1], c[2]).getHex();
  burst(P.x, 1.1, P.z, 46, 7, c, 0.8, 0.42, 1); ring(P.x, P.z, 0.5, 5, 0.5, hex);
  refreshChips();
}
function refreshChips() {
  $('chips').innerHTML = SKILLS.filter(s => rk(s.id)).map(s => `<span class="chip" style="--bc:${BR[s.br].color}" title="${s.name}">${icon(s.id)}<i>${'●'.repeat(rk(s.id))}${'○'.repeat(s.ranks.length - rk(s.id))}</i></span>`).join('');
  const ab = [];
  if (rk('dash')) ab.push(`<div class="ab" id="abDash" style="--bc:${BR.bulwark.color}"><kbd>SPACE</kbd>Dash<u><b></b></u></div>`);
  if (rk('aegis')) ab.push(`<div class="ab" id="abWard" style="--bc:${BR.bulwark.color}">${icon('aegis')}Ward<u><b></b></u></div>`);
  if (rk('phoenix')) ab.push(`<div class="ab" id="abPhoenix" style="--bc:#ffb14a">${icon('phoenix')}Phoenix</div>`);
  $('abil').innerHTML = ab.join(''); delete hudCache.abDash; delete hudCache.abWard; delete hudCache.abPhoenix;
}
/* ---------- skill tree widget (used by the armory, the pause screen and the level-up screen) ---------- */
function treeHTML(ranks, offered) {
  return '<div class="tree">' + BRANCHES.map(b => {
    const sk = SKILLS.filter(s => s.br === b.id);
    const lines = sk.filter(s => s.req).map(s => { const a = SLOT[SKILL[s.req].slot], c = SLOT[s.slot]; return `<line x1="${a[0]}" y1="${a[1]}" x2="${c[0]}" y2="${c[1]}" class="${ranks[s.req] ? 'lit' : ''}"/>`; }).join('');
    const nodes = sk.map(s => {
      const r = ranks[s.id] || 0, max = s.ranks.length, open = !s.req || ranks[s.req] > 0, cls = r >= max ? 'maxed' : r > 0 ? 'owned' : open ? 'open' : 'locked', off = offered && offered.includes(s.id);
      let pp = ''; for (let i = 0; i < max; i++) pp += `<i class="${i < r ? 'on' : ''}"></i>`;
      return `<div class="node ${cls}${off ? ' offered' : ''}" data-skill="${s.id}" data-rank="${r}" tabindex="0" style="left:${SLOT[s.slot][0]}px;top:${SLOT[s.slot][1]}px"><div class="orb">${icon(s.id)}</div><div class="pp">${pp}</div><div class="nn">${s.name}</div></div>`;
    }).join('');
    return `<div class="branch" data-branch="${b.id}" style="--bc:${b.color}"><h3>${b.name}<small>${b.sub}</small></h3><div class="nodes"><svg class="links" viewBox="0 0 250 232">${lines}</svg>${nodes}</div></div>`;
  }).join('') + '</div><div class="tinfo">Hover or focus a skill to read what each rank does. Lines show what must be learned first.</div>';
}
function skillInfo(s, r) {
  const b = BR[s.br], max = s.ranks.length;
  return `<b style="color:${b.color}">${s.name}</b> &nbsp;<em>${b.name} · ${b.sub}</em> &nbsp; rank ${r} / ${max}` + (s.req ? ` &nbsp;<span>requires ${SKILL[s.req].name}</span>` : ' &nbsp;<span>no requirement</span>')
    + '<ol>' + s.ranks.map((t, i) => `<li class="${i < r ? 'got' : i === r ? 'next' : ''}">${t}</li>`).join('') + '</ol>';
}
function treeHover(e) {
  const n = e.target.closest && e.target.closest('.node'); if (!n) return;
  const w = n.closest('.treewrap'), info = w && w.querySelector('.tinfo'); if (info) info.innerHTML = skillInfo(SKILL[n.dataset.skill], +n.dataset.rank);
}
document.addEventListener('mouseover', treeHover); document.addEventListener('focusin', treeHover);

let levelChoices = [], lvlOpenAt = 0;
function openLevelUp() {
  const pool = unlockable();
  if (!pool.length) { G.pending = 0; G.hp = Math.min(G.maxHp, G.hp + 20); return; }
  recalc();                                                   // the level's own +4% damage and +4 health
  const heal = Math.round(G.maxHp * 0.15); G.hp = Math.min(G.maxHp, G.hp + heal);
  levelChoices = []; while (levelChoices.length < 3 && pool.length) levelChoices.push(pool.splice(Math.floor(rnd(pool.length)), 1)[0]);
  $('lvNum').textContent = G.level;
  $('lvSub').textContent = `+4% damage · +4 health · healed ${heal} — choose a skill`;
  $('cards').innerHTML = levelChoices.map((s, i) => { const r = rk(s.id), b = BR[s.br];
    return `<div class="card" data-i="${i}" data-skill="${s.id}" tabindex="0" style="--bc:${b.color};--i:${i}"><div class="ico">${icon(s.id)}</div><div class="br">${b.name} · ${b.sub}</div><div class="nm">${s.name}</div><div class="ds">${s.ranks[r]}</div><div class="rk">${r ? `RANK ${r + 1} / ${s.ranks.length}` : s.ranks.length > 1 ? `NEW · ${s.ranks.length} RANKS` : 'NEW · CAPSTONE'}</div><div class="ky"><kbd>${i + 1}</kbd></div></div>`; }).join('');
  $('lvTree').innerHTML = treeHTML(G.sk, levelChoices.map(s => s.id));
  const h = $('levelup').querySelector('h2'); h.style.animation = 'none'; void h.offsetWidth; h.style.animation = '';
  const f = $('flash'); f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
  lvlOpenAt = performance.now();
  setState('levelup'); Snd.levelBig();
  // the blast: a pillar of light, two shockwaves, a fountain of sparks; it shoves the horde back and snuffs nearby orbs
  pillarT = 1.2; pillar.position.set(P.x, 0, P.z);
  ring(P.x, P.z, 0.5, 9, 0.9, 0xffd27a); ring(P.x, P.z, 0.2, 5.5, 1.2, 0xfff4cf, 0.7);
  burst(P.x, 1, P.z, 70, 9, [1, 0.8, 0.3], 1.1, 0.45, 3);
  for (let i = 0; i < 40; i++) { const a = rnd(6.283), r = rnd(0.2, 1.4); emit(P.x + Math.cos(a) * r, 0.2, P.z + Math.sin(a) * r, 0, rnd(5, 13), 0, rnd(0.6, 1.2), 0.4, 1, 0.9, 0.5, -1); }
  for (let j = enemies.length - 1; j >= 0; j--) { const e = enemies[j]; if (!e) continue; const dx = e.x - P.x, dz = e.z - P.z, d = Math.hypot(dx, dz) || 0.01; if (d < 7) { const k = (e.type === 'brute' ? 9 : 24) / d; e.kx += dx * k; e.kz += dz * k; e.lunge = 0; e.crouch = 0; hurtEnemy(e, G.dmg * 0.5, 0, 0); } }
  for (let i = orbs.length - 1; i >= 0; i--) { const o = orbs[i]; if ((o.x - P.x) ** 2 + (o.z - P.z) ** 2 < 64) { burst(o.x, 1, o.z, 6, 3, [0.8, 0.2, 1], 0.3, 0.3); orbs[i] = orbs[orbs.length - 1]; orbs.pop(); } }
  G.shake = Math.min(0.7, G.shake + 0.4); G.invT = Math.max(G.invT, 1.0);
}
function chooseUpgrade(i, force) {
  if (state !== 'levelup' || !levelChoices[i]) return;
  if (!force && performance.now() - lvlOpenAt < 420) return;          // a key mashed in the heat of the fight must not pick blind
  const s = levelChoices[i]; applySkill(s); G.pending--; levelChoices = []; Snd.pick();
  showBanner('', `${s.name} ${rk(s.id) > 1 ? 'rank ' + rk(s.id) : 'learned'}`);
  if (G.pending > 0) openLevelUp(); else setState('playing');
}

/* ---------- skills that act on their own ---------- */
function nova(rank) {
  const R = rank >= 2 ? 7.5 : 5.5, dmg = G.dmg * (rank >= 2 ? 5 : 2.5);
  ring(P.x, P.z, 0.6, R, 0.42, 0xcfe2ff); ring(P.x, P.z, 0.3, R * 0.7, 0.5, 0x7fb6ff, 0.6);
  for (let i = 0; i < 30; i++) { const a = i / 30 * 6.283; emit(P.x + Math.cos(a), 0.7, P.z + Math.sin(a), Math.cos(a) * R * 2.4, 1, Math.sin(a) * R * 2.4, 0.4, 0.42, 0.7, 0.85, 1.3); }
  for (let j = enemies.length - 1; j >= 0; j--) { const e = enemies[j]; if (!e) continue; const dx = e.x - P.x, dz = e.z - P.z, d = Math.hypot(dx, dz) || 0.01; if (d < R + e.r) { e.kx += dx / d * 9; e.kz += dz / d * 9; hurtEnemy(e, dmg, dx / d, dz / d); } }
  G.shake = Math.min(0.7, G.shake + 0.2); Snd.nova();
}
function phoenixBlast() {
  ring(P.x, P.z, 0.5, 12, 0.9, 0xff8a2b); ring(P.x, P.z, 0.5, 8, 1.2, 0xffe2a0, 0.8); pillarT = 1.2; pillar.position.set(P.x, 0, P.z);
  burst(P.x, 1, P.z, 120, 12, [1, 0.5, 0.12], 1.2, 0.55, 2); burst(P.x, 1.4, P.z, 50, 6, [1, 0.9, 0.5], 1, 0.5, -2);
  for (let j = enemies.length - 1; j >= 0; j--) { const e = enemies[j]; if (!e) continue; const dx = e.x - P.x, dz = e.z - P.z, d = Math.hypot(dx, dz) || 0.01; if (d < 12) { e.kx += dx / d * 14; e.kz += dz / d * 14; hurtEnemy(e, G.dmg * 10, dx / d, dz / d); } }
  for (let i = orbs.length - 1; i >= 0; i--) orbs.pop();
  G.shake = 0.7; showBanner('PHOENIX', 'The oath is spent'); Snd.phoenix(); addPatch(P.x, P.z, 3.2, 4);
}
function chain(x, z, skipId, jumps) {
  const used = [skipId]; let cx = x, cz = z, any = false;
  for (let n = 0; n < jumps; n++) {
    let best = null, bd = 49;
    for (const e of enemies) { if (e.born > 0 || used.includes(e.id)) continue; const d = (e.x - cx) ** 2 + (e.z - cz) ** 2; if (d < bd) { bd = d; best = e; } }
    if (!best) break;
    used.push(best.id); zap(cx, cz, best.x, best.z); const tx = best.x, tz = best.z; any = true;
    hurtEnemy(best, G.dmg * 0.75, 0, 0); cx = tx; cz = tz;
  }
  if (any) Snd.zap();
}
function cleave(a, rank) {
  const R = rank >= 2 ? 5.2 : 4.2, dmg = G.dmg * (rank >= 2 ? 2.6 : 1.7), sx = Math.sin(a), sz = Math.cos(a);
  arcT = 0.26; arcR = R; arcMesh.position.set(P.x, 0.95, P.z); arcMesh.rotation.set(-Math.PI / 2, 0, a - Math.PI / 2);
  for (let i = 0; i < 18; i++) { const b = a + rnd(-1.7, 1.7), r = R * rnd(0.55, 1); emit(P.x + Math.sin(b) * r, 0.95, P.z + Math.cos(b) * r, Math.sin(b) * 5, rnd(0, 1.5), Math.cos(b) * 5, 0.3, 0.38, 1, 0.65, 0.2); }
  for (let j = enemies.length - 1; j >= 0; j--) {
    const e = enemies[j]; if (!e) continue; const dx = e.x - P.x, dz = e.z - P.z, d = Math.hypot(dx, dz) || 0.01;
    if (d < R + e.r && (dx * sx + dz * sz) / d > -0.17) { e.kx += dx / d * (e.type === 'brute' ? 3 : 8); e.kz += dz / d * (e.type === 'brute' ? 3 : 8); hurtEnemy(e, dmg, dx / d, dz / d); }
  }
  G.shake = Math.min(0.5, G.shake + 0.08); Snd.sweep();
}
function addPatch(x, z, r, life) {
  if (patches.length >= MAX_PATCH) patches.shift();
  patches.push({ x, z, r, life, max: life, tick: 0.15, ph: rnd(6.28) });
}
function tryDash() {
  const r = rk('dash'); if (!r || state !== 'playing' || G.dashCd > 0) return;
  let ix = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0), iz = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);
  if (G.auto) { ix = G.auto.x; iz = G.auto.z; }
  const l = Math.hypot(ix, iz); if (l > 0.01) { ix /= l; iz /= l; } else { ix = Math.sin(P.face); iz = Math.cos(P.face); }
  G.dashX = ix; G.dashZ = iz; G.dashT = 0.17; G.dashCd = r >= 2 ? 1.8 : 3; G.invT = Math.max(G.invT, 0.45); G.dashHit = [];
  ring(P.x, P.z, 0.3, 2.4, 0.3, 0x7fb6ff, 0.8); Snd.dash();
}
function updateSkills(dt) {
  G.invT -= dt;
  // Aegis ward
  if (rk('aegis') && !G.aegisUp) { G.aegisT -= dt; if (G.aegisT <= 0) { G.aegisUp = true; ring(P.x, P.z, 2.6, 1.3, 0.35, 0x7fb6ff, 0.8); Snd.wardUp(); } }
  // Mending Light
  let r = rk('mend');
  if (r) { G.mendT -= dt; if (G.mendT <= 0) {
    if (G.hp < G.maxHp) { G.mendT = [8, 6, 4][r - 1]; const h = Math.max(1, Math.round(G.maxHp * 0.06)); G.hp = Math.min(G.maxHp, G.hp + h); floatText(P.x, 2.4, P.z, '+' + h, '#7dff9a'); ring(P.x, P.z, 0.4, 3, 0.7, 0x5dff8a, 0.75);
      for (let i = 0; i < 16; i++) { const a = rnd(6.283), q = rnd(0.3, 1.5); emit(P.x + Math.cos(a) * q, 0.2, P.z + Math.sin(a) * q, 0, rnd(1.5, 3.5), 0, rnd(0.6, 1), 0.32, 0.3, 1.3, 0.5, -0.5); } Snd.heal(); }
    else G.mendT = 0.5; } }
  // Meteor
  r = rk('meteor');
  if (r) { G.metT -= dt; if (G.metT <= 0) {
    let best = null, bs = -1;
    for (let t = 0; t < 14 && enemies.length; t++) { const e = enemies[Math.floor(rnd(enemies.length))]; if (e.born > 0 || (e.x - P.x) ** 2 + (e.z - P.z) ** 2 > 225) continue; let s = e.elite ? 4 : 0; for (const o of enemies) if ((o.x - e.x) ** 2 + (o.z - e.z) ** 2 < 10) s++; if (s > bs) { bs = s; best = e; } }
    if (best && meteors.length < meteorPool.length) { G.metT = [6, 4.5, 3][r - 1]; const R = r >= 2 ? 4.1 : 3.3; meteors.push({ x: best.x, z: best.z, t: 0.8, R, dmg: G.dmg * (r >= 2 ? 5.5 : 4) }); ring(best.x, best.z, R, R, 0.8, 0xff7a22, 0.9, 0.1); ring(best.x, best.z, R, 0.3, 0.8, 0xffc46a, 0.8, 0.11); Snd.fall(); }
    else G.metT = 0.4; } }
  for (let i = meteors.length - 1; i >= 0; i--) {
    const m = meteors[i]; m.t -= dt;
    const k = Math.max(0, m.t / 0.8); for (let q = 0; q < 2; q++) emit(m.x - k * 7 + rnd(-0.3, 0.3), 0.6 + k * 20 + rnd(-0.3, 0.3), m.z - k * 3 + rnd(-0.3, 0.3), rnd(-1, 1), rnd(0, 2), rnd(-1, 1), 0.45, 0.6, 1, 0.5, 0.1);
    if (m.t <= 0) {
      meteors.splice(i, 1);
      ring(m.x, m.z, 0.5, m.R * 1.25, 0.5, 0xffb14a); burst(m.x, 0.6, m.z, 60, 10, [1, 0.5, 0.12], 0.8, 0.55); burst(m.x, 0.5, m.z, 20, 5, [0.5, 0.5, 0.55], 0.9, 0.5);
      for (let j = enemies.length - 1; j >= 0; j--) { const e = enemies[j]; if (!e) continue; const dx = e.x - m.x, dz = e.z - m.z, d = Math.hypot(dx, dz) || 0.01; if (d < m.R + e.r) { e.kx += dx / d * 7; e.kz += dz / d * 7; hurtEnemy(e, m.dmg, dx / d, dz / d); } }
      if (rk('wake')) addPatch(m.x, m.z, 2.6, rk('wake') >= 2 ? 5 : 3.2);
      G.shake = Math.min(0.7, G.shake + 0.3); Snd.boom();
    }
  }
  // Cinder Wake: burning ground
  r = rk('wake');
  if (r && P.moving) { G.wakeD += G.speed * dt; if (G.wakeD > 0.95) { G.wakeD = 0; addPatch(P.x, P.z, 1.2, r >= 2 ? 4.2 : 2.6); } }
  for (let i = patches.length - 1; i >= 0; i--) {
    const p = patches[i]; p.life -= dt; if (p.life <= 0) { patches.splice(i, 1); continue; }
    if (Math.random() < dt * 9 * p.r) { const a = rnd(6.283), q = rnd(p.r * 0.8); emit(p.x + Math.cos(a) * q, 0.15, p.z + Math.sin(a) * q, rnd(-0.3, 0.3), rnd(1.5, 3.2), rnd(-0.3, 0.3), rnd(0.35, 0.6), 0.4, 1, 0.45, 0.08, -1); }
    p.tick -= dt;
    if (p.tick <= 0) { p.tick = 0.4; const dmg = G.dmg * (rk('wake') >= 2 ? 0.9 : 0.45);
      for (let j = enemies.length - 1; j >= 0; j--) { const e = enemies[j]; if (!e || e.born > 0) continue; const dx = e.x - p.x, dz = e.z - p.z, rr = p.r + e.r * 0.6; if (dx * dx + dz * dz < rr * rr) hurtEnemy(e, dmg, 0, 0, true); } }
  }
  // Stasis
  if (rk('stasis')) { G.stasisT -= dt; if (G.stasisT <= 0) {
    let n = 0; for (const e of enemies) if (e.born <= 0 && (e.x - P.x) ** 2 + (e.z - P.z) ** 2 < 100) { e.frozen = 3; e.wind = 0; e.crouch = 0; e.lunge = 0; n++; burst(e.x, 0.8 * e.sc, e.z, 4, 2.5, [0.5, 0.9, 1.6], 0.5, 0.3, 1); }
    if (n) { G.stasisT = 14; ring(P.x, P.z, 0.5, 10, 0.7, 0x8fe6ff); ring(P.x, P.z, 0.5, 7, 0.9, 0xffffff, 0.5);
      for (let i = orbs.length - 1; i >= 0; i--) { const o = orbs[i]; if ((o.x - P.x) ** 2 + (o.z - P.z) ** 2 < 100) { burst(o.x, 1, o.z, 6, 3, [0.5, 0.9, 1.6], 0.3, 0.3); orbs[i] = orbs[orbs.length - 1]; orbs.pop(); } }
      showBanner('', 'Stasis'); Snd.freeze(); }
    else G.stasisT = 0.5; } }
  // Vaulting Dash
  G.dashCd -= dt;
  if (G.dashT > 0) {
    G.dashT -= dt; const steps = 3;
    for (let s = 0; s < steps; s++) { P.x += G.dashX * 38 * dt / steps; P.z += G.dashZ * 38 * dt / steps; pushOut(P, 0.42); emit(P.x + rnd(-0.3, 0.3), rnd(0.4, 1.6), P.z + rnd(-0.3, 0.3), -G.dashX * 2, rnd(0, 1), -G.dashZ * 2, 0.35, 0.5, 0.45, 0.7, 1.5); }
    if (rk('dash') >= 2) for (let j = enemies.length - 1; j >= 0; j--) { const e = enemies[j]; if (!e || G.dashHit.includes(e.id)) continue; const dx = e.x - P.x, dz = e.z - P.z, rr = e.r + 1.5; if (dx * dx + dz * dz < rr * rr) { G.dashHit.push(e.id); hurtEnemy(e, G.dmg * 3, -G.dashZ * 0.6, G.dashX * 0.6); } }
  }
  // effects queued from inside the enemy / bolt loops (they may kill, so they run here)
  while (G.queue.length) G.queue.shift()();
}

/* =====================================================================
   Update
   ===================================================================== */
const keys = {};
function blockAt(x, z, r) { for (const o of OBST) { const dx = x - o.x, dz = z - o.z, rr = o.r + r; if (dx * dx + dz * dz < rr * rr) return o; } return null; }
function pushOut(e, r) {
  for (const o of OBST) {
    const dx = e.x - o.x, dz = e.z - o.z, rr = o.r + r, d2 = dx * dx + dz * dz;
    if (d2 < rr * rr) { const d = Math.sqrt(d2) || 0.001; e.x = o.x + dx / d * rr; e.z = o.z + dz / d * rr; }
  }
  const lim = ARENA - r; e.x = clamp(e.x, -lim, lim); e.z = clamp(e.z, -lim, lim);
}
function updatePlayer(dt) {
  let ix = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0), iz = (keys.KeyS || keys.ArrowDown ? 1 : 0) - (keys.KeyW || keys.ArrowUp ? 1 : 0);
  if (G.auto) { ix = G.auto.x; iz = G.auto.z; }
  const il = Math.hypot(ix, iz); P.moving = il > 0.01;
  if (G.dashT > 0) P.moving = true;
  else if (P.moving) { ix /= il; iz /= il; P.x += ix * G.speed * dt; P.z += iz * G.speed * dt; P.walk += dt * 11; P.moveAng = Math.atan2(ix, iz); }
  pushOut(P, 0.42);
  G.hurtT -= dt;
  // auto attack nearest enemy
  G.atkT -= dt;
  let best = null, bd = 13 * 13;
  for (const e of enemies) { const d = (e.x - P.x) ** 2 + (e.z - P.z) ** 2; if (d < bd) { bd = d; best = e; } }
  if (best) P.aimAng = Math.atan2(best.x - P.x, best.z - P.z);
  if (best && G.atkT <= 0) {
    G.atkT = G.cd; P.swing = 1; G.atkN++;
    const kn = G.knight, life = kn.bLife * (rk('pierce') >= 2 ? 1.4 : 1);
    for (let i = 0; i < G.shots; i++) {
      if (bolts.length >= MAX_BOLTS) break;
      const a = P.aimAng + (i - (G.shots - 1) / 2) * 0.16;
      bolts.push({ x: P.x + Math.sin(a) * 0.6, z: P.z + Math.cos(a) * 0.6, vx: Math.sin(a) * kn.bSpeed, vz: Math.cos(a) * kn.bSpeed, a, life, pierce: G.pierce, hit: [] });
    }
    const cl = rk('cleave'); if (cl && G.atkN % (cl >= 2 ? 2 : 3) === 0) cleave(P.aimAng, cl);
    Snd.shoot();
  }
  P.swing = Math.max(0, P.swing - dt * 5);
  // facing: toward the current target while fighting, otherwise movement direction
  const want = best ? P.aimAng : P.moving ? P.moveAng : P.face;
  let da = want - P.face; da = Math.atan2(Math.sin(da), Math.cos(da)); P.face += da * Math.min(1, dt * 14);
  // orbiting blades
  if (G.orbit > 0) {
    G.orbitA += dt * (G.orbit >= 4 ? 4.8 : 3.4);
    for (let i = 0; i < G.orbit; i++) {
      const a = G.orbitA + i * 6.283 / G.orbit, bx = P.x + Math.cos(a) * 2.5, bz = P.z + Math.sin(a) * 2.5;
      for (let j = enemies.length - 1; j >= 0; j--) {
        const e = enemies[j]; if (!e || e.orbitCd > 0) continue;
        const dx = e.x - bx, dz = e.z - bz, rr = e.r + 0.5;
        if (dx * dx + dz * dz < rr * rr) { e.orbitCd = 0.45; const d = Math.hypot(e.x - P.x, e.z - P.z) || 1; burst(bx, 0.9, bz, 4, 4, [1, 0.7, 0.2], 0.3, 0.25); hurtEnemy(e, G.dmg * 0.7, (e.x - P.x) / d, (e.z - P.z) / d); }
      }
    }
  }
}
function slam(e) {
  const R = slamR(e); e.rec = SLAM_REC;
  for (let i = 0; i < 40; i++) { const a = i / 40 * 6.283 + rnd(0.1), c = Math.cos(a), s = Math.sin(a); emit(e.x + c * R * 0.55, 0.25, e.z + s * R * 0.55, c * R * 2.2, rnd(0.5, 2.5), s * R * 2.2, 0.42, 0.5, 1, 0.5, 0.15, 5); }
  burst(e.x, 0.3, e.z, 16, 5, [0.7, 0.7, 0.75], 0.55, 0.4);
  G.shake = Math.min(0.7, G.shake + 0.3); Snd.slam();
  if (Math.hypot(P.x - e.x, P.z - e.z) < R + 0.3) hurtPlayer(e.dmg * 1.5, 0, 0);
}
function updateEnemies(dt) {
  const n = enemies.length;
  for (let i = 0; i < n; i++) {
    const e = enemies[i]; e.flash -= dt; e.orbitCd -= dt;
    if (e.frozen > 0) { e.frozen -= dt; e.x += e.kx * dt; e.z += e.kz * dt; const fd = Math.exp(-dt * 8); e.kx *= fd; e.kz *= fd; continue; }   // Stasis: frozen solid
    e.ph += dt * (e.type === 'imp' ? 13 : e.type === 'brute' ? 5 : 3); e.atk -= dt;
    if (e.born > 0) { e.born -= dt; continue; }
    let dx = P.x - e.x, dz = P.z - e.z; const d = Math.hypot(dx, dz) || 0.001; dx /= d; dz /= d;
    let mx = dx, mz = dz, sp = e.speed, fx = dx, fz = dz;
    if (e.type === 'imp') {
      if (e.crouch > 0) {                       // telegraph: squat and glow, then commit to where the knight is *now*
        sp = 0; e.crouch -= dt;
        if (e.crouch <= 0) { e.lunge = 0.42; e.lx = dx; e.lz = dz; Snd.lunge(); }
      } else if (e.lunge > 0) {                 // the pounce keeps its heading: sidestep it
        e.lunge -= dt; mx = fx = e.lx; mz = fz = e.lz; sp = e.speed * 2.6;
        if (Math.random() < 0.6) emit(e.x, 0.5, e.z, rnd(-0.5, 0.5), rnd(0.2, 1), rnd(-0.5, 0.5), 0.25, 0.3, 1, 0.45, 0.1);
      } else {
        e.lungeCd -= dt;
        if (e.lungeCd <= 0 && d > 2.8 && d < 6.2) { e.crouch = 0.42; e.lungeCd = rnd(3.4, 5.8); }
        else if (d > 2.2) { const wv = Math.sin(G.time * 3.1 + e.wp) * 0.8, l = Math.sqrt(1 + wv * wv); mx = (dx - dz * wv) / l; mz = (dz + dx * wv) / l; fx = mx; fz = mz; }   // zig-zag approach
      }
    } else if (e.type === 'brute') {
      if (e.wind > 0) { sp = 0; e.wind -= dt; if (e.wind <= 0) slam(e); }
      else if (e.rec > 0) { sp = 0; e.rec -= dt; }
      else { e.slamCd -= dt; if (e.slamCd <= 0 && d < slamR(e) * 0.8) { e.wind = SLAM_WIND; e.slamCd = rnd(3.6, 5.6); Snd.warn(); } }
    }
    if (e.type === 'hexer') {
      if (d < 6.5) { mx = -dx; mz = -dz; } else if (d < 10) { mx = -dz * e.strafe * 0.6; mz = dx * e.strafe * 0.6; }
      e.shoot -= dt;
      if (e.shoot <= 0 && d < 15 && orbs.length < MAX_ORBS) {
        e.shoot = Math.max(1.3, 2.6 - G.wave * 0.06) * rnd(0.85, 1.2); if (Math.random() < 0.3) e.strafe *= -1;
        const sp = Math.min(11, 7 + G.wave * 0.25);
        const shots = e.elite ? 5 : 1;
        for (let s = 0; s < shots; s++) { const a = Math.atan2(dx, dz) + (s - (shots - 1) / 2) * 0.25; orbs.push({ x: e.x + dx * 0.5, z: e.z + dz * 0.5, vx: Math.sin(a) * sp, vz: Math.cos(a) * sp, life: 3.2, dmg: 8 * (1 + 0.08 * (G.wave - 1)) }); }
        Snd.orb();
      }
    }
    if (e.chill > 0) { e.chill -= dt; sp *= 1 - e.slow; }
    e.x += (mx * sp + e.kx) * dt; e.z += (mz * sp + e.kz) * dt;
    const damp = Math.exp(-dt * 8); e.kx *= damp; e.kz *= damp;
    let ta = Math.atan2(fx, fz) - e.ang; ta = Math.atan2(Math.sin(ta), Math.cos(ta)); e.ang += ta * Math.min(1, dt * 9);
    if (d < e.r + 0.5 && e.atk <= 0 && e.wind <= 0) { e.atk = 0.8; hurtPlayer(e.dmg, dx, dz); }
  }
  // separation
  for (let i = 0; i < n; i++) {
    const a = enemies[i];
    for (let j = i + 1; j < n; j++) {
      const b = enemies[j], dx = b.x - a.x, dz = b.z - a.z, rr = a.r + b.r;
      if (dx > rr || dx < -rr || dz > rr || dz < -rr) continue;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) { const d = Math.sqrt(d2), p = (rr - d) / d * 0.5, wa = b.r / rr, wb = a.r / rr; a.x -= dx * p * wa; a.z -= dz * p * wa; b.x += dx * p * wb; b.z += dz * p * wb; }
    }
  }
  for (let i = 0; i < n; i++) pushOut(enemies[i], enemies[i].r);
}
function updateBolts(dt) {
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i]; b.x += b.vx * dt; b.z += b.vz * dt; b.life -= dt;
    let dead = b.life <= 0 || Math.abs(b.x) > ARENA || Math.abs(b.z) > ARENA || blockAt(b.x, b.z, 0.05);
    if (dead && b.life > 0) burst(b.x, 0.9, b.z, 5, 4, [1, 0.6, 0.2], 0.25, 0.22);
    if (!dead) {
      const tr = G.knight.trail; if (Math.random() < 0.6) emit(b.x, 0.9, b.z, rnd(-1, 1), rnd(0, 1), rnd(-1, 1), 0.22, 0.26, tr[0], tr[1], tr[2]);
      if (rk('pierce') && Math.random() < 0.5) emit(b.x, 0.9, b.z, rnd(-0.4, 0.4), rnd(0, 0.5), rnd(-0.4, 0.4), 0.3, 0.3, 1.3, 1.3, 1.5);
      for (let j = enemies.length - 1; j >= 0; j--) {
        const e = enemies[j]; if (!e) continue; const dx = e.x - b.x, dz = e.z - b.z, rr = e.r + 0.3 * G.knight.bScale;
        if (dx * dx + dz * dz < rr * rr && !b.hit.includes(e.id)) {
          b.hit.push(e.id); burst(b.x, 0.9, b.z, 6, 5, [1, 0.75, 0.3], 0.3, 0.26);
          if (G.chill > 0) { e.chill = 3; e.slow = G.chill; burst(b.x, 0.9, b.z, 5, 3, [0.5, 0.85, 1.6], 0.4, 0.28, 1); }
          const sp = rk('spark'); if (sp && ++G.hitN % (sp >= 3 ? 2 : 3) === 0) { const ex = e.x, ez = e.z, id = e.id; G.queue.push(() => chain(ex, ez, id, [2, 4, 6][sp - 1])); }
          hurtEnemy(e, G.dmg * rnd(0.9, 1.15), Math.sin(b.a), Math.cos(b.a));
          if (b.pierce-- <= 0) { dead = true; break; }
        }
      }
    }
    if (dead) { bolts[i] = bolts[bolts.length - 1]; bolts.pop(); }
  }
}
function updateOrbs(dt) {
  for (let i = orbs.length - 1; i >= 0; i--) {
    const o = orbs[i]; o.x += o.vx * dt; o.z += o.vz * dt; o.life -= dt;
    let dead = o.life <= 0 || Math.abs(o.x) > ARENA || Math.abs(o.z) > ARENA || blockAt(o.x, o.z, 0.1);
    if (Math.random() < 0.5) emit(o.x, 1, o.z, rnd(-0.6, 0.6), rnd(0, 0.8), rnd(-0.6, 0.6), 0.3, 0.3, 0.8, 0.2, 1);
    const dx = o.x - P.x, dz = o.z - P.z;
    if (!dead && dx * dx + dz * dz < 0.62 * 0.62) { dead = true; hurtPlayer(o.dmg, 0, 0); }
    if (dead) { burst(o.x, 1, o.z, 6, 3, [0.8, 0.2, 1], 0.3, 0.3); orbs[i] = orbs[orbs.length - 1]; orbs.pop(); }
  }
}
function updatePickups(dt) {
  const m2 = G.magnet * G.magnet;
  for (let i = gems.length - 1; i >= 0; i--) {
    const g = gems[i], dx = P.x - g.x, dz = P.z - g.z, d2 = dx * dx + dz * dz;
    if (g.y > 0.35 || g.vy > 0) { g.vy -= 14 * dt; g.y += g.vy * dt; if (g.y < 0.35) { g.y = 0.35; g.vy = 0; } g.x += g.vx * dt; g.z += g.vz * dt; g.vx *= 0.94; g.vz *= 0.94; }
    if (d2 < m2) g.pull = true;
    if (g.pull) { const d = Math.sqrt(d2) || 0.001, s = 14 + (G.magnet - d) * 2; g.x += dx / d * s * dt; g.z += dz / d * s * dt; }
    g.x = clamp(g.x, -ARENA + 0.3, ARENA - 0.3); g.z = clamp(g.z, -ARENA + 0.3, ARENA - 0.3);
    if (d2 < 0.5) { gainXp(g.v); Snd.gem(); emit(g.x, 0.8, g.z, 0, 2.5, 0, 0.3, 0.5, 0.3, 1, 0.8); gems[i] = gems[gems.length - 1]; gems.pop(); }
  }
  for (let i = potions.length - 1; i >= 0; i--) {
    const p = potions[i]; p.life -= dt; p.ph += dt * 2.4;
    p.mesh.position.y = 0.25 + Math.sin(p.ph) * 0.12; p.mesh.rotation.y += dt * 1.2; p.mesh.visible = p.life > 5 || (p.life * 6 % 1) > 0.4;
    const dx = P.x - p.x, dz = P.z - p.z, take = dx * dx + dz * dz < 1.1 && G.hp < G.maxHp;
    if (take) { const heal = Math.round(rk('mend') >= 3 ? G.maxHp - G.hp : Math.min(35, G.maxHp - G.hp)); G.hp = Math.min(G.maxHp, G.hp + heal); floatText(P.x, 2.3, P.z, '+' + heal, '#7dff9a'); burst(p.x, 0.9, p.z, 26, 4.5, [1, 0.25, 0.3], 0.7, 0.36, -3); Snd.potion(); }
    if (take || p.life <= 0) { p.mesh.visible = false; potions.splice(i, 1); }
  }
  G.potionT -= dt;
  if (G.potionT <= 0) {
    G.potionT = rnd(22, 30);
    if (potions.length < 2) { let x, z, t = 0; do { x = rnd(-ARENA + 3, ARENA - 3); z = rnd(-ARENA + 3, ARENA - 3); } while ((blockAt(x, z, 1) || Math.hypot(x - P.x, z - P.z) < 6) && ++t < 20); dropPotion(x, z); }
  }
}
function update(dt) {
  G.time += dt;
  const w = 1 + Math.floor(G.time / WAVE_LEN);
  if (w !== G.wave) { G.wave = w; startWave(); }
  G.spawnT -= dt;
  if (G.spawnT <= 0) {
    G.spawnT += spawnInterval();
    if (G.opening) { for (let i = 0; i < G.opening; i++) spawnEnemy('imp'); G.opening = 0; }   // first pack arrives after the grace period
    else if (enemies.length < enemyCap()) spawnEnemy(pickType());
  }
  updatePlayer(dt); updateEnemies(dt); updateBolts(dt); updateOrbs(dt); updatePickups(dt); updateSkills(dt);
  if (state === 'playing' && G.pending > 0) openLevelUp();
}

/* =====================================================================
   Sync simulation -> scene
   ===================================================================== */
const chillC = new T.Color(0.5, 1.0, 2.6), iceC = new T.Color(1.3, 2.2, 3.4), white = new T.Color(1, 1, 1), flashC = new T.Color(4, 3.4, 2.6), eliteC = new T.Color(1.5, 0.75, 0.6), warnC = new T.Color(2.6, 1.9, 0.7), windC = new T.Color(2.2, 1.0, 0.7);
function syncScene(dt, now) {
  // knight
  knight.position.set(P.x, 0, P.z); knight.rotation.y = P.face;
  const wk = P.moving && state === 'playing' ? 1 : 0;
  K.legL.rotation.x = Math.sin(P.walk) * 0.7 * wk; K.legR.rotation.x = -Math.sin(P.walk) * 0.7 * wk;
  K.body.position.y = Math.abs(Math.sin(P.walk)) * 0.06 * wk; K.torso.rotation.z = Math.sin(P.walk) * 0.04 * wk;
  K.torso.position.y = 0.5 + Math.sin(now * 2.2) * 0.012;
  K.armR.rotation.x = -0.25 - Math.sin(P.swing * Math.PI) * 1.5 + Math.sin(P.walk) * 0.25 * wk; K.armL.rotation.x = -0.35 - Math.sin(P.walk) * 0.2 * wk;
  K.cape.rotation.x = 0.16 + wk * 0.42 + Math.sin(now * 5) * 0.05 * (0.4 + wk);
  knight.visible = !(state === 'playing' && G.hurtT > 0 && (now * 28 % 2) < 1) && state !== 'over';
  playerLight.position.set(P.x, 2.9, P.z + 0.9);
  // enemies
  const cnt = { imp: 0, brute: 0, hexer: 0 }; let ti = 0, ice = 0;
  for (const e of enemies) {
    const i = cnt[e.type]++, t = e.t, grow = e.born > 0 ? 1 - e.born / 0.7 : 1;
    let y = 0, rx = 0, rz = 0, sy = 1;
    let tint = e.chill > 0 ? chillC : e.elite ? eliteC : white;
    if (e.type === 'imp') {
      if (e.crouch > 0) { sy = 0.62; rx = 0.1; tint = warnC; }
      else if (e.lunge > 0) { y = 0.18; rx = 0.8; sy = 1.15; }
      else { y = Math.abs(Math.sin(e.ph)) * 0.22; rx = 0.25; sy = 1 + Math.sin(e.ph * 2) * 0.08; }
    }
    else if (e.type === 'brute') {
      if (e.wind > 0) { const k = 1 - e.wind / SLAM_WIND; rx = -0.45 * k; y = 0.5 * k * k; sy = 1 + 0.12 * k; if ((now * 9 % 1) < 0.5) tint = windC; }
      else if (e.rec > 0) { const k = e.rec / SLAM_REC; rx = 0.42 * k; sy = 1 - 0.14 * k; }
      else { rz = Math.sin(e.ph) * 0.09; y = Math.abs(Math.sin(e.ph)) * 0.06; }
      if (e.wind > 0 && ti < telePool.length) { const t = telePool[ti++], R = slamR(e), k = 1 - e.wind / SLAM_WIND; t.g.visible = true; t.g.position.set(e.x, 0.05, e.z); t.r.scale.setScalar(R); t.d.scale.setScalar(Math.max(0.05, R * k)); }
    }
    else { y = 0.22 + Math.sin(e.ph) * 0.1; rx = 0.08; }
    if (e.frozen > 0) tint = iceC;
    const s = e.sc * grow;
    dummy.position.set(e.x, y * grow - (1 - grow) * 0.4, e.z); dummy.rotation.set(rx, e.ang, rz, 'YXZ'); dummy.scale.set(s, s * sy, s); dummy.updateMatrix();
    t.mesh.setMatrixAt(i, dummy.matrix); t.mesh.setColorAt(i, e.flash > 0 ? flashC : tint);
    if (e.frozen > 0) { const h = (e.type === 'brute' ? 1.15 : e.type === 'imp' ? 0.62 : 0.85) * e.sc, k = Math.min(1, e.frozen * 4); dummy.position.set(e.x, h, e.z); dummy.rotation.set(0, e.wp, 0.2); dummy.scale.set(e.r * 1.55 * k, h * 1.25 * k, e.r * 1.55 * k); dummy.updateMatrix(); iceMesh.setMatrixAt(ice++, dummy.matrix); }
    else if (e.chill > 0 && dt > 0 && Math.random() < dt * 5) emit(e.x + rnd(-0.3, 0.3), e.sc * 1.2, e.z + rnd(-0.3, 0.3), 0, -0.6, 0, 0.5, 0.26, 0.5, 0.9, 1.6);
  }
  for (let i = ti; i < telePool.length; i++) telePool[i].g.visible = false;
  iceMesh.count = ice; iceMesh.instanceMatrix.needsUpdate = true;
  for (const k of TYPE_KEYS) { const t = TYPES[k]; t.mesh.count = t.glowMesh.count = t.shadowMesh.count = cnt[k]; t.mesh.instanceMatrix.needsUpdate = true; t.mesh.instanceColor.needsUpdate = true; }
  // bolts / orbs
  { const bs = G.knight.bScale; dummy.rotation.set(0, 0, 0); dummy.scale.set(bs, bs, bs * (1 + 0.4 * rk('pierce'))); }
  for (let i = 0; i < bolts.length; i++) { const b = bolts[i]; dummy.position.set(b.x, 0.9, b.z); dummy.rotation.y = b.a; dummy.updateMatrix(); boltMesh.setMatrixAt(i, dummy.matrix); }
  boltMesh.count = boltGlow.count = bolts.length; boltMesh.instanceMatrix.needsUpdate = true;
  dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
  for (let i = 0; i < orbs.length; i++) { const o = orbs[i]; dummy.position.set(o.x, 1, o.z); dummy.scale.setScalar(1 + Math.sin(now * 20 + i) * 0.12); dummy.updateMatrix(); orbMesh.setMatrixAt(i, dummy.matrix); }
  orbMesh.count = orbGlow.count = orbs.length; orbMesh.instanceMatrix.needsUpdate = true;
  // gems
  for (let i = 0; i < gems.length; i++) {
    const g = gems[i]; dummy.position.set(g.x, g.y + Math.sin(now * 3 + g.ph) * 0.08, g.z); dummy.rotation.set(0, now * 2 + g.ph, 0); dummy.scale.setScalar(g.v >= 5 ? 1.5 : g.v >= 2 ? 1.2 : 1); dummy.updateMatrix();
    gemMesh.setMatrixAt(i, dummy.matrix); gemMesh.setColorAt(i, g.v >= 5 ? _c.setRGB(1.6, 1.2, 0.25) : g.v >= 2 ? _c.setRGB(0.35, 0.75, 1.7) : _c.setRGB(0.25, 1.5, 1.0));
  }
  gemMesh.count = gems.length; gemMesh.instanceMatrix.needsUpdate = true; if (gems.length) gemMesh.instanceColor.needsUpdate = true;
  // orbit blades
  const nb = state === 'title' ? 0 : (G.orbit || 0);
  for (let i = 0; i < nb; i++) { const a = G.orbitA + i * 6.283 / nb; dummy.position.set(P.x + Math.cos(a) * 2.5, 0.9, P.z + Math.sin(a) * 2.5); dummy.rotation.set(0, -a, 0); dummy.scale.setScalar(1); dummy.updateMatrix(); bladeMesh.setMatrixAt(i, dummy.matrix); if (state === 'playing' && Math.random() < 0.5) emit(dummy.position.x, 0.9, dummy.position.z, 0, 0.5, 0, 0.25, 0.3, 1, 0.55, 0.15); }
  bladeMesh.count = nb; bladeMesh.instanceMatrix.needsUpdate = true;
  // skill visuals: ward bubble, falling meteors, burning ground
  const inRun = state !== 'title' && state !== 'over';
  const wardOn = inRun && rk('aegis') > 0 && (G.aegisUp || (G.aegisT < 1.2 && (now * 12 % 2) < 1));
  wardMesh.visible = wardWire.visible = wardOn;
  if (wardOn) { wardMesh.position.set(P.x, 1.15, P.z); wardMesh.scale.setScalar(1 + Math.sin(now * 4) * 0.04); wardWire.position.copy(wardMesh.position); wardWire.rotation.set(now * 0.5, now * 0.8, 0); wardMesh.material.opacity = G.aegisUp ? 0.17 : 0.06; wardWire.material.opacity = G.aegisUp ? 0.26 : 0.1; }
  for (let i = 0; i < meteorPool.length; i++) { const m = meteors[i], g = meteorPool[i]; g.visible = !!m && state !== 'title'; if (m) { const k = Math.max(0, m.t / 0.8); g.position.set(m.x - k * 7, 0.6 + k * 20, m.z - k * 3); } }
  let pn = 0;
  if (state !== 'title') for (const p of patches) { const k = Math.min(1, p.life / 0.6), s = p.r * (1.3 + Math.sin(now * 9 + p.ph) * 0.12) * (0.45 + 0.55 * k); dummy.position.set(p.x, 0, p.z); dummy.rotation.set(0, 0, 0); dummy.scale.set(s, 1, s); dummy.updateMatrix(); patchMesh.setMatrixAt(pn++, dummy.matrix); }
  patchMesh.count = pn; patchMesh.instanceMatrix.needsUpdate = true;
  // torches
  for (const t of torchLights) {
    const f = 0.82 + 0.1 * Math.sin(now * 11 + t.ph) + 0.07 * Math.sin(now * 23.7 + t.ph * 2) + 0.05 * Math.sin(now * 5.3 + t.ph * 3);
    t.L.intensity = t.base * f; t.L.position.x = t.x + Math.sin(now * 9 + t.ph) * 0.05; t.L.position.z = t.z + Math.cos(now * 7.3 + t.ph) * 0.05;
    if (Math.random() < dt * 9) emit(t.x + rnd(-0.3, 0.3), 3.4, t.z + rnd(-0.3, 0.3), rnd(-0.4, 0.4), rnd(1.2, 2.6), rnd(-0.4, 0.4), rnd(0.7, 1.5), 0.2, 1, 0.5, 0.1, -0.4);
  }
  for (const f of flames) {
    const a = Math.sin(now * 13 + f.ph), b = Math.sin(now * 21 + f.ph * 1.7), s = f.s;
    f.outer.scale.set(s * (1.0 + a * 0.1), s * (1.45 + b * 0.16), 1); f.outer.position.y = f.y + b * 0.04 * s + 0.12 * s;
    f.inner.scale.set(s * (0.5 + b * 0.05), s * (0.8 + a * 0.1), 1); f.inner.position.x = f.x + a * 0.03 * s;
  }
  // ambient embers drifting over the courtyard
  if (Math.random() < dt * 14) emit(rnd(-ARENA, ARENA), rnd(0.2, 1), rnd(-ARENA, ARENA), rnd(-0.3, 0.3), rnd(0.5, 1.3), rnd(-0.3, 0.3), rnd(2, 4), 0.14, 1, 0.45, 0.1, -0.05);
}

/* ---------- camera ---------- */
const TITLE_R = ARENA * 1.5 + 22, dbg = {};
const camPos = new T.Vector3(Math.sin(0.6) * TITLE_R, 20, Math.cos(0.6) * TITLE_R), camLook = new T.Vector3(0, 5, 0), camT = new T.Vector3(), lookT = new T.Vector3();
let southFade = 1;
function updateCamera(dt, now) {
  if (state === 'title') { const a = now * 0.07 + 0.6; camT.set(Math.sin(a) * TITLE_R, 20, Math.cos(a) * TITLE_R); lookT.set(0, 3.5, 0); }   // orbit stays well clear of the corner towers
  else { const tx = clamp(P.x, -ARENA, ARENA), tz = clamp(P.z, -ARENA, ARENA), zoom   /* follows the knight right up to the walls */ = state === 'over' ? 0.6 : 1; camT.set(tx, 17.5 * zoom, tz + 12 * zoom); lookT.set(tx, 0.6, tz); }
  const k = 1 - Math.exp(-dt * (state === 'title' ? 1.5 : 4.5));
  camPos.lerp(camT, k); camLook.lerp(lookT, k);
  camera.position.copy(camPos);
  if (G.shake > 0) { camera.position.x += rnd(-1, 1) * G.shake * 0.5; camera.position.y += rnd(-1, 1) * G.shake * 0.35; G.shake = Math.max(0, G.shake - dt * 1.6); }
  camera.lookAt(camLook);
  if (dbg.cam) { camera.position.fromArray(dbg.cam.pos); camera.lookAt(dbg.cam.look[0], dbg.cam.look[1], dbg.cam.look[2]); }   // fixed camera for test screenshots
  // fade the south wall so it never blocks the view of the knight
  const want = state === 'title' ? 1 : 0; southFade += (want - southFade) * Math.min(1, dt * 3);
  southGroup.visible = southFade > 0.02; for (const m of southMats) m.opacity = southFade;
}

/* =====================================================================
   HUD
   ===================================================================== */
let hudCache = {};
const setTxt = (id, v) => { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } };
const setScale = (id, v) => { v = Math.round(clamp(v, 0, 1) * 500) / 500; if (hudCache[id] !== v) { hudCache[id] = v; $(id).style.transform = `scaleX(${v})`; } };
const fmtTime = t => { t = Math.floor(t); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };
function updateHud() {
  setScale('hpFill', G.hp / G.maxHp); setScale('hpGhost', G.hp / G.maxHp); setTxt('hpText', Math.ceil(G.hp) + ' / ' + G.maxHp);
  setScale('xpFill', G.level >= MAX_LEVEL ? 1 : G.xp / G.xpNext); setTxt('lvl', 'Level ' + G.level + ' / ' + MAX_LEVEL); setTxt('xpText', G.level >= MAX_LEVEL ? 'MAX · XP now forges embers' : G.xp + ' / ' + G.xpNext + ' XP');
  setTxt('wave', 'WAVE ' + G.wave); setTxt('timer', fmtTime(G.time)); setScale('waveFill', (G.time % WAVE_LEN) / WAVE_LEN);
  setTxt('kills', String(G.kills)); setTxt('score', String(G.score));
  const low = clamp(1 - G.hp / G.maxHp / 0.35, 0, 1) * 0.6 + (G.hurtT > 0 ? 0.5 : 0), v = Math.round(Math.min(1, low) * 20) / 20;
  if (hudCache.vig !== v) { hudCache.vig = v; $('vignette').style.opacity = v; }
  const em = runEmbers(); if (hudCache.em !== em) { hudCache.em = em; $('runEm').innerHTML = '+' + emTxt(em); }
  if (rk('dash')) setAb('abDash', 1 - clamp(G.dashCd / (rk('dash') >= 2 ? 1.8 : 3), 0, 1));
  if (rk('aegis')) setAb('abWard', G.aegisUp ? 1 : 1 - clamp(G.aegisT / [12, 8, 5][rk('aegis') - 1], 0, 1));
  if (rk('phoenix') && hudCache.abPhoenix !== G.phoenixUsed) { hudCache.abPhoenix = G.phoenixUsed; const el = $('abPhoenix'); if (el) { el.classList.toggle('off', G.phoenixUsed); el.lastChild.textContent = G.phoenixUsed ? 'Spent' : 'Phoenix'; } }
}
const setAb = (id, v) => { v = Math.round(v * 50) / 50; if (hudCache[id] !== v) { hudCache[id] = v; const el = $(id); if (el) { el.classList.toggle('off', v < 1); el.querySelector('u > b').style.transform = `scaleX(${v})`; } } };
function showBanner(big, small) { const b = $('banner'); b.innerHTML = big + (small ? `<small>${small}</small>` : ''); b.classList.remove('show'); void b.offsetWidth; b.classList.add('show'); }
// floating combat text (pooled DOM nodes)
const dmgPool = []; let dmgNext = 0;
for (let i = 0; i < 26; i++) { const el = document.createElement('b'); $('dmg').appendChild(el); dmgPool.push({ el, t: 0, x: 0, y: 0, z: 0 }); }
function floatText(x, y, z, txt, color, big) { const d = dmgPool[dmgNext]; d.el.style.fontSize = big ? '25px' : ''; dmgNext = (dmgNext + 1) % dmgPool.length; d.t = 0.7; d.x = x + rnd(-0.3, 0.3); d.y = y; d.z = z; d.el.textContent = txt; d.el.style.color = color; }
function updateFloatText(dt) {
  const w = innerWidth, h = innerHeight;
  for (const d of dmgPool) {
    if (d.t <= 0) continue; d.t -= dt; d.y += dt * 1.6;
    if (d.t <= 0) { d.el.style.opacity = 0; continue; }
    _v.set(d.x, d.y, d.z).project(camera);
    d.el.style.transform = `translate(${((_v.x * 0.5 + 0.5) * w).toFixed(1)}px,${((-_v.y * 0.5 + 0.5) * h).toFixed(1)}px) translate(-50%,-50%)`; d.el.style.opacity = Math.min(1, d.t * 3).toFixed(2);
  }
}

/* =====================================================================
   State machine / menus / input
   ===================================================================== */
let screen = null, armTab = 'up', confirmCb = null, toastTimer = 0;
function setState(s) {
  state = s;
  $('title').classList.toggle('on', s === 'title' && !screen); $('levelup').classList.toggle('on', s === 'levelup');
  $('pause').classList.toggle('on', s === 'paused'); $('over').classList.toggle('on', s === 'over'); $('hud').classList.toggle('on', s !== 'title');
  if (s === 'playing' && document.activeElement && document.activeElement !== document.body && document.activeElement.blur) document.activeElement.blur();   // so SPACE can never re-press a menu button
  if (s === 'paused') $('pauseTree').innerHTML = treeHTML(G.sk);
  if (s === 'title') refreshTitle();
}
function refreshTitle() {
  const k = KNIGHT[SAVE.knight];
  $('footKnight').textContent = k.name + ' · ' + k.weapon; $('footEm').innerHTML = emTxt(SAVE.embers) + ' embers'; $('best0').textContent = SAVE.best ? 'Best score ' + SAVE.best : '';
}
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 1700); }
function askConfirm(msg, yes, cb) { $('confirmMsg').textContent = msg; $('confirmYes').textContent = yes; confirmCb = cb; $('confirm').classList.add('on'); $('confirmNo').focus(); }
function closeConfirm(run) { $('confirm').classList.remove('on'); const cb = confirmCb; confirmCb = null; if (run && cb) cb(); }
function openScreen(s, tab) {
  screen = s; if (tab) armTab = tab;
  for (const id of ['armory', 'how', 'settings']) $(id).classList.toggle('on', s === id);
  $('title').classList.toggle('on', state === 'title' && !s);
  if (s === 'armory') renderArmory(); if (s === 'settings') renderSettings(); if (!s) refreshTitle();
}
const hex6 = n => '#' + n.toString(16).padStart(6, '0');
const crest = k => `<svg class="crest" viewBox="0 0 92 104"><path d="M46 4l36 12v32c0 28-16 42-36 52C26 90 10 76 10 48V16z" fill="${hex6(k.cloth)}" stroke="#e8b24a" stroke-width="3"/><path d="M46 5v94" stroke="rgba(0,0,0,.22)" stroke-width="2"/><path d="M12 30h68" stroke="${hex6(k.cape)}" stroke-width="9"/>`
  + `<path d="M46 18l${6 * k.bScale} 11v38h-${12 * k.bScale}V29z" fill="${hex6(k.bolt)}" stroke="${hex6(k.boltGlow)}" stroke-width="2.5" stroke-linejoin="round"/><rect x="33" y="66" width="26" height="6" rx="2" fill="#e8b24a"/><rect x="43" y="72" width="6" height="14" fill="#3a2a20"/></svg>`;
function renderArmory() {
  $('embersBal').innerHTML = emTxt(SAVE.embers);
  for (const b of $('armTabs').children) b.classList.toggle('on', b.dataset.tab === armTab);
  let h = '';
  if (armTab === 'up') h = '<div class="ugrid">' + META.map(u => {
    const r = SAVE.up[u.id], maxed = r >= u.max, cost = maxed ? 0 : metaCost(u, r); let pp = ''; for (let i = 0; i < u.max; i++) pp += `<i class="${i < r ? 'on' : ''}"></i>`;
    return `<div class="ucard${maxed ? ' maxed' : ''}" data-up="${u.id}"><div class="top">${icon(u.id)}<div class="nm">${u.name}</div></div><div class="ds">${u.desc}</div><div class="pipsrow">${pp}</div><div class="now">${r ? 'Now: ' + u.now(r) : 'Not bought yet'}</div>`
      + `<button class="ghost small" data-buy="${u.id}" ${maxed || SAVE.embers < cost ? 'disabled' : ''}>${maxed ? 'Maxed' : 'Buy · ' + emTxt(cost)}</button></div>`; }).join('') + '</div>';
  else if (armTab === 'knights') h = '<div class="kgrid">' + KNIGHTS.map(k => {
    const own = SAVE.knights.includes(k.id), sel = SAVE.knight === k.id, st = ['Power', 'Health', 'Speed', 'Tempo'].map((n, i) => `<div>${n}</div><span><i style="width:${k.stats[i] * 10}%"></i></span>`).join('');
    return `<div class="kcard${sel ? ' sel' : ''}${own ? '' : ' lock'}" data-knight="${k.id}">${crest(k)}<div class="nm">${k.name}</div><div class="wp">${k.weapon}</div><div class="ds">${k.desc}</div><div class="kstats">${st}</div>`
      + (own ? `<button class="ghost small" data-pick="${k.id}" ${sel ? 'disabled' : ''}>${sel ? 'Selected' : 'Select'}</button>` : `<button class="ghost small" data-unlock="${k.id}" ${SAVE.embers < k.cost ? 'disabled' : ''}>Unlock · ${emTxt(k.cost)}</button>`) + '</div>'; }).join('') + '</div>';
  else {
    let total = 0, mx = xpFor(MAX_LEVEL - 1), bars = '';
    for (let L = 1; L < MAX_LEVEL; L++) { const x = xpFor(L); total += x; bars += `<div style="height:${Math.round(x / mx * 100)}%"><b>${x}</b><span>${L + 1}</span></div>`; }
    h = `<div class="treewrap">${treeHTML(state === 'title' ? {} : G.sk)}</div><div class="curve">${bars}</div><div class="curveCap">XP needed to reach each level · ${total} XP from level 1 to ${MAX_LEVEL} · every level-up: pick 1 of 3 unlockable skills</div>`;
  }
  $('armBody').innerHTML = h;
}
function renderSettings() {
  $('vol').value = Math.round(SAVE.vol * 100); $('volTxt').textContent = Math.round(SAVE.vol * 100) + '%';
  for (const b of $('muteSeg').children) b.classList.toggle('on', (b.dataset.mute === '1') === SAVE.muted);
  for (const b of $('qualSeg').children) b.classList.toggle('on', b.dataset.q === String(SAVE.quality));
  let ranks = 0; for (const u of META) ranks += SAVE.up[u.id];
  $('saveNote').textContent = `Saved in this browser: ${SAVE.embers} embers · ${ranks} upgrade ranks · ${SAVE.knights.length} of ${KNIGHTS.length} knights · ${SAVE.runs} runs · best score ${SAVE.best}.`;
}
function applyQuality() { if (SAVE.quality === 'auto') { Q.auto = true; Q.bad = 0; Q.acc = Q.frames = 0; setQuality(0); } else { Q.auto = false; setQuality(SAVE.quality); } }
function startGame() {
  Snd.init(); if (screen) openScreen(null); closeConfirm(false); resetGame();
  for (let i = 0; i < SAVE.up.start; i++) { G.level++; G.xpNext = xpFor(G.level); G.pending++; }      // Head Start: free levels at the gate
  setState('playing'); showBanner('WAVE 1', 'Steel yourself'); Snd.wave();
}
function finishRun(died) {
  G.score += Math.floor(G.time) * 3;
  const earned = runEmbers(), isBest = G.score > SAVE.best, prevBest = SAVE.best;
  SAVE.embers += earned; SAVE.totalEmbers += earned; SAVE.runs++; if (isBest) SAVE.best = G.score;
  SAVE.bestLevel = Math.max(SAVE.bestLevel, G.level); SAVE.bestWave = Math.max(SAVE.bestWave, G.wave); const saved = persist();
  $('overTitle').textContent = died ? 'YOU HAVE FALLEN' : 'RUN ENDED';
  $('scoreBig').textContent = G.score; $('oTime').textContent = fmtTime(G.time); $('oKills').textContent = G.kills; $('oWave').textContent = G.wave; $('oLvl').textContent = G.level + (G.level >= MAX_LEVEL ? ' MAX' : '');
  $('earn').innerHTML = `<span class="em">+${emTxt(earned)}</span> embers earned<small>You now hold ${SAVE.embers} embers${saved ? '' : ' (could not be saved in this browser)'}</small>`;
  $('best').textContent = isBest ? '★ New best score ★' : 'Best: ' + prevBest;
  if (died) { burst(P.x, 1, P.z, 70, 8, [1, 0.5, 0.15], 1.1, 0.5); burst(P.x, 1, P.z, 40, 5, [0.7, 0.8, 1], 0.9, 0.4); }
  updateHud(); setState('over'); if (died) Snd.over();
}
function gameOver() { finishRun(true); }
function togglePause() { if (state === 'playing') setState('paused'); else if (state === 'paused') setState('playing'); }
addEventListener('keydown', e => {
  const k = e.code, tag = e.target && e.target.tagName, onCtl = tag === 'BUTTON' || tag === 'INPUT';
  if (/^Arrow|Space/.test(k) && !onCtl) e.preventDefault();
  if (e.repeat) return; keys[k] = true; Snd.init();
  if ($('confirm').classList.contains('on')) { if (k === 'Escape') closeConfirm(false); return; }
  if (screen) { if (k === 'Escape') { openScreen(null); Snd.ui(); } return; }
  if (k === 'Enter' || k === 'Space') { if (state === 'title' || state === 'over') { if (!onCtl) startGame(); } else if (k === 'Space') tryDash(); }
  else if (k === 'KeyR' && state === 'over') startGame();
  else if (k === 'KeyP' || k === 'Escape') togglePause();
  else if (k === 'KeyM') { SAVE.muted = Snd.muted = !Snd.muted; persist(); if (state !== 'title') showBanner('', Snd.muted ? 'Sound off' : 'Sound on'); }
  else if (k === 'KeyG') { Q.auto = false; setQuality((Q.level + 1) % 4); SAVE.quality = Q.level; persist(); showBanner('', 'Graphics: ' + Q.names[Q.level]); }
  else if (state === 'levelup' && /^(Digit|Numpad)[123]$/.test(k)) chooseUpgrade(+k.slice(-1) - 1);
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (state === 'playing') setState('paused'); });
const onClick = (id, fn) => $(id).addEventListener('click', e => { Snd.init(); fn(e); });
onClick('startBtn', startGame); onClick('restartBtn', startGame);
onClick('armoryBtn', () => { Snd.ui(); openScreen('armory'); }); onClick('howBtn', () => { Snd.ui(); openScreen('how'); }); onClick('settingsBtn', () => { Snd.ui(); openScreen('settings'); });
onClick('overArmBtn', () => { Snd.ui(); openScreen('armory', 'up'); }); onClick('overMenuBtn', () => { Snd.ui(); resetGame(); setState('title'); });
onClick('resumeBtn', togglePause); onClick('pauseSetBtn', () => { Snd.ui(); openScreen('settings'); });
onClick('endRunBtn', () => askConfirm(`End this run now? You keep the ${runEmbers()} embers earned so far.`, 'End run', () => finishRun(false)));
onClick('confirmYes', () => closeConfirm(true)); onClick('confirmNo', () => closeConfirm(false));
for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => { Snd.ui(); openScreen(null); });
onClick('armTabs', e => { const b = e.target.closest('button'); if (b) { armTab = b.dataset.tab; Snd.ui(); renderArmory(); } });
onClick('armBody', e => {
  const b = e.target.closest('button'); if (!b || b.disabled) return;
  if (b.dataset.buy) { const u = META.find(x => x.id === b.dataset.buy), r = SAVE.up[u.id], cost = metaCost(u, r); if (r >= u.max || SAVE.embers < cost) { Snd.deny(); return; } SAVE.embers -= cost; SAVE.up[u.id] = r + 1; persist(); Snd.buy(); toast(`${u.name} · rank ${r + 1} of ${u.max}`); }
  else if (b.dataset.unlock) { const k = KNIGHT[b.dataset.unlock]; if (SAVE.knights.includes(k.id) || SAVE.embers < k.cost) { Snd.deny(); return; } SAVE.embers -= k.cost; SAVE.knights.push(k.id); SAVE.knight = k.id; persist(); Snd.buy(); toast(`${k.name} unlocked and selected`); if (state === 'title') resetGame(); }
  else if (b.dataset.pick) { SAVE.knight = b.dataset.pick; persist(); Snd.ui(); if (state === 'title') resetGame(); }
  renderArmory();
});
$('vol').addEventListener('input', () => { SAVE.vol = clamp(+$('vol').value / 100, 0, 1); Snd.setVol(SAVE.vol); $('volTxt').textContent = Math.round(SAVE.vol * 100) + '%'; persist(); });
$('vol').addEventListener('change', () => { Snd.init(); Snd.gem(); });
onClick('muteSeg', e => { const b = e.target.closest('button'); if (!b) return; SAVE.muted = Snd.muted = b.dataset.mute === '1'; persist(); Snd.ui(); renderSettings(); });
onClick('qualSeg', e => { const b = e.target.closest('button'); if (!b) return; SAVE.quality = b.dataset.q === 'auto' ? 'auto' : +b.dataset.q; persist(); applyQuality(); Snd.ui(); renderSettings(); });
onClick('resetBtn', () => askConfirm('Erase all embers, permanent upgrades, unlocked knights and records? This cannot be undone.', 'Erase everything', () => {
  const keep = { vol: SAVE.vol, muted: SAVE.muted, quality: SAVE.quality };
  try { localStorage.removeItem(SAVE_KEY); localStorage.removeItem('emberArenaBest'); } catch (e) { /* storage unavailable */ }
  SAVE = Object.assign(loadSave(), keep); persist(); toast('Progress erased'); renderSettings(); if (state === 'title') { resetGame(); refreshTitle(); } else recalc();
}));
$('cards').addEventListener('click', e => { const c = e.target.closest('.card'); if (c) chooseUpgrade(+c.dataset.i); });
$('cards').addEventListener('keydown', e => { if (e.code === 'Enter') { const c = e.target.closest('.card'); if (c) { e.stopPropagation(); chooseUpgrade(+c.dataset.i); } } });
$('lvTree').addEventListener('click', e => { const n = e.target.closest('.node.offered'); if (n) chooseUpgrade(levelChoices.findIndex(s => s.id === n.dataset.skill)); });

/* =====================================================================
   Quality scaling (keeps 60 fps on weaker GPUs)
   ===================================================================== */
const Q = { level: 0, auto: !params.has('q'), names: ['High', 'Medium', 'Low', 'Potato'], acc: 0, frames: 0, bad: 0, tick: 0, force: 2, perFrame: 4 };
/* All four braziers cast shadows at every level, so the light set (and therefore every compiled shader) never changes:
   lower levels only trade resolution and how often each shadow cube is refreshed.
     High   4 x 512 every frame, up to 1.5x pixel ratio      Medium  4 x 512 every frame, 1x
     Low    4 x 512, two refreshed per frame, 0.85x            Potato  4 x 256, two per frame, 0.7x   */
function setQuality(l) {
  Q.level = l;
  const pr = [Math.min(devicePixelRatio || 1, 1.5), 1, 0.85, 0.7][l], size = [512, 512, 512, 256][l];
  Q.perFrame = [4, 4, 2, 2][l];
  renderer.setPixelRatio(pr); resize();
  for (const t of torchLights) if (t.L.shadow.mapSize.x !== size) { t.L.shadow.mapSize.set(size, size); if (t.L.shadow.map) { t.L.shadow.map.dispose(); t.L.shadow.map = null; } Q.force = 2; }
}
function scheduleShadows() {
  Q.tick++;
  torchLights.forEach((t, i) => { t.L.shadow.needsUpdate = Q.force > 0 || Q.perFrame >= 4 || (i & 1) === (Q.tick & 1); });
  if (Q.force > 0) Q.force--;
}
/* Auto quality: only steps down after ~8 s continuously under 40 fps, and never below Low by itself. */
function watchPerf(dt) {
  if (!Q.auto || Q.level >= 2 || state !== 'playing') return;
  Q.acc += dt; Q.frames++;
  if (Q.acc >= 2) { const fps = Q.frames / Q.acc; Q.acc = Q.frames = 0; if (fps < 40) { if (++Q.bad >= 4) { Q.bad = 0; setQuality(Q.level + 1); } } else Q.bad = 0; }
}
function resize() {
  const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  ptMat.uniforms.uScale.value = h * renderer.getPixelRatio() * 0.9;
}
addEventListener('resize', resize);

/* =====================================================================
   Main loop
   ===================================================================== */
let last = performance.now(), fpsAcc = 0, fpsN = 0, simNow = 0, moonBaked = false;
const SHOW_FPS = params.has('fps');
function frame(t) {
  requestAnimationFrame(frame);
  const raw = (t - last) / 1000; last = t; const dt = Math.min(0.05, Math.max(0, raw));
  fpsAcc += raw; fpsN++; if (fpsAcc >= 0.5) { G.fps = fpsN / fpsAcc; if (SHOW_FPS) $('fps').textContent = Math.round(G.fps) + ' fps'; fpsAcc = fpsN = 0; }
  if (state === 'playing') { update(dt); watchPerf(raw); }
  if (state !== 'paused') { if (state !== 'levelup') simNow += dt; updateParticles(dt); updateFx(dt); }   // the level-up blast keeps playing behind the menu
  syncScene(state === 'paused' || state === 'levelup' ? 0 : dt, simNow);
  updateCamera(dt, t / 1000);
  if (state !== 'title') { updateHud(); updateFloatText(state === 'playing' ? dt : 0); }
  scheduleShadows();
  if (!moonBaked) { moonBaked = true; knight.visible = false; moon.shadow.needsUpdate = true; for (const m of fxAll) m.visible = true; patchMesh.count = 1; iceMesh.count = 1; zapGeo.setDrawRange(0, 2); }   // one-off bake of the static moon shadow
  renderer.render(scene, camera);
}
Snd.vol = SAVE.vol; Snd.muted = SAVE.muted;
resetGame();
if (params.has('q')) setQuality(clamp(+params.get('q') | 0, 0, 3)); else applyQuality();
refreshTitle();
// test / debug hook
window.__ember = { SKILLS, META, KNIGHTS, MAX_LEVEL, xpFor, runEmbers, meteors, patches, zaps, ringFx, save: () => SAVE, skill: id => applySkill(SKILL[id]), dash: tryDash, finish: finishRun, openScreen, recalc, unlockable, ARENA, dbg, camera, torchLights, moon, knight, TYPES, scene, step: update, G, P, enemies, bolts, orbs, gems, potions, Q, renderer, start: startGame, state: () => state, hurt: d => hurtPlayer(d, 0, 0), xp: gainXp, spawn: spawnEnemy, choose: i => chooseUpgrade(i, true), drop: dropPotion };
requestAnimationFrame(frame);
})();

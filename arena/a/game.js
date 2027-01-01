/* Ember Arena — a 3D top-down arena survivor.
 * Plain script (no build step). Three.js is vendored in vendor/three.min.js as window.THREE.
 * All textures are generated procedurally on <canvas> at startup. */
(() => {
'use strict';
const T = window.THREE;

// ---------------------------------------------------------------- constants
const ARENA = 28;            // half-size of the walkable courtyard
const WALL_H = 4.2;
const MAX_ENEMIES = 260;      // hard instance-buffer size; the live cap grows per wave (enemyCap)
const enemyCap = w => Math.min(MAX_ENEMIES, 80 + w * 14);
const archerCap = w => Math.min(18, 5 + Math.floor(w * 1.5)); // stops late waves turning into an arrow storm
const bruteCap = w => Math.min(24, 4 + w * 2);
const MAX_BOLTS = 160;
const MAX_ARROWS = 120;
const ARROW_CAP = 40;         // live arrows on screen at once
const MAX_GEMS = 500;
const MAX_PARTICLES = 1400;
const WAVE_TIME = 30;
const PILLARS = [[-13, -13], [13, -13], [-13, 13], [13, 13]];
const PILLAR_R = 1.15;

// ---------------------------------------------------------------- utils
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) { // value noise
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
function fbm(x, y, oct = 4) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, y * f); f *= 2; a *= 0.5; } return s; }
// Periodic (tileable) value noise on a 256x256 lattice table, so generated textures have no seams.
const NTAB = new Float32Array(256 * 256);
for (let i = 0; i < NTAB.length; i++) NTAB[i] = hash2(i & 255, (i >> 8) + 0.5);
function pnoise(x, y, P) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % P) + P) % P, y0 = ((yi % P) + P) % P, x1 = (x0 + 1) % P, y1 = (y0 + 1) % P;
  const a = NTAB[y0 * 256 + x0], b = NTAB[y0 * 256 + x1], c = NTAB[y1 * 256 + x0], d = NTAB[y1 * 256 + x1];
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// tileable fbm over a texture of size S with `cells` lattice cells per tile
function pfbm(px, py, S, cells, oct = 4, off = 0) {
  let s = 0, a = 0.5, f = 1, x = px / S * cells, y = py / S * cells;
  for (let i = 0; i < oct; i++) { s += a * pnoise(x * f + off * 17, y * f + off * 31, Math.min(256, cells * f)); f *= 2; a *= 0.5; }
  return s / (1 - Math.pow(0.5, oct));
}

// ---------------------------------------------------------------- renderer / scene
const container = document.getElementById('game');
const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;
renderer.outputColorSpace = T.SRGBColorSpace;
container.appendChild(renderer.domElement);

const scene = new T.Scene();
scene.fog = new T.FogExp2(0x0b0d1c, 0.012);
const camera = new T.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.5, 900);
const CAM_OFF = new T.Vector3(0, 16, 12);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  particleMat.uniforms.scale.value = window.innerHeight * renderer.getPixelRatio() * 0.5;
});

// ---------------------------------------------------------------- procedural textures
function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d', { willReadFrequently: true }); return c; }

// Build a normal map from a greyscale height canvas (Sobel).
function normalFromHeight(hc, strength) {
  const w = hc.width, h = hc.height;
  const src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h), octx = out.getContext('2d');
  const img = octx.createImageData(w, h), d = img.data;
  const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
    const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
    const len = Math.hypot(dx, dy, 1);
    const i = (y * w + x) * 4;
    d[i] = (-dx / len * 0.5 + 0.5) * 255; d[i + 1] = (dy / len * 0.5 + 0.5) * 255; d[i + 2] = (1 / len * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  octx.putImageData(img, 0, 0);
  return out;
}
function texFrom(canvas, repX, repY, srgb = true) {
  const t = new T.CanvasTexture(canvas);
  t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(repX, repY);
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  if (srgb) t.colorSpace = T.SRGBColorSpace;
  return t;
}

// Flagstone floor (1024px): rows of random height, slabs of random width (some split in two), per-slab
// tone / hue / tilt, tileable grime + moss, ~70 cracks drawn wrapped so the tile has no seams.
function genFloor() {
  const S = 1024, col = makeCanvas(S, S), hei = makeCanvas(S, S);
  const c = col.getContext('2d'), h = hei.getContext('2d');
  c.fillStyle = '#221e1a'; c.fillRect(0, 0, S, S);
  h.fillStyle = '#000'; h.fillRect(0, 0, S, S);
  const HUES = [[1.0, 0.98, 0.95], [1.06, 0.98, 0.86], [0.93, 0.96, 1.02], [1.04, 0.92, 0.84], [0.98, 1.0, 0.93]];
  const slab = (x, y, w, hh, seed) => {
    const g = 5, tone = 0.42 + hash2(seed, 3.1) * 0.24, hu = HUES[Math.floor(hash2(seed, 7.7) * HUES.length)];
    const tilt = (hash2(seed, 5.3) - 0.5) * 60;
    for (const ox of [-S, 0, S]) {
      const rx = x + ox + g, ry = y + g, rw = w - g * 2, rh = hh - g * 2;
      if (rx > S || rx + rw < 0) continue;
      c.fillStyle = `rgb(${tone * 235 * hu[0] | 0},${tone * 225 * hu[1] | 0},${tone * 212 * hu[2] | 0})`;
      roundRect(c, rx, ry, rw, rh, 6 + hash2(seed, 1) * 8); c.fill();
      const gr = h.createLinearGradient(rx, ry, rx + rw, ry + rh);
      gr.addColorStop(0, `rgb(${200 + tilt | 0},${200 + tilt | 0},${200 + tilt | 0})`); gr.addColorStop(1, `rgb(${200 - tilt | 0},${200 - tilt | 0},${200 - tilt | 0})`);
      h.fillStyle = '#b8b8b8'; roundRect(h, rx, ry, rw, rh, 9); h.fill();
      h.fillStyle = gr; roundRect(h, rx + 7, ry + 7, rw - 14, rh - 14, 9); h.fill();
    }
  };
  let y0 = 0, r = 0, seed = 1;
  while (y0 < S) {
    let rh = [112, 128, 144, 160, 176, 208][Math.floor(hash2(r, 91) * 6)];
    const rem = S - y0;
    if (rem - rh < 100) rh = rem <= 240 ? rem : rem - 120;
    const widths = []; let sum = 0;
    while (sum < S) { const w = 88 + Math.floor(hash2(r * 13 + widths.length, 17) * 150); widths.push(w); sum += w; }
    widths[widths.length - 1] -= sum - S;
    if (widths[widths.length - 1] < 64) { const l = widths.pop(); widths[widths.length - 1] += l; }
    let x = Math.floor(hash2(r, 44) * S);
    for (const w of widths) {
      seed++;
      if (w > 150 && hash2(seed, 9) < 0.22) { // split into two stacked half slabs
        const h1 = Math.floor(rh * (0.4 + hash2(seed, 2) * 0.2));
        slab(x, y0, w, h1, seed); slab(x, y0 + h1, w, rh - h1, seed + 500);
      } else if (w > 170 && hash2(seed, 4) < 0.3) { // or side by side
        const w1 = Math.floor(w * (0.35 + hash2(seed, 6) * 0.3));
        slab(x, y0, w1, rh, seed); slab(x + w1, y0, w - w1, rh, seed + 700);
      } else slab(x, y0, w, rh, seed);
      x = (x + w) % S;
    }
    y0 += rh; r++;
  }
  // per-pixel tileable grime, pitting and moss
  const id = c.getImageData(0, 0, S, S), d = id.data;
  const hid = h.getImageData(0, 0, S, S), hd = hid.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    const n = pfbm(x, y, S, 16, 4), fine = hash2(x, y), blot = pfbm(x, y, S, 6, 4, 3);
    const k = 0.66 + n * 0.5 + fine * 0.1 - Math.max(0, blot - 0.62) * 0.9;
    const moss = Math.max(0, pfbm(x, y, S, 8, 4, 7) - 0.64) * 2.4 * (hd[i] < 190 ? 1.6 : 0.6);
    d[i] = clamp(d[i] * k * (1 - moss * 0.55), 0, 255);
    d[i + 1] = clamp(d[i + 1] * k * (1 + moss * 0.2), 0, 255);
    d[i + 2] = clamp(d[i + 2] * k * (1 - moss * 0.45), 0, 255);
    if (hd[i] > 100) { const hv = hd[i] * (0.8 + n * 0.28 + fine * 0.06); hd[i] = hd[i + 1] = hd[i + 2] = clamp(hv, 0, 255); }
  }
  c.putImageData(id, 0, 0); h.putImageData(hid, 0, 0);
  // cracks (drawn at every wrap offset so they continue across tile edges)
  for (let k = 0; k < 70; k++) {
    const pts = []; let x = hash2(k, 1) * S, y = hash2(k, 2) * S, a = hash2(k, 3) * 6.28;
    const steps = 4 + Math.floor(hash2(k, 4) * 9), len = 6 + hash2(k, 5) * 9;
    pts.push([x, y]);
    for (let s = 0; s < steps; s++) { a += (hash2(k, s + 10) - 0.5) * 1.5; x += Math.cos(a) * len; y += Math.sin(a) * len; pts.push([x, y]); }
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      c.strokeStyle = 'rgba(12,9,7,0.7)'; h.strokeStyle = '#3a3a3a'; c.lineWidth = h.lineWidth = 1 + hash2(k, 6) * 1.2;
      c.beginPath(); h.beginPath();
      pts.forEach(([px, py], j) => { j ? (c.lineTo(px + ox, py + oy), h.lineTo(px + ox, py + oy)) : (c.moveTo(px + ox, py + oy), h.moveTo(px + ox, py + oy)); });
      c.stroke(); h.stroke();
    }
  }
  const rough = makeCanvas(S, S), rc = rough.getContext('2d');
  rc.drawImage(hei, 0, 0); rc.globalCompositeOperation = 'difference'; rc.fillStyle = '#fff'; rc.fillRect(0, 0, S, S);
  rc.globalCompositeOperation = 'source-over'; rc.fillStyle = 'rgba(200,200,200,0.72)'; rc.fillRect(0, 0, S, S);
  return { map: col, normal: normalFromHeight(hei, 5), rough };
}
function roundRect(c, x, y, w, h, r) {
  c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
// Large-scale tileable grime used by the floor shader at two world scales that don't line up with the slab tile.
function genMacro() {
  const S = 256, cv = makeCanvas(S, S), c = cv.getContext('2d'), id = c.createImageData(S, S), d = id.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const v = clamp((pfbm(x, y, S, 4, 5, 11) - 0.5) * 1.8 + 0.5, 0, 1) * 255, i = (y * S + x) * 4;
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  c.putImageData(id, 0, 0);
  const t = new T.CanvasTexture(cv); t.wrapS = t.wrapT = T.RepeatWrapping; return t;
}
// Ashlar wall (512px per 4 world units = 128 px/unit): 8 courses of randomly sized grey-brown blocks.
function genWall() {
  const S = 512, col = makeCanvas(S, S), hei = makeCanvas(S, S);
  const c = col.getContext('2d'), h = hei.getContext('2d');
  c.fillStyle = '#231e19'; c.fillRect(0, 0, S, S); h.fillStyle = '#000'; h.fillRect(0, 0, S, S);
  const rows = 8, bh = S / rows;
  let seed = 0;
  for (let r = 0; r < rows; r++) {
    const widths = []; let sum = 0;
    while (sum < S) { const w = [80, 96, 112, 128, 144, 176][Math.floor(hash2(r * 7 + widths.length, 33) * 6)]; widths.push(w); sum += w; }
    widths[widths.length - 1] -= sum - S;
    if (widths[widths.length - 1] < 48) { const l = widths.pop(); widths[widths.length - 1] += l; }
    let x = Math.floor(hash2(r, 71) * S);
    for (const w of widths) {
      seed++;
      const t = 0.42 + hash2(seed, 20) * 0.22, warm = hash2(seed, 21);
      const cr = t * (228 + warm * 22), cg = t * (218 + warm * 4), cb = t * (204 - warm * 22);
      for (const ox of [-S, 0, S]) {
        const y = r * bh, rx = x + ox;
        if (rx > S || rx + w < 0) continue;
        c.fillStyle = `rgb(${cr | 0},${cg | 0},${cb | 0})`; roundRect(c, rx + 3, y + 3, w - 6, bh - 6, 4); c.fill();
        h.fillStyle = '#b0b0b0'; roundRect(h, rx + 3, y + 3, w - 6, bh - 6, 5); h.fill();
        h.fillStyle = '#f0f0f0'; roundRect(h, rx + 8, y + 8, w - 16, bh - 16, 6); h.fill();
      }
      x = (x + w) % S;
    }
  }
  const id = c.getImageData(0, 0, S, S), d = id.data, hid = h.getImageData(0, 0, S, S), hd = hid.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4, n = pfbm(x, y, S, 16, 4), chip = pfbm(x, y, S, 32, 3, 5);
    const k = 0.72 + n * 0.45 + hash2(x, y) * 0.1 - Math.max(0, pfbm(x, y, S, 4, 4, 2) - 0.6) * 0.8;
    d[i] *= k; d[i + 1] *= k; d[i + 2] *= k;
    if (hd[i] > 100) { const v = hd[i] * (0.78 + chip * 0.3); hd[i] = hd[i + 1] = hd[i + 2] = clamp(v, 0, 255); }
  }
  c.putImageData(id, 0, 0); h.putImageData(hid, 0, 0);
  return { map: col, normal: normalFromHeight(hei, 4) };
}
// Slate shingles for the tower roofs.
function genRoof() {
  const S = 256, col = makeCanvas(S, S), hei = makeCanvas(S, S), c = col.getContext('2d'), h = hei.getContext('2d');
  c.fillStyle = '#140f0e'; c.fillRect(0, 0, S, S); h.fillStyle = '#000'; h.fillRect(0, 0, S, S);
  const rows = 8, rh = S / rows, tw = S / 8;
  for (let r = rows - 1; r >= 0; r--) for (let i = -1; i <= 8; i++) {
    const x = i * tw + (r % 2) * tw / 2, y = r * rh, t = 0.3 + hash2(i + 3, r) * 0.16;
    c.fillStyle = `rgb(${t * 200 | 0},${t * 120 | 0},${t * 105 | 0})`;
    roundRect(c, x + 1, y - rh * 0.35, tw - 2, rh * 1.3, 10); c.fill();
    const g = h.createLinearGradient(0, y - rh * 0.35, 0, y + rh * 0.95);
    g.addColorStop(0, '#444'); g.addColorStop(1, '#fff');
    h.fillStyle = g; roundRect(h, x + 1, y - rh * 0.35, tw - 2, rh * 1.3, 10); h.fill();
  }
  const id = c.getImageData(0, 0, S, S), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const k = 0.8 + hash2(i, 1) * 0.25; d[i] *= k; d[i + 1] *= k; d[i + 2] *= k; }
  c.putImageData(id, 0, 0);
  return { map: col, normal: normalFromHeight(hei, 3) };
}
// Small tileable detail maps (light greyscale, multiplied with vertex colours) for the knight and enemies.
function genDetail(kind) {
  const S = 256, col = makeCanvas(S, S), c = col.getContext('2d'), id = c.createImageData(S, S), d = id.data;
  const hgt = new Float32Array(S * S);
  // voronoi cell centres for scales
  const cells = 10, cx = [], cy = [];
  for (let j = 0; j < cells; j++) for (let i = 0; i < cells; i++) { cx.push((i + 0.15 + hash2(i, j) * 0.7) * S / cells); cy.push((j + 0.15 + hash2(j, i + 9) * 0.7) * S / cells); }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const n = pfbm(x, y, S, 16, 4, kind.length), f = hash2(x * 1.3, y * 0.7);
    let v, ht;
    if (kind === 'metal') { // brushed steel with dents and scratches
      const streak = pnoise(x / S * 4, y / S * 96, 96);
      v = 0.82 + streak * 0.12 + n * 0.08 - f * 0.05; ht = 0.5 + n * 0.5;
    } else if (kind === 'scale') { // overlapping scales (voronoi edges)
      let d1 = 1e9, d2 = 1e9;
      const gi = Math.floor(x / S * cells), gj = Math.floor(y / S * cells);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = (gi + di + cells) % cells, jj = (gj + dj + cells) % cells, k = jj * cells + ii;
        const px = cx[k] + (gi + di - ii) * S / cells, py = cy[k] + (gj + dj - jj) * S / cells;
        const dd = Math.hypot(x - px, y - py); if (dd < d1) { d2 = d1; d1 = dd; } else if (dd < d2) d2 = dd;
      }
      const edge = clamp((d2 - d1) / 6, 0, 1);
      v = 0.62 + edge * 0.3 + n * 0.12; ht = edge * 0.8 + n * 0.2;
    } else if (kind === 'rock') { // craggy stone
      const cr = Math.abs(pfbm(x, y, S, 8, 4, 4) - 0.5) < 0.025 ? 0.55 : 1;
      v = (0.6 + n * 0.5) * cr; ht = n * cr;
    } else { // 'cloth': woven robe / bone grain
      const weave = (Math.sin(x * 0.9) * Math.sin(y * 0.9)) * 0.5 + 0.5;
      v = 0.72 + weave * 0.14 + n * 0.16; ht = weave * 0.6 + n * 0.4;
    }
    const i = (y * S + x) * 4; d[i] = d[i + 1] = d[i + 2] = clamp(v, 0, 1) * 255; d[i + 3] = 255; hgt[y * S + x] = ht;
  }
  c.putImageData(id, 0, 0);
  const hc = makeCanvas(S, S), hctx = hc.getContext('2d'), hid = hctx.createImageData(S, S);
  for (let i = 0; i < S * S; i++) { const v = clamp(hgt[i], 0, 1) * 255; hid.data[i * 4] = hid.data[i * 4 + 1] = hid.data[i * 4 + 2] = v; hid.data[i * 4 + 3] = 255; }
  hctx.putImageData(hid, 0, 0);
  return { map: texFrom(col, 1, 1), normal: texFrom(normalFromHeight(hc, kind === 'metal' ? 1.5 : 3), 1, 1, false) };
}
// Soft radial sprite for flames / glows / particles
function genGlow(inner, outer) {
  const S = 128, cv = makeCanvas(S, S), c = cv.getContext('2d');
  const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, inner); g.addColorStop(0.35, outer); g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t;
}
function genFlame() {
  const W = 64, H = 128, cv = makeCanvas(W, H), c = cv.getContext('2d');
  const g = c.createRadialGradient(W / 2, H * 0.72, 2, W / 2, H * 0.6, H * 0.55);
  g.addColorStop(0, 'rgba(255,255,220,1)'); g.addColorStop(0.2, 'rgba(255,200,80,0.95)');
  g.addColorStop(0.5, 'rgba(255,90,10,0.6)'); g.addColorStop(1, 'rgba(120,10,0,0)');
  c.fillStyle = g; c.beginPath(); c.moveTo(W / 2, 4);
  c.bezierCurveTo(W * 0.95, H * 0.45, W * 0.95, H * 0.95, W / 2, H * 0.97);
  c.bezierCurveTo(W * 0.05, H * 0.95, W * 0.05, H * 0.45, W / 2, 4); c.fill();
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t;
}
// Rune circle decal for the courtyard centre
function genRune() {
  const S = 512, cv = makeCanvas(S, S), c = cv.getContext('2d'), m = S / 2;
  c.strokeStyle = 'rgba(255,140,40,0.9)'; c.fillStyle = 'rgba(255,140,40,0.9)';
  c.lineWidth = 6; c.beginPath(); c.arc(m, m, 240, 0, 7); c.stroke();
  c.lineWidth = 3; c.beginPath(); c.arc(m, m, 215, 0, 7); c.stroke();
  c.beginPath(); c.arc(m, m, 120, 0, 7); c.stroke();
  c.lineWidth = 4; c.beginPath();
  for (let i = 0; i <= 5; i++) { const a = -Math.PI / 2 + i * 4 * Math.PI / 5; const x = m + Math.cos(a) * 205, y = m + Math.sin(a) * 205; i ? c.lineTo(x, y) : c.moveTo(x, y); }
  c.stroke();
  c.font = 'bold 26px serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  const glyphs = 'ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃᛇᛈᛉᛊᛏᛒᛖᛗᛚᛜᛞᛟ';
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * Math.PI * 2; c.save(); c.translate(m + Math.cos(a) * 228, m + Math.sin(a) * 228); c.rotate(a + Math.PI / 2);
    c.fillText(glyphs[i], 0, 0); c.restore();
  }
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t;
}

// ---------------------------------------------------------------- geometry helper: merge coloured parts
const _m4 = new T.Matrix4(), _q = new T.Quaternion(), _e = new T.Euler(), _v = new T.Vector3(), _s = new T.Vector3();
function P(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return { geo, color, m: new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(sx, sy, sz)) };
}
// Merge parts into one vertex-coloured geometry. Every part also gets UVs scaled to world size
// (`texWorld` units per texture repeat): 'box' = per-face planar projection (default), 'cyl' = wrapped
// around the part's vertical axis (towers, pillars), 'geo' = the geometry's own UVs times p.rep.
function merge(parts, texWorld = 4) {
  const pos = [], nor = [], col = [], uvs = [];
  const cc = new T.Color(), ctr = new T.Vector3(), TAU = Math.PI * 2;
  for (const p of parts) {
    const g = (p.geo.index ? p.geo.toNonIndexed() : p.geo.clone());
    g.applyMatrix4(p.m);
    const pa = g.attributes.position.array, na = g.attributes.normal.array, ga = g.attributes.uv ? g.attributes.uv.array : null;
    cc.set(p.color);
    ctr.setFromMatrixPosition(p.m);
    const mode = p.uv || 'box';
    let reps = 1;
    if (mode === 'cyl') { let R = 0; for (let i = 0; i < pa.length; i += 3) R = Math.max(R, Math.hypot(pa[i] - ctr.x, pa[i + 2] - ctr.z)); reps = Math.max(1, Math.round(TAU * R / texWorld)); }
    for (let i = 0; i < pa.length; i++) { pos.push(pa[i]); nor.push(na[i]); }
    for (let i = 0; i < pa.length / 3; i++) col.push(cc.r, cc.g, cc.b);
    for (let t = 0; t < pa.length; t += 9) { // per triangle so a face never straddles two projections
      const fx = Math.abs(na[t] + na[t + 3] + na[t + 6]), fy = Math.abs(na[t + 1] + na[t + 4] + na[t + 7]), fz = Math.abs(na[t + 2] + na[t + 5] + na[t + 8]);
      if (mode === 'geo' && ga) {
        for (let k = 0; k < 3; k++) { const j = (t / 3 + k) * 2; uvs.push(ga[j] * p.rep[0], ga[j + 1] * p.rep[1]); }
      } else if (mode === 'cyl' && fy < 2.1) {
        const an = [0, 1, 2].map(k => Math.atan2(pa[t + k * 3 + 2] - ctr.z, pa[t + k * 3] - ctr.x));
        if (Math.max(...an) - Math.min(...an) > Math.PI) for (let k = 0; k < 3; k++) if (an[k] < 0) an[k] += TAU;
        for (let k = 0; k < 3; k++) uvs.push(an[k] / TAU * reps, pa[t + k * 3 + 1] / texWorld);
      } else {
        for (let k = 0; k < 3; k++) {
          const x = pa[t + k * 3], y = pa[t + k * 3 + 1], z = pa[t + k * 3 + 2];
          if (fx >= fy && fx >= fz) uvs.push(z / texWorld, y / texWorld);
          else if (fy >= fz) uvs.push(x / texWorld, z / texWorld);
          else uvs.push(x / texWorld, y / texWorld);
        }
      }
    }
  }
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new T.Float32BufferAttribute(col, 3));
  out.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  out.computeBoundingSphere();
  return out;
}
const withUV = (p, uv, rep) => Object.assign(p, { uv, rep });
const G = {
  box: new T.BoxGeometry(1, 1, 1), sph: new T.SphereGeometry(0.5, 14, 10), sphLo: new T.SphereGeometry(0.5, 8, 6),
  cyl: new T.CylinderGeometry(0.5, 0.5, 1, 12), cone: new T.ConeGeometry(0.5, 1, 10), cone4: new T.ConeGeometry(0.5, 1, 4),
  torusHalf: new T.TorusGeometry(0.5, 0.05, 6, 16, Math.PI), oct: new T.OctahedronGeometry(0.5, 0),
};

// ---------------------------------------------------------------- sky: gradient dome + stars + moon
{
  const skyMat = new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new T.Color(0x02030a) }, mid: { value: new T.Color(0x0d1236) }, hor: { value: new T.Color(0x2a1a2e) } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 hor; varying vec3 vDir;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
      void main(){
        float y = clamp(vDir.y, -0.2, 1.0);
        vec3 c = mix(hor, mid, smoothstep(-0.05, 0.35, y));
        c = mix(c, top, smoothstep(0.35, 1.0, y));
        // procedural stars
        vec3 p = vDir * 220.0; vec3 cell = floor(p); float r = h(cell);
        vec3 f = fract(p) - 0.5;
        float star = step(0.985, r) * smoothstep(0.18, 0.0, length(f)) * smoothstep(0.0, 0.25, y);
        c += vec3(0.9,0.92,1.0) * star * (0.5 + 0.5*h(cell+1.7));
        // faint milky band
        float band = exp(-pow(dot(vDir, normalize(vec3(0.6,0.35,-0.7)))*5.0, 2.0));
        c += vec3(0.05,0.05,0.09) * band * smoothstep(0.0,0.4,y);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new T.Mesh(new T.SphereGeometry(500, 32, 16), skyMat);
  sky.renderOrder = -10; scene.add(sky);
  const moon = new T.Sprite(new T.SpriteMaterial({ map: genGlow('rgba(255,255,240,1)', 'rgba(170,190,255,0.35)'), fog: false, depthWrite: false, blending: T.AdditiveBlending }));
  moon.position.set(-160, 190, -330); moon.scale.set(90, 90, 1); scene.add(moon);
  const disc = new T.Mesh(new T.CircleGeometry(9, 32), new T.MeshBasicMaterial({ color: 0xf4f1e0, fog: false }));
  disc.position.copy(moon.position); disc.lookAt(0, 0, 0); scene.add(disc);
}

// ---------------------------------------------------------------- lights
// Brighter night: a stronger moon-blue / ember-brown hemisphere and a wider lantern around the knight so
// characters read clearly against the floor (reviewer: playfield was ~RGB(29,16,23)).
scene.add(new T.HemisphereLight(0x7a82b4, 0x3c2a1a, 1.25));
const lantern = new T.PointLight(0xffc98c, 18, 14, 1.25); // follows the player, no shadow (cheap)
scene.add(lantern);
const moonLight = new T.DirectionalLight(0x9fb2ff, 0.75);
moonLight.position.set(-20, 40, -30); scene.add(moonLight);

// Wall sconces: 20 small fires. Instead of 20 real point lights (too slow in a forward renderer) the wall,
// floor and stone shaders add an analytic flickering warm pool of light around each one (see patchLit).
const SCONCES = [];
for (let i = -ARENA + 7; i <= ARENA - 7 + 0.01; i += 10.5)
  for (const [x, z, rx, rz] of [[i, -ARENA + 0.25, 0, 1], [i, ARENA - 0.25, 0, -1], [-ARENA + 0.25, i, 1, 0], [ARENA - 0.25, i, -1, 0]])
    SCONCES.push({ x, z, rx, rz, fx: x + rx * 0.45, fy: 3.2, fz: z + rz * 0.45 });
const LIGHTU = {
  uTime: { value: 0 }, uSconceI: { value: 3.2 },
  uSconces: { value: SCONCES.map(s => new T.Vector3(s.fx, s.fy, s.fz)) },
  uMacro: { value: genMacro() },
};
function patchLit(mat, key, macro = false, bounce = false) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = LIGHTU.uTime; sh.uniforms.uSconceI = LIGHTU.uSconceI; sh.uniforms.uSconces = LIGHTU.uSconces;
    if (macro) sh.uniforms.uMacro = LIGHTU.uMacro;
    sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = `varying vec3 vWP; uniform float uTime; uniform float uSconceI; uniform vec3 uSconces[${SCONCES.length}];
${macro ? 'uniform sampler2D uMacro;' : ''}
${bounce ? `vec3 brazierBounce(vec3 wp, vec3 wn) { // warm light bounced up from the bright floor around each brazier
  float acc = 0.0;
  ${PILLARS.map(([x, z]) => `{ float d = length(wp.xz - vec2(${x.toFixed(1)}, ${z.toFixed(1)})); float a = clamp(1.0 - d / 5.0, 0.0, 1.0); acc += a * a * (0.65 - 0.45 * wn.y); }`).join('\n  ')}
  return acc * vec3(1.0, 0.5, 0.22) * 0.9;
}` : ''}
vec3 sconceLight(vec3 wp, vec3 wn) {
  float acc = 0.0;
  for (int i = 0; i < ${SCONCES.length}; i++) {
    vec3 L = uSconces[i] - wp; float d2 = dot(L, L);
    if (d2 > 56.0) continue;
    float d = sqrt(d2), fi = float(i);
    float att = pow(1.0 - d / 7.5, 2.0);
    float fl = 0.86 + 0.08 * sin(uTime * 7.1 + fi * 2.3) + 0.05 * sin(uTime * 12.7 + fi * 5.1) + 0.03 * sin(uTime * 23.3 + fi);
    acc += att * max(dot(wn, L / d), 0.0) * fl;
  }
  return acc * vec3(1.0, 0.5, 0.2) * uSconceI;
}
` + sh.fragmentShader
      .replace('#include <map_fragment>', '#include <map_fragment>\n' + (macro ? `
  { // second, larger-scale grime layer in world space: breaks up the visible repeat of the slab tile
    float m1 = texture2D(uMacro, vWP.xz / 23.0).r, m2 = texture2D(uMacro, vWP.xz / 61.0 + 0.37).r;
    diffuseColor.rgb *= mix(0.72, 1.22, m1) * mix(0.82, 1.14, m2);
    diffuseColor.rgb *= mix(vec3(1.0), vec3(1.04, 0.98, 0.9), m2);
  }` : ''))
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz); totalEmissiveRadiance += diffuseColor.rgb * (sconceLight(vWP, wn)${bounce ? ' + brazierBounce(vWP, wn)' : ''}); }`);
  };
  mat.customProgramCacheKey = () => 'lit-' + key;
  return mat;
}

// ---------------------------------------------------------------- arena
const floorTex = genFloor(), wallTex = genWall(), roofTex = genRoof();
const FLOOR_REP = 6; // one 1024px tile per 10 world units
const stoneMat = patchLit(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, map: texFrom(wallTex.map, 1, 1), normalMap: texFrom(wallTex.normal, 1, 1, false) }), 'stone', false, true);
{
  const floor = new T.Mesh(new T.PlaneGeometry(ARENA * 2 + 4, ARENA * 2 + 4), patchLit(new T.MeshStandardMaterial({
    map: texFrom(floorTex.map, FLOOR_REP, FLOOR_REP), normalMap: texFrom(floorTex.normal, FLOOR_REP, FLOOR_REP, false), roughnessMap: texFrom(floorTex.rough, FLOOR_REP, FLOOR_REP, false),
    roughness: 1, metalness: 0, normalScale: new T.Vector2(1.1, 1.1),
  }), 'floor', true));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  // outer ground beyond the walls
  const outer = new T.Mesh(new T.PlaneGeometry(400, 400), new T.MeshLambertMaterial({ color: 0x0c0d10 }));
  outer.rotation.x = -Math.PI / 2; outer.position.y = -0.02; scene.add(outer);
  // rune circle
  const rune = new T.Mesh(new T.PlaneGeometry(14, 14), new T.MeshBasicMaterial({ map: genRune(), transparent: true, opacity: 0.35, blending: T.AdditiveBlending, depthWrite: false }));
  rune.rotation.x = -Math.PI / 2; rune.position.y = 0.02; scene.add(rune); window._rune = rune;

  // walls: textured boxes. UVs are scaled per face to world size (4 units per texture repeat) using the
  // correct axes for each face, so the top faces of the long east/west walls are no longer stretched.
  const wallMat = patchLit(new T.MeshStandardMaterial({ map: texFrom(wallTex.map, 1, 1), normalMap: texFrom(wallTex.normal, 1, 1, false), roughness: 0.93 }), 'wall');
  const T2 = 1.6, L = ARENA * 2 + T2 * 2;
  const mkWall = (w, d, x, z) => {
    const g = new T.BoxGeometry(w, WALL_H, d);
    const uv = g.attributes.uv, n = g.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
      // BoxGeometry: ±Y faces map u→x (w), v→z (d); ±X faces u→z (d), v→y; ±Z faces u→x (w), v→y
      const su = nx > 0.5 ? d : w, sv = ny > 0.5 ? d : WALL_H;
      uv.setXY(i, uv.getX(i) * su / 4, uv.getY(i) * sv / 4);
    }
    const m = new T.Mesh(g, wallMat); m.position.set(x, WALL_H / 2, z); m.castShadow = true; m.receiveShadow = true; scene.add(m);
  };
  mkWall(L, T2, 0, -ARENA - T2 / 2); mkWall(L, T2, 0, ARENA + T2 / 2);
  mkWall(T2, ARENA * 2, -ARENA - T2 / 2, 0); mkWall(T2, ARENA * 2, ARENA + T2 / 2, 0);
  // merlons + corner towers: same stone texture and normal map, UVs projected at world scale
  const merl = [], roofs = [];
  for (let i = -ARENA; i <= ARENA; i += 2.4) {
    const c = [0x9a8f7f, 0x8f8576, 0xa39888][Math.floor(hash2(i, 3) * 3)];
    merl.push(P(G.box, c, i, WALL_H + 0.45, -ARENA - T2 / 2, 0, 0, 0, 1.2, 0.9, T2));
    merl.push(P(G.box, c, i, WALL_H + 0.45, ARENA + T2 / 2, 0, 0, 0, 1.2, 0.9, T2));
    merl.push(P(G.box, c, -ARENA - T2 / 2, WALL_H + 0.45, i, 0, 0, 0, T2, 0.9, 1.2));
    merl.push(P(G.box, c, ARENA + T2 / 2, WALL_H + 0.45, i, 0, 0, 0, T2, 0.9, 1.2));
  }
  const cyl24 = new T.CylinderGeometry(0.5, 0.5, 1, 24), cone24 = new T.ConeGeometry(0.5, 1, 24, 1, true);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const tx = x * (ARENA + 0.8), tz = z * (ARENA + 0.8);
    merl.push(withUV(P(cyl24, 0x968b7b, tx, WALL_H * 0.75, tz, 0, 0, 0, 4.2, WALL_H * 1.5, 4.2), 'cyl'));
    merl.push(withUV(P(cyl24, 0x8a8071, tx, WALL_H * 1.5 + 0.1, tz, 0, 0, 0, 4.8, 0.3, 4.8), 'cyl')); // corbel ring
    const slant = Math.hypot(2.5, 2.6);
    roofs.push(withUV(P(cone24, 0xffffff, tx, WALL_H * 1.5 + 1.5, tz, 0, 0, 0, 5, 2.6, 5), 'geo', [8, Math.round(slant / 1.2)]));
  }
  const mm = new T.Mesh(merge(merl, 4), stoneMat);
  mm.castShadow = true; mm.receiveShadow = true; scene.add(mm);
  const roofMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, map: texFrom(roofTex.map, 1, 1), normalMap: texFrom(roofTex.normal, 1, 1, false), side: T.DoubleSide });
  const rf = new T.Mesh(merge(roofs), roofMat); rf.castShadow = true; scene.add(rf);

  // rubble & debris scattered near walls (static, merged, stone textured)
  const rub = [];
  for (let i = 0; i < 70; i++) {
    const side = i % 4, t = rand(-ARENA + 2, ARENA - 2), off = rand(0.4, 1.6);
    const x = side === 0 ? t : side === 1 ? t : side === 2 ? -ARENA + off : ARENA - off;
    const z = side === 0 ? -ARENA + off : side === 1 ? ARENA - off : t;
    const s = rand(0.15, 0.5);
    rub.push(P(G.oct, [0x8d8273, 0x9a8e7c, 0x7a7063][i % 3], x, s * 0.3, z, rand(0, 3), rand(0, 3), rand(0, 3), s, s * 0.7, s));
  }
  const rm = new T.Mesh(merge(rub, 1.5), stoneMat);
  rm.castShadow = true; rm.receiveShadow = true; scene.add(rm);
}

// ---------------------------------------------------------------- torches (pillar braziers with shadow-casting point lights) + wall sconces
const flameTex = genFlame(), glowTex = genGlow('rgba(255,220,150,1)', 'rgba(255,110,20,0.35)');
const ironTex = genDetail('metal');
const torches = [];
const TORCH_Y = 6.4; // light sits well above the cap so the pillar no longer throws an 8x8 dark square around itself
{
  const cyl24 = new T.CylinderGeometry(0.5, 0.5, 1, 24);
  const shaft = [], caps = [];
  for (const [x, z] of PILLARS) {
    shaft.push(P(G.box, 0x9c9181, x, 0.25, z, 0, 0, 0, 2.6, 0.5, 2.6));
    shaft.push(withUV(P(cyl24, 0xa89d8c, x, 1.6, z, 0, 0, 0, 1.9, 2.4, 1.9), 'cyl'));
    shaft.push(withUV(P(cyl24, 0x958a7a, x, 0.62, z, 0, 0, 0, 2.15, 0.25, 2.15), 'cyl')); // base moulding
    caps.push(P(G.box, 0x6a6157, x, 2.95, z, 0, 0, 0, 2.3, 0.35, 2.3));
  }
  const pm = new T.Mesh(merge(shaft, 4), stoneMat); pm.castShadow = true; pm.receiveShadow = true; scene.add(pm);
  // the cap receives light and shadow but does not cast (it sat right under the light and blacked out the ground)
  const cm = new T.Mesh(merge(caps, 4), stoneMat); cm.castShadow = false; cm.receiveShadow = true; scene.add(cm);
  // iron brazier bowls: lit, textured metal (were unlit black MeshBasic); glowing coals are emissive
  const bowlParts = [], coalParts = [];
  for (const [x, z] of PILLARS) {
    bowlParts.push(P(new T.CylinderGeometry(0.75, 0.35, 0.5, 16, 1, true), 0x5a4a3c, x, 3.37, z));
    bowlParts.push(P(new T.TorusGeometry(0.75, 0.06, 6, 20), 0x7a6450, x, 3.62, z, Math.PI / 2));
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; bowlParts.push(P(G.box, 0x4a3c30, x + Math.cos(a) * 0.5, 3.2, z + Math.sin(a) * 0.5, 0, -a, 0, 0.08, 0.5, 0.08)); } // legs
    coalParts.push(P(G.sphLo, 0xffffff, x, 3.52, z, 0, 0, 0, 1.25, 0.32, 1.25));
  }
  const bowlMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.5, map: ironTex.map, normalMap: ironTex.normal, side: T.DoubleSide, emissive: 0x3a1204, emissiveIntensity: 0.6 });
  const bm = new T.Mesh(merge(bowlParts, 0.6), bowlMat); bm.receiveShadow = true; scene.add(bm);
  const coalMat = new T.MeshStandardMaterial({ color: 0x2a0d04, emissive: 0xff5a12, emissiveIntensity: 1.6, roughness: 1, map: genDetail('rock').map });
  const coals = new T.Mesh(merge(coalParts, 0.5), coalMat); scene.add(coals);

  for (const [x, z] of PILLARS) {
    const light = new T.PointLight(0xff8a3a, 75, 34, 1.8);
    light.position.set(x, TORCH_Y, z);
    light.castShadow = true;
    light.shadow.mapSize.set(512, 512);
    light.shadow.camera.near = 0.4; light.shadow.camera.far = 34;
    light.shadow.bias = -0.004; light.shadow.normalBias = 0.03;
    light.shadow.camera.layers.enable(1); // layer 1 = cheap enemy shadow proxies (invisible to the main camera)
    light.shadow.autoUpdate = false;        // updated on a round-robin budget (see updateShadowBudget)
    light.shadow.needsUpdate = true;
    scene.add(light);
    const flames = [];
    for (let i = 0; i < 3; i++) {
      const f = new T.Sprite(new T.SpriteMaterial({ map: flameTex, blending: T.AdditiveBlending, depthWrite: false, color: i ? 0xffa040 : 0xffffff }));
      f.position.set(x + rand(-0.15, 0.15), 4.1, z + rand(-0.15, 0.15)); f.scale.set(1.2, 2, 1); scene.add(f); flames.push(f);
    }
    const glow = new T.Sprite(new T.SpriteMaterial({ map: glowTex, blending: T.AdditiveBlending, depthWrite: false, opacity: 0.55 }));
    glow.position.set(x, 4.0, z); glow.scale.set(6, 6, 1); scene.add(glow);
    torches.push({ light, flames, glow, x, z, base: 75, seed: hash2(x, z) * 100 });
  }
  // wall sconces: iron brackets + flame sprites; their light on wall and floor comes from patchLit
  const brParts = [];
  for (const s of SCONCES) {
    const { x, z, rx, rz } = s;
    brParts.push(P(G.box, 0x4a3a2c, x + rx * 0.2, 2.5, z + rz * 0.2, 0, 0, 0, rx ? 0.5 : 0.18, 0.18, rz ? 0.5 : 0.18));
    brParts.push(P(G.cyl, 0x6a5038, x + rx * 0.45, 2.75, z + rz * 0.45, 0, 0, 0, 0.18, 0.5, 0.18));
  }
  const brm = new T.Mesh(merge(brParts, 0.6), new T.MeshStandardMaterial({ vertexColors: true, map: ironTex.map, normalMap: ironTex.normal, roughness: 0.6, metalness: 0.4, emissive: 0x401505, emissiveIntensity: 0.8 }));
  scene.add(brm);
  for (const s of SCONCES) {
    const f = new T.Sprite(new T.SpriteMaterial({ map: flameTex, blending: T.AdditiveBlending, depthWrite: false }));
    f.position.set(s.fx, s.fy, s.fz); f.scale.set(0.6, 1.0, 1); scene.add(f);
    const g = new T.Sprite(new T.SpriteMaterial({ map: glowTex, blending: T.AdditiveBlending, depthWrite: false, opacity: 0.4 }));
    g.position.set(s.fx, s.fy - 0.1, s.fz); g.scale.set(3.2, 3.2, 1); scene.add(g);
    torches.push({ light: null, flames: [f], glow: g, x: s.fx, z: s.fz, base: 0, seed: hash2(s.fx, s.fz) * 100, small: true });
  }
}
// Shadow budget: how many of the 4 cube maps are re-rendered per frame (round-robin). Changing it never
// toggles castShadow, so no shader recompiles. ?q=0|1|2 forces low / medium / high, otherwise auto.
const SHADOW_BUDGETS = [1, 2, 4];
const qParam = new URLSearchParams(location.search).get('q');
let shadowQ = qParam !== null && /^[012]$/.test(qParam) ? +qParam : 2, shadowQLocked = qParam !== null && /^[012]$/.test(qParam), shadowRR = 0;
function updateShadowBudget() {
  const lights = torches.filter(t => t.light).map(t => t.light), n = SHADOW_BUDGETS[shadowQ];
  for (let k = 0; k < n; k++) lights[(shadowRR + k) % lights.length].shadow.needsUpdate = true;
  shadowRR = (shadowRR + n) % lights.length;
}

// ---------------------------------------------------------------- particles (single Points draw call)
const particleMat = new T.ShaderMaterial({
  transparent: true, depthWrite: false, blending: T.AdditiveBlending,
  uniforms: { scale: { value: window.innerHeight * renderer.getPixelRatio() * 0.5 }, tex: { value: genGlow('rgba(255,255,255,1)', 'rgba(255,255,255,0.35)') } },
  vertexShader: `attribute float size; attribute vec4 pcolor; varying vec4 vColor; uniform float scale;
    void main(){ vColor = pcolor; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform sampler2D tex; varying vec4 vColor;
    void main(){ vec4 t = texture2D(tex, gl_PointCoord); gl_FragColor = vec4(vColor.rgb * t.a * vColor.a, t.a * vColor.a); }`,
});
const pPos = new Float32Array(MAX_PARTICLES * 3), pCol = new Float32Array(MAX_PARTICLES * 4), pSize = new Float32Array(MAX_PARTICLES);
const pVel = new Float32Array(MAX_PARTICLES * 3), pLife = new Float32Array(MAX_PARTICLES), pMax = new Float32Array(MAX_PARTICLES), pBase = new Float32Array(MAX_PARTICLES), pGrav = new Float32Array(MAX_PARTICLES);
const pGeo = new T.BufferGeometry();
pGeo.setAttribute('position', new T.BufferAttribute(pPos, 3).setUsage(T.DynamicDrawUsage));
pGeo.setAttribute('pcolor', new T.BufferAttribute(pCol, 4).setUsage(T.DynamicDrawUsage));
pGeo.setAttribute('size', new T.BufferAttribute(pSize, 1).setUsage(T.DynamicDrawUsage));
const points = new T.Points(pGeo, particleMat); points.frustumCulled = false; scene.add(points);
let pCursor = 0;
function emit(x, y, z, vx, vy, vz, r, g, b, size, life, grav = 0) {
  if (lowFx && Math.random() < 0.4) return; // Quality: Low thins out particles
  const i = pCursor; pCursor = (pCursor + 1) % MAX_PARTICLES;
  pPos[i * 3] = x; pPos[i * 3 + 1] = y; pPos[i * 3 + 2] = z;
  pVel[i * 3] = vx; pVel[i * 3 + 1] = vy; pVel[i * 3 + 2] = vz;
  pCol[i * 4] = r; pCol[i * 4 + 1] = g; pCol[i * 4 + 2] = b; pCol[i * 4 + 3] = 1;
  pSize[i] = size; pBase[i] = size; pLife[i] = life; pMax[i] = life; pGrav[i] = grav;
}
function burst(x, y, z, n, r, g, b, speed = 4, size = 0.5, life = 0.6, grav = -6) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283, u = Math.random() * 2 - 1, s = speed * (0.4 + Math.random() * 0.8), q = Math.sqrt(1 - u * u);
    emit(x, y, z, Math.cos(a) * q * s, Math.abs(u) * s * 0.9 + 1, Math.sin(a) * q * s, r, g, b, size * rand(0.6, 1.2), life * rand(0.6, 1.2), grav);
  }
}
function updateParticles(dt) {
  for (let i = 0; i < MAX_PARTICLES; i++) {
    if (pLife[i] <= 0) { if (pSize[i] !== 0) pSize[i] = 0; continue; }
    pLife[i] -= dt;
    const k = Math.max(0, pLife[i] / pMax[i]);
    pVel[i * 3 + 1] += pGrav[i] * dt;
    pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt; pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    if (pPos[i * 3 + 1] < 0.05) { pPos[i * 3 + 1] = 0.05; pVel[i * 3 + 1] *= -0.3; pVel[i * 3] *= 0.7; pVel[i * 3 + 2] *= 0.7; }
    pCol[i * 4 + 3] = k;
    pSize[i] = pBase[i] * (0.4 + 0.6 * k);
  }
  pGeo.attributes.position.needsUpdate = true; pGeo.attributes.pcolor.needsUpdate = true; pGeo.attributes.size.needsUpdate = true;
}

// ---------------------------------------------------------------- the knight
// Fresnel rim light + optional self-illumination, injected into Standard / Lambert materials.
function addRim(mat, color, strength, key, selfLit = 0) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uRim = { value: new T.Color(color) };
    sh.fragmentShader = 'uniform vec3 uRim;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { float rim = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
    totalEmissiveRadiance += uRim * pow(rim, 2.6) * ${strength.toFixed(3)};
    ${selfLit ? `totalEmissiveRadiance += diffuseColor.rgb * ${selfLit.toFixed(3)};` : ''} }`);
  };
  mat.customProgramCacheKey = () => 'rim-' + key;
  return mat;
}
const knightTex = genDetail('metal');
const knight = new T.Group();
// Four knights share one rig: palette-swapped bodies + their own weapon mesh (only the chosen one is visible).
const KNIGHT_LOOK = {
  ember: { steel: 0xa4aab4, dark: 0x575d68, red: 0xb0201c, gold: 0xd9a441, leather: 0x5a3a22, shield: 0x1d3f8a, plume: 0xb0201c, rim: 0xffd9a0, scale: 1.35 },
  lancer: { steel: 0xb9c6d6, dark: 0x4a5a70, red: 0x1f4fa8, gold: 0xdfe8f0, leather: 0x3a3f4a, shield: 0xe8eef5, plume: 0x8fd4ff, rim: 0xbfe6ff, scale: 1.35 },
  warden: { steel: 0x6a635a, dark: 0x3a3530, red: 0x4a2a18, gold: 0xe07a20, leather: 0x2e2018, shield: 0x5a2a10, plume: 0xff7a1a, rim: 0xffb070, scale: 1.55 },
  hexer: { steel: 0x8a7f9a, dark: 0x3a2a4a, red: 0x6a2a8a, gold: 0xffb040, leather: 0x3a2030, shield: 0x2a1040, plume: 0xe07bff, rim: 0xf0c0ff, scale: 1.3 },
};
const knightBodies = {}, knightWeapons = {};
{
  const bodyGeo = c => merge([
    P(G.box, c.dark, -0.17, 0.27, 0, 0, 0, 0, 0.2, 0.54, 0.24),     // legs
    P(G.box, c.dark, 0.17, 0.27, 0, 0, 0, 0, 0.2, 0.54, 0.24),
    P(G.box, c.leather, -0.17, 0.05, 0.04, 0, 0, 0, 0.22, 0.1, 0.32),  // boots
    P(G.box, c.leather, 0.17, 0.05, 0.04, 0, 0, 0, 0.22, 0.1, 0.32),
    P(G.cyl, c.steel, 0, 0.82, 0, 0, 0, 0, 0.62, 0.6, 0.46),           // chest
    P(G.box, c.red, 0, 0.72, 0.2, 0, 0, 0, 0.42, 0.62, 0.06),          // tabard
    P(G.box, c.gold, 0, 0.82, 0.235, 0, 0, 0, 0.08, 0.34, 0.02),       // cross
    P(G.box, c.gold, 0, 0.9, 0.236, 0, 0, 0, 0.26, 0.07, 0.02),
    P(G.box, c.leather, 0, 0.55, 0, 0, 0, 0, 0.64, 0.08, 0.48),        // belt
    P(G.sph, c.steel, -0.38, 1.05, 0, 0, 0, 0, 0.3, 0.24, 0.3),        // pauldrons
    P(G.sph, c.steel, 0.38, 1.05, 0, 0, 0, 0, 0.3, 0.24, 0.3),
    P(G.cyl, c.steel, -0.4, 0.78, 0, 0, 0, 0, 0.14, 0.45, 0.14),       // arms
    P(G.cyl, c.steel, 0.4, 0.78, 0, 0, 0, 0, 0.14, 0.45, 0.14),
    P(G.cyl, c.steel, 0, 1.35, 0, 0, 0, 0, 0.42, 0.42, 0.42),          // helmet
    P(G.sph, c.steel, 0, 1.56, 0, 0, 0, 0, 0.42, 0.22, 0.42),
    P(G.box, 0x111111, 0, 1.38, 0.2, 0, 0, 0, 0.3, 0.05, 0.04),      // visor slit
    P(G.box, 0x111111, 0, 1.3, 0.2, 0, 0, 0, 0.04, 0.16, 0.04),
    P(G.cone, c.plume, 0, 1.78, -0.05, -0.4, 0, 0, 0.14, 0.42, 0.14),   // plume
    P(G.box, c.shield, -0.52, 0.78, 0.08, 0, -0.25, 0, 0.08, 0.52, 0.42),  // shield
    P(G.box, c.gold, -0.565, 0.78, 0.08, 0, -0.25, 0, 0.02, 0.1, 0.36),
    P(G.box, c.gold, -0.565, 0.78, 0.08, 0, -0.25, 0, 0.02, 0.44, 0.08),
  ], 0.45);
  const weaponGeo = {
    ember: c => merge([ // sword
      P(G.box, 0xe8eef5, 0, 0.5, 0, 0, 0, 0, 0.07, 0.8, 0.02), P(G.box, c.gold, 0, 0.08, 0, 0, 0, 0, 0.28, 0.05, 0.06),
      P(G.cyl, c.leather, 0, -0.04, 0, 0, 0, 0, 0.05, 0.18, 0.05), P(G.sph, c.gold, 0, -0.15, 0, 0, 0, 0, 0.08, 0.08, 0.08)], 0.3),
    lancer: c => merge([ // javelin-spear
      P(G.cyl, 0x6a5a48, 0, 0.35, 0, 0, 0, 0, 0.045, 1.5, 0.045), P(G.cone4, 0xcfefff, 0, 1.2, 0, 0, 0, 0, 0.12, 0.34, 0.05),
      P(G.box, c.gold, 0, 1.0, 0, 0, 0, 0, 0.2, 0.04, 0.05)], 0.3),
    warden: c => merge([ // scythe
      P(G.cyl, 0x3a2a1c, 0, 0.4, 0, 0, 0, 0, 0.05, 1.6, 0.05),
      P(G.torusHalf, 0xffa040, 0.0, 1.12, 0.22, Math.PI / 2, 0, Math.PI / 2, 1.0, 1.0, 2.6),
      P(G.box, c.gold, 0, 1.12, 0, 0, 0, 0, 0.1, 0.1, 0.1)], 0.3),
    hexer: c => merge([ // staff + orb
      P(G.cyl, 0x4a2a3a, 0, 0.4, 0, 0, 0, 0, 0.05, 1.5, 0.05), P(G.sph, 0xffc060, 0, 1.22, 0, 0, 0, 0, 0.22, 0.22, 0.22),
      P(G.torusHalf, c.gold, 0, 1.18, 0, 0, 0, 0, 0.5, 0.5, 0.5), P(G.torusHalf, c.gold, 0, 1.18, 0, 0, Math.PI, 0, 0.5, 0.5, 0.5)], 0.3),
  };
  const sword = new T.Group();
  for (const k in KNIGHT_LOOK) {
    const c = KNIGHT_LOOK[k];
    // brushed-steel detail map + normal map; lower metalness so the armour isn't black without an env map,
    // plus a warm rim light so the knight always reads against the floor
    const bm = new T.Mesh(bodyGeo(c), addRim(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.28, map: knightTex.map, normalMap: knightTex.normal, normalScale: new T.Vector2(0.6, 0.6) }), c.rim, 0.55, 'knight-' + k));
    bm.castShadow = true; bm.visible = k === 'ember'; knight.add(bm); knightBodies[k] = bm;
    const sm = new T.Mesh(weaponGeo[k](c), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.5, emissive: k === 'lancer' ? 0x1a4a7a : k === 'hexer' ? 0x7a3a10 : 0x7a2400, map: knightTex.map }));
    sm.castShadow = false; sm.visible = k === 'ember'; sword.add(sm); knightWeapons[k] = sm; // too thin to matter in the shadow maps
  }
  sword.position.set(0.44, 0.62, 0.1); sword.rotation.x = 0.9;
  knight.add(sword); knight.userData.sword = sword;
  knight.scale.setScalar(1.35);
  scene.add(knight);
}
function setKnightLook(id) {
  for (const k in knightBodies) { knightBodies[k].visible = k === id; knightWeapons[k].visible = k === id; }
  knight.scale.setScalar(KNIGHT_LOOK[id].scale);
}
const selectRing = new T.Mesh(new T.RingGeometry(0.62, 0.78, 32), new T.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.6, blending: T.AdditiveBlending, depthWrite: false }));
selectRing.rotation.x = -Math.PI / 2; selectRing.position.y = 0.03; scene.add(selectRing);
// aura (Cinder Ring skill)
const auraTex = (() => {
  const S = 256, cv = makeCanvas(S, S), c = cv.getContext('2d'), m = S / 2;
  const g = c.createRadialGradient(m, m, m * 0.55, m, m, m);
  g.addColorStop(0, 'rgba(255,80,0,0)'); g.addColorStop(0.75, 'rgba(255,120,20,0.35)'); g.addColorStop(0.93, 'rgba(255,200,90,0.9)'); g.addColorStop(1, 'rgba(255,80,0,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  c.strokeStyle = 'rgba(255,220,140,0.7)'; c.lineWidth = 3;
  for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; c.beginPath(); c.arc(m + Math.cos(a) * m * 0.82, m + Math.sin(a) * m * 0.82, 8, 0, 7); c.stroke(); }
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t;
})();
const aura = new T.Mesh(new T.PlaneGeometry(2, 2), new T.MeshBasicMaterial({ map: auraTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
aura.rotation.x = -Math.PI / 2; aura.position.y = 0.05; aura.visible = false; scene.add(aura);

// ---------------------------------------------------------------- enemy types (instanced, one draw call per type)
const ETYPES = {
  imp: {
    name: 'Imp', hp: 13, speed: 4.8, r: 0.42, dmg: 6, xp: 1, knock: 1.0, potion: 0.02, score: 10, y: 0.0, scale: 1,
    geo: merge([
      P(G.sph, 0xc42b1a, 0, 0.55, 0, 0, 0, 0, 0.6, 0.62, 0.55),
      P(G.sph, 0xd8401f, 0, 0.98, 0.05, 0, 0, 0, 0.44, 0.4, 0.42),
      P(G.cone, 0x2a1208, -0.14, 1.22, 0.02, 0, 0, 0.5, 0.08, 0.26, 0.08),
      P(G.cone, 0x2a1208, 0.14, 1.22, 0.02, 0, 0, -0.5, 0.08, 0.26, 0.08),
      P(G.sph, 0xfff25a, -0.09, 1.02, 0.22, 0, 0, 0, 0.09, 0.07, 0.05),
      P(G.sph, 0xfff25a, 0.09, 1.02, 0.22, 0, 0, 0, 0.09, 0.07, 0.05),
      P(G.cone, 0x7a1a10, -0.35, 0.7, -0.1, 0, 0, 1.2, 0.3, 0.4, 0.05),  // wings
      P(G.cone, 0x7a1a10, 0.35, 0.7, -0.1, 0, 0, -1.2, 0.3, 0.4, 0.05),
      P(G.cyl, 0x8a1f12, -0.13, 0.15, 0, 0, 0, 0, 0.1, 0.3, 0.1),
      P(G.cyl, 0x8a1f12, 0.13, 0.15, 0, 0, 0, 0, 0.1, 0.3, 0.1),
      P(G.cone, 0x5a140c, 0, 0.35, -0.38, -1.2, 0, 0, 0.06, 0.5, 0.06),   // tail
    ], 0.5), tex: 'scale', rim: 0xffa060, proxy: [0.38, 1.3],
  },
  brute: {
    name: 'Stone Brute', hp: 85, speed: 1.75, r: 0.95, dmg: 22, xp: 5, knock: 0.12, potion: 0.14, score: 40, y: 0, scale: 1,
    geo: merge([
      P(G.box, 0x6d675e, 0, 1.35, 0, 0.1, 0, 0, 1.5, 1.2, 1.0),     // torso
      P(G.box, 0x5a554d, 0, 0.75, 0, 0, 0, 0, 1.1, 0.5, 0.8),
      P(G.box, 0x7a746a, 0, 2.15, 0.15, 0, 0, 0, 0.62, 0.52, 0.6), // head
      P(G.box, 0xff7a1a, -0.13, 2.18, 0.46, 0, 0, 0, 0.12, 0.08, 0.02),
      P(G.box, 0xff7a1a, 0.13, 2.18, 0.46, 0, 0, 0, 0.12, 0.08, 0.02),
      P(G.box, 0xff5a10, 0, 1.4, 0.51, 0, 0, 0.7, 0.08, 0.7, 0.02),  // lava crack
      P(G.box, 0x625d55, -1.0, 1.3, 0.1, 0, 0, 0.15, 0.5, 1.3, 0.55), // arms
      P(G.box, 0x625d55, 1.0, 1.3, 0.1, 0, 0, -0.15, 0.5, 1.3, 0.55),
      P(G.box, 0x4f4a43, -1.08, 0.55, 0.15, 0, 0, 0, 0.62, 0.5, 0.62), // fists
      P(G.box, 0x4f4a43, 1.08, 0.55, 0.15, 0, 0, 0, 0.62, 0.5, 0.62),
      P(G.box, 0x57524a, -0.33, 0.28, 0, 0, 0, 0, 0.45, 0.56, 0.5), // legs
      P(G.box, 0x57524a, 0.33, 0.28, 0, 0, 0, 0, 0.45, 0.56, 0.5),
      P(G.oct, 0x8a8478, 0.55, 2.0, -0.2, 0.3, 0.5, 0, 0.5, 0.5, 0.5),  // boulder shoulder
    ], 0.8), tex: 'rock', rim: 0xff9040, proxy: [0.85, 2.45],
  },
  archer: {
    name: 'Skeleton Archer', hp: 20, speed: 2.9, r: 0.45, dmg: 6, xp: 2, knock: 0.7, potion: 0.03, score: 20, y: 0, scale: 1,
    shotDmg: 9, range: 15,
    geo: merge([
      P(G.cone, 0x7040a8, 0, 0.75, 0, 0, 0, 0, 0.8, 1.2, 0.8),       // robe (lighter violet so it no longer vanishes into the floor)
      P(G.cyl, 0xe8e2cf, 0, 1.3, 0, 0, 0, 0, 0.16, 0.5, 0.16),       // spine
      P(G.box, 0xe8e2cf, 0, 1.3, 0.05, 0, 0, 0, 0.42, 0.06, 0.16),   // ribs
      P(G.box, 0xe8e2cf, 0, 1.18, 0.05, 0, 0, 0, 0.36, 0.06, 0.16),
      P(G.sph, 0xf1ecdc, 0, 1.72, 0, 0, 0, 0, 0.36, 0.38, 0.36),     // skull
      P(G.sph, 0x140a1e, -0.08, 1.74, 0.15, 0, 0, 0, 0.1, 0.1, 0.06),
      P(G.sph, 0x140a1e, 0.08, 1.74, 0.15, 0, 0, 0, 0.1, 0.1, 0.06),
      P(G.cone, 0x5a3288, 0, 1.92, -0.04, -0.2, 0, 0, 0.5, 0.5, 0.5), // hood
      P(G.cyl, 0xe8e2cf, 0.26, 1.25, 0.22, 1.3, 0, 0, 0.07, 0.5, 0.07), // arm
      P(G.torusHalf, 0x6b4423, 0.28, 1.28, 0.45, 0, 0, -Math.PI / 2, 1.2, 1.2, 1.2), // bow
      P(G.box, 0xb9ff9a, 0.28, 1.28, 0.45, 0, 0, 0, 0.01, 1.15, 0.01),  // bowstring (faint green glow)
    ], 0.4), tex: 'cloth', rim: 0xb8ff9a, proxy: [0.4, 2.1],
  },
};
// Each type gets its own detail texture + normal map (scales / rock / cloth), a coloured rim light and a bit
// of self-illumination so foes read clearly against the floor. Enemies receive shadows; they cast them
// through cheap low-poly proxies on layer 1, which only the torch shadow cameras render.
const proxyMat = new T.MeshBasicMaterial({ colorWrite: false });
const proxyGeo = new T.CylinderGeometry(0.5, 0.35, 1, 7).translate(0, 0.5, 0);
const enemyProxy = new T.InstancedMesh(proxyGeo, proxyMat, MAX_ENEMIES);
enemyProxy.castShadow = true; enemyProxy.frustumCulled = false; enemyProxy.count = 0; enemyProxy.layers.set(1);
enemyProxy.instanceMatrix.setUsage(T.DynamicDrawUsage); scene.add(enemyProxy);
for (const k in ETYPES) {
  const t = ETYPES[k], dt = genDetail(t.tex);
  t.mat = addRim(new T.MeshLambertMaterial({ vertexColors: true, map: dt.map, normalMap: dt.normal, normalScale: new T.Vector2(0.8, 0.8) }), t.rim, 0.6, 'enemy-' + k, 0.2);
  t.mesh = new T.InstancedMesh(t.geo, t.mat, MAX_ENEMIES);
  t.mesh.castShadow = false; t.mesh.receiveShadow = true; t.mesh.frustumCulled = false; t.mesh.count = 0;
  t.mesh.setColorAt(0, new T.Color(1, 1, 1)); t.mesh.instanceColor.setUsage(T.DynamicDrawUsage);
  t.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(t.mesh);
}

// Telegraph decals for the Stone Brute's slam (ring) and charge (lane). Pooled meshes, one shader.
const teleMat = new T.ShaderMaterial({
  transparent: true, depthWrite: false, blending: T.AdditiveBlending,
  uniforms: { prog: { value: 0 }, kind: { value: 0 }, alpha: { value: 1 }, col: { value: new T.Color(1.0, 0.22, 0.05) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform float prog; uniform float kind; uniform float alpha; uniform vec3 col; varying vec2 vUv;
    void main(){
      float a;
      if (kind < 0.5) { float r = length(vUv - 0.5) * 2.0; if (r > 1.0) discard;
        a = smoothstep(0.88, 0.95, r) * (1.0 - smoothstep(0.97, 1.0, r)) + step(r, prog) * 0.32 + smoothstep(prog - 0.06, prog, r) * step(r, prog) * 0.5;
      } else { float e = min(vUv.x, 1.0 - vUv.x);
        a = (1.0 - smoothstep(0.0, 0.06, e)) * 0.9 + step(vUv.y, prog) * 0.3 + (1.0 - smoothstep(0.0, 0.04, abs(vUv.y - prog))) * 0.5; }
      gl_FragColor = vec4(col * a * alpha, a * alpha);
    }`,
});
const telePool = [];
function teleGet(kind, gold = false) { // red = enemy danger, gold = the player's own meteor target
  let m = telePool.find(o => !o.visible && o.userData.kind === kind);
  if (!m) {
    const g = kind === 0 ? new T.PlaneGeometry(2, 2) : new T.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    m = new T.Mesh(g, teleMat.clone()); m.userData.kind = kind; m.material.uniforms.kind.value = kind; m.renderOrder = 2;
    m.rotation.x = -Math.PI / 2; m.rotation.order = 'YXZ'; scene.add(m); telePool.push(m);
  }
  m.material.uniforms.col.value.setRGB(gold ? 1.0 : 1.0, gold ? 0.72 : 0.22, gold ? 0.15 : 0.05);
  m.material.uniforms.prog.value = 0;
  m.visible = true; return m;
}

// ---------------------------------------------------------------- projectiles, arrows, gems, potions
function mkInst(geo, mat, n) { const m = new T.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.count = 0; m.instanceMatrix.setUsage(T.DynamicDrawUsage); scene.add(m); return m; }
const boltMesh = mkInst(merge([P(G.oct, 0xfff0b0, 0, 0, 0, 0, 0, 0, 0.32, 0.22, 0.95), P(G.oct, 0xff6a10, 0, 0, -0.35, 0, 0, 0, 0.42, 0.18, 1.2)]),
  new T.MeshBasicMaterial({ vertexColors: true }), MAX_BOLTS);
const arrowMesh = mkInst(merge([P(G.cyl, 0xd8ffcf, 0, 0, 0, Math.PI / 2, 0, 0, 0.07, 0.9, 0.07), P(G.cone4, 0x9dff6a, 0, 0, 0.5, Math.PI / 2, 0, 0, 0.16, 0.25, 0.16), P(G.sphLo, 0x63ff3a, 0, 0, 0.1, 0, 0, 0, 0.35, 0.35, 0.8)]),
  new T.MeshBasicMaterial({ vertexColors: true }), MAX_ARROWS);
const gemMesh = mkInst(new T.OctahedronGeometry(0.22, 0), new T.MeshStandardMaterial({ color: 0xffffff, emissive: 0x3a8cff, emissiveIntensity: 0.9, roughness: 0.15, metalness: 0.2, flatShading: true }), MAX_GEMS);
gemMesh.setColorAt(0, new T.Color(1, 1, 1));
const GEM_COLORS = { 1: new T.Color(0x6fd6ff), 2: new T.Color(0x6cff8f), 5: new T.Color(0xd77bff), 20: new T.Color(0xffd34a) };
const potionGeo = merge([
  P(G.sph, 0xe0202a, 0, 0.32, 0, 0, 0, 0, 0.42, 0.42, 0.42),
  P(G.cyl, 0xe9e0d0, 0, 0.6, 0, 0, 0, 0, 0.14, 0.2, 0.14),
  P(G.cyl, 0x8a5a2b, 0, 0.73, 0, 0, 0, 0, 0.16, 0.08, 0.16),
]);
const potionMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0.1, emissive: 0x550008, transparent: true, opacity: 0.95 });
const potionGlowMat = new T.SpriteMaterial({ map: genGlow('rgba(255,120,120,1)', 'rgba(255,0,30,0.35)'), blending: T.AdditiveBlending, depthWrite: false, opacity: 0.7 });


// ---------------------------------------------------------------- skill / level-up effects (run 3)
// Expanding ground rings (level-up shockwave, Retribution, Inferno Nova, meteor impacts): pooled additive planes.
const ringTex = (() => {
  const S = 256, cv = makeCanvas(S, S), c = cv.getContext('2d'), m = S / 2;
  const g = c.createRadialGradient(m, m, 0, m, m, m);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.62, 'rgba(255,255,255,0.05)'); g.addColorStop(0.86, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.95, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t;
})();
const ringPool = [];
function ringFx(x, z, r0, r1, dur, color, y = 0.06, op = 1) {
  let o = ringPool.find(q => q.life <= 0);
  if (!o && ringPool.length >= 24) o = ringPool.reduce((a, q) => q.life < a.life ? q : a); // recycle the oldest
  if (!o) {
    const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), new T.MeshBasicMaterial({ map: ringTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
    mesh.rotation.x = -Math.PI / 2; mesh.renderOrder = 3; scene.add(mesh); o = { mesh, life: 0 }; ringPool.push(o);
  }
  Object.assign(o, { x, z, r0, r1, dur, life: dur, op, y }); o.mesh.material.color.set(color); o.mesh.visible = true;
  return o;
}
function updateRings(dt) {
  for (const o of ringPool) {
    if (o.life <= 0) { o.mesh.visible = false; continue; }
    o.life -= dt;
    const k = 1 - Math.max(0, o.life) / o.dur, e = 1 - (1 - k) * (1 - k);
    o.mesh.position.set(o.x, o.y, o.z); o.mesh.scale.setScalar(lerp(o.r0, o.r1, e));
    o.mesh.material.opacity = o.op * (1 - k * k);
  }
}
// vertical pillar of light (level-up, phoenix)
const pillarTex = (() => {
  const cv = makeCanvas(64, 256), c = cv.getContext('2d');
  const g = c.createLinearGradient(0, 256, 0, 0); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 256);
  const h = c.createLinearGradient(0, 0, 64, 0); h.addColorStop(0, 'rgba(0,0,0,1)'); h.addColorStop(0.5, 'rgba(0,0,0,0)'); h.addColorStop(1, 'rgba(0,0,0,1)');
  c.globalCompositeOperation = 'destination-out'; c.fillStyle = h; c.fillRect(0, 0, 64, 256);
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t;
})();
const lightPillar = new T.Mesh(new T.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0),
  new T.MeshBasicMaterial({ map: pillarTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, color: 0xffd27a }));
lightPillar.visible = false; lightPillar.renderOrder = 4; scene.add(lightPillar);
let pillarT = 0, pillarDur = 1;
function pillarFx(color, dur) { lightPillar.material.color.set(color); pillarT = pillarDur = dur; lightPillar.visible = true; }
function updatePillar(dt) {
  if (pillarT <= 0) { lightPillar.visible = false; return; }
  pillarT -= dt;
  const k = 1 - Math.max(0, pillarT) / pillarDur;
  lightPillar.position.set(player.x, 0, player.z);
  lightPillar.scale.set(0.5 + k * 1.6, 14 * Math.min(1, k * 4), 0.5 + k * 1.6);
  lightPillar.material.opacity = Math.min(1, (1 - k) * 2.2);
  lightPillar.rotation.y += dt * 2;
}
// Chain Lightning: jagged bolts built from instanced glowing segments (GL lines are 1 px wide, too thin to read)
const LSEG = 8, LBOLTS = 12;
const boltCore = mkInst(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial({ color: 0xfff6d0, transparent: true, blending: T.AdditiveBlending, depthWrite: false }), LSEG * LBOLTS);
const boltGlow = mkInst(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial({ color: 0xffa030, transparent: true, opacity: 0.35, blending: T.AdditiveBlending, depthWrite: false }), LSEG * LBOLTS);
const boltLines = [];
for (let i = 0; i < LBOLTS; i++) boltLines.push({ pts: new Float32Array((LSEG + 1) * 3), life: 0 });
function lightningFx(x1, z1, x2, z2) {
  const o = boltLines.find(b => b.life <= 0) || boltLines.reduce((a, b) => b.life < a.life ? b : a);
  const a = o.pts, len = Math.hypot(x2 - x1, z2 - z1) || 1, px = -(z2 - z1) / len, pz = (x2 - x1) / len;
  for (let i = 0; i <= LSEG; i++) {
    const t = i / LSEG, j = i === 0 || i === LSEG ? 0 : rand(-0.45, 0.45);
    a[i * 3] = lerp(x1, x2, t) + px * j; a[i * 3 + 1] = 1.0 + Math.sin(t * Math.PI) * 0.6 + rand(-0.15, 0.15); a[i * 3 + 2] = lerp(z1, z2, t) + pz * j;
  }
  o.life = 0.25;
  for (let i = 0; i < 6; i++) emit(x2, 1, z2, rand(-3, 3), rand(1, 4), rand(-3, 3), 1, 0.95, 0.6, 0.4, 0.35, -6);
}
const _la = new T.Vector3(), _lb = new T.Vector3();
function updateLightning(dt) {
  let n = 0;
  for (const o of boltLines) {
    if (o.life <= 0) continue;
    o.life -= dt; if (o.life <= 0) continue;
    const k = Math.min(1, o.life / 0.15), a = o.pts;
    for (let i = 0; i < LSEG; i++) {
      _la.set(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]); _lb.set(a[i * 3 + 3], a[i * 3 + 4], a[i * 3 + 5]);
      const L = _la.distanceTo(_lb); _pos.addVectors(_la, _lb).multiplyScalar(0.5);
      _mat.lookAt(_lb, _la, Y_AXIS); _quat.setFromRotationMatrix(_mat);
      _scl.set(0.09 * k, 0.09 * k, L + 0.05); boltCore.setMatrixAt(n, _mat.compose(_pos, _quat, _scl));
      _scl.set(0.34 * k, 0.34 * k, L + 0.1); boltGlow.setMatrixAt(n, _mat.compose(_pos, _quat, _scl));
      n++;
    }
  }
  boltCore.count = boltGlow.count = n; boltCore.instanceMatrix.needsUpdate = boltGlow.instanceMatrix.needsUpdate = true;
}
// Meteor Fall: falling rock + glow
const meteorGeo = merge([P(G.oct, 0x5a3020, 0, 0, 0, 0.3, 0.2, 0, 1, 1, 1), P(G.sph, 0xff8a20, 0, 0, 0, 0, 0, 0, 0.8, 0.8, 0.8)]);
const meteorMat = new T.MeshBasicMaterial({ vertexColors: true });
const meteorGlowMat = new T.SpriteMaterial({ map: genGlow('rgba(255,240,180,1)', 'rgba(255,110,10,0.5)'), blending: T.AdditiveBlending, depthWrite: false });
const meteorPool = [];
function meteorMesh() {
  let o = meteorPool.find(q => !q.used);
  if (!o) { const m = new T.Mesh(meteorGeo, meteorMat), g = new T.Sprite(meteorGlowMat); g.scale.set(4, 4, 1); scene.add(m); scene.add(g); o = { m, g }; meteorPool.push(o); }
  o.used = true; o.m.visible = o.g.visible = true; return o;
}
// Whirling Blades: orbiting blades (instanced, reuses the bolt geometry)
const orbitMesh = mkInst(merge([P(G.oct, 0xfff0b0, 0, 0, 0, 0, 0, 0, 0.42, 0.18, 1.25), P(G.oct, 0xff6a10, 0, 0, -0.35, 0, 0, 0, 0.55, 0.14, 1.5)]), new T.MeshBasicMaterial({ vertexColors: true }), 8);
// Ember Sprites: little fire spirits
const spriteMeshes = [];
for (let i = 0; i < 2; i++) {
  const core = new T.Mesh(new T.IcosahedronGeometry(0.3, 1), new T.MeshBasicMaterial({ color: 0xfff0c0 }));
  const glow = new T.Sprite(new T.SpriteMaterial({ map: genGlow('rgba(255,230,160,1)', 'rgba(255,90,0,0.45)'), blending: T.AdditiveBlending, depthWrite: false }));
  glow.scale.set(1.6, 1.6, 1); core.visible = glow.visible = false; scene.add(core); scene.add(glow); spriteMeshes.push({ core, glow });
}
// Ember Aegis: a shimmering shield shell around the knight
const shieldMesh = new T.Mesh(new T.IcosahedronGeometry(1.25, 1), new T.MeshBasicMaterial({ color: 0xff9a30, wireframe: true, transparent: true, opacity: 0.4, blending: T.AdditiveBlending, depthWrite: false }));
const shieldInner = new T.Mesh(new T.SphereGeometry(1.18, 20, 14), new T.MeshBasicMaterial({ color: 0xff8a20, transparent: true, opacity: 0.12, blending: T.AdditiveBlending, depthWrite: false }));
shieldMesh.add(shieldInner); shieldMesh.visible = false; scene.add(shieldMesh);
// Ash Warden scythe sweep: flat arc that flashes where the blade passes
const sweepTex = (() => { // bright at the blade's edge, fading towards the knight
  const S = 256, cv = makeCanvas(S, S), c = cv.getContext('2d'), m = S / 2;
  const g = c.createRadialGradient(m, m, 0, m, m, m);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.35, 'rgba(255,255,255,0.08)'); g.addColorStop(0.75, 'rgba(255,255,255,0.45)');
  g.addColorStop(0.93, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t;
})();
const sweepMat = new T.MeshBasicMaterial({ color: 0xffa040, map: sweepTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
const sweepPool = [];
function sweepFx(x, z, ang, arc, R) {
  let o = sweepPool.find(q => q.life <= 0);
  if (!o) { o = { mesh: new T.Mesh(new T.CircleGeometry(1, 40, 0, 1), sweepMat.clone()), life: 0, arc: -1 }; o.mesh.rotation.order = 'YXZ'; o.mesh.renderOrder = 3; scene.add(o.mesh); sweepPool.push(o); }
  if (Math.abs(o.arc - arc) > 0.01) { o.mesh.geometry.dispose(); o.mesh.geometry = new T.CircleGeometry(1, 40, -arc / 2, arc); o.arc = arc; }
  o.life = 0.3; o.mesh.visible = true; o.mesh.position.set(x, 0.35, z); o.mesh.scale.setScalar(R);
  o.mesh.rotation.set(-Math.PI / 2, ang - Math.PI / 2, 0); // circle's +x axis points along the attack direction
}
function updateSweeps(dt) { for (const o of sweepPool) { if (o.life > 0) { o.life -= dt; o.mesh.material.opacity = Math.min(1, o.life / 0.15); o.mesh.scale.multiplyScalar(1 + dt * 0.8); if (o.life <= 0) o.mesh.visible = false; } } }
// extra projectile kinds: javelins (Storm Lancer), hex orbs (Pyre Hexer), shards (Shatterburst), sparks (Ember Sprite)
const javMesh = mkInst(merge([P(G.cyl, 0xe8f6ff, 0, 0, 0, Math.PI / 2, 0, 0, 0.09, 1.5, 0.09), P(G.cone4, 0x8fd4ff, 0, 0, 0.85, Math.PI / 2, 0, 0, 0.26, 0.4, 0.26), P(G.sphLo, 0x4aa8ff, 0, 0, -0.3, 0, 0, 0, 0.3, 0.3, 1.6)]), new T.MeshBasicMaterial({ vertexColors: true }), MAX_BOLTS);
const orbMesh = mkInst(merge([P(G.sph, 0xfff0d0, 0, 0, 0, 0, 0, 0, 0.36, 0.36, 0.36), P(G.sphLo, 0xe05aff, 0, 0, 0, 0, 0, 0, 0.62, 0.62, 0.62)]), new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.92 }), MAX_BOLTS);
const shardMesh = mkInst(merge([P(G.oct, 0xffe080, 0, 0, 0, 0, 0, 0, 0.18, 0.14, 0.6)]), new T.MeshBasicMaterial({ vertexColors: true }), MAX_BOLTS);
const sparkMesh = mkInst(merge([P(G.sphLo, 0xfff0a0, 0, 0, 0, 0, 0, 0, 0.26, 0.26, 0.5)]), new T.MeshBasicMaterial({ vertexColors: true }), MAX_BOLTS);
const BOLT_MESH = { blade: boltMesh, jav: javMesh, orb: orbMesh, shard: shardMesh, spark: sparkMesh };

// ---------------------------------------------------------------- audio (synthesised)
const Audio = (() => {
  let ctx = null, master = null, muted = false, last = {}, volume = 0.7;
  const gainFor = () => 0.5 * volume * volume; // perceptual-ish curve; 70% ~ the old fixed level
  function init() { if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; } try { ctx = new (window.AudioContext || window.webkitAudioContext)(); master = ctx.createGain(); master.gain.value = gainFor(); master.connect(ctx.destination); } catch (e) { ctx = null; } }
  function tone(freq, dur, type = 'square', vol = 0.2, slide = 0, key = null, minGap = 0.03) {
    if (!ctx || muted) return;
    const now = ctx.currentTime;
    if (key) { if (last[key] && now - last[key] < minGap) return; last[key] = now; }
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, now);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), now + dur);
    g.gain.setValueAtTime(vol, now); g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    o.connect(g); g.connect(master); o.start(now); o.stop(now + dur + 0.02);
  }
  function noise(dur, vol = 0.2, freq = 1200, key = null, minGap = 0.04, ftype = 'lowpass') {
    if (!ctx || muted) return;
    const now = ctx.currentTime;
    if (key) { if (last[key] && now - last[key] < minGap) return; last[key] = now; }
    const len = Math.floor(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    f.type = ftype; f.frequency.value = freq; g.gain.value = vol;
    s.buffer = buf; s.connect(f); f.connect(g); g.connect(master); s.start(now);
  }
  return {
    init, toggle() { muted = !muted; return muted; },
    setVolume(v) { volume = clamp(v, 0, 1); if (master) master.gain.value = gainFor(); },
    // big level-up sting: low boom, rising arpeggio, bright shimmer
    levelUp() {
      tone(55, 0.9, 'sine', 0.45, -15); tone(110, 0.6, 'triangle', 0.18, -40); noise(0.5, 0.18, 280);
      [523, 659, 784, 1046, 1318].forEach((f, i) => setTimeout(() => { tone(f, 0.45, 'triangle', 0.13); tone(f * 2, 0.3, 'sine', 0.04); }, 90 + i * 70));
      setTimeout(() => noise(0.9, 0.1, 5000, null, 0, 'highpass'), 380);
    },
    pick() { tone(784, 0.2, 'triangle', 0.12, 200); tone(1175, 0.35, 'sine', 0.08); },
    buy() { tone(660, 0.12, 'triangle', 0.12); setTimeout(() => tone(990, 0.25, 'triangle', 0.12), 90); },
    deny() { tone(150, 0.2, 'square', 0.08, -40); },
    shield() { tone(1200, 0.25, 'sine', 0.1, -700); noise(0.2, 0.15, 3000, null, 0, 'highpass'); },
    nova() { noise(0.6, 0.22, 700, 'nova', 0.2); tone(90, 0.6, 'sawtooth', 0.12, -50); },
    zap() { noise(0.12, 0.12, 6000, 'zap', 0.08, 'highpass'); tone(1400, 0.08, 'square', 0.04, -900, 'zap2', 0.08); },
    meteor() { noise(0.7, 0.35, 220, 'meteor', 0.2); tone(50, 0.7, 'sine', 0.4, -20); },
    whoosh() { noise(0.25, 0.12, 1800, 'whoosh', 0.1, 'bandpass'); },
    dash() { noise(0.25, 0.18, 1400, 'dash', 0.1, 'bandpass'); tone(300, 0.2, 'sawtooth', 0.06, 400); },
    phoenix() { tone(220, 1.4, 'sawtooth', 0.15, 660); [392, 523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, 0.6, 'triangle', 0.14), i * 120)); noise(1.0, 0.25, 900); },
    ember() { tone(1320, 0.1, 'sine', 0.06, 300, 'ember', 0.06); },
    shoot() { tone(520, 0.08, 'triangle', 0.08, 300, 'shoot', 0.05); },
    hit() { noise(0.06, 0.12, 2400, 'hit', 0.03); },
    kill() { tone(180, 0.18, 'sawtooth', 0.08, -120, 'kill', 0.04); noise(0.12, 0.1, 900); },
    gem() { tone(880 + Math.random() * 200, 0.07, 'sine', 0.07, 400, 'gem', 0.03); },
    potion() { tone(440, 0.15, 'sine', 0.15, 440); tone(660, 0.25, 'sine', 0.1, 220); },
    hurt() { tone(140, 0.22, 'sawtooth', 0.2, -80, 'hurt', 0.12); noise(0.15, 0.2, 600); },
    arrow() { noise(0.1, 0.06, 4000, 'arrow', 0.1); },
    level() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.25, 'triangle', 0.14), i * 80)); },
    wave() { tone(110, 0.9, 'sawtooth', 0.15, -40); tone(165, 0.9, 'square', 0.06, -50); },
    die() { tone(300, 1.2, 'sawtooth', 0.2, -260); },
    slam() { noise(0.35, 0.3, 300, 'slam', 0.1); tone(70, 0.4, 'sine', 0.3, -30); },
    charge() { tone(90, 0.5, 'sawtooth', 0.12, 60, 'charge', 0.2); },
  };
})();

// ---------------------------------------------------------------- input
const keys = {};
const DIGITS = { Digit1: 0, Digit2: 1, Digit3: 2, Numpad1: 0, Numpad2: 1, Numpad3: 2 };
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) && !(e.target && /INPUT|SELECT/.test(e.target.tagName))) e.preventDefault();
  const pauseKey = e.code === 'KeyP' || e.code === 'Escape';
  if (state === 'playing' && pauseKey) setPaused(true);
  else if (state === 'paused' && pauseKey) { if (!UI.settings.classList.contains('hidden')) closeOverlay(); else setPaused(false); }
  else if (state === 'title' && e.code === 'Escape') closeOverlay();
  if (state === 'playing' && !e.repeat && (e.code === 'Space' || e.code === 'ShiftLeft' || e.code === 'ShiftRight')) tryDash();
  if (state === 'levelup' && e.code in DIGITS) pickCard(DIGITS[e.code]);
  if (state === 'levelup' && e.code === 'KeyR') reroll();
  if (state === 'over' && e.code === 'Enter' && !UI.over.classList.contains('hidden')) startGame();
  if (state === 'title' && e.code === 'Enter' && overlay === null) startGame();
  if (e.code === 'KeyM') Audio.toggle();
  if (e.code === 'KeyF') UI.fpsBox.classList.toggle('hidden'); // FPS counter is a debug overlay, off by default
});
window.addEventListener('keyup', e => { keys[e.code] = false; });
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; if (state === 'playing') setPaused(true); });

// ---------------------------------------------------------------- game state
const Meta = window.EmberMeta;
const MAX_LEVEL = 20;
let state = 'title';
let player, stats, enemies, bolts, arrows, gems, potions, elapsed, kills, wave, spawnTimer, fireTimer, auraTimer, level, xp, xpNext,
  shake, hurtFlash, potionTimer, ranks, damageDealt, lastWaveShown, bannerTimer, pendingLevels, capHitTimer = 0,
  runEmbers, overflowXp, elites, rerolls, revives, mods, knightId, sk, firePatches, meteors, novas, levelFxT = 0, flashT = 0, freePick = false, runOver = false;
const $ = id => document.getElementById(id);
const UI = {
  hud: $('hud'), hpFill: $('hp-fill'), hpGhost: $('hp-ghost'), hpText: $('hp-text'), xpFill: $('xp-fill'), xpText: $('xp-text'), lvlBadge: $('lvl-badge'),
  wave: $('wave'), timer: $('timer'), kills: $('kills'), runEmbers: $('run-embers'), horde: $('horde'), fps: $('fps'), fpsBox: $('fps-box'), nextWave: $('next-wave-fill'), skills: $('skills'),
  banner: $('banner'), vignette: $('vignette'), flash: $('flash'), dmg: $('dmg-layer'),
  title: $('title'), levelup: $('levelup'), cards: $('cards'), lvlTitle: $('lvl-title'), lvlTree: $('lvl-tree'), rerollBtn: $('reroll-btn'), rerollN: $('reroll-n'),
  pause: $('pause'), pauseTree: $('pause-tree'), pauseDetail: $('pause-detail'), over: $('over'), score: $('score'), summary: $('summary'), emberSum: $('ember-sum'),
  newBest: $('new-best'), bestTitle: $('best-title'), menuEmbers: $('menu-embers'), menuKnight: $('menu-knight'),
  forge: $('forge'), forgeEmbers: $('forge-embers'), forgeTree: $('forge-tree'), forgeDetail: $('forge-detail'), upgradeList: $('upgrade-list'), knightList: $('knight-list'),
  howto: $('howto'), xpCurve: $('xp-curve'), settings: $('settings'), confirm: $('confirm'),
};

// Knights: base stats + weapon. Permanent upgrades from the Forge are multiplied on top at the start of a run.
const KNIGHT_STATS = {
  ember: { weapon: 'blade', hp: 100, dmg: 13.5, rate: 2.2, speed: 6.4, range: 17, pierce: 0, armor: 1, xp: 1 },
  lancer: { weapon: 'jav', hp: 85, dmg: 22, rate: 1.0, speed: 7.2, range: 22, pierce: 2, armor: 1, xp: 1 },
  warden: { weapon: 'scythe', hp: 150, dmg: 19, rate: 1.3, speed: 5.8, range: 4.8, pierce: 0, armor: 0.9, xp: 1 },
  hexer: { weapon: 'orb', hp: 80, dmg: 16, rate: 1.6, speed: 6.4, range: 16, pierce: 0, armor: 1, xp: 1.15 },
};
const NODES = Meta.NODES;
const rk = id => ranks[id] || 0;
// Skills that change numbers when picked; every other skill is read live by the update loop (rk(id)).
const SKILL_APPLY = {
  twin: () => { stats.proj++; },
  lance: r => { stats.pierce += r === 1 ? 1 : 2; if (r === 2) stats.dmg *= 1.2; },
  ring: () => { stats.aura++; },
  troll: () => { stats.regen += 1; },
  aegis: r => { if (r === 1) { sk.shieldReady = true; sk.shieldCd = 0; } },
  phoenix: () => { revives++; },
};
const AEGIS_CD = [0, 12, 9, 6], CHAIN_CD = [0, 2.5, 2.5, 1.8], CHAIN_N = [0, 4, 6, 8], METEOR_CD = [0, 7, 4.5], NOVA_CD = [0, 9, 6], DASH_CD = [0, 4, 2.5];

function resetGame() {
  knightId = Meta.data.knight in KNIGHT_STATS ? Meta.data.knight : 'ember';
  const K = KNIGHT_STATS[knightId];
  mods = Meta.runMods();
  setKnightLook(knightId);
  player = { x: 0, z: 4, vx: 0, vz: 0, kx: 0, kz: 0, hp: K.hp + mods.hp, face: Math.PI, swing: 0, inv: 0, walk: 0, alive: true, dashT: 0, dx: 0, dz: 1 };
  stats = {
    weapon: K.weapon, dmg: K.dmg * mods.dmg, rate: K.rate * mods.rate, proj: 1, pierce: K.pierce, speed: K.speed * mods.speed, maxHp: K.hp + mods.hp,
    magnet: 3.2 * mods.magnet, aura: 0, regen: 0, range: K.range, armor: K.armor * mods.armor, xpMul: K.xp * mods.xp,
  };
  enemies = []; bolts = []; arrows = []; gems = []; spawnQueue = []; capHitTimer = 0; firePatches = []; novas = [];
  for (const m of telePool) m.visible = false;
  if (meteors) for (const m of meteors) { m.o.used = false; m.o.m.visible = m.o.g.visible = false; }
  meteors = [];
  if (potions) for (const p of potions) { scene.remove(p.mesh); scene.remove(p.glow); }
  potions = [];
  elapsed = 0; kills = 0; wave = 1; spawnTimer = 1.0; fireTimer = 0.3; auraTimer = 0; level = 1; xp = 0; xpNext = xpFor(1);
  shake = 0; hurtFlash = 0; potionTimer = 40; ranks = {}; damageDealt = 0; lastWaveShown = 0; pendingLevels = 0;
  runEmbers = 0; overflowXp = 0; elites = 0; rerolls = mods.rerolls; revives = 0; freePick = false; runOver = false; levelFxT = 0;
  sk = { shieldReady: false, shieldCd: 0, chainT: 1, meteorT: 2, novaT: 3, dashCd: 0, spriteT: [0.5, 1.0], orbitA: 0, trailAcc: 0, regenFx: 0 };
  for (let i = 0; i < MAX_PARTICLES; i++) pLife[i] = 0;
  for (const d of dmgPool) { d.life = 0; d.el.style.opacity = 0; }
  for (const o of ringPool) o.life = 0;
  UI.skills.innerHTML = '';
  aura.visible = false; shieldMesh.visible = false; orbitMesh.count = 0;
  for (const s of spriteMeshes) s.core.visible = s.glow.visible = false;
}
// XP curve: 4 XP for level 2, then +3 per level plus a gentle quadratic, up to 188 XP for level 19 -> 20 (~1430 XP in all).
function xpFor(l) { return Math.round(4 + 3 * (l - 1) + 0.4 * (l - 1) * (l - 1)); }

function startGame() {
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); // Space (dash) must not re-press a menu button
  Audio.init();
  resetGame();
  state = 'playing'; overlay = null;
  for (const s of [UI.title, UI.over, UI.levelup, UI.pause, UI.forge, UI.howto, UI.settings, UI.confirm]) s.classList.add('hidden');
  UI.hud.classList.remove('hidden');
  camera.position.set(player.x + CAM_OFF.x, CAM_OFF.y, player.z + CAM_OFF.z);
  showBanner('WAVE 1', Meta.KNIGHTS.find(k => k.id === knightId).name + ' · survive the night');
  Audio.wave();
  updateHUD();
  if (mods.kindle) { freePick = true; openLevelUp(); } // Kindled Spark: a free skill before the first foe arrives
}
function setPaused(p) {
  state = p ? 'paused' : 'playing';
  UI.pause.classList.toggle('hidden', !p);
  if (p) {
    const hover = id => { UI.pauseDetail.innerHTML = Meta.nodeDetailHTML(id, ranks); };
    Meta.renderTree(UI.pauseTree, { ranks, compact: true, onHover: hover });
    UI.pauseDetail.innerHTML = '<div class="nd-req">Your skill tree this run &mdash; hover a node for details.</div>';
  } else closeOverlay();
}
function showBanner(text, sub) {
  UI.banner.innerHTML = text + (sub ? `<small>${sub}</small>` : '');
  UI.banner.classList.add('show'); bannerTimer = 2.2;
}

// ---------------------------------------------------------------- menus (main menu, forge, how to play, settings, reset)
let overlay = null; // which sub-screen is open over the main menu / pause menu
// the screen underneath (main menu or pause panel) is hidden while a sub-screen is open, so panels never overlap
const underScreen = () => state === 'title' ? UI.title : state === 'paused' ? UI.pause : null;
function openOverlay(el) {
  closeOverlay(); overlay = el; el.classList.remove('hidden');
  const u = underScreen(); if (u && el !== UI.confirm) u.classList.add('hidden');
}
function closeOverlay() {
  if (overlay) overlay.classList.add('hidden');
  const u = underScreen(); if (overlay && u) u.classList.remove('hidden');
  overlay = null; if (state === 'title') renderMenu();
}
function renderMenu() {
  const d = Meta.data, k = Meta.KNIGHTS.find(x => x.id === d.knight);
  UI.menuEmbers.textContent = d.embers; UI.bestTitle.textContent = d.best;
  UI.menuKnight.innerHTML = `Knight: <b style="color:${k.color}">${k.icon} ${k.name}</b> &middot; ${k.weapon}<a id="change-knight">change</a>`;
  $('change-knight').addEventListener('click', () => openForge('knights'));
}
function openForge(tab = 'tree') {
  openOverlay(UI.forge);
  for (const b of UI.forge.querySelectorAll('.tab')) b.classList.toggle('on', b.dataset.tab === tab);
  for (const t of ['tree', 'upgrades', 'knights']) $('tab-' + t).classList.toggle('hidden', t !== tab);
  renderForge();
}
function renderForge() {
  const d = Meta.data;
  UI.forgeEmbers.textContent = d.embers;
  Meta.renderTree(UI.forgeTree, { ranks: {}, onHover: id => { UI.forgeDetail.innerHTML = Meta.nodeDetailHTML(id, {}); } });
  if (!UI.forgeDetail.innerHTML) UI.forgeDetail.innerHTML = Meta.nodeDetailHTML('twin', {});
  UI.upgradeList.innerHTML = '';
  for (const u of Meta.UPGRADES) {
    const t = Meta.tier(u.id), maxed = t >= u.max, cost = maxed ? 0 : Meta.upCost(u, t);
    const el = document.createElement('div'); el.className = 'up' + (maxed ? ' maxed' : ''); el.dataset.id = u.id;
    let pips = ''; for (let i = 0; i < u.max; i++) pips += `<i class="${i < t ? 'on' : ''}"></i>`;
    el.innerHTML = `<div class="uicon">${u.icon}</div><div class="ubody"><div class="uname">${u.name}</div>` +
      `<div class="udesc">${t ? u.desc(t) : 'Not bought yet'}</div>${maxed ? '' : `<div class="unext">Next: ${u.desc(t + 1)}</div>`}<div class="pips">${pips}</div></div>` +
      `<button ${maxed || d.embers < cost ? 'disabled' : ''}>${maxed ? 'MAX' : '◆ ' + cost}</button>`;
    el.querySelector('button').addEventListener('click', () => { if (Meta.buyUpgrade(u.id)) { Audio.init(); Audio.buy(); renderForge(); } else Audio.deny(); });
    UI.upgradeList.appendChild(el);
  }
  UI.knightList.innerHTML = '';
  for (const k of Meta.KNIGHTS) {
    const owned = !!d.knights[k.id], sel = d.knight === k.id;
    const el = document.createElement('div'); el.className = 'kn' + (sel ? ' sel' : '') + (owned ? '' : ' locked'); el.dataset.id = k.id;
    el.style.setProperty('--kc', k.color);
    el.innerHTML = `<div class="kicon">${k.icon}</div><div class="kname">${k.name}</div><div class="kweap">${k.weapon.toUpperCase()}</div>` +
      `<div class="kdesc">${k.desc}</div><div class="kstats">${k.stats}</div>` +
      (owned ? `<div class="ktag">${sel ? '✔ SELECTED' : 'CLICK TO SELECT'}</div>` : `<button ${d.embers < k.cost ? 'disabled' : ''}>UNLOCK ◆ ${k.cost}</button>`);
    if (owned) el.addEventListener('click', () => { Meta.selectKnight(k.id); Audio.init(); Audio.pick(); renderForge(); });
    else el.querySelector('button').addEventListener('click', ev => { ev.stopPropagation(); if (Meta.buyKnight(k.id)) { Audio.init(); Audio.buy(); renderForge(); } else Audio.deny(); });
    UI.knightList.appendChild(el);
  }
}
function renderHowto() {
  let h = '';
  const mx = xpFor(MAX_LEVEL - 1);
  for (let l = 1; l < MAX_LEVEL; l++) { const v = xpFor(l); h += `<div style="height:${(v / mx * 100).toFixed(1)}%" title="Level ${l} → ${l + 1}: ${v} XP">${l % 3 === 1 || l === 19 ? `<b>${v}</b>` : ''}<span>${l + 1}</span></div>`; }
  UI.xpCurve.innerHTML = h;
}
// settings: volume, quality, shake (saved with the progress)
function applySettings() {
  const s = Meta.data.settings;
  Audio.setVolume(s.volume / 100);
  setQuality(s.quality);
  $('set-volume').value = s.volume; $('set-volume-val').textContent = s.volume;
  $('set-quality').value = s.quality; $('set-shake').checked = !!s.shake;
}
$('set-volume').addEventListener('input', e => { Meta.data.settings.volume = +e.target.value; Audio.init(); applySettings(); Meta.save(); Audio.pick(); });
$('set-quality').addEventListener('change', e => { Meta.data.settings.quality = e.target.value; applySettings(); Meta.save(); });
$('set-shake').addEventListener('change', e => { Meta.data.settings.shake = e.target.checked; Meta.save(); });

$('start-btn').addEventListener('click', startGame);
$('restart-btn').addEventListener('click', startGame);
$('forge-btn').addEventListener('click', () => openForge('tree'));
$('howto-btn').addEventListener('click', () => { renderHowto(); openOverlay(UI.howto); });
$('settings-btn').addEventListener('click', () => openOverlay(UI.settings));
$('pause-settings-btn').addEventListener('click', () => openOverlay(UI.settings));
$('reset-btn').addEventListener('click', () => openOverlay(UI.confirm));
$('confirm-no').addEventListener('click', closeOverlay);
$('confirm-yes').addEventListener('click', () => { Meta.resetAll(); closeOverlay(); applySettings(); showBanner('PROGRESS ERASED', 'A fresh start'); });
for (const b of document.querySelectorAll('.back-btn')) b.addEventListener('click', closeOverlay);
for (const b of UI.forge.querySelectorAll('.tab')) b.addEventListener('click', () => openForge(b.dataset.tab));
$('resume-btn').addEventListener('click', () => setPaused(false));
$('quit-btn').addEventListener('click', () => { if (state === 'paused') { UI.pause.classList.add('hidden'); closeOverlay(); endRun(true); } });
$('over-forge-btn').addEventListener('click', () => toMenu('upgrades'));
$('menu-btn').addEventListener('click', () => toMenu());
UI.rerollBtn.addEventListener('click', () => reroll());
function toMenu(forgeTab) {
  state = 'title';
  for (const s of [UI.over, UI.levelup, UI.pause, UI.hud]) s.classList.add('hidden');
  UI.title.classList.remove('hidden');
  UI.vignette.style.opacity = 0; UI.banner.classList.remove('show');
  resetGame(); renderMenu();
  if (forgeTab) openForge(forgeTab);
}

// ---------------------------------------------------------------- damage numbers (DOM pool)
const dmgPool = [];
for (let i = 0; i < 40; i++) { const el = document.createElement('div'); el.className = 'dmg'; el.style.opacity = 0; UI.dmg.appendChild(el); dmgPool.push({ el, life: 0, x: 0, y: 0, z: 0 }); }
let dmgCursor = 0;
function dmgText(x, y, z, text, cls = '') {
  const d = dmgPool[dmgCursor]; dmgCursor = (dmgCursor + 1) % dmgPool.length;
  d.x = x + rand(-0.3, 0.3); d.y = y; d.z = z; d.life = 0.8; d.el.textContent = text; d.el.className = 'dmg ' + cls;
}
const _proj = new T.Vector3();
function updateDmgText(dt) {
  const w = window.innerWidth / 2, h = window.innerHeight / 2;
  for (const d of dmgPool) {
    if (d.life <= 0) continue;
    d.life -= dt; d.y += dt * 2.2;
    _proj.set(d.x, d.y, d.z).project(camera);
    const k = Math.max(0, d.life / 0.8);
    d.el.style.opacity = Math.min(1, k * 2);
    d.el.style.transform = `translate(${(_proj.x * w + w) | 0}px, ${(-_proj.y * h + h) | 0}px) translate(-50%,-50%) scale(${0.8 + (1 - k) * 0.4})`;
    d.el.style.left = '0'; d.el.style.top = '0';
  }
}

// ---------------------------------------------------------------- spawning
function waveParams(w) {
  return {
    interval: Math.max(0.16, 1.25 * Math.pow(0.88, w - 1)),
    batch: 1 + Math.floor((w - 1) / 4),
    hpMul: 1 + 0.16 * (w - 1) + 0.02 * (w - 1) * (w - 1),
    dmgMul: 1 + 0.1 * (w - 1),
    spdMul: Math.min(1.4, 1 + 0.035 * (w - 1)),
    weights: { imp: 6, archer: 0.6 + w * 0.6, brute: w >= 2 ? 0.6 + w * 0.45 : 0 },
  };
}
function pickType(wt) {
  // archers / brutes past their caps become imps (stops the late-game arrow storm without making a brute wall)
  let na = 0, nb = 0;
  for (const e of enemies || []) { if (e.type === 'archer') na++; else if (e.type === 'brute') nb++; }
  for (const q of spawnQueue) { if (q.type === 'archer') na++; else if (q.type === 'brute') nb++; }
  if (na >= archerCap(wave) || nb >= bruteCap(wave)) wt = { ...wt, archer: na >= archerCap(wave) ? 0 : wt.archer, brute: nb >= bruteCap(wave) ? 0 : wt.brute };
  const tot = wt.imp + wt.archer + wt.brute; let r = Math.random() * tot;
  if ((r -= wt.imp) < 0) return 'imp'; if ((r -= wt.archer) < 0) return 'archer'; return 'brute';
}
// Live enemy cap grows every wave. Wave bursts and champions that don't fit are queued (not thrown away) and
// enter as soon as there's room; the HUD shows when the horde is at full strength.
let spawnQueue = [];
function spawnEnemy(type, elite = false, near = null, queueIfFull = false) {
  if (enemies.length >= enemyCap(wave)) {
    if (queueIfFull && spawnQueue.length < 80) spawnQueue.push({ type, elite });
    capHitTimer = 1.5; return false;
  }
  const t = ETYPES[type], wp = waveParams(wave);
  let x, z, tries = 0;
  do {
    if (near) { const a = Math.random() * 6.283, d = rand(2, 5); x = near[0] + Math.cos(a) * d; z = near[1] + Math.sin(a) * d; }
    else {
      const side = Math.floor(Math.random() * 4), s = rand(-ARENA + 2, ARENA - 2), e = ARENA - 1.5;
      x = side === 0 ? s : side === 1 ? s : side === 2 ? -e : e; z = side === 0 ? -e : side === 1 ? e : s;
    }
    x = clamp(x, -ARENA + 1, ARENA - 1); z = clamp(z, -ARENA + 1, ARENA - 1);
  } while (Math.hypot(x - player.x, z - player.z) < 11 && ++tries < 12);
  const sc = elite ? 1.45 : 1;
  const hp = t.hp * wp.hpMul * (elite ? 4 : 1);
  enemies.push({
    type, t, x, z, kx: 0, kz: 0, hp, maxHp: hp, speed: t.speed * wp.spdMul * rand(0.9, 1.1), r: t.r * sc, dmg: t.dmg * wp.dmgMul * (elite ? 1.5 : 1),
    atkCd: 0, shootCd: rand(1, 2.5), flash: 0, spawn: 0, face: 0, phase: Math.random() * 10, scale: sc, elite, strafe: Math.random() < 0.5 ? 1 : -1, dead: false,
    age: 0, mode: 'chase', modeT: 0, slamCd: rand(1, 2.5), chargeCd: rand(2.5, 5), cdx: 0, cdz: 0, tele: null, hitThisCharge: false,
  });
  // summoning sparks
  const col = type === 'archer' ? [0.4, 1, 0.3] : type === 'brute' ? [1, 0.5, 0.1] : [1, 0.2, 0.1];
  burst(x, 0.2, z, 8, col[0], col[1], col[2], 2.5, 0.5, 0.6, 2);
  return true;
}

// ---------------------------------------------------------------- combat helpers
// src: 'weapon' | 'shard' | 'orbit' | 'sprite' | 'chain' | 'aura' | 'burn' | 'fire' | 'meteor' | 'nova' | 'retri' | 'blast'
const IGNITES = { weapon: 1, shard: 1, orbit: 1, sprite: 1 };
const SHATTERS = { weapon: 1, orbit: 1, sprite: 1, chain: 1, meteor: 1, nova: 1 };
function damageEnemy(e, amount, kx, kz, crit, src = 'weapon') {
  if (e.dead) return;
  e.hp -= amount; e.flash = 0.12; damageDealt += amount;
  e.kx += kx * e.t.knock; e.kz += kz * e.t.knock;
  if (src !== 'burn' && src !== 'fire') dmgText(e.x, 1.6 * e.scale, e.z, Math.round(amount), crit ? 'crit' : src === 'weapon' ? '' : 'skill');
  if (src !== 'burn') Audio.hit();
  if (src !== 'burn') burst(e.x, 0.9, e.z, 4, 1, 0.55, 0.15, 3, 0.35, 0.35);
  if (rk('ignite') && IGNITES[src]) { e.burn = 3; e.burnDps = stats.dmg * (rk('ignite') === 2 ? 0.75 : 0.45); }
  if (e.hp <= 0) killEnemy(e, src);
}
function killEnemy(e, src = 'weapon') {
  e.dead = true; kills++;
  if (e.elite) elites++;
  if (e.tele) { e.tele.visible = false; e.tele = null; }
  Audio.kill();
  const c = e.type === 'imp' ? [1, 0.25, 0.1] : e.type === 'archer' ? [0.9, 0.9, 0.8] : [0.8, 0.7, 0.55];
  burst(e.x, 0.8, e.z, e.type === 'brute' ? 26 : 14, c[0], c[1], c[2], 5, 0.55, 0.8);
  burst(e.x, 0.8, e.z, 8, 1, 0.5, 0.1, 3, 0.7, 0.5, 3);
  dropGem(e.x, e.z, e.elite ? 20 : e.t.xp);
  if (e.elite) for (let i = 0; i < 4; i++) dropGem(e.x + rand(-1, 1), e.z + rand(-1, 1), 2);
  if (Math.random() < e.t.potion * (e.elite ? 4 : 1)) dropPotion(e.x, e.z);
  // Shatterburst: the corpse bursts into burning shards
  if (rk('shatter') && SHATTERS[src]) {
    const n = rk('shatter') === 2 ? 5 : 3, a0 = Math.random() * 6.283;
    for (let i = 0; i < n && bolts.length < MAX_BOLTS; i++) {
      const a = a0 + i / n * 6.283;
      bolts.push({ kind: 'shard', x: e.x, z: e.z, dx: Math.sin(a), dz: Math.cos(a), a, life: 0.5, speed: 17, pierce: 1, hit: [e], spin: 0, dmg: stats.dmg * (rk('shatter') === 2 ? 0.8 : 0.55) });
    }
    burst(e.x, 0.8, e.z, 10, 1, 0.85, 0.35, 6, 0.4, 0.4, -3);
  }
  // Ignite rank 2: the flames leap to nearby foes
  if (e.burn > 0 && rk('ignite') >= 2) {
    let n = 0;
    for (const o of enemies) if (!o.dead && n < 2 && o !== e && (o.x - e.x) ** 2 + (o.z - e.z) ** 2 < 9) { o.burn = 3; o.burnDps = stats.dmg * 0.75; n++; lightningFx(e.x, e.z, o.x, o.z); }
  }
}
function dropGem(x, z, v) {
  if (gems.length >= MAX_GEMS) { // merge into an existing gem so XP is never lost
    gems[Math.floor(Math.random() * gems.length)].v += v; return;
  }
  gems.push({ x, z, v, vy: 4, y: 0.6, pull: false, t: Math.random() * 6 });
}
function dropPotion(x, z) {
  if (potions.length >= 6) return;
  const mesh = new T.Mesh(potionGeo, potionMat); mesh.castShadow = false;
  const glow = new T.Sprite(potionGlowMat); glow.scale.set(1.8, 1.8, 1);
  scene.add(mesh); scene.add(glow);
  potions.push({ x, z, mesh, glow, t: Math.random() * 6, life: 40 });
}
function nearestEnemy(x, z, range, skip) {
  let best = null, bd = range * range;
  for (const e of enemies) {
    if (e.dead || e.spawn < 0.4 || (skip && skip.includes(e))) continue;
    const d = (e.x - x) ** 2 + (e.z - z) ** 2;
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
// fire nova around a point: damage + knockback (Retribution, Phoenix, level-up shockwave)
function blast(x, z, R, dmg, push, src) {
  for (const e of enemies) {
    if (e.dead) continue;
    const dx = e.x - x, dz = e.z - z, d = Math.hypot(dx, dz) || 0.01;
    if (d < R + e.r) { if (dmg > 0) damageEnemy(e, dmg, dx / d * push, dz / d * push, false, src); else { e.kx += dx / d * push * e.t.knock; e.kz += dz / d * push * e.t.knock; } }
  }
}
function hurtPlayer(amount) {
  if (player.inv > 0 || !player.alive || player.dashT > 0) return;
  if (sk.shieldReady) { // Ember Aegis eats the hit
    sk.shieldReady = false; sk.shieldCd = AEGIS_CD[rk('aegis')]; player.inv = 0.6;
    Audio.shield(); burst(player.x, 1.1, player.z, 30, 1, 0.8, 0.3, 6, 0.5, 0.6, -2);
    ringFx(player.x, player.z, 0.8, 3, 0.35, 0xffd27a);
    dmgText(player.x, 2.2, player.z, 'BLOCKED', 'heal');
    retribution();
    return;
  }
  amount *= stats.armor;
  player.hp -= amount; player.inv = 0.5; hurtFlash = 1; addShake(0.5);
  dmgText(player.x, 2.0, player.z, '-' + Math.round(amount), 'hurt');
  Audio.hurt();
  burst(player.x, 1, player.z, 10, 1, 0.1, 0.1, 3, 0.4, 0.5);
  retribution();
  if (player.hp <= 0) {
    if (revives > 0) { phoenixRise(); return; }
    player.hp = 0; gameOver();
  }
}
function retribution() {
  const r = rk('retri'); if (!r) return;
  const R = r === 2 ? 5.5 : 4;
  blast(player.x, player.z, R, stats.dmg * (r === 2 ? 2.2 : 1.4), 14, 'retri');
  ringFx(player.x, player.z, 0.6, R, 0.4, 0xff7a20); Audio.nova();
  for (let k = 0; k < 24; k++) { const a = k / 24 * 6.283; emit(player.x, 0.4, player.z, Math.cos(a) * R * 2.2, rand(0.5, 2), Math.sin(a) * R * 2.2, 1, 0.5, 0.1, 0.6, 0.45, -2); }
}
function phoenixRise() {
  revives--; player.hp = stats.maxHp * 0.6; player.inv = 3;
  Audio.phoenix(); addShake(1); flashT = 1;
  showBanner('PHOENIX RISES', revives ? `${revives} rebirth left` : 'No rebirths left');
  pillarFx(0xff6a20, 1.6);
  ringFx(player.x, player.z, 0.5, 11, 0.9, 0xff8a20); ringFx(player.x, player.z, 0.5, 7, 0.6, 0xfff0a0);
  blast(player.x, player.z, 9, stats.dmg * 6, 22, 'blast');
  for (let i = 0; i < 90; i++) { const a = Math.random() * 6.283, s = rand(3, 11); emit(player.x, rand(0.5, 3), player.z, Math.cos(a) * s, rand(2, 9), Math.sin(a) * s, 1, rand(0.3, 0.7), 0.1, rand(0.5, 1), rand(0.6, 1.3), -5); }
}
function addShake(v) { if (Meta.data.settings.shake) shake = Math.min(1, shake + v); }
function collidePillars(o, r) {
  for (const [px, pz] of PILLARS) {
    const dx = o.x - px, dz = o.z - pz, d = Math.hypot(dx, dz), m = PILLAR_R + r;
    if (d < m && d > 0.0001) { o.x = px + dx / d * m; o.z = pz + dz / d * m; }
  }
  o.x = clamp(o.x, -ARENA + r, ARENA - r); o.z = clamp(o.z, -ARENA + r, ARENA - r);
}
function hitsPillar(x, z) { for (const [px, pz] of PILLARS) if ((x - px) ** 2 + (z - pz) ** 2 < PILLAR_R * PILLAR_R) return true; return false; }

// ---------------------------------------------------------------- levelling
function gainXp(v) {
  v *= stats.xpMul;
  if (level >= MAX_LEVEL) { // at max level, XP condenses into embers
    overflowXp += v;
    while (overflowXp >= 25) { overflowXp -= 25; runEmbers++; dmgText(player.x, 2.4, player.z, '+1 ◆', 'ember'); Audio.ember(); }
    return;
  }
  xp += v;
  while (xp >= xpNext && level < MAX_LEVEL) { xp -= xpNext; level++; xpNext = xpFor(level); pendingLevels++; }
  if (level >= MAX_LEVEL) { overflowXp += xp; xp = 0; }
  if (pendingLevels > 0 && state === 'playing') beginLevelFx();
}
// The big moment: time freezes, a golden pillar of light and a shockwave erupt from the knight, then the tree opens.
function beginLevelFx() {
  state = 'levelfx'; levelFxT = 0.9;
  const shownLevel = level - pendingLevels + 1;
  Audio.levelUp(); flashT = 0.8; addShake(0.35);
  pillarFx(0xffd27a, 1.2);
  ringFx(player.x, player.z, 0.4, 9, 0.85, 0xffc860); ringFx(player.x, player.z, 0.3, 5, 0.55, 0xffffff, 0.07, 0.8);
  for (let i = 0; i < 70; i++) { const a = Math.random() * 6.283, s = rand(2, 8); emit(player.x, rand(0.2, 1.5), player.z, Math.cos(a) * s, rand(3, 10), Math.sin(a) * s, 1, rand(0.7, 0.95), rand(0.2, 0.5), rand(0.4, 0.8), rand(0.7, 1.3), -6); }
  for (let i = 0; i < 24; i++) emit(player.x + rand(-0.6, 0.6), 0.2, player.z + rand(-0.6, 0.6), 0, rand(6, 12), 0, 1, 0.9, 0.5, 0.6, 1.0, -2);
  showBanner('LEVEL ' + shownLevel, shownLevel >= MAX_LEVEL ? 'MAXIMUM POWER' : '+6% damage · +3% attack speed · +5 max HP');
  // every level: +6% damage, +3% attack speed, +5 max HP, heal 15%, and a shockwave that throws nearby foes back
  stats.dmg *= 1.06; stats.rate *= 1.03;
  stats.maxHp += 5; player.hp = Math.min(stats.maxHp, player.hp + stats.maxHp * 0.15 + 5);
  blast(player.x, player.z, 7, 0, 18, 'blast');
}
let cardChoices = [];
function rollChoices() {
  const pool = Meta.unlockableList(ranks);
  cardChoices = [];
  while (cardChoices.length < 3 && pool.length) cardChoices.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
}
function openLevelUp() {
  if (!freePick) pendingLevels--;
  state = 'levelup';
  rollChoices();
  if (!cardChoices.length) { // whole tree mastered: full heal + embers instead
    player.hp = stats.maxHp; runEmbers += 5; dmgText(player.x, 2.4, player.z, 'MASTERED +5 ◆', 'ember');
    state = 'playing'; freePick = false; if (pendingLevels > 0) beginLevelFx(); return;
  }
  UI.lvlTitle.textContent = freePick ? 'KINDLED SPARK' : 'LEVEL ' + (level - pendingLevels);
  UI.lvlTitle.style.animation = 'none'; void UI.lvlTitle.offsetWidth; UI.lvlTitle.style.animation = '';
  renderLevelUp();
  UI.banner.classList.remove('show'); bannerTimer = 0;
  UI.levelup.classList.remove('hidden');
}
function renderLevelUp() {
  const ids = cardChoices.map(s => s.id);
  Meta.renderTree(UI.lvlTree, { ranks, offered: ids, compact: true, onPick: id => pickCard(ids.indexOf(id)) });
  UI.cards.innerHTML = '';
  cardChoices.forEach((s, i) => {
    const l = rk(s.id), br = Meta.BRANCHES.find(b => b.id === s.branch);
    const c = document.createElement('div'); c.className = 'card'; c.style.borderColor = br.color;
    c.innerHTML = `<div class="icon" style="color:${br.color}">${s.icon}</div><div class="br" style="color:${br.color}">${br.name}</div><div class="name">${s.name}</div>` +
      `<div class="lvl">${l ? 'RANK ' + (l + 1) : 'NEW SKILL'} / ${s.max}</div><div class="desc">${knightDesc(s.desc[l])}</div><div class="key">[ ${i + 1} ]</div>`;
    c.addEventListener('click', () => pickCard(i));
    c.addEventListener('mouseenter', () => { for (const n of UI.lvlTree.querySelectorAll('.node')) n.classList.toggle('sel', n.dataset.id === s.id); });
    UI.cards.appendChild(c);
  });
  UI.rerollBtn.classList.toggle('hidden', rerolls <= 0);
  UI.rerollN.textContent = rerolls;
}
// skill texts carry a "(Ash Warden: ...)" aside; show it in place of the generic text only for that knight
function knightDesc(t) {
  const m = t.match(/^(.*?)\s*\(Ash Warden: (.*)\)$/);
  if (!m) return t;
  return knightId === 'warden' ? m[2].charAt(0).toUpperCase() + m[2].slice(1) + ' (+50° arc)' : m[1];
}
function reroll() {
  if (state !== 'levelup' || rerolls <= 0) return;
  rerolls--; Audio.whoosh(); rollChoices(); renderLevelUp();
}
function pickCard(i) {
  if (state !== 'levelup' || !cardChoices[i]) return;
  const s = cardChoices[i];
  ranks[s.id] = rk(s.id) + 1;
  if (SKILL_APPLY[s.id]) SKILL_APPLY[s.id](ranks[s.id]);
  Audio.pick();
  UI.levelup.classList.add('hidden');
  state = 'playing'; freePick = false;
  const br = Meta.BRANCHES.find(b => b.id === s.branch);
  showBanner(s.icon + ' ' + s.name.toUpperCase(), ranks[s.id] > 1 ? 'Rank ' + ranks[s.id] : 'New skill');
  ringFx(player.x, player.z, 0.5, 3.5, 0.5, br.color);
  renderSkillChips();
  if (pendingLevels > 0) beginLevelFx();
}
function renderSkillChips() {
  UI.skills.innerHTML = Meta.NODE_DEFS.filter(n => ranks[n.id]).map(n => {
    const br = Meta.BRANCHES.find(b => b.id === n.branch);
    return `<span class="sk" data-id="${n.id}" style="--bc:${br.color};color:${br.color}" title="${n.name}">${n.icon}<b>${ranks[n.id]}</b><i></i></span>`;
  }).join('');
}

function score() { return kills * 10 + Math.floor(elapsed) * 5 + (wave - 1) * 250 + (level - 1) * 50; }
function gameOver() { endRun(false); }
// End of a run (death or abandon): embers are counted, saved to localStorage, and shown on the summary.
function endRun(abandoned) {
  if (runOver) return;
  runOver = true;
  if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  player.alive = false; state = 'over'; Audio.die();
  UI.banner.classList.remove('show'); bannerTimer = 0;
  UI.levelup.classList.add('hidden');
  burst(player.x, 1, player.z, 60, 1, 0.5, 0.1, 7, 0.7, 1.2);
  const s = score(), isBest = s > Meta.data.best;
  const parts = [['Foes slain', Math.floor(kills / 10)], ['Waves survived', (wave - 1) * 6], ['Level reached', (level - 1) * 3], ['Champions', elites * 5], ['Condensed XP', runEmbers]];
  const raw = parts.reduce((a, p) => a + p[1], 0), total = Math.round(raw * mods.embers);
  Meta.recordRun({ embers: total, score: s, kills, level });
  UI.score.textContent = s;
  UI.newBest.classList.toggle('hidden', !isBest);
  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0'), ss = String(Math.floor(elapsed % 60)).padStart(2, '0');
  UI.summary.innerHTML = [['Knight', Meta.KNIGHTS.find(k => k.id === knightId).name], ['Survived', `${mm}:${ss}`], ['Wave reached', wave], ['Foes slain', kills], ['Level', `${level} / ${MAX_LEVEL}`],
    ['Skills', Object.values(ranks).reduce((a, b) => a + b, 0)], ['Damage dealt', Math.round(damageDealt)], ['Best score', Meta.data.best]]
    .map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  const E = '<span class="emb">◆</span>';
  UI.emberSum.innerHTML = parts.map(([a, b]) => `<tr><td>${a}</td><td>${E} ${b}</td></tr>`).join('') +
    (mods.embers > 1 ? `<tr><td>Ember Greed</td><td>×${mods.embers.toFixed(1)}</td></tr>` : '') +
    `<tr class="tot"><td>EMBERS EARNED</td><td>${E} ${total}</td></tr><tr><td>Total embers</td><td>${E} ${Meta.data.embers}</td></tr>`;
  $('over').querySelector('h2').textContent = abandoned ? 'RUN ABANDONED' : 'THE EMBERS FADE';
  UI.bestTitle.textContent = Meta.data.best;
  setTimeout(() => { if (state === 'over') UI.over.classList.remove('hidden'); }, abandoned ? 100 : 900);
}

// ---------------------------------------------------------------- update
const _mat = new T.Matrix4(), _pos = new T.Vector3(), _quat = new T.Quaternion(), _scl = new T.Vector3(), _eul = new T.Euler(), _col = new T.Color();
const Y_AXIS = new T.Vector3(0, 1, 0);

function update(dt) {
  elapsed += dt;
  // wave progression
  const newWave = 1 + Math.floor(elapsed / WAVE_TIME);
  if (newWave !== wave) {
    wave = newWave;
    showBanner('WAVE ' + wave, wave % 3 === 0 ? 'A Stone Brute champion approaches' : 'The horde grows stronger');
    Audio.wave();
    const n = 4 + wave * 2;
    for (let i = 0; i < n; i++) spawnEnemy(pickType(waveParams(wave).weights), false, null, true);
    if (wave % 3 === 0) spawnEnemy('brute', true, null, true);
  }
  // release queued spawns as room frees up
  for (let k = 0; k < 3 && spawnQueue.length && enemies.length < enemyCap(wave); k++) { const q = spawnQueue.shift(); spawnEnemy(q.type, q.elite); }
  capHitTimer = Math.max(0, capHitTimer - dt);
  const wp = waveParams(wave);
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnTimer += wp.interval;
    for (let i = 0; i < wp.batch; i++) spawnEnemy(pickType(wp.weights));
    if (Math.random() < 0.04 + wave * 0.01) { // occasional imp pack
      const a = Math.random() * 6.283, c = [clamp(Math.cos(a) * 24, -26, 26), clamp(Math.sin(a) * 24, -26, 26)];
      for (let i = 0; i < 3 + wave; i++) spawnEnemy('imp', false, c);
    }
  }
  potionTimer -= dt;
  if (potionTimer <= 0) { potionTimer = 38; dropPotion(rand(-20, 20), rand(-20, 20)); }

  // --- player movement
  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) mz -= 1;
  if (keys.KeyS || keys.ArrowDown) mz += 1;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1;
  const ml = Math.hypot(mx, mz);
  if (ml > 0) { mx /= ml; mz /= ml; player.dx = mx; player.dz = mz; }
  if (player.dashT > 0) { // Flame Step: fast, untouchable, leaves burning ground
    player.dashT -= dt;
    player.vx = player.dx * 26; player.vz = player.dz * 26;
    sk.trailAcc += dt;
    if (sk.trailAcc > 0.03) { sk.trailAcc = 0; firePatches.push({ x: player.x, z: player.z, life: rk('step') === 2 ? 3 : 2, tick: 0 }); }
    for (let i = 0; i < 3; i++) emit(player.x + rand(-0.4, 0.4), rand(0.3, 1.4), player.z + rand(-0.4, 0.4), -player.dx * 4, rand(0.5, 2), -player.dz * 4, 1, rand(0.4, 0.7), 0.1, 0.7, 0.4, 0);
  } else {
    player.vx = lerp(player.vx, mx * stats.speed, Math.min(1, dt * 14));
    player.vz = lerp(player.vz, mz * stats.speed, Math.min(1, dt * 14));
  }
  player.x += (player.vx + player.kx) * dt; player.z += (player.vz + player.kz) * dt;
  const pkd = Math.exp(-dt * 7); player.kx *= pkd; player.kz *= pkd;
  collidePillars(player, 0.45);
  const moving = Math.hypot(player.vx, player.vz) > 0.5;
  if (moving) player.walk += dt * 11;
  player.inv = Math.max(0, player.inv - dt);
  sk.dashCd = Math.max(0, sk.dashCd - dt);
  if (stats.regen && player.hp < stats.maxHp) { // Troll Blood: visible green motes while healing
    player.hp = Math.min(stats.maxHp, player.hp + stats.regen * dt);
    sk.regenFx += dt * (3 + stats.regen * 3);
    while (sk.regenFx > 1) { sk.regenFx--; const a = Math.random() * 6.283; emit(player.x + Math.cos(a) * 0.6, 0.3, player.z + Math.sin(a) * 0.6, 0, rand(1.2, 2.2), 0, 0.3, 1, 0.35, 0.35, 0.9, 0.5); }
  }
  // Ember Aegis recharge
  if (rk('aegis') && !sk.shieldReady) { sk.shieldCd -= dt; if (sk.shieldCd <= 0) { sk.shieldReady = true; ringFx(player.x, player.z, 2, 1, 0.3, 0xffd27a); Audio.shield(); } }

  // --- primary weapon (depends on the knight)
  fireTimer -= dt;
  const target = nearestEnemy(player.x, player.z, stats.range);
  if (target) {
    const desired = Math.atan2(target.x - player.x, target.z - player.z);
    player.face = angLerp(player.face, desired, Math.min(1, dt * 16));
    if (fireTimer <= 0) { fireTimer = 1 / stats.rate; fireWeapon(target, desired); player.swing = 1; }
  } else if (moving) {
    player.face = angLerp(player.face, Math.atan2(player.vx, player.vz), Math.min(1, dt * 12));
  }
  player.swing = Math.max(0, player.swing - dt * 5);

  // --- projectiles (all kinds)
  const lanceR = rk('lance');
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i];
    if (b.home) { // hex orbs + sprite sparks steer towards a foe
      if (!b.tgt || b.tgt.dead) b.tgt = nearestEnemy(b.x, b.z, 14, b.hit);
      if (b.tgt) { const want = Math.atan2(b.tgt.x - b.x, b.tgt.z - b.z); b.a = angLerp(b.a, want, Math.min(1, dt * b.home)); b.dx = Math.sin(b.a); b.dz = Math.cos(b.a); }
    }
    b.x += b.dx * b.speed * dt; b.z += b.dz * b.speed * dt; b.life -= dt; b.spin += dt * 20;
    if (b.kind === 'blade') {
      if (Math.random() < 0.6) emit(b.x, 0.9, b.z, rand(-0.3, 0.3), rand(0.2, 0.8), rand(-0.3, 0.3), 1, 0.45, 0.1, 0.35, 0.3);
      if (lanceR && Math.random() < 0.8) emit(b.x, 0.9, b.z, rand(-0.5, 0.5), rand(0.5, 1.5), rand(-0.5, 0.5), 1, 0.95, 0.75, 0.3, 0.45, -3);
    } else if (b.kind === 'jav') { if (Math.random() < 0.7) emit(b.x, 1.0, b.z, rand(-0.2, 0.2), rand(0.1, 0.5), rand(-0.2, 0.2), 0.5, 0.85, 1, 0.35, 0.3); }
    else if (b.kind === 'orb') { emit(b.x, 0.9, b.z, rand(-0.4, 0.4), rand(0.2, 0.9), rand(-0.4, 0.4), 0.9, 0.35, 1, 0.45, 0.35); }
    else if (Math.random() < 0.5) emit(b.x, 0.9, b.z, 0, rand(0.2, 0.6), 0, 1, 0.8, 0.3, 0.25, 0.25);
    let remove = b.life <= 0 || Math.abs(b.x) > ARENA || Math.abs(b.z) > ARENA || hitsPillar(b.x, b.z);
    if (!remove) for (const e of enemies) {
      if (e.dead || e.spawn < 0.4 || b.hit.includes(e)) continue;
      if ((e.x - b.x) ** 2 + (e.z - b.z) ** 2 < (e.r + (b.kind === 'orb' ? 0.45 : 0.3)) ** 2) {
        if (b.kind === 'orb') { hexBurst(b); remove = true; break; }
        const crit = Math.random() < 0.1;
        damageEnemy(e, b.dmg * (crit ? 2 : 1) * rand(0.9, 1.1), b.dx * 3, b.dz * 3, crit, b.src);
        b.hit.push(e);
        if (b.pierce-- <= 0) { remove = true; break; }
      }
    }
    if (remove) {
      if (b.kind === 'orb' && b.life <= 0) hexBurst(b);
      burst(b.x, 0.9, b.z, 5, 1, 0.6, 0.2, 2.5, 0.35, 0.3); bolts.splice(i, 1);
    }
  }

  // --- Whirling Blades
  const wr = rk('whirl');
  if (wr) {
    const n = wr + 1, R = 2.2 + wr * 0.35;
    sk.orbitA += dt * (wr === 3 ? 4.6 : 3.4);
    for (let k = 0; k < n; k++) {
      const a = sk.orbitA + k / n * 6.283, ox = player.x + Math.sin(a) * R, oz = player.z + Math.cos(a) * R;
      if (Math.random() < 0.5) emit(ox, 0.9, oz, 0, rand(0.2, 0.6), 0, 1, 0.5, 0.1, 0.35, 0.25);
      for (const e of enemies) {
        if (e.dead || e.spawn < 0.4 || (e.orbCd || 0) > elapsed) continue;
        if ((e.x - ox) ** 2 + (e.z - oz) ** 2 < (e.r + 0.55) ** 2) { e.orbCd = elapsed + 0.45; damageEnemy(e, stats.dmg * 0.7, Math.cos(a) * 3, -Math.sin(a) * 3, false, 'orbit'); }
      }
    }
  }
  // --- Cinder Ring
  if (stats.aura > 0) {
    const R = 2.3 + stats.aura * 0.5;
    aura.visible = true; aura.scale.setScalar(R); aura.position.set(player.x, 0.05, player.z); aura.rotation.z += dt * 1.5;
    auraTimer -= dt;
    if (auraTimer <= 0) {
      auraTimer = 0.45;
      for (const e of enemies) if (!e.dead && e.spawn >= 0.4 && (e.x - player.x) ** 2 + (e.z - player.z) ** 2 < (R + e.r) ** 2)
        damageEnemy(e, (4 + stats.aura * 3.5) * (stats.dmg / 12) ** 0.5, 0, 0, false, 'aura');
    }
    if (Math.random() < 0.5) { const a = Math.random() * 6.283; emit(player.x + Math.cos(a) * R, 0.2, player.z + Math.sin(a) * R, 0, rand(0.8, 2), 0, 1, 0.45, 0.1, 0.4, 0.6); }
  }
  // --- Chain Lightning
  const cr = rk('chain');
  if (cr) {
    sk.chainT -= dt;
    if (sk.chainT <= 0) {
      const first = nearestEnemy(player.x, player.z, 12);
      if (first) {
        sk.chainT = CHAIN_CD[cr];
        let px = player.x, pz = player.z, cur = first; const hit = [];
        for (let k = 0; k < CHAIN_N[cr] && cur; k++) {
          lightningFx(px, pz, cur.x, cur.z); hit.push(cur);
          px = cur.x; pz = cur.z;
          const nxt = nearestEnemy(cur.x, cur.z, 7, hit);
          damageEnemy(cur, stats.dmg * 1.3, 0, 0, false, 'chain');
          cur = nxt;
        }
        Audio.zap();
      } else sk.chainT = 0.3;
    }
  }
  // --- Ember Sprites: orbit above the knight and fire homing sparks
  const spr = rk('sprite');
  for (let k = 0; k < spr; k++) {
    sk.spriteT[k] -= dt;
    if (sk.spriteT[k] <= 0) {
      const a = elapsed * 2 + k * Math.PI, sx = player.x + Math.sin(a) * 1.6, sz = player.z + Math.cos(a) * 1.6, t = nearestEnemy(sx, sz, 13);
      if (t && bolts.length < MAX_BOLTS) {
        sk.spriteT[k] = 0.9; const ang = Math.atan2(t.x - sx, t.z - sz);
        bolts.push({ kind: 'spark', src: 'sprite', x: sx, z: sz, dx: Math.sin(ang), dz: Math.cos(ang), a: ang, life: 1.4, speed: 15, pierce: 0, hit: [], spin: 0, dmg: stats.dmg * 0.8, home: 6, tgt: t });
      } else sk.spriteT[k] = 0.25;
    }
  }
  // --- Meteor Fall: aim at the densest crowd, telegraph with a gold ring, then crash
  const mr = rk('meteor');
  if (mr) {
    sk.meteorT -= dt;
    if (sk.meteorT <= 0 && enemies.length) {
      sk.meteorT = METEOR_CD[mr];
      let bestE = null, bestN = -1;
      for (let s = 0; s < 30; s++) {
        const e = enemies[Math.floor(Math.random() * enemies.length)]; if (e.dead) continue;
        if ((e.x - player.x) ** 2 + (e.z - player.z) ** 2 > 400) continue;
        let n = 0; for (const o of enemies) if ((o.x - e.x) ** 2 + (o.z - e.z) ** 2 < 9) n++;
        if (n > bestN) { bestN = n; bestE = e; }
      }
      if (bestE) {
        const R = mr === 2 ? 4 : 3.2, tele = teleGet(0, true);
        tele.position.set(bestE.x, 0.045, bestE.z); tele.scale.set(R, R, 1);
        meteors.push({ x: bestE.x, z: bestE.z, t: 0, fall: 0.9, R, tele, o: meteorMesh() });
      }
    }
  }
  for (let i = meteors.length - 1; i >= 0; i--) {
    const m = meteors[i]; m.t += dt;
    const k = Math.min(1, m.t / m.fall);
    m.tele.material.uniforms.prog.value = k;
    const y = lerp(22, 0.4, k * k), off = (1 - k * k) * 9;
    m.o.m.position.set(m.x - off, y, m.z - off * 0.6); m.o.m.rotation.x += dt * 5; m.o.m.rotation.z += dt * 3;
    m.o.g.position.copy(m.o.m.position);
    emit(m.o.m.position.x, y, m.o.m.position.z, rand(-1, 1), rand(0, 1), rand(-1, 1), 1, rand(0.35, 0.6), 0.1, 1.0, 0.5, 1);
    if (k >= 1) {
      blast(m.x, m.z, m.R, stats.dmg * (mr === 2 ? 7 : 5), 10, 'meteor');
      Audio.meteor(); addShake(0.45);
      ringFx(m.x, m.z, 0.5, m.R * 1.5, 0.5, 0xffa030);
      burst(m.x, 0.4, m.z, 40, 1, 0.55, 0.12, 9, 0.8, 0.9, -8); burst(m.x, 0.4, m.z, 20, 0.35, 0.3, 0.28, 5, 0.9, 1.0, -3);
      m.tele.visible = false; m.o.used = false; m.o.m.visible = m.o.g.visible = false; meteors.splice(i, 1);
    }
  }
  // --- Inferno Nova: an expanding wall of fire
  const nr = rk('nova');
  if (nr) {
    sk.novaT -= dt;
    if (sk.novaT <= 0) { sk.novaT = NOVA_CD[nr]; novas.push({ x: player.x, z: player.z, r: 0.5, id: Math.random() }); ringFx(player.x, player.z, 0.5, 16, 1.0, 0xff5a10); ringFx(player.x, player.z, 0.5, 15, 0.9, 0xffc060, 0.08, 0.7); Audio.nova(); addShake(0.25); }
  }
  for (let i = novas.length - 1; i >= 0; i--) {
    const n = novas[i], r0 = n.r; n.r += dt * 16;
    for (let k = 0; k < 10; k++) { const a = Math.random() * 6.283; emit(n.x + Math.cos(a) * n.r, 0.3, n.z + Math.sin(a) * n.r, Math.cos(a) * 3, rand(1, 3), Math.sin(a) * 3, 1, rand(0.3, 0.6), 0.05, 0.9, 0.45, 0); }
    for (const e of enemies) {
      if (e.dead || e.novaId === n.id) continue;
      const d = Math.hypot(e.x - n.x, e.z - n.z);
      if (d >= r0 - e.r && d < n.r + e.r) { e.novaId = n.id; damageEnemy(e, stats.dmg * (nr === 2 ? 3.2 : 2.2), (e.x - n.x) / (d || 1) * 9, (e.z - n.z) / (d || 1) * 9, false, 'nova'); }
    }
    if (n.r > 16) novas.splice(i, 1);
  }
  // --- Flame Step trail
  for (let i = firePatches.length - 1; i >= 0; i--) {
    const f = firePatches[i]; f.life -= dt; f.tick -= dt;
    if (Math.random() < 0.55) emit(f.x + rand(-0.5, 0.5), 0.15, f.z + rand(-0.5, 0.5), 0, rand(1, 2.5), 0, 1, rand(0.35, 0.6), 0.05, 0.6, 0.45, 0);
    if (f.tick <= 0) { f.tick = 0.3; for (const e of enemies) if (!e.dead && (e.x - f.x) ** 2 + (e.z - f.z) ** 2 < (1 + e.r) ** 2) damageEnemy(e, stats.dmg * (rk('step') === 2 ? 0.6 : 0.4), 0, 0, false, 'fire'); }
    if (f.life <= 0) firePatches.splice(i, 1);
  }

  // --- enemies
  activeChargers = 0;
  for (const e of enemies) if (e.mode === 'chargeWind' || e.mode === 'charge') activeChargers++;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.dead) continue;
    e.spawn = Math.min(1, e.spawn + dt * 2);
    e.flash = Math.max(0, e.flash - dt);
    e.atkCd -= dt;
    if (e.burn > 0) { // Ignite damage over time + smoulder
      e.burn -= dt; e.burnTick = (e.burnTick || 0) - dt;
      if (Math.random() < 0.5) emit(e.x + rand(-0.3, 0.3), rand(0.6, 1.6) * e.scale, e.z + rand(-0.3, 0.3), 0, rand(1, 2), 0, 1, rand(0.3, 0.55), 0.05, 0.45, 0.4, 0);
      if (e.burnTick <= 0) { e.burnTick = 0.5; damageEnemy(e, e.burnDps * 0.5, 0, 0, false, 'burn'); if (e.dead) continue; }
    }
    const dx = player.x - e.x, dz = player.z - e.z, d = Math.hypot(dx, dz) || 0.001;
    const nx = dx / d, nz = dz / d;
    let vx = 0, vz = 0;
    if (e.spawn >= 0.5) {
      if (e.type === 'imp') {
        const weave = Math.sin(elapsed * 4 + e.phase) * 0.45;
        vx = (nx - nz * weave) * e.speed; vz = (nz + nx * weave) * e.speed;
      } else if (e.type === 'brute') {
        const bv = updateBrute(e, dt, d, nx, nz); vx = bv[0]; vz = bv[1];
      } else { // archer: keep distance, strafe, shoot. Over time they close in, so they can't hide at range forever.
        e.age += dt;
        const want = Math.max(4.5, 9.5 - Math.max(0, e.age - 7) * 0.45);
        const radial = d > want + 2 ? 1 : d < want - 2.5 ? -1 : 0;
        e.shootCd -= dt;
        e.drawing = e.shootCd < 0.45 && d < e.t.range; // telegraph: stops and glows before loosing an arrow
        const mv = e.drawing ? 0 : 1;
        vx = (nx * radial - nz * e.strafe * 0.6) * e.speed * mv; vz = (nz * radial + nx * e.strafe * 0.6) * e.speed * mv;
        if (Math.random() < dt * 0.3) e.strafe *= -1;
        if (e.shootCd <= 0 && d < e.t.range) {
          e.shootCd = rand(1.9, 2.8) / Math.min(1.6, 1 + (wave - 1) * 0.05);
          const a = Math.atan2(dx, dz) + rand(-0.06, 0.06);
          if (arrows.length < ARROW_CAP) arrows.push({ x: e.x + Math.sin(a) * 0.6, z: e.z + Math.cos(a) * 0.6, dx: Math.sin(a), dz: Math.cos(a), a, life: 2.4, dmg: e.t.shotDmg * waveParams(wave).dmgMul });
          Audio.arrow();
        }
      }
    }
    e.x += (vx + e.kx) * dt; e.z += (vz + e.kz) * dt;
    const kd = Math.exp(-dt * 8); e.kx *= kd; e.kz *= kd;
    const locked = e.mode === 'charge' || e.mode === 'chargeWind';
    e.face = angLerp(e.face, locked ? Math.atan2(e.cdx, e.cdz) : Math.atan2(dx, dz), Math.min(1, dt * (locked ? 14 : 8)));
    // contact damage
    if (e.spawn >= 0.5 && d < e.r + 0.45 && e.atkCd <= 0 && player.dashT <= 0) { e.atkCd = 0.8; hurtPlayer(e.dmg); e.kx -= nx * 4 * e.t.knock; e.kz -= nz * 4 * e.t.knock; }
  }
  // separation (n^2 on small n is fine) + pillar/wall collision
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i]; if (a.dead) continue;
    for (let j = i + 1; j < enemies.length; j++) {
      const b = enemies[j]; if (b.dead) continue;
      const dx = b.x - a.x, dz = b.z - a.z, m = a.r + b.r;
      const dd = dx * dx + dz * dz;
      if (dd < m * m && dd > 1e-6) {
        const d = Math.sqrt(dd), push = (m - d) * 0.5 / d;
        const wa = a.type === 'brute' ? 0.2 : 1, wb = b.type === 'brute' ? 0.2 : 1, ws = wa + wb;
        a.x -= dx * push * 2 * wa / ws; a.z -= dz * push * 2 * wa / ws; b.x += dx * push * 2 * wb / ws; b.z += dz * push * 2 * wb / ws;
      }
    }
    collidePillars(a, a.r);
  }
  for (const e of enemies) if (e.dead && e.tele) teleRelease(e);
  enemies = enemies.filter(e => !e.dead);

  // --- arrows
  for (let i = arrows.length - 1; i >= 0; i--) {
    const a = arrows[i];
    a.x += a.dx * 12 * dt; a.z += a.dz * 12 * dt; a.life -= dt;
    if (Math.random() < 0.4) emit(a.x, 1.1, a.z, 0, 0.2, 0, 0.35, 1, 0.25, 0.3, 0.25);
    let remove = a.life <= 0 || Math.abs(a.x) > ARENA || Math.abs(a.z) > ARENA || hitsPillar(a.x, a.z);
    if (!remove && player.dashT <= 0 && (a.x - player.x) ** 2 + (a.z - player.z) ** 2 < 0.55 * 0.55) { hurtPlayer(a.dmg); remove = true; }
    if (remove) { burst(a.x, 1.1, a.z, 5, 0.4, 1, 0.3, 2, 0.3, 0.3); arrows.splice(i, 1); }
  }

  // --- gems
  const mag2 = stats.magnet * stats.magnet;
  for (let i = gems.length - 1; i >= 0; i--) {
    const g = gems[i];
    g.t += dt;
    if (g.y > 0.35 || g.vy > 0) { g.vy -= 14 * dt; g.y = Math.max(0.35, g.y + g.vy * dt); if (g.y <= 0.35) g.vy = 0; }
    const dx = player.x - g.x, dz = player.z - g.z, dd = dx * dx + dz * dz;
    if (dd < mag2) g.pull = true;
    if (g.pull) {
      const d = Math.sqrt(dd) || 0.001, sp = 9;
      g.x += dx / d * Math.min(d, sp * dt * 1.6); g.z += dz / d * Math.min(d, sp * dt * 1.6);
    }
    if (dd < 0.5) {
      gems.splice(i, 1); Audio.gem();
      burst(player.x, 0.8, player.z, 3, 0.4, 0.8, 1, 2, 0.3, 0.3);
      gainXp(g.v);
      if (state !== 'playing') break; // a level-up froze time: finish collecting after the pick
    }
  }
  // --- potions
  for (let i = potions.length - 1; i >= 0; i--) {
    const p = potions[i];
    p.t += dt; p.life -= dt;
    const dd = (player.x - p.x) ** 2 + (player.z - p.z) ** 2;
    const canDrink = dd < 1.0 && player.hp < stats.maxHp - 0.5; // at full health the potion stays on the ground
    if (canDrink || p.life <= 0) {
      if (canDrink) {
        const amt = rk('troll') ? 52 : 35, heal = Math.min(amt, stats.maxHp - player.hp);
        player.hp = Math.min(stats.maxHp, player.hp + amt);
        dmgText(player.x, 2.2, player.z, '+' + Math.round(Math.max(heal, 0)), 'heal'); Audio.potion();
        burst(player.x, 1, player.z, 24, 0.3, 1, 0.4, 3, 0.5, 0.8, 2);
      }
      scene.remove(p.mesh); scene.remove(p.glow); potions.splice(i, 1);
    }
  }
}
// Primary weapons: blades (Ember Knight), javelins (Storm Lancer), scythe sweep (Ash Warden), homing hex orbs (Pyre Hexer).
function fireWeapon(target, base) {
  const n = stats.proj;
  if (stats.weapon === 'scythe') { // melee arc around the aim direction; Twin Flames widens it, Searing Lance lengthens it
    const arc = Math.min(Math.PI * 2, 2.4 + (n - 1) * 0.9), R = stats.range - 0.6 + rk('lance') * 0.5;
    for (const e of enemies) {
      if (e.dead || e.spawn < 0.4) continue;
      const dx = e.x - player.x, dz = e.z - player.z, d = Math.hypot(dx, dz);
      if (d > R + e.r) continue;
      let da = Math.atan2(dx, dz) - base; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
      if (Math.abs(da) <= arc / 2 + 0.15) { const crit = Math.random() < 0.1; damageEnemy(e, stats.dmg * (crit ? 2 : 1) * rand(0.9, 1.1), dx / (d || 1) * 5, dz / (d || 1) * 5, crit, 'weapon'); }
    }
    sweepFx(player.x, player.z, base, arc, R);
    for (let k = 0; k < 14; k++) { const a = base + rand(-arc / 2, arc / 2), r = rand(R * 0.5, R); emit(player.x + Math.sin(a) * r, 0.7, player.z + Math.cos(a) * r, Math.sin(a) * 2, rand(0.5, 1.5), Math.cos(a) * 2, 1, 0.55, 0.15, 0.5, 0.35); }
    Audio.whoosh(); return;
  }
  const kind = stats.weapon, spread = kind === 'orb' ? 0.5 : kind === 'jav' ? 0.12 : 0.16;
  for (let i = 0; i < n && bolts.length < MAX_BOLTS; i++) {
    const a = base + (i - (n - 1) / 2) * spread;
    const b = { kind, src: 'weapon', x: player.x + Math.sin(a) * 0.6, z: player.z + Math.cos(a) * 0.6, dx: Math.sin(a), dz: Math.cos(a), a, life: 1.1, speed: 24, pierce: stats.pierce, hit: [], spin: 0, dmg: stats.dmg };
    if (kind === 'jav') { b.speed = 32; b.life = 1.0; }
    if (kind === 'orb') { b.speed = 15; b.life = 1.6; b.home = 5; b.tgt = target; }
    bolts.push(b);
  }
  Audio.shoot();
}
// Pyre Hexer orb impact: area explosion (Searing Lance widens it)
function hexBurst(b) {
  const R = 1.7 + rk('lance') * 0.5 + stats.pierce * 0.2;
  for (const e of enemies) if (!e.dead && e.spawn >= 0.4 && (e.x - b.x) ** 2 + (e.z - b.z) ** 2 < (R + e.r) ** 2) {
    const crit = Math.random() < 0.1; damageEnemy(e, b.dmg * (crit ? 2 : 1) * rand(0.9, 1.1), b.dx * 3, b.dz * 3, crit, 'weapon');
  }
  ringFx(b.x, b.z, 0.3, R, 0.3, 0xe07bff);
  burst(b.x, 0.9, b.z, 16, 0.95, 0.4, 1, 5, 0.5, 0.45, -4);
}
function tryDash() {
  if (!rk('step') || sk.dashCd > 0 || player.dashT > 0) return;
  sk.dashCd = DASH_CD[rk('step')]; player.dashT = 0.24; player.inv = Math.max(player.inv, 0.34);
  Audio.dash(); ringFx(player.x, player.z, 0.4, 2.2, 0.3, 0xff8a20);
}
// Stone Brute: chases, but also has a telegraphed ground slam (red ring fills, then AoE + knockback)
// and a telegraphed charge (red lane fills, then a fast straight rush that stops at walls and pillars).
const SLAM_R = 3.1, CHARGE_LEN = 12, CHARGE_SPEED = 13;
let activeChargers = 0;
function teleRelease(e) { if (e.tele) { e.tele.visible = false; e.tele = null; } }
function updateBrute(e, dt, d, nx, nz) {
  e.slamCd -= dt; e.chargeCd -= dt; e.modeT += dt;
  const R = SLAM_R * e.scale;
  switch (e.mode) {
    case 'slamWind': {
      const W = 0.95;
      e.tele.position.set(e.x, 0.04, e.z); e.tele.scale.set(R, R, 1); e.tele.material.uniforms.prog.value = Math.min(1, e.modeT / W);
      if (e.modeT >= W) {
        if (d < R + 0.45) { hurtPlayer(e.dmg * 1.15); player.kx += nx * 12; player.kz += nz * 12; }
        addShake(0.35); Audio.slam();
        for (let k = 0; k < 28; k++) { const a = k / 28 * 6.283; emit(e.x + Math.cos(a) * R * 0.9, 0.2, e.z + Math.sin(a) * R * 0.9, Math.cos(a) * 3, rand(1, 3), Math.sin(a) * 3, 1, 0.55, 0.2, 0.7, 0.6, -6); }
        burst(e.x, 0.3, e.z, 20, 0.7, 0.6, 0.5, 5, 0.6, 0.7);
        teleRelease(e); e.mode = 'recover'; e.modeT = 0; e.slamCd = rand(3.2, 4.4);
      }
      return [0, 0];
    }
    case 'chargeWind': {
      const W = 0.85;
      e.tele.position.set(e.x, 0.04, e.z); e.tele.rotation.y = Math.atan2(-e.cdx, -e.cdz);
      e.tele.scale.set(e.r * 2.2, CHARGE_LEN, 1); e.tele.material.uniforms.prog.value = Math.min(1, e.modeT / W);
      if (e.modeT >= W) { teleRelease(e); e.mode = 'charge'; e.modeT = 0; e.hitThisCharge = false; Audio.charge(); }
      return [0, 0];
    }
    case 'charge': {
      if (!e.hitThisCharge && d < e.r + 0.6) { e.hitThisCharge = true; player.inv = 0; hurtPlayer(e.dmg); player.kx += e.cdx * 13 - e.cdz * 4; player.kz += e.cdz * 13 + e.cdx * 4; }
      if (Math.random() < 0.7) emit(e.x + rand(-0.6, 0.6), 0.15, e.z + rand(-0.6, 0.6), -e.cdx * 2, rand(0.5, 1.5), -e.cdz * 2, 0.6, 0.5, 0.4, 0.8, 0.5, -1);
      const lim = ARENA - e.r - 0.15;
      let stop = e.modeT * CHARGE_SPEED >= CHARGE_LEN || Math.abs(e.x) >= lim || Math.abs(e.z) >= lim;
      for (const [px, pz] of PILLARS) if ((e.x - px) ** 2 + (e.z - pz) ** 2 < (PILLAR_R + e.r + 0.15) ** 2) stop = true;
      if (stop) { e.mode = 'recover'; e.modeT = 0; e.chargeCd = rand(6, 9); addShake(0.15); burst(e.x, 0.4, e.z, 10, 0.7, 0.6, 0.5, 3, 0.5, 0.5); }
      return [e.cdx * CHARGE_SPEED, e.cdz * CHARGE_SPEED];
    }
    case 'recover':
      if (e.modeT > 0.65) { e.mode = 'chase'; e.modeT = 0; }
      return [nx * e.speed * 0.25, nz * e.speed * 0.25];
    default: // chase
      if (d < R * 0.8 + 0.4 && e.slamCd <= 0) { e.mode = 'slamWind'; e.modeT = 0; e.tele = teleGet(0); }
      else if (d > 6 && d < 15 && e.chargeCd <= 0 && e.spawn >= 1 && activeChargers < 3) { // at most 3 charges telegraphed at once
        activeChargers++; e.mode = 'chargeWind'; e.modeT = 0; e.cdx = nx; e.cdz = nz; e.tele = teleGet(1); }
      return [nx * e.speed, nz * e.speed];
  }
}
function angLerp(a, b, t) { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * t; }

// ---------------------------------------------------------------- render sync
function syncScene(dt, time) {
  // knight
  const bob = Math.abs(Math.sin(player.walk)) * 0.08;
  knight.position.set(player.x, bob, player.z);
  knight.rotation.y = player.face;
  knight.rotation.z = Math.sin(player.walk) * 0.05;
  knight.visible = player.alive || state !== 'over';
  const sw = knight.userData.sword;
  sw.rotation.x = 0.9 - Math.sin(player.swing * Math.PI) * 1.9;
  sw.rotation.z = -player.swing * 0.6;
  selectRing.position.set(player.x, 0.03, player.z);
  lantern.position.set(player.x, 3.6, player.z + 1.0);
  selectRing.material.opacity = player.inv > 0 ? 0.9 : 0.45;

  // enemies → instance matrices
  const counts = { imp: 0, brute: 0, archer: 0 };
  let pi = 0;
  for (const e of enemies) {
    const t = e.t, idx = counts[e.type]++;
    // shadow proxy (low-poly, layer 1)
    const ps = e.scale * Math.min(1, e.spawn * 1.3);
    _pos.set(e.x, 0, e.z); _quat.identity(); _scl.set(t.proxy[0] * 2 * ps, t.proxy[1] * ps, t.proxy[0] * 2 * ps);
    enemyProxy.setMatrixAt(pi++, _mat.compose(_pos, _quat, _scl));
    const s = e.scale * (0.4 + 0.6 * Math.min(1, e.spawn * 1.3));
    const rise = (Math.min(1, e.spawn * 1.5) - 1) * 1.2;
    let bobY = 0, tilt = 0;
    if (e.type === 'imp') { bobY = 0.1 + Math.abs(Math.sin(time * 14 + e.phase)) * 0.18; tilt = 0.25; }
    else if (e.type === 'brute') {
      bobY = Math.abs(Math.sin(time * 4 + e.phase)) * 0.08; tilt = Math.sin(time * 4 + e.phase) * 0.06;
      if (e.mode === 'slamWind') { bobY = Math.min(1, e.modeT / 0.95) * 0.5; tilt = 0; }
      else if (e.mode === 'chargeWind') { bobY = -0.15; tilt = Math.sin(time * 40) * 0.05; }
      else if (e.mode === 'charge') { tilt = 0; bobY = Math.abs(Math.sin(time * 16)) * 0.15; }
    }
    else { bobY = Math.sin(time * 3 + e.phase) * 0.05; }
    _pos.set(e.x, rise + bobY, e.z);
    _eul.set(e.type === 'imp' ? tilt : 0, e.face, e.type === 'brute' ? tilt : 0, 'YXZ');
    _quat.setFromEuler(_eul);
    const sq = e.flash > 0 ? 1.12 : 1;
    _scl.set(s * sq, s / sq, s * sq);
    _mat.compose(_pos, _quat, _scl);
    t.mesh.setMatrixAt(idx, _mat);
    const warn = e.mode === 'slamWind' || e.mode === 'chargeWind' ? 0.5 + 0.5 * Math.sin(time * 30) : 0;
    if (e.flash > 0) _col.setRGB(4, 4, 4);
    else if (e.burn > 0) { const f = 0.75 + 0.25 * Math.sin(time * 20 + e.phase); _col.setRGB(1.35 * f + 0.25, 0.62 * f + 0.1, 0.22); } // Ignite: burning foes glow
    else if (warn) _col.setRGB(1.6 + warn, 0.7, 0.5);               // brute wind-up: pulsing red
    else if (e.drawing) _col.setRGB(1.1, 1.9, 1.1);                  // archer drawing the bow: green glow
    else if (e.elite) _col.setRGB(1.5, 1.1, 0.7); else _col.setRGB(1, 1, 1);
    t.mesh.setColorAt(idx, _col);
  }
  enemyProxy.count = pi; enemyProxy.instanceMatrix.needsUpdate = true;
  for (const k in ETYPES) {
    const m = ETYPES[k].mesh; m.count = counts[k];
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }
  // projectiles, one instanced mesh per kind
  const bc = { blade: 0, jav: 0, orb: 0, shard: 0, spark: 0 }, lanceS = rk('lance') ? 1.35 + rk('lance') * 0.2 : 1;
  for (let i = 0; i < bolts.length; i++) {
    const b = bolts[i], m = BOLT_MESH[b.kind];
    if (b.kind === 'orb' || b.kind === 'spark') { const p = 1 + Math.sin(time * 18 + i) * 0.12; _eul.set(0, b.a, 0, 'YXZ'); _scl.set(p, p, p); }
    else { _eul.set(0, b.a, b.kind === 'jav' ? 0 : b.spin, 'YXZ'); if (b.kind === 'blade' || b.kind === 'jav') _scl.set(1, 1, lanceS); else _scl.set(1, 1, 1); }
    _pos.set(b.x, b.kind === 'jav' ? 1.0 : 0.9, b.z); _quat.setFromEuler(_eul);
    m.setMatrixAt(bc[b.kind]++, _mat.compose(_pos, _quat, _scl));
  }
  for (const k in BOLT_MESH) { BOLT_MESH[k].count = bc[k]; BOLT_MESH[k].instanceMatrix.needsUpdate = true; }
  // Searing Lance: blades turn white-hot
  boltMesh.material.color.setRGB(rk('lance') ? 1.6 : 1, rk('lance') ? 1.5 : 1, rk('lance') ? 1.3 : 1);
  // Whirling Blades
  const wr = rk('whirl');
  orbitMesh.count = wr ? wr + 1 : 0;
  for (let k = 0; k < orbitMesh.count; k++) {
    const a = sk.orbitA + k / orbitMesh.count * 6.283, R = 2.2 + wr * 0.35;
    _pos.set(player.x + Math.sin(a) * R, 0.9, player.z + Math.cos(a) * R); _eul.set(0, a + Math.PI / 2, time * 14, 'YXZ'); _quat.setFromEuler(_eul); _scl.set(1, 1, 1);
    orbitMesh.setMatrixAt(k, _mat.compose(_pos, _quat, _scl));
  }
  orbitMesh.instanceMatrix.needsUpdate = true;
  // Ember Sprites
  spriteMeshes.forEach((s, k) => {
    const on = k < rk('sprite'); s.core.visible = s.glow.visible = on; if (!on) return;
    const a = elapsed * 2 + k * Math.PI, y = 2.1 + Math.sin(time * 3 + k) * 0.2;
    s.core.position.set(player.x + Math.sin(a) * 1.6, y, player.z + Math.cos(a) * 1.6); s.glow.position.copy(s.core.position);
    const p = 2.2 + Math.sin(time * 11 + k) * 0.35; s.glow.scale.set(p, p, 1);
    if (Math.random() < 0.6) emit(s.core.position.x, y - 0.1, s.core.position.z, rand(-0.3, 0.3), rand(-0.5, 0.2), rand(-0.3, 0.3), 1, 0.6, 0.15, 0.35, 0.4, 0);
  });
  // Ember Aegis shell
  shieldMesh.visible = rk('aegis') > 0 && sk.shieldReady && player.alive;
  if (shieldMesh.visible) {
    shieldMesh.position.set(player.x, 1.05, player.z); shieldMesh.rotation.y = time * 0.8; shieldMesh.rotation.x = Math.sin(time * 0.5) * 0.3;
    shieldMesh.material.opacity = 0.3 + Math.sin(time * 4) * 0.1; shieldMesh.scale.setScalar(KNIGHT_LOOK[knightId].scale / 1.35);
  }
  for (let i = 0; i < arrows.length; i++) {
    const a = arrows[i];
    _pos.set(a.x, 1.1, a.z); _quat.setFromAxisAngle(Y_AXIS, a.a); _scl.set(1, 1, 1);
    arrowMesh.setMatrixAt(i, _mat.compose(_pos, _quat, _scl));
  }
  arrowMesh.count = arrows.length; arrowMesh.instanceMatrix.needsUpdate = true;
  for (let i = 0; i < gems.length; i++) {
    const g = gems[i], sz = g.v >= 20 ? 2 : g.v >= 5 ? 1.5 : g.v >= 2 ? 1.2 : 1;
    _pos.set(g.x, g.y + Math.sin(time * 3 + g.t) * 0.08, g.z); _quat.setFromAxisAngle(Y_AXIS, time * 2 + g.t); _scl.set(sz, sz * 1.3, sz);
    gemMesh.setMatrixAt(i, _mat.compose(_pos, _quat, _scl));
    gemMesh.setColorAt(i, GEM_COLORS[g.v >= 20 ? 20 : g.v >= 5 ? 5 : g.v >= 2 ? 2 : 1]);
  }
  gemMesh.count = gems.length; gemMesh.instanceMatrix.needsUpdate = true; if (gemMesh.instanceColor) gemMesh.instanceColor.needsUpdate = true;
  for (const p of potions) {
    const y = 0.15 + Math.sin(time * 2.5 + p.t) * 0.12;
    p.mesh.position.set(p.x, y, p.z); p.mesh.rotation.y = time + p.t;
    p.glow.position.set(p.x, y + 0.35, p.z);
    p.mesh.visible = p.glow.visible = !(p.life < 5 && Math.sin(time * 20) > 0);
  }

  // torches flicker: layered sines (time based, frame-rate independent) instead of per-frame random noise;
  // the pillar lights also sway a few cm so their shadows breathe with the flame
  LIGHTU.uTime.value = time;
  for (const t of torches) {
    const sd = t.seed;
    const f = 0.88 + 0.055 * Math.sin(time * 7.3 + sd) + 0.04 * Math.sin(time * 13.1 + sd * 1.7) + 0.025 * Math.sin(time * 23.9 + sd * 0.6) * Math.sin(time * 2.1 + sd);
    if (t.light) {
      t.light.intensity = t.base * f;
      t.light.position.set(t.x + Math.sin(time * 3.1 + sd) * 0.06, TORCH_Y + Math.sin(time * 5.3 + sd) * 0.04, t.z + Math.cos(time * 2.7 + sd) * 0.06);
    }
    t.flames.forEach((fl, i) => {
      const s = 0.9 + Math.sin(time * (9 + i * 3) + sd + i) * 0.12;
      fl.scale.set((t.small ? 0.6 : 1.1 - i * 0.2) * s, (t.small ? 1.0 : 1.9 - i * 0.3) * s * f, 1);
    });
    t.glow.material.opacity = (t.small ? 0.35 : 0.5) * f;
    if (!t.small && Math.random() < dt * 14) emit(t.x + rand(-0.3, 0.3), 4.0, t.z + rand(-0.3, 0.3), rand(-0.3, 0.3), rand(1.5, 3), rand(-0.3, 0.3), 1, rand(0.35, 0.6), 0.1, 0.25, rand(1, 1.8), 0.4);
  }
  updateShadowBudget();
  window._rune.material.opacity = 0.25 + Math.sin(time * 1.3) * 0.08;

  if (camOverride) { camera.position.set(...camOverride.pos); camera.lookAt(...camOverride.look); return; } // debug close-ups
  if (state === 'title') { // cinematic orbit that shows off the courtyard and the night sky
    const a = time * 0.08;
    camera.position.set(Math.sin(a) * 34, 9, Math.cos(a) * 34);
    camera.lookAt(0, 4, 0);
    return;
  }
  // camera follow with shake; pushes in on the knight during the level-up freeze
  camZoom = lerp(camZoom, state === 'levelfx' || state === 'levelup' ? 0.78 : 1, Math.min(1, (dt || 0.016) * 4));
  const tx = player.x * 0.92, tz = player.z * 0.92, oy = CAM_OFF.y * camZoom, oz = CAM_OFF.z * camZoom;
  camera.position.x = lerp(camera.position.x, tx + CAM_OFF.x, Math.min(1, dt * 5));
  camera.position.z = lerp(camera.position.z, tz + oz, Math.min(1, dt * 5));
  camera.position.y = oy;
  const sx = (Math.random() - 0.5) * shake * 0.6, sz = (Math.random() - 0.5) * shake * 0.6;
  camera.lookAt(camera.position.x - CAM_OFF.x + sx, 0.5, camera.position.z - oz + sz);
  shake = Math.max(0, shake - dt * 2.5);
  hurtFlash = Math.max(0, hurtFlash - dt * 2.5);
  UI.vignette.style.opacity = Math.max(hurtFlash, player.hp / stats.maxHp < 0.3 ? 0.35 + Math.sin(time * 6) * 0.15 : 0);
}

// ---------------------------------------------------------------- HUD
let hudAcc = 0;
function updateHUD() {
  const hpP = clamp(player.hp / stats.maxHp, 0, 1) * 100;
  UI.hpFill.style.width = hpP + '%'; UI.hpGhost.style.width = hpP + '%';
  UI.hpText.textContent = `${Math.ceil(player.hp)} / ${stats.maxHp}`;
  const maxed = level >= MAX_LEVEL;
  UI.xpFill.style.width = (maxed ? clamp(overflowXp / 25, 0, 1) : clamp(xp / xpNext, 0, 1)) * 100 + '%';
  UI.xpFill.classList.toggle('max', maxed); UI.lvlBadge.classList.toggle('max', maxed);
  UI.lvlBadge.textContent = level;
  UI.xpText.textContent = maxed ? `LEVEL ${MAX_LEVEL} · MAX  ·  XP condenses into embers` : `LEVEL ${level} / ${MAX_LEVEL}  ·  XP ${Math.floor(xp)} / ${xpNext}`;
  UI.runEmbers.textContent = runEmbers;
  // cooldown overlays on the skill chips
  for (const c of UI.skills.children) {
    const id = c.dataset.id; let f = -1;
    if (id === 'aegis') f = sk.shieldReady ? 0 : sk.shieldCd / AEGIS_CD[rk('aegis')];
    else if (id === 'step') f = sk.dashCd / DASH_CD[rk('step')];
    else if (id === 'meteor') f = 1 - sk.meteorT / METEOR_CD[rk('meteor')];
    else if (id === 'nova') f = 1 - sk.novaT / NOVA_CD[rk('nova')];
    else if (id === 'phoenix') f = revives > 0 ? 0 : 1;
    if (f < 0) continue;
    if (id === 'meteor' || id === 'nova') f = 1 - f;
    f = clamp(f, 0, 1);
    c.lastChild.style.height = (f * 100).toFixed(0) + '%';
    c.classList.toggle('ready', f <= 0.001);
  }
  UI.wave.textContent = 'WAVE ' + wave;
  UI.timer.textContent = String(Math.floor(elapsed / 60)).padStart(2, '0') + ':' + String(Math.floor(elapsed % 60)).padStart(2, '0');
  UI.nextWave.style.width = ((elapsed % WAVE_TIME) / WAVE_TIME * 100) + '%';
  UI.kills.textContent = kills;
  const full = capHitTimer > 0;
  UI.horde.classList.toggle('hidden', !full);
  if (full) UI.horde.textContent = spawnQueue.length ? `HORDE AT FULL STRENGTH · ${spawnQueue.length} WAITING` : 'HORDE AT FULL STRENGTH';
}

// ---------------------------------------------------------------- adaptive resolution (keeps 60 fps on weaker GPUs)
let slowSamples = 0, fastSamples = 0, pixelRatio = renderer.getPixelRatio();
const baseRatio = pixelRatio;
let maxRatio = pixelRatio;
function adaptQuality(fps) {
  if (document.hidden || qualityMode !== 'auto') return;
  if (fps < 50) { slowSamples++; fastSamples = 0; } else if (fps > 58) { fastSamples++; slowSamples = 0; } else { slowSamples = fastSamples = 0; }
  // slow: first spread shadow-map updates over more frames, then lower resolution; fast: undo in reverse order
  if (slowSamples >= 3) {
    if (!shadowQLocked && shadowQ > 0) shadowQ--;
    else if (pixelRatio > 0.6) { pixelRatio = Math.max(0.6, pixelRatio - 0.15); applyRatio(); }
    slowSamples = 0;
  } else if (fastSamples >= 10) {
    if (pixelRatio < maxRatio) { pixelRatio = Math.min(maxRatio, pixelRatio + 0.1); applyRatio(); }
    else if (!shadowQLocked && shadowQ < 2) shadowQ++;
    fastSamples = 0;
  }
}
// Settings > Quality. Auto keeps the adaptive behaviour; the fixed levels lock the shadow budget and cap resolution.
let qualityMode = 'auto', lowFx = false;
function setQuality(q) {
  if (qParam !== null && /^[012]$/.test(qParam)) return; // ?q= URL override wins (used by the automated tests)
  qualityMode = q;
  const fixed = { low: [0, 0.75], medium: [1, 1.0], high: [2, Math.min(1.5, window.devicePixelRatio || 1)] }[q];
  lowFx = q === 'low';
  if (fixed) { shadowQ = fixed[0]; shadowQLocked = true; maxRatio = fixed[1]; pixelRatio = fixed[1]; applyRatio(); }
  else { shadowQLocked = false; maxRatio = baseRatio; }
}
function applyRatio() {
  renderer.setPixelRatio(pixelRatio); renderer.setSize(window.innerWidth, window.innerHeight);
  particleMat.uniforms.scale.value = window.innerHeight * pixelRatio * 0.5;
}

// ---------------------------------------------------------------- main loop
let lastT = performance.now(), fpsAcc = 0, fpsFrames = 0, time = 0, camOverride = null, camZoom = 1;
resetGame();
applySettings(); renderMenu();
camera.position.set(CAM_OFF.x, CAM_OFF.y, player.z + CAM_OFF.z);
function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - lastT) / 1000; lastT = now;
  fpsAcc += dt; fpsFrames++;
  if (fpsAcc >= 0.5) { const fps = fpsFrames / fpsAcc; UI.fps.textContent = Math.round(fps); fpsAcc = 0; fpsFrames = 0; adaptQuality(fps); }
  const rawDt = dt;
  if (dt > 0.05) dt = 0.05;
  if (dt < 0) dt = 0;
  time += dt;

  if (state === 'playing') update(dt);
  else if (state === 'title') { // slow orbit-ish idle on the title screen
    player.face += dt * 0.5;
  } else if (state === 'levelfx') { levelFxT -= Math.min(0.25, rawDt); if (levelFxT <= 0) openLevelUp(); } // real time, so slow machines don't stretch the freeze
  const frozen = state === 'paused' || state === 'levelup';
  if (!frozen) { updateParticles(dt); updateDmgText(dt); updateRings(dt); updatePillar(dt); updateLightning(dt); updateSweeps(dt); }
  if (bannerTimer > 0) { bannerTimer -= dt; if (bannerTimer <= 0) UI.banner.classList.remove('show'); }
  if (flashT > 0) flashT = Math.max(0, flashT - dt * 1.6);
  UI.flash.style.opacity = flashT.toFixed(3);
  syncScene(frozen ? 0 : dt, time);
  hudAcc += dt;
  if (state !== 'title' && state !== 'over' && hudAcc > 0.05) { hudAcc = 0; updateHUD(); }
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);

// Debug / test hook (used by the automated headless test; harmless in normal play)
window.__ember = {
  get state() { return state; }, get player() { return player; }, get enemies() { return enemies; }, get stats() { return stats; },
  get wave() { return wave; }, get kills() { return kills; }, get level() { return level; }, get gems() { return gems; }, get potions() { return potions; },
  start: startGame, skip(sec) { elapsed += sec; }, pickCard, renderer, spawn: spawnEnemy, meta: Meta,
  get ranks() { return ranks; }, get xp() { return xp; }, get xpNext() { return xpNext; }, get choices() { return cardChoices.map(c => c.id); },
  get sk() { return sk; }, get runEmbers() { return runEmbers; }, get bolts() { return bolts; }, get knight() { return knightId; },
  gainXp, xpFor, toMenu, endRun, openLevelUp, openForge, tryDash, get quality() { return { qualityMode, shadowQ, pixelRatio }; },
  grant(id) { ranks[id] = rk(id) + 1; if (SKILL_APPLY[id]) SKILL_APPLY[id](ranks[id]); renderSkillChips(); }, // test helper
  cam(pos, look) { camOverride = pos ? { pos, look } : null; }, get shadowQ() { return shadowQ; }, get spawnQueue() { return spawnQueue; },
  sim(sec, bot, manual) { // run the simulation headlessly at a fixed 60 Hz step (for automated balance tests)
    for (let i = 0; i < sec * 60; i++) {   // manual: stop at a level-up instead of auto-picking a random skill
      if (state === 'levelfx') { if (manual) break; openLevelUp(); }
      if (state === 'levelup' && !manual) pickCard(Math.floor(Math.random() * cardChoices.length));
      if (state !== 'playing') break;
      if (bot) bot(keys, player, enemies);
      update(1 / 60);
    }
    return { state, t: elapsed, wave, kills, level, hp: player.hp, enemies: enemies.length, gems: gems.length };
  },
};
})();

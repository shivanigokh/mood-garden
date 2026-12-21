// Finding post-its in a camera frame, cutting each one out straight, and reading it.
// All of it runs on this computer: colour detection on a small copy of the frame,
// and text reading with Tesseract (vendored in vendor/tesseract).

export const COLOURS = {
  yellow: '#ffe66d',
  orange: '#ffb366',
  pink: '#ff9ecf',
  green: '#a8e6a1',
  blue: '#9fd3ff',
  purple: '#c9b3ff',
  white: '#f7f7f2',
};

// hue (degrees) to the nearest post-it colour name
function colourName(h, s, v) {
  if (s < 0.16) return 'white';
  if (h >= 300 || h < 15) return 'pink';
  if (h < 40) return 'orange';
  if (h < 72) return 'yellow';
  if (h < 165) return 'green';
  if (h < 250) return 'blue';
  return 'purple';
}

function rgb2hsv(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, mx ? d / mx : 0, mx / 255];
}

// Find post-it shaped blobs of bright, coloured paper.
// data: RGBA of a small frame (w x h). Returns rects in that frame's pixels:
// { cx, cy, a, b, angle, colour, fill } where a/b are the half widths along the note's axes.
export function detect(data, w, h) {
  const n = w * h;
  const m = new Uint8Array(n), hue = new Float32Array(n);
  // grey-world white balance: warm room light makes walls and skin look tinted,
  // so judge colours against the frame's average instead of pure white
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < n; i++) { mr += data[i * 4]; mg += data[i * 4 + 1]; mb += data[i * 4 + 2]; }
  const grey = (mr + mg + mb) / 3;
  const clampG = (x) => Math.min(1.6, Math.max(0.65, x));
  const gr = clampG(grey / Math.max(1, mr)), gg = clampG(grey / Math.max(1, mg)), gb = clampG(grey / Math.max(1, mb));
  for (let i = 0; i < n; i++) {
    const r = Math.min(255, data[i * 4] * gr), g = Math.min(255, data[i * 4 + 1] * gg), b = Math.min(255, data[i * 4 + 2] * gb);
    const [hh, s, v] = rgb2hsv(r, g, b);
    hue[i] = hh;
    // coloured paper is bright and clearly tinted; walls are greyer
    let tinted = s > 0.2 && v > 0.45 && Math.max(r, g, b) - Math.min(r, g, b) > 30;
    // skin and warm wood: orange-ish but dull (orange notes are far more saturated)
    if (tinted && hh >= 0 && hh < 48 && s < 0.5) tinted = false;
    m[i] = tinted ? 1 : 0;
  }
  // close small gaps (handwriting on the note breaks the colour up): dilate then erode
  const dil = morph(m, w, h, 2, true), mask = morph(dil, w, h, 2, false);
  // connected blobs
  const lab = new Int32Array(n), stack = new Int32Array(n);
  const out = [];
  let cur = 0;
  const minA = n * 0.0035, maxA = n * 0.5;
  for (let s0 = 0; s0 < n; s0++) {
    if (!mask[s0] || lab[s0]) continue;
    cur++;
    let sp = 0, area = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, hx = 0, hy = 0;
    stack[sp++] = s0;
    lab[s0] = cur;
    const pts = [];
    while (sp) {
      const p = stack[--sp];
      const x = p % w, y = (p / w) | 0;
      area++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (m[p]) { const a = (hue[p] * Math.PI) / 180; hx += Math.cos(a); hy += Math.sin(a); }
      if ((area & 3) === 0) pts.push(p);
      if (x > 0 && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = cur; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = cur; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !lab[p - w]) { lab[p - w] = cur; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !lab[p + w]) { lab[p + w] = cur; stack[sp++] = p + w; }
    }
    if (area < minA || area > maxA) continue;
    const cx = sx / area, cy = sy / area;
    const cxx = sxx / area - cx * cx, cyy = syy / area - cy * cy, cxy = sxy / area - cx * cy;
    let ang = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
    // for a square the covariance has no direction: use the outline's extent to pick the turn
    ang = bestAngle(pts, w, cx, cy, ang);
    const ca = Math.cos(ang), sa = Math.sin(ang);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pts) {
      const x = (p % w) - cx, y = ((p / w) | 0) - cy;
      const u = x * ca + y * sa, v = -x * sa + y * ca;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const a = (u1 - u0) / 2 + 0.5, b = (v1 - v0) / 2 + 0.5;
    const fill = area / (4 * a * b);
    const aspect = Math.max(a, b) / Math.max(1, Math.min(a, b));
    if (fill < 0.82 || aspect > 2.4) continue; // a hand or face is rounder than a note
    // touching the frame edge: probably cut off
    if (cx - Math.max(a, b) < 1 || cy - Math.max(a, b) < 1 || cx + Math.max(a, b) > w - 2 || cy + Math.max(a, b) > h - 2) continue;
    let hh = (Math.atan2(hy, hx) * 180) / Math.PI;
    if (hh < 0) hh += 360;
    // middle of the note gives the paper colour
    const ci = (Math.round(cy) * w + Math.round(cx)) * 4;
    const [, s2, v2] = rgb2hsv(Math.min(255, data[ci] * gr), Math.min(255, data[ci + 1] * gg), Math.min(255, data[ci + 2] * gb));
    const oc = (u0 + u1) / 2, ov = (v0 + v1) / 2; // centre of the box, not of the mass
    out.push({ cx: cx + oc * ca - ov * sa, cy: cy + oc * sa + ov * ca, a, b, angle: ang, colour: colourName(hh, Math.max(s2, 0.3), v2), fill });
  }
  return out;
}

// turn the box so it is as tight as possible (between -45 and 45 degrees)
function bestAngle(pts, w, cx, cy, guess) {
  let best = guess, bestA = Infinity;
  const tries = [];
  for (let d = -45; d < 45; d += 3) tries.push((d * Math.PI) / 180);
  for (const t of tries) {
    const ca = Math.cos(t), sa = Math.sin(t);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let k = 0; k < pts.length; k += 2) {
      const p = pts[k];
      const x = (p % w) - cx, y = ((p / w) | 0) - cy;
      const u = x * ca + y * sa, v = -x * sa + y * ca;
      if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
    }
    const A = (u1 - u0) * (v1 - v0);
    if (A < bestA) { bestA = A; best = t; }
  }
  return best;
}

function morph(src, w, h, r, grow) {
  // separable square min/max filter
  const tmp = new Uint8Array(src.length), out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = grow ? 0 : 1;
    for (let k = -r; k <= r; k++) {
      const xx = Math.min(w - 1, Math.max(0, x + k));
      const s = src[y * w + xx];
      if (grow ? s : !s) { v = grow ? 1 : 0; break; }
    }
    tmp[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = grow ? 0 : 1;
    for (let k = -r; k <= r; k++) {
      const yy = Math.min(h - 1, Math.max(0, y + k));
      const s = tmp[yy * w + x];
      if (grow ? s : !s) { v = grow ? 1 : 0; break; }
    }
    out[y * w + x] = v;
  }
  return out;
}

// Cut one note out of the full-size frame, turned straight. scale: full / small.
export function crop(src, rect, scale, size = 320) {
  const a = rect.a * scale * 0.97, b = rect.b * scale * 0.97;
  const outW = a >= b ? size : Math.round((size * a) / b), outH = a >= b ? Math.round((size * b) / a) : size;
  const c = document.createElement('canvas');
  c.width = outW; c.height = outH;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.translate(outW / 2, outH / 2);
  g.scale(outW / (2 * a), outH / (2 * b));
  g.rotate(-rect.angle);
  g.drawImage(src, -rect.cx * scale, -rect.cy * scale);
  return c;
}

// a small fingerprint of the note's ink, to spot a note that is already on the wall
export function fingerprint(canvas) {
  const c = document.createElement('canvas');
  c.width = 16; c.height = 16;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data;
  const lum = [];
  for (let i = 0; i < 256; i++) lum.push(d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11);
  const avg = lum.reduce((s, x) => s + x, 0) / 256;
  return lum.map((x) => (x < avg - 6 ? '1' : '0')).join('');
}
export function fpDistance(a, b) {
  if (!a || !b || a.length !== b.length) return 999;
  let d = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d++;
  return d;
}

// Make the ink stand out for reading: even out the lighting, then black ink on white.
export function inkOnly(canvas) {
  const W = Math.max(canvas.width, 600), H = Math.round((W * canvas.height) / canvas.width);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, W, H);
  const img = g.getImageData(0, 0, W, H), d = img.data;
  // paper brightness: a blurred copy
  const bw = 24, bh = Math.max(2, Math.round((24 * H) / W));
  const bc = document.createElement('canvas');
  bc.width = bw; bc.height = bh;
  const bg = bc.getContext('2d', { willReadFrequently: true });
  bg.filter = 'blur(3px)';
  bg.drawImage(c, 0, 0, bw, bh);
  const bd = bg.getImageData(0, 0, bw, bh).data;
  let inkN = 0;
  const gray = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const bi = (Math.min(bh - 1, ((y * bh) / H) | 0) * bw + Math.min(bw - 1, ((x * bw) / W) | 0)) * 4;
    // darkness relative to the paper, channel by channel: grey ink on blue paper is
    // only clearly darker in the green and blue channels, so take the darkest ratio
    const r0 = d[i * 4] / Math.max(1, bd[bi]), r1 = d[i * 4 + 1] / Math.max(1, bd[bi + 1]), r2 = d[i * 4 + 2] / Math.max(1, bd[bi + 2]);
    gray[i] = Math.min(r0, r1, r2);
  }
  // pick the cut between paper and ink from this note's own histogram (Otsu),
  // kept within sensible bounds so a blank note stays blank
  const hist = new Float64Array(100);
  for (let i = 0; i < W * H; i++) hist[Math.min(99, Math.max(0, (gray[i] * 80) | 0))]++;
  let tot = 0, sumAll = 0;
  for (let k = 0; k < 100; k++) { tot += hist[k]; sumAll += k * hist[k]; }
  let wB = 0, sB = 0, best = -1, cut = 50;
  for (let k = 0; k < 100; k++) {
    wB += hist[k]; sB += k * hist[k];
    const wF = tot - wB;
    if (!wB || !wF) continue;
    const mB = sB / wB, mF = (sumAll - sB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; cut = k + 0.5; }
  }
  const thr = Math.min(0.8, Math.max(0.6, cut / 80));
  for (let i = 0; i < W * H; i++) {
    const ink = gray[i] < thr;
    if (ink) inkN++;
    const v = ink ? 0 : 255;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  // blank the outer edge (shadows at the note's border are not writing)
  const e = Math.round(W * 0.03);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < e || y < e || x >= W - e || y >= H - e) { const i = y * W + x; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; }
  inkN -= dropEdgeBlobs(d, W, H, e);
  g.putImageData(img, 0, 0);
  return { canvas: c, ink: inkN / (W * H) };
}

// Fingers holding the note and shadows along its edge touch the border and are solid
// or long and thin; handwriting is open strokes. Clear those blobs. Returns pixels cleared.
function dropEdgeBlobs(d, W, H, e) {
  const n = W * H, lab = new Int32Array(n), stack = new Int32Array(n);
  // thick parts: pixels whose whole square neighbourhood is ink (pen strokes are thinner)
  const R = Math.max(5, Math.round(W * 0.014)), ii = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) { row += d[(y * W + x) * 4] ? 0 : 1; ii[(y + 1) * (W + 1) + x + 1] = ii[y * (W + 1) + x + 1] + row; }
  }
  const full = (2 * R + 1) * (2 * R + 1);
  const thick = (x, y) => {
    if (x < R || y < R || x >= W - R || y >= H - R) return false;
    const a = (y - R) * (W + 1) + (x - R), b = (y + R + 1) * (W + 1) + (x + R + 1);
    return ii[b] - ii[(y - R) * (W + 1) + x + R + 1] - ii[(y + R + 1) * (W + 1) + x - R] + ii[a] === full;
  };
  let cleared = 0, cur = 0;
  for (let s0 = 0; s0 < n; s0++) {
    if (d[s0 * 4] || lab[s0]) continue;
    cur++;
    let sp = 0, area = 0, x0 = W, x1 = 0, y0 = H, y1 = 0, core = 0;
    const pix = [];
    stack[sp++] = s0; lab[s0] = cur;
    while (sp) {
      const p = stack[--sp], x = p % W, y = (p / W) | 0;
      area++; pix.push(p);
      if ((area & 1) && thick(x, y)) core++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && !d[(p - 1) * 4] && !lab[p - 1]) { lab[p - 1] = cur; stack[sp++] = p - 1; }
      if (x < W - 1 && !d[(p + 1) * 4] && !lab[p + 1]) { lab[p + 1] = cur; stack[sp++] = p + 1; }
      if (y > 0 && !d[(p - W) * 4] && !lab[p - W]) { lab[p - W] = cur; stack[sp++] = p - W; }
      if (y < H - 1 && !d[(p + W) * 4] && !lab[p + W]) { lab[p + W] = cur; stack[sp++] = p + W; }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    const nearEdge = x0 <= e + 1 || y0 <= e + 1 || x1 >= W - 2 - e || y1 >= H - 2 - e; // cut off by the edge
    if (!nearEdge) continue;
    const solid = (area / (bw * bh) > 0.65 && area > n * 0.004) || core > 20;
    const strip = (bw > W * 0.3 && bh < H * 0.08) || (bh > H * 0.3 && bw < W * 0.08);
    if (solid || strip) {
      for (const p of pix) d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = 255;
      cleared += area;
    }
  }
  return cleared;
}

// --- reading --------------------------------------------------------------------------
let workerP = null;
export function reader() {
  if (!workerP) {
    workerP = (async () => {
      const base = new URL('../vendor/tesseract/', import.meta.url).href;
      // eslint-disable-next-line no-undef
      const w = await Tesseract.createWorker('eng', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base,
        langPath: base,
        gzip: true,
        cacheMethod: 'none',
        logger: () => {},
      });
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return w;
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}

// read a note. Returns { text, confidence 0..100 }
export async function read(canvas) {
  const { canvas: ink, ink: amount } = inkOnly(canvas);
  if (amount < 0.004) return { text: '', confidence: 100, blank: true };
  const w = await reader();
  // big handwriting often reads better shrunk, printing better full size: try both
  let best = null;
  for (const scale of [1, 0.35]) {
    let src = ink;
    if (scale !== 1) {
      src = document.createElement('canvas');
      src.width = Math.round(ink.width * scale); src.height = Math.round(ink.height * scale);
      const g = src.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, src.width, src.height);
      g.drawImage(ink, 0, 0, src.width, src.height);
    }
    const r = await w.recognize(src);
    const text = tidy(r.data.text);
    if (text && (!best || r.data.confidence > best.confidence)) best = { text, confidence: r.data.confidence };
  }
  return best || { text: '', confidence: 0 };
}

export function tidy(t) {
  return (t || '')
    .split('\n')
    .map((l) => l.replace(/[|_~`^{}<>\[\]\\]/g, ' ').replace(/[^A-Za-z0-9 ,.'!?&%$£€#@+:;()\/-]/g, '').replace(/\s+/g, ' ').trim())
    .filter((l) => (l.match(/[A-Za-z0-9]/g) || []).length >= 2)
    .join(' ')
    .replace(/\s+([,.!?])/g, '$1')
    .trim();
}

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
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const [hh, s, v] = rgb2hsv(r, g, b);
    hue[i] = hh;
    // coloured paper is bright and clearly tinted; skin is darker and duller, walls greyer
    const tinted = s > 0.26 && v > 0.5 && Math.max(r, g, b) - Math.min(r, g, b) > 38;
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
    const [, s2, v2] = rgb2hsv(data[ci], data[ci + 1], data[ci + 2]);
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
    // darkness relative to the paper, using the darkest channel (coloured pens show up)
    const p = Math.min(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]), q = Math.max(1, Math.min(bd[bi], bd[bi + 1], bd[bi + 2]));
    gray[i] = p / q;
  }
  for (let i = 0; i < W * H; i++) {
    const ink = gray[i] < 0.62;
    if (ink) inkN++;
    const v = ink ? 0 : 255;
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  // blank the outer edge (shadows at the note's border are not writing)
  const e = Math.round(W * 0.03);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < e || y < e || x >= W - e || y >= H - e) { const i = y * W + x; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; }
  g.putImageData(img, 0, 0);
  return { canvas: c, ink: inkN / (W * H) };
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
  const r = await w.recognize(ink);
  return { text: tidy(r.data.text), confidence: r.data.confidence };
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

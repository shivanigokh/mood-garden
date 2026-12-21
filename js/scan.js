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
export function detect(data, w, h, why) {
  const n = w * h;
  const m = new Uint8Array(n), hue = new Float32Array(n), rawHue = new Float32Array(n);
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
    rawHue[i] = rgb2hsv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])[0]; // for naming the colour
    // coloured paper is bright and clearly tinted; walls are greyer
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    let tinted = s > 0.2 && v > 0.45 && chroma > 30;
    // pale pink, lilac and blue notes are only faintly tinted, but bright and cool-hued
    if (!tinted && s > 0.1 && v > 0.78 && chroma > 20 && hh > 170 && hh < 335) {
      // only if the camera's own colour agrees: a warm wall can look cool after balancing
      const [rh, rs] = rgb2hsv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
      if (rh > 170 && rh < 335 && rs > 0.1) tinted = true;
    }
    // skin and warm wood: orange-ish but dull (orange notes are far more saturated)
    if (tinted && hh >= 0 && hh < 48 && s < 0.5) tinted = false;
    // beige walls and ceilings in shade: dull yellowish and not bright (pale yellow notes are bright)
    if (tinted && hh < 75 && s < 0.4 && v < 0.85) tinted = false;
    m[i] = tinted ? 1 : 0;
  }
  // close small gaps (handwriting on the note breaks the colour up): dilate then erode
  const dil = morph(m, w, h, 2, true), closed = morph(dil, w, h, 2, false);
  // then open: cut thin bridges to coloured things nearby (a wall panel, a sleeve)
  const ero = morph(closed, w, h, 3, false), mask = morph(ero, w, h, 3, true);
  if (why) why.mask = mask;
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
    const pts = [], edge = [];
    while (sp) {
      const p = stack[--sp];
      const x = p % w, y = (p / w) | 0;
      area++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
      if (m[p]) { const a = (rawHue[p] * Math.PI) / 180; hx += Math.cos(a); hy += Math.sin(a); }
      if ((area & 3) === 0) pts.push(p);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[p - 1] || !mask[p + 1] || !mask[p - w] || !mask[p + w]) edge.push(x + 0.5, y + 0.5);
      if (x > 0 && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = cur; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = cur; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !lab[p - w]) { lab[p - w] = cur; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !lab[p + w]) { lab[p + w] = cur; stack[sp++] = p + w; }
    }
    if (area < minA || area > maxA) continue;
    const note = (r) => why && why.push(r);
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
    if (aspect > 2.4) { note(['aspect', area, aspect]); continue; }
    // The outline (convex hull) of a note is a near-perfect rectangle even when fingers
    // cover bits of it; a hand or face has a rounded outline.
    const hull = convexHull(edge);
    const hullA = polyArea(hull);
    if (hullA / (4 * a * b) < 0.83 || area / hullA < 0.62) { note(['shape', area, +(hullA / (4 * a * b)).toFixed(2), +(area / hullA).toFixed(2)]); continue; }
    // touching the frame edge: probably cut off
    if (cx - Math.max(a, b) < 1 || cy - Math.max(a, b) < 1 || cx + Math.max(a, b) > w - 2 || cy + Math.max(a, b) > h - 2) { note(['edge', area]); continue; }
    let hh = (Math.atan2(hy, hx) * 180) / Math.PI;
    if (hh < 0) hh += 360;
    // middle of the note gives the paper colour
    const ci = (Math.round(cy) * w + Math.round(cx)) * 4;
    const [, s2, v2] = rgb2hsv(Math.min(255, data[ci] * gr), Math.min(255, data[ci + 1] * gg), Math.min(255, data[ci + 2] * gb));
    const oc = (u0 + u1) / 2, ov = (v0 + v1) / 2; // centre of the box, not of the mass
    const rcx = cx + oc * ca - ov * sa, rcy = cy + oc * sa + ov * ca;
    const quad = noteCorners(hull, rcx, rcy, a, b, ang);
    out.push({ cx: rcx, cy: rcy, a, b, angle: ang, colour: colourName(hh, Math.max(s2, 0.3), v2), fill, quad });
  }
  return out;
}

// convex hull of a flat [x0, y0, x1, y1, ...] list (monotone chain), counter-clockwise
function convexHull(flat) {
  const P = [];
  for (let i = 0; i < flat.length; i += 2) P.push([flat[i], flat[i + 1]]);
  P.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (P.length < 3) return P;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  lo.pop(); up.pop();
  return lo.concat(up);
}
function polyArea(H) {
  let A = 0;
  for (let i = 0; i < H.length; i++) { const p = H[i], q = H[(i + 1) % H.length]; A += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(A) / 2 + 1;
}

// The note's four corners, top-left first, clockwise. Each side is a line fitted to the
// outline's edges facing that way, so a finger over a corner does not move the corner:
// the two sides are extended until they meet.
function noteCorners(hull, cx, cy, a, b, ang) {
  const ca = Math.cos(ang), sa = Math.sin(ang);
  // outward directions: right (+u), bottom (+v), left (-u), top (-v)
  const dirs = [[ca, sa], [-sa, ca], [-ca, -sa], [sa, -ca]];
  const sides = dirs.map(() => ({ L: 0, mx: 0, my: 0, tx: 0, ty: 0 }));
  for (let i = 0; i < hull.length; i++) {
    const P = hull[i], Q = hull[(i + 1) % hull.length];
    const dx = Q[0] - P[0], dy = Q[1] - P[1], L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    let nx = dy / L, ny = -dx / L;
    const midx = (P[0] + Q[0]) / 2, midy = (P[1] + Q[1]) / 2;
    if (nx * (midx - cx) + ny * (midy - cy) < 0) { nx = -nx; ny = -ny; }
    for (let k = 0; k < 4; k++) {
      if (nx * dirs[k][0] + ny * dirs[k][1] > 0.87) { // within 30 degrees
        const sd = sides[k];
        // tangent pointing the same way for every edge of this side
        let tx = dx / L, ty = dy / L;
        if (tx * -dirs[k][1] + ty * dirs[k][0] < 0) { tx = -tx; ty = -ty; }
        sd.L += L; sd.mx += midx * L; sd.my += midy * L; sd.tx += tx * L; sd.ty += ty * L;
      }
    }
  }
  const span = [2 * b, 2 * a, 2 * b, 2 * a];
  const lines = sides.map((sd, k) => {
    if (sd.L < span[k] * 0.5) return null; // too little of this side is visible
    const t = Math.hypot(sd.tx, sd.ty);
    return { px: sd.mx / sd.L, py: sd.my / sd.L, dx: sd.tx / t, dy: sd.ty / t };
  });
  // fall back on the box's corner if a side could not be found
  const boxCorner = (su, sv) => [cx + su * a * ca - sv * b * sa, cy + su * a * sa + sv * b * ca];
  const meet = (l1, l2, fallback) => {
    if (!l1 || !l2) return fallback;
    const den = l1.dx * l2.dy - l1.dy * l2.dx;
    if (Math.abs(den) < 0.2) return fallback;
    const t = ((l2.px - l1.px) * l2.dy - (l2.py - l1.py) * l2.dx) / den;
    const p = [l1.px + t * l1.dx, l1.py + t * l1.dy];
    // a corner far outside the box is a bad fit
    return Math.hypot(p[0] - fallback[0], p[1] - fallback[1]) > 0.25 * Math.min(a, b) * 2 ? fallback : p;
  };
  const [R, B, Lf, T] = lines;
  return [meet(T, Lf, boxCorner(-1, -1)), meet(T, R, boxCorner(1, -1)), meet(B, R, boxCorner(1, 1)), meet(B, Lf, boxCorner(-1, 1))];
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
export function crop(src, rect, scale, size = 480) {
  if (!rect.quad) return cropBox(src, rect, scale, size);
  if (!src._px) src._px = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, src.width, src.height);
  let Q = rect.quad.map(([x, y]) => [x * scale, y * scale]);
  // the corners found on the small preview are only roughly right: look again closely
  try { Q = refineCorners(src._px, Q) || Q; } catch (e) { console.warn(e); }
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const qw = (dist(Q[0], Q[1]) + dist(Q[3], Q[2])) / 2, qh = (dist(Q[0], Q[3]) + dist(Q[1], Q[2])) / 2;
  const outW = qw >= qh ? size : Math.round((size * qw) / qh), outH = qw >= qh ? Math.round((size * qh) / qw) : size;
  const c = document.createElement('canvas');
  c.width = outW; c.height = outH;
  const g = c.getContext('2d', { willReadFrequently: true });
  const out = g.createImageData(outW, outH);
  warp(src._px, Q, out, 0.012); // trim a hair off the edge
  g.putImageData(out, 0, 0);
  return c;
}

// sample the quad Q of image S into the ImageData out (bilinear), trimming `inset` of each side
function warp(S, Q, out, inset = 0) {
  const sd = S.data, SW = S.width, SH = S.height, od = out.data, outW = out.width, outH = out.height;
  const H = squareToQuad(Q);
  for (let y = 0; y < outH; y++) {
    const v = inset + ((y + 0.5) / outH) * (1 - 2 * inset);
    for (let x = 0; x < outW; x++) {
      const u = inset + ((x + 0.5) / outW) * (1 - 2 * inset);
      const w = H[6] * u + H[7] * v + 1;
      const sx = (H[0] * u + H[1] * v + H[2]) / w - 0.5, sy = (H[3] * u + H[4] * v + H[5]) / w - 0.5;
      const x0 = Math.max(0, Math.min(SW - 2, Math.floor(sx))), y0 = Math.max(0, Math.min(SH - 2, Math.floor(sy)));
      const fx = Math.min(1, Math.max(0, sx - x0)), fy = Math.min(1, Math.max(0, sy - y0));
      const i00 = (y0 * SW + x0) * 4, i10 = i00 + 4, i01 = i00 + SW * 4, i11 = i01 + 4;
      const o = (y * outW + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        od[o + ch] = (sd[i00 + ch] * (1 - fx) + sd[i10 + ch] * fx) * (1 - fy) + (sd[i01 + ch] * (1 - fx) + sd[i11 + ch] * fx) * fy;
      }
      od[o + 3] = 255;
    }
  }
}

// Find the note's edges again at full resolution. Warp a slightly larger area flat, mark
// the paper by its colour, walk in from each side to where the paper starts, and fit a
// straight line through those points that ignores fingers (they push points inward).
export function refineCorners(S, Q) {
  const cx = Q.reduce((t, p) => t + p[0], 0) / 4, cy = Q.reduce((t, p) => t + p[1], 0) / 4;
  const grow = 1.14;
  const E = Q.map(([x, y]) => [cx + (x - cx) * grow, cy + (y - cy) * grow]);
  const N = 400;
  const img = new ImageData(N, N), d = img.data;
  warp(S, E, img, 0);
  // paper colour: bright majority of the middle
  const lum = (i) => 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
  const mid = [];
  for (let y = N * 0.3; y < N * 0.7; y += 2) for (let x = N * 0.3; x < N * 0.7; x += 2) mid.push(((y | 0) * N + (x | 0)) * 4);
  mid.sort((p, q) => lum(q) - lum(p));
  const top = mid.slice(Math.floor(mid.length * 0.05), Math.floor(mid.length * 0.5));
  let pr = 0, pg = 0, pb = 0;
  for (const i of top) { pr += d[i]; pg += d[i + 1]; pb += d[i + 2]; }
  pr /= top.length; pg /= top.length; pb /= top.length;
  const ps = pr + pg + pb, pl = 0.3 * pr + 0.59 * pg + 0.11 * pb;
  const paper = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) {
    const i = k * 4, r = d[i], g = d[i + 1], b = d[i + 2], s = r + g + b + 1, l = lum(i);
    const cd = Math.abs(r / s - pr / ps) + Math.abs(g / s - pg / ps) + Math.abs(b / s - pb / ps);
    paper[k] = cd < 0.07 && l > pl * 0.55 && l < pl * 1.35 ? 1 : 0;
  }
  const run = 4, lim = Math.round(N * 0.35);
  const at = (x, y) => paper[y * N + x];
  // points where paper starts, walking inward from each side
  const sides = [[], [], [], []]; // top, right, bottom, left
  for (let t = Math.round(N * 0.12); t < N * 0.88; t += 2) {
    for (let k = 0; k < lim; k++) if (at(t, k) && at(t, k + 1) && at(t, k + 2) && at(t, k + run - 1)) { if (k) sides[0].push([t, k]); break; }
    for (let k = 0; k < lim; k++) if (at(N - 1 - k, t) && at(N - 2 - k, t) && at(N - 3 - k, t) && at(N - run - k, t)) { if (k) sides[1].push([N - 1 - k, t]); break; }
    for (let k = 0; k < lim; k++) if (at(t, N - 1 - k) && at(t, N - 2 - k) && at(t, N - 3 - k) && at(t, N - run - k)) { if (k) sides[2].push([t, N - 1 - k]); break; }
    for (let k = 0; k < lim; k++) if (at(k, t) && at(k + 1, t) && at(k + 2, t) && at(k + run - 1, t)) { if (k) sides[3].push([k, t]); break; }
  }
  const lines = sides.map(fitLine);
  if (lines.some((l) => !l)) return null;
  const meet = (l1, l2) => {
    const den = l1.dx * l2.dy - l1.dy * l2.dx;
    if (Math.abs(den) < 0.3) return null;
    const t = ((l2.px - l1.px) * l2.dy - (l2.py - l1.py) * l2.dx) / den;
    return [l1.px + t * l1.dx, l1.py + t * l1.dy];
  };
  const [T, R, B, L] = lines;
  const C = [meet(T, L), meet(T, R), meet(B, R), meet(B, L)];
  if (C.some((p) => !p || p[0] < -N * 0.05 || p[1] < -N * 0.05 || p[0] > N * 1.05 || p[1] > N * 1.05)) return null;
  // the new note should be about the size the preview saw
  const area = Math.abs(C.reduce((t, p, i) => { const q = C[(i + 1) % 4]; return t + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const expect = (N / grow) * (N / grow);
  if (area < expect * 0.7 || area > expect * 1.25) return null;
  // back to camera pixels
  const H = squareToQuad(E);
  return C.map(([x, y]) => {
    const u = x / N, v = y / N, w = H[6] * u + H[7] * v + 1;
    return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
  });
}
// robust line through points: try many pairs, keep the one most points agree with
function fitLine(pts) {
  if (pts.length < 8) return null;
  let best = null, bestN = 0;
  const tol = 2.5;
  for (let it = 0; it < 80; it++) {
    const p = pts[(Math.random() * pts.length) | 0], q = pts[(Math.random() * pts.length) | 0];
    const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
    if (L < pts.length * 0.5) continue; // points are 2px apart: want a long baseline
    const nx = -dy / L, ny = dx / L;
    let n = 0;
    for (const r of pts) if (Math.abs((r[0] - p[0]) * nx + (r[1] - p[1]) * ny) < tol) n++;
    if (n > bestN) { bestN = n; best = { p, nx, ny }; }
  }
  if (!best || bestN < Math.max(8, pts.length * 0.3)) return null;
  // least squares through the agreeing points
  const ins = pts.filter((r) => Math.abs((r[0] - best.p[0]) * best.nx + (r[1] - best.p[1]) * best.ny) < tol);
  let mx = 0, my = 0;
  for (const r of ins) { mx += r[0]; my += r[1]; }
  mx /= ins.length; my /= ins.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const r of ins) { const x = r[0] - mx, y = r[1] - my; sxx += x * x; syy += y * y; sxy += x * y; }
  const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { px: mx, py: my, dx: Math.cos(ang), dy: Math.sin(ang) };
}
// projective map from the unit square (0,0)(1,0)(1,1)(0,1) to the quad
function squareToQuad(Q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = Q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}
function cropBox(src, rect, scale, size) {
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

// Turn a photo of a note into a clean scan: even paper colour, crisp ink, and anything
// that is not paper or ink (fingers, a strip of background) painted over with paper.
export function clean(canvas) {
  const W = canvas.width, H = canvas.height, n = W * H;
  const g0 = canvas.getContext('2d', { willReadFrequently: true });
  const d = g0.getImageData(0, 0, W, H).data;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) lum[i] = 0.3 * d[i * 4] + 0.59 * d[i * 4 + 1] + 0.11 * d[i * 4 + 2];
  // paper colour: the bright majority (ink is darker, glare is rarer)
  const sorted = Float32Array.from(lum).sort();
  const lo = sorted[Math.floor(n * 0.45)], hi = sorted[Math.floor(n * 0.97)];
  let pr = 0, pg = 0, pb = 0, pn = 0;
  for (let i = 0; i < n; i++) if (lum[i] >= lo && lum[i] <= hi) { pr += d[i * 4]; pg += d[i * 4 + 1]; pb += d[i * 4 + 2]; pn++; }
  pr /= pn; pg /= pn; pb /= pn;
  const paperish = (i) => {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2], s = r + g + b + 1, ps = pr + pg + pb;
    return Math.abs(r / s - pr / ps) + Math.abs(g / s - pg / ps) + Math.abs(b / s - pb / ps) < 0.06 && lum[i] > lo * 0.8;
  };
  // lighting across the note: paper colour in a coarse grid, then smoothed
  const G = 6, cell = [];
  for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
    let r = 0, gg = 0, b = 0, k = 0;
    const xa = Math.floor((gx * W) / G), xb = Math.floor(((gx + 1) * W) / G), ya = Math.floor((gy * H) / G), yb = Math.floor(((gy + 1) * H) / G);
    for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) { const i = y * W + x; if (paperish(i)) { r += d[i * 4]; gg += d[i * 4 + 1]; b += d[i * 4 + 2]; k++; } }
    const enough = k > ((xb - xa) * (yb - ya)) * 0.15;
    cell.push(enough ? [r / k, gg / k, b / k] : null);
  }
  for (let i = 0; i < cell.length; i++) if (!cell[i]) cell[i] = [pr, pg, pb];
  const bgAt = (x, y, ch) => {
    const fx = Math.min(G - 1.001, Math.max(0, (x / W) * G - 0.5)), fy = Math.min(G - 1.001, Math.max(0, (y / H) * G - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const c00 = cell[y0 * G + x0][ch], c10 = cell[y0 * G + x0 + 1][ch], c01 = cell[(y0 + 1) * G + x0][ch], c11 = cell[(y0 + 1) * G + x0 + 1][ch];
    return (c00 * (1 - tx) + c10 * tx) * (1 - ty) + (c01 * (1 - tx) + c11 * tx) * ty;
  };
  const [ph, ps] = rgb2hsv(pr, pg, pb);
  const paperWarm = ph < 55 || ph > 330 || ps < 0.12; // skin is hard to tell from orange, pink or white paper
  const mn = new Float32Array(n), other = new Uint8Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    const br = bgAt(x, y, 0), bgg = bgAt(x, y, 1), bb = bgAt(x, y, 2);
    const rr = r / Math.max(1, br), rg = g / Math.max(1, bgg), rb = b / Math.max(1, bb);
    mn[i] = Math.min(rr, rg, rb);
    const mx = Math.max(rr, rg, rb);
    const [hh, s, v] = rgb2hsv(r, g, b);
    // ink is never brighter than the paper in any channel; skin over blue, green or
    // yellow paper is (its red), and its warm hue gives it away on cool paper
    const skin = !paperWarm && (hh < 45 || hh > 340) && s > 0.15 && s < 0.75 && v > 0.25;
    // pen ink is always clearly darker than the paper; skin is about as bright, and on
    // cool paper its red channel is brighter. Never call a dark pixel skin.
    const avg = (rr + rg + rb) / 3;
    if (avg < 0.66) continue;
    if (mx > 1.15 && mn[i] < 0.97) other[i] = 1;
    else if (skin && rr > 0.92) other[i] = 1;
  }
  // keep only sizeable "other" areas: tiny specks are halos round pen strokes, not fingers
  dropSmall(other, W, H, n * 0.004);
  // ink threshold from this note's own histogram (Otsu), within sensible bounds
  const hist = new Float64Array(100);
  for (let i = 0; i < n; i++) if (!other[i]) hist[Math.min(99, Math.max(0, (mn[i] * 80) | 0))]++;
  let tot = 0, sumAll = 0;
  for (let k = 0; k < 100; k++) { tot += hist[k]; sumAll += k * hist[k]; }
  let wB = 0, sB = 0, best = -1, cut = 50;
  for (let k = 0; k < 100; k++) {
    wB += hist[k]; sB += k * hist[k];
    const wF = tot - wB;
    if (!wB || !wF) continue;
    const mB = sB / wB, mF = (sumAll - sB) / wF, bt = wB * wF * (mB - mF) * (mB - mF);
    if (bt > best) { best = bt; cut = k + 0.5; }
  }
  const thr = Math.min(0.8, Math.max(0.6, cut / 80));
  // big solid dark areas touching the edge are background or a shadowed finger, not ink
  const dark = new Uint8Array(n);
  for (let i = 0; i < n; i++) dark[i] = !other[i] && mn[i] < thr ? 1 : 0;
  clearEdgeSolids(dark, other, W, H);
  // fainter marks hugging the rim (torn edges, the shadow under the paper) go too
  const a1e = Math.max(thr, 0.8) + 0.08;
  const faint = new Uint8Array(n);
  for (let i = 0; i < n; i++) faint[i] = !other[i] && mn[i] < a1e - 0.04 ? 1 : 0;
  clearEdgeSolids(faint, other, W, H, true);
  // grow the "other" areas a little to take their soft edges and shadows with them
  const grown = growMask(other, W, H, Math.max(2, Math.round(W / 120)));
  // paint the scan
  const top = Math.max(pr, pg, pb), lift = 248 / Math.max(1, top);
  const P = [Math.min(255, pr * lift), Math.min(255, pg * lift), Math.min(255, pb * lift)];
  const out = g0.createImageData(W, H), od = out.data;
  // soft ramp: thin, faint pen lines stay visible as lighter strokes instead of breaking up
  const a0 = Math.min(thr, 0.62) - 0.22, a1 = Math.max(thr, 0.8) + 0.08;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (grown[i]) { od[o] = P[0]; od[o + 1] = P[1]; od[o + 2] = P[2]; od[o + 3] = 255; continue; }
    let k = (mn[i] - a0) / (a1 - a0);
    k = k < 0 ? 0 : k > 1 ? 1 : Math.pow(k, 1.6); // darken the middle tones
    // ink keeps its own hue, just darker and stronger
    for (let ch = 0; ch < 3; ch++) od[o + ch] = d[o + ch] * 0.45 * (1 - k) + P[ch] * k;
    od[o + 3] = 255;
  }
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  c.getContext('2d').putImageData(out, 0, 0);
  return c;
}
// dark blobs that reach the edge and are thick (not pen strokes) join "other"
function clearEdgeSolids(dark, other, W, H, rimOnly = false) {
  const n = W * H, lab = new Uint8Array(n), stack = new Int32Array(n);
  const R = Math.max(3, Math.round(W * 0.014)), ii = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += dark[y * W + x]; ii[(y + 1) * (W + 1) + x + 1] = ii[y * (W + 1) + x + 1] + row; } }
  const full = (2 * R + 1) * (2 * R + 1);
  const thick = (x, y) => x >= R && y >= R && x < W - R && y < H - R &&
    ii[(y + R + 1) * (W + 1) + x + R + 1] - ii[(y - R) * (W + 1) + x + R + 1] - ii[(y + R + 1) * (W + 1) + x - R] + ii[(y - R) * (W + 1) + x - R] >= full * 0.93; // nearly all dark: noise leaves a few holes
  // the thick parts themselves, grown back out to their edges: a finger touching a
  // drawn line takes only itself away, not the line
  const coreMask = new Uint8Array(n);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (dark[y * W + x] && thick(x, y)) coreMask[y * W + x] = 1;
  const near = growMask(coreMask, W, H, R + 1);
  for (let s0 = 0; s0 < n; s0++) {
    if (!dark[s0] || lab[s0]) continue;
    let sp = 0, core = 0, touches = false, x0 = W, x1 = 0, y0 = H, y1 = 0;
    const pix = [];
    stack[sp++] = s0; lab[s0] = 1;
    while (sp) {
      const p = stack[--sp], x = p % W, y = (p / W) | 0;
      pix.push(p);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x <= 1 || y <= 1 || x >= W - 2 || y >= H - 2) touches = true;
      if ((pix.length & 1) && thick(x, y)) core++;
      if (x > 0 && dark[p - 1] && !lab[p - 1]) { lab[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < W - 1 && dark[p + 1] && !lab[p + 1]) { lab[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && dark[p - W] && !lab[p - W]) { lab[p - W] = 1; stack[sp++] = p - W; }
      if (y < H - 1 && dark[p + W] && !lab[p + W]) { lab[p + W] = 1; stack[sp++] = p + W; }
    }
    // a strip along the edge (torn paper, a shadow, background) is not writing either
    const strip = (x1 - x0 > W * 0.25 && y1 - y0 < H * 0.09) || (y1 - y0 > H * 0.25 && x1 - x0 < W * 0.09);
    // or anything that stays inside the outer rim: a torn edge, the shadow under the paper
    const bw = W * 0.07, bh = H * 0.07;
    const rim = y1 < bh || y0 > H - bh || x1 < bw || x0 > W - bw;
    if (!touches) continue;
    if (strip || rim) for (const p of pix) other[p] = 1;
    else if (!rimOnly && core > 8) for (const p of pix) if (near[p]) other[p] = 1;
  }
}
function dropSmall(m, W, H, minA) {
  const lab = new Uint8Array(m.length), stack = new Int32Array(m.length);
  for (let s0 = 0; s0 < m.length; s0++) {
    if (!m[s0] || lab[s0]) continue;
    let sp = 0;
    const pix = [];
    stack[sp++] = s0; lab[s0] = 1;
    while (sp) {
      const p = stack[--sp], x = p % W;
      pix.push(p);
      if (x > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < W - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = 1; stack[sp++] = p + 1; }
      if (p >= W && m[p - W] && !lab[p - W]) { lab[p - W] = 1; stack[sp++] = p - W; }
      if (p < m.length - W && m[p + W] && !lab[p + W]) { lab[p + W] = 1; stack[sp++] = p + W; }
    }
    if (pix.length < minA) for (const p of pix) m[p] = 0;
  }
}
function growMask(m, W, H, r) {
  const t = new Uint8Array(m.length), o = new Uint8Array(m.length);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0;
    for (let k = -r; k <= r && !v; k++) { const xx = x + k; if (xx >= 0 && xx < W && m[y * W + xx]) v = 1; }
    t[y * W + x] = v;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0;
    for (let k = -r; k <= r && !v; k++) { const yy = y + k; if (yy >= 0 && yy < H && t[yy * W + x]) v = 1; }
    o[y * W + x] = v;
  }
  return o;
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

// Reading handwriting on this device with a model trained on handwriting
// (TrOCR small, handwritten; about 63 MB in vendor/models). It reads one line at a
// time, so the note's ink is first split into lines. Each line comes back with how
// sure the model was; unsure lines are usually part of a drawing and are dropped.
// Free, and nothing leaves the device. The model loads on the first scan.

import { transformers } from './local-ai.js?v=6';
import { inkOnly } from './scan.js?v=8';

const ID = 'Xenova/trocr-small-handwritten';
let parts = null;

export function load() {
  return parts || (parts = (async () => {
    const T = await transformers();
    const [processor, tokenizer, model] = await Promise.all([
      T.AutoProcessor.from_pretrained(ID),
      T.AutoTokenizer.from_pretrained(ID),
      T.VisionEncoderDecoderModel.from_pretrained(ID, { dtype: 'q8', device: 'wasm' }),
    ]);
    // records how sure the model is of each word piece it picks
    class Sureness extends T.LogitsProcessor {
      constructor() { super(); this.lp = []; }
      _call(ids, logits) {
        const V = logits.dims.at(-1), d = logits.data, row = d.subarray(d.length - V);
        let mx = -Infinity; for (let i = 0; i < V; i++) if (row[i] > mx) mx = row[i];
        let z = 0; for (let i = 0; i < V; i++) z += Math.exp(row[i] - mx);
        this.lp.push(-Math.log(z));
        return logits;
      }
    }
    return { T, processor, tokenizer, model, Sureness };
  })().catch((e) => { parts = null; throw e; }));
}

// split black-on-white ink into text lines: peaks of ink per row, cut at the valleys
export function lines(ink) {
  const W = ink.width, H = ink.height;
  const d = ink.getContext('2d').getImageData(0, 0, W, H).data;
  const dark = new Uint8Array(W * H);
  const row = new Float32Array(H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4] < 128) { dark[y * W + x] = 1; row[y]++; }
  const w = Math.max(3, Math.round(H / 20));
  const sm = new Float32Array(H);
  for (let y = 0; y < H; y++) { let s = 0, n = 0; for (let k = y - (w >> 1); k <= y + (w >> 1); k++) if (k >= 0 && k < H) { s += row[k]; n++; } sm[y] = s / n; }
  const gap = H * 0.12, peaks = [];
  const order = [...sm.keys()].sort((a, b) => sm[b] - sm[a]);
  for (const y of order) {
    if (sm[y] < W * 0.025) break;
    if (peaks.every((p) => Math.abs(y - p) > gap)) peaks.push(y);
  }
  peaks.sort((a, b) => a - b);
  const cuts = [0];
  for (let i = 1; i < peaks.length; i++) {
    let best = peaks[i - 1];
    for (let y = peaks[i - 1]; y < peaks[i]; y++) if (sm[y] < sm[best]) best = y;
    cuts.push(best);
  }
  cuts.push(H);
  const out = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const y0 = Math.max(0, cuts[i] - 3), y1 = Math.min(H, cuts[i + 1] + 3);
    // trim to the ink left and right, so the line fills the model's view
    let x0 = W, x1 = -1, count = 0;
    for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) if (dark[y * W + x]) { count++; if (x < x0) x0 = x; if (x > x1) x1 = x; }
    if (count < W * 1.5 || x1 - x0 < W * 0.08) continue;
    const pad = Math.round((y1 - y0) * 0.3);
    x0 = Math.max(0, x0 - pad); x1 = Math.min(W, x1 + pad);
    const c = document.createElement('canvas');
    c.width = x1 - x0; c.height = y1 - y0;
    c.getContext('2d').drawImage(ink, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    out.push(c);
  }
  return out;
}

const tidyLine = (t) => t
  .replace(/[#_"|\\^~`{}<>[\]=()]+/g, ' ')
  .split(/\s+/)
  // stray marks the model reads off scribbles: lone punctuation and single letters
  .filter((w) => /[A-Za-z0-9]/.test(w) && (w.replace(/[^A-Za-z0-9]/g, '').length > 1 || /^[aAI][.,!?']?$/.test(w)))
  .join(' ')
  .replace(/\s*\.{2,}\s*$/, '').replace(/\.$/, '')
  .trim();

// read a cleaned note scan: { text, confidence 0-100 }
export async function read(canvas) {
  const { canvas: ink, ink: amount } = inkOnly(canvas);
  if (amount < 0.004) return { text: '', confidence: 100, blank: true };
  const { T, processor, tokenizer, model, Sureness } = await load();
  const got = [];
  for (const line of lines(ink)) {
    const img = T.RawImage.fromCanvas(line);
    const { pixel_values } = await processor(img);
    const s = new Sureness();
    const ids = await model.generate({ pixel_values, max_new_tokens: 24, logits_processor: [s] });
    const text = tidyLine(tokenizer.decode(Array.from(ids.data ?? ids[0]).map(Number), { skip_special_tokens: true }));
    const sure = s.lp.length ? Math.exp(s.lp.reduce((a, b) => a + b, 0) / s.lp.length) : 0;
    if ((text.match(/[A-Za-z]/g) || []).length >= 2) got.push({ text, sure });
  }
  const kept = got.filter((g) => g.sure >= 0.45);
  if (!kept.length) return { text: '', confidence: got.length ? 30 : 100, blank: !got.length };
  return {
    text: kept.map((g) => g.text).join(' '),
    confidence: Math.round(100 * kept.reduce((a, g) => a + g.sure, 0) / kept.length),
  };
}

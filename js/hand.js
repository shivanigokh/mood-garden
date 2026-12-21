// Learning someone's handwriting from their own corrections. When a scanned note's
// text is fixed by hand, the note's scan and the right text are kept here (in this
// browser only) as an example. Claude is shown recent examples before it reads a new
// note, and the built-in reader's words are nudged towards words this person writes.

const KEY = 'idea-wall-hand-v1';
const MAX = 12;

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || { examples: [], words: {} }; } catch { return { examples: [], words: {} }; }
}
function store(h) {
  try { localStorage.setItem(KEY, JSON.stringify(h)); return true; } catch { return false; }
}

export function examples() { return load().examples; }
export function count() { return load().examples.length; }
export function clear() { localStorage.removeItem(KEY); }

// a smaller copy of the scan, to keep storage small
function shrink(dataUrl, size = 256) {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, size / Math.max(im.width, im.height));
      const c = document.createElement('canvas');
      c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    im.onerror = () => resolve(null);
    im.src = dataUrl;
  });
}

const tokens = (t) => (t.toLowerCase().match(/[a-z0-9']+/g) || []);

// a note's scan and the text it really says
export async function learn(img, text) {
  text = (text || '').trim();
  if (!img || !text) return;
  const small = await shrink(img);
  if (!small) return;
  const h = load();
  h.examples = h.examples.filter((e) => e.text !== text);
  h.examples.push({ img: small, text, at: Date.now() });
  while (h.examples.length > MAX) h.examples.shift();
  for (const w of tokens(text)) if (w.length >= 3) h.words[w] = (h.words[w] || 0) + 1;
  if (!store(h)) { h.examples.splice(0, 4); store(h); }
}

function lev(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 9;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

// nudge each read word to a word this person has written before, if it is a near miss
export function snap(text) {
  const words = load().words, vocab = Object.keys(words);
  if (!text || !vocab.length) return text;
  return text.replace(/[A-Za-z']+/g, (w) => {
    const lw = w.toLowerCase();
    if (lw.length < 3 || words[lw]) return w;
    let best = null, bestD = 9;
    for (const v of vocab) {
      const d = lev(lw, v);
      if (d < bestD || (d === bestD && best && words[v] > words[best])) { bestD = d; best = v; }
    }
    const allowed = lw.length <= 4 ? 1 : 2;
    if (!best || bestD > allowed) return w;
    // keep the reader's capitals
    if (w === w.toUpperCase()) return best.toUpperCase();
    if (w[0] === w[0].toUpperCase()) return best[0].toUpperCase() + best.slice(1);
    return best;
  });
}

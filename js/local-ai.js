// Free concept tagging that runs entirely on this device. A small sentence model
// (all-MiniLM-L6-v2, about 23 MB, shipped in vendor/models) turns each note into a
// vector of meaning, and each concept into vectors made from a few example phrases.
// A note gets every concept it sits close to, so "sugar jar that's mean to you" can be
// Food, Emotions and Behaviour change at once. On top of that, a note that describes an
// object reacting to you ("tightens if", "gets tinted when", "mean to you") is a smart
// object, so it also gets Sensors and Microcontroller: it has to notice you to react.
//
// It learns from you: when you tag a note by hand, its text becomes an example of that
// concept, so your own concepts (and your sense of the starter ones) get sharper.
// Nothing leaves the device. The model loads the first time you use it.

const BASE = new URL('../vendor/', import.meta.url).href;
const LEARN_KEY = 'idea-wall-concept-examples-v1';

// starter concepts, each described by a few short example phrases
export const STARTER = {
  'Emotions': ['feelings and mood', 'an object that is mean, rude or judges you', 'makes you sad, happy, angry or anxious', 'tears, crying and comfort', 'guilt, shame and loneliness'],
  'Sensors': ['detects what you do', 'senses touch, tears, steps or attention', 'tracks your behaviour and notices', 'measures how much you take', 'a smart object that knows when'],
  'Actuators': ['moves, tightens, locks or vibrates', 'changes colour or tint by itself', 'a motor that squeezes or pulls', 'physically reacts and pushes back'],
  'Microcontroller': ['arduino, esp32 or raspberry pi', 'electronics and a circuit', 'a programmed device running code', 'smart connected gadget'],
  'Wearable': ['something you wear on your body', 'glasses, shoes, clothes, bracelet, earphones, braces', 'worn on the wrist, face or feet'],
  'Health': ['healthy habits and wellbeing', 'sugar, diet, exercise and steps', 'fitness, sleep and mental health'],
  'Behaviour change': ['forces you to finish a habit', 'nudges you to stop a bad habit', 'punishment or reward for behaviour', 'accountability and discipline'],
  'Pets & animals': ['dog, cat, monkey or animal', 'walking your pet on a leash', 'an animal character'],
  'Food': ['sugar jar, cookies and snacks', 'kitchen, cooking and eating'],
  'Beauty': ['makeup, eyeliner, mascara', 'appearance and looking messy'],
  'Stuffed toys': ['plush toy, teddy bear, soft toy', 'cuddly stuffed animal'],
  'UI/UX': ['app screen, interface, buttons', 'user experience and usability', 'onboarding flow and taps'],
  'Whimsical': ['playful, silly and absurd', 'a funny everyday object with a personality', 'an object with opinions, biased or picky', 'surprising and delightful'],
  'Sound': ['music, singing, audio, sounds', 'speaker, voice, lullaby'],
  'Tangible': ['a physical object you hold and touch', 'everyday household object'],
  'Kids': ['children, babies and toddlers', 'school and learning for kids'],
};

// "an object that reacts to you": a condition or a behaviour on a thing
const REACTS = /\b(if|when|whenever|unless|until|starts?|stops?|gets?|turns?|becomes?|tighten\w*|loosen\w*|lock\w*|tint\w*|glow\w*|light\w* up|vibrat\w*|buzz\w*|beep\w*|shout\w*|yell\w*|scold\w*|judg\w*|mean to|rude|refuses?|won'?t let|can'?t (remove|open|stop|take)|hugs? back|reacts?|responds?|notices?|knows?|remembers?|follows?|runs? away|hides?|moves?|accepts?|rejects?|approves?|interviews?|biased|picky|glows?)\b/i;
const MOVES = /\b(tighten\w*|loosen\w*|lock\w*|tint\w*|glow\w*|light\w* up|vibrat\w*|buzz\w*|squeez\w*|pull\w*|push\w*|hugs?|moves?|runs? away|hides?|shake\w*|spin\w*|open\w*|close\w*|can'?t remove)\b/i;

let extractor = null, loading = null;
const cache = new Map(); // text -> vector

export const ready = () => !!extractor;

// Transformers.js, set up to load everything from this site (shared with the
// handwriting reader)
let lib = null;
export function transformers() {
  return lib || (lib = (async () => {
    const T = await import(BASE + 'transformers/transformers.min.js?v=2');
    T.env.allowRemoteModels = false;
    T.env.allowLocalModels = true;
    T.env.localModelPath = new URL(BASE).pathname + 'models/'; // a path, not a full URL, or it counts as remote
    T.env.useBrowserCache = true; // keep the models after the first load, so later visits start fast
    const wasm = T.env.backends.onnx.wasm;
    wasm.wasmPaths = BASE + 'transformers/';
    wasm.numThreads = 1; // threads need special server headers; one is plenty here
    wasm.proxy = true; // run the models in a worker so the page never freezes while they think
    return T;
  })().catch((e) => { lib = null; throw e; }));
}

export function load(onProgress) {
  if (extractor) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    const T = await transformers();
    extractor = await T.pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      dtype: 'q8', device: 'wasm',
      progress_callback: (p) => { if (onProgress && p.status === 'progress' && p.file?.endsWith('.onnx')) onProgress(p.progress / 100); },
    });
  })().catch((e) => { loading = null; throw e; });
  return loading;
}

async function embed(texts) {
  const todo = [...new Set(texts.filter((t) => !cache.has(t)))];
  for (let i = 0; i < todo.length; i += 16) {
    const batch = todo.slice(i, i + 16);
    const out = await extractor(batch, { pooling: 'mean', normalize: true });
    const d = out.dims[1];
    batch.forEach((t, j) => cache.set(t, out.data.slice(j * d, (j + 1) * d)));
  }
  return texts.map((t) => cache.get(t));
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

// examples you taught it by tagging notes yourself
function learned() { try { return JSON.parse(localStorage.getItem(LEARN_KEY)) || {}; } catch { return {}; } }
export function teach(text, tags) {
  text = clean(text);
  if (!text || !tags?.length) return;
  const L = learned();
  for (const t of tags) {
    const k = Object.keys(L).find((x) => x.toLowerCase() === t.toLowerCase()) || t;
    L[k] = [text, ...(L[k] || []).filter((x) => x !== text)].slice(0, 20);
  }
  try { localStorage.setItem(LEARN_KEY, JSON.stringify(L)); } catch {}
}
export const taughtCount = () => Object.values(learned()).reduce((s, v) => s + v.length, 0);
export function forget() { localStorage.removeItem(LEARN_KEY); }

const clean = (t) => (t || '').replace(/\s+/g, ' ').trim().slice(0, 300);

// The concept list: the starter set plus every concept you use (with whatever you
// taught it). Your spelling of a name wins over the starter's.
function conceptList(yours) {
  const L = learned();
  const list = new Map();
  for (const [name, ex] of Object.entries(STARTER)) list.set(name.toLowerCase(), { name, ex: [...ex] });
  for (const name of yours) {
    const k = name.toLowerCase();
    if (list.has(k)) list.get(k).name = name;
    else list.set(k, { name, ex: [name] });
  }
  for (const [name, ex] of Object.entries(L)) {
    const k = name.toLowerCase();
    if (!list.has(k)) list.set(k, { name, ex: [name] });
    list.get(k).ex.push(...ex);
  }
  return [...list.values()];
}

// tags for each text: [{tags, scores}] in the same order as texts
export async function tag(texts, yours = []) {
  await load();
  const cs = conceptList(yours);
  const notes = texts.map(clean);
  const vecs = await embed([...notes.filter(Boolean), ...cs.flatMap((c) => c.ex)]);
  const at = new Map(); let i = 0;
  for (const t of notes.filter(Boolean)) at.set(t, vecs[i++]);
  const cv = cs.map((c) => c.ex.map(() => vecs[i++]));
  return notes.map((t) => {
    if (!t) return { tags: [], scores: {} };
    const v = at.get(t);
    // a concept's score: the mean of its two closest examples
    const sc = cs.map((c, j) => {
      const s = cv[j].map((e) => dot(v, e)).sort((a, b) => b - a);
      return [c.name, (s[0] + (s[1] ?? s[0])) / 2];
    }).sort((a, b) => b[1] - a[1]);
    const top = sc[0][1];
    const tags = top < 0.2 ? [] : sc.filter(([, s], k) => k < 3 && s >= Math.max(0.22, top - 0.16)).map(([n]) => n);
    // a thing that reacts to you has to sense you, and something has to run it
    const words = t.split(/\s+/).length;
    if (words >= 3 && REACTS.test(t)) {
      const add = ['Sensors', 'Microcontroller'];
      if (MOVES.test(t)) add.push('Actuators');
      for (const a of add) {
        const name = cs.find((c) => c.name.toLowerCase() === a.toLowerCase())?.name || a;
        if (!tags.some((x) => x.toLowerCase() === name.toLowerCase())) tags.push(name);
      }
    }
    return { tags, scores: Object.fromEntries(sc.slice(0, 6)) };
  });
}

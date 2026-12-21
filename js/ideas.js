// Idea logic for the wall: everything runs in the browser, no AI service.
//
//  categorise(notes)   groups notes that talk about the same thing and names each group
//  triangulate(notes)  themes that several independent notes back up (different colours
//                      or different scans count as different sources), plus tensions
//  combine(notes)      near-duplicates to merge, and groups that can be combined into one idea
//
// A note is { id, text, color, session }.

const STOP = new Set(`a about above after again against all also am an and any are aren't as at be because been
before being below between both but by can can't cannot could couldn't did didn't do does doesn't doing don't down
during each etc few for from further get gets got had hadn't has hasn't have haven't having he her here hers herself
him himself his how i if in into is isn't it it's its itself just let's like lot lots maybe me more most much must
my myself need needs new no nor not now of off on once one only or other our ours ourselves out over own really
same she should shouldn't so some such than that that's the their theirs them themselves then there these they
thing things this those through to too under until up us use very via was wasn't way we were weren't what when
where which while who whom why will with won't would wouldn't yes yet you your yours yourself make makes made
want wants good better great idea ideas think feel try`.split(/\s+/));

const NEG = /\b(not|no|never|don'?t|doesn'?t|isn'?t|aren'?t|can'?t|won'?t|without|less|stop|avoid|too|hard|bad|worse|slow|confusing|lack|missing|crash\w*|broken|fail\w*|error\w*|problem\w*|confus\w*|annoy\w*)\b/i;

// a light stemmer: enough to match "users"/"user", "onboarding"/"onboard", "pricing"/"price"
export function stem(w) {
  w = w.toLowerCase();
  if (w.length <= 3) return w;
  const rules = [['ies', 'y'], ['ing', ''], ['ed', ''], ['es', ''], ['s', ''], ['ly', ''], ['ment', ''], ['ness', '']];
  for (const [a, b] of rules) {
    if (w.endsWith(a) && w.length - a.length >= 3) {
      w = w.slice(0, -a.length) + b;
      break;
    }
  }
  if (w.length > 3 && w[w.length - 1] === 'e') w = w.slice(0, -1);
  if (w.length > 3 && w[w.length - 1] === w[w.length - 2]) w = w.slice(0, -1); // planning -> plann -> plan
  return w;
}

export function words(text) {
  return (text || '').toLowerCase().replace(/[^a-z0-9'\s-]/g, ' ').split(/[\s-]+/).map((w) => w.replace(/^'+|'+$/g, '')).filter(Boolean);
}

// prepared view of the notes: terms per note, tf-idf vectors, a nice display word per stem
export function prepare(notes) {
  const surface = new Map(); // stem -> Map(word -> count)
  const docs = notes.map((n) => {
    const ts = [];
    for (const w of words(n.text)) {
      if (STOP.has(w) || (w.length < 3 && !/^\d+$/.test(w))) continue;
      const s = stem(w);
      ts.push(s);
      if (!surface.has(s)) surface.set(s, new Map());
      surface.get(s).set(w, (surface.get(s).get(w) || 0) + 1);
    }
    return ts;
  });
  const df = new Map();
  for (const ts of docs) for (const t of new Set(ts)) df.set(t, (df.get(t) || 0) + 1);
  const N = Math.max(1, notes.length);
  const vecs = docs.map((ts) => {
    const v = new Map();
    for (const t of ts) v.set(t, (v.get(t) || 0) + 1);
    let norm = 0;
    for (const [t, c] of v) { const w = (1 + Math.log(c)) * Math.log(1 + N / df.get(t)); v.set(t, w); norm += w * w; }
    norm = Math.sqrt(norm) || 1;
    for (const [t, w] of v) v.set(t, w / norm);
    return v;
  });
  const grams = notes.map((n) => trigrams(n.text));
  const label = (s) => {
    const m = surface.get(s);
    if (!m) return s;
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
  };
  return { notes, docs, df, vecs, grams, label };
}

function trigrams(text) {
  const t = ' ' + words(text).filter((w) => !STOP.has(w)).join(' ') + ' ';
  const g = new Set();
  for (let i = 0; i < t.length - 2; i++) g.add(t.slice(i, i + 3));
  return g;
}

function cosine(a, b) {
  let s = 0;
  const [x, y] = a.size < b.size ? [a, b] : [b, a];
  for (const [t, w] of x) { const o = y.get(t); if (o) s += w * o; }
  return s;
}
function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let i = 0;
  for (const g of a) if (b.has(g)) i++;
  return i / (a.size + b.size - i);
}

// similarity of two notes, 0..1. Letter-level overlap helps when the camera misread a word.
export function similarity(P, i, j) {
  return Math.max(cosine(P.vecs[i], P.vecs[j]), jaccard(P.grams[i], P.grams[j]) * 0.85);
}

function simMatrix(P) {
  const n = P.notes.length;
  const S = Array.from({ length: n }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) S[i][j] = S[j][i] = similarity(P, i, j);
  return S;
}

const hasText = (n) => words(n.text).some((w) => !STOP.has(w));

// ---------------------------------------------------------------------------------------
// Categorise: average-linkage clustering, then each group is named by the words that are
// most typical of it and least typical of the rest.
export function categorise(notes, { threshold = 0.16 } = {}) {
  const withText = notes.filter(hasText), noText = notes.filter((n) => !hasText(n));
  const P = prepare(withText);
  const S = simMatrix(P);
  let clusters = withText.map((_, i) => [i]);
  const link = (a, b) => { let s = 0; for (const i of a) for (const j of b) s += S[i][j]; return s / (a.length * b.length); };
  for (;;) {
    let best = -1, bi = -1, bj = -1;
    for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) {
      const l = link(clusters[i], clusters[j]);
      if (l > best) { best = l; bi = i; bj = j; }
    }
    if (best < threshold) break;
    clusters[bi] = clusters[bi].concat(clusters[bj]);
    clusters.splice(bj, 1);
  }
  // a lone note joins the group it shares the most with, if it shares anything real
  for (let ci = clusters.length - 1; ci >= 0; ci--) {
    if (clusters[ci].length !== 1) continue;
    const i = clusters[ci][0];
    let best = 0.1, bc = -1;
    clusters.forEach((c, k) => { if (k !== ci && c.length > 1) { const m = Math.max(...c.map((j) => S[i][j])); if (m > best) { best = m; bc = k; } } });
    if (bc >= 0) { clusters[bc].push(i); clusters.splice(ci, 1); }
  }
  const groups = [];
  const loners = [];
  for (const c of clusters) {
    if (c.length < 2) { loners.push(...c); continue; }
    groups.push({ name: nameGroup(P, c), why: whyGroup(P, c), notes: c.map((i) => withText[i].id) });
  }
  groups.sort((a, b) => b.notes.length - a.notes.length);
  if (loners.length) groups.push({ name: 'Standalone ideas', why: 'These don’t share words with any other note yet.', notes: loners.map((i) => withText[i].id), loose: true });
  if (noText.length) groups.push({ name: 'Needs text', why: 'I couldn’t read these. Double-click a note to type what it says.', notes: noText.map((n) => n.id), loose: true });
  return groups;
}

function termScores(P, idx) {
  const inside = new Map();
  for (const i of idx) for (const t of new Set(P.docs[i])) inside.set(t, (inside.get(t) || 0) + 1);
  const scores = [];
  for (const [t, c] of inside) {
    const out = P.df.get(t) - c;
    const cover = c / idx.length;
    scores.push({ t, c, s: cover * cover * Math.log(1 + c) - 0.15 * out });
  }
  return scores.sort((a, b) => b.s - a.s);
}
// common verbs and fillers that make poor category names
const WEAK = new Set(['take', 'tak', 'show', 'let', 'people', 'day', 'way', 'go', 'see', 'look', 'add', 'keep', 'give', 'help', 'start', 'work', 'say', 'know', 'find', 'put', 'long', 'easy', 'easier', 'fast', 'quick', 'first', 'every', 'all', 'still', 'even', 'well']);
function nameGroup(P, idx) {
  const sc = termScores(P, idx).filter((x) => x.c >= 2 && !WEAK.has(x.t) && !WEAK.has(P.label(x.t)));
  if (!sc.length) return 'Related ideas';
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
  const a = P.label(sc[0].t);
  if (sc[1] && sc[1].c >= Math.max(2, sc[0].c * 0.6)) return `${cap(a)} & ${P.label(sc[1].t)}`;
  return cap(a);
}
function whyGroup(P, idx) {
  const sc = termScores(P, idx).filter((x) => x.c >= 2).slice(0, 3);
  if (!sc.length) return 'These notes use similar wording.';
  return 'Shared words: ' + sc.map((x) => `“${P.label(x.t)}” (${x.c})`).join(', ');
}

// ---------------------------------------------------------------------------------------
// Triangulate: a theme is a word (or a pair of words that always travel together) that
// several notes use. The more independent sources say it, the stronger the signal: a
// different post-it colour (usually a different person) or a different scan counts as
// another source. Notes on the same theme that pull in opposite directions are tensions.
export function triangulate(notes) {
  const withText = notes.filter(hasText);
  const P = prepare(withText);
  const byTerm = new Map();
  P.docs.forEach((ts, i) => { for (const t of new Set(ts)) { if (!byTerm.has(t)) byTerm.set(t, []); byTerm.get(t).push(i); } });
  // fold words that appear on exactly the same notes into one theme ("price" + "cost")
  const bySet = new Map();
  for (const [t, idx] of byTerm) {
    if (idx.length < 2) continue;
    const key = idx.join(',');
    if (!bySet.has(key)) bySet.set(key, { terms: [], idx });
    bySet.get(key).terms.push(t);
  }
  // and near-synonyms by letter overlap of the stems' notes (same notes, different words is covered above)
  const themes = [];
  for (const { terms, idx } of bySet.values()) {
    const ns = idx.map((i) => withText[i]);
    const colours = new Set(ns.map((n) => n.color));
    const sessions = new Set(ns.map((n) => n.session || 'typed'));
    const sources = Math.max(colours.size, sessions.size);
    const strength = idx.length >= 3 && sources >= 2 ? 'strong' : sources >= 2 ? 'supported' : 'echo';
    const name = terms.map(P.label).slice(0, 2).join(' / ');
    const score = idx.length + 1.5 * (colours.size - 1) + (sessions.size - 1);
    themes.push({
      name, strength, score, notes: ns.map((n) => n.id), colours: colours.size, sessions: sessions.size,
      why: explain(idx.length, colours.size, sessions.size, strength),
    });
  }
  // keep themes that add something: drop one whose notes are a subset of a stronger theme's
  themes.sort((a, b) => b.score - a.score || b.notes.length - a.notes.length);
  const kept = [];
  for (const th of themes) {
    const s = new Set(th.notes);
    if (kept.some((k) => k.notes.length >= th.notes.length && th.notes.every((id) => k.notes.includes(id)) && k.score >= th.score)) continue;
    kept.push(th);
    void s;
  }
  // tensions: within a theme, some notes are negative/problem-framed and others aren't
  const tensions = [];
  for (const th of kept.slice(0, 12)) {
    const ns = th.notes.map((id) => withText.find((n) => n.id === id));
    const neg = ns.filter((n) => NEG.test(n.text)), pos = ns.filter((n) => !NEG.test(n.text));
    if (neg.length && pos.length) tensions.push({ name: th.name, notes: th.notes, against: neg.map((n) => n.id), why: `${neg.length} note${neg.length > 1 ? 's' : ''} raise${neg.length > 1 ? '' : 's'} a problem with “${th.name}” and ${pos.length} suggest${pos.length > 1 ? '' : 's'} something for it. Check whether the suggestions answer the problem, or disagree.` });
  }
  const lone = withText.filter((n, i) => !P.docs[i].some((t) => (byTerm.get(t) || []).length > 1)).map((n) => n.id);
  return { themes: kept.slice(0, 12), tensions: tensions.slice(0, 5), lone };
}

function explain(n, colours, sessions, strength) {
  const src = [];
  if (colours > 1) src.push(`${colours} colours`);
  if (sessions > 1) src.push(`${sessions} scans`);
  const from = src.length ? ` from ${src.join(' and ')}` : ' from one source';
  if (strength === 'strong') return `${n} notes${from}: independent notes agree, so this is a strong signal.`;
  if (strength === 'supported') return `${n} notes${from}: backed up by more than one source.`;
  return `${n} notes, all the same colour and scan, so possibly one person repeating it.`;
}

// ---------------------------------------------------------------------------------------
// Combine: near-duplicates to merge into one note, and groups that can become one idea.
export function combine(notes, groups = null) {
  const withText = notes.filter(hasText);
  const P = prepare(withText);
  const S = simMatrix(P);
  const dupes = [];
  const used = new Set();
  const pairs = [];
  for (let i = 0; i < withText.length; i++) for (let j = i + 1; j < withText.length; j++) if (S[i][j] >= 0.45) pairs.push([S[i][j], i, j]);
  pairs.sort((a, b) => b[0] - a[0]);
  for (const [s, i, j] of pairs) {
    if (used.has(i) || used.has(j)) continue;
    // pull in any others that are close to both
    const set = [i, j];
    for (let k = 0; k < withText.length; k++) if (!set.includes(k) && !used.has(k) && set.every((m) => S[m][k] >= 0.4)) set.push(k);
    set.forEach((k) => used.add(k));
    dupes.push({ notes: set.map((k) => withText[k].id), score: s, text: mergeText(set.map((k) => withText[k].text)), why: `${Math.round(s * 100)}% the same wording` });
  }
  const ideas = [];
  for (const g of groups || categorise(notes)) {
    if (g.loose || g.notes.length < 3) continue;
    const ns = g.notes.map((id) => withText.find((n) => n.id === id)).filter(Boolean);
    ideas.push({ name: g.name, notes: g.notes, text: synthesise(g.name, ns.map((n) => n.text)), why: `${ns.length} notes about ${g.name.toLowerCase()}` });
  }
  return { dupes, ideas };
}

// keep the fullest wording, then add words the others had that it didn't
export function mergeText(texts) {
  const sorted = texts.slice().sort((a, b) => words(b).length - words(a).length);
  const base = sorted[0].trim();
  const have = new Set(words(base).map(stem));
  const extra = [];
  for (const t of sorted.slice(1)) for (const w of words(t)) {
    const s = stem(w);
    if (!STOP.has(w) && w.length > 2 && !have.has(s)) { have.add(s); extra.push(w); }
  }
  return extra.length ? `${base} (+ ${extra.slice(0, 5).join(', ')})` : base;
}

function synthesise(name, texts) {
  // the shortest distinct statements, so the combined idea reads as a summary
  const seen = new Set();
  const parts = [];
  for (const t of texts.slice().sort((a, b) => a.length - b.length)) {
    const key = words(t).filter((w) => !STOP.has(w)).map(stem).sort().join(' ');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    parts.push(t.trim().replace(/[.!]+$/, ''));
    if (parts.length >= 4) break;
  }
  return `${name}: ${parts.join('; ')}`;
}

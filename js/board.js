// IDEA WALL: a whiteboard for paper post-its.
// Scan notes with the camera, move them around, then let the logic in ideas.js sort
// them into categories, triangulate the themes several people agree on, and combine
// duplicates and whole categories into single ideas. Saved in this browser only.
import * as Scan from './scan.js?v=8';
import * as Ideas from './ideas.js?v=2';
import * as Cloud from './cloud.js?v=4';
import * as Hand from './hand.js?v=3';
import * as Concepts from './concepts.js?v=5';
import * as HandOCR from './hand-ocr.js?v=5';
import * as Expand from './expand.js?v=5';
import * as LocalAI from './local-ai.js?v=7';

const $ = (id) => document.getElementById(id);
const NOTE = 180, GAP = 24;
const KEY = 'idea-wall-v1'; // the old single board, read once to move it over
const board = $('board'), world = $('world'), notesEl = $('notes'), framesEl = $('frames'), linksEl = $('links');

// ---------------------------------------------------------------------------------------
// state
// DB holds every board. S is the board on screen: its notes (the same objects as in DB),
// its category boxes and its view. The main board shows every note from every board.
const KEY2 = 'idea-wall-v2';
const MAIN = 'main';
let DB = { v: 2, boards: [], current: MAIN, notes: [], frames: {}, views: {}, analysis: {}, sessions: 0 };
let S = { notes: [], frames: [], view: { x: 40, y: 40, z: 1 }, sessions: 0 };
const undoStack = [];
let selected = new Set();
let highlight = null; // { ids, links: [[a, b]] }

const uid = () => Math.random().toString(36).slice(2, 10);
const onMain = () => DB.current === MAIN;
const boardName = (id) => (id === MAIN ? 'Main board' : DB.boards.find((b) => b.id === id)?.name || 'Main board only');
function load() {
  try {
    const raw = localStorage.getItem(KEY2);
    if (raw) DB = Object.assign(DB, JSON.parse(raw));
    else {
      // first run after boards arrived: the old single board becomes the first project
      const old = localStorage.getItem(KEY);
      if (old) {
        const o = JSON.parse(old);
        const id = 'b' + uid();
        DB.boards = [{ id, name: 'First board' }];
        DB.notes = (o.notes || []).map((n) => ({ ...n, board: id }));
        DB.frames = { [id]: o.frames || [] };
        DB.views = { [id]: o.view };
        DB.sessions = o.sessions || 0;
        DB.current = id;
      }
    }
  } catch (e) { /* private window: start empty */ }
  if (DB.current !== MAIN && !DB.boards.some((b) => b.id === DB.current)) DB.current = MAIN;
  enter(DB.current);
}
// a note in its stored form: x, y on its own board; mx, my on the main board
function stored(n) {
  if (!onMain()) return n;
  const { px, py, ...rest } = n;
  return { ...rest, x: px, y: py, mx: n.x, my: n.y };
}
// put S back into DB
function flush() {
  const cur = DB.current;
  if (onMain()) DB.notes = S.notes.slice();
  else {
    for (const n of S.notes) if (n.board === undefined) n.board = cur;
    const keep = new Set(S.notes);
    DB.notes = DB.notes.filter((n) => n.board !== cur && !keep.has(n)).concat(S.notes);
  }
  DB.frames[cur] = S.frames;
  DB.views[cur] = S.view;
  DB.sessions = S.sessions;
}
let saveT = 0;
function save() {
  clearTimeout(saveT);
  saveT = setTimeout(saveNow, 250);
  autoTag();
}

// Every note with text gets concepts on its own, from what it says, a moment after
// it's typed, scanned or fixed. Notes you've tagged by hand (or cleared on purpose)
// are left alone. Runs on this device with the free model; falls back to the word list.
let autoT = 0, autoRunning = null;
function autoTag(now = false) {
  clearTimeout(autoT);
  if (now) return runAutoTag();
  autoT = setTimeout(runAutoTag, 600);
}
const needsTags = (n) => n.kind !== 'idea' && n.text?.trim() && !n.tags?.length && !n.noAuto && n.tagged !== n.text;
async function runAutoTag() {
  if (autoRunning) { await autoRunning; return runAutoTag(); }
  const todo = [...new Map([...S.notes, ...DB.notes].filter(needsTags).map((n) => [n.id, n])).values()];
  if (!todo.length) return;
  autoRunning = (async () => {
    let res = null;
    try { res = await LocalAI.tag(todo.map((n) => n.text), allConcepts()); } catch (e) { console.warn('concept model', e); }
    const own = allConcepts();
    todo.forEach((n, i) => {
      if (n.tags?.length || n.noAuto) return; // tagged by hand meanwhile
      const tags = [...(res?.[i]?.tags || [])];
      for (const w of Concepts.suggest(n.text)) if (!tags.some((x) => Concepts.same(x, w))) tags.push(w);
      // the same note may sit in both lists (board on screen and the store)
      for (const m of [...S.notes, ...DB.notes]) if (m.id === n.id) {
        m.tags = tags.map((t) => own.find((x) => Concepts.same(x, t)) || t);
        m.auto = true; m.tagged = n.text;
      }
    });
    render();
    clearTimeout(saveT); saveT = setTimeout(saveNow, 250);
    refreshInsights();
  })();
  try { await autoRunning; } finally { autoRunning = null; }
}
function saveNow() {
  clearTimeout(saveT);
  flush();
  try {
    localStorage.setItem(KEY2, JSON.stringify({ ...DB, notes: DB.notes.map(stored) }));
  } catch (e) { toast('This browser is out of space for the board. Download it from ⋯ to keep it.'); }
}
// show a board
function enter(id) {
  DB.current = id;
  if (id === MAIN) {
    // main-board positions swap in; each note's own-board position waits in px, py
    for (const n of DB.notes) { n.px = n.x; n.py = n.y; n.x = n.mx; n.y = n.my; delete n.mx; delete n.my; }
    S = { notes: DB.notes.slice(), frames: DB.frames[MAIN] || [], view: DB.views[MAIN] || null, sessions: DB.sessions };
  } else {
    S = { notes: DB.notes.filter((n) => n.board === id), frames: DB.frames[id] || [], view: DB.views[id] || null, sessions: DB.sessions };
  }
  const fresh = !S.view;
  if (fresh) S.view = { x: 40, y: 40, z: 1 };
  return fresh;
}
function leave() {
  flush();
  if (onMain()) for (const n of DB.notes) { n.mx = n.x; n.my = n.y; n.x = n.px; n.y = n.py; delete n.px; delete n.py; }
}
const placed = (n) => Number.isFinite(n.x) && Number.isFinite(n.y);
// notes new to this board (moved here, or never laid out on the main board) need a spot
function placeNewcomers() {
  const lost = S.notes.filter((n) => !placed(n));
  if (!lost.length) return false;
  if (onMain() && !S.frames.length && !S.notes.some(placed) && DB.boards.length) {
    // first visit to the main board: one box per project board
    const groups = DB.boards.map((b) => ({ name: b.name, notes: S.notes.filter((n) => n.board === b.id && n.kind !== 'idea').map((n) => n.id), board: b.id }))
      .filter((g) => g.notes.length);
    const mainOnly = S.notes.filter((n) => !DB.boards.some((b) => b.id === n.board) && n.kind !== 'idea').map((n) => n.id);
    if (mainOnly.length) groups.push({ name: 'Main board only', notes: mainOnly });
    if (groups.length) { sortIntoCategories(groups, true, true); return true; }
  }
  const spots = freeSpots(lost.length);
  lost.forEach((n, i) => { n.x = spots[i].x; n.y = spots[i].y; });
  return true;
}
function switchBoard(id) {
  if (spot) closeSpot();
  if (id === DB.current) return;
  leave();
  const fresh = enter(id);
  undoStack.length = 0;
  selected.clear();
  highlight = null;
  notesEl.replaceChildren();
  placeNewcomers();
  applyView();
  render();
  saveNow();
  if (fresh) setTimeout(fit, 30);
  paintBoards();
  refreshInsights();
}
function snapshot() {
  undoStack.push(JSON.stringify({ notes: S.notes, frames: S.frames }));
  if (undoStack.length > 40) undoStack.shift();
}
function undo() {
  const s = undoStack.pop();
  if (!s) return toast('Nothing to undo');
  Object.assign(S, JSON.parse(s));
  selected.clear();
  render();
  save();
  refreshInsights();
}

// ---------------------------------------------------------------------------------------
// view: pan and zoom
function applyView() {
  const { x, y, z } = S.view;
  world.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
  board.style.backgroundPosition = `${x}px ${y}px`;
  board.style.backgroundSize = `${24 * z}px ${24 * z}px`;
}
function toWorld(cx, cy) {
  const r = board.getBoundingClientRect();
  return { x: (cx - r.left - S.view.x) / S.view.z, y: (cy - r.top - S.view.y) / S.view.z };
}
function zoomAt(cx, cy, f) {
  const r = board.getBoundingClientRect();
  const z = Math.min(2.5, Math.max(0.2, S.view.z * f));
  const k = z / S.view.z;
  S.view.x = cx - r.left - (cx - r.left - S.view.x) * k;
  S.view.y = cy - r.top - (cy - r.top - S.view.y) * k;
  S.view.z = z;
  applyView();
  save();
}
function bounds(list = S.notes) {
  list = list.filter(placed);
  if (!list.length && !S.frames.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of list) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + NOTE); y1 = Math.max(y1, n.y + NOTE); }
  for (const f of S.frames) { x0 = Math.min(x0, f.x); y0 = Math.min(y0, f.y - 20); x1 = Math.max(x1, f.x + f.w); y1 = Math.max(y1, f.y + f.h); }
  return { x0, y0, x1, y1 };
}
function fit(box = null, animate = false) {
  const b = box || bounds();
  const r = board.getBoundingClientRect();
  const panelW = $('insights').hidden ? 0 : $('insights').offsetWidth;
  if (!b) { S.view = { x: 40, y: 40, z: 1 }; applyView(); return; }
  const W = r.width - panelW - 60, H = r.height - 60;
  const z = Math.min(1.2, Math.max(0.2, Math.min(W / (b.x1 - b.x0), H / (b.y1 - b.y0))));
  S.view = { z, x: 30 + (W - (b.x1 - b.x0) * z) / 2 - b.x0 * z, y: 30 + (H - (b.y1 - b.y0) * z) / 2 - b.y0 * z };
  if (animate) { world.style.transition = 'transform 0.45s ease'; setTimeout(() => (world.style.transition = ''), 470); }
  applyView();
  save();
}
// zoom in on one category so all its notes fill the screen
function zoomToFrame(f) {
  const ns = membersOf(f);
  const b = { x0: f.x, y0: f.y - 20, x1: f.x + f.w, y1: f.y + f.h };
  for (const n of ns) { b.x0 = Math.min(b.x0, n.x); b.y0 = Math.min(b.y0, n.y); b.x1 = Math.max(b.x1, n.x + NOTE); b.y1 = Math.max(b.y1, n.y + NOTE); }
  b.x0 -= 30; b.x1 += 30; b.y0 -= 30; b.y1 += 30;
  fit(b, true);
}

// ---------------------------------------------------------------------------------------
// drawing
function render() {
  $('empty').hidden = S.notes.length > 0;
  // frames
  framesEl.replaceChildren(...S.frames.map(frameEl));
  paintKey();
  // notes (reuse elements so moves animate)
  const have = new Map([...notesEl.children].map((el) => [el.dataset.id, el]));
  for (const n of S.notes) {
    let el = have.get(n.id);
    if (!el) { el = document.createElement('div'); el.className = 'note'; el.dataset.id = n.id; notesEl.appendChild(el); }
    have.delete(n.id);
    fillNote(el, n);
  }
  for (const el of have.values()) el.remove();
  drawLinks();
}
function fillNote(el, n) {
  const tag = onMain() ? boardName(n.board) : '';
  const key = [n.text, n.img ? 1 : 0, n.color, n.kind, n.lowConf, tag, (n.tags || []).join(',')].join('|');
  if (el._key !== key) {
    el._key = key;
    el.className = 'note' + (n.img ? ' has-photo' : '') + (n.kind === 'idea' ? ' idea' : '');
    el.replaceChildren();
    if (n.kind === 'idea') {
      const k = document.createElement('div');
      k.className = 'kicker';
      k.textContent = n.expanded ? 'Expanded idea' : `Combined idea · ${n.sources?.length || 0} note${n.sources?.length === 1 ? '' : 's'}`;
      el.appendChild(k);
    }
    if (n.img) {
      const p = document.createElement('div');
      p.className = 'photo';
      p.style.backgroundImage = `url(${n.img})`;
      el.appendChild(p);
    }
    const t = document.createElement('div');
    t.className = 'text' + (n.text ? '' : ' empty-text');
    t.textContent = n.text || (n.img ? 'Double-click to type what it says' : 'Empty note');
    el.appendChild(t);
    if (n.tags?.length && n.kind !== 'idea') {
      const row = document.createElement('div');
      row.className = 'tags';
      for (const t of n.tags.slice(0, 3)) { const c = document.createElement('span'); c.textContent = t; row.appendChild(c); }
      if (n.tags.length > 3) { const c = document.createElement('span'); c.textContent = '+' + (n.tags.length - 3); row.appendChild(c); }
      el.appendChild(row);
    }
    if (tag && DB.boards.length) {
      const g = document.createElement('div');
      g.className = 'proj';
      g.textContent = tag;
      el.appendChild(g);
    }
    if (n.lowConf && n.text) {
      const b = document.createElement('div');
      b.className = 'badge';
      b.textContent = 'check text';
      b.title = 'The camera wasn’t sure it read this right. Double-click to fix.';
      el.appendChild(b);
    }
  }
  const sp = spot?.pos.get(n.id);
  el.style.transform = sp ? `translate(${sp.x}px, ${sp.y}px)` : `translate(${n.x}px, ${n.y}px) rotate(${n.tilt || 0}deg)`;
  el.classList.toggle('away', !!spot && !sp);
  const hub = n.kind !== 'idea' && S.frames.length ? homeHub(n) : null;
  el.classList.toggle('pinned', !!hub);
  // colour coded by category: the note takes its concept's colour, so a cluster reads at a glance
  el.classList.toggle('cat', !!hub);
  if (hub) {
    const col = threadColour(hub.name);
    el.style.setProperty('--pin', col);
    el.style.background = `color-mix(in srgb, ${col} 26%, #fffdf7)`;
  } else el.style.background = Scan.COLOURS[n.color] || Scan.COLOURS.yellow;
  el.classList.toggle('selected', selected.has(n.id));
  el.classList.toggle('dim', !!highlight && !highlight.ids.has(n.id));
  el.classList.toggle('lit', !!highlight && highlight.ids.has(n.id));
}
function frameEl(f) {
  const el = document.createElement('div');
  el.className = 'frame' + (f.hub ? ' hub' : '') + (f.loose ? ' loose' : '');
  el.dataset.id = f.id;
  if (f.hub) el.style.setProperty('--c', f.loose ? '#8a867c' : threadColour(f.name));
  const sf = spot && (spot.frame === f.id ? spot.box : null);
  if (spot && !sf) el.classList.add('away');
  Object.assign(el.style, sf ? { left: sf.x + 'px', top: sf.y + 'px', width: sf.w + 'px', height: sf.h + 'px' } : { left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: f.h + 'px' });
  const t = document.createElement('div');
  t.className = 'title';
  t.textContent = f.name;
  t.title = f.hub && !f.loose ? 'Click to open this concept with everything linked to it. Drag to move it. Double-click to rename.' : 'Click to zoom in on this category. Drag to move it. Double-click to rename.';
  const c = document.createElement('span');
  c.className = 'count';
  c.textContent = String(membersOf(f).length);
  t.appendChild(c);
  el.appendChild(t);
  const x = document.createElement('button');
  x.className = 'x';
  x.textContent = '×';
  x.title = f.hub ? 'Remove this concept label (the notes stay)' : 'Remove this category box (the notes stay)';
  x.addEventListener('click', (e) => { e.stopPropagation(); snapshot(); S.frames = S.frames.filter((g) => g.id !== f.id); render(); save(); refreshInsights(); });
  el.appendChild(x);
  // rename
  t.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    clearTimeout(t._z);
    t.contentEditable = 'true';
    t.textContent = f.name;
    t.focus();
    document.getSelection().selectAllChildren(t);
  });
  t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } });
  t.addEventListener('blur', () => {
    if (t.contentEditable !== 'true') return;
    t.contentEditable = 'false';
    const name = t.textContent.trim();
    if (name && name !== f.name) { snapshot(); f.name = name; save(); refreshInsights(); }
    render();
  });
  // drag the frame with its notes
  t.addEventListener('pointerdown', (e) => {
    if (t.contentEditable === 'true') return;
    e.stopPropagation();
    const start = toWorld(e.clientX, e.clientY), fx = f.x, fy = f.y;
    const mem = membersOf(f).map((n) => [n, n.x, n.y]);
    let moved = false;
    const mv = (ev) => {
      const p = toWorld(ev.clientX, ev.clientY);
      const dx = p.x - start.x, dy = p.y - start.y;
      if (!moved && Math.hypot(dx, dy) > 3) { moved = true; snapshot(); el.style.transition = 'none'; notesEl.classList.add('no-anim'); }
      if (!moved) return;
      f.x = fx + dx; f.y = fy + dy;
      el.style.left = f.x + 'px'; el.style.top = f.y + 'px';
      for (const [n, x0, y0] of mem) { n.x = x0 + dx; n.y = y0 + dy; const ne = notesEl.querySelector(`[data-id="${n.id}"]`); if (ne) { ne.style.transition = 'none'; ne.style.transform = `translate(${n.x}px, ${n.y}px) rotate(${n.tilt || 0}deg)`; } }
    };
    const up = () => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      el.style.transition = '';
      for (const ne of notesEl.children) ne.style.transition = '';
      if (moved) { save(); drawLinks(); }
      else if (e.detail < 2 && f.hub && !f.loose) { clearTimeout(t._z); t._z = setTimeout(() => t.contentEditable !== 'true' && (spot ? null : openSpot(f)), 250); }
      else if (e.detail < 2) { clearTimeout(t._z); t._z = setTimeout(() => t.contentEditable !== 'true' && zoomToFrame(f), 250); }
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
  return el;
}
const centre = (n) => ({ x: n.x + NOTE / 2, y: n.y + NOTE / 2 });
function membersOf(f) {
  return S.notes.filter((n) => { const c = centre(n); return c.x > f.x && c.x < f.x + f.w && c.y > f.y && c.y < f.y + f.h; });
}
// When the board is laid out by concept, a note sits in one box but may have other
// concepts too: a thread runs from the note to each other concept's box.
// a distinct colour per concept, from a palette picked to stay apart from each other
const PALETTE = ['#e63946', '#1d70a2', '#f4a020', '#6a4c93', '#2a9d8f', '#d81159', '#8f5e15', '#43aa8b', '#c77dff', '#577590', '#ff7f51', '#3a86ff'];
const hueOf = new Map();
function threadColour(name) {
  const k = name.toLowerCase();
  if (!hueOf.has(k)) {
    // concepts on the board get palette colours in board order; others hash into it
    const order = S.frames.filter((f) => f.hub && !f.loose).map((f) => f.name.toLowerCase());
    const at = order.indexOf(k);
    let h = 0; for (const c of k) h = (h * 31 + c.charCodeAt(0)) % 997;
    return PALETTE[(at >= 0 ? at : h) % PALETTE.length];
  }
  return hueOf.get(k);
}
// pointing at a note or a concept label shows only its threads
let focus = null; // { note: id } or { concept: lowercased name }
function applyFocus() {
  const on = focus && !highlight;
  const tagged = (n, c) => (n.tags || []).some((t) => t.toLowerCase() === c);
  for (const el of notesEl.children) {
    const n = S.notes.find((x) => x.id === el.dataset.id);
    let keep = true;
    if (on && n) {
      if (focus.note) {
        keep = n.id === focus.note;
      } else keep = tagged(n, focus.concept);
    }
    el.classList.toggle('faded', on && !keep);
  }
  for (const el of framesEl.children) {
    const f = S.frames.find((x) => x.id === el.dataset.id);
    if (!f?.hub) continue;
    let keep = true;
    if (on) {
      if (focus.note) { const me = S.notes.find((x) => x.id === focus.note); keep = !!me && tagged(me, f.name.toLowerCase()); }
      else keep = f.name.toLowerCase() === focus.concept;
    }
    el.classList.toggle('faded', on && !keep);
  }
  drawLinks();
}
function setFocus(fx) {
  if (JSON.stringify(fx) === JSON.stringify(focus)) return;
  focus = fx; applyFocus();
}
notesEl.addEventListener('pointerover', (e) => {
  if (!S.frames.some((f) => f.hub) || spot) return;
  const el = e.target.closest('.note');
  setFocus(el ? { note: el.dataset.id } : null);
});
notesEl.addEventListener('pointerleave', () => setFocus(null));
framesEl.addEventListener('pointerover', (e) => {
  const t = e.target.closest('.frame.hub .title');
  if (!t) return;
  const f = S.frames.find((x) => x.id === t.parentElement.dataset.id);
  if (f && !f.loose && !spot) setFocus({ concept: f.name.toLowerCase() });
});
framesEl.addEventListener('pointerout', (e) => { if (e.target.closest('.frame.hub .title')) setFocus(null); });
function paintKey() {
  $('key').hidden = !S.frames.some((f) => f.hub) || localStorage.getItem('idea-wall-key-hidden') === '1';
  $('key-all').checked = allThreads();
}
$('key-all').addEventListener('change', (e) => {
  if (e.target.checked) localStorage.setItem('idea-wall-all-threads', '1'); else localStorage.removeItem('idea-wall-all-threads');
  drawLinks();
});
$('key-x').addEventListener('click', () => { localStorage.setItem('idea-wall-key-hidden', '1'); paintKey(); toast('Bring the key back from the ⋯ menu.'); });
$('btn-key').addEventListener('click', () => { $('more-menu').hidden = true; localStorage.removeItem('idea-wall-key-hidden'); paintKey(); if ($('key').hidden) toast('The key shows once the board is sorted by concept.'); });

// threads stay hidden until you point at a note or a concept, unless you ask to see them all
const allThreads = () => localStorage.getItem('idea-wall-all-threads') === '1';
function drawThreads() {
  if (!S.frames.some((f) => f.hub)) return;
  if (spot) return; // the open concept's layout says it all
  if (!focus && !allThreads() && !highlight) return;
  const NS = 'http://www.w3.org/2000/svg';
  const byName = new Map(S.frames.filter((f) => f.hub && !f.loose).map((f) => [f.name.toLowerCase(), f]));
  const g = document.createElementNS(NS, 'g');
  for (const n of S.notes) {
    if (!n.tags?.length || n.kind === 'idea') continue;
    const p = pinOf(n), home = homeHub(n);
    for (const t of n.tags) {
      const f = byName.get(t.toLowerCase());
      if (!f || f === home) continue; // its pin colour already says where it lives
      const q = { x: f.x + 22, y: f.y + 6 }; // the pin on the concept's label
      const dx = q.x - p.x, d = Math.hypot(dx, q.y - p.y);
      if (d < 4) continue;
      // string pinned at both ends sags under its own weight: more for longer runs
      const sag = Math.min(170, 24 + d * 0.2);
      const low = Math.max(p.y, q.y) + sag * 0.6;
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', `M${p.x},${p.y} C${p.x + dx * 0.2},${low} ${q.x - dx * 0.2},${low} ${q.x},${q.y}`);
      const rel = focus && (focus.note ? focus.note === n.id : focus.concept === f.name.toLowerCase());
      if (focus && !rel) continue; // only the threads you are pointing at
      if (highlight && !focus && !allThreads() && !highlight.ids.has(n.id)) continue;
      path.setAttribute('class', 'thread' + (highlight && !highlight.ids.has(n.id) ? ' dim' : '') + (focus ? (rel ? ' focus' : ' faded') : ''));
      path.style.stroke = threadColour(f.name);
      g.appendChild(path);
    }
  }
  linksEl.appendChild(g);
}
// Opening a concept: its own notes and every note linked to it are gathered in one
// place and zoomed in on. Nothing on the board moves for real; Back puts the view back.
let spot = null; // { frame, name, box, pos: Map(id -> {x,y}), heads: [{x,y,name,colour}], view }
function openSpot(f) {
  const name = f.name.toLowerCase();
  const mine = membersOf(f).filter((n) => n.kind !== 'idea');
  const linked = S.notes.filter((n) => n.kind !== 'idea' && !mine.includes(n) && (n.tags || []).some((t) => t.toLowerCase() === name));
  const pos = new Map(), heads = [];
  const P = NOTE + 16;
  const cols = Math.max(3, Math.min(6, Math.ceil(Math.sqrt(Math.max(mine.length, linked.length) * 1.8))));
  const ox = f.x, oy = f.y; // open it where it sits, so the eye doesn't jump
  mine.forEach((n, i) => pos.set(n.id, { x: ox + (i % cols) * P, y: oy + 56 + Math.floor(i / cols) * P }));
  const rows = Math.ceil(mine.length / cols) || 0;
  let y = oy + 56 + rows * P + (mine.length ? 70 : 0);
  // linked notes follow in one block, sorted by the concept they live under; their
  // colour says where each one comes from
  const order = S.frames.filter((x) => x.hub).map((x) => x.id);
  const at = (n) => { const h = homeHub(n); return h ? order.indexOf(h.id) : 999; };
  linked.sort((a, b) => at(a) - at(b));
  if (linked.length) heads.push({ x: ox, y: y - 30, text: `Also linked to ${f.name}`, big: true });
  linked.forEach((n, i) => pos.set(n.id, { x: ox + (i % cols) * P, y: y + Math.floor(i / cols) * P }));
  const all = [...pos.values()];
  const box = { x: f.x, y: f.y, w: cols * P - 16, h: Math.max(...all.map((p) => p.y + NOTE), f.y + 64) - f.y };
  spot = { frame: f.id, name, box, pos, heads, view: { ...S.view } };
  focus = null; selected.clear();
  board.classList.add('spotlit');
  $('spot-bar').hidden = false;
  $('spot-name').textContent = `${f.name} · ${mine.length} note${mine.length === 1 ? '' : 's'}${linked.length ? ` + ${linked.length} linked` : ''}`;
  render();
  paintSpotHeads();
  const b = { x0: box.x - 30, y0: box.y - 110, x1: box.x + box.w + 30, y1: box.y + box.h + 30 }; // room for the Back bar
  fit(b, true);
}
function closeSpot() {
  if (!spot) return;
  const v = spot.view;
  spot = null;
  board.classList.remove('spotlit');
  $('spot-bar').hidden = true;
  render();
  paintSpotHeads();
  S.view = v;
  world.style.transition = 'transform 0.45s ease'; setTimeout(() => (world.style.transition = ''), 470);
  applyView();
}
function paintSpotHeads() {
  world.querySelectorAll('.spot-head').forEach((e) => e.remove());
  if (!spot) return;
  for (const h of spot.heads) {
    const d = document.createElement('div');
    d.className = 'spot-head' + (h.big ? ' big' : '');
    d.textContent = h.text;
    if (h.colour) d.style.setProperty('--c', h.colour);
    d.style.left = h.x + 'px'; d.style.top = h.y + 'px';
    world.appendChild(d);
  }
}
function drawSpotThreads() {
  const f = S.frames.find((x) => x.id === spot.frame);
  if (!f) return;
  const NS = 'http://www.w3.org/2000/svg', g = document.createElementNS(NS, 'g');
  const q = { x: spot.box.x + 22, y: spot.box.y + 6 };
  for (const n of S.notes) {
    const p0 = spot.pos.get(n.id);
    if (!p0 || homeHub(n) === f) continue;
    const p = { x: p0.x + NOTE / 2, y: p0.y + 9 };
    const dx = q.x - p.x, d = Math.hypot(dx, q.y - p.y);
    const sag = Math.min(120, 20 + d * 0.12), low = Math.max(p.y, q.y) + sag * 0.4;
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', `M${p.x},${p.y} C${p.x + dx * 0.25},${low} ${q.x - dx * 0.6},${q.y + 40} ${q.x},${q.y}`);
    path.setAttribute('class', 'thread spot');
    path.style.stroke = threadColour(f.name);
    g.appendChild(path);
  }
  linksEl.appendChild(g);
}
$('spot-back').addEventListener('click', closeSpot);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && spot && !e.target.closest('textarea, input, [contenteditable="true"]')) closeSpot(); });

// where a note's pin is: top middle
const pinOf = (n) => ({ x: n.x + NOTE / 2, y: n.y + 9 });
// the concept a note lives under (for its pin colour)
function homeHub(n) {
  const c = centre(n);
  return S.frames.find((f) => f.hub && !f.loose && c.x > f.x && c.x < f.x + f.w && c.y > f.y && c.y < f.y + f.h);
}
function drawLinks() {
  linksEl.replaceChildren();
  drawThreads();
  if (!highlight?.links?.length) return;
  for (const [a, b] of highlight.links) {
    const A = S.notes.find((n) => n.id === a), B = S.notes.find((n) => n.id === b);
    if (!A || !B) continue;
    const l = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    const p = centre(A), q = centre(B);
    l.setAttribute('x1', p.x); l.setAttribute('y1', p.y); l.setAttribute('x2', q.x); l.setAttribute('y2', q.y);
    linksEl.appendChild(l);
  }
}
function setHighlight(ids, links = null) {
  highlight = ids ? { ids: new Set(ids), links: links || chain(ids) } : null;
  for (const el of notesEl.children) {
    el.classList.toggle('dim', !!highlight && !highlight.ids.has(el.dataset.id));
    el.classList.toggle('lit', !!highlight && highlight.ids.has(el.dataset.id));
  }
  drawLinks();
}
// link notes in a light chain (nearest neighbour) so the theme reads as one thread
function chain(ids) {
  const ns = ids.map((id) => S.notes.find((n) => n.id === id)).filter(Boolean);
  if (ns.length < 2) return [];
  const left = ns.slice(1), out = [];
  let cur = ns[0];
  while (left.length) {
    let bi = 0, bd = Infinity;
    left.forEach((n, i) => { const d = Math.hypot(n.x - cur.x, n.y - cur.y); if (d < bd) { bd = d; bi = i; } });
    const nx = left.splice(bi, 1)[0];
    out.push([cur.id, nx.id]);
    cur = nx;
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// pointer: pan the board, drag notes, select
let pointers = new Map();
board.addEventListener('pointerdown', (e) => {
  if (e.button === 2 || e.target.closest('button, a, input, label, .empty')) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const noteEl = e.target.closest('.note');
  if (pointers.size === 2) return startPinch();
  if (noteEl) return startNoteDrag(e, noteEl.dataset.id);
  if (e.target.closest('.frame .title, .frame .x')) return;
  // empty board: pan (and clear the selection on a click)
  board.setPointerCapture(e.pointerId);
  const sx = e.clientX, sy = e.clientY, vx = S.view.x, vy = S.view.y;
  let moved = false;
  board.classList.add('panning');
  const mv = (ev) => {
    if (pointers.size > 1) return;
    if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 3) moved = true;
    S.view.x = vx + ev.clientX - sx; S.view.y = vy + ev.clientY - sy;
    applyView();
  };
  const up = () => {
    board.removeEventListener('pointermove', mv);
    board.removeEventListener('pointerup', up);
    board.removeEventListener('pointercancel', up);
    board.classList.remove('panning');
    if (!moved) { selected.clear(); setHighlight(null); clearCardSelection(); render(); }
    save();
  };
  board.addEventListener('pointermove', mv);
  board.addEventListener('pointerup', up);
  board.addEventListener('pointercancel', up);
});
const forget = (e) => pointers.delete(e.pointerId);
window.addEventListener('pointerup', forget);
window.addEventListener('pointercancel', forget);
board.addEventListener('pointermove', (e) => { if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); });

function startPinch() {
  const [a, b] = [...pointers.values()];
  let d0 = Math.hypot(a.x - b.x, a.y - b.y);
  const mv = () => {
    if (pointers.size < 2) return end();
    const [p, q] = [...pointers.values()];
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    zoomAt((p.x + q.x) / 2, (p.y + q.y) / 2, d / d0);
    d0 = d;
  };
  const end = () => { board.removeEventListener('pointermove', mv); };
  board.addEventListener('pointermove', mv);
}

function startNoteDrag(e, id) {
  e.stopPropagation();
  const n = S.notes.find((x) => x.id === id);
  if (!n || spot) return; // notes stay put while a concept is open; double-click still edits
  if (e.shiftKey || e.metaKey || e.ctrlKey) {
    selected.has(id) ? selected.delete(id) : selected.add(id);
    render();
    return;
  }
  if (!selected.has(id)) { selected = new Set([id]); render(); }
  const start = toWorld(e.clientX, e.clientY);
  const group = S.notes.filter((x) => selected.has(x.id)).map((x) => [x, x.x, x.y]);
  let moved = false;
  const els = group.map(([x]) => notesEl.querySelector(`[data-id="${x.id}"]`));
  const mv = (ev) => {
    const p = toWorld(ev.clientX, ev.clientY);
    const dx = p.x - start.x, dy = p.y - start.y;
    if (!moved && Math.hypot(dx, dy) * S.view.z > 4) { moved = true; snapshot(); els.forEach((el) => el?.classList.add('dragging')); }
    if (!moved) return;
    group.forEach(([x, x0, y0], i) => { x.x = x0 + dx; x.y = y0 + dy; if (els[i]) els[i].style.transform = `translate(${x.x}px, ${x.y}px) rotate(${x.tilt || 0}deg)`; });
    drawLinks();
  };
  const up = () => {
    window.removeEventListener('pointermove', mv);
    window.removeEventListener('pointerup', up);
    els.forEach((el) => el?.classList.remove('dragging'));
    if (moved) {
      // bring dragged notes to the front
      for (const el of els) if (el) notesEl.appendChild(el);
      save();
      render();
      refreshInsights();
    }
  };
  window.addEventListener('pointermove', mv);
  window.addEventListener('pointerup', up);
}

board.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.01));
  else { S.view.x -= e.deltaX; S.view.y -= e.deltaY; applyView(); save(); }
}, { passive: false });

board.addEventListener('dblclick', (e) => {
  const el = e.target.closest('.note');
  if (el) return openEditor(el.dataset.id);
  if (e.target.closest('.frame .title')) return;
  const p = toWorld(e.clientX, e.clientY);
  openEditor(null, { x: p.x - NOTE / 2, y: p.y - NOTE / 2 });
});

// while scanning: Space takes the picture, Escape closes the camera
window.addEventListener('keydown', (e) => {
  if ($('scanner').hidden || !$('reader').hidden || e.target.closest('textarea, input[type="text"], input[type="password"], [contenteditable="true"]')) return;
  if (e.code === 'Space' || e.key === ' ') {
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat && scanning) capture();
  } else if (e.key === 'Escape') { e.preventDefault(); closeScanner(); }
}, true);
window.addEventListener('keydown', (e) => {
  if (!$('scanner').hidden) return;
  if (e.target.closest('textarea, input, [contenteditable="true"]')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && selected.size) {
    snapshot();
    S.notes = S.notes.filter((n) => !selected.has(n.id));
    selected.clear();
    render(); save(); refreshInsights();
  } else if (e.key === 'Escape') { selected.clear(); setHighlight(null); render(); }
});

// ---------------------------------------------------------------------------------------
// boards
function moveToBoard(n, to, isNew = false) {
  const target = to || undefined;
  if (!isNew && (n.board || undefined) === target) return;
  if (onMain()) {
    n.board = target;
    if (!isNew) { n.px = undefined; n.py = undefined; } // find it a free spot on its new board
    else if (target) { n.px = undefined; n.py = undefined; }
    return;
  }
  if (target === DB.current) return;
  // off this board: it stays on the main board and turns up on the other one
  flush();
  n.board = target;
  S.notes = S.notes.filter((x) => x !== n);
  n.x = undefined; n.y = undefined;
  toast(target ? `Moved to ${boardName(target)}` : 'Moved to the main board only');
}
function paintBoards() {
  $('board-name').textContent = boardName(DB.current);
  const m = $('board-menu');
  m.replaceChildren();
  const item = (label, fn, cls = '', count = null) => {
    const b = document.createElement('button');
    b.textContent = label;
    if (cls) b.className = cls;
    if (count !== null) { const c = document.createElement('span'); c.className = 'count'; c.textContent = count; b.appendChild(c); }
    b.addEventListener('click', (e) => { e.stopPropagation(); m.hidden = true; fn(); });
    m.appendChild(b);
  };
  const all = onMain() ? S.notes : DB.notes;
  item('Main board · everything', () => switchBoard(MAIN), onMain() ? 'cur' : '', all.length);
  for (const b of DB.boards) {
    const k = onMain() ? S.notes.filter((n) => n.board === b.id).length : (b.id === DB.current ? S.notes.length : DB.notes.filter((n) => n.board === b.id).length);
    item(b.name, () => switchBoard(b.id), b.id === DB.current ? 'cur' : '', k);
  }
  m.appendChild(document.createElement('hr'));
  item('+ New project board', () => boardDialog(null));
  if (!onMain()) {
    item('Rename this board', () => boardDialog(DB.current));
    item('Delete this board', () => deleteBoard(DB.current), 'danger');
  }
}
$('btn-board').addEventListener('click', (e) => { e.stopPropagation(); paintBoards(); $('more-menu').hidden = true; $('board-menu').hidden = !$('board-menu').hidden; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('board-menu').hidden = true; $('more-menu').hidden = true; } });
document.addEventListener('click', (e) => { if (!e.target.closest('#board-menu, #btn-board')) $('board-menu').hidden = true; });
let dlgFor = null;
function boardDialog(id) {
  dlgFor = id;
  $('board-dlg-title').textContent = id ? 'Rename board' : 'New project board';
  $('board-dlg-name').value = id ? boardName(id) : '';
  $('board-dlg').hidden = false;
  setTimeout(() => $('board-dlg-name').focus(), 30);
}
$('board-dlg-cancel').addEventListener('click', () => { $('board-dlg').hidden = true; });
$('board-dlg-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('board-dlg-save').click(); if (e.key === 'Escape') $('board-dlg').hidden = true; });
$('board-dlg-save').addEventListener('click', () => {
  const name = $('board-dlg-name').value.trim();
  if (!name) return;
  $('board-dlg').hidden = true;
  if (dlgFor) {
    DB.boards.find((b) => b.id === dlgFor).name = name;
    // its box on the main board keeps up with the name
    for (const f of DB.frames[MAIN] || []) if (f.board === dlgFor) f.name = name;
    render(); saveNow(); paintBoards();
  } else newBoard(name);
});
function newBoard(name) {
  const id = 'b' + uid();
  DB.boards.push({ id, name });
  switchBoard(id);
  toast(`New board “${name}”. Notes you scan here also show on the main board.`);
  return id;
}
let delArm = 0;
function deleteBoard(id) {
  if (Date.now() - delArm > 4000) {
    delArm = Date.now();
    toast('Click Delete this board again to delete it. Its notes stay on the main board.');
    return;
  }
  delArm = 0;
  flush();
  for (const n of DB.notes) if (n.board === id) { n.board = undefined; }
  DB.boards = DB.boards.filter((b) => b.id !== id);
  delete DB.frames[id]; delete DB.views[id];
  S.notes = []; S.frames = [];
  DB.current = '__gone';
  // go to the main board without writing the deleted board back
  const fresh = enter(MAIN);
  undoStack.length = 0; selected.clear(); highlight = null; notesEl.replaceChildren();
  placeNewcomers(); applyView(); render(); saveNow(); paintBoards(); refreshInsights();
  if (fresh) setTimeout(fit, 30);
  toast('Board deleted. Its notes are still on the main board.');
}

// ---------------------------------------------------------------------------------------
// editor
let editing = null;
function openEditor(id, at = null) {
  const n = id ? S.notes.find((x) => x.id === id) : null;
  editing = { id, at, color: n?.color || 'yellow', tags: [...(n?.tags || [])] };
  $('ed-text').value = n?.text || '';
  $('ed-img').hidden = !n?.img;
  if (n?.img) $('ed-img').src = n.img;
  $('ed-del').hidden = !n;
  paintExpand(n);
  $('ed-reread').hidden = !n?.img; $('ed-reread').disabled = false; $('ed-reread').textContent = 'Read text from photo';
  const sel = $('ed-board');
  sel.replaceChildren(...[...DB.boards.map((b) => [b.id, b.name]), ['', 'Main board only']].map(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; }));
  sel.value = n ? (DB.boards.some((b) => b.id === n.board) ? n.board : '') : (onMain() ? '' : DB.current);
  sel.parentElement.hidden = !DB.boards.length || n?.kind === 'idea';
  paintSwatches();
  paintTags();
  $('editor').hidden = false;
  setTimeout(() => $('ed-text').focus(), 30);
}
function paintSwatches() {
  $('ed-colours').replaceChildren(...Object.entries(Scan.COLOURS).map(([k, c]) => {
    const b = document.createElement('button');
    b.style.background = c;
    b.title = k;
    b.setAttribute('aria-label', k);
    b.setAttribute('aria-pressed', String(editing.color === k));
    b.addEventListener('click', () => { editing.color = k; paintSwatches(); });
    return b;
  }));
}
// every concept used on any board, so tags stay consistent between projects
function allConcepts() {
  const seen = new Map();
  for (const n of [...S.notes, ...DB.notes]) for (const t of n.tags || []) if (!seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}
let edMeant = { text: null, tags: [] };
function paintTags() {
  const box = $('ed-tags');
  box.replaceChildren();
  const names = [...new Set([...allConcepts(), ...editing.tags])];
  const text = $('ed-text').value;
  const meant = edMeant.text === text ? edMeant.tags : [];
  if (LocalAI.ready() && text.trim() && edMeant.text !== text) {
    edMeant = { text, tags: [] };
    LocalAI.tag([text], allConcepts()).then(([r]) => { if (editing && edMeant.text === text) { edMeant.tags = r.tags; paintTags(); } }).catch(() => {});
  }
  const sug = [...new Set([...meant, ...Concepts.suggest(text)])].filter((t) => !names.some((x) => Concepts.same(x, t)));
  for (const t of [...names, ...sug]) {
    const b = document.createElement('button');
    const on = editing.tags.some((x) => Concepts.same(x, t));
    b.className = 'chip' + (on ? ' on' : '') + (sug.includes(t) ? ' sug' : '');
    if (on) { b.style.background = threadColour(t); b.style.color = '#fff'; }
    b.textContent = t;
    b.title = sug.includes(t) ? 'Suggested from the text' : '';
    b.addEventListener('click', () => {
      editing.tags = on ? editing.tags.filter((x) => !Concepts.same(x, t)) : [...editing.tags, t];
      paintTags();
    });
    box.appendChild(b);
  }
}
$('ed-tag-new').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ',') return;
  e.preventDefault(); e.stopPropagation();
  const t = Concepts.norm(e.target.value);
  if (t && !editing.tags.some((x) => Concepts.same(x, t))) {
    const known = allConcepts().find((x) => Concepts.same(x, t));
    editing.tags.push(known || t);
  }
  e.target.value = '';
  paintTags();
});
function closeEditor() { $('editor').hidden = true; editing = null; }
$('ed-cancel').addEventListener('click', closeEditor);
$('editor').addEventListener('pointerdown', (e) => { if (e.target === $('editor')) closeEditor(); });
let edTimer = 0;
$('ed-text').addEventListener('input', () => { clearTimeout(edTimer); edTimer = setTimeout(() => editing && paintTags(), 500); });
$('ed-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('ed-save').click(); if (e.key === 'Escape') closeEditor(); });
$('ed-save').addEventListener('click', () => {
  const text = $('ed-text').value.trim();
  snapshot();
  if (text) Hand.addWords(text);
  if (editing.id) {
    const n = S.notes.find((x) => x.id === editing.id);
    if (n) {
      // a scanned note whose reading was fixed by hand: learn from it
      if (n.img && text && text !== (n.readText ?? n.text)) Hand.learn(n.img, text, n.fp).then(showReaderLine);
      // concepts chosen by hand teach the free tagger what each concept means to you
      const key = (ts) => (ts || []).map((t) => t.toLowerCase()).sort().join('|');
      const changed = key(n.tags) !== key(editing.tags);
      if (changed) {
        if (editing.tags.length) LocalAI.teach(text, editing.tags);
        n.auto = false;
        n.noAuto = !editing.tags.length; // cleared on purpose: don't tag it again
      } else if (n.auto && text !== n.text) {
        editing.tags = []; n.tagged = null; // text fixed, concepts untouched: find them again
      }
      n.text = text; n.color = editing.color; n.lowConf = false; n.tags = editing.tags;
      moveToBoard(n, $('ed-board').value);
    }
  } else if (text) {
    const at = editing.at || freeSpots(1)[0];
    const n = { id: uid(), x: at.x, y: at.y, text, color: editing.color, session: 'typed', tilt: tilt(), tags: editing.tags };
    if (editing.tags.length) LocalAI.teach(text, editing.tags);
    S.notes.push(n);
    if (DB.boards.length) moveToBoard(n, $('ed-board').value, true);
  }
  closeEditor();
  render(); save(); refreshInsights();
});
$('ed-del').addEventListener('click', () => {
  snapshot();
  S.notes = S.notes.filter((n) => n.id !== editing.id);
  closeEditor();
  render(); save(); refreshInsights();
});
const tilt = () => Math.round((Math.random() - 0.5) * 6 * 10) / 10;

// where to put new notes: rows beneath everything already on the board
function freeSpots(k) {
  const b = bounds();
  const r = board.getBoundingClientRect();
  const perRow = Math.max(3, Math.min(8, Math.floor((r.width / S.view.z - 80) / (NOTE + GAP))));
  let x0, y0;
  if (!b) { x0 = (40 - S.view.x) / S.view.z + 40; y0 = (40 - S.view.y) / S.view.z + 40; }
  else { x0 = b.x0; y0 = b.y1 + GAP * 2; }
  return Array.from({ length: k }, (_, i) => ({ x: x0 + (i % perRow) * (NOTE + GAP), y: y0 + Math.floor(i / perRow) * (NOTE + GAP) }));
}

// ---------------------------------------------------------------------------------------
// categories on the board
function sortIntoCategories(groups = null, quiet = false, silent = false) {
  if (spot) closeSpot();
  if (S.notes.length < 2 && !silent) return toast('Add a few notes first');
  groups = groups || Ideas.categorise(S.notes.filter((n) => n.kind !== 'idea'));
  if (!quiet) snapshot();
  const ideaCards = S.notes.filter((n) => n.kind === 'idea');
  // lay the categories out left to right, wrapping, each a box of notes
  const r = board.getBoundingClientRect();
  const maxW = Math.max(1400, (r.width / Math.max(0.35, S.view.z)) * 0.95);
  let x = 0, y = 0, rowH = 0;
  const frames = [];
  for (const g of groups) {
    const ids = g.notes.slice();
    // combined ideas made from this category sit at its front
    for (const c of ideaCards) if (c.sources?.some((s) => ids.includes(s)) && !frames.some((f) => f._ids.includes(c.id))) ids.unshift(c.id);
    // concept hubs (an evidence board): a pinned label with its notes under it, and
    // more room between hubs so threads can hang
    // a concept's notes sit close together, a wide block rather than a tall column,
    // so the whole concept fits on screen at once
    const hub = !!g.hub, head = hub ? 56 : GAP + 16, gx = hub ? 16 : GAP;
    const cols = Math.max(1, Math.min(hub ? 6 : 5, Math.ceil(Math.sqrt(ids.length * (hub ? 1.8 : 1.4)))));
    const rows = Math.ceil(ids.length / cols);
    const w = ids.length ? cols * (NOTE + gx) - gx + (hub ? 0 : 2 * GAP) : (hub ? 200 : 190);
    const h = ids.length ? head + rows * (NOTE + gx) - gx + (hub ? 0 : GAP) : 64; // empty ones are small thread targets
    if (x > 0 && x + w > maxW) { x = 0; y += rowH + (hub ? 110 : 70); rowH = 0; }
    const f = { id: uid(), name: g.name, x, y, w, h, _ids: ids, loose: !!g.loose, ...(hub ? { hub: true } : {}), ...(g.board ? { board: g.board } : {}) };
    ids.forEach((id, i) => {
      const n = S.notes.find((q) => q.id === id);
      if (!n) return;
      n.x = x + (hub ? 0 : GAP) + (i % cols) * (NOTE + gx);
      n.y = y + head + Math.floor(i / cols) * (NOTE + gx);
    });
    frames.push(f);
    x += w + (hub ? 110 : 50);
    rowH = Math.max(rowH, h);
  }
  // Evidence board: concepts no note lives under go in a band across the top, each
  // above the notes tied to it, so their threads hang down to them.
  const empty = frames.filter((f) => f.hub && !f._ids.length);
  if (empty.length) {
    const rest = frames.filter((f) => !empty.includes(f));
    const top = 200;
    for (const f of rest) {
      for (const id of f._ids) { const n = S.notes.find((q) => q.id === id); if (n) n.y += top; }
      f.y += top;
    }
    // reflow the rest without gaps left by the moved-out empty ones
    let cx = 0, cy = top, rh = 0;
    for (const f of rest) {
      if (cx > 0 && cx + f.w > maxW) { cx = 0; cy += rh + 110; rh = 0; }
      const dx = cx - f.x, dy = cy - f.y;
      for (const id of f._ids) { const n = S.notes.find((q) => q.id === id); if (n) { n.x += dx; n.y += dy; } }
      f.x = cx; f.y = cy; cx += f.w + 110; rh = Math.max(rh, f.h);
    }
    const want = empty.map((f) => {
      const ns = S.notes.filter((n) => (n.tags || []).some((t) => t.toLowerCase() === f.name.toLowerCase()));
      return [f, ns.length ? ns.reduce((a, n) => a + n.x + NOTE / 2, 0) / ns.length - 100 : 0];
    }).sort((a, b) => a[1] - b[1]);
    let edge = -Infinity;
    for (const [f, x0] of want) { f.x = Math.max(x0, edge); f.y = 0; edge = f.x + f.w + 30; }
  }
  // anything left (an idea card whose sources were deleted) goes underneath
  const placed = new Set(frames.flatMap((f) => f._ids));
  const rest = S.notes.filter((n) => !placed.has(n.id));
  rest.forEach((n, i) => { n.x = (i % 6) * (NOTE + GAP); n.y = y + rowH + 90 + Math.floor(i / 6) * (NOTE + GAP); });
  S.frames = frames.map(({ _ids, ...f }) => f);
  selected.clear();
  setHighlight(null);
  render();
  save();
  if (silent) return;
  if (quiet) return refreshInsights();
  setTimeout(fit, 60);
  refreshInsights();
  const boxes = groups.filter((g) => !g.loose).length, threads = linksEl.querySelectorAll('path.thread').length;
  const tagged = S.notes.filter((n) => n.kind !== 'idea' && n.tags?.length).length;
  toast((groups.some((g) => g.hub) ? `Laid out by ${boxes} concept${boxes === 1 ? '' : 's'}` : `Laid out in ${boxes} box${boxes === 1 ? '' : 'es'}`) + (threads ? ` with ${threads} thread${threads === 1 ? '' : 's'}.`
    : tagged ? '. No threads yet: no note has a second concept shared with another note.' : '. No threads yet: notes need concepts first.'));
}
$('btn-sort').addEventListener('click', async () => {
  if (S.notes.some(needsTags)) { toast('Finding concepts…'); await autoTag(true); }
  const plain = S.notes.filter((n) => n.kind !== 'idea');
  if (plain.some((n) => n.tags?.length)) sortIntoCategories(Concepts.groups(plain));
  else sortIntoCategories();
});

// the categories as they stand on the board (your edits win), else computed
function currentGroups() {
  if (!S.frames.length) return Ideas.categorise(S.notes.filter((n) => n.kind !== 'idea'));
  const used = new Set();
  const gs = S.frames.map((f) => {
    const ns = membersOf(f).filter((n) => n.kind !== 'idea');
    ns.forEach((n) => used.add(n.id));
    return { name: f.name, notes: ns.map((n) => n.id), frame: f.id, loose: !!f.loose, why: f.loose ? 'Notes that didn’t fit a category.' : 'Your category on the board.' };
  }).filter((g) => g.notes.length);
  const loose = S.notes.filter((n) => n.kind !== 'idea' && !used.has(n.id));
  if (loose.length) gs.push({ name: 'Not in a category', notes: loose.map((n) => n.id), loose: true, why: 'Outside every box on the board.' });
  return gs;
}

// ---------------------------------------------------------------------------------------
// insights panel
let tab = 'cats';
let cardOn = null;
$('btn-insights').addEventListener('click', () => toggleInsights());
$('insights-close').addEventListener('click', () => toggleInsights(false));
function toggleInsights(on = $('insights').hidden) {
  $('insights').hidden = !on;
  $('btn-insights').setAttribute('aria-pressed', String(on));
  if (on) refreshInsights();
  else { setHighlight(null); }
}
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
  tab = b.dataset.tab;
  document.querySelectorAll('.tabs button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  setHighlight(null);
  refreshInsights();
}));
function clearCardSelection() { cardOn = null; document.querySelectorAll('.card.on').forEach((c) => c.classList.remove('on')); }

const textOf = (id) => S.notes.find((n) => n.id === id)?.text || '';
function dots(ids) {
  const span = document.createElement('span');
  span.className = 'dots';
  const cols = [...new Set(ids.map((id) => S.notes.find((n) => n.id === id)?.color).filter(Boolean))];
  for (const c of cols) { const i = document.createElement('i'); i.style.background = Scan.COLOURS[c]; i.title = c; span.appendChild(i); }
  return span;
}
function card({ title, pill, why, quote, ids, links, actions = [] }) {
  const el = document.createElement('div');
  el.className = 'card';
  const t = document.createElement('div');
  t.className = 't';
  if (pill) { const p = document.createElement('span'); p.className = 'pill ' + pill[0]; p.textContent = pill[1]; t.appendChild(p); }
  t.appendChild(document.createTextNode(title));
  const cname = String(title).split(' · ')[0].split(' × ')[0];
  if (allConcepts().some((c) => Concepts.same(c, cname))) el.style.borderLeft = `4px solid ${threadColour(cname)}`;
  el.appendChild(t);
  if (why) { const w = document.createElement('div'); w.className = 'w'; w.textContent = why; el.appendChild(w); }
  if (quote) { const q = document.createElement('div'); q.className = 'q'; q.textContent = quote; el.appendChild(q); }
  if (actions.length) {
    const a = document.createElement('div');
    a.className = 'acts';
    for (const [label, fn, primary] of actions) {
      const b = document.createElement('button');
      b.textContent = label;
      if (primary) b.className = 'primary';
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      a.appendChild(b);
    }
    el.appendChild(a);
  }
  el.addEventListener('click', () => {
    const was = el.classList.contains('on');
    clearCardSelection();
    if (was) return setHighlight(null);
    el.classList.add('on');
    cardOn = title;
    setHighlight(ids, links);
    focusOn(ids);
  });
  return el;
}
function focusOn(ids) {
  if (!ids?.length) return;
  const ns = ids.map((id) => S.notes.find((n) => n.id === id)).filter(Boolean);
  const b = bounds(ns);
  if (!b) return;
  const r = board.getBoundingClientRect();
  const panelW = $('insights').hidden ? 0 : $('insights').offsetWidth;
  const sx = (b.x0 + b.x1) / 2 * S.view.z + S.view.x, sy = (b.y0 + b.y1) / 2 * S.view.z + S.view.y;
  // only move if the notes are off screen
  const onScreen = b.x0 * S.view.z + S.view.x > 0 && b.x1 * S.view.z + S.view.x < r.width - panelW && b.y0 * S.view.z + S.view.y > 0 && b.y1 * S.view.z + S.view.y < r.height;
  if (onScreen) return;
  S.view.x += (r.width - panelW) / 2 - sx;
  S.view.y += r.height / 2 - sy;
  world.style.transition = 'transform 0.4s';
  applyView();
  setTimeout(() => (world.style.transition = ''), 420);
}

function refreshInsights() {
  if ($('insights').hidden) return;
  const body = $('insights-body');
  body.replaceChildren();
  const plain = S.notes.filter((n) => n.kind !== 'idea');
  const readable = plain.filter((n) => Ideas.words(n.text).length);
  if (readable.length < 2) {
    const p = document.createElement('p');
    p.className = 'lead';
    p.textContent = 'Once there are a few notes with text on the board, this is where the patterns show up.';
    body.appendChild(p);
    return;
  }
  const lead = (s) => { const p = document.createElement('p'); p.className = 'lead'; p.textContent = s; body.appendChild(p); };
  const h = (s) => { const x = document.createElement('h3'); x.textContent = s; body.appendChild(x); };
  // Claude's reading of the board, when there is one
  const A = analysisBar(body, readable);
  if (A) return claudeInsights(body, A, lead, h);
  const tagged = plain.filter((n) => n.tags?.length);
  const quotes = (ids) => ids.slice(0, 3).map(textOf).filter(Boolean).map((t) => '“' + t + '”').join('  ');
  const pairs = (ids) => ids.slice(1).map((b) => [ids[0], b]);
  const suggestBtn = () => {
    if (!Cloud.enabled()) return; // the free button is already in the bar above
    const n = plain.filter((x) => x.text && (!x.tags?.length || x.auto)).length;
    if (!n || localBusy) return;
    const b = document.createElement('button');
    b.textContent = `Tag ${n} untagged note${n > 1 ? 's' : ''} on this device (free)`;
    b.style.marginBottom = '12px';
    b.addEventListener('click', () => localFind(readable));
    body.appendChild(b);
  };
  if (tab === 'cats') {
    const cs = Concepts.inUse(plain);
    if (!cs.length) {
      lead('Concepts are short tags like Stuffed toys, Sensors or Whimsical. A note can have several. Add them in a note’s editor (double-click it), or let Claude tag every note for you.');
      suggestBtn();
      return;
    }
    lead(`${cs.length} concepts across ${tagged.length} of ${plain.length} notes. Click one to light up its notes.`);
    const b = document.createElement('button');
    b.className = 'primary'; b.textContent = 'Lay out the board by concept'; b.style.marginBottom = '12px';
    b.addEventListener('click', () => sortIntoCategories(Concepts.groups(plain)));
    body.appendChild(b);
    suggestBtn();
    for (const c of cs) body.appendChild(card({ title: `${c.name} · ${c.notes.length}`, quote: quotes(c.notes), ids: c.notes }));
    const none = plain.filter((n) => !n.tags?.length).map((n) => n.id);
    if (none.length) body.appendChild(card({ title: `No concept yet · ${none.length}`, why: 'Double-click a note to give it concepts.', ids: none }));
  } else if (tab === 'tri') {
    const O = Concepts.overlaps(plain);
    if (!tagged.length) { lead('Once notes have concepts, this shows where concepts meet and which combinations you haven’t explored yet.'); suggestBtn(); return; }
    lead('Where your concepts meet on the same notes, and combinations you haven’t tried yet.');
    if (O.hubs.length) {
      h('Notes that tie three or more concepts together');
      body.appendChild(card({ title: `${O.hubs.length} rich note${O.hubs.length > 1 ? 's' : ''}`, why: 'Notes touching many concepts are often your strongest directions.', quote: quotes(O.hubs), ids: O.hubs }));
    }
    h('Where concepts meet');
    if (!O.meet.length) lead('No note has two concepts yet.');
    const strong = O.meet.filter((m) => m.notes.length >= 2);
    for (const m of (strong.length ? strong : O.meet.slice(0, 4))) body.appendChild(card({ title: m.concepts.join(' × '), pill: m.notes.length >= 3 ? ['strong', `${m.notes.length} notes`] : ['supported', `${m.notes.length} note${m.notes.length > 1 ? 's' : ''}`], quote: quotes(m.notes), ids: m.notes, links: pairs(m.notes) }));
    if (O.empty.length) {
      h('Not explored yet');
      for (const e of O.empty) {
        const ids = plain.filter((n) => (n.tags || []).some((t) => e.concepts.some((c) => Concepts.same(c, t)))).map((n) => n.id);
        body.appendChild(card({ title: e.concepts.join(' × '), pill: ['tension', 'Gap'], why: `You have notes on each, but none that combine them. Could one idea be both ${e.concepts[0].toLowerCase()} and ${e.concepts[1].toLowerCase()}?`, ids }));
      }
    }
  } else {
    const C = Ideas.combine(plain, currentGroups());
    lead('Merge notes that say the same thing, or turn notes where concepts meet into one idea card.');
    h('Say the same thing');
    if (!C.dupes.length) lead('No near-duplicates.');
    for (const d of C.dupes) body.appendChild(card({ title: `${d.notes.length} notes`, why: d.why, quote: d.notes.map(textOf).map((t) => '“' + t + '”').join('  →  '), ids: d.notes, actions: [['Merge into one', () => mergeNotes(d.notes, d.text), true]] }));
    h('Combine across concepts');
    const O = Concepts.overlaps(plain);
    const combos = O.meet.filter((m) => m.notes.length >= 2).slice(0, 6);
    if (!combos.length) lead('When two or more notes share a pair of concepts, they show up here to combine. Claude can also suggest combined ideas.');
    for (const m of combos) {
      const text = `${m.concepts.join(' + ')}: ` + m.notes.map(textOf).filter(Boolean).join('; ');
      const exists = S.notes.some((n) => n.kind === 'idea' && n.sources?.length === m.notes.length && m.notes.every((id) => n.sources.includes(id)));
      body.appendChild(card({ title: m.concepts.join(' + '), quote: quotes(m.notes), ids: m.notes, actions: exists ? [] : [['Make idea card', () => makeIdea({ text, notes: m.notes }), true]] }));
    }
  }
}

// ---- Claude analysis
const sigOf = (ns) => ns.map((n) => n.id + ':' + n.text).sort().join('|'); // tags don't count: Claude sets them
let analysing = false, analyseErr = '';
// free on-device tagging: fills notes with no concepts, and refreshes ones it tagged
// before (marked auto) unless you have since changed them by hand
let localBusy = false, localProgress = 0, localErr = '';
async function localFind(readable) {
  const todo = readable.filter((n) => !n.tags?.length || n.auto);
  if (!todo.length || localBusy) return;
  localBusy = true; localErr = ''; localProgress = LocalAI.ready() ? 1 : 0;
  refreshInsights();
  try {
    await LocalAI.load((f) => { localProgress = Math.min(0.99, f); refreshInsights(); });
    localProgress = 1; refreshInsights();
    const res = await LocalAI.tag(todo.map((n) => n.text), allConcepts());
    snapshot();
    let got = 0;
    todo.forEach((n, i) => {
      // the word list catches a few things meaning alone misses (arduino, tears)
      const tags = [...res[i].tags];
      for (const w of Concepts.suggest(n.text)) {
        const name = allConcepts().find((x) => Concepts.same(x, w)) || w;
        if (!tags.some((x) => Concepts.same(x, name))) tags.push(name);
      }
      const own = allConcepts();
      n.tags = tags.map((t) => own.find((x) => Concepts.same(x, t)) || t);
      n.auto = true;
      if (n.tags.length) got++;
    });
    toast(`Found concepts for ${got} note${got === 1 ? '' : 's'}. Double-click a note to change them.`);
  } catch (e) {
    console.error(e);
    localErr = 'The concept model could not load in this browser. Tagging from the starter word list instead.';
    for (const n of todo) { const t = Concepts.suggest(n.text); if (t.length) { n.tags = t; n.auto = true; } }
  }
  localBusy = false;
  render(); save(); refreshInsights();
}
function analysisBar(body, readable) {
  const bar = document.createElement('div');
  bar.className = 'ai-bar';
  const saved = DB.analysis?.[DB.current];
  const stale = saved && saved.sig !== sigOf(readable);
  if (!Cloud.enabled()) {
    const todo = readable.filter((n) => !n.tags?.length || n.auto);
    const bare = readable.filter((n) => !n.tags?.length).length;
    const b = document.createElement('button');
    b.className = 'primary';
    b.disabled = localBusy || !todo.length;
    b.textContent = localBusy ? (localProgress < 1 ? `Loading the concept model… ${Math.round(localProgress * 100)}%` : 'Finding concepts…')
      : bare ? `Find concepts for ${bare} note${bare > 1 ? 's' : ''}` : todo.length ? 'Find concepts again' : 'Every note has concepts';
    b.addEventListener('click', () => localFind(readable));
    bar.appendChild(b);
    const t = document.createElement('div');
    t.className = localErr ? 'err' : 'when';
    const taught = LocalAI.taughtCount();
    t.textContent = localErr || `Free, and runs on this device: notes never leave it. It reads what each note means, so one note can get several concepts. Change any tag by double-clicking a note${taught ? `; it has learned from ${taught} of your own tags so far` : ', and it learns from what you pick'}.`;
    bar.appendChild(t);
    const c = document.createElement('button');
    c.className = 'link'; c.textContent = 'Have a Claude key? Use it for deeper analysis';
    c.addEventListener('click', openReader);
    bar.appendChild(c);
    body.appendChild(bar);
    return null;
  }
  const b = document.createElement('button');
  b.className = 'primary';
  b.disabled = analysing;
  b.textContent = analysing ? 'Claude is reading the board…' : saved ? (stale ? 'Notes changed: analyse again' : 'Analyse again') : 'Find concepts with Claude';
  b.addEventListener('click', () => runAnalysis(readable));
  bar.appendChild(b);
  if (analyseErr) { const e = document.createElement('div'); e.className = 'err'; e.textContent = analyseErr; bar.appendChild(e); }
  else if (saved) { const t = document.createElement('div'); t.className = 'when'; t.textContent = `Analysed ${new Date(saved.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${stale ? ', before your latest changes' : ''}.`; bar.appendChild(t); }
  body.appendChild(bar);
  return saved?.res || null;
}
async function runAnalysis(readable) {
  analysing = true; analyseErr = '';
  refreshInsights();
  try {
    const res = await Cloud.analyse(readable.map((n) => ({ id: n.id, text: n.text, board: boardName(onMain() ? n.board : DB.current), tags: n.tags || [] })), allConcepts());
    // tag every note with Claude's concepts (keeping any you added that it didn't use)
    snapshot();
    const byNote = new Map();
    for (const c of res.concepts) for (const id of c.notes) { if (!byNote.has(id)) byNote.set(id, []); byNote.get(id).push(c.name); }
    for (const n of readable) {
      const mine = (n.tags || []).filter((t) => !res.concepts.some((c) => Concepts.same(c.name, t)));
      const theirs = byNote.get(n.id) || [];
      n.tags = [...theirs, ...mine.filter((t) => !theirs.some((x) => Concepts.same(x, t)))];
    }
    DB.analysis = DB.analysis || {};
    DB.analysis[DB.current] = { at: Date.now(), sig: sigOf(readable), res };
    render();
    saveNow();
  } catch (e) {
    console.warn(e);
    analyseErr = e?.status === 401 ? 'Your API key was not accepted.' : (e?.message || 'Claude couldn’t be reached.');
  }
  analysing = false;
  refreshInsights();
}
function claudeInsights(body, A, lead, h) {
  const live = new Set(S.notes.map((n) => n.id));
  const keep = (ids) => (ids || []).filter((id) => live.has(id));
  const quotes = (ids) => keep(ids).slice(0, 3).map(textOf).filter(Boolean).map((t) => '“' + t + '”').join('  ');
  const pairs = (ids) => ids.slice(1).map((b) => [ids[0], b]);
  const plain = S.notes.filter((n) => n.kind !== 'idea');
  if (A.concepts === undefined) { lead('This analysis is from an older version. Run it again to get concepts.'); return; }
  if (tab === 'cats') {
    if (A.overview) lead(A.overview);
    const b = document.createElement('button');
    b.className = 'primary'; b.textContent = 'Lay out the board by concept'; b.style.marginBottom = '12px';
    b.addEventListener('click', () => sortIntoCategories(Concepts.groups(plain)));
    body.appendChild(b);
    // counts come from the tags as they are now, so your edits show
    const now = new Map(Concepts.inUse(plain).map((c) => [c.name.toLowerCase(), c]));
    for (const c of A.concepts) {
      const ids = now.get(c.name.toLowerCase())?.notes || [];
      body.appendChild(card({ title: `${c.name} · ${ids.length}`, why: c.description, quote: quotes(ids), ids }));
    }
    for (const [k, c] of now) if (!A.concepts.some((x) => x.name.toLowerCase() === k)) body.appendChild(card({ title: `${c.name} · ${c.notes.length}`, why: 'Your own concept.', quote: quotes(c.notes), ids: c.notes }));
  } else if (tab === 'tri') {
    lead('Where your concepts meet, and combinations worth exploring next.');
    h('Where concepts meet');
    for (const c of A.connections) {
      const ids = keep(c.notes);
      if (!ids.length) continue;
      body.appendChild(card({ title: (c.concepts || []).join(' × '), pill: ids.length >= 3 ? ['strong', `${ids.length} notes`] : ['supported', `${ids.length} note${ids.length > 1 ? 's' : ''}`], why: c.insight, quote: quotes(ids), ids, links: pairs(ids) }));
    }
    if (A.unexplored.length) {
      h('Not explored yet');
      for (const u of A.unexplored) {
        const ids = plain.filter((n) => (n.tags || []).some((t) => u.concepts.some((c) => Concepts.same(c, t)))).map((n) => n.id);
        body.appendChild(card({ title: u.concepts.join(' × '), pill: ['tension', 'Try this'], why: u.prompt, ids }));
      }
    }
  } else {
    lead('Merge notes that say the same thing, and turn Claude’s combined concepts into idea cards.');
    const dup = A.duplicates.map((t) => ({ ...t, notes: keep(t.notes) })).filter((t) => t.notes.length >= 2);
    if (dup.length) {
      h('Say the same thing');
      for (const d of dup) body.appendChild(card({ title: `${d.notes.length} notes`, why: 'These say the same thing. Merging keeps one note with the clearest wording.', quote: d.notes.map(textOf).map((t) => '“' + t + '”').join('  →  '), ids: d.notes, actions: [['Merge into one', () => mergeNotes(d.notes, d.text || textOf(d.notes[0])), true]] }));
    }
    h('Combined concepts');
    for (const c of A.ideas) {
      const ids = keep(c.notes);
      if (!ids.length) continue;
      const text = `${c.title}: ${c.idea}`;
      const exists = S.notes.some((n) => n.kind === 'idea' && n.text === text);
      const tags = (c.concepts || []).join(' + ');
      body.appendChild(card({ title: c.title, pill: tags ? ['supported', tags] : null, why: c.idea, quote: quotes(ids), ids, actions: exists ? [] : [['Make idea card', () => makeIdea({ text, notes: ids, tags: c.concepts || [] }), true]] }));
    }
  }
}

function mergeNotes(ids, text) {
  snapshot();
  const ns = ids.map((id) => S.notes.find((n) => n.id === id)).filter(Boolean);
  const keep = ns.find((n) => n.img) || ns[0];
  keep.text = text;
  keep.merged = (keep.merged || 1) + ns.length - 1;
  keep.lowConf = false;
  S.notes = S.notes.filter((n) => n === keep || !ids.includes(n.id));
  // idea cards that pointed at the removed notes now point at the kept one
  for (const n of S.notes) if (n.sources) n.sources = [...new Set(n.sources.map((s) => (ids.includes(s) ? keep.id : s)))];
  setHighlight(null);
  render(); save(); refreshInsights();
  toast(`Merged ${ns.length} notes into one`);
}
function makeIdea(c) {
  snapshot();
  const ns = c.notes.map((id) => S.notes.find((n) => n.id === id)).filter(Boolean);
  const b = bounds(ns);
  const id = uid();
  S.notes.push({ id, kind: 'idea', text: c.text, color: 'white', sources: c.notes.slice(), tags: c.tags || [], ...(c.expanded ? { expanded: true } : {}), x: b ? b.x1 + GAP * 2 : 0, y: b ? b.y0 : 0, tilt: 0 });
  // with category boxes on the board, lay them out again so the card sits at the front of its box
  if (S.frames.length) sortIntoCategories(currentGroups(), true);
  else { render(); save(); refreshInsights(); }
  setHighlight([id, ...c.notes], c.notes.map((s) => [id, s]));
  toast('Idea card added above its notes. Double-click it to reword.');
}

// ---------------------------------------------------------------------------------------
// scanning
const video = $('cam'), overlay = $('overlay'), octx = overlay.getContext('2d');
const small = document.createElement('canvas'), sctx = small.getContext('2d', { willReadFrequently: true });
let captures = 0;
let stream = null, scanning = false, lastRects = [], stableSince = 0, lastSig = '', session = null, queue = Promise.resolve(), pending = 0;

$('btn-scan').addEventListener('click', openScanner);
$('btn-scan-done').addEventListener('click', closeScanner);
async function openScanner() {
  $('scanner').hidden = false;
  $('scan-list').replaceChildren();
  session = 's' + (++S.sessions);
  save();
  Scan.reader().catch(() => {}); // start loading the reader now
  $('scan-hint').textContent = 'Starting the camera…';
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    video.srcObject = stream;
    // a laptop or selfie camera feels natural mirrored; a back camera does not.
    // Only the view is flipped: notes are still cut out the right way round.
    const facing = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
    const saved = localStorage.getItem('idea-wall-mirror');
    setMirror(saved !== null ? saved === '1' : facing !== 'environment');
    await video.play().catch(() => {});
    await new Promise((r) => (video.readyState >= 2 ? r() : video.addEventListener('loadeddata', r, { once: true })));
    scanning = true;
    $('btn-capture').disabled = false;
    loop();
  } catch (e) {
    $('scan-hint').textContent = e?.name === 'NotAllowedError' ? 'Camera blocked. Allow it in the address bar and try again.' : 'No camera found.';
  }
}
function setMirror(on) {
  $('mirror').checked = on;
  $('scanner').querySelector('.cam').classList.toggle('mirror', on);
}
$('mirror').addEventListener('change', (e) => {
  setMirror(e.target.checked);
  localStorage.setItem('idea-wall-mirror', e.target.checked ? '1' : '0');
});
function closeScanner() {
  scanning = false;
  if (stream) for (const t of stream.getTracks()) t.stop();
  stream = null;
  video.srcObject = null;
  $('scanner').hidden = true;
  $('btn-capture').disabled = true;
}

function loop() {
  if (!scanning) return;
  const vw = video.videoWidth, vh = video.videoHeight;
  if (vw) {
    const sw = 360, sh = Math.round((sw * vh) / vw);
    if (small.width !== sw) { small.width = sw; small.height = sh; }
    sctx.drawImage(video, 0, 0, sw, sh);
    lastRects = Scan.detect(sctx.getImageData(0, 0, sw, sh).data, sw, sh);
    drawOverlay(vw, vh, sw);
    // auto-capture: the same notes in the same places for a moment
    const sig = lastRects.map((r) => `${Math.round(r.cx / 8)},${Math.round(r.cy / 8)}`).sort().join(';');
    if (sig !== lastSig) { lastSig = sig; stableSince = performance.now(); }
    $('scan-hint').textContent = lastRects.length ? `Found ${lastRects.length} post-it${lastRects.length > 1 ? 's' : ''}` + (pending ? ` · reading ${pending}…` : '') : (pending ? `Reading ${pending}…` : 'Looking for post-its…');
    if ($('auto').checked && lastRects.length && performance.now() - stableSince > 1200 && sig !== autoDone) { autoDone = sig; capture(); }
  }
  setTimeout(() => requestAnimationFrame(loop), 120);
}
let autoDone = '';

function drawOverlay(vw, vh, sw) {
  const r = overlay.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (overlay.width !== Math.round(r.width * dpr)) { overlay.width = Math.round(r.width * dpr); overlay.height = Math.round(r.height * dpr); }
  octx.setTransform(1, 0, 0, 1, 0, 0);
  octx.clearRect(0, 0, overlay.width, overlay.height);
  // the video is drawn with object-fit: contain
  const k = Math.min(overlay.width / vw, overlay.height / vh);
  const ox = (overlay.width - vw * k) / 2, oy = (overlay.height - vh * k) / 2;
  const s = (vw / sw) * k;
  for (const q of lastRects) {
    if (q.quad) {
      octx.strokeStyle = '#2f6fed';
      octx.fillStyle = 'rgba(47,111,237,0.12)';
      octx.lineWidth = 4 * dpr;
      octx.setLineDash([]);
      octx.lineJoin = 'round';
      octx.beginPath();
      q.quad.forEach(([x, y], i) => (i ? octx.lineTo(ox + x * s, oy + y * s) : octx.moveTo(ox + x * s, oy + y * s)));
      octx.closePath(); octx.fill(); octx.stroke();
      continue;
    }
    octx.save();
    const cx = ox + q.cx * s, cy = oy + q.cy * s;
    octx.translate(cx, cy);
    octx.rotate(q.angle);
    octx.strokeStyle = '#2f6fed';
    octx.lineWidth = 4 * dpr;
    octx.setLineDash([12 * dpr, 6 * dpr]);
    octx.strokeRect(-q.a * s, -q.b * s, 2 * q.a * s, 2 * q.b * s);
    octx.restore();
  }
}

$('btn-capture').addEventListener('click', () => capture());
function capture() {
  if (!lastRects.length) return toast('No post-its in view yet');
  const vw = video.videoWidth, vh = video.videoHeight;
  const full = document.createElement('canvas');
  full.width = vw; full.height = vh;
  full.getContext('2d').drawImage(video, 0, 0);
  const scale = vw / small.width;
  // left to right, top to bottom, the way you'd read a wall
  const rects = lastRects.slice().sort((a, b) => (Math.abs(a.cy - b.cy) < Math.max(a.b, b.b) ? a.cx - b.cx : a.cy - b.cy));
  flash();
  const capId = ++captures;
  let added = 0, dupes = 0;
  const spots = freeSpots(rects.length + pending);
  rects.forEach((rect) => {
    const c = Scan.clean(Scan.crop(full, rect, scale));
    const fp = Scan.fingerprint(c);
    // already on the wall from an earlier capture? (same colour and the same ink)
    const inkBits = (fp.match(/1/g) || []).length;
    if (inkBits >= 6 && S.notes.some((n) => n.capture !== capId && n.color === rect.colour && Scan.fpDistance(n.fp, fp) < Math.max(8, inkBits * 0.35))) { dupes++; return; }
    const img = c.toDataURL('image/jpeg', 0.82);
    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    thumb.style.backgroundImage = `url(${img})`;
    const cap = document.createElement('span');
    cap.textContent = 'reading…';
    thumb.appendChild(cap);
    $('scan-list').prepend(thumb);
    const at = spots[added++];
    const note = { id: uid(), x: at.x, y: at.y, text: '', color: rect.colour, img, fp, session, capture: capId, tilt: tilt() };
    snapshot();
    S.notes.push(note);
    render(); save();
    pending++;
    const job = async () => {
      try {
        const r = await readOne(c, fp);
        const n = S.notes.find((x) => x.id === note.id);
        if (n && !n.text) { n.text = r.text; n.readText = r.text; n.lowConf = !!r.text && r.confidence < 55; n.reader = r.reader; }
        cap.textContent = r.text || (r.blank ? 'blank' : 'couldn’t read');
      } catch (e) {
        cap.textContent = 'reader failed';
        console.warn(e);
      }
      pending--;
      render(); save(); refreshInsights();
    };
    // Claude reads notes side by side; the built-in reader takes them one at a time
    if (Cloud.enabled()) job();
    else queue = queue.then(job);
  });
  if (added) toast(`Added ${added} note${added > 1 ? 's' : ''}` + (dupes ? ` (${dupes} already on the board)` : ''));
  else if (dupes) toast('Those are already on the board');
}
// read one note: with Claude when a key is set, falling back to the built-in reader
let cloudWarned = false, handWarned = false;
async function readOne(c, fp) {
  if (Cloud.enabled()) {
    try { return await Cloud.readNote(c, Hand.examples()); } catch (e) {
      console.warn(e);
      if (!cloudWarned) { cloudWarned = true; toast(e?.status === 401 ? 'Your API key was not accepted. Using the built-in reader.' : 'Claude couldn’t be reached. Using the built-in reader.'); }
    }
  }
  // the handwriting model first; the older printed-text reader if it can't load
  let r = null, hand = false;
  try { r = await HandOCR.read(c); hand = true; } catch (e) {
    console.warn('handwriting model', e);
    if (!handWarned) { handWarned = true; toast('The handwriting model could not load here, so scans use the basic reader.'); }
  }
  if (!r) r = await Scan.read(c);
  r.reader = hand ? 'hand' : 'basic';
  // a note you've corrected before (or a rescan of it): trust your words
  const known = Hand.recall(r.text, fp);
  if (known) return { text: known, confidence: 100, recalled: true, reader: r.reader };
  // very unsure readings are usually a drawing or scribble: better blank than gibberish
  if (r.text && r.confidence < (hand ? 30 : 48)) return { text: '', confidence: r.confidence, reader: r.reader };
  return { ...r, text: Hand.snap(r.text) };
}

// handwriting reader settings
function showReaderLine() {
  const el = $('reader-line');
  el.replaceChildren();
  el.append(Cloud.enabled() ? 'Reading with Claude. ' : 'Reading on this device. ');
  const k = Hand.count();
  el.append(k ? `Learned from ${k} of your fixes. ` : 'Fix a note’s text and it learns your handwriting. ');
  const b = document.createElement('button');
  b.textContent = Cloud.enabled() ? 'Change' : 'Read handwriting with Claude';
  b.addEventListener('click', openReader);
  el.append(b);
}
function openReader() {
  $('more-menu').hidden = true;
  $('reader-key').value = Cloud.getKey();
  $('reader-status').textContent = Cloud.enabled() ? 'Claude is reading your notes.' : 'Currently using the built-in reader.';
  $('reader-off').hidden = !Cloud.enabled();
  const k = Hand.count();
  $('hand-line').textContent = k ? `It has learned from ${k} note${k > 1 ? 's' : ''} you corrected.` : 'Each time you fix a scanned note’s text, it keeps that note as an example of your handwriting.';
  $('hand-clear').hidden = !k;
  $('reader').hidden = false;
  $('reader-key').focus();
}
$('btn-reader').addEventListener('click', openReader);
$('hand-clear').addEventListener('click', () => { Hand.clear(); openReader(); showReaderLine(); toast('Forgot your handwriting examples'); });
$('reader-cancel').addEventListener('click', () => { $('reader').hidden = true; });
$('reader-off').addEventListener('click', () => { Cloud.setKey(''); $('reader').hidden = true; showReaderLine(); toast('Using the built-in reader'); });
$('reader-save').addEventListener('click', async () => {
  const k = $('reader-key').value.trim();
  if (!k) return;
  $('reader-status').textContent = 'Checking the key…';
  try {
    await Cloud.test(k);
  } catch (e) {
    $('reader-status').textContent = e?.status === 401 ? 'That key was not accepted.' : 'Couldn’t check the key: ' + (e?.message || 'network error');
    return;
  }
  Cloud.setKey(k);
  cloudWarned = false;
  $('reader').hidden = true;
  showReaderLine();
  toast('Claude will read your notes');
});
showReaderLine();

function flash() {
  const cam = $('scanner').querySelector('.cam');
  cam.animate([{ boxShadow: 'inset 0 0 0 999px rgba(255,255,255,0.6)' }, { boxShadow: 'inset 0 0 0 999px rgba(255,255,255,0)' }], { duration: 300 });
}

// ---------------------------------------------------------------------------------------
// menu, export, demo
$('btn-add').addEventListener('click', () => openEditor(null));
$('btn-undo').addEventListener('click', undo);
$('btn-fit').addEventListener('click', () => fit(null, true));
$('btn-more').addEventListener('click', (e) => { e.stopPropagation(); $('board-menu').hidden = true; $('more-menu').hidden = !$('more-menu').hidden; });
document.addEventListener('click', (e) => { if (!e.target.closest('#more-menu, #btn-more')) $('more-menu').hidden = true; });
let clearArm = 0;
$('btn-clear').addEventListener('click', (e) => {
  if (Date.now() - clearArm > 3000) { clearArm = Date.now(); e.currentTarget.textContent = 'Click again to clear everything'; return; }
  snapshot();
  // on a project board this clears that board; on the main board, everything
  S.notes = []; S.frames = [];
  e.currentTarget.textContent = 'Clear the board';
  $('more-menu').hidden = true;
  render(); save(); refreshInsights();
  toast('Board cleared. Undo brings it back.');
});
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
$('btn-export-json').addEventListener('click', () => download('idea-wall.json', JSON.stringify({ app: 'idea-wall', version: 1, notes: S.notes, frames: S.frames }), 'application/json'));
$('file-json').addEventListener('change', async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.notes)) throw new Error('not a board');
    snapshot();
    S.notes = d.notes; S.frames = d.frames || [];
    render(); save(); fit(); refreshInsights();
    toast(`Opened ${S.notes.length} notes`);
  } catch (err) { toast('That file isn’t an Idea Wall board'); }
  e.target.value = '';
});
$('btn-export-md').addEventListener('click', () => {
  const plain = S.notes.filter((n) => n.kind !== 'idea'), ideas = S.notes.filter((n) => n.kind === 'idea');
  const cs = Concepts.inUse(plain), O = Concepts.overlaps(plain), A = DB.analysis?.[DB.current]?.res;
  const L = [`# ${boardName(DB.current)}`, '', `${plain.length} notes · ${new Date().toLocaleDateString()}`, ''];
  if (A?.overview) L.push(A.overview, '');
  if (ideas.length) { L.push('## Idea cards', ''); for (const n of ideas) L.push(`- ${n.text}`); L.push(''); }
  if (cs.length) {
    L.push('## Concepts', '');
    for (const c of cs) { L.push(`### ${c.name} (${c.notes.length})`, ''); for (const id of c.notes) L.push(`- ${textOf(id) || '(no text)'}`); L.push(''); }
  }
  if (O.meet.length) { L.push('## Where concepts meet', ''); for (const m of O.meet) L.push(`- **${m.concepts.join(' × ')}**: ${m.notes.map(textOf).filter(Boolean).join('; ')}`); L.push(''); }
  const gaps = A?.unexplored?.length ? A.unexplored.map((u) => `- **${u.concepts.join(' × ')}**: ${u.prompt}`) : O.empty.map((e) => `- **${e.concepts.join(' × ')}**`);
  if (gaps.length) L.push('## Not explored yet', '', ...gaps, '');
  if (A?.ideas?.length) { L.push('## Combined concepts from Claude', ''); for (const i of A.ideas) L.push(`- **${i.title}**: ${i.idea}`); L.push(''); }
  const none = plain.filter((n) => !n.tags?.length);
  if (none.length) { L.push('## No concept yet', ''); for (const n of none) L.push(`- ${n.text || '(no text)'}`); L.push(''); }
  download('idea-wall-summary.md', L.join('\n'), 'text/markdown');
});
const DEMO = [
  ["Monkey stuffie that gets sad if you don't take your meds", 'pink', 'a'], ['Plush that glows when you hug it', 'yellow', 'a'], ['Pressure sensor inside a pillow', 'blue', 'a'],
  ['ESP32 and a vibration motor inside a toy', 'green', 'a'], ['App to track mood with a cute character', 'pink', 'b'], ['Squeeze ball that logs stress', 'yellow', 'b'],
  ['Whimsical night light that yawns', 'blue', 'b'], ['Pill box that sings when it is time', 'green', 'b'], ['Toy that purrs when you are calm', 'pink', 'b'],
  ['Screen-free alarm clock you squeeze', 'yellow', 'a'], ['Tamagotchi-style plant care', 'green', 'a'], ['Light sensor that wakes a sleepy character', 'blue', 'b'],
];
function demo() {
  snapshot();
  const spots = freeSpots(DEMO.length);
  DEMO.forEach(([text, color, session], i) => S.notes.push({ id: uid(), text, color, session: 'demo-' + session, x: spots[i].x, y: spots[i].y, tilt: tilt() }));
  $('more-menu').hidden = true;
  render(); save(); fit(); refreshInsights();
  toast('Example notes added. Open Insights to give them concepts.');
}
$('btn-demo').addEventListener('click', demo);
$('btn-demo2').addEventListener('click', demo);

let toastT = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 3200);
}

// ---------------------------------------------------------------------------------------
load();
// concept boxes from before the evidence-board look: show them as pinned labels with threads
{
  const shared = new Set(Concepts.inUse(S.notes.filter((n) => n.kind !== 'idea')).filter((c) => c.notes.length >= 2).map((c) => c.name.toLowerCase()));
  let changed = false;
  for (const f of S.frames) if (!f.hub && (shared.has(f.name.toLowerCase()) || f.name === 'No shared concept yet')) { f.hub = true; if (f.name === 'No shared concept yet') f.loose = true; changed = true; }
  if (changed) { render(); save(); }
}
// expanded-idea cards the earlier writing model filled with '!!!!'
{
  const junk = (n) => n.expanded && /!{12,}/.test(n.text || '');
  if (S.notes.some(junk) || DB.notes.some(junk)) { S.notes = S.notes.filter((n) => !junk(n)); DB.notes = DB.notes.filter((n) => !junk(n)); render(); save(); }
}
autoTag();
rereadOld();

// Notes scanned before the handwriting model came in (blank, or still the basic
// reader's words that you never fixed) are read again in the background.
// expanding an idea with the on-device writing model
let expanding = null;
function paintExpand(n) {
  if (n?.expansion && /!{12,}/.test(n.expansion)) delete n.expansion; // from the earlier broken model
  const b = $('ed-expand'), out = $('ed-exp-out'), note = $('ed-exp-note');
  $('ed-expand-wrap').hidden = !n || n.kind === 'idea';
  const busy = expanding && expanding === n?.id;
  b.disabled = !!expanding;
  b.textContent = busy ? 'Expanding…' : n?.expansion ? '✦ Expand again' : '✦ Expand this idea';
  out.hidden = !n?.expansion && !busy;
  if (!busy) out.textContent = n?.expansion || '';
  $('ed-exp-card').hidden = !n?.expansion || busy;
  note.textContent = busy ? '' : Expand.downloaded() ? 'Free, and written on this device.'
    : `Free, and written on this device. The first time, it downloads a writing model (${Expand.SIZE}, once).`;
}
$('ed-expand').addEventListener('click', async () => {
  const n = editing?.id && S.notes.find((x) => x.id === editing.id);
  const idea = $('ed-text').value.trim();
  if (!n || !idea || expanding) { if (!idea) toast('Write the idea first'); return; }
  expanding = n.id;
  paintExpand(n);
  const out = $('ed-exp-out'), note = $('ed-exp-note');
  out.hidden = false; out.textContent = '';
  try {
    if (!Expand.ready()) {
      note.textContent = Expand.downloaded() ? 'Starting the writing model…' : 'Downloading the writing model…';
      await Expand.load((f) => { if (editing?.id === n.id) note.textContent = `Downloading the writing model… ${Math.round(f * 100)}% of ${Expand.SIZE} (once only)`; });
    }
    if (editing?.id === n.id) note.textContent = 'Writing…';
    const text = await Expand.expand(idea, editing?.tags || n.tags || [], (t) => { if (editing?.id === n.id) { out.textContent = t; out.scrollTop = out.scrollHeight; } });
    n.expansion = text;
    save();
  } catch (e) {
    console.warn('expand', e);
    toast(String(e?.message) === 'no-webgpu' ? 'Expanding needs WebGPU. Try the latest Chrome or Safari.' : String(e?.message) === 'garbled' ? 'The writing model produced garbage on this graphics chip, so nothing was saved.' : 'The writing model couldn’t run in this browser.');
    out.hidden = !n.expansion; out.textContent = n.expansion || '';
  }
  expanding = null;
  if (editing?.id === n.id) paintExpand(n);
});
$('ed-exp-card').addEventListener('click', () => {
  const n = editing?.id && S.notes.find((x) => x.id === editing.id);
  if (!n?.expansion) return;
  const title = $('ed-text').value.trim() || n.text;
  closeEditor();
  makeIdea({ text: `${title}\n\n${n.expansion}`, notes: [n.id], tags: n.tags || [], expanded: true });
});

// read a note's saved photo again (no camera needed)
async function readImg(img, fp) {
  const im = new Image(); im.src = img; await im.decode();
  const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
  c.getContext('2d').drawImage(im, 0, 0);
  return readOne(c, fp);
}
$('ed-reread').addEventListener('click', async () => {
  const n = editing?.id && S.notes.find((x) => x.id === editing.id);
  if (!n?.img) return;
  const b = $('ed-reread'), id = editing.id;
  b.disabled = true; b.textContent = 'Reading…';
  try {
    const r = await readImg(n.img, n.fp);
    if (editing?.id !== id) return;
    if (r.text) { $('ed-text').value = r.text; n.readText = r.text; n.reader = r.reader; paintTags(); b.textContent = 'Read again'; }
    else b.textContent = 'Couldn’t find any text';
  } catch (e) { console.warn(e); b.textContent = 'Reading failed'; }
  b.disabled = false;
});
let rereading = 0;
$('btn-reread').addEventListener('click', () => {
  $('more-menu').hidden = true;
  const ids = S.notes.filter((n) => n.img && n.kind !== 'idea' && !n.text?.trim()).map((n) => n.id);
  if (!ids.length) return toast('Every scanned note on this board has text.');
  if (rereading) return toast('Already reading notes…');
  rereading = ids.length;
  let got = 0;
  toast(`Reading ${ids.length} note${ids.length > 1 ? 's' : ''} from their photos. About 5 seconds each.`);
  for (const id of ids) queue = queue.then(async () => {
    const n = S.notes.find((x) => x.id === id);
    try {
      if (n && !n.text?.trim()) {
        const r = await readImg(n.img, n.fp);
        if (r.text && !n.text?.trim()) { n.text = r.text; n.readText = r.text; n.lowConf = r.confidence < 55; n.reader = r.reader; got++; render(); save(); }
      }
    } catch (e) { console.warn(e); }
    if (--rereading === 0) { refreshInsights(); toast(got ? `Found text on ${got} of ${ids.length} note${ids.length > 1 ? 's' : ''}. Double-click any to fix it.` : 'Couldn’t find readable text on those notes. Double-click one to type it.'); }
  });
});

async function rereadOld() {
  const old = (list) => list.filter((n) => n.img && n.kind !== 'idea' && n.reader !== 'hand' && !n.reread && (!n.text || n.text === n.readText));
  const ids = [...new Set([...old(S.notes), ...old(DB.notes)].map((n) => n.id))];
  if (!ids.length || Cloud.enabled()) return;
  let done = 0;
  for (const id of ids) {
    queue = queue.then(async () => {
      const n = [...S.notes, ...DB.notes].find((x) => x.id === id);
      if (!n) return;
      try {
        // try each old note once only, so a page load never redoes this work
        for (const m of [...S.notes, ...DB.notes]) if (m.id === id) m.reread = true;
        const r = await readImg(n.img, n.fp);
        if (r.reader !== 'hand') { save(); return; }
        for (const m of [...S.notes, ...DB.notes]) if (m.id === id && (!m.text || m.text === m.readText)) {
          m.text = r.text; m.readText = r.text; m.lowConf = !!r.text && r.confidence < 55; m.reader = 'hand'; m.reread = true;
          m.tags = m.auto ? [] : m.tags; m.tagged = null;
        }
        if (r.text) done++;
        render(); save();
      } catch (e) { console.warn('reread', e); }
    });
  }
  await queue;
  if (done) toast(`Read ${done} older note${done > 1 ? 's' : ''} again with the handwriting model. Double-click any to fix it.`);
}
placeNewcomers();
applyView();
render();
paintBoards();
window.addEventListener('pagehide', saveNow);

// for tests
window.wall = {
  get state() { return S; },
  get db() { return DB; },
  switchBoard, newBoard: (name) => newBoard(name),
  detect: Scan.detect, read: Scan.read, capture, sortIntoCategories, refreshInsights, toggleInsights,
  setTab: (t) => document.querySelector(`.tabs [data-tab="${t}"]`).click(),
  get rects() { return lastRects; },
  get pending() { return pending; },
  queue: () => queue,
};

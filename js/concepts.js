// Concepts: short tags like "Stuffed toys", "Sensors" or "Whimsical". One note can carry
// several. Everything here works from the tags on the notes, so tags you add or change
// by hand count just as much as ones Claude suggested.

// A starter list for tagging without Claude: words that point at common concepts in
// product and interaction design. Only a first pass; edit the tags freely.
const LEXICON = [
  ['Stuffed toys', /\b(stuff(ed|ie|y|ies)?|plush(ie|y)?|teddy|soft ?toys?|toys?|doll|cuddl\w*)\b/i],
  ['UI/UX', /\b(ui|ux|interface|screen|app|button|menu|onboarding|flow|usability|dashboard|website|web)\b/i],
  ['Tangible', /\b(tangible|physical|touch|squeez\w*|hold|hug\w*|texture|fabric|object|haptic|feel)\b/i],
  ['Microcontroller', /\b(micro ?controller|arduino|esp ?32|esp8266|raspberry|pi pico|circuit|pcb|board|firmware|code)\b/i],
  ['Sensors', /\b(sensors?|accelerometer|gyro\w*|pressure|light sensor|temperature|heart ?rate|proximity|camera|microphone|mic)\b/i],
  ['Actuators', /\b(motors?|servo|vibrat\w*|speaker|buzzer|leds?|lights?|display)\b/i],
  ['Whimsical', /\b(whimsical|playful|silly|cute|magic\w*|fun|funny|quirky|delight\w*|charming)\b/i],
  ['Emotions', /\b(emotion\w*|feel(s|ings)?|sad|happy|mood|lonely|anx\w*|calm|stress\w*|comfort\w*|cry\w*|cries|tears?|smile|mean to|rude|guilt\w*|shame\w*)\b/i],
  ['Health', /\b(meds?|medicine|medication|pills?|health|sleep|therapy|doctor|habit|remind\w*|steps|exercise|fitness|sugar|diet)\b/i],
  ['Kids', /\b(kids?|child(ren)?|baby|toddler|school)\b/i],
  ['Sound', /\b(sound|music|audio|voice|sing\w*|noise)\b/i],
  ['Wearable', /\b(wearable|wrist|bracelet|necklace|ring|clothing|jacket|watch)\b/i],
];

export function suggest(text) {
  const out = [];
  for (const [name, re] of LEXICON) if (re.test(text || '')) out.push(name);
  return out;
}

export const norm = (t) => t.trim().replace(/\s+/g, ' ');
export const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// every concept in use, most notes first
export function inUse(notes) {
  const m = new Map();
  for (const n of notes) for (const t of n.tags || []) {
    const k = t.toLowerCase();
    if (!m.has(k)) m.set(k, { name: t, notes: [] });
    m.get(k).notes.push(n.id);
  }
  return [...m.values()].sort((a, b) => b.notes.length - a.notes.length || a.name.localeCompare(b.name));
}

// where two concepts meet on the same notes, and pairs of busy concepts that never meet
export function overlaps(notes) {
  const cs = inUse(notes);
  const meet = [], empty = [];
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const A = cs[i], B = cs[j];
    const both = A.notes.filter((id) => B.notes.includes(id));
    if (both.length) meet.push({ concepts: [A.name, B.name], notes: both, score: both.length / Math.sqrt(A.notes.length * B.notes.length) });
    else if (A.notes.length >= 2 && B.notes.length >= 2) empty.push({ concepts: [A.name, B.name], weight: A.notes.length + B.notes.length });
  }
  meet.sort((a, b) => b.notes.length - a.notes.length || b.score - a.score);
  empty.sort((a, b) => b.weight - a.weight);
  // notes that tie three or more concepts together: often the richest ideas
  const hubs = notes.filter((n) => (n.tags || []).length >= 3).map((n) => n.id);
  return { meet: meet.slice(0, 12), empty: empty.slice(0, 8), hubs };
}

// groups for laying the board out by concept. A note can only sit in one box: it goes
// in the box of its main concept (the first one it was given that has a box), and
// threads on the board tie it to the boxes of its other concepts. Every concept shared
// by two or more notes gets a box, even if no note lives in it.
export function groups(notes) {
  const used = inUse(notes).filter((c) => c.notes.length >= 2);
  const boxes = new Map(used.map((c) => [c.name.toLowerCase(), { name: c.name, notes: [], hub: true }]));
  const none = [];
  for (const n of notes) {
    const home = (n.tags || []).map((t) => boxes.get(t.toLowerCase())).find(Boolean);
    if (home) home.notes.push(n.id);
    else none.push(n.id);
  }
  // fullest boxes first, empty ones (thread targets only) at the end
  const gs = [...boxes.values()].sort((a, b) => b.notes.length - a.notes.length);
  if (none.length) gs.push({ name: 'No shared concept yet', notes: none, loose: true, hub: true });
  return gs;
}

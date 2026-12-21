// Optional handwriting reading with Claude. Only used when the person has added their
// own API key; the key stays in this browser's storage and the note's cleaned-up scan
// is sent straight from this browser to Anthropic's API. Nothing else is sent.
import Anthropic from '../vendor/anthropic/sdk.js?v=1.23.0';

const KEY = 'idea-wall-claude-key';
export const getKey = () => localStorage.getItem(KEY) || '';
export const setKey = (k) => (k ? localStorage.setItem(KEY, k) : localStorage.removeItem(KEY));
export const enabled = () => !!getKey();

let client = null, clientKey = '';
function api() {
  const k = getKey();
  if (!client || clientKey !== k) {
    // the key is the person's own and never leaves their browser except to the API
    client = new Anthropic({ apiKey: k, dangerouslyAllowBrowser: true });
    clientKey = k;
  }
  return client;
}

const SYSTEM = `You read photos of sticky notes from a brainstorm and reply with one line of plain text.
- If the note has writing, reply with exactly what is written, as one line, in the writer's words. Keep their capitals unless the whole note is in capitals, then use normal sentence case. Do not add quotes, labels or comments.
- If the note is mainly a drawing, reply "Drawing: " followed by a few words saying what it shows, then any words written on it in quotes.
- If you cannot make out a word, give your best reading rather than leaving it out.
- If the note is blank, reply "Blank".`;

// canvas: the cleaned scan of one note. Returns { text, kind, confidence }.
// examples: [{ img (data URL), text }] notes this person has corrected, oldest first
export async function readNote(canvas, examples = []) {
  const data = canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  const shots = [];
  const ex = examples.slice(-8);
  if (ex.length) {
    shots.push({ type: 'text', text: 'Here are earlier notes by the same person, each followed by what it actually says. Use them to learn how this person writes their letters.' });
    for (const e of ex) {
      const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(e.img || '');
      if (!m) continue;
      shots.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
      shots.push({ type: 'text', text: `Says: ${e.text}` });
    }
    shots.push({ type: 'text', text: 'Now the new note:' });
  }
  const r = await api().beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    system: SYSTEM,
    messages: [{
      role: 'user',
      content: [
        ...shots,
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
        { type: 'text', text: 'What does this note say?' },
      ],
    }],
  });
  if (r.stop_reason === 'refusal') throw new Error('The reader declined this note');
  const out = r.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').replace(/\s+/g, ' ').trim();
  if (!out || /^blank\.?$/i.test(out)) return { text: '', kind: 'blank', confidence: 100, blank: true };
  return { text: out, kind: /^drawing:/i.test(out) ? 'drawing' : 'text', confidence: 100 };
}

// a tiny request to check a key works
export async function test(k) {
  const c = new Anthropic({ apiKey: k, dangerouslyAllowBrowser: true });
  await c.models.retrieve('claude-opus-5-5');
}

// Make sense of a whole board: themes, what several people independently raised,
// disagreements, gaps, duplicates, and stronger combined ideas.
// notes: [{ id, text, colour, board }]. Returns the parsed analysis.
const ANALYST = `You help a person make sense of a brainstorm. They wrote ideas on paper sticky notes and scanned them onto a whiteboard. You get every note as JSON: id, text, colour, and the project board it belongs to.

Colour stands for a person: each person uses one colour, so notes in different colours come from different people. The same text appearing on several notes of the same colour is usually one note scanned more than once, so count it once. Some texts were read from handwriting by a machine and may have small misreadings: read them for what they most likely mean. A text starting "Drawing:" describes a sketch.

Think about what the notes mean, not which words they share. Two notes can be about the same thing in different words, and notes sharing a word can be about different things.

Reply with only a JSON object, no other text, in this shape:
{
  "overview": "two or three plain sentences on what this board is about and what stands out",
  "themes": [{ "name": "2 to 4 words", "summary": "one sentence on what these notes are getting at", "notes": ["id", ...] }],
  "signals": [{ "insight": "a short statement of something several people independently raised", "why": "one sentence: who raised it (by colour) and why that matters", "strength": "strong" | "some", "notes": ["id", ...] }],
  "tensions": [{ "title": "short", "why": "one sentence on how these notes disagree or pull against each other", "notes": ["id", ...] }],
  "gaps": [{ "question": "a question nobody's notes answer yet that the group should consider", "why": "one sentence" }],
  "duplicates": [{ "text": "one note's wording that says it best", "notes": ["id", ...] }],
  "ideas": [{ "title": "short name", "idea": "two sentences that combine the notes into one stronger, concrete idea", "notes": ["id", ...] }]
}

Rules:
- Put every note with readable text in exactly one theme. Use a theme called "Other" for notes that fit nowhere.
- A signal needs notes from at least two colours. "strong" means three or more colours, or two colours saying the same thing clearly. Leave signals empty rather than inventing them.
- Only list real tensions and duplicates. Empty lists are fine.
- Give 1 to 4 gaps and 1 to 5 ideas. Each idea should build on its notes and be something the group could act on.
- Use only ids that appear in the input. Write in plain, friendly language.`;

export async function analyse(notes) {
  const r = await api().beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'high' },
    system: ANALYST,
    messages: [{ role: 'user', content: JSON.stringify(notes) }],
  });
  if (r.stop_reason === 'refusal') throw new Error('Claude declined to analyse this board');
  if (r.stop_reason === 'max_tokens') throw new Error('The analysis was too long. Try a smaller board.');
  const out = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const a = out.indexOf('{'), b = out.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('Claude’s answer could not be read');
  const res = JSON.parse(out.slice(a, b + 1));
  // keep only ids that exist
  const ok = new Set(notes.map((n) => n.id));
  const clean = (arr) => (Array.isArray(arr) ? arr : []).map((x) => ({ ...x, notes: (x.notes || []).filter((id) => ok.has(id)) }));
  return {
    overview: String(res.overview || ''),
    themes: clean(res.themes).filter((t) => t.notes.length),
    signals: clean(res.signals).filter((t) => t.notes.length >= 2),
    tensions: clean(res.tensions).filter((t) => t.notes.length >= 2),
    gaps: (Array.isArray(res.gaps) ? res.gaps : []).filter((g) => g && g.question),
    duplicates: clean(res.duplicates).filter((t) => t.notes.length >= 2),
    ideas: clean(res.ideas).filter((t) => t.notes.length),
  };
}

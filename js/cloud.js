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

// Make sense of a whole board for one person ideating on their own: name the concepts
// running through the notes (a note can sit under several), see where concepts meet,
// spot combinations not yet explored, and suggest combined ideas.
// notes: [{ id, text, board, tags }]; concepts: tags already in use, to reuse.
const ANALYST = `You help a designer make sense of their own brainstorm. They work alone: every note is theirs. They wrote ideas on paper sticky notes and scanned them onto a whiteboard. You get the notes as JSON (id, text, project board, and any concept tags they already gave it), plus the concept names they already use.

Some texts were read from handwriting by a machine and may have small misreadings: read them for what they most likely mean. A text starting "Drawing:" describes a sketch. Notes with the same or nearly the same text are usually one note scanned twice.

Your main job is to tag each note with concepts: short names (1 to 3 words) for the ideas, materials, technologies, qualities and audiences running through the board. For example: "Stuffed toys", "UI/UX", "Tangible", "Microcontroller", "Sensors", "Whimsical", "Emotions", "Health". Read for meaning: "a monkey stuffie that gets sad if you don't take your meds" is Stuffed toys, Emotions, Health and Whimsical, even though none of those words appear. Reuse the designer's existing concept names exactly where they fit. Aim for 5 to 12 concepts in total, each on at least two notes where possible; give each note 1 to 4 concepts.

Reply with only a JSON object, no other text, in this shape:
{
  "overview": "two or three plain sentences on the directions in this board and what stands out",
  "concepts": [{ "name": "1 to 3 words", "description": "one short sentence on what this concept covers here", "notes": ["id", ...] }],
  "connections": [{ "concepts": ["name", "name"], "insight": "one sentence on why notes combining these concepts are interesting", "notes": ["id", ...] }],
  "unexplored": [{ "concepts": ["name", "name"], "prompt": "a one-sentence prompt for an idea that would combine these concepts, which no note does yet" }],
  "duplicates": [{ "text": "the wording that says it best", "notes": ["id", ...] }],
  "ideas": [{ "title": "short name", "idea": "two sentences combining several notes into one stronger, concrete concept the designer could prototype", "concepts": ["name", ...], "notes": ["id", ...] }]
}

Rules:
- Every note with readable text appears in at least one concept.
- connections: 2 to 6 of the most promising places where concepts meet on the same notes.
- unexplored: 2 to 5 pairs of concepts that each have notes but are never combined, with a prompt that is specific and fun.
- ideas: 2 to 5. Each builds on the notes listed, crosses at least two concepts, and is concrete enough to sketch or prototype.
- Only list real duplicates. Empty lists are fine.
- Use only ids that appear in the input. Write in plain, friendly language.`;

export async function analyse(notes, concepts = []) {
  const r = await api().beta.messages.create({
    model: 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'high' },
    system: ANALYST,
    messages: [{ role: 'user', content: JSON.stringify({ existing_concepts: concepts, notes }) }],
  });
  if (r.stop_reason === 'refusal') throw new Error('Claude declined to analyse this board');
  if (r.stop_reason === 'max_tokens') throw new Error('The analysis was too long. Try a smaller board.');
  const out = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const a = out.indexOf('{'), b = out.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('Claude’s answer could not be read');
  const res = JSON.parse(out.slice(a, b + 1));
  const ok = new Set(notes.map((n) => n.id));
  const list = (x) => (Array.isArray(x) ? x : []);
  const clean = (arr) => list(arr).map((x) => ({ ...x, notes: list(x.notes).filter((id) => ok.has(id)) }));
  return {
    overview: String(res.overview || ''),
    concepts: clean(res.concepts).filter((c) => c.name && c.notes.length),
    connections: clean(res.connections).filter((c) => c.notes.length),
    unexplored: list(res.unexplored).filter((u) => u && u.prompt && list(u.concepts).length),
    duplicates: clean(res.duplicates).filter((t) => t.notes.length >= 2),
    ideas: clean(res.ideas).filter((t) => t.notes.length),
  };
}

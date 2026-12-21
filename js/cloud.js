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

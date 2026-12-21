// Expanding a one-line idea into a fuller concept with a small language model
// (Qwen2.5 1.5B Instruct) that runs in the browser. It's free and the note's text
// never leaves the device. The model is too big to ship with the board (about
// 1.2 GB), so the first use downloads it from Hugging Face; the browser keeps it,
// so later uses start in seconds. It needs WebGPU (the graphics chip), which current
// Chrome, Edge and Safari on a Mac have: the model is too big for the processor-only path.

import { transformers } from './local-ai.js?v=6';

const MODEL = 'onnx-community/Qwen2.5-1.5B-Instruct';
export const SIZE = '1.2 GB';
export const supported = () => !!navigator.gpu;
let gen = null;

const SYSTEM = `You help a solo product and interaction designer grow quick sticky-note ideas into concepts. Keep the spirit and humour of the idea: if it is playful, mean, absurd or emotional, lean into that rather than making it sensible. Be concrete and brief. Reply in exactly this format with no extra text:

What it is: one sentence.
How it works:
- 2 or 3 bullets naming specific sensors, actuators, materials or parts and what each does
Moment of use: one sentence describing a person using it.
Why it's interesting: one sentence.
Twists:
- 2 bullets with bolder variations
Question to test: one question to answer with a quick prototype.`;

export const ready = () => !!gen;
export const downloaded = () => localStorage.getItem('idea-wall-expand-model') === MODEL;

export function load(onProgress) {
  return gen || (gen = (async () => {
    const T = await transformers();
    T.env.allowRemoteModels = true; // only this model isn't in vendor/; local files are still tried first
    T.env.useBrowserCache = true;
    const files = new Map();
    const progress = (p) => {
      if (p.status === 'progress' && p.total) {
        files.set(p.file, [p.loaded, p.total]);
        let a = 0, b = 0; for (const [l, t] of files.values()) { a += l; b += t; }
        onProgress?.(a / b);
      }
    };
    const adapter = navigator.gpu ? await navigator.gpu.requestAdapter().catch(() => null) : null;
    if (!adapter) throw new Error('no-webgpu');
    // half-precision weights where the graphics chip supports them (most Macs), full otherwise
    const dtype = adapter.features.has('shader-f16') ? 'q4f16' : 'q4';
    const pipe = await T.pipeline('text-generation', MODEL, { dtype, device: 'webgpu', progress_callback: progress });
    localStorage.setItem('idea-wall-expand-model', MODEL);
    return { T, pipe };
  })().catch((e) => { gen = null; throw e; }));
}

// expand one idea; onText gets the text so far as it's written
export async function expand(idea, concepts = [], onText) {
  const { T, pipe } = await load();
  let text = '';
  const streamer = new T.TextStreamer(pipe.tokenizer, {
    skip_prompt: true, skip_special_tokens: true,
    callback_function: (t) => { text += t; onText?.(tidy(text)); },
  });
  const user = `Idea: ${idea.trim()}` + (concepts.length ? `\nConcepts: ${concepts.join(', ')}` : '');
  await pipe([{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], {
    max_new_tokens: 260, do_sample: false, repetition_penalty: 1.1, streamer,
  });
  return tidy(text);
}

// plain text for a note: no markdown bold, tidy bullets
export const tidy = (t) => t.replace(/\*\*/g, '').replace(/^\s*[*•]\s+/gm, '- ').replace(/\n{3,}/g, '\n\n').trim();

# Idea Wall

A virtual whiteboard for physical post-it notes. Point your camera at a wall of
post-its, and each note is cut out, read and pinned to the board. Then the board
helps you make sense of them: it tags notes with concepts (one note can have
several, like *Stuffed toys*, *Sensors* and *Whimsical*), shows where concepts
meet and which combinations you haven't explored, and combines notes into
stronger ideas.

Everything runs in your browser. The camera feed, the note photos and the board
stay on your device, and nothing is recorded. The board is saved in your
browser's local storage. The one exception is the optional Claude features
(below): when you add a key, note scans and note text are sent from your
browser to Anthropic's API to be read and analysed.

## Using it

1. Open `index.html` from any static web server (the camera needs `https` or
   `localhost`). For example: `python3 -m http.server` then visit
   `http://localhost:8000`.
2. **Scan post-its**: hold the camera so the notes fill the view. Each note it
   finds gets an outline. Press **Capture**, or tick **Auto** and hold still for
   about a second. Notes you have already captured are skipped, so you can sweep
   across a large wall in several shots.
3. **Concepts**: press **Find concepts** in Insights (free, on your device), or
   double-click a note to give it concepts yourself.
4. **Sort by concept** lays the board out in a box per concept. A note sits in
   the box of its busiest concept, and all its concepts show on it.
5. **Insights** has three tabs:
   - **Concepts**: every concept and its notes.
   - **Connections**: notes that tie three or more concepts together, pairs of
     concepts that meet on the same notes, and pairs you haven't combined yet.
   - **Combine**: merge notes that say the same thing, or turn notes where
     concepts meet into an idea card that keeps links to its sources.
6. Double-click a note to fix its text, colour, concepts or board. **Undo** reverses the last
   change, and the **…** menu exports the board as Markdown or JSON, imports a
   JSON board, loads a demo, or clears the board.

## Tips for good scans

- Write big and dark with a marker. Thin pen is hard to read.
- Leave a small gap between notes, and keep hands out of the shot.
- Even light without glare works best.

## Boards

Make a project board for each thing you're ideating on (the board menu at the
top left). Notes you scan or add on a project board also appear on the **main
board**, where everything lives, with a tag saying which project each came from.
The first time you open the main board, it puts each project's notes in its own
box; after that you can arrange it however you like, or sort everything into
themes across projects. Move a note to another board from its editor. Deleting
a board keeps its notes on the main board.

## Finding concepts for free, on your device

**Find concepts** in Insights uses a small sentence model (all-MiniLM-L6-v2,
about 23 MB) that runs in your browser, so nothing leaves your device and there
is no key or cost. It reads what each note means and gives it every concept it
is close to, so *sugar jar that's mean to you* gets Food, Emotions, Behaviour
change, Sensors and Microcontroller. A note about an object that reacts to you
("tightens if…", "gets tinted when…") always gets Sensors and Microcontroller,
since it has to notice you and something has to run it.

It starts from a set of design concepts and adds every concept you use. When you
change a note's concepts by hand, that note becomes an example of those
concepts, so the tagging learns what your concepts mean. The model loads the
first time you press the button, which takes a few seconds.

## Expanding an idea

Double-click a note and press **Expand this idea**. A small writing model
(Llama 3.2 1B Instruct) grows the note into what it is, how it works (parts,
sensors, actuators), a moment of use, why it's interesting, bolder twists and a
question to prototype. It keeps the idea's humour. **Put it on the board as an
idea card** adds the result next to the note.

It's free and the note never leaves your device, but the model is too big to
ship with the board: the first use downloads about 1.24 GB from Hugging Face and
the browser keeps it. It needs WebGPU (current Chrome, Edge or Safari on a Mac).

## Finding concepts with Claude (optional)

With a Claude key added, Insights has **Find concepts with Claude**. Claude reads
every note on the board for meaning (so "a monkey stuffie that gets sad if you
don't take your meds" becomes Stuffed toys, Health, Emotions and Whimsical),
tags each note, reusing your own concept names, and suggests where concepts
meet, combinations to try next, duplicates, and combined concepts you can turn
into idea cards. The tags are yours to edit afterwards. Without a key, use the
starter word list and tag notes by hand.

## Reading handwriting on your device

Scans are read by a small handwriting model (TrOCR small, about 63 MB) that runs
in your browser: free, offline, and nothing leaves the device. It splits the
note's ink into lines and reads each one, and drops lines it is unsure of, which
are usually part of a drawing. The first scan loads the model, so it takes a
little longer. If the model can't load, the older Tesseract reader is used.

## Reading handwriting with Claude (optional)

For even better reading, open **… → Claude: reading and analysis**, paste an Anthropic API
key (from platform.claude.com) and save. Claude then reads each note, and
describes drawings in a few words. The key is kept only in your browser, the
scan of each note is sent straight from your browser to Anthropic, and usage is
billed to your API account. Remove the key in the same place to go back to the
built-in reader.

## Teaching it your handwriting

Every time you fix the text of a scanned note, the board keeps that note's scan
and the right words as an example (the last 12, in your browser only). Claude is
shown your recent examples before it reads a new note, so it learns how you
form your letters. The on-device reader can't be retrained in the browser, but
it learns in two ways: a note you corrected is recognised when you scan it again,
and readings are nudged towards words you have typed or fixed on any note. Forget the examples under **… → Claude: reading and analysis**.

## Limits

Reading handwriting is hard, and the text the board reads will sometimes be
wrong. The photo of every note is always kept on the board, and its text can be
corrected with a double-click. Notes it could not read with confidence are marked.

The idea logic (categories, triangulation, combining) works from word overlap and
shared terms, not from meaning, so it is a helpful first pass rather than a final
answer. Rename, drag and merge freely.

## Files

- `index.html`, `board.css`: the page and its look.
- `js/board.js`: the board, scanner and insights panel.
- `js/scan.js`: post-it detection, cropping and text reading.
- `js/ideas.js`: categorising, triangulating and combining ideas.
- `js/cloud.js`: the optional Claude reader and board analysis.
- `js/hand.js`: learning your handwriting from your corrections.
- `js/concepts.js`, `js/local-ai.js`: concept tags, and the free on-device tagger.
- `vendor/tesseract/`: [Tesseract.js](https://github.com/naptha/tesseract.js)
  7.0.0 and its English model, bundled so text reading works offline. Apache 2.0
  licensed; see the licence files in that folder.
- `vendor/anthropic/`: the Anthropic TypeScript SDK 1.23.0, bundled for the
  browser (Apache 2.0 licensed; see its licence file).
- `vendor/transformers/`: [Transformers.js](https://github.com/huggingface/transformers.js)
  4.3.2 and the ONNX Runtime Web WebAssembly build it needs (Apache 2.0 and MIT).
  One unused model name is split in two in `transformers.min.js` so a secret
  scanner stops mistaking it for an API key.
- `vendor/fonts/`: Caveat, a handwriting font for typed notes (SIL Open Font License).
- `vendor/models/`: all-MiniLM-L6-v2 (quantised ONNX, Apache 2.0) for concept tagging,
  and trocr-small-handwritten (quantised ONNX, MIT) for reading handwriting.
- `js/hand-ocr.js`: the on-device handwriting reader.
- `js/expand.js`: expanding an idea with the on-device writing model.

## Licence

MIT, see `LICENSE`. Bundled third-party code keeps its own licence.

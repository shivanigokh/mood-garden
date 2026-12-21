# Idea Wall

A virtual whiteboard for physical post-it notes. Point your camera at a wall of
post-its, and each note is cut out, read and pinned to the board. Then the board
helps you make sense of them: it sorts notes into categories, spots ideas that
several people raised independently, and combines notes that belong together.

Everything runs in your browser. The camera feed, the note photos and the board
stay on your device, and nothing is recorded. The board is saved in your
browser's local storage. The one exception is the optional Claude handwriting
reader (below): when you switch it on, each note's cleaned-up scan is sent from
your browser to Anthropic's API to be read.

## Using it

1. Open `index.html` from any static web server (the camera needs `https` or
   `localhost`). For example: `python3 -m http.server` then visit
   `http://localhost:8000`.
2. **Scan post-its**: hold the camera so the notes fill the view. Each note it
   finds gets an outline. Press **Capture**, or tick **Auto** and hold still for
   about a second. Notes you have already captured are skipped, so you can sweep
   across a large wall in several shots.
3. **Sort into categories**: groups the notes into named frames. Drag a frame by
   its title, double-click the title to rename it.
4. **Insights** has three tabs:
   - **Categories**: the groups and what each is about.
   - **Triangulate**: themes that turn up on several notes. A theme counts as
     *strong* when it comes from different post-it colours or different scans,
     because those usually mean different people. Problems and the suggestions
     that answer them are paired up as tensions, and lone notes are listed so
     they do not get lost.
   - **Combine**: notes that say the same thing can be merged into one, and a
     whole category can become a single idea card that keeps links to its sources.
5. Double-click a note to fix its text or colour. **Undo** reverses the last
   change, and the **…** menu exports the board as Markdown or JSON, imports a
   JSON board, loads a demo, or clears the board.

## Tips for good scans

- Give each person their own post-it colour, so triangulation can tell voices apart.
- Write big and dark with a marker. Thin pen is hard to read.
- Leave a small gap between notes, and keep hands out of the shot.
- Even light without glare works best.

## Reading handwriting with Claude (optional)

The built-in reader works offline but struggles with handwriting and drawings.
For much better reading, open **… → Handwriting reader**, paste an Anthropic API
key (from platform.claude.com) and save. Claude then reads each note, and
describes drawings in a few words. The key is kept only in your browser, the
scan of each note is sent straight from your browser to Anthropic, and usage is
billed to your API account. Remove the key in the same place to go back to the
built-in reader.

## Teaching it your handwriting

Every time you fix the text of a scanned note, the board keeps that note's scan
and the right words as an example (the last 12, in your browser only). Claude is
shown your recent examples before it reads a new note, so it learns how you
form your letters. The built-in reader uses the words you've written before to
correct near misses. Forget the examples under **… → Handwriting reader**.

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
- `js/cloud.js`: the optional Claude handwriting reader.
- `js/hand.js`: learning your handwriting from your corrections.
- `vendor/tesseract/`: [Tesseract.js](https://github.com/naptha/tesseract.js)
  7.0.0 and its English model, bundled so text reading works offline. Apache 2.0
  licensed; see the licence files in that folder.
- `vendor/anthropic/`: the Anthropic TypeScript SDK 1.23.0, bundled for the
  browser (Apache 2.0 licensed; see its licence file).

## Licence

MIT, see `LICENSE`. Bundled third-party code keeps its own licence.

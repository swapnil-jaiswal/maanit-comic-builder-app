import { describe, it, expect } from 'vitest';
import { createComic, createPage, createObject, validateComic } from '../src/format/comic.js';
import { FLIP_LIMITS } from '../src/format/flipbook.js';
import { CommandStack } from '../src/core/commands.js';
import { addObject, removeObject, updateObject, addPage, removePage, updatePage, putCharacter } from '../src/core/edits.js';
import { addAssetCommand } from '../src/core/assetEdits.js';
import { ComicFullError, comicBytes, recount, utf8Length } from '../src/core/sizeBudget.js';
import { writeComicFile, readComicFile } from '../src/save/comicFile.js';
import { Editor } from '../src/core/editor.js';
import { duplicatePage } from '../src/core/pageCopy.js';

const HASH = 'a'.repeat(64);

function frameWithPoints(id, n) {
  const points = [];
  for (let i = 0; i < n; i++) points.push(i % 1000, i % 750);
  return { id, hold: 1, strokes: [{ color: '#000000', width: 4, points }] };
}

/** A flipbook of `frames` frames, each with `points` points. */
function flipbook(frames = 1, points = 2) {
  return createObject('flipbook', {
    w: 400, h: 300,
    frames: Array.from({ length: frames }, (_, i) => frameWithPoints(`f${i + 1}`, points)),
  });
}

/** A comic whose flipbooks use exactly 200,000 points (5 pages x 40,000). */
function comicOutOfInk() {
  const comic = createComic('Ink');
  for (let p = 0; p < 5; p++) {
    const page = p === 0 ? comic.pages[0] : createPage();
    if (p > 0) comic.pages.push(page);
    page.objects.push(flipbook(10, 4000));
  }
  return comic;
}

const size = (comic) => utf8Length(JSON.stringify(comic));

/**
 * Grow a legal comic with credit lines (each up to 2000 letters) and the
 * first page's narration until its compact size is exactly `target` bytes.
 * Sizes are tracked by arithmetic, so an 8 MB comic is stringified only once.
 * The first page's narration must be empty when this is called.
 */
function padTo(comic, target) {
  const LINE = 2000;
  let now = size(comic);
  // Leave room for one last credit and up to 2000 letters of narration.
  while (target - now > 2 * LINE + 10) {
    now += LINE + 2 + (comic.credits.length > 0 ? 1 : 0); // "...", plus a comma after the first
    comic.credits.push('x'.repeat(LINE));
  }
  let rest = target - now;
  if (rest > LINE) {
    const extra = comic.credits.length > 0 ? 3 : 2;
    comic.credits.push('x'.repeat(rest - LINE - extra));
    rest = LINE;
  }
  comic.pages[0].narration = 'n'.repeat(rest);
  if (size(comic) !== target) throw new Error(`padTo missed: ${size(comic)} vs ${target}`);
  return comic;
}

/** Run a command on a fresh stack and check a refusal leaves everything as it was. */
function expectRefused(comic, makeCommand, pattern) {
  const stack = new CommandStack();
  const before = JSON.stringify(comic);
  const bytes = comicBytes(comic);
  expect(() => stack.execute(makeCommand())).toThrow(pattern);
  expect(JSON.stringify(comic)).toBe(before);
  expect(comicBytes(comic)).toBe(bytes);
  expect(stack.canUndo).toBe(false);
}

describe('flipbook limits on every growing command', () => {
  it('addObject refuses a third flipbook on a page', () => {
    const comic = createComic('Three');
    const stack = new CommandStack();
    stack.execute(addObject(comic, comic.pages[0].id, flipbook()));
    stack.execute(addObject(comic, comic.pages[0].id, flipbook()));
    expectRefused(comic, () => addObject(comic, comic.pages[0].id, flipbook()), 'A page can hold up to 2 flipbooks.');
  });

  it('addObject refuses a flipbook past the comic-wide ink budget', () => {
    const comic = comicOutOfInk();
    recount(comic);
    comic.pages.push(createPage());
    recount(comic);
    expectRefused(comic, () => addObject(comic, comic.pages[5].id, flipbook(1, 1)), /used all its flipbook ink/);
  });

  it('addObject refuses a malformed-size flipbook with friendly words', () => {
    const comic = createComic('Frames');
    expectRefused(comic, () => addObject(comic, comic.pages[0].id, flipbook(49, 1)), 'That is the last frame you can add (48).');
  });

  it('addPage and a pasted page copy obey the same rules', () => {
    const comic = comicOutOfInk();
    recount(comic);
    const copy = duplicatePage(comic.pages[0]);
    expectRefused(comic, () => addPage(comic, copy), /used all its flipbook ink/);
    const three = createPage();
    three.objects.push(flipbook(), flipbook(), flipbook());
    const fresh = createComic('Fresh');
    expectRefused(fresh, () => addPage(fresh, three), 'A page can hold up to 2 flipbooks.');
  });

  it('updatePage cannot slip extra flipbooks or ink in through objects', () => {
    const comic = createComic('Swap');
    const pageId = comic.pages[0].id;
    expectRefused(comic, () => updatePage(comic, pageId, { objects: [flipbook(), flipbook(), flipbook()] }), 'A page can hold up to 2 flipbooks.');
    const full = comicOutOfInk();
    recount(full);
    const p0 = full.pages[0];
    // Replacing the page's own flipbook with a bigger one goes over the comic budget.
    const bigger = flipbook(10, 4000);
    bigger.frames.push(frameWithPoints('f11', 1));
    expectRefused(full, () => updatePage(full, p0.id, { objects: [bigger] }), /out of ink|used all its flipbook ink/);
    // Replacing it with a smaller one is fine.
    const stack = new CommandStack();
    stack.execute(updatePage(full, p0.id, { objects: [flipbook(1, 2)] }));
    expect(validateComic(full).ok).toBe(true);
  });

  it('updateObject cannot add frames past the limits', () => {
    const comic = createComic('Grow');
    const fb = flipbook(48, 1);
    const stack = new CommandStack();
    stack.execute(addObject(comic, comic.pages[0].id, fb));
    const frames = [...fb.frames, { id: 'f49', hold: 1, strokes: [] }];
    expectRefused(comic, () => updateObject(comic, comic.pages[0].id, fb.id, { frames }), 'That is the last frame you can add (48).');
  });
});

describe('the 8,000,000-byte edit limit', () => {
  it('a comic just under the limit saves as .comic and reopens', async () => {
    const start = createComic('Near full');
    start.pages[0].objects.push(flipbook(10, 4000));
    const comic = padTo(start, FLIP_LIMITS.maxComicBytes - 50);
    expect(validateComic(comic).ok).toBe(true);
    const noAssets = { get: async () => null, getBytes: async () => null, put: async () => null };
    const blob = await writeComicFile(comic, noAssets);
    const back = await readComicFile(blob, noAssets);
    expect(back).toEqual(comic);
  });

  it('comic.json is written compact', async () => {
    const comic = createComic('Compact');
    const { unzipSync, strFromU8 } = await import('fflate');
    const blob = await writeComicFile(comic, { get: async () => null, getBytes: async () => null });
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(strFromU8(files['comic.json'])).toBe(JSON.stringify(comic));
  });

  it('refuses each growing command past the limit and leaves comic and history unchanged', () => {
    const comic = padTo(createComic('Full'), FLIP_LIMITS.maxComicBytes - 20);
    recount(comic);
    const pageId = comic.pages[0].id;
    const caption = createObject('caption', { text: 'This is longer than twenty bytes' });
    expectRefused(comic, () => addObject(comic, pageId, caption), ComicFullError);
    expectRefused(comic, () => addPage(comic, createPage()), ComicFullError);
    expectRefused(comic, () => updatePage(comic, pageId, { titleBar: { text: 'x'.repeat(2000), color: '#000000' } }), ComicFullError);
    expectRefused(comic, () => putCharacter(comic, { id: 'ch_1', name: 'Mikey the very long named hero', style: 'blocky', parts: {}, colors: {} }), ComicFullError);
    expectRefused(comic, () => addAssetCommand(comic, { hash: HASH, mime: 'image/png', width: 10, height: 10 }), ComicFullError);
  });

  it('updateObject past the limit is refused; shrinking is always allowed', () => {
    const comic = createComic('Edit');
    const stack = new CommandStack();
    const caption = createObject('caption', { text: 'hi' });
    stack.execute(addObject(comic, comic.pages[0].id, caption));
    padTo(comic, FLIP_LIMITS.maxComicBytes + 500); // an oversized older comic
    recount(comic);
    expectRefused(comic, () => updateObject(comic, comic.pages[0].id, caption.id, { text: 'hello there' }), ComicFullError);
    stack.execute(updatePage(comic, comic.pages[0].id, { narration: '' }));
    stack.execute(removeObject(comic, comic.pages[0].id, caption.id));
    expect(comicBytes(comic)).toBe(size(comic));
  });

  it('keeps the running total exact through execute, undo and redo', () => {
    const comic = createComic('Track');
    recount(comic);
    const stack = new CommandStack();
    const pageId = comic.pages[0].id;
    const caption = createObject('caption', { text: 'é' });
    stack.execute(addObject(comic, pageId, caption));
    expect(comicBytes(comic)).toBe(size(comic));
    stack.execute(updateObject(comic, pageId, caption.id, { text: 'longer words here' }));
    stack.sealLast();
    expect(comicBytes(comic)).toBe(size(comic));
    stack.execute(updateObject(comic, pageId, caption.id, { fontSize: 40 }));
    stack.sealLast();
    expect(comicBytes(comic)).toBe(size(comic));
    stack.execute(addPage(comic, createPage()));
    expect(comicBytes(comic)).toBe(size(comic));
    stack.execute(removePage(comic, comic.pages[1].id));
    expect(comicBytes(comic)).toBe(size(comic));
    while (stack.undo()) expect(comicBytes(comic)).toBe(size(comic));
    while (stack.redo()) expect(comicBytes(comic)).toBe(size(comic));
  });

  it('Editor recounts when a comic is loaded', () => {
    const editor = new Editor({ comic: createComic('A') });
    const other = padTo(createComic('B'), 50000);
    editor.loadComic(other);
    expect(comicBytes(editor.comic)).toBe(50000);
  });
});

describe('the no-redraw flag', () => {
  const cmd = (log, noRedraw) => ({ label: 'x', pageId: 'p1', noRedraw, do() { log.push('do'); }, undo() { log.push('undo'); } });

  it('a transaction keeps noRedraw only when every command inside has it', () => {
    const stack = new CommandStack();
    const seen = [];
    stack.subscribe((_s, change) => seen.push(change.command && change.command.noRedraw));
    const log = [];
    stack.transaction('all quiet', () => { stack.execute(cmd(log, true)); stack.execute(cmd(log, true)); });
    stack.transaction('one loud', () => { stack.execute(cmd(log, true)); stack.execute(cmd(log, false)); });
    stack.transaction('unflagged', () => { stack.execute(cmd(log, undefined)); });
    expect(seen).toEqual([true, false, false]);
    stack.undo();
    stack.undo();
    stack.undo();
    stack.redo();
    expect(seen.slice(3)).toEqual([false, false, true, true]);
  });
});
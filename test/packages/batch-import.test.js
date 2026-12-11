/**
 * Piece C1-core: many pictures at once, the pure rules.
 *
 * Covers the fix round's rules: a refusal for every file (C1-2), the limit
 * being the tray's, not one call's (C1-3), a background never wrapping onto a
 * panel that already got one (C1-7), one background per EMPTY panel (D1-4), and
 * the press's own ledger: a stopped press frees only the bytes it wrote, never
 * a picture another comic or My cast shows (D1-1).
 */
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { AssetStore, hashBlob } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import { setCastSource } from '../../src/core/castGuard.js';
import { createComic } from '../../src/format/comic.js';
import { ComicStore } from '../../src/save/projects.js';
import {
  MAX_BATCH,
  batchFiles,
  batchPlan,
  emptyPanelFrames,
  freePressPictures,
  noEmptyPanelMessage,
  overflowMessage,
  pressLedger,
  refusalLines,
  storePicture,
} from '../../src/packages/images/batch.js';

const png = (name, size = 1000) => ({ name, type: 'image/png', size });

describe('batchFiles', () => {
  it('keeps good pictures in the order given', () => {
    const files = [png('a.png'), { name: 'b.jpg', type: 'image/jpeg', size: 500 }, png('c.png')];
    const { ok, refused } = batchFiles(files);
    expect(ok).toEqual(files);
    expect(ok[0]).toBe(files[0]);
    expect(refused).toEqual([]);
  });

  it('refuses a gif, an empty file and an oversize one, each with its reason', () => {
    const gif = { name: 'dance.gif', type: 'image/gif', size: 900 };
    const empty = png('empty.png', 0);
    const huge = png('huge.png', 30 * 1024 * 1024);
    const good = png('good.png');
    const { ok, refused } = batchFiles([gif, empty, good, huge]);
    expect(ok).toEqual([good]);
    expect(refused.map((r) => r.name)).toEqual(['dance.gif', 'empty.png', 'huge.png']);
    expect(refused[0].reason).toBe('Please choose a PNG or JPEG picture.');
    expect(refused[1].reason).toBe('That file is empty. Please choose another picture.');
    expect(refused[2].reason).toMatch(/MB/);
  });

  it('names a note and a gif that came with the pictures (C1-2)', () => {
    // The raw list a drop carries: pictures and other files alike.
    const files = [png('a.png'), { name: 'notes.txt', type: 'text/plain', size: 12 },
      { name: 'b.gif', type: 'image/gif', size: 800 }, png('c.png')];
    const { ok, refused } = batchFiles(files);
    expect(ok.map((one) => one.name)).toEqual(['a.png', 'c.png']);
    expect(refusalLines(refused)).toEqual([
      'notes.txt: Please choose a PNG or JPEG picture.',
      'b.gif: Please choose a PNG or JPEG picture.',
    ]);
  });

  it('takes at most 12 pictures, and names the overflow in one line (C1-3)', () => {
    const files = Array.from({ length: 14 }, (_, i) => png(`p${i}.png`));
    const { ok, refused } = batchFiles(files);
    expect(ok).toHaveLength(MAX_BATCH);
    expect(ok[0].name).toBe('p0.png');
    expect(ok[11].name).toBe('p11.png');
    expect(refused.map((r) => r.name)).toEqual(['p12.png', 'p13.png']);
    expect(refused.every((r) => r.tooMany === true)).toBe(true);
    expect(refusalLines(refused)).toEqual(['Only 12 pictures at once — 2 left out.']);
  });

  it('counts the rows the tray already holds against its 12 (C1-3)', () => {
    const held = Array.from({ length: 10 }, (_, i) => png(`held${i}.png`));
    const fresh = [png('new1.png'), png('new2.png'), png('new3.png')];
    const { ok, refused } = batchFiles(fresh, { room: MAX_BATCH - held.length, taken: held });
    expect(ok.map((one) => one.name)).toEqual(['new1.png', 'new2.png']);
    expect(refusalLines(refused)).toEqual(['Only 12 pictures at once — 1 left out.']);
  });

  it('gives a full tray no room at all, whatever the file', () => {
    const held = Array.from({ length: 12 }, (_, i) => png(`held${i}.png`));
    const { ok, refused } = batchFiles([png('one-more.png')], { room: 0, taken: held });
    expect(ok).toEqual([]);
    expect(refusalLines(refused)).toEqual(['Only 12 pictures at once — 1 left out.']);
  });

  it('keeps one row of a file twice dropped (C1-3)', () => {
    const one = { name: 'red.png', type: 'image/png', size: 900, lastModified: 7 };
    const { ok, refused } = batchFiles([one, { ...one }]);
    expect(ok).toEqual([one]);
    expect(refusalLines(refused)).toEqual(['red.png: Already in the list.']);
  });

  it('knows a file already in the tray, so a second drop of it adds no row', () => {
    const one = { name: 'red.png', type: 'image/png', size: 900, lastModified: 7 };
    const { ok, refused } = batchFiles([{ ...one }], { room: 11, taken: [one] });
    expect(ok).toEqual([]);
    expect(refusalLines(refused)).toEqual(['red.png: Already in the list.']);
  });

  it('is an empty answer for nothing at all', () => {
    expect(batchFiles([])).toEqual({ ok: [], refused: [] });
    expect(batchFiles(null)).toEqual({ ok: [], refused: [] });
  });

  it('says the same words for the message line', () => {
    expect(overflowMessage(3)).toBe('Only 12 pictures at once — 3 left out.');
    expect(noEmptyPanelMessage(1)).toBe('No empty panel for 1 background.');
    expect(noEmptyPanelMessage(4)).toBe('No empty panel for 4 backgrounds.');
  });
});

describe('batchPlan', () => {
  // Frames listed out of reading order on purpose: top row left, right; then the bottom one.
  const bottom = { id: 'p3', x: 0, y: 700, w: 1000, h: 600 };
  const topLeft = { id: 'p1', x: 0, y: 0, w: 500, h: 600 };
  const topRight = { id: 'p2', x: 500, y: 0, w: 500, h: 600 };
  const frames = [bottom, topRight, topLeft];
  const item = (name, kind) => ({ name, kind });

  it('puts characters in the panels in reading order, one each', () => {
    const items = [item('a', 'character'), item('b', 'character'), item('c', 'character')];
    const plan = batchPlan(items, frames);
    expect(plan).toHaveLength(3);
    expect(plan.map((p) => p.item)).toEqual(items);
    expect(plan.every((p, i) => p.item === items[i])).toBe(true);
    expect(plan.map((p) => p.kind)).toEqual(['character', 'character', 'character']);
    expect(plan.map((p) => p.frame.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('gives each background its own panel, in reading order', () => {
    const items = [item('x', 'background'), item('y', 'background')];
    const plan = batchPlan(items, frames);
    expect(plan.map((p) => p.frame.id)).toEqual(['p1', 'p2']);
  });

  it('never wraps a background onto a panel that already got one (C1-7)', () => {
    const one = [{ id: 'only', x: 0, y: 0, w: 500, h: 600 }];
    const two = batchPlan([item('a', 'background'), item('b', 'background')], one);
    expect(two.map((p) => p.frame && p.frame.id)).toEqual(['only', null]);
    expect(two.map((p) => p.leftOut)).toEqual([null, 'background']);

    const threeAgain = batchPlan([
      item('a', 'background'), item('b', 'background'), item('c', 'background'), item('d', 'background'),
    ], frames);
    expect(threeAgain.map((p) => p.frame && p.frame.id)).toEqual(['p1', 'p2', 'p3', null]);
    expect(threeAgain.map((p) => p.leftOut)).toEqual([null, null, null, 'background']);
    expect(noEmptyPanelMessage(threeAgain.filter((p) => p.leftOut).length)).toBe('No empty panel for 1 background.');
  });

  it('still fills the whole page when it has no panels at all', () => {
    const plan = batchPlan([item('a', 'background')], []);
    expect(plan[0].frame).toBe(null);
    expect(plan[0].leftOut).toBe(null);
  });

  it('takes ONE background on a page with no panels: the rest are left out (D1-4)', () => {
    const plan = batchPlan([item('a', 'background'), item('b', 'background'), item('c', 'background')], []);
    expect(plan.map((p) => p.frame)).toEqual([null, null, null]);
    expect(plan.map((p) => p.leftOut)).toEqual([null, 'background', 'background']);
    expect(noEmptyPanelMessage(plan.filter((p) => p.leftOut).length)).toBe('No empty panel for 2 backgrounds.');
  });

  it('gives the backgrounds only the panels nothing covers yet (D1-4)', () => {
    // The first two panels already show a picture over the whole panel.
    const cover = (frame, name) => ({ type: 'image', name, x: frame.x, y: frame.y, w: frame.w, h: frame.h });
    const covered = [cover(topLeft, 'one'), cover(topRight, 'two')];
    const empty = emptyPanelFrames(frames, covered);
    expect(empty.map((f) => f.id)).toEqual(['p3']);

    const plan = batchPlan(
      [item('bg1', 'background'), item('bg2', 'background')],
      frames,
      { backgroundFrames: empty },
    );
    expect(plan.map((p) => p.frame && p.frame.id)).toEqual(['p3', null]);
    expect(plan.map((p) => p.leftOut)).toEqual([null, 'background']);
  });

  it('counts a frame as empty again when the picture over it is not an image (D1-4)', () => {
    const colour = { type: 'panelColour', x: topLeft.x, y: topLeft.y, w: topLeft.w, h: topLeft.h };
    expect(emptyPanelFrames([topLeft], [colour]).map((f) => f.id)).toEqual(['p1']);
    // A picture a couple of pixels off the frame still covers it (the kit's ±1).
    const nearly = { type: 'image', x: topLeft.x + 1, y: topLeft.y - 1, w: topLeft.w, h: topLeft.h };
    expect(emptyPanelFrames([topLeft], [nearly])).toEqual([]);
  });

  it('3 characters and 2 backgrounds on a 3-panel page: characters fill panels 1-3, backgrounds panels 1-2', () => {
    const items = [
      item('h1', 'character'), item('bg1', 'background'), item('h2', 'character'),
      item('bg2', 'background'), item('h3', 'character'),
    ];
    const plan = batchPlan(items, frames);
    const byName = Object.fromEntries(plan.map((p) => [p.item.name, p.frame.id]));
    expect(byName).toEqual({ h1: 'p1', h2: 'p2', h3: 'p3', bg1: 'p1', bg2: 'p2' });
  });

  it('puts objects in the one working frame the caller picked (C1-8)', () => {
    const items = [item('o1', 'object'), item('o2', 'object')];
    // A layout-only frame: its id is null, so only the frame itself names it.
    const working = { id: null, x: 500, y: 0, w: 500, h: 600 };
    const chosen = batchPlan(items, frames, { objectFrame: working });
    expect(chosen.map((p) => p.frame)).toEqual([working, working]);
    const plain = batchPlan(items, frames);
    for (const p of plain) expect(frames.map((f) => f.id)).toContain(p.frame.id);
  });

  it('is an empty plan for no pictures', () => {
    expect(batchPlan([], frames)).toEqual([]);
  });
});

/**
 * D1-1: closing the tray, or a row that fails, may free ONLY the bytes that
 * press wrote — picture bytes are shared by hash by every comic, My cast and
 * every saved comic. These run against the real picture store (fake-indexeddb)
 * and the real guards, so the question the app asks is the one asked here.
 */
describe('a press takes back only its own pictures (D1-1)', () => {
  /** A real 20×20 PNG (the store's own tests use the same one). */
  const PNG = new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAAAGElEQVR4nGOYRQFgGNU8qnlU86jmgdUMAIFM0f8MM3lOAAAAAElFTkSuQmCC',
      'base64',
    ),
  );
  let assets = null;
  let comics = null;

  /** A picture of its own: one byte changed is a different hash, same type. */
  function picture(seed) {
    const bytes = new Uint8Array(PNG);
    bytes[bytes.length - 6] = seed;
    return new Blob([bytes], { type: 'image/png' });
  }

  /** A comic with no pages of its own: only its asset list matters here. */
  function comicWith(hashes) {
    const comic = createComic('Other comic', 'tall');
    for (const hash of hashes) comic.assets[hash] = { hash, mime: 'image/png', width: 20, height: 20 };
    return comic;
  }

  beforeAll(async () => {
    assets = await AssetStore.open();
    comics = new ComicStore(assets.db, { requests: null });
  });

  afterEach(() => {
    setCastSource(null);
  });

  it('stores a picture and notes it, then frees it when the press stops', async () => {
    const ledger = pressLedger();
    const blob = picture(11);
    const entry = await storePicture(assets, blob, { width: 20, height: 20 }, ledger);
    expect(entry.hash).toBe(await hashBlob(blob));
    expect(ledger.list()).toEqual([entry.hash]);
    expect(await assets.has(entry.hash)).toBe(true);

    const gone = await freePressPictures(assets, ledger.list(), {
      store: comics,
      comics: [comicWith([])],
    });
    expect(gone).toEqual([entry.hash]);
    expect(await assets.has(entry.hash)).toBe(false);
  });

  it('never notes bytes the store already had, and never frees them', async () => {
    const blob = picture(12);
    // Someone else's picture, already in the store (another comic's, say).
    const first = await assets.put(blob, { width: 20, height: 20 });

    const ledger = pressLedger();
    const entry = await storePicture(assets, blob, { width: 20, height: 20 }, ledger);
    expect(entry.hash).toBe(first.hash);
    expect(ledger.list()).toEqual([]);

    const gone = await freePressPictures(assets, ledger.list(), { store: comics, comics: [comicWith([])] });
    expect(gone).toEqual([]);
    expect(await assets.has(first.hash)).toBe(true);
  });

  it('leaves a picture another saved comic shows', async () => {
    const ledger = pressLedger();
    const entry = await storePicture(assets, picture(13), { width: 20, height: 20 }, ledger);
    // Comic A shows the very same picture: this press must not take its bytes.
    await comics.save(comicWith([entry.hash]));

    const gone = await freePressPictures(assets, ledger.list(), {
      store: comics,
      comics: [comicWith([])],
    });
    expect(gone).toEqual([]);
    expect(await assets.has(entry.hash)).toBe(true);
  });

  it('leaves a picture My cast holds', async () => {
    const ledger = pressLedger();
    const entry = await storePicture(assets, picture(14), { width: 20, height: 20 }, ledger);
    const cast = new CastStore(assets.db, { assets });
    await cast.put({ castId: 'cast_hill', kind: 'background', name: 'Hill', hash: entry.hash, width: 20, height: 20 });
    setCastSource(cast);

    const gone = await freePressPictures(assets, ledger.list(), {
      store: comics,
      comics: [comicWith([])],
    });
    expect(gone).toEqual([]);
    expect(await assets.has(entry.hash)).toBe(true);
  });

  it('leaves a picture a page of the comic being used shows', async () => {
    const ledger = pressLedger();
    const entry = await storePicture(assets, picture(15), { width: 20, height: 20 }, ledger);
    const open = comicWith([]);
    open.pages[0].objects.push({
      id: 'obj_1', type: 'image', assetHash: entry.hash, x: 0, y: 0, w: 20, h: 20, panelId: null,
    });
    const gone = await freePressPictures(assets, ledger.list(), { store: comics, comics: [open] });
    expect(gone).toEqual([]);
    expect(await assets.has(entry.hash)).toBe(true);
  });

  it('keeps a background an earlier press of the same tray committed', async () => {
    // Press one: the background goes on the page, so its bytes are the comic's.
    const first = pressLedger();
    const kept = await storePicture(assets, picture(16), { width: 20, height: 20 }, first);
    first.clear(); // the transaction committed

    // Press two: another row, then Close while it works.
    const second = pressLedger();
    const written = await storePicture(assets, picture(17), { width: 20, height: 20 }, second);
    expect(second.list()).toEqual([written.hash]);

    const gone = await freePressPictures(assets, second.list(), {
      store: comics,
      comics: [comicWith([])],
    });
    expect(gone).toEqual([written.hash]);
    expect(await assets.has(kept.hash)).toBe(true);
  });

  it('frees only the bytes a marked step wrote, not the whole press', async () => {
    const ledger = pressLedger();
    const first = await storePicture(assets, picture(18), { width: 20, height: 20 }, ledger);
    const mark = ledger.mark();
    const second = await storePicture(assets, picture(19), { width: 20, height: 20 }, ledger);
    expect(ledger.since(mark)).toEqual([second.hash]);

    const gone = await freePressPictures(assets, ledger.since(mark), {
      store: comics,
      comics: [comicWith([])],
    });
    expect(gone).toEqual([second.hash]);
    ledger.forget(gone);
    expect(ledger.list()).toEqual([first.hash]);
    expect(await assets.has(first.hash)).toBe(true);
  });

  it('says nothing and does nothing without bytes to free', async () => {
    expect(await freePressPictures(assets, [], {})).toEqual([]);
    expect(await freePressPictures(null, ['abc'], {})).toEqual([]);
    expect(pressLedger().list()).toEqual([]);
  });
});

// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * 🎭 My cast, after the Polish of the final check (piece "castai"):
 *
 *   - a kind with nothing in it is not drawn, so the cards a child came for are
 *     not buried under "No backgrounds saved yet." three times over;
 *   - when nothing at all is saved there is one friendly line, and it names the
 *     sticker step's own button ("🌟 Keep as my sticker") and where the sticker
 *     then shows up ("🌟 My stickers");
 *   - a card's "Use" is the first button of the row and the bigger one, and
 *     "🗑️ Put in the bin" keeps a finger's 44 px;
 *   - the 30-day line is the bin's own line ("Only things in the bin are
 *     deleted after 30 days.") and it is not on the screen while the bin is
 *     empty;
 *   - the "⬇️ More below" line the short screens need is a helper this file can
 *     be asked about directly (moreBelow).
 *
 * The dialog is the real one, opened through its tool, on the real cast store
 * (fake-indexeddb) and the in-memory picture store from ./helpers.js.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { createCastItem } from '../../src/format/cast.js';
import { registry } from '../../src/core/registry.js';
import { moreBelow } from '../../src/packages/mychars/castTab.js';
import { memoryAssets } from './helpers.js';
import '../../src/packages/mychars/index.js';

/** A hash that is always 64 hex letters. */
const H = (n) => String(n).padStart(2, '0').repeat(32);

let castStore;
let assets;
let assetRows;

async function clear(db, name) {
  await new Promise((resolve, reject) => {
    const t = db.transaction(name, 'readwrite');
    t.objectStore(name).clear();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

beforeAll(async () => {
  globalThis.indexedDB = new IDBFactory();
  const rows = memoryAssets();
  assetRows = rows;
  assets = {
    get: (hash) => rows.get(hash),
    has: (hash) => rows.has(hash),
    put: (blob, size) => rows.put(blob, size),
    delete: (hash) => rows.delete(hash),
    keys: () => rows.keys(),
    url: vi.fn(async (hash) => `blob:cast/${hash}`),
    release: vi.fn((hash) => hash),
  };
  castStore = await CastStore.open();
});

beforeEach(async () => {
  await clear(castStore.db, 'cast');
  assetRows.rows.clear();
  globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
});

afterEach(() => {
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
  while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
});

const panel = () => document.querySelector('#mychars-panel');
const tabs = () => [...document.querySelectorAll('dialog.mychars-dialog .mychars-tab')];
/** Open 🧺 My stuff on a fresh comic, on the 🎭 My cast tab. */
function openCast() {
  const editor = new Editor({ comic: createComic('test'), assets });
  registry.get('mychars').activate(editor);
  tabs().find((b) => b.textContent.includes('🎭 My cast')).click();
  return editor;
}

/** A saved item in My cast, made the way the store holds it. */
async function saved({ kind = 'character', name = 'Zap', hash, poses } = {}) {
  const list = poses || [{ name: 'standing', hash: H(1) }];
  const map = kind === 'character'
    ? Object.fromEntries(list.map((pose) => [pose.hash, { mime: 'image/png', width: 2, height: 2 }]))
    : { [hash]: { mime: 'image/png', width: 2, height: 2 } };
  const item = createCastItem({ kind, name, poses: kind === 'character' ? list : undefined, hash, assets: map });
  await castStore.put(item);
  return item;
}

/** The headings the tab draws, in order. */
const headings = () => [...panel().querySelectorAll('h3')].map((h) => h.textContent);

describe('which sections of 🎭 My cast are drawn', () => {
  it('draws only the kinds that have something in them', async () => {
    await saved({ kind: 'character', name: 'Zap' });
    openCast();
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));
    expect(headings()).toEqual(['Characters']);
    // The three empty kinds are gone, words and all.
    for (const words of ['Objects', 'Backgrounds', '🌟 Stickers', 'No objects saved yet.', 'No backgrounds saved yet.', 'No stickers saved yet.']) {
      expect(panel().textContent, words).not.toContain(words);
    }
  });

  it('keeps the tab\'s own order when more than one kind has something', async () => {
    await saved({ kind: 'sticker', name: 'gold star', hash: H(5) });
    await saved({ kind: 'background', name: 'the yard', hash: H(3) });
    await saved({ kind: 'character', name: 'Zap' });
    openCast();
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(3));
    expect(headings()).toEqual(['Characters', 'Backgrounds', '🌟 Stickers']);
    // The empty kind is the only one left out.
    expect(panel().textContent).not.toContain('Objects');
    expect(panel().textContent).not.toContain('No objects saved yet.');
  });

  it('says one friendly line, naming the sticker button, when nothing is saved', async () => {
    openCast();
    await vi.waitFor(() => expect(panel().textContent).toContain('Nothing saved yet'));
    expect(headings()).toEqual([]);
    const line = [...panel().querySelectorAll('.mychars-empty')]
      .find((node) => node.textContent.includes('Nothing saved yet'));
    // The exact button of the sticker step, and where the sticker then shows up.
    expect(line.textContent).toContain('🌟 Keep as my sticker');
    expect(line.textContent).toContain('🌟 My stickers');
    // The characters, objects and backgrounds still have their own button.
    expect(line.textContent).toContain('🎭 Save to My cast');
  });
});

describe('the buttons of a 🎭 My cast card', () => {
  it('puts Use first, and makes it the card\'s bigger button', async () => {
    await saved({ kind: 'object', name: 'red car', hash: H(2) });
    openCast();
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));
    const row = panel().querySelector('.mychars-card .mychars-row');
    const buttons = [...row.querySelectorAll('button')];
    expect(buttons.map((b) => b.textContent)).toEqual(['Use', '🗑️ Put in the bin']);
    // The main button is marked as such, and the dialog's own stylesheet sizes
    // it above the bin: taller, and the whole width of the card's row.
    expect(buttons[0].classList.contains('cast-use')).toBe(true);
    expect(buttons[1].classList.contains('cast-bin')).toBe(true);
    const css = [...document.head.querySelectorAll('style')].map((s) => s.textContent).join('\n');
    expect(css).toMatch(/\.mychars-card \.cast-use \{[^}]*min-height: 52px/);
    expect(css).toMatch(/\.mychars-card \.cast-bin \{[^}]*min-height: 44px/);
  });
});

describe('the 30-day line of 🎭 My cast', () => {
  const hint = () => [...panel().querySelectorAll('.mychars-cast-bin .mychars-tip')]
    .find((node) => /30 days/.test(node.textContent));

  it('says only things in the bin are deleted, and is not there while the bin is empty', async () => {
    await saved({ kind: 'object', name: 'red car', hash: H(2) });
    openCast();
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));
    await vi.waitFor(() => expect(panel().textContent).toContain('The bin is empty.'));
    expect(hint().textContent).toBe('Only things in the bin are deleted after 30 days.');
    // An empty bin says it is empty, and says nothing about deleting.
    expect(hint().hidden).toBe(true);
  });

  it('comes back with the thing that was put in the bin', async () => {
    const item = await saved({ kind: 'object', name: 'red car', hash: H(2) });
    openCast();
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));
    [...panel().querySelectorAll('.mychars-card button')].find((b) => b.textContent.includes('Put in the bin')).click();
    await vi.waitFor(async () => expect(await castStore.binList()).toHaveLength(1));
    expect(item.castId).toBeTruthy();
    await vi.waitFor(() => expect(hint().hidden).toBe(false));
    expect(hint().textContent).toBe('Only things in the bin are deleted after 30 days.');
  });
});

describe('the "More below" line of a short screen', () => {
  it('is true only while there is more of the box to read', () => {
    expect(moreBelow({ scrollTop: 0, clientHeight: 200, scrollHeight: 260 })).toBe(true);
    expect(moreBelow({ scrollTop: 60, clientHeight: 200, scrollHeight: 260 })).toBe(false);
    // A hair of rounding is not "more below".
    expect(moreBelow({ scrollTop: 0, clientHeight: 200, scrollHeight: 201 })).toBe(false);
    // A box that does not scroll, and no box at all.
    expect(moreBelow({ scrollTop: 0, clientHeight: 200, scrollHeight: 200 })).toBe(false);
    expect(moreBelow(null)).toBe(false);
  });

  it('is drawn under the panel, not inside it, so the edge cannot cut it', async () => {
    openCast();
    await vi.waitFor(() => expect(document.querySelector('dialog.mychars-dialog > .cast-more')).not.toBe(null));
    const line = document.querySelector('dialog.mychars-dialog > .cast-more');
    expect(panel().contains(line)).toBe(false);
    // Its room is kept even when there is nothing more to see, so saying
    // "more below" cannot make more of the tab appear.
    expect(line.textContent).toBe('');
  });
});

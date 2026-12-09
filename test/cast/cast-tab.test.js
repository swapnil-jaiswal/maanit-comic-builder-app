// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The 🎭 My cast tab of 🧺 My stuff, and the "🎭 Save to My cast" button on the
 * comic's own cards.
 *
 * The dialog is the real one (opened through its tool), on the real cast store
 * (fake-indexeddb). The picture store is the real one as well, apart from
 * url()/release(), which jsdom cannot do: those two are spies, so the test can
 * check that every thumbnail is given back.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAST_FULL_MESSAGE, CAST_LIMITS, CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { createCastItem } from '../../src/format/cast.js';
import { registry } from '../../src/core/registry.js';
import { memoryAssets, png } from './helpers.js';
import '../../src/packages/mychars/index.js';

/** A hash that is always 64 hex letters. */
const H = (n) => String(n).padStart(2, '0').repeat(32);

/** The cast store of this file, opened once: the dialog keeps its own. */
let castStore;
/**
 * The comic's picture store: the in-memory one from ./helpers.js, because a
 * jsdom Blob loses its type on the way through fake-indexeddb. url() and
 * release() are spies, so the test can check every thumbnail is given back.
 */
let assets;
/** The in-memory rows behind `assets`, cleared between tests. */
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
  // Set once and left in place: unstubbing between tests would take the
  // database away from the dialog, which keeps the store it opened first.
  globalThis.indexedDB = new IDBFactory();
  // One picture store for the whole file, for the same reason: the dialog's
  // store keeps the picture store it was opened with (a save asks it whether
  // its pictures are really there), so a fresh one per test would leave the
  // dialog asking a store the test's pictures were never put in.
  const rows = memoryAssets();
  assetRows = rows;
  assets = {
    get: (hash) => rows.get(hash),
    has: (hash) => rows.has(hash),
    put: (blob, size) => rows.put(blob, size),
    delete: (hash) => rows.delete(hash),
    keys: () => rows.keys(),
    // jsdom has no URL.createObjectURL: a made-up URL is enough to be released.
    url: vi.fn(async (hash) => `blob:cast/${hash}`),
    release: vi.fn((hash) => hash),
  };
  castStore = await CastStore.open();
});

beforeEach(async () => {
  await clear(castStore.db, 'cast');
  assetRows.rows.clear();
  assets.url.mockClear();
  assets.release.mockClear();
  globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
});

afterEach(() => {
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
  while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
});

/** The dialog, its body, and a tab by the words on it. */
const panel = () => document.querySelector('#mychars-panel');
const message = () => document.querySelector('.mychars-message');
const tabs = () => [...document.querySelectorAll('dialog.mychars-dialog .mychars-tab')];
const tab = (words) => tabs().find((b) => b.textContent.includes(words));
/** The 🎭 My cast tab, the first of the four. */
const castTab = () => tab('🎭 My cast');

/**
 * Open 🧺 My stuff on a fresh comic, and go to the tab named.
 * @param {{ tab?: string, comic?: object }} [options]
 * @returns {Editor}
 */
function open({ tab: wanted = '', cast = false, comic = createComic('test') } = {}) {
  const editor = new Editor({ comic, assets });
  registry.get('mychars').activate(editor);
  if (wanted) tab(wanted).click();
  if (cast) castTab().click();
  return editor;
}

function close() {
  const shut = [...document.querySelectorAll('dialog.mychars-dialog button')]
    .find((b) => b.textContent === '✖️ Close');
  if (shut) shut.click();
}

/** One picture in the shared store, noted in the comic. */
async function picture(comic, bytes = png({ note: `p${Math.random()}` })) {
  const entry = await assets.put(new Blob([bytes], { type: 'image/png' }), { width: 2, height: 3 });
  comic.assets[entry.hash] = entry;
  return entry.hash;
}

/** A saved item in My cast, made the way the store holds it. */
async function saved({ kind = 'character', name = 'Zap', poses, hash, bytes = 10 } = {}) {
  const list = poses || [{ name: 'standing', hash: H(1) }];
  const assetsMap = kind === 'character'
    ? Object.fromEntries(list.map((pose) => [pose.hash, { mime: 'image/png', width: bytes, height: bytes }]))
    : { [hash]: { mime: 'image/png', width: bytes, height: bytes } };
  const item = createCastItem({ kind, name, poses: kind === 'character' ? list : undefined, hash, assets: assetsMap });
  await castStore.put(item);
  return item;
}

/** The buttons of a card, by their words. */
const cardButtons = (words) => [...panel().querySelectorAll('button')].filter((b) => b.textContent.includes(words));

describe('the 🎭 My cast panel', () => {
  it('My cast is the first tab, and the dialog still opens on Characters', () => {
    open();
    // Four tabs, My cast first, and no button in the head any more.
    expect(tabs().map((b) => b.id)).toEqual([
      'mychars-tab-cast', 'mychars-tab-characters', 'mychars-tab-object', 'mychars-tab-background',
    ]);
    expect(castTab().textContent).toContain('🎭 My cast');
    for (const b of tabs()) {
      expect(b.getAttribute('role')).toBe('tab');
      expect(b.getAttribute('aria-controls')).toBe('mychars-panel');
    }
    expect(document.querySelector('#mychars-cast-button')).toBe(null);

    // First in order, not the default: the dialog opens where it always did.
    expect(document.querySelector('#mychars-tab-characters').getAttribute('aria-selected')).toBe('true');
    expect(panel().getAttribute('aria-labelledby')).toBe('mychars-tab-characters');

    // Choosing it is choosing a tab: aria-selected moves, the panel follows.
    castTab().click();
    expect(castTab().getAttribute('aria-selected')).toBe('true');
    expect(tabs().filter((b) => b.getAttribute('aria-selected') === 'true')).toHaveLength(1);
    expect(panel().getAttribute('aria-labelledby')).toBe('mychars-tab-cast');
    expect(panel().getAttribute('aria-label')).toBe(null);

    // And back again.
    tab('🧑‍🎨 Characters').click();
    expect(castTab().getAttribute('aria-selected')).toBe('false');
    expect(document.querySelector('#mychars-tab-characters').getAttribute('aria-selected')).toBe('true');
  });

  it('the keyboard walks all four tabs, and Home and End take the ends', () => {
    open();
    const dialog = document.querySelector('dialog.mychars-dialog');
    const selected = () => tabs().filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.id);
    const press = (key) => {
      const at = document.activeElement;
      at.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    };

    // The arrows walk the strip from wherever the open tab is, all the way round.
    document.querySelector('#mychars-tab-characters').focus();
    expect(selected()).toEqual(['mychars-tab-characters']);
    press('ArrowRight');
    expect(selected()).toEqual(['mychars-tab-object']);
    press('ArrowRight');
    expect(selected()).toEqual(['mychars-tab-background']);
    press('ArrowRight');
    expect(selected()).toEqual(['mychars-tab-cast']);
    press('ArrowRight');
    expect(selected()).toEqual(['mychars-tab-characters']);
    press('ArrowLeft');
    expect(selected()).toEqual(['mychars-tab-cast']);

    // Home and End are the ends of the strip, My cast and Backgrounds.
    press('End');
    expect(selected()).toEqual(['mychars-tab-background']);
    press('Home');
    expect(selected()).toEqual(['mychars-tab-cast']);

    // The key that moved the strip also moved the focus's tab: the open tab is
    // the one the keyboard lands on, as every tablist does.
    expect(document.querySelector('#mychars-tab-cast').getAttribute('aria-selected')).toBe('true');
    expect(dialog).not.toBe(null);
  });

  it('the tab leaves a tools slot', async () => {
    open({ cast: true });
    await vi.waitFor(() => expect(panel().querySelector('[data-cast-slot="tools"]')).not.toBe(null));
    // The slot is the last thing in the tab: wave 3 puts its buttons there.
    expect(panel().lastElementChild.getAttribute('data-cast-slot')).toBe('tools');
    expect(panel().textContent).toContain('Saved here, on this device');
  });

  it('says so when nothing is saved yet', async () => {
    open({ cast: true });
    // The 🌿 bin under the tools has an empty line of its own ("The bin is
    // empty."), so this waits for the cast's own line, not just any empty one.
    const castEmpty = () => [...panel().querySelectorAll('.mychars-empty')]
      .find((node) => node.textContent.includes('Nothing saved yet'));
    await vi.waitFor(() => expect(castEmpty()).toBeDefined());
    expect(castEmpty().textContent).toContain('Nothing saved yet');
  });

  it('draws a card per kind, oldest sections in one order', async () => {
    await saved({ name: 'Zap' });
    await saved({ kind: 'object', name: 'red car', hash: H(2) });
    await saved({ kind: 'background', name: 'the yard', hash: H(3) });
    await saved({ kind: 'sticker', name: 'gold star', hash: H(5) });
    open({ cast: true });
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(4));
    const headings = [...panel().querySelectorAll('h3')].map((h) => h.textContent);
    expect(headings).toEqual(['Characters', 'Objects', 'Backgrounds', '🌟 Stickers']);
    expect(panel().textContent).toContain('Zap');
    expect(panel().textContent).toContain('red car');
    expect(panel().textContent).toContain('gold star');
    expect(cardButtons('Use')).toHaveLength(4);
    expect(cardButtons('🗑️ Put in the bin')).toHaveLength(4);
  });

  it('thumbnails are released when the tab is closed', async () => {
    const item = await saved({ name: 'Zap', poses: [{ name: 'standing', hash: H(4) }] });
    open({ cast: true });
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));
    expect(assets.url).toHaveBeenCalledWith(item.poses[0].hash);
    expect(assets.release).not.toHaveBeenCalledWith(item.poses[0].hash);

    close();
    expect(assets.release).toHaveBeenCalledWith(item.poses[0].hash);
    expect(document.querySelector('dialog.mychars-dialog')).toBe(null);
  });

  it('Put in the bin moves the card out of the list', async () => {
    const item = await saved({ name: 'Zap' });
    open({ cast: true });
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));

    cardButtons('🗑️ Put in the bin')[0].click();
    await vi.waitFor(async () => expect(await castStore.binList()).toHaveLength(1));
    const binned = await castStore.binList();
    expect(binned[0].castId).toBe(item.castId);
    expect(await castStore.list()).toHaveLength(0);
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(0));
    expect(message().textContent).toContain('in the bin');
  });

  it('Use places the item and closes the dialog', async () => {
    const item = await saved({ name: 'Zap', poses: [{ name: 'standing', hash: H(5) }] });
    const editor = open({ cast: true });
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(1));

    cardButtons('Use')[0].click();
    await vi.waitFor(() => expect(document.querySelector('dialog.mychars-dialog')).toBe(null));
    const copy = editor.comic.characters.find((c) => c.castId === item.castId);
    expect(copy).toBeDefined();
    expect(editor.currentPage.objects).toHaveLength(1);
    expect(editor.currentPage.objects[0].characterId).toBe(copy.id);
  });
});

describe('🎭 Save to My cast on the comic cards', () => {
  /** A comic with a picture character, an object and a background of its own. */
  async function comicWithEverything() {
    const comic = createComic('test');
    const standing = await picture(comic);
    comic.characters.push({
      id: 'char_1', name: 'Zap', style: 'picture', parts: {}, colors: {}, poses: [{ name: 'standing', hash: standing }],
    });
    const car = await picture(comic);
    comic.assets[car] = { ...comic.assets[car], shelf: 'object', label: 'red car', shelvedAt: '2026-12-08T10:00:00.000Z' };
    const yard = await picture(comic);
    comic.assets[yard] = { ...comic.assets[yard], shelf: 'background', label: '', shelvedAt: '2026-12-08T11:00:00.000Z' };
    return { comic, standing, car, yard };
  }

  it('each comic card has a Save to My cast button', async () => {
    const { comic } = await comicWithEverything();
    open({ tab: '🧑‍🎨 Characters', comic });
    await vi.waitFor(() => expect(cardButtons('🎭 Save to My cast')).toHaveLength(1));

    tab('📦 Objects').click();
    await vi.waitFor(() => expect(cardButtons('🎭 Save to My cast')).toHaveLength(1));
    tab('🏞️ Backgrounds').click();
    await vi.waitFor(() => expect(cardButtons('🎭 Save to My cast')).toHaveLength(1));
  });

  it('pressing Save to My cast stores the item', async () => {
    const { comic } = await comicWithEverything();
    open({ tab: '🧑‍🎨 Characters', comic });
    await vi.waitFor(() => expect(cardButtons('🎭 Save to My cast')).toHaveLength(1));

    cardButtons('🎭 Save to My cast')[0].click();
    await vi.waitFor(async () => expect(await castStore.list()).toHaveLength(1));
    const [kept] = await castStore.list();
    expect(kept.kind).toBe('character');
    expect(kept.name).toBe('Zap');
    expect(message().textContent).toContain('Zap is in My cast');
  });

  it('My cast is full shows the friendly message', async () => {
    const { comic } = await comicWithEverything();
    for (let i = 0; i < CAST_LIMITS.perKind; i += 1) {
      await saved({ name: `Filler ${i}`, poses: [{ name: 'standing', hash: H(i + 10) }] });
    }
    open({ tab: '🧑‍🎨 Characters', comic });
    await vi.waitFor(() => expect(cardButtons('🎭 Save to My cast')).toHaveLength(1));

    cardButtons('🎭 Save to My cast')[0].click();
    await vi.waitFor(() => expect(message().textContent).toBe(CAST_FULL_MESSAGE));
    expect(await castStore.list()).toHaveLength(CAST_LIMITS.perKind);
  });

  it('Update the saved one appears only when castDiffers', async () => {
    const { comic, standing } = await comicWithEverything();
    const item = await saved({ name: 'Zap', poses: [{ name: 'standing', hash: standing }] });
    // The copy in the comic came from My cast and has grown a pose in this comic.
    const jumping = await picture(comic);
    comic.characters[0].castId = item.castId;
    comic.characters[0].poses.push({ name: 'jumping', hash: jumping });

    open({ tab: '🧑‍🎨 Characters', comic });
    await vi.waitFor(() => expect(document.querySelector('[data-cast-update]')).not.toBe(null));
    expect(document.querySelector('[data-cast-update]').textContent).toContain('Update the saved one');

    // Pressing it adds the pose to the saved item, and the button goes away.
    document.querySelector('[data-cast-update]').click();
    await vi.waitFor(async () => expect((await castStore.get(item.castId)).poses).toHaveLength(2));
    await vi.waitFor(() => expect(document.querySelector('[data-cast-update]')).toBe(null));

    // A different character, whose saved item already has every pose: no button.
    comic.characters.push({
      id: 'char_2', name: 'Bo', style: 'picture', parts: {}, colors: {}, castId: item.castId,
      poses: [{ name: 'standing', hash: standing }],
    });
    close();
    open({ tab: '🧑‍🎨 Characters', comic });
    await vi.waitFor(() => expect(panel().querySelectorAll('.mychars-card')).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    // char_1 may still differ? It does not any more: the saved item took its pose.
    expect(document.querySelector('[data-cast-update]')).toBe(null);
  });
});

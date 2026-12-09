// @vitest-environment jsdom
/* global document, Event -- this test runs in jsdom */
/**
 * 🌟 My stickers, the library's fourth tab (piece "wire", point 3).
 *
 * The child's own stickers live in 🎭 My cast. The tab lists them with their own
 * pictures, searches them by name, says plainly when there are none, places one
 * as a picture sticker (one undo step) and closes — and the 🕘 Recent row may
 * hold them too, by cast id, skipping any whose item has gone.
 *
 * My cast is the real store (fake-indexeddb); the art packs are stood in for,
 * because this tab is about the child's pictures, not the packs.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { createCastItem } from '../../src/format/cast.js';
import { openLibrary, setup } from '../../src/packages/stickers/index.js';

vi.mock('../../src/assets/packs.js', () => ({
  RECOLOUR_KEY: '#ff00ff',
  loadPack: async () => { throw new Error('no art packs in this test'); },
  findItem: async () => { throw new Error('not in the art pack'); },
  svgText: async () => '',
  recolour: (svg) => svg,
}));

const HASH = 'c'.repeat(64);
const OTHER = 'd'.repeat(64);

/** A picture store stand-in: hashes out, no bytes needed. */
function fakeAssets() {
  return {
    has: async () => true,
    get: async () => null,
    url: async (hash) => `blob:${hash}`,
    release: () => {},
  };
}

/** An editor with a page and a stand-in picture store. */
function makeEditor() {
  return new Editor({ comic: createComic('My stickers'), assets: fakeAssets() });
}

/** When the two kept stickers were saved: the second is a second newer. */
let savedAt = Date.UTC(2026, 11, 9, 10, 0, 0);

/** Keep one sticker in My cast, the way "🌟 Keep as my sticker" does. */
async function keep(name, hash = HASH) {
  savedAt += 1000;
  const store = await CastStore.open();
  return store.put(createCastItem({
    kind: 'sticker',
    name,
    hash,
    width: 400,
    height: 400,
    assets: { [hash]: { mime: 'image/png', width: 400, height: 400 } },
    now: savedAt,
  }));
}

/** The pop-up, once it is open and showing something (not "Loading…"). */
async function opened(editor, tab = 'mine') {
  // Each library builds its own pop-up; a test that opens it again starts clean.
  for (const old of document.querySelectorAll('.stickers-pop')) old.remove();
  setup(editor);
  openLibrary(editor, tab);
  await vi.waitFor(() => {
    const pop = document.querySelector('.stickers-pop');
    if (!pop || pop.hidden) throw new Error('library is not open');
    const message = pop.querySelector('.stickers-message');
    if (message && /Loading|Looking/.test(String(message.textContent))) throw new Error('library is still loading');
    if (!pop.querySelector('.stickers-grid button[data-item]') && !message) throw new Error('library is still loading');
  });
  return /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
}

beforeEach(() => {
  document.body.textContent = '';
  // One fresh database a test: the stickers another test kept are not here.
  globalThis.indexedDB = new IDBFactory();
  try {
    globalThis.localStorage.clear();
  } catch {
    // no storage in this environment: the recent row simply has nothing
  }
});

describe('the 🌟 My stickers tab', () => {
  it('is the fourth tab, in the row a child reads left to right', async () => {
    const editor = makeEditor();
    setup(editor);
    openLibrary(editor, 'blocks');
    const pop = /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
    const tops = [...pop.querySelectorAll('[role="tablist"] [role="tab"]')].filter((b) => b.dataset.lib);
    expect(tops.map((b) => b.dataset.lib)).toEqual(['style', 'blocks', 'shaded', 'mine']);
    expect(tops[3].textContent).toContain('🌟');
    expect(pop.querySelector('[role="tab"][data-lib="mine"]').getAttribute('aria-selected')).toBe('false');
  });

  it('says, in plain words, that no sticker has been kept yet', async () => {
    const editor = makeEditor();
    const pop = await opened(editor, 'mine');
    expect(pop.getAttribute('aria-label')).toBe('🌟 My stickers');
    const message = pop.querySelector('.stickers-message');
    expect(message.textContent).toBe('No stickers kept yet. Make one with ✨ Make with ChatGPT.');
  });

  it('lists the kept stickers with their own pictures, newest first', async () => {
    await keep('Rocket');
    await keep('Little cat', OTHER);
    const editor = makeEditor();
    const pop = await opened(editor, 'mine');

    const thumbs = [...pop.querySelectorAll('.stickers-grid button[data-cast]')];
    expect(thumbs).toHaveLength(2);
    expect(thumbs.map((b) => b.getAttribute('aria-label'))).toEqual(['Little cat', 'Rocket']);
    expect(thumbs[1].dataset.item).toBe(HASH);
    // The picture is the item's own picture, not a pack file.
    const img = /** @type {HTMLImageElement} */ (thumbs[1].querySelector('img'));
    expect(img.src).toContain(`blob:${HASH}`);
    // A picture keeps its own colours: the colour row stays away.
    expect(pop.querySelector('.stickers-colours').hidden).toBe(true);
  });

  it('places one as a picture sticker, one undo step, and closes', async () => {
    await keep('Rocket');
    const editor = makeEditor();
    const pop = await opened(editor, 'mine');

    pop.querySelector('button[data-cast]').click();
    await vi.waitFor(() => expect(pop.hidden).toBe(true));

    const object = editor.currentPage.objects[0];
    expect(object.type).toBe('sticker');
    expect(object.assetHash).toBe(HASH);
    expect(Math.max(object.w, object.h)).toBe(200);
    expect(editor.comic.assets[HASH]).toBeTruthy();
    expect(editor.comic.assets[HASH].shelf).toBeUndefined();
    expect(editor.stack.done).toHaveLength(1);
    editor.stack.undo();
    expect(editor.currentPage.objects).toHaveLength(0);
  });

  it('finds a kept sticker by its name in the search box', async () => {
    await keep('Rocket');
    const editor = makeEditor();
    const pop = await opened(editor, 'blocks');
    const box = /** @type {HTMLInputElement} */ (pop.querySelector('input.stickers-search'));
    box.value = 'rock';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => {
      const found = pop.querySelector('.stickers-grid button[data-cast]');
      if (!found) throw new Error('not found yet');
      expect(found.getAttribute('aria-label')).toBe('Rocket');
    });
  });

  it('leaves a binned sticker out of the tab', async () => {
    const kept = await keep('Rocket');
    const store = await CastStore.open();
    await store.bin(kept.castId);
    const editor = makeEditor();
    const pop = await opened(editor, 'mine');
    expect(pop.querySelector('.stickers-message').textContent)
      .toBe('No stickers kept yet. Make one with ✨ Make with ChatGPT.');
  });
});

describe('the 🕘 Recent row', () => {
  it('keeps a placed picture sticker by its cast id, and skips it once it is gone', async () => {
    const kept = await keep('Rocket');
    const editor = makeEditor();
    let pop = await opened(editor, 'mine');
    pop.querySelector('button[data-cast]').click();
    await vi.waitFor(() => expect(pop.hidden).toBe(true));

    // Opened again: the row holds the sticker just placed.
    pop = await opened(editor, 'blocks');
    const recent = pop.querySelector('.stickers-recent');
    expect(recent.hidden).toBe(false);
    const again = await vi.waitFor(() => {
      const button = recent.querySelector('button[data-cast]');
      if (!button) throw new Error('not in the row yet');
      return /** @type {HTMLElement} */ (button);
    });
    expect(again.dataset.cast).toBe(kept.castId);

    // The item goes into My cast's bin: the row no longer offers it.
    const store = await CastStore.open();
    await store.bin(kept.castId);
    pop.remove();
    pop = await opened(editor, 'blocks');
    await vi.waitFor(() => {
      expect(pop.querySelector('.stickers-recent').hidden).toBe(true);
    });
  });
});

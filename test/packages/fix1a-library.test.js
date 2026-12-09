// @vitest-environment jsdom
/* global document, Blob -- this test runs in jsdom */
/**
 * PR 46's review findings on the sticker library (piece "fix1a").
 *
 * Each test names the symptom a reviewer saw, not the line they prescribed:
 * the ⭐ door must still be called "Add a sticker" for the protected spec, a
 * tab with no groups must take its group row away, a chip left over from
 * another tab must do nothing at all, a picture URL that arrives after the
 * library closed must be given back, a picture that is no longer on the device
 * must be refused, and a picture too big to decode must be refused before it
 * is decoded.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { openLibrary, setup } from '../../src/packages/stickers/index.js';
import { placePictureSticker } from '../../src/packages/stickers/pictureSticker.js';
import { makeStickerFromPicture } from '../../src/packages/stickers/makeSticker.js';

/** A pack index off disk, as the loader would have parsed it. */
function packOf(id) {
  return JSON.parse(readFileSync(`public/packs/${id}/pack.json`, 'utf8'));
}

// The art is not what these tests are about: the loader hands back a pack
// index from globalThis and the SVGs are one recolourable square.
vi.mock('../../src/assets/packs.js', () => ({
  RECOLOUR_KEY: '#ff00ff',
  loadPack: async (id) => {
    const pack = globalThis.__PACKS[id];
    if (!pack) throw new Error(`Art pack "${id}" is missing.`);
    return pack;
  },
  findItem: async () => {
    throw new Error('not used here');
  },
  svgText: async () => '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#ff00ff"/></svg>',
  recolour: (svg, colour) => (colour ? svg.split('#ff00ff').join(colour) : svg),
}));

const HASH = 'e'.repeat(64);

/** A picture store stand-in: a URL is handed out when the test says so. */
function fakeAssets(overrides = {}) {
  return {
    has: async () => true,
    get: async () => null,
    url: async (hash) => `blob:${hash}`,
    release: () => {},
    ...overrides,
  };
}

/** An editor with a fresh page and a stand-in picture store. */
function makeEditor(assets = fakeAssets()) {
  return new Editor({ comic: createComic('Fix 1a'), assets });
}

/** Keep one sticker in My cast, the way "🌟 Keep as my sticker" does. */
async function keep(name = 'Rocket', hash = HASH) {
  const store = await CastStore.open();
  return store.put(createCastItem({
    kind: 'sticker',
    name,
    hash,
    width: 400,
    height: 400,
    assets: { [hash]: { mime: 'image/png', width: 400, height: 400 } },
    now: Date.UTC(2026, 11, 9, 10, 0, 0),
  }));
}

/** The pop-up, once it is open and showing a grid (not a message). */
async function opened(editor, tab = 'blocks') {
  for (const old of document.querySelectorAll('.stickers-pop')) old.remove();
  setup(editor);
  openLibrary(editor, tab);
  await vi.waitFor(() => {
    const pop = document.querySelector('.stickers-pop');
    if (!pop || pop.hidden) throw new Error('library is not open');
    if (!pop.querySelector('.stickers-grid button[data-item]')) throw new Error('library is still loading');
  });
  return /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
}

/** The message line the body shows instead of a grid, or ''. */
function messageOf(pop) {
  const message = pop.querySelector('.stickers-message');
  return message ? String(message.textContent) : '';
}

/**
 * A JPEG header only: the bytes a size check reads, with no picture data. Its
 * start-of-frame says how big the photo claims to be, which is all the pre-
 * decode size limit needs.
 */
function jpegHeader(width, height) {
  return Uint8Array.from([
    0xff, 0xd8, // start of image
    0xff, 0xc0, 0x00, 0x11, 0x08, // start of frame, length 17, 8 bits a channel
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ]);
}

beforeEach(() => {
  globalThis.__PACKS = {
    'blocky-basic': packOf('blocky-basic'),
    'blockworld-stickers': packOf('blockworld-stickers'),
  };
  document.body.textContent = '';
  globalThis.indexedDB = new IDBFactory();
  try {
    globalThis.localStorage.clear();
  } catch {
    // no storage here: the 🕘 Recent row simply holds nothing
  }
});

describe('the name of the library, as a screen reader says it', () => {
  it('is "Add a sticker" from ⭐, and 🧊 keeps its own name', async () => {
    const editor = makeEditor();
    const star = await opened(editor, 'style');
    expect(star.getAttribute('role')).toBe('dialog');
    // e2e/characters-blockworld.spec.js (protected) waits for exactly this.
    expect(star.getAttribute('aria-label')).toBe('Add a sticker');

    const block = await opened(editor, 'blocks');
    // e2e/bw-stickers.spec.js (protected) waits for exactly this.
    expect(block.getAttribute('aria-label')).toBe('🧊 Block stickers');
  });
});

describe('a tab that has no groups', () => {
  it('takes the group row away instead of keeping the last tab’s chips', async () => {
    const editor = makeEditor();
    const pop = await opened(editor, 'blocks');
    expect(pop.querySelectorAll('button[role="tab"][data-tag]').length).toBeGreaterThan(0);

    /** @type {HTMLElement} */ (pop.querySelector('[role="tab"][data-lib="style"]')).click();
    await vi.waitFor(() => {
      const thumb = pop.querySelector('.stickers-grid button[data-item]');
      if (!thumb) throw new Error('the art style grid is not up yet');
    });

    // ⭐ is one list: no chips of the block groups are left behind.
    expect(pop.querySelectorAll('button[role="tab"][data-tag]')).toHaveLength(0);
  });

  it('does nothing at all when a chip left over from another tab is pressed', async () => {
    const editor = makeEditor();
    const pop = await opened(editor, 'blocks');
    const stale = /** @type {HTMLButtonElement} */ (pop.querySelector('button[role="tab"][data-tag]'));

    /** @type {HTMLElement} */ (pop.querySelector('[role="tab"][data-lib="style"]')).click();
    await vi.waitFor(() => {
      const thumb = pop.querySelector('.stickers-grid button[data-item]');
      if (!thumb) throw new Error('the art style grid is not up yet');
    });

    // The chip may still be held by the browser (a queued tap): pressing it
    // must not put the library back into "Loading stickers…" for ever.
    stale.click();
    await vi.waitFor(() => {
      if (messageOf(pop)) throw new Error(`the library now says "${messageOf(pop)}"`);
      if (!pop.querySelector('.stickers-grid button[data-item]')) throw new Error('the grid went away');
    });
  });
});

describe('a thumbnail asked for after the library closed', () => {
  it('gives the picture URL back instead of keeping it', async () => {
    await keep();
    /** @type {(value: string) => void} */
    let answer = () => {};
    /** @type {string[]} */
    const released = [];
    const assets = fakeAssets({
      // The store is slow: the URL arrives after the child has closed the
      // library, which used to leave the object URL alive for the session.
      url: () => new Promise((resolve) => { answer = resolve; }),
      release: (hash) => released.push(hash),
    });
    const editor = makeEditor(assets);
    const pop = await opened(editor, 'mine');

    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-close')).click();
    expect(pop.hidden).toBe(true);

    answer(`blob:${HASH}`);
    await vi.waitFor(() => {
      if (!released.includes(HASH)) throw new Error('the late picture was kept');
    });
    // Nothing was painted into a closed library either.
    expect(pop.querySelector('img[src^="blob:"]')).toBe(null);
  });
});

describe('a picture sticker whose picture is gone', () => {
  it('is refused with a child’s line, and nothing is added', async () => {
    const editor = makeEditor(fakeAssets({ get: async () => null, has: async () => false }));
    await expect(placePictureSticker(editor, {
      hash: HASH, mime: 'image/png', width: 400, height: 400, name: 'Rocket',
    })).rejects.toThrow('That picture is missing, so it cannot be put on the page.');
    expect(editor.currentPage.objects).toHaveLength(0);
    expect(Object.keys(editor.comic.assets || {})).toHaveLength(0);
    expect(editor.stack.done).toHaveLength(0);
  });
});

describe('a picture too big to decode', () => {
  it('is refused before the decoder is asked for it', async () => {
    const decode = vi.fn(async () => { throw new Error('the decoder was asked for a 81-megapixel photo'); });
    const real = globalThis.createImageBitmap;
    globalThis.createImageBitmap = decode;
    try {
      const photo = new Blob([jpegHeader(9000, 9000)], { type: 'image/jpeg' });
      await expect(makeStickerFromPicture(photo))
        .rejects.toThrow('That picture has too many pixels for this laptop. Try a smaller photo.');
      expect(decode).not.toHaveBeenCalled();
    } finally {
      globalThis.createImageBitmap = real;
    }
  });
});

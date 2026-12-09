// @vitest-environment jsdom
/* global document -- this test runs in jsdom */
/**
 * 🕘 Recent after the packs gave their items a colour (fix round for PR 49,
 * piece "colours").
 *
 * The row is kept in localStorage as a small copy of what a tap needs, and a
 * row saved before this change has no `colour` on the item. Placing or painting
 * from such a row must read the item out of the loaded pack again — by pack id
 * and item id — so a cat from Recent looks and lands exactly like a cat from the
 * grid. A pack that is gone keeps the copy the row saved.
 *
 * repaintTints repaints the Recent thumbnails as it repaints the grid: the
 * item's own colour under Original, the chosen tint otherwise.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { openLibrary, setup as setupLibrary } from '../../src/packages/stickers/index.js';

function packOf(id) {
  return JSON.parse(readFileSync(`public/packs/${id}/pack.json`, 'utf8'));
}

const SHADED = packOf('shaded-stickers');
const FOX_ITEM = SHADED.items.find((item) => item.id === 'shaded-fox');
if (!FOX_ITEM) throw new Error('"shaded-fox" is not in the 3-D pack');
const FOX = FOX_ITEM.colour;
const BLUE = '#2f6fdf';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#ff00ff"/></svg>';
const RECENT_KEY = 'comic-studio-stickers-recent';

vi.mock('../../src/assets/packs.js', () => ({
  RECOLOUR_KEY: '#ff00ff',
  loadPack: async (id) => {
    const pack = globalThis.__PACKS[id];
    if (!pack) throw new Error(`Art pack "${id}" is missing.`);
    return pack;
  },
  findItem: async (ref) => {
    const [packId, itemId] = String(ref).split('/');
    const pack = globalThis.__PACKS[packId];
    const item = pack && pack.items.find((i) => i.id === itemId);
    if (!item) throw new Error(`"${ref}" is not in the art pack.`);
    return { pack, item };
  },
  svgText: async () => SVG,
  recolour: (svg, colour) => (colour ? svg.split('#ff00ff').join(colour) : svg),
}));

/**
 * The 3-D pack's fox as a 🕘 Recent row saved it BEFORE this change: the pack
 * had no colour field then, so the saved copy carries none of it.
 */
const OLD_FOX = {
  id: 'shaded-fox',
  kind: 'sticker',
  file: 'shaded-fox.svg',
  width: FOX_ITEM.width,
  height: FOX_ITEM.height,
  tags: ['shaded', 'animals'],
  recolourable: true,
};

/** Save a row the way an older version of the library wrote it. */
function saveOldRecent(entries) {
  globalThis.localStorage.setItem(RECENT_KEY, JSON.stringify(entries));
}

function makeEditor() {
  document.body.textContent = '';
  return new Editor({ comic: createComic('Sticker recent') });
}

/** The library, open on one tab with something on show. */
async function opened(editor, tab, ready) {
  const stop = setupLibrary(editor);
  openLibrary(editor, tab);
  await vi.waitFor(() => ready(/** @type {HTMLElement} */ (document.querySelector('.stickers-pop'))));
  return {
    pop: /** @type {HTMLElement} */ (document.querySelector('.stickers-pop')),
    stop,
  };
}

/** The 🕘 Recent row's pictures, with the colour painted into each. */
function recentColours(pop) {
  return [...pop.querySelectorAll('.stickers-recent-row button[data-item] img')].map((img) => {
    const src = /** @type {HTMLImageElement} */ (img).src;
    return src.startsWith('data:') ? decodeURIComponent(src) : src;
  });
}

/** The one picture of a 🕘 Recent row, or null while there is none. */
function recentImage(pop) {
  return /** @type {HTMLImageElement | null} */ (pop.querySelector('.stickers-recent-row button[data-item] img'));
}

/** The colour swatch of the library's row, by the colour it paints. */
function librarySwatch(pop, colour) {
  return /** @type {HTMLButtonElement} */ (pop.querySelector(`.stickers-colour[aria-label="Colour ${colour}"]`));
}

/** The "Original colour" chip of the library's colour row. */
function originalChip(pop) {
  return /** @type {HTMLButtonElement} */ ([...pop.querySelectorAll('.stickers-colour')].find((b) => /Original/.test(b.textContent || '')));
}

beforeEach(() => {
  globalThis.__PACKS = { 'shaded-stickers': SHADED, 'blockworld-stickers': packOf('blockworld-stickers') };
  document.body.textContent = '';
  try {
    globalThis.localStorage.clear();
  } catch {
    // no storage here: each test writes its own row anyway
  }
});

afterEach(() => {
  document.body.textContent = '';
});

describe('a 🕘 Recent row saved before the packs had colours', () => {
  it('paints the item as the pack has it now, in its own colour', async () => {
    saveOldRecent([{ packId: 'shaded-stickers', item: OLD_FOX, name: 'Fox' }]);
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'shaded', (view) => {
      if (!recentImage(view)) throw new Error('no recent row yet');
    });

    // The saved copy has no colour at all; the pack's fox does, and that is
    // what the row shows — not the colour the art has always drawn.
    expect(OLD_FOX.colour).toBe(undefined);
    await vi.waitFor(() => {
      expect(recentColours(pop).some((src) => src.includes(FOX))).toBe(true);
    });
    stop();
  });

  it('places the item as the pack has it now: a fox from Recent is the fox from the grid', async () => {
    saveOldRecent([{ packId: 'shaded-stickers', item: OLD_FOX, name: 'Fox' }]);
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'shaded', (view) => {
      if (!view.querySelector('.stickers-recent-row button[data-item]')) throw new Error('no recent row yet');
    });

    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-recent-row button[data-item]')).click();
    const placed = editor.currentPage.objects[0];
    expect(placed.assetRef).toBe('shaded-stickers/shaded-fox');
    // The pack's colour, read off the loaded pack by pack id and item id.
    expect(placed.tint).toBe(FOX);
    stop();
  });

  it('keeps the copy it saved when the pack is gone', async () => {
    saveOldRecent([{
      packId: 'ghost-pack',
      item: { id: 'ghost-1', kind: 'sticker', file: 'ghost-1.svg', width: 100, height: 100, tags: ['ghosts'], recolourable: true },
      name: 'Ghost',
    }]);
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'blocks', (view) => {
      if (!view.querySelector('.stickers-recent-row button[data-item]')) throw new Error('no recent row yet');
    });

    // Nothing was thrown away because the pack could not be read: the row is
    // there, and a tap still places what it saved.
    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-recent-row button[data-item]')).click();
    const placed = editor.currentPage.objects[0];
    expect(placed.assetRef).toBe('ghost-pack/ghost-1');
    stop();
  });
});

describe('the colour row repaints 🕘 Recent too', () => {
  it('paints the recent picture in the colour picked, and its own colour under Original', async () => {
    saveOldRecent([{ packId: 'shaded-stickers', item: OLD_FOX, name: 'Fox' }]);
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'shaded', (view) => {
      if (!view.querySelector('.stickers-recent-row button[data-item] img')) throw new Error('no recent row yet');
    });
    await vi.waitFor(() => {
      expect(recentColours(pop).every((src) => src.includes(FOX))).toBe(true);
    });

    librarySwatch(pop, BLUE).click();
    await vi.waitFor(() => {
      expect(recentColours(pop).every((src) => src.includes('#2f6fdf'))).toBe(true);
    });

    // Original is the item's own colour again — the pack's, not the raw art.
    originalChip(pop).click();
    await vi.waitFor(() => {
      expect(recentColours(pop).every((src) => src.includes(FOX))).toBe(true);
    });
    // And what a tap then places is in the colour the picture showed.
    librarySwatch(pop, '#43a047').click();
    await vi.waitFor(() => {
      expect(recentColours(pop).every((src) => src.includes('#43a047'))).toBe(true);
    });
    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-recent-row button[data-item]')).click();
    expect(editor.currentPage.objects[0].tint).toBe('#43a047');
    stop();
  });
});

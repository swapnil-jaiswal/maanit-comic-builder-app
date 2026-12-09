// @vitest-environment jsdom
/* global document -- this test runs in jsdom */
/**
 * "↩️ Original" in a sticker's colour row, on the stickers that were placed
 * before the packs gave their items a colour (fix round for PR 49, piece
 * "colours").
 *
 * Such a sticker has no tint at all and draws in its own colour already: the
 * row must show Original as pressed and a press must change nothing — no
 * recolour, and not even an undo step for a press that did nothing. A sticker
 * that carries a tint (the child picked a colour, or a new placement stored the
 * item's own) still goes back to the item's own colour in one step.
 *
 * The art is not what this test is about: the pack loader hands the real 3-D
 * pack index over and every SVG is one recolourable square.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { setup as setupCharacters, itemColour } from '../../src/packages/characters/index.js';

/** A pack index off disk, as the loader would have parsed it. */
function packOf(id) {
  return JSON.parse(readFileSync(`public/packs/${id}/pack.json`, 'utf8'));
}

const SHADED = packOf('shaded-stickers');

/** One item of the real 3-D pack, by id. */
function shadedItem(id) {
  const found = SHADED.items.find((item) => item.id === id);
  if (!found) throw new Error(`"${id}" is not in the 3-D pack`);
  return found;
}

const FOX = shadedItem('shaded-fox').colour;
const BLUE = '#2f6fdf';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#ff00ff"/></svg>';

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

/** A comic with one sticker on the page, and the editor holding it. */
function withSticker(patch) {
  const comic = createComic('Sticker colours');
  comic.pages[0].objects.push({
    id: 'sticker-1',
    type: 'sticker',
    assetRef: 'shaded-stickers/shaded-fox',
    x: 100, y: 100, w: 200, h: 200,
    ...patch,
  });
  return new Editor({ comic });
}

/** The tools panel's "Sticker colour" bar, once it is up. */
async function stickerBar(editor) {
  editor.select(['sticker-1']);
  await vi.waitFor(() => {
    if (!document.querySelector('.characters-pop[aria-label="Sticker colour"]')) throw new Error('no colour bar yet');
  });
  return /** @type {HTMLElement} */ (document.querySelector('.characters-pop[aria-label="Sticker colour"]'));
}

/** The bar's "Original" button, as rebuilt after the last change. */
function barOriginal() {
  const bar = /** @type {HTMLElement} */ (document.querySelector('.characters-pop[aria-label="Sticker colour"]'));
  return [...bar.querySelectorAll('button')].find((b) => /Original/.test(b.textContent || ''));
}

/** The bar's swatch for one colour. */
function barSwatch(colour) {
  return /** @type {HTMLButtonElement} */ (document.querySelector(`.characters-pop .characters-tint[aria-label="Colour ${colour}"]`));
}

/** How many undo steps the comic has taken. */
function undoDepth(editor) {
  return editor.stack.done.length;
}

beforeEach(() => {
  globalThis.__PACKS = { 'shaded-stickers': SHADED };
  document.body.textContent = '';
});

afterEach(() => {
  document.body.textContent = '';
});

describe('a sticker placed before the packs had a colour of their own', () => {
  it('shows Original as pressed, and a press on it changes nothing', async () => {
    const editor = withSticker({ tint: null });
    const stop = setupCharacters(editor);
    await stickerBar(editor);

    // Untinted art draws its own colour already: Original is where it is.
    expect(editor.currentPage.objects[0].tint).toBe(null);
    expect(/** @type {HTMLButtonElement} */ (barOriginal()).getAttribute('aria-pressed')).toBe('true');

    const before = undoDepth(editor);
    /** @type {HTMLButtonElement} */ (barOriginal()).click();
    await Promise.resolve();

    // Nothing was recoloured, and no undo step was left behind for the press.
    expect(editor.currentPage.objects[0].tint).toBe(null);
    expect(undoDepth(editor)).toBe(before);
    expect(/** @type {HTMLButtonElement} */ (barOriginal()).getAttribute('aria-pressed')).toBe('true');
    stop();
  });

  it("still takes a colour, and Original brings the item's own colour back", async () => {
    const editor = withSticker({ tint: null });
    const stop = setupCharacters(editor);
    await stickerBar(editor);
    expect(itemColour(shadedItem('shaded-fox'))).toBe(FOX);

    // A sticker with no tint of its own still recolours when a colour is picked.
    barSwatch(BLUE).click();
    expect(editor.currentPage.objects[0].tint).toBe(BLUE);
    await vi.waitFor(() => {
      expect(/** @type {HTMLButtonElement} */ (barOriginal()).getAttribute('aria-pressed')).toBe('false');
    });

    // A sticker that carries another tint does go back to its own colour.
    /** @type {HTMLButtonElement} */ (barOriginal()).click();
    expect(editor.currentPage.objects[0].tint).toBe(FOX);
    await vi.waitFor(() => {
      expect(/** @type {HTMLButtonElement} */ (barOriginal()).getAttribute('aria-pressed')).toBe('true');
    });
    stop();
  });
});

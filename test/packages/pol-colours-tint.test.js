// @vitest-environment jsdom
/* global document -- this test runs in jsdom */
/**
 * The natural colour of a 3-D sticker (piece "colours").
 *
 * The pack gives every 3-D item its own colour. A sticker placed now is stored
 * with that colour as its tint, so it draws, exports and shows in its own
 * colour; "Original colour" in the library and "↩️ Original" in the tools panel
 * both mean it. A sticker placed before this change has no tint, and keeps the
 * colour it has always shown, untouched.
 *
 * The art is not what this test is about: the pack loader hands the real pack
 * index over and every SVG is one recolourable square.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { openLibrary, setup as setupLibrary } from '../../src/packages/stickers/index.js';
import { setup as setupCharacters, itemColour, stickerColour } from '../../src/packages/characters/index.js';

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
const CAT = shadedItem('shaded-cat').colour;
const BLUE = '#2f6fdf';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#ff00ff"/></svg>';

// The 3-D pack's real items, and one recolourable square for their art — in the
// gallery, in the selection bar and in the 🕘 Recent row alike.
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

/** A fresh editor with an empty page. */
function makeEditor() {
  const editor = new Editor({ comic: createComic('Sticker colours') });
  document.body.textContent = '';
  return editor;
}

/** The library, open on the 3-D pack with its animals on show. */
async function openShaded(editor) {
  openLibrary(editor, 'shaded');
  await vi.waitFor(() => {
    const pop = document.querySelector('.stickers-pop');
    if (!pop || pop.hidden) throw new Error('library is not open');
    if (!pop.querySelector('.stickers-grid button[data-item]')) throw new Error('no grid yet');
  });
  return /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
}

/** A thumbnail of the grid on show, by its pack item id. */
function thumb(pop, itemId) {
  return /** @type {HTMLImageElement} */ (pop.querySelector(`.stickers-grid button[data-item="${itemId}"] img`));
}

/** The "Original colour" chip of the library's colour row. */
function originalChip(pop) {
  return [...pop.querySelectorAll('.stickers-colour')].find((b) => /Original/.test(b.textContent || ''));
}

/** The colour swatch of the library's row, by the colour it paints. */
function librarySwatch(pop, colour) {
  return /** @type {HTMLButtonElement} */ (pop.querySelector(`.stickers-colour[aria-label="Colour ${colour}"]`));
}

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
  const editor = new Editor({ comic });
  return editor;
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
  const bar = document.querySelector('.characters-pop[aria-label="Sticker colour"]');
  return [.../** @type {HTMLElement} */ (bar).querySelectorAll('button')].find((b) => /Original/.test(b.textContent || ''));
}

/** The bar's swatch for one colour. */
function barSwatch(colour) {
  return /** @type {HTMLButtonElement} */ (document.querySelector(`.characters-pop .characters-tint[aria-label="Colour ${colour}"]`));
}

/** Every line of a stylesheet that marks the chosen thing. */
function chosenLines(css) {
  return css.split('\n').filter((line) => /aria-pressed='true'/.test(line)).map((line) => line.trim());
}

beforeEach(() => {
  globalThis.__PACKS = {
    'blocky-basic': packOf('blocky-basic'),
    'cartoon-basic': packOf('cartoon-basic'),
    'blockworld-stickers': packOf('blockworld-stickers'),
    'shaded-stickers': SHADED,
  };
  document.body.textContent = '';
});

afterEach(() => {
  document.body.textContent = '';
});

describe('a new 3-D sticker', () => {
  it('lands in the colour its own item carries, and its thumbnail shows it', async () => {
    const editor = makeEditor();
    const stop = setupLibrary(editor);
    const pop = await openShaded(editor);

    // The animals are on show first: a grey cat, an orange fox.
    await vi.waitFor(() => {
      expect(thumb(pop, 'shaded-fox').src).toContain(encodeURIComponent(FOX));
      expect(thumb(pop, 'shaded-cat').src).toContain(encodeURIComponent(CAT));
    });
    expect(FOX).not.toBe(CAT);

    // "Original colour" is the one chosen before the child touches the row.
    expect(originalChip(pop).getAttribute('aria-pressed')).toBe('true');

    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-grid button[data-item="shaded-fox"]')).click();
    const object = editor.currentPage.objects[0];
    expect(object.assetRef).toBe('shaded-stickers/shaded-fox');
    // The colour is stored as the placed sticker's tint, so it draws and
    // exports in it — the same field a colour the child picks would use.
    expect(object.tint).toBe(FOX);
    stop();
  });

  it('takes the colour the child picks instead, and "Original colour" brings its own back', async () => {
    const editor = makeEditor();
    const stop = setupLibrary(editor);
    let pop = await openShaded(editor);

    librarySwatch(pop, BLUE).click();
    expect(librarySwatch(pop, BLUE).getAttribute('aria-pressed')).toBe('true');
    expect(originalChip(pop).getAttribute('aria-pressed')).toBe('false');

    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-grid button[data-item="shaded-fox"]')).click();
    expect(editor.currentPage.objects[0].tint).toBe(BLUE);

    // Back in the library: Original colour again, and the next sticker is its
    // own colour once more (a chip the child pressed is not remembered).
    pop = await openShaded(editor);
    expect(originalChip(pop).getAttribute('aria-pressed')).toBe('true');
    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-grid button[data-item="shaded-cat"]')).click();
    expect(editor.currentPage.objects[1].tint).toBe(CAT);
    stop();
  });
});

describe('a 3-D sticker placed before this change', () => {
  it('keeps the colour it shows today, because nothing rewrites it', () => {
    // Untinted art has always drawn this colour (the recolour key swapped for
    // it), and the pack's new field is never used in its place.
    expect(stickerColour('shaded-stickers/shaded-fox', null)).toBe('#e53935');
    expect(stickerColour('shaded-stickers/shaded-fox', null)).not.toBe(FOX);

    // The same in the art itself: no tint, no colour change.
    const recolour = (svg, colour) => (colour ? svg.split('#ff00ff').join(colour) : svg);
    expect(recolour(SVG, stickerColour('shaded-stickers/shaded-fox', null))).toContain('#e53935');

    // And the pack's colour arrives only as a tint: an object without one is
    // drawn exactly as before, and selecting it changes nothing.
    const editor = withSticker({ tint: null });
    const stop = setupCharacters(editor);
    editor.select(['sticker-1']);
    expect(editor.currentPage.objects[0].tint).toBe(null);
    stop();
  });

  it('shows Original as its colour, and puts the item\'s own colour back when pressed', async () => {
    const editor = withSticker({ tint: null });
    const stop = setupCharacters(editor);

    // Nothing to change yet: an untinted sticker draws today's colour as it is.
    await stickerBar(editor);
    expect(editor.currentPage.objects[0].tint).toBe(null);

    // A child who presses a colour still recolours it, as before.
    barSwatch(BLUE).click();
    expect(editor.currentPage.objects[0].tint).toBe(BLUE);

    // Pressing Original puts the sticker's own colour on it, not a cleared
    // tint: the pack's colour is what "original" means now.
    /** @type {HTMLButtonElement} */ (barOriginal()).click();
    expect(editor.currentPage.objects[0].tint).toBe(FOX);
    expect(/** @type {HTMLButtonElement} */ (barOriginal()).getAttribute('aria-pressed')).toBe('true');
    stop();
  });
});

describe('the tools panel and the library', () => {
  it('agree on the sticker\'s colour, button for button', async () => {
    const editor = withSticker({ tint: FOX });
    const stop = setupCharacters(editor);
    await stickerBar(editor);

    // A new sticker: its own colour is what the tools panel marks as Original.
    expect(/** @type {HTMLButtonElement} */ (barOriginal()).getAttribute('aria-pressed')).toBe('true');
    expect(barSwatch(FOX)).toBe(null); // the pack's colours are not in the eight, and need not be

    // Undo goes back to the sticker's own colour in one step, named "colour".
    barSwatch(BLUE).click();
    expect(editor.currentPage.objects[0].tint).toBe(BLUE);
    editor.stack.undo();
    expect(editor.currentPage.objects[0].tint).toBe(FOX);
    stop();
  });

  it('marks the chosen colour with one plain yellow, in both rows', async () => {
    const editor = withSticker({ tint: null });
    const stop = setupCharacters(editor);
    await stickerBar(editor);

    // The tools panel's own stylesheet, as it is injected.
    const panelCss = [...document.querySelectorAll('style')]
      .map((style) => style.textContent || '')
      .find((text) => text.includes('.characters-tint'));
    expect(panelCss).toBeTruthy();
    const libraryCss = readFileSync('src/packages/stickers/stickers.css', 'utf8');

    const panelChosen = chosenLines(/** @type {string} */ (panelCss)).filter((line) => line.includes('.characters-tint'));
    const libraryChosen = chosenLines(libraryCss).filter((line) => line.includes('.stickers-colour'));
    expect(panelChosen).toHaveLength(1);
    expect(libraryChosen).toHaveLength(1);

    // One mark: the plain yellow a pressed tools button shows, from app.css.
    expect(panelChosen[0]).toContain('var(--selected)');
    expect(libraryChosen[0]).toContain('var(--selected)');
    // No heavy black frame is left on either row.
    expect(panelChosen[0]).not.toContain('#1d1d1d');
    expect(libraryChosen[0]).not.toContain('#1d1d1d');
    // The "Original colour" chip takes that yellow as its background, the way
    // every pressed tools button does: no rule of its own to frame it.
    expect(libraryCss).not.toMatch(/\.stickers-colour\[aria-pressed='true'\]/);
    expect(readFileSync('src/ui/app.css', 'utf8')).toContain('--selected: #ffe9a8');

    // Both rows say which one is chosen in the same way, to a screen reader too.
    expect(barOriginal()?.getAttribute('aria-pressed')).toBe('true');
    stop();
  });
});

describe('the pack colour itself', () => {
  it('is read off the item, and only when it is a plain #rrggbb', () => {
    expect(itemColour(shadedItem('shaded-fox'))).toBe(FOX);
    // Art with no colour of its own, and a value that is not a colour, both
    // come back as "no colour": nothing is spliced into the art.
    expect(itemColour({ id: 'x', recolourable: true })).toBe(null);
    expect(itemColour({ id: 'x', colour: 'orange' })).toBe(null);
    expect(itemColour({ id: 'x', colour: '#ff00ff</script>' })).toBe(null);
    expect(itemColour(null)).toBe(null);
  });
});

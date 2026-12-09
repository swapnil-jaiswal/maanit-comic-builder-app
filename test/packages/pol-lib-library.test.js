// @vitest-environment jsdom
/* global document, Event -- this test runs in jsdom */
/**
 * The sticker library's own polish (piece "library"): the words at the top of
 * the card follow the tab while the dialog keeps the name of the tile that
 * opened it, the search view says how many stickers it found and hides the
 * rows that do not describe them, a chosen colour shows on the recolourable
 * thumbnails, and the empty 🌟 My stickers tab offers a real button.
 *
 * Driven the way a child drives it: through the registered tool, with the real
 * pack indexes served to the real loader, and every add read back off the
 * editor's page. My cast is the real store (fake-indexeddb).
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { openLibrary, setup } from '../../src/packages/stickers/index.js';

/** A pack index off disk, as the loader would have parsed it. */
function packOf(id) {
  return JSON.parse(readFileSync(`public/packs/${id}/pack.json`, 'utf8'));
}

const BLOCKWORLD = packOf('blockworld-stickers');
const CARTOON = packOf('cartoon-basic');
const BLOCKY = packOf('blocky-basic');

/** The 3-D pack's own recolourable shape, as the other piece draws it. */
const SHADED = {
  formatVersion: 1,
  id: 'shaded-stickers',
  name: '3D stickers',
  style: 'any',
  licence: { id: 'CC0-1.0', author: 'Comic Studio contributors' },
  items: [
    { id: 'fox', kind: 'sticker', file: 'fox.svg', width: 120, height: 100, tags: ['shaded', 'animals'], recolourable: true, label: 'Fox' },
    { id: 'cat-cub', kind: 'sticker', file: 'cat-cub.svg', width: 90, height: 140, tags: ['shaded', 'animals'], recolourable: true, label: 'Cat cub' },
  ],
};

// The art is not what this test is about: one recolourable square whose key
// (<rect fill="#ff00ff">) is swapped for the colour asked for, exactly as the
// real helper does.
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
  svgText: async () => '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#ff00ff"/></svg>',
  recolour: (svg, colour) => (colour ? svg.split('#ff00ff').join(colour) : svg),
}));

/** A fresh editor with an empty page. */
function makeEditor() {
  return new Editor({ comic: createComic('Sticker library polish') });
}

/** The pop-up, once it is open and showing something (not "Loading…"). */
async function opened(editor, tab = 'blocks') {
  for (const old of document.querySelectorAll('.stickers-pop')) old.remove();
  const stop = setup(editor);
  openLibrary(editor, tab);
  await vi.waitFor(() => {
    const pop = document.querySelector('.stickers-pop');
    if (!pop || pop.hidden) throw new Error('library is not open');
    const message = pop.querySelector('.stickers-message');
    if (message && /Loading|Looking/.test(String(message.textContent))) throw new Error('library is still loading');
    if (!pop.querySelector('.stickers-grid button[data-item]') && !message) throw new Error('library is still loading');
  });
  return { pop: /** @type {HTMLElement} */ (document.querySelector('.stickers-pop')), stop };
}

/** The top tab with this id. */
function topTab(pop, id) {
  return /** @type {HTMLElement} */ (pop.querySelector(`[role="tab"][data-lib="${id}"]`));
}

/** Type in the search box the way a child does. */
function searchFor(pop, text) {
  const box = /** @type {HTMLInputElement} */ (pop.querySelector('input.stickers-search'));
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  return box;
}

/** The line above the grid that counts what a search found. */
function foundLine(pop) {
  return /** @type {HTMLElement} */ (pop.querySelector('.stickers-found'));
}

/** The Clear button beside the search box. */
function clearButton(pop) {
  return /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-clear'));
}

/** The recolourable pictures of the grid on show, with the colour in each. */
function thumbColours(pop) {
  return [...pop.querySelectorAll('.stickers-grid button[data-item] img')].map((img) => {
    const src = /** @type {HTMLImageElement} */ (img).src;
    return src.startsWith('data:') ? decodeURIComponent(src) : src;
  });
}

beforeEach(() => {
  globalThis.__PACKS = {
    'blocky-basic': BLOCKY,
    'cartoon-basic': CARTOON,
    'modern-basic': packOf('modern-basic'),
    'blockworld-basic': packOf('blockworld-basic'),
    'blockworld-stickers': BLOCKWORLD,
    'shaded-stickers': SHADED,
  };
  document.body.textContent = '';
  globalThis.indexedDB = new IDBFactory();
  try {
    globalThis.localStorage.clear();
  } catch {
    // no storage in this environment: the recent row simply has nothing
  }
  for (const b of document.querySelectorAll('.stickers-pop')) b.remove();
});

describe('the words at the top of the card', () => {
  it('follow the tab, while the dialog keeps the name of the tile that opened it', async () => {
    const editor = makeEditor();
    const stop = setup(editor);
    registry.get('block-stickers').activate();
    const pop = /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
    await vi.waitFor(() => {
      if (!pop.querySelector('.stickers-grid button[data-item]')) throw new Error('still loading');
    });

    const heading = () => /** @type {HTMLElement} */ (pop.querySelector('.stickers-head strong')).textContent;
    // 🧊 is the door, so that is the name the protected specs look the dialog
    // up by — and the words at the top say the same while 🧊 is showing.
    expect(pop.getAttribute('aria-label')).toBe('🧊 Block stickers');
    expect(heading()).toBe('🧊 Block stickers');

    topTab(pop, 'style').click();
    await vi.waitFor(() => expect(heading()).toBe('⭐ Stickers'));
    topTab(pop, 'shaded').click();
    await vi.waitFor(() => expect(heading()).toBe('🧸 3D stickers'));
    topTab(pop, 'mine').click();
    await vi.waitFor(() => expect(heading()).toBe('🌟 My stickers'));

    // The accessible name never moved: it is the tile the child pressed.
    expect(pop.getAttribute('aria-label')).toBe('🧊 Block stickers');
    stop();

    // From the ⭐ tile the same rule holds, with that tile's own words.
    const again = await opened(editor, 'style');
    expect(again.pop.getAttribute('aria-label')).toBe('Add a sticker');
    expect(/** @type {HTMLElement} */ (again.pop.querySelector('.stickers-head strong')).textContent).toBe('⭐ Stickers');
    again.stop();
  });

  it('gives every top tab the name it has always announced', async () => {
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'blocks');
    // Shortened words on a phone are painted only: the accessible name of each
    // door is the one the row has always had.
    const names = [...pop.querySelectorAll('.stickers-top [role="tab"]')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['⭐ Stickers', '🧊 Blocks', '🧸 3D', '🌟 My stickers']);
    stop();
  });
});

describe('the search view', () => {
  it('says how many stickers it found, and hides the rows that do not describe them', async () => {
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'blocks');

    // Place one sticker, so there is a 🕘 Recent row to hide as well.
    const first = /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-grid button[data-item]'));
    first.click();
    stop();
    const again = await opened(editor, 'blocks');
    const panel = again.pop;
    await vi.waitFor(() => expect(/** @type {HTMLElement} */ (panel.querySelector('.stickers-recent')).hidden).toBe(false));
    expect(/** @type {HTMLElement} */ (panel.querySelector('.stickers-tabs')).hidden).toBe(false);

    searchFor(panel, 'cat');
    await vi.waitFor(() => expect(foundLine(panel).hidden).toBe(false));
    const found = panel.querySelectorAll('.stickers-grid button[data-item]').length;
    expect(found).toBeGreaterThan(0);
    // The line counts what is really on screen, and names the words typed.
    expect(foundLine(panel).textContent).toBe(`${found} sticker${found === 1 ? '' : 's'} found for “cat”`);
    // The chips and the Recent row belong to a tab, not to a search.
    expect(/** @type {HTMLElement} */ (panel.querySelector('.stickers-tabs')).hidden).toBe(true);
    expect(/** @type {HTMLElement} */ (panel.querySelector('.stickers-recent')).hidden).toBe(true);
    // Clear is a real button, not a hairline cross.
    expect(clearButton(panel).hidden).toBe(false);
    again.stop();
  });

  it('says plainly when nothing matches, with no count line over an empty grid', async () => {
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'blocks');

    searchFor(pop, 'zzzz');
    await vi.waitFor(() => {
      const message = pop.querySelector('.stickers-message');
      if (!message) throw new Error('no message yet');
      expect(message.textContent).toBe('No stickers found for “zzzz”.');
    });
    expect(foundLine(pop).hidden).toBe(true);
    stop();
  });

  it('Clear puts the child back on the tab and group they were on', async () => {
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'shaded');
    // Land on a group that is not the first one, then search from there.
    /** @type {HTMLButtonElement} */ (pop.querySelector('button[role="tab"][data-tag="food"]')).click();
    await vi.waitFor(() => {
      expect(/** @type {HTMLElement} */ (pop.querySelector('button[role="tab"][data-tag="food"]')).getAttribute('aria-selected')).toBe('true');
    });

    searchFor(pop, 'fox');
    await vi.waitFor(() => expect(foundLine(pop).hidden).toBe(false));

    clearButton(pop).click();
    await vi.waitFor(() => expect(clearButton(pop).hidden).toBe(true));
    expect(/** @type {HTMLInputElement} */ (pop.querySelector('input.stickers-search')).value).toBe('');
    expect(foundLine(pop).hidden).toBe(true);
    // Back where they were: the 3-D tab, its Food group, its chips on show.
    expect(topTab(pop, 'shaded').getAttribute('aria-selected')).toBe('true');
    await vi.waitFor(() => {
      expect(/** @type {HTMLElement} */ (pop.querySelector('button[role="tab"][data-tag="food"]')).getAttribute('aria-selected')).toBe('true');
    });
    expect(/** @type {HTMLElement} */ (pop.querySelector('.stickers-tabs')).hidden).toBe(false);
    stop();
  });
});

describe('the colour row previews on the thumbnails', () => {
  it('paints the recolourable pictures in the colour picked, and Original in the pack colour', async () => {
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'shaded');
    await vi.waitFor(() => expect(thumbColours(pop).length).toBeGreaterThan(0));

    // Before any colour is picked: the pack's own colour, not the raw magenta.
    await vi.waitFor(() => {
      expect(thumbColours(pop).every((src) => src.includes('#e53935'))).toBe(true);
    });

    const blue = /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-colour[aria-label="Colour #2f6fdf"]'));
    blue.click();
    await vi.waitFor(() => {
      expect(thumbColours(pop).every((src) => src.includes('#2f6fdf'))).toBe(true);
    });

    // Original is the pack's colour again, on every one of them.
    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-colour')).click();
    await vi.waitFor(() => {
      expect(thumbColours(pop).every((src) => src.includes('#e53935'))).toBe(true);
    });

    // And what a tap places is the same colour the picture showed.
    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-colour[aria-label="Colour #43a047"]')).click();
    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-grid button[data-item="fox"]')).click();
    const placed = editor.currentPage.objects[0];
    expect(placed.assetRef).toBe('shaded-stickers/fox');
    expect(placed.tint).toBe('#43a047');
    stop();
  });
});

describe('🌟 My stickers with nothing kept yet', () => {
  it('offers a real button that opens ✨ Make with ChatGPT', async () => {
    const editor = makeEditor();
    // A stand-in for the ✨ tool, so this test is about what the library asks
    // for and not about the dialog another package draws.
    const calls = [];
    const cards = [];
    registry.register({
      id: 'ai-picture',
      label: 'Make with ChatGPT',
      group: 'add',
      activate: (on) => {
        calls.push(on === editor);
        const card = document.createElement('div');
        card.className = 'aipic-card';
        card.textContent = '⭐ A sticker one thing with a white edge';
        card.addEventListener('click', () => cards.push('A sticker'));
        document.body.append(card);
      },
    });

    const { pop, stop } = await opened(editor, 'mine');
    const words = /** @type {HTMLElement} */ (pop.querySelector('.stickers-message')).textContent;
    expect(words).toBe('No stickers kept yet. Make one with ✨ Make with ChatGPT.');

    const make = /** @type {HTMLButtonElement} */ ([...pop.querySelectorAll('button')].find((b) => /✨ Make a sticker/.test(b.textContent || '')));
    expect(make).toBeTruthy();
    make.click();

    // The library gets out of the way, the tool is opened on this editor, and
    // the sticker card is pressed for the child: the next thing on screen is
    // "What is your sticker?".
    expect(pop.hidden).toBe(true);
    expect(calls).toEqual([true]);
    expect(cards).toEqual(['A sticker']);
    stop();
  });
});

// @vitest-environment jsdom
/* global document, Event, KeyboardEvent -- this test runs in jsdom */
/**
 * The sticker library (piece "library").
 *
 * Both rail tiles — ⭐ Sticker and 🧊 Block stickers — open one picker, whose
 * top row says where the stickers come from. These tests drive it the way a
 * child does: through the registered tools and the real pack indexes, with the
 * adds read back off the editor's page.
 *
 * The art packs are read from the repo, so nothing here guesses a sticker id,
 * a group tag or a count. The 3-D pack is drawn by another piece: this test
 * brings its own stand-in, and checks that a missing pack is said plainly.
 */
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

const BLOCKY = packOf('blocky-basic');
const CARTOON = packOf('cartoon-basic');
const BLOCKWORLD = packOf('blockworld-stickers');

/** The 3-D pack as the other piece writes it: two tags, one recolourable. */
const SHADED = {
  formatVersion: 1,
  id: 'shaded-stickers',
  name: '3D stickers',
  style: 'any',
  licence: { id: 'CC0-1.0', author: 'Comic Studio contributors' },
  items: [
    { id: 'fox', kind: 'sticker', file: 'fox.svg', width: 120, height: 100, tags: ['shaded', 'animals'], recolourable: true, label: 'Fox' },
    { id: 'cat-cub', kind: 'sticker', file: 'cat-cub.svg', width: 90, height: 140, tags: ['shaded', 'animals'], recolourable: true, label: 'Cat cub' },
    { id: 'burger', kind: 'sticker', file: 'burger.svg', width: 100, height: 100, tags: ['shaded', 'food'], recolourable: true, label: 'Burger' },
    { id: 'cart', kind: 'sticker', file: 'cart.svg', width: 160, height: 120, tags: ['shaded', 'vehicles'], recolourable: true, label: 'Cart' },
    { id: 'moon-base', kind: 'sticker', file: 'moon-base.svg', width: 110, height: 110, tags: ['shaded', 'space'], recolourable: true, label: 'Moon base' },
    { id: 'sapling', kind: 'sticker', file: 'sapling.svg', width: 80, height: 120, tags: ['shaded', 'nature'], recolourable: true, label: 'Sapling' },
    { id: 'sparkle', kind: 'sticker', file: 'sparkle.svg', width: 100, height: 100, tags: ['shaded', 'effects'], recolourable: true, label: 'Sparkle' },
  ],
};

// The art is not what this test is about: the loader hands back the pack index
// from globalThis, and the SVGs are one recolourable square.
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

/** A fresh editor with an empty page, plus every add the library reports. */
function makeEditor() {
  const editor = new Editor({ comic: createComic('Sticker library') });
  /** @type {object[]} */
  const adds = [];
  document.addEventListener('block-sticker-added', (e) => adds.push(/** @type {CustomEvent} */ (e).detail));
  return { editor, adds };
}

/** The pop-up, once it is open and showing a grid. */
async function openOn(editor, tab) {
  openLibrary(editor, tab);
  await vi.waitFor(() => {
    const pop = document.querySelector('.stickers-pop');
    if (!pop || pop.hidden) throw new Error('library is not open');
    if (!pop.querySelector('.stickers-grid button[data-item]') && !pop.querySelector('.stickers-message')) {
      throw new Error('library is still loading');
    }
  });
  return /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
}

/** Wait for the grid to hold something, without a message in the way. */
async function gridReady(pop) {
  await vi.waitFor(() => {
    if (pop.querySelector('.stickers-message')) {
      const text = /** @type {HTMLElement} */ (pop.querySelector('.stickers-message')).textContent;
      if (/Loading|Looking/.test(String(text))) throw new Error('still loading');
    }
    if (!pop.querySelector('.stickers-grid button[data-item]')) throw new Error('no grid yet');
  });
  return [...pop.querySelectorAll('.stickers-grid button[data-item]')];
}

/** The top tab with this id. */
function topTab(pop, id) {
  return /** @type {HTMLElement} */ (pop.querySelector(`[role="tab"][data-lib="${id}"]`));
}

/** The group tab with this pack tag. */
function groupTab(pop, tag) {
  return /** @type {HTMLButtonElement} */ (pop.querySelector(`button[role="tab"][data-tag="${tag}"]`));
}

/** Type in the search box the way a child does. */
function searchFor(pop, text) {
  const box = /** @type {HTMLInputElement} */ (pop.querySelector('input.stickers-search'));
  box.value = text;
  box.dispatchEvent(new Event('input', { bubbles: true }));
  return box;
}

beforeEach(() => {
  globalThis.__PACKS = {
    'blocky-basic': BLOCKY,
    'cartoon-basic': CARTOON,
    'modern-basic': packOf('modern-basic'),
    'blockworld-basic': packOf('blockworld-basic'),
    'blockworld-stickers': BLOCKWORLD,
  };
  document.body.textContent = '';
});

describe('one library behind both tiles', () => {
  it('🧊 opens it on the six block groups, with the search box above them', async () => {
    const { editor } = makeEditor();
    setup(editor);
    registry.get('block-stickers').activate();
    const pop = await openOn(editor, 'blocks');

    expect(pop.getAttribute('role')).toBe('dialog');
    expect(pop.getAttribute('aria-label')).toBe('🧊 Block stickers');
    // Four ways in, in the order of the plan: ⭐, 🧊, 🧸, then 🌟 My stickers —
    // the child's own, kept in 🎭 My cast.
    const tops = [...pop.querySelectorAll('[role="tablist"] [role="tab"]')].filter((b) => b.dataset.lib);
    expect(tops.map((b) => b.dataset.lib)).toEqual(['style', 'blocks', 'shaded', 'mine']);
    expect(topTab(pop, 'blocks').getAttribute('aria-selected')).toBe('true');

    const search = /** @type {HTMLInputElement} */ (pop.querySelector('input.stickers-search'));
    expect(search).toBeTruthy();
    expect(search.placeholder).toBe('🔎 Find a sticker');

    // Every block sticker is still reachable: the six groups, by tag.
    const groups = [...pop.querySelectorAll('button[role="tab"][data-tag]')];
    expect(groups.map((b) => b.dataset.tag)).toEqual(['blocks', 'ores', 'tools', 'critters', 'food', 'effects']);
    await gridReady(pop);
  });

  it('⭐ opens it on the art style\'s stickers and places one by its own name', async () => {
    const { editor } = makeEditor();
    setup(editor);
    await openOn(editor, 'style');
    const pop = /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));

    // The ⭐ door is the tile called Sticker, so the dialog is named after what
    // it does — the name e2e/characters-blockworld.spec.js (protected) waits for.
    expect(pop.getAttribute('aria-label')).toBe('Add a sticker');
    expect(topTab(pop, 'style').getAttribute('aria-selected')).toBe('true');
    // No group row for the art style: it is one list.
    expect(pop.querySelector('button[role="tab"][data-tag]')).toBe(null);

    const thumbs = await gridReady(pop);
    const star = /** @type {HTMLButtonElement} */ (pop.querySelector('button[aria-label="star"]'));
    expect(star).toBeTruthy();
    expect(thumbs.length).toBeGreaterThan(1);

    star.click();
    const object = editor.currentPage.objects[0];
    expect(object.type).toBe('sticker');
    expect(object.assetRef).toBe('blocky-basic/star');
    // The picker gets out of the way so the child sees the sticker.
    expect(pop.hidden).toBe(true);
  });

  it('🧸 says so, plainly, while the 3-D pack is not there', async () => {
    const { editor } = makeEditor();
    setup(editor);
    const pop = await openOn(editor, 'style');
    topTab(pop, 'shaded').click();

    await vi.waitFor(() => {
      const message = pop.querySelector('.stickers-message');
      if (!message) throw new Error('no message yet');
      expect(message.textContent).toBe('These stickers could not load.');
    });
    // And the library is still usable: the other tabs still work.
    topTab(pop, 'blocks').click();
    await gridReady(pop);
  });
});

describe('the 3-D pack', () => {
  beforeEach(() => {
    globalThis.__PACKS['shaded-stickers'] = SHADED;
  });

  it('groups its stickers by their second tag', async () => {
    const { editor } = makeEditor();
    setup(editor);
    const pop = await openOn(editor, 'shaded');

    const groups = [...pop.querySelectorAll('button[role="tab"][data-tag]')];
    expect(groups.map((b) => b.dataset.tag)).toEqual(['animals', 'food', 'vehicles', 'space', 'nature', 'effects']);
    // The first group with stickers is the one a child lands in.
    expect(groupTab(pop, 'animals').getAttribute('aria-selected')).toBe('true');
    const shown = await gridReady(pop);
    expect(shown.map((b) => b.dataset.item).sort()).toEqual(['cat-cub', 'fox']);

    groupTab(pop, 'space').click();
    await vi.waitFor(() => {
      const items = [...pop.querySelectorAll('.stickers-grid button[data-item]')].map((b) => b.dataset.item);
      expect(items).toEqual(['moon-base']);
    });
  });

  it('places a sticker at longest side 200, in the colour the child picked', async () => {
    const { editor, adds } = makeEditor();
    setup(editor);
    const pop = await openOn(editor, 'shaded');
    await gridReady(pop);

    // The colour row is there because a 3-D sticker can be recoloured.
    const colours = /** @type {HTMLElement[]} */ ([...pop.querySelectorAll('.stickers-colours button')]);
    expect(colours.length).toBeGreaterThan(1);
    const blue = /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-colour[aria-label="Colour #2f6fdf"]'));
    blue.click();
    expect(blue.getAttribute('aria-pressed')).toBe('true');

    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-grid button[data-item="fox"]')).click();
    const object = editor.currentPage.objects[0];
    expect(object.assetRef).toBe('shaded-stickers/fox');
    expect(object.tint).toBe('#2f6fdf');
    // Fox is 120 x 100: the longest side is 200 and the shape is kept.
    expect(Math.max(object.w, object.h)).toBe(200);
    expect(object.w).toBe(200);
    expect(object.h).toBe(167);
    expect(adds).toHaveLength(1);
    expect(adds[0].assetRef).toBe('shaded-stickers/fox');
  });

  it('leaves a sticker that cannot be recoloured without a tint', async () => {
    globalThis.__PACKS['shaded-stickers'] = {
      ...SHADED,
      items: SHADED.items.map((item) => ({ ...item, recolourable: false })),
    };
    const { editor } = makeEditor();
    setup(editor);
    const pop = await openOn(editor, 'shaded');
    await gridReady(pop);

    // No colour row: there is nothing to recolour here.
    expect(/** @type {HTMLElement} */ (pop.querySelector('.stickers-colours')).hidden).toBe(true);
    /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-grid button[data-item="fox"]')).click();
    expect(editor.currentPage.objects[0].tint).toBe(null);
  });
});

describe('searching', () => {
  it('finds a sticker by its label or its tags, in any case', async () => {
    const { editor } = makeEditor();
    setup(editor);
    const pop = await openOn(editor, 'blocks');
    await gridReady(pop);

    searchFor(pop, 'CAT');
    const found = await gridReady(pop);
    const ids = found.map((b) => b.dataset.item);
    // The block pack's critter is "Cat cub" (label), the cartoon pack's cat is
    // found by its tag — one search covers every tab.
    expect(ids).toContain('critter-cat-cub');
    expect(ids).toContain('cat');
    expect(found.map((b) => b.dataset.pack)).toContain('blockworld-stickers');

    // Emptying the box shows the tab again, not an empty grid.
    searchFor(pop, '');
    await vi.waitFor(() => expect(topTab(pop, 'blocks').getAttribute('aria-selected')).toBe('true'));
    await gridReady(pop);
  });

  it('says when nothing matches', async () => {
    const { editor } = makeEditor();
    setup(editor);
    const pop = await openOn(editor, 'blocks');
    await gridReady(pop);

    searchFor(pop, 'zzzz');
    await vi.waitFor(() => {
      const message = pop.querySelector('.stickers-message');
      if (!message) throw new Error('no message');
      expect(message.textContent).toContain('No stickers');
    });
  });
});

describe('keyboard and closing', () => {
  it('moves along the top row with the arrows, Home and End', async () => {
    const { editor } = makeEditor();
    setup(editor);
    const pop = await openOn(editor, 'style');

    const style = topTab(pop, 'style');
    style.focus();
    style.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await vi.waitFor(() => expect(topTab(pop, 'blocks').getAttribute('aria-selected')).toBe('true'));
    expect(document.activeElement).toBe(topTab(pop, 'blocks'));

    topTab(pop, 'blocks').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    await vi.waitFor(() => expect(topTab(pop, 'mine').getAttribute('aria-selected')).toBe('true'));

    topTab(pop, 'mine').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    await vi.waitFor(() => expect(topTab(pop, 'style').getAttribute('aria-selected')).toBe('true'));
  });

  it('closes on Escape and leaves the page alone', async () => {
    const { editor } = makeEditor();
    setup(editor);
    const pop = await openOn(editor, 'blocks');
    await gridReady(pop);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(pop.hidden).toBe(true);
    expect(editor.currentPage.objects).toHaveLength(0);
  });
});

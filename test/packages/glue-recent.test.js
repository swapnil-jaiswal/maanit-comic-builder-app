// @vitest-environment jsdom
/* global document -- this test runs in jsdom */
/**
 * The 🕘 Recent row and the 🧸 tab, joined up (piece "glue").
 *
 * Recent: the last stickers placed, any tab, at the top of the library; a tap
 * adds one and closes, exactly as a tap in the grid does. Hidden when empty.
 * The 3D tab: 48 stickers, six groups of eight, out of the one pack index.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { openLibrary, setup } from '../../src/packages/stickers/index.js';

/** A pack index off disk, as the loader would have parsed it. */
const packOf = (id) => JSON.parse(readFileSync(`public/packs/${id}/pack.json`, 'utf8'));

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

/** A fresh editor, plus every add the library reports. */
function makeEditor() {
  const editor = new Editor({ comic: createComic('Recent stickers') });
  /** @type {object[]} */
  const adds = [];
  document.addEventListener('block-sticker-added', (e) => adds.push(/** @type {CustomEvent} */ (e).detail));
  return { editor, adds };
}

/** The pop-up, once it is open and showing a grid. */
async function openOn(editor, tab) {
  openLibrary(editor, tab);
  await vi.waitFor(() => {
    const pop = /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
    if (!pop || pop.hidden) throw new Error('library is not open');
    if (!pop.querySelector('.stickers-grid button[data-item]') && !pop.querySelector('.stickers-message')) {
      throw new Error('library is still loading');
    }
  });
  return /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
}

/**
 * The pop-up, open on a tab and showing a grid of stickers (not a message).
 * @param {object} editor
 * @param {string} tab
 */
async function openGrid(editor, tab) {
  const pop = await openOn(editor, tab);
  await vi.waitFor(() => {
    if (!pop.querySelector('.stickers-grid button[data-item]')) throw new Error('no grid yet');
  });
  return pop;
}

let stopPicker = null;

beforeEach(() => {
  globalThis.__PACKS = {
    'blocky-basic': packOf('blocky-basic'),
    'cartoon-basic': packOf('cartoon-basic'),
    'modern-basic': packOf('modern-basic'),
    'blockworld-basic': packOf('blockworld-basic'),
    'blockworld-stickers': packOf('blockworld-stickers'),
    'shaded-stickers': packOf('shaded-stickers'),
  };
  document.body.textContent = '';
  globalThis.localStorage.clear();
  if (stopPicker) stopPicker();
  stopPicker = null;
});

describe('the 🕘 Recent row', () => {
  it('is hidden until a sticker has been placed', async () => {
    const { editor } = makeEditor();
    stopPicker = setup(editor);
    const pop = await openGrid(editor, 'blocks');
    const row = /** @type {HTMLElement} */ (pop.querySelector('.stickers-recent'));
    expect(row).toBeTruthy();
    expect(row.hidden).toBe(true);
    stopPicker();
    stopPicker = null;
  });

  it('shows the sticker just placed, and a tap on it adds and closes', async () => {
    const { editor, adds } = makeEditor();
    stopPicker = setup(editor);
    let pop = await openGrid(editor, 'blocks');
    const first = /** @type {HTMLButtonElement} */ (pop.querySelector('.stickers-grid button[data-item]'));
    const placedId = first.dataset.item;
    first.click();
    expect(pop.hidden).toBe(true);
    expect(adds).toHaveLength(1);

    // Opened again: the row is there, with that sticker in it.
    pop = await openGrid(editor, 'blocks');
    const row = /** @type {HTMLElement} */ (pop.querySelector('.stickers-recent'));
    expect(row.hidden).toBe(false);
    const recent = [...row.querySelectorAll('button[data-item]')];
    expect(recent).toHaveLength(1);
    expect(recent[0].getAttribute('data-item')).toBe(placedId);
    expect(row.textContent).toContain('🕘 Recent');

    // A tap on it adds a second sticker and closes, like the grid does.
    recent[0].click();
    expect(adds).toHaveLength(2);
    expect(adds[1].assetRef).toBe(adds[0].assetRef);
    expect(pop.hidden).toBe(true);
    stopPicker();
    stopPicker = null;
  });

  it('keeps the last 8, newest first, across the two tabs', async () => {
    const { editor, adds } = makeEditor();
    stopPicker = setup(editor);
    /** Nine different stickers, so one has to fall off the end of the row. */
    const wanted = globalThis.__PACKS['shaded-stickers'].items.slice(0, 9);
    for (const item of wanted) {
      const pop = await openGrid(editor, 'shaded');
      /** @type {HTMLButtonElement} */ (pop.querySelector(`button[role="tab"][data-tag="${item.tags[1]}"]`)).click();
      await vi.waitFor(() => {
        if (!pop.querySelector(`.stickers-grid button[data-item="${item.id}"]`)) throw new Error('that group is not showing yet');
      });
      /** @type {HTMLButtonElement} */ (pop.querySelector(`.stickers-grid button[data-item="${item.id}"]`)).click();
    }
    expect(adds).toHaveLength(9);

    const pop = await openGrid(editor, 'blocks');
    const recent = [.../** @type {HTMLElement} */ (pop.querySelector('.stickers-recent')).querySelectorAll('button[data-item]')];
    expect(recent).toHaveLength(8);
    // Newest first: the ninth sticker is there, the first has fallen off.
    expect(recent[0].getAttribute('data-item')).toBe(wanted[8].id);
    expect(recent.map((b) => b.getAttribute('data-item'))).not.toContain(wanted[0].id);
});
});

describe('the 🧸 3D tab', () => {
  it('shows all six groups, 48 stickers between them', async () => {
    const { editor } = makeEditor();
    stopPicker = setup(editor);
    const pop = await openGrid(editor, 'shaded');
    const groups = [...pop.querySelectorAll('button[role="tab"][data-tag]')];
    expect(groups.map((b) => b.getAttribute('data-tag'))).toEqual(['animals', 'food', 'vehicles', 'space', 'nature', 'effects']);
    // Each group button counts its own stickers out of the pack index.
    for (const button of groups) expect(button.textContent, button.getAttribute('data-tag')).toMatch(/ 8$/);

    const total = groups.reduce((sum, button) => sum + Number((button.textContent || '').match(/ (\d+)$/)[1]), 0);
    expect(total).toBe(48);

    // Every group opens with eight stickers in its grid.
    for (const button of groups) {
      /** @type {HTMLButtonElement} */ (pop.querySelector(`button[role="tab"][data-tag="${button.getAttribute('data-tag')}"]`)).click();
      await vi.waitFor(() => {
        const grid = pop.querySelectorAll('.stickers-grid button[data-item]');
        if (grid.length !== 8) throw new Error(`grid has ${grid.length}`);
      });
    }
    stopPicker();
    stopPicker = null;
  });
});

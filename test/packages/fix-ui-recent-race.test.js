// @vitest-environment jsdom
/* global document -- this test runs in jsdom */
/**
 * 🕘 Recent render races (fix round, piece "fui", Opus's finding).
 *
 * A render waits on the packs and on My cast, so two can overlap: the child
 * opens the library (a render starts, its pack still loading) and taps a tab,
 * or types a search, while the first one is still out. Whichever answered last
 * used to paint, and a render landing during a search put the row back on a
 * card that had taken it away. Only the newest render paints, and the row
 * stays hidden while the child is searching.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { openLibrary, setup as setupLibrary } from '../../src/packages/stickers/index.js';

const SHADED = JSON.parse(readFileSync('public/packs/shaded-stickers/pack.json', 'utf8'));
const BLOCKS = JSON.parse(readFileSync('public/packs/blockworld-stickers/pack.json', 'utf8'));
const FOX = SHADED.items.find((item) => item.id === 'shaded-fox');
const ROCK = BLOCKS.items.find((item) => item.kind === 'sticker');
if (!FOX || !ROCK) throw new Error('the packs this test reads have moved on');
/** The rows are drawn from the copy they saved, so `name` is the label. */
const FOX_ROW = { packId: 'shaded-stickers', item: { ...FOX }, name: 'Fox' };
const ROCK_ROW = { packId: 'blockworld-stickers', item: { ...ROCK }, name: 'Rock' };
const RECENT_KEY = 'comic-studio-stickers-recent';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#ff00ff"/></svg>';

/** Packs, except that the first load of the 3-D pack is held until the test lets it go. */
vi.mock('../../src/assets/packs.js', () => ({
  RECOLOUR_KEY: '#ff00ff',
  loadPack: async (id) => {
    const pack = globalThis.__PACKS[id];
    if (!pack) throw new Error(`Art pack "${id}" is missing.`);
    // The slow answer: a pack that is still on its way while the child
    // carries on tapping.
    if (id === 'shaded-stickers' && globalThis.__GATE) {
      const gate = globalThis.__GATE;
      globalThis.__GATE = null;
      await gate;
    }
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

function saveRecent(entries) {
  globalThis.localStorage.setItem(RECENT_KEY, JSON.stringify(entries));
}

function makeEditor() {
  document.body.textContent = '';
  return new Editor({ comic: createComic('Sticker recent race') });
}

/** The library, open on a tab with a grid on show. */
async function opened(editor, tab) {
  const stop = setupLibrary(editor);
  openLibrary(editor, tab);
  await vi.waitFor(() => {
    if (!document.querySelector('.stickers-pop .stickers-grid button')) throw new Error('no grid yet');
  });
  return { pop: /** @type {HTMLElement} */ (document.querySelector('.stickers-pop')), stop };
}

/** The names in the 🕘 Recent row, as the row drew them. */
function recentNames(pop) {
  return [...pop.querySelectorAll('.stickers-recent-row button')].map((b) => b.getAttribute('aria-label') || b.title);
}

/** Let every pending answer land. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 30));
}

beforeEach(() => {
  globalThis.__PACKS = { 'shaded-stickers': SHADED, 'blockworld-stickers': BLOCKS };
  globalThis.__GATE = null;
  document.body.textContent = '';
  try {
    globalThis.localStorage.clear();
  } catch {
    // no storage here: each test writes its own row anyway
  }
});

afterEach(() => {
  globalThis.__GATE = null;
  document.body.textContent = '';
});

describe('two 🕘 Recent renders that overlap', () => {
  it('paints the newest answer, not the one that happened to finish last', async () => {
    // A row that has to be looked up in the 3-D pack, which is slow today.
    saveRecent([FOX_ROW]);
    let release = () => {};
    globalThis.__GATE = new Promise((resolve) => { release = resolve; });
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'blocks');
    // The first render is still out. The child places something else (the row
    // is saved before the render is asked for), then taps the tab again.
    saveRecent([ROCK_ROW]);
    /** @type {HTMLElement} */ (pop.querySelector('.stickers-toptab[data-lib="blocks"]')).click();
    await vi.waitFor(() => {
      expect(recentNames(pop)).toEqual(['Rock']);
    });
    // Now the older answer lands. It is not the newest any more: it must not
    // paint the fox over the rock the child has just seen.
    release();
    await settle();
    expect(recentNames(pop)).toEqual(['Rock']);
    stop();
  });

  it('keeps the row hidden while a search is open, even if a render lands then', async () => {
    saveRecent([FOX_ROW]);
    let release = () => {};
    globalThis.__GATE = new Promise((resolve) => { release = resolve; });
    const editor = makeEditor();
    const { pop, stop } = await opened(editor, 'blocks');
    const recents = /** @type {HTMLElement} */ (pop.querySelector('.stickers-recent'));
    // The child types in the search box: the row goes away, as it names a set
    // the answers do not come from.
    const search = /** @type {HTMLInputElement} */ (pop.querySelector('.stickers-search'));
    search.value = 'dragon';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => {
      expect(recents.hidden).toBe(true);
    });
    // The first render finally answers, during the search.
    release();
    await settle();
    expect(recents.hidden).toBe(true);
    stop();
  });
});

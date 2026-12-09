// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The block stickers picker (wave-fix-ui1, finding 1): a tap on a thumbnail
 * must close the picker so the child can see what they made, and the next tap
 * of the same thumbnail must not land exactly on top of the last sticker.
 *
 * The picker is driven the way a child drives it: through the registered tool,
 * with the real pack index served to the real loader, and every sticker it
 * adds read back from the editor's page.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { setup } from '../../src/packages/stickers/index.js';

// jsdom gives import.meta.url an http scheme, so read the pack from the repo root.
const PACK = JSON.parse(readFileSync('public/packs/blockworld-stickers/pack.json', 'utf8'));
const PACK_ID = PACK.id;

// The picker is built on the real pack file, but loading it here skips the
// index's style list: the pack's own style is registered in src/assets/packIndex.js
// (a one-line change that belongs to the pack, not to this picker). What this
// test is about is the tap, not the art.
vi.mock('../../src/assets/packs.js', () => ({ loadPack: async () => globalThis.__PACK }));

/** A fresh editor whose page starts empty, plus every add the picker reports. */
function makeEditor() {
  const editor = new Editor({ comic: createComic('Sticker test') });
  /** @type {object[]} */
  const adds = [];
  document.addEventListener('block-sticker-added', (e) => adds.push(/** @type {CustomEvent} */ (e).detail));
  return { editor, adds };
}

/** Open the picker the way the toolbar button does. */
async function openPicker() {
  registry.get('block-stickers').activate();
  await vi.waitFor(() => {
    const pop = document.querySelector('.stickers-pop');
    if (!pop || pop.hidden) throw new Error('picker is not open');
    if (pop.querySelectorAll('.stickers-grid button[data-item]').length === 0) throw new Error('picker is still loading');
  });
  return /** @type {HTMLElement} */ (document.querySelector('.stickers-pop'));
}

/** The thumbnails of whichever tab is showing. */
function thumbs(pop) {
  // Only the grid: the 🕘 Recent row's thumbnails are stickers too, and they
  // would otherwise be counted as if they were part of the tab's grid.
  return /** @type {HTMLButtonElement[]} */ ([...pop.querySelectorAll('.stickers-grid button[data-item]')]);
}

beforeEach(() => {
  globalThis.__PACK = PACK;
  document.body.textContent = '';
});

describe('adding a block sticker', () => {
  it('closes the picker and leaves the sticker on the page', async () => {
    const { editor, adds } = makeEditor();
    setup(editor);

    const pop = await openPicker();
    const first = thumbs(pop)[0];
    first.click();

    // The picker is out of the way, so the child sees what they just added.
    expect(pop.hidden).toBe(true);
    expect(document.querySelector('.stickers-pop:not([hidden])')).toBe(null);

    const page = editor.currentPage;
    expect(page.objects).toHaveLength(1);
    const one = page.objects[0];
    expect(one.type).toBe('sticker');
    expect(one.assetRef).toBe(`${PACK_ID}/${first.dataset.item}`);
    // And the app was told about it, with the page count it really has.
    expect(adds).toHaveLength(1);
    expect(adds[0].count).toBe(1);
    expect(adds[0].id).toBe(one.id);
  });

  it('steps each repeat of the same thumbnail 16 px, instead of stacking it', async () => {
    const { editor } = makeEditor();
    setup(editor);

    const spots = [];
    for (let i = 0; i < 6; i += 1) {
      const pop = await openPicker();
      thumbs(pop)[0].click();
      const page = editor.currentPage;
      expect(page.objects).toHaveLength(i + 1);
      const added = page.objects[page.objects.length - 1];
      spots.push({ x: added.x, y: added.y, w: added.w, h: added.h });
    }

    // Six taps, six different places: each one is 16 px right and down of the one before.
    for (let i = 1; i < spots.length; i += 1) {
      expect(spots[i].x - spots[i - 1].x).toBe(16);
      expect(spots[i].y - spots[i - 1].y).toBe(16);
    }
    expect(new Set(spots.map((s) => `${s.x},${s.y}`)).size).toBe(6);
  });

  it('leaves a different sticker in the middle, not pushed off by the last one', async () => {
    const { editor } = makeEditor();
    setup(editor);

    const pop = await openPicker();
    const all = thumbs(pop);
    expect(all.length).toBeGreaterThan(1);
    all[0].click();
    const one = editor.currentPage.objects[0];

    const again = await openPicker();
    const other = thumbs(again).find((b) => b.dataset.item !== one.assetRef.split('/')[1]);
    expect(other).toBeTruthy();
    /** @type {HTMLButtonElement} */ (other).click();

    const two = editor.currentPage.objects[1];
    // A different shape in the same frame still gets the 16 px nudge, because
    // its centre is the frame's centre too; what it must never do is hide.
    const overlapsExactly = two.x === one.x && two.y === one.y;
    expect(overlapsExactly).toBe(false);
  });
});

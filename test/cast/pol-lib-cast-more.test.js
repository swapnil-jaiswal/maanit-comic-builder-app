// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The "⬇️ More below" line of 🎭 My cast after a re-render (fix round for
 * PR 49, piece "colours").
 *
 * The line lives beside the tab's scrolling panel, as a child of the dialog
 * (src/ui/mobile-dialogs.css looks for `dialog.mychars-dialog[open] >
 * .cast-more`). The tab is drawn again whenever the dialog reads My cast fresh
 * — a retry, a redraw that replaces an earlier drawing — and each drawing used
 * to append its own line: two of them stacked under the sheet, and only the
 * older one was ever told there was no more to read. One line per panel now.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CastStore } from '../../src/core/castStore.js';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { renderCastTab } from '../../src/packages/mychars/castTab.js';
import { memoryAssets } from './helpers.js';

let castStore;
let assets;
let assetRows;

beforeAll(async () => {
  globalThis.indexedDB = new IDBFactory();
  const rows = memoryAssets();
  assetRows = rows;
  assets = {
    get: (hash) => rows.get(hash),
    has: (hash) => rows.has(hash),
    put: (blob, size) => rows.put(blob, size),
    delete: (hash) => rows.delete(hash),
    keys: () => rows.keys(),
    url: vi.fn(async (hash) => `blob:cast/${hash}`),
    release: vi.fn((hash) => hash),
  };
  castStore = await CastStore.open();
});

beforeEach(async () => {
  await new Promise((resolve, reject) => {
    const t = castStore.db.transaction('cast', 'readwrite');
    t.objectStore('cast').clear();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  assetRows.rows.clear();
  globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
});

afterEach(() => {
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
  while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
});

/** The panel and the box that holds it, as the dialog draws them. */
function setupPanel() {
  const parent = document.createElement('div');
  parent.className = 'mychars-dialog';
  const container = document.createElement('div');
  container.className = 'mychars-body';
  parent.append(container);
  document.body.append(parent);
  const editor = new Editor({ comic: createComic('more below'), assets });
  const draw = () => renderCastTab(container, {
    editor,
    castStore,
    comicStore: null,
    onUse: async () => {},
    say: () => {},
  });
  return { parent, draw };
}

describe('the "⬇️ More below" line of 🎭 My cast', () => {
  it('is one line, reused when the tab is drawn again', async () => {
    const { parent, draw } = setupPanel();
    const first = draw();
    const lines = parent.querySelectorAll(':scope > .cast-more');
    expect(lines).toHaveLength(1);
    const line = /** @type {HTMLElement} */ (lines[0]);
    expect(line.getAttribute('data-more')).toBe('0');

    // A second drawing of the same panel — the shape a retry or a redraw that
    // replaces an earlier one has — takes the line already there, rather than
    // stacking another one under the sheet.
    const second = draw();
    const again = parent.querySelectorAll(':scope > .cast-more');
    expect(again).toHaveLength(1);
    expect(again[0]).toBe(line);

    first.destroy();
    second.destroy();
    expect(parent.querySelectorAll(':scope > .cast-more')).toHaveLength(0);
  });

  it('still sits beside the panel, not inside it', async () => {
    const { parent, draw } = setupPanel();
    const tab = draw();
    const line = parent.querySelector(':scope > .cast-more');
    expect(line).not.toBe(null);
    const container = /** @type {HTMLElement} */ (parent.querySelector('.mychars-body'));
    expect(container.contains(line)).toBe(false);
    tab.destroy();
  });
});

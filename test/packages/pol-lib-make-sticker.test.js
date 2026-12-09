// @vitest-environment jsdom
/* global document -- this test runs in jsdom */
/**
 * "✨ Make a sticker" when ✨ Make with ChatGPT cannot be started (fix round for
 * PR 49, piece "colours").
 *
 * The empty 🌟 My stickers tab offers the button that opens the ✨ tool on its
 * sticker step. A build without that tool — or with one that has no activate —
 * used to leave a press that did nothing at all: no dialog, no words, the
 * library just sat there. It now says so under the button, which stays where it
 * is, so the child can press it again.
 *
 * My cast is the real store (fake-indexeddb), empty: that is what puts the
 * library on its empty 🌟 tab with the button on show.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { openLibrary, setup } from '../../src/packages/stickers/index.js';

const NOT_STARTED = '✨ Make with ChatGPT could not start just now. Try again.';

function makeEditor() {
  document.body.textContent = '';
  return new Editor({ comic: createComic('Make a sticker') });
}

/** The library on its empty 🌟 My stickers tab, with the button on it. */
async function openedMine(editor) {
  const stop = setup(editor);
  openLibrary(editor, 'mine');
  await vi.waitFor(() => {
    const pop = document.querySelector('.stickers-pop');
    if (!pop || pop.hidden) throw new Error('library is not open');
    if (!makeButton(pop)) throw new Error('no "Make a sticker" button yet');
  });
  return { pop: /** @type {HTMLElement} */ (document.querySelector('.stickers-pop')), stop };
}

/** The tab's "✨ Make a sticker" button. */
function makeButton(pop) {
  return /** @type {HTMLButtonElement | undefined} */ ([...pop.querySelectorAll('button')].find((b) => /✨ Make a sticker/.test(b.textContent || '')));
}

/** The line the library says when the tool cannot be started, if any. */
function failureLine(pop) {
  return /** @type {HTMLElement | null} */ (pop.querySelector('.stickers-make-line'));
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  document.body.textContent = '';
  try {
    globalThis.localStorage.clear();
  } catch {
    // no storage in this environment: no 🕘 Recent row, which is fine here
  }
});

afterEach(() => {
  document.body.textContent = '';
  for (const pop of document.querySelectorAll('.stickers-pop')) pop.remove();
});

describe('"✨ Make a sticker" with no tool to open', () => {
  it('says so in the library, and keeps the button the child pressed', async () => {
    const editor = makeEditor();
    // A build where ✨ Make with ChatGPT never registered itself.
    expect(registry.get('ai-picture')).toBe(null);

    const { pop, stop } = await openedMine(editor);
    makeButton(pop).click();

    const line = failureLine(pop);
    expect(line).not.toBe(null);
    expect(line.textContent).toBe(NOT_STARTED);
    // The library stayed open, and the button is still there to press again.
    expect(pop.hidden).toBe(false);
    expect(makeButton(pop).disabled).toBe(false);
    stop();
  });

  it('says the same when the tool has no activate', async () => {
    const editor = makeEditor();
    registry.register({
      id: 'ai-picture',
      label: 'Make with ChatGPT',
      group: 'add',
      // Registered, but nothing to run: this is the shape a half-installed
      // tool has, and it used to swallow the press in silence too.
    });

    const { pop, stop } = await openedMine(editor);
    makeButton(pop).click();

    expect(failureLine(pop)?.textContent).toBe(NOT_STARTED);
    expect(pop.hidden).toBe(false);
    stop();
  });
});

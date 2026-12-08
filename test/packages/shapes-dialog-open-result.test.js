// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * Change shape: what `open()` says, and what it refuses to reset.
 *
 * The 🔲 Layout pop-up's "Page shape" row closes itself and opens this dialog
 * with the shape already picked. That is only safe if the dialog answers
 * whether it really opened: a dialog that refuses (it is busy, or it is
 * showing the "Open it" offer of a copy just made) must leave the pop-up where
 * it was, not close it on nothing (review round 2, fixes 4 and 5).
 *
 * Everything is asked through the public opener, `openShapeDialog`, because
 * that is the call the pop-up makes: a boolean that stops at the package's own
 * front door would tell the pop-up nothing.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { createComic, createPage } from '../../src/format/comic.js';
import { openShapeDialog } from '../../src/packages/shapes/api.js';
import { setup } from '../../src/packages/shapes/index.js';

const CSS = readFileSync(join(process.cwd(), 'src/packages/shapes/shapes.css'), 'utf8');

/** Let every pending promise in the dialog settle. */
async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function dialog() {
  return document.querySelector('dialog.shapes-dialog');
}
function card(shape) {
  return dialog().querySelector(`.shape-card[data-shape="${shape}"]`);
}
function copyButton() {
  return dialog().querySelector('.shapes-copy-page');
}
function openButton() {
  return dialog().querySelector('.shapes-open-copy');
}
function message() {
  return dialog().querySelector('.shapes-message').textContent;
}
function isOpen() {
  const d = dialog();
  return Boolean(d.open || d.hasAttribute('open'));
}

describe('Change shape: what opening the dialog answers', () => {
  let cleanUp = null;

  beforeEach(() => {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
  });

  afterEach(() => {
    if (cleanUp) cleanUp();
    cleanUp = null;
    vi.restoreAllMocks();
  });

  /** A Tall two-page comic with the services the test gives, dialog set up. */
  function start(services) {
    const comic = createComic('Open result test');
    comic.pages.push(createPage('story', '2'));
    const editor = new Editor({ comic });
    editor.setCurrentPage(comic.pages[1].id);
    if (services) editor.services = services;
    cleanUp = setup(editor);
    return editor;
  }

  it('answers true when it opens, with the asked-for shape picked', () => {
    start({});
    expect(openShapeDialog('wide')).toBe(true);
    expect(isOpen()).toBe(true);
    expect(card('wide').getAttribute('aria-pressed')).toBe('true');
  });

  it('answers false while a change is running, and changes nothing it shows', async () => {
    const editor = start({});
    let release = () => {};
    const held = new Promise((resolve) => {
      release = () => resolve('comic_copy');
    });
    editor.services = { backup: () => held };

    expect(openShapeDialog('wide')).toBe(true);
    dialog().querySelector('.shapes-change').click();
    await settle();
    expect(dialog().querySelector('.shapes-change').disabled, 'the change is running').toBe(true);

    // The pop-up asks the same question the 📐 tile does: reopening would clear
    // `busy` and put the picked shape back, letting a second conversion start
    // on top of the one still writing. So it refuses, and says so (fix 4).
    expect(openShapeDialog('tall')).toBe(false);
    expect(card('wide').getAttribute('aria-pressed'), 'the picked shape is still Wide').toBe('true');
    expect(card('tall').getAttribute('aria-pressed')).toBe('false');
    expect(dialog().querySelector('.shapes-change').disabled).toBe(true);

    release();
    await vi.waitFor(() => expect(dialog().open).toBe(false));
  });

  it('answers false over a copy just made, so its "Open it" is not taken away', async () => {
    start({ saveNewComic: vi.fn(async (comic) => comic.id), openComic: vi.fn() });
    expect(openShapeDialog('wide')).toBe(true);
    copyButton().click();
    await settle();
    expect(openButton().hidden, 'the copy is offered').toBe(false);
    expect(message()).toContain('in My comics');

    // Not busy any more, but the dialog is showing the one thing that cannot be
    // rebuilt by opening it again: the offer of the copy it just made. The
    // reset would hide it and leave the child with no way back (fix 5).
    expect(openShapeDialog('tall')).toBe(false);
    expect(openButton().hidden, '"Open it" survives').toBe(false);
    expect(message()).toContain('in My comics');
    expect(card('wide').getAttribute('aria-pressed')).toBe('true');
  });

  it('opens again, and forgets the offer, once it has been closed', async () => {
    start({ saveNewComic: vi.fn(async (comic) => comic.id), openComic: vi.fn() });
    expect(openShapeDialog('wide')).toBe(true);
    copyButton().click();
    await settle();
    expect(openButton().hidden).toBe(false);

    dialog().querySelector('.shapes-cancel').click();
    expect(isOpen()).toBe(false);
    // Closed, so there is nothing to keep: the offer belongs to the dialog as
    // it was, and a fresh open may reset it.
    expect(openShapeDialog('tall')).toBe(true);
    expect(openButton().hidden).toBe(true);
    expect(card('tall').getAttribute('aria-pressed')).toBe('true');
  });
});

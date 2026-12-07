// @vitest-environment jsdom
/* global document, window -- this test runs in the jsdom environment */
/**
 * Change shape F2 in the dialog: "📄 Copy this page as a <Shape> comic"
 * (hermes/convert/PLAN.md). The copy is saved through editor.services
 * (mocked here: piece "service" provides the real one) and the open comic and
 * its undo stack are never touched.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { ComicFullError } from '../../src/core/sizeBudget.js';
import { createComic, createPage } from '../../src/format/comic.js';
import { BackupFailed } from '../../src/save/backup.js';
import * as copyPage from '../../src/packages/shapes/copyPage.js';
import { setup } from '../../src/packages/shapes/index.js';

vi.mock('../../src/packages/shapes/copyPage.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, makePageCopy: vi.fn((...args) => real.makePageCopy(...args)) };
});

const CSS = readFileSync(join(process.cwd(), 'src/packages/shapes/shapes.css'), 'utf8');

const NO_COPY = "I couldn't save the copy, so nothing was changed.";
const TOO_BIG = 'This page is too big to copy. Remove a picture first.';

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

describe('Change shape: Copy this page as a new comic', () => {
  let cleanUp = null;
  let editor = null;

  beforeEach(() => {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
    copyPage.makePageCopy.mockClear();
  });

  afterEach(() => {
    if (cleanUp) cleanUp();
    cleanUp = null;
    vi.restoreAllMocks();
  });

  /** A Tall two-page comic, on page 2, with the services the test gives. */
  function start(services) {
    const comic = createComic('Shape test');
    comic.pages.push(createPage('story', '2'));
    editor = new Editor({ comic });
    editor.setCurrentPage(comic.pages[1].id);
    if (services) editor.services = services;
    cleanUp = setup(editor);
    registry.get('change-shape').activate(editor);
    return editor;
  }

  it('offers the copy for the picked shape, the current shape included', () => {
    start({});
    expect(copyButton()).toBeTruthy();
    expect(copyButton().textContent).toContain('Copy this page as a Tall comic');
    expect(copyButton().disabled).toBe(false);
    card('wide').click();
    expect(copyButton().textContent).toContain('Copy this page as a Wide comic');
    expect(openButton().hidden).toBe(true);
  });

  it('saves a one-page Wide comic of the current page and leaves the open comic alone', async () => {
    const saveNewComic = vi.fn(async (comic) => comic.id);
    const openComic = vi.fn(async () => {});
    start({ saveNewComic, openComic });
    const before = JSON.stringify(editor.comic);
    card('wide').click();
    copyButton().click();
    await settle();
    expect(saveNewComic).toHaveBeenCalledTimes(1);
    const saved = saveNewComic.mock.calls[0][0];
    expect(saved.page).toEqual({ width: 1760, height: 990 });
    expect(saved.pages).toHaveLength(1);
    expect(saved.pages[0].id).toBe(editor.comic.pages[1].id);
    expect(saved.title).toBe('Shape test - page 2 (Wide)');
    expect(saved.id).not.toBe(editor.comic.id);
    expect(JSON.stringify(editor.comic)).toBe(before);
    expect(editor.stack.canUndo).toBe(false);
    expect(message()).toBe('Made “Shape test - page 2 (Wide)” in My comics.');
    expect(isOpen()).toBe(true);
    expect(openButton().hidden).toBe(false);
  });

  it('opens the new comic when asked, then closes', async () => {
    const saveNewComic = vi.fn(async () => 'comic_new');
    const openComic = vi.fn(async () => {});
    start({ saveNewComic, openComic });
    card('square').click();
    copyButton().click();
    await settle();
    openButton().click();
    await settle();
    expect(openComic).toHaveBeenCalledWith('comic_new');
    expect(isOpen()).toBe(false);
  });

  it('says so when the new comic cannot be opened', async () => {
    start({ saveNewComic: vi.fn(async () => 'comic_new'), openComic: vi.fn(async () => { throw new Error('gone'); }) });
    copyButton().click();
    await settle();
    openButton().click();
    await settle();
    expect(message()).toBe('That comic could not be opened. It is in My comics.');
    expect(isOpen()).toBe(true);
  });

  it('makes a plain copy with the current shape', async () => {
    const saveNewComic = vi.fn(async (comic) => comic.id);
    start({ saveNewComic });
    copyButton().click();
    await settle();
    const saved = saveNewComic.mock.calls[0][0];
    expect(saved.page).toEqual(editor.comic.page);
    expect(saved.title).toBe('Shape test - page 2 (Tall)');
  });

  it('without a save service makes nothing and says so', async () => {
    start({});
    const before = JSON.stringify(editor.comic);
    card('wide').click();
    copyButton().click();
    await settle();
    expect(message()).toBe(NO_COPY);
    expect(openButton().hidden).toBe(true);
    expect(JSON.stringify(editor.comic)).toBe(before);
  });

  it('a save that fails says so and offers nothing to open', async () => {
    start({ saveNewComic: vi.fn(async () => { throw new BackupFailed(); }), openComic: vi.fn() });
    card('wide').click();
    copyButton().click();
    await settle();
    expect(message()).toBe(NO_COPY);
    expect(openButton().hidden).toBe(true);
  });

  it('a page too big to copy is refused in plain words, before anything is saved', async () => {
    const saveNewComic = vi.fn(async (comic) => comic.id);
    start({ saveNewComic });
    copyPage.makePageCopy.mockImplementationOnce(() => { throw new ComicFullError(); });
    card('wide').click();
    copyButton().click();
    await settle();
    expect(saveNewComic).not.toHaveBeenCalled();
    expect(message()).toBe(TOO_BIG);
  });

  it('makes one copy for a double click', async () => {
    let finish;
    const saveNewComic = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    start({ saveNewComic });
    card('wide').click();
    copyButton().click();
    copyButton().click();
    await settle();
    finish('comic_x');
    await settle();
    expect(saveNewComic).toHaveBeenCalledTimes(1);
  });

  it('locks the shape cards while the copy is being made', async () => {
    // The picked shape is read when the copy starts, so a card that still looks
    // pressable mid-copy lets the child pick a shape the copy will not be.
    let finish;
    const saveNewComic = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    start({ saveNewComic });
    card('wide').click();
    expect(copyButton().textContent).toContain('as a Wide comic');
    copyButton().click();
    await settle();
    for (const shape of ['tall', 'wide', 'square']) {
      expect(card(shape).getAttribute('aria-disabled'), `${shape} mid-copy`).toBe('true');
      // The card is a button: it is really disabled while the copy is made,
      // not only painted as if it were.
      expect(card(shape).disabled, `${shape} mid-copy`).toBe(true);
    }
    card('square').click();
    expect(copyButton().textContent, 'a click mid-copy does not change the shape').toContain('as a Wide comic');
    finish('comic_x');
    await settle();
    expect(saveNewComic).toHaveBeenCalledTimes(1);
    for (const shape of ['tall', 'wide', 'square']) {
      expect(card(shape).getAttribute('aria-disabled'), `${shape} after the copy`).toBe('false');
      expect(card(shape).disabled, `${shape} after the copy`).toBe(false);
    }
    card('square').click();
    expect(copyButton().textContent).toContain('as a Square comic');
  });

  it('without an open service still makes the copy but offers no Open', async () => {
    start({ saveNewComic: vi.fn(async (comic) => comic.id) });
    card('wide').click();
    copyButton().click();
    await settle();
    expect(message()).toContain('in My comics');
    expect(openButton().hidden).toBe(true);
  });

  it('keeps the copy row, the message and Cancel/Change in one footer', () => {
    // The footer is what keeps them reachable on a 1366x768 laptop: the rows
    // above it scroll, the footer stays at the bottom of the dialog.
    start({});
    const footer = dialog().querySelector('.shapes-footer');
    expect(footer).toBeTruthy();
    for (const selector of ['.shapes-copy-row', '.shapes-message', '.shapes-buttons']) {
      expect(footer.contains(dialog().querySelector(selector)), selector).toBe(true);
    }
    expect(dialog().lastElementChild).toBe(footer);
  });

  it('keeps the warnings above the footer, so the footer stays short', () => {
    // The warnings do not go inside the sticky footer: a footer tall enough to
    // hold them covered the shape cards on an 844x390 landscape phone, so they
    // stay in the scrolling part and are scrolled into view instead
    // (review fix 2, see shapes-dialog.test.js for the scroll itself).
    start({});
    const footer = dialog().querySelector('.shapes-footer');
    const warnings = dialog().querySelector('.shapes-warnings-area');
    expect(footer.contains(warnings), 'the warnings are not in the footer').toBe(false);
    expect(warnings.nextElementSibling, 'the warnings sit just above the footer').toBe(footer);
    expect(footer.lastElementChild).toBe(dialog().querySelector('.shapes-buttons'));
  });

  it('keeps the Open it offer when the picked card is tapped again', async () => {
    // A tap on the card that is already picked is not a new pick: the copy
    // that was just made still belongs to it (review fix 4).
    start({ saveNewComic: vi.fn(async (comic) => comic.id), openComic: vi.fn() });
    expect(copyButton().textContent).toContain('as a Tall comic');
    copyButton().click();
    await settle();
    expect(openButton().hidden).toBe(false);
    card('tall').click();
    expect(openButton().hidden, 'Open it survives a tap on the same card').toBe(false);
    expect(message()).toContain('in My comics');
    expect(copyButton().textContent).toContain('as a Tall comic');
  });

  it('gives the focus back to the button that had it when the copy ends', async () => {
    // paint() disables the row for the copy, and a browser drops the focus of
    // a disabled button to the body: after the copy the child's keyboard
    // focus must come back where it was (review fix 5).
    let finish;
    const saveNewComic = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    start({ saveNewComic });
    card('wide').click();
    copyButton().focus();
    expect(document.activeElement).toBe(copyButton());
    copyButton().click();
    await settle();
    expect(copyButton().disabled, 'the button is disabled for the copy').toBe(true);
    // jsdom keeps the focus on a button that is disabled; a browser drops it.
    // Drop it here the way a browser does, so the test sees the same hole.
    /** @type {HTMLElement} */ (document.activeElement).blur();
    expect(document.activeElement).not.toBe(copyButton());
    finish('comic_x');
    await settle();
    expect(copyButton().disabled).toBe(false);
    expect(document.activeElement, 'focus is back on Copy this page').toBe(copyButton());
  });

  it('shrinks the preview to fit a short landscape phone', () => {
    // 844x390 leaves about 170 px above the footer, and the preview box was
    // 200 px tall with a picture up to 220: never fully on screen (review fix 1).
    expect(CSS).toMatch(/@media\s*\(max-height:\s*520px\)/);
    const rule = CSS.slice(CSS.indexOf('@media (max-height: 520px)'));
    expect(rule, 'the preview box gives up its minimum height').toMatch(/\.shapes-preview\s*\{[^}]*min-height:\s*0/);
    expect(rule, 'the picture is capped by the viewport').toMatch(/\.shapes-preview-image\s*\{[^}]*max-height:\s*min\(220px,\s*30vh\)/);
  });

  it('forgets the last copy when another shape is picked', async () => {
    // "Open it" belongs to the copy that was just made for the picked shape;
    // picking another shape takes the offer away instead of leaving a button
    // that opens a copy the child has moved on from.
    const openComic = vi.fn();
    start({ saveNewComic: vi.fn(async (comic) => comic.id), openComic });
    copyButton().click();
    await settle();
    expect(openButton().hidden).toBe(false);
    card('wide').click();
    expect(openButton().hidden).toBe(true);
    expect(message()).toBe('');
    expect(openComic).not.toHaveBeenCalled();
  });

  it('forgets the last copy when the dialog is opened again', async () => {
    start({ saveNewComic: vi.fn(async (comic) => comic.id), openComic: vi.fn() });
    copyButton().click();
    await settle();
    expect(openButton().hidden).toBe(false);
    dialog().querySelector('.shapes-cancel').click();
    registry.get('change-shape').activate(editor);
    expect(openButton().hidden).toBe(true);
    expect(message()).toBe('');
  });

  it('keeps Change for another shape only, as before', () => {
    start({});
    expect(dialog().querySelector('.shapes-change').disabled).toBe(true);
    card('wide').click();
    expect(dialog().querySelector('.shapes-change').disabled).toBe(false);
  });

  it('gives the two new buttons a 44 px height and 18 px words', async () => {
    start({ saveNewComic: vi.fn(async (comic) => comic.id), openComic: vi.fn() });
    copyButton().click();
    await settle();
    for (const button of [copyButton(), openButton()]) {
      const style = window.getComputedStyle(button);
      const tall = Math.max(Number.parseFloat(style.height) || 0, Number.parseFloat(style.minHeight) || 0);
      expect(tall, `${button.className} height`).toBeGreaterThanOrEqual(44);
      expect(Number.parseFloat(style.fontSize), `${button.className} font`).toBeGreaterThanOrEqual(18);
    }
  });
});

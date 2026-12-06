// @vitest-environment jsdom
/* global document, Event */
/**
 * A real failure inside a package must reach the app's message bar as a sticky
 * message - `{ message, sticky: true }` - so it waits for the child's ✖ instead
 * of vanishing after six seconds (review 20, src/main.js's say()).
 *
 * A hint that only tells the child how a tool works ("Fill works inside a
 * closed shape") stays a plain line, which goes away by itself.
 *
 * Every check here drives the package's own code to a failure with a real
 * Editor: a stack that refuses the change, a page with no canvas, a browser
 * with no AudioContext, a file too big to be a picture. Nothing is mocked past
 * the failing step.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import '../../src/packages/flipbook/index.js';
import '../../src/packages/drawing/index.js';
import '../../src/packages/panels/index.js';
import '../../src/packages/pdf/index.js';
import { setup as setupSounds } from '../../src/packages/sounds/index.js';
import { setup as setupImages } from '../../src/packages/images/index.js';

/** Record every app-message the page hears. */
function record() {
  /** @type {any[]} */
  const seen = [];
  const listen = (e) => seen.push(e.detail);
  document.addEventListener('app-message', listen);
  return {
    seen,
    last: () => seen[seen.length - 1],
    stop: () => document.removeEventListener('app-message', listen),
  };
}

/** Wait for the promises a package's own async step queues up. */
const settle = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));

/** A comic with exactly `count` empty story pages. */
function comicOf(count = 1) {
  const comic = createComic('Test');
  comic.pages.length = 0;
  for (let i = 0; i < count; i += 1) comic.pages.push(createPage('story', '1'));
  return comic;
}

/** An editor sitting on the comic's first page. */
function editorOn(comic) {
  const editor = new Editor({ comic });
  if (comic.pages[0]) editor.setCurrentPage(comic.pages[0].id);
  return editor;
}

/** @type {(() => void)[]} */
let cleanUps = [];

beforeEach(() => {
  document.body.textContent = '';
  cleanUps = [];
});

afterEach(() => {
  for (const stop of cleanUps.reverse()) stop();
});

// Before any print job: the print tool only runs one at a time.
describe('a hint is still a plain line', () => {
  it('printing a comic with no pages is a hint, not a failure', async () => {
    const messages = record();
    cleanUps.push(messages.stop);
    const comic = comicOf(0);
    registry.get('print').activate({ comic, assets: null, currentPage: null, currentPageId: null });
    await settle(50);
    expect(messages.last()).toBe('This comic has no pages to print yet.');
  });
});

describe('a package failure is a sticky message', () => {
  it('a flipbook that will not go on the page', () => {
    const messages = record();
    cleanUps.push(messages.stop);
    const comic = comicOf(1);
    const page = comic.pages[0];
    const editor = {
      comic,
      currentPage: page,
      currentPageId: page.id,
      selection: [],
      select() {},
      stack: {
        sealLast() {},
        execute() { throw new Error('That page is full.'); },
      },
    };
    registry.get('flipbook').activate(editor);
    expect(messages.last()).toEqual({ message: 'That page is full.', sticky: true });
  });

  it('drawing without a page to draw on', () => {
    const messages = record();
    cleanUps.push(messages.stop);
    const editor = editorOn(comicOf(1));
    registry.get('draw').activate(editor);
    expect(messages.last()).toEqual({
      message: 'Drawing needs the page to be open. Please try again in a moment.',
      sticky: true,
    });
  });

  it('a layout that will not apply', () => {
    const messages = record();
    cleanUps.push(messages.stop);
    const editor = editorOn(comicOf(1));
    registry.get('layout').activate(editor);
    // The change is refused: the popover must say so and keep saying it.
    editor.stack.execute = () => { throw new Error('That layout is too small.'); };
    const choices = [...document.querySelectorAll('.panels-popover .panels-choice')];
    expect(choices.length).toBeGreaterThan(1);
    choices[1].click();
    expect(messages.last()).toEqual({ message: 'That layout did not work. Try again?', sticky: true });
  });

  it('a sound word Try on a browser that cannot play sounds', () => {
    const messages = record();
    cleanUps.push(messages.stop);
    const comic = comicOf(1);
    const page = comic.pages[0];
    const sfx = createObject('sfx', { text: 'POW!', sound: 'thud', w: 200, h: 120, x: 100, y: 100 });
    page.objects.push(sfx);
    const editor = editorOn(comic);
    cleanUps.push(setupSounds(editor));
    editor.select([sfx.id]);
    const tryButton = document.querySelector('.sounds-try');
    expect(tryButton).not.toBeNull();
    tryButton.click();
    expect(messages.last()).toEqual({ message: 'This browser cannot play sounds.', sticky: true });
  });

  it('a picture too big to paste', async () => {
    const messages = record();
    cleanUps.push(messages.stop);
    const editor = editorOn(comicOf(1));
    cleanUps.push(setupImages(editor));
    // Only the file's size and type are read before a picture is refused, so a
    // plain stand-in exercises the package's own refusal (no canvas needed).
    const file = { type: 'image/png', size: 30 * 1024 * 1024, name: 'huge.png' };
    const paste = new Event('paste', { bubbles: true });
    Object.defineProperty(paste, 'clipboardData', {
      value: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
        files: [file],
        types: ['Files'],
        getData: () => '',
      },
    });
    document.dispatchEvent(paste);
    await settle();
    expect(messages.last()).toEqual({
      message: 'That picture is 30.0 MB. Please choose one under 25 MB.',
      sticky: true,
    });
  });

  it('a print job that fails', async () => {
    const messages = record();
    cleanUps.push(messages.stop);
    const editor = editorOn(comicOf(1));
    registry.get('print').activate(editor);
    await settle(200);
    expect(messages.last()).toEqual({ message: 'Sorry, printing did not work. Please try again.', sticky: true });
  });
});

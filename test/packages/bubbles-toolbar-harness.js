// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The shared harness for the bubble toolbar's unit tests: an editor on one
 * story page holding real bubble objects, with the real toolbar built against
 * it (src/packages/bubbles/index.js setup()).
 *
 * The tests drive the buttons a child taps and then read the comic the model
 * holds, because the point of every check in these files is what was WRITTEN,
 * not what a label says. Nothing here mocks the undo stack: the toolbar's own
 * commands go through the real CommandStack.
 *
 * A plain-words message is recorded too: the toolbar says "Pick two bubbles to
 * join" through `app-message`, the same way every other package tells the child
 * something (src/main.js listens on the document).
 *
 * This file is not a test file itself (vitest runs test/**\/*.test.js).
 */
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { setup } from '../../src/packages/bubbles/index.js';

/** A bubble with a box, ready to place. */
export function bubble(props) {
  return createObject('bubble', { text: 'Hi!', w: 420, h: 260, ...props });
}

/** @type {(() => void)[]} */
const running = [];

/**
 * An editor on one story page holding `objects`, with the bubble toolbar
 * built against it, and a recorder for the plain-words messages it says.
 * @param {object[]} objects
 */
function launch(objects) {
  const comic = createComic('Test');
  const page = createPage('story', '1');
  page.objects.push(...objects);
  comic.pages.push(page);
  const editor = new Editor({ comic });
  editor.setCurrentPage(page.id);
  const messages = [];
  const listen = (e) => messages.push(e.detail);
  document.addEventListener('app-message', listen);
  const stop = setup(editor);
  return {
    editor,
    page,
    messages,
    comic,
    /** The saved shape of one bubble of the page. */
    at: (id) => page.objects.find((o) => o.id === id),
    /** Tap a toolbar button by its class, e.g. '.bubbles-join'. */
    tap(selector) {
      const el = document.querySelector(`.bubbles-pop ${selector}`);
      if (!el) throw new Error(`no toolbar button ${selector}`);
      el.click();
      return el;
    },
    stop() {
      stop();
      document.removeEventListener('app-message', listen);
    },
  };
}

/**
 * Launch a toolbar for one test and remember it, so afterEach() can take it
 * down again.
 * @param {object[]} objects
 */
export function make(objects) {
  const app = launch(objects);
  running.push(app.stop);
  return app;
}

/** Remove every toolbar a test built, and the panel's HTML with it. */
export function cleanup() {
  while (running.length) running.pop()();
  document.body.textContent = '';
}

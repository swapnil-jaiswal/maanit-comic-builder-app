// @vitest-environment jsdom
/**
 * The on-screen keyboard (src/ui/keyboard.js and src/ui/mobile-dialogs.css).
 *
 * On a phone the keyboard covers the bottom of the page, so a dialog that was
 * centred on the whole page ends up half behind it, and its Save button goes
 * under the keys. The browser does not move a modal dialog for us: the visual
 * viewport shrinks and the dialog stays where it was. So this module reads the
 * visual viewport and gives every open dialog the visible strip to live in.
 *
 * The tests play a 844 px tall phone with a 300 px keyboard - the size the
 * piece's acceptance check names - and ask whether a dialog's Save button, at
 * the dialog's own bottom edge, is still above the keys.
 *
 * The stylesheet test at the end guards the laptop: every rule must sit inside
 * the phone/touch media query, so a 1366x768 mouse machine gets nothing new.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  keyboardHeight, fitDialog, clearDialog, revealField, initKeyboard, isPhoneOrTouch,
} from '../../src/ui/keyboard.js';

/** A stand-in for the visual viewport object a browser keeps on window. */
function fakeViewport(height, offsetTop = 0) {
  /** @type {Map<string, Set<(event: object) => void>>} */
  const listeners = new Map();
  const view = {
    width: 390,
    height,
    offsetTop,
    offsetLeft: 0,
    pageTop: offsetTop,
    pageLeft: 0,
    scale: 1,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      const set = listeners.get(type);
      if (set) set.delete(fn);
    },
    /** Pretend the keyboard slid in (height smaller) or out (height full). */
    resizeTo(next) {
      view.height = next;
      const set = listeners.get('resize');
      if (set) for (const fn of set) fn({ type: 'resize', target: view });
    },
  };
  return view;
}

/** Remember the browser's own innerHeight so each test can put it back. */
const REAL_INNER_HEIGHT = window.innerHeight;

/** Set window.innerHeight, which jsdom only defines as a getter. */
function setInnerHeight(value) {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value });
}

/** A words dialog, as index.html has it, opened by hand. */
function makeDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'words-dialog';
  dialog.innerHTML = '<form method="dialog"><label for="words-text">Words</label>'
    + '<textarea id="words-text" rows="4"></textarea>'
    + '<div class="dialog-buttons"><button value="cancel">Cancel</button>'
    + '<button value="save" class="primary">Save</button></div></form>';
  document.body.append(dialog);
  dialog.setAttribute('open', '');
  return dialog;
}

describe('keyboardHeight: how much of the page the keys cover', () => {
  it('is 300 px for a 544 px view of an 844 px page', () => {
    expect(keyboardHeight({ height: 544, offsetTop: 0 }, 844)).toBe(300);
  });

  it('is 0 when nothing is covered, and when the phone has scrolled instead', () => {
    expect(keyboardHeight({ height: 844, offsetTop: 0 }, 844)).toBe(0);
    // iOS sometimes pans the page up instead of shrinking: the bottom of the
    // page is still the bottom of the page.
    expect(keyboardHeight({ height: 544, offsetTop: 300 }, 844)).toBe(0);
  });

  it('is 0 rather than negative for a browser without a visual viewport', () => {
    expect(keyboardHeight(null, 844)).toBe(0);
  });
});

describe('fitDialog: a dialog lives in the visible strip', () => {
  let dialog;

  beforeEach(() => {
    dialog = makeDialog();
  });

  afterEach(() => {
    dialog.remove();
  });

  it('fits the strip and lifts above 300 px of keys so Save stays in view', () => {
    const max = fitDialog(dialog, { height: 544, inset: 300 });
    // The box never runs past the keyboard: its bottom edge sits above the keys.
    expect(max).toBeLessThanOrEqual(544 - 12);
    expect(dialog.style.maxHeight).toBe(`${max}px`);
    expect(dialog.style.bottom).toBe('300px');
    // A dialog taller than the strip scrolls inside itself instead of growing.
    expect(dialog.style.overflowY).toBe('auto');
    expect(dialog.dataset.keyboardFit).toBe('1');
  });

  it('goes back to the plain centring when the keys are away', () => {
    fitDialog(dialog, { height: 544, inset: 300 });
    fitDialog(dialog, { height: 844, inset: 0 });
    expect(dialog.style.bottom).toBe('');
    expect(dialog.style.top).toBe('');
    // The inline margins go back to "auto", which centres it.
    expect(dialog.style.marginTop).toBe('');
    expect(dialog.style.marginBottom).toBe('');
    // It still fits the screen, which a tall dialog would not do on its own.
    expect(Number.parseFloat(dialog.style.maxHeight)).toBeLessThanOrEqual(844);
  });

  it('clearDialog puts every inline style back, and leaves other dialogs alone', () => {
    const other = document.createElement('dialog');
    other.setAttribute('open', '');
    document.body.append(other);

    fitDialog(dialog, { height: 544, inset: 300 });
    clearDialog(dialog);
    expect(dialog.style.maxHeight).toBe('');
    expect(dialog.style.bottom).toBe('');
    expect(dialog.style.overflowY).toBe('');
    expect(dialog.dataset.keyboardFit).toBeUndefined();

    // A dialog this module never fitted is not touched, and a package's own
    // inline styles on a fitted dialog stay put.
    other.style.color = 'red';
    clearDialog(other);
    expect(other.style.color).toBe('red');
    other.remove();
  });
});

describe('initKeyboard: the page reacts to the keyboard', () => {
  let view;
  let dialog;
  let stop;

  beforeEach(() => {
    setInnerHeight(844);
    view = fakeViewport(844);
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => view });
    dialog = makeDialog();
  });

  afterEach(() => {
    if (stop) stop();
    stop = null;
    dialog.remove();
    setInnerHeight(REAL_INNER_HEIGHT);
    delete window.visualViewport;
  });

  /** Start the watcher on this window, as the app does on a phone. */
  function start(phone = () => true) {
    const controller = initKeyboard({ win: window, doc: document, phone });
    stop = controller.stop;
    return controller;
  }

  it('marks the page and fits the open dialog when 300 px of keys arrive', async () => {
    const controller = start();
    controller.apply();

    view.resizeTo(544);
    await new Promise((done) => { setTimeout(done, 0); });

    expect(document.documentElement.dataset.keyboard).toBe('1');
    expect(document.documentElement.style.getPropertyValue('--kbd-inset')).toBe('300px');
    expect(document.documentElement.style.getPropertyValue('--kbd-height')).toBe('544px');

    const max = Number.parseFloat(dialog.style.maxHeight);
    const lifted = Number.parseFloat(dialog.style.bottom);
    // The dialog's bottom edge sits 300 px above the page's, which is exactly
    // where the keyboard starts; the whole box, Save included, is inside the
    // 544 px the child can see, with a gap to spare.
    expect(lifted).toBe(300);
    expect(max).toBeLessThanOrEqual(844 - lifted - 12);
    expect(lifted + max).toBeLessThanOrEqual(844);
  });

  it('unmarks the page and frees the dialog when the keys go away', async () => {
    const controller = start();
    controller.apply();
    view.resizeTo(544);
    await new Promise((done) => { setTimeout(done, 0); });

    view.resizeTo(844);
    await new Promise((done) => { setTimeout(done, 0); });

    expect(document.documentElement.dataset.keyboard).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--kbd-inset')).toBe('0px');
    expect(dialog.style.bottom).toBe('');
    expect(Number.parseFloat(dialog.style.maxHeight)).toBeLessThanOrEqual(844);
  });

  it('fits a dialog that is opened after the keys are already up', async () => {
    const controller = start();
    controller.apply();
    view.resizeTo(544);
    await new Promise((done) => { setTimeout(done, 0); });

    const later = document.createElement('dialog');
    document.body.append(later);
    later.setAttribute('open', '');
    // The open attribute is what the watcher listens for.
    await new Promise((done) => { setTimeout(done, 0); });

    expect(later.dataset.keyboardFit).toBe('1');
    expect(later.style.bottom).toBe('300px');
    later.remove();
  });

  it('does nothing at all on a laptop: no styles, no marks', () => {
    const controller = start(() => false);
    controller.apply();
    expect(dialog.dataset.keyboardFit).toBeUndefined();
    expect(dialog.getAttribute('style')).toBeFalsy();
    expect(document.documentElement.dataset.keyboard).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--kbd-inset')).toBe('');
  });

  it('stop() leaves the page as it found it', () => {
    const controller = start();
    controller.apply();
    controller.stop();
    stop = null;
    expect(document.documentElement.dataset.keyboard).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue('--kbd-inset')).toBe('');
    expect(dialog.dataset.keyboardFit).toBeUndefined();
  });
});

describe('revealField: the field the child is typing in is scrolled into view', () => {
  it('asks the field to show itself, now and once the keyboard has settled', () => {
    const field = document.createElement('textarea');
    document.body.append(field);
    const scroll = vi.fn();
    field.scrollIntoView = scroll;
    const timers = [];
    const immediateFrame = (fn) => fn();
    const win = { requestAnimationFrame: immediateFrame, setTimeout: (fn) => { timers.push(fn); } };

    revealField(field, win, 350);

    // Once at once, once on the next frame, and once more after the keyboard
    // has finished sliding in.
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(timers).toHaveLength(1);
    timers[0]();
    expect(scroll).toHaveBeenCalledTimes(3);
    field.remove();
  });
});

describe('isPhoneOrTouch', () => {
  /** A window whose matchMedia answers one query. */
  const winSaying = (match) => ({ matchMedia: (query) => ({ matches: query === match }) });

  it('counts the phone size and a coarse pointer, never the user agent', () => {
    expect(isPhoneOrTouch(winSaying('(max-width: 700px), (max-height: 500px)'))).toBe(true);
    expect(isPhoneOrTouch(winSaying('(pointer: coarse)'))).toBe(true);
    expect(isPhoneOrTouch(winSaying('something else'))).toBe(false);
  });
});

describe('src/ui/mobile-dialogs.css: nothing for a 1366x768 laptop', () => {
  // vitest's jsdom environment does not give import.meta.url a file: URL, so
  // the file is read from the project root, which is where vitest runs.
  const css = readFileSync('src/ui/mobile-dialogs.css', 'utf8');

  it('keeps every rule inside one phone/touch media query', () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const firstBrace = text.indexOf('{');
    expect(firstBrace).toBeGreaterThan(-1);
    // The only opening is the media query itself.
    expect(text.slice(0, firstBrace)).toMatch(/@media\s+\(max-width: 700px\),\s*\(max-height: 500px\),\s*\(pointer: coarse\)/);
    // Walk the braces: they close once, at the very end, so no rule leaks out.
    let depth = 0;
    let closedAt = -1;
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1;
      if (text[i] === '}') {
        depth -= 1;
        if (depth === 0) closedAt = i;
      }
    }
    expect(depth).toBe(0);
    expect(text.slice(closedAt + 1).trim()).toBe('');
  });

  it('never sets a text field under 16 px, which iOS would zoom', () => {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const sizes = [...text.matchAll(/font-size:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(sizes.length).toBeGreaterThan(0);
    for (const size of sizes) {
      // 1em and up is 16 px at the app's own text size; max(16px, ...) is safe too.
      const safe = /^max\(\s*16px\s*,/.test(size) || /^1(\.\d+)?em$/.test(size) || size === '16px';
      expect(safe, `font-size: ${size}`).toBe(true);
    }
  });
});

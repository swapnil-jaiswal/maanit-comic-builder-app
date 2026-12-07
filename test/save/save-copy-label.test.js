// @vitest-environment jsdom
/**
 * The words on the backup button (src/save/ui.js).
 *
 * The file the app writes is the editable copy: it can be opened again and
 * changed. On a phone the home-screen app and the browser keep separate
 * comics, so the words matter — a child has to know this is the file to move
 * their comic with (plan choice 5). The id and every test hook stay as they
 * were, so nothing that clicks `#save-file` has to change.
 *
 * The laptop has room for the plain truth instead of the long sentence: its
 * top bar also holds My comics, Open file and the zoom buttons, so the button
 * says "💾 Save a copy" there. Both labels are chosen by the same phone rule
 * the stylesheets and the rest of the phone work use
 * (`(max-width: 700px), (max-height: 500px)`), and the label follows a screen
 * that changes shape while the app is open — a screen that crosses the phone
 * rule (a turned phone, a split view, a small tablet).
 *
 * The reminder and the "could not be saved" line name the button too, so they
 * quote whatever words the button is showing: the child is always told the
 * words on screen, whichever shape the screen has.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PHONE_QUERY } from '../../src/core/shareFile.js';

/** The repository root vitest runs in (jsdom gives import.meta.url an http URL). */
const ROOT = process.cwd();

/** The module's own words, for the two lines that quote the button. */
const SOURCE = readFileSync(join(ROOT, 'src/save/ui.js'), 'utf8');

/** An answer for any query that is not the phone rule: never a match. */
function otherList(query) {
  return {
    media: query,
    matches: false,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  };
}

/**
 * Stand a media query list in for jsdom (which has no matchMedia at all) and
 * hand back the object, so a test can turn the screen over and fire the same
 * `change` event a real browser would.
 *
 * Only the phone rule is answered: it is the one query the button's words come
 * from, so a fake that matched every query would let a wrong one pass. Each
 * query asked is recorded, and any other query gets a list that never matches.
 *
 * With `oldSafari`, the list has only `addListener` — no `addEventListener` at
 * all — the way iOS Safari before 14 hands one over.
 * @param {boolean} matches
 * @param {{ oldSafari?: boolean }} [options]
 */
function fakeMedia(matches, { oldSafari = false } = {}) {
  /** @type {((e: { matches: boolean }) => void)[]} */
  const handlers = [];
  /** @type {string[]} */
  const asked = [];
  /** @type {any} */
  const list = {
    media: PHONE_QUERY,
    matches,
    onchange: null,
    removeEventListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
    addListener(handler) {
      handlers.push(handler);
    },
  };
  if (!oldSafari) {
    list.addEventListener = (type, handler) => {
      if (type === 'change') handlers.push(handler);
    };
  }
  window.matchMedia = (query) => {
    asked.push(query);
    return query === PHONE_QUERY ? list : otherList(query);
  };
  return {
    asked,
    /** Turn the screen over, and say so the way the browser does. */
    set(next) {
      list.matches = next;
      for (const handler of handlers) handler({ matches: next });
    },
    /** How many listeners the app put on the phone rule. */
    get listeners() {
      return handlers.length;
    },
  };
}

/**
 * Load the save module afresh, as a page would, with the screen as told.
 * Every import re-runs the module's own start-up: it is that start-up which
 * renames the button.
 * @param {boolean} isPhone
 * @param {{ oldSafari?: boolean }} [options]
 */
async function openPage(isPhone, options) {
  vi.resetModules();
  document.body.innerHTML = '<button type="button" id="save-file">💾 Save file</button>';
  const media = fakeMedia(isPhone, options);
  const mod = await import('../../src/save/ui.js');
  return { media, mod };
}

beforeEach(() => {
  vi.resetModules();
});

describe('the backup button', () => {
  it('says what the file is on a phone: an editable copy', async () => {
    await openPage(true);
    const button = document.getElementById('save-file');
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('💾 Save an editable copy');
    // The hook every test and the top bar use is unchanged.
    expect(button.id).toBe('save-file');
  });

  it('says the short, plain thing on a laptop: save a copy', async () => {
    await openPage(false);
    const button = document.getElementById('save-file');
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('💾 Save a copy');
    expect(button.id).toBe('save-file');
    // The words still name the thing: the copy a child can open again.
    expect(button.textContent).toContain('Save a copy');
  });

  it('follows a screen that changes shape while the app is open', async () => {
    const { media } = await openPage(false);
    const button = document.getElementById('save-file');
    expect(button.textContent).toBe('💾 Save a copy');

    // A screen that crosses the phone rule — a turned phone, a split view, a
    // small tablet — is a phone-shaped screen now.
    media.set(true);
    expect(button.textContent).toBe('💾 Save an editable copy');

    // And back the other way, to a screen with room for the short words.
    media.set(false);
    expect(button.textContent).toBe('💾 Save a copy');
  });

  it('follows the screen on an old Safari that only has addListener', async () => {
    const { media } = await openPage(false, { oldSafari: true });
    const button = document.getElementById('save-file');
    expect(button.textContent).toBe('💾 Save a copy');

    // The listener arrived through addListener alone, and the words flip both
    // ways with the screen.
    expect(media.listeners).toBeGreaterThan(0);

    media.set(true);
    expect(button.textContent).toBe('💾 Save an editable copy');

    media.set(false);
    expect(button.textContent).toBe('💾 Save a copy');
  });

  it('asks the phone rule, and only the phone rule', async () => {
    const { media } = await openPage(true);
    expect(media.asked.length).toBeGreaterThan(0);
    for (const query of media.asked) expect(query).toBe(PHONE_QUERY);
  });

  it('keeps its words when the browser cannot answer the phone rule', async () => {
    vi.resetModules();
    document.body.innerHTML = '<button type="button" id="save-file">💾 Save file</button>';
    window.matchMedia = () => {
      throw new Error('no media queries here');
    };
    // The import itself must not throw: the page keeps working, in the words
    // of a screen with room for the short ones.
    const mod = await import('../../src/save/ui.js');
    expect(document.getElementById('save-file').textContent).toBe('💾 Save a copy');
    expect(() => mod.watchSaveLabel()).not.toThrow();

    // A browser that answers `undefined` rather than a list is no worse.
    window.matchMedia = () => undefined;
    expect(() => mod.watchSaveLabel()).not.toThrow();
  });

  it('is found by its old id, and its label is not a guess', async () => {
    await openPage(false);
    const buttons = [...document.querySelectorAll('#save-file')];
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).not.toContain('Save file');
  });
});

describe('the words the app quotes back to the child', () => {
  it("quotes the laptop's own words on a laptop", async () => {
    const { mod } = await openPage(false);
    expect(mod.saveLabelNow()).toBe('💾 Save a copy');
    // The same words the button is showing, read from the button itself.
    expect(mod.saveLabelNow()).toBe(document.getElementById('save-file').textContent);
  });

  it("quotes the phone's long words on a phone", async () => {
    const { mod } = await openPage(true);
    expect(mod.saveLabelNow()).toBe('💾 Save an editable copy');
    expect(mod.saveLabelNow()).toBe(document.getElementById('save-file').textContent);
  });

  it('falls back to the phone rule when there is no button to read', async () => {
    const { mod } = await openPage(false);
    document.body.innerHTML = '';
    expect(mod.saveLabelNow()).toBe('💾 Save a copy');
    // And reads words it did not write itself, so the quote is the button's.
    document.body.innerHTML = '<button type="button" id="save-file">💾 Save file</button>';
    expect(mod.saveLabelNow()).toBe('💾 Save file');
  });

  it("builds the reminder and the error line from the button's words", async () => {
    // Both lines read the button, so neither can name words that are not on
    // screen: a quoted label typed into the source is the bug this guards.
    expect(SOURCE).toContain('Please use "${saveLabelNow()}" now.');
    expect(SOURCE).toContain('Tip: press "${saveLabelNow()}" to keep a copy');
    expect(SOURCE).not.toMatch(/Please use "💾 Save an editable copy"/);
    expect(SOURCE).not.toMatch(/Tip: press "💾 Save an editable copy"/);
    expect(SOURCE).not.toMatch(/Tip: press "Save an editable copy"/);
  });
});

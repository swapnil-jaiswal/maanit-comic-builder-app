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
 * that changes shape while the app is open, such as a turned tablet.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * Stand a media query list in for jsdom (which has no matchMedia at all) and
 * hand back the object, so a test can turn the screen over and fire the same
 * `change` event a real browser would.
 * @param {boolean} matches
 */
function fakeMedia(matches) {
  /** @type {((e: { matches: boolean }) => void)[]} */
  const handlers = [];
  const list = {
    media: '(max-width: 700px), (max-height: 500px)',
    matches,
    onchange: null,
    addEventListener(type, handler) {
      if (type === 'change') handlers.push(handler);
    },
    removeEventListener() {},
    addListener(handler) {
      handlers.push(handler);
    },
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  };
  window.matchMedia = () => list;
  return {
    /** Turn the screen over, and say so the way the browser does. */
    set(next) {
      list.matches = next;
      for (const handler of handlers) handler({ matches: next });
    },
  };
}

/**
 * Load the save module afresh, as a page would, with the screen as told.
 * Every import re-runs the module's own start-up: it is that start-up which
 * renames the button.
 * @param {boolean} isPhone
 */
async function openPage(isPhone) {
  vi.resetModules();
  document.body.innerHTML = '<button type="button" id="save-file">💾 Save file</button>';
  const media = fakeMedia(isPhone);
  await import('../../src/save/ui.js');
  return media;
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
    const media = await openPage(false);
    const button = document.getElementById('save-file');
    expect(button.textContent).toBe('💾 Save a copy');

    // A tablet turned upright: it is a phone-shaped screen now.
    media.set(true);
    expect(button.textContent).toBe('💾 Save an editable copy');

    // And back the other way, to a screen with room for the short words.
    media.set(false);
    expect(button.textContent).toBe('💾 Save a copy');
  });

  it('is found by its old id, and its label is not a guess', async () => {
    await openPage(false);
    const buttons = [...document.querySelectorAll('#save-file')];
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).not.toContain('Save file');
  });
});

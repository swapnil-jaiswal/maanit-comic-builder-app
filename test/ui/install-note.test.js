// @vitest-environment jsdom
/**
 * The first-run note about the home-screen app and the browser copy
 * (src/ui/installNote.js). Both the "seen" flag and the phone test are stubs,
 * so only the wiring is exercised: it shows once, on a phone or a tablet, in
 * words a child can follow, and it goes away for good.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  setupInstallNote,
  initInstallNote,
  NOTE_KEY,
  NOTE_LINES,
  NOTE_BUTTON,
  SMALL_SCREEN,
} from '../../src/ui/installNote.js';

/** A storage that keeps values, like the browser's, without the browser. */
function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: vi.fn((key) => (map.has(key) ? map.get(key) : null)),
    setItem: vi.fn((key, value) => map.set(key, String(value))),
  };
}

/** The "is this a phone?" test, answered by the test itself. */
const phone = () => true;
const laptop = () => false;

/**
 * A `matchMedia` that answers the phone rule as a given size would, with the
 * listener methods the label code uses. The note is not fed its words: it asks
 * the same question the button's label asks (src/save/ui.js's `saveLabelNow`).
 * @param {(query: string) => boolean} matchesFor
 */
function matchMediaAnswering(matchesFor) {
  return vi.fn((query) => ({
    matches: Boolean(matchesFor(query)),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
}

function noteFrom(document) {
  return document.querySelector('[data-install-note]');
}

/**
 * A `matchMedia` whose phone rule the test can turn over.
 *
 * The note listens to the same rule the Save button's label does
 * (src/ui/installNote.js and src/save/ui.js), so a test has to be able to hand
 * its listeners the `change` event a browser sends when a tablet is turned or a
 * window is resized. Only the note's own query is answered.
 */
function phoneRule() {
  /** @type {((event: { matches: boolean }) => void)[]} */
  const handlers = [];
  const list = {
    media: SMALL_SCREEN,
    matches: false,
    addEventListener(type, handler) {
      if (type === 'change' && !handlers.includes(handler)) handlers.push(handler);
    },
    removeEventListener(type, handler) {
      if (type !== 'change') return;
      const at = handlers.indexOf(handler);
      if (at !== -1) handlers.splice(at, 1);
    },
    addListener: vi.fn(),
    removeListener: vi.fn(),
  };
  return {
    matchMedia: vi.fn((query) => (query === SMALL_SCREEN ? list : {
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })),
    set(matches) {
      list.matches = matches;
      for (const handler of handlers) handler({ matches });
    },
    get listeners() {
      return handlers.length;
    },
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the first-run note', () => {
  it('shows on a phone-sized or touch screen', () => {
    const storage = memoryStorage();
    const note = setupInstallNote({ storage, isSmallScreen: phone });
    expect(note.isVisible()).toBe(true);
    const element = noteFrom(document);
    expect(element).not.toBeNull();
    expect(element.hidden).toBe(false);
    expect(element.textContent).toContain(NOTE_LINES[0]);
  });

  it('never shows on a large screen with a mouse, so the laptop is unchanged', () => {
    const storage = memoryStorage();
    const note = setupInstallNote({ storage, isSmallScreen: laptop });
    expect(note.isVisible()).toBe(false);
    expect(noteFrom(document)).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('says that the two piles are separate, and names both buttons', () => {
    // A phone: the Save button reads its long sentence there (src/save/ui.js).
    document.body.innerHTML = '<button type="button" id="save-file">💾 Save an editable copy</button>';
    setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    const text = noteFrom(document).textContent;
    expect(text.toLowerCase()).toContain('separate');
    // The two buttons that already exist, exactly as they are labelled.
    expect(text).toContain('Save an editable copy');
    expect(text).toContain('Open file');
  });

  it("quotes the words on the button, whatever they are", () => {
    // The note never types the button's words itself: it asks the button. A
    // label written into the note is the finding this guards.
    document.body.innerHTML = '<button type="button" id="save-file">💾 Save a copy</button>';
    setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    const text = noteFrom(document).textContent;
    expect(text).toContain('tap 💾 Save a copy,');
    expect(text).not.toContain('Save an editable copy');
  });

  it("quotes the phone's long words on a phone", () => {
    // 390x844: the phone rule matches, so the button is renamed to the long
    // sentence and the note must say that.
    vi.stubGlobal('matchMedia', matchMediaAnswering(() => true));
    setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    expect(noteFrom(document).textContent).toContain('tap 💾 Save an editable copy,');
  });

  it('quotes the short words on an iPad, which shows the note but is not a phone', () => {
    // 1024x768 with a finger: the note is for a finger, and it shows, but the
    // button reads the laptop's short words (the phone rule is 700 px wide,
    // 500 px tall), so the note must name those and not the long sentence it
    // used to name.
    vi.stubGlobal('matchMedia', matchMediaAnswering(() => false));
    setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    const text = noteFrom(document).textContent;
    expect(text).toContain('tap 💾 Save a copy,');
    expect(text).not.toContain('Save an editable copy');
  });

  it('quotes the button again when the phone rule flips while the note is open', () => {
    // A tablet whose note is up: it is there because of the finger, and it
    // opened while the button said the short words (a wide tablet is no phone).
    document.body.innerHTML = '<button type="button" id="save-file">💾 Save a copy</button>';
    const rule = phoneRule();
    vi.stubGlobal('matchMedia', rule.matchMedia);
    setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    expect(noteFrom(document).textContent).toContain('tap 💾 Save a copy,');

    // The screen is turned over and crosses the phone rule. The button's own
    // listener renames it (src/save/ui.js), and the note -- listening to the
    // same rule -- must stop naming words that are no longer on the screen.
    document.getElementById('save-file').textContent = '💾 Save an editable copy';
    expect(rule.listeners, 'the note follows the phone rule, as the button does').toBeGreaterThan(0);
    rule.set(true);

    const after = noteFrom(document).textContent;
    expect(after).toContain('tap 💾 Save an editable copy,');
    expect(after).not.toContain('Save a copy,');
  });

  it('listens from the start, so a window that shrinks shows the note it skipped', () => {
    // A session can begin on a big screen with a mouse and be made small later
    // (a tablet turned up, a window dragged narrow). The note is unread, so it
    // must arrive when the screen becomes one -- not stay away because the very
    // first look showed nothing to do.
    const rule = phoneRule();
    vi.stubGlobal('matchMedia', rule.matchMedia);
    let small = false;
    const note = setupInstallNote({ storage: memoryStorage(), isSmallScreen: () => small });
    expect(note.isVisible()).toBe(false);
    expect(noteFrom(document)).toBeNull();
    expect(rule.listeners, 'an unread note listens even before it has anything to show').toBeGreaterThan(0);

    small = true;
    rule.set(true);
    expect(note.isVisible()).toBe(true);
    expect(noteFrom(document).hidden).toBe(false);
  });

  it('starts no listener once it has been read', () => {
    // The listener exists to bring a note that has not been read yet; a note
    // that is never coming back must not keep a closure over the page.
    const rule = phoneRule();
    vi.stubGlobal('matchMedia', rule.matchMedia);
    const storage = memoryStorage({ [NOTE_KEY]: '1' });
    setupInstallNote({ storage, isSmallScreen: laptop });
    expect(rule.listeners).toBe(0);
  });

  it('takes its phone-rule listener off when it is dismissed', () => {
    // A note that has been read for good has no more words to keep up to date,
    // and a listener left behind is a live closure over the whole note for the
    // rest of the session: it would run "is this still unseen?" on every turn
    // of a tablet, forever, after the note is gone.
    const rule = phoneRule();
    vi.stubGlobal('matchMedia', rule.matchMedia);
    const note = setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    expect(rule.listeners, 'it listens while it is up, as the button does').toBeGreaterThan(0);

    note.dismiss();
    expect(rule.listeners, 'and nothing is left listening once it is gone').toBe(0);

    // The shape flips with the note gone: nothing throws, and nothing comes back.
    expect(() => rule.set(true)).not.toThrow();
    expect(note.isVisible()).toBe(false);
  });

  it('shows only the API its callers use: one note, no dead handles', () => {
    // `requote` was exported and never called; `refresh` already re-quotes when
    // the note is shown. A second way to do the same thing is a second thing to
    // keep working.
    const note = setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    expect(Object.keys(note).sort()).toEqual(['dismiss', 'element', 'isVisible', 'refresh']);
  });

  it('remembers being read, and does not come back', () => {
    const storage = memoryStorage();
    const note = setupInstallNote({ storage, isSmallScreen: phone });
    note.dismiss();
    expect(storage.map.get(NOTE_KEY)).toBe('1');
    expect(note.isVisible()).toBe(false);

    document.body.innerHTML = '';
    const again = setupInstallNote({ storage, isSmallScreen: phone });
    expect(again.isVisible()).toBe(false);
    expect(noteFrom(document)).toBeNull();
  });

  it('comes back when the browser refuses to remember, without throwing', () => {
    const storage = {
      getItem: () => {
        throw new Error('private browsing');
      },
      setItem: () => {
        throw new Error('private browsing');
      },
    };
    const note = setupInstallNote({ storage, isSmallScreen: phone });
    expect(note.isVisible()).toBe(true);
    expect(() => note.dismiss()).not.toThrow();
    expect(note.isVisible()).toBe(false);
  });

  it('is a note, not a dialog: it cannot block a tool', () => {
    setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    expect(document.querySelector('dialog')).toBeNull();
    const element = noteFrom(document);
    expect(element.tagName).toBe('ASIDE');
    expect(element.getAttribute('role')).toBe('note');
  });

  it('has one real button, in words a child reads', () => {
    const onDismiss = vi.fn();
    setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone, onDismiss });
    const button = document.querySelector('[data-install-note-close]');
    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    expect(button.textContent).toBe(NOTE_BUTTON);
    button.click();
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(noteFrom(document).hidden).toBe(true);
  });

  it('is available under the name the shell wiring uses', () => {
    expect(initInstallNote).toBe(setupInstallNote);
  });
});

// @vitest-environment jsdom
/**
 * The first-run note follows the FINGER rule as well as the size rule
 * (src/ui/installNote.js).
 *
 * The note is for phones and tablets, which it decides by two media queries:
 * a small window and `(pointer: coarse)`. A 2-in-1 laptop is wide, so its size
 * rule never moves when it is folded into a tablet -- only the pointer rule
 * does. A note that listened to the size rule alone stayed away until the next
 * reload, which is the one crossing this file is about.
 *
 * Both rules are handed over by a stub `matchMedia`, so the test turns the
 * pointer rule over the way a browser would and reads the note's answer.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { setupInstallNote, NOTE_KEY, POINTER_COARSE, SMALL_SCREEN } from '../../src/ui/installNote.js';

/** A storage that keeps values, like the browser's, without the browser. */
function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

/**
 * A `matchMedia` with one rule per query, whose listeners a test can hand the
 * `change` event a browser sends when a 2-in-1 laptop is folded or unfolded.
 */
function rules() {
  /** @type {Map<string, { matches: boolean, handlers: Function[] }>} */
  const lists = new Map();
  const listFor = (query) => {
    if (!lists.has(query)) lists.set(query, { matches: false, handlers: [] });
    return lists.get(query);
  };
  const matchMedia = vi.fn((query) => {
    const entry = listFor(query);
    return {
      media: query,
      get matches() { return entry.matches; },
      addEventListener(type, handler) {
        if (type === 'change' && !entry.handlers.includes(handler)) entry.handlers.push(handler);
      },
      removeEventListener(type, handler) {
        if (type !== 'change') return;
        const at = entry.handlers.indexOf(handler);
        if (at !== -1) entry.handlers.splice(at, 1);
      },
    };
  });
  return {
    matchMedia,
    /** Turn one rule over, as a browser does, and let its listeners hear it. */
    set(query, matches) {
      const entry = listFor(query);
      entry.matches = matches;
      for (const handler of [...entry.handlers]) handler({ matches, media: query });
    },
    listeners(query) {
      return listFor(query).handlers.length;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
});

describe('the install note on a 2-in-1 laptop', () => {
  it('comes up when the pointer turns coarse, on a window that never changed size', () => {
    const media = rules();
    vi.stubGlobal('matchMedia', media.matchMedia);
    // A wide touchscreen laptop with a mouse: neither rule matches yet.
    const note = setupInstallNote({ storage: memoryStorage() });
    expect(note.isVisible(), 'nothing to say to a mouse on a big window').toBe(false);
    // Its owner folds it into a tablet. The window stays 1366 wide; the pointer
    // is a finger now.
    media.set(POINTER_COARSE, true);
    expect(note.isVisible(), 'the note came up for the finger').toBe(true);
    expect(note.element.textContent).toContain('Two piles of comics');
  });

  it('goes away again when the pointer turns fine, and comes back with it', () => {
    const media = rules();
    vi.stubGlobal('matchMedia', media.matchMedia);
    const note = setupInstallNote({ storage: memoryStorage() });
    media.set(POINTER_COARSE, true);
    expect(note.isVisible()).toBe(true);
    // Unfolded: back to the mouse, and not read, so it comes back on the next
    // fold rather than being lost.
    media.set(POINTER_COARSE, false);
    expect(note.isVisible(), 'a mouse on a wide window hides the note').toBe(false);
    media.set(POINTER_COARSE, true);
    expect(note.isVisible()).toBe(true);
  });

  it('listens to both rules, and takes both listeners off when it is read', () => {
    const media = rules();
    vi.stubGlobal('matchMedia', media.matchMedia);
    const note = setupInstallNote({ storage: memoryStorage() });
    expect(media.listeners(POINTER_COARSE), 'the pointer rule is listened to').toBe(1);
    expect(media.listeners(SMALL_SCREEN), 'and so is the size rule').toBe(1);
    note.dismiss();
    expect(media.listeners(POINTER_COARSE), 'no listener is left behind').toBe(0);
    expect(media.listeners(SMALL_SCREEN), 'on either rule').toBe(0);
  });

  it('stays away for good once the child has read it', () => {
    const media = rules();
    vi.stubGlobal('matchMedia', media.matchMedia);
    setupInstallNote({ storage: memoryStorage({ [NOTE_KEY]: '1' }) });
    expect(media.listeners(POINTER_COARSE), 'a read note installs nothing').toBe(0);
    media.set(POINTER_COARSE, true);
    expect(document.querySelector('[data-install-note]'), 'no note is drawn').toBe(null);
  });
});

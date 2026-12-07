// @vitest-environment jsdom
/**
 * The first-run note about the home-screen app and the browser copy
 * (src/ui/installNote.js). Both the "seen" flag and the phone test are stubs,
 * so only the wiring is exercised: it shows once, on a phone or a tablet, in
 * words a child can follow, and it goes away for good.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  setupInstallNote,
  initInstallNote,
  NOTE_KEY,
  NOTE_LINES,
  NOTE_BUTTON,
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

function noteFrom(document) {
  return document.querySelector('[data-install-note]');
}

beforeEach(() => {
  document.body.innerHTML = '';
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
    setupInstallNote({ storage: memoryStorage(), isSmallScreen: phone });
    const text = noteFrom(document).textContent;
    expect(text.toLowerCase()).toContain('separate');
    // The two buttons that already exist, exactly as they are labelled.
    expect(text).toContain('Save an editable copy');
    expect(text).toContain('Open file');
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

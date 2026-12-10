/**
 * The first-run note: comics live in two places.
 *
 * Once Comic Studio can be added to a home screen (the manifest and icons next
 * to this file), the home-screen app and the page in the browser become two
 * separate piles of comics. Each has its own storage, so a comic made in one is
 * not in the other, and a child who does not know that thinks their comic has
 * vanished. This note says it once, in plain words, and shows how to move a
 * comic across with the two buttons that already exist.
 *
 * There is deliberately no "install this app" button anywhere: the plan says no
 * install nag. The note only explains the two piles, and it remembers being
 * read.
 *
 * It is not a dialog. It sits over the page in the corner of the stage, so it
 * cannot block a tool, and it goes away with one 44 px button.
 *
 * Wiring: mob-shell calls `setupInstallNote()` once at startup (also exported
 * as `initInstallNote`, the name the plan uses). It draws nothing on a big
 * screen with a mouse, so a 1366x768 laptop never sees it.
 */
// The note's phone look (src/ui/mobile-install-note.css) arrives from
// src/main.js's single eager glob of ui/mobile-*.css, in that order.
import { saveLabelNow } from '../save/ui.js';

/** Where the "I have read this" flag is kept, beside the app's other flags. */
export const NOTE_KEY = 'comic-studio.install-note-seen';

/** The phone-sized or finger-driven screens this note is for. */
export const SMALL_SCREEN = '(max-width: 700px), (max-height: 500px)';

/**
 * A finger-driven screen, whatever its size: a tablet, a touchscreen laptop
 * whose owner has just put a finger on it, a 2-in-1 turned into a tablet.
 *
 * It is a rule of its own beside SMALL_SCREEN because it can turn over on its
 * own: `(max-width)` changes when a window is dragged, this one when the device
 * that drives the page changes. A note that only listened to the size rule
 * would keep its listener on a rule that never moves while a 2-in-1 laptop is
 * folded into a tablet, and the note -- which is exactly for the two piles a
 * home-screen install makes -- would not come up until the next reload.
 */
export const POINTER_COARSE = '(pointer: coarse)';

export const NOTE_TITLE = 'Two piles of comics';

/**
 * The first sentence a child reads. One sentence a line: the note is short
 * enough for a child to finish.
 *
 * The second sentence names the Save button, and the button's words depend on
 * the shape of the screen -- the long sentence on a phone, the short one on a
 * laptop, and a tablet that is wide enough not to be a phone reads the short
 * one too. So those words are not written here: `moveLine` asks the button
 * itself, every time the note opens, and the note never names a button that is
 * not on the screen (finding: the note said "Save an editable copy" on an iPad
 * whose button said "Save a copy").
 */
export const NOTE_LINES = Object.freeze([
  'Comic Studio on your home screen and Comic Studio in your browser keep separate comics. Nothing moves between them on its own.',
]);

/**
 * The second sentence, quoting the Save button's own words as they are now.
 * @param {string} saveWords what the backup button says, e.g. "💾 Save a copy"
 * @returns {string}
 */
export function moveLine(saveWords) {
  return `To move a comic across, open it and tap ${saveWords}, then tap Open file in the other one.`;
}

/** The one button, in the child's words. */
export const NOTE_BUTTON = 'Got it';

/** localStorage, or null when the browser refuses it (private browsing). */
function safeStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/**
 * Is this a phone, a tablet or anything else with a finger? Never the user
 * agent: the same rule the mobile stylesheets use.
 */
function defaultIsSmallScreen() {
  const match = typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia : null;
  if (!match) return false;
  try {
    return Boolean(match(SMALL_SCREEN).matches || match(POINTER_COARSE).matches);
  } catch {
    return false;
  }
}

/**
 * Show the note once, on a small or touch screen.
 *
 * @param {object} [options]
 * @param {{ getItem: (k: string) => string | null, setItem: (k: string, v: string) => void } | null} [options.storage]
 *   where the "seen" flag lives; a stub in the tests
 * @param {() => boolean} [options.isSmallScreen]  the phone/touch test; a stub in the tests
 * @param {HTMLElement} [options.container]  where to put it, `document.body` here
 * @param {() => void} [options.onDismiss]  called after it goes away
 * @returns {{ element: HTMLElement, dismiss: () => void, isVisible: () => boolean }}
 */
export function setupInstallNote({
  storage = safeStorage(),
  isSmallScreen = defaultIsSmallScreen,
  container = /** @type {HTMLElement | null} */ (globalThis.document ? globalThis.document.body : null),
  onDismiss = () => {},
} = {}) {
  const doc = globalThis.document;
  /** A browser without a document (a test harness) gets nothing to show. */
  const element = /** @type {any} */ (doc ? doc.createElement('aside') : null);
  /** The sentence that names the Save button; its words are set on opening. */
  let moveParagraph = null;
  /** Takes the phone-rule listener off again; null until the note is shown. */
  let stopScreen = /** @type {null | (() => void)} */ (null);
  if (element) {
    element.className = 'install-note';
    element.dataset.installNote = '';
    element.setAttribute('role', 'note');
    element.setAttribute('aria-labelledby', 'install-note-title');
    element.hidden = true;

    const heading = doc.createElement('h2');
    heading.className = 'install-note-title';
    heading.id = 'install-note-title';
    heading.textContent = NOTE_TITLE;

    const body = doc.createElement('div');
    body.className = 'install-note-text';
    for (const line of NOTE_LINES) {
      const paragraph = doc.createElement('p');
      paragraph.textContent = line;
      body.append(paragraph);
    }
    moveParagraph = doc.createElement('p');
    body.append(moveParagraph);

    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'install-note-close';
    button.dataset.installNoteClose = '';
    button.textContent = NOTE_BUTTON;
    button.addEventListener('click', dismiss);

    element.append(heading, body, button);
  }

  const read = () => {
    try {
      return storage ? storage.getItem(NOTE_KEY) : null;
    } catch {
      return null;
    }
  };

  function remember() {
    try {
      storage && storage.setItem(NOTE_KEY, '1');
    } catch {
      // Private browsing: the note simply comes back next visit.
    }
  }

  function dismiss() {
    remember();
    if (element) element.hidden = true;
    // Nothing left to keep up to date: the note does not come back.
    if (stopScreen) {
      stopScreen();
      stopScreen = null;
    }
    onDismiss();
  }

  /** Read the flag, and put the note up only while it is unread and useful. */
  function refresh() {
    const show = Boolean(element) && read() !== '1' && Boolean(isSmallScreen());
    if (!show) {
      if (element) element.hidden = true;
      return false;
    }
    if (element && !element.isConnected && container) container.append(element);
    // The button's words as they are now, every time the note opens: a tablet
    // that is not a phone reads the short words, a phone the long sentence.
    if (moveParagraph) moveParagraph.textContent = moveLine(saveLabelNow());
    if (element) element.hidden = false;
    // One listener, however many times it is opened: the shape can change while
    // the note is up, and a note hidden by a growing window comes back when the
    // window shrinks again, so it keeps listening until it is dismissed.
    if (!stopScreen) watchScreen();
    return true;
  }

  // An unread note listens from the start, not from the moment it is first
  // shown: the screen it starts on may be the wrong one, and the crossing after
  // that is the one that brings it. A note that has been read installs nothing.
  if (read() !== '1') watchScreen();
  refresh();

  /**
   * Follow the phone rule from the start, while the note is unread.
   *
   * "The phone rule" is two rules: the size one (SMALL_SCREEN) and the finger
   * one (POINTER_COARSE). A 2-in-1 laptop folded into a tablet crosses only the
   * second, and a child on one is exactly who the two-piles note is for, so
   * both are listened to, and the first stop takes both off.
   *
   * The note is only shown on a small or finger-sized screen, but the screen
   * that starts a session is not the one it ends on: a tablet turned up, a
   * window dragged narrow, a phone handed from a parent's laptop-sized window
   * to the child. A listener installed only when the note is first shown never
   * hears that first crossing, so the note that the laptop-sized start skipped
   * was skipped for the rest of the session. `setupInstallNote` installs it
   * before the first look, for every unread note; `refresh` puts the note up
   * when the rule arrives.
   *
   * The sentence quotes the Save button, and the button is renamed by the same
   * phone rule on the same `change` event (src/save/ui.js's `watchSaveLabel`).
   * A tablet turned over, or a phone put into a split view, crosses that rule
   * with the note still on screen; without this, the note would go on naming
   * the words from the shape the screen had a moment ago. The listener is the
   * one the button uses, and it asks the note the same question the note asks
   * itself when it opens: are those words still the button's?
   *
   * The visibility follows the rule too -- that is what `refresh` does -- so a
   * window that grows out of the note's sizes puts it away, as it would have
   * if the note had not been up yet.
   *
   * It is taken off again on dismiss, and never installed for a note that has
   * been read: a note that is gone for good keeps no listener alive in a page a
   * child leaves open all afternoon.
   */
  function watchScreen() {
    const match = typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia : null;
    if (!match) return;
    /** One stop per rule this note listens to; empty when neither exists. */
    const stops = [];
    // Both rules, not only the size one: a 2-in-1 laptop becomes a finger
    // screen without changing size, and that crossing is the one that brings
    // the note there (see POINTER_COARSE).
    for (const query of [SMALL_SCREEN, POINTER_COARSE]) {
      /** @type {MediaQueryList | null} */
      let list = null;
      try {
        list = match(query);
      } catch {
        list = null;
      }
      if (!list) continue;
      const onChange = () => refresh();
      if (list.removeEventListener) {
        list.addEventListener('change', onChange);
        stops.push(() => list.removeEventListener('change', onChange));
      } else if (list.addListener) {
        list.addListener(onChange);
        stops.push(() => list.removeListener(onChange));
      }
    }
    if (stops.length === 0) return;
    stopScreen = () => {
      for (const stop of stops) stop();
    };
  }

  return {
    element,
    dismiss,
    isVisible: () => Boolean(element && element.isConnected && !element.hidden),
    refresh,
  };
}

/** The name the plan gives this hook, so the shell can wire it either way. */
export const initInstallNote = setupInstallNote;

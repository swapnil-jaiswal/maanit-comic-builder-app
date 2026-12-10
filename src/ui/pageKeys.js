/**
 * Page Up and Page Down turn the page (piece A3b, quick fixes outside My stuff).
 *
 * A child who has just drawn page 1 presses Page Down and page 2 is there, the
 * same key a book's reader uses, without hunting for the thumbnail in the strip.
 * The two keys stop at the ends instead of wrapping round, so a long press on
 * page 1 does not jump to the last page.
 *
 * No import of the canvas, the strip or a package: the keys only ask the editor
 * for its page list and its go-to-page, which the strip already listens to.
 */

/** Elements that take every key: a field the child is typing in. */
const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/**
 * The page a key goes to, or null for no page at all.
 *
 * Only Page Down and Page Up are ours: every other key, a page that is not in
 * the list (a stale id after an undo) and an empty list all give null, so the
 * caller does nothing and the key keeps its own job.
 *
 * @param {string[] | null | undefined} pageIds the comic's pages, in order
 * @param {string | null | undefined} currentId the page on screen
 * @param {string} key the pressed key, as the browser spells it
 * @returns {string | null} the neighbouring page's id, null at the ends
 */
export function pageAfterKey(pageIds, currentId, key) {
  if (!Array.isArray(pageIds)) return null;
  if (key !== 'PageDown' && key !== 'PageUp') return null;
  const at = pageIds.indexOf(/** @type {string} */ (currentId));
  if (at < 0) return null;
  const next = at + (key === 'PageDown' ? 1 : -1);
  if (next < 0 || next >= pageIds.length) return null;
  return pageIds[next];
}

/**
 * True for a field the child is typing in, as src/packages/images/index.js
 * means it: Page Up and Page Down walk the text there, not the pages.
 * @param {EventTarget | null} target the focused element
 * @returns {boolean}
 */
function isTyping(target) {
  return target instanceof Element && !!target.closest(TYPING);
}

/**
 * Page Up and Page Down change the page, unless something else has the child's
 * attention: a field being typed in, an open dialog, a moment the app is busy
 * (the pen owns the page while a line is being drawn), or a pointer that is
 * held down (dragging a picture or a panel across the page must never turn the
 * page out from under it).
 *
 * The key is only taken away from the stage - preventDefault - when a page
 * change really happened: at the first and last page the stage keeps its own
 * scroll, which is how a child gets to the bottom of a tall page.
 *
 * The listener is on the WINDOW, in the bubble phase, which is the last stop of
 * a key press: every package's own handler has already run by then, so a key a
 * package has taken (`event.defaultPrevented`) is left alone. Register it after
 * the packages are loaded (main.js) so it also runs after their window
 * listeners, not before them.
 *
 * @param {import('../core/editor.js').Editor} editor
 * @param {{ isBusy?: () => boolean }} [options]
 * @returns {() => void} call to undo the setup
 */
export function setupPageKeys(editor, { isBusy } = {}) {
  /** True from pointerdown to pointerup: a drag owns the page until it ends. */
  let held = false;
  const hold = () => { held = true; };
  const release = () => { held = false; };

  /** @param {KeyboardEvent} event */
  function onKeyDown(event) {
    // Already answered (a package took the key), or a browser shortcut.
    if (event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTyping(event.target)) return;
    if (document.querySelector('dialog[open]')) return; // keys belong to the open dialog
    if (held) return; // a drag is under way
    if (typeof isBusy === 'function' && isBusy()) return;
    const comic = editor.comic;
    const pageIds = comic && Array.isArray(comic.pages) ? comic.pages.map((page) => page.id) : [];
    const next = pageAfterKey(pageIds, editor.currentPageId, event.key);
    if (!next) return;
    event.preventDefault();
    editor.setCurrentPage(next);
  }

  window.addEventListener('keydown', onKeyDown);
  // Every way a drag can start and end: a pen and a finger send pointer
  // events, a mouse sends both, and a drag that leaves the window still ends.
  window.addEventListener('pointerdown', hold, true);
  window.addEventListener('mousedown', hold, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('mouseup', release, true);
  window.addEventListener('pointercancel', release, true);
  window.addEventListener('blur', release);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('pointerdown', hold, true);
    window.removeEventListener('mousedown', hold, true);
    window.removeEventListener('pointerup', release, true);
    window.removeEventListener('mouseup', release, true);
    window.removeEventListener('pointercancel', release, true);
    window.removeEventListener('blur', release);
  };
}

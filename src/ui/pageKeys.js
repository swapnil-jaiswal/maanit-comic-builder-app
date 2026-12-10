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
 * attention: a field being typed in, an open dialog, or a moment the app is busy
 * (the pen owns the page while a line is being drawn).
 *
 * The key is only taken away from the stage - preventDefault - when a page
 * change really happened: at the first and last page the stage keeps its own
 * scroll, which is how a child gets to the bottom of a tall page.
 *
 * @param {import('../core/editor.js').Editor} editor
 * @param {{ isBusy?: () => boolean }} [options]
 * @returns {() => void} call to undo the setup
 */
export function setupPageKeys(editor, { isBusy } = {}) {
  /** @param {KeyboardEvent} event */
  function onKeyDown(event) {
    // Already answered (a package took the key), or a browser shortcut.
    if (event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTyping(event.target)) return;
    if (document.querySelector('dialog[open]')) return; // keys belong to the open dialog
    if (typeof isBusy === 'function' && isBusy()) return;
    const comic = editor.comic;
    const pageIds = comic && Array.isArray(comic.pages) ? comic.pages.map((page) => page.id) : [];
    const next = pageAfterKey(pageIds, editor.currentPageId, event.key);
    if (!next) return;
    event.preventDefault();
    editor.setCurrentPage(next);
  }

  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}

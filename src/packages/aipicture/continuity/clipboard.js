/**
 * Copying the last scene's picture (owner: C4). Chromium 112+ only.
 * B = one paste: one ClipboardItem holding image/png AND text/plain.
 * C = two pastes (the default): step 1 the picture, step 2 the words (the
 * dialog's existing words button). Nothing is sent anywhere: clipboard only.
 */

/** Turned on by a one-line change only after the parent's manual check
 *  (continuity_clipboard_check.md) says ChatGPT keeps both. */
export const ONE_PASTE_ENABLED = false;

export const COPY_PICTURE_FAILED = 'The picture could not be copied. Press the button again.';

/** The window to ask, which is the page's own unless a test hands in another. */
function windowOf(win) {
  return win || globalThis;
}

/**
 * True when this browser can put a picture and words in one copy:
 * win.ClipboardItem is a function, win.navigator.clipboard.write is a function,
 * and ClipboardItem.supports (when present) says yes to 'image/png' and 'text/plain'.
 * @param {object} [win=globalThis]
 * @returns {boolean}
 */
export function canCopyBoth(win = globalThis) {
  const w = windowOf(win) || {};
  const Item = w.ClipboardItem;
  if (typeof Item !== 'function') return false;
  const clipboard = w.navigator && w.navigator.clipboard;
  if (!clipboard || typeof clipboard.write !== 'function') return false;
  // Newer browsers answer per type: ask before promising the one paste.
  if (typeof Item.supports === 'function') {
    try {
      return Item.supports('image/png') === true && Item.supports('text/plain') === true;
    } catch (e) {
      console.warn('Could not ask what the clipboard accepts:', e);
      return false;
    }
  }
  return true;
}

/**
 * Which flow the dialog shows.
 * @param {object} [win=globalThis]
 * @param {{ enabled?: boolean }} [options] enabled defaults to ONE_PASTE_ENABLED
 * @returns {'one' | 'two'} 'one' only when enabled AND canCopyBoth(win)
 */
export function clipboardMode(win = globalThis, options = {}) {
  const asked = options || {};
  const enabled = typeof asked.enabled === 'boolean' ? asked.enabled : ONE_PASTE_ENABLED;
  return enabled && canCopyBoth(win) ? 'one' : 'two';
}

/**
 * The clipboard object to write through: the one handed in, else the page's.
 * @param {{ write: Function } | undefined} clip
 * @returns {{ write: Function } | null}
 */
function clipboardOf(clip) {
  if (clip) return clip;
  return typeof navigator === 'object' && navigator ? navigator.clipboard || null : null;
}

/** The answer for a copy that did not happen. */
function refused(e) {
  console.warn('Could not copy the picture to the clipboard:', e);
  return { ok: false, reason: COPY_PICTURE_FAILED };
}

/**
 * Build the item and hand it to the clipboard before the first await, so the
 * copy belongs to the click; then wait for the clipboard's answer.
 * @param {{ write: Function } | undefined} clip
 * @param {Record<string, Blob | Promise<Blob> | string>} parts
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
function writeOne(clip, parts) {
  let written;
  try {
    const Item = typeof ClipboardItem === 'function' ? ClipboardItem : null;
    const target = clipboardOf(clip);
    if (!Item || !target || typeof target.write !== 'function') {
      throw new Error('This browser cannot copy a picture.');
    }
    written = target.write([new Item(parts)]);
  } catch (e) {
    return Promise.resolve(refused(e));
  }
  return Promise.resolve(written).then(
    () => ({ ok: true }),
    (e) => refused(e),
  );
}

/**
 * B: one copy with the picture and the words. Call synchronously inside the
 * click; a Promise<Blob> is accepted so the gesture survives the shrinking.
 * Never throws, never rejects.
 * @param {Blob | Promise<Blob>} png image/png bytes
 * @param {string} words
 * @param {{ write: Function }} [clip=navigator.clipboard]
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>} reason = COPY_PICTURE_FAILED
 */
export function copyPictureAndWords(png, words, clip) {
  const text = typeof words === 'string' ? words : '';
  // The promise is handed on as it is: the shrink finishes after the click.
  return writeOne(clip, { 'image/png': png, 'text/plain': text });
}

/**
 * C step 1: the picture alone. Same rules as copyPictureAndWords.
 * @param {Blob | Promise<Blob>} png
 * @param {{ write: Function }} [clip=navigator.clipboard]
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
export function copyPicture(png, clip) {
  return writeOne(clip, { 'image/png': png });
}

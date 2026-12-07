/**
 * Getting a finished file out of the app (plan: "Share or save").
 *
 * On a phone a file that lands in a downloads folder is hard to find, and the
 * home-screen app and the browser keep separate comics, so the editable copy
 * is the way a child moves their work. Where the browser can hand a file to
 * another app (`navigator.share` with `navigator.canShare({ files })`), the app
 * offers a fresh **Share or save** tap after the file is made: the tap keeps
 * the share sheet inside the child's own click, which iOS insists on.
 *
 * Everywhere else — the laptop, and any browser that cannot share files — the
 * file is downloaded the moment it is made, exactly as it always was. A
 * refusal from the share sheet (or a cancelled one) still keeps the file, by
 * the same download, so nothing a child made can be lost.
 *
 * Sizes are read from the shape of the screen and the pointer, never from the
 * user agent: phone means `(max-width: 700px), (max-height: 500px)` and touch
 * means `(pointer: coarse)`, the same rules as the stylesheets.
 */

/** The phone rule every piece shares: a narrow side or a short side. */
export const PHONE_QUERY = '(max-width: 700px), (max-height: 500px)';

/** A finger on the glass. A mouse, however small the window, is not one. */
export const TOUCH_QUERY = '(pointer: coarse)';

const STYLE_ID = 'share-offer-style';

/** How long a download link stays alive after its click (same as elsewhere). */
const LINK_LIFETIME_MS = 30000;

const CSS = `
.share-offer {
  position: fixed; left: 8px; right: 8px; bottom: 8px; z-index: 9200;
  display: flex; flex-wrap: wrap; align-items: stretch; justify-content: center;
  gap: 10px; padding: 12px;
  padding-bottom: calc(12px + env(safe-area-inset-bottom, 0px));
  border: 3px solid #2f2a3f; border-radius: 18px;
  background: #fffdf4; color: #2f2a3f;
  font: 18px/1.25 system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 14px 34px rgba(0, 0, 0, 0.35);
}
.share-offer-go, .share-offer-keep, .share-offer-close {
  font: inherit; cursor: pointer; color: #2f2a3f;
  border: 3px solid #2f2a3f; border-radius: 14px;
  min-height: 48px; padding: 10px 16px;
}
.share-offer-go { flex: 1 1 200px; font-size: 20px; font-weight: 700; background: #ffe066; }
.share-offer-keep { flex: 1 1 200px; background: #fff3b0; }
.share-offer-close { flex: 0 0 auto; min-width: 48px; background: #fffdf4; }
.share-offer-go:disabled, .share-offer-keep:disabled { opacity: 0.5; cursor: progress; }
`;

/** @param {string} query @param {Window | object} [win] @returns {boolean} */
export function matchesView(query, win = globalThis) {
  try {
    if (!win || typeof win.matchMedia !== 'function') return false;
    const list = win.matchMedia(query);
    return Boolean(list && list.matches === true);
  } catch {
    return false;
  }
}

/** Is this a phone-shaped screen (portrait or landscape)? */
export function isPhoneView(win = globalThis) {
  return matchesView(PHONE_QUERY, win);
}

/** Is the main pointer a finger? */
export function isTouchView(win = globalThis) {
  return matchesView(TOUCH_QUERY, win);
}

/**
 * The bytes as a File, so a share sheet can take them and give them a name.
 * @param {Blob} blob
 * @param {string} name
 * @returns {File | null}
 */
export function fileFor(blob, name) {
  try {
    return new File([blob], name, { type: (blob && blob.type) || 'application/octet-stream' });
  } catch {
    return null;
  }
}

/**
 * May this browser hand this file to another app? Only a browser that has
 * `share` and says yes for these files: Safari on a phone says yes, a laptop
 * browser usually has no share at all.
 * @param {File | null} file
 * @param {Navigator | object | null} [nav]
 * @returns {boolean}
 */
export function canShareFile(file, nav = globalThis.navigator) {
  if (!file || !nav) return false;
  // Read through the object, so an old browser without these is simply "no".
  const share = nav.share;
  const canShare = nav.canShare;
  if (typeof share !== 'function' || typeof canShare !== 'function') return false;
  try {
    return canShare.call(nav, { files: [file] }) === true;
  } catch {
    return false;
  }
}

/**
 * Hand a Blob to the browser as a download, then free its object URL.
 * @param {Blob} blob @param {string} name @param {Document} [doc]
 */
export function downloadBlob(blob, name, doc = globalThis.document) {
  const a = doc.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), LINK_LIFETIME_MS);
}

/**
 * Share the file if the browser can; otherwise (or if the share sheet refuses)
 * download it. One of the two always keeps the child's work.
 * @param {Blob} blob
 * @param {string} name
 * @param {{
 *   nav?: object | null,
 *   title?: string,
 *   text?: string,
 *   save?: (blob: Blob, name: string) => void,
 * }} [options]
 * @returns {Promise<'shared' | 'downloaded'>}
 */
export async function shareOrDownload(blob, name, {
  nav = globalThis.navigator,
  title = '',
  text = '',
  save = downloadBlob,
} = {}) {
  const file = fileFor(blob, name);
  if (canShareFile(file, nav)) {
    /** @type {Record<string, unknown>} */
    const data = { files: [file] };
    if (title) data.title = title;
    if (text) data.text = text;
    try {
      await nav.share.call(nav, data);
      return 'shared';
    } catch (e) {
      // The child closed the sheet, or the browser said no: the file is still
      // theirs, so it is kept the old way instead of being quietly dropped.
      console.warn('The share sheet did not take the file, so it was saved instead:', e);
    }
  }
  save(blob, name);
  return 'downloaded';
}

/** @type {{ close: () => void } | null} */
let openOffer = null;

/** Put the offer's stylesheet in the page once. @returns {HTMLElement | null} */
function ensureStyle(doc) {
  if (!doc || !doc.head) return null;
  const found = doc.getElementById(STYLE_ID);
  if (found) return found;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.append(style);
  return style;
}

/**
 * After a file is made: a fresh "Share or save" button where the browser can
 * share files, and the plain download everywhere else (so the laptop is
 * unchanged, exactly as before).
 *
 * A fresh tap is the point: the share sheet opens inside the child's own
 * click, which iOS requires, and the child sees the file before it leaves.
 *
 * @param {Blob} blob
 * @param {string} name
 * @param {{
 *   nav?: object | null,
 *   doc?: Document,
 *   title?: string,
 *   text?: string,
 *   say?: (message: string) => void,
 *   save?: (blob: Blob, name: string) => void,
 * }} [options]
 * @returns {{ close: () => void } | null} the offer, or null when it downloaded
 */
export function offerFile(blob, name, {
  nav = globalThis.navigator,
  doc = globalThis.document,
  title = '',
  text = '',
  say = () => {},
  save = downloadBlob,
} = {}) {
  const file = fileFor(blob, name);
  if (!file || !doc || !doc.body || !canShareFile(file, nav)) {
    save(blob, name);
    return null;
  }
  ensureStyle(doc);
  // Only one offer at a time: a second file replaces the first one's button.
  if (openOffer) openOffer.close();

  const bar = doc.createElement('div');
  bar.className = 'share-offer';
  bar.setAttribute('role', 'dialog');
  bar.setAttribute('aria-label', 'Share or save your file');

  const go = doc.createElement('button');
  go.type = 'button';
  go.className = 'share-offer-go';
  go.textContent = '📤 Share or save';

  const keep = doc.createElement('button');
  keep.type = 'button';
  keep.className = 'share-offer-keep';
  keep.textContent = '💾 Keep in my files';

  const closeButton = doc.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'share-offer-close';
  closeButton.textContent = '✖';
  closeButton.setAttribute('aria-label', 'Close');

  bar.append(go, keep, closeButton);
  doc.body.append(bar);

  function close() {
    if (openOffer === offer) openOffer = null;
    bar.remove();
  }
  const offer = { close };
  openOffer = offer;

  go.addEventListener('click', async () => {
    go.disabled = true;
    keep.disabled = true;
    const where = await shareOrDownload(blob, name, { nav, title, text, save });
    say(where === 'shared' ? 'Shared ✓' : 'Saved ✓ Your file is in your downloads.');
    close();
  });

  keep.addEventListener('click', () => {
    save(blob, name);
    say('Saved ✓ Your file is in your downloads.');
    close();
  });

  closeButton.addEventListener('click', close);

  return offer;
}

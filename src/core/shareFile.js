/**
 * Getting a finished file out of the app (plan: "Share or save").
 *
 * On a phone a file that lands in a downloads folder is hard to find, and the
 * home-screen app and the browser keep separate comics, so the editable copy
 * is the way a child moves their work. On a phone, or on anything used with a
 * finger, where the browser can hand a file to another app (`navigator.share`
 * with `navigator.canShare({ files })`), the app offers a fresh **Share or
 * save** tap after the file is made: the tap keeps the share sheet inside the
 * child's own click, which iOS insists on.
 *
 * Everywhere else — the laptop, which has a mouse and a downloads folder it
 * can find — the file is downloaded the moment it is made, exactly as it
 * always was, even in a browser that could share. A refusal from the share
 * sheet still keeps the file, by the same download. A sheet the child closes
 * themselves is different: they chose not to send it, so nothing is saved
 * behind their back.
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

/* On a phone the app has bars along the bottom of the screen: the shell's own
   56 px bar, and - while a finger draws - the drawing bar. The offer sits
   above them rather than over them, so no button is ever hidden under it.
   The two numbers come from the shell and the drawing bar; the fallbacks are
   their own heights, so the offer is clear even before the shell has run. */
@media (max-width: 700px), (max-height: 500px), (pointer: coarse) {
  .share-offer {
    bottom: calc(8px + var(--mobar-height, 56px) + env(safe-area-inset-bottom, 0px));
  }
  /* Sideways the shell is a left rail, so only the drawing bar is under it. */
  html[data-phone='landscape'] .share-offer {
    bottom: calc(8px + env(safe-area-inset-bottom, 0px));
  }
  body.drawing-on .share-offer {
    bottom: calc(8px + var(--draw-bar-height, 118px) + env(safe-area-inset-bottom, 0px));
  }
  html[data-phone='landscape'] body.drawing-on .share-offer {
    bottom: calc(8px + 106px + env(safe-area-inset-bottom, 0px));
  }

  /* Inside an open dialog (PDF, Publish) the offer is part of the dialog, not
     a thing floating behind its top layer: it is a footer of the dialog that
     stays in reach while the dialog scrolls, and one tap still works. */
  body .share-offer.share-offer-in-dialog {
    position: sticky;
    left: auto; right: auto; bottom: 0;
    width: auto; margin: 12px 0 0;
    box-shadow: none;
  }
}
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
 *
 * The one case where nothing is kept is the child closing the share sheet: they
 * chose not to send it, and a download they never asked for (which on a phone
 * lands in a folder they cannot find) would be a surprise, not a rescue.
 *
 * @param {Blob} blob
 * @param {string} name
 * @param {{
 *   nav?: object | null,
 *   title?: string,
 *   text?: string,
 *   save?: (blob: Blob, name: string) => void,
 * }} [options]
 * @returns {Promise<'shared' | 'downloaded' | 'cancelled'>}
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
      // The child closed the sheet: nothing is sent, and nothing is saved
      // behind their back. Every other refusal (the browser said no, the file
      // could not be passed on) still keeps the file the old way.
      if (isCancelled(e)) return 'cancelled';
      console.warn('The share sheet did not take the file, so it was saved instead:', e);
    }
  }
  save(blob, name);
  return 'downloaded';
}

/** @type {{ close: () => void } | null} */
let openOffer = null;

/**
 * Did the child close the share sheet themselves? Every engine says so with
 * `AbortError`; `NotAllowedError` (or anything else) is the browser refusing.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isCancelled(error) {
  const name = error && typeof error === 'object' ? /** @type {any} */ (error).name : '';
  return name === 'AbortError';
}

/**
 * The dialog an offer must live in, if any: a modal <dialog> paints in the
 * browser's top layer, over everything the page puts on top of it, so an offer
 * appended to <body> would be there but untappable. The last open one is the
 * one on top.
 * @param {Document | null | undefined} doc
 * @returns {HTMLElement | null}
 */
function topOpenDialog(doc) {
  const open = doc ? doc.querySelectorAll('dialog[open]') : [];
  const last = open.length ? open[open.length - 1] : null;
  return last && typeof last.append === 'function' ? /** @type {HTMLElement} */ (last) : null;
}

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
 * share files **and the child is on a phone or using a finger**, and the plain
 * download everywhere else (so the laptop is unchanged, exactly as before -
 * a mouse laptop whose browser can share files still downloads at once).
 *
 * A fresh tap is the point: the share sheet opens inside the child's own
 * click, which iOS requires, and the child sees the file before it leaves.
 *
 * @param {Blob} blob
 * @param {string} name
 * @param {{
 *   nav?: object | null,
 *   doc?: Document,
 *   win?: object,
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
  win = doc && doc.defaultView ? doc.defaultView : globalThis,
  title = '',
  text = '',
  say = () => {},
  save = downloadBlob,
} = {}) {
  const file = fileFor(blob, name);
  // Only a phone or a finger gets the offer. A mouse laptop keeps the plain
  // download it has always had, even where the browser could share.
  const smartphone = isPhoneView(win) || isTouchView(win);
  if (!file || !smartphone || !doc || !doc.body || !canShareFile(file, nav)) {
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
  // An open dialog is drawn in the browser's top layer, over anything the page
  // adds afterwards: the offer goes inside it, as the dialog's own footer.
  const dialog = topOpenDialog(doc);
  /**
   * The dialog can be closed under the offer (its own ✖, or Escape). The offer
   * is then the file's only way out, so it moves to the page rather than
   * vanishing with the dialog's top layer.
   */
  const onDialogClose = () => {
    if (!dialog || !bar.isConnected) return;
    dialog.removeEventListener('close', onDialogClose);
    bar.classList.remove('share-offer-in-dialog');
    doc.body.append(bar);
  };
  if (dialog) {
    bar.classList.add('share-offer-in-dialog');
    dialog.append(bar);
    dialog.addEventListener('close', onDialogClose);
  } else {
    doc.body.append(bar);
  }

  function close() {
    if (openOffer === offer) openOffer = null;
    if (dialog) dialog.removeEventListener('close', onDialogClose);
    bar.remove();
  }
  const offer = { close };
  openOffer = offer;

  go.addEventListener('click', async () => {
    go.disabled = true;
    keep.disabled = true;
    const where = await shareOrDownload(blob, name, { nav, title, text, save });
    if (where === 'shared') say('Shared ✓');
    else if (where === 'cancelled') say('Okay, nothing was sent.');
    else say('Saved ✓ Your file is in your downloads.');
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

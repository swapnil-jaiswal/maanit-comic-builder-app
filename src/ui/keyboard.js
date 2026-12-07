/**
 * The on-screen keyboard (phones and tablets only).
 *
 * When a child taps a words box or a text field, the phone slides its keyboard
 * over the bottom of the page. The browser does not move a dialog out of the
 * way: it only shrinks the part of the page the child can see (the visual
 * viewport), so a dialog that was centred on the whole page ends up half
 * behind the keys, with its Save button under them, and the child has to guess
 * where it went.
 *
 * This module keeps the two promises the phone work makes:
 *
 * - The words editor and every other dialog live in the strip above the
 *   keyboard, so Save / OK stay on screen. The strip is measured from
 *   window.visualViewport, because window.innerHeight stays the whole page on
 *   iOS.
 * - A text field in a dialog is 16 px on touch (see mobile-dialogs.css), so
 *   iOS does not zoom the page when the field is chosen.
 *
 * Nothing here runs at 1366x768 with a mouse: apply() clears everything and
 * leaves no styles behind when the page is not phone-sized or touched, and
 * every rule in the stylesheet sits inside the phone/touch media query.
 */
// The phone dialog look (src/ui/mobile-dialogs.css) arrives from src/main.js's
// single eager glob of ui/mobile-*.css, so it is loaded once, in that order.

/** What the plan calls a phone: narrow, or short in landscape. */
export const PHONE_QUERY = '(max-width: 700px), (max-height: 500px)';
/** Touch rather than a mouse. */
export const TOUCH_QUERY = '(pointer: coarse)';
/** The gap left above and below a fitted dialog. */
export const GAP = 12;
/** The keyboard takes a moment to slide in, and it fires no event when it is done. */
const SETTLE_MS = 350;

/**
 * Is this a phone-sized page, or a finger rather than a mouse? Never the user
 * agent: a tablet with a keyboard case answers these questions correctly too.
 * @param {Window} [win]
 * @returns {boolean}
 */
export function isPhoneOrTouch(win = window) {
  const matches = (query) => {
    try {
      return typeof win.matchMedia === 'function' && win.matchMedia(query).matches === true;
    } catch {
      return false;
    }
  };
  return matches(PHONE_QUERY) || matches(TOUCH_QUERY);
}

/**
 * How much of the page the keyboard covers, in CSS pixels.
 *
 * The visual viewport is the part the child can see. Its bottom edge is
 * `offsetTop + height`; the keyboard covers whatever is below that. A browser
 * that pans the page up (rather than shrinking the view) keeps its bottom edge
 * at the bottom of the page, which is why the numbers are added together.
 * @param {{ height?: number, offsetTop?: number } | null | undefined} viewport
 * @param {number} layoutHeight window.innerHeight
 * @returns {number} 0 when nothing is covered
 */
export function keyboardHeight(viewport, layoutHeight) {
  if (!viewport || !Number.isFinite(viewport.height)) return 0;
  const top = Number.isFinite(viewport.offsetTop) ? viewport.offsetTop : 0;
  return Math.max(0, Math.round(layoutHeight - top - viewport.height));
}

/**
 * Put one dialog in the visible strip: it fits the strip, scrolls inside
 * itself when its words are long, and its bottom edge stays above the keys.
 *
 * A modal dialog is centred on the page by the browser, not on the strip, so
 * while the keyboard is up the strip's own edges take over (top 0, bottom at
 * the keyboard) and the automatic margins centre it in what is left.
 * @param {HTMLDialogElement} dialog
 * @param {{ height: number, inset: number, gap?: number }} where
 * @returns {number} the height the dialog was given
 */
export function fitDialog(dialog, { height, inset, gap = GAP }) {
  if (!dialog) return 0;
  // The strip is all the room there is: on a short landscape screen with the
  // keyboard up that can be a couple of lines, so the dialog scrolls inside
  // itself rather than growing past the edges.
  const max = Math.max(0, Math.round(height - gap * 2));
  dialog.dataset.keyboardFit = '1';
  dialog.style.maxHeight = `${max}px`;
  dialog.style.overflowY = 'auto';
  dialog.style.overscrollBehavior = 'contain';
  if (inset > 0) {
    dialog.style.top = '0px';
    dialog.style.bottom = `${inset}px`;
    dialog.style.marginTop = 'auto';
    dialog.style.marginBottom = 'auto';
  } else {
    dialog.style.top = '';
    dialog.style.bottom = '';
    dialog.style.marginTop = '';
    dialog.style.marginBottom = '';
  }
  return max;
}

/**
 * Put a dialog back exactly as the browser would have it, but only if this
 * module fitted it: a dialog that belongs to something else is left alone.
 * @param {HTMLDialogElement} dialog
 */
export function clearDialog(dialog) {
  if (!dialog || dialog.dataset.keyboardFit !== '1') return;
  delete dialog.dataset.keyboardFit;
  // Only the properties this module set: a package may have its own inline
  // styles on the same dialog, and they are not ours to throw away.
  dialog.style.maxHeight = '';
  dialog.style.overflowY = '';
  dialog.style.overscrollBehavior = '';
  dialog.style.top = '';
  dialog.style.bottom = '';
  dialog.style.marginTop = '';
  dialog.style.marginBottom = '';
}

/**
 * Bring the field the child is typing in into view above the keyboard.
 *
 * The keyboard often shows a moment after the tap, so the field is looked at
 * twice: once now, and once when the keyboard has settled.
 * @param {HTMLElement | null} field
 * @param {{ requestAnimationFrame?: Function, setTimeout?: Function }} [win]
 * @param {number} [delay]
 */
export function revealField(field, win = window, delay = SETTLE_MS) {
  const show = () => {
    if (field && typeof field.scrollIntoView === 'function') {
      // "nearest" scrolls only what it must: the dialog, never the page.
      field.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };
  show();
  if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(() => show());
  if (typeof win.setTimeout === 'function') win.setTimeout(show, delay);
}

/**
 * Watch the keyboard and keep every open dialog above it.
 *
 * Cheap by design: it reads the visual viewport only when something happens
 * (the keyboard moving, a field taking the focus, a dialog opening), and on a
 * laptop it clears itself and stays quiet.
 * @param {{ win?: Window, doc?: Document, gap?: number, phone?: () => boolean }} [options]
 * @returns {{ apply: () => void, stop: () => void }}
 */
export function initKeyboard({ win = window, doc = document, gap = GAP, phone = null } = {}) {
  const isPhone = phone || (() => isPhoneOrTouch(win));
  const root = doc.documentElement;
  /** @type {ReturnType<typeof setTimeout> | 0} */
  let settleTimer = 0;
  let stopped = false;
  /** True once the page has been marked, so a laptop does no work at all. */
  let marked = false;

  /** The part of the page the child can see, in CSS pixels. */
  const view = () => {
    const layout = win.innerHeight || 0;
    const viewport = win.visualViewport;
    return {
      layout,
      height: viewport && Number.isFinite(viewport.height) ? viewport.height : layout,
      top: viewport && Number.isFinite(viewport.offsetTop) ? viewport.offsetTop : 0,
    };
  };

  /** Take every mark and fitted style back off the page. */
  function clear() {
    root.style.removeProperty('--kbd-inset');
    root.style.removeProperty('--kbd-height');
    delete root.dataset.keyboard;
    for (const dialog of doc.querySelectorAll('dialog[data-keyboard-fit]')) clearDialog(dialog);
    marked = false;
  }

  /** Fit every open dialog to the strip, and free the ones that closed. */
  function apply() {
    if (stopped) return;
    // A laptop: undo a mark left by a window that was once small, and stop.
    if (!isPhone()) {
      if (marked) clear();
      return;
    }
    const { layout, height, top } = view();
    const inset = keyboardHeight({ height, offsetTop: top }, layout);
    marked = true;
    root.style.setProperty('--kbd-inset', `${inset}px`);
    root.style.setProperty('--kbd-height', `${Math.round(height)}px`);
    if (inset > 0) root.dataset.keyboard = '1';
    else delete root.dataset.keyboard;
    for (const dialog of doc.querySelectorAll('dialog[open]')) fitDialog(dialog, { height, inset, gap });
    // A closed dialog keeps no styles: it is fitted again when it opens.
    for (const dialog of doc.querySelectorAll('dialog[data-keyboard-fit]:not([open])')) clearDialog(dialog);
  }

  /** Look again once the keyboard has finished sliding in. */
  function settleSoon() {
    if (stopped) return;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = 0;
      apply();
    }, SETTLE_MS);
  }

  const onViewport = () => apply();
  const onFocusIn = (event) => {
    const target = event.target;
    // Only a field brings a keyboard; pressing a button must not wait 350 ms.
    if (target instanceof Element && target.closest('input, textarea, select, [contenteditable]')) {
      apply();
      settleSoon();
    }
  };
  const onDialogChange = () => apply();

  const viewport = win.visualViewport;
  if (viewport && typeof viewport.addEventListener === 'function') {
    viewport.addEventListener('resize', onViewport);
    viewport.addEventListener('scroll', onViewport);
  }
  if (typeof win.addEventListener === 'function') {
    win.addEventListener('resize', onViewport);
    win.addEventListener('orientationchange', onViewport);
  }
  if (typeof doc.addEventListener === 'function') doc.addEventListener('focusin', onFocusIn);

  // Dialog opens are attribute changes on the dialog itself (showModal and
  // close both set "open"), so one observer covers every dialog in the app
  // without any of the packages having to know about this module.
  let observer = null;
  if (typeof win.MutationObserver === 'function' && doc.body) {
    observer = new win.MutationObserver(onDialogChange);
    observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
  }

  return {
    apply,
    /** Take every listener away, and leave the page as it was found. */
    stop() {
      stopped = true;
      clearTimeout(settleTimer);
      settleTimer = 0;
      if (viewport && typeof viewport.removeEventListener === 'function') {
        viewport.removeEventListener('resize', onViewport);
        viewport.removeEventListener('scroll', onViewport);
      }
      if (typeof win.removeEventListener === 'function') {
        win.removeEventListener('resize', onViewport);
        win.removeEventListener('orientationchange', onViewport);
      }
      if (typeof doc.removeEventListener === 'function') doc.removeEventListener('focusin', onFocusIn);
      if (observer) observer.disconnect();
      observer = null;
      clear();
    },
  };
}

/**
 * Start the watcher for the real page, once.
 *
 * main.js imports this module (through ui/editWords.js), so the watcher starts
 * with the app; a browser that cannot keep a visual viewport (Firefox on a
 * desktop, say) simply never has one to read, and apply() still fits dialogs to
 * the screen.
 * @returns {{ apply: () => void, stop: () => void } | null}
 */
export function startKeyboard() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (startKeyboardOnce) return startKeyboardOnce;
  startKeyboardOnce = initKeyboard();
  return startKeyboardOnce;
}

/** @type {{ apply: () => void, stop: () => void } | null} */
let startKeyboardOnce = null;

startKeyboard();

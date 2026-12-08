/**
 * The phone that is being shown the laptop's site.
 *
 * The phone layout is chosen by CSS width alone: `(max-width: 700px),
 * (max-height: 500px)` turns on the phone's own bars and sheets. Android
 * Chrome's "Desktop site" does not change the screen: it makes the layout
 * viewport about 980 px wide and draws the page at that width, so a phone that
 * asked for the desktop site gets the laptop's layout — small words, a top bar
 * of tiny buttons, and a rail that no finger was ever meant to hit.
 *
 * Nothing in the page is broken, so nothing complains; the child just works in
 * a layout that was not made for them. This says, once, which switch to turn
 * off.
 *
 * The test is the screen, not the user agent: a coarse pointer (a finger, not a
 * mouse), a physically small screen, and a page that is not being laid out
 * phone-sized. A laptop is a fine pointer, a tablet's screen is larger than a
 * phone's, and a phone in the phone layout is already right — all three say
 * nothing.
 */

/** The query the phone stylesheets use, and the one this asks about. */
export const PHONE_LAYOUT_QUERY = '(max-width: 700px), (max-height: 500px)';

/** A finger, as every browser spells it. */
export const COARSE_POINTER_QUERY = '(pointer: coarse)';

/**
 * The longest side a phone's screen can be at its shortest, in CSS pixels: a
 * 412 x 915 Android phone is 412, an 800 x 1280 tablet is 800. Turned sideways,
 * the shorter side is still the shorter side.
 */
export const PHONE_SCREEN_MAX = 500;

/** Where the "this has been closed with ✖" flag is kept. */
export const DESKTOP_TIP_CLOSED_KEY = 'comic-studio:desktop-tip-closed';

/**
 * What the child reads on Android Chrome, naming its own menu and switch:
 * ⋮ → Desktop site.
 */
export const DESKTOP_TIP_TEXT = 'Your browser is showing the desktop version. Turn off ⋮ → Desktop site to get the phone layout.';

/**
 * The same on an iPhone or an iPad: Safari's switch is the aA in the address
 * bar, and it says "Request Mobile Website", not "Desktop site".
 */
export const DESKTOP_TIP_TEXT_IPHONE = 'Your browser is showing the desktop version. Tap aA, then Request Mobile Website, to get the phone layout.';

/**
 * iPhone and iPad browsers that are not Safari — Chrome, Firefox, Edge, Opera,
 * Opera Touch, the Google app. They are iOS under the glass, but the aA is
 * Safari's alone: each of them has its own menu instead, with the same switch
 * in it. Firefox is the trap here: in desktop mode it stops saying FxiOS and
 * sends a plain Mac string, so it lands on DESKTOP_TIP_TEXT_IOS_NEUTRAL below
 * rather than being mistaken for Safari (review 35).
 */
export const DESKTOP_TIP_TEXT_IOS_BROWSER = 'Your browser is showing the desktop version. Tap the browser menu, then Request Mobile Website, to get the phone layout.';

/**
 * The words for an iOS device whose browser cannot be told from what it says:
 * one with no browser token of its own that is not an iPhone either. iOS
 * Firefox in desktop mode is the case that found this — it sends a plain Mac
 * Safari user agent, so the FxiOS is gone and nothing is left to tell it from
 * Safari — and Safari's own "Request Desktop Website" looks exactly the same.
 * Both the address bar's aA and the browser's menu lead to the same switch, so
 * name both rather than send the child looking for the one they have not got.
 */
export const DESKTOP_TIP_TEXT_IOS_NEUTRAL = 'Your browser is showing the desktop version. Tap aA or the browser menu, then Request Mobile Website, to get the phone layout.';

/**
 * The iOS browsers that are not Safari, as each one spells itself: Chrome says
 * CriOS, Firefox FxiOS, Edge EdgiOS, Opera OPiOS, Opera Touch OPT/, the Google
 * app GSA/.
 */
export const IOS_OTHER_BROWSER_RE = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\//;

/**
 * Is this an iOS browser that is not Safari? Only Safari has the aA button.
 * @param {any} [win]
 * @returns {boolean}
 */
export function isIosOtherBrowser(win = globalThis) {
  const nav = win && win.navigator ? win.navigator : null;
  if (!nav) return false;
  return IOS_OTHER_BROWSER_RE.test(String(nav.userAgent || ''));
}

/**
 * Is this an iPhone or an iPad? Asked of the window it is given, so it can be
 * tried with a stand-in; a window that says nothing is not one.
 *
 * iPadOS 13 and later say they are a Mac — with a finger on the glass
 * (`maxTouchPoints` above 1), which no real Mac has. That branch is for the
 * words (desktopTipText) rather than for the tip itself: isDesktopSiteOnPhone
 * asks the screen instead, and an iPad's 800 x 1280 is over PHONE_SCREEN_MAX,
 * so no iPad is shown the tip today.
 * @param {any} [win]
 * @returns {boolean}
 */
export function isIos(win = globalThis) {
  const nav = win && win.navigator ? win.navigator : null;
  if (!nav) return false;
  const platform = String(nav.platform || '');
  const agent = String(nav.userAgent || '');
  if (/iPhone|iPad|iPod/.test(platform) || /iPhone|iPad|iPod/.test(agent)) return true;
  const touches = Number(nav.maxTouchPoints);
  return platform === 'MacIntel' && Number.isFinite(touches) && touches > 1;
}

/**
 * Is this clearly an iPhone or an iPod? The question is only asked of a device
 * that has already said it is iOS, so an iPhone that names itself is Safari on
 * an iPhone — nothing else on an iPhone hides the browser it is (that is what
 * the browser tokens above are for).
 *
 * An iPad is not one of these: iPadOS 13 and later say they are a Mac, and an
 * iPad told the desktop site gives the same plain Mac string an iPhone in
 * desktop mode does. So this answers false for them, and desktopTipText names
 * both switches instead of guessing.
 * @param {any} [win]
 * @returns {boolean}
 */
export function isIosPhone(win = globalThis) {
  const nav = win && win.navigator ? win.navigator : null;
  if (!nav) return false;
  if (/iPhone|iPod/.test(String(nav.platform || ''))) return true;
  return /iPhone|iPod/.test(String(nav.userAgent || ''));
}

/**
 * The words that name this browser's own switch.
 *
 * A browser token is the one certain thing: CriOS, FxiOS and the rest mean the
 * child has a menu and no aA, whatever screen they are on. With no token, the
 * aA is only promised to an iPhone; anything else that says it is iOS — an
 * iPad, or any browser in desktop mode, where the token is simply not sent —
 * is told about both (review 35).
 * @param {any} [win]
 * @returns {string}
 */
export function desktopTipText(win = globalThis) {
  if (!isIos(win)) return DESKTOP_TIP_TEXT;
  // Only Safari has the aA: every other iOS browser has its own menu.
  if (isIosOtherBrowser(win)) return DESKTOP_TIP_TEXT_IOS_BROWSER;
  // Safari on an iPhone, where the aA is in the address bar in front of them.
  if (isIosPhone(win)) return DESKTOP_TIP_TEXT_IPHONE;
  // An iOS device that did not say which browser it is: iOS Firefox in desktop
  // mode sends the plain Mac Safari string, no FxiOS anywhere. Name both ways
  // to the one switch rather than the one this browser may not have.
  return DESKTOP_TIP_TEXT_IOS_NEUTRAL;
}

/**
 * The answer to one media query: true, false, or null when this window cannot
 * be asked (an old browser, or a stub without `matchMedia`). Null is always
 * "say nothing", never a guess.
 * @param {any} win
 * @param {string} query
 * @returns {boolean | null}
 */
function matches(win, query) {
  const ask = win && typeof win.matchMedia === 'function' ? win.matchMedia : null;
  if (!ask) return null;
  try {
    const list = ask.call(win, query);
    return list && typeof list.matches === 'boolean' ? list.matches : null;
  } catch {
    return null;
  }
}

/**
 * The short side of the physical screen, in CSS pixels, or null when the window
 * does not say. A desktop browser with a screen size of 0 (some kiosk and
 * headless windows) is not a phone.
 * @param {any} win
 * @returns {number | null}
 */
function shortScreenSide(win) {
  const screen = win && win.screen ? win.screen : null;
  const width = screen ? Number(screen.width) : NaN;
  const height = screen ? Number(screen.height) : NaN;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return Math.min(width, height);
}

/**
 * Is a phone being shown the desktop site?
 *
 * Pure, and answered from the window it is given, so it can be tried with a
 * stand-in window in the tests.
 * @param {any} [win]
 * @returns {boolean}
 */
export function isDesktopSiteOnPhone(win = globalThis) {
  // A finger on the glass. A mouse is a laptop, however small its window.
  if (matches(win, COARSE_POINTER_QUERY) !== true) return false;
  // A screen a phone could have. A tablet's 800 x 1280 is not one.
  const side = shortScreenSide(win);
  if (side === null || side > PHONE_SCREEN_MAX) return false;
  // And the page is not being laid out as a phone would be: that is the
  // desktop site, because the phone layout follows the width alone.
  return matches(win, PHONE_LAYOUT_QUERY) === false;
}

/**
 * localStorage, or null when the browser refuses it (private browsing).
 * @param {any} win
 * @returns {Storage | null}
 */
function storageOf(win) {
  try {
    return (win && win.localStorage) || null;
  } catch {
    return null;
  }
}

/**
 * Has this browser closed the tip with ✖ before? A storage that refuses to
 * answer is read as "not closed": the tip is worth showing more than it is
 * worth hiding, and it is still only once a page.
 * @param {Storage | null} storage
 * @returns {boolean}
 */
function closedBefore(storage) {
  if (!storage) return false;
  try {
    return Boolean(storage.getItem(DESKTOP_TIP_CLOSED_KEY));
  } catch {
    return false;
  }
}

/**
 * Remember that ✖ was pressed on it.
 * @param {Storage | null} storage
 */
function rememberClosed(storage) {
  if (!storage) return;
  try {
    storage.setItem(DESKTOP_TIP_CLOSED_KEY, '1');
  } catch {
    // A full or blocked storage only costs the tip its memory.
  }
}

/**
 * The ✖ is the app's one close button, and it closes every sticky line, so it
 * is watched only while our own words are the line on screen. The button does
 * not have to be there (a page without the status markup): then the tip is
 * simply once a page load.
 *
 * The click is caught on the way down, at the document, and the words are read
 * there: the app's own ✖ handler is bound to the button first, and it takes a
 * soft tip off the books, so by the time a listener bound after it runs there
 * may be nothing left to compare (review 35).
 * @param {any} win
 * @param {Storage | null} storage
 * @param {string} tipText the words this tip put on the line
 */
function watchClose(win, storage, tipText) {
  const doc = win && win.document ? win.document : null;
  if (!doc || typeof doc.querySelector !== 'function') return;
  if (typeof doc.addEventListener !== 'function') return;
  const close = doc.querySelector('[data-status-close]');
  if (!close) return;
  const text = doc.querySelector('[data-status-text]');
  doc.addEventListener('click', (event) => {
    const target = /** @type {any} */ (event).target;
    if (target !== close && !(typeof close.contains === 'function' && close.contains(target))) return;
    if (text && text.textContent !== tipText) return;
    rememberClosed(storage);
  }, { capture: true });
}

/** The windows this has already spoken to, so it speaks once a page load. */
const spokenTo = new WeakSet();

/**
 * Say it, once, when the phone is being shown the desktop site.
 *
 * It is sticky: it stays until ✖, because a child who missed it goes on
 * tapping tiny buttons for the rest of the morning. It is soft too: a routine
 * line ("Getting your comic ready…") may stand over it and it comes back after,
 * so the tip does not hold the app's own answers off the screen (review 35).
 * It is not said again on that page, and not said again in a browser where it
 * has been closed with ✖.
 *
 * @param {{
 *   say?: (text: string, opts?: { sticky?: boolean, soft?: boolean }) => boolean | void,
 *   win?: any,
 *   storage?: Storage | null,
 * }} [options]
 * @returns {boolean} true when the tip was said now
 */
export function initDesktopSiteTip({ say, win = globalThis, storage } = {}) {
  if (typeof say !== 'function') return false;
  if (!win || spokenTo.has(win)) return false;
  if (!isDesktopSiteOnPhone(win)) return false;
  const store = storage === undefined ? storageOf(win) : storage;
  if (closedBefore(store)) return false;
  // Spoken to either way: the tip is once a page load, and a line an error is
  // holding off would otherwise be tried again on every later look.
  spokenTo.add(win);
  const text = desktopTipText(win);
  // say() answers false when a sticky line kept the words off the screen.
  if (say(text, { sticky: true, soft: true }) === false) return false;
  watchClose(win, store, text);
  return true;
}

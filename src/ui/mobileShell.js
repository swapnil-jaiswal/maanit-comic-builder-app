/**
 * The phone shell (plan: mobile piece "mob-shell").
 *
 * A phone gets its own bars, but no second copy of anything: the Add grid is
 * the laptop's own tool rail, moved inside a sheet, so every tile keeps its
 * handler and its aria-pressed ring; Undo, Redo, Draw and Edit are presses on
 * the laptop's own buttons; Pages steps the same editor the page strip does.
 *
 * The page itself is told which shape it is through two attributes on <html>:
 * `data-phone="portrait"`, `data-phone="landscape"` or nothing at all, and
 * `data-touch="1"` while a finger is the pointer. The stylesheet keys off those
 * attributes, so a laptop at 1366x768 never sees a new rule and a page whose
 * script failed keeps the layout it always had.
 *
 * "Phone" is the same test the CSS uses - up to 700 px wide or up to 500 px
 * tall - never the user agent. Touch is `(pointer: coarse)`.
 *
 * A sheet (Add, More) is a fixed panel over the page. Only one is open at a
 * time: opening one says `comic:sheet-open` on the window, and every sheet
 * listens, so another piece's sheet can take over the screen the same way.
 */

/** Widest window still called a phone, in CSS pixels. */
export const PHONE_MAX_WIDTH = 700;
/** Shortest window still called a phone (a phone on its side). */
export const PHONE_MAX_HEIGHT = 500;

/**
 * Which way round a phone is, or null when the window is not a phone.
 * The same limits as `(max-width: 700px), (max-height: 500px)`.
 * @param {number} width
 * @param {number} height
 * @returns {'portrait' | 'landscape' | null}
 */
export function phoneKind(width, height) {
  const w = Number(width);
  const h = Number(height);
  if (!(w > 0 && h > 0)) return null;
  if (w > PHONE_MAX_WIDTH && h > PHONE_MAX_HEIGHT) return null;
  return w > h ? 'landscape' : 'portrait';
}

/**
 * Where the child is in the comic: "2/3", and the pages either side.
 * @param {{ pages: { id: string }[] }} comic
 * @param {string} currentPageId
 */
export function pageNav(comic, currentPageId) {
  const pages = Array.isArray(comic && comic.pages) ? comic.pages : [];
  const found = pages.findIndex((page) => page.id === currentPageId);
  const index = found < 0 ? 0 : found;
  const count = pages.length;
  return {
    index,
    count,
    label: count ? `${index + 1}/${count}` : '0/0',
    prevId: index > 0 ? pages[index - 1].id : null,
    nextId: index < count - 1 ? pages[index + 1].id : null,
  };
}

/**
 * Turn one page back or forward. The first and last page hold: the bar's
 * arrows are greyed out there, so a child is never thrown round in a circle.
 * @param {import('../core/editor.js').Editor} editor
 * @param {number} by -1 for the page before, +1 for the one after
 * @returns {boolean} true when the page changed
 */
export function stepPage(editor, by) {
  const nav = pageNav(editor.comic, editor.currentPageId);
  const id = by < 0 ? nav.prevId : nav.nextId;
  if (!id) return false;
  editor.setCurrentPage(id);
  return true;
}

/**
 * The four safe-area insets, in pixels, measured off the browser itself.
 * A panel with `env(safe-area-inset-*)` padding is asked for its own computed
 * padding, which is how a browser that has no notch (0 px) and one that has
 * (44 px on an iPhone) both answer honestly.
 * @param {Document} doc
 */
export function safeAreaInsets(doc) {
  const win = doc.defaultView;
  if (!win || !doc.body) return { top: 0, right: 0, bottom: 0, left: 0 };
  const probe = doc.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;'
    + 'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  doc.body.append(probe);
  const style = win.getComputedStyle(probe);
  const read = (name) => {
    const value = Number.parseFloat(style ? style[name] : '');
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  };
  const insets = {
    top: read('paddingTop'),
    right: read('paddingRight'),
    bottom: read('paddingBottom'),
    left: read('paddingLeft'),
  };
  probe.remove();
  return insets;
}

/** The laptop's own controls the phone's top bar cannot hold, in More's order. */
const MORE_ITEMS = [
  '#my-comics', '#open-file', '#save-file', '.topbar-actions .zoom', '#edit-words', '#update',
];

/** One plain button, for the shell's own bars. */
function button(doc, id, label, { title = '', className = '' } = {}) {
  const node = doc.createElement('button');
  node.type = 'button';
  node.id = id;
  node.className = className;
  node.textContent = label;
  if (title) {
    node.title = title;
    node.setAttribute('aria-label', title);
  }
  return node;
}

/**
 * Build the phone shell and wire it to the page.
 *
 * @param {import('../core/editor.js').Editor} editor
 * @param {{
 *   doc?: Document,
 *   viewport?: () => { width: number, height: number },
 *   coarse?: () => boolean
 * }} [options] viewport and coarse are for the tests.
 */
export function setupMobileShell(editor, options = {}) {
  const doc = options.doc || document;
  const win = doc.defaultView;
  // The layout viewport, never `innerWidth`: a phone browser that decides the
  // page is too wide for the screen widens `innerWidth` to the whole scrolled
  // page (Chromium reports 775-804 on a 390 px screen) and then no `max-width`
  // rule matches at all. `documentElement.clientWidth` is the width the phone
  // actually lays out into - the screen's own width in CSS px - on every
  // engine, and equals `innerWidth` on a laptop. See the join-up note's
  // "REAL-PHONE VIEWPORT" point.
  const viewport = options.viewport || (() => {
    const rootEl = doc.documentElement;
    const width = rootEl ? rootEl.clientWidth : 0;
    const height = rootEl ? rootEl.clientHeight : 0;
    if (width > 0 && height > 0) return { width, height };
    return { width: win.innerWidth, height: win.innerHeight };
  });
  const coarse = options.coarse
    || (() => typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches);

  const root = doc.documentElement;
  const topbarActions = doc.querySelector('.topbar-actions');
  const toolsWrap = doc.getElementById('tools-wrap');
  const toolsNav = doc.getElementById('tools');
  /** @type {Element[]} the top bar's own children, in their laptop order */
  const topbarOrder = topbarActions ? [...topbarActions.children] : [];
  /** Where the tool rail came from, so a laptop gets it back. */
  const railHome = toolsWrap ? { parent: toolsWrap.parentElement, next: toolsWrap.nextElementSibling } : null;

  // ---- the top bar's More button (portrait) ------------------------------
  const topMore = button(doc, 'top-more', '⋯ More', { title: 'More buttons' });
  topMore.setAttribute('aria-haspopup', 'dialog');
  topMore.setAttribute('aria-expanded', 'false');
  topMore.hidden = true;
  if (topbarActions) topbarActions.prepend(topMore);

  // ---- the bar (bottom in portrait, left rail on its side) ---------------
  const bar = doc.createElement('nav');
  bar.id = 'mobile-bar';
  bar.className = 'mobile-bar';
  bar.setAttribute('aria-label', 'Main buttons');
  bar.hidden = true;

  const barUndo = button(doc, 'mob-undo', '↩️ Undo', { title: 'Undo' });
  const barRedo = button(doc, 'mob-redo', '↪️ Redo', { title: 'Redo' });
  const barAdd = button(doc, 'mob-add', '➕ Add', { title: 'Add something' });
  barAdd.setAttribute('aria-haspopup', 'dialog');
  barAdd.setAttribute('aria-expanded', 'false');
  const barDraw = button(doc, 'mob-draw', '✏️ Draw', { title: 'Draw' });
  const barPrev = button(doc, 'mob-prev', '◂', { title: 'Page before' });
  const barPages = button(doc, 'mob-pages', 'Pages 1/1', { title: 'All the pages' });
  barPages.setAttribute('aria-haspopup', 'dialog');
  barPages.setAttribute('aria-expanded', 'false');
  const barNext = button(doc, 'mob-next', '▸', { title: 'Page after' });
  const barEdit = button(doc, 'mob-edit', '✏️ Edit', { title: 'Edit the words' });
  const barMore = button(doc, 'mob-more', '⋯ More', { title: 'More buttons' });
  barMore.setAttribute('aria-haspopup', 'dialog');
  barMore.setAttribute('aria-expanded', 'false');
  bar.append(barUndo, barRedo, barAdd, barDraw, barPrev, barPages, barNext, barEdit, barMore);
  doc.body.append(bar);
  /** The "n/m" part of the Pages button, so a test can read it alone. */
  const pageCount = doc.createElement('span');
  pageCount.className = 'mob-page-count';
  barPages.textContent = 'Pages ';
  barPages.append(pageCount);

  // ---- the sheets --------------------------------------------------------
  /** @type {Map<string, { sheet: HTMLElement, body: HTMLElement, trigger: HTMLElement[] }>} */
  const sheets = new Map();

  /**
   * One sheet: a panel over the page with a heading and a ✖.
   * @param {string} key the name this sheet answers to ("add", "more")
   * @param {string} title
   */
  function makeSheet(key, title) {
    const id = `${key}-sheet`;
    const sheet = doc.createElement('div');
    sheet.className = 'mobile-sheet';
    sheet.id = id;
    sheet.dataset.sheet = key;
    sheet.hidden = true;
    const card = doc.createElement('div');
    card.className = 'sheet-card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', `${id}-title`);
    const head = doc.createElement('div');
    head.className = 'sheet-head';
    const heading = doc.createElement('h2');
    heading.id = `${id}-title`;
    heading.textContent = title;
    const close = button(doc, `${id}-close`, '✖', { title: 'Close' });
    close.className = 'sheet-close';
    head.append(heading, close);
    const body = doc.createElement('div');
    body.className = 'sheet-body';
    card.append(head, body);
    sheet.append(card);
    doc.body.append(sheet);

    close.addEventListener('click', () => closeSheet());
    // A press on the dark part beside the panel closes it; a press inside the
    // panel must not.
    sheet.addEventListener('click', (event) => {
      if (event.target === sheet) closeSheet();
    });
    sheets.set(key, { sheet, body, trigger: [] });
    return { sheet, body };
  }

  const add = makeSheet('add', 'Add something');
  const more = makeSheet('more', 'More');
  more.body.classList.add('more-items');

  /** Which sheet is on screen, or null. */
  let openId = null;

  /** @param {string} id */
  function openSheet(id) {
    const found = sheets.get(id);
    if (!found || openId === id) return;
    if (openId) closeSheet();
    openId = id;
    found.sheet.hidden = false;
    found.sheet.setAttribute('aria-hidden', 'false');
    for (const trigger of found.trigger) trigger.setAttribute('aria-expanded', 'true');
    // Told to everyone else, so the dock or another piece's sheet stands down.
    // `id` and `name` both carry the sheet's name: the pieces were written to
    // read one or the other, and the join-up makes them the same fact.
    win.dispatchEvent(new win.CustomEvent('comic:sheet-open', { detail: { id, name: id } }));
    const first = found.sheet.querySelector('button:not([disabled])');
    if (first && typeof first.focus === 'function') first.focus({ preventScroll: true });
  }

  function closeSheet() {
    if (!openId) return;
    const found = sheets.get(openId);
    const was = openId;
    openId = null;
    if (found) {
      found.sheet.hidden = true;
      found.sheet.removeAttribute('aria-hidden');
      for (const trigger of found.trigger) trigger.setAttribute('aria-expanded', 'false');
    }
    // Both spellings of "closed": the dock listens for `comic:sheet-close`
    // and the pages tray for `comic:sheet-closed`.
    const detail = { id: was, name: was };
    win.dispatchEvent(new win.CustomEvent('comic:sheet-closed', { detail }));
    win.dispatchEvent(new win.CustomEvent('comic:sheet-close', { detail }));
  }

  for (const trigger of [barAdd, barMore, topMore]) {
    const key = trigger === barAdd ? 'add' : 'more';
    sheets.get(key).trigger.push(trigger);
    trigger.addEventListener('click', () => (openId === key ? closeSheet() : openSheet(key)));
  }

  // Picking a tool closes the grid: the child can see the page again at once.
  if (toolsWrap) {
    toolsWrap.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('button[data-tool]') : null;
      if (target) closeSheet();
    });
  }

  // Another piece's sheet takes the screen: this one stands down.
  win.addEventListener('comic:sheet-open', (event) => {
    const detail = /** @type {CustomEvent} */ (event).detail;
    const id = detail && (detail.id || detail.name);
    if (openId && id !== openId) closeSheet();
  });

  const onKey = (event) => {
    if (event.key === 'Escape' && openId) {
      event.preventDefault();
      closeSheet();
    }
  };
  doc.addEventListener('keydown', onKey);

  // ---- moving the laptop's own controls in and out -----------------------
  let moved = false;

  /** Move the tool rail and the top bar's crowded buttons into the sheets. */
  function moveIn() {
    if (moved) return;
    moved = true;
    if (toolsWrap) add.body.prepend(toolsWrap);
    for (const selector of MORE_ITEMS) {
      const node = doc.querySelector(selector);
      if (node) more.body.append(node);
    }
    // More comes first in a phone's top bar: it is the only menu there.
    if (topbarActions) topbarActions.prepend(topMore);
  }

  /** Put every one of them back where the laptop expects it. */
  function moveOut() {
    if (!moved) return;
    moved = false;
    closeSheet();
    for (const node of topbarOrder) {
      if (node !== topMore && topbarActions) topbarActions.append(node);
    }
    // Not even a hidden button is left behind on a laptop.
    topMore.remove();
    if (toolsWrap && railHome && railHome.parent) railHome.parent.insertBefore(toolsWrap, railHome.next);
  }

  // ---- the small state the bar shows -------------------------------------
  /**
   * The pages strip, when piece mob-pages has made it. It owns the page maths
   * (nextPage/prevPage/pageLabel) and the tray, so the shell asks it instead
   * of counting pages a second way.
   * @returns {any}
   */
  function strip() {
    return /** @type {any} */ (editor).pageStrip || null;
  }

  /**
   * Has the page strip said it is fully built - its listeners wired and its
   * first render done (see stripReady below)?
   *
   * The strip puts itself on the editor the first thing its constructor does,
   * so `strip()` is true while the tray is still being made. A press answered
   * in that moment is flushed into listeners that are not there yet and lost,
   * and the editor's `page` event that used to stand in for this moment also
   * started a second full draw on every start. So the shell waits for the
   * strip's own word instead (piece phone_boot5).
   */
  let stripSaid = false;

  /**
   * Has the fallback one turn after the strip's word run (see stripReady)?
   *
   * With no stage watch, that re-check is the last thing that can answer a kept
   * press. Once it has run, the strip's word has been said and no record will
   * come from a watch that does not exist: a press made after it has nothing
   * left to wait for, and holding it would lose it (item 1).
   */
  let forced = false;

  /** The fallback's timer, so destroy() can take it off (item 3). */
  let againTimer = null;

  /**
   * Has the page strip turned out never to come?
   *
   * 📄 Pages is the one press that cannot be answered without the strip: its
   * tray is built with the strip, and its own word (stripReady) is the only
   * thing that says so. src/main.js makes the canvas, then the strip, then
   * says the word - all in one turn - so a strip that is not built by the end
   * of the turn the canvas arrived in is a start that threw: it will never say,
   * and a Pages press kept for it holds the whole queue for ever behind it,
   * so a ✏️ Draw or a ▸ pressed after it never runs either. Once the page is
   * drawn and the strip has still not said, the Pages press is dropped and the
   * rest of the queue drains in its own order.
   */
  let stripFailed = false;

  /** The one turn given to the strip to say it is built (see flushWaiting). */
  let failTimer = null;

  /**
   * Drop every kept 📄 Pages press: there is no strip to open the tray with.
   * The other presses are answered by the canvas alone, so they stay in place
   * and keep the order the child made them in.
   */
  function dropPages() {
    for (let i = waiting.length - 1; i >= 0; i -= 1) {
      if (waiting[i].key === 'pages') waiting.splice(i, 1);
    }
  }

  /**
   * Has the editor said which comic it now holds (its `comic` event)? Until it
   * has, the comic on screen is the sample the page started with, and its page
   * count is not the child's (see sync() below).
   */
  let comicSeen = false;

  /**
   * Follow the laptop's buttons: a disabled Undo, a pressed Draw tile, an Edit
   * that is hidden because nothing is selected, and the page the child is on.
   */
  function sync() {
    const undo = doc.getElementById('undo');
    const redo = doc.getElementById('redo');
    barUndo.disabled = !undo || undo.disabled;
    barRedo.disabled = !redo || redo.disabled;
    if (undo && undo.title) barUndo.title = undo.title; else barUndo.title = 'Undo';
    if (redo && redo.title) barRedo.title = redo.title; else barRedo.title = 'Redo';
    const tile = doc.querySelector('#tools button[data-tool="draw"]');
    barDraw.setAttribute('aria-pressed', tile ? tile.getAttribute('aria-pressed') || 'false' : 'false');
    const words = doc.getElementById('edit-words');
    barEdit.hidden = !words || words.hidden;
    // The words button goes into the More menu, and its own `hidden` changes
    // in the same turn as the selection: setupEditWords is built after the
    // shell (src/main.js), so its `selection` listener runs second and unhides
    // the button after this pass has already read it. Watching the element
    // itself means the bar catches up in that same turn, wherever the button
    // has been moved to.
    watchWords(words);
    // The label comes from the pages strip when it is there, so "n/m" is the
    // same number beside the tray's own "Page n of m" after add, delete, undo.
    //
    // Until the editor says which comic it holds - its first `comic` event -
    // or the strip exists, the comic on screen is only the sample the page
    // starts with. On a phone that has saved comics the recovery box is up at
    // that moment, asking which comic to open: "1/3" beside it is a count of a
    // comic the child never chose, and it is wrong the instant they answer. So
    // the count stays empty until one of those two says the comic is real
    // (piece phone_boot2, item 2).
    const pages = strip();
    const known = comicSeen || Boolean(pages);
    const nav = pageNav(editor.comic, editor.currentPageId);
    const label = known
      ? (pages && typeof pages.pageLabel === 'function' ? pages.pageLabel() : nav.label)
      : '';
    pageCount.textContent = label;
    // Without a count to show, the button says what it always said.
    barPages.title = label ? `Pages ${label}` : 'All the pages';
    // The arrows are read beside the count, so they wait for it too: while the
    // count is held back (the comic on screen is only the sample, and the
    // recovery box is asking which comic to open) a live ◂ or ▸ would step
    // through a comic the child never chose, and the step would be lost the
    // moment they answered (item 1).
    barPrev.disabled = !known || !nav.prevId;
    barNext.disabled = !known || !nav.nextId;
  }

  /** A press on our button is a press on the laptop's own button. */
  function press(id) {
    const target = doc.getElementById(id);
    if (target && !target.disabled) target.click();
  }

  /** ◂ and ▸ step the page the one way the strip knows how (or the shell's own). */
  function step(by) {
    const pages = strip();
    const moved = pages && (by < 0 ? pages.prevPage() : pages.nextPage());
    if (!pages) stepPage(editor, by);
    if (moved || !pages) sync();
  }

  // ---- presses made before the page is there -----------------------------
  /**
   * Has the page been drawn yet?
   *
   * The shell is set up before the save code runs (src/main.js), because the
   * recovery box it opens asks which comic to open and every phone rule waits
   * for the attribute the shell writes. The canvas and the page strip come
   * after that, so there is a moment - on a first visit, with no box to answer
   * - when the bars are on the screen and there is no page under them yet.
   * Draw's tool needs the canvas, and the pages tray listens on the stage, so a
   * press now has nothing to act on. It must not throw, and it must not be lost
   * either: the child pressed it, so it is kept and answered the moment the
   * page is drawn.
   *
   * This is the canvas alone. Whether the page is *up* is pageIsUp() below,
   * and that is the same answer on a stage the browser can watch and on one it
   * cannot: `pageIsDrawn() && Boolean(strip()) && stripSaid` on both paths. A
   * stage that could not be watched used to be called drawn on the canvas
   * alone, and a press answered there went into a tray that had not wired its
   * listeners yet (item 1).
   * @returns {boolean}
   */
  function pageIsDrawn() {
    const stage = doc.getElementById('stage');
    return Boolean(stage && stage.querySelector('canvas'));
  }

  /**
   * Presses waiting for the page, in the order they were made, each with the
   * comic it was made on (its id).
   *
   * A page is a page of one comic: a press made before the view was made for
   * the comic the child was looking at then. If another comic is loaded while
   * it waits - the recovery box was answered, or a file was opened - the press
   * is dropped rather than answered on a comic the child never pressed it for.
   * The same comic reloaded keeps it (piece phone_boot4, item 1).
   * `key` names the button, so a press of the same button made again while it
   * waits replaces the first one rather than queueing a second (item 2).
   * @type {{ comicId: string, go: () => void, key: string }[]}
   */
  const waiting = [];

  /**
   * The stage the view will put its canvas in, and whether the bars can watch
   * it at all.
   *
   * Only a MutationObserver on #stage can tell them that the page has arrived.
   * A page with no stage at all can never give them that moment, so a press
   * there is answered at once instead of being kept for an event that will not
   * come: a kept press that is never answered is a press silently lost (piece
   * phone_boot2, item 4). A stage the browser cannot watch is a different
   * matter: the strip's own word (stripReady) still comes, and answers it.
   */
  const stageEl = doc.getElementById('stage');
  const canWatch = Boolean(stageEl && typeof win.MutationObserver === 'function');

  /**
   * Is the page up: the canvas in the stage and the strip built?
   *
   * `pageIsDrawn() && Boolean(strip()) && stripSaid`, on both paths - whether
   * or not the stage can be watched. The canvas alone is not enough for 📄
   * Pages: the strip is made a breath after the view, and a press answered on
   * the canvas alone is answered into a tray that has not wired its listeners
   * yet (item 1). Draw and the arrows only need the canvas (pageIsDrawn) - a
   * strip that never says must not hold them (item 2).
   */
  function pageIsUp() {
    return pageIsDrawn() && Boolean(strip()) && stripSaid;
  }

  /**
   * What this press itself needs before it can be answered.
   *
   * 📄 Pages opens the tray, which is built with the strip, so it waits for
   * the strip's word (pageIsUp). Draw and ◂ / ▸ act on the canvas, so the
   * canvas alone answers them: a strip whose constructor threw must not leave
   * them held for ever on a page that is perfectly fine (item 1).
   * @param {string} key
   * @returns {boolean}
   */
  function pressReady(key) {
    return key === 'pages' ? pageIsUp() : pageIsDrawn();
  }

  /**
   * Answer this press now, or keep it for the moment the page is drawn.
   *
   * Nothing is answered early any more just because the stage cannot be
   * watched: a stage that is there will be given a canvas, and the canvas -
   * seen by the stage watch, or arriving before the strip's word with the word
   * itself as the only trigger that is left - is what answers a kept press
   * (item 1). Only a page with no stage at all is answered at once, because
   * nothing in it will ever change.
   *
   * `key` groups presses a child can make twice while they wait: only the
   * latest press of that button stays held, so two impatient 📄 Pages presses
   * open the tray once instead of opening and shutting it (item 2).
   *
   * Only 📄 Pages (key "pages") waits for the strip: its tray is built with the
   * strip, and a press answered before that lands in a tray that has not wired
   * its listeners. Every other press acts on the canvas - Draw's tile and the
   * arrows' pages - so the canvas alone answers it. A strip whose constructor
   * threw must not leave Draw and ◂ / ▸ held for ever on a page that is
   * perfectly fine (item 2, a regression against PR 42).
   *
   * `forced` is the fallback's record that it ran (see stripReady): the word
   * has been said and there is no watch to hear anything more, so a press made
   * after it is answered at once rather than held for ever (item 1).
   *
   * Answered at once only when nothing is waiting: a press made while an
   * earlier one is still held takes its turn behind it, or the two run out of
   * order - a ✏️ Draw pressed a moment after a 📄 Pages whose tray is still
   * coming used to land first (item 2). Where the page already answers both,
   * the queue drains in the same call, in the order the presses were made.
   * @param {() => void} go
   * @param {string} [key]
   */
  function onceDrawn(go, key = '') {
    if (!stageEl) {
      go();
      return;
    }
    // 📄 Pages for a strip that never came: there is no tray to open, and
    // keeping it would hold every press made after it (see stripFailed).
    if (key === 'pages' && stripFailed) return;
    if (!waiting.length && (pressReady(key) || forced)) {
      go();
      return;
    }
    if (key) {
      const again = waiting.findIndex((held) => held.key === key);
      if (again >= 0) waiting.splice(again, 1);
    }
    waiting.push({ comicId: editor.comic && editor.comic.id, go, key });
    // Nothing waiting is answered by being put behind it, but a queue whose
    // presses are all ready drains now, in order.
    flushWaiting();
  }

  /**
   * The page is there: every kept press is answered, once each, in the order
   * the child made them.
   *
   * Each press is released by its own readiness, not by the strictest one in
   * the queue: ✏️ Draw and ◂ / ▸ need the canvas, 📄 Pages needs the strip's
   * word too (pressReady). They run in order, so a press made later never
   * overtakes one made earlier: the queue stops at the first press whose own
   * page is not up yet and picks up from there when it is (item 2).
   * @param {boolean} [force] answer them even if the page does not answer as
   *   up - the last resort after the strip's word and the next frame both still
   *   found no canvas (see stripReady below), so nothing is held for ever.
   */
  function flushWaiting(force = false) {
    while (waiting.length) {
      if (!force && !pressReady(waiting[0].key)) {
        // 📄 Pages kept for a strip that is not coming: the page is drawn, so
        // the canvas answered every other press in this queue, and the strip
        // was built (or threw) in that same turn. Give it one more turn, then
        // drop the impossible Pages press and drain the rest in order - a
        // Pages press must never hold ✏️ Draw and ◂ / ▸ for ever (Sol).
        if (waiting[0].key === 'pages' && pageIsDrawn() && !stripSaid && !stripFailed && failTimer === null) {
          failTimer = win.setTimeout(() => {
            failTimer = null;
            if (stripSaid) {
              flushWaiting();
              return;
            }
            // The page is drawn and the strip (made in that same turn) never
            // said: its start threw, and no tray will ever be there.
            stripFailed = true;
            dropPages();
            flushWaiting();
          }, 0);
        }
        return;
      }
      // The comic filter is still the child's: a press made for another comic
      // was dropped in the editor's `comic` handler, and none is left here.
      const { go } = /** @type {{ go: () => void }} */ (waiting.shift());
      go();
    }
  }

  /**
   * #stage's watch is a fallback, and only that: a canvas that arrives after
   * stripReady has already been said.
   *
   * src/main.js makes the view, then the strip, then gives the shell the
   * strip's word - all in one turn - so the word comes before this watch can
   * answer anything (a browser delivers the watch's first record after that
   * turn), and on every normal start it has nothing left to hear. It is armed
   * only so that a page built some other way - a canvas put in the stage after
   * the strip's word - does not leave kept presses waiting for good. One record
   * is all it takes.
   *
   * The canvas arrives once, so the watch has one job: the moment it is seen
   * it is taken off again, or it would go on looking at every stroke the child
   * draws for the life of the page (piece phone_boot2, item 4). Only this watch
   * and the strip's own word (stripReady) answer a kept press: the editor's
   * `page` and `comic` answer none - they keep the count and the arrows in step
   * and drop a press made for another comic, and nothing else (see the handlers
   * below).
   *
   * The canvas is the whole of what it waits for. Waiting for the strip's word
   * too left ✏️ Draw and ◂ / ▸ held for ever when `new PageStrip(...)` threw and
   * never said anything: the canvas was fine, and the presses act on it (item
   * 1). A 📄 Pages press left waiting here is answered by the strip's word, or
   * not at all - there is no tray to open without a strip.
   */
  let pageSeen = false;
  let drawn = null;
  if (canWatch) {
    drawn = new win.MutationObserver(() => {
      if (pageSeen || !pageIsDrawn()) return;
      pageSeen = true;
      // First, before anything else runs: the watch is over.
      drawn.disconnect();
      drawn = null;
      flushWaiting();
      // From now on the strip owns the page maths ("n/m"), so the bar asks it
      // rather than counting the pages a second way.
      sync();
    });
    drawn.observe(stageEl, { childList: true, subtree: true });
  }

  /**
   * The page strip is fully built: its listeners are wired and its first render
   * is done. src/main.js calls this straight after `new PageStrip(...)` (and
   * after setupZoom, the other thing a held press can wait on), so the shell
   * never has to guess from the strip's presence on the editor - the strip puts
   * itself there first thing in its constructor, before there is a tray to open.
   *
   * On this word the bar counts the comic's pages, and every press kept for the
   * page is answered, once each: a 📄 Pages press held before the page was drawn
   * now finds the tray listening and opens it. The strip says nothing to the
   * editor for this, so a start draws the page once and once only (a `page`
   * event here also started a second full draw - piece phone_boot5).
   *
   * Safe to call twice, and on a laptop, where there is no bar to show.
   */
  function stripReady() {
    if (stripSaid) return;
    stripSaid = true;
    // The canvas is there too (src/main.js makes the view before the strip),
    // so the stage watch has seen all it was armed for.
    if (drawn && pageIsUp()) {
      pageSeen = true;
      drawn.disconnect();
      drawn = null;
    }
    sync();
    if (canWatch || pageIsUp()) {
      flushWaiting();
      return;
    }
    // No watch and no canvas yet: the page may still be coming (a page built
    // some other way, or a start whose view is made after the strip's word).
    // Look once more on the next turn, and then answer the kept presses anyway:
    // the strip is built and its listeners are wired, so a press answered then
    // lands in the tray - and a press held for a canvas that never comes is a
    // press silently lost (item 1).
    const again = () => {
      againTimer = null;
      // The fallback ran: from here on nothing can ever say the page is up -
      // the word has been said, and there is no watch to hear more - so a
      // press made after this turn is answered at once instead of being held
      // for ever (item 1).
      forced = true;
      sync();
      flushWaiting(true);
    };
    againTimer = win.setTimeout(again, 0);
  }

  barUndo.addEventListener('click', () => press('undo'));
  barRedo.addEventListener('click', () => press('redo'));
  barEdit.addEventListener('click', () => press('edit-words'));
  barDraw.addEventListener('click', () => onceDrawn(() => {
    const tile = doc.querySelector('#tools button[data-tool="draw"]');
    if (tile) tile.click();
  }));
  // ◂ and ▸ step the page, but only once the page is drawn: before that the
  // maths would be the sample comic's, and a step through it would be lost the
  // moment the real comic opens (piece phone_boot2, item 3).
  barPrev.addEventListener('click', () => onceDrawn(() => step(-1)));
  barNext.addEventListener('click', () => onceDrawn(() => step(1)));
  barPages.addEventListener('click', () => {
    closeSheet();
    // One press, one toggle: the pages tray (piece mob-pages) listens for this
    // and opens if it is closed, closes if it is open. `toggle` says so, so a
    // second press never opens it twice; the event is the contract the pieces
    // were written against, so it stays the way the shell asks. The tray is
    // built with the page strip, so a press before that is kept, not dropped.
    // It is kept as `pages`: a child who presses 📄 twice while the page is
    // still coming asked for the tray once, and a held pair answered as two
    // toggles would open it and shut it again (item 2).
    onceDrawn(() => {
      const detail = { toggle: true, from: 'mobile-bar' };
      const target = stageEl || win;
      target.dispatchEvent(new win.CustomEvent('comic:open-pages', { detail, bubbles: true }));
    }, 'pages');
  });

  // The laptop's buttons change on their own (a press, an undo, a selection);
  // the bar follows without being told.
  let watching = null;
  /** The words button's own `hidden` is watched, once, wherever it now lives. */
  /** @type {Element | null} */
  let watchedWords = null;
  /**
   * Watch the words button itself, not just the menu it sits in.
   * @param {Element | null} words
   */
  function watchWords(words) {
    if (!watching || !words || words === watchedWords) return;
    watchedWords = words;
    watching.observe(words, { attributes: true, attributeFilter: ['hidden'] });
  }
  if (topbarActions && typeof win.MutationObserver === 'function') {
    watching = new win.MutationObserver(() => sync());
    watching.observe(topbarActions, { attributes: true, attributeFilter: ['disabled', 'hidden', 'aria-pressed', 'title'] });
    if (toolsNav) {
      watching.observe(toolsNav, {
        attributes: true, attributeFilter: ['aria-pressed', 'hidden'], childList: true, subtree: true,
      });
    }
    // ✏️ Edit words lives in the More menu now (MORE_ITEMS moves it there), so
    // its own `hidden` changes are outside the top bar: watch the menu's body
    // too, or the bar's Edit button never comes back when a caption is picked.
    if (more.body) {
      watching.observe(more.body, { attributes: true, attributeFilter: ['hidden'], subtree: true, childList: true });
    }
  }

  const offs = [];
  if (typeof editor.on === 'function') {
    for (const name of ['page', 'change', 'comic', 'selection']) {
      offs.push(editor.on(name, (value) => {
        // `page` and `comic` say the editor has a page in hand, and a `comic`
        // says which comic it is. A press kept for the page is answered on the
        // strip's own word that it is built (stripReady): a page on the editor
        // is not the same thing as a built tray, and answering a press into a
        // tray that has not wired its listeners loses it (piece phone_boot5).
        // So this keeps the count and the arrows in step, and drops a press
        // made for another comic.
        if (name === 'comic') {
          comicSeen = true;
          // A press that waited for the page waited for the comic on screen
          // when it was made: one loaded since is a different comic, and the
          // press is dropped rather than answered on it. The same comic back
          // again keeps every press (piece phone_boot4, item 1).
          const id = (value && value.id) || (editor.comic && editor.comic.id);
          for (let i = waiting.length - 1; i >= 0; i -= 1) {
            if (waiting[i].comicId !== id) waiting.splice(i, 1);
          }
        }
        sync();
      }));
    }
  }

  // ---- the safe-area numbers, as CSS variables ---------------------------
  function setInsets() {
    const insets = safeAreaInsets(doc);
    root.style.setProperty('--safe-top', `${insets.top}px`);
    root.style.setProperty('--safe-right', `${insets.right}px`);
    root.style.setProperty('--safe-bottom', `${insets.bottom}px`);
    root.style.setProperty('--safe-left', `${insets.left}px`);
  }

  /**
   * Put this page into the shape it has now: a phone's bars, or the laptop's
   * own layout, and the two attributes the stylesheet reads.
   */
  function apply() {
    const size = viewport() || { width: 0, height: 0 };
    const kind = phoneKind(size.width, size.height);
    // Touch is its own fact, on any size of screen (a tablet typing with a
    // finger still needs the bigger handles).
    if (coarse()) root.dataset.touch = '1';
    else delete root.dataset.touch;
    if (!kind) {
      moveOut();
      delete root.dataset.phone;
      bar.hidden = true;
      topMore.remove();
      return;
    }
    if (root.dataset.phone !== kind) root.dataset.phone = kind;
    moveIn();
    bar.hidden = false;
    topMore.hidden = kind !== 'portrait';
    setInsets();
    sync();
  }

  const onResize = () => apply();
  win.addEventListener('resize', onResize);
  win.addEventListener('orientationchange', onResize);
  if (win.visualViewport && typeof win.visualViewport.addEventListener === 'function') {
    win.visualViewport.addEventListener('resize', onResize);
  }

  apply();

  return {
    apply,
    sync,
    /** The strip is built (see stripReady above): count the pages, answer kept presses. */
    stripReady,
    openSheet,
    closeSheet,
    /** Take it all off again (the unit tests use this). */
    destroy() {
      win.removeEventListener('resize', onResize);
      win.removeEventListener('orientationchange', onResize);
      if (win.visualViewport && typeof win.visualViewport.removeEventListener === 'function') {
        win.visualViewport.removeEventListener('resize', onResize);
      }
      doc.removeEventListener('keydown', onKey);
      if (drawn) drawn.disconnect();
      // The fallback's one turn is off with the shell: a press held for a page
      // that this shell no longer shows must not come back to life after it is
      // gone (item 3).
      if (againTimer !== null) {
        win.clearTimeout(againTimer);
        againTimer = null;
      }
      if (failTimer !== null) {
        win.clearTimeout(failTimer);
        failTimer = null;
      }
      for (const off of offs) off();
      if (watching) watching.disconnect();
      moveOut();
      bar.remove();
      for (const { sheet } of sheets.values()) sheet.remove();
      sheets.clear();
      topMore.remove();
      delete root.dataset.phone;
      delete root.dataset.touch;
    },
  };
}

/**
 * The Change shape dialog (page shapes piece 14).
 *
 * One tool, 📐 Change shape, in the page group. It shows the three shapes as
 * cards with the page's own shape marked "now", a preview of the current page
 * drawn as the new shape, and the warnings of piece 5 named by page, so nothing
 * on the page goes unreadable without the child being told first (plan v2
 * section 5).
 *
 * The order of a change is the promise of plan C10:
 *
 *   1. The plan is worked out from the comic as it is now (not from the
 *      preview) and the command's size check is made FIRST: a comic too big to
 *      change writes nothing and leaves nothing behind (review fix 2).
 *   2. If "Keep a copy of the old one" is ticked (it is, by default), the kept
 *      copy is saved and awaited BEFORE anything is touched, through
 *      `editor.services.backup` (piece 13, injected by piece 15). No service,
 *      or a copy that could not be saved: stop, say so, change nothing.
 *   3. The command of piece 6 changes every page in one undo step, and the
 *      converted comic is saved straight away (`editor.services.saveNow`) so
 *      closing the tab in the next second cannot offer the kept copy as the
 *      newest comic (review fix 3).
 *   4. A copy kept for a change that did not happen is taken back again
 *      (`editor.services.discardBackup`), so My comics never fills with one
 *      "My comic (Tall)" per retry (review fix 2).
 *   5. A comic that is too big is refused by the command's byte check; the
 *      child reads one plain sentence, not an error.
 *
 * The preview is a real picture, not a sketch: the plan is applied to a throw-
 * away copy of the comic and drawn with the same renderer the page strip uses
 * (renderPageImage). It is only a picture: nothing is ever changed by it, and a
 * browser that cannot draw it (a test, an old canvas-less window) loses the
 * picture, not the tool.
 *
 * The same dialog can also copy the page the child is on into a comic of its
 * own: "📄 Copy this page as a Wide comic" (change shape F2, PLAN.md D3-D5).
 * The copy is made by shapes/copyPage.js from the comic as it is now and saved
 * through `editor.services.saveNewComic`; the open comic and its undo stack are
 * never touched, so a copy can never be undone into the page. When the copy is
 * on disk the child may press "📂 Open it" (`editor.services.openComic`), which
 * closes this dialog because it now belongs to the old comic.
 *
 * Warnings are measured with the real comic font through a canvas measure, so
 * the dialog agrees with what the renderer will do; a window without a canvas
 * falls back to the plain per-letter estimate of shapes/overflow.js.
 */
import { CommandStack } from '../../core/commands.js';
import { fontFamily } from '../../core/fonts.js';
import { canvasMeasure } from '../../core/textFit.js';
import { DEFAULT_FONT } from '../../format/comic.js';
import { PAGE_SIZES, SHAPES, shapeOf } from '../../format/shapes.js';
import { changeShapeCommand } from './command.js';
import { planConversion } from './convert.js';
import { makePageCopy } from './copyPage.js';
// The shape names, so the dialog and the 🔲 Layout pop-up's "Page shape" row
// cannot end up with two spellings of Tall.
import { SHAPE_LABELS } from './labels.js';
import { checkOverflow, estimateTextWidth } from './overflow.js';

/** The one sentence a failed kept copy gets. Nothing was changed, so it is true. */
const NO_COPY = "I couldn't keep a copy, so nothing was changed.";
/** The one sentence a comic that is too big gets (plan v2 section 5). */
const TOO_BIG = 'This comic is too big to change. Remove a picture first.';
/** Anything else that went wrong: still plain words, still nothing changed. */
const FAILED = 'Something went wrong, so nothing was changed. Try again.';
/** The copy could not be made or saved: the open comic is untouched either way. */
const NO_SAVE_COPY = "I couldn't save the copy, so nothing was changed.";
/** The page is too big to become the picked shape (the command's own refusal). */
const TOO_BIG_COPY = 'This page is too big to copy. Remove a picture first.';
/** The copy is saved but could not be opened; it is still in My comics. */
const OPEN_FAILED = 'That comic could not be opened. It is in My comics.';

/** The warning kinds of piece 5 in a child's words. */
const WARNING_TEXT = Object.freeze({
  'story-text': "some words won't fit",
  title: "the title won't fit",
  'text-object': "some words won't fit in their bubble",
});

/** The preview picture's width, in device pixels. A thumbnail is plenty. */
const PREVIEW_WIDTH = 360;

/** The keys that scroll a dialog: a press of one is the child's own scroll. */
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];

/** How wide the strip at a dialog's right edge is, where its scrollbar sits. */
const SCROLLBAR_GRAB = 24;

/** @typedef {{ kind: string, pageNumber: number, pageId: string, objectId?: string }} Warning */

/**
 * A small element. Text always goes through textContent, never innerHTML.
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = /** @type {HTMLElement} */ (document.createElement(tag));
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * One measure that gives up on the canvas mid-dialog without breaking the
 * warning: after the canvas fails it answers with the plain estimate.
 * @param {((text: string, fontSize: number) => number) | null} real
 * @returns {(text: string, fontSize: number) => number}
 */
function withEstimateFallback(real) {
  let canvas = real;
  return (text, fontSize) => {
    if (canvas) {
      try {
        return canvas(text, fontSize);
      } catch {
        canvas = null; // the canvas gave up mid-dialog: keep the dialog working
      }
    }
    return estimateTextWidth(text, fontSize);
  };
}

/**
 * A canvas measure for one font face, or null when this window cannot make a
 * canvas or cannot measure with it.
 * @param {string} family CSS font-family
 * @param {string} [weight]
 * @returns {((text: string, fontSize: number) => number) | null}
 */
function measureOnCanvas(family, weight) {
  try {
    const measure = canvasMeasure(family, weight);
    measure('x', 10); // a canvas that exists but cannot measure throws here, not later
    return measure;
  } catch {
    return null;
  }
}

/**
 * The measure functions the warnings use: the real letter widths of the comic
 * font when a canvas answers, the overflow module's estimate when it does not.
 * Sound effects are drawn bold, so they get a bold measure of their own.
 * Probed once for the whole page, so a canvas-less window is never asked twice.
 * @returns {{ measure: (text: string, fontSize: number) => number,
 *   bold: (text: string, fontSize: number) => number } | null} null when no canvas works
 */
function makeMeasure() {
  const family = fontFamily(DEFAULT_FONT);
  const plain = measureOnCanvas(family);
  if (!plain) return null;
  const bold = measureOnCanvas(family, 'bold') || plain;
  return { measure: withEstimateFallback(plain), bold: withEstimateFallback(bold) };
}

/** The probe result, kept so the canvas is asked once per page, not per dialog. */
let probedMeasure;

/**
 * The warnings' measures, probed at most once.
 * @returns {{ measure: (text: string, fontSize: number) => number,
 *   bold: (text: string, fontSize: number) => number } | null}
 */
function measureFor() {
  if (probedMeasure === undefined) probedMeasure = makeMeasure();
  return probedMeasure;
}

/**
 * Build the dialog and hand back what the tool and the tests use.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ open: (options?: { shape?: string }) => boolean, close: () => void, destroy: () => void }}
 */
export function createShapeDialog(editor) {
  const measure = measureFor();
  let selected = shapeOf(editor.comic.page);
  let plan = null;
  let busy = false;
  let previewToken = 0;
  /** The id of the last page copy, until the dialog is opened again. */
  let lastCopyId = null;
  /**
   * Has the child taken the dialog's scroll into their own hands?
   *
   * The re-scrolls after the preview arrives, fails or finishes decoding are
   * there to keep the warnings readable, but they must never pull the dialog
   * back out from under a child who scrolled it while the picture was being
   * made. Where the scroll is cannot answer that: a browser trims the scroll
   * range on its own (a shorter preview box, scroll anchoring after a reflow)
   * and moves `scrollTop` with nobody touching anything, which then looks
   * exactly like the child's own scroll and left the warnings under the footer.
   * So the child's own input is watched instead (wheel, finger, scrolling keys,
   * a press on the scrollbar) and nothing else counts as the child. It is put
   * back to false when the dialog opens and whenever a new plan is shown
   * (review fix 5).
   */
  let childScrolled = false;

  const dialog = /** @type {HTMLDialogElement} */ (el('dialog', 'shapes-dialog'));
  dialog.setAttribute('aria-labelledby', 'shapes-title');

  const title = el('h2', 'shapes-title', '📐 Change shape');
  title.id = 'shapes-title';
  const tip = el('p', 'shapes-tip', 'Every page becomes the new shape. You can press ↩️ Undo after.');

  const cards = el('div', 'shapes-cards');
  /** @type {Map<string, HTMLElement>} */
  const cardOf = new Map();
  for (const shape of SHAPES) {
    const size = PAGE_SIZES[shape];
    const card = el('button', 'shape-card');
    card.setAttribute('type', 'button');
    card.setAttribute('data-shape', shape);
    card.setAttribute('aria-pressed', 'false');
    const art = el('span', 'shape-card-art');
    // The little rectangle keeps the shape's own proportions; the numbers come
    // from PAGE_SIZES so no page size is ever written down here.
    art.style.aspectRatio = `${size.width} / ${size.height}`;
    const name = el('span', 'shape-card-name', SHAPE_LABELS[shape]);
    const sizeText = el('span', 'shape-card-size', `${size.width} × ${size.height}`);
    const now = el('span', 'shape-now', 'now');
    now.hidden = true;
    card.append(art, name, sizeText, now);
    card.addEventListener('click', () => pick(shape));
    cards.append(card);
    cardOf.set(shape, card);
  }

  const keepLabel = el('label', 'shapes-keep');
  const keepBox = /** @type {HTMLInputElement} */ (el('input', 'shapes-keep-copy'));
  keepBox.setAttribute('type', 'checkbox');
  keepBox.checked = true;
  keepLabel.append(keepBox, el('span', 'shapes-keep-text', 'Keep a copy of the old one'));

  const preview = el('div', 'shapes-preview');
  const picture = /** @type {HTMLImageElement} */ (el('img', 'shapes-preview-image'));
  picture.alt = '';
  picture.hidden = true;
  const previewNote = el('p', 'shapes-preview-note', '');
  preview.append(picture, previewNote);

  const warningArea = el('div', 'shapes-warnings-area');
  const warningList = el('ul', 'shapes-warnings');
  const warningClear = el('p', 'shapes-clear', 'Nothing to worry about here. ✔');
  warningArea.append(warningList, warningClear);

  const message = el('p', 'shapes-message', '');
  message.setAttribute('role', 'status');

  // Copy this page into a comic of its own. The words follow the picked card,
  // and the copy may be made with the page's own shape (a plain copy, D3).
  const copyRow = el('div', 'shapes-copy-row');
  const copyPage = el('button', 'shapes-copy-page');
  copyPage.setAttribute('type', 'button');
  copyPage.addEventListener('click', () => {
    void runCopy();
  });
  const openCopy = el('button', 'shapes-open-copy', '📂 Open it');
  openCopy.setAttribute('type', 'button');
  openCopy.hidden = true;
  openCopy.addEventListener('click', () => {
    void openLastCopy();
  });
  copyRow.append(copyPage, openCopy);

  const buttons = el('div', 'shapes-buttons');
  const cancel = el('button', 'shapes-cancel', 'Cancel');
  cancel.setAttribute('type', 'button');
  cancel.addEventListener('click', () => close());
  const change = el('button', 'shapes-change', '📐 Change');
  change.setAttribute('type', 'button');
  change.addEventListener('click', () => {
    void run();
  });
  buttons.append(cancel, change);

  // Everything the child must reach stays on screen as the dialog scrolls: the
  // copy row, the message and Cancel/Change sit in a footer that sticks to the
  // bottom of the dialog, so a 1366x768 laptop with every row filled in never
  // hides them under the fold (review fix 1). The warnings stay just above
  // that footer: a footer tall enough to hold them was measured on an 844x390
  // landscape phone, where it then covered the shape cards themselves (they
  // could not be tapped), so the warnings are scrolled into view instead when
  // they appear (review fix 2).
  const footer = el('div', 'shapes-footer');
  footer.append(copyRow, message, buttons);

  dialog.append(title, tip, cards, keepLabel, preview, warningArea, footer);

  /**
   * Draw the dialog's own state: which card is the page's shape ("now"), which
   * is picked, and whether Change may be pressed.
   */
  function paint() {
    const current = shapeOf(editor.comic.page);
    for (const [shape, card] of cardOf) {
      const isNow = shape === current;
      card.classList.toggle('is-now', isNow);
      card.classList.toggle('is-picked', shape === selected && !isNow);
      card.setAttribute('aria-pressed', shape === selected ? 'true' : 'false');
      // While a copy or a change is being made the picked shape is already
      // read, so the cards must not look (or be) pressable: `pick` also
      // ignores the press, but the card has to say so to the child's eyes.
      card.setAttribute('aria-disabled', busy ? 'true' : 'false');
      // The card is a button, so it is really disabled too, not only painted
      // as one: a keyboard or a finger cannot press it mid-copy.
      card.disabled = busy;
      const now = card.querySelector('.shape-now');
      if (now) now.hidden = !isNow;
    }
    change.disabled = busy || selected === current;
    cancel.disabled = busy;
    copyPage.textContent = `📄 Copy this page as a ${SHAPE_LABELS[selected]} comic`;
    copyPage.disabled = busy;
    openCopy.disabled = busy;
  }

  /**
   * Show the warnings of the picked shape, one line per page and kind, as
   * "Page 3: some words won't fit".
   * @param {Warning[]} list
   */
  function showWarnings(list) {
    warningList.textContent = '';
    const seen = new Set();
    for (const warning of list) {
      const text = WARNING_TEXT[warning.kind] || "something won't fit";
      const key = `${warning.pageNumber}:${warning.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const line = el('li', 'shapes-warning', `Page ${warning.pageNumber}: ${text}`);
      warningList.append(line);
    }
    const any = seen.size > 0;
    warningList.hidden = !any;
    warningClear.hidden = any;
    warningArea.classList.toggle('has-warnings', any);
    if (any) scrollWarningsIntoView();
  }

  /**
   * Bring the warnings where the child can read them. They sit above the
   * sticky footer, which is opaque: on a short window they can be under it
   * while Change is still pressable. The footer was measured too tall to hold
   * them itself on an 844x390 landscape phone (it covered the shape cards), so
   * a change that brings warnings scrolls them clear of it instead
   * (review fix 2).
   *
   * More than their arrival can put them back under the footer: the preview
   * finishing (or failing) changes the height of the preview box, and the
   * copy's message with "Open it" makes the footer itself taller. Every one of
   * those calls this again, so the last line is never left under the footer
   * (review fix 4).
   *
   * When they are taller than the room above the footer, no scroll can show
   * them all: their TOP is lined up with the dialog's visible top instead, so
   * the child reads the first line and scrolls on, rather than seeing the last
   * lines and having to guess what came before.
   */
  function scrollWarningsIntoView() {
    if (!dialog.open) return;
    const view = dialog.getBoundingClientRect();
    const footerTop = footer.getBoundingClientRect().top;
    const box = warningArea.getBoundingClientRect();
    const visibleTop = Math.max(view.top, 0);
    if (box.height > footerTop - visibleTop + 0.5) {
      dialog.scrollTop += box.top - visibleTop;
    } else if (box.bottom > footerTop + 0.5) dialog.scrollTop += box.bottom - footerTop;
    else if (box.top < visibleTop - 0.5) dialog.scrollTop -= visibleTop - box.top;
  }

  /**
   * A press on the dialog's own scrollbar: the dialog itself is the target (a
   * press on any of its controls is not), and the pointer is in the strip at
   * its right edge where the bar sits.
   * @param {PointerEvent} event
   * @returns {boolean}
   */
  function pressedTheScrollbar(event) {
    if (event.target !== dialog) return false;
    const view = dialog.getBoundingClientRect();
    return event.clientX >= view.right - SCROLLBAR_GRAB;
  }

  /**
   * Watch the input that scrolls the dialog, and nothing else.
   *
   * A wheel, a finger on the content, a scrolling key, or a press on the
   * scrollbar is the child taking the scroll; a `scrollTop` that moved by
   * itself (a browser trim, scroll anchoring) is not, and must not stop the
   * warnings being scrolled clear (review fix 5).
   */
  function watchScrollInput() {
    const take = () => { childScrolled = true; };
    dialog.addEventListener('wheel', take, { passive: true });
    dialog.addEventListener('touchstart', take, { passive: true });
    dialog.addEventListener('touchmove', take, { passive: true });
    dialog.addEventListener('pointerdown', (event) => {
      if (pressedTheScrollbar(event)) take();
    });
    dialog.addEventListener('keydown', (event) => {
      if (!SCROLL_KEYS.includes(event.key)) return;
      // Space on a button is that button's press, not a scroll of the dialog.
      const target = event.target;
      if (event.key === ' ' && target !== dialog && target !== document.body) return;
      take();
    });
  }

  /**
   * A re-scroll the child may have pre-empted: only while they have not
   * scrolled the dialog themselves since the plan was shown.
   */
  function scrollWarningsIfChildKept() {
    if (childScrolled) return;
    scrollWarningsIntoView();
  }

  /**
   * The warnings check of piece 5, with the real font measure when this window
   * has a canvas. The copy runs the same check as the preview, so it warns
   * about exactly what the preview warns about.
   * @param {import('./convert.js').CheckContext} context
   * @returns {Warning[]}
   */
  function overflowCheck(context) {
    return checkOverflow(context.comic, context, measure
      ? { measure: measure.measure, measureBold: measure.bold }
      : {});
  }

  /** Work the picked shape out from the comic as it is now, warnings included. */
  function refreshPlan() {
    // A new plan is a new thing to read: a scroll the child made for the last
    // one no longer pre-empts the re-scroll of this one.
    childScrolled = false;
    const current = shapeOf(editor.comic.page);
    if (selected === current) {
      plan = null;
      showWarnings([]);
      return;
    }
    plan = planConversion(editor.comic, selected, overflowCheck);
    showWarnings(plan ? plan.warnings : []);
  }

  /**
   * Draw the current page as the picked shape, from a throw-away converted
   * copy. Never touches the comic; a failure leaves the words in place of the
   * picture.
   */
  async function showPreview() {
    const token = ++previewToken;
    picture.hidden = true;
    picture.removeAttribute('src');
    if (!plan) {
      previewNote.textContent = 'Pick another shape to see your page.';
      scrollWarningsIntoView();
      return;
    }
    if (!measure) {
      // No canvas in this window: no picture, but the warnings still work.
      previewNote.textContent = 'This window cannot draw the picture. Change still works.';
      scrollWarningsIntoView();
      return;
    }
    previewNote.textContent = 'Making the picture…';
    const shown = plan;
    const shape = selected;
    try {
      const copy = structuredClone(editor.comic);
      const stack = new CommandStack();
      stack.execute(changeShapeCommand(copy, structuredClone(shown)));
      const pageIndex = Math.max(0, copy.pages.findIndex((page) => page.id === editor.currentPageId));
      // Loaded only now, so a window without a canvas never pays for the renderer.
      const view = await import('../../canvas/view.js');
      const url = await view.renderPageImage(copy, copy.pages[pageIndex], {
        width: PREVIEW_WIDTH,
        assets: editor.assets,
      });
      if (token !== previewToken) return;
      picture.src = url;
      picture.alt = `Your page as ${SHAPE_LABELS[shape]}`;
      picture.hidden = false;
      previewNote.textContent = '';
      // A shown picture is taller than the empty box it replaced: the warnings
      // below it have just moved down, possibly under the footer (fix 4). A
      // child who scrolled the dialog while the picture was being made keeps
      // their place instead (review fix 5).
      scrollWarningsIfChildKept();
      // The box grows again once the browser has decoded the picture and knows
      // its real height, which can take a moment after `src` is set, so the
      // warnings are scrolled clear again then (review fix 5). A window whose
      // images have no decode() keeps the call above and nothing else. Only
      // while the child has not scrolled the dialog themselves: a wheel or a
      // finger while the picture was decoding is theirs to keep, and a
      // `scrollTop` the browser moved by itself is not.
      if (typeof picture.decode === 'function') {
        picture.decode()
          .then(() => { if (token === previewToken && !childScrolled) scrollWarningsIntoView(); })
          .catch(() => {});
      }
    } catch (error) {
      if (token !== previewToken) return;
      console.error(error);
      picture.hidden = true;
      previewNote.textContent = 'The picture could not be made, but Change still works.';
      // The note takes the picture's place and can wrap to two lines on a
      // phone, which moves the warnings too (fix 4) -- unless the child has
      // scrolled the dialog themselves, whose place is theirs (review fix 5).
      scrollWarningsIfChildKept();
    }
  }

  /** @param {string} shape */
  function pick(shape) {
    if (busy || !SHAPES.includes(shape)) return;
    // A tap on the card that is already picked is not a new pick: the copy
    // that was just made still belongs to it, so its "Open it" stays (review
    // fix 4).
    if (shape === selected) return;
    selected = shape;
    message.textContent = '';
    // The last copy was of the shape that was picked then: picking another one
    // takes the offer away, so "Open it" can never open a copy the child has
    // just moved on from (review fix 3).
    lastCopyId = null;
    openCopy.hidden = true;
    refreshPlan();
    paint();
    void showPreview();
  }

  /**
   * Work the conversion out from the comic as it is now and check that it fits.
   * `null` means there is nothing to do (the comic already has that shape).
   * Throws ComicFullError when the comic is too big, before anything is saved.
   * @param {string} wanted
   * @returns {ReturnType<typeof changeShapeCommand> | null}
   */
  function prepare(wanted) {
    const fresh = planConversion(editor.comic, wanted, overflowCheck);
    if (!fresh) return null;
    const command = changeShapeCommand(editor.comic, fresh);
    // The refusal the command would make in do(), made here first: a comic too
    // big to change writes no kept copy either (review fix 2).
    command.check();
    return command;
  }

  /**
   * Take back a kept copy whose conversion did not happen, so My comics does
   * not fill with one "My comic (Tall)" per retry (review fix 2). Never throws:
   * the comic itself is unchanged, and a copy that cannot be removed is not
   * worth a second error on top of the first.
   * @param {string} id
   */
  async function dropCopy(id) {
    const discard = editor.services && editor.services.discardBackup;
    if (typeof discard !== 'function') return;
    try {
      await discard(id);
    } catch {
      // Nothing more can be done from here.
    }
  }

  /**
   * Save the converted comic now instead of a second from now, so closing the
   * tab right after a change cannot leave the kept copy as the newest comic
   * (review fix 3). Best effort: the autosave still runs if this is missing.
   */
  async function saveNow() {
    const save = editor.services && editor.services.saveNow;
    if (typeof save !== 'function') return;
    try {
      await save();
    } catch {
      // The autosave's own timer saves it a moment later.
    }
  }

  /**
   * Change the shape. Guarded against a double click: the button is disabled
   * and `busy` is set before the first await, so the second click is not a
   * second conversion.
   */
  async function run() {
    if (busy) return;
    const current = shapeOf(editor.comic.page);
    if (selected === current) return;
    const wanted = selected;
    busy = true;
    message.textContent = '';
    paint();
    /** The kept copy, until the conversion has really happened (fix 2). */
    let kept = null;
    try {
      const keep = keepBox.checked;
      const backup = editor.services && editor.services.backup;
      if (keep && typeof backup !== 'function') {
        message.textContent = NO_COPY;
        return;
      }
      // 1. The plan and the size check, before the copy: a comic that cannot
      //    change must not leave a copy behind.
      if (!prepare(wanted)) return; // it already has that shape: nothing to do
      // 2. The copy, awaited: it is on disk (and read back) before one page moves.
      if (keep) {
        try {
          const id = await backup();
          if (typeof id === 'string' && id) kept = id;
        } catch {
          message.textContent = NO_COPY;
          return;
        }
      }
      // 3. The comic may have changed while the copy was being saved.
      const command = prepare(wanted);
      if (!command) return; // it already has that shape now: nothing to do
      editor.stack.execute(command);
      // The conversion happened, so the copy stays in My comics with nothing
      // left to tidy up here.
      kept = null;
      await saveNow();
      const label = SHAPE_LABELS[wanted];
      close();
      document.dispatchEvent(
        new CustomEvent('app-message', {
          detail: `Changed to ${label}. Press ↩️ Undo if you don't like it.`,
        }),
      );
    } catch (error) {
      if (error && error.name === 'ComicFullError') {
        message.textContent = TOO_BIG;
      } else {
        console.error(error);
        message.textContent = FAILED;
      }
    } finally {
      if (kept) await dropCopy(kept);
      busy = false;
      paint();
    }
  }

  /**
   * The element inside the dialog that has the focus right now, if any: the
   * one to give the focus back to after paint() disabled the row it was on.
   * @returns {HTMLElement | null}
   */
  function focusedInDialog() {
    const active = document.activeElement;
    return active && active !== dialog && dialog.contains(active)
      ? /** @type {HTMLElement} */ (active)
      : null;
  }

  /**
   * Give the focus back to the button that had it before the copy started.
   * A button that is disabled loses the focus to the document, which leaves a
   * child on a keyboard with none; once paint() has enabled the row again the
   * focus goes back where it was, unless the child has moved it somewhere else
   * inside the dialog in the meantime (review fix 5).
   * @param {HTMLElement | null} node
   */
  function giveFocusBack(node) {
    if (!node || !dialog.contains(node) || node.disabled) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== dialog) return; // moved elsewhere
    node.focus({ preventScroll: true });
  }

  /**
   * Copy the page the child is on into a comic of the picked shape and save it.
   *
   * The copy is made from the comic as it is now, on a clone (copyPage.js), so
   * this dialog, the open comic and its undo stack are never changed by it; the
   * page's own shape is allowed and makes a plain copy. Guarded against a double
   * click: `busy` is set before the first await, so a second click makes no
   * second copy.
   */
  async function runCopy() {
    if (busy) return;
    const services = editor.services || {};
    const save = services.saveNewComic;
    if (typeof save !== 'function') {
      message.textContent = NO_SAVE_COPY;
      openCopy.hidden = true;
      scrollWarningsIntoView();
      return;
    }
    const shape = selected;
    const hadFocus = focusedInDialog();
    busy = true;
    message.textContent = '';
    lastCopyId = null;
    openCopy.hidden = true;
    paint();
    try {
      const copy = makePageCopy(editor.comic, editor.currentPageId, shape, { check: overflowCheck });
      // Saved before it is offered, so "Open it" can never name a comic that is
      // not on disk yet.
      const id = await save(copy.comic);
      lastCopyId = typeof id === 'string' && id ? id : copy.comic.id;
      message.textContent = `Made “${copy.comic.title}” in My comics.`;
      // Only a window that can open comics is offered the button.
      openCopy.hidden = typeof services.openComic !== 'function';
    } catch (error) {
      if (error && error.name === 'ComicFullError') {
        message.textContent = TOO_BIG_COPY;
      } else {
        console.error(error);
        message.textContent = NO_SAVE_COPY;
      }
      lastCopyId = null;
      openCopy.hidden = true;
    } finally {
      busy = false;
      paint();
      // The message and "Open it" have just made the footer taller, so the
      // warnings above it may have ended up under it (fix 4).
      scrollWarningsIntoView();
      giveFocusBack(hadFocus);
    }
  }

  /**
   * Open the comic just copied. It is on disk already, so failing here only
   * costs the child the trip: the dialog stays and says where the copy is.
   */
  async function openLastCopy() {
    if (busy) return;
    const open = editor.services && editor.services.openComic;
    if (typeof open !== 'function' || !lastCopyId) return;
    const id = lastCopyId;
    busy = true;
    message.textContent = '';
    paint();
    try {
      await open(id);
      lastCopyId = null;
      busy = false;
      // The open comic is another comic now: this dialog belongs to the old one.
      close();
    } catch (error) {
      console.error(error);
      message.textContent = OPEN_FAILED;
      busy = false;
      paint();
    }
  }

  /**
   * Open the dialog.
   *
   * `shape` is the shape the child has already asked for: the 🔲 Layout
   * pop-up's "Page shape" row closes itself and opens this dialog with the
   * shape picked, so the child still sees the preview, the warnings and
   * "📄 Copy this page as a … comic" before anything changes. With no option
   * the dialog opens on the comic's own shape, exactly as it always has.
   *
   * Returns whether it opened, so a caller that has just given something up
   * for it (the 🔲 Layout pop-up closes itself) can keep what it had instead
   * of leaving the child with nothing (review round 2, fix 4).
   * @param {{ shape?: string }} [options]
   * @returns {boolean} true when the dialog is open on the asked-for shape
   */
  function open({ shape } = {}) {
    // A dialog that is already open and busy is not reopened. The reset below
    // clears `busy` and puts the picked shape back to the page's own, which
    // would let a second press start a copy or a change on top of the one still
    // running - and take away the "Open it" button of a copy already made
    // (review round 2, fix 5: a finished copy is one of those, so it counts as
    // busy for this guard too).
    if (dialog.open && (busy || lastCopyId)) return false;
    selected = SHAPES.includes(shape) ? /** @type {string} */ (shape) : shapeOf(editor.comic.page);
    busy = false;
    message.textContent = '';
    keepBox.checked = true;
    // The last copy belonged to the dialog as it was: forget it.
    lastCopyId = null;
    openCopy.hidden = true;
    // A dialog opened again starts at the top: any scroll it had is gone with
    // the closing, and `refreshPlan` below clears the child's scroll with it.
    refreshPlan();
    paint();
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') {
        try {
          dialog.showModal();
        } catch {
          dialog.setAttribute('open', '');
        }
      } else {
        dialog.setAttribute('open', '');
      }
    }
    void showPreview();
    return true;
  }

  function close() {
    previewToken += 1;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
  }

  // The child's own scrolling of the dialog, watched from the start, so it is
  // never mistaken for this code's own re-scroll (review fix 5).
  watchScrollInput();

  // Esc closes, in every browser: the dialog's own cancel event where there is
  // one, and the key itself for the windows that do not send it.
  dialog.addEventListener('cancel', (event) => {
    if (busy) {
      event.preventDefault();
      return;
    }
    close();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || busy) return;
    event.preventDefault();
    close();
  });

  document.body.append(dialog);

  // Another comic was opened: this dialog belongs to the old one.
  const stopWatching = editor.on('comic', () => close());

  return {
    open,
    close,
    destroy() {
      stopWatching();
      close();
      dialog.remove();
    },
  };
}

/**
 * The Word package: the "📝 Save Word" tool and its dialog.
 *
 * One picture per comic page, then a page-numbered, editable words script at
 * the end, in a real .docx a grown-up can open in Word, Google Docs or Pages.
 * The file itself is written by ./writer.js, and the optional words-over-the-
 * bubbles mode by ./overlay.js. Both are other pieces' work: nothing here
 * imports either of them at the top of the file, so the app's first load and
 * its main chunk never carry a .docx writer for a child who only wants to draw.
 *
 * The box is the PDF box's design, borrowed whole rather than copied: the same
 * classes (.pdf-dialog and friends, from ../pdf/index.js), the same paper
 * choice, the same progress line, the same "Share or save" on a phone. Only
 * the words and the one tick box are new, so the two tools look like two doors
 * into the same room.
 *
 * Neither tool edits the comic, so nothing here touches the undo stack.
 */
import { registry } from '../../core/registry.js';
import { renderPageBlob } from '../export/pages.js';
import { safeName } from '../export/names.js';
import { offerFile } from '../../core/shareFile.js';
import './docx.css';

/** Export scale, exactly Save PDF's: 1.5 x the page, so a Tall page is 1860 x 2631. */
const SCALE = 1.5;

/** JPEG quality, exactly Save PDF's: small enough for the old laptop, sharp enough to read. */
const QUALITY = 0.85;

/**
 * Where the chosen paper is remembered. The same key as the PDF dialog's, on
 * purpose: a child who chose Letter for their comic asked for Letter, whatever
 * file they are making.
 */
const PAPER_KEY = 'comic-studio:paper';

const TICK_TEXT = 'Words you can change inside the bubbles — best in Word on a computer';

const HINT_TEXT = 'A file a grown-up can open in Word, Google Docs or Pages. '
  + 'The pictures look exactly like your comic, and all the words are at the end, ready to change.';

/** Create a small element with an optional class and text. @returns {HTMLElement} */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @returns {HTMLButtonElement} */
function button(label, className) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  return b;
}

/** Let the browser paint, so "Making page 3 of 12…" is readable. */
function breathe() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** The remembered paper size, or A4. Storage errors are ignored. */
function readPaper() {
  try {
    const saved = window.localStorage.getItem(PAPER_KEY);
    if (saved === 'a4' || saved === 'letter') return saved;
  } catch {
    // Private mode with storage turned off: A4 is fine.
  }
  return 'a4';
}

/** @param {'a4' | 'letter'} paper */
function savePaper(paper) {
  try {
    window.localStorage.setItem(PAPER_KEY, paper);
  } catch {
    // Not being able to remember the choice is not worth a message.
  }
}

/**
 * "Making page 3 of 12…", in Save PDF's words.
 *
 * ./writer.js counts its pages the way its renderPage(index) does, from zero:
 * the first page it draws is index 0 and is page 1 to a child. The label is
 * clamped to the comic's own pages, so a writer that says 0 or says the total
 * never shows "page 0" or "page 13 of 12".
 * @param {number} done the page the writer is on, counted from zero
 * @param {number} total how many pages the comic has
 * @returns {string}
 */
function progressLine(done, total) {
  const page = Math.min(total, Math.max(1, Math.floor(Number(done)) + 1 || 1));
  return `Making page ${page} of ${total}…`;
}

/**
 * Draw one page as a JPEG, through the same code as every other export, at the
 * same scale and quality Save PDF uses (../pdf/index.js, SCALE and QUALITY).
 * @param {object} comic @param {object} page @param {object | null} assets
 * @returns {Promise<Blob>}
 */
function renderPageJpeg(comic, page, assets) {
  return renderPageBlob(comic, page, { scale: SCALE, assets, format: 'jpeg', quality: QUALITY });
}

// ---------------------------------------------------------------------------
// "📝 Save Word": the paper, the tick box, one download.
// ---------------------------------------------------------------------------

/** @type {null | (() => void)} */
let closeOpenDialog = null;

/**
 * Open the paper-and-download dialog. Clicking the tool again closes it.
 * @param {import('../../core/editor.js').Editor} editor
 */
function openWordDialog(editor) {
  if (closeOpenDialog) {
    closeOpenDialog();
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'pdf-dialog';
  dialog.setAttribute('aria-label', 'Save as Word');

  const heading = el('h2', 'pdf-dialog-title', '📝 Save as Word');
  const paperLabel = el('p', 'pdf-label', 'Paper size');
  const row = el('div', 'pdf-paper-row');
  const a4Btn = button('A4', 'pdf-paper');
  const letterBtn = button('Letter', 'pdf-paper');
  const tick = el('label', 'docx-tick');
  const tickBox = document.createElement('input');
  tickBox.type = 'checkbox';
  tickBox.className = 'docx-tick-box';
  // Off by default: picture and script is the safe file, the boxes are the
  // extra (and only Word on a computer keeps them where they were put).
  tickBox.checked = false;
  tick.append(tickBox, el('span', '', TICK_TEXT));
  const hint = el('p', 'pdf-label', HINT_TEXT);
  const makeBtn = button('Make the Word file', 'pdf-action');
  const cancelBtn = button('Cancel', 'pdf-close');
  const status = el('p', 'pdf-status', '');
  status.setAttribute('aria-live', 'polite');
  row.append(a4Btn, letterBtn);
  dialog.append(heading, paperLabel, row, tick, hint, makeBtn, cancelBtn, status);

  /** @type {'a4' | 'letter'} */
  let paper = readPaper();
  /** Set when the dialog is closed: nothing is downloaded after it. */
  let cancelled = false;
  /** The build in progress, so Cancel can stop it. @type {AbortController | null} */
  let building = null;

  const showPaper = () => {
    a4Btn.setAttribute('aria-pressed', paper === 'a4' ? 'true' : 'false');
    letterBtn.setAttribute('aria-pressed', paper === 'letter' ? 'true' : 'false');
    a4Btn.setAttribute('aria-label', 'A4 paper, 210 by 297 millimetres');
    letterBtn.setAttribute('aria-label', 'Letter paper, 8.5 by 11 inches');
  };
  showPaper();

  /** @param {boolean} busy */
  const setBusy = (busy) => {
    a4Btn.disabled = busy;
    letterBtn.disabled = busy;
    tickBox.disabled = busy;
    makeBtn.disabled = busy;
    // Stop stays usable: it stops the build after the page it is on, so on a
    // phone it says what it does while the pages are being drawn.
    cancelBtn.textContent = busy ? '✖ Stop' : 'Cancel';
  };
  /** @param {string} text @param {string} [kind] */
  const show = (text, kind = '') => {
    status.textContent = text;
    status.dataset.kind = kind;
  };

  /** @param {'a4' | 'letter'} next */
  const choose = (next) => {
    paper = next;
    savePaper(paper);
    showPaper();
  };
  a4Btn.addEventListener('click', () => choose('a4'));
  letterBtn.addEventListener('click', () => choose('letter'));

  const close = () => {
    cancelled = true;
    if (building) building.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
    closeOpenDialog = null;
  };
  closeOpenDialog = close;
  cancelBtn.addEventListener('click', close);
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });

  makeBtn.addEventListener('click', async () => {
    if (makeBtn.disabled) return;
    cancelled = false;
    const stopping = new AbortController();
    building = stopping;
    setBusy(true);
    try {
      // Read the comic every time: it is never kept as a copy.
      const comic = editor.comic;
      const pages = comic.pages;
      const total = pages.length;
      if (!total) {
        show('This comic has no pages yet.', 'error');
        return;
      }

      // Loaded here, inside the click, and never at the top of the file: a
      // child who only draws never downloads the .docx writer, and the app's
      // main chunk never carries it.
      const { buildDocx } = await import('./writer.js');
      // The overlay is a second worker's piece, and only when it is wanted:
      // with the tick box off, no box is made and the file is the plain one.
      const overlay = tickBox.checked ? (await import('./overlay.js')).makeOverlay(comic) : null;

      /** One page, at the same size and quality as Save PDF's. */
      const renderPage = async (index) => {
        // Let the browser paint the new "Making page 3 of 12…" first.
        await breathe();
        return renderPageJpeg(comic, pages[index], editor.assets);
      };

      const file = await buildDocx(comic, {
        renderPage,
        paper,
        onProgress: (done) => show(progressLine(done, total)),
        signal: stopping.signal,
        overlay,
      });

      // Stop was pressed while the last page was being written: the child
      // asked for nothing, so nothing is downloaded or offered.
      if (cancelled) return;

      // A phone gets a fresh "Share or save" tap; everywhere else the file is
      // downloaded at once, exactly as Save PDF does.
      const offer = offerFile(file, `${safeName(comic.title)}.docx`, {
        title: comic.title,
        say: show,
      });
      show(offer
        ? 'Your Word file is ready. Tap “Share or save”.'
        : `Saved ✓ ${total} ${total === 1 ? 'page is' : 'pages are'} in your downloads.`);
    } catch (error) {
      // A stopped build rejects, and a child who pressed Stop asked for no
      // message about it.
      if (cancelled) return;
      console.error(error);
      show('Sorry, the Word file did not work. Try again?', 'error');
    } finally {
      building = null;
      setBusy(false);
    }
  });

  document.body.append(dialog);
  dialog.showModal();
  makeBtn.focus();
}

// ---------------------------------------------------------------------------
// The tool
// ---------------------------------------------------------------------------

// Right after "📄 Save PDF" (order 52) and before "🖨️ Print" (order 54): the
// two ways of keeping a whole comic sit together, and no other tool moves.
registry.register({
  id: 'export-docx',
  label: 'Save Word',
  icon: '📝',
  group: 'page',
  order: 53,
  oneShot: true,
  activate: (editor) => openWordDialog(editor),
});

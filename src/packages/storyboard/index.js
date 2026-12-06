/**
 * Storyboard tool (plan B2 point 4, item C2, milestone M3).
 *
 * The child types the story beats and the dialogue, and this tool lays out
 * the pages, panels, captions, bubbles and characters. The draft is kept per
 * comic in localStorage, so closing the dialog loses nothing.
 *
 * The maths lives in ./plan.js and the page building in ./build.js; this file
 * is only the <dialog> and its buttons. Every change to the comic goes through
 * editor.stack.execute(), inside one transaction, so undo works.
 */
import { registry } from '../../core/registry.js';
import { makeStoryboardPages } from './build.js';
import {
  DEFAULT_PANELS_PER_PAGE,
  MAX_BEATS,
  MAX_LINES_PER_BEAT,
  MAX_WHAT,
  PANEL_COUNTS,
  formatLines,
  normaliseBoard,
  newBeat,
  pageCount,
  parseLines,
  spokenLineCount,
  summaryText,
} from './plan.js';

const STYLE_ID = 'storyboard-style';
/** The draft of one comic, so two comics never share a storyboard. */
const DRAFT_PREFIX = 'comic-studio:storyboard:';

/** @type {null | { open: () => void, close: () => void, destroy: () => void }} */
let ui = null;
/** Warn about a full or blocked localStorage only once, not on every keystroke. */
let storageWarned = false;
const STORAGE_WARNING = 'This browser will not keep the storyboard after you close it. Make the pages before you leave. 💾';

const CSS = `
.storyboard-dialog {
  width: min(880px, 94vw);
  max-width: 94vw;
  max-height: 90vh;
  padding: 0;
  border: 4px solid #222222;
  border-radius: 24px;
  background: #fffdf5;
  color: #141414;
  font-family: system-ui, sans-serif;
  font-size: 18px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.35);
}
.storyboard-dialog[open] { display: flex; flex-direction: column; }
.storyboard-dialog::backdrop { background: rgba(20, 20, 30, 0.55); }
.storyboard-head { padding: 18px 24px 4px; }
.storyboard-title { margin: 0; font-size: 28px; line-height: 1.2; }
.storyboard-hint { margin: 6px 0 0; font-size: 18px; color: #444444; }
.storyboard-count {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  padding: 14px 24px 6px;
}
.storyboard-count-label { font-weight: 700; margin-right: 4px; }
.storyboard-toggle {
  min-width: 68px;
  min-height: 54px;
  font: 700 24px/1 system-ui, sans-serif;
  color: #141414;
  background: #f2f2f2;
  border: 3px solid #222222;
  border-radius: 14px;
  cursor: pointer;
}
.storyboard-toggle[aria-pressed='true'] { background: #ffd23f; color: #1d1d1d; border-width: 4px; }
.storyboard-list {
  flex: 1 1 auto;
  min-height: 120px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 10px 24px 4px;
  overscroll-behavior: contain;
}
.storyboard-empty { margin: 4px 0; color: #555555; }
.storyboard-warn { margin: 2px 0 0; font-weight: 700; color: #8a4b00; }
.storyboard-warn[hidden] { display: none; }
.storyboard-beat {
  border: 3px solid #9aa7b4;
  border-radius: 18px;
  padding: 10px 12px 12px;
  background: #ffffff;
}
.storyboard-beat-head { display: flex; align-items: center; gap: 8px; }
.storyboard-num {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 999px;
  background: #e8f1ff;
  font-weight: 800;
  font-size: 20px;
}
.storyboard-beat-head .storyboard-icon-btn:first-of-type { margin-left: auto; }
.storyboard-label { display: block; margin: 10px 0 4px; font-weight: 700; }
.storyboard-field {
  display: block;
  width: 100%;
  box-sizing: border-box;
  min-height: 62px;
  padding: 10px 12px;
  font: 18px/1.4 system-ui, sans-serif;
  color: #141414;
  background: #fbfbff;
  border: 2px solid #333333;
  border-radius: 12px;
  resize: vertical;
}
.storyboard-field:focus { outline: 3px solid #2f6bd8; outline-offset: 1px; }
.storyboard-icon-btn {
  min-width: 50px;
  min-height: 50px;
  font: 20px/1 system-ui, sans-serif;
  background: #f2f2f2;
  border: 2px solid #222222;
  border-radius: 12px;
  cursor: pointer;
}
.storyboard-icon-btn:disabled { opacity: 0.35; cursor: default; }
.storyboard-icon-btn:hover:enabled { background: #e6f0ff; }
.storyboard-add {
  min-height: 54px;
  margin: 4px 24px 8px;
  padding: 0 18px;
  font: 700 18px/1 system-ui, sans-serif;
  color: #141414;
  background: #d9f2dc;
  border: 3px solid #222222;
  border-radius: 14px;
  cursor: pointer;
}
.storyboard-add:disabled { opacity: 0.4; cursor: default; }
.storyboard-msg { min-height: 26px; margin: 0; padding: 0 24px; font-weight: 700; color: #b00020; }
.storyboard-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  justify-content: flex-end;
  padding: 10px 24px 18px;
  border-top: 3px solid #e4e4e4;
}
.storyboard-summary { margin-right: auto; font-weight: 700; }
.storyboard-primary, .storyboard-secondary {
  min-height: 54px;
  padding: 0 20px;
  font: 700 18px/1 system-ui, sans-serif;
  border: 3px solid #222222;
  border-radius: 14px;
  cursor: pointer;
}
.storyboard-primary { background: #2f8f46; color: #ffffff; }
.storyboard-secondary { background: #f2f2f2; color: #141414; }
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

function removeStyle() {
  const style = document.getElementById(STYLE_ID);
  if (style) style.remove();
}

/** @param {string} tag @param {string} className @param {string} [text] */
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @param {string} text @param {string} label */
function iconButton(text, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'storyboard-icon-btn';
  button.textContent = text;
  button.title = label;
  button.setAttribute('aria-label', label);
  return button;
}

/**
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ open: () => void, close: () => void, destroy: () => void }}
 */
function createUI(editor) {
  /** @type {import('./plan.js').Storyboard} */
  let board = { panelsPerPage: DEFAULT_PANELS_PER_PAGE, beats: [] };
  /** The comic this board belongs to, so two comics never mix drafts. */
  let boardComicId = null;
  /** False after a save failed: the board in memory is then newer than storage. */
  let saved = true;

  const dialog = document.createElement('dialog');
  dialog.className = 'storyboard-dialog';
  dialog.setAttribute('aria-label', 'Storyboard');

  const head = element('div', 'storyboard-head');
  head.append(element('h2', 'storyboard-title', '📋 Storyboard'));
  head.append(element('p', 'storyboard-hint', 'Type what happens in each panel. The app draws the pages, bubbles and people.'));

  const countRow = element('div', 'storyboard-count');
  countRow.setAttribute('role', 'group');
  countRow.setAttribute('aria-label', 'Panels on each page');
  countRow.append(element('span', 'storyboard-count-label', 'Panels on each page'));
  /** @type {HTMLButtonElement[]} */
  const toggles = [];
  for (const count of PANEL_COUNTS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'storyboard-toggle';
    button.textContent = String(count);
    button.dataset.count = String(count);
    button.setAttribute('aria-label', `${count} ${count === 1 ? 'panel' : 'panels'} on each page`);
    button.addEventListener('click', () => {
      board.panelsPerPage = count;
      commit();
    });
    toggles.push(button);
    countRow.append(button);
  }

  const list = element('div', 'storyboard-list');

  const addButton = document.createElement('button');
  addButton.type = 'button';
  addButton.className = 'storyboard-add';
  addButton.textContent = '➕ Add a beat';
  addButton.addEventListener('click', () => {
    if (board.beats.length >= MAX_BEATS) return;
    board.beats.push(newBeat());
    commitAndRender();
    const fields = list.querySelectorAll('.storyboard-field');
    const last = fields[fields.length - 1];
    if (last && typeof last.focus === 'function') last.focus();
  });

  const message = element('p', 'storyboard-msg', '');
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');

  const foot = element('div', 'storyboard-foot');
  const summary = element('span', 'storyboard-summary', '');
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'storyboard-secondary';
  closeButton.textContent = 'Close';
  closeButton.addEventListener('click', () => close());
  const makeButton = document.createElement('button');
  makeButton.type = 'button';
  makeButton.className = 'storyboard-primary';
  makeButton.textContent = '📄 Make pages';
  makeButton.addEventListener('click', () => makePages());
  foot.append(summary, closeButton, makeButton);

  dialog.append(head, countRow, list, addButton, message, foot);

  function save() {
    if (boardComicId !== editor.comic.id) return;
    try {
      window.localStorage.setItem(`${DRAFT_PREFIX}${boardComicId}`, JSON.stringify({
        panelsPerPage: board.panelsPerPage,
        beats: board.beats,
      }));
      saved = true;
    } catch (error) {
      saved = false;
      // localStorage can be full or blocked in private windows; the tool still works.
      if (!storageWarned) {
        storageWarned = true;
        console.warn('The storyboard draft could not be saved.', error);
        message.textContent = STORAGE_WARNING;
      }
    }
  }

  function load() {
    try {
      const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${editor.comic.id}`);
      if (!raw) return null;
      return normaliseBoard(JSON.parse(raw));
    } catch (error) {
      console.warn('The storyboard draft could not be read.', error);
      return null;
    }
  }

  function refresh() {
    summary.textContent = summaryText(board);
    for (const toggle of toggles) {
      const on = Number(toggle.dataset.count) === board.panelsPerPage;
      toggle.setAttribute('aria-pressed', String(on));
    }
    addButton.disabled = board.beats.length >= MAX_BEATS;
  }

  /** Every edit: remember it, and tell the child how big the story is. */
  function commit() {
    save();
    refresh();
  }

  /** Structure changed (a beat added, removed or moved): rebuild the cards. */
  function commitAndRender() {
    save();
    render();
  }

  /** @param {import('./plan.js').Beat} beat @param {number} index */
  function beatCard(beat, index) {
    const card = element('div', 'storyboard-beat');
    card.dataset.beat = beat.id;
    const headRow = element('div', 'storyboard-beat-head');
    headRow.append(element('span', 'storyboard-num', String(index + 1)));

    const up = iconButton('⬆️', 'Move this beat up');
    up.disabled = index === 0;
    up.addEventListener('click', () => {
      if (index === 0) return;
      const [moved] = board.beats.splice(index, 1);
      board.beats.splice(index - 1, 0, moved);
      commitAndRender();
    });

    const down = iconButton('⬇️', 'Move this beat down');
    down.disabled = index === board.beats.length - 1;
    down.addEventListener('click', () => {
      if (index >= board.beats.length - 1) return;
      const [moved] = board.beats.splice(index, 1);
      board.beats.splice(index + 1, 0, moved);
      commitAndRender();
    });

    const remove = iconButton('🗑️', 'Remove this beat');
    remove.addEventListener('click', () => {
      board.beats.splice(index, 1);
      commitAndRender();
    });
    headRow.append(up, down, remove);

    const whatId = `storyboard-what-${beat.id}`;
    const whatLabel = element('label', 'storyboard-label', `What happens? (up to ${MAX_WHAT} letters)`);
    whatLabel.htmlFor = whatId;
    const what = document.createElement('textarea');
    what.id = whatId;
    what.className = 'storyboard-field';
    what.rows = 2;
    // A short caption keeps big, readable letters in the panel.
    what.maxLength = MAX_WHAT;
    what.value = beat.what;
    what.setAttribute('placeholder', 'Mikey finds a treasure map');
    what.addEventListener('input', () => {
      beat.what = what.value;
      save();
      summary.textContent = summaryText(board);
    });

    const linesId = `storyboard-lines-${beat.id}`;
    const linesLabel = element('label', 'storyboard-label', 'Who says what?');
    linesLabel.htmlFor = linesId;
    const lines = document.createElement('textarea');
    lines.id = linesId;
    lines.className = 'storyboard-field';
    lines.rows = 3;
    lines.value = typeof beat.text === 'string' ? beat.text : formatLines(beat.lines);
    lines.setAttribute('placeholder', 'JJ: Look, a map!');
    const tooMany = element('p', 'storyboard-warn', `Only ${MAX_LINES_PER_BEAT} lines fit in one panel. ✂️`);
    tooMany.hidden = spokenLineCount(lines.value) <= MAX_LINES_PER_BEAT;
    lines.addEventListener('input', () => {
      beat.text = lines.value;
      beat.lines = parseLines(lines.value);
      tooMany.hidden = spokenLineCount(lines.value) <= MAX_LINES_PER_BEAT;
      save();
      summary.textContent = summaryText(board);
    });

    card.append(headRow, whatLabel, what, linesLabel, lines, tooMany);
    return card;
  }

  function render() {
    list.textContent = '';
    board.beats.forEach((beat, index) => list.append(beatCard(beat, index)));
    if (board.beats.length === 0) {
      list.append(element('p', 'storyboard-empty', 'No beats yet. Press “➕ Add a beat” to start.'));
    }
    refresh();
  }

  function makePages() {
    if (pageCount(board) === 0) {
      message.textContent = 'Write a beat first, then press “📄 Make pages”. ✍️';
      return;
    }
    message.textContent = '';
    let created;
    try {
      created = makeStoryboardPages(editor, board);
    } catch (error) {
      message.textContent = error && error.message ? error.message : 'The pages could not be made.';
      return;
    }
    if (created.length > 0) editor.setCurrentPage(created[0]);
    // The story is on the pages now, so the next storyboard starts fresh.
    try {
      window.localStorage.removeItem(`${DRAFT_PREFIX}${editor.comic.id}`);
    } catch {
      // Nothing to clear when storage is blocked.
    }
    close();
    const made = created.length;
    document.dispatchEvent(new CustomEvent('app-message', { detail: `Pages made! ✔ ${made} new ${made === 1 ? 'page' : 'pages'}. Press ↩️ Undo to take them away.` }));
  }

  function open() {
    // When storage failed, the board still in memory is the newest copy.
    const keep = !saved && boardComicId === editor.comic.id;
    const draft = keep ? board : load();
    boardComicId = editor.comic.id;
    board = draft || { panelsPerPage: DEFAULT_PANELS_PER_PAGE, beats: [newBeat(), newBeat(), newBeat()] };
    message.textContent = storageWarned ? STORAGE_WARNING : '';
    render();
    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    const first = list.querySelector('.storyboard-field');
    if (first && typeof first.focus === 'function') first.focus();
  }

  function close() {
    if (dialog.open && typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  document.body.append(dialog);

  // Another comic was opened: this board belongs to the old one, so close
  // the dialog (its draft is already saved under the old comic's name).
  const stopWatching = editor.on('comic', () => {
    if (boardComicId !== null && boardComicId !== editor.comic.id) close();
  });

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

registry.register({
  id: 'storyboard',
  label: 'Storyboard',
  icon: '📋',
  group: 'page',
  order: 5,
  oneShot: true,
  activate() {
    if (ui) ui.open();
  },
});

/**
 * Build the dialog once and hand back a clean-up function.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void}
 */
export function setup(editor) {
  injectStyle();
  ui = createUI(editor);
  return () => {
    if (ui) {
      ui.destroy();
      ui = null;
    }
    removeStyle();
  };
}

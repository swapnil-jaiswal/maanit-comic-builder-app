/**
 * "🕘 Use again" (piece B3-ui, shortcut #6): a popover of the last pictures the
 * comic took in, so the hero can go back on a panel without walking through
 * 🧺 My stuff again.
 *
 * The list itself is recent.js's (a pure module, one undo step per picture);
 * this file is only the popover: a `<dialog>` laid out with the classes My stuff
 * already uses (mychars-dialog, mychars-grid, mychars-card, mychars-pick,
 * mychars-thumb), so no colour, border, shadow or stylesheet rule is new.
 *
 * It is NEVER on screen by itself — plan F6: an always-visible strip would
 * change what laptop-same screenshots show — so it opens on the key 'u', from
 * the pose bar's "🕘 Use again" button and from the paste card's, and closes on
 * a picture, ✖️ Close or Esc.
 *
 * A picture that is no longer here (a character taken out of the comic, a
 * picture off its shelf, one whose pose picture was swept) is never listed:
 * recent.js simply does not find it. Nothing in the bin comes back.
 */
import { rememberedPanel } from '../images/paste.js';
import { cropToCover } from '../images/cropCover.js';
import { KIND_LABELS } from '../images/smartImport.js';
import { ensureMycharsStyles } from './index.js';
import { placeBackgroundOnFrame } from './save.js';
import { recentItems, useRecent } from './recent.js';

/** The words the popover uses. */
export const TRAY_TITLE = '🕘 Use again';
export const EMPTY_TEXT = 'Nothing yet. Paste a picture first! 📋';
export const GONE_TEXT = 'That picture is not here any more.';

/** Elements that own every key: a field the child is typing in. */
const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** The editor the tray works for: set by setupRecentTray(), so the key and the
 * paste card's button need no argument. */
let home = null;

/** The dialog while it shows, or null. */
let showing = null;

/** Thumbnail object URLs this popover is showing, freed when it closes. */
const shown = new Set();

/**
 * What a card says: the picture's own name, or the kind word when a shelf
 * picture was kept without one (recent.js never invents a name).
 * @param {{ kind: string, label: string }} item
 * @returns {string}
 */
function nameOf(item) {
  if (item.label) return item.label;
  return KIND_LABELS[item.kind] || item.kind;
}

/**
 * Where a picture from the tray lands: in the panel the child was working in
 * (the selected picture's panel, else the panel last used), as engine A0 reads
 * it. Read when the tray opens, so a picture is put where the child was
 * looking, not where the focus went afterwards.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ selected: object[], rememberedId: string | null }}
 */
function whereNow(editor) {
  const objects = editor.currentPage ? editor.currentPage.objects : [];
  const selected = editor.selection.map((id) => objects.find((o) => o.id === id)).filter(Boolean);
  return { selected, rememberedId: rememberedPanel(editor.currentPageId) };
}

/** Take the popover away and free the thumbnails it was showing. */
function closeTray() {
  if (!showing) return;
  const { dialog, editor } = showing;
  showing = null;
  if (editor.assets) for (const hash of shown) editor.assets.release(hash);
  shown.clear();
  if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  dialog.remove();
}

/**
 * One picture, drawn as the card My stuff draws: the whole card is the button.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ kind: string, label: string, thumbHash: string }} item
 * @param {() => void} onUse
 * @returns {HTMLDivElement}
 */
function cardFor(editor, item, onUse) {
  const card = document.createElement('div');
  card.className = 'mychars-card';
  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'mychars-btn mychars-pick';
  pick.setAttribute('aria-label', `Put ${nameOf(item)} on the page again`);
  const img = document.createElement('img');
  img.className = 'mychars-thumb';
  img.alt = '';
  const name = document.createElement('span');
  name.className = 'mychars-name';
  name.textContent = nameOf(item);
  pick.append(img, name);
  if (item.thumbHash && editor.assets) {
    editor.assets.url(item.thumbHash).then((url) => {
      if (!url) return;
      if (showing && showing.dialog.contains(card)) {
        shown.add(item.thumbHash);
        img.src = url;
        return;
      }
      // The popover closed while the picture was still loading: free it again.
      editor.assets.release(item.thumbHash);
    }).catch((e) => console.warn('Could not show a picture thumbnail:', e));
  }
  pick.addEventListener('click', onUse);
  card.append(pick);
  return card;
}

/**
 * Open "🕘 Use again" over the page. Closes itself once a picture is put back.
 * @param {import('../../core/editor.js').Editor} [editor] the comic to read;
 *        the one setupRecentTray() was given when omitted
 * @returns {HTMLDialogElement | null} the dialog, or null when there is no editor
 */
export function openRecentTray(editor = null) {
  const target = editor || home;
  if (!target) return null;
  home = target;
  closeTray();
  // The tray is drawn in My stuff's own classes: ask for that stylesheet first,
  // so it looks like My stuff even when 🧺 My stuff was never opened in this
  // session (piece B3-ui). The rules are My stuff's own; nothing here is new.
  ensureMycharsStyles();

  const dialog = document.createElement('dialog');
  dialog.className = 'mychars-dialog';
  dialog.setAttribute('aria-label', TRAY_TITLE);

  const head = document.createElement('div');
  head.className = 'mychars-head';
  const title = document.createElement('h2');
  title.className = 'mychars-title';
  title.textContent = TRAY_TITLE;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'mychars-btn';
  close.textContent = '✖️ Close';
  close.addEventListener('click', () => closeTray());
  head.append(title, close);

  const message = document.createElement('p');
  message.className = 'mychars-message';
  message.setAttribute('role', 'status');

  const body = document.createElement('div');
  body.className = 'mychars-body';

  dialog.append(head, message, body);
  document.body.append(dialog);
  showing = { dialog, editor: target };
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeTray();
  });

  const where = whereNow(target);
  const comic = target.comic;
  const pageId = target.currentPageId;

  /** Put one picture back, in one undo step, and say so if it is gone. */
  const use = async (item) => {
    // The picture can have left the comic since the list was drawn: checked
    // just before it is placed, never on the strength of the drawn row.
    const stopped = () => !showing || showing.dialog !== dialog
      || target.comic !== comic || target.currentPageId !== pageId;
    try {
      if (item.kind === 'background') {
        // A background is cut to the panel's shape first, exactly as "➕ Put
        // on page" does it in My stuff: one shared crop-and-store path.
        const object = await placeBackgroundOnFrame(target, item.hash, where, {
          crop: cropToCover,
          isStale: stopped,
        });
        if (!object) return; // the comic or the page changed under it
      } else {
        useRecent(target, item, where);
      }
    } catch (e) {
      console.warn('Could not use that picture again:', e);
      message.textContent = (e && e.message) || GONE_TEXT;
      fill(); // it is not here any more: show what is
      return;
    }
    closeTray();
  };

  /** Draw the list: a card per picture, or the line a fresh comic gets. */
  function fill() {
    body.textContent = '';
    const items = recentItems(target.comic);
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'mychars-empty';
      empty.textContent = EMPTY_TEXT;
      body.append(empty);
      return;
    }
    const grid = document.createElement('div');
    grid.className = 'mychars-grid';
    for (const item of items) grid.append(cardFor(target, item, () => use(item)));
    body.append(grid);
  }

  fill();
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
  return dialog;
}

/**
 * The key 'u' opens "🕘 Use again" (its one line in src/main.js). A field being
 * typed in, an open dialog or a browser shortcut keeps the key, as it does for
 * Page Up and Page Down (src/ui/pageKeys.js).
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} call to undo the setup
 */
export function setupRecentTray(editor) {
  home = editor;

  /** @param {KeyboardEvent} event */
  function onKeyDown(event) {
    if (event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.key || '').toLowerCase() !== 'u') return;
    if (event.target instanceof Element && event.target.closest(TYPING)) return;
    if (document.querySelector('dialog[open]')) return; // keys belong to the open dialog
    // A popover that is on screen keeps its keys too, as the pose bar's own
    // ']' and digit guards decide it (mychars/index.js).
    if ([...document.querySelectorAll('[role="dialog"]')]
      .some((node) => !node.hidden && node.getClientRects().length > 0)) return;
    event.preventDefault();
    openRecentTray(editor);
  }

  document.addEventListener('keydown', onKeyDown);
  return () => {
    document.removeEventListener('keydown', onKeyDown);
    closeTray();
    if (home === editor) home = null;
  };
}

/**
 * Save and open buttons, the "keep working?" prompt and save reminders.
 */
import { createComic } from '../format/comic.js';
import { nextEpisodeComic } from '../packages/export/episode.js';
import { createShapeChooser } from '../packages/shapes/chooser.js';
import { writeComicFile, readComicFile, comicFileName } from './comicFile.js';
import { autoSave, prepareImport, renameComic, MAX_TITLE_CHARS } from './projects.js';
import { keepCopy } from './backup.js';
import { setupDrive } from './drive/ui.js';

const REMINDER_MS = 20 * 60 * 1000;

/**
 * The hidden file input and its listeners are made when this module loads, not
 * when setupSaving finishes, so a child who clicks "📂 Open file" on the first
 * second the page is up still gets the file chooser (fix 8). The chosen file is
 * held until setupSaving has the store and the saver.
 * @type {{ editor: import('../core/editor.js').Editor, store: import('./projects.js').ComicStore, saver: { flush: () => Promise<void> }, say: (msg: string, options?: { sticky?: boolean }) => void } | null}
 */
let savers = null;
/** @type {(value: NonNullable<typeof savers>) => void} */
let announceSavers = () => {};
const saversReady = new Promise((resolve) => {
  announceSavers = resolve;
});

const openInput = document.createElement('input');
openInput.type = 'file';
openInput.accept = '.comic,application/zip';
openInput.hidden = true;
document.body.append(openInput);

/** @type {HTMLButtonElement | null} */
const openButton = /** @type {HTMLButtonElement | null} */ (document.getElementById('open-file'));
if (openButton) openButton.addEventListener('click', () => openInput.click());

openInput.addEventListener('change', async () => {
  const file = openInput.files && openInput.files[0];
  openInput.value = '';
  if (!file) return;
  const ready = await saversReady;
  try {
    await ready.saver.flush();
    const { comic, copied } = await prepareImport(await readComicFile(file, ready.editor.assets), ready.store);
    ready.editor.loadComic(comic);
    await ready.store.save(comic);
    ready.say(copied ? 'This file is older than the comic saved here, so it was opened as a copy. Nothing was lost.' : '');
  } catch (e) {
    ready.say(e.message, { sticky: true });
  }
});

/**
 * @param {import('../core/editor.js').Editor} editor
 * @param {import('./projects.js').ComicStore} store
 * @param {{ say: (msg: string, options?: { sticky?: boolean }) => void }} ui
 */
export async function setupSaving(editor, store, { say }) {
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => false);
  }

  // The Change shape dialog asks for a kept copy through this slot before it
  // touches a page (plan C10). This is the only place that has the store and
  // the editor at once, so the service is handed in here; the shapes package
  // never imports this file (piece 13 makes the copy).
  //
  // discardBackup takes back a kept copy whose conversion did not happen, and
  // saveNow writes the converted comic straight away instead of a second from
  // now, so neither a stray copy nor a stale one is left behind (review fixes
  // 2 and 3).
  /** @type {{ flush: () => Promise<void> } | null} */
  let saver = null;
  editor.services = Object.assign(/** @type {object} */ (editor.services || {}), {
    backup: (comic = editor.comic) => keepCopy(store, comic),
    discardBackup: (id) => store.delete(id),
    saveNow: () => (saver ? saver.flush() : Promise.resolve()),
  });

  await offerRecovery(editor, store, say);

  const savedLabel = /** @type {HTMLElement} */ (document.getElementById('saved'));
  saver = autoSave(editor, store, {
    onSaved: () => { savedLabel.textContent = 'Saved ✓'; },
    onError: (e) => {
      console.error(e);
      say('Your comic could not be saved in this browser. Please use "Save file" now.', { sticky: true });
    },
  });
  editor.on('change', () => { savedLabel.textContent = 'Saving…'; });
  window.addEventListener('pagehide', () => { saver.flush(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saver.flush();
  });
  // An early Open click is waiting on this: now the store and saver are here.
  savers = { editor, store, saver, say };
  announceSavers(savers);

  // Download a .comic file.
  const saveBtn = /** @type {HTMLButtonElement} */ (document.getElementById('save-file'));
  let lastDownload = Date.now();
  saveBtn.addEventListener('click', async () => {
    try {
      await saver.flush();
      const blob = await writeComicFile(editor.comic, editor.assets);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = comicFileName(editor.comic);
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      lastDownload = Date.now();
      say('');
    } catch (e) {
      say(e.message, { sticky: true });
    }
  });

  // Open a .comic file. The input and its listeners live at module level (see
  // the top of this file), so they work from the first moment the page is up.

  const drive = setupMyComics(editor, store, saver, say);

  // Remind about a backup file before switching laptops (plan B3).
  setInterval(() => {
    if (editor.stack.canUndo && Date.now() - lastDownload > REMINDER_MS) {
      say(drive.connected()
        ? 'Tip: open "📚 My comics" and press "☁️ Save to Drive" to keep a copy.'
        : 'Tip: press "💾 Save file" to keep a copy, for example before you switch laptops.');
      lastDownload = Date.now();
    }
  }, 60 * 1000);

  return saver;
}

const RECENT_SHOWN = 5;

/**
 * The shape chooser inside a dialog, made the first time it is asked for and
 * put in front of `before`. One chooser per dialog: opening My comics again
 * reuses it (reset to Tall), so the cards never pile up.
 * @type {WeakMap<HTMLElement, ReturnType<typeof createShapeChooser>>}
 */
const choosers = new WeakMap();

/**
 * @param {HTMLElement} dialog
 * @param {Element | null} before  the node the chooser goes in front of
 * @param {{ onCancel?: () => void }} [options]
 * @returns {ReturnType<typeof createShapeChooser>}
 */
function chooserIn(dialog, before, options = {}) {
  const found = choosers.get(dialog);
  if (found) return found;
  const chooser = createShapeChooser(options);
  if (before && before.parentNode) before.parentNode.insertBefore(chooser.element, before);
  else dialog.append(chooser.element);
  choosers.set(dialog, chooser);
  return chooser;
}

/**
 * The little bit of layout the saved-comic rows need: the comic's own button
 * takes the width it can, and ✏️ Rename sits at the right of its row. It is
 * added once, the same way the shape chooser adds its own look.
 */
const ROW_STYLE_ID = 'comic-row-style';
function addRowStyle() {
  if (document.getElementById(ROW_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = ROW_STYLE_ID;
  style.textContent = `
.comic-row { display: flex; align-items: stretch; gap: 0.4rem; }
.comic-row > .comic-open, .comic-row > .comic-now { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.comic-row > .comic-now { align-self: center; font-weight: bold; text-align: left; }
.comic-row > .comic-rename { flex: 0 0 auto; }
`;
  document.head.append(style);
}

/** @type {HTMLDialogElement | null} */
let renameDialogEl = null;

/**
 * The "✏️ Rename" question, made the first time it is asked for. It is a small
 * dialog of the app's own, never the browser's window.prompt, and it opens on
 * top of My comics so the child never loses the list.
 * @returns {HTMLDialogElement}
 */
function renameDialog() {
  if (renameDialogEl) return renameDialogEl;
  const dialog = document.createElement('dialog');
  dialog.id = 'rename-dialog';
  dialog.className = 'words-dialog';
  dialog.setAttribute('aria-labelledby', 'rename-title');

  const form = document.createElement('form');
  form.method = 'dialog';

  const heading = document.createElement('h2');
  heading.id = 'rename-title';
  heading.className = 'comics-title';
  heading.textContent = '✏️ Rename your comic';

  const label = document.createElement('label');
  label.htmlFor = 'rename-name';
  label.textContent = 'What should it be called?';

  const input = document.createElement('input');
  input.id = 'rename-name';
  input.className = 'comics-name';
  input.maxLength = MAX_TITLE_CHARS;

  const buttons = document.createElement('div');
  buttons.className = 'dialog-buttons';

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.value = 'cancel';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', () => dialog.close('cancel'));

  // The only submit button, so Enter saves the name.
  const save = document.createElement('button');
  save.type = 'submit';
  save.value = 'save';
  save.className = 'primary';
  save.textContent = 'Save the new name';

  // An empty name is not a name: it cannot be saved.
  input.addEventListener('input', () => {
    save.disabled = input.value.trim() === '';
  });

  buttons.append(cancel, save);
  form.append(heading, label, input, buttons);
  dialog.append(form);
  document.body.append(dialog);
  renameDialogEl = dialog;
  return dialog;
}

/**
 * Ask for a comic's new name.
 * @param {string} current the name it has now
 * @returns {Promise<string | null>} what the child typed, or null for Cancel
 */
function askNewName(current) {
  const dialog = renameDialog();
  const input = /** @type {HTMLInputElement} */ (dialog.querySelector('#rename-name'));
  const save = /** @type {HTMLButtonElement} */ (dialog.querySelector('button[value="save"]'));
  input.value = String(current || '');
  save.disabled = input.value.trim() === '';
  dialog.returnValue = '';
  dialog.showModal();
  input.focus();
  input.select();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      const typed = String(input.value || '').trim();
      resolve(dialog.returnValue === 'save' && typed ? typed : null);
    }, { once: true });
  });
}

/** Ask whether to keep working on the last comic, or another recent one. */
async function offerRecovery(editor, store, say) {
  let saved;
  try {
    saved = await store.list();
  } catch (e) {
    console.error(e);
    return;
  }
  if (!saved.length) return;
  const last = saved[0];
  const dialog = /** @type {HTMLDialogElement} */ (document.getElementById('recover-dialog'));
  /** @type {HTMLElement} */
  (dialog.querySelector('[data-title]')).textContent = last.title || 'your comic';
  const list = /** @type {HTMLElement} */ (dialog.querySelector('[data-list]'));
  list.querySelectorAll('button').forEach((b) => b.remove());
  for (const other of saved.slice(1, RECENT_SHOWN)) {
    const button = document.createElement('button');
    button.value = `open:${other.id}`;
    button.textContent = `📖 ${other.title || 'Untitled comic'}`;
    list.append(button);
  }
  list.hidden = saved.length < 2;
  // A new comic is asked about its shape here too, so a child who says "start
  // a new one" meets the same three cards as from My comics.
  const chooser = chooserIn(dialog, dialog.querySelector('.dialog-buttons'));
  chooser.reset();
  dialog.showModal();
  const answer = await new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
  if (answer === 'new') {
    editor.loadComic(createComic('My comic', chooser.shape()));
    chooser.reset();
    return;
  }
  const id = answer.startsWith('open:') ? answer.slice(5) : last.id;
  try {
    const comic = await store.load(id);
    if (comic) editor.loadComic(comic);
  } catch (e) {
    console.error(e);
    say('That comic could not be opened. Starting a new one.', { sticky: true });
  }
}

/**
 * "📚 My comics": start a new comic (blank, or the next episode with the same
 * characters) or open another comic saved in this browser. The comic being
 * worked on is saved first, so nothing is lost.
 * @param {import('../core/editor.js').Editor} editor
 * @param {import('./projects.js').ComicStore} store
 * @param {{ flush: () => Promise<void> }} saver
 * @param {(msg: string, options?: { sticky?: boolean }) => void} say
 */
function setupMyComics(editor, store, saver, say) {
  const button = document.getElementById('my-comics');
  const dialog = /** @type {HTMLDialogElement | null} */ (document.getElementById('comics-dialog'));
  if (!button || !dialog) return { refresh() {}, connected: () => false };
  const nameInput = /** @type {HTMLInputElement} */ (dialog.querySelector('#new-comic-name'));
  const list = /** @type {HTMLElement} */ (dialog.querySelector('[data-list]'));

  // The shape cards sit right above the name field: the child answers both
  // questions in one place, and "✨ Start a new comic" reads both answers.
  // The label is the input's sibling, not its parent, so it is found by the
  // `for` it names. Anchoring on the input itself put the cards after Close at
  // the bottom of the dialog (piece 8).
  const nameLabel = dialog.querySelector('label[for="new-comic-name"]');
  const shapeChooser = chooserIn(dialog, nameLabel, {
    onCancel: () => dialog.close(),
  });
  addRowStyle();

  /** Save the current comic, then show another one. */
  async function switchTo(comic, message) {
    try {
      await saver.flush();
      // Keep the comic being left, even one never changed (like the sample).
      await store.save(editor.comic);
      editor.loadComic(comic);
      await store.save(comic);
      dialog.close();
      say(message);
    } catch (e) {
      console.error(e);
      say('That did not work. Please try again.', { sticky: true });
    }
  }

  const drive = setupDrive({ editor, store, saver, say, dialog, switchTo });

  /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-new]')).addEventListener('click', () => {
    const name = nameInput.value.trim().slice(0, 80) || 'My comic';
    const shape = shapeChooser.shape();
    switchTo(
      createComic(name, shape),
      `New comic "${name}" started. It has a cover page; add more pages at the bottom.`,
    );
    shapeChooser.reset();
  });

  /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-episode]')).addEventListener('click', () => {
    const next = nextEpisodeComic(editor.comic);
    switchTo(next, `"${next.title}" started with the same characters.`);
  });

  /**
   * Give one saved comic a new name. The comic is read from the store, so this
   * works for one that is not open; the comic being worked on is renamed where
   * it lives, so its own auto-save cannot put the old name back. Either way the
   * comic is saved again under the new name — the ordinary save path, which is
   * also what carries the new name to Google Drive the next time it is saved
   * there.
   * @param {{ id: string, title: string }} entry the row's comic
   * @param {HTMLElement} label the row's own text, renamed with it
   *
   * A rename that goes wrong is said out loud and stays on screen until it is
   * closed (review fix 3): the name is the child's own words, so a message
   * that fades in six seconds would leave them thinking it had worked.
   */
  async function renameSaved(entry, label) {
    const typed = await askNewName(entry.title || 'Untitled comic');
    if (typed === null) return;
    const isOpen = entry.id === editor.comic.id;
    try {
      // The comic may have been changed since the list was built: read it now,
      // unless it is the one on screen, which is already here.
      const comic = isOpen ? editor.comic : await store.load(entry.id);
      if (!comic) {
        say('That comic is not in this browser any more.', { sticky: true });
        return;
      }
      const name = await renameComic(store, comic, typed);
      if (!name) return;
      entry.title = name;
      label.textContent = isOpen ? `📖 ${name} · open now` : `📖 ${name}`;
      say(`Now called "${name}".`);
    } catch (e) {
      console.error(e);
      say('That new name could not be saved. Please try again.', { sticky: true });
    }
  }

  button.addEventListener('click', async () => {
    nameInput.value = '';
    shapeChooser.reset();
    list.querySelectorAll('.comic-row').forEach((row) => row.remove());
    let saved = [];
    try {
      await saver.flush();
      saved = await store.list();
    } catch (e) {
      console.error(e);
    }
    for (const entry of saved) {
      // The comic being worked on is listed too — otherwise it could never be
      // renamed — but it has no "open" button, because it is already open.
      const isOpen = entry.id === editor.comic.id;
      const row = document.createElement('div');
      row.className = 'comic-row';

      /** The row's own text: the open comic's name, or its "open" button. */
      /** @type {HTMLElement} */
      let label;
      if (isOpen) {
        const now = document.createElement('span');
        now.className = 'comic-now';
        now.textContent = `📖 ${entry.title || 'Untitled comic'} · open now`;
        row.append(now);
        label = now;
      } else {
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'comic-open';
        open.textContent = `📖 ${entry.title || 'Untitled comic'}`;
        open.addEventListener('click', async () => {
          try {
            const comic = await store.load(entry.id);
            if (comic) await switchTo(comic, '');
          } catch (e) {
            console.error(e);
            say('That comic could not be opened.', { sticky: true });
          }
        });
        row.append(open);
        label = open;
      }

      // ✏️ Rename asks for the new name in the app's own small dialog, then
      // saves the comic under it (projects.js renameComic). The row shows the
      // new name at once, and the list keeps its place.
      const rename = document.createElement('button');
      rename.type = 'button';
      rename.className = 'comic-rename';
      rename.textContent = '✏️ Rename';
      rename.addEventListener('click', () => renameSaved(entry, label));

      row.append(rename);
      list.append(row);
    }
    list.hidden = list.querySelectorAll('button').length === 0;
    drive.refresh();
    dialog.showModal();
    nameInput.focus();
  });

  return drive;
}

/**
 * Save and open buttons, the "keep working?" prompt and save reminders.
 */
import { createComic } from '../format/comic.js';
import { nextEpisodeComic } from '../packages/export/episode.js';
import { writeComicFile, readComicFile, comicFileName } from './comicFile.js';
import { autoSave, prepareImport } from './projects.js';
import { setupDrive } from './drive/ui.js';

const REMINDER_MS = 20 * 60 * 1000;

/**
 * The hidden file input and its listeners are made when this module loads, not
 * when setupSaving finishes, so a child who clicks "📂 Open file" on the first
 * second the page is up still gets the file chooser (fix 8). The chosen file is
 * held until setupSaving has the store and the saver.
 * @type {{ editor: import('../core/editor.js').Editor, store: import('./projects.js').ComicStore, saver: { flush: () => Promise<void> }, say: (msg: string) => void } | null}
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
    ready.say(e.message);
  }
});

/**
 * @param {import('../core/editor.js').Editor} editor
 * @param {import('./projects.js').ComicStore} store
 * @param {{ say: (msg: string) => void }} ui
 */
export async function setupSaving(editor, store, { say }) {
  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(() => false);
  }

  await offerRecovery(editor, store, say);

  const savedLabel = /** @type {HTMLElement} */ (document.getElementById('saved'));
  const saver = autoSave(editor, store, {
    onSaved: () => { savedLabel.textContent = 'Saved ✓'; },
    onError: (e) => {
      console.error(e);
      say('Your comic could not be saved in this browser. Please use "Save file" now.');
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
      say(e.message);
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
  /** @type {HTMLElement} */ (dialog.querySelector('[data-title]')).textContent = last.title || 'your comic';
  const list = /** @type {HTMLElement} */ (dialog.querySelector('[data-list]'));
  list.querySelectorAll('button').forEach((b) => b.remove());
  for (const other of saved.slice(1, RECENT_SHOWN)) {
    const button = document.createElement('button');
    button.value = `open:${other.id}`;
    button.textContent = `📖 ${other.title || 'Untitled comic'}`;
    list.append(button);
  }
  list.hidden = saved.length < 2;
  dialog.showModal();
  const answer = await new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
  if (answer === 'new') {
    editor.loadComic(createComic());
    return;
  }
  const id = answer.startsWith('open:') ? answer.slice(5) : last.id;
  try {
    const comic = await store.load(id);
    if (comic) editor.loadComic(comic);
  } catch (e) {
    console.error(e);
    say('That comic could not be opened. Starting a new one.');
  }
}

/**
 * "📚 My comics": start a new comic (blank, or the next episode with the same
 * characters) or open another comic saved in this browser. The comic being
 * worked on is saved first, so nothing is lost.
 * @param {import('../core/editor.js').Editor} editor
 * @param {import('./projects.js').ComicStore} store
 * @param {{ flush: () => Promise<void> }} saver
 * @param {(msg: string) => void} say
 */
function setupMyComics(editor, store, saver, say) {
  const button = document.getElementById('my-comics');
  const dialog = /** @type {HTMLDialogElement | null} */ (document.getElementById('comics-dialog'));
  if (!button || !dialog) return { refresh() {}, connected: () => false };
  const nameInput = /** @type {HTMLInputElement} */ (dialog.querySelector('#new-comic-name'));
  const list = /** @type {HTMLElement} */ (dialog.querySelector('[data-list]'));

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
      say('That did not work. Please try again.');
    }
  }

  const drive = setupDrive({ editor, store, saver, say, dialog, switchTo });

  /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-new]')).addEventListener('click', () => {
    const name = nameInput.value.trim().slice(0, 80) || 'My comic';
    switchTo(createComic(name), `New comic "${name}" started. It has a cover page; add more pages at the bottom.`);
  });
  /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-episode]')).addEventListener('click', () => {
    const next = nextEpisodeComic(editor.comic);
    switchTo(next, `"${next.title}" started with the same characters.`);
  });

  button.addEventListener('click', async () => {
    nameInput.value = '';
    list.querySelectorAll('button').forEach((b) => b.remove());
    let saved = [];
    try {
      await saver.flush();
      saved = await store.list();
    } catch (e) {
      console.error(e);
    }
    for (const entry of saved) {
      if (entry.id === editor.comic.id) continue;
      const open = document.createElement('button');
      open.type = 'button';
      open.textContent = `📖 ${entry.title || 'Untitled comic'}`;
      open.addEventListener('click', async () => {
        try {
          const comic = await store.load(entry.id);
          if (comic) await switchTo(comic, '');
        } catch (e) {
          console.error(e);
          say('That comic could not be opened.');
        }
      });
      list.append(open);
    }
    list.hidden = list.querySelectorAll('button').length === 0;
    drive.refresh();
    dialog.showModal();
    nameInput.focus();
  });

  return drive;
}

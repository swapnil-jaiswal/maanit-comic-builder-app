/**
 * Save and open buttons, the "keep working?" prompt and save reminders.
 */
import { createComic } from '../format/comic.js';
import { writeComicFile, readComicFile, comicFileName } from './comicFile.js';
import { autoSave } from './projects.js';

const REMINDER_MS = 20 * 60 * 1000;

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

  // Open a .comic file.
  const openBtn = /** @type {HTMLButtonElement} */ (document.getElementById('open-file'));
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.comic,application/zip';
  input.hidden = true;
  document.body.append(input);
  openBtn.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    try {
      await saver.flush();
      const comic = await readComicFile(file, editor.assets);
      editor.loadComic(comic);
      await store.save(comic);
      say('');
    } catch (e) {
      say(e.message);
    }
  });

  // Remind about a backup file before switching laptops (plan B3).
  setInterval(() => {
    if (editor.stack.canUndo && Date.now() - lastDownload > REMINDER_MS) {
      say('Tip: press "💾 Save file" to keep a copy, for example before you switch laptops.');
      lastDownload = Date.now();
    }
  }, 60 * 1000);

  return saver;
}

/** Ask whether to keep working on the last comic. */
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
  dialog.showModal();
  const answer = await new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
  if (answer === 'new') {
    editor.loadComic(createComic());
    return;
  }
  try {
    const comic = await store.load(last.id);
    if (comic) editor.loadComic(comic);
  } catch (e) {
    console.error(e);
    say('That comic could not be opened. Starting a new one.');
  }
}

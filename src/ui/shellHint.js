/**
 * The shell's first-run help, drawn over the stage.
 *
 * Two things live here:
 * - three big buttons on an empty page ("Pick panels", "Add a character",
 *   "Add a bubble") that open the same tools the rail does;
 * - a one-time note on the sample comic that can be put away for good.
 *
 * Both are ordinary HTML on top of the page, never comic objects, so nothing
 * here is saved in the comic, printed or exported. The container lets the
 * mouse through everywhere except on the buttons themselves, so the child can
 * still click the page underneath.
 *
 * A panel colour is a locked object of its own (panels/colour.js), not
 * something the child added, so a page holding only colours still counts as
 * empty and keeps showing the first steps.
 */
import { isPanelColour } from '../packages/panels/isColour.js';

/** Where the "I have read this" flag is kept. */
const NOTE_KEY = 'comic-studio.sample-note-seen';

/** The three things a child is most likely to want on a blank page. */
const FIRST_STEPS = Object.freeze([
  { tool: 'layout', label: '🔲 Pick panels' },
  { tool: 'character', label: '🧍 Add a character' },
  { tool: 'bubble', label: '💬 Add a bubble' },
]);

/** localStorage, or null when the browser refuses it (private browsing). */
function safeStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/**
 * @param {import('../core/editor.js').Editor} editor
 * @param {object} options
 * @param {(id: string) => void} options.openTool  opens a tool by its id, as the rail does
 * @param {() => boolean} [options.isDrawing]      true while the pen is down
 * @param {string | null} [options.sampleId]       the id of the comic the sample makes
 * @param {{ getItem: (k: string) => string | null, setItem: (k: string, v: string) => void } | null} [options.storage]
 */
export function setupShellHint(editor, {
  openTool,
  isDrawing = () => false,
  sampleId = null,
  storage = safeStorage(),
} = {}) {
  const read = (key) => {
    try {
      return storage ? storage.getItem(key) : null;
    } catch {
      return null;
    }
  };
  const write = (key, value) => {
    try {
      storage && storage.setItem(key, value);
    } catch {
      // Private browsing: it simply shows again next time.
    }
  };

  const container = document.createElement('div');
  container.className = 'shell-hint';
  container.dataset.shellHint = '';
  container.hidden = true;

  /** A note put away while the app is running stays away. */
  let dismissed = read(NOTE_KEY) === '1';

  const steps = document.createElement('div');
  steps.className = 'shell-empty';
  steps.dataset.shellEmpty = '';
  steps.hidden = true;
  for (const step of FIRST_STEPS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shell-big';
    button.dataset.hintTool = step.tool;
    button.textContent = step.label;
    button.addEventListener('click', () => openTool(step.tool));
    steps.append(button);
  }

  const note = document.createElement('div');
  note.className = 'shell-note';
  note.dataset.shellNote = '';
  note.hidden = true;
  const noteText = document.createElement('p');
  noteText.textContent = 'This is a sample comic. Change anything, or start your own.';
  const noteClose = document.createElement('button');
  noteClose.type = 'button';
  noteClose.className = 'shell-note-close';
  noteClose.dataset.shellNoteClose = '';
  noteClose.setAttribute('aria-label', 'Hide this note');
  noteClose.textContent = '✖';
  noteClose.addEventListener('click', () => {
    write(NOTE_KEY, '1');
    dismissed = true;
    refresh();
  });
  note.append(noteText, noteClose);

  container.append(steps, note);
  document.body.append(container);

  const dialogOpen = () => Boolean(document.querySelector('dialog[open]'));

  /** A page is empty when nothing the child added is on it; a panel colour
   * alone does not count (it is a setting, not a thing). */
  function hasChildWork(page) {
    if (!page) return false;
    const objects = Array.isArray(page.objects) ? page.objects : [];
    return objects.some((object) => !isPanelColour(object));
  }

  /** True once the page has a panel colour of its own. */
  function hasPanelColour(page) {
    if (!page) return false;
    const objects = Array.isArray(page.objects) ? page.objects : [];
    return objects.some((object) => isPanelColour(object));
  }

  /** Show or hide both parts from the page, the tool in hand and the dialogs. */
  function refresh() {
    const page = editor.currentPage;
    const empty = !hasChildWork(page);
    const busy = isDrawing() || dialogOpen();
    steps.hidden = !(empty && !busy);
    note.hidden = !(sampleId && editor.comic && editor.comic.id === sampleId && !dismissed && !busy);
    // A page the child has coloured with a panel colour is not blank any more:
    // the steps go to the bottom of the stage, off the page, so a click aimed
    // at the page cannot land on one (review 20).
    container.classList.toggle('is-docked', empty && hasPanelColour(page));
    container.hidden = steps.hidden && note.hidden;
    return container.hidden;
  }

  // The page, the comic in it and the tool in hand all change what is useful.
  editor.on('change', refresh);
  editor.on('page', refresh);
  editor.on('comic', refresh);
  // A dialog opening or closing is not an editor event, and Chromium 112 does
  // not send "toggle" for a <dialog>, so watch the attribute itself.
  if (typeof MutationObserver === 'function') {
    new MutationObserver(refresh).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
  } else {
    document.addEventListener('toggle', refresh, true);
  }

  refresh();

  return {
    element: container,
    refresh,
    dismissNote() {
      write(NOTE_KEY, '1');
      dismissed = true;
      refresh();
    },
  };
}

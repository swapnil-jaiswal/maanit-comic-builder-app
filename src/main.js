import { Editor } from './core/editor.js';
import { sampleComic } from './sample/sample.js';
import { AssetStore } from './core/assets.js';
import { registry } from './core/registry.js';
import { loadPackages } from './core/packages.js';
import { registerServiceWorker } from './sw/register.js';
import { CanvasView, ZOOM_LEVELS } from './canvas/view.js';
import { PageStrip } from './canvas/pageStrip.js';
import { removeObject } from './core/edits.js';
import { setupEditWords } from './ui/editWords.js';
import { ComicStore } from './save/projects.js';
import { setupSaving } from './save/ui.js';
import { keepOnlyPinHash } from './save/aiKey.js';
import { registerLookFonts } from './core/textLook.js';
import { registerFont } from './core/fonts.js';

// The five look fonts (Comic, Handwriting, Blocky, Round, Book) must be in the
// font registry before the first word is measured or drawn, or a Blocky bubble
// would be validated and saved but drawn in the default font.
registerLookFonts(registerFont);

const status = /** @type {HTMLElement} */ (document.getElementById('status'));
function say(message) {
  status.textContent = message;
  status.hidden = !message;
}

/** The zoom buttons in the top bar; Ctrl and + or - work too. */
function setupZoom(view) {
  const zoomIn = /** @type {HTMLButtonElement} */ (document.getElementById('zoom-in'));
  const zoomOut = /** @type {HTMLButtonElement} */ (document.getElementById('zoom-out'));
  const label = /** @type {HTMLElement} */ (document.getElementById('zoom-level'));
  const show = () => {
    label.textContent = `${Math.round(view.zoomLevel * 100)}%`;
    zoomOut.disabled = view.zoomLevel <= ZOOM_LEVELS[0];
    zoomIn.disabled = view.zoomLevel >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
  };
  zoomIn.addEventListener('click', () => { view.zoomStep(1); show(); });
  zoomOut.addEventListener('click', () => { view.zoomStep(-1); show(); });
  /** @type {HTMLElement} */ (document.getElementById('zoom-fit')).addEventListener('click', () => { view.zoomStep(0); show(); });
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); view.zoomStep(1); show(); }
    if (e.key === '-') { e.preventDefault(); view.zoomStep(-1); show(); }
    if (e.key === '0') { e.preventDefault(); view.zoomStep(0); show(); }
  });
  show();
}

async function main() {
  // PR 14 removed the online AI service: its old key keeps only the Drive PIN
  // hash now (src/save/aiKey.js).
  keepOnlyPinHash();

  let assets = null;
  try {
    assets = await AssetStore.open();
  } catch (e) {
    console.error(e);
    say('Pictures cannot be saved in this browser window. Check that private browsing is off.');
  }

  // A first visit opens the ready-made adventure to remix (plan B2).
  const editor = new Editor({ comic: sampleComic(), assets });

  const undoBtn = /** @type {HTMLButtonElement} */ (document.getElementById('undo'));
  const redoBtn = /** @type {HTMLButtonElement} */ (document.getElementById('redo'));
  undoBtn.addEventListener('click', () => editor.stack.undo());
  redoBtn.addEventListener('click', () => editor.stack.redo());
  editor.on('change', () => {
    const { stack } = editor;
    undoBtn.disabled = !stack.canUndo;
    redoBtn.disabled = !stack.canRedo;
    undoBtn.title = stack.undoLabel ? `Undo ${stack.undoLabel}` : '';
    redoBtn.title = stack.redoLabel ? `Redo ${stack.redoLabel}` : '';
  });

  let activeTool = null;
  function setActive(tool) {
    // A one-shot tool (like "add a bubble") runs each time and never stays pressed.
    if (tool && tool.oneShot) {
      // Leave a mode such as drawing first, so the new bubble or picture can be picked up.
      if (activeTool) setActive(null);
      if (tool.activate) tool.activate(editor);
      return;
    }
    if (tool === activeTool) return;
    if (activeTool && activeTool.deactivate) activeTool.deactivate(editor);
    activeTool = tool;
    for (const b of document.querySelectorAll('#tools button')) {
      b.setAttribute('aria-pressed', String(!!tool && b.dataset.tool === tool.id));
    }
    if (tool && tool.activate) tool.activate(editor);
  }

  /** Packages leave their tool this way (for example the draw bar's Done). */
  editor.leaveTool = () => setActive(null);

  function renderTools() {
    const nav = /** @type {HTMLElement} */ (document.getElementById('tools'));
    nav.textContent = '';
    for (const tool of registry.list()) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.tool = tool.id;
      b.textContent = tool.icon ? `${tool.icon} ${tool.label}` : tool.label;
      if (tool.shortcut) b.title = `Shortcut: ${tool.shortcut.toUpperCase()}`;
      b.setAttribute('aria-pressed', String(activeTool === tool));
      b.addEventListener('click', () => setActive(tool));
      nav.append(b);
    }
  }
  registry.onRegister(renderTools);

  document.addEventListener('keydown', (e) => {
    const target = e.target;
    if (target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    if (document.querySelector('dialog[open]')) return; // keys belong to the open dialog
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    if (mod && key === 'z' && !e.shiftKey) { e.preventDefault(); editor.stack.undo(); return; }
    if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); editor.stack.redo(); return; }
    if (key === 'escape') { setActive(null); editor.select([]); return; }
    if ((key === 'delete' || key === 'backspace') && editor.selection.length) {
      e.preventDefault();
      const pageId = editor.currentPageId;
      const ids = editor.selection;
      editor.stack.transaction('delete', () => {
        for (const id of ids) editor.stack.execute(removeObject(editor.comic, pageId, id));
      });
      return;
    }
    if (!mod && !e.altKey) {
      const tool = registry.byShortcut(e.key);
      if (tool) setActive(tool);
    }
  });

  // Packages first, so their renderers exist before the page is drawn.
  const { failed } = await loadPackages(import.meta.glob('./packages/*/index.js'), editor);
  renderTools();
  if (failed.length) say(`Some tools could not start: ${failed.map((f) => f.name).join(', ')}.`);

  if (assets) {
    await setupSaving(editor, new ComicStore(assets.db), { say });
  } else {
    /** @type {HTMLButtonElement} */ (document.getElementById('open-file')).disabled = true;
    /** @type {HTMLButtonElement} */ (document.getElementById('save-file')).disabled = true;
  }

  const view = new CanvasView(editor, /** @type {HTMLElement} */ (document.getElementById('stage')));
  new PageStrip(editor, view, /** @type {HTMLElement} */ (document.getElementById('pages')));
  setupZoom(view);
  document.addEventListener('app-message', (e) => say(/** @type {CustomEvent} */ (e).detail));
  const words = setupEditWords(
    editor,
    /** @type {HTMLButtonElement} */ (document.getElementById('edit-words')),
    /** @type {HTMLDialogElement} */ (document.getElementById('words-dialog')),
  );
  view.canvas.on('mouse:dblclick', () => words.open());

  const updateBtn = /** @type {HTMLButtonElement} */ (document.getElementById('update'));
  registerServiceWorker((applyUpdate) => {
    updateBtn.hidden = false;
    updateBtn.onclick = applyUpdate;
  });
}

main().catch((e) => {
  console.error(e);
  say('Something went wrong while starting. Please reload the page.');
});

import { createComic } from './format/comic.js';
import { CommandStack } from './core/commands.js';
import { registry } from './core/registry.js';
import { registerServiceWorker } from './sw/register.js';

// Load every feature package. Each one registers its own tools.
import.meta.glob('./packages/*/index.js', { eager: true });

const comic = createComic();
const stack = new CommandStack();
let currentPageId = comic.pages[0].id;

const ctx = {
  comic,
  stack,
  currentPageId: () => currentPageId,
  stage: /** @type {HTMLElement} */ (document.getElementById('stage')),
};

const undoBtn = /** @type {HTMLButtonElement} */ (document.getElementById('undo'));
const redoBtn = /** @type {HTMLButtonElement} */ (document.getElementById('redo'));
undoBtn.addEventListener('click', () => stack.undo());
redoBtn.addEventListener('click', () => stack.redo());
stack.subscribe(() => {
  undoBtn.disabled = !stack.canUndo;
  redoBtn.disabled = !stack.canRedo;
  undoBtn.title = stack.undoLabel ? `Undo ${stack.undoLabel}` : '';
  redoBtn.title = stack.redoLabel ? `Redo ${stack.redoLabel}` : '';
});

let activeTool = null;
function activate(tool) {
  if (activeTool && activeTool.deactivate) activeTool.deactivate(ctx);
  activeTool = tool;
  for (const b of document.querySelectorAll('#tools button')) {
    b.setAttribute('aria-pressed', String(b.dataset.tool === tool.id));
  }
  if (tool.activate) tool.activate(ctx);
}

function renderTools() {
  const nav = /** @type {HTMLElement} */ (document.getElementById('tools'));
  nav.textContent = '';
  for (const tool of registry.list()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tool = tool.id;
    b.textContent = tool.icon && !tool.icon.includes('/') ? `${tool.icon} ${tool.label}` : tool.label;
    if (tool.shortcut) b.title = `Shortcut: ${tool.shortcut.toUpperCase()}`;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => activate(tool));
    nav.append(b);
  }
}
renderTools();
registry.onRegister(renderTools);

document.addEventListener('keydown', (e) => {
  const target = /** @type {HTMLElement} */ (e.target);
  if (target.closest('input, textarea, [contenteditable="true"]')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); stack.undo(); return; }
  if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
    e.preventDefault();
    stack.redo();
    return;
  }
  if (!mod && !e.altKey) {
    const tool = registry.byShortcut(e.key);
    if (tool) activate(tool);
  }
});

const updateBtn = /** @type {HTMLButtonElement} */ (document.getElementById('update'));
registerServiceWorker((applyUpdate) => {
  updateBtn.hidden = false;
  updateBtn.onclick = applyUpdate;
});

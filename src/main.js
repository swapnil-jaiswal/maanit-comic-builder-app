import { Editor } from './core/editor.js';
import { sampleComic } from './sample/sample.js';
import { AssetStore, OPEN_BLOCKED_MESSAGE } from './core/assets.js';
import { registry } from './core/registry.js';
import { loadPackages } from './core/packages.js';
// The slot the 📐 Change shape dialog is handed over through: the 🔲 Layout
// pop-up asks for that dialog, and the difference between "not reached yet"
// and "never will be" is only known once every package has set up.
import { shapeDialogStartupDone } from './packages/shapes/api.js';
import { registerServiceWorker } from './sw/register.js';
import { CanvasView, ZOOM_LEVELS } from './canvas/view.js';
import { PageStrip } from './canvas/pageStrip.js';
import { removeObject, updateObject } from './core/edits.js';
import { setupEditWords } from './ui/editWords.js';
import { renderToolRail, watchRailScroll } from './ui/toolRail.js';
import { setupShellHint } from './ui/shellHint.js';
import { setupPageKeys } from './ui/pageKeys.js';
import { setupRecentTray } from './packages/mychars/recentTray.js';
import { setupDock } from './ui/dock.js';
import './ui/dock.css';
import { setupMobileShell } from './ui/mobileShell.js';
import { initInstallNote } from './ui/installNote.js';
import { initDesktopSiteTip } from './ui/desktopSiteTip.js';
// Every phone stylesheet in ui/ is loaded here (one file per phone piece), so
// the laptop's own stylesheet is the only one it ever gets: each of these
// files keeps its rules inside a phone or touch media query.
import.meta.glob('./ui/mobile-*.css', { eager: true });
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
// Fall back to detached nodes, so a page without the status markup still runs.
const statusText = /** @type {HTMLElement} */ (status.querySelector('[data-status-text]') || document.createElement('span'));
const statusClose = /** @type {HTMLButtonElement} */ (status.querySelector('[data-status-close]') || document.createElement('button'));

/**
 * The button a line may carry (the bin's Undo), and what pressing it does. The
 * button is made here rather than in index.html: it is part of the message, not
 * of the page, and a page without the status markup still runs. It takes the
 * app's ordinary button look — no colours, borders or shadows of its own.
 */
const statusAction = document.createElement('button');
statusAction.type = 'button';
statusAction.className = 'status-action';
statusAction.hidden = true;
if (statusClose.parentNode === status) status.insertBefore(statusAction, statusClose);
else status.append(statusAction);

/** @type {null | (() => void)} what the line's button does, while it is up. */
let actionRun = null;

/** Take the line's button away, with the line it belongs to. */
function clearAction() {
  actionRun = null;
  statusAction.hidden = true;
  statusAction.textContent = '';
}

// A press hides the line first, so the words it puts up (or the line it clears)
// are never stood over by the offer it answered.
statusAction.addEventListener('click', () => {
  const run = actionRun;
  hideStatus();
  if (typeof run === 'function') run();
});

/**
 * How long a normal message stays before it goes away by itself.
 *
 * Four seconds: Fable's final check found the yellow note outlasting the thing
 * it reported (a picture in the panel), and a child had to press ✖ on a line
 * that was good news. Long enough to read twice, short enough to be gone
 * before the next step.
 */
const STATUS_MS = 4000;
/** @type {number | ReturnType<typeof setTimeout>} */
let statusTimer = 0;
/** True while a message that waits for ✖ is on screen, and cannot be replaced. */
let statusSticky = false;
/**
 * The words of a soft line (the desktop-site tip), or ''. A soft line waits for
 * ✖ like a sticky one, but a routine line may stand over it on the screen; it
 * comes back when that line times out.
 */
let statusSoft = '';

/**
 * Write words on the line — with ✖ beside them, or without.
 * @param {string} text
 * @param {boolean} close whether ✖ belongs beside these words
 */
function writeStatus(text, close) {
  statusText.textContent = text;
  status.hidden = !text;
  statusClose.hidden = !(text && close);
}

function hideStatus() {
  clearTimeout(statusTimer);
  statusTimer = 0;
  statusSticky = false;
  // ✖ on a soft line takes it away for good, not just off the screen.
  statusSoft = '';
  clearAction();
  writeStatus('', false);
}

/**
 * A routine line's six seconds are up. If it was standing over a soft line, the
 * soft line comes back — that is what makes it soft; otherwise the line goes.
 */
function statusTimedOut() {
  statusTimer = 0;
  if (statusSoft) writeStatus(statusSoft, true);
  else hideStatus();
}

/**
 * Show a message over the page.
 *
 * Normal messages hide after about six seconds. A sticky one (a startup or a
 * saving problem) stays until the child presses ✖, so an error cannot vanish
 * unread. While one is up, a routine line is ignored: it would otherwise push
 * the error away and then hide itself six seconds later, and the child would
 * never have seen the error at all. Only ✖, say('') or another sticky message
 * takes a sticky message away (review 20).
 *
 * A soft line (the desktop-site tip) is sticky in one way only: it stays until
 * ✖. A routine line may stand over it, and the soft line comes back when that
 * line times out — the tip is worth showing, but it is not worth dropping
 * "Getting your comic ready…" or "Your comic is ready." on the floor for the
 * whole morning (review 35).
 *
 * Nothing hides a message on a click: the page is where the child works, and
 * their clicks must not eat the message (review 3).
 *
 * A line may carry one button (`action: { label, run }`), the bin's Undo. With
 * one, the line waits like a sticky one — six seconds is not long enough to
 * read that a comic went in the bin and decide to bring it back — and the
 * button is taken away by the next message, by ✖, or by the press itself,
 * which hides the line and then runs.
 * @param {string} message empty text clears the line (a soft line comes back)
 * @param {{ sticky?: boolean, soft?: boolean, action?: { label: string, run: () => void } | null }} [options]
 * @returns {boolean} true when these words reached the screen, false when a
 *   sticky line was already up and kept them off it. An empty say answers true
 *   only when it put a soft line back; false otherwise.
 */
function say(message, { sticky = false, soft = false, action = null } = {}) {
  const text = message == null ? '' : String(message);
  // A real sticky line (an error) is never pushed away by anything else, and a
  // soft line does not belong over one either: it would go when the error is
  // closed, leaving a child who never read it.
  const hard = sticky && !soft;
  if (statusSticky && text && !hard) return false;
  clearTimeout(statusTimer);
  statusTimer = 0;
  // The button belonged to the line that is going: it never outlives it.
  clearAction();
  if (!text) {
    // Empty words are how a routine caller clears the line, and they are not a
    // ✖: a soft line under them must survive — only ✖ or a real sticky line
    // takes it away. So the tip comes back, ✖ and all, and the clear counts as
    // done (review 35).
    if (statusSoft) {
      statusSticky = false;
      writeStatus(statusSoft, true);
      return true;
    }
    hideStatus();
    return false;
  }
  if (soft) {
    // A soft line waits for ✖ like a sticky one, but it is not sticky: a
    // routine line may replace it on the screen (statusTimedOut puts it back).
    statusSoft = text;
    statusSticky = false;
    writeStatus(text, true);
    return true;
  }
  if (sticky) {
    // A real sticky line beats everything, a soft one included.
    statusSoft = '';
    statusSticky = true;
    writeStatus(text, true);
    return true;
  }
  // A routine line: a few seconds, and then whatever soft line it covered is
  // back on the screen (or the line goes away). A line with a button waits:
  // the offer is worth more than the room it takes, and it goes when it is
  // answered, closed with ✖, or replaced.
  statusSticky = false;
  if (action && action.label && typeof action.run === 'function') {
    writeStatus(text, true);
    actionRun = action.run;
    statusAction.textContent = action.label;
    statusAction.hidden = false;
    return true;
  }
  writeStatus(text, false);
  statusTimer = setTimeout(statusTimedOut, STATUS_MS);
  return true;
}
statusClose.addEventListener('click', hideStatus);

// The line is exported so a test can drive the real one: the bug the soft tip
// fixes hid behind a mocked say().
export { say };

// A package may add `sticky: true` to keep a problem on screen until ✖.
//
// It is listened for here, as the page loads, and not inside main(): the save
// code says "Getting your comic ready…" and "Still starting — try again in a
// moment." on this channel, and both are said while main() is still starting up
// — before the line that used to add this listener had run. Both messages went
// out to nobody and never reached the screen. One listener, at module level, is
// there for the first second of the page as well as the rest of it (a second
// one would show every message twice).
document.addEventListener('app-message', (e) => {
  const detail = /** @type {CustomEvent} */ (e).detail;
  if (detail && typeof detail === 'object') {
    // `soft` is passed through too: a sticky line a routine line may stand over.
    say(detail.message || '', { sticky: detail.sticky === true, soft: detail.soft === true });
  } else say(detail);
});

// A phone set to the browser's "Desktop site" is being drawn as a laptop: the
// phone layout is chosen by width, and that switch makes the page 980 px wide.
// Nothing is broken, so nothing else would say it. It goes here, at module
// level, because the status line above is ready this early and the tip is
// about the page as it is now, before any of the app has started.
initDesktopSiteTip({ say });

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

/**
 * True once the Save and Open code has been set up with a store.
 *
 * The failed-start catch at the bottom of this file turns the two file buttons
 * off, because a press would wait for a saver that never comes. But start-up can
 * also fail LATER - after setupSaving has run, when the canvas or the page strip
 * is made - and then the saver is there and a press still works. Only a start-up
 * that never set saving up turns them off.
 */
let savingSetUp = false;

async function main() {
  // PR 14 removed the online AI service: its old key keeps only the Drive PIN
  // hash now (src/save/aiKey.js).
  keepOnlyPinHash();

  let assets = null;
  try {
    assets = await AssetStore.open();
  } catch (e) {
    console.error(e);
    // Two different problems: a browser that will not keep pictures at all, and
    // another Comic Studio tab holding the database open. The child is told the
    // one that happened, instead of always reading about private browsing.
    const blocked = e && e.message === OPEN_BLOCKED_MESSAGE;
    say(blocked ? OPEN_BLOCKED_MESSAGE : 'Pictures cannot be saved in this browser window. Check that private browsing is off.', { sticky: true });
  }

  // A first visit opens the ready-made adventure to remix (plan B2). The id is
  // kept so the one-time "this is a sample" note only shows on this comic.
  const sample = sampleComic();
  const editor = new Editor({ comic: sample, assets });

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
  /**
   * A tool whose start needs the page's canvas (its `needsCanvas`), picked
   * from the Add grid in the moment before the view exists.
   *
   * The phone shell is set up before the save code runs (see setupMobileShell
   * below), so on a phone the Add grid - the laptop's own tool rail, moved
   * into the sheet - is on the screen for a moment when there is no canvas
   * yet. Draw's tool draws on the live canvas and refuses to start without
   * one, but it had already been marked active: the tile showed Draw pressed,
   * nothing drew, and a second press did nothing either, because setActive()
   * saw its own tool already on. So the press is held here instead and started
   * the moment the view is made, the same way the shell holds its own Draw
   * press (piece phone_boot2, item 1).
   * @type {object | null}
   */
  let heldTool = null;
  /**
   * The comic that press was made on (its id).
   *
   * A different comic on screen is a different page: if one is loaded while
   * the press is still held (the recovery box was answered, or a file was
   * opened), the press was made for the comic the child was looking at and is
   * dropped rather than started on the new one when the view arrives. The same
   * comic loaded again is not a different one - it is the one the child was
   * looking at - so the press is kept (piece phone_boot4, item 1).
   * @type {string | null}
   */
  let heldFor = null;
  editor.on('comic', (comic) => {
    if (!heldTool) return;
    const id = (comic && comic.id) || editor.comic.id;
    if (id !== heldFor) {
      heldTool = null;
      heldFor = null;
    }
  });
  /**
   * The last one-shot tool. It leaves no pressed tile behind, but it may leave
   * something open over the page (Panel colour's colours, the Layout popover),
   * so it is remembered here and put away when another tool starts (review 20).
   * @type {{ deactivate?: (editor: object) => void } | null}
   */
  let oneShotTool = null;
  /** The first-run help over the stage; made a little further down. */
  /** @type {{ refresh: () => boolean } | null} */
  let hint = null;

  /** Put away whatever the last one-shot tool left open. */
  function closeOneShot() {
    const tool = oneShotTool;
    oneShotTool = null;
    if (tool && tool.deactivate) tool.deactivate(editor);
  }

  function setActive(tool) {
    // A tool that draws on the page's canvas cannot start before there is one.
    // Held, not lost, and not marked active: a lit tile that does nothing is
    // exactly what the child saw when the press was refused (see heldTool).
    if (tool && tool.needsCanvas && !editor.view) {
      heldTool = tool;
      heldFor = editor.comic.id;
      return;
    }
    // Any other pick - a tool, or Escape's `null` - answers this one.
    heldTool = null;
    heldFor = null;
    // A one-shot tool (like "add a bubble") runs each time and never stays pressed.
    if (tool && tool.oneShot) {
      // Leave a mode such as drawing first, so the new bubble or picture can be picked up.
      if (activeTool) setActive(null);
      // A popover belongs to one tool: the next one takes the last one away, or
      // Panel colour's colours would hang over the page while the child draws.
      if (oneShotTool !== tool) closeOneShot();
      oneShotTool = tool;
      if (tool.activate) tool.activate(editor);
      if (hint) hint.refresh(); // a one-shot tool may have left a mode such as drawing
      return;
    }
    if (tool === activeTool) return;
    if (activeTool && activeTool.deactivate) activeTool.deactivate(editor);
    closeOneShot();
    activeTool = tool;
    for (const b of document.querySelectorAll('#tools button')) {
      b.setAttribute('aria-pressed', String(!!tool && b.dataset.tool === tool.id));
    }
    if (tool && tool.activate) tool.activate(editor);
    if (hint) hint.refresh();
  }

  /** Packages leave their tool this way (for example the draw bar's Done). */
  editor.leaveTool = () => setActive(null);

  const railWrap = /** @type {HTMLElement} */ (document.getElementById('tools-wrap'));
  const rail = /** @type {HTMLElement} */ (document.getElementById('tools'));
  const railMore = /** @type {HTMLButtonElement} */ (document.getElementById('tools-more'));
  const railScroll = watchRailScroll(railWrap, rail, railMore);

  function renderTools() {
    renderToolRail(rail, registry.list(), {
      activeId: activeTool ? activeTool.id : null,
      onPick: (tool) => setActive(tool),
    });
    railScroll.update();
  }
  registry.onRegister(renderTools);

  /** Arrow keys: one page unit, ten with Shift. @returns {boolean} true when the key was a nudge */
  const ARROWS = Object.freeze({
    arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1],
  });

  /** True when two nudges move the same objects, in the same order. */
  const sameMovers = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

  /**
   * Apply a nudge's parts, and put the parts already applied back if a later
   * one is refused (a comic at its byte cap). `do()` runs for a new press and
   * for a redo, so a refused nudge never leaves half a move behind, and the
   * stack records nothing for it (review 20).
   * @param {{ do: () => void, undo: () => void }[]} parts
   */
  function doAllOrRollBack(parts) {
    let applied = 0;
    try {
      for (const part of parts) {
        part.do();
        applied += 1;
      }
    } catch (e) {
      for (let i = applied - 1; i >= 0; i -= 1) parts[i].undo();
      throw e;
    }
  }

  /**
   * Nudge every object in one undo step.
   *
   * One object uses its own command, which merges with the press before it; a
   * group of objects is one command that merges the same way, so a held arrow
   * key is a single Undo whether one object is selected or three (review 20).
   * @param {object} page
   * @param {object[]} movers
   * @param {number} dx
   * @param {number} dy
   */
  function nudgeOnce(page, movers, dx, dy) {
    const { stack } = editor;
    const ids = movers.map((object) => object.id);
    const commands = movers.map((object) => updateObject(
      editor.comic, page.id, object.id,
      { x: object.x + dx, y: object.y + dy },
      'nudge',
    ));
    if (commands.length === 1) {
      stack.execute(commands[0]);
      return;
    }
    stack.execute({
      label: 'nudge',
      pageId: page.id,
      ids,
      commands,
      do() { doAllOrRollBack(commands); },
      undo() { for (let i = commands.length - 1; i >= 0; i -= 1) commands[i].undo(); },
      /**
       * The next press on the same objects: each part takes its new position,
       * so Undo still takes the whole gesture back at once.
       * @param {object} next
       */
      merge(next) {
        if (!next || next.label !== 'nudge' || !Array.isArray(next.ids) || !sameMovers(next.ids, ids)) return false;
        if (!Array.isArray(next.commands) || next.commands.length !== commands.length) return false;
        let absorbed = true;
        commands.forEach((command, i) => { absorbed = command.merge(next.commands[i]) === true && absorbed; });
        return absorbed;
      },
    });
  }

  function nudge(e) {
    const step = ARROWS[/** @type {keyof typeof ARROWS} */ (e.key.toLowerCase())];
    if (!step) return false;
    // The pen owns the page while drawing.
    if (activeTool && activeTool.id === 'draw') return false;
    const ids = editor.selection;
    if (!ids.length) return false;
    const page = editor.currentPage;
    const movers = page.objects.filter((o) => ids.includes(o.id) && !o.locked);
    // A locked selection cannot move: the key is not ours, so the stage keeps
    // its own scrolling (a locked object must never freeze the page).
    if (!movers.length) return false;
    // The stage would scroll on an arrow key; a nudge never scrolls the page.
    e.preventDefault();
    const size = e.shiftKey ? 10 : 1;
    nudgeOnce(page, movers, step[0] * size, step[1] * size);
    return true;
  }

  /** Elements that take every key: a field, a dialog, a popover list. */
  const OWNS_EVERY_KEY = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
    'dialog, [role="dialog"], [role="listbox"]';
  /** Elements that take the arrow keys, to walk their own buttons. */
  const OWNS_ARROWS = '[role="toolbar"], [role="menu"]';

  /**
   * True when the key belongs to something that has the child's attention: a
   * field, an open dialog, a package popover (Panel colour, the characters
   * picker, the shapes chooser), or - for the arrow keys only - a toolbar or a
   * menu such as the drawing bar or the object bar, which walks its own buttons
   * with them.
   *
   * Every other key stays with the page even while a toolbar button has the
   * focus: tabbing to an object-bar button must not stop Ctrl+Z, Ctrl+Y, Delete
   * or a tool's letter (review 20).
   * @param {EventTarget | null} target the focused element
   * @param {string} key the pressed key, lower case
   */
  function keysBelongElsewhere(target, key) {
    if (target instanceof Element) {
      if (target.closest(OWNS_EVERY_KEY)) return true;
      if (ARROWS[key] && target.closest(OWNS_ARROWS)) return true;
    }
    if (document.querySelector('dialog[open]')) return true;
    // A popover stays in the page when it closes, hidden; one that is on screen
    // still owns the keys, wherever the focus was left.
    return [...document.querySelectorAll('[role="dialog"]')]
      .some((node) => !node.hidden && node.getClientRects().length > 0);
  }

  document.addEventListener('keydown', (e) => {
    const key = (e.key || '').toLowerCase();
    // The field, dialog or popover owns this key.
    if (keysBelongElsewhere(e.target, key)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && key === 'z' && !e.shiftKey) { e.preventDefault(); editor.stack.undo(); return; }
    if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) { e.preventDefault(); editor.stack.redo(); return; }
    if (key === 'escape') { setActive(null); editor.select([]); return; }
    if (!mod && !e.altKey && nudge(e)) return;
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

  // The one contextual dock (round 2, Fable #6) is made before the packages,
  // because each of them puts its object bar or style panel into it as it sets
  // up. Without a dock they place themselves as they always did.
  setupDock(editor);

  // Packages first, so their renderers exist before the page is drawn.
  const { failed } = await loadPackages(import.meta.glob('./packages/*/index.js'), editor);
  // Every package has had its turn: a Change shape dialog that was never handed
  // over now never will be, and the 🔲 Layout pop-up says so in words a child
  // can act on ("did not start. Reload the page.") instead of "still loading".
  shapeDialogStartupDone();
  // Page Up and Page Down turn the page (piece A3b), unless the pen owns it or
  // a package has already taken the key: it goes after the packages, so their
  // handlers have run first.
  setupPageKeys(editor, { isBusy: () => Boolean(activeTool && activeTool.id === 'draw') });
  // 'u' opens "🕘 Use again", the last pictures this comic took in (piece B3-ui).
  setupRecentTray(editor);
  renderTools();
  if (failed.length) say(`Some tools could not start: ${failed.map((f) => f.name).join(', ')}.`, { sticky: true });

  // The phone's own bars (or nothing at all on a laptop).
  //
  // It goes here, straight after the tools are drawn and before the save code
  // runs: setupSaving can wait for a long time - the recovery box asks which
  // comic to open, and nothing after it happens until the child answers - and
  // every phone rule waits for `html[data-phone]`, which only this sets. Set up
  // after that wait (as it was), a phone with a comic saved in the browser
  // opened in the LAPTOP layout with the box on top of it: the tool rail down
  // one side and a page some 805 px wide in a 412 px screen, with the box's own
  // buttons off the edge. A first visit has nothing saved, so it looked fine.
  //
  // The Add grid is the tool rail itself, so renderTools has to have drawn it
  // first. The canvas and the page strip are made further down, once the save
  // code is done; the shell follows them (it listens for the editor's own
  // events and asks the strip for the page count once it is there), and a press
  // on its Draw or Pages button in the moment before they exist is kept and
  // answered when the page is drawn. A tool picked from the Add grid in that
  // same moment is kept too, by setActive() above: Draw's tool needs the canvas
  // and the tile must not show it pressed before it can start (item 1).
  const shell = setupMobileShell(editor);

  if (assets) {
    // The "saving is set up" flag is set the moment setupSaving announces the
    // saver, not when this await returns: a start-up that throws later (My
    // comics, the canvas, the page strip) must leave Save and Open working, and
    // the failed-start catch at the bottom of this file must not turn them off.
    await setupSaving(editor, new ComicStore(assets.db), {
      say,
      onSavers: () => { savingSetUp = true; },
    });
  } else {
    /** @type {HTMLButtonElement} */ (document.getElementById('open-file')).disabled = true;
    /** @type {HTMLButtonElement} */ (document.getElementById('save-file')).disabled = true;
  }

  const view = new CanvasView(editor, /** @type {HTMLElement} */ (document.getElementById('stage')));
  // Draw, picked from the Add grid in the moment before this view, waited for
  // it: the canvas is made, so the held press starts the tool now (item 1).
  // setActive() answers the hold itself, so nothing is left behind.
  if (heldTool) setActive(heldTool);
  new PageStrip(editor, view, /** @type {HTMLElement} */ (document.getElementById('pages')));
  setupZoom(view);
  // The page is there and the bar's own buttons have something to act on: the
  // strip is built (listeners wired, first render done) and the phone's ◂ Pages ▸
  // can step and count with it. The shell counts the pages and answers every
  // press kept for the page on this word alone - the strip says nothing to the
  // editor for it, so a start draws the page once (piece phone_boot5).
  shell.stripReady();
  // The first-run note about the home-screen app and the browser keeping two
  // piles of comics (piece "mob-home"). It draws nothing on a 1366x768 laptop.
  initInstallNote();

  // The empty-page buttons and the one-time sample note (review 5). The buttons
  // open their tool exactly as a click on the rail does.
  hint = setupShellHint(editor, {
    openTool: (id) => {
      const tool = registry.get(id);
      if (tool) setActive(tool);
    },
    isDrawing: () => Boolean(activeTool && activeTool.id === 'draw'),
    sampleId: sample.id,
  });
  editor.on('comic', () => hint && hint.refresh());
  editor.on('page', () => hint && hint.refresh());
  editor.on('change', () => hint && hint.refresh());
  hint.refresh();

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

/**
 * Is this page inside another page? A page that frames the app can cover it
 * with something else and send the child's clicks to the app's own buttons -
 * 🗑️ Bin, say. A meta tag cannot carry frame-ancestors, and the app is a static
 * file with no server of its own, so the app checks for itself.
 * @returns {boolean}
 */
function insideAnotherPage() {
  return window.top !== window.self;
}

/**
 * A plain way out instead of the editor: say what happened, and open the app in
 * its own tab. Nothing of the editor starts, so a framed copy is only a
 * message, and no click can reach a button that changes a comic.
 * @returns {void}
 */
function showOwnTabOnly() {
  const note = document.createElement('main');
  note.setAttribute('role', 'alert');
  // The editor's own stylesheet is still loaded (this is the same page), and
  // it lays the body out as a two-column grid: undo that, so the message is a
  // page of its own rather than one narrow column of it.
  document.body.style.cssText = 'display:block;margin:0;background:#fdfaf3;color:#222;font:1.15rem/1.6 system-ui,sans-serif';
  note.style.cssText = 'max-width:34rem;margin:14vh auto;padding:0 1.5rem;box-sizing:border-box';
  const text = document.createElement('p');
  text.textContent = 'Comic Studio can only run in its own tab. This page is hiding it, and a page that hides it could make your clicks press the wrong button.';
  const link = document.createElement('a');
  link.href = window.location.href;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = 'Open Comic Studio in its own tab';
  link.style.cssText = 'display:inline-block;padding:0.7rem 1.1rem;border-radius:10px;background:#1b6ef3;color:#fff;text-decoration:none;font-weight:700';
  note.append(text, link);
  document.body.replaceChildren(note);
  document.title = 'Comic Studio needs its own tab';
}

if (insideAnotherPage()) {
  showOwnTabOnly();
} else {
  main().catch((e) => {
    console.error(e);
    say('Something went wrong while starting. Please reload the page.', { sticky: true });
    // The two file buttons are plain HTML, on screen and enabled from the first
    // moment the page is parsed, so they are turned off here exactly as the
    // no-assets path does: nothing can make a file when the app did not start,
    // and a press would wait for a saver that is never coming.
    //
    // Only when that is true: start-up can fail after setupSaving has run (the
    // canvas or the page strip), and then Save and Open work - a press makes a
    // file, and turning them off would take away the one part of the app that
    // still works. The editor is half-built either way.
    if (!savingSetUp) {
      for (const id of ['open-file', 'save-file']) {
        /** @type {HTMLButtonElement | null} */
        const button = document.getElementById(id);
        if (button) button.disabled = true;
      }
    }
  });
}

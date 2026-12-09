/**
 * The 🎭 My cast tab of 🧺 My stuff — the first of its tabs, drawn by
 * src/packages/mychars/index.js: the characters, objects, backgrounds and
 * stickers a child saved, kept on this device and reused in every comic.
 *
 * One section per kind that has cards in it (Characters, Objects, Backgrounds,
 * 🌟 Stickers), newest first; a kind with nothing in it is not drawn at all, and
 * a My cast with nothing in it at all is one friendly line that says how things
 * get here. A card is a picture, the item's name, "Use" — the main button — and
 * "🗑️ Put in the bin". The note under the cards says where My cast lives, and
 * under it are the tab's tools: the 🗑️ bin (./castBin.js), "🔁 Rebuild my cast
 * from my comics" (src/core/castRebuild.js), the PIN-gated backup buttons
 * (src/save/castBackupUi.js) and "☁️ Sync My cast" (src/save/drive/castSyncUi.js),
 * which shows itself only while Drive is connected.
 *
 * Every tool reads the same two stores as the cards (My cast, and the saved
 * comics read off the same database), so pressing one is followed by a redraw of
 * the list above it.
 *
 * The panel scrolls inside the dialog's body, which is capped at 68vh, so it
 * never makes the dialog taller than a phone can show. On a short screen (a
 * phone turned sideways) the sheet is smaller than the tab, so "⬇️ More below"
 * stands under the panel while there is more of it to see; the panel says when
 * by itself (data-more), and src/ui/mobile-dialogs.css draws the line.
 *
 * It owns the picture URLs it shows: they are made with editor.assets.url() and
 * given back on every redraw and when the tab is closed, so a closed dialog
 * leaves nothing in memory.
 *
 * Every class used here already exists in the dialog's own stylesheet
 * (./index.js), apart from the sizes that make "Use" a card's main button: no
 * colour, border or shadow is invented in this file.
 */

import { rebuildCastFromComics } from '../../core/castRebuild.js';
import { renderCastBackupButtons } from '../../save/castBackupUi.js';
import { castDriveApi, renderCastSyncButton } from '../../save/drive/castSyncUi.js';
import { renderCastBin } from './castBin.js';

/**
 * The four kinds of saved item, in the order the tab shows them. Only the kinds
 * with cards in them are drawn, so a section needs no words for being empty.
 */
export const CAST_SECTIONS = Object.freeze([
  Object.freeze({ kind: 'character', title: 'Characters' }),
  Object.freeze({ kind: 'object', title: 'Objects' }),
  Object.freeze({ kind: 'background', title: 'Backgrounds' }),
  Object.freeze({ kind: 'sticker', title: '🌟 Stickers' }),
]);

/** The words a child reads when there is nothing in My cast at all. */
const EMPTY_CAST = 'Nothing saved yet. Press 🎭 Save to My cast on a character, an object or a background. '
  + 'For a sticker, press 🌟 Keep as my sticker in ✨ Make with ChatGPT: it appears in 🌟 My stickers.';
/** Shown when the device will not give My cast back. */
const UNREADABLE = 'My cast could not be read just now. Please try again in a moment.';

/** "🔁 Rebuild my cast from my comics": the same words as castRebuild.js. */
const REBUILD_LABEL = '🔁 Rebuild my cast from my comics';
/** What a rebuild says when it added nothing new. */
const REBUILD_NOTHING = 'My cast already has everything from your comics.';
/** What a rebuild says when My cast is full. */
const REBUILD_FULL = 'My cast is full. Put something in the bin to make room, then try again.';
/** What a rebuild says when My comics cannot be read at all. */
const REBUILD_NO_COMICS = 'Your comics cannot be read just now. Please try again in a moment.';
/** The line a restore starts with (src/save/castBackupUi.js's restoreWords). */
const RESTORED = /^My cast: /;

/**
 * What a rebuild did, in words a child reads.
 * @param {{ added: number, skipped: number, full: boolean }} result
 * @returns {string}
 */
export function rebuildWords({ added = 0, full = false } = {}) {
  if (full) return REBUILD_FULL;
  if (!added) return REBUILD_NOTHING;
  return added === 1 ? '🔁 1 new thing came from your comics.' : `🔁 ${added} new things came from your comics.`;
}

/**
 * The one <style> element this file adds, so the sizes below are said once.
 */
let styleEl = null;

/**
 * The little this file adds to the dialog's own look: the sizes that make "Use"
 * the main button of a card, and the line that says the cards carry on below
 * the fold. No colour, border or shadow is invented here — the dialog owns
 * those, and "Use" is drawn in the dialog's own button, only bigger.
 *
 * The line is laid out on a short screen by src/ui/mobile-dialogs.css, which is
 * where the sheet's own shape is said; here it is simply not drawn.
 */
function injectStyle() {
  if (styleEl && styleEl.isConnected) return;
  styleEl = document.createElement('style');
  styleEl.textContent = `
/* A card's two buttons: "Use" is the main one (first, a full row of its own,
   taller and heavier) and "🗑️ Put in the bin" is the small one under it, still
   a finger's 44 px. Sizes only; the dialog draws them. */
.mychars-card .cast-use { flex: 1 1 100%; min-height: 52px; font-weight: bold; }
.mychars-card .cast-bin { flex: 0 1 auto; min-height: 44px; }
/* The "⬇️ More below" line is drawn by src/ui/mobile-dialogs.css, on the short
   screens that need it: this file only says when (data-more='1'). Everywhere
   else the dialog gets nothing at all from it. */
.cast-more { display: none; }
`;
  document.head.append(styleEl);
}

/**
 * Is there more of this box below the fold? Two pixels of slack, so a box that
 * is a hair shorter than its content never tells a child to scroll for nothing.
 * @param {{ scrollTop: number, clientHeight: number, scrollHeight: number } | null} box
 * @returns {boolean}
 */
export function moreBelow(box) {
  if (!box) return false;
  const top = Number(box.scrollTop) || 0;
  const seen = Number(box.clientHeight) || 0;
  const all = Number(box.scrollHeight) || 0;
  return all - (top + seen) > 2;
}

/** A button of the kind the dialog already draws. */
function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mychars-btn';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

/**
 * The picture a card shows: a character's first pose, or the item's one picture.
 * @param {object} item
 * @returns {string}
 */
function pictureHash(item) {
  if (item && item.kind === 'character') {
    const pose = Array.isArray(item.poses) ? item.poses[0] : null;
    return pose && typeof pose.hash === 'string' ? pose.hash : '';
  }
  return item && typeof item.hash === 'string' ? item.hash : '';
}

/**
 * Fill the tab's tools slot: the 🗑️ bin, "🔁 Rebuild my cast from my comics",
 * the two PIN-gated backup buttons, and "☁️ Sync My cast".
 *
 * They are made once per tab and kept, so a redraw of the cards above never
 * throws away a file picker or a sync that is running. Each is handed the
 * stores and the open comic it needs; the picture store and the comic are
 * handed over as they are now, because a tool that runs later (a backup, a sync)
 * is about the comic the child has open.
 * @param {HTMLElement} tools the empty slot the tab made
 * @param {object} options
 * @param {import('../../core/editor.js').Editor} options.editor
 * @param {object} options.castStore
 * @param {object | null} options.comicStore
 * @param {(text: string) => void} options.report the dialog's message line
 * @param {() => Promise<void>} options.redraw draw the tab's cards again
 * @returns {{ bin: object | null, sync: object | null }}
 */
function mountTools(tools, { editor, castStore, comicStore, report, redraw }) {
  const assets = editor && editor.assets ? editor.assets : null;
  /** @returns {object | null} the comic that is open, read when it is asked for */
  const openComic = () => (editor ? editor.comic : null);

  // The 🗑️ bin: one card per binned item with ↩️ Put back, and 🗑️ Empty the bin.
  const binBox = document.createElement('div');
  binBox.setAttribute('data-cast-tool', 'bin');
  tools.append(binBox);
  const bin = renderCastBin(binBox, {
    castStore,
    assets,
    comicStore,
    // Handed the getter rather than a comic: the bin must never act on a comic
    // that has been switched away from since the tab was drawn.
    getOpenComic: openComic,
    onChange: () => { redraw(); },
    say: report,
  });

  // 🔁 Rebuild my cast from my comics.
  const rebuildBox = document.createElement('div');
  rebuildBox.className = 'mychars-row';
  rebuildBox.setAttribute('data-cast-tool', 'rebuild');
  tools.append(rebuildBox);
  const rebuildButton = button(REBUILD_LABEL, () => rebuild(rebuildButton));
  rebuildBox.append(rebuildButton);

  /**
   * Fill My cast from the saved comics, say what came of it, draw the tab again.
   *
   * The comic that is open is handed over as a getter, like the bin's: the
   * rebuild's own sweep asks for it in its own turn, so a picture the open
   * comic draws is never taken back as an item's leftover.
   * @param {HTMLButtonElement} pressed
   */
  async function rebuild(pressed) {
    if (!comicStore) { report(REBUILD_NO_COMICS); return; }
    pressed.disabled = true;
    try {
      report(rebuildWords(await rebuildCastFromComics({ comicStore, castStore, assets, getOpenComic: openComic })));
    } catch (e) {
      console.warn('Could not rebuild My cast from the comics:', e);
      report(REBUILD_NO_COMICS);
    } finally {
      pressed.disabled = false;
    }
    await redraw();
  }

  // 💾📂 The two backup buttons, behind the grown-up PIN.
  const backupBox = document.createElement('div');
  backupBox.setAttribute('data-cast-tool', 'backup');
  tools.append(backupBox);
  renderCastBackupButtons(backupBox, {
    castStore,
    assets,
    comicsStore: comicStore,
    comic: openComic(),
    say: (text) => {
      report(text);
      // A restore that put something back changes the list above the tools.
      if (RESTORED.test(String(text || ''))) redraw().catch(() => false);
    },
  });

  // ☁️ Sync My cast: it shows itself only while Drive is connected.
  const syncBox = document.createElement('div');
  syncBox.setAttribute('data-cast-tool', 'sync');
  tools.append(syncBox);
  const sync = renderCastSyncButton(syncBox, {
    getApi: () => castDriveApi(),
    castStore,
    assets,
    comicsStore: comicStore,
    comic: openComic(),
    rebuild: comicStore
      // The same getter the button above hands over: the comic that is open
      // when the rebuild runs, not the one that was open when the tab was drawn.
      ? () => rebuildCastFromComics({ comicStore, castStore, assets, getOpenComic: openComic })
      : undefined,
    say: (text) => {
      report(text);
      if (text) redraw().catch(() => false);
    },
  });

  return { bin, sync };
}

/**
 * Draw the 🎭 My cast tab.
 * @param {HTMLElement} container the tab's body (the dialog's panel)
 * @param {object} deps
 * @param {import('../../core/editor.js').Editor} deps.editor
 * @param {import('../../core/castStore.js').CastStore} deps.castStore
 * @param {import('../../save/projects.js').ComicStore | null} [deps.comicStore]
 *   My comics, for the bin's sweep, a rebuild, a backup and a sync
 * @param {(castId: string) => Promise<void>} deps.onUse put the item in the comic
 * @param {(text: string) => void} [deps.say] show a line of words in the dialog
 * @returns {{ refresh: () => Promise<void>, destroy: () => void }}
 */
export function renderCastTab(container, { editor, castStore, comicStore = null, onUse, say } = {}) {
  injectStyle();
  let destroyed = false;
  /** Bumped by every redraw, so a slow picture of an old drawing is ignored. */
  let renderId = 0;
  /** The nodes this tab put in the container, so a redraw can take them away. */
  let made = [];
  /** The picture hashes whose object URLs this tab is showing. */
  const shown = new Set();

  const note = document.createElement('p');
  note.className = 'mychars-note';
  note.textContent = 'Saved here, on this device';

  /**
   * "⬇️ More below": the line under the panel that says the tab carries on
   * past its bottom edge. A 390 px tall phone used to show 🔁 Rebuild, 💾 Save
   * and 📂 Restore with the last of them sliced by the edge of the sheet and
   * nothing saying to scroll. The line sits just outside the scrolling panel,
   * so it is never cut and never covers the card under it, and its room is kept
   * whether or not there is more, so showing it cannot itself make more of the
   * tab appear. src/ui/mobile-dialogs.css draws it on the short screens that
   * need it; the words are the whole cue, so no colour is invented here.
   *
   * A drawing of the tab that replaces an earlier one (the dialog reading fresh
   * from the store, a retry after a failure) takes the line already beside the
   * panel instead of adding its own: two would stack under the sheet and only
   * the older one would ever be updated.
   */
  const parent = container.parentElement;
  const sitting = parent ? /** @type {HTMLElement | null} */ (parent.querySelector(':scope > .cast-more')) : null;
  const more = sitting || document.createElement('p');
  more.className = 'mychars-tip cast-more';
  more.setAttribute('data-more', '0');

  const tools = document.createElement('div');
  tools.setAttribute('data-cast-slot', 'tools');

  container.textContent = '';
  container.append(note, tools);
  // The line lives beside the scrolling panel, not in it: a cue inside the
  // scroller would be the first thing the edge cuts.
  if (parent && !sitting) parent.append(more);
  const mounted = mountTools(tools, {
    editor, castStore, comicStore, report, redraw: () => refresh(),
  });

  /** Words for the child, when the dialog gave us a line to put them in. */
  function report(text) {
    if (typeof say === 'function') say(text);
    else console.warn(text);
  }

  /**
   * Give back every picture URL this tab does not need any more. The bytes stay
   * in the store; only the URL the browser made for showing them goes.
   * @param {Set<string>} wanted
   */
  function keepOnly(wanted) {
    for (const hash of [...shown]) {
      if (wanted.has(hash)) continue;
      if (editor && editor.assets) editor.assets.release(hash);
      shown.delete(hash);
    }
    for (const hash of wanted) shown.add(hash);
  }

  /**
   * One card: its picture, its name and its two buttons — "Use" first and the
   * bigger of the two, because it is the one a child presses to put the thing
   * in the comic. "🗑️ Put in the bin" keeps a finger's 44 px beside it.
   * @param {object} item
   * @param {number} id the redraw this card belongs to
   * @returns {HTMLElement}
   */
  function card(item, id) {
    const node = document.createElement('div');
    node.className = 'mychars-card';
    const img = document.createElement('img');
    img.className = 'mychars-thumb';
    img.alt = '';
    const name = document.createElement('span');
    name.className = 'mychars-name';
    name.textContent = item.name;
    const row = document.createElement('div');
    row.className = 'mychars-row';
    const use = button('Use', () => useItem(item));
    use.classList.add('cast-use');
    const bin = button('🗑️ Put in the bin', () => putInBin(item));
    bin.classList.add('cast-bin');
    row.append(use, bin);
    node.append(img, name, row);
    const hash = pictureHash(item);
    if (hash && editor && editor.assets) {
      editor.assets.url(hash).then((url) => {
        if (!url || destroyed || id !== renderId) return;
        img.src = url;
      }).catch((e) => console.warn('Could not show a My cast picture:', e));
    }
    return node;
  }

  /** "Use": put the item in the comic (the dialog closes when it lands). */
  async function useItem(item) {
    if (destroyed) return;
    try {
      await onUse(item.castId);
    } catch (e) {
      report((e && e.message) || 'That could not be put in your comic.');
      return;
    }
    if (!destroyed) await refresh();
  }

  /** "🗑️ Put in the bin": it leaves the list and waits 30 days there. */
  async function putInBin(item) {
    if (destroyed) return;
    try {
      await castStore.bin(item.castId);
    } catch (e) {
      report((e && e.message) || 'That could not be put in the bin.');
      return;
    }
    report(`${item.name} is in the bin. You can take it back for 30 days.`);
    await refresh();
  }

  /**
   * Draw the whole tab again from the store. Safe to call at any time: a redraw
   * that is overtaken by a newer one drops its own cards.
   * @returns {Promise<void>}
   */
  async function refresh() {
    if (destroyed) return;
    const id = ++renderId;
    let items;
    try {
      items = await castStore.list();
    } catch (e) {
      console.warn('Could not read My cast:', e);
      items = null;
    }
    if (destroyed || id !== renderId) return;

    for (const node of made) node.remove();
    made = [];

    const nodes = [];
    const wanted = new Set();
    if (items === null) {
      const failed = document.createElement('p');
      failed.className = 'mychars-empty';
      failed.textContent = UNREADABLE;
      nodes.push(failed);
    } else if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'mychars-empty';
      empty.textContent = EMPTY_CAST;
      nodes.push(empty);
    } else {
      // Only the kinds that have something in them are drawn (finding 5 of the
      // My cast Polish): a tab with four headings and three "No … saved yet."
      // lines buries the cards a child came for. When every kind is empty
      // there is one friendly line instead of four empty sections.
      const sections = CAST_SECTIONS.filter((section) => items.some((item) => item && item.kind === section.kind));
      if (!sections.length) {
        const empty = document.createElement('p');
        empty.className = 'mychars-empty';
        empty.textContent = EMPTY_CAST;
        nodes.push(empty);
      }
      for (const section of sections) {
        // A plain heading, so the dialog's own font carries it: no style is
        // invented here and the dialog's title stays the only .mychars-title.
        const title = document.createElement('h3');
        title.textContent = section.title;
        nodes.push(title);
        const cards = items.filter((item) => item && item.kind === section.kind);
        const grid = document.createElement('div');
        grid.className = 'mychars-grid';
        for (const item of cards) {
          const hash = pictureHash(item);
          if (hash) wanted.add(hash);
          grid.append(card(item, id));
        }
        nodes.push(grid);
      }
    }
    // Pictures that left the list (binned, or used in another comic) go.
    keepOnly(wanted);

    for (const node of nodes) {
      container.insertBefore(node, note);
      made.push(node);
    }
    // The list grew or shrank: say whether there is more of it below the fold.
    updateMoreCue();
    // The tools at the foot read the same stores: ask them to catch up, so a
    // rebuilt list, a bin that was emptied or a sync is what the child sees.
    for (const tool of [mounted.bin, mounted.sync]) {
      if (!tool || typeof tool.refresh !== 'function') continue;
      tool.refresh().catch((e) => console.warn('Could not update a tool of My cast:', e));
    }
  }

  /** The box the tab really scrolls in: the dialog's body above a short phone's
   * fold, or whatever box around it has to scroll when it is not. */
  function scrollBox() {
    for (let node = container; node && node !== document.body; node = node.parentElement) {
      if (node.scrollHeight > node.clientHeight + 1) return node;
    }
    return null;
  }

  /** Say whether the tab carries on below the fold, so a child knows to scroll. */
  function updateMoreCue() {
    if (destroyed) return;
    try {
      const below = moreBelow(scrollBox());
      more.setAttribute('data-more', below ? '1' : '0');
      // The empty line keeps its room, so saying "more below" never changes
      // how much of the tab is below the fold.
      more.textContent = below ? '⬇️ More below' : '';
    } catch (e) {
      console.warn('Could not tell whether My cast has more below:', e);
    }
  }

  // A thumb scrolling the cards, or a sheet that changed size (a phone turned
  // sideways, the keyboard going away), can make "more below" true or false.
  container.addEventListener('scroll', updateMoreCue, true);
  /** @type {ResizeObserver | null} */
  let watcher = null;
  if (typeof ResizeObserver === 'function') {
    watcher = new ResizeObserver(() => updateMoreCue());
    watcher.observe(container);
  }

  /**
   * Take the tab away: every node and every picture URL it made.
   */
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    container.removeEventListener('scroll', updateMoreCue, true);
    // Only a line this tab made goes with it: one it found beside the panel
    // belongs to the drawing that is still there.
    if (!sitting) more.remove();
    if (watcher) watcher.disconnect();
    // A sync still waiting on its first-upload question is answered "no", so
    // it finishes here instead of waiting for a button that no longer exists.
    if (mounted.sync && typeof mounted.sync.destroy === 'function') mounted.sync.destroy();
    keepOnly(new Set());
    for (const node of made) node.remove();
    made = [];
    container.textContent = '';
  }

  refresh().catch((e) => console.warn('Could not show My cast:', e));
  return { refresh, destroy };
}

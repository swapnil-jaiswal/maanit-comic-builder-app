/**
 * "⭐ Starter": pictures that come with Comic Studio (plan NEXT-WAVE 2.4, piece
 * 26). The family makes them in ChatGPT, the lead compresses them, and
 * `public/starter/manifest.json` lists them. A picked one is fetched and
 * imported through the SAME function a pasted picture uses
 * (`addPicture` in packages/images/index.js), so the bytes go into
 * `comic.assets` behind the size-budget guard and the asset entry and the
 * object are one undo step.
 *
 * The manifest is data from outside the editor, so every entry is checked
 * here and a bad one is dropped, never shown:
 *   { "items": [ { "file": "meadow.png", "label": "Meadow",
 *                  "shelf": "background", "width": 1600, "height": 900 } ] }
 *
 * Pure checks and one fetch; no other network, no state kept between picks.
 */
import { SHELF_TAGS } from '../../format/comic.js';
import { panelForPaste, rememberedPanel } from '../images/paste.js';

/** The most starter pictures the tab will ever show. */
export const STARTER_MAX = 24;
/** The longest name a starter picture may have, in letters. */
export const STARTER_LABEL_MAX = 40;
/** The tab's button face: one emoji and one word, as every tab in 🧺 My stuff. */
export const STARTER_TAB_LABEL = '⭐ Starter';
/** The two shelves a starter picture can be filed under, from the format. */
export const STARTER_SHELVES = SHELF_TAGS;
/** The undo label a starter picture arrives with. */
export const STARTER_LABEL = 'add starter picture';

/** A file name this tab will fetch: png or jpeg, no path trickery. */
const PICTURE_FILE = /^[A-Za-z0-9][A-Za-z0-9 _.-]*(?:\/[A-Za-z0-9][A-Za-z0-9 _.-]*)*\.(?:png|jpe?g)$/i;

/** @param {unknown} value @returns {value is string} */
function isText(value) {
  return typeof value === 'string';
}

/**
 * A size that can be trusted: a whole number of pixels, at least 1.
 * @param {unknown} value
 * @returns {number} the number, or 0 when it is not one
 */
function pixels(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= 20000 ? n : 0;
}

/**
 * Is this file name safe to put after `starter/`? It must be a plain relative
 * path of folder and file names, ending in .png or .jpg/.jpeg. `../x.png`, an
 * absolute path, a dot-file or a `.gif` is refused.
 * @param {unknown} file
 * @returns {boolean}
 */
export function starterFileOk(file) {
  if (!isText(file) || file.length === 0 || file.length > 120) return false;
  if (file.indexOf('\\') !== -1 || file.indexOf('//') !== -1) return false;
  if (!PICTURE_FILE.test(file)) return false;
  return file.split('/').every((part) => part !== '..' && part !== '.' && part.charAt(0) !== '.');
}

/**
 * Where a starter file lives in the site.
 * @param {string} file a checked name from the manifest, e.g. "props/lantern.png"
 * @returns {string} e.g. "/starter/props/lantern.png"
 */
export function starterPath(file) {
  const parts = String(file).split('/').map((part) => encodeURIComponent(part));
  // The site may be served from a folder (GitHub Pages serves /<repo>/), so
  // the path carries the site's base like every other site file does: a bare
  // "starter/..." would be read from the page's own address and 404.
  return `${import.meta.env.BASE_URL}starter/${parts.join('/')}`;
}

/**
 * The manifest's good entries, in order, at most STARTER_MAX of them.
 *
 * An entry survives only when its file is a png/jpeg under starter/, its
 * label is 1..40 letters, its shelf is "object" or "background" and its width
 * and height are real pixel counts. Anything else is dropped without a word:
 * a half-broken manifest still gives the child the pictures that do work.
 * @param {{ items?: unknown } | null | undefined} manifest
 * @returns {{ file: string, label: string, shelf: 'object' | 'background', width: number, height: number }[]}
 */
export function starterItems(manifest) {
  const list = manifest && typeof manifest === 'object' ? manifest.items : null;
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (out.length >= STARTER_MAX) break;
    if (!item || typeof item !== 'object') continue;
    if (!starterFileOk(item.file)) continue;
    const label = isText(item.label) ? item.label.trim() : '';
    if (!label || label.length > STARTER_LABEL_MAX) continue;
    if (!STARTER_SHELVES.includes(item.shelf)) continue;
    const width = pixels(item.width);
    const height = pixels(item.height);
    if (!width || !height) continue;
    out.push({ file: item.file, label, shelf: item.shelf, width, height });
  }
  return out;
}

/**
 * Fetch one starter picture and import it exactly like a paste: the same
 * `addPicture` function, the same size-budget guard, one undo step.
 *
 * The comic and the page are remembered before the fetch and the import is
 * dropped if either changed — including the child turning to another page,
 * which must not receive a picture meant for the page they left.
 * `deps.addPicture` is there for the unit test; the app uses the images package.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ file: string, label: string, shelf: string, width: number, height: number }} item
 * @param {{ addPicture?: Function }} [deps]
 * @returns {Promise<object | null>} the placed object, or null when it was dropped
 */
export async function importStarter(editor, item, deps = {}) {
  const checked = starterItems({ items: [item] })[0];
  if (!checked) throw new Error('That starter picture is not in the list.');
  const addPicture = deps.addPicture || (await import('../images/index.js')).addPicture;
  const comic = editor.comic;
  const page = editor.currentPage;
  // The page the picture is for, pinned before the fetch. It is added to that
  // page and no other: if the child has turned to a different page in the
  // meantime, the picture belongs to a page they are no longer looking at, and
  // it is dropped quietly rather than jumping onto the page now shown.
  const pageId = page ? page.id : null;
  const stillWanted = () => editor.comic === comic
    && !!page && comic.pages.includes(page) && editor.currentPageId === pageId;
  // Where it goes is decided before the fetch, from what the child can see
  // right now, exactly as a paste decides it: the panel of the one selected
  // object, else the panel this page last used, else the page itself.
  const selected = page && Array.isArray(page.objects)
    ? page.objects.filter((object) => editor.selection.includes(object.id))
    : [];
  const target = page ? panelForPaste(page, selected, rememberedPanel(editor.currentPageId)) : null;
  const response = await fetch(starterPath(checked.file));
  if (!response || !response.ok) throw new Error('That starter picture could not be found.');
  const blob = await response.blob();
  if (!blob || (blob.type !== 'image/png' && blob.type !== 'image/jpeg')) {
    throw new Error('That starter picture is not a PNG or JPEG.');
  }
  if (!stillWanted()) return null;
  return addPicture(editor, blob, checked.width, checked.height, stillWanted, {
    panelId: target ? target.id : null,
    label: STARTER_LABEL,
  });
}

/**
 * The "⭐ Starter" tab button, or null when the manifest has no good items —
 * an empty manifest means the child never sees a tab that leads nowhere.
 * @param {HTMLElement} tablist the dialog's tab strip
 * @param {{ items?: unknown } | null | undefined} manifest
 * @param {(button: HTMLButtonElement, items: object[]) => void} onOpen
 * @returns {HTMLButtonElement | null}
 */
export function appendStarterTab(tablist, manifest, onOpen) {
  const items = starterItems(manifest);
  if (!items.length) return null;
  if (!tablist || typeof document === 'undefined') return null;
  const button = document.createElement('button');
  // Same shape as the dialog's other tabs (index.js gives every tab this
  // class: 44 px tall, 18 px text), so the new tab looks like the old ones.
  button.type = 'button';
  button.className = 'mychars-tab';
  button.id = 'mychars-tab-starter';
  button.setAttribute('role', 'tab');
  button.setAttribute('aria-selected', 'false');
  button.textContent = STARTER_TAB_LABEL;
  button.title = 'Pictures that come with Comic Studio. Tap one to add it.';
  button.addEventListener('click', () => onOpen(button, items));
  tablist.append(button);
  return button;
}

/**
 * Fill the dialog's body with the starter shelf: one big button per picture
 * (its picture, its name), then a tip. A tap adds the picture to the page and
 * closes the dialog, as picking a kept picture does.
 * @param {HTMLElement} body the dialog's body element
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ items?: unknown } | null | undefined} manifest
 * @param {{ say?: (text: string) => void, close?: () => void, deps?: object }} [options]
 * @returns {HTMLElement} the grid that was filled
 */
export function renderStarter(body, editor, manifest, options = {}) {
  const say = typeof options.say === 'function' ? options.say : () => {};
  const close = typeof options.close === 'function' ? options.close : () => {};
  const items = starterItems(manifest);
  body.textContent = '';
  const grid = document.createElement('div');
  grid.className = 'mychars-grid';
  for (const item of items) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'mychars-btn mychars-pick';
    card.setAttribute('aria-label', `Add ${item.label}`);
    card.title = `${item.label} — a picture that comes with Comic Studio.`;
    const img = document.createElement('img');
    img.className = 'mychars-thumb';
    img.alt = '';
    img.loading = 'lazy';
    img.src = starterPath(item.file); // a site file: nothing to free later
    const name = document.createElement('span');
    name.className = 'mychars-name';
    name.textContent = item.label;
    card.append(img, name);
    card.addEventListener('click', () => {
      say('');
      card.disabled = true;
      importStarter(editor, item, options.deps || {})
        .then((object) => {
          card.disabled = false;
          if (object) close();
        })
        .catch((e) => {
          card.disabled = false;
          console.warn('Could not add the starter picture:', e);
          say(e && e.message ? e.message : 'That starter picture could not be added.');
        });
    });
    grid.append(card);
  }
  body.append(grid);
  const tip = document.createElement('p');
  tip.className = 'mychars-tip';
  tip.textContent = 'These pictures come with Comic Studio. Tap one to put it on the page.';
  body.append(tip);
  return grid;
}

/**
 * "🧺 My stuff": an object or a background is an ordinary picture entry in
 * `comic.assets`, tagged with three optional fields — `shelf` ('object' or
 * 'background'), `label` (a name the child typed) and `shelvedAt` (an ISO
 * time).
 *
 * The format does not change: `validateComic` ignores fields it does not know
 * on an asset entry, every save path writes the whole entry, and an older app
 * keeps the three fields as they are. So an old comic opens with no shelf
 * items, and a new one opens in the old app with the shelf simply not shown.
 *
 * Pure: no DOM, no network, unit-tested in a node environment
 * (test/packages/mychars-shelf.test.js).
 */
import { fitInBox, pastePlace } from '../images/paste.js';
import { placeInFrame } from '../../core/placeInPanel.js';
import { MAX_SHELF_LABEL, SHELF_TAGS } from '../../format/comic.js';
import { chargeGrowth, guardGrowth, jsonBytes } from '../../core/sizeBudget.js';
import { STARTER_TAB_LABEL, appendStarterTab, renderStarter, starterItems } from './starter.js';

/** The two shelves, in the order the dialog shows them (defined once in the format). */
export const SHELVES = SHELF_TAGS;
export { MAX_SHELF_LABEL };
/** How many pictures one shelf can hold. */
export const MAX_SHELF_ITEMS = 100;

/**
 * The "⭐ Starter" tab is a fourth tab of 🧺 My stuff, but only when the
 * manifest the site ships has good pictures in it: an empty manifest means no
 * tab (plan NEXT-WAVE 2.4). Its label, button and body live in ./starter.js;
 * this is the one place 🧺 My stuff needs to ask about it.
 */
export const STARTER_TAB = Object.freeze({ id: 'starter', label: STARTER_TAB_LABEL });

/**
 * The extra tabs this dialog should show, after the three fixed ones.
 * `starterTabs(manifest)` is `[]` for an empty (or broken) manifest.
 * @param {{ items?: unknown } | null | undefined} manifest the parsed public/starter/manifest.json
 * @returns {{ id: string, label: string }[]}
 */
export function starterTabs(manifest) {
  return starterItems(manifest).length ? [{ ...STARTER_TAB }] : [];
}

export { appendStarterTab, renderStarter, starterItems };

/**
 * Which shelf an asset entry is on, or '' for a plain picture.
 * @param {{ shelf?: string } | undefined | null} entry
 * @returns {'object' | 'background' | ''}
 */
export function shelfOf(entry) {
  const shelf = entry && entry.shelf;
  return SHELVES.includes(shelf) ? shelf : '';
}

/**
 * A real name for a shelf item: control and format characters become spaces,
 * spaces collapse, the ends are trimmed, and the rest is cut to
 * MAX_SHELF_LABEL letters.
 * @param {unknown} value
 * @returns {string}
 */
export function shelfLabel(value) {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ');
  return clean.trim().slice(0, MAX_SHELF_LABEL).trim();
}

/**
 * The pictures on one shelf, newest first. A missing `shelvedAt` counts as '',
 * and two entries with the same time keep the later key first, so the order
 * never depends on the sort being stable.
 * @param {{ assets?: Record<string, object> } | null | undefined} comic
 * @param {'object' | 'background'} shelf
 * @returns {{ hash: string, mime: string, width: number, height: number }[]}
 */
export function shelfItems(comic, shelf) {
  const assets = comic && comic.assets;
  if (!assets) return [];
  const found = [];
  let key = -1;
  for (const hash of Object.keys(assets)) {
    key += 1;
    const entry = assets[hash];
    if (!entry || shelfOf(entry) !== shelf) continue;
    found.push({ entry, key, at: typeof entry.shelvedAt === 'string' ? entry.shelvedAt : '' });
  }
  found.sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    return b.key - a.key;
  });
  return found.map((item) => item.entry);
}

/**
 * The command that puts a picture on a shelf, moves it to the other shelf, or
 * takes it off both.
 *
 * It REPLACES the asset entry with a fresh copy instead of changing it in
 * place, so undo can put the very same old object back and nothing else that
 * holds the old entry can see it change.
 * @param {object} comic
 * @param {string} hash
 * @param {{ shelf: 'object' | 'background' | null, label?: string }} props
 * @param {() => string} [now] the clock, for the unit test
 * @returns {{ label: string, kind: string, assetHash: string, do: () => void, undo: () => void }}
 */
export function shelfCommand(comic, hash, props, now = () => new Date().toISOString()) {
  const shelf = props ? props.shelf : null;
  const label = props ? props.label : '';
  /** The entry as it was before `do`, kept for undo. */
  let previous = null;
  /** The exact compact-JSON bytes this command's last do() added (or took away). */
  let delta = 0;
  return {
    label: 'keep picture',
    kind: 'shelf',
    assetHash: hash,
    do() {
      const assets = comic && comic.assets;
      if (!assets || !Object.prototype.hasOwnProperty.call(assets, hash)) {
        throw new Error('That picture is not in this comic.');
      }
      if (shelf !== null && !SHELVES.includes(shelf)) {
        throw new Error('That is not a kind of My stuff.');
      }
      const before = assets[hash];
      let next;
      if (shelf === null) {
        next = { ...before };
        delete next.shelf;
        delete next.label;
        delete next.shelvedAt;
      } else {
        const alreadyOnIt = shelfOf(before) === shelf;
        if (!alreadyOnIt && shelfItems(comic, shelf).length >= MAX_SHELF_ITEMS) {
          throw new Error(`My stuff can hold up to ${MAX_SHELF_ITEMS} ${shelf}s.`);
        }
        next = { ...before, shelf, label: shelfLabel(label), shelvedAt: now() };
      }
      // The shelf fields are bytes too: a comic near the ceiling must refuse
      // the growth, and a shrink is always allowed (sizeBudget.js).
      const change = jsonBytes(next) - jsonBytes(before);
      guardGrowth(comic, change);
      previous = before;
      delta = change;
      assets[hash] = next;
      chargeGrowth(comic, delta);
      comic.updatedAt = new Date().toISOString();
    },
    undo() {
      if (!previous) return;
      comic.assets[hash] = previous;
      chargeGrowth(comic, -delta);
      previous = null;
      comic.updatedAt = new Date().toISOString();
    },
  };
}

/**
 * Where a kept object goes: fitted into the middle half of the panel (or of
 * the page when there is no panel), so it has room around it to move.
 * @param {number} width  the picture's own width in pixels
 * @param {number} height the picture's own height in pixels
 * @param {{ width: number, height: number }} pageSize
 * @param {{ id: string, x: number, y: number, w: number, h: number } | null} panel
 * @returns {{ x: number, y: number, w: number, h: number, panelId: string | null }}
 */
export function objectPlace(width, height, pageSize, panel) {
  const target = panel || { x: 0, y: 0, w: pageSize.width, h: pageSize.height };
  const box = {
    x: target.x + target.w / 4,
    y: target.y + target.h / 4,
    w: target.w / 2,
    h: target.h / 2,
  };
  return { ...fitInBox(width, height, box), panelId: panel ? panel.id : null };
}

/**
 * Where a kept background goes: the whole panel (or the whole page), with the
 * whole picture visible.
 * @param {number} width
 * @param {number} height
 * @param {{ width: number, height: number }} pageSize
 * @param {{ id: string, x: number, y: number, w: number, h: number } | null} panel
 * @returns {{ x: number, y: number, w: number, h: number, panelId: string | null }}
 */
export function backgroundPlace(width, height, pageSize, panel) {
  return pastePlace(width, height, pageSize, panel);
}

/**
 * Where a picture that is landing from My stuff goes, when the caller knows the
 * frame it should land in: the same helper the paste and the drop use
 * (src/core/placeInPanel.js), so one rule puts everything on a panel floor.
 * @param {'character' | 'object' | 'background'} kind
 * @param {number} width  the picture's own width in pixels
 * @param {number} height the picture's own height in pixels
 * @param {{ id: string | null, x: number, y: number, w: number, h: number }} frame
 * @returns {{ x: number, y: number, w: number, h: number, panelId: string | null }}
 */
export function landingPlace(kind, width, height, frame) {
  return placeInFrame(kind, width, height, frame);
}

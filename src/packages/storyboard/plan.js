/**
 * Storyboard planning (plan B2 point 4, item C2, milestone M3).
 *
 * The child types story beats and dialogue; this module turns that into plain
 * page and object data that the editor can add as one undo step.
 *
 * Pure functions only: no DOM, no Fabric.js and no editor, so the maths can be
 * unit tested (see test/packages/storyboard.test.js). Every value is in page
 * units (docs/FORMAT.md), and every object stays inside its panel.
 *
 * @typedef {{ who: string, says: string }} Line
 * @typedef {{ id: string, what: string, lines: Line[], text?: string }} Beat
 *   `text` is what the child typed in "Who says what?", kept as typed so a
 *   half-written line is not lost when the draft is saved and opened again.
 * @typedef {{ panelsPerPage: number, beats: Beat[] }} Storyboard
 * @typedef {{ x: number, y: number, w: number, h: number }} Rect
 */

import { newId } from '../../format/comic.js';
import { shapeOf } from '../../format/shapes.js';
import { layoutFor, panelsForLayout, reservesStoryText } from '../panels/layouts.js';

/** How many panels a page made by the storyboard may have. */
export const PANEL_COUNTS = Object.freeze([1, 2, 3, 4]);
/** Three panels a page, like the sample comic. */
export const DEFAULT_PANELS_PER_PAGE = 3;
/** A comic has at most 60 pages, so 60 beats is already plenty. */
export const MAX_BEATS = 60;
/** Most lines of dialogue one beat may hold. */
export const MAX_LINES_PER_BEAT = 4;
/** Most letters a beat's "What happens?" may hold, so its caption stays readable. */
export const MAX_WHAT = 140;
/** The format's limit for one text field (docs/FORMAT.md). */
const MAX_TEXT = 2000;

/** Rough width of one caption character at its usual size, in page units. */
const CAPTION_CHAR_WIDTH = 20;
/** Line height used when guessing how tall a caption needs to be. */
const CAPTION_LINE_HEIGHT = 42;

/**
 * Turn typed lines such as "JJ: Look, a map!" into { who, says } pairs.
 * A line with no colon is all speech. Blank lines are skipped, text is
 * trimmed, and a beat keeps at most MAX_LINES_PER_BEAT lines.
 * @param {unknown} text
 * @returns {Line[]}
 */
export function parseLines(text) {
  const lines = [];
  if (typeof text !== 'string') return lines;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(':');
    const who = at < 0 ? '' : line.slice(0, at).trim();
    const says = (at < 0 ? line : line.slice(at + 1)).trim().slice(0, MAX_TEXT);
    // "JJ:" with nothing after it is not something anyone can say.
    if (!says) continue;
    lines.push({ who, says });
    if (lines.length >= MAX_LINES_PER_BEAT) break;
  }
  return lines;
}

/**
 * How many spoken lines a "Who says what?" box holds, with no limit, so the
 * dialog can say when some will not fit in the panel.
 * @param {unknown} text
 * @returns {number}
 */
export function spokenLineCount(text) {
  if (typeof text !== 'string') return 0;
  let count = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(':');
    if ((at < 0 ? line : line.slice(at + 1)).trim()) count += 1;
  }
  return count;
}

/**
 * The text to show in a "Who says what?" box for these lines.
 * @param {Line[]} lines
 * @returns {string}
 */
export function formatLines(lines) {
  if (!Array.isArray(lines)) return '';
  return lines
    .filter((line) => line && typeof line.says === 'string' && line.says.trim() !== '')
    .map((line) => (line.who ? `${line.who.trim()}: ${line.says.trim()}` : line.says.trim()))
    .join('\n');
}

/**
 * @param {unknown} n
 * @returns {number} 1, 2, 3 or 4, defaulting to 3
 */
export function clampPanels(n) {
  const value = Number(n);
  return PANEL_COUNTS.includes(value) ? value : DEFAULT_PANELS_PER_PAGE;
}

/**
 * A brand new, empty beat.
 * @returns {Beat}
 */
export function newBeat() {
  return { id: newId('beat'), what: '', lines: [] };
}

/**
 * Turn anything that came out of localStorage (or an older draft) into a
 * usable storyboard. Bad data never throws, it is dropped.
 * @param {unknown} raw
 * @returns {Storyboard}
 */
export function normaliseBoard(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {};
  const beats = Array.isArray(source.beats) ? source.beats.slice(0, MAX_BEATS) : [];
  return {
    panelsPerPage: clampPanels(source.panelsPerPage),
    beats: beats.map((beat) => {
      const item = beat !== null && typeof beat === 'object' ? beat : {};
      const lines = Array.isArray(item.lines)
        ? item.lines
            .slice(0, MAX_LINES_PER_BEAT)
            .map((line) => ({
              who: typeof line?.who === 'string' ? line.who.slice(0, MAX_TEXT) : '',
              says: typeof line?.says === 'string' ? line.says.slice(0, MAX_TEXT) : '',
            }))
            .filter((line) => line.says.trim() !== '')
        : [];
      const beatOut = {
        id: typeof item.id === 'string' && item.id ? item.id : newId('beat'),
        what: typeof item.what === 'string' ? item.what.slice(0, MAX_WHAT) : '',
        lines,
      };
      if (typeof item.text === 'string') {
        beatOut.text = item.text.slice(0, MAX_TEXT * MAX_LINES_PER_BEAT);
        // The typed text is the truth: the lines always come from it.
        beatOut.lines = parseLines(beatOut.text);
      }
      return beatOut;
    }),
  };
}

/**
 * The beats that have something in them. Empty cards are not made into pages,
 * so a child can leave a beat blank while thinking.
 * @param {Storyboard} board
 * @returns {Beat[]}
 */
export function filledBeats(board) {
  const beats = board && Array.isArray(board.beats) ? board.beats : [];
  return beats
    .filter((beat) => beat && ((typeof beat.what === 'string' && beat.what.trim() !== '') ||
      (Array.isArray(beat.lines) && beat.lines.some((line) => line && String(line.says || '').trim() !== ''))))
    .slice(0, MAX_BEATS);
}

/**
 * How many pages this storyboard would make.
 * @param {Storyboard} board
 * @returns {number}
 */
export function pageCount(board) {
  const beats = filledBeats(board);
  if (beats.length === 0) return 0;
  return Math.ceil(beats.length / clampPanels(board && board.panelsPerPage));
}

/**
 * The little live summary, for example "6 beats → 2 pages".
 * @param {Storyboard} board
 * @returns {string}
 */
export function summaryText(board) {
  const beats = filledBeats(board).length;
  const pages = pageCount(board);
  return `${beats} ${beats === 1 ? 'beat' : 'beats'} → ${pages} ${pages === 1 ? 'page' : 'pages'}`;
}

/**
 * The character each line speaks as, in the order they first speak.
 * @param {Line[]} lines
 * @param {object[]} characters the comic's characters
 * @returns {object[]} at most two characters
 */
function pickCast(lines, characters) {
  /** @type {Map<string, object>} */
  const byName = new Map();
  for (const character of characters || []) {
    if (!character || typeof character.id !== 'string' || typeof character.name !== 'string') continue;
    const key = character.name.trim().toLowerCase();
    if (key && !byName.has(key)) byName.set(key, character);
  }
  const cast = [];
  for (const line of lines) {
    const key = String(line.who || '').trim().toLowerCase();
    if (!key) continue;
    const character = byName.get(key);
    if (!character) continue;
    if (cast.some((c) => c.id === character.id)) continue;
    cast.push(character);
    if (cast.length === 2) break;
  }
  return cast;
}

/**
 * Lay out one beat inside one panel: a caption at the top left, the speaking
 * characters along the bottom, and one bubble per line stacked down the panel.
 * Characters go first so the words sit on top of them.
 * @param {Beat} beat
 * @param {Rect} rect
 * @param {object[]} characters
 * @param {number} panelIndex
 * @returns {{ panelIndex: number, panel: Rect, what: string, objects: object[] }}
 */
function planBeat(beat, rect, characters, panelIndex) {
  const what = typeof beat.what === 'string' ? beat.what.trim().slice(0, MAX_WHAT) : '';
  const lines = Array.isArray(beat.lines)
    ? beat.lines.filter((line) => line && String(line.says || '').trim() !== '').slice(0, MAX_LINES_PER_BEAT)
    : [];
  /** @type {object[]} */
  const objects = [];

  // A margin inside the panel, so no frame line lands on the drawing.
  const pad = Math.max(10, Math.round(Math.min(rect.w, rect.h) * 0.045));
  const gap = Math.max(8, Math.round(pad * 0.5));
  const inner = {
    x: rect.x + pad,
    y: rect.y + pad,
    w: Math.max(1, rect.w - pad * 2),
    h: Math.max(1, rect.h - pad * 2),
  };
  const tailLength = Math.max(14, Math.min(26, Math.round(gap * 2)));
  const cast = pickCast(lines, characters);
  // Characters are the stars of a panel: give them a good share of it.
  const bandH = cast.length ? Math.max(60, Math.round(inner.h * 0.42)) : 0;

  if (cast.length) {
    const maxW = Math.floor((inner.w - gap) / cast.length);
    const w = Math.max(20, Math.min(Math.round(bandH / 2), maxW));
    const h = Math.min(bandH, w * 2);
    cast.forEach((character, i) => {
      const x = cast.length === 1 ? inner.x + inner.w - w : i === 0 ? inner.x : inner.x + inner.w - w;
      objects.push({
        type: 'character',
        characterId: character.id,
        expression: 'happy',
        x: Math.round(x),
        y: Math.round(inner.y + inner.h - h),
        w: Math.round(w),
        h: Math.round(h),
      });
    });
  }

  let captionH = 0;
  if (what) {
    // As wide as the words need (up to most of the panel), so short words
    // get a small box with big, readable letters.
    const w = Math.min(Math.round(inner.w * 0.82), Math.max(160, what.length * CAPTION_CHAR_WIDTH + 40));
    const perLine = Math.max(8, Math.floor(w / CAPTION_CHAR_WIDTH));
    const rows = Math.max(1, Math.min(8, Math.ceil(what.length / perLine)));
    captionH = Math.max(80, Math.min(Math.floor(rect.h / 3), 28 + rows * CAPTION_LINE_HEIGHT));
    objects.push({ type: 'caption', text: what.slice(0, MAX_TEXT), x: Math.round(inner.x), y: Math.round(inner.y), w, h: captionH });
  }

  if (lines.length) {
    const top = inner.y + captionH + (captionH ? gap : 0);
    const bottom = inner.y + inner.h - (cast.length ? bandH + gap : tailLength);
    const n = lines.length;
    const shown = new Set(cast.map((c) => c.name.trim().toLowerCase()));
    // Where each drawn character stands, so a bubble sits on its speaker's side.
    /** @type {Map<string, boolean>} name to "stands on the left" */
    const sideOf = new Map();
    cast.forEach((character, i) => sideOf.set(character.name.trim().toLowerCase(), cast.length === 2 && i === 0));
    // A drawn speaker's bubble sits on their side, tail down toward them.
    // Other lines alternate, down-left then down-right, like a chat.
    const sides = lines.map((line, i) => {
      const key = String(line.who || '').trim().toLowerCase();
      return sideOf.has(key) ? sideOf.get(key) : i % 2 === 0;
    });
    // Two columns that zig-zag down the panel: each bubble starts at least
    // half a step below the one before, and below the last one in its own
    // column. Start with tall bubbles and shrink them (never below 70) until
    // the stack fits above the characters.
    const place = (h) => {
      const step = (h + gap) / 2;
      const colBottom = { true: -Infinity, false: -Infinity };
      let prev = top - step;
      const ys = sides.map((left) => {
        const y = Math.max(prev + step, colBottom[left] + gap, top);
        colBottom[left] = y + h;
        prev = y;
        return y;
      });
      return { ys, end: Math.max(colBottom.true, colBottom.false) };
    };
    let h = Math.max(70, Math.min(220, Math.floor(bottom - top)));
    let laid = place(h);
    while (laid.end > bottom && h > 70) {
      h = Math.max(70, h - 4);
      laid = place(h);
    }
    const w = n === 1 ? Math.min(Math.round(inner.w * 0.62), Math.round(h * 3.2)) : Math.round((inner.w - gap) * 0.5);
    lines.forEach((line, i) => {
      const left = sides[i];
      const who = String(line.who || '').trim();
      // A speaker with no character drawn in the panel keeps their name, so
      // the reader still knows who is talking.
      const text = who && !shown.has(who.toLowerCase()) ? `${who}: ${line.says}` : line.says;
      objects.push({
        type: 'bubble',
        style: 'speech',
        text: text.slice(0, MAX_TEXT),
        align: 'left',
        x: Math.round(left ? inner.x : inner.x + inner.w - w),
        // Never let a stack of bubbles leave the panel.
        y: Math.round(Math.max(inner.y, Math.min(laid.ys[i], inner.y + inner.h - h))),
        w,
        h,
        tail: { x: Math.round(w * (left ? 0.16 : 0.84)), y: h + tailLength },
      });
    });
  }

  return { panelIndex, panel: { x: rect.x, y: rect.y, w: rect.w, h: rect.h }, what, objects };
}

/**
 * The pages the storyboard would make, as plain data with no ids.
 * The caller makes the objects with createObject() and adds them to a page.
 *
 * @param {Storyboard} board
 * @param {{ width: number, height: number }} pageSize
 * @param {object[]} [characters] the comic's characters
 * @returns {{ layout: string, beats: { panelIndex: number, panel: Rect, what: string, objects: object[] }[] }[]}
 */
export function pagesFromStoryboard(board, pageSize, characters = []) {
  const perPage = clampPanels(board && board.panelsPerPage);
  const beats = filledBeats(board);
  const shape = shapeOf(pageSize);
  const pages = [];
  for (let start = 0; start < beats.length; start += perPage) {
    const group = beats.slice(start, start + perPage);
    // The pages take the layout of the comic's own shape, so a Wide comic
    // gets w3 rather than 3 and its panels are the wide rectangles.
    const layout = layoutFor(String(group.length), shape);
    const rects = panelsForLayout(layout, pageSize, {
      titleBar: false,
      storyText: reservesStoryText(layout),
    });
    pages.push({
      layout,
      beats: group.map((beat, i) => planBeat(beat, rects[i], characters, i)),
    });
  }
  return pages;
}

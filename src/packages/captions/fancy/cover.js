/**
 * The "Make my cover title" start: a Hero title across the top of the page-1
 * panel and an empty Ribbon subtitle under it, ready to type.
 */
import { createObject } from '../../../format/comic.js';

/** What the title says when the comic has none. */
const FALLBACK_TITLE = 'My Comic';
/** Longest title put on the cover (a caption's text limit is far larger). */
const MAX_TITLE = 60;
/** The page's usual panel when no frame is given. */
const DEFAULT_FRAME = { x: 0, y: 0, w: 1240, h: 800 };

/**
 * The two caption objects of a cover: [heroCaption, ribbonCaption].
 * They are plain captions with `fancy` fields; the caller adds them (one undo
 * step) to the page.
 * @param {{ title?: string }} comic
 * @param {object} [page] unused for now; the frame decides the place
 * @param {{ x: number, y: number, w: number, h: number }} [panelFrame] the page-1 panel
 * @returns {object[]} [heroCaption, ribbonCaption]
 */
export function coverTitleObjects(comic, page, panelFrame) {
  const f = panelFrame && Number.isFinite(panelFrame.w) && Number.isFinite(panelFrame.h)
    ? panelFrame : DEFAULT_FRAME;
  const fx = Number.isFinite(f.x) ? f.x : 0;
  const fy = Number.isFinite(f.y) ? f.y : 0;
  const margin = Math.round(f.w * 0.05);
  const w = Math.max(40, Math.round(f.w - margin * 2));
  const heroH = Math.max(30, Math.round(f.h * 0.24));
  const ribbonH = Math.max(20, Math.round(f.h * 0.1));
  const gap = Math.round(f.h * 0.02);
  const title = typeof comic?.title === 'string' && comic.title.trim().length > 0
    ? comic.title.trim().slice(0, MAX_TITLE) : FALLBACK_TITLE;
  const top = fy + Math.round(f.h * 0.03);
  const hero = createObject('caption', {
    x: fx + margin,
    y: top,
    w,
    h: heroH,
    text: title,
    align: 'center',
    fancy: { look: 'hero', colours: 'red', curve: 1, pop: false },
  });
  const ribbon = createObject('caption', {
    x: fx + margin,
    y: top + heroH + gap,
    w,
    h: ribbonH,
    text: '',
    align: 'center',
    fancy: { look: 'ribbon', colours: 'gold', curve: 0, pop: false },
  });
  return [hero, ribbon];
}

/**
 * Overflow warnings for a shape change (page shapes piece 5).
 *
 * Changing Tall to Wide or Square makes the page smaller in one direction, so
 * words can stop fitting. Nothing is hidden and nothing is lost silently: the
 * new page is measured with the same text maths the renderer uses, and every
 * place a word no longer fits is reported before the change is applied, so the
 * Change shape dialog can name the page (plan section 4, point 6).
 *
 * Three things are measured, all against the NEW page size and the NEW layout
 * of the plan:
 *  - story text (narration and dialogue): must still fit the new story box at
 *    the smallest size it may use, 16;
 *  - the title bar: its text is drawn at a fixed 60 and never shrinks, so it
 *    must be narrower than the new page minus the two side margins;
 *  - text objects (bubbles, captions and sound effects): their new box must
 *    still hold the words at the smallest size a text object may use, 8.
 *
 * Pure: no DOM, no Fabric.js and no editor. Text width is measured with the
 * same `measure(text, fontSize)` contract as core/textFit.js; the default is a
 * plain per-letter estimate of the comic font, and a caller with a canvas (the
 * dialog) can pass `canvasMeasure(family)` instead.
 */
import { PAGE_SIZES } from '../../format/shapes.js';
import { fitText } from '../../core/textFit.js';
import { metricsFor, storyTextBox } from '../panels/layouts.js';
import { storyLines } from '../captions/story.js';

/** The smallest and largest size the story text may use (as captions/story.js). */
const STORY_MIN_FONT = 16;
const STORY_MAX_FONT = 44;
/** The smallest size a text object may be shrunk to (plan section 4, point 3). */
const TEXT_MIN_FONT = 8;
const TEXT_MAX_FONT = 400;
/** The title bar draws its text at this fixed size and does not shrink it. */
const TITLE_FONT_SIZE = 60;
/** Object types that carry words and shrink their text to fit. */
const TEXT_TYPES = Object.freeze(['bubble', 'caption', 'sfx']);

/** @typedef {{ pageId: string, pageNumber: number, kind: 'story-text'|'title'|'text-object', objectId?: string }} Warning */

/**
 * Rough width of a string in the comic font, in page units, at one font size.
 * A letter is about half an em; `m` and `w` are wider, `i` and `l` narrower.
 * Only used when the caller has no canvas to measure with.
 * @param {string} text
 * @param {number} fontSize
 * @returns {number}
 */
export function estimateTextWidth(text, fontSize) {
  let em = 0;
  for (const ch of String(text)) {
    if (ch === ' ') em += 0.28;
    else if (',.:;\'!|iljtf'.includes(ch)) em += 0.3;
    else if ('mwMW@'.includes(ch)) em += 0.85;
    else if (ch >= 'A' && ch <= 'Z') em += 0.66;
    else em += 0.53;
  }
  return em * fontSize;
}

/** A finite number, else the fallback. */
function numberOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Everything in this plan that a child will not be able to read on the new
 * page, in the order the dialog shows it: by page number, then by kind
 * (`story-text`, `text-object`, `title`), then by object id.
 *
 * A page of the comic that the plan does not mention is never checked: the
 * plan is the whole answer to "what changes".
 *
 * @param {{ page: { width: number, height: number }, pages: object[] }} comic a v3 comic
 * @param {{ pageSize?: { width: number, height: number }, pages: Array<object> }} plan
 *   the result of planConversion (from piece 4)
 * @param {{ measure?: (text: string, fontSize: number) => number }} [options]
 * @returns {Warning[]}
 */
export function checkOverflow(comic, plan, { measure = estimateTextWidth } = {}) {
  const planned = plan && Array.isArray(plan.pages) ? plan.pages : [];
  if (!planned.length) return [];
  const pageSize = plan.pageSize && Number.isFinite(plan.pageSize.width)
    ? plan.pageSize
    : (comic && comic.page) || PAGE_SIZES.tall;
  const metrics = metricsFor(pageSize);
  const maxTitleWidth = pageSize.width - metrics.margin * 2;
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  const warnings = [];

  for (const wanted of planned) {
    const index = pages.findIndex((page) => page && page.id === wanted.pageId);
    if (index < 0) continue;
    const page = pages[index];
    const pageNumber = index + 1;
    const layout = typeof wanted.layout === 'string' ? wanted.layout : page.layout;

    const box = storyTextBox(pageSize, layout);
    const { narration, dialogue } = storyLines(page);
    const storyText = [narration, ...dialogue].filter((line) => line.length > 0).join('\n');
    if (box && storyText) {
      const fit = fitText(storyText, {
        width: box.w,
        height: box.h,
        min: STORY_MIN_FONT,
        max: STORY_MAX_FONT,
        measure,
      });
      if (!fit.fits) warnings.push({ pageId: page.id, pageNumber, kind: 'story-text' });
    }

    const title = page.titleBar && typeof page.titleBar.text === 'string'
      ? page.titleBar.text.trim()
      : '';
    if (title && measure(title, TITLE_FONT_SIZE) > maxTitleWidth) {
      warnings.push({ pageId: page.id, pageNumber, kind: 'title' });
    }

    for (const change of Array.isArray(wanted.objects) ? wanted.objects : []) {
      if (!change || typeof change.id !== 'string') continue;
      const object = (Array.isArray(page.objects) ? page.objects : [])
        .find((item) => item && item.id === change.id);
      if (!object || !TEXT_TYPES.includes(object.type)) continue;
      const text = typeof object.text === 'string' ? object.text.trim() : '';
      if (!text) continue;
      const patch = change.patch || {};
      const width = numberOr(patch.w, object.w);
      const height = numberOr(patch.h, object.h);
      if (!(width > 0) || !(height > 0)) continue;
      const fit = fitText(text, {
        width,
        height,
        min: TEXT_MIN_FONT,
        max: TEXT_MAX_FONT,
        measure,
      });
      if (!fit.fits) {
        warnings.push({ pageId: page.id, pageNumber, kind: 'text-object', objectId: object.id });
      }
    }
  }

  return warnings.sort((a, b) => a.pageNumber - b.pageNumber
    || compareKind(a.kind, b.kind)
    || String(a.objectId || '').localeCompare(String(b.objectId || '')));
}

/** A to Z, so the dialog's order never depends on the order warnings were found. */
function compareKind(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

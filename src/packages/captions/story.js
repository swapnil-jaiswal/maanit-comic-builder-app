/**
 * The story words of a page: the narration paragraph and the dialogue lines.
 *
 * Pure: no DOM and no Fabric.js, so the maths and the strings can be unit
 * tested (plan item A3). The story text is drawn by the "story-text" page
 * layer and typed into the "Story text" panel; both use these functions.
 *
 * The story box itself belongs to the panels package (it has to line up with
 * the panels), so it is imported from there rather than worked out twice.
 *
 * @typedef {object} StoryText
 * @property {string} narration      the narration paragraph, or "" when empty
 * @property {string[]} dialogue     display strings such as "JJ: Run!"
 */
import { MARGIN, STORY_TEXT_HEIGHT, storyTextBox } from '../panels/layouts.js';

/** Space between the story text and the page edge, in page units (tall page). */
export const STORY_MARGIN = MARGIN;

/** Height of the story text area at the foot of a page, in page units (tall). */
export { STORY_TEXT_HEIGHT };

/** Font size range the story text may use (page units). */
export const STORY_MIN_FONT = 16;
export const STORY_MAX_FONT = 44;

/**
 * Split a page into the words that go in the story box.
 * Empty narration and empty dialogue lines are dropped, so a page with no
 * story text draws nothing.
 * @param {object} page a format v1 page
 * @returns {StoryText}
 */
export function storyLines(page) {
  const narration = typeof page.narration === 'string' ? page.narration.trim() : '';
  const lines = Array.isArray(page.dialogue) ? page.dialogue : [];
  const dialogue = [];
  for (const line of lines) {
    if (!line || typeof line !== 'object') continue;
    const text = typeof line.text === 'string' ? line.text.trim() : '';
    if (!text) continue;
    const speaker = typeof line.speaker === 'string' ? line.speaker.trim() : '';
    dialogue.push(speaker ? `${speaker}: ${text}` : text);
  }
  return { narration, dialogue };
}

/**
 * True when the page has anything to draw in the story box.
 * @param {object} page
 * @returns {boolean}
 */
export function hasStoryText(page) {
  const { narration, dialogue } = storyLines(page);
  return narration.length > 0 || dialogue.length > 0;
}

/**
 * The area the story text is drawn in, or null for a page that has no story
 * box (a splash page fills the whole page with art). The numbers are the
 * shape's own (a Wide page has a 200-unit story box), from the panels package.
 * @param {{ width: number, height: number }} pageSize
 * @param {string} layout one of LAYOUTS in src/format/comic.js
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export { storyTextBox };

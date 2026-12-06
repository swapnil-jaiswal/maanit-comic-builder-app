import { describe, it, expect } from 'vitest';
import { PAGE_SIZE } from '../../src/format/comic.js';
import { storyLines, hasStoryText, storyTextBox, STORY_MARGIN, STORY_TEXT_HEIGHT } from '../../src/packages/captions/story.js';

const page = (props = {}) => ({ narration: '', dialogue: [], layout: '1', ...props });

describe('storyLines', () => {
  it('gives the narration and the dialogue as display strings', () => {
    const story = storyLines(
      page({
        narration: '  The rocket was ready.  ',
        dialogue: [
          { speaker: 'JJ', text: 'Run!' },
          { speaker: 'Mum', text: 'Wait for me.' },
        ],
      }),
    );
    expect(story).toEqual({ narration: 'The rocket was ready.', dialogue: ['JJ: Run!', 'Mum: Wait for me.'] });
  });

  it('skips empty lines and keeps a line that has no speaker', () => {
    const story = storyLines(
      page({
        dialogue: [
          { speaker: 'JJ', text: '' },
          { speaker: '  ', text: '   ' },
          { speaker: '', text: 'Look up!' },
          { speaker: 'JJ', text: '  Wow  ' },
        ],
      }),
    );
    expect(story.narration).toBe('');
    expect(story.dialogue).toEqual(['Look up!', 'JJ: Wow']);
  });

  it('copes with missing fields', () => {
    expect(storyLines({})).toEqual({ narration: '', dialogue: [] });
    expect(storyLines(page({ narration: 7, dialogue: [null, { text: 3 }] }))).toEqual({ narration: '', dialogue: [] });
  });
});

describe('hasStoryText', () => {
  it('is true when there is anything to draw', () => {
    expect(hasStoryText(page())).toBe(false);
    expect(hasStoryText(page({ narration: 'Hi' }))).toBe(true);
    expect(hasStoryText(page({ dialogue: [{ speaker: 'JJ', text: 'Run!' }] }))).toBe(true);
    expect(hasStoryText(page({ narration: '   ' }))).toBe(false);
  });
});

describe('storyTextBox', () => {
  it('is null on a splash page', () => {
    expect(storyTextBox(PAGE_SIZE, 'splash')).toBeNull();
  });

  it('sits at the foot of a normal page', () => {
    expect(storyTextBox(PAGE_SIZE, '1')).toEqual({ x: 40, y: 1294, w: 1160, h: 420 });
    expect(storyTextBox(PAGE_SIZE, '4')).toEqual({
      x: STORY_MARGIN,
      y: PAGE_SIZE.height - STORY_MARGIN - STORY_TEXT_HEIGHT,
      w: PAGE_SIZE.width - STORY_MARGIN * 2,
      h: STORY_TEXT_HEIGHT,
    });
  });

  it('follows the page size it is given', () => {
    expect(storyTextBox({ width: 600, height: 800 }, '2')).toEqual({ x: 40, y: 340, w: 520, h: 420 });
  });
});

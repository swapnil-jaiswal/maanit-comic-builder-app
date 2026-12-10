/**
 * Piece A3b: the ChatGPT helper says Copy image -> come back -> Ctrl+V, not Download.
 * Fails today: STEPS still says 'Download the picture.' (prompt.js:40).
 * NOTE: test/packages/mychars-prompt.test.js:188 pins the old words; A3b updates that line too.
 */
import { describe, it, expect } from 'vitest';
import { STEPS } from '../../src/packages/mychars/prompt.js';

describe('STEPS', () => {
  it('takes the quick route: copy the image and paste it here', () => {
    expect(STEPS).toEqual([
      'Paste the words in ChatGPT.',
      'Right-click the picture → Copy image.',
      'Come back here and press Ctrl+V.',
    ]);
  });
  it('never sends him to Download', () => {
    expect(STEPS.join(' ')).not.toMatch(/download/i);
  });
});

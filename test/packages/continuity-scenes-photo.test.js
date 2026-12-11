import { describe, it, expect } from 'vitest';
import { continueBox, PHOTO_REASON } from '../../src/packages/aipicture/continuity/scenes.js';

describe('the reason line for a photo', () => {
  it('says the picture is copied, not sent by the app', () => {
    expect(PHOTO_REASON).toBe('The last scene is a photo, so it is not copied unless you tick the box.');
  });

  it('is the line the box shows for a photo', () => {
    const box = continueBox({ scene: { at: '2026-01-01T00:00:00.000Z', photo: true } });
    expect(box.ticked).toBe(false);
    expect(box.reason).toBe(PHOTO_REASON);
    expect(box.reason).not.toMatch(/\bsent\b/);
    expect(box.reason).toMatch(/not copied unless you tick the box/);
  });
});

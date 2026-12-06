import { describe, it, expect } from 'vitest';
import { sampleComic } from '../src/sample/sample.js';
import { validateComic } from '../src/format/comic.js';

describe('sample comic', () => {
  it('is a valid 3-page comic with a cover, story and recap', () => {
    const c = sampleComic();
    expect(validateComic(c)).toEqual({ ok: true, errors: [] });
    expect(c.pages.map((p) => p.kind)).toEqual(['cover', 'story', 'recap']);
  });
  it('keeps every object inside the page', () => {
    const c = sampleComic();
    for (const p of c.pages) for (const o of p.objects) {
      expect(o.x).toBeGreaterThanOrEqual(0);
      expect(o.y).toBeGreaterThanOrEqual(0);
      expect(o.x + o.w).toBeLessThanOrEqual(c.page.width);
      expect(o.y + o.h).toBeLessThanOrEqual(c.page.height);
    }
  });
});

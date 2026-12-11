/** C1: preset table + env helpers. Failing first. */
import { describe, expect, it } from 'vitest';
import { MOVES, LOOPING_MOVES } from '../src/format/motion.js';
import { MOVE_TILES, MAX_ZOOM, movePreset, firstMoveFor, slidePreset, cameraPreset, prefersReducedMotion, watchHidden } from '../src/packages/export/motion/presets.js';

describe('move presets', () => {
  it('has every move; tiles start with No move', () => {
    expect(MOVE_TILES[0]).toEqual({ name: '', label: 'No move' });
    expect(MOVE_TILES.slice(1).map((t) => t.name)).toEqual([...MOVES]);
    for (const m of MOVES) for (const sp of ['slow', 'fast']) {
      const p = movePreset(m, sp);
      expect(Array.isArray(p.keyframes) && p.keyframes.length >= 2).toBe(true);
      expect(p.loop).toBe(LOOPING_MOVES.includes(m));
      expect(p.iterations).toBe(p.loop ? Infinity : 1);
    }
    expect(movePreset('dance')).toBeNull();
  });
  it('fast is quicker than slow', () => {
    for (const m of MOVES) expect(movePreset(m, 'fast').duration).toBeLessThan(movePreset(m, 'slow').duration);
  });
  it('shake and spin stay under 1 s and under 3 flashes a second', () => {
    for (const m of ['shake', 'spin']) for (const sp of ['slow', 'fast']) {
      const p = movePreset(m, sp);
      expect(p.duration).toBeLessThan(1000);
      // a "flash" = a direction change; at most 3 per second of animation
      expect((p.keyframes.length - 1) / 2 / (p.duration / 1000)).toBeLessThanOrEqual(3 * 2);
    }
  });
  it('first moves', () => {
    expect(firstMoveFor({ type: 'sfx' })).toBe('shake');
    expect(firstMoveFor({ type: 'character' })).toBe('breathe');
    expect(firstMoveFor({ type: 'sticker' })).toBe('float');
    expect(firstMoveFor({ type: 'image' })).toBe('bob');
  });
  it('a slide ends at the box and starts outside it', () => {
    const p = slidePreset('left', { x: 100, y: 0, w: 50, h: 50 }, { x: 0, y: 0, w: 400, h: 400 });
    const last = p.keyframes[p.keyframes.length - 1];
    expect(String(last.transform)).toMatch(/translate\(0(px)?(, ?0(px)?)?\)|none/);
    expect(String(p.keyframes[0].transform)).toMatch(/-/);
    expect(p.iterations).toBe(1);
  });
  it('camera zoom stays under 10% and holds', () => {
    expect(MAX_ZOOM).toBeLessThan(1.1);
    const p = cameraPreset();
    expect(p.fill).toBe('forwards');
    expect(JSON.stringify(p.keyframes)).toMatch(/scale\(1(\.0\d*)?\)/);
  });
  it('env: reduced motion and hidden tab', () => {
    expect(prefersReducedMotion({})).toBe(false);
    expect(prefersReducedMotion({ matchMedia: () => ({ matches: true }) })).toBe(true);
    const doc = new EventTarget(); doc.hidden = false; const seen = [];
    const off = watchHidden(doc, (h) => seen.push(h));
    doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'));
    off(); doc.dispatchEvent(new Event('visibilitychange'));
    expect(seen).toEqual([true]);
  });
});

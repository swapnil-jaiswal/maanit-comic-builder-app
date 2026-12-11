/** C4: Read viewer wiring (export/index.js). Behaviour is proven by e2e-mobile/f3-integration.spec.js. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = readFileSync(resolve(process.cwd(), 'src/packages/export/index.js'), 'utf8');

describe('reader wiring', () => {
  it('imports the motion layer, reveal and env helpers', () => {
    expect(src).toMatch(/motion\/layer\.js'/);
    expect(src).toMatch(/motion\/reveal\.js'/);
    expect(src).toMatch(/prefersReducedMotion/);
    expect(src).toMatch(/watchHidden/);
  });
  it('has Pause, Replay and the Whole page switch', () => {
    for (const w of ['Pause', 'Replay', 'Whole page']) expect(src).toContain(w);
  });
  it('never uses a timer to advance panels', () => {
    expect(src).not.toMatch(/setInterval\(/);
  });
  it('holds a panel\'s moves until that panel is uncovered', () => {
    // One layer per reading stop, born paused, started from what has been shown.
    expect(src).toMatch(/motionGroups\(comic, page/);
    expect(src).toMatch(/entry\.stop < shown/);
    expect(src).toMatch(/reveal\.shown\(\)/);
    // The layer is held the moment it is mounted, not a beat later.
    expect(src).toMatch(/await mountMotion\([\s\S]{0,900}?layer\.pause\(\)/);
  });
});

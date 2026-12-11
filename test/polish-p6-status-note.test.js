/**
 * Polish P6, item 12: the yellow note goes by itself after about 4 seconds, and
 * "✅ <name> is in the panel." is a routine line (not one that waits for ✖).
 * Source checks: main.js is started for real only in the e2e spec
 * (e2e-mobile/polish-p6-note.spec.js), which checks the time and the place.
 * Fails on main: STATUS_MS is 6000 and the "is in the panel" line is sticky.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('the yellow note', () => {
  it('fades after about 4 seconds', () => {
    const m = read('src/main.js').match(/const STATUS_MS = (\d+);/);
    expect(m).toBeTruthy();
    expect(Number(m[1])).toBeGreaterThanOrEqual(3500);
    expect(Number(m[1])).toBeLessThanOrEqual(4500);
  });

  it('"is in the panel" never waits for ✖', () => {
    const source = read('src/packages/images/index.js');
    const lines = source.split('\n').filter((l) => /is in the panel/.test(l) && /tell\(/.test(l));
    expect(lines.length).toBeGreaterThan(0);
    // tell(text) is sticky by default; the success line must say false.
    for (const line of lines) expect(line).toMatch(/,\s*false\s*\)\s*;?\s*$/);
  });

  it('keeps main\u2019s place at the window\u2019s bottom edge, not above the strip', () => {
    // Lifting the note above the page strip broke the protected
    // e2e/shell-polish.spec.js:540, which wants a sticky message down in the
    // strip row, its top at or below the page's bottom edge; the parent's
    // decision is that the laptop's look stays and only the fade changes.
    const css = read('src/ui/app.css');
    const at = css.indexOf('.status {');
    expect(at).toBeGreaterThan(0);
    const rule = css.slice(at, css.indexOf('}', at));
    expect(rule).toMatch(/position:\s*fixed;/);
    expect(rule).toMatch(/bottom:\s*0\.5rem;/);
  });
});

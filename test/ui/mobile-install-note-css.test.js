/**
 * The first-run note's stylesheet (src/ui/mobile-install-note.css).
 *
 * The note is a flex column while it is shown, and that display beats the
 * browser's own rule for the `hidden` attribute. Without an explicit rule, a
 * child taps "Got it" and nothing happens: the note stays on the screen and
 * covers the page. These checks read the stylesheet itself.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const CSS = readFileSync(
  fileURLToPath(new URL('../../src/ui/mobile-install-note.css', import.meta.url)),
  'utf8',
);

/** The stylesheet without comments, so prose cannot confuse a scan. */
const BARE = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

describe('the first-run note on a phone', () => {
  it('hides itself at once when the note is marked hidden', () => {
    expect(BARE).toMatch(/\.install-note\[hidden\]\s*\{\s*display:\s*none;?\s*\}/);
  });

  it('puts that rule inside the phone/touch query, so the laptop gets nothing', () => {
    const at = BARE.indexOf('.install-note[hidden]');
    expect(at).toBeGreaterThan(-1);
    const before = BARE.slice(0, at);
    const open = [...before.matchAll(/@media[^{]*\{/g)].at(-1);
    expect(open, 'a rule outside the phone query').toBeTruthy();
    expect(open[0]).toMatch(/max-width:\s*700px/);
    // Nothing closed the query between its opening brace and this rule.
    const inside = before.slice(before.lastIndexOf('@media'));
    expect((inside.match(/\{/g) || []).length).toBeGreaterThan((inside.match(/\}/g) || []).length);
  });

  it('still shows the note as a flex column when it is not hidden', () => {
    expect(BARE).toMatch(/\.install-note\s*\{[\s\S]*?display:\s*flex;/);
  });
});

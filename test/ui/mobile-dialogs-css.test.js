/**
 * Phone dialogs (src/ui/mobile-dialogs.css): which screen height they may use.
 *
 * A phone's toolbars move, so the dialog is capped in dvh; a browser that has
 * never heard of dvh (or one whose on-screen keyboard is measured in vh) needs
 * the vh line first, or the cap is simply dropped and the dialog runs off the
 * screen with its Save button. The keyboard rule had only the dvh line.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const CSS = readFileSync(
  fileURLToPath(new URL('../../src/ui/mobile-dialogs.css', import.meta.url)),
  'utf8',
);

/** The stylesheet without comments, so prose cannot confuse a scan. */
const BARE = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of one rule, by its selector. */
function rule(selector) {
  const at = BARE.indexOf(selector);
  expect(at, `${selector} is not in the stylesheet`).toBeGreaterThan(-1);
  const open = BARE.indexOf('{', at);
  const close = BARE.indexOf('}', open);
  return BARE.slice(open + 1, close);
}

describe('a dialog while the keyboard is up', () => {
  it('has a vh fallback before its dvh maximum height', () => {
    const body = rule('html[data-keyboard="1"] dialog[open]');
    const vh = body.indexOf('max-height: calc(var(--kbd-height, 100vh) - 24px)');
    const dvh = body.indexOf('max-height: calc(var(--kbd-height, 100dvh) - 24px)');
    expect(vh, 'no vh fallback for a browser without dvh').toBeGreaterThan(-1);
    expect(dvh).toBeGreaterThan(-1);
    // The newer line comes second, so a browser that understands it wins.
    expect(vh).toBeLessThan(dvh);
  });
});

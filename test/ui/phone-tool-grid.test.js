// @vitest-environment jsdom
/**
 * Which tools a phone's Add grid offers.
 *
 * 📐 Change shape is no longer a tile on a phone: the page's shape is chosen at
 * the top of the 🔲 Layout pop-up instead, which opens the same dialog. The
 * tile is taken away by one CSS rule inside the phone query and behind
 * `data-phone`, so the laptop's rail - the one e2e/ clicks, and whose order
 * e2e/panel-colour.spec.js checks - keeps the tool in exactly its own place.
 *
 * A stylesheet test rather than a DOM test, because the whole point is that the
 * rail's markup is untouched: the tile is still rendered for the laptop, and
 * only a phone's stylesheet takes it off the grid.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { registry } from '../../src/core/registry.js';
// Importing the two packages registers their tools, which is what the rail lists.
import '../../src/packages/shapes/index.js';
import '../../src/packages/panels/index.js';

/** A path, not import.meta.url: in the jsdom environment that URL is not a file. */
const SHELL_CSS = readFileSync(join(process.cwd(), 'src/ui/mobile-shell.css'), 'utf8');
/** The laptop's own stylesheet: nothing in it may know this tool by name. */
const APP_CSS = readFileSync(join(process.cwd(), 'src/ui/app.css'), 'utf8');

/** The phone layout's query, as every phone piece writes it. */
const PHONE_QUERY = '@media (max-width: 700px), (max-height: 500px)';
/** The one selector that takes the tile off a phone's grid. */
const TILE = /#tools button\[data-tool=['"]change-shape['"]\]/;

/** A stylesheet without comments, so a `{` in prose cannot confuse a scan. */
function bare(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * The body of the top-level block that starts with exactly `prelude`.
 * `prelude` is matched with its ` {`, so `@media (max-width: 700px),
 * (max-height: 500px), (pointer: coarse)` is a different block.
 * @param {string} css
 * @param {string} prelude
 * @returns {string | null}
 */
function blockBody(css, prelude) {
  const text = bare(css);
  const at = text.indexOf(`${prelude} {`);
  if (at < 0) return null;
  const open = text.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return null;
}

describe('the phone tool grid', () => {
  it('does not offer Change shape on a phone', () => {
    const phone = blockBody(SHELL_CSS, PHONE_QUERY);
    expect(phone, 'the phone stylesheet has a phone block').not.toBeNull();
    // The rule sits inside the phone block, so a laptop never reads it...
    const rule = new RegExp(`[^{}]*${TILE.source}[^{}]*\\{[^}]*\\}`).exec(phone);
    expect(rule, 'the tile is taken off the phone grid').not.toBeNull();
    expect(rule[0]).toMatch(/display:\s*none/);
    // ...and it only reaches a page the phone shell has marked a phone.
    expect(rule[0]).toContain('html[data-phone]');
  });

  it('hides it in exactly one place, and never in the laptop\'s stylesheet', () => {
    expect(bare(SHELL_CSS).match(/change-shape/g)).toHaveLength(1);
    expect(bare(APP_CSS)).not.toContain('change-shape');
  });

  it('keeps it on the laptop rail, in the place e2e/ expects', () => {
    const ids = registry.list().map((tool) => tool.id);
    expect(ids).toContain('change-shape');
    // Same group and order as before, and still just before Layout.
    expect(registry.get('change-shape')).toMatchObject({ group: 'page', order: 8 });
    expect(ids.indexOf('change-shape')).toBeLessThan(ids.indexOf('layout'));
  });
});

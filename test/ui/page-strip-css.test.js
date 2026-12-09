// @vitest-environment jsdom
/**
 * The page strip's pictures on the laptop fit the strip.
 *
 * The strip is a row 7rem tall (src/ui/app.css), and a page is portrait (a
 * thumbnail is 120x170). Sized by its width, a picture was ~93 px tall inside a
 * 94 px button: it covered the button's lower border and, in the state the
 * owner photographed at 1366x768, the pictures ran off the bottom of the screen
 * with no lower edge at all. The fix is layout only -- the picture is sized by
 * the strip's height instead of its own width:
 *
 *   - inside the laptop-only block, `.page-thumb` takes `height: 100%` and its
 *     picture is `object-fit: contain`, so the whole picture (and the button's
 *     border under it) is inside the strip;
 *   - the base rules stay exactly as they were, so a window that is not the
 *     laptop keeps the strip it always had, and the phone tray
 *     (src/ui/mobile-pages.css) keeps its own thumb sizes.
 *
 * A stylesheet test rather than a DOM test, because the point is that no
 * markup, colour, border or shadow changed: only where the picture is drawn.
 * The measurement itself is mob-laptop-strip.spec.js, in a real browser at
 * 1366x768.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** A path, not import.meta.url: in the jsdom environment that URL is not a file. */
const APP_CSS = readFileSync(join(process.cwd(), 'src/ui/app.css'), 'utf8');
/** The phone's own stylesheet: it owns the tray's thumb sizes. */
const PAGES_CSS = readFileSync(join(process.cwd(), 'src/ui/mobile-pages.css'), 'utf8');

/** The phone layout's query, as src/canvas/pageStrip.js's PHONE_QUERY draws it. */
const PHONE_QUERY = '@media (max-width: 700px), (max-height: 500px)';
/**
 * The laptop's half of that: "not a phone", written as the exact complement of
 * the phone query -- wider than 700 px AND taller than 500 px.
 */
const LAPTOP_QUERY = '@media (min-width: 700.02px) and (min-height: 500.02px)';

/** A stylesheet without comments, so a `{` in prose cannot confuse a scan. */
function bare(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * The body of the top-level block that starts with exactly `prelude`.
 * `prelude` is matched with its ` {`, so a longer query with the same first
 * words is a different block.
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

/**
 * The declarations of the first rule for `selector` in `css`.
 * @param {string} css
 * @param {string} selector
 * @returns {string | null}
 */
function rule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const found = new RegExp(`(?:^|[{};])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(bare(css));
  return found ? found[1] : null;
}

describe('the laptop page strip', () => {
  it('sizes a page picture by the strip\'s height, in a laptop-only block', () => {
    const laptop = blockBody(APP_CSS, LAPTOP_QUERY);
    expect(laptop, 'src/ui/app.css has a block for everything that is not a phone').not.toBeNull();

    const thumb = rule(laptop, '.page-thumb');
    expect(thumb, 'the page button takes the strip\'s height').not.toBeNull();
    expect(thumb).toMatch(/height:\s*100%/);
    // The button's width is the strip's mark on the row: it does not move.
    expect(thumb).not.toMatch(/width/);

    const picture = rule(laptop, '.page-thumb img');
    expect(picture, 'the picture fills the button and letterboxes itself').not.toBeNull();
    expect(picture).toMatch(/height:\s*100%/);
    // Without contain the picture would be stretched to the portrait button's
    // box and distorted; with it, the whole picture is inside and keeps shape.
    expect(picture).toMatch(/object-fit:\s*contain/);
  });

  it('keeps the base rules the laptop is allowed to differ from', () => {
    const thumb = rule(APP_CSS, '.page-thumb');
    expect(thumb, 'the strip\'s button keeps its 4.6rem width').toMatch(/width:\s*4\.6rem/);
    expect(thumb).toMatch(/padding:\s*2px/);
    // No height on the base rule: a phone's tray sizes its own thumbs, and a
    // height here would be read by the tray too.
    expect(thumb, 'the base button has no height of its own').not.toMatch(/[^-]height:/);
    const picture = rule(APP_CSS, '.page-thumb img');
    expect(picture, 'a window that is not the laptop keeps the width-sized picture').toMatch(/width:\s*100%/);
    expect(picture).not.toMatch(/object-fit/);
  });

  it('leaves the phone tray its own thumb sizes', () => {
    const torch = blockBody(PAGES_CSS, PHONE_QUERY);
    expect(torch, 'the tray still has its phone block').not.toBeNull();
    const trayThumb = rule(torch, '.pages-list .page-thumb');
    expect(trayThumb, 'the tray still sizes its thumbs by width').toMatch(/width:\s*calc\(25%/);
    expect(trayThumb).not.toMatch(/object-fit/);
    // The complement is only a complement while the numbers match: if the
    // phone query changes, this block has to move with it.
    expect(bare(PAGES_CSS)).toContain(PHONE_QUERY);
    expect(bare(APP_CSS)).not.toContain(PHONE_QUERY);
  });

  it('changes no colour, border or shadow of the strip', () => {
    const laptop = blockBody(APP_CSS, LAPTOP_QUERY);
    expect(laptop, 'src/ui/app.css has a block for everything that is not a phone').not.toBeNull();
    expect(laptop).not.toMatch(/(?:^|[;{])\s*(?:color|background|border|box-shadow|outline|border-radius)\s*:/);
    const strip = rule(APP_CSS, '.pages');
    expect(strip, 'the strip keeps its top border').toMatch(/border-top:\s*2px solid var\(--ink\)/);
    expect(strip, 'the strip keeps its padding').toMatch(/padding:\s*0\.5rem/);
  });
});

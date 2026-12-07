/**
 * The phone stylesheet for the tool panels (src/ui/mobile-packages.css).
 *
 * The plan's hard gate is that a 1366x768 laptop is pixel-identical after the
 * phone work. That is easy to break silently: a rule outside a media query, or
 * a selector without the `html[data-phone]` prefix, would change the laptop's
 * panels and no laptop screenshot test would necessarily catch it. These
 * checks read the stylesheet itself, so the gate holds even for a rule nobody
 * looks at, and they pin the ten panels the plan names.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const CSS = readFileSync(
  fileURLToPath(new URL('../../src/ui/mobile-packages.css', import.meta.url)),
  'utf8',
);

/** The stylesheet without comments, so a `{` in prose cannot confuse a scan. */
function bare(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * The top-level blocks of a stylesheet: `{ atRule: '@media ...', body: '...' }`
 * for each, walking the braces so a nested block stays inside its parent.
 * @param {string} css
 * @returns {{ atRule: string, body: string }[]}
 */
function topLevelBlocks(css) {
  const text = bare(css);
  const blocks = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '{') {
      if (depth === 0) start = i;
      depth += 1;
    } else if (text[i] === '}') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        blocks.push({ atRule: text.slice(0, start).trim().split('}').pop().trim(), body: text.slice(start + 1, i) });
        start = -1;
      }
    }
  }
  return blocks;
}

/** Every selector at the top of a block (not inside an at-rule of its own). */
function selectorsIn(body) {
  const text = bare(body);
  const found = [];
  let depth = 0;
  let prelude = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '{') {
      if (depth === 0 && !prelude.trim().startsWith('@')) {
        found.push(prelude.trim());
      }
      depth += 1;
      prelude = '';
    } else if (ch === '}') {
      depth -= 1;
    } else if (depth === 0) {
      prelude += ch;
    }
  }
  return found;
}

/** Split a selector list into its own selectors, so each can be checked. */
function splitSelectors(list) {
  return list.split(',').map((part) => part.trim()).filter(Boolean);
}

describe('the phone stylesheet for the tool panels', () => {
  it('lives only inside the phone query, so a laptop gets nothing new', () => {
    const blocks = topLevelBlocks(CSS);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block.atRule.startsWith('@media')).toBe(true);
      const phone = /max-width:\s*700px/.test(block.atRule) || /max-height:\s*500px/.test(block.atRule);
      expect(phone, `a rule outside the phone query: ${block.atRule}`).toBe(true);
    }
  });

  it('keeps every selector behind html[data-phone], so a broken shell keeps the laptop look', () => {
    for (const block of topLevelBlocks(CSS)) {
      for (const list of selectorsIn(block.body)) {
        for (const selector of splitSelectors(list)) {
          expect(selector.startsWith('html[data-phone'), `not phone-gated: ${selector}`).toBe(true);
        }
      }
    }
  });

  it('dresses every tool panel the plan names', () => {
    const text = bare(CSS);
    for (const name of [
      '.characters-pop',
      '.captions-style',
      '.stickers-pop',
      '.panels-popover',
      '.panels-colour-popover',
      '.storyboard-dialog',
      '.shapes-dialog',
      '.sounds-bar',
      '.mychars-dialog',
      '.aipic-dialog',
    ]) {
      expect(text.includes(name), `${name} is not fitted for a phone`).toBe(true);
    }
  });

  it('caps a dialog in dvh as well as vh, for a phone whose own bars move', () => {
    const text = bare(CSS);
    expect(text).toMatch(/max-height:\s*calc\(100vh/);
    expect(text).toMatch(/max-height:\s*calc\(100dvh/);
  });
});

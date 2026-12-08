/**
 * The list under "Or open another one:" is hidden with the `hidden` attribute
 * (src/save/ui.js), and src/ui/app.css must let that attribute work.
 *
 * The parent's screenshot: the start box showed "Or open another one:" with
 * nothing under it, on a phone with one comic saved. Nothing was missing from
 * the code — `list.hidden = true` was set — but `.recent-list { display: flex }`
 * is an author rule and the browser's `[hidden] { display: none }` is a UA
 * rule, so the flex column won and the heading stayed on screen with no comic
 * under it. A unit test in jsdom cannot see that: jsdom has no layout and no
 * cascade for the UA stylesheet, so this reads the stylesheet itself.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

const CSS = readFileSync(fileURLToPath(new URL('../../src/ui/app.css', import.meta.url)), 'utf8');

/** The stylesheet without comments, so prose cannot confuse a scan. */
const BARE = CSS.replace(/\/\*[\s\S]*?\*\//g, '');

describe('a hidden recent list is really hidden', () => {
  it('keeps a rule that outranks its own display: flex', () => {
    // The list is a flex column, which is what beat the browser's rule...
    expect(BARE).toMatch(/\.recent-list\s*\{[^}]*display:\s*flex/);
    // ...and this is the one line that makes `list.hidden = true` mean
    // something: a class rule with [hidden] is more specific than the UA rule
    // and than `.recent-list` alone.
    expect(BARE).toMatch(/\.recent-list\[hidden\]\s*\{[^}]*display:\s*none/);
  });
});

/**
 * The phone suite's plumbing: the workflow that runs it (S10) and the strictness
 * of its laptop screenshots (S9).
 *
 * None of this runs on a child's machine, so a test keeps it honest: a job with
 * no timeout can hold a runner for an hour, a cache keyed on one lockfile
 * restores a store the other `npm ci` cannot use, and a screenshot allowance
 * that creeps back up lets a moved button through as "a few pixels".
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = new URL('../..', import.meta.url).pathname;

/** @param {string} path */
function read(path) {
  return readFileSync(join(root, path), 'utf8');
}

const indentOf = (line) => line.length - line.trimStart().length;

const WORKFLOW = read('.github/workflows/mobile-e2e.yml');
const CONFIG = read('e2e-mobile/playwright.config.js');
const LAPTOP_SPEC = read('e2e-mobile/laptop-same.spec.js');

/** The lines of the job called `name`, up to the next job. */
function jobLines(text, name) {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => line.trim() === `${name}:`);
  expect(at, `no ${name} job`).toBeGreaterThan(-1);
  const out = [];
  for (const line of lines.slice(at + 1)) {
    if (line.trim() && indentOf(line) === 2 && /^\s{2}\S/.test(line)) break;
    out.push(line);
  }
  return out;
}

describe('the phone suite workflow', () => {
  it('stops each group of projects after 25 minutes instead of an hour', () => {
    const lines = jobLines(WORKFLOW, 'mobile-e2e-tests').map((line) => line.trim());
    expect(lines).toContain('timeout-minutes: 25');
    expect(lines).toContain('fail-fast: false');
  });

  it('keeps the required "mobile-e2e" check, passing only when every group passed', () => {
    const lines = jobLines(WORKFLOW, 'mobile-e2e').map((line) => line.trim());
    expect(lines).toContain('needs: mobile-e2e-tests');
    expect(lines).toContain('if: always()');
    expect(lines.join('\n')).toContain('needs.mobile-e2e-tests.result');
  });

  it('caches both lockfiles, so each npm ci gets the store it needs', () => {
    expect(WORKFLOW).toMatch(/cache-dependency-path:\s*\|/);
    const at = WORKFLOW.indexOf('cache-dependency-path:');
    const after = WORKFLOW.slice(at).split('\n').slice(1, 4).join('\n');
    expect(after).toContain('package-lock.json');
    expect(after).toContain('e2e-mobile/package-lock.json');
  });

  it('still pins every action to a full commit SHA', () => {
    const uses = WORKFLOW.split('\n').filter((line) => /^\s*-?\s*uses:/.test(line));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/@[0-9a-f]{40}\s+#\s*v\d+/);
  });
});

describe('the laptop screenshots', () => {
  it('allow no stray pixels at all', () => {
    expect(CONFIG).toMatch(/maxDiffPixels:\s*0\b/);
    expect(LAPTOP_SPEC).toMatch(/maxDiffPixels:\s*0\b/);
  });

  it('compare pixels with no tolerance at all', () => {
    // A `\b` after the zero would also match "0.2": ask for the closing brace.
    expect(CONFIG).toMatch(/threshold:\s*0\s*\}/);
    expect(LAPTOP_SPEC).toMatch(/threshold:\s*0\s*\}/);
  });

  it('name the laptop save label in the state they record', () => {
    // The short words are the laptop's own; the long sentence belongs to a
    // phone, where the copy is how a comic reaches the home-screen app. What
    // says so is the assertion, not a mention anywhere in the file: a comment
    // that quoted the words would pass while the spec expected nothing.
    expect(LAPTOP_SPEC).toMatch(/const BRANCH_SAVE_LABEL = '💾 Save a copy';/);
    expect(LAPTOP_SPEC).toMatch(/toHaveText\(BRANCH_SAVE_LABEL\)/);
    expect(LAPTOP_SPEC).not.toContain('💾 Save an editable copy');
  });

  it("read main's own Save words from main's own save code, and never from a page", () => {
    // main renames the button as the page loads (src/save/ui.js), so its
    // index.html holds words no browser ever shows: reading the page would
    // name the wrong label and the guard would prove nothing.
    expect(LAPTOP_SPEC).not.toMatch(/origin\/main:index\.html/);
    expect(LAPTOP_SPEC).toContain("'src', 'save', 'ui.js'");
    // And a file it cannot read is an error, never a guessed label.
    expect(LAPTOP_SPEC).toMatch(/neither MAIN_BUILD_DIR nor origin\/main:src\/save\/ui\.js/);
  });
});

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
    // phone, where the copy is how a comic reaches the home-screen app. The
    // words are written once (src/save/labels.js) and imported, so a changed
    // word cannot drift between the button, this spec and the note's spec.
    expect(LAPTOP_SPEC).toMatch(/import \{ SAVE_SHORT_LABEL \} from '\.\.\/src\/save\/labels\.js';/);
    expect(LAPTOP_SPEC).toMatch(/const BRANCH_SAVE_LABEL = SAVE_SHORT_LABEL;/);
    expect(LAPTOP_SPEC).toMatch(/toHaveText\(BRANCH_SAVE_LABEL\)/);
    expect(LAPTOP_SPEC).not.toContain('💾 Save an editable copy');
    expect(read('e2e-mobile/install-note-words.spec.js')).toMatch(/from '\.\.\/src\/save\/labels\.js';/);
  });

  it("prove the second server is main's build, from the build itself", () => {
    // The bytes: the index.html MAIN_URL hands out, against the file main's own
    // build wrote. A second copy of this branch cannot produce main's bytes.
    expect(LAPTOP_SPEC).toMatch(/join\(MAIN_DIR, 'dist', 'index\.html'\)/);
    expect(LAPTOP_SPEC).toMatch(/request\.get\(`\$\{MAIN_URL\}index\.html`\)/);
    expect(LAPTOP_SPEC).toMatch(/served\.equals\(wrote\)/);
    // The commit: the build's HEAD against origin/main, with the ref looked for
    // where the build was made and then in this checkout.
    expect(LAPTOP_SPEC).toMatch(/'rev-parse', 'HEAD'/);
    expect(LAPTOP_SPEC).toMatch(/'rev-parse', 'origin\/main'/);
    // And never a label out of main's source: main says what this branch says
    // the moment this PR merges, so its words would prove nothing and would
    // turn the check red for every later PR.
    expect(LAPTOP_SPEC).not.toContain("'src', 'save', 'ui.js'");
    expect(LAPTOP_SPEC).not.toMatch(/not\.toBe\(BRANCH_SAVE_LABEL\)/);
  });
});

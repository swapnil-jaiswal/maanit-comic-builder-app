/**
 * The two workflows are release plumbing nobody runs on a laptop, so a test
 * keeps them honest:
 *
 *  - every action is pinned to a full commit SHA (a moving tag can be moved
 *    under us, and the new code would run with the repository's token);
 *  - only the deploy job may publish, so `npm ci` in the build job (which runs
 *    install scripts) cannot reach the Pages or OIDC rights.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = new URL('../..', import.meta.url).pathname;

/** @param {string} name */
function workflow(name) {
  return readFileSync(join(root, '.github/workflows', name), 'utf8');
}

const indentOf = (line) => line.length - line.trimStart().length;

/**
 * The jobs of a workflow file, each with its own lines (the file is read with
 * a line scanner rather than a YAML parser: these two files are simple and the
 * project has no YAML dependency).
 * @param {string} text
 * @returns {Map<string, string[]>}
 */
function jobsOf(text) {
  const lines = text.split('\n');
  const at = lines.indexOf('jobs:');
  expect(at, 'a workflow has a jobs: block').toBeGreaterThan(-1);
  /** @type {Map<string, string[]>} */
  const jobs = new Map();
  let current = null;
  for (const line of lines.slice(at + 1)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = indentOf(line);
    if (indent === 0) break; // the end of the jobs block
    if (indent === 2) {
      current = [];
      jobs.set(line.trim().replace(/:$/, ''), current);
      continue;
    }
    if (current) current.push(line);
  }
  return jobs;
}

/**
 * The keys directly under a `permissions:` inside `lines`, as "key: value".
 * @param {string[]} lines
 * @returns {string[]}
 */
function permissionsIn(lines) {
  const at = lines.findIndex((line) => indentOf(line) === 4 && /^\s*permissions:/.test(line) && line.trim() === 'permissions:');
  if (at < 0) return [];
  const out = [];
  for (const line of lines.slice(at + 1)) {
    if (indentOf(line) <= 4) break;
    if (line.trim() && !line.trim().startsWith('#')) out.push(line.trim());
  }
  return out;
}

describe('the workflows', () => {
  const files = ['ci.yml', 'deploy.yml'];

  it('pin every action to a full commit SHA, with the tag beside it', () => {
    for (const name of files) {
      const text = workflow(name);
      const uses = text.split('\n').filter((line) => /^\s*-?\s*uses:/.test(line) && !line.includes('docker://'));
      expect(uses.length).toBeGreaterThan(0);
      for (const line of uses) {
        // e.g. "- uses: actions/checkout@<40 hex> # v7"
        expect(line, `${name}: ${line.trim()}`).toMatch(/#[^#]*\bv\d+\b/);
        expect(line, `${name}: ${line.trim()}`).toMatch(/@[0-9a-f]{40}\s+#/);
      }
    }
  });

  it('let the build job read the Pages site, which configure-pages needs', () => {
    // configure-pages asks the Pages API for the site's base path: with only
    // `contents: read` that call is a 403 and the build fails.
    const jobs = jobsOf(workflow('deploy.yml'));
    expect(permissionsIn(jobs.get('build'))).toEqual(['contents: read', 'pages: read']);
  });

  it('leave the Pages and OIDC rights to the deploy job alone', () => {
    const text = workflow('deploy.yml');
    const jobs = jobsOf(text);
    expect([...jobs.keys()]).toEqual(['build', 'deploy']);
    // Read only: the job that runs `npm ci` must not be able to publish.
    expect(permissionsIn(jobs.get('build'))).toEqual(['contents: read', 'pages: read']);
    expect(permissionsIn(jobs.get('deploy')).sort()).toEqual(['id-token: write', 'pages: write']);
    // Nothing above `jobs:` asks for them either.
    const head = text.split('\n').slice(0, text.split('\n').indexOf('jobs:')).join('\n');
    expect(head).not.toMatch(/pages:\s*write/);
    expect(head).not.toMatch(/id-token:\s*write/);
  });

  it('never skip install scripts in the deploy build', () => {
    // The deploy build must run the same `npm ci` as CI (see the task note):
    // skipping scripts would build something other than what was tested.
    expect(workflow('deploy.yml')).not.toContain('--ignore-scripts');
    expect(workflow('ci.yml')).not.toContain('--ignore-scripts');
  });
});

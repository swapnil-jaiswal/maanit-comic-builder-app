/**
 * The phone suite's plumbing: the workflow that runs it (S10) and the strictness
 * of its laptop screenshots (S9).
 *
 * None of this runs on a child's machine, so a test keeps it honest: a leg with
 * no timeout can hold a runner for an hour, a shard plan that drops a third of
 * the checks looks green while testing less, a step that runs under `sh` in the
 * container fails the whole leg in forty seconds, a checkout git will not read
 * fails it the same way, and a screenshot allowance that creeps back up lets a
 * moved button through as "a few pixels".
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

/**
 * The matrix legs, read as plain text: one object per `- group:` entry, keyed
 * by the field names beside it (`group`, `shard`, `shards`, `projects`...).
 *
 * The workflow is read as text on purpose: this suite has no YAML parser among
 * its dependencies, and the shape that matters here (a leg's shard, a leg's
 * projects, whether it builds main) is visible line by line.
 *
 * @returns {Record<string, string>[]}
 */
function matrixLegs(text) {
  const legs = [];
  let leg = null;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    // The include block ends where the job's own keys start (`env:` and below).
    if (indentOf(line) === 4 && trimmed && !trimmed.startsWith('#')) leg = null;
    if (trimmed.startsWith('- group:')) {
      leg = {};
      legs.push(leg);
    }
    if (!leg || !trimmed || trimmed.startsWith('#')) continue;
    const field = /^-?\s*([a-z][a-z-]*):\s*(\S.*)$/.exec(trimmed);
    if (field) leg[field[1]] = field[2].trim();
  }
  return legs;
}

const LEGS = matrixLegs(WORKFLOW);
const group = (name) => LEGS.filter((leg) => leg.group === name);
const shardsOf = (legs) => legs.map((leg) => Number(leg.shard)).sort((a, b) => a - b);
const FLAGS = jobLines(WORKFLOW, 'mobile-e2e-tests').join('\n');

/**
 * The leg job without its comments: what it does, not what it says about
 * itself. The prose above the steps names `install-deps` and the browser store
 * on purpose -- to say they are gone -- and a check on the commands must not
 * read that as an install.
 */
const FLAGS_CODE = FLAGS.split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n');

/**
 * The text of one step of the leg job, from its own `- name:` line up to the
 * next step's, so a condition on that step is visible and a later step's is
 * not.
 *
 * A step starts with a `- ` at its own indent and ANY key after it (`- name:`,
 * `- run:`, `- uses:`, `- id:`, `- if:`...), not only the three keys this file
 * happens to name. Breaking only on the known keys read a `- id:`-first step as
 * part of the one above it, so that step's `if:` was still "inside" the step
 * under test and deleting a guard left the check green. The boundary is the
 * step's own indent, so a `- name:` nested inside a run block or a string is
 * still part of the step it belongs to.
 *
 * @param {string} name
 * @param {string} [text]  the job text to read; the leg job by default
 * @returns {string}
 */
function stepText(name, text = FLAGS) {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  expect(at, `no ${name} step`).toBeGreaterThan(-1);
  const stepIndent = indentOf(lines[at]);
  const out = [];
  for (const line of lines.slice(at + 1)) {
    if (indentOf(line) <= stepIndent && /^\s*-(?:\s|$)/.test(line)) break;
    out.push(line);
  }
  return out.join('\n');
}

/**
 * The project names a leg runs, split on the commas the workflow joins them
 * with.
 *
 * @param {Record<string, string>} leg
 * @returns {string[]}
 */
const projectsOf = (leg) => (leg.projects || '').split(',').map((name) => name.trim()).filter(Boolean);

/**
 * The project names declared in e2e-mobile/playwright.config.js, in order.
 *
 * @param {string} text
 * @returns {string[]}
 */
function configuredProjects(text) {
  // Only the `projects:` array, from its opening bracket to its own closing
  // `],` at the same indent, so a `name:` elsewhere in the config (a device,
  // a storageState origin) is out of reach.
  const open = '  projects: [';
  const at = text.indexOf(open);
  expect(at, 'no projects array in the suite config').toBeGreaterThan(-1);
  const close = text.indexOf('\n  ],', at);
  expect(close, 'the projects array never closes').toBeGreaterThan(at);
  const list = text.slice(at + open.length, close);
  // Each project is one top-level object of that array, and its name is the
  // `name:` that starts that object: a nested `name:` (the localStorage keys
  // in SEEN_NOTES, for one) is inside a deeper object and belongs to nobody.
  const names = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < list.length; i += 1) {
    if (list[i] === '{') {
      depth += 1;
      if (depth === 1) start = i;
    } else if (list[i] === '}') {
      if (depth === 1) {
        const name = /\bname:\s*'([^']+)'/.exec(list.slice(start, i));
        if (name) names.push(name[1]);
        start = -1;
      }
      depth -= 1;
    }
  }
  return names;
}

/**
 * The engine a project name runs in: the first `-` part of the name
 * (`webkit-iphone-390x844` runs WebKit, `firefox-412x915` runs Firefox).
 *
 * @param {string} project
 * @returns {string}
 */
const engineOf = (project) => project.split('-')[0];

describe('the phone suite workflow', () => {
  it('cancels a pull request\'s older run, and never a manual run on main', () => {
    // A push to a pull request starts a second run; without this the two wait
    // for each other's runners and the newer answer comes last. A manual run on
    // main is the "before" picture the laptop is compared against, so main is
    // the one ref left alone.
    expect(WORKFLOW).toContain(
      "concurrency:\n  group: mobile-e2e-${{ github.ref }}\n  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}",
    );
    // A plain `true` cancels on main too; a plain `false` never cancels at all.
    const expression = /cancel-in-progress:\s*(\S.*)/.exec(WORKFLOW);
    expect(expression, 'no cancel-in-progress').not.toBeNull();
    const value = expression[1].trim();
    expect(value).not.toBe('true');
    expect(value).not.toBe('false');
    expect(value).toBe("${{ github.ref != 'refs/heads/main' }}");
    // And the comment beside the guard says what the guard really does.
    const comment = WORKFLOW.slice(0, WORKFLOW.indexOf('concurrency:'));
    expect(comment).toContain('a manual run on main is never cancelled');
    expect(comment).toContain('pull request runs cancel their older run');
  });

  it('runs nine legs: WebKit in four shards, the phones in three, the laptop in two', () => {
    // Neither group is one long queue any more: WebKit -- the slowest engine
    // per check -- is a quarter of its 262 checks per leg, the two phone
    // engines a third, and only the laptop keeps two, because it also builds
    // main. A leg that lost a shard would put a third of a group's checks back
    // on the legs that are left, under the same 15-minute cap.
    expect(LEGS).toHaveLength(9);
    expect(shardsOf(group('webkit'))).toEqual([1, 2, 3, 4]);
    expect(shardsOf(group('phones'))).toEqual([1, 2, 3]);
    expect(shardsOf(group('laptop'))).toEqual([1, 2]);
    // Every leg of a group agrees on how many shards there are, or Playwright
    // runs some checks twice and skips others.
    for (const name of ['webkit', 'phones', 'laptop']) {
      const legs = group(name);
      const total = legs[0].shards;
      expect(legs.every((leg) => leg.shards === total), `${name} shard totals`).toBe(true);
      expect(Number(total)).toBe(legs.length);
    }
  });

  it('gives each leg its group\'s own browser projects, and no others', () => {
    const projects = (name) => [...new Set(group(name).map((leg) => leg.projects))];
    expect(projects('webkit')).toEqual(['webkit-iphone-390x844,webkit-iphone-844x390,webkit-ipad-1024x768']);
    expect(projects('phones')).toEqual(['chromium-pixel-412x915,firefox-412x915']);
    expect(projects('laptop')).toEqual(['chromium-laptop-1366x768']);
    // Only the engines this leg actually launches, so a phone shard does not
    // spend its time downloading Safari's engine for nothing.
    expect(group('webkit').every((leg) => leg.browsers === 'webkit')).toBe(true);
    expect(group('phones').every((leg) => leg.browsers === 'chromium firefox')).toBe(true);
    expect(group('laptop').every((leg) => leg.browsers === 'chromium')).toBe(true);
    // Per leg, every project it runs needs the engine of its own name
    // (webkit-… needs WebKit) in that leg's `browsers` list: a leg that leaves
    // one out, or installs the other group's, dies with "Executable doesn't
    // exist" a few steps later.
    for (const leg of LEGS) {
      const installed = (leg.browsers || '').split(/\s+/).filter(Boolean);
      for (const project of projectsOf(leg)) {
        expect(installed, `${leg.group} ${leg.shard}/${leg.shards}: ${project}`).toContain(engineOf(project));
      }
    }
  });

  it('covers every project the suite config declares, each in exactly one group', () => {
    // The list of projects lives in e2e-mobile/playwright.config.js, not here:
    // a project added there must be run by some leg, and one whose leg was
    // dropped is a check that silently stopped running.
    const configured = configuredProjects(CONFIG);
    expect(configured.length).toBeGreaterThan(0);
    expect(new Set(configured).size).toBe(configured.length);

    const run = new Set(LEGS.flatMap(projectsOf));
    expect([...run].sort()).toEqual([...configured].sort());

    // And no project runs in two groups at once: that is the same checks twice
    // in half the legs, which looks green while testing half as much.
    /** @type {Map<string, string[]>} */
    const groups = new Map();
    for (const leg of LEGS) {
      for (const name of projectsOf(leg)) {
        const seen = groups.get(name) || [];
        if (!seen.includes(leg.group)) seen.push(leg.group);
        groups.set(name, seen);
      }
    }
    for (const [name, names] of groups) {
      expect(names, `${name} in more than one group`).toHaveLength(1);
    }
  });

  it('takes a project\'s name only from the start of its own object', () => {
    // The suite config has `name:` in places that are not projects: a
    // localStorage entry inside storageState is the one that bit, and the
    // `name:` of a deeper object must not turn into a project name.
    const sample = [
      '  use: {',
      "    storageState: { origins: [{ localStorage: [{ name: 'seen', value: '1' }] }] },",
      '  },',
      '  projects: [',
      "    { name: 'first', use: { localStorage: [{ name: 'seen' }] } },",
      '    {',
      "      name: 'second',",
      "      use: { storageState: { origins: [{ localStorage: [{ name: 'seen', value: '1' }] }] } },",
      '    },',
      '  ],',
      '  webServer: [],',
    ].join('\n');
    expect(configuredProjects(sample)).toEqual(['first', 'second']);
  });

  it('stops a leg after fifteen minutes, twenty-five when it also builds main', () => {
    const lines = jobLines(WORKFLOW, 'mobile-e2e-tests').map((line) => line.trim());
    // The cap is the leg's own, because a laptop leg builds main from scratch
    // as well as the branch, and that second build is the one that runs long.
    expect(lines).toContain('timeout-minutes: ${{ matrix.timeout }}');
    expect(lines).toContain('fail-fast: false');
    // Every leg says its cap, and the cap follows the work it does.
    expect(LEGS.every((leg) => leg.timeout)).toBe(true);
    expect(LEGS.filter((leg) => leg['main-build'] === 'true').every((leg) => leg.timeout === '25')).toBe(true);
    expect(LEGS.filter((leg) => leg['main-build'] !== 'true').every((leg) => leg.timeout === '15')).toBe(true);
  });

  it('asks Playwright for this leg\'s shard, with two workers', () => {
    expect(FLAGS).toContain('--shard "${{ matrix.shard }}/${{ matrix.shards }}"');
    expect(FLAGS).toContain('--workers=2');
    // The projects come from the leg's matrix entry, as before.
    expect(FLAGS).toContain('--project=$project');
    expect(FLAGS).toContain('PW_PROJECTS');
  });

  it('builds main only on the laptop legs, and not in the job-level env', () => {
    expect(group('laptop').every((leg) => leg['main-build'] === 'true')).toBe(true);
    expect(LEGS.filter((leg) => leg['main-build'] === 'true')).toHaveLength(2);
    expect(group('webkit').every((leg) => leg['main-build'] === 'false')).toBe(true);
    expect(group('phones').every((leg) => leg['main-build'] === 'false')).toBe(true);
    // The worktree, its install and its build are all guarded by the leg's own
    // matrix flag: a phone leg never pays for main's build.
    const buildGuards = FLAGS.split('\n').filter((line) => line.trim() === 'if: matrix.main-build');
    expect(buildGuards.length).toBeGreaterThanOrEqual(3);
    expect(FLAGS).toContain('git worktree add --detach "$RUNNER_TEMP/main-build" FETCH_HEAD');
    expect(FLAGS).toContain('MAIN_BUILD_DIR: ${{ runner.temp }}/main-build');
    // The runner context does not exist at job level, so the value lives on the
    // step that runs the suite.
    const jobEnv = WORKFLOW.slice(WORKFLOW.indexOf('    env:'), WORKFLOW.indexOf('    steps:'));
    expect(jobEnv).not.toContain('runner.temp');
  });

  it('fetches main by name, so the worktree can say which commit built it', () => {
    // laptop-same.spec.js asks `git -C $MAIN_BUILD_DIR rev-parse HEAD` against
    // `origin/main`, and a worktree answers from the repository it belongs to:
    // so the fetch must name the branch (a bare `FETCH_HEAD`-only checkout of a
    // SHA leaves no origin/main behind and the laptop would fall back to the
    // bytes alone).
    expect(FLAGS).toContain('git fetch --no-tags --depth=1 origin main');
    expect(FLAGS).toContain('git worktree add --detach "$RUNNER_TEMP/main-build" FETCH_HEAD');
    // And main is built for the same BASE_PATH the branch was, or every asset
    // URL in its index.html 404s under the Pages path and the app never starts.
    expect(FLAGS).toContain('working-directory: ${{ runner.temp }}/main-build');
    expect(WORKFLOW).toMatch(/env:\n\s+BASE_PATH: \/\$\{\{ github\.event\.repository\.name \}\}\//);
  });

  it('fails the laptop leg early when its worktree is not the commit main is', () => {
    // `git fetch --depth=1 origin main` writes FETCH_HEAD; the worktree is
    // detached onto it. If those two ever disagree -- a stale ref, a fetch that
    // landed on another ref -- the laptop compares this branch against itself,
    // every screenshot matches, and the leg passes having proved nothing. So the
    // leg stops before it spends a second build on the wrong commit.
    const step = stepText('The worktree holds the commit main is today');
    expect(step).toMatch(/^\s*if: matrix\.main-build$/m);
    expect(step).toContain('git -C "$RUNNER_TEMP/main-build" rev-parse HEAD 2>/dev/null');
    expect(step).toContain("git rev-parse --verify --quiet 'origin/main^{commit}'");
    expect(step).toMatch(/exit 1/);
    // Both questions the check asks say themselves in the run log: no
    // origin/main to compare with, and no worktree to compare -- each its own
    // ::error:: line, so a red leg says which one it hit without a trace.
    expect(step).toContain('::error::this checkout has no origin/main to check main\'s worktree against');
    expect(step).toContain('::error::no worktree at $RUNNER_TEMP/main-build');
    // It reads the ref where the worktree was made, and it runs between the
    // worktree and main's build: after `git worktree add`, before `npm ci` in
    // that directory.
    const made = FLAGS.indexOf('git worktree add --detach');
    const checks = FLAGS.indexOf('git -C "$RUNNER_TEMP/main-build" rev-parse HEAD');
    const built = FLAGS.search(/working-directory: \$\{\{ runner\.temp \}\}\/main-build/);
    expect(made).toBeGreaterThan(-1);
    expect(checks).toBeGreaterThan(made);
    expect(built).toBeGreaterThan(checks);
  });

  it('reads one step only, even when the next step is a bare `- run:`', () => {
    // The check step is followed by main's `- run: npm ci`, which carries its
    // own `if:` and `working-directory:`. Reading past the step's end pulled
    // that `if:` in, so deleting the check step's own `if:` left every test
    // green: the step appeared to be guarded by the next step's guard.
    const check = stepText('The worktree holds the commit main is today');
    expect(check).not.toMatch(/^\s*-\s+run:/m);
    expect(check).not.toContain('npm ci');
    expect(check).not.toContain('working-directory');
    // A step whose neighbour is named is bounded the same way.
    const build = stepText('A build of main, to compare the laptop against');
    expect(build).not.toMatch(/^\s*-\s+name:/m);
    expect(build).not.toContain('git -C "$RUNNER_TEMP/main-build"');
  });

  it('reads one step only when the next step starts with any key at all', () => {
    // A step does not have to open with `name:`, `run:` or `uses:`: `- id:`,
    // `- shell:`, `- timeout-minutes:` are steps too. Breaking only on the
    // three known keys ran one step's text on into the next, so a guard
    // deleted from the step above was still "read" from the step below.
    const job = [
      '    steps:',
      '      - name: a named step',
      '        run: echo one',
      '      - id: probe',
      '        if: always()',
      '        run: echo two',
      '      - shell: bash',
      '        run: echo three',
    ].join('\n');
    const step = stepText('a named step', job);
    expect(step, 'the step below is not part of this one').not.toContain('if: always()');
    expect(step).not.toContain('echo two');
    expect(step).not.toContain('echo three');
    // What it does read: its own lines, up to the step's own indent.
    expect(step).toContain('run: echo one');
  });

  it('takes its engines from the image, and installs nothing on any run', () => {
    // The legs run in the suite's own Playwright image (the block above), which
    // already carries every engine and the system libraries they link against.
    // So there is nothing to download and nothing to apt: on 2026-12-11 apt
    // spent twelve of one WebKit leg's fifteen minutes installing what the
    // image has. Nor is there a store to keep between runs -- a cache keyed on
    // the group, the runner image and one lockfile was three ways to restore
    // the wrong engine and fail with "Executable doesn't exist".
    expect(FLAGS_CODE).not.toContain('install-deps');
    expect(FLAGS_CODE).not.toMatch(/npx playwright install/);
    expect(FLAGS_CODE).not.toContain('actions/cache');
    expect(FLAGS_CODE).not.toContain('.cache/ms-playwright');
    expect(FLAGS_CODE).not.toContain('restore-keys');
    // The image is the pin, so its version and the version the guard reads back
    // from the suite's own install are one number: a tag bumped without the
    // lockfile (or the guard) stops in seconds instead of one shard failing
    // late, looking like a flake.
    const image = /image: mcr\.microsoft\.com\/playwright:v(\d+\.\d+\.\d+)-noble\b/.exec(FLAGS_CODE);
    expect(image, 'the leg runs in the Playwright image, by version').not.toBeNull();
    expect(FLAGS_CODE).toContain(`pinned=${image[1]}`);
    // And the engines are really in it, per leg, before any test launches one:
    // the guard looks each of this leg's engines up under the store the image
    // sets, and says which one is missing if the tag ever moves to an image
    // without it.
    const engines = stepText('The image carries the engines this leg runs');
    expect(engines).toContain('store="${PLAYWRIGHT_BROWSERS_PATH:-/ms-playwright}"');
    expect(engines).toContain('for engine in ${{ matrix.browsers }}');
    expect(engines).toMatch(/::error::/);
    expect(engines).toMatch(/exit 1/);
  });

  it('runs every run step of a leg in bash, because the scripts are bash', () => {
    // A job with a `container:` runs its `run:` steps with `sh`: the runner's
    // bash default does not come along. The suite step is bash, not sh that
    // happens to run -- the projects list is an array -- so under `sh` every
    // leg stopped with `Syntax error: "(" unexpected` forty seconds in, having
    // proved nothing (2026-12-11). One `defaults:` on the job covers the steps
    // this file has and the ones added later.
    expect(FLAGS).toMatch(/^ {4}defaults:\n {6}run:\n {8}shell: bash$/m);
    expect(FLAGS_CODE).toContain('projects=()');
    expect(FLAGS_CODE).toContain('"${projects[@]}"');
  });

  it('makes the checkout readable to git inside the container', () => {
    // The steps run as the container's user, the checkout is made by another,
    // and git answers `detected dubious ownership in repository at ...`: the
    // laptop legs' `git fetch` of main died with exit 128 on 2026-12-11, after
    // the shards and before any check. The entry the runner writes itself goes
    // to a temporary HOME on the way into the container, so the job writes one
    // it keeps -- before the first git command, which is main's fetch.
    const lines = jobLines(WORKFLOW, 'mobile-e2e-tests').map((line) => line.trim());
    expect(lines).toContain('run: git config --global --add safe.directory "$GITHUB_WORKSPACE"');
    const written = FLAGS_CODE.indexOf('safe.directory');
    expect(written).toBeGreaterThan(-1);
    expect(written).toBeLessThan(FLAGS_CODE.indexOf('git fetch'));
  });

  it('keeps a failed leg\'s traces under a name with its group and shard', () => {
    expect(FLAGS).toContain('if: failure()');
    expect(FLAGS).toContain('name: traces-${{ matrix.group }}-${{ matrix.shard }}-of-${{ matrix.shards }}');
    expect(FLAGS).toContain('path: e2e-mobile/test-results');
    // Nine legs, nine names: every one is distinct.
    const names = LEGS.map((leg) => `traces-${leg.group}-${leg.shard}-of-${leg.shards}`);
    expect(new Set(names).size).toBe(LEGS.length);
  });

  it('keeps the required "mobile-e2e" check, passing only when every shard passed', () => {
    const lines = jobLines(WORKFLOW, 'mobile-e2e').map((line) => line.trim());
    expect(lines).toContain('needs: mobile-e2e-tests');
    expect(lines).toContain('if: always()');
    const text = lines.join('\n');
    expect(text).toContain('needs.mobile-e2e-tests.result');
    // Cancelled and skipped are not "success", and the job says so out loud.
    expect(text).toContain('"$result" != "success"');
    expect(text).toContain('exit 1');
    expect(text).toContain('cancelled and skipped count as failure');
  });

  it('asks for nothing but a read of the repository', () => {
    expect(WORKFLOW).toMatch(/permissions:\n\s+contents: read\n/);
    expect(WORKFLOW).not.toMatch(/permissions: write-all/);
  });

  it('gives the gathering job no permission at all', () => {
    const lines = jobLines(WORKFLOW, 'mobile-e2e').map((line) => line.trim());
    // It only reads the legs' results, so it needs no token rights of its own.
    // The legs keep the workflow's own read by not overriding it.
    expect(lines).toContain('permissions: {}');
    const legLines = jobLines(WORKFLOW, 'mobile-e2e-tests').map((line) => line.trim());
    expect(legLines).not.toContain('permissions: {}');
  });

  it('caches both lockfiles, so each npm ci gets the store it needs', () => {
    expect(WORKFLOW).toMatch(/cache-dependency-path:\s*\|/);
    const at = WORKFLOW.indexOf('cache-dependency-path:');
    const after = WORKFLOW.slice(at).split('\n').slice(1, 4).join('\n');
    expect(after).toContain('package-lock.json');
    expect(after).toContain('e2e-mobile/package-lock.json');
  });

  it("fetches main by name before main's build is made", () => {
    // The worktree is made from FETCH_HEAD, so what it holds is whatever the
    // fetch last asked for. A fetch of everything, or of the branch's own ref,
    // would make a worktree of something that is not main and the laptop would
    // be compared with a build nobody meant. Read as text: the workflow itself
    // is not this piece's to change.
    const fetches = WORKFLOW.split('\n').map((line) => line.trim()).filter((line) => /^git fetch\b/.test(line));
    expect(fetches.length, 'the job fetches main before it makes the worktree').toBeGreaterThan(0);
    for (const line of fetches) expect(line).toMatch(/^git fetch\b.*\borigin main$/);
    const at = WORKFLOW.indexOf('git worktree add');
    expect(at, 'the worktree is made from what was fetched, not from a local branch').toBeGreaterThan(-1);
    expect(WORKFLOW.slice(at, at + 120)).toContain('FETCH_HEAD');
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

  it('fail a CI run that cannot say which commit main is, but only log it on a laptop', () => {
    // A run handed main's build (CI does, and MAIN_BUILD_DIR means the same
    // thing by hand) is held to the commit as well as the bytes: a build of
    // another commit would otherwise pass on bytes that happen to match. A
    // laptop run without MAIN_BUILD_DIR -- an archived copy, a clone without
    // refs -- is not asked a question it cannot answer, and says so in the log.
    const at = LAPTOP_SPEC.indexOf('if (!head || !want) {');
    expect(at, 'the ref check is still in the spec').toBeGreaterThan(-1);
    const end = LAPTOP_SPEC.indexOf('\n  }', at);
    expect(end, 'the ref check is a block').toBeGreaterThan(at);
    const block = LAPTOP_SPEC.slice(at, end);
    expect(block).toMatch(/process\.env\.CI\s*\|\|\s*process\.env\.MAIN_BUILD_DIR|process\.env\.MAIN_BUILD_DIR\s*\|\|\s*process\.env\.CI/);
    expect(block).toContain('throw new Error');
    expect(block).toContain('console.log');
    // The throw comes first: the log-and-return is the laptop's path, and a
    // branch that logged before it threw would pass the laptop run by means of
    // the very line the job must not take.
    expect(block.indexOf('throw new Error')).toBeLessThan(block.indexOf('console.log'));
  });
});

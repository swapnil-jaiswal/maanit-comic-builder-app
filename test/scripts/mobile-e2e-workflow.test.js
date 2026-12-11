/**
 * The phone suite's plumbing: the workflow that runs it (S10) and the strictness
 * of its laptop screenshots (S9).
 *
 * None of this runs on a child's machine, so a test keeps it honest: a leg with
 * no timeout can hold a runner for an hour, a shard plan that drops a third of
 * the checks looks green while testing less, a leg put back inside a container
 * loses Firefox and the fonts the laptop is measured on, a package cache keyed
 * on the wrong thing installs a library the engine cannot load, and a
 * screenshot allowance that creeps back up lets a moved button through as "a
 * few pixels".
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
 * itself. The prose above the steps names apt, the container and the browser
 * store on purpose -- to say why each one is where it is -- and a check on the
 * commands must read the commands, not the reasons.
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

  it('runs every leg on the runner itself, with no container to work around', () => {
    // The legs ran inside Playwright's own image for a while, to skip apt
    // altogether. They cannot: in that image every Firefox launch is refused --
    // root, with HOME=/github/home owned by pwuser -- which took all three
    // phones legs red, and its fonts lay the cast bar out shorter than the
    // runner's, so e2e-mobile/mob-polish-cast.spec.js found nothing below the
    // fold and failed on Chromium, on a check that is green on the runner (run
    // 48867730212, 2026-12-11). So: no `container:`, and none of what a
    // container drags in -- a HOME the job has to take back, or a
    // safe.directory entry for a checkout the job's own user made.
    const job = jobLines(WORKFLOW, 'mobile-e2e-tests').join('\n');
    expect(job).not.toMatch(/^ {4}container:/m);
    expect(FLAGS_CODE).not.toContain('mcr.microsoft.com/playwright');
    expect(FLAGS_CODE).not.toContain('HOME: /root');
    expect(FLAGS_CODE).not.toContain('safe.directory');
    expect(job).toMatch(/^ {4}runs-on: ubuntu-latest$/m);
    // And the reason is written down where the next round will read it before
    // putting the legs back in an image that has neither Firefox nor the fonts
    // this laptop is compared on.
    expect(WORKFLOW).toContain('Firefox');
    expect(WORKFLOW).toContain('mob-polish-cast.spec.js');
  });

  it('downloads the engines once, and keeps them between runs', () => {
    // Nine legs re-downloading the same browsers is the cost the shards were
    // cut to avoid. One store per group of legs, per runner image and per
    // lockfile keeps a warm leg to a marker read, and the key is on the group
    // because each leg installs only the browsers its own projects launch: one
    // key for the run let a WebKit leg save its store first and every
    // Chromium-only leg restore it and fail with "Executable doesn't exist".
    const cache = stepText('Keep the engines between runs');
    expect(cache).toContain('uses: actions/cache@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6');
    expect(cache).toContain('path: ~/.cache/ms-playwright');
    expect(cache).toMatch(/key: playwright-\$\{\{ runner\.os \}\}-\$\{\{ steps\.image\.outputs\.os \}\}-\$\{\{ matrix\.group \}\}/);
    expect(cache).toContain("hashFiles('e2e-mobile/package-lock.json')");
    // Every engine is asked for by the leg's own list, never by name: a phone
    // shard that installed Safari's engine would spend its minutes for nothing.
    const cold = stepText('Install the engines this leg runs');
    expect(cold).toMatch(/if: steps\.engines\.outputs\.cache-hit != 'true'/);
    expect(cold).toContain('npx playwright install ${{ matrix.browsers }}');
    // A store saved by a leg whose download was cut short has no completion
    // marker, so on a hit the engines are asked for again -- a marker read on a
    // whole store, a fetched engine on a partial one.
    const warm = stepText('Heal a store an earlier leg saved half way');
    expect(warm).toMatch(/if: steps\.engines\.outputs\.cache-hit == 'true'/);
    expect(warm).toContain('npx playwright install ${{ matrix.browsers }}');
    // And neither of them pulls the system libraries in: `--with-deps` folded
    // apt into the install, so a warm store skipped the libraries entirely and
    // a cold one re-downloaded what a cache already held.
    expect(FLAGS_CODE).not.toContain('--with-deps');
    // Before any project launches an engine, the store is asked for each of
    // this leg's engines: a store that did not heal without one otherwise
    // fails as "Executable doesn't exist" out of a shard, late, looking like a
    // flake.
    const guard = stepText('The engines this leg runs are in the store');
    expect(guard).toContain('store="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"');
    expect(guard).toContain('for engine in ${{ matrix.browsers }}');
    expect(guard).toMatch(/::error::/);
    expect(guard).toMatch(/exit 1/);
    const at = (name) => FLAGS.indexOf(`- name: ${name}`);
    expect(at('The engines this leg runs are in the store')).toBeGreaterThan(at('Install the engines this leg runs'));
    expect(at('The suite, this group\'s projects, this leg\'s shard')).toBeGreaterThan(
      at('The engines this leg runs are in the store'),
    );
  });

  it('installs the system libraries from a package cache apt reads back itself', () => {
    // WebKit and Firefox link against libraries a bare runner does not carry,
    // so `install-deps` has to run; apt is what cost one WebKit leg twelve of
    // its fifteen minutes (2026-12-11). Its .deb files are kept instead: apt
    // downloads into an archive directory of its own and a later leg of the
    // same engine reads them from there, `Dir::Cache::Archives` being the same
    // option in both directions.
    const prepare = stepText('Give apt an archive directory of its own');
    expect(prepare).toContain('Dir::Cache::Archives');
    // root writes the packages, so the directory is made and handed over
    // before apt runs; and the option is written to a file, because Playwright
    // runs apt-get under sudo, which drops the step's environment -- an
    // APT_CONFIG variable would never arrive, a file in apt.conf.d always does.
    expect(prepare).toContain('sudo mkdir -p "$dir/partial"');
    expect(prepare).toContain('apt.conf.d/99playwright-debs');
    expect(prepare).toContain('sudo tee');
    const tidy = stepText('Close apt\'s archive directory');
    expect(tidy).toContain('sudo rm -rf "$dir/partial"');
    expect(tidy).toContain('sudo chown -R');

    const restore = stepText('Keep the packages the engines need between runs');
    expect(restore).toContain('uses: actions/cache/restore@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6');
    expect(restore).toContain('path: ~/.cache/playwright-deps');
    // The key is the three things that change a package: the Playwright
    // version (its dependency list moves between versions), the runner image
    // (a .deb built for noble is not the package a jammy runner needs), and the
    // engine (WebKit, Firefox and Chromium want different libraries). All three
    // are read from the run -- the version out of the suite's own install -- so
    // a bump is a new key and a cold leg, never a reused package.
    expect(restore).toMatch(
      /key: playwright-deps-\$\{\{ steps\.pw\.outputs\.version \}\}-\$\{\{ steps\.image\.outputs\.os \}\}-\$\{\{ steps\.pw\.outputs\.engines \}\}$/,
    );
    const pw = stepText('The Playwright the suite pinned, and the engines this leg runs');
    expect(pw).toContain('version=$(./node_modules/.bin/playwright --version');
    expect(pw).toContain('engines=$(echo "${{ matrix.browsers }}" | tr \' \' \'-\')');
    expect(pw).toContain('version=$version');
    expect(pw).toContain('engines=$engines');

    const installed = stepText('Install the system libraries these engines need');
    expect(installed).toContain('npx playwright install-deps ${{ matrix.browsers }}');
    const save = stepText('Keep the packages for the next leg');
    expect(save).toContain('uses: actions/cache/save@55cc8345863c7cc4c66a329aec7e433d2d1c52a9 # v6');
    expect(save).toContain('key: ${{ steps.debs.outputs.cache-primary-key }}');
    expect(save).toMatch(/if: steps\.debs\.outputs\.cache-hit != 'true'/);

    // Restored before the install that reads it, saved straight after it -- not
    // by a post-step at the end of the leg, which would save nothing on the
    // legs that failed and those are the runs whose packages the next run
    // wants -- and skipped entirely on a hit, so nothing is uploaded twice.
    const at = (name) => FLAGS.indexOf(`- name: ${name}`);
    const prepareAt = at('Give apt an archive directory of its own');
    const restoreAt = at('Keep the packages the engines need between runs');
    const installAt = at('Install the system libraries these engines need');
    const tidyAt = at('Close apt\'s archive directory');
    const saveAt = at('Keep the packages for the next leg');
    for (const [name, index] of [
      ['Give apt an archive directory of its own', prepareAt],
      ['Keep the packages the engines need between runs', restoreAt],
      ['Install the system libraries these engines need', installAt],
      ['Close apt\'s archive directory', tidyAt],
      ['Keep the packages for the next leg', saveAt],
    ]) {
      expect(index, `no ${name} step`).toBeGreaterThan(-1);
    }
    expect(prepareAt).toBeLessThan(restoreAt);
    expect(restoreAt).toBeLessThan(installAt);
    expect(installAt).toBeLessThan(tidyAt);
    expect(tidyAt).toBeLessThan(saveAt);
    // And the library install comes before any project launches an engine.
    expect(installAt).toBeLessThan(at('The suite, this group\'s projects, this leg\'s shard'));
  });

  it('runs every run step of a leg in bash, because the scripts are bash', () => {
    // The suite step is bash, not sh that happens to run -- the projects list is
    // an array (`projects=()` and `"${projects[@]}"`). Said once for the whole
    // job, rather than left to whatever shell the runner defaults to, so a step
    // added later inherits it instead of walking into the same trap: under `sh`
    // a leg stops with `Syntax error: "(" unexpected` forty seconds in, having
    // proved nothing (2026-12-11).
    expect(FLAGS).toMatch(/^ {4}defaults:\n {6}run:\n {8}shell: bash$/m);
    expect(FLAGS_CODE).toContain('projects=()');
    expect(FLAGS_CODE).toContain('"${projects[@]}"');
  });

  it('needs no git safe.directory: the job reads a checkout it made itself', () => {
    // A container's steps ran as a user that did not own the checkout, so git
    // refused it -- `detected dubious ownership` -- and the laptop legs' fetch
    // of main died with exit 128 on 2026-12-11. On the runner the job's own
    // user makes the checkout, so the entry is not needed; keeping one would be
    // the leftover of a container this workflow no longer uses.
    expect(FLAGS_CODE).not.toContain('safe.directory');
    expect(FLAGS_CODE).toContain('git fetch --no-tags --depth=1 origin main');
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

/**
 * Phones, tablets and the laptop: the cross-engine gate.
 *
 * A separate suite from `e2e/`, which pins Chromium 112 (the oldest browser the
 * laptop may run). This one runs the current Playwright on the engines the
 * children really use: WebKit on an iPhone in both orientations and on an iPad
 * in landscape, Firefox and Chromium at Pixel size, and a plain 1366x768
 * Chromium window where the laptop must not change at all (laptop-same.spec.js).
 *
 * Two builds are on screen: this branch, and main beside it on the next port, so
 * that the laptop's pictures are compared against what main paints in the same
 * run rather than against a baseline recorded on somebody else's machine. Both
 * are built with BASE_PATH, then served by `vite preview`, exactly as CI serves
 * them.
 */
import { defineConfig, devices } from '@playwright/test';
import { BASE_PATH as base, BRANCH_PORT as port, BRANCH_URL, MAIN_URL } from './targets.js';

/**
 * A child who has used the app before: the two first-visit notes are already
 * dismissed. Every phone spec is about the editor, and the install note sits
 * over the page until "Got it" is pressed (src/ui/installNote.js), which is
 * right for a first visit but would hide the page from every check here. The
 * 1366x768 laptop keeps a true first visit, because its own spec looks at the
 * sample note in the corner.
 */
const SEEN_NOTES = {
  cookies: [],
  origins: [{
    origin: `http://127.0.0.1:${port}`,
    localStorage: [
      { name: 'comic-studio.install-note-seen', value: '1' },
      { name: 'comic-studio.sample-note-seen', value: '1' },
    ],
  }],
};
/** The 1366x768 window is the laptop's own business: the phones skip its spec. */
const LAPTOP_ONLY = 'laptop-same.spec.js';
/**
 * The three phone-sized describes in mob-draw.spec.js are a phone's layout
 * drawn in a 390 / 412 / 844 window: on the 1366x768 laptop project there is no
 * finger to send them with and no phone shell to draw them in, so they belong to
 * the phone projects (which run them), and the laptop has laptop-same.spec.js.
 */
const PHONE_ONLY = ['mob-draw.spec.js'];
const LAPTOP_PROJECT = 'chromium-laptop-1366x768';

/**
 * Does this run ask for the laptop project?
 *
 * Main's build is only for laptop-same.spec.js, and building it (installing
 * main's dependencies, building it) is the slowest part of a cold run. CI runs
 * the projects in groups and names them with --project; a person typing one
 * phone project deserves the same speed. A run that names no project runs them
 * all, laptop included.
 *
 * @returns {boolean}
 */
function runsLaptopProject() {
  /** @type {string[]} */
  const names = [];
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--project' && args[i + 1]) names.push(args[i + 1]);
    else if (args[i].startsWith('--project=')) names.push(args[i].slice('--project='.length));
  }
  if (!names.length && process.env.PW_PROJECTS) {
    names.push(...process.env.PW_PROJECTS.split(',').map((name) => name.trim()).filter(Boolean));
  }
  if (!names.length) return true;
  // A project can be named with a star ("chromium*"), as Playwright allows.
  const matches = (pattern) => {
    if (!pattern.includes('*')) return pattern === LAPTOP_PROJECT;
    const [before, after] = pattern.split('*');
    return LAPTOP_PROJECT.startsWith(before) && LAPTOP_PROJECT.endsWith(after || '');
  };
  return names.some(matches);
}

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.js',
  timeout: 45000,
  expect: {
    timeout: 10000,
    // The laptop must not move by so much as a pixel, so its screenshots get
    // no pixel allowance and no shade allowance at all: an anti-aliasing
    // wobble of a single pixel is a real change on this page. The laptop spec
    // names the same two numbers beside each assertion, so a comment here
    // cannot loosen them by accident.
    toHaveScreenshot: { animations: 'disabled', caret: 'hide', maxDiffPixels: 0, threshold: 0 },
  },
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['line']] : [['list']],
  workers: process.env.CI ? 2 : undefined,
  // Main's own picture of a state is written here at the start of every run and
  // compared against straight away: a run artifact, never a committed baseline,
  // so it cannot drift from the machine it was taken on.
  snapshotPathTemplate: '{testDir}/.main-seen/{projectName}/{arg}{ext}',
  use: {
    baseURL: BRANCH_URL,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      // This branch's build (npm run build, with BASE_PATH, before the tests).
      command: `npx vite preview --port ${port} --strictPort --host 127.0.0.1`,
      cwd: '..',
      url: BRANCH_URL,
      // Never reused, anywhere: a server already answering on this port may be
      // an older build, or a copy left behind by another run, and every picture
      // would then be a picture of that instead of the code being tested. In
      // CI a second build is not even the same commit as the checkout. Starting
      // our own is the only way the port is known to serve this branch.
      reuseExistingServer: false,
      timeout: 60000,
      // The preview server, not just the build, has to know the path the site is
      // served under: every asset URL in index.html is written with it.
      env: { BASE_PATH: base },
    },
    // Main's build beside it: the laptop's "before" picture. In CI the job
    // builds it and sets MAIN_BUILD_DIR; on a laptop the script makes a
    // worktree of origin/main and builds it once per main. Only started when
    // the laptop project is in this run: no phone check looks at main, and
    // building it is the slowest part of a cold run.
    ...(runsLaptopProject() ? [{
      command: 'node e2e-mobile/main-build.js serve',
      cwd: '..',
      url: MAIN_URL,
      // Never reused, on a laptop or in CI: a server already answering on this
      // port may be serving this branch (a stale run, a copy left behind by
      // another piece), and the laptop would then be compared with itself and
      // pass while it changed. Starting our own is the only way to know the
      // build on that port is main's, and laptop-same.spec.js proves it from
      // that build: the index.html it hands out is byte-identical to the one
      // main's build wrote, and that build's own HEAD is origin/main. The words
      // on the Save button are no proof any more -- main says what this branch
      // says -- and neither is a label read out of main's source.
      reuseExistingServer: false,
      // Installing main's dependencies is the slow part of a cold laptop run,
      // and happens once per main.
      timeout: 300000,
      env: { BASE_PATH: base },
    }] : []),
  ],
  projects: [
    // A phone held upright and then turned sideways, in Safari's engine.
    { name: 'webkit-iphone-390x844', use: { ...devices['iPhone 13'], storageState: SEEN_NOTES }, testIgnore: LAPTOP_ONLY },
    { name: 'webkit-iphone-844x390', use: { ...devices['iPhone 13 landscape'], storageState: SEEN_NOTES }, testIgnore: LAPTOP_ONLY },
    // A tablet in landscape, in Safari's engine (1024x768, an iPad mini).
    { name: 'webkit-ipad-1024x768', use: { ...devices['iPad Mini landscape'], storageState: SEEN_NOTES }, testIgnore: LAPTOP_ONLY },
    // One Android phone in each engine: Chrome on Android is Chromium, and
    // Firefox on Android is the same engine as Firefox on a Windows desktop.
    { name: 'chromium-pixel-412x915', use: { ...devices['Pixel 7'], storageState: SEEN_NOTES }, testIgnore: LAPTOP_ONLY },
    {
      name: 'firefox-412x915',
      use: { browserName: 'firefox', viewport: { width: 412, height: 915 }, hasTouch: true, storageState: SEEN_NOTES },
      testIgnore: LAPTOP_ONLY,
    },
    // The laptop the app was made for: pixel-identical, or the build is wrong.
    {
      name: 'chromium-laptop-1366x768',
      use: { browserName: 'chromium', viewport: { width: 1366, height: 768 } },
      testIgnore: PHONE_ONLY,
    },
  ],
});
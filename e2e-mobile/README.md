# Phones and tablets, on the engines children really use

A second end-to-end suite, beside `e2e/`. `e2e/` pins Chromium 112: the oldest
browser the old laptop may run, so the laptop keeps working. This suite runs
the current Playwright on the phones and tablets instead.

| Project | What it is |
| --- | --- |
| `webkit-iphone-390x844` | an iPhone held upright (Safari's engine) |
| `webkit-iphone-844x390` | the same phone turned sideways |
| `webkit-ipad-1024x768` | an iPad mini in landscape |
| `chromium-pixel-412x915` | an Android phone in Chrome |
| `firefox-412x915` | an Android phone in Firefox, with touch |
| `chromium-laptop-1366x768` | the laptop, which must not change at all |

`smoke.spec.js` says the app opens cleanly everywhere: no exception, no console
error, a drawn page and the sample comic's three pages.

`laptop-same.spec.js` compares six ordinary 1366x768 states with pictures made
from the commit before the phone work started. It runs on the laptop project
only; the phone projects skip it.

## Run it

```sh
npm run build                       # BASE_PATH=/<repo>/ when serving under a path
npm --prefix e2e-mobile ci
(cd e2e-mobile && npx playwright install --with-deps chromium webkit firefox)
(cd e2e-mobile && npx playwright test)
```

The suite starts `vite preview` on port 4273 by itself, so build first.

## Adding a spec

Put `e2e-mobile/<piece>.spec.js` here and import `test`/`expect` from
`@playwright/test`. Write the assertions for a phone: a control reaches its last
item, a button is at least 44 px, the page does not scroll sideways. Say what
the child can do, not how the CSS does it.

## Baselines

`laptop-same.spec.js-snapshots/*.png` were made on Linux with the Playwright
version pinned in `package.json`. To remake them after a deliberate laptop
change (there should not be one):

```sh
cd e2e-mobile && npx playwright test laptop-same --update-snapshots
```

Look at the new pictures before committing them: the whole point is that the
laptop did not move. A changed button shows up as thousands of differing
pixels; a few anti-aliased letters are allowed by `expect.toHaveScreenshot` in
`playwright.config.js`.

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

`laptop-same.spec.js` compares six ordinary 1366x768 states with what main
paints in the same run. It runs on the laptop project only; the phone projects
skip it, and the laptop project skips `mob-draw.spec.js`, whose three
phone-sized describes belong to the phones.

## Run it

```sh
npm run build                       # BASE_PATH=/<repo>/ when serving under a path
npm --prefix e2e-mobile ci
(cd e2e-mobile && npx playwright install --with-deps chromium webkit firefox)
(cd e2e-mobile && npx playwright test)
```

The suite starts `vite preview` on port 4273 by itself, so build first, with the
same `BASE_PATH` you serve with (`BASE_PATH=/mj-comic-studio/ npm run build`).
Pass that in the environment too: `BASE_PATH=/mj-comic-studio/ npx playwright
test`. `MOB_PORT` and `MAIN_PORT` move the two servers off 4273/4274 when
another suite has them.

## Adding a spec

Put `e2e-mobile/<piece>.spec.js` here and import `test`/`expect` from
`@playwright/test`. Write the assertions for a phone: a control reaches its last
item, a button is at least 44 px, the page does not scroll sideways. Say what
the child can do, not how the CSS does it.

## The laptop's comparison

There are no committed baselines, on purpose. `laptop-same.spec.js` needs main
built from source and served beside this branch, on the next port:
`main-build.js` makes a worktree of `origin/main` in the temp folder, installs
it and builds it once (and again whenever main moves on), then serves it. So
both pictures of a state are painted by the same browser, the same fonts and the
same rasteriser, and a font that differs from the machine the suite was written
on cannot fail the run.

The row of buttons in the top bar is left out of the comparison: the Save
button's words are not main's words (main's laptop button reads "Save an
editable copy", this branch's says "Save a copy"), so the row, which is laid
out from its right edge, moves by as much as the words differ. The row is
checked on its own instead -- the same buttons, in the same
order, saying the same words (`actionsRow` in the spec). Everything
else -- the brand, the page, the tools, the dock, the page strip -- is compared
pixel for pixel (`maxDiffPixels: 0`, `threshold: 0`).

If a picture differs, main's own picture of that state is in
`e2e-mobile/.main-seen/`, and Playwright writes the actual and diff images in
`test-results/` beside it. Look at the diff: a moved button or a wider rail is
the failure this file exists to catch.

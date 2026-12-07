# Handoff: where the build stands

Updated 2026-12-07. This page is for the parent (and for whoever helps next): it
says what the app is today, what was merged, how to run the checks, and what is
still open. It describes only what can be seen in this repository. The repository
is public, so nothing here is private.

Comic Studio is a browser comic maker: a Vite app in plain JavaScript, drawn with
Fabric, that also runs on the child's old laptop and its Chromium 112.

## Where things stand

Everything is merged to `main` up to PR 22 (the security fixes). Nothing else is
open, nothing is waiting on a branch. Every merge to `main` is what the live site
serves.

One line per merged pull request, newest first:

- **#22** Security fixes from the final audit: strict Content Security Policy,
  picture and zip checks, Drive binding by comic id, lazy Google sign-in, a
  browser-wide PIN lockout, a frame guard, and pinned workflows.
- **#21** Round 2 polish: the style panel docks beside the page, and deleted
  comics go to a bin.
- **#20** Design polish from the review: tool rail, first-run hints, panel colour.
- **#19** Next wave: bubble styles, caption looks, sound words, drawing tools,
  block stickers and better ChatGPT pictures.
- **#18** Block world: a new original blocky art style with six ready-made
  characters.
- **#17** Show where Drive saves, with an "Open in Drive" link.
- **#16** Page shapes: Tall, Wide and Square comics, with phone reading.
- **#15** Switch on Google Drive sync for the live site.
- **#14** One "Make with ChatGPT" button, My stuff, and no AI service (the old
  online picture helper and its panel are gone).
- **#13** Modern art pack: new modern kids with a full builder.
- **#12** Google Drive sync for My comics.
- **#11** Flipbook: draw frames, play them on a page and save a GIF.
- **#10** Add the flipbook speed test page for the old laptop.
- **#9** Make with ChatGPT: ready words for a picture character.
- **#8** My characters: picture characters from any AI tool or from a drawing.
- **#7** AI pictures through one Cloudflare Worker (later removed by #14).
- **#6** PDF, print, a publish zip with a web reader, and a gallery.
- **#5** Drawing tools, storyboard and sticker colours.
- **#4** Character builder, cartoon style, pictures and object tools.
- **#3** The playable comic editor.
- **#2** Wave 0: the comic format, undo, the tool registry and the Pages pipeline.
- **#1** The final plan and the reviewed first draft.

Between #1 and #2 there were a few direct commits that set up the comic format,
the undo commands, the tool registry and the pack index, and that switched the
Pages deploy off until the repository was ready.

## What the app does today

One line per feature, all visible in `src/packages/` and the docs:

- **Page shapes:** a comic uses Tall (A4, the default), Wide (16:9) or Square
  pages, and changing its shape converts every page together; the reader fits
  the page to a phone too.
- **Characters:** a character builder with blocky and cartoon parts, a modern
  pack with 13 layered parts, and a block-world pack with 14 layered parts and
  six ready-made characters; parts, colours and faces are all chosen in the
  builder.
- **Picture characters:** a character can be made from a picture (from an AI
  tool, from paper, or drawn in the app) with up to 12 poses.
- **Bubbles and captions:** seven bubble shapes (speech, thought, shout,
  whisper, scream, robot, narrator), joined bubbles, bent tails, captions and
  story boxes with square, rounded or torn edges, bold and italic, letter
  outlines.
- **Sound words:** sound-word art (burst, zap, crash, splat, cloud), two-colour
  letters and a short synthesised sound the reader can tap.
- **Drawing tools:** pen, colours, shapes, fill, mirror drawing, width, eraser
  and undo, with drawings that stretch with their box.
- **Stickers:** block stickers with tint, from the sticker picker.
- **Make with ChatGPT:** one button builds the words for a scene, a character or
  an object, copies them and opens ChatGPT in a new tab. A grown-up pastes them
  and submits the request, then checks the picture and brings it back with
  Ctrl+V — ChatGPT's terms want users to be 13 or older, and a younger child
  does not use a grown-up's account. The last 20 requests stay in this browser
  only.
- **My stuff:** three shelves — Characters, Objects, Backgrounds — for pictures
  kept inside the comic itself.
- **Flipbook:** a cartoon drawn frame by frame, played on the page and saved as
  a GIF.
- **Docked style panel:** the style controls for the selected object sit in a
  panel beside the page instead of over it.
- **My comics:** the list of saved comics, with a bin for deleted comics (kept
  30 days, restorable, and "Empty the bin" to throw them away at once).
- **Google Drive:** an optional second copy of each comic in a grown-up's Drive.
- **Grown-up PIN:** one small dialog in front of Drive's Connect, Disconnect and
  Change-PIN actions.
- **Publish and the reader:** a publish zip with a web reader, and a gallery
  that is built from `comics/`.
- **Print, PDF, PNG and GIF export:** a Print button (all pages in one print
  job, portrait or landscape by the page shape), "Save PDF" (A4 or Letter),
  "Save PNG", and a GIF from a flipbook.
- **Offline use:** a service worker pre-caches the app, its packs and its own
  files, so it opens without the internet and says when an update is ready.

## Security: what the last audit changed, and what a parent should know

From the PR 22 diff (commit "Security fixes from the final audit"):

- **Content Security Policy on the editor page** (`index.html`, a meta tag,
  because GitHub Pages cannot send headers): the app's own files, `blob:` and
  `data:` pictures, `blob:` workers, Google's sign-in and its style sheet, and
  inline styles — but no inline script, no `eval`, no objects, no form posts and
  no base change.
- **The published reader's script is named by its hash.** The reader page allows
  one inline script only: the exact sha256 of the script the page was built
  with. Any other inline script does not run.
- **Pictures are checked by their own bytes:** a complete PNG signature or a
  JPEG start-of-image marker, and a size read from the header before anything is
  decoded or stored. A file whose declared type or size does not match the
  pixels is refused.
- **Zips are checked before they are unpacked:** a `.comic` file's zip end
  record is read first, zip64 archives and more than 400 entries are refused at
  once, and the bytes that really came out are counted against the output budget.
- **Drive files are bound to a comic id:** every upload stamps
  `appProperties.comicId`, and a downloaded file whose id does not match opens
  as a copy — it can never take over, or be linked to, a comic saved here.
- **Google sign-in is lazy:** Google's script is fetched only when a grown-up
  presses Connect, not when My comics opens.
- **The PIN lockout lives in `localStorage`:** it is shared by every tab,
  survives a reload, and a value planted by hand is capped (the count is capped
  and a lock longer than the real maximum is ignored).
- **A frame guard:** a meta tag cannot carry `frame-ancestors`, so the app checks
  at startup whether it sits inside someone else's page; if it does, it shows a
  message with a link to open the app in its own tab and does not start the
  editor.
- **Workflows are pinned** to full action commit SHAs, and only the deploy job
  may publish: the checks job in `ci.yml` has `contents: read`; the `deploy.yml`
  build job (which runs `npm ci`) adds `pages: read`, which
  `actions/configure-pages` needs, and still cannot publish; only the deploy job
  has `pages: write` and `id-token: write`.

Advice for the parent, not code:

- **The child's Chromium 112 does not get security fixes** (for example
  CVE-2023-4863, a picture-decoding bug). The app's checks reduce risk but
  cannot fix browser vulnerabilities, so use trusted pictures and comic files
  only, keep that laptop's browsing to the app, and prefer a supported browser
  for Google sign-in and ChatGPT.
- **A `github.io` address is shared** with any other Pages sites on the same
  GitHub account. Do not host untrusted pages there.
- **Use a separate OAuth client for localhost testing** (build with
  `VITE_DRIVE_CLIENT_ID`), so a test build never carries the family's client ID.
  The family client also allows `http://localhost:4173` today; remove that origin
  once the test client works.
- **Keep real names out of characters and out of ChatGPT requests.** The
  published gallery is public, and ChatGPT requests leave this laptop. If the
  child is under 13, the grown-up makes the request in their own ChatGPT account
  and the child does not sign in to it.

## How to run, test and publish

Install Node.js 22.12.0 or newer, with npm, and run these commands from the
repository root:

```sh
npm ci
npm run dev        # open the address it prints
npm run build      # a production build in dist/
npm run preview    # serves the build at http://localhost:4173
```

Checks, the same as `.github/workflows/ci.yml`:

```sh
npm run lint
npm test           # unit tests (vitest)
npm run build
```

The browser suite is a separate set of Playwright specs (`e2e/*.spec.js`), run
on **Chromium 112**, the oldest browser the app supports. They test `dist/`
through `vite preview`, so build in the repository root first:

```sh
npm run build      # in the repository root, first
cd e2e
npm ci
npx playwright install chromium
npx playwright test
```

If Chromium 112 cannot be installed, point `PW_CHROMIUM` at an existing Chromium
112 binary.

The CI workflow runs lint, unit tests and the build in one job, and the Chromium
112 browser suite in a second.

Publishing the app is automatic: `.github/workflows/deploy.yml` builds and
deploys to GitHub Pages on every push to `main`, but only when the repository
variable `DEPLOY_PAGES` is `true` — and `DEPLOY_PAGES` is on today, so the site
at the repository's Pages address is the build of `main`. CI (`ci.yml`) runs only
on pull requests, so a direct push to `main` deploys with only the deploy job's
own lint, tests and build. Publishing a comic into the gallery is done by hand
from the **Publish** zip — `comics/README.md` has the steps and the rules.

## Where things live

Top-level folders and files:

- `.github/workflows/` — `ci.yml` (checks) and `deploy.yml` (Pages).
- `comics/` — one folder per published comic; `scripts/build-gallery.mjs` builds
  the gallery from it.
- `docs/` — `FORMAT.md` (the comic format and the contracts), `DRIVE.md` (Google
  Drive), `HANDOFF.md` (this page) and `PLAN-v1-reviewed.md` (the first draft).
- `e2e/` — the Chromium 112 browser tests (Playwright).
- `public/` — everything served as it is: `packs/` (all the art), `starter/`
  (the sample comic) and the favicon.
- `scripts/` — build-time tools: the gallery builder, the art-pack builders and
  the flipbook speed test page.
- `src/` — the app itself.
- `test/` — the unit tests, including `test/packages/` (one file per package).
- `PLAN.md` — the final plan; `THIRD-PARTY-NOTICES.md` — the licences of the
  libraries used; `index.html` — the page the app starts from.

Inside `src/`:

- `src/canvas/` — the Fabric page, the page view and the page strip.
- `src/core/` — the editor, commands and undo, the image store, renderers, the
  tool registry and text fitting.
- `src/format/` — the comic file format and its validation.
- `src/save/` — saving comics in the browser, the `.comic` zip, backups and
  `src/save/drive/` (Google Drive).
- `src/sw/` — the offline service worker.
- `src/ui/` — the shell, the dialogs and the grown-up PIN.
- `src/assets/` — the asset-pack index and SVG cleaning.
- `src/sample/` — the sample comic.

Inside `src/packages/`, one folder per feature (each has its own `index.js` and
is loaded automatically):

- `aipicture/` — Make with ChatGPT: the request words and the history.
- `bubbles/` — speech bubbles and their shapes.
- `captions/` — captions, story boxes and sound words (sound-word art and
  presets are here).
- `characters/` — the character builder and the blocky, cartoon, modern and
  block-world options.
- `drawing/` — the drawing tools: bar, colours, shapes, fill, symmetry.
- `export/` — print, "Save PNG" and the page pictures, and "Make another
  episode".
- `flipbook/` — the flipbook: drawing, playback, timing and the GIF.
- `images/` — pictures: file checks, paste, resize and cleanup.
- `mychars/` — picture characters, poses and My stuff's shelves.
- `objects/` — the object tools (move, resize, reorder, lock, delete).
- `panels/` — panel layouts, frames and panel colour.
- `pdf/` — the small PDF writer.
- `publish/` — the publish zip, the reader page, the gallery files and sounds in
  the reader.
- `shapes/` — page shapes: the chooser, the conversion and the overflow rules.
- `sounds/` — the synthesised sounds the reader can play.
- `stickers/` — the sticker picker.
- `storyboard/` — turning words into a page plan.

## The file format, and Google Drive

**The format.** A comic is plain JSON in a `.comic` zip, at version 4, with pages,
panels, objects, characters and pictures by hash; a version 1, 2 or 3 file still
opens and is upgraded in place, and a file from a newer version is refused with a
friendly message. Every rule — objects, limits, the optional looks and sounds —
is written down in `docs/FORMAT.md`, which is the page to read before changing
anything that is saved.

**Google Drive.** Drive is an optional second copy: one "Comic Studio" folder,
one `.comic` file per comic, the `drive.file` scope only, and every upload and
download started by a button press. `docs/DRIVE.md` has the format, the PIN, the
conflict question and what happens when the folder is trashed. The OAuth client
ID is public configuration in `src/save/drive/config.js`; the app uses no client
secret, so nothing secret is stored in this repository.

## Art packs: the rule that must not be broken

- **Never change `blocky-basic`, `cartoon-basic`, `modern-basic` or
  `blockworld-basic`.** Old comics refer to their items by name, so a changed or
  removed item changes or breaks a comic that already exists. New art goes in a
  new pack.
- **All art must be original.** No game's names, skins, textures or logos —
  nothing copied — because the repository and the gallery are public.
- **Any change to an art style needs the parent's OK first.**

## Open items, not built

- Rename the repository to a neutral name; the name and live address carry family
  initials (PLAN.md B8). After a rename, update the OAuth client's allowed origins
  and the deploy.yml comment.
- Older versions of docs in git history hold private folder paths and names;
  rewriting a page does not remove them. Only a history rewrite or a fresh
  repository does (the parent's decision).
- `defaultTint` in `pack.json`: not built, so the builder always picks the first
  colour.
- Storyboard drafts of comics deleted from My comics stay in the browser's
  `localStorage`.
- Switching the sample comic to block-world characters — waits for the parent.
- Flipbook close/auto-save and sharing stages — not confirmed as wanted.
- Purging pictures that nothing uses after "Empty the bin" — left out on purpose,
  so a restore never shows a blank panel.
- The CI browser download is not checksum-pinned (`npx playwright install
  chromium`).
- In the extreme case where an object fills the whole stage, the style dock may
  overlap it — by design.

## How to add a feature safely

1. **Tests first.** A fix or a feature starts as a failing test; a change to
   saved data starts in `docs/FORMAT.md`.
2. **Small pieces.** One package per change, in its own folder, with its own
   tests under `test/packages/`. A change to a shared file (`src/format`,
   `src/core`, `main.js`) is its own small commit, named in the PR.
3. **Three reviews** before a merge, each from a different model, then fix what
   they agree on and ask the parent when they conflict.
4. **CI must be green** — lint, unit tests, the build and the Chromium 112
   browser suite.
5. **Squash merge.** One PR becomes one commit on `main`, and the deploy follows
   the merge.

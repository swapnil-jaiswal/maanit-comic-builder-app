# Comic Studio: Final Plan (v2)

Date: 6 December 2026. Status: final plan after review by two AI models: ChatGPT (gpt-6.1-sol, run through Hermes) and Claude Fable 5.2. Part C lists every review suggestion and what was decided.

---

## Part A: Background context

### A1. Who it is for

- A parent wants an app for their son, who designs comics. He plans the story and characters on paper, and a family member then uses a general AI image tool to make the finished pages.
- His first comic, "The Amazing Story of JJ and Mikey", has 15 pages of game-inspired blocky art: a cover, a credits page, story pages and a recap page.
- The app is for him first. It may open for general use later. Characters must not be limited to one game's style.

### A2. Format of the sample comic

- A cover with the title, the characters and an introduction box.
- Each story page has a coloured title bar ("Page 3 · Episode 3"), one to three panels, speech bubbles, a narration paragraph under the panel and script-style dialogue lines ("JJ: ...").
- Pages use big headings ("Victory!") and sound effects ("BANG!").
- The last page is a checklist recap followed by "To be continued...".

### A3. Requirements from the parent

1. The app runs on a Windows laptop and an old Ubuntu laptop, and is easy on both.
2. It has ready-made bubbles plus tools to create new characters.
3. It mixes online AI art with offline manual creation.
4. The layout is simple and intuitive.
5. It offers a faster way than drawing on paper.
6. It exports PNG, PDF and a web page.
7. Comics are published on GitHub Pages and the parent pays nothing. AWS S3 may come later.
8. It is built with Hermes sub-agents in parallel and cross-checked against this plan, with cheaper Claude sub-agents as the fallback.

### A4. Fixed facts (verified December 2026)

- **Ubuntu laptop:** Intel i3-2350M (2011, 2 cores and 4 threads), 8 GB RAM and Ubuntu 18.04 32-bit. The OS will not be reinstalled.
- **Browsers on it:** Firefox 144 was the last 32-bit Linux release. ESR 140 was promised updates "until at least September 2026", a date that has now passed. Ubuntu's last 32-bit Chromium for 18.04 is version 112. The app therefore targets Firefox 115+ and Chromium 112+.
- **Memory:** a 32-bit browser process can address far less than 8 GB, so the app must keep its memory use small.
- **Repository:** the repository under an earlier name in the `swapnil-jaiswal` account is public and empty. GitHub Pages is free for public repositories, with a 1 GB site limit and a soft limit of 100 GB of bandwidth a month. It offers static hosting only, with no publishing API and no secret storage.
- **Hermes:** the bridge runs up to 8 tasks at once, with a 15-minute default timeout. Read-only tasks worked on 6 December 2026, and a coding task with branches has not been tried yet.
- **Pollinations AI:** the current docs say "All generation requests require an API key", with publishable `pk_` keys allowed in the browser but rate limited. Free keyless use is no longer certain.

---

## Part B: Final plan

### B1. Summary

**Comic Studio** (working name) is a free, browser-based comic maker. It needs no install, works offline after the first visit and publishes to GitHub Pages.

Changes from v1 after the review:

- **First release:** it is smaller and ships as a playable vertical slice in week 3.
- **Shared rules first:** the data format and editing rules are fixed before parallel coding starts.
- **Saving:** comics are saved more safely.
- **Publishing:** it is parent-approved.
- **AI:** it comes last, is off by default and is run by the parent.

### B2. Faster than drawing on paper

He keeps paper for planning and uses the app to avoid redrawing.

1. **Remix the sample:** the app opens a ready-made 3-page adventure in the JJ and Mikey layout, so his first comic takes about two minutes.
2. **Reuse characters:** he builds a character once and reuses it in every panel with a new expression.
3. **Import images:** he loads a phone photo or uses the laptop webcam. The app shrinks the image, cleans the paper to white and removes location data from the photo.
4. **Storyboard first:** he types the story beats and dialogue, and the app lays out the pages and bubbles.
5. **Draw:** he makes quick drawings with a mouse.
6. **AI art:** an optional extra that a parent turns on.

### B3. First release scope (MVP)

| Area | In the first release | Deferred |
| --- | --- | --- |
| Pages | Cover, story and recap pages; 1, 2, 3 and 4-panel layouts plus a splash page; title bar; narration box; dialogue lines; duplicate, reorder and delete pages (deleting a page needs a confirmation) | Series, custom grids |
| Bubbles and text | Speech, thought and shout bubbles with draggable tails; a custom fit that shrinks text to the bubble; captions; outlined sound effects; 3 bundled open-licence fonts | Whisper bubble, curved text |
| Characters | Character builder with 2 styles (blocky and cartoon); expressions; character library | Chibi and stick-figure packs, poses, pack import |
| Objects | Duplicate, flip, bring forward or back, lock, snap to panel, zoom, recolour stickers, Ctrl+Z, Delete, copy and paste, "Edit words" button | Layers panel |
| Images | Raster import (PNG and JPEG) from file or webcam, with photo clean-up | Auto-trace, SVG upload |
| Drawing | Pencil, brush, line, shapes, eraser, undo | Flood fill, pen pressure |
| Reading | Full-screen "Read my comic" mode, Print button, "Make another episode" | Animations |
| Saving | IndexedDB auto-save, crash recovery prompt, downloadable `.comic` backup file, reminder to save before switching laptops | Cloud sync (moved: Google Drive sync, see docs/DRIVE.md) |
| Export | PNG per page, PDF, web reader | Poster image |
| AI | Optional and last, off by default, parent-operated | Sketch-to-art |

### B4. Screen layout

The screen has a top bar, a left strip of tools, the page in the centre and page thumbnails at the bottom. This is unchanged from v1, with these additions:

- Big selection handles.
- An "Edit words" button on bubbles.
- A "Next panel" button.
- Keyboard shortcuts.
- Controls written as normal HTML buttons, not drawn on the canvas, so they stay readable and keyboard-friendly.

### B5. Architecture and tech stack

- **Static web app:** it runs on GitHub Pages. Nothing it does needs a server: pictures made with ChatGPT are pasted in by hand, so there is no AI key to hide and nothing to deploy for them.
- **Language and build:** plain JavaScript (ES2020) with JSDoc. Vite with explicit targets `['firefox115', 'chrome112']` and `base` set to the repository path. Vite only translates syntax and adds no missing browser features, so `eslint-plugin-compat` flags any API the baseline lacks.
- **Canvas:** Fabric.js, pinned to one tested major version. Fabric's text boxes wrap but do not shrink text to fit, so bubble fitting is custom code. Fonts are bundled locally and loaded with `document.fonts.load()` before rendering and export.
- **Comic format v1 (defined in Wave 0):** a versioned JSON manifest in page coordinates, independent of Fabric. Images are stored as IndexedDB blobs keyed by hash, never as base64 inside the JSON. The `.comic` backup file is a zip of the manifest plus its images.
- **Undo:** a command-based undo stack shared by every tool, not snapshots of the whole page.
- **Memory:** one live Fabric canvas; other pages are shown as small JPEG thumbnails. Imported images are capped at 1600 px on the long side. `navigator.storage.persist()` is requested, and storage errors are shown, not hidden.
- **Offline:** the service worker is built in Milestone 1, scoped to the Pages path, and shows an "update available" prompt.
- **Safety in code:**
    - SVG art packs are sanitised.
    - All text in exported web pages is escaped.
    - Remote images are fetched in a way that keeps the canvas exportable.
    - Oversized or broken files are rejected with a friendly message.
- **Tests:**
    - Vitest for logic.
    - Playwright smoke tests, pinned to an older Playwright release that bundles Chromium 112 (exact version to confirm in Wave 0).
    - A manual check on the real Ubuntu laptop every milestone, starting in week 1.

### B6. AI pictures through the family's own ChatGPT, no service

- **One button, no switch and no PIN:** the toolbar has **"✨ Make with ChatGPT"**. The child uses it alone; nothing is turned on or off, and no grown-up gate stands in the way.
- **What it does:** it builds the words of a request and copies them, then opens https://chatgpt.com in a new tab (a real link, `rel="noopener noreferrer"`). The child pastes the words into the chat, copies or downloads the picture, and comes back and presses **Ctrl+V** (or uses the 🖼️ Picture tool) to put it in the panel he picked. One Ctrl+Z takes it away again.
- **Three kinds of request:** 🏞️ a scene — a place (background only) or a whole panel (with the comic's characters) — 🧑 a character (the My characters pickers: who, clothes, colours, pose, style) and 📦 an object (cave, house, tree, vehicle, animal, weapon, food, world item), asked for as a 3D-looking drawing on a plain white background.
- **The words carry the comic's own facts:** the target panel's shape at up to 1600 px ("wide 16:9 picture, 1600 x 900, or the closest size you can"), the art style of the characters on the page, the page's story words and the names and looks of the characters. Every scene and panel request says "made-up characters (not real people)" and "friendly and right for children".
- **The app sends nothing:** no key, no account, no request of its own. The child signs in to ChatGPT with a grown-up the first time. The tip line asks for made-up names and says never to type a real name, school or address.
- **🕘 My past requests:** the last 20 requests of each comic, kept in this browser only (not in the comic, the `.comic` file, Drive or a published comic). "Copy again" and "Change it" work from the list; deleting the comic deletes its list.
- **🧺 My stuff** (the old 🧑‍🎨 My characters) has three tabs — Characters, Objects, Backgrounds — and keeps a picture in the comic itself as an ordinary `assets` entry with the optional `shelf`, `label` and `shelvedAt` fields, so a kept picture is never pruned, saves with the comic and an old comic opens with empty shelves.
- **Manual route:** pictures made in any AI tool, drawn on paper or drawn in the app still import the same way.

### B7. Export

- **Order:** pages are exported one at a time, and each temporary canvas is freed before the next.
- **PNG:** one image per page, at 1.5x to 2x.
- **PDF:** a small hand-written PDF writer (`src/packages/pdf/writer.js`) with JPEG pages at about 0.85 quality, A4 or Letter chosen explicitly. Text in the PDF is part of the image, so it cannot be selected. (Changed from jsPDF in M4: no new dependency and less memory, since every page is one JPEG.)
- **Web reader:** a "publication zip" containing `index.html`, page images and a small flip-through reader. Project files are never included.
- **Test target:** a full 15-page comic must export on the old laptop by Milestone 4.

### B8. Publishing and hosting

1. The child clicks Publish. The app shows "Anyone can view this" and makes a publication zip.
2. A parent checks the zip and uploads it through the GitHub web page into `comics/<name>/`.
3. A GitHub Action rebuilds the gallery index. No GitHub token is ever stored in the browser.

**Privacy:**
- Credit nicknames only.
- Rename the public repository to a neutral name before the first deploy, because the current name and URL carry family names.

**Hosting:** GitHub Pages is the chosen host. Cloudflare Pages is the free fallback, and S3 comes only later.

### B9. Milestones (10 weeks)

| Weeks | Milestone | Scope | Child tryout gate |
| --- | --- | --- | --- |
| 1 | Wave 0: rules and pipeline | Comic format v1, command/undo API, tool registry, asset index format, Vite targets and base path, service worker skeleton, Pages deploy, Hermes write-task pilot | none (lead only) |
| 2 to 3 | M1 Playable slice | 1 to 4-panel layouts, bubbles with text fit, captions and sound effects, one blocky character pack, save and recovery, PNG export, read mode, remixable sample | Rebuilds sample page 1 alone, on the Ubuntu laptop |
| 4 to 5 | M2 Make it his own | Character builder (blocky and cartoon), expressions, image import from file or webcam, photo clean-up, object tools (duplicate, flip, order, snap) | Makes a new character and uses it on 3 pages |
| 6 | M3 Draw and storyboard | Drawing tools, storyboard list | Plans an episode in the storyboard |
| 7 to 8 | M4 Share | PDF, web reader, publication zip, gallery Action, Print | A comic is live on GitHub Pages |
| 9 | M5 AI | ✨ Make with ChatGPT button, Ctrl+V paste, 🧺 My stuff | Child asks ChatGPT for one picture and pastes it into a panel alone |
| 10 | Buffer | Child testing and fixes | Full episode made without help |

### B10. Work breakdown and how sub-agents are used

- **Wave 0 (lead only):** contracts and pipeline, plus one Hermes pilot that writes code on a branch and opens a pull request. The plan only counts on Hermes for coding if this pilot works.
- **Package size:** each package fits in about 10 minutes of agent time (the Hermes timeout is 15 minutes). Each lives in its own folder and registers itself with the tool registry, so packages do not edit shared files.
- **Parallelism:** 3 to 4 packages at a time, not 8. Asset packs, fixtures and exporters run in parallel well. The canvas core, selection, undo and saving stay with the lead.
- **Order of tries:** Hermes first. If a task fails, the cause is found and the brief fixed before retrying. A Claude sub-agent is tried after two failed attempts.
- **Review:** an independent reviewer checks each package against this plan: scope, test, browser baseline, memory budget and art licence. After every merge an integration test runs on the baseline browsers.
- **Critical path:** integration is the critical path, and time is budgeted for it each week.
- **Art track:** art (character parts and scenes) is its own reviewed track. Two styles at about 6 slots and 4 to 5 options each is roughly 50 parts.

| ID | Package | Milestone | Depends on |
| --- | --- | --- | --- |
| W0 | Contracts, pipeline, Hermes pilot | Wave 0 | none |
| A1 | Panel templates and title bar | M1 | W0 |
| A2 | Bubbles with tails and text fit | M1 | W0 |
| A3 | Captions, narration, sound effects | M1 | W0 |
| A4 | Save, recovery, `.comic` file | M1 | W0 |
| A5 | PNG export and read mode | M1 | W0 |
| A6 | Blocky character pack and sample comic (art track) | M1 | W0 |
| B1 | Character builder | M2 | A6 |
| B2 | Cartoon style pack (art track) | M2 | B1 |
| B3 | Image import, webcam and clean-up | M2 | A4 |
| B4 | Object tools | M2 | W0 |
| C1 | Drawing tools | M3 | W0 |
| C2 | Storyboard | M3 | A1, A2 |
| D1 | PDF export | M4 | A5 |
| D2 | Web reader and publication zip | M4 | A5 |
| D3 | Gallery GitHub Action | M4 | D2 |
| E1 | ✨ Make with ChatGPT, Ctrl+V paste, 🧺 My stuff | M5 | A4 |

### B11. Risks and child safety

| Risk | Plan |
| --- | --- |
| The Ubuntu laptop's browsers no longer get security fixes | Use it mainly for editing; do publishing on the Windows laptop; check once whether a maintained browser package exists for it |
| An unsuitable AI image | The child asks ChatGPT himself and a grown-up signs in there; every request says "made-up characters (not real people)", "friendly and right for children" and asks for no words in the picture |
| Personal details become public | Neutral repository name, nickname credits, parent-approved publishing, no child photos |
| Lost work | Auto-save, crash recovery, `.comic` backups, storage-error messages |
| The old laptop runs out of memory | Image caps, one live canvas, page-by-page export, tests on that laptop every milestone |
| Hermes cannot do coding work | Pilot in Wave 0; Claude sub-agents as fallback |
| ChatGPT changes its sign-in or rules | The app only copies words and opens a chat tab, so it cannot break with the provider; a picture from any AI tool still imports the same way |

### B12. Open questions for the parent

- What is your son's age and reading level? It sets the font size and the number of words on buttons.
- Can the public repository be renamed to a neutral name before the first deploy?
- What should the app and the gallery be called?
- Should comics credit co-creators by nickname only?
- Does the Windows laptop have a touchscreen?

---

## Part C: How the two reviews were consolidated

| # | Suggestion | ChatGPT | Fable 5.2 | Decision |
| --- | --- | --- | --- | --- |
| 1 | Publishing has no working mechanism; use a parent-uploaded zip, never a token in the browser | Yes | Yes | Adopted (B8) |
| 2 | Public repository and names expose the child | Yes | Yes | Adopted; rename asked as an open question (B8, B12) |
| 3 | Define the comic format, undo and editor contract before parallel work | Yes | Yes | Adopted as Wave 0 (B9, B10) |
| 4 | Saving: images as blobs, not base64; versioned format; backups; persistent storage | Yes | Yes | Adopted (B5) |
| 5 | First release scope too big; ship a vertical slice | Yes | Yes | Adopted (B3, B9) |
| 6 | Offline and performance checks must start in Milestone 1 | Yes | Yes | Adopted (B5, B9) |
| 7 | Export can exhaust memory; export page by page, JPEG, drop the poster | Yes | Yes | Adopted (B7) |
| 8 | The old laptop's browser security is a real risk now that the ESR date has passed | Yes | Noted | Adopted as a usage rule (B11) |
| 9 | AI: off by default, parent-operated; a shared PIN is only a speed bump | Yes | Yes | Adopted (B6), then replaced on 6 December 2026 by the ChatGPT words route: no switch, no PIN |
| 10 | Pollinations now needs a key; hide it behind one small proxy with an origin lock and a cap | Partly | Yes | Adopted; Pollinations docs checked: "All generation requests require an API key". Replaced on 6 December 2026: no proxy and no key, the child pastes the words into ChatGPT himself (B6) |
| 11 | Sanitise SVG, escape exported HTML, handle remote-image CORS | Yes | no | Adopted (B5) |
| 12 | Bubble text fit and fonts need custom work | Yes | Yes | Adopted (B5) |
| 13 | Missing fun features: remixable sample, read mode, duplicate, snap, shortcuts, crash recovery | Yes | Yes | Adopted (B3) |
| 14 | Playwright does not test Chromium 112 or 32-bit; add compatibility lint and real-laptop checks | Partly | Yes | Adopted; Playwright version to confirm (B5) |
| 15 | Set Vite targets explicitly, with `base` and service worker scope for the Pages path | Yes | Yes | Adopted (B5) |
| 16 | Phone-to-laptop path: webcam capture, downscale, strip location data | no | Yes | Adopted (B2) |
| 17 | Characters are the main fun and should come earlier | Partly | Yes | Adopted: blocky pack in M1, builder in M2 |
| 18 | 4 art styles is 120+ parts of design work | no | Yes | Cut to 2 styles, separate art track |
| 19 | Run 2 to 4 agents in parallel, not 8; integration is the critical path | Yes | Yes | Adopted (B10) |
| 20 | Prove Hermes on a coding task with branches before relying on it | no | Yes | Adopted as the Wave 0 pilot |
| 21 | Add a child tryout to every milestone and a buffer for repairs | Yes | Yes | Adopted (B9) |
| 22 | Ask the child's age and reading level | no | Yes | Added to open questions |

Not adopted: none of the suggestions were rejected. Two claims stay unverified and will be checked in Wave 0: the Playwright release that bundles Chromium 112, and Pollinations' current free terms.

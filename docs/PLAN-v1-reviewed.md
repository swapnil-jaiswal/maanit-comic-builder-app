# Comic Studio: Background and Complete Plan (v1, for review)

The AI section here was replaced in PR 14: see PLAN.md B6.

Date: 6 December 2026. Status: draft v1, sent for review to two AI models before the final plan.

---

## Part A: Background context

### A1. Who is asking and why

- A parent wants an app for their son, who designs comics. Today he plans the story and characters on paper, then a family member uses a general AI image tool to turn them into finished comic pages.
- His first comic is "The Amazing Story of JJ and Mikey": a 15-page, game-inspired adventure (blocky Minecraft-like art) with a cover, a credits page, story pages and a recap page.
- The app is first for him. If he finds it useful, it may later be opened for general use.
- Characters must not be limited to Minecraft style. He must be able to create any new characters and worlds.

### A2. Format of the sample comic (the target the app must reproduce)

- Cover page with title, characters and an introduction text box.
- Each story page has a coloured title bar ("The Amazing Story of JJ and Mikey · Page 3 · Episode 3"), one to three panels, speech bubbles inside panels, a narration paragraph under the panel and script-style dialogue lines ("JJ: ...", "Mikey: ...").
- Some pages have a big heading ("The Nether Journey", "Victory!") and sound-effect words ("BANG!", "SLING!").
- The last page is a checklist-style recap of all episodes plus "To be continued...".

### A3. Requirements stated by the parent

1. Run directly on two laptops: a Windows laptop and an old Ubuntu Linux laptop. Whichever laptop is free, the child should be able to use it easily.
2. Make comic design easy: ready-made artifacts such as speech bubbles, plus tools to create new artifacts such as characters.
3. A mix of AI art (online) and manual creation (offline drawing, uploads, ready-made parts).
4. Keep the layout simple, intuitive and easy.
5. Suggest a faster way than drawing on paper.
6. All export options: PNG images, PDF and a web page.
7. Publish comics so other people can view them easily. The parent first said "ChatGPT pages", then agreed to GitHub Pages. They will not pay anything for GitHub. AWS S3 may come later; free or cheapest options are preferred.
8. Building approach: offload coding to Hermes sub-agents (a local agent on the parent's computer, reachable through an MCP bridge) in parallel, cross-check their output against this plan before integrating, and fall back to cheaper Claude sub-agents when Hermes is not possible.

### A4. Fixed technical facts (verified online, December 2026)

- **Ubuntu laptop:** Intel Core i3-2350M (2011, 2 cores, 4 threads, 64-bit capable CPU), 8 GB RAM, Ubuntu 18.04 32-bit (i686, kernel 4.15). The parent has no time to reinstall the OS, so this stays as it is.
- **Browsers on that laptop:** Firefox stopped 32-bit Linux builds after Firefox 144; Firefox ESR 140 was promised security updates "until at least September 2026" (Mozilla). Ubuntu's last 32-bit Chromium for 18.04 is version 112 (April 2023, Launchpad). So the app must work on Firefox 115+ and Chromium 112+.
- **32-bit memory limit:** although the laptop has 8 GB RAM, each 32-bit browser process can use only part of it (roughly 2 to 3 GB at most), so the app must be memory-light.
- **Windows laptop:** current Chrome, Edge or Firefox.
- **GitHub repository:** the repository, under an earlier name, in the swapnil-jaiswal account: public, empty. GitHub Pages is free for public repositories: site up to 1 GB, soft limit of 100 GB bandwidth a month, 10 builds an hour, not for commercial or SaaS use.
- **Hermes bridge:** tested on 6 December 2026. Two read-only tasks ran in parallel and finished in 8 and 14 seconds. The bridge allows up to 8 concurrent tasks, with a 15-minute default timeout.

---

## Part B: The plan

### B1. Summary

Build **Comic Studio** (working name): a free, browser-based comic maker that runs on both laptops with no install, works offline after the first visit and publishes finished comics to a free GitHub Pages site.

- Page templates with panels, speech bubbles, captions and sound-effect text, a character builder, backgrounds, stickers, drawing tools, photo import of paper sketches and optional AI art.
- Any art style; the first character packs include blocky, cartoon, chibi and stick-figure styles.
- Exports: PNG (per page plus a poster of all pages), PDF and a web page reader.
- Cost: zero. AI art uses free tiers only, and the app works fully without AI.
- Delivery: five milestones over about 10 weeks of part-time work, built by parallel sub-agents.

### B2. Faster than drawing on paper

Keep paper for creative planning, but stop redrawing everything by hand.

| Option | How it works | Cost | Speed gain | Milestone |
| --- | --- | --- | --- | --- |
| Photo scan of paper sketches | Phone photo, upload; app crops, cleans the background to white and turns lines into a sticker or panel | Free | High | 2 |
| Storyboard first | Type each panel's story beat and dialogue in a list; app lays out pages and bubbles automatically | Free | High | 1 |
| Character builder | Pick head, face, hair, body, outfit and colour from parts; save once, reuse in every panel with new pose or expression | Free | Very high for repeated characters | 3 |
| In-app drawing with a mouse | Pencil, shapes, fill, eraser, undo | Free | Medium | 2 |
| AI art from a sentence | Describe a scene or character, get an image for a panel | Free tier | High for backgrounds | 4 |
| Drawing tablet | Optional USB pen tablet | Not needed | Medium | Any |

Recommended routine: plan on paper, type the story into the storyboard, photograph key sketches, then finish panels with characters, bubbles and AI backgrounds.

### B3. Features

| Area | Must have (first release) | Later |
| --- | --- | --- |
| Comic and pages | New comic with title and authors; cover; story pages; recap or "To be continued" page; reorder, copy and delete pages | Episodes grouped into series |
| Page templates | 1, 2, 3 and 4-panel layouts; full-page splash; title bar with page and episode number; narration box; dialogue lines under a panel | Custom grids, resizable gutters |
| Speech bubbles | Speech, thought, shout and whisper; draggable tail; auto-fit text; 3 kid-friendly fonts | Per-character bubble styles |
| Captions and sound effects | Narration and caption boxes; big outlined effect text | Curved and animated text |
| Characters | Builder from parts; 4 starter styles; poses and expressions; character library | Import packs made by others |
| Backgrounds and props | Starter library (sky, grass, cave, house, space, city); free-licensed stickers; colour fill | Search open art libraries |
| Drawing | Pencil, brush, line, shapes, fill, eraser, undo and redo | Pen pressure, layers |
| Photo import | Upload, crop, clean to white, darken lines, save as sticker or panel | Auto-trace to vector |
| AI art (optional) | Describe a scene or character, pick a style, place the image | Sketch photo to finished art |
| Saving | Browser auto-save; save and open a .comic.json file to move between laptops | Optional cloud sync |
| Export | PNG, PDF, web page reader | Share link from the app |

Every action can be undone, and nothing is deleted without an "Are you sure?" step.

### B4. Screen layout

One screen, three fixed areas, big labelled buttons, nothing hidden in menus.

- **Top bar:** comic name, Undo, Save, Export, Parent (PIN-protected settings).
- **Left tool strip (8 tools):** Layouts, Bubbles, Text and FX, Characters, Scenes, Draw, Photo, Make with AI. Clicking a tool opens a small tray of choices beside it.
- **Centre:** the page exactly as it will be exported. Click anything to move, resize, rotate or delete it.
- **Bottom strip:** page thumbnails (Cover, 1, 2, 3...), "+ Page" button, drag to reorder.
- **Kid-friendly rules:** buttons at least 44 px tall, icons with words, friendly error messages, short guided tour on first launch, auto-save every few seconds.

### B5. Architecture and tech stack

A static web app: all editing, saving and exporting happen in the browser. No server to run or pay for.

Inside the browser: editor screen, page canvas (Fabric.js), comic data (.comic.json and undo history), asset library (characters, scenes, stickers, fonts), exporters (PNG, PDF, web page) and browser storage (IndexedDB and offline cache). Outside the browser: GitHub Pages (loads the app, receives published comics), AI art services (return images) and the phone camera (photos of sketches).

| Layer | Choice | Why |
| --- | --- | --- |
| Language | Plain JavaScript (ES2020) with JSDoc types | Runs on Firefox 115 and Chromium 112; easy for sub-agents to review |
| Canvas editor | Fabric.js (supports Firefox 58+ and Chrome 64+) | Move, scale, rotate, group, brushes, JSON and SVG save built in |
| UI | Small hand-written components, no heavy framework | Fast start-up on the old laptop |
| Build | Vite, output target set to the browser baseline | One command to build and deploy |
| Saving | IndexedDB auto-save plus .comic.json download and open | Offline; moves comics between laptops by USB stick |
| PDF | jsPDF | PDF built in the browser |
| Offline | Service worker cache | Opens without internet after the first visit |
| Tests | Vitest for logic; Playwright smoke tests in Firefox and Chromium | Catches breakage before each release |
| Deploy | GitHub Actions to GitHub Pages | Free for public repositories |

Performance budget for the old laptop: working canvas about 1600 px on the long side, images compressed on import, only a few pages held at full size in memory, Fabric object caching limited, decorative objects not selectable, redraws batched.

Art packs are SVG files with a small JSON index, so new characters and styles need no code changes.

### B6. AI image generation

Optional, behind one "Make with AI" button, free services only.

| Service | Free allowance | Account or key | Role |
| --- | --- | --- | --- |
| Pollinations (default) | Free, no signup; one image at a time, at least 45 seconds apart per IP; up to 768 x 768 px | No | First choice; works straight from the browser |
| Cloudflare Workers AI, FLUX.1 schnell | 10,000 neurons a day free (about 58 neurons per 1024 x 1024 image at 4 steps, so well over 100 images a day) | Free account plus a tiny proxy to hide the key | Backup |
| Manual route | Unlimited | Any AI tool the family already uses | Save image, import like a photo |

Rules: parent PIN turns AI on or off; provider safety filter on (Pollinations safe=true) plus a word block-list; prompts wrapped with a style phrase; every image previewed before it is placed; results saved into the comic file; a countdown shows the wait between free requests.

### B7. Export

| Format | Output | Best for | How |
| --- | --- | --- | --- |
| PNG | One image per page plus a "poster" of all pages | Chat apps, printing one page | Canvas export at 2x |
| PDF | One file, cover first | Printing, emailing | jsPDF, one page image per PDF page |
| Web page | index.html, page images, small flip-through reader | Publishing on GitHub Pages | Template copied into the gallery site |

The .comic.json file is always kept so any comic can be edited again.

### B8. Hosting

GitHub Pages hosts the app and the comic gallery for free (public repository). Privacy: credit a nickname, never full name, school, photo or location.

| Host | Free allowance | Beyond free | Notes |
| --- | --- | --- | --- |
| GitHub Pages (chosen) | 1 GB site, 100 GB/month soft bandwidth, 10 builds/hour | Stays free | Not for commercial use |
| Cloudflare Pages | Unmetered bandwidth, 500 builds/month, 20,000 files, 25 MiB per file | Free plan enough | Best free fallback if it grows |
| Netlify | 100 GB/month bandwidth, 300 build minutes | Pro from $20/month | No reason to switch |
| Amazon S3 (later) | First 100 GB/month transfer out free | About $0.023 per GB-month storage; GET $0.0004 per 1,000 | Needs a card and billing alerts |

Recommendation: start on GitHub Pages; move to Cloudflare Pages, not S3, if traffic grows; use S3 only for AWS learning or a paid custom setup.

### B9. Milestones (about 10 weeks)

| Milestone | Weeks | Scope | Tryout gate |
| --- | --- | --- | --- |
| 1 Core editor | 1 to 3 | Panels, bubbles, captions, saving, storyboard, single-page PNG | He rebuilds sample page 1 alone |
| 2 Draw and photo | 4 to 5 | Drawing tools, photo import, scene library | |
| 3 Characters | 6 to 7 | Part builder, 4 art styles, saved characters | He makes a full comic without AI |
| 4 AI art | 8 | AI button, safety filter, parent PIN | |
| 5 Publish | 9 to 10 | PNG poster, PDF, web reader, gallery site, speed tuning | A comic is live on GitHub Pages |

### B10. Work breakdown for parallel sub-agents

| ID | Work package | Milestone | Depends on | Done when |
| --- | --- | --- | --- | --- |
| A1 | Skeleton: Vite, folders, lint, Pages deploy workflow | 1 | none | Empty app live on Pages |
| A2 | Comic data model, .comic.json save and open, auto-save | 1 | A1 | Round-trip test passes |
| A3 | Page canvas with panel templates (Fabric.js) | 1 | A1 | 1 to 4-panel and splash render |
| A4 | Bubbles with draggable tails | 1 | A3 | Text auto-fits every shape |
| A5 | Captions, narration, title bar, sound effects | 1 | A3 | Sample page 1 rebuilt |
| A6 | Storyboard list that creates pages and bubbles | 1 | A2 | 6 beats make 3 pages |
| B1 | Drawing tools with undo and redo | 2 | A3 | Works with mouse and touchpad |
| B2 | Photo import and clean-up | 2 | A3 | Phone photo becomes a clean sticker |
| B3 | Background and sticker library | 2 | A3 | 30+ items, licence noted for each |
| C1 | Character builder parts system | 3 | A3 | Character from 6 part slots |
| C2 | Four starter art styles as SVG packs | 3 | C1 | 5+ options per slot per style |
| C3 | Character library, poses, expressions | 3 | C1 | Saved character drops into any panel |
| D1 | AI panel: Pollinations, countdown, safety | 4 | A3 | Image in a panel in under 60 s |
| D2 | Cloudflare Workers AI fallback proxy | 4 | D1 | Switches over when Pollinations fails |
| D3 | Parent settings with PIN | 4 | A2 | AI off stays off |
| E1 | PNG and poster export (single page early) | 1 and 5 | A3 | Sharp text at 2x |
| E2 | PDF export | 5 | E1 | 16-page comic exports on old laptop |
| E3 | Web reader export and gallery | 5 | E1 | Comic opens on a phone |
| E4 | Offline cache and performance pass | 5 | all | Loads under 5 s in Firefox ESR 140 |

How each package is run and checked:

1. The lead session writes a short brief per package: goal, files it may touch, interface to follow and the "Done when" test.
2. Up to 8 independent packages start at once on Hermes, each on its own git branch.
3. If a Hermes task errors, times out or fails twice, the same brief goes to a cheaper Claude sub-agent.
4. Before merging, the lead cross-checks each result against this plan: scope, "Done when" test, browser baseline, size budget and art licences.
5. Only checked work is merged; then the next wave starts.

### B11. Risks and child safety

| Risk | Impact | Plan |
| --- | --- | --- |
| Old 32-bit browsers get no security fixes | Unsafe general browsing | App only talks to GitHub Pages and AI services; prefer the Windows laptop for general browsing |
| Free AI service limits or shuts down | AI button fails | Second provider, manual import, app works without AI |
| Unsuitable AI image | Upsetting content | Safety filter, block-list, parent PIN, preview before placing |
| Copyrighted game art in public comics | Takedown | Original or free-licensed starter art; fan comics non-commercial and credited as fan art |
| Personal details in public comics | Child privacy | Nickname credits only |
| Old laptop slow or out of memory | Frustration | Performance budget, test on that laptop every milestone |
| Lost work | Frustration | Auto-save plus "Save comic file" |

### B12. Open questions

- What name should the app and the gallery use?
- Should comics credit co-creators (friends), by nickname only?
- Does the Windows laptop have a touchscreen?

### Sources

- Mozilla: Firefox has ended support for 32-bit Linux; Firefox 32-bit Linux support to end in 2026 (blog, 5 Sept 2025)
- Launchpad: chromium-browser for Ubuntu Bionic i386
- Fabric.js README; Pollinations API docs; Cloudflare Workers AI pricing
- GitHub Docs: GitHub Pages limits; Cloudflare Pages limits (DevToolReviews 2026); Netlify comparison; AWS S3 pricing and CloudZero S3 guide (July 2026)

# Handoff: where the build stands

Updated 2026-12-06, 11:45 UTC. The cloud session stops here, and work continues on Swapnil's laptop (Claude Code Remote Control, with Hermes doing the coding).

## Where things stand

| Item | State |
| --- | --- |
| Wave 0, M1, M2, M3 | Merged (PRs 2 to 5) |
| M4 Share: PDF, Print, Publish zip, gallery | Merged (PR 6) |
| M5 AI: Cloudflare Worker and AI panel; 📚 My comics | Merged (PR 7). The Worker is **not deployed yet**: see `worker/README.md` (a free Cloudflare account, `npx wrangler deploy`, the KV cap and the `APP_TOKEN` secret are required) |
| Picture characters in the format (`style: "picture"`, 1 to 12 `poses`) | On branch `claude/project-thread-x7wnkc` (PR 8, open) |
| 🧑‍🎨 My characters (`src/packages/mychars/`) | On the PR 8 branch: see "Open tasks" |

- Live site: https://swapnil-jaiswal.github.io/mj-comic-studio/ (every merge to `main` deploys). The gallery is at `/gallery/`.
- Publishing a comic: see `comics/README.md`.

## Open tasks, in order

1. **PR 8, My characters:** check Hermes' package against the brief (`C:\Users\swapn\Claude\Projects\maanit\comic-app\hermes\brief_m6_mychars.txt`). Run all checks, add a browser test (import a PNG with a white background; the background is removed; the character is placed; a second pose is added; the pose bar switches poses). Then run the 3 Hermes reviews, fix, and merge.
2. **AI characters with ChatGPT (Swapnil's choice, 2026-12-06):** Swapnil wants to use his own ChatGPT subscription and no other AI image service, so the Cloudflare/FLUX character maker is **paused** (the Worker code stays in `worker/` and is not deployed). A web app cannot sign in to a ChatGPT subscription; the API is a separate, paid product. Build a **"🤖 Make with ChatGPT"** helper in My characters instead:
   - pickers (who, clothes, colours, pose) build a ready prompt: "full body, standing, plain white background, cartoon style, …";
   - the button copies the prompt and opens https://chatgpt.com in a new tab;
   - Swapnil or his son pastes it, downloads the picture and imports it with My characters (the white background is removed there);
   - for a new pose of the same character, the helper copies "same character as before, now <pose>" so the chat keeps the look;
   - no keys, no costs and nothing to deploy.
3. **Modern cartoon art (art track):** the sample is `C:\Users\swapn\Claude\Projects\maanit\comic-app\hermes\modern-sample.svg` (a render is in the project files, `art/modern-sample.png`) (made by Claude Opus through Hermes). Show it to Swapnil first. If he likes it:
   - add a NEW pack `public/packs/modern-basic/` and a new style `modern`;
   - make each part a full-figure 300 x 900 SVG that overlays the others, which needs its own layout in `src/packages/characters/parts.js`;
   - **never delete or change the blocky or cartoon packs**, because old comics use them (Swapnil's rule).
4. **Start screen (idea for Swapnil):** big "✨ New comic" and "📖 Keep working" cards when the app opens, instead of the small "keep working?" dialog.
5. **Final cross-check (Swapnil's request):** have Claude Fable 5.2 (`claude-fable-5-2`) review the whole app against PLAN.md and the layout (B4). Then implement its suggestions with Hermes DeepSeek, or with cheaper sub-agents in parallel.
6. **Deferred items:**
   - a smaller undo footprint for drawings;
   - `defaultTint` in `pack.json`;
   - clearing storyboard drafts of deleted comics;
   - exact text fitting with font metrics;
   - bundled fonts;
   - store-wide cleanup of unused picture bytes;
   - keyboard focus in the character builder;
   - one Print button (the reader has its own).

## Checks

```sh
npm ci
npm run lint && npm test && npm run build
# Browser tests on Chromium 112 (the oldest supported browser):
cd e2e && npm ci && npx playwright install chromium && npx playwright test --trace off
```

CI (`.github/workflows/ci.yml`) runs lint, unit tests and the browser tests on every PR.

## Working with Hermes

- **Who does what (Swapnil, 2026-12-06):** Hermes DeepSeek writes the code first. If Hermes can't do a task, use cheaper sub-agents in parallel. Use Opus mainly for checking and testing that everything works as the plan says.

- **Coding:** Hermes with its default model (DeepSeek flash) writes one package per brief. Old briefs are good templates: `C:\Users\swapn\Claude\Projects\maanit\comic-app\hermes\brief_m4_*.txt` (common rules first, then the package). Keep each package to about 10 minutes of work (the bridge stops a task at 15).
- **Hand-back:** Hermes has no push rights and no git identity. Briefs tell it to commit with `git -c user.name="Hermes Agent" -c user.email="hermes@localhost" commit`, then `git format-patch origin/<branch> --stdout > ...\hermes\<name>.patch` and print the sha256. Apply with `git am -3 <patch>` after checking the hash.
- **Reviews (standing rule):** three parallel Hermes reviews per PR, with no cloud Claude sub-agent:
  - DeepSeek: no provider or model arguments
  - ChatGPT: `provider=openai-codex`, `model=gpt-6.1-sol`
  - Claude Opus: `provider=anthropic`, `model=claude-opus-5-5` (signs in with the Claude subscription)

  Briefs: `review_pr6_*.txt`. Combine the reviews, fix, and merge when CI is green. Ask Swapnil only when the reviewers conflict.
- **Check Hermes' work:** run lint, unit tests, the build and the browser tests yourself, and compare against PLAN.md. Reviews are sometimes wrong (for example, "the browser tests cannot run").
- The bridge can restart mid-task and lose task IDs. Keep "reply by minute 12" in every brief.

## Git notes

- Develop on a branch and open a PR to `main`, which is squash-merged.
- After a squash merge, restart the branch from `main` (`git checkout -B <branch> origin/main`, then `git merge -s ours origin/<branch>` if a force-push is not allowed).

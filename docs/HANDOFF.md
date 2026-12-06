# Handoff: where the build stands

Updated 2026-12-06, after M4 (PR 6). The next session runs as Claude Code Remote Control on the Windows laptop.

## Where things stand

| Milestone | State |
| --- | --- |
| Wave 0, M1, M2, M3 | Merged (PRs 2 to 5) |
| M4 Share | PDF, Print, Publish zip with web reader, gallery Action (PR 6) |
| M5 AI (optional) | Not started: Cloudflare Worker, AI panel, parent controls (PLAN.md B6, item E1) |
| Buffer week | Child testing on the Ubuntu laptop |

- Live site: https://swapnil-jaiswal.github.io/mj-comic-studio/ (every merge to `main` deploys). The gallery is at `/gallery/`.
- Publishing a comic: see `comics/README.md` (the child makes a zip with 🌍 Publish, a parent uploads the folder to `comics/`).
- Deferred items: a smaller undo footprint for drawings, `defaultTint` in `pack.json`, clearing storyboard drafts of deleted comics, exact text fitting with font metrics, bundled fonts, store-wide cleanup of unused picture bytes, keyboard focus in the character builder, one Print button instead of two (the reader also has one).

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

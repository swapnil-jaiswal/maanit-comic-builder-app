# Wave 0 contracts

These are the shared rules every feature package builds on (plan B5, B9 and B10). Change them only through a reviewed pull request.

## 1. Comic format v1

Code: `src/format/comic.js` (`createComic`, `createPage`, `validateComic`, `migrateComic`).

- The comic is plain JSON. It does not depend on Fabric.js, so the canvas library can change without changing saved files.
- Every position and size is in **page units**. A page is 1240 x 1754 units (A4 at 150 dpi). The canvas view scales these units to the screen.
- `format` is `"comic-studio"` and `version` is `1`. A file from a newer version is refused with a friendly message.
- Image bytes are never stored in the JSON. An `image` object names an entry in `assets` by its lowercase SHA-256 hex hash, and the bytes are kept in IndexedDB (and in the `.comic` backup zip). Imported images are capped at 1600 px on the long side.
- The order of `page.objects` is the stacking order: the first object is at the back.

```text
comic
├── format, version, id, title, createdAt, updatedAt
├── page: { width, height }
├── credits: [nickname, ...]
├── characters: [{ id, name, style: blocky|cartoon, parts: { slot: assetId }, colors: { name: #rrggbb } }]
├── assets: { <sha256>: { hash, mime: image/png|image/jpeg, width, height } }
└── pages: [{
      id, kind: cover|credits|story|recap, layout: splash|1|2|3|4,
      titleBar: null | { text, color },
      narration, dialogue: [{ speaker, text }],
      panels: [{ id, x, y, w, h }],
      objects: [ object, ... ]
    }]
```

Every object has `id`, `type`, `x`, `y`, `w`, `h`, `rotation` (degrees), `flipX`, `locked` and `panelId` (`null` or a panel on the same page). Extra fields by type:

| type | fields |
| --- | --- |
| `bubble` | `style` (speech, thought or shout), `text`, `tail: { x, y }` |
| `caption` | `text` |
| `sfx` | `text`, `fill`, `stroke` |
| `image` | `assetHash` |
| `character` | `characterId`, `expression` |
| `sticker` | `assetId` (from an asset pack), `tint` (`null` or a colour) |
| `drawing` | `strokes: [{ color, width, points: [x1, y1, x2, y2, ...] }]` |

Limits: 60 pages, 200 objects a page and 2000 characters a text field.

## 2. Commands and undo

Code: `src/core/commands.js` and `src/core/edits.js`.

- A tool never changes the comic directly. It builds a command (`{ label, do(), undo(), merge? }`) and calls `stack.execute(cmd)`.
- `edits.js` has ready-made commands: `addObject`, `removeObject`, `updateObject`, `reorderObject`, `addPage`, `removePage`, `movePage` and `updatePage`.
- `updateObject` merges repeated changes to the same keys of one object, so a whole drag is one undo step. Call `stack.sealLast()` when the gesture ends.
- `stack.transaction(label, fn)` groups several commands into one undo step, and rolls them back if `fn` throws.
- The canvas view redraws from the model when `stack.subscribe()` fires.

## 3. Tool registry

Code: `src/core/registry.js`.

- A feature package lives in `src/packages/<name>/`. Its `index.js` is loaded automatically and calls `registry.register({ id, label, group, order?, icon?, shortcut?, activate?, deactivate? })`.
- Groups are `add`, `draw`, `arrange` and `page`. Shortcuts are single keys. Z, Y, C, V, Delete, Backspace and Escape are reserved for the app.
- Packages do not edit shared files.

## 4. Asset pack index v1

Art packs (characters, stickers, backgrounds and fonts) live in `public/packs/<pack-id>/` with a `pack.json` index:

```json
{
  "formatVersion": 1,
  "id": "blocky-basic",
  "name": "Blocky basics",
  "style": "blocky",
  "licence": { "id": "CC0-1.0", "author": "Comic Studio", "url": "https://creativecommons.org/publicdomain/zero/1.0/" },
  "items": [
    { "id": "head-01", "kind": "part", "slot": "head", "file": "head-01.svg", "width": 256, "height": 256, "tags": ["happy"], "recolourable": true }
  ]
}
```

Rules:

- `formatVersion` is `1`. `id` and every item `id` use lowercase letters, digits and dashes, and item ids are unique within the pack.
- `style` is `blocky`, `cartoon` or `any`.
- `licence.id` is an SPDX id from an allow-list: `CC0-1.0`, `CC-BY-4.0`, `OFL-1.1` or `MIT`. `licence.author` is required. `CC-BY-4.0` items need credit in the app's credits screen.
- `kind` is `part`, `sticker`, `background` or `font`. `slot` is required for `part` (one of `head`, `eyes`, `mouth`, `body`, `legs` or `accessory`) and must be absent or `null` otherwise.
- `file` is a plain file name inside the pack folder (no `/`, `\` or `..`), ending in `.svg`, `.png`, `.jpg`, `.woff2` or `.woff`. Fonts use `.woff2` or `.woff`; other kinds use images.
- `width` and `height` are positive and at most 1600 (not needed for fonts).
- `name` is optional display text and must not be blank when present.
- `tags` is an array (it may be empty) of lowercase words of up to 24 characters. `recolourable` is true or false (default false).
- File extensions are compared without regard to case. Only `.jpg` is accepted for JPEG, not `.jpeg`.
- SVG files are sanitised when loaded (no scripts, event handlers or external references).

Code: `src/assets/packIndex.js` (`validatePackIndex`).

## 5. Build, deploy and browser checks

- Vite targets `firefox115` and `chrome112`. Vite rewrites syntax only, so `eslint-plugin-compat` flags browser APIs that the baseline lacks. It catches only some missing APIs (for example `URLPattern`, but not `Array.prototype.toSorted`), so the Chromium 112 smoke test and checks on the real laptop are still needed.
- The base path comes from `BASE_PATH`. CI sets it to `/<repository-name>/`, so renaming the repository needs no code change.
- `.github/workflows/ci.yml` runs lint, unit tests, the build and a Chromium 112 smoke test (Playwright 1.32.3, the last release that bundles Chromium 112.0.5615.29) on every pull request.
- `.github/workflows/deploy.yml` builds and deploys to GitHub Pages on every push to `main`. Pages must be set to "GitHub Actions" in the repository settings.
- The service worker (`src/sw/`) is generated at build time with the list of built files. It caches them for offline use and shows "Update available" instead of switching versions mid-edit.

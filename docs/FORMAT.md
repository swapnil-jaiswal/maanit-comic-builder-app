# Wave 0 contracts

These are the shared rules every feature package builds on (plan B5, B9 and B10). Change them only through a reviewed pull request.

## 1. Comic format v5

Code: `src/format/comic.js` (`createComic`, `createPage`, `createObject`, `validateComic`, `migrateComic`) and `src/format/shapes.js` (`SHAPES`, `PAGE_SIZES`, `shapeOf`, `isKnownPageSize`).

- The comic is plain JSON. It does not depend on Fabric.js, so the canvas library can change without changing saved files.
- Every position and size is in **page units**. A page is one of three sizes: **Tall** 1240 x 1754 (A4 at 150 dpi, the default and the only size v1 and v2 have), **Wide** 1760 x 990 (16:9, made for the old laptop's screen and for printing landscape) or **Square** 1240 x 1240. The canvas view scales these units to the screen; nothing else in the format depends on the size.
- `format` is `"comic-studio"` and `version` is the whole number `7`. A file from a newer version is refused with a friendly message. Format 4 adds only optional looks and sounds, format 5 only optional flipbook actors, format 6 only two optional sticker turns, and format 7 only optional character turns, Read-only move names, a page's `reveal`, a caption's "No box" and a caption's `fancy` title (last four sections); a comic that uses none of them saves the same bytes it did in version 3.
- A version 1 to 6 file still opens: `migrateComic` upgrades it **in place** (it raises `version` 1 → 2 → 3 → 4 → 5 → 6 → 7 and returns the same document), which is what `Editor.loadComic` and `readComicFile` rely on. No existing object is reinterpreted and no field is rewritten, so an old Tall comic behaves exactly as before.
- **Older app, newer file.** A comic saved by this version — Tall too — does not open in an older copy of the app until that copy updates, and updating needs a network connection. The older build refuses with the existing "This comic was made with a newer version of the app" message and changes nothing, including a copy it syncs. This is the accepted cost of one format version for all three shapes.
- `createdAt` and `updatedAt` are ISO date-time strings.
- Art from a pack is referenced as `"<pack-id>/<item-id>"` (for example `"blocky-basic/head-01"`), because item ids are only unique inside one pack. Fonts are pack items too.
- Build new objects with `createObject(type, props)`, which fills in every field with its default.
- Image bytes are never stored in the JSON. An `image` object names an entry in `assets` by its lowercase SHA-256 hex hash, and the bytes are kept in IndexedDB (and in the `.comic` backup zip). Imported images are capped at 1600 px on the long side.
- The order of `page.objects` is the stacking order: the first object is at the back.

```text
comic
├── format, version, id, title, createdAt, updatedAt
├── page: { width, height }          // one of the three sizes above
├── credits: [nickname, ...]
├── characters: [{ id, name, style: blocky|cartoon|picture|modern|blockworld, parts: { slot: "<pack>/<item>" }, colors: { name: #rrggbb }, poses?: [{ name, hash, scale? }], castId? }]
├── artLook?: { style?, light? }     // optional, scene continuity
├── chatgpt?: { url, savedAt }       // optional, the comic's own ChatGPT chat (private)
├── assets: { <sha256>: { hash, mime: image/png|image/jpeg, width, height, shelf?, label?, shelvedAt?, scene? } }
└── pages: [{
      id, kind: cover|credits|story|recap,
      layout: splash|1|2|3|4|w2|w3|w3b|s2,
      titleBar: null | { text, color },
      narration, dialogue: [{ speaker, text }],
      panels: [{ id, x, y, w, h }],
      objects: [ object, ... ]
    }]
```

The nine `layout` values are the templates a page can be planned with. `splash`, `1`, `2`, `3` and `4` are the Tall ones; `w2` (two across), `w3` (three across) and `w3b` (one big on the left, two stacked on the right) are for Wide, and `s2` (two stacked) is for Square. The format accepts any of the nine on any page, because changing shape keeps a page's layout where it still fits and only the drawing code knows which templates suit which shape: `src/packages/panels/layouts.js` picks the frames for a layout and a page. A page's `panels` may be empty, in which case the layout's own frames stand in and carry no ids.

Every object has `id`, `type`, `x`, `y`, `w`, `h`, `rotation` (degrees), `flipX`, `flipY`, `locked` and `panelId` (`null` or a panel on the same page). Extra fields by type:

| type | fields |
| --- | --- |
| `bubble` | `style` (speech, thought, shout, whisper, scream, robot or narrator), `tail: { x, y }`, plus the text fields and the look fields of section 6 |
| `caption` | the text fields, the look fields of section 6, and from format 7 `box: "none"` and `fancy` (see *Format 7*) |
| `sfx` | the text fields and the sound-word fields of section 6 |
| `image` | `assetHash` |
| `character` | `characterId`, `expression` (for a picture character: the name of one of its poses), and from format 7 `turnY` and `tipX` (see *Format 7*) |
| `sticker` | one of `assetRef` (`"<pack>/<item>"`, a pack item) or `assetHash` (a picture in the comic's assets, the child's own sticker), `tint` (`null` or a colour, ignored by a picture sticker), and from format 6 `turnY` and `tipX` (see *Format 6*) |
| `drawing` | `strokes: [{ color, width, points: [x1, y1, x2, y2, ...], fill? }]` |
| `flipbook` | `fps` (2, 3, 4, 6, 8, 10 or 12; a new flipbook starts at 12), `loop` (default `true`), `frames: [{ id, hold, strokes: [{ color, width, points }] }]`, and optionally `pingpong` and `actors` (section 7) |

A **flipbook** is a cartoon the child draws frame by frame. Every frame is drawn on a fixed 4:3 **stage**: x runs from 0 to 1000 and y from 0 to 750, as whole numbers, so the stage does not depend on the object's box. `points` is a flat array of x, y pairs (even length, at least one pair; one pair is a dot). Stroke `width` is in stage units, a whole number from 1 to 100, and scales with the stage. `color` is any `#rrggbb` (the studio offers eight pens; an imported file's other colours are kept). Ink is clipped at the stage edge, and the stage is fitted inside the object's box, letterboxed and centred, so the box may be resized freely. Each frame's `id` is unique within its flipbook (frame ids may repeat across flipbooks), `hold` is a whole number from 1 to 3, and the still picture on the page is always frame 1. Frames never use `assets`. A new flipbook starts at 12 frames a second; a saved one keeps the `fps` in its file, so an older cartoon plays at the speed it was drawn at.

Limits for a flipbook: 1 to 48 frames, 6 actors, 150 strokes and 4,000 points a frame, 40,000 points a flipbook, 2 flipbooks a page, and 200,000 points and 20,000 strokes across all flipbooks in a comic. All of these, and the byte limit below, live only in `src/format/flipbook.js` (`FLIP_LIMITS`, `FLIP_SIZES`), so the laptop test can lower them in one place.

A drawing's points are not page units: each x and y is from 0 to 1000 across the object's own box, so a drawing stretches with its box when it is resized. A line is 2 points; shapes are stored as strokes too (a closed rectangle is 5 points, an ellipse a closed polyline).

The text fields are `text`, `font` (`"<pack>/<item>"`, default `core/comic-body`), `fontSize` (`null` means "shrink to fit the box", otherwise 8 to 400), `color`, `align` (left, center or right), `fill` and `stroke`. Colours are `#rrggbb` strings.

A **picture character** (`style: "picture"`) is one made outside the packs: in any AI tool, drawn on paper or drawn in the app. It has `parts: {}`, `colors: {}` and `poses: [{ name, hash, scale? }]` (1 to 12), where each `hash` names a picture in `assets`. A picture used by a pose counts as in use, and the next episode copies it.

A **modern character** (`style: "modern"`, pack `modern-basic`) has 13 layered parts. Each part is a 300 x 900 SVG drawn in one shared frame, painted back to front in the order `hair-back`, `body`, `bottoms`, `shoes`, `shirt`, `ears`, `head`, `eyes`, `eyebrows`, `nose`, `mouth`, `hair-front`, `glasses`. A character's colours are `skin`, `hair`, `shirt`, `pants` and `shoes`. In the art `#ff00ff` is the part's own colour and `#00ffff` is skin showing inside another part (a shirt neckline). A face part has an item `<base>-<expression>` for each expression; the base item itself is the happy face.

A new modern character is placed on a page at **250 x 750** (`MODERN_PLACE`, 1 : 3 like the 300 x 900 frame), not 300 x 600 like a blocky kid. The figure stands in the middle of its frame (the ink covers 695 of the frame's 900 rows, `MODERN_INK_HEIGHT`), so 250 x 750 puts the *figure* at 695 / 900 x 750 = 579 page units: about the 588 a blocky kid's art covers of its 600-high box. Choosing a size by the frame instead of the ink would make a modern kid look noticeably smaller next to a blocky one. Crossing the modern boundary with "Change look" resizes the placed object by the same ratio (250 x 750 <-> 300 x 600), keeping its bottom-centre point (its feet) fixed.

A pose `name` is the label the child types in the My characters dialog, and a file must be as strict as the dialog: 1 to 24 characters (the field's own limit), no control characters, not blank after the spaces are tidied, and no two poses of one character with the same name once case and the spaces around it are ignored (`Standing` and ` standing ` clash). The object's `expression` holds the name of the pose it shows.

**The same size in every pose (`pose.scale`).** A pose may carry an optional `scale`, a number from 0.25 to 4 that is absent when it is 1. It is how much bigger than the plain fit that pose's picture has to be drawn so the figure keeps the height it has in the character's **first pose**: a picture with the arms out is wider than a standing one, so fitting it into the same box would make the child look smaller, and a `scale` above 1 gives it a box of the same height that is wider by the same amount. The first pose is the one the other poses are measured against, so it never carries one, and a pose that becomes first (its predecessor was removed) loses its own. `poseScale(baseEntry, poseEntry)` works the value out when a pose is added, `withPose` keeps it, `placeSize` takes it, and `poseBox(pose, assets, page)` gives the box an object showing that pose should have — which `libraryPlacement` uses, so a character placed from My cast in a wide pose arrives the height of its first pose. A pose without `scale` is drawn exactly as before, so an older file opens and looks the same; `src/packages/mychars/poses.js` holds all of this and `validateComic` checks the field only when it is there. Like the My stuff fields below, it is an optional field and **not a format version of its own** (the version stayed 5).

A character **copied out of 🎭 My cast** also carries `castId`, the id of the saved item it came from (`src/format/cast.js`, the same id a `.cast` file holds). It is never needed to draw the character: it is how the app finds the saved item again. A comic made before My cast has no `castId` on any character, which is fine and stays that way; nothing rewrites it.

**🎭 My cast keeps four kinds of thing** (`CAST_KINDS` in `src/format/cast.js`): a `character` (one or more poses), an `object`, a `background` and a `sticker`. The first three were in the first My cast; the fourth — the child's own picture, kept from ✨ Make with ChatGPT ("🌟 Keep as my sticker") or from a `{ type: 'sticker', assetHash }` object on a page — is the same item shape with one picture, and it also records that picture's `width` and `height` so a card can be laid out without opening the picture store. A cast item is not part of `comic.json`: it is one record in the device's My cast, and using it COPIES it into the comic (its picture becomes an `assets` entry, and a sticker lands as a `sticker` object with `assetHash`). Being a fourth kind needed no new format version, and a reader that does not know a sticker treats it as it treats any item it cannot use.

**🧺 My stuff (optional asset fields).** A picture kept on one of My stuff's shelves is an ordinary `assets` entry with three extra fields:

| field | rule |
| --- | --- |
| `shelf` | `"object"` or `"background"`; its presence is what puts the picture in My stuff |
| `label` | a string of at most 40 characters (the name the child typed), cleaned by `shelfLabel` |
| `shelvedAt` | an ISO date-time string, newest first in the shelf |

None of the three is required, alone or together, so a comic saved before My stuff existed still validates and opens with empty shelves. `validateComic` checks each one only when it is there; an app that does not know them keeps them as they are, and adding them was not a format version of its own (the version went 2 → 3 for page shapes, not for My stuff). A shelved picture counts as **in use** (`assetInUse` in `src/core/assetEdits.js`), so undo, a removed pose and any cleanup never take its bytes away while it is on a shelf; taking the tag off is what frees it. `shelfOf`, `shelfItems` and `shelfCommand` live in `src/packages/mychars/shelf.js`.

**Scene continuity (optional, version 6).** Two optional fields remember how a ChatGPT scene was made, so the next scene can follow on from it. Neither is required, a comic without them validates and saves exactly as before, and adding them was not a format version of its own (the version stays 6). `validateComic` checks each one only when it is there, through `src/format/continuity.js`; unknown keys inside either are ignored, so a later app can add more.

`assets[hash].scene` is on the picture's entry, because it belongs to the picture:

| field | rule |
| --- | --- |
| `at` | required inside `scene`: an ISO date-time string for when the picture came in (the latest `at` is the "last scene"); seconds are optional, read by the same rule as `chatgpt.savedAt` |
| `words` | optional string of at most 1500 characters: the request words that made it |
| `mode` | optional, `"scene"` or `"panel"` |
| `choice` | optional, `"moment"`, `"newTime"` or `"newPlace"` |
| `continued` | optional boolean: `true` when it was made as a continuation (the 🔗 mark) |
| `camera` | optional, `"eye"`, `"above"`, `"close"` or `"far"` |
| `photo` | optional boolean: `true` for a JPEG paste, which is never sent on automatically |

`comic.artLook` is on the comic itself, once per comic: `{ style?, light? }`, where `style` is `"cartoon"`, `"modern"`, `"blocky"` or `"blockworld"` and `light` is `"day"`, `"sunset"`, `"night"` or `"cave"`. An empty object is valid.

`comic.chatgpt` is optional (format stays version 6, no migration) and is checked only when present: `{ url, savedAt }`. It is the link to the comic's own ChatGPT chat, so every ChatGPT button opens that chat; a comic without it opens `https://chatgpt.com/` as before. `savedAt` is an ISO 8601 date and time, read by the one `ISO_DATE_TIME` rule in `src/format/chatgpt.js` that `scene.at` uses too (seconds optional). Unknown extra keys are ignored. Code: `src/format/chatgpt.js` (`parseChatLink`, `validateChatgpt`). `url` is always the canonical form `parseChatLink` returns: `https://chatgpt.com` plus one of three paths, with no query, no hash and no trailing slash:

| Path | Kind |
| --- | --- |
| `/c/<id>` | a chat |
| `/g/g-p-<pid>/project` | a ChatGPT Project |
| `/g/g-p-<pid>/c/<id>` | a chat inside a Project |

`<id>` and `<pid>` are 1 to 100 of `A-Z a-z 0-9 _ -`, and `g-p-` is lowercase (a custom GPT `g-...` and a `/share/` link are refused). A pasted link is trimmed and read as a link without ever being fetched: it must be at most 300 characters, `https` only, host `chatgpt.com` or `chat.openai.com` (rewritten to `chatgpt.com`; not `www.`), with no user name, password or port. Anything else is refused with one sentence (`WRONG_LINK`).

**A bad optional field is dropped, not fatal.** `validateComic` treats `comic.chatgpt` and `assets[hash].scene` unlike every other field: when one is present but does not pass its own check, it is removed from the object being loaded (after a `console.warn`) and the comic still opens. One private link, or one remembered scene, is never worth refusing a whole comic — a newer app that widens either rule must still read this one's files. A comic with the field dropped behaves exactly as one that never had it: every ChatGPT button goes to `https://chatgpt.com/`, and no scene is carried on. The writers that create these fields (`setChatCommand`, `sceneRecord`) still refuse to write a bad one.

**Private.** The link is a parent's account address. It is never drawn: PNG, PDF and print render pages only, and `comic.chatgpt` is on the comic, not on a page. A future publisher (publish-by-link is on hold) MUST drop `comic.chatgpt` from what it publishes. Drive save and the local `.comic` file keep it (they are the parent's own copies).

**Nothing about the ask is in the file.** The ✨ dialog offers to keep the chat the next time it opens in a comic whose request was copied before. That "copied before" fact is not saved in the comic: it is this tab's memory plus the comic's own list of past requests (localStorage, `src/packages/aipicture/history.js`), so a reload or a closed tab still asks. Nothing about the card, the "Not now" answer or the paste box is ever written to `comic.json`.

Limits: 60 pages, 200 objects, 12 panels and 40 dialogue lines a page, 50 characters, 500 strokes and 20,000 points a drawing, 2000 characters a text field and 300 pictures a comic, plus the flipbook limits above. A `.comic` file may be at most 60 MB, and it may unpack to at most 160 MB (8 MB for `comic.json` and 12 MB a picture); the zip's own end record is read first, so a zip64 archive or one with more than 400 entries is refused before anything is unpacked, and the bytes that really come out are counted against these limits; other files in the zip are ignored.

**8,000,000 bytes compact comic.json is an edit limit** (`src/core/sizeBudget.js`): `comic.json` is written compact, the editor keeps its exact byte total, and a change that would pass the ceiling is refused in plain words with the comic and the undo history unchanged. Shrinking an oversized older comic is always allowed, and import validation does not check the byte size, so such a comic can still be opened and made smaller.

A **block-world character** (pack `blockworld-basic`, `style: "blockworld"`) has 14 layered parts, each a 300 x 900 SVG in one shared frame, painted back to front in the order `hair-back`, `back`, `legs`, `shoes`, `body`, `arms`, `neck`, `head`, `eyes`, `mouth`, `hair-front`, `hat`, `accessory`, `held`; a character's colours are `skin`, `hair`, `shirt`, `pants`, `shoes` and `hat`. Each colour key has three shades (front `#ff00ff`, top `#ff99ff`, side `#990099`; skin inside another part `#00ffff`, `#99ffff`, `#009999`). Expression art is the item `<base>-<expression>`. Pets and monsters are fixed presets.

## 2. Commands and undo

Code: `src/core/commands.js` and `src/core/edits.js`.

- A tool never changes the comic directly. It builds a command (`{ label, do(), undo(), merge?, pageId?, objectId? }`) and calls `editor.stack.execute(cmd)`.
- `edits.js` has ready-made commands: `addObject`, `removeObject`, `updateObject`, `reorderObject`, `addPage`, `removePage`, `movePage`, `updatePage` and `putCharacter` (adds a character or replaces its look; it has no `pageId`, since every page showing the character changes). `src/core/assetEdits.js` has `addAssetCommand(comic, entry)`, which adds a picture entry to `comic.assets` (undo removes it only if no image still uses it); add the entry and the image object in one transaction. They copy what they are given, refuse to change an `id`, refuse to go past the limits and never remove the wrong item when an id is missing. `addObject` also refuses an image whose picture is not in `comic.assets` and a character that is not in `comic.characters`, so add those first, in the same transaction.
- In a patch, a key set to `undefined` removes that field. Undo puts back exactly what was there, including removing fields that the patch added.
- `updateObject` and `updatePage` merge repeated changes to the same keys, so a whole drag or a typed sentence is one undo step. Call `stack.sealLast()` when the gesture ends. Steps more than 1.5 seconds apart never merge, in case a tool forgets.
- A custom `merge(next)` must return false for any command it does not recognise. If it throws, the new command is kept as its own step.
- `stack.transaction(label, fn)` groups several commands into one undo step and rolls them back if `fn` throws. A nested transaction that throws rolls back only its own part.
- If a command's `undo()` or `do()` throws during undo or redo, the history stays as it was.
- Subscribers get `(stack, { type, command })`, where `type` is execute, undo, redo or clear, so the view can redraw only `command.pageId`. A transaction's group command has the `pageId` its commands share (or none), and `affectsAllPages: true` when it holds a command marked so, such as `putCharacter`.

## 2a. Editor, images and renderers

Code: `src/core/editor.js`, `src/core/assets.js`, `src/core/renderers.js` and `src/core/packages.js`.

- Every package gets one `Editor`. It holds `comic`, `stack`, `assets`, `currentPageId`, `currentPage`, `selection` and `view`.
- Read `editor.comic` each time and never keep a copy: `editor.loadComic()` replaces it (opening a file or crash recovery) and clears the undo history.
- `setCurrentPage(id)` and `select(ids)` change the page and the selection. Events: `comic`, `page`, `selection` and `change` (`editor.on(name, fn)` returns an unsubscribe function).
- `editor.view` is set by the canvas core in M1. It offers `pageToScreen`, `screenToPage` and `requestRender`.
- `editor.assets` is the image store: `put(blob, { width, height })` returns the `comic.assets` entry, and `get`, `has`, `delete`, `keys`, `url` and `release` work by hash. Release object URLs that are no longer shown.
- A package that adds an object type registers a renderer with `renderers.register({ type, create, update?, toPatch? })`. `update` is optional: leave it out (or return `'rebuild'`) and the core calls `create` again for just that object and swaps it in. The canvas core and the exporters both use it, so no package edits the canvas code.
- A package's `index.js` may export `setup(editor)`. Packages load one at a time, and a broken package is reported on screen without stopping the others.

## 3. Tool registry

Code: `src/core/registry.js`.

- A feature package lives in `src/packages/<name>/`. Its `index.js` is loaded automatically and calls `registry.register({ id, label, group, order?, icon?, shortcut?, activate(editor)?, deactivate(editor)? })`. `icon` is one emoji.
- Choosing the active tool again does nothing. Escape deactivates the tool and clears the selection.
- A tool with `oneShot: true` (such as "add a bubble") runs `activate(editor)` on every click or shortcut and never stays pressed. Popovers that follow the selection belong in the package's `setup(editor)`.
- Page layers (`pageLayers.register({ id, order, build(page, ctx) })` in `src/core/renderers.js`) draw page-level parts under the objects: panel frames, the title bar, narration and dialogue.
- A tool that stays on (not `oneShot`) is left with `editor.leaveTool()`, the same as pressing Escape; its `deactivate(editor)` then runs.
- Renderers draw an object at w x h with its top-left at (0, 0). The core resets the returned object's `scaleX` and `scaleY` to 1, so size it by `width` and `height`, or scale children inside a `ctx.fixedGroup`. A `fabric.FabricImage`'s width and height crop its pixels instead of scaling them, so put a scaled image in a fixed group; the canvas core sets position, rotation and flips, and saves moves and resizes. Build groups with `ctx.fixedGroup(children, w, h)` (`src/canvas/fixedGroup.js`): a Fabric 7 group that is exactly w x h with children placed by top-left coordinates, so parts that stick out (a bubble's tail) do not change the object's size or position. In an optional `update`, swap the parts with `ctx.replaceGroupParts(group, parts, w, h)`, never with a bare `group.add()`, which would bake the group's move and turn into the new parts.
- `src/core/textFit.js` has `fitText` and `canvasMeasure` for shrinking text to a box. The "✏️ Edit words" button is part of the core and works for any selected object with a `text` field.
- Groups are `add`, `draw`, `arrange` and `page`. Shortcuts are single keys. Z, Y, C, V, Delete, Backspace and Escape are reserved for the app.
- **Ctrl+V** pastes a clipboard picture into the target panel (or the page) when the clipboard holds one, as one undo step: `pastePlace` and the paste listener live in `src/packages/images/paste.js`. With no picture on the clipboard, Ctrl+V still pastes the app's own copied objects (Ctrl+C marks them `comic-studio:objects:<n>` in `text/plain`, and the picture paste leaves that marker alone). While a `<dialog>` is open, or while the child is typing, neither happens.
- **✨ Make with ChatGPT** (`src/packages/aipicture/`) builds the words of a request and copies them; a grown-up pastes them into ChatGPT (users must be 13 or older, so a younger
child does not use a grown-up's account), submits the request and brings the
picture back with Ctrl+V. The app makes no network call, and the last 20 requests of each comic are kept in this browser under `comic-studio:ai-requests` (never in the comic JSON, a `.comic` file or a published comic); deleting a comic forgets its list.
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
- `style` is `blocky`, `cartoon`, `modern`, `blockworld` or `any`.
- `licence.id` is an SPDX id from an allow-list: `CC0-1.0`, `CC-BY-4.0`, `OFL-1.1` or `MIT`. `licence.author` is required. `CC-BY-4.0` items need credit in the app's credits screen.
- `kind` is `part`, `sticker`, `background` or `font`. `slot` is required for `part` (one of `head`, `eyes`, `mouth`, `body`, `legs`, `accessory`, `hair-back`, `bottoms`, `shoes`, `shirt`, `ears`, `eyebrows`, `nose`, `hair-front`, `glasses`, `back`, `arms`, `neck`, `hat` or `held`) and must be absent or `null` otherwise.
- `file` is a plain file name inside the pack folder: letters, digits, `_`, `-` and dots between parts only (so no `/`, `\`, `..`, `%`, `?`, `#` or spaces), ending in `.svg`, `.png`, `.jpg`, `.woff2` or `.woff`. Fonts use `.woff2` or `.woff`; other kinds use images.
- `width` and `height` are positive and at most 1600 (not needed for fonts).
- `name` is optional display text of up to 80 characters and must not be blank when present.
- `licence.url` is optional and must be an `https://` link.
- A pack has at most 500 items.
- `tags` is an array (it may be empty) of lowercase words of up to 24 characters. `recolourable` is true or false (default false).
- File extensions are compared without regard to case. Only `.jpg` is accepted for JPEG, not `.jpeg`.
- SVG files are sanitised when loaded (no scripts, event handlers or external references).

Code: `src/assets/packIndex.js` (`validatePackIndex`).

## 5. Build, deploy and browser checks

- Vite targets `firefox115` and `chrome112`. Vite rewrites syntax only, so `eslint-plugin-compat` flags browser APIs that the baseline lacks. It catches only some missing APIs (for example `URLPattern`, but not `Array.prototype.toSorted`), so the Chromium 112 smoke test and checks on the real laptop are still needed.
- The base path comes from `BASE_PATH`. The deploy takes it from `actions/configure-pages`, so a renamed repository, a user site or a custom domain all work with no code change. Pull request CI uses `/<repository-name>/`.
- `.github/workflows/ci.yml` runs lint, unit tests, the build and Chromium 112 smoke tests (Playwright 1.32.3, the last release that bundles Chromium 112.0.5615.29) on every pull request. Playwright 1.32 bundles Firefox 111, which is older than the Firefox 115 baseline, so Firefox is checked by hand on the real laptop each milestone.
- `.github/workflows/deploy.yml` builds and deploys to GitHub Pages on every push to `main`. It stays off until the repository has a neutral name (plan B8). To turn it on, set Pages to "GitHub Actions" in the repository settings and add the repository variable `DEPLOY_PAGES` with the value `true`.
- The service worker (`src/sw/`) is generated at build time. Its build id is a hash of every built and public file's content, so any change gives a new worker.
  - It pre-caches the app page, the built files and everything in `public/` (including future packs), bypassing the browser's HTTP cache.
  - It caches only the app's own files (`assets/`, `packs/` and the pre-cache list). Published comics under `comics/` always come from the network.
  - Cache names include the base path, so two copies of the app on one origin never delete each other's files.
  - The page never reloads on a first visit. It shows "Update available" and reloads only when that button is pressed. Open editors check for updates every 30 minutes and when the tab comes back into view.

## Format 4: looks and sounds

Code: `src/format/look.js` (`SOUND_IDS`, `SFX_ARTS`, `BOX_SHAPES`, `NEW_BUBBLE_STYLES`, `LOOK_LIMITS`, `validateLook`, `validateJoins`, `validateFill`, `isClosed`); `src/format/comic.js` calls those three validators and raises `version` 1, 2 or 3 to 4 in place.

Format 4 also keeps what version 3 added: the page shapes, the character styles (including `blockworld`, pack `blockworld-basic`, whose 14 parts and feet-anchored 326 x 978 placed box are unchanged) and the sticker packs.

Format 4 is **additive**: every field below is optional, and a field at its default is never written (`createObject` adds none of them), so an old comic and an old byte count stay exactly as they were. The rules are checked whenever a field is present, and the error names the field's path (`pages[2].objects[5].bold`).

`BUBBLE_STYLES` is now `speech`, `thought`, `shout`, `whisper`, `scream`, `robot`, `narrator` — the first three unchanged and first, so an old file reads the same.

| Where | Field | Rule |
| --- | --- | --- |
| bubble | `joinId` | 1 to 40 characters of `[a-z0-9_-]`. Only bubbles may carry one; 2 to 4 bubbles on one page share it, and a group of one or of five is drawn apart, never refused. Joining draws one connector behind the bubbles. |
| bubble | `tailBend` | a number from -1 to 1 (0 = straight, the default omitted): the curve of the tail |
| bubble, caption, sfx | `bold`, `italic` | `true` or `false` |
| bubble, caption, sfx | `outlineColor` | `#rrggbb`, the colour drawn around each letter |
| bubble, caption, sfx | `outlineWidth` | 0 to 12, the width of that outline |
| bubble, caption | `borderWidth` | 0 to 16, the line of the box (its colour is the existing `stroke`) |
| caption, narrator bubble | `box` | `square` (default, omitted), `rounded` or `torn`; a torn edge is seeded by the object id, so it is stable across saves and prints. A caption may also say `none` ("No box", format 7) |
| sfx | `art` | `plain` (default), `burst`, `zap`, `crash`, `splat` or `cloud`, the shape behind the word |
| sfx | `fill2` | `#rrggbb`, the second colour of the letters: the fill runs from `fill` at the top to `fill2` at the bottom |
| sfx | `sound` | one of `boom`, `zap`, `crash`, `pow`, `whoosh`, `splat`, `ding`, `boing`, `zoom`, `pop`. "No sound" is the field being absent, not `null` |
| drawing stroke | `fill` | `#rrggbb`, only on a **closed** stroke |

A `box` belongs to a caption or to a story box (a `bubble` with `style: "narrator"`, which has no tail); on any other bubble it is an error. `borderWidth`, `box`, `art`, `fill2` and `sound` likewise refuse the object types they do not belong to, so a typo in a hand-edited file is reported rather than silently ignored.

A **closed stroke** is one whose last point is within 20 units of its first point in the stroke's own 0..1000 box (`LOOK_LIMITS.closeDistance`); the fill tool uses the same distance, so the app never saves a fill the format refuses. The fill is painted under the line with the even-odd rule, so a self-crossing scribble shows its holes.

A sound is only an id in the file: the audio itself is synthesised in the published reader (`src/packages/sounds/synth.js`), so a comic carries no audio bytes and the editor plays nothing until the child taps a sound.

Limits live in one place: `maxJoinId` 40, `maxJoined` 4, `maxOutlineWidth` 12, `maxBorderWidth` 16, `closeDistance` 20.
## Format 5: flipbook actors

Code: `src/format/flipbook.js` (`toPlaybook`, `actorSprite`, `actorCharacterIds`, `EASE_STEPS`,
`ACTOR_TYPES`, `KEY_LIMITS`, `FLIP_LIMITS.maxActors`, `validateFlipbook`); `src/format/comic.js`
raises `version` 1, 2, 3 or 4 to 5 in place and holds the one shared object check,
`checkObjectBody`, that a page object and an actor's object are both checked by.

Format 5 adds two optional fields to a flipbook, and one optional switch to an actor; a flipbook
with none of them is the cartoon it was and saves the same bytes. None is ever written at its
default (`createObject('flipbook')` writes no `pingpong` and no `actors`, and an actor writes no
`squash`).

| Field | Rule |
| --- | --- |
| `pingpong` | `true` or `false`. `true` plays the frames forwards and then backwards (there and back) without repeating either end frame; `false` or absent plays once through, as today. |
| `actors` | 1 to 6 actors that move with the frames. |

An **actor** is a puppet the child poses over their drawing: a **character**, a **sticker** or a
**sound word**.

| Actor field | Rule |
| --- | --- |
| `id` | 1 to 40 characters of `a-z`, `0-9`, `-` or `_`, unique within its flipbook (it becomes part of a file name in a published comic) |
| `ease` | `even` (straight lines) or `gentle` (a smooth start and stop) |
| `squash` | optional, and only ever `true`: the actor squashes a little as it lands and stretches a little while it moves fast (the painter rule is below). Absent means off, and a `squash: false` is refused, because a field at its default is never written |
| `obj` | a real `character`, `sticker` or `sfx` object, made by `createObject` and checked by the same rules as a page object. Its `w` and `h` are the actor's size in stage units; its `x`, `y`, `rotation` and flips are ignored. A sound word's `sound` is the cue it plays. A `bubble`, `caption`, `image`, `drawing` or `flipbook` is refused. |
| `keys` | 1 to 48 keys, in frame order, at most one a frame, each on a frame of this flipbook |

A **key** says where the actor is at one frame, and holds until the actor's next key:

| Key field | Rule |
| --- | --- |
| `frame` | an existing frame id of this flipbook |
| `x`, `y` | the centre of the actor's box, in stage units, from -500 to 1500 (off the stage is allowed, so an actor can walk in or out) |
| `scale` | 0.25 to 4: multiplies `w` and `h` |
| `rot` | -360 to 360 degrees, about that centre |
| `flipX` | `true` or `false`: mirror the actor |
| `expression` | optional, characters only: the pose from this key on (`happy`, `sad`, …). Refused on a sticker or a sound word |
| `hide` | optional, and only ever `true`: hide the actor until its next key. A `hide: false` is refused, because a field at its default is never written |

Rules of play, and the only place they are worked out (`toPlaybook`):

- An actor appears at its first key and holds its last pose until the film ends; before its first
  key it is not drawn.
- Movement is tweened by **time**, holds included, so a held frame holds the actor too.
- A `hide` key hides the actor until its next key, with no tweening across the gap.
- A sound word's cue fires when the word goes from hidden to shown, on the clock's boundary, never
  on a timer, and is skipped when it is more than 250 ms late.
- The playbook is one shape for every painter and for `publication.json`:
  `{ fps, loop, pingpong, frames: [{ hold, strokes }], actors: [{ w, h, ease, squash?, sound, keys: [{ f, x, y, scale, rot, flipX, hide?, sprite }] }] }`.
  A key names its frame by index (`f`), and `sprite` is the name of the picture to draw
  (`actorSprite`: `"<actorId>:<expression>"`, `"<actorId>:art"` or `"<actorId>:word"`), shared by the
  sprite cache, the published `flip/sNNN.png` file and the reader's lookup. `squash` is `true` or
  absent, never `false`.

**Squash and stretch** is a painter rule, not an art change, and it is off unless an actor asks for
it with `squash: true`. Such an actor may give a little as it lands (about `scaleY` 0.85 and
`scaleX` 1.15 at the moment of landing, easing back to its own scale over about 2 beats) and stretch
by at most 1.1 while it is moving fast. Both pivot on the BOTTOM CENTRE of the actor's box, so its
feet stay where they are. It changes no saved frame, sprite or published picture: an actor without
the switch is drawn exactly as before.

A character used only by an actor counts as in use: `actorCharacterIds(object)` lists the characters
a flipbook's actors use, so removing a page object or undoing a new character never takes away a
character the flipbook still shows.

Actors hold no ink: the frame and flipbook point limits count drawn strokes only. Sprites are never
stored in the comic; a publication carries one PNG per actor and pose.

## Format 6: turning a sticker

Code: `src/format/comic.js` (`FORMAT_VERSION`, `STICKER_TURNS`, `STICKER_TURN_LIMIT`,
`STICKER_TURN_STEP`, and the check inside `checkObjectFields`); the art is drawn by
`turnStickerPart` in `src/packages/characters/index.js`.

Format 6 adds two optional fields to a **sticker**, and to nothing else. Both are degrees, both are
absent when the sticker is flat, so a sticker that never turned saves the same bytes it did, and a
version 5 comic opens unchanged and is raised to 6 in place.

| Field | Rule |
| --- | --- |
| `turnY` | -60 to 60 degrees, around the up-down line: the sticker turns to the left or the right, as a door does. |
| `tipX` | -60 to 60 degrees, forwards or backwards: the sticker tips away from the child or towards them, as a picture on a table does. |

- Both are numbers and finite; a value outside the range is refused, and either field on any other
  object type is refused too (a bubble's words would read sideways).
- `absent` and `0` mean the same thing: flat. The app never writes `0`, so "Flat again" removes the
  field again (`src/packages/objects/ops.js`, `turnPatch`).
- One press of the object bar's Turn or Tip buttons moves a sticker by `STICKER_TURN_STEP` (15
  degrees), and each press is one Undo.
- The turns are drawn **inside** the sticker's own `w` x `h` box, about its middle: the art is
  scaled to `cos(turnY)` across and `cos(tipX)` down and leans by a small skew when only one of the
  two is set. The box itself never changes, so the selection, snapping, panel order, thumbnails, the
  flipbook and every export (PDF, DOCX, the reader, the GIF) keep the same rectangle.
- `flipX` (format 1) and `flipY` mirror the whole sticker; a turn and a mirror are different things
  and may be combined.
- An actor made from a page sticker keeps its `tint`, its mirrors and its two turns, so the flipbook
  moves the sticker the child turned. The sprite cache names a turned sticker's pictures separately
  (`artTurnKey` in `src/packages/flipbook/sprites.js`), so a turn never draws the old picture.

### A sticker that holds the child's own picture

"🌟 My sticker" — a picture the child made with ChatGPT and the app cleaned, trimmed to sticker size
and edged in white — is a **sticker**, not an image: it flips, turns, tips, acts in a flipbook and is
copied like every other sticker. It carries `assetHash` (a picture in the comic's assets, named the
way an image object names one) **in place of** `assetRef`:

| Field | Rule |
| --- | --- |
| `assetRef` | a pack item, `"<pack>/<item>"`. Empty or absent when the sticker holds a picture. |
| `assetHash` | a key of `assets`. Absent on a pack sticker. |
| `tint` | kept only for pack art; a picture sticker ignores it, because its colours are its own. |

- Exactly one of `assetRef` and `assetHash` names the art: a sticker with both, or with neither, is
  refused (`checkObjectBody` in `src/format/comic.js`). An empty `assetRef` counts as absent, which is
  what `createObject('sticker', { assetHash })` leaves behind.
- Still format 6: no version was raised for it, because a pack sticker saves exactly the bytes it did.
- The picture is drawn by the sticker renderer (`buildSticker` in `src/packages/characters/index.js`)
  inside the same inner part that applies `turnY` and `tipX`, so Turn, Tip and the mirrors work the
  same, and the outer box is unchanged.
- The picture is counted as used wherever an image object's picture is: the clean-up
  (`assetInUse` in `src/core/assetEdits.js`, including a flipbook actor that shows it), the copy and
  paste between comics (`clipboardNeeds`, `pastedUses`, `pasteable` in
  `src/packages/objects/ops.js`), the next episode (`collectAssets` in
  `src/packages/export/episode.js`), and every export that goes through `buildObject` — so the
  picture is in the saved file's `images/` folder and the PDF, DOCX, reader and GIF show it.
- An actor made from a page sticker keeps its `assetHash` with its size, colour, mirrors and turns.

## Format 7: character turns, the Read-only moves, and a caption with no box

Code: `src/format/motion.js` (`MOVES`, `LOOPING_MOVES`, `MOVE_SPEEDS`, `SLIDE_FROM`, `CAMERAS`,
`REVEALS`, `MOTION_KEYS`, `MOVE_TYPES`, `SLIDE_TYPES`, `CAMERA_TYPES`, `CHARACTER_TURN_STEP`,
`CHARACTER_TURN_LIMIT`, `turnLimitFor`, `validateMotion`, `validatePageReveal`) and
`src/format/comic.js` (`FORMAT_VERSION` is 7, the turn check in `checkObjectFields`,
`NO_BOX`, `CAPTION_BOXES`, `FANCY_LOOK_IDS`, `FANCY_COLOUR_IDS`, `FANCY_CURVES`,
`FANCY_DEFAULTS`, `validateFancy`), which calls those two validators for every page object and
every flipbook actor.

Format 7 adds only OPTIONAL fields, every one of them absent at its default: a character's two
turns, the names of the Read-only moves, a page's `reveal`, a caption's "No box" and a caption's
`fancy` title. A version 6 comic is raised to 7 in place and keeps every byte of its pages, and a
comic that touches none of the new fields saves exactly the bytes it did in version 6.

| Field | Where | Rule |
| --- | --- | --- |
| `turnY`, `tipX` | `character` (and `sticker` since format 6) | degrees, -45 to 45 for a character and -60 to 60 for a sticker. `CHARACTER_TURN_STEP` is 15, so three presses each way. Any other type is refused, and `0` is never written (flat is the field being absent). |
| `move` | `character`, `sticker`, `image`, `sfx`, `bubble`, `caption`, `drawing` | one of `bob`, `wiggle`, `breathe`, `sway`, `spin`, `float`, `shake`. Absent means still. A `flipbook` has its own playback and is refused. |
| `moveSpeed` | with `move` | `slow` (the default, omitted) or `fast`. A speed without a move is refused. |
| `slideFrom` | `character`, `sticker`, `image` | `left`, `right`, `top` or `bottom`: the side the thing slides in from. |
| `camera` | `image` | `zoom`: a slow gentle zoom on that picture, played once and then held. |
| `reveal` | page | `panels`, or absent for the whole page at once. A viewer setting ("Whole page") is never saved, so this is the only page field the round adds. |
| `box` | `caption` | in addition to `square`, `rounded` and `torn`: `none` ("No box"). No paper and no box line are drawn, so the words sit straight on the picture. A story box (the narrator bubble) keeps the three papers. |
| `fancy` | `caption` | `{ look, colours, curve, pop }`: a comic-cover title, below. |

- **Only names are stored, never a moving position.** The editor, the undo history, autosave,
  thumbnails, PNG, PDF and print never see a moving position: a page with a move still draws one
  still picture everywhere, and the moves are played in 📖 Read my comic only. That is why a PNG,
  a PDF and a print of a page with moves are the same picture as before the moves existed.
- **A turn is drawn inside the object's own box**, about its base, so the box never changes: the
  selection, snapping, panel order, thumbnails, the flipbook and every export keep the same
  rectangle. A character may turn 45 degrees against a sticker's 60 (see *Format 6* for what a
  sticker's turn does).
- **Unknown names are refused**, because the drawing is decided by those names alone: a print must
  draw exactly what the screen drew. An unknown `move`, `moveSpeed`, `slideFrom`, `camera` or
  `reveal` is reported at its own path, and so is a field on a type that cannot carry it.

### A caption with no box

`box: "none"` is the fourth value of a caption's `box`, and it means "No box": no paper fill and no
box line, only the letters, so the words lie straight on the picture. `CAPTION_BOXES` lists
`square`, `rounded`, `torn` and `none`. It is checked in `src/format/comic.js` (the caption's own
case in `checkObjectBody`), because `BOX_SHAPES` in `src/format/look.js` still names the three
papers a story box can have; a narrator bubble carrying `none` is refused. A caption without `box`
draws exactly what it drew before.

A child who picks "No box" also gets the existing letter outline (`outlineColor`, `outlineWidth`)
switched on and light or dark letters chosen from the picture beneath them; both are ordinary
format 4 fields, so the file needs nothing new for them, and the child may change either.

### A fancy title

`fancy` turns a caption into a comic-cover title. It is a small object of names, never a picture:

| Part | Rule |
| --- | --- |
| `look` | required: `hero`, `ribbon`, `spooky` or `cool`. |
| `colours` | optional: `red` (the default), `blue`, `green`, `purple` or `gold`. One name colours the face, both outlines, the solid 3D edge and the ribbon. |
| `curve` | optional: `0` (flat, the default), `1` (gentle arch) or `2` (big arch). |
| `pop` | optional: `true` or `false` (the default): burst rays behind the words. |

- `FANCY_LOOK_IDS`, `FANCY_COLOUR_IDS`, `FANCY_CURVES` and `FANCY_DEFAULTS` in
  `src/format/comic.js` are the one list; `src/packages/captions/fancy/looks.js` draws from the
  same names, so the two cannot drift.
- A caption with `fancy` is drawn as a title by the captions package; a caption without it is an
  ordinary caption. The rest of the caption object (its box, its `text`, its font) still applies.
- A `fancy` on anything but a caption is ignored by the file checker, the way a stray `box` on a
  bubble is: a change of type must never make a saved comic unopenable. `validateFancy` alone
  refuses it, so a writer that asks first is told no.

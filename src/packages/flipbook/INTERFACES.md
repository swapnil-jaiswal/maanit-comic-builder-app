# Flipbook package interfaces

Contract between the flipbook pieces (P1 to P10 of the flipbook plan). Every module is plain
ES2020 with JSDoc. Constants live ONLY in `src/format/flipbook.js` (STAGE, FPS_STEPS, DEFAULT_FPS,
MAX_HOLD, PENS, EASE_STEPS, ACTOR_TYPES, KEY_LIMITS, FLIP_LIMITS, FLIP_SIZES), so the laptop test
changes a ceiling in one place.

Write code against THIS file. If two pieces need a signature that is not here, agree it here first.

Contents
1. The data: format v5, the playbook, a pose
2. src/format/flipbook.js (P1)
3. src/format/comic.js (P1)
4. player.js (P2)
5. draw.js (P2)
6. paintEs5.js (P2)
7. model.js, edits.js, tween.js (P3)
8. sprites.js, poster.js (P4)
9. stage.js (P5)
10. strip.js, actorBar.js, starter.js (P6)
11. studio.js, viewer.js, controls.js, sound.js (P7)
12. gif.js, gifTiming.js, gifEncode.js, palette.js (P8)
13. flipData.js, publication.js, names.js, publish/index.js, scripts/build-gallery.mjs (P9)
14. reader.js (P10)
15. The studio's `api`: who provides what
16. Rules every painter obeys

## 1. The data

### 1a. A flipbook object in the comic (format v5)

```text
flipbook {
  fps, loop, frames,                  // as today
  pingpong?: true|false               // optional; absent = forwards only, looping as before
                                      // (only `true` adds the way back)
  actors?: [ actor, ... ]             // optional; 1 to 6
}
actor {
  id,                                 // 1-40 of [a-z0-9_-], unique in its flipbook
  ease,                               // 'even' | 'gentle'
  squash?,                            // true only; absent = off (subtle squash and stretch, section 16)
  obj,                                // a real character, sticker or sfx object
  keys                                // 1 to 48, in frame order, one key a frame
}
key {
  frame,                              // an existing frame id of this flipbook
  x, y,                               // -500 to 1500, stage units: the CENTRE of the actor
  scale,                              // 0.25 to 4
  rot,                                // -360 to 360, degrees, about that centre
  flipX,                              // true|false
  expression?,                        // characters only: the pose from this key on
  hide?                               // true only; hides until the actor's next key
}
```

`obj` is a complete comic object (`createObject` makes one). Its `w` and `h` are the actor's size
in stage units; its `x`, `y`, `rotation` and flips are ignored. Its `sound` is the cue a sound word
plays. Rules of play:

- An actor appears at its first key and holds its last pose to the end of the film.
- `hide` hides it until its next key, with no tweening across the gap.
- Tweening follows TIME (milliseconds), holds included, not frame numbers.
- Cues (sound words) fire when a word goes from hidden to shown, on the clock's boundary.

### 1b. The playbook (the one shape every painter draws from)

`toPlaybook(flipbookObject)` gives exactly this and nothing else, apart from `objectId`, which it
writes only when the object it is given has an id:

```text
playbook {
  objectId?,                          // the flipbook object's own id; absent for a hand-made book
  fps, loop, pingpong,
  frames: [ { hold, strokes: [ { color, width, points } ] } ],
  actors: [ {
    w, h,                             // stage units
    ease,                             // 'even' | 'gentle'
    squash?,                          // true only; absent = off
    sound,                            // a sound id, or null
    keys: [ { f, x, y, scale, rot, flipX, hide?, sprite } ]
  } ]
}
```

- `f` is the frame INDEX (0-based), never an id: a painter never looks anything up.
- `objectId` is the flipbook object's own id, and the ONE thing a book cannot work out from what it
  holds: two books on a comic can be identical apart from the art of an actor with the same id, so a
  sprite lookup keys on this id (section 8). It is written only when the object has one, so a
  hand-made book is shaped exactly as it always was.
- `sprite` is the name of the picture to draw, from `actorSprite` (section 2): one name for the
  sprite cache, the published PNG and the reader's lookup.
- `hide` is `true` or absent (never `false`); `squash` is `true` or absent (never `false`).
- `x, y` are the CENTRE of the actor's `w x h` box, in stage units.

### 1c. A pose

Everything that asks "where is this actor at this moment?" gets:

```text
pose { x, y, scale, rot, flipX, hide, sprite }
```

`hide: true` means do not draw it (before its first key, or hidden by a `hide` key); `x, y, scale,
rot, flipX, sprite` are always usable values, so callers never branch on null.

## 2. src/format/flipbook.js (P1, landed)

```js
flipbookDefaults() -> { fps: 12, loop: true, frames: [{ id: 'f1', hold: 1, strokes: [] }] }
nextFrameId(frames) -> 'f<n>'
frameInk(frame) / flipbookInk(object) / comicInk(comic) -> { strokes, points }
flipbookProblem(object) / pageFlipbookProblem(objects) / inkProblem(comic, removed, added) -> null | friendly words
validateFlipbook(object, path, err, checkObj?)      // checkObj is comic.checkObjectBody, bound; comic.js passes it
toPlaybook(object) -> playbook                      // section 1b; pure, deep-copies strokes;
                                                   // carries objectId when the object has an id
actorSprite(actor, expression?) -> string           // '<actorId>:<expression>' | '<actorId>:art' | '<actorId>:word'
actorCharacterIds(object) -> string[]               // the characters its actors use, once each
```

Constants: `STAGE {width:1000,height:750}`, `FPS_STEPS`, `DEFAULT_FPS = 12`, `MAX_HOLD = 3`, `PENS`,
`EASE_STEPS ['even','gentle']`, `ACTOR_TYPES ['character','sticker','sfx']`,
`KEY_LIMITS {minX:-500,maxX:1500,minY:-500,maxY:1500,minScale:0.25,maxScale:4,minRot:-360,maxRot:360}`,
`FLIP_LIMITS {…, maxActors: 6}`, `FLIP_SIZES {…, playMaxWidth: 1000, playMaxHeight: 750}`.

A NEW flipbook starts at 12 fps. A saved flipbook keeps its own `fps`, so an old cartoon plays as
it was drawn. `flipbookDefaults()` writes no `pingpong` and no `actors`, and no actor writes
`squash`: a field at its default is never written.

## 3. src/format/comic.js (P1, landed)

```js
FORMAT_VERSION = 5
createComic(title?, shape?) / createPage(kind?, layout?) / createObject(type, props?)
validateComic(doc) -> { ok, errors }
migrateComic(doc) -> doc                  // raises 1..4 to 5 in place, rewrites nothing
checkObjectBody(o, path, err, ctx)        // the one type switch: page objects AND actor objects
   ctx = { characterIds: Set, panelIds: Set, assets: object, full?: () => boolean }
```

`checkObjectBody` checks the fields that belong to one object's type (`bubble`, `caption`, `sfx`,
`image`, `character`, `sticker`, `drawing`, `flipbook`). The common fields (id, box, rotation,
flips, locked, panelId) and the type name are the caller's. A flipbook's actor object is checked by
this same function, so nothing may accept a character, sticker or sound word that a page would not.

## 4. player.js (P2)

```js
frameAtTime(holds, fps, elapsedMs, loop) -> { index, done }      // unchanged, drawings-only path

beat(fps, elapsedMs) -> number
	// the whole beats elapsed: Math.floor(elapsedMs * fps / 1000)

playOrder(holds, pingpong) -> { frames: number[], beats: number }
	// frames: the frame indexes in one cycle's play order. pingpong false: [0..n-1].
	// pingpong true: [0,1,..,n-1, n-2,..,1] — end frames are NOT repeated (n = 1 gives [0]);
	// beats: that cycle's length in beats (2*sum(holds) - holds[0] - holds[last]).

atTime(holds, fps, elapsedMs, { loop = true, pingpong = false } = {})
	-> { index, beat, filmBeat, filmMs, done }
	// index: the frame on screen. beat: whole beats since the start (one cycle with loop).
	// filmBeat/filmMs: the time in the film's FORWARD timeline — the same as beat/beat*1000/fps
	// when pingpong is false, and the mirrored value on the way back with pingpong true, so a
	// there-and-back cartoon runs backwards exactly as it ran forwards (actors included).
	// On the way back the film time always stays INSIDE the span of the frame `index` names
	// ([from, from + len - 1e-6)), because every painter chooses the frame to draw from this
	// number: a time sitting on the next frame's first beat would be painted as that frame.
	// done: true once a non-looping cartoon has finished.

cues(book) -> [ { filmBeat, filmMs, sound, actor } ]
	// from a playbook: one cue for every sound-word key that follows a hidden state (a first key
	// that is not hidden counts, because before it the word was not there). Forward pass only.

createPlayer({
  getHolds, getFps, getLoop, getPingpong, getCues,
  onFrame(index),                       // unchanged: only when the frame INDEX changes
  onTick(at),                           // every animation frame, at = atTime() plus elapsedMs
  onCue({ sound, filmMs }),             // a cue boundary was crossed
  onEnd, onStop, now, raf, caf, doc,
}) -> { play(fromIndex?), stop(), playing, destroy() }
```

Rules:

- Everything is read from the getters on every tick, so a speed, Loop, pingpong or actor change
  applies at once. Playback is never an edit and never touches the undo stack.
- `onCue` fires on a CROSSING of the cue's beat while moving forward (cue filmBeat in
  `(lastFilmBeat, filmBeat]`), and only if it is at most 250 ms late (`filmMs - cue.filmMs <= 250`);
  a cue missed by more is skipped silently. With pingpong, cues fire on the forward pass only, so a
  word sounds once a cycle.
- `onTick` is what draws actors smoothly: the studio paints on the tick, not only on `onFrame`.
- `play(fromIndex)` starts the clock as if the film had already run to that frame (unchanged).

## 5. draw.js (P2)

```js
fitStage(boxW, boxH) -> { x, y, scale, width, height }        // unchanged
drawFrame(ctx, frame, fit, { color, alpha, paper })           // unchanged
drawGhost(ctx, frame, fit) / GHOST_COLOR / GHOST_ALPHA        // unchanged
posterSize(w, h, maxSide) -> { width, height }                // unchanged

poseAt(book, actorIndex, filmMs) -> pose                      // section 1c
	// the actor's key BEFORE or AT filmMs, tweened towards the next key by time;
	// 'gentle' eases with a smooth start and stop, 'even' goes straight.
	// Before its first key: hide true. At or after its last key: that key's pose.

paintAt(ctx, book, filmMs, fit, { sprites = null, paper = null } = {}) -> void
	// Paints one moment of a playbook: the paper, the frame that is showing (chosen by the
	// caller's filmMs in the film's forward timeline), then every actor in array order (so a later
	// actor covers an earlier one). Clipped to the stage box exactly like drawFrame, so an actor
	// half off the stage is cut off.
	// sprites: (spriteKey) => CanvasImageSource | null. When it is null or returns null, that
	// actor is skipped: drawings-only books paint exactly as today.
	// The actor's box is w*scale x h*scale stage units, drawn centred on (x, y), turned by rot
	// about that centre, mirrored when flipX is true.
```

`paintAt` is the ONLY painter in the app: the stage, the viewer, the still poster and the GIF all
call it, so a frame looks the same everywhere. It never reads the DOM, `fps` or `loop` — the caller
passes the film time.

## 6. paintEs5.js (P2)

The reader's copy of the painter, written in ES5 because the published page has no build step and
Chromium 112 is the floor.

```js
PAINT_SOURCE: string
	// ES5 source. Running it defines one global:
	//   var csFlip = { fitStage, atTime, poseAt, paintAt };
	// atTime is player.atTime's algorithm exactly; poseAt/paintAt are draw.js's exactly.

fitStageEs5(boxW, boxH) / atTimeEs5(holds, fps, elapsedMs, opts) /
poseAtEs5(book, actorIndex, filmMs) / paintAtEs5(ctx, book, filmMs, fit, opts)
	// PAINT_SOURCE run once at module load, so a test can compare both painters
	// call-for-call (flipbook-paint-es5: 20 timestamps, identical canvas calls).
	// atTimeEs5 is player.atTime's algorithm exactly, the reverse-leg clamp included: at a
	// There-and-back boundary the two name (and paint) the same frame, never one apart
	// (flipbook-pr26-fixd: four frames at 2 a second, t = 2000 ms is frame 3, not frame 4).
```

`PAINT_SOURCE` must not use `let`, arrow functions, default parameters, template strings or
`Object.assign`. It is pasted into the reader by P10.

## 7. model.js, edits.js, tween.js (P3)

```js
// model.js
findFrameIndex(object, frameId) -> number            // -1 when absent (unchanged)
inkLeft(object) -> { used, left, fraction }          // unchanged; actors hold no ink
makeStroke(flatPoints, color, width)                 // unchanged
findActorIndex(object, actorId) -> number            // -1 when absent
newActorId(object) -> 'actor_<hex>'                  // unique in the flipbook, 40 characters at most
keyForFrame(object, actor, frameId) -> number        // -1 when the actor has no key there

// edits.js — every one returns a Command { label, kind: 'flipbook', pageId, objectId, frameIds, noRedraw, do, undo }
addFrame(comic, pageId, objectId, afterFrameId)              // unchanged (cmd.newFrameId)
copyFrame(comic, pageId, objectId, frameId)                  // unchanged (cmd.newFrameId); copies the actor keys on that frame too
deleteFrame(comic, pageId, objectId, frameId)                // drops every actor key on that frame; refuses when it is the last
moveFrame(comic, pageId, objectId, frameId, step)            // unchanged
clearFrame(comic, pageId, objectId, frameId)                 // unchanged
addStroke(comic, pageId, objectId, frameId, stroke)          // unchanged
removeStrokes(comic, pageId, objectId, frameId, indexes)     // unchanged
replaceFrames(comic, pageId, objectId, frames)               // unchanged
insertFrames(comic, pageId, objectId, afterFrameId, frames)  // several frames at once (Fill in between); cmd.newFrameIds
setHold(comic, pageId, objectId, frameId, hold)              // 1 to MAX_HOLD; refused in plain words otherwise
transformStrokes(comic, pageId, objectId, frameId, indexes, move, scale, about)
	// the move tool: move {x,y} and/or scale {x,y} about {x,y}, in stage units.
	// It never changes a stroke's point COUNT or order (that is what keeps tweens matching);
	// points are clamped into the stage and rounded to whole numbers.
setPlayback(comic, pageId, objectId, { fps?, loop?, pingpong? })   // pingpong added
addActor(comic, pageId, objectId, actor)                     // 1..maxActors, unique id, checked as an object
setActor(comic, pageId, objectId, actorId, patch)            // patch { ease?, obj?, keys? }; keys replace the whole list
removeActor(comic, pageId, objectId, actorId)                // drops it; the character it used is freed
```

Every command keeps its `noRedraw` rule: true exactly when frame 0 keeps the same frame with the
same strokes AND frame 0's actors keep the same pose. A refused command leaves the comic, the byte
total and the history exactly as they were.

```js
// tween.js
canTween(a, b) -> boolean
	// two strokes tween when their colour and width match and their point counts match
tweenStroke(a, b, t) -> { color, width, points }
	// t from 0 to 1; colour and width from a, every point interpolated
betweenFrames(from, to, count, idFor) -> frame[]
	// `count` frames strictly between two frames, each a real frame { id, hold: 1, strokes }.
	// Strokes are matched in order; a stroke that cannot tween switches to its next self at
	// the halfway point. idFor(i) gives frame i's id (the caller owns id generation).
fillInBetween(comic, pageId, objectId, fromFrameId, toFrameId, count) -> command
	// betweenFrames inserted with insertFrames: one preview, one undo step.
```

## 8. sprites.js, poster.js (P4)

```js
// sprites.js — one picture per actor + pose, rasterised once on a throwaway canvas
scopedSpriteName(scope, name) -> string
	// '<objectId>~<name>' (or just `name` with no scope): the cache name of one book's
	// picture, and the very name the publisher writes (flipData.bookSpriteName). An actor id
	// is unique only inside its flipbook, so the book's id is part of every picture's name.
createSprites({ editor, maxSide = 256 }) -> {
  get(actor, expression) -> HTMLCanvasElement | null
	// by actorSprite(actor, expression); null until it has been drawn (call warm first)
  lookup(book) -> (spriteKey) => HTMLCanvasElement | null
	// what paintAt wants for `sprites`
  warm(book) -> Promise<void>
	// draws every pose the book needs; safe to call again (it only draws what is missing)
  dispose() -> void
	// drops every canvas; the throwaway StaticCanvas and its fabric objects go too
}
```

A sprite is at most `maxSide` (256) pixels on its longest side; one cache entry per actor and
expression; the rasterising canvas is disposed when the sprites are disposed. Sprites are never
stored in the comic. A book is matched to its flipbook object by its `objectId` when it carries one,
so two books identical apart from the art of a same-named actor keep their own pictures; a book with
no id is matched by what it holds, as before.

```js
// poster.js
flipbookRenderer = { type: 'flipbook', create(object, ctx) }   // drawn from toPlaybook(object), film time 0
```

## 9. stage.js (P5)

```js
STAGE_TOOLS                    // gains 'move'
toStagePoint(clientX, clientY, rect); shapeStroke(tool, a, b, color); freehandStroke(raw, tool, color); eraserHits(frame, points, radius)
createStage({ toolsHost, canvasHost, api }) -> {
  showFrame(frame),            // unchanged
  showGhosts(prevFrame, nextFrame),   // 👻 previous in blue, next in green
  showPlayhead(filmMs),        // paints the playbook at that film time (actors included)
  hitActor(x, y) -> number,    // actor index under a stage point, or -1
  setMoveMode(on) -> void,     // the move tool: drag the selected strokes
  retire(),                    // unchanged
}
```

The stage reads `api.getBook()`, `api.getSprites()`, `api.getActors()` and `api.run(...)`. It keeps
the drawing canvas at 800 x 600 (FLIP_SIZES.stageCanvasMax*); Cinema Play's bigger 1000 x 750
canvas is the studio's (P7), drawn through the same `paintAt`.

## 10. strip.js, actorBar.js, starter.js (P6)

```js
// strip.js
fullFramesMessage() -> string
thumbsToRedraw(change, objectId, frames) -> frameIds | 'all'         // unchanged
createStrip({ host, api }) -> { refresh(), retire() }                // unchanged shape
	// the strip marks frames that hold an actor key; a full strip says the same plain words

// actorBar.js — the studio's own Cast / From this page / Sound word bar (NO page objects are touched)
createActorBar({ host, api }) -> {
  refresh(),                   // redraws the cast, the page's stickers and sound words
  retire(),                    // listeners and picker out
}
	// Adding an actor runs edits.addActor(...) through api.run, with a first key on the open frame;
	// it never places anything on the comic page.

// starter.js
bouncingBall() -> three frames
posing starter                 // a better bouncing ball: one ball drawn, actors to pose over it
```

## 11. studio.js, viewer.js, controls.js, sound.js (P7)

```js
openStudio(editor, pageId, objectId) -> close() | null
	// adds the actor bar (P6), the Cinema Play layout (1000 x 750 at most), onTick painting,
	// cues through the flick, and passes sprites to saveGif

openViewer(flipbook, { title }) -> close()
	// the same painter and the same cues; its counter still updates

measureStep({ measured, paintMs }, tickMs) -> { measured, paintMs, layout }
	// Cinema Play's one-tick judgement: `layout` is null while there is nothing to decide
	// (the first tick is the browser's warm-up and never decides). After it, ONE tick over
	// PLAY_FRAME_BUDGET_MS is enough to choose the 800 x 600 drawing stage ('draw'); when
	// every tick fits, the choice is made on the average of the first PLAY_SAMPLES ticks.
PLAY_FRAME_BUDGET_MS; playLayoutFor(paintMs)              // the budget and the paint-time rule

keyAction(event); speedStep(fps, dir) -> number          // unchanged; an unknown speed snaps to DEFAULT_FPS
createControls({ host, api }) -> { refresh(), retire() }
	// Once / Loop / There-and-back (pingpong), hold buttons, speed label '<fps> a second'

SOUND_KEY; createFlick({ makeContext, storage }) -> {
  enabled, setEnabled(on), unlock(), flick(), close(),
  cue(sound),                  // plays one sound word through the sounds package's synth
}
getFlick()
```

Play start makes ONE paper flick; frames make no sound of their own.

## 12. gif.js, gifTiming.js, gifEncode.js, palette.js (P8)

```js
// gifTiming.js
frameDelays(holds, fps) -> number[]        // unchanged, the drawings-only path
gifRepeat(loop) -> number                  // unchanged
gifFileName(title) -> string               // unchanged
samples(book) -> [ { ms, delay } ]
	// one entry per GIF frame, in play order: `ms` is the film time to paint, `delay` its delay in
	// hundredths of a second. pingpong books come back in there-and-back order (end frames not
	// repeated). At 12 fps a beat is sampled min(4, floor(24/fps)) times so every frame change
	// lands on a GIF frame; the delays add up to the cartoon's length within 10 ms.

// palette.js
usedColors(book, { sprites = null }) -> string[]     // the 8 pen colours and every sprite pixel that
                                                     // is a pen colour exactly; sprites otherwise quantised
buildPalette(colors, maxColors = 80)                 // unchanged

// gifEncode.js
encodeFlipbook(book, { width, height, palette, render, onProgress, isCancelled }) -> Uint8Array | null
	// render(paint) calls paint(ctx, ms) through paintAt

// gif.js
saveGif(flipbook, { title, paint, makeWorker, sprites }) -> Promise<boolean | null>
```

A book with no actors produces the same bytes as today: same palette, same delays, same path.

## 13. flipData.js, publication.js, names.js, publish/index.js, scripts/build-gallery.mjs (P9)

```js
// flipData.js — one place that turns flipbooks into the reader's data
bookSpriteName(objectId, sprite) -> string
	// '<objectId>~<sprite>' (or just `sprite` with no id): the name one book's picture has in
	// a publication, identical to sprites.js's scopedSpriteName. One picture table serves every
	// book on every page, so the book's id is part of the name (and `SPRITE_KEY_RE` allows it).
flipEntries(comic) -> [ { pageIndex, objectId, x, y, w, h, book } ]
	// one entry per flipbook, pages in order, `book` = toPlaybook(object); box in page units
flipPictures(comic) -> Map<string, object>
	// sprite name (bookSpriteName) → the object to draw at that pose, for the publisher's own
	// rasterising pass; the names are the very ones the books carry, so what is written and
	// what the reader asks for cannot disagree
flipSpriteKeys(entries) -> string[]
	// every distinct sprite key those entries need, in a stable order
flipScriptData(entries, spriteFiles) -> string
	// the compact JSON the reader is given:
	// { books: [ { page, x, y, w, h, book } ], sprites: { '<spriteKey>': 'flip/s001.png' } }

// publication.js
publicationJson({ title, credit, pages, date, pageSize, stops, sounds, flipbooks, flipSprites })
	// version stays 1. `flipbooks` and `flipSprites` are optional: when neither is given the
	// file is byte-for-byte what it was (the two keys are not written).

// names.js
spriteFileName(n) -> 'flip/s001.png'        // three digits, so 999 sprites fit

// publish/index.js — writes the zip
	// one 'flip/sNNN.png' per sprite key, a real PNG at most 256 KB, then publication.json and
	// the reader with the flip data pasted in. Sprites are the ONLY new file kind in the zip.

// scripts/build-gallery.mjs
	// accepts 'flip/<name>.png' as well as index.html, publication.json, cover.jpg and pages/page-N.jpg,
	// checks each is really a PNG (magic bytes) and at most 256 KB, and keeps the folder.
```

## 14. reader.js (P10)

```js
export const FLIP_PLACEHOLDER = '/*__FLIP_CODE__*/';      // beside SOUND_PLACEHOLDER
withFlipbooks(script, { paint, data }) -> string
	// pastes PAINT_SOURCE and the flip JSON at the placeholder. Without a flipbook the line is
	// removed and the HTML is byte-identical to today's.
readerHtml({ title, credit, pageFiles, pageSize, stops, sounds, flipbooks, spriteFiles }) -> string
	// one canvas layer over each flipbook's box, following the page picture exactly as the 🔊
	// buttons do, and one ▶ Play button. Play stops on a page turn or a hidden tab, and shares
	// the mute switch.
```

Globals the pasted code gives the reader:

```js
window.csFlip = { fitStage, atTime, poseAt, paintAt }      // PAINT_SOURCE
window.csPlaySound(context, id, { volume })               // the sounds package (pasted only when needed)
```

## 15. The studio's `api`: who provides what

`studio.js` (P7) builds one `api` object and hands it to the stage (P5), the strip (P6), the actor
bar (P6) and the controls (P7). It carries what it carries today:

```text
editor, pageId, objectId,
getObject(), getFrames(), getIndex(), getFrame(), isPlaying(), isSoundOn(),
say(text), run(command), openFrame(index), openFrameById(id), play(), stop(), toggleSound()
```

and adds, for the v5 pieces:

```text
getBook()      -> playbook (toPlaybook(getObject()))
getActors()    -> object.actors || []
getSprites()   -> (spriteKey) => canvas | null
getPlayhead()  -> { playing, index, filmMs }     // the last tick's numbers
showNextGhost(on) -> void                        // the strip's green next-frame ghost
```

`run(command)` is the only way a module changes a flipbook: it executes the command and seals the
undo step, and a refusal is said in plain words with the comic unchanged.

## 16. Rules every painter obeys

- One paper colour, the stage's own 4:3 box, letterboxed by `fitStage`; bars beside the stage stay
  see-through unless `paper` is given.
- Strokes first, then actors in array order, all clipped to the stage box.
- An actor is drawn as its sprite, centred on (x, y), scaled by `scale`, turned by `rot`, mirrored
  by `flipX`. Squash and stretch only for an actor whose playbook entry has `squash: true`: at a
  landing, `scaleY` 0.85 and `scaleX` 1.15, easing back to the actor's own scale over about 2 beats;
  while moving fast, stretch by at most 1.1; pivot on the BOTTOM CENTRE of the actor's box. Never
  smear and never leave a trail. An actor without the switch is drawn exactly as before, so the art
  does not change.
- The same playbook, at the same film time, gives the same canvas calls in the app, the GIF and the
  published reader (flipbook-paint-es5 proves it).

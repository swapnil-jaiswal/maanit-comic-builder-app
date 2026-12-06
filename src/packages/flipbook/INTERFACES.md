# Flipbook package interfaces

Contract between the flipbook pieces (flip-1 to flip-6). Every module is plain ES2020 with JSDoc.
Constants live ONLY in src/format/flipbook.js (STAGE, FPS_STEPS, DEFAULT_FPS, MAX_HOLD, PENS,
FLIP_LIMITS, FLIP_SIZES); they are ceilings until the Ubuntu laptop test confirms them.

## src/format/flipbook.js (flip-1)
flipbookDefaults() -> { fps, loop, frames: [{ id: 'f1', hold: 1, strokes: [] }] }
nextFrameId(frames) -> 'f<n>'
frameInk(frame) / flipbookInk(object) / comicInk(comic) -> { strokes, points }
flipbookProblem(object) / pageFlipbookProblem(objects) / inkProblem(comic, removed, added) -> null | friendly message
validateFlipbook(object, path, err)

## src/core/sizeBudget.js (flip-1; wired into the shared commands by flip-2)
ComicFullError; utf8Length; jsonBytes; recount(comic); comicBytes(comic); guardGrowth(comic, delta); chargeGrowth(comic, delta)
patchDelta(target, patch); insertDelta(array, item); removeDelta(array, item); keyInsertDelta(object, key, value)
Commands carry `noRedraw: true` when frame 1 is unchanged; the canvas view skips its redraw for them (flip-2).

## model.js, edits.js, starter.js (flip-3)
findFrameIndex(object, frameId); inkLeft(object) -> { used, left, fraction }; makeStroke(flat, color, width)
addFrame(comic, pageId, objectId, afterFrameId) (cmd.newFrameId); copyFrame(..., frameId) (cmd.newFrameId);
deleteFrame(..., frameId); moveFrame(..., frameId, step); clearFrame(..., frameId);
addStroke(..., frameId, stroke); removeStrokes(..., frameId, indexes); setPlayback(..., { fps?, loop? }); replaceFrames(..., frames)
Every command: { label, kind: 'flipbook', pageId, objectId, frameIds, noRedraw, do, undo }
bouncingBall() -> three frames

## draw.js, player.js, sound.js, poster.js, viewer.js (flip-4)
fitStage(boxW, boxH) -> { x, y, scale, width, height }
drawFrame(ctx, frame, fit, { color, alpha, paper }); drawGhost(ctx, frame, fit); GHOST_COLOR; GHOST_ALPHA; posterSize(w, h, maxSide)
frameAtTime(holds, fps, elapsedMs, loop) -> { index, done }
createPlayer({ getHolds, getFps, getLoop, onFrame, onEnd, now, raf, caf, doc }) -> { play(from), stop(), playing, destroy() }
SOUND_KEY; createFlick({ makeContext, storage }) -> { enabled, setEnabled, unlock, flick, close }; getFlick()
flipbookRenderer = { type: 'flipbook', create(object, ctx) } (registered by flip-6)
openViewer(flipbook, { title }) -> close()

## palette.js, gifTiming.js, gifEncode.js, gifWorker.js, gif.js (flip-5)
usedColors(flipbook); buildPalette(colors, maxColors = 80)
frameDelays(holds, fps); gifRepeat(loop); gifFileName(title)
createGifWriter({ width, height, palette, repeat }) -> { addFrame(rgba, delayMs), finish() }
encodeFlipbook(flipbook, { width, height, render, onProgress, isCancelled }) -> Uint8Array | null
saveGif(flipbook, { title, paint, makeWorker }) -> Promise<boolean | null>

## index.js, place.js, studio.js, stage.js, strip.js, controls.js (flip-6)
canEdit(object); newFlipbookBox(page, panelId, pageSize)
  newFlipbookBox measures the comic's own page (`editor.comic.page`, passed by index.js), never a
  built-in Tall size: with a panel selected the box fits that panel; otherwise it is centred in the
  page's content area, 600 x 450 (4:3) scaled down to fit. A caller that omits pageSize gets Tall.
keyAction(event); speedStep(fps, dir)
STAGE_TOOLS; toStagePoint(clientX, clientY, rect); shapeStroke(tool, a, b, color); freehandStroke(raw, tool, color); eraserHits(frame, points, radius)
thumbsToRedraw(change, objectId, frames) -> frameIds | 'all'
openStudio(editor, pageId, objectId)

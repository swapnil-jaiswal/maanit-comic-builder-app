/**
 * The published reader's copy of the painter (plan piece P2).
 *
 * A published comic is one HTML file with a script inside it and no build step,
 * and the browser it runs in may be as old as Chromium 112. So the reader gets
 * its own painter, written in ES5 and kept as a string: P10 pastes
 * `PAINT_SOURCE` into the page, and running it defines one global,
 * `window.csFlip = { fitStage, atTime, poseAt, paintAt }`.
 *
 * The numbers must be the doctor's prescription: `atTime` is player.atTime's
 * algorithm exactly and `poseAt`/`paintAt` are draw.js's exactly, so a cartoon
 * looks the same in the app and in the published page. `flipbook-paint-es5`
 * keeps both painters honest by comparing their canvas calls at 20 moments.
 *
 * The source below deliberately uses `var`, `function` and string concatenation
 * only: no `let`, no arrow functions, no default parameters, no template
 * strings, no `Object.assign`.
 */
export const PAINT_SOURCE = [
  '/** The flipbook painter for the published page: no build step, ES5 only. */',
  'var csFlip = (function () {',
  '  "use strict";',
  '  var STAGE_WIDTH = 1000;',
  '  var STAGE_HEIGHT = 750;',
  '  var DEFAULT_FPS = 12;',
  '  var SQUASH_AMOUNT = 0.15;',
  '  var SQUASH_BEATS = 2;',
  '  var STRETCH_AMOUNT = 0.1;',
  '  var FAST_SPEED = 300;',
  '  /** A hair less than a beat: the widest a reversed frame\'s film time may get. */',
  '  var FRAME_EDGE_BEATS = 1e-6;',
  '',
  '  /** Where each frame starts in the film, counted in beats. */',
  '  function startsOf(frames) {',
  '    var list = frames instanceof Array && frames.length ? frames : [{ hold: 1 }];',
  '    var starts = [];',
  '    var walked = 0;',
  '    for (var i = 0; i < list.length; i += 1) {',
  '      starts.push(walked);',
  '      walked += Math.max(1, Number(list[i] && list[i].hold) || 1);',
  '    }',
  '    return starts;',
  '  }',
  '',
  '  function holdsOf(holds) {',
  '    var list = holds instanceof Array && holds.length ? holds : [1];',
  '    var out = [];',
  '    for (var i = 0; i < list.length; i += 1) out.push(Math.max(1, Number(list[i]) || 1));',
  '    return out;',
  '  }',
  '',
  '  /** Where each frame starts in the film, from a list of holds. */',
  '  function startsOfHolds(holds) {',
  '    var list = holdsOf(holds);',
  '    var starts = [];',
  '    var walked = 0;',
  '    for (var i = 0; i < list.length; i += 1) {',
  '      starts.push(walked);',
  '      walked += list[i];',
  '    }',
  '    return starts;',
  '  }',
  '',
  '  function fpsOf(book) {',
  '    return book && Number(book.fps) > 0 ? Number(book.fps) : DEFAULT_FPS;',
  '  }',
  '',
  '  /** Fit the 4:3 stage inside a box without stretching it: centred, letterboxed. */',
  '  function fitStage(boxW, boxH) {',
  '    var scale = Math.min(boxW / STAGE_WIDTH, boxH / STAGE_HEIGHT);',
  '    var width = STAGE_WIDTH * scale;',
  '    var height = STAGE_HEIGHT * scale;',
  '    return { x: (boxW - width) / 2, y: (boxH - height) / 2, scale: scale, width: width, height: height };',
  '  }',
  '',
  '  /** One cycle of the film: the frames it shows, in order, and its beats. */',
  '  function playSegments(holds, pingpong) {',
  '    var list = holdsOf(holds);',
  '    var last = list.length - 1;',
  '    var total = 0;',
  '    for (var i = 0; i < list.length; i += 1) total += list[i];',
  '    var order = [];',
  '    for (var j = 0; j <= last; j += 1) order.push(j);',
  '    if (pingpong === true && last > 0) {',
  '      for (var k = last - 1; k >= 1; k -= 1) order.push(k);',
  '    }',
  '    var segments = [];',
  '    var at = 0;',
  '    for (var p = 0; p < order.length; p += 1) {',
  '      segments.push({ f: order[p], start: at, len: list[order[p]], back: pingpong === true && p >= list.length });',
  '      at += list[order[p]];',
  '    }',
  '    var beats = at;',
  '    if (!(beats > 0)) beats = 1;',
  '    return { segments: segments, beats: beats };',
  '  }',
  '',
  '  /** Which frame is on screen, and where the film time is, at one moment. */',
  '  function atTime(holds, fps, elapsedMs, opts) {',
  '    var options = opts || {};',
  '    var loop = options.loop === undefined ? true : options.loop;',
  '    var pingpong = options.pingpong === true;',
  '    var list = holdsOf(holds);',
  '    var starts = startsOfHolds(list);',
  '    var speed = Number(fps) > 0 ? Number(fps) : 1;',
  '    var plan = playSegments(list, pingpong);',
  '    var cycle = Math.max(1, plan.beats);',
  '    var raw = (Math.max(0, Number(elapsedMs) || 0) * speed) / 1000;',
  '    var perBeatMs = 1000 / speed;',
  '    function filmBeatOf(segment, offset) {',
  '      var from = starts[segment.f];',
  '      if (!segment.back) return from + offset;',
  '      // Backwards through this frame\'s own span: [from, from + len), never the',
  '      // next frame\'s first beat. Every painter picks the frame to draw from',
  '      // this number, so a reversed frame whose time sat exactly on the next',
  '      // frame\'s start would be painted as that next frame (the clock and the',
  '      // painter would disagree for one tick). player.atTime does the same.',
  '      return Math.min(from + segment.len - FRAME_EDGE_BEATS, from + segment.len - offset);',
  '    }',
  '    if (!loop && raw >= cycle) {',
  '      var end = plan.segments[plan.segments.length - 1];',
  '      var endBeat = filmBeatOf(end, end.len);',
  '      return { index: end.f, beat: cycle, filmBeat: endBeat, filmMs: endBeat * perBeatMs, done: true };',
  '    }',
  '    var q = loop ? raw % cycle : raw;',
  '    var wholeBeat = Math.min(cycle - 1, Math.floor(q));',
  '    var segment = plan.segments[plan.segments.length - 1];',
  '    for (var i = 0; i < plan.segments.length; i += 1) {',
  '      if (wholeBeat < plan.segments[i].start + plan.segments[i].len) {',
  '        segment = plan.segments[i];',
  '        break;',
  '      }',
  '    }',
  '    var offset = Math.max(0, Math.min(segment.len, q - segment.start));',
  '    var filmBeat = filmBeatOf(segment, offset);',
  '    return { index: segment.f, beat: wholeBeat, filmBeat: filmBeat, filmMs: filmBeat * perBeatMs, done: false };',
  '  }',
  '',
  '  /** One actor\'s pose at one moment of the film, tweened by time. */',
  '  function poseAt(book, actorIndex, filmMs) {',
  '    var actors = book && book.actors instanceof Array ? book.actors : [];',
  '    var actor = actors[actorIndex];',
  '    var keys = actor && actor.keys instanceof Array ? actor.keys : [];',
  '    if (!keys.length) {',
  '      return { x: 0, y: 0, scale: 1, rot: 0, flipX: false, hide: true, sprite: null };',
  '    }',
  '    var starts = startsOf(book && book.frames);',
  '    var speed = fpsOf(book);',
  '    var time = Math.max(0, Number(filmMs) || 0);',
  '    var beat = (time * speed) / 1000;',
  '    var i;',
  '    var key;',
  '    var pose;',
  '    for (i = 0; i < keys.length; i += 1) {',
  '      key = keys[i];',
  '      if (startBeat(starts, key) <= beat) pose = key;',
  '    }',
  '    if (!pose) {',
  '      var first = poseOf(keys[0]);',
  '      first.hide = true;',
  '      return first;',
  '    }',
  '    var fromPose = poseOf(pose);',
  '    var place = keys.indexOf(pose);',
  '    if (place === keys.length - 1) return fromPose;',
  '    var next = keys[place + 1];',
  '    var fromBeat = startBeat(starts, pose);',
  '    var toBeat = startBeat(starts, next);',
  '    var span = Math.max(1e-6, toBeat - fromBeat);',
  '    var raw = Math.max(0, Math.min(1, (beat - fromBeat) / span));',
  '    var t = actor.ease === "gentle" ? raw * raw * (3 - 2 * raw) : raw;',
  '    var toPose = poseOf(next);',
  '    return {',
  '      x: fromPose.x + (toPose.x - fromPose.x) * t,',
  '      y: fromPose.y + (toPose.y - fromPose.y) * t,',
  '      scale: fromPose.scale + (toPose.scale - fromPose.scale) * t,',
  '      rot: fromPose.rot + (toPose.rot - fromPose.rot) * t,',
  '      flipX: fromPose.flipX,',
  '      hide: fromPose.hide,',
  '      sprite: fromPose.sprite',
  '    };',
  '  }',
  '',
  '  function startBeat(starts, key) {',
  '    return starts[Math.max(0, Math.min(starts.length - 1, Math.floor(Number(key.f) || 0)))];',
  '  }',
  '',
  '  function poseOf(key) {',
  '    return {',
  '      x: Number(key.x) || 0,',
  '      y: Number(key.y) || 0,',
  '      scale: Number(key.scale) > 0 ? Number(key.scale) : 1,',
  '      rot: Number(key.rot) || 0,',
  '      flipX: key.flipX === true,',
  '      hide: key.hide === true,',
  '      sprite: typeof key.sprite === "string" ? key.sprite : null',
  '    };',
  '  }',
  '',
  '  /** The squash and stretch an actor wears at one moment (off unless asked for). */',
  '  function squashAt(book, actor, filmMs) {',
  '    var keys = actor && actor.keys instanceof Array ? actor.keys : [];',
  '    var starts = startsOf(book && book.frames);',
  '    var speed = fpsOf(book);',
  '    var beat = (Math.max(0, Number(filmMs) || 0) * speed) / 1000;',
  '    var contact = -Infinity;',
  '    var slope = 0;',
  '    var current = -1;',
  '    var i;',
  '    for (i = 1; i < keys.length; i += 1) {',
  '      var before = startBeat(starts, keys[i - 1]);',
  '      var here = startBeat(starts, keys[i]);',
  '      var falling = (Number(keys[i].y) - Number(keys[i - 1].y)) / Math.max(1e-6, here - before);',
  '      var after = 0;',
  '      if (i + 1 < keys.length) {',
  '        var later = startBeat(starts, keys[i + 1]);',
  '        after = (Number(keys[i + 1].y) - Number(keys[i].y)) / Math.max(1e-6, later - here);',
  '      }',
  '      if (falling > 0 && after <= 0 && here <= beat) contact = here;',
  '    }',
  '    for (i = 0; i < keys.length; i += 1) {',
  '      if (startBeat(starts, keys[i]) <= beat) current = i;',
  '    }',
  '    if (current >= 0 && current + 1 < keys.length) {',
  '      var from = startBeat(starts, keys[current]);',
  '      var to = startBeat(starts, keys[current + 1]);',
  '      slope = (Number(keys[current + 1].y) - Number(keys[current].y)) / Math.max(1e-6, to - from);',
  '    }',
  '    var landed = 0;',
  '    if (contact > -Infinity) {',
  '      var left = 1 - Math.max(0, (beat - contact) / SQUASH_BEATS);',
  '      landed = left > 0 ? left * left * (3 - 2 * left) : 0;',
  '    }',
  '    var quick = Math.min(1, Math.abs(slope) / FAST_SPEED) * (1 - landed);',
  '    return {',
  '      sx: (1 + SQUASH_AMOUNT * landed) * (1 - STRETCH_AMOUNT * quick),',
  '      sy: (1 - SQUASH_AMOUNT * landed) * (1 + STRETCH_AMOUNT * quick)',
  '    };',
  '  }',
  '',
  '  /** One frame of pen strokes, clipped to the stage. */',
  '  function drawFrame(ctx, frame, fit, opts) {',
  '    var options = opts || {};',
  '    var color = options.color === undefined ? null : options.color;',
  '    var alpha = options.alpha === undefined ? 1 : options.alpha;',
  '    var paper = options.paper === undefined ? null : options.paper;',
  '    ctx.save();',
  '    if (paper) {',
  '      ctx.fillStyle = paper;',
  '      ctx.fillRect(fit.x, fit.y, fit.width, fit.height);',
  '    }',
  '    ctx.beginPath();',
  '    ctx.rect(fit.x, fit.y, fit.width, fit.height);',
  '    ctx.clip();',
  '    ctx.globalAlpha = alpha;',
  '    ctx.lineCap = "round";',
  '    ctx.lineJoin = "round";',
  '    var strokes = frame && frame.strokes instanceof Array ? frame.strokes : [];',
  '    for (var s = 0; s < strokes.length; s += 1) {',
  '      var stroke = strokes[s];',
  '      if (!stroke || !(stroke.points instanceof Array) || stroke.points.length < 2) continue;',
  '      var pts = stroke.points;',
  '      var lineWidth = Math.max(0.5, (Number(stroke.width) || 1) * fit.scale);',
  '      var ink = color || stroke.color || "#000000";',
  '      ctx.lineWidth = lineWidth;',
  '      if (pts.length === 2) {',
  '        ctx.beginPath();',
  '        ctx.arc(fit.x + pts[0] * fit.scale, fit.y + pts[1] * fit.scale, lineWidth / 2, 0, 2 * Math.PI);',
  '        ctx.fillStyle = ink;',
  '        ctx.fill();',
  '        continue;',
  '      }',
  '      ctx.beginPath();',
  '      ctx.moveTo(fit.x + pts[0] * fit.scale, fit.y + pts[1] * fit.scale);',
  '      for (var j = 2; j + 1 < pts.length; j += 2) {',
  '        ctx.lineTo(fit.x + pts[j] * fit.scale, fit.y + pts[j + 1] * fit.scale);',
  '      }',
  '      ctx.strokeStyle = ink;',
  '      ctx.stroke();',
  '    }',
  '    ctx.restore();',
  '  }',
  '',
  '  /** One moment of a flipbook: paper, the frame showing, then the actors. */',
  '  function paintAt(ctx, book, filmMs, fit, opts) {',
  '    var options = opts || {};',
  '    var sprites = options.sprites === undefined ? null : options.sprites;',
  '    var paper = options.paper === undefined ? null : options.paper;',
  '    var frames = book && book.frames instanceof Array ? book.frames : [];',
  '    var starts = startsOf(frames);',
  '    var speed = fpsOf(book);',
  '    var nowBeat = (Math.max(0, Number(filmMs) || 0) * speed) / 1000;',
  '    var index = starts.length - 1;',
  '    var i;',
  '    for (i = 0; i < starts.length; i += 1) {',
  '      if (starts[i] <= nowBeat) index = i;',
  '    }',
  '    drawFrame(ctx, frames[index] || null, fit, { paper: paper });',
  '    var actors = book && book.actors instanceof Array ? book.actors : [];',
  '    if (!actors.length || typeof sprites !== "function") return;',
  '    ctx.save();',
  '    ctx.beginPath();',
  '    ctx.rect(fit.x, fit.y, fit.width, fit.height);',
  '    ctx.clip();',
  '    for (i = 0; i < actors.length; i += 1) {',
  '      var actor = actors[i];',
  '      if (!actor) continue;',
  '      var pose = poseAt(book, i, filmMs);',
  '      if (pose.hide) continue;',
  '      var picture = sprites(pose.sprite);',
  '      if (!picture) continue;',
  '      var w = Math.max(1, Number(actor.w) || 1) * pose.scale * fit.scale;',
  '      var h = Math.max(1, Number(actor.h) || 1) * pose.scale * fit.scale;',
  '      ctx.save();',
  '      ctx.translate(fit.x + pose.x * fit.scale, fit.y + pose.y * fit.scale);',
  '      ctx.rotate((pose.rot * Math.PI) / 180);',
  '      ctx.scale(pose.flipX ? -1 : 1, 1);',
  '      if (actor.squash === true) {',
  '        var squash = squashAt(book, actor, filmMs);',
  '        ctx.translate(0, h / 2);',
  '        ctx.scale(squash.sx, squash.sy);',
  '        ctx.translate(0, -h / 2);',
  '      }',
  '      ctx.drawImage(picture, -w / 2, -h / 2, w, h);',
  '      ctx.restore();',
  '    }',
  '    ctx.restore();',
  '  }',
  '',
  '  return { fitStage: fitStage, atTime: atTime, poseAt: poseAt, paintAt: paintAt };',
  '})();',
].join('\n');

/**
 * Run PAINT_SOURCE once, here, so the app's own tests can compare the reader's
 * painter with the app's call for call. In the published page the same source is
 * pasted into the reader's script and makes the same global by itself.
 *
 * The app imports this module (publish/reader.js pastes PAINT_SOURCE), and the
 * app's page runs under a policy that forbids `new Function`. So the source is
 * run on the first call, not at load: importing the module must never throw,
 * or the Publish tool would not load at all. Only the tests call these
 * functions, and they run in Node, where running a string is allowed.
 * @type {object | null}
 */
let READER_PAINTER = null;

/** The reader's painter, run once. @returns {object} */
function readerPainter() {
  if (!READER_PAINTER) READER_PAINTER = new Function(`${PAINT_SOURCE}\nreturn csFlip;`)();
  return READER_PAINTER;
}

/**
 * @param {number} boxW
 * @param {number} boxH
 * @returns {{ x: number, y: number, scale: number, width: number, height: number }}
 */
export function fitStageEs5(boxW, boxH) {
  return readerPainter().fitStage(boxW, boxH);
}

/**
 * @param {number[]} holds
 * @param {number} fps
 * @param {number} elapsedMs
 * @param {{ loop?: boolean, pingpong?: boolean }} [opts]
 * @returns {{ index: number, beat: number, filmBeat: number, filmMs: number, done: boolean }}
 */
export function atTimeEs5(holds, fps, elapsedMs, opts) {
  return readerPainter().atTime(holds, fps, elapsedMs, opts);
}

/**
 * @param {object} book
 * @param {number} actorIndex
 * @param {number} filmMs
 * @returns {{ x: number, y: number, scale: number, rot: number, flipX: boolean, hide: boolean, sprite: string | null }}
 */
export function poseAtEs5(book, actorIndex, filmMs) {
  return readerPainter().poseAt(book, actorIndex, filmMs);
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} book
 * @param {number} filmMs
 * @param {{ x: number, y: number, scale: number, width: number, height: number }} fit
 * @param {{ sprites?: ((spriteKey: string) => CanvasImageSource | null) | null, paper?: string | null }} [opts]
 */
export function paintAtEs5(ctx, book, filmMs, fit, opts) {
  readerPainter().paintAt(ctx, book, filmMs, fit, opts);
}

/**
 * Sound words made in code (next-wave plan 2.3): one WebAudio recipe per
 * SOUND_ID, no audio files and no network.
 *
 * Each recipe is a short list of layers. A layer is either a seeded noise
 * buffer through a biquad filter or an oscillator sweep, with a quick attack
 * and an exponential decay. `play` builds the nodes, starts and stops them,
 * and frees every node when the last source ends.
 *
 * The same recipe table is exported a second time as `SYNTH_SOURCE`: one ES5
 * string that defines `window.csPlaySound` for the published reader, which
 * cannot import modules and may run under a strict CSP. The interpreter inside
 * it mirrors `play` line for line; the recipes themselves are shared, so the
 * two can never drift apart on the sounds.
 */

/** A short attack so nothing clicks. Seconds. */
const ATTACK = 0.006;

/** The volume the plan's UI taps use when none is given. */
const DEFAULT_VOLUME = 0.6;

/**
 * One layer of a recipe: a noise burst or an oscillator sweep.
 * @typedef {object} Layer
 * @property {'noise'|'sine'|'square'|'sawtooth'|'triangle'} src
 *   an OscillatorNode waveform name, or 'noise' for the seeded buffer.
 *   Exactly the four names WebAudio accepts: a browser throws for any other,
 *   so 'saw' would make the sound silent.
 * @property {number} f0 start frequency in Hz (noise: filter cutoff)
 * @property {number} [f1] end frequency; a sweep when present
 * @property {'lowpass'|'highpass'|'bandpass'} [filter] noise only
 * @property {number} [q] filter Q, default 1
 * @property {number} gain peak gain 0..1
 * @property {number} [at] start offset in seconds, default 0
 * @property {number} [dur] layer length in seconds, default the recipe's rest
 * @property {number} [seed] noise seed, default 1
 * @property {{ rate: number, depth: number }} [vib] vibrato for a tone
 */

/**
 * A whole sound: how long it lasts and what it is made of.
 * @typedef {object} Recipe
 * @property {number} dur total length in seconds, at most 1.2
 * @property {Layer[]} layers
 */

/**
 * One recipe per SOUND_ID, in the order src/format/look.js lists them.
 *
 * No recipe may clip: the master gain is 0.6, so the layers that are on at one
 * instant may add up to 1 / 0.6 (about 1.667) and no more. A louder sum is
 * past full scale, and a laptop speaker turns it into a crackle instead of a
 * sound (WHOOSH's noise used to be at 3, which is 1.8 through the master).
 * sounds-synth.test.js measures every recipe's summed peak and fails if one
 * creeps above that.
 * @type {Object<string, Recipe>}
 */
export const RECIPES = {
  boom: {
    dur: 0.55,
    layers: [
      { src: 'noise', filter: 'lowpass', f0: 200, f1: 60, gain: 0.8, dur: 0.42, seed: 7 },
      { src: 'sine', f0: 50, f1: 36, gain: 0.8, dur: 0.5 },
    ],
  },
  zap: {
    dur: 0.25,
    layers: [{ src: 'sawtooth', f0: 1800, f1: 200, gain: 0.5 }],
  },
  crash: {
    dur: 0.45,
    layers: [
      { src: 'noise', filter: 'highpass', f0: 1200, f1: 3200, gain: 0.45, dur: 0.4, seed: 13 },
      { src: 'noise', filter: 'bandpass', f0: 2600, q: 8, gain: 0.8, at: 0.02, dur: 0.04, seed: 29 },
      { src: 'noise', filter: 'bandpass', f0: 3400, q: 8, gain: 0.7, at: 0.11, dur: 0.04, seed: 31 },
      { src: 'noise', filter: 'bandpass', f0: 1900, q: 8, gain: 0.8, at: 0.2, dur: 0.05, seed: 37 },
    ],
  },
  pow: {
    dur: 0.3,
    layers: [{ src: 'square', f0: 300, f1: 80, gain: 0.4 }],
  },
  whoosh: {
    dur: 0.5,
    layers: [{ src: 'noise', filter: 'bandpass', f0: 250, f1: 2400, q: 1.2, gain: 0.9, seed: 17 }],
  },
  splat: {
    dur: 0.25,
    layers: [
      { src: 'noise', filter: 'lowpass', f0: 900, f1: 150, gain: 0.8, dur: 0.16, seed: 23 },
      { src: 'sine', f0: 90, f1: 64, gain: 0.8, dur: 0.22 },
    ],
  },
  ding: {
    dur: 1,
    layers: [
      { src: 'sine', f0: 1318, gain: 0.3, dur: 1 },
      { src: 'sine', f0: 2637, gain: 0.12, at: 0.01, dur: 0.8 },
    ],
  },
  boing: {
    dur: 0.5,
    layers: [{ src: 'sine', f0: 220, f1: 440, gain: 0.5, vib: { rate: 16, depth: 60 } }],
  },
  zoom: {
    dur: 0.45,
    layers: [{ src: 'triangle', f0: 200, f1: 1200, gain: 0.35 }],
  },
  pop: {
    dur: 0.05,
    layers: [{ src: 'sine', f0: 900, gain: 0.5 }],
  },
};

/**
 * A mono buffer of white-ish noise from a seeded linear congruential
 * generator, so every play of a sound word sounds the same and no two noise
 * layers in one sound are identical.
 * @param {object} ctx an AudioContext (or a stand-in)
 * @param {number} seconds
 * @param {number} seed
 * @returns {object} an AudioBuffer
 */
function noiseBuffer(ctx, seconds, seed) {
  const rate = ctx.sampleRate || 44100;
  const buffer = ctx.createBuffer(1, Math.max(1, Math.floor(rate * seconds)), rate);
  const data = buffer.getChannelData(0);
  let state = (seed || 1) >>> 0;
  for (let i = 0; i < data.length; i += 1) {
    state = (state * 1664525 + 1013904223) % 4294967296;
    data[i] = state / 2147483648 - 1;
  }
  return buffer;
}

/**
 * Schedule one layer onto its own gain, and return the source node.
 * @param {object} ctx
 * @param {Layer} layer
 * @param {number} start absolute start time in seconds
 * @param {number} dur layer length
 * @param {object} gain the layer's gain node
 * @param {object[]} all every node built, for the cleanup
 * @param {object[]} sources every node that must end before the cleanup
 * @returns {object} the source node (oscillator or buffer source)
 */
function scheduleLayer(ctx, layer, start, dur, gain, all, sources) {
  if (layer.src === 'noise') {
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer(ctx, dur, layer.seed);
    if (layer.filter) {
      const filter = ctx.createBiquadFilter();
      filter.type = layer.filter;
      filter.Q.value = typeof layer.q === 'number' ? layer.q : 1;
      filter.frequency.setValueAtTime(Math.max(1, layer.f0), start);
      if (layer.f1) filter.frequency.exponentialRampToValueAtTime(Math.max(1, layer.f1), start + dur);
      source.connect(filter);
      filter.connect(gain);
      all.push(filter);
    } else {
      source.connect(gain);
    }
    return source;
  }

  const source = ctx.createOscillator();
  // A WebAudio waveform name, straight from the recipe ('sawtooth', not 'saw').
  source.type = layer.src;
  source.frequency.setValueAtTime(Math.max(1, layer.f0), start);
  if (layer.f1) source.frequency.exponentialRampToValueAtTime(Math.max(1, layer.f1), start + dur);
  if (layer.vib) {
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = layer.vib.rate;
    const depth = ctx.createGain();
    depth.gain.value = layer.vib.depth;
    lfo.connect(depth);
    depth.connect(source.frequency);
    lfo.start(start);
    lfo.stop(start + dur);
    sources.push(lfo);
    all.push(lfo, depth);
  }
  source.connect(gain);
  return source;
}

/**
 * Play one sound word. Builds the nodes, schedules their stop and frees them
 * when the last source ends.
 * @param {object} ctx an AudioContext the caller owns (create it on a tap)
 * @param {string} id one of the SOUND_IDs
 * @param {{ volume?: number }} [options] 0..1, default 0.6
 * @returns {number} the sound's length in seconds, or 0 for an unknown id
 */
export function play(ctx, id, options) {
  // Only our own ids are recipes: a plain lookup would find Object.prototype's
  // own keys ('constructor', 'toString'), which have no layers at all.
  const recipe = Object.prototype.hasOwnProperty.call(RECIPES, id) ? RECIPES[id] : null;
  if (!recipe) return 0;

  const opts = options || {};
  const volume = typeof opts.volume === 'number' ? opts.volume : DEFAULT_VOLUME;
  const base = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;

  const master = ctx.createGain();
  master.gain.value = volume;
  master.connect(ctx.destination);
  const all = [master];
  const sources = [];

  for (const layer of recipe.layers) {
    const at = layer.at || 0;
    const dur = typeof layer.dur === 'number' ? layer.dur : recipe.dur - at;
    const start = base + at;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(layer.gain, start + ATTACK);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    gain.connect(master);
    all.push(gain);

    const source = scheduleLayer(ctx, layer, start, dur, gain, all, sources);
    source.start(start);
    source.stop(start + dur);
    sources.push(source);
    all.push(source);
  }

  // Free master, gains, filters and sources once the longest layer ended.
  let live = sources.length;
  const release = () => {
    live -= 1;
    if (live > 0) return;
    for (const node of all) {
      try {
        node.disconnect();
      } catch {
        // already disconnected by its own handler
      }
    }
  };
  for (const source of sources) source.onended = release;
  return recipe.dur;
}

/**
 * The reader's copy: ES5 only (var, function, no arrows) so it runs untouched
 * in Chromium 112 and Firefox 115 without a build step. `__RECIPES__` becomes
 * the same table `play` uses, so a gain changed for the module is changed in
 * the reader too: there is one set of recipes, pasted twice.
 * @type {string}
 */
const ES5_BODY = `var R=__RECIPES__;
window.csPlaySound=function(ctx,id,o){
  var r=Object.prototype.hasOwnProperty.call(R,id)?R[id]:null;
  if(!r){return 0;}
  var vol=o&&typeof o.volume==="number"?o.volume:0.6;
  var t0=typeof ctx.currentTime==="number"?ctx.currentTime:0;
  var all=[];
  var srcs=[];
  var master=ctx.createGain();
  master.gain.value=vol;
  master.connect(ctx.destination);
  all.push(master);
  var i,j,L,node,g,st,d,at;
  for(i=0;i<r.layers.length;i++){
    L=r.layers[i];
    at=L.at||0;
    d=typeof L.dur==="number"?L.dur:r.dur-at;
    st=t0+at;
    g=ctx.createGain();
    g.gain.setValueAtTime(0.0001,st);
    g.gain.linearRampToValueAtTime(L.gain,st+0.006);
    g.gain.exponentialRampToValueAtTime(0.0001,st+d);
    g.connect(master);
    all.push(g);
    if(L.src==="noise"){
      node=ctx.createBufferSource();
      var rate=ctx.sampleRate||44100;
      var buf=ctx.createBuffer(1,Math.max(1,Math.floor(rate*d)),rate);
      var data=buf.getChannelData(0);
      var seed=(L.seed||1)>>>0;
      for(j=0;j<data.length;j++){
        seed=(seed*1664525+1013904223)%4294967296;
        data[j]=seed/2147483648-1;
      }
      node.buffer=buf;
      if(L.filter){
        var flt=ctx.createBiquadFilter();
        flt.type=L.filter;
        flt.Q.value=typeof L.q==="number"?L.q:1;
        flt.frequency.setValueAtTime(Math.max(1,L.f0),st);
        if(L.f1){flt.frequency.exponentialRampToValueAtTime(Math.max(1,L.f1),st+d);}
        node.connect(flt);
        flt.connect(g);
        all.push(flt);
      }else{
        node.connect(g);
      }
    }else{
      node=ctx.createOscillator();
      node.type=L.src;
      node.frequency.setValueAtTime(Math.max(1,L.f0),st);
      if(L.f1){node.frequency.exponentialRampToValueAtTime(Math.max(1,L.f1),st+d);}
      if(L.vib){
        var lfo=ctx.createOscillator();
        lfo.type="sine";
        lfo.frequency.value=L.vib.rate;
        var lfoGain=ctx.createGain();
        lfoGain.gain.value=L.vib.depth;
        lfo.connect(lfoGain);
        lfoGain.connect(node.frequency);
        lfo.start(st);
        lfo.stop(st+d);
        srcs.push(lfo);
        all.push(lfo);
        all.push(lfoGain);
      }
      node.connect(g);
    }
    node.start(st);
    node.stop(st+d);
    srcs.push(node);
    all.push(node);
  }
  var left=srcs.length;
  var release=function(){
    left=left-1;
    if(left>0){return;}
    for(var k=0;k<all.length;k++){
      try{all[k].disconnect();}catch(e){}
    }
  };
  for(var s=0;s<srcs.length;s++){srcs[s].onended=release;}
  return r.dur;
};
`;

/**
 * One ES5 script body the reader inlines; running it defines
 * `window.csPlaySound(ctx, id, { volume })`.
 * @type {string}
 */
export const SYNTH_SOURCE = ES5_BODY.replace('__RECIPES__', JSON.stringify(RECIPES));

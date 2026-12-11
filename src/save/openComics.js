/**
 * Which comic the other windows of this app have open (moved out of
 * src/save/ui.js so O2 owns ui.js and O3 owns this file).
 *
 * CONTRACT:
 *   createOpenComics(getId, { Channel, timeoutMs }) -> { start, announce, ask, stop }
 *   ask(id): Promise<boolean>   true  = open in another window OR MAYBE open
 *                               false = no other window has it (or no channel)
 *   Callers (ui.js, projects.js isOpenElsewhere) are unchanged: every caller is
 *   a risky action and already refuses / keeps the comic on true.
 *   Rules: every message carries `from` (this window's random token); 'hello'
 *   on start (others answer with their 'open'); every window answers a
 *   'who-has' with 'it-is-here' or 'not-here'; a peer whose last 'open' named
 *   that id and that stays silent for timeoutMs -> true (maybe open); a peer
 *   that last named another id, or none, is ignored; a 'not-here' is only a
 *   negative for THAT window and never ends the wait early, because a window
 *   not discovered yet, or an older copy of the app (no `from`), may still say
 *   'it-is-here' - so ask() answers false only at the deadline, and any
 *   'it-is-here' inside the wait wins; announce(null)/stop forgets a peer; a
 *   peer silent for >= PEER_FORGET_MS (10 min) AND >= 2 unanswered asks is
 *   forgotten, so a crashed window cannot block the bin for ever; messages
 *   without `from` (an older copy of the app) still count for 'it-is-here'.
 *   Exports: OPEN_CHANNEL, ASK_MS (300), PEER_FORGET_MS, createOpenComics.
 */
/** The channel every window of the app names on, to say which comic it has open. */
export const OPEN_CHANNEL = 'comic-studio:open-comic';
/** How long the bin waits for another window to answer about a comic. */
export const ASK_MS = 300;
/** How long a silent window that said it had a comic keeps it 'maybe open'. */
export const PEER_FORGET_MS = 10 * 60 * 1000;

/**
 * Which comic the other windows of this app have open, so the bin can refuse a
 * comic another window is working on: its auto-save there would write it
 * straight back into My comics, and the child would see it reappear (review fix
 * 3). Chromium 112 has BroadcastChannel; the app is Chromium 112 only.
 *
 * A window answers only "is this the comic I have open?", never the list of
 * everything it holds. Silence is not taken as "no": a window that last said it
 * had this comic and then stopped answering (frozen, hung, asleep) counts as
 * "maybe open", so a risky action keeps the comic for it instead of losing the
 * child's pages (older follow-up O3). The promise still settles within
 * timeoutMs, so the bin never hangs, and a window silent for PEER_FORGET_MS
 * with two unanswered asks is forgotten, so a crashed one cannot block the bin
 * for ever. With no channel at all (a test, or a browser that has none) nothing
 * is refused here, and the store's own `openId` check still keeps this window's
 * comic safe.
 *
 * @param {() => string | null | undefined} getId the comic this window has open
 * @param {{ Channel?: typeof BroadcastChannel, timeoutMs?: number }} [options]
 */
export function createOpenComics(getId, { Channel = globalThis.BroadcastChannel, timeoutMs = ASK_MS } = {}) {
  /** This window's name on the channel: every message it sends carries it. */
  const me = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  /** @type {BroadcastChannel | null} */
  let channel = null;
  /**
   * The other windows of the app this one has heard from, by their token: the
   * comic each last said it had open, when it last spoke, and how many asks it
   * has left unanswered.
   * @type {Map<string, { lastId: string | null, lastSeen: number, unanswered: number }>}
   */
  const peers = new Map();
  /**
   * The asks still waiting for an answer: the comic, the windows still to hear
   * from, and how to settle.
   * @type {Map<string, { id: string, pending: Set<string>, finish: (answer: boolean) => void }>}
   */
  const asking = new Map();

  /**
   * Note that a window has just spoken, and that it is listening again.
   * @param {string} from
   */
  function heard(from) {
    let known = peers.get(from);
    if (!known) {
      known = { lastId: null, lastSeen: 0, unanswered: 0 };
      peers.set(from, known);
    }
    known.lastSeen = Date.now();
    known.unanswered = 0;
    return known;
  }

  /** Tell the other windows this one has just appeared, so they say what they have open. */
  function sayHello() {
    if (channel) channel.postMessage({ type: 'hello', from: me });
  }

  /** Say which comic is open now, or none for a window being closed. */
  function announce(id = getId() || null) {
    if (channel) channel.postMessage({ type: 'open', id, from: me });
  }

  /** The page came back from being frozen: the other windows may have tidied it away. */
  function onWake() {
    sayHello();
    announce();
  }

  /** @param {PageTransitionEvent} event */
  function onShow(event) {
    if (event && event.persisted) onWake();
  }

  /** @param {MessageEvent} event */
  function onMessage(event) {
    const data = event && event.data;
    if (!data || typeof data !== 'object') return;
    // A message from an older copy of the app has no `from`: it still answers
    // 'it-is-here', but it can never be a peer, and it hears no 'not-here'.
    const from = typeof data.from === 'string' && data.from && data.from !== me ? data.from : null;
    if (data.type === 'who-has') {
      if (!channel || !data.id || !data.token) return;
      const mine = data.id === getId();
      if (!mine && !from) return;
      channel.postMessage({ type: mine ? 'it-is-here' : 'not-here', token: data.token, from: me });
      return;
    }
    if (data.type === 'it-is-here') {
      if (from) heard(from);
      const waiting = asking.get(String(data.token));
      if (waiting) waiting.finish(true);
      return;
    }
    if (!from) return;
    if (data.type === 'hello') {
      heard(from);
      announce();
      return;
    }
    if (data.type === 'open') {
      // A window that said it has nothing open is not a peer any more.
      if (!data.id) peers.delete(from);
      else heard(from).lastId = data.id;
      return;
    }
    if (data.type === 'not-here') {
      heard(from);
      const waiting = asking.get(String(data.token));
      if (!waiting) return;
      // One window saying it does not have the comic is not the answer: a
      // window this one has not discovered yet, or an older copy of the app
      // (which has no `from`, so it is never a peer here), may say it does.
      // So the negative is provisional - it only stops this window counting as
      // silent - and the deadline is what settles ask(false) (PR 60 review).
      waiting.pending.delete(from);
    }
  }

  return {
    /** Answer the other windows from now on, and say which comic is open. */
    start() {
      if (channel) return true;
      if (typeof Channel !== 'function') return false;
      try {
        channel = new Channel(OPEN_CHANNEL);
      } catch {
        return false;
      }
      channel.addEventListener('message', onMessage);
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('resume', onWake);
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pageshow', onShow);
      }
      sayHello();
      announce();
      return true;
    },
    announce,
    /**
     * Is that comic open in another window? Asked, and waited for only briefly;
     * a window that stays silent after saying it had this comic counts as a yes.
     *
     * A window that says "not here" is not the answer on its own: the answer is
     * false only when the wait is over and nothing said "it is here" - a window
     * not discovered yet, or an older copy of the app, can still say it inside
     * that wait, and a yes settles the question the moment it comes (PR 60
     * review: a negative used to settle it at once, and the bin went ahead).
     * @param {string} id
     * @returns {Promise<boolean>}
     */
    ask(id) {
      if (!channel || !id) return Promise.resolve(false);
      return new Promise((resolve) => {
        const token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
        /** The windows still to hear from: those that said "not here" leave it. */
        const pending = new Set(peers.keys());
        let timer = 0;
        let done = false;
        /** @param {boolean} answer */
        const finish = (answer) => {
          if (done) return;
          done = true;
          asking.delete(token);
          clearTimeout(timer);
          resolve(answer);
        };
        timer = setTimeout(() => {
          // The windows still silent: the one that last said it had this comic
          // keeps it 'maybe open'; the rest simply did not answer this time.
          // Reaching here is the only way to answer false.
          let answer = false;
          const now = Date.now();
          for (const from of pending) {
            const known = peers.get(from);
            if (!known) continue;
            if (known.lastId === id) answer = true;
            known.unanswered += 1;
            // A window that has been quiet this long and missed two asks is
            // gone (crashed, closed by the system): it must not block the bin.
            if (known.unanswered >= 2 && now - known.lastSeen >= PEER_FORGET_MS) peers.delete(from);
          }
          finish(answer);
        }, timeoutMs);
        asking.set(token, { id, pending, finish });
        channel.postMessage({ type: 'who-has', id, token, from: me });
      });
    },
    /** This window is closing: it has no comic open any more. */
    stop() {
      if (!channel) return;
      announce(null);
      channel.removeEventListener('message', onMessage);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('resume', onWake);
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('pageshow', onShow);
      }
      if (typeof channel.close === 'function') channel.close();
      channel = null;
      peers.clear();
      for (const waiting of [...asking.values()]) waiting.finish(false);
    },
  };
}

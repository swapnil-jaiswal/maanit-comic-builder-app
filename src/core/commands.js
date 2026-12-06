/**
 * Command-based undo shared by every tool.
 *
 * A tool never changes the comic directly. It builds a command and passes it
 * to `stack.execute()`. The canvas view listens with `stack.subscribe()` and
 * redraws from the comic model, so undo works the same for every tool.
 *
 * @typedef {object} Command
 * @property {string} label            Short text for "Undo <label>".
 * @property {() => void} do           Apply the change.
 * @property {() => void} undo         Reverse the change exactly.
 * @property {(next: Command) => boolean} [merge]
 *   Optional. Absorb `next` into this command (for example many small drags
 *   of one object) and return true, so one Ctrl+Z undoes the whole gesture.
 *   It must return false for any command it does not recognise.
 * @property {string} [pageId]    Page the command changes, so the view can redraw only that.
 * @property {string} [objectId]  Object the command changes, if just one.
 *
 * @typedef {object} Change         Passed to subscribers.
 * @property {'execute' | 'undo' | 'redo' | 'clear'} type
 * @property {Command | null} command
 */

export class CommandStack {
  /**
   * @param {{ limit?: number, mergeWindowMs?: number, now?: () => number }} [options]
   *   mergeWindowMs: commands further apart than this never merge, so a
   *   forgotten sealLast() cannot join two separate gestures.
   */
  constructor({ limit = 100, mergeWindowMs = 1500, now = () => Date.now() } = {}) {
    this.limit = limit;
    this.mergeWindowMs = mergeWindowMs;
    this.now = now;
    this.lastRecordAt = -Infinity;
    /** @type {Command[]} */
    this.done = [];
    /** @type {Command[]} */
    this.undone = [];
    /** @type {Set<(stack: CommandStack, change: Change) => void>} */
    this.listeners = new Set();
    /** @type {Command[] | null} */
    this.openGroup = null;
    this.mergeAllowed = true;
  }

  /**
   * Run a command and record it for undo.
   * @param {Command} cmd
   */
  execute(cmd) {
    if (!cmd || typeof cmd.do !== 'function' || typeof cmd.undo !== 'function') {
      throw new TypeError('A command needs do() and undo().');
    }
    cmd.do();
    if (this.openGroup) {
      this.openGroup.push(cmd);
      return;
    }
    this.record(cmd);
  }

  /**
   * Group several commands into one undo step.
   * If `fn` throws, the commands already run are undone and the error is rethrown.
   * A transaction inside another one joins the outer one.
   * @param {string} label
   * @param {() => void} fn
   */
  transaction(label, fn) {
    if (this.openGroup) {
      // Nested: join the outer group, but roll back this part if it throws.
      const outer = this.openGroup;
      const mark = outer.length;
      try {
        fn();
      } catch (e) {
        for (let i = outer.length - 1; i >= mark; i--) outer[i].undo();
        outer.length = mark;
        throw e;
      }
      return;
    }
    const group = [];
    this.openGroup = group;
    try {
      fn();
    } catch (e) {
      for (let i = group.length - 1; i >= 0; i--) group[i].undo();
      throw e;
    } finally {
      this.openGroup = null;
    }
    if (group.length === 0) return;
    // The commands already ran inside fn(), so record the group without running it again.
    // A group that touches one page says so, so the view can redraw just
    // that page; affectsAllPages marks a change such as a character's look.
    const pageIds = new Set(group.map((c) => c.pageId));
    this.record({
      label,
      pageId: pageIds.size === 1 ? group[0].pageId : undefined,
      affectsAllPages: group.some((c) => c.affectsAllPages === true),
      // Only a group that leaves the page picture alone may skip the redraw.
      noRedraw: group.every((c) => c.noRedraw === true),
      do() { for (const c of group) c.do(); },
      undo() { for (let i = group.length - 1; i >= 0; i--) group[i].undo(); },
    });
  }

  /** @param {Command} cmd an already-applied command */
  record(cmd) {
    this.undone = [];
    const last = this.done[this.done.length - 1];
    let merged = false;
    const at = this.now();
    const recent = at - this.lastRecordAt <= this.mergeWindowMs;
    this.lastRecordAt = at;
    if (this.mergeAllowed && recent && last && typeof last.merge === 'function') {
      try {
        merged = last.merge(cmd) === true;
      } catch (e) {
        console.warn('Command merge failed; keeping it as its own step.', e);
      }
    }
    if (merged) {
      this.emit('execute', cmd);
      return;
    }
    this.done.push(cmd);
    if (this.done.length > this.limit) this.done.shift();
    this.mergeAllowed = true;
    this.emit('execute', cmd);
  }

  /** Stop the next command merging into the last one (for example on mouse up). */
  sealLast() {
    this.mergeAllowed = false;
  }

  /** Undo the last step. If its undo() throws, the history is left as it was. */
  undo() {
    const cmd = this.done[this.done.length - 1];
    if (!cmd) return false;
    cmd.undo();
    this.done.pop();
    this.undone.push(cmd);
    this.mergeAllowed = false;
    this.emit('undo', cmd);
    return true;
  }

  /** Redo the last undone step. If its do() throws, the history is left as it was. */
  redo() {
    const cmd = this.undone[this.undone.length - 1];
    if (!cmd) return false;
    cmd.do();
    this.undone.pop();
    this.done.push(cmd);
    this.mergeAllowed = false;
    this.emit('redo', cmd);
    return true;
  }

  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }
  get undoLabel() { return this.done.length ? this.done[this.done.length - 1].label : null; }
  get redoLabel() { return this.undone.length ? this.undone[this.undone.length - 1].label : null; }

  clear() {
    this.done = [];
    this.undone = [];
    this.mergeAllowed = true;
    this.emit('clear', null);
  }

  /**
   * @param {(stack: CommandStack, change: Change) => void} fn
   * @returns {() => void} call to unsubscribe
   */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** @param {Change['type']} type @param {Command | null} command */
  emit(type, command) {
    const change = { type, command };
    for (const fn of this.listeners) fn(this, change);
  }
}

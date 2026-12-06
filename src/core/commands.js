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
 */

export class CommandStack {
  /** @param {{ limit?: number }} [options] */
  constructor({ limit = 100 } = {}) {
    this.limit = limit;
    /** @type {Command[]} */
    this.done = [];
    /** @type {Command[]} */
    this.undone = [];
    /** @type {Set<(stack: CommandStack) => void>} */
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
      fn();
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
    this.record({
      label,
      do() { for (const c of group) c.do(); },
      undo() { for (let i = group.length - 1; i >= 0; i--) group[i].undo(); },
    });
  }

  /** @param {Command} cmd an already-applied command */
  record(cmd) {
    this.undone = [];
    const last = this.done[this.done.length - 1];
    if (this.mergeAllowed && last && typeof last.merge === 'function' && last.merge(cmd)) {
      this.emit();
      return;
    }
    this.done.push(cmd);
    if (this.done.length > this.limit) this.done.shift();
    this.mergeAllowed = true;
    this.emit();
  }

  /** Stop the next command merging into the last one (for example on mouse up). */
  sealLast() {
    this.mergeAllowed = false;
  }

  undo() {
    const cmd = this.done.pop();
    if (!cmd) return false;
    cmd.undo();
    this.undone.push(cmd);
    this.mergeAllowed = false;
    this.emit();
    return true;
  }

  redo() {
    const cmd = this.undone.pop();
    if (!cmd) return false;
    cmd.do();
    this.done.push(cmd);
    this.mergeAllowed = false;
    this.emit();
    return true;
  }

  get canUndo() { return this.done.length > 0; }
  get canRedo() { return this.undone.length > 0; }
  get undoLabel() { return this.done.length ? this.done[this.done.length - 1].label : null; }
  get redoLabel() { return this.undone.length ? this.undone[this.undone.length - 1].label : null; }

  clear() {
    this.done = [];
    this.undone = [];
    this.emit();
  }

  /**
   * @param {(stack: CommandStack) => void} fn
   * @returns {() => void} call to unsubscribe
   */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this);
  }
}

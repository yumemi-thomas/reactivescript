// `rx-tsc --watch` (bin/tsc.js): a check of what the file system's events should have told, for when they do not (2026-12-15).
// `fs.watch` events can be lost — macOS's FSEvents under load, a folder replaced, a watcher's error — and rx-tsc watches by
// events alone where tsc would have polled (a `.d.ts` a `.d.rx` stands in for), so a lost event left a build with stale
// types until the next unrelated edit. Every such watcher registers a check here: one timer for all of them, which runs at
// most `perTick` checks a tick, in turn (a bounded cost however many are watched), and stops when the last is removed (a
// watch closed, a file unwatched), so nothing keeps the process alive or polls for nothing.
const fs = require("node:fs");
const path = require("node:path");

/** One shared timer of checks. `interval` in ms (RX_TSC_POLL_MS), `perTick` the most checks one tick runs. A check that
 *  throws is reported once (`warn`) and kept. Answers `{ add(check) → remove, size, active }`. */
function createFallback({ interval = 1000, perTick = 256, warn = () => {}, timers = { set: setInterval, clear: clearInterval } } = {}) {
  const checks = new Set();
  const failed = new WeakSet();
  let timer = null, queue = [];
  const tick = () => {
    if (!queue.length) queue = [...checks];
    for (let n = 0; n < perTick && queue.length; n++) {
      const c = queue.shift();
      if (!checks.has(c)) { n--; continue; }
      try { c(); } catch (e) { if (!failed.has(c)) { failed.add(c); warn(`a watch check threw: ${String(e?.message ?? e)}`); } }
    }
  };
  return {
    add(check) {
      checks.add(check);
      if (!timer) { timer = timers.set(tick, interval); timer?.unref?.(); }
      return () => {
        checks.delete(check);
        if (!checks.size && timer) { timers.clear(timer); timer = null; queue = []; }
      };
    },
    get size() { return checks.size; },
    get active() { return timer !== null; },
    tick,
  };
}

/** What a file is now, to compare: its modification time and size, or that it is missing. */
function stamp(file) {
  const s = fs.statSync(file, { throwIfNoEntry: false });
  return s ? `${s.mtimeMs}:${s.size}` : "-";
}

/** A folder's names (with `recursive`, its subfolders' too, relative, not under `node_modules` or a dot folder), read a bounded
 *  part at a time: each `scan()` reads folders of the tree, in turn, until `budget` names have been read in that call (a
 *  folder is read whole), and answers the complete set when a round over the tree ends — undefined while a round goes on,
 *  null when the folder is gone. Every name is reached within a round of ⌈names / budget⌉ + folders calls, however many
 *  there are. (2026-12-15) Before, a check listed the first 4000 names in the folders' order on every call and stopped: a
 *  name past them (`zbad.rx` beside 4020 others) was never reached, so a lost event for it was never made up for. */
function createScan(dir, recursive = false, budget = 4000) {
  let queue = null, acc = null;
  return {
    scan() {
      if (!queue) { queue = [""]; acc = new Set(); }
      let read = 0;
      while (queue.length && read < budget) {
        const rel = queue.shift(), d = rel ? path.join(dir, rel) : dir;
        let ents;
        try { ents = fs.readdirSync(d, { withFileTypes: true }); }
        catch { if (!rel) { queue = acc = null; return null; } continue; }   // the folder gone; a subfolder gone since it was queued
        for (const e of ents) {
          const r = rel ? path.join(rel, e.name) : e.name;
          acc.add(r); read++;
          if (recursive && e.isDirectory() && e.name !== "node_modules" && !e.name.startsWith(".")) queue.push(r);
        }
      }
      if (queue.length) return undefined;
      const done = acc; queue = acc = null;
      return done;
    },
  };
}

/** The names in a folder, all of them (`createScan`'s round, made at once): what a folder watcher's events are about. Null
 *  when the folder is gone. */
function listing(dir, recursive = false) {
  const s = createScan(dir, recursive, Infinity).scan();
  return s === undefined ? null : s;
}

/** `fs.watch` as tests make it lose events: RX_TSC_DROP_EVENTS, a pattern of the paths (folder joined with the name) whose
 *  events are never delivered — as FSEvents does under load. Anything else is `realWatch` itself. */
function lossyWatch(realWatch, pattern = process.env.RX_TSC_DROP_EVENTS) {
  if (!pattern) return realWatch;
  const re = new RegExp(pattern);
  return function (target, options, listener) {
    if (typeof options === "function") { listener = options; options = undefined; }
    const dir = path.resolve(String(target));
    const pass = typeof listener !== "function" ? listener : function (event, name) {
      if (re.test(name == null ? dir : path.join(dir, String(name))) || re.test(dir)) return;
      return listener.call(this, event, name);
    };
    return realWatch.call(this, target, options, pass);
  };
}

module.exports = { createFallback, stamp, listing, createScan, lossyWatch };

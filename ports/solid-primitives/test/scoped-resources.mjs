// Browser conditions, isolated process. Observe registrations independently
// of the notes app and exercise teardown during a synchronous scheduler call.
import assert from "node:assert/strict";
import { createRoot, createSignal, flush } from "solid-js";
import { createApp } from "@reactivescript/runtime";
import timer from "@rx-ports/solid-primitives/timer";
import { instance, attach, detach, disconnect } from "../dist/browser/intersection-observer-platform.js";
import { arrange } from "../dist/browser/sortable-platform.js";

const app = createApp({ root: null });
const { createTimer, makeTimer } = timer(app);
const active = new Set();
let serial = 0, ticks = 0;
const schedule = () => { active.add(++serial); return serial; };
const clear = globalThis.clearInterval;
try {
  globalThis.clearInterval = id => assert(active.delete(id), "unexpected or repeated release");
  const stop = makeTimer(() => ++ticks, 100, schedule)();
  assert.equal(active.size, 1);
  stop(); stop();
  assert.equal(active.size, 0);
  const dispose = createRoot(exit => { createTimer(() => ++ticks, 100, schedule); return exit; });
  flush();
  assert.equal(active.size, 1);
  dispose(); flush();
  assert.equal(active.size, 0);
  createRoot(exit => { createTimer(exit, 100, callback => { callback(); return schedule(); }); });
  flush();
  assert.equal(active.size, 0);
} finally { globalThis.clearInterval = clear; }

globalThis.HTMLElement = class {};
globalThis.IntersectionObserver = class {
  targets = new Set();
  observe(el) { this.targets.add(el); }
  unobserve(el) { this.targets.delete(el); }
  disconnect() { this.targets.clear(); }
};
const fixed = new HTMLElement(), a = new HTMLElement(), b = new HTMLElement(), io = instance(() => {}, undefined, [fixed]);
const [current, change] = createSignal(a);
const group = () => createRoot(stop => {
  app.effect(1, () => [current()], ([el]) => { attach(el, io); attach(fixed, io); });
  return stop;
});
const first = group(), second = group();
flush();
const expect = (...targets) => {
  assert.equal(io.targets.size, targets.length);
  for (const el of targets) assert(io.targets.has(el));
};
expect(fixed, a);
first(); flush(); expect(fixed, a);
change(b); flush(); expect(fixed, b);
detach(b, io); attach(b, io);
second(); flush(); expect(fixed, b);
const third = group();
flush(); disconnect(io); attach(b, io);
third(); flush(); expect(b);
disconnect(io); expect();
const original = [2, 1];
assert.deepEqual(arrange(original, true, (a, b) => a - b), [1, 2]);
assert.deepEqual(original, [2, 1]);
console.log("✓ manual, managed and reentrant timers, overlapping targets, aggregate teardown and pure sorting");

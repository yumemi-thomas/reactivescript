// Run in an isolated browser-condition process against the built modules.
import assert from "node:assert/strict";
import { createRoot, createSignal, flush } from "solid-js";
import { MatchField, MatchTag, MatchValue } from "./match.mjs";
import { createIdleTimer } from "./idle.mjs";
import { createTween } from "./tween.mjs";

assert.equal(MatchField, MatchTag);
createRoot(dispose => {
  const [item, setItem] = createSignal({ type: "a", n: 1 });
  let cases = 0, fallbacks = 0;
  const selected = MatchTag({
    get on() { return item(); },
    case: { a: read => { cases++; return () => read().n; } },
    get fallback() { fallbacks++; return "missing"; },
  });
  const label = MatchValue({
    get on() { return item().type; },
    case: { a: () => 0, b: () => false },
    get fallback() { throw Error("falsy results are valid"); },
  });
  const read = selected();
  assert.equal(read(), 1);
  assert.equal(label(), 0);
  setItem({ type: "a", n: 2 });
  flush();
  assert.equal(selected(), read);
  assert.equal(read(), 2);
  assert.deepEqual([cases, fallbacks], [1, 0]);
  setItem({ type: "b" });
  flush();
  assert.equal(selected(), "missing");
  assert.equal(label(), false);
  assert.deepEqual([cases, fallbacks], [1, 1]);
  dispose();
});

function queue() {
  const jobs = new Map();
  let next = 0;
  return {
    schedule(fn) { jobs.set(++next, fn); return next; },
    cancel(id) { jobs.delete(id); },
    count() { return jobs.size; },
    advance(time) {
      assert.equal(jobs.size, 1);
      const [id, run] = jobs.entries().next().value;
      jobs.delete(id);
      run(time);
      flush();
    },
  };
}

const timers = queue(), frames = queue();
const original = new Map();
function replace(name, value) {
  original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, value });
}
try {
  replace("setTimeout", timers.schedule);
  replace("clearTimeout", timers.cancel);
  replace("requestAnimationFrame", frames.schedule);
  replace("cancelAnimationFrame", frames.cancel);
  replace("performance", { now: () => 0 });
  createRoot(dispose => {
    const element = new EventTarget();
    const notices = [];
    const timer = createIdleTimer({
      element, events: ["keydown"], startManually: true,
      onPrompt: () => notices.push("prompt"), onIdle: () => notices.push("idle"),
    });
    timer.start();
    timers.advance();
    assert.equal(timer.isPrompted(), true);
    element.dispatchEvent(new Event("keydown"));
    timers.advance();
    assert.deepEqual(notices, ["prompt", "idle"]);
    assert.equal(timer.isIdle(), true);
    timer.reset();
    flush();
    assert.equal(timer.isIdle(), false);
    timer.stop();
    timer.reset();
    assert.equal(timers.count(), 0);
    timer.start();
    assert.equal(timers.count(), 1);
    dispose();
    assert.equal(timers.count(), 0);
  });
  createRoot(dispose => {
    const [value, set] = createSignal(0);
    const read = createTween(value, { duration: 100 });
    flush();
    assert.equal(frames.count(), 0);
    set(100);
    flush();
    frames.advance(40);
    assert.equal(read(), 40);
    set(20);
    flush();
    frames.advance(50);
    assert.equal(read(), 30);
    frames.advance(100);
    assert.equal(read(), 20);
    assert.equal(frames.count(), 0);
    set(10);
    flush();
    assert.equal(frames.count(), 1);
    dispose();
    assert.equal(frames.count(), 0);
  });
} finally {
  for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
}
console.log("✓ match laziness, idle transitions and tween interruption and cleanup");

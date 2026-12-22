// Synchronous cancellation, overlapping requests and retries on the installed RX port.
import assert from "node:assert/strict";
import { createRoot, createSignal, flush } from "solid-js";
import { createAbortable, makeAbortable, makeRetrying, fromStream, createAggregated } from "./async.mjs";

const timers = new Map();
let serial = 0;
const { setTimeout, clearTimeout } = globalThis;
try {
  globalThis.setTimeout = (callback, ms) => {
    assert.equal(ms, 100);
    timers.set(++serial, callback);
    return serial;
  };
  globalThis.clearTimeout = key => timers.delete(key);
  const [parent, cancel] = makeAbortable();
  parent();
  const [dispose, signal, abort] = createRoot(stop => [stop, ...createAbortable({
    autoAbort: false, timeout: 100, chainTo: parent,
  })]);
  const first = signal(), second = signal();
  assert.equal(first.aborted, false);
  assert.equal(timers.size, 2);
  abort("manual");
  assert.equal(second.reason, "manual");
  assert.equal(first.aborted, false);
  const third = signal();
  const [tick] = timers.values();
  tick();
  assert.equal(first.reason, "timeout");
  assert.equal(third.aborted, false);
  cancel();
  assert.equal(third.reason, "chain abort");
  assert.equal(timers.size, 0);
  const pending = [signal(), signal()];
  dispose();
  assert(pending.every(request => request.aborted), "owner disposal left a live request");
  assert.equal(timers.size, 0);
  assert(signal().aborted, "disposed accessor must not allocate live requests");
  assert.equal(timers.size, 0);
} finally {
  Object.assign(globalThis, { setTimeout, clearTimeout });
}

// A retry belongs to one invocation even when the same generator factory
// services overlapping requests. An earlier success cannot consume its budget.
const attempts = new Map();
const fetcher = makeRetrying(async key => {
  const n = attempts.get(key) ?? 0;
  attempts.set(key, n + 1);
  if (n === 0) throw new Error("retry once");
  return key;
}, { delay: 0, retries: 1 });
const responses = await Promise.all(["a", "b"].map(key => fetcher(key).next()));
assert.deepEqual(responses.map(r => r.value), ["a", "b"]);
assert.deepEqual([...attempts.values()], [2, 2]);

// A split code point should not be corrupted when crossing a byte boundary.
const bytes = new TextEncoder().encode("A🌱");
const body = new ReadableStream({
  start(control) {
    control.enqueue(bytes.slice(0, 3));
    control.enqueue(bytes.slice(3));
    control.close();
  },
});
const reader = fromStream(() => body)();
assert.equal((await reader.next()).value, "A");
assert.equal((await reader.next()).value, "A🌱");
await reader.return();
assert(!body.locked);
console.log("✓ independent retry budgets, request ownership and stream release");

const aggregate = createRoot(dispose => {
  const [read, set] = createSignal(["first"]);
  return { read: createAggregated(read), set, dispose };
});
assert.equal(typeof aggregate.read, "function");
assert.deepEqual(aggregate.read(), ["first"]);
aggregate.set(["second"]);
flush();
assert.deepEqual(aggregate.read(), ["first", "second"]);
aggregate.dispose();
console.log("✓ async adapter preserves a live aggregate accessor");

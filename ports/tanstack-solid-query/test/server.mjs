// Server-side behaviour of the built package (its "node" build): useMutation's
// `mutate` drains on the server as upstream's does (an RX action does not run
// there, SV-2), with the same callback order and failure routing.
// Usage: node test/server.mjs   (after the package is built; Node resolves "node")
import assert from "node:assert/strict";
import { createApp } from "@reactivescript/runtime";
import { createMemo, createRoot, getObserver } from "solid-js";
import make from "@rx-ports/tanstack-solid-query";

assert.equal(typeof window, "undefined");
const api = make(createApp({ request: new Request("http://localhost/") }));
const QueryClient = api.QueryClient();

await createRoot(async dispose => {
  const client = new QueryClient();
  const log = [];
  const ok = api.useMutation(() => ({
    mutationFn: async v => v * 2,
    onMutate: v => log.push(["mutate", v]),
    onSuccess: (data, v) => log.push(["success", data, v]),
    onError: () => log.push(["error"]),
    onSettled: (data, error, v) => log.push(["settled", data, error, v]),
  }), () => client)();
  assert.equal(await ok.mutate(21), 42);
  assert.deepEqual(log, [["mutate", 21], ["success", 42, 21], ["settled", 42, null, 21]]);
  // Server render is pure: no reactive state is written.
  assert.equal(ok.status, "idle");

  log.length = 0;
  const boom = new Error("boom");
  const failing = api.useMutation(() => ({
    mutationFn: async () => { throw boom },
    onSuccess: () => log.push(["success"]),
    onError: (error, v) => log.push(["error", error.message, v]),
    onSettled: (data, error, v) => log.push(["settled", data, error.message, v]),
  }), () => client)();
  await assert.rejects(failing.mutate(1), boom);
  assert.deepEqual(log, [["error", "boom", 1], ["settled", undefined, "boom", 1]]);

  // A success callback's failure fails the mutation, as core's does.
  const callbackFails = api.useMutation(() => ({
    mutationFn: async () => 1,
    onSuccess: () => { throw new Error("callback") },
  }), () => client)();
  await assert.rejects(callbackFails.mutate(), /callback/);

  // MO-10m: the row marks the callbacks `handler`, so none may run in the
  // frame that calls `mutate`, which can be a computation (a server render
  // reading a memo). Each runs from a later microtask, with no observer.
  log.length = 0;
  const scoped = api.useMutation(() => ({
    mutationFn: async v => { log.push(["fn", getObserver() === null]); return v },
    onMutate: () => log.push(["mutate", getObserver() === null]),
    onSuccess: () => log.push(["success", getObserver() === null]),
    onSettled: () => log.push(["settled", getObserver() === null]),
  }), () => client)();
  let pending;
  const inMemo = createMemo(() => { pending = scoped.mutate(3); return log.length });
  assert.equal(inMemo(), 0, "no callback ran inside the computation that called mutate");
  assert.equal(await pending, 3);
  assert.deepEqual(log, [["mutate", true], ["fn", true], ["success", true], ["settled", true]]);
  dispose();
});
console.log("✓ server: mutate drains with upstream's callback order and failure routing, callbacks outside the calling computation");

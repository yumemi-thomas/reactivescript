// Exercise the installed module's server and browser entries with identical inputs.
import assert from "node:assert/strict";
import { createApp } from "@reactivescript/runtime";
import { createRoot, flush } from "solid-js";
import { isServer } from "@solidjs/web";
import make from "@rx-ports/tanstack-solid-query";

const api = make(createApp(isServer ? { request: new Request("http://localhost/") } : { root: null }));
const QueryClient = api.QueryClient();
const client = new QueryClient();
const calls = [];
const failure = new Error("preparation failed");
const { mutation, dispose } = createRoot(dispose => ({
  dispose,
  mutation: api.useMutation(() => ({
    async onMutate(v) {
      await Promise.resolve();
      if (v === 1) throw failure;
      calls.push("ready");
    },
    async mutationFn(v) { calls.push("write"); return v; },
    onSettled() { calls.push("settled"); },
  }), () => client)(),
}));
try {
  flush();
  await assert.rejects(mutation.mutate(1), error => error === failure);
  flush();
  assert.deepEqual(calls, []);
  assert.equal(client.getMutationCache().getAll().length, 0);
  assert.equal(await mutation.mutate(2), 2);
  assert.deepEqual(calls, ["ready", "write", "settled"]);
} finally {
  dispose();
  client.clear();
}
console.log("✓ async onMutate failure aborts before writing and allows retry", isServer ? "server" : "client");

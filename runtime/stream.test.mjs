import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { createComponent, createMemo, Loading, onCleanup } from "solid-js";
import { getRequestEvent, ssrElement } from "@solidjs/web";
import { createApp } from "@reactivescript/runtime/server";

test("an already cancelled request closes without evaluating the view", () => {
  const request = new Request("https://example.org", { signal: AbortSignal.abort() });
  const calls = [];
  createApp({ request }).stream(() => { calls.push("view"); return ""; }, {
    write() { calls.push("write"); }, end() { calls.push("end"); }
  });
  assert.deepEqual(calls, ["end"]);
});

function start(id) {
  const controller = new AbortController();
  const request = new Request("https://example.org/" + id, { signal: controller.signal });
  const shell = Promise.withResolvers(), done = Promise.withResolvers(), data = Promise.withResolvers();
  const state = { controller, request, shell: shell.promise, done: done.promise, resume: data.resolve,
    chunks: [], ends: 0, cleanups: 0, requests: [] };
  createApp({ request, renderId: id, nonce: "test-nonce" }).stream(() => {
    onCleanup(() => state.cleanups++);
    const value = createMemo(async () => {
      state.requests.push(getRequestEvent()?.request);
      await data.promise;
      state.requests.push(getRequestEvent()?.request);
      return "resolved-" + id;
    });
    return createComponent(Loading, { fallback: ssrElement("span", {}, "waiting", true), get children() { return value(); } });
  }, {
    write(s) { state.chunks.push(s); shell.resolve(); },
    end() { state.ends++; done.resolve(); }
  });
  return state;
}

test("cancelling one suspended stream releases its owner and leaves the other request live", { timeout: 3000 }, async () => {
  const a = start("left-"), b = start("right-");
  await Promise.all([a.shell, b.shell]);
  const before = a.chunks.join("");
  assert.match(before, /waiting/);
  a.controller.abort();
  await setImmediate();
  assert.equal(a.cleanups, 1);
  assert.equal(a.ends, 1);
  assert.equal(b.cleanups, 0);
  assert.equal(b.ends, 0);
  a.resume();
  b.resume();
  await b.done;
  await setImmediate();
  assert.equal(getEventListeners(b.request.signal, "abort").length, 0);
  b.controller.abort();
  assert.equal(a.chunks.join(""), before);
  assert.match(before, /pl-left-/);
  const html = b.chunks.join("");
  assert.match(html, /resolved-right-/);
  assert.doesNotMatch(html, /left-/);
  assert.match(html, /<script nonce="test-nonce"/);
  assert.doesNotMatch(html, /<script(?![^>]* nonce="test-nonce")/);
  for (const stream of [a, b]) {
    assert.equal(stream.ends, 1);
    assert.equal(stream.cleanups, 1);
    assert.equal(getEventListeners(stream.request.signal, "abort").length, 0);
    assert.equal(stream.requests.length, 2);
    for (const request of stream.requests) assert.equal(request, stream.request);
  }
});

test("render IDs cannot escape a hydration attribute", () => {
  for (const renderId of ["two words", 'id"', "root>", "line\n", 42]) {
    assert.throws(() => createApp({ renderId }), /renderId/);
  }
});

test("abort between view creation and the first flush closes without writing", async () => {
  const stream = start("early-");
  stream.controller.abort();
  stream.resume();
  await setImmediate();
  assert.deepEqual(stream.chunks, []);
  assert.equal(stream.ends, 1);
  assert.equal(stream.cleanups, 1);
});

test("a failed write releases the owner and detaches the request listener", async () => {
  const request = new Request("https://example.org/");
  const calls = [];
  createApp({ request }).stream(() => {
    onCleanup(() => calls.push("cleanup"));
    return "shell";
  }, {
    write() { calls.push("write"); throw new Error("connection closed"); },
    end() { calls.push("end"); }
  });
  await setImmediate();
  assert.deepEqual(calls, ["write", "cleanup"]);
  assert.equal(getEventListeners(request.signal, "abort").length, 0);
});

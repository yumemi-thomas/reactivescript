// Run in a fresh browser-condition process so the port detects a browser.
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { createRoot, flush } from "solid-js";
import { JSDOM } from "jsdom";
const { window } = new JSDOM("");
Object.assign(globalThis, { window, document: window.document });
const { createFileUploader } = await import("./upload.mjs");
const { sender } = await import("../src/upload-platform.js");

// Deliberately ignore abort. A late sender can still settle its own promise,
// but must never update the next batch or a disposed store.
for (const mode of ["dispose", "replace", "clear", "remove"]) {
  const tasks = [];
  const { api, dispose } = createRoot(dispose => ({
    dispose,
    api: createFileUploader((file, progress, signal) => new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => progress({ loaded: 1 }));
      tasks.push({ resolve, reject, signal, progress });
    })),
  }));
  const old = api.upload([{ name: "old" }, { name: "other" }]);
  flush();
  assert.equal(tasks.length, 2);
  let current;
  if (mode === "dispose") dispose();
  if (mode === "replace") current = api.upload([{ name: "new" }]);
  if (mode === "remove") api.removeFile("old");
  if (mode === "clear") api.clearFiles();
  flush();
  assert(tasks[0].signal.aborted && tasks[1].signal.aborted);
  tasks[0].progress({ loaded: 10 });
  tasks[0].resolve("stale");
  tasks[1].reject(new Error("stale"));
  assert.deepEqual(await old, ["stale", undefined]);
  flush();
  assert.equal(api.files.length, { dispose: 2, clear: 0, replace: 1, remove: 1 }[mode]);
  for (const file of api.files) {
    assert.equal(file.status, "uploading");
    assert.equal(file.progress.loaded, 0);
  }
  if (current) {
    tasks[2].resolve("current");
    await current;
    flush();
    assert.equal(api.files[0].response, "current");
  }
  if (mode !== "dispose") dispose();
}

// A live signal must not retain the transport after any terminal outcome.
let request;
globalThis.XMLHttpRequest = class extends EventTarget {
  upload = new EventTarget();
  status = 200;
  responseText = "true";
  constructor() { super(); request = this; }
  open() {}
  send() {}
  abort() { this.dispatchEvent(new Event("abort")); }
};
const send = sender("/", "file", {}, () => {});
for (const mode of ["load", "error", "abort", "pre-abort"]) {
  const controller = new AbortController();
  request = undefined;
  if (mode === "pre-abort") controller.abort();
  const result = send({ name: "file", file: new Blob() }, () => {}, controller.signal);
  if (mode === "pre-abort") assert.equal(request, undefined);
  else if (mode === "abort") controller.abort();
  else request.dispatchEvent(new Event(mode));
  if (mode === "load") assert.equal(await result, true);
  else await assert.rejects(result, mode === "error" ? /Network error/ : { name: "AbortError" });
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
}
window.close();
console.log("✓ stale uploads, owner disposal and XHR signal cleanup");

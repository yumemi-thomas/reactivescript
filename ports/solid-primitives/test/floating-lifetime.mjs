// Deterministic frame queue so disposal inside update can be checked before the next tick.
import assert from "node:assert/strict";
import { startMakeAutoUpdate } from "../dist/browser/floating-platform.js";
const frames = new Set();
const win = Object.assign(new EventTarget(), {
  requestAnimationFrame(fn) { frames.add(fn); return fn; },
  cancelAnimationFrame(fn) { frames.delete(fn); },
});
let x = 0, calls = 0;
const panel = { ownerDocument: { defaultView: win }, getBoundingClientRect: () => ({ x }) };
const options = { ancestorScroll: false, elementResize: false };
const stop = startMakeAutoUpdate(panel, panel, () => { calls++; stop(); }, { ...options, animationFrame: true });
x++;
for (const tick of [...frames]) { frames.delete(tick); tick(); }
assert.equal(calls, 1);
assert.equal(frames.size, 0, "disposing during update must also stop the frame loop");

const update = () => { calls++; };
const first = startMakeAutoUpdate(panel, panel, update, options);
const second = startMakeAutoUpdate(panel, panel, update, options);
first();
win.dispatchEvent(new Event("resize"));
assert.equal(calls, 2, "the other registration must still be live");
second();
win.dispatchEvent(new Event("resize"));
assert.equal(calls, 2);

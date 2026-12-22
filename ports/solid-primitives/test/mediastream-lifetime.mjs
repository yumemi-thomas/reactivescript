// Exercise compiled RX with controllable browser requests. No media devices
// are opened. A late successful request must release its own tracks.
import assert from "node:assert/strict";
import { createRoot, createSignal, flush } from "solid-js";
import { createStream, createScreen, createAmplitudeStream, createAmplitudeFromStream, createMediaPermissionRequest } from "./mediastream.mjs";

const requests = [];
const request = kind => constraints => new Promise((resolve, reject) => {
  requests.push({ kind, constraints, resolve, reject });
});
Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
  mediaDevices: { getUserMedia: request("camera"), getDisplayMedia: request("screen") },
} });
function media() {
  const tracks = [0, 1].map(() => ({ enabled: true, stops: 0, stop() { this.stops++; } }));
  return { getTracks: () => tracks, stopped: () => tracks.map(t => t.stops) };
}
function mount(setup) {
  const root = createRoot(dispose => ({ dispose, value: setup() }));
  flush();
  return root;
}
async function settle() {
  await new Promise(resolve => setImmediate(resolve));
  flush();
}

for (const [kind, create] of [["camera", createStream], ["screen", createScreen]]) {
  for (const mode of ["stop", "dispose", "replace", "disable"]) {
    const [source, set] = createSignal({ video: true });
    const { dispose, value: [read, controls] } = mount(() => create(source));
    const first = requests.shift();
    assert.equal(first.kind, kind);
    assert.equal(read(), undefined);
    if (mode === "stop") controls.stop();
    if (mode === "dispose") dispose();
    if (mode === "replace") set({ audio: true });
    if (mode === "disable") set(undefined);
    flush();
    const current = media();
    if (mode === "replace") {
      requests.shift().resolve(current);
      await settle();
    }
    const late = media();
    first.resolve(late);
    await settle();
    assert.deepEqual(late.stopped(), [1, 1], kind + " late tracks after " + mode);
    if (mode === "replace") {
      assert.equal(read(), current);
      controls.mute();
      assert(current.getTracks().every(t => !t.enabled));
      controls.mute(false);
      assert(current.getTracks().every(t => t.enabled));
      controls.stop();
      controls.stop();
      flush();
      assert.deepEqual(current.stopped(), [1, 1]);
    }
    if (mode !== "dispose") {
      assert.equal(read(), undefined);
      dispose();
    }
    assert.equal(requests.length, 0);
  }
}

const device = { deviceId: "mic-1", kind: "audioinput" };
const { dispose, value: [read] } = mount(() => createStream(device));
const selected = requests.shift();
assert.deepEqual(selected.constraints, { audio: { deviceId: { exact: "mic-1" } } });
const mic = media();
selected.resolve(mic);
await settle();
assert.equal(read(), mic);
dispose();
assert.deepEqual(mic.stopped(), [1, 1]);

const permission = createMediaPermissionRequest("video");
const transient = media();
const access = requests.shift();
assert.deepEqual(access.constraints, { video: true });
access.resolve(transient);
await permission;
assert.deepEqual(transient.stopped(), [1, 1]);

// The first effect need not have run yet. Stop must not cause a prompt
// afterward. A later source change can still request a fresh stream.
const [input, setInput] = createSignal({ video: true });
const early = createRoot(dispose => ({ dispose, value: createStream(input) }));
early.value[1].stop();
flush();
assert.equal(requests.length, 0, "stopped before first flush");
setInput({ audio: true });
flush();
const next = media();
requests.shift().resolve(next);
await settle();
assert.equal(early.value[0](), next);
early.dispose();
assert.deepEqual(next.stopped(), [1, 1]);

const frames = new Map(), contexts = [];
let serial = 0;
globalThis.requestAnimationFrame = callback => { frames.set(++serial, callback); return serial; };
globalThis.cancelAnimationFrame = id => frames.delete(id);
globalThis.AudioContext = class {
  sources = [];
  closed = 0;
  constructor() { contexts.push(this); }
  createAnalyser() {
    return { frequencyBinCount: 2, getByteFrequencyData: values => values.fill(40) };
  }
  resume() { assert.equal(this.closed, 0); }
  createMediaStreamSource(stream) {
    const node = { stream, connect() {}, releases: 0, disconnect() { this.releases++; } };
    this.sources.push(node);
    return node;
  }
  close() { this.closed++; }
};

const [external, change] = createSignal(media());
const amplitude = mount(() => createAmplitudeFromStream(external));
const audio = contexts.shift();
assert.equal(audio.sources.length, 1);
const [[frameId, frame]] = frames;
frames.delete(frameId);
frame();
await settle();
assert.equal(amplitude.value[0](), 100);
change(undefined);
flush();
assert.equal(audio.sources[0].releases, 1, "disconnect when input disappears");
change(media());
flush();
assert.equal(audio.sources.length, 2);
const [lateFrame] = frames.values();
amplitude.value[1]();
lateFrame();
change(media());
flush();
amplitude.dispose();
assert.equal(audio.closed, 1);
assert.equal(audio.sources.length, 2);
assert.deepEqual(audio.sources.map(s => s.releases), [1, 1]);
assert.equal(frames.size, 0);

const combined = mount(() => createAmplitudeStream({ audio: true }));
const combinedAudio = contexts.shift();
const stream = media();
requests.shift().resolve(stream);
await settle();
assert.equal(combinedAudio.sources.length, 1);
combined.value[1].stop();
combined.dispose();
assert.equal(combinedAudio.closed, 1);
assert.equal(combinedAudio.sources[0].releases, 1);
assert.deepEqual(stream.stopped(), [1, 1]);
assert.equal(frames.size, 0);
console.log("✓ camera, screen, permission and amplitude lifetimes");

// A later enumeration replaces the entire list. Consumer callbacks must see
// fresh arrays and the original browser device objects, not store proxies.
const { createDevices } = await import("./devices.mjs");
const pending = [], listeners = new Set();
Object.assign(navigator.mediaDevices, {
  enumerateDevices: () => new Promise(resolve => pending.push(resolve)),
  addEventListener(name, fn) { assert.equal(name, "devicechange"); listeners.add(fn); },
  removeEventListener(name, fn) { assert.equal(name, "devicechange"); listeners.delete(fn); },
});
const devices = mount(() => createDevices());
const first = [device];
pending.shift()(first);
await settle();
assert.equal(devices.value(), first);
const [refresh] = listeners;
refresh();
refresh();
const [old, fresh] = pending.splice(0);
const available = [...first, { kind: "videoinput", deviceId: "camera" }];
fresh(available);
old([]);
await settle();
assert.equal(devices.value(), available);
assert.equal(devices.value()[0], device);
refresh();
devices.dispose();
assert.equal(listeners.size, 0);
pending.shift()([]);
await settle();
assert.equal(pending.length, 0);
console.log("✓ device snapshots, late enumeration and listener removal");

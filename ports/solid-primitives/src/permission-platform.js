import { onCleanup, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";

export const descriptor = request => typeof request === "string" ? { name: request } : request;

// Install at most one wrapper per MediaDevices. Remove it when the last
// observer leaves, without overwriting a later patch made by the application.
const devices = new WeakMap();
function observeMedia(device, kind, notify) {
  let record = devices.get(device);
  if (!record) {
    const original = device.getUserMedia;
    const listeners = new Map();
    function wrapped(constraints) {
      const interested = [...listeners].filter(([, key]) => constraints?.[key]);
      const result = original.call(this, constraints);
      if (!interested.length) return result;
      function report(state) {
        for (const [fn] of interested) if (listeners.has(fn)) fn(state);
      }
      return result.then(stream => {
        report("granted");
        return stream;
      }, error => {
        if (/not allowed/.test(error.message)) report("denied");
        throw error;
      });
    }
    record = { original, wrapped, listeners };
    devices.set(device, record);
    device.getUserMedia = wrapped;
  }
  record.listeners.set(notify, kind);
  return () => {
    record.listeners.delete(notify);
    if (record.listeners.size) return;
    if (device.getUserMedia === record.wrapped) device.getUserMedia = record.original;
    devices.delete(device);
  };
}

export function query(request, fallback, update) {
  if (isServer || !navigator.permissions?.query) return;
  let closed = false, release;
  const notify = state => runWithOwner(null, () => update(state));
  onCleanup(() => { closed = true; release?.(); });
  navigator.permissions.query(request).then(status => {
    if (closed || !status) return;
    const read = () => notify(status.state);
    status.addEventListener("change", read);
    release = () => status.removeEventListener("change", read);
    read();
  }, error => {
    if (closed) return;
    const kind = fallback(error.name);
    if (kind && navigator.mediaDevices?.getUserMedia) {
      release = observeMedia(navigator.mediaDevices, kind, notify);
      notify("prompt");
    }
  });
}

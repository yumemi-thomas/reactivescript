// A ref can fire without an owner and cannot register onCleanup itself.
// Register once when creating the ref, then retain one stop per attachment.
import { getObserver, getOwner, onCleanup, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";
import { signal } from "./utils-platform.js";

const noop = () => {};
export const observing = () => !!getObserver();
export function ownedRefs(attach, returnStop) {
  if (isServer) return returnStop ? () => noop : noop;
  const pending = new Set();
  if (getOwner()) onCleanup(() => {
    for (const stop of pending) stop();
    pending.clear();
  });
  return el => {
    let detach;
    let finished = false;
    function stop() {
      if (finished) return;
      finished = true;
      pending.delete(stop);
      detach?.();
    }
    detach = runWithOwner(null, () => attach(el, stop));
    if (!finished) pending.add(stop);
    if (returnStop) return stop;
  };
}

// onElementConnect needs observation without owner registration. A synchronous
// connection has already been tested by the ReactiveScript implementation.
export function watch(el, connected, notify) {
  const observer = new ResizeObserver(() => {
    if (!connected(el)) return;
    observer.disconnect();
    runWithOwner(null, notify);
  });
  observer.observe(el);
  return () => observer.disconnect();
}

// Read inside the current computation so Solid reruns it after settlement.
// A value bound in the outer component would subscribe the wrong observer.
export function readOnSettled(pending, ready) {
  return signal(pending, () => ready)[0]();
}

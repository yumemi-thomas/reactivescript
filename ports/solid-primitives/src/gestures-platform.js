import { onCleanup } from "solid-js";

export const now = () => Date.now();
export const hypot = Math.hypot;
export const degrees = ratio => Math.atan(ratio) / (Math.PI / 180);

export function listen(node, down, move, up) {
  const active = new Map();
  const emit = (callback, e) => callback?.([...active.values()], e);
  function start(e) {
    active.set(e.pointerId, e);
    node.setPointerCapture(e.pointerId);
    emit(down, e);
  }
  function update(e) {
    if (!active.has(e.pointerId)) return;
    active.set(e.pointerId, e);
    emit(move, e);
  }
  function end(e) {
    if (active.delete(e.pointerId)) emit(up, e);
  }
  node.addEventListener("pointerdown", start);
  node.addEventListener("pointermove", update);
  node.addEventListener("pointerup", end);
  node.addEventListener("lostpointercapture", end);
  return () => {
    active.clear();
    node.removeEventListener("pointerdown", start);
    node.removeEventListener("pointermove", update);
    node.removeEventListener("pointerup", end);
    node.removeEventListener("lostpointercapture", end);
  };
}

export function attach(initial, down, move, up) {
  let cleanup;
  onCleanup(() => cleanup?.());
  return node => {
    cleanup?.();
    let state = initial, timer;
    const session = {
      node,
      read: () => state,
      write: next => { state = next; },
      cancel: () => { clearTimeout(timer); timer = undefined; },
      after: (ms, callback) => {
        timer = setTimeout(() => { timer = undefined; callback(); }, ms);
      },
    };
    const bind = callback => callback && callback.bind(undefined, session);
    const stop = listen(node, bind(down), bind(move), bind(up));
    cleanup = () => { stop(); session.cancel(); };
  };
}

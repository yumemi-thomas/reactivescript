import { createEffect, createSignal, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

// A browser question: the server answers false.
export const supported = () => !isServer && "vibrate" in navigator;
const noop = () => {};

function timer() {
  let id;
  return ({ pattern, interval }, refresh) => {
    navigator.vibrate(pattern);
    clearInterval(id);
    id = interval === undefined ? undefined : setInterval(() => navigator.vibrate(refresh ? refresh() : pattern), interval);
  };
}

export function manual(schedule) {
  if (!supported()) return [noop, noop];
  const apply = timer();
  return [() => apply(schedule), () => apply({ pattern: 0 })];
}

// The server and a browser without vibration make the same owners a supporting browser makes (the effect takes a
// hydration id), or every later key on a hydrating page misses.
export function observe(read, schedule, refresh) {
  if (!supported()) {
    createEffect(read, noop, { defer: true });
    return { active: () => false, start: noop, stop: noop, supported: false };
  }
  const apply = timer();
  const [active, setActive] = createSignal(false, { ownedWrite: true });
  // A write can still be pending when a source change arrives.
  let running = false;
  function start() {
    apply(schedule(read()), refresh);
    setActive(running = true);
  }
  function stop() {
    apply({ pattern: 0 });
    setActive(running = false);
  }
  createEffect(read, next => { if (running) apply(schedule(next)); }, { defer: true });
  onCleanup(stop);
  return { active, start, stop, supported: true };
}

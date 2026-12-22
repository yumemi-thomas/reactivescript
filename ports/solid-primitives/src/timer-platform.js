import { createSignal, onCleanup, untrack, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";

export const now = () => isServer ? 0 : performance.now();
export const untracked = untrack;
export const isTimeout = schedule => schedule === setTimeout;
export const interval = (run, ms) => setInterval(run, ms);
export const milliseconds = delay => isServer ? false : typeof delay === "function" ? delay() : delay;

// The clock's bookkeeping is synchronous, even when several ticks share a flush.
export function clock() {
  let value = { progress: 0, started: now(), delay: false, done: false, reconcile: false };
  return { read: () => value, write: next => { value = next; } };
}

export function constantTimer(run, timeout, schedule) {
  if (isServer) return () => {};
  let live = true;
  const id = schedule(() => { if (live) runWithOwner(null, run); }, timeout);
  return () => { if (live) { live = false; clearInterval(id); } };
}

export function managedTimer(run, timeout, schedule) {
  if (typeof timeout !== "number") return false;
  if (isServer) return true;
  // The scheduler may synchronously invoke user code that tears down its owner.
  let disposed = false, release;
  onCleanup(() => { disposed = true; release?.(); });
  release = constantTimer(run, timeout, schedule);
  if (disposed) release();
  return true;
}

// A fractional interval needs a one-shot ahead of the regular timer. Keep
// both handles on the same cleanup so a change during either phase cancels it.
export function arm(schedule, delay, first, once, tick) {
  let main, lead, disposed = false;
  const repeat = () => schedule(() => runWithOwner(null, () => tick(false)), delay);
  if (first === null) main = repeat();
  else lead = setTimeout(() => {
    runWithOwner(null, () => tick(true));
    if (!once && !disposed) main = repeat();
  }, first);
  return () => {
    if (disposed) return;
    disposed = true;
    if (lead !== undefined) clearTimeout(lead);
    if (main !== undefined) clearInterval(main);
  };
}

export function derived(sample, options) {
  return createSignal(sample, options)[0];
}

export const finite = Number.isFinite;
export const neverTime = Infinity;
export const readDelay = value => typeof value === "function" ? value() : value;

// This bridge owns the host timeout and optional visibility listener. The
// transition and remaining-time functions are supplied by the .rx module.
export function countdown(run, initial, transition, remaining, options) {
  let state = initial;
  let id;
  const managed = options !== undefined && !isServer;
  const [read, bump] = managed
    ? createSignal(0, { ownedWrite: true })
    : [() => {}, () => {}];
  function send(command, delay = false) {
    if (isServer && command !== "delay") return;
    const next = transition(state, command, now(), delay);
    if (next === state) return;
    if (id !== undefined) clearTimeout(id);
    id = undefined;
    state = next;
    if (!isServer && state.phase === "running" && finite(state.left)) {
      id = setTimeout(() => runWithOwner(null, () => {
        send("fire");
        untrack(run);
      }), state.left);
    }
    bump(n => n + 1);
  }
  const stop = () => send("stop");
  if (managed) {
    onCleanup(stop);
    const sync = () => send(document.visibilityState === "hidden" ? "hide" : "show");
    const watch = options.pauseWhenHidden && typeof document !== "undefined";
    if (watch) {
      document.addEventListener("visibilitychange", sync);
      onCleanup(() => document.removeEventListener("visibilitychange", sync));
    }
    if (options.autoStart !== false) {
      send("start");
      if (watch) sync();
    }
  }
  return {
    start: () => send("start"), pause: () => send("pause"), resume: () => send("resume"),
    stop, clear: stop, reset: () => send("reset"), setDelay: delay => send("delay", delay),
    remaining: () => (read(), remaining(state, now())),
    isActive: () => (read(), state.phase === "running"),
    isPaused: () => (read(), state.phase === "paused"),
  };
}

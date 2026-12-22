import { createEffect, createSignal, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export const absolute = Math.abs, array = Array.isArray, numeric = Number, fromPairs = Object.fromEntries;
export const date = time => new Date(time);
export const isDate = value => Object.prototype.toString.call(value) === "[object Date]";
export const fail = type => { throw new Error("Cannot spring " + type + " values"); };

const internal = { ownedWrite: true };
export function machine(initial, options, rules) {
  const [read, set] = createSignal(initial, internal);
  const [isAnimating, animate] = createSignal(false, internal);
  let before = initial, current = initial, target = initial;
  let request, last, mass = 1, increase = 0;
  const waiting = [];
  const stop = () => {
    if (request != null) cancelAnimationFrame(request);
    request = undefined;
    mass = 1;
    increase = 0;
    animate(false);
    for (const done of waiting.splice(0)) done();
  };
  function step(time) {
    const frame = rules.frame((time - last) * 0.06, mass + increase, options());
    last = time;
    mass = frame.mass;
    const { value, settled } = rules.tick(before, current, target, frame);
    before = current;
    current = value;
    set(value);
    if (settled) stop();
    else request = requestAnimationFrame(step);
  }
  function write(next, params) {
    const snap = rules.immediate(params, options());
    if (!snap && isServer) return new Promise(() => {});
    target = typeof next === "function" ? next(current) : next;
    if (snap) {
      stop();
      current = before = target;
      set(current);
      return Promise.resolve();
    }
    if (params?.soft) {
      mass = 0;
      increase = rules.recovery(params.soft);
    }
    if (request == null) {
      last = performance.now();
      animate(true);
      request = requestAnimationFrame(step);
    }
    return new Promise(done => waiting.push(done));
  }
  return [read, write, { isAnimating }, stop];
}
export function owned([read, set, extras, cleanup]) {
  onCleanup(cleanup);
  return [read, set, extras];
}
export function watch(read, [, write]) {
  if (!isServer) createEffect(read, next => { void write(next); }, { defer: true });
}

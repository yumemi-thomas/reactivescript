import { createSignal, createStore, untrack } from "solid-js";
import { isServer } from "@solidjs/web";

export const { abs: absolute, floor, round } = Math;
export const infinite = Infinity;
export const digits = text => /\d/.test(text);
export const dateOf = init => init instanceof Date ? init : new Date(init);
export const timeOf = init => typeof init === "number" ? init : dateOf(init).getTime();
export const format = (label, value, past) => typeof label === "function" ? label(value, past) : label.replace("{0}", String(value));
export const poll = (interval, difference) => typeof interval === "function" ? interval(difference) : interval;
export function calendar(read) {
  const [date, write] = createSignal(read);
  return [date, input => write(prev => dateOf(typeof input === "function" ? input(prev) : input))];
}
export function clock() {
  const initial = new Date();
  if (isServer) return [() => initial, () => {}];
  const [read, write] = createSignal(initial, { equals: (a, b) => a.getTime() === b.getTime() });
  return [read, () => write(new Date())];
}
export function schedule(delay, run) {
  const id = setInterval(run, delay);
  return () => clearInterval(id);
}
export const store = read => createStore(draft => { Object.assign(draft, read()); }, untrack(read))[0];

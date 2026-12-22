import { createProjection, mapArray, untrack } from "solid-js";

export const missing = x => x == null || Number.isNaN(x);
export const middle = (low, high) => Math.floor((low + high) / 2);
export const resolve = value => typeof value === "function" && value.length === 0 ? value() : value;

// The RX boundary is pure, even when a JS caller supplies a mutable array.
// The historical dirty option is accepted as a hint only.
export const arrange = (items, _dirty, compare) => items.slice().sort(compare);

export function positions(items) {
  const entries = mapArray(items, (value, index) => ({ value, index }));
  return () => untrack(entries);
}
export const projection = (read, key) => createProjection(read, [], { key });

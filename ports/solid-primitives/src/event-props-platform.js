import { createSignal } from "solid-js";

export const signals = names => names.map(() => createSignal());
export function bindEvent(pair, name, prop, [get, set]) {
  Object.defineProperty(pair[0], name, { get, set, enumerable: true });
  pair[1][prop] = set;
  return pair;
}

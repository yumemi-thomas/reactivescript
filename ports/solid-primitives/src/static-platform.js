import { createMemo, onSettled, untrack } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";
import { fields } from "./fields.js";

export const hydrating = () => isServer || !!sharedConfig.hydrating;
export function sourceStore(initial, hydrate, multi) {
  const state = fields(initial);
  function write(key, next) {
    if (multi(key)) {
      const changes = untrack(() => Object.entries(typeof key === "function" ? key(state.value) : key));
      for (const [name, value] of changes) state.update(name, value);
    } else state.update(key, next, true);
    return state.value;
  }
  if (hydrate) onSettled(() => { write(hydrate()); });
  return [state.value, write];
}
export function derived(compute) {
  const output = {}, read = createMemo(compute);
  for (const key of Object.keys(untrack(read))) {
    const get = createMemo(() => read()[key]);
    Object.defineProperty(output, key, { get, enumerable: true });
  }
  return output;
}

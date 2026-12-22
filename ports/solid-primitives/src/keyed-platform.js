import { $TRACK, createMemo, mapArray, untrack } from "solid-js";

export const keys = value => value ? Object.keys(value) : [];
export const list = input => input ? Array.from(input) : [];
export const isFunction = value => typeof value === "function";
export const fallbackOf = props => "fallback" in props ? () => props.fallback : undefined;

// The key may depend on the original index. Attach it to each row before
// handing the row's lifetime and reactive position to Solid's keyed map.
export function keyed(items, tag, render, fallback) {
  return mapArray(() => {
    const values = items() || [];
    void values[$TRACK];
    return untrack(() => values.map(tag));
  }, (row, index) => render(() => row().item, index), { keyed: row => row.key, fallback });
}
export function each(items, render, fallback) {
  return mapArray(items, render, { fallback });
}
export function inputs(key) {
  return Array.isArray(key) ? key.map(read => read()) : isFunction(key) ? key() : key;
}
export function rerun(read, display) {
  let previous;
  return createMemo(() => {
    const next = read();
    const result = untrack(() => display(next, previous));
    previous = next;
    return result;
  }, { equals: false });
}
export const lookup = (value, key) => value?.[key];
export const fromMap = (value, key) => value && value.get(key);

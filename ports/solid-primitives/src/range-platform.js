import { createMemo, createRoot, createSignal, DEV, onCleanup, untrack } from "solid-js";
import { isServer } from "@solidjs/web";

export const int32 = value => value | 0;

function mount(map, value, indexed) {
  return createRoot(dispose => {
    if (!indexed) return { dispose, item: map(value) };
    const [read, set] = createSignal(value, { ownedWrite: true });
    return { dispose, item: map(read), set };
  });
}

// Each row owns one Solid root. Reused roots keep their previous owner and cleanup.
export function roots(mode, read, map, fallback, reuse) {
  let previous, rows = [], items = [];
  const indexed = mode === "index";
  const dispose = row => row?.dispose();
  onCleanup(() => rows.forEach(dispose));
  return () => {
    const range = read();
    if (!range) {
      if (!isServer && DEV) console.warn("Range cannot have a step of 0");
      return items;
    }
    if (mode === "repeat" && previous?.length === range.length) return items;
    return untrack(() => {
      if (!range.length || previous?.length === 0) {
        rows.forEach(dispose);
        rows = [];
        items = [];
      }
      const next = [];
      if (!range.length && fallback) next.push(mount(fallback, undefined, false));
      let value = range.start;
      for (let i = 0; i < range.length; i++, value += range.step) {
        const old = reuse(mode, previous, i, value);
        const row = rows[old];
        if (row) {
          rows[old] = undefined;
          row.set?.(value);
        }
        next.push(row ?? mount(map, value, indexed));
      }
      rows.forEach(dispose);
      rows = next;
      previous = range;
      if (indexed) {
        items.length = rows.length;
        rows.forEach((row, i) => { items[i] = row.item; });
      } else items = rows.map(row => row.item);
      return range.reverse ? items.slice().reverse() : items;
    });
  };
}

// JSX props can supply either children or a render callback.
export function components(repeat, mapRange, indexRange) {
  const render = props => value => typeof props.children === "function" ? props.children(value) : props.children;
  const options = props => "fallback" in props ? { fallback: () => props.fallback } : undefined;
  const accessor = read => typeof read() === "function" ? read() : read;
  const component = factory => props => {
    const [start, to, step] = "to" in props
      ? [() => props.start ?? 0, () => props.to, () => props.step ?? 1]
      : [accessor(() => props[0]), accessor(() => props[1]), accessor(() => props[2] ?? 1)];
    return createMemo(factory(start, to, step, render(props), options(props))());
  };
  return {
    Repeat: props => createMemo(repeat(() => props.times, render(props), options(props))()),
    Range: component(mapRange),
    IndexRange: component(indexRange),
  };
}

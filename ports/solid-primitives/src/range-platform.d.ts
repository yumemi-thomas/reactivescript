type Mode = "number" | "index" | "repeat";
type RangeSpec = { start: number; end: number; step: number; length: number; reverse: boolean };
export function int32(value: number): number;
export function roots<T>(mode: Mode, read: () => RangeSpec | undefined, map: ((n: number) => T) | ((n: () => number) => T),
  fallback: (() => T) | undefined, reuse: (mode: Mode, prev: RangeSpec | undefined, i: number, value: number) => number): () => T[];
export function components(repeat: Function, map: Function, index: Function): Pick<typeof import("./contracts/range/index.js"), "Range" | "IndexRange" | "Repeat">;

import type { createVirtualList, VirtualList } from "./contracts/virtual/index.js";
export function offsets(first: number, end: number, at: (i: number) => number): number[];
export function measurements(changed: (index: number, height: number, prev?: number) => boolean):
  Omit<ReturnType<typeof createVirtualList>[2], "getRowOffset" | "getRowHeight" | "scrollToIndex"> & {
    onScroll(event: Event): void;
    scroll(top: number, el?: Element | null): void;
    height(i: number): number | undefined;
    prefix(length: number, height: (index: number) => number): Float64Array;
    offset(): number;
  };
export function component(factory: Function): typeof VirtualList;

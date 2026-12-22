import type { Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { MaybeAccessor } from "../../utils.js";
export type RowHeight = number | ((index: number) => number);
type RowHeightConfig = {
    rowHeight: RowHeight | Accessor<RowHeight>;
    estimatedRowHeight?: MaybeAccessor<number>;
} | {
    rowHeight?: RowHeight | Accessor<RowHeight>;
    estimatedRowHeight: MaybeAccessor<number>;
};
type VirtualListConfig<T extends readonly any[]> = {
    items: MaybeAccessor<T | undefined | null | false>;
    rootHeight: MaybeAccessor<number>;
    overscanCount?: MaybeAccessor<number>;
} & RowHeightConfig;
type VirtualListState<T extends readonly any[]> = {
    containerHeight: number;
    viewerTop: number;
    visibleItems: T;
    firstIndex: number;
    lastIndex: number | undefined;
    offsets: number[];
};
type VirtualListHelpers = {
    getRowOffset: (index: number) => number;
    getRowHeight: (index: number) => number;
    measureElement: (el: Element | null | undefined, index?: number) => void;
    unmeasureElement: (el: Element | null | undefined) => void;
    resetMeasurements: () => void;
    scrollToIndex: (index: number, scroller?: Element | null) => void;
};
type VirtualListReturn<T extends readonly any[]> = [
    Accessor<VirtualListState<T>>,
    onScroll: (e: Event) => void,
    helpers: VirtualListHelpers
];
export declare function createVirtualList<T extends readonly any[]>({ items, rootHeight, rowHeight, estimatedRowHeight, overscanCount, }: VirtualListConfig<T>): VirtualListReturn<T>;
type VirtualListProps<T extends readonly any[], U extends JSX.Element> = {
    children: (item: Accessor<T[number]>, index: number) => U;
    each: T | undefined | null | false;
    fallback?: JSX.Element;
    class?: string;
    overscanCount?: number;
    rootHeight: number;
} & ({
    rowHeight: RowHeight;
    estimatedRowHeight?: number;
} | {
    rowHeight?: RowHeight;
    estimatedRowHeight: number;
});
export declare function VirtualList<T extends readonly any[], U extends JSX.Element>(props: VirtualListProps<T, U>): JSX.Element;
export {};

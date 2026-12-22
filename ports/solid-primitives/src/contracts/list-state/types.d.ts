import type { Accessor } from "solid-js";
import type { MaybeAccessor } from "../../utils.js";
export type VimKeys = {
    up: string;
    down: string;
    right: string;
    left: string;
};
export type Orientation = "vertical" | "horizontal";
export type TextDirection = "ltr" | "rtl";
export interface ListStateOptions<T> {
    items: MaybeAccessor<T[]>;
    initialActive?: T;
    orientation?: MaybeAccessor<Orientation>;
    loop?: MaybeAccessor<boolean>;
    textDirection?: MaybeAccessor<TextDirection>;
    handleTab?: MaybeAccessor<boolean>;
    vimMode?: MaybeAccessor<boolean>;
    vimKeys?: MaybeAccessor<VimKeys>;
    onActiveChange?: (active: T | undefined) => void;
}
export interface ListStateReturn<T> {
    active: Accessor<T | undefined>;
    setActive: (value: T | undefined) => void;
    onKeyDown: (event: KeyboardEvent) => void;
}
export interface MultiSelectListStateOptions<T> {
    items: MaybeAccessor<T[]>;
    initialCursor?: T;
    initialActive?: T[];
    initialSelected?: T[];
    orientation?: MaybeAccessor<Orientation>;
    loop?: MaybeAccessor<boolean>;
    textDirection?: MaybeAccessor<TextDirection>;
    handleTab?: MaybeAccessor<boolean>;
    vimMode?: MaybeAccessor<boolean>;
    vimKeys?: MaybeAccessor<VimKeys>;
    onCursorChange?: (cursor: T | undefined) => void;
    onActiveChange?: (active: T[]) => void;
    onSelectedChange?: (selected: T[]) => void;
}
export interface MultiSelectListStateReturn<T> {
    cursor: Accessor<T | undefined>;
    setCursor: (value: T | undefined) => void;
    active: Accessor<T[]>;
    setActive: (value: T[]) => void;
    setCursorActive: (item: T | undefined) => void;
    selected: Accessor<T[]>;
    setSelected: (value: T[]) => void;
    toggleSelected: (item: T) => void;
    onKeyDown: (event: KeyboardEvent) => void;
}

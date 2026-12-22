import { type Accessor } from "solid-js";
export type Queue<T> = {
    readonly first: T | undefined;
    readonly last: T | undefined;
    readonly size: number;
    readonly isEmpty: boolean;
    add: (...items: T[]) => void;
    push: (comparator: (a: T, b: T) => number, ...items: T[]) => void;
    remove: () => T | undefined;
    clear: () => void;
};
export type ReactiveQueue<T> = {
    readonly queue: Accessor<T[]>;
    readonly first: Accessor<T | undefined>;
    readonly last: Accessor<T | undefined>;
    readonly size: Accessor<number>;
    readonly isEmpty: Accessor<boolean>;
    add: (...items: T[]) => void;
    push: (comparator: (a: T, b: T) => number, ...items: T[]) => void;
    remove: () => T | undefined;
    clear: () => void;
};
export declare function makeQueue<T>(initialValues?: T[]): Queue<T>;
export declare function createQueue<T>(initialValues?: T[]): ReactiveQueue<T>;

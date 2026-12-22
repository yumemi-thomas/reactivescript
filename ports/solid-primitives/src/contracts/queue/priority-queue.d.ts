import { type ReactiveQueue } from "./queue.js";
type WithAddPush<T> = {
    add: (...items: T[]) => void;
    push: (comparator: (a: T, b: T) => number, ...items: T[]) => void;
};
export declare function makePriorityQueue<T, Q extends WithAddPush<T>>(q: Q, comparator: (a: T, b: T) => number): Q;
export declare function createPriorityQueue<T>(comparator: (a: T, b: T) => number, initialValues?: T[]): ReactiveQueue<T>;
export {};

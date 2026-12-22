import { type Accessor } from "solid-js";
export type Task<T> = () => Promise<T> | T;
export type ReactiveTaskQueue<T> = {
    readonly size: Accessor<number>;
    readonly active: Accessor<boolean>;
    enqueue: (task: Task<T>) => Promise<T>;
    clear: () => void;
};
export type ReactiveConcurrentTaskQueue<T> = {
    readonly size: Accessor<number>;
    readonly active: Accessor<number>;
    enqueue: (task: Task<T>) => Promise<T>;
    clear: () => void;
};
export declare function createTaskQueue<T>(): ReactiveTaskQueue<T>;
export declare function createConcurrentTaskQueue<T>(concurrency: number): ReactiveConcurrentTaskQueue<T>;

import { type Accessor } from "solid-js";
import type { CreateWorkerResult, CreateWorkerPoolResult } from "./types.js";
export type * from "./types.js";
export { createReactiveWorker } from "./reactive-worker.js";
export declare function createWorker<T extends Record<string, Function>>(fns: T, options?: WorkerOptions): CreateWorkerResult<T>;
export declare function createWorkerPool<T extends Record<string, Function>>(concurrency: number | undefined, fns: T, options?: WorkerOptions): CreateWorkerPoolResult<T>;
export declare function createWorkerQuery<T>(fn: () => Promise<T>): Accessor<T | undefined>;

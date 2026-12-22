import type { Scheduled } from "./scheduled.js";
export const server: boolean;
export function arm(run: VoidFunction, wait: number | undefined, idle: boolean): VoidFunction;
export function cell<T>(initial: T): { read(): T; write(next: T): void };
export function callable<A extends unknown[]>(run: (args: A) => void, clear: VoidFunction): Scheduled<A>;
export function invalidation(schedule: (callback: VoidFunction) => VoidFunction, retain: (count: number) => boolean): () => boolean;
export function deferred<T>(input: () => T, trigger: Scheduled<[(value: T) => void, T]>, options: object,
  decide: (open: boolean, same: boolean) => { reset: boolean; schedule: boolean; limit?: number; pending: boolean; publish: boolean }): () => T;
export function invoke<A extends unknown[]>(callback: (...args: A) => void, args: A): void;
export function closingTimer<A extends unknown[]>(schedule: Function, finish: (args: A) => void, wait: number | undefined, trailing: boolean): Scheduled<[A?]> | undefined;

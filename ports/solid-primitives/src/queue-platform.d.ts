import type { Queue } from "./contracts/queue/index.js";
import type { Setter } from "solid-js";
export function plain<T>(first: () => T | undefined, last: () => T | undefined, size: () => number, empty: () => boolean,
  add: Queue<T>["add"], push: Queue<T>["push"], remove: Queue<T>["remove"], clear: Queue<T>["clear"]): Queue<T>;
export function sorted<T>(items: T[], compare: (a: T, b: T) => number): T[];
export function take<T>(set: Setter<T[]>, update: (items: T[]) => T[]): T | undefined;
export { makePriorityQueue } from "./contracts/queue/index.js";
export function invalidLimit(message: string): never;
export function job<T>(task: () => T | Promise<T>): { promise: Promise<T>; start(done: VoidFunction): void; cancel(message: string): void };

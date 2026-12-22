export { isPending, onSettled, NotReadyError } from "solid-js";
export { makeSSE } from "./contracts/sse/index.js";
import type { SSEReadyStateValue, makeSSEAsyncIterable } from "./contracts/sse/index.js";
export const unlimited: number;
export function stateOf(event: Event): SSEReadyStateValue;
export function delay(run: VoidFunction, ms: number): VoidFunction;
export function watchUrl(read: () => string, start: (url: string) => void, stop: VoidFunction): void;
export function channel<T>(initial: T | undefined, message: string): {
  read(): T; send(value: T): void; fail(event: unknown): void; clear(): void;
};
export function iterable(decode: Function): typeof makeSSEAsyncIterable;
export function consume<T>(stream: AsyncIterable<T>, send: (value: T) => void, fail: (e: unknown) => void): VoidFunction;

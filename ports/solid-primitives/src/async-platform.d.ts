import type { AbortableOptions, AbortableReturn, Aggregate } from "./async.js";
import type { MemoOptions } from "solid-js";
export function array(input: unknown): boolean;
export function ending(raw: string): string;
export function stream<A extends unknown[], T>(fetcher: (...args: A) => unknown, complete?: (raw: string) => string): (...args: A) => AsyncGenerator<T, void, unknown>;
export function control(options: AbortableOptions | undefined, owned: boolean, replace: (auto: boolean | undefined, aborted: boolean) => boolean, ignored: (name: string) => boolean): AbortableReturn;
export function retrying<T>(fetcher: (previous?: T) => PromiseLike<T> | AsyncIterable<T> | T, delay: number, retries: number, again: (attempt: number, limit: number) => boolean): (previous?: T) => AsyncGenerator<T, void, unknown>;
export function aggregate<R,I>(read: () => R, initial: I | undefined, options: MemoOptions<Aggregate<R,I>> | undefined, collect: (previous: any, current: R) => Aggregate<R,I>): () => Aggregate<R,I>;

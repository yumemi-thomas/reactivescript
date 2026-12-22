import type { Until, UntilAll, RetryOptions } from "./promise.js";
export type Read<T> = () => T;
type Winner<T> = T extends readonly (infer U)[] ? Awaited<U> : Awaited<T>;
export function timeout(ms: number, fail?: boolean, reason?: unknown): Promise<void>;
export function race<T>(input: T, ms: number, fail: true, reason?: unknown): Promise<Winner<T>>;
export function race<T>(input: T, ms: number, fail?: boolean, reason?: unknown): Promise<Winner<T> | undefined>;
type Select = (items: unknown[]) => unknown;
export function waitFor(mode: "one", select: Select): <T>(input: Read<T>) => Until<T>;
export function waitFor(mode: "any", select: Select): <T>(input: readonly Read<T>[]) => Until<T>;
export function waitFor(mode: "all", select: Select): <T>(input: readonly Read<T>[]) => UntilAll<T>;
export function retryWith(attempts: (n: number) => number, again: (i: number, count: number) => boolean):
  <T>(work: () => Promise<T>, options?: RetryOptions) => Promise<T>;
export function countdown(read: Read<unknown>, remaining: number, reached: (n: number) => boolean): Read<boolean>;

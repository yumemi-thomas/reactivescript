import type { JSX } from "@solidjs/web";
type MaybeList<T> = readonly T[] | null | false | undefined;
export function keys(input: object | false | null | undefined): string[];
export function list<T>(input: Iterable<T> | false | null | undefined): T[];
export function isFunction(value: unknown): value is (...args: any[]) => any;
export function fallbackOf(props: { fallback?: JSX.Element }): undefined | (() => JSX.Element);
export function keyed<T, U, K>(
  items: () => MaybeList<T>, tag: (item: T, index: number) => { item: T, key: K },
  render: (item: () => T, index: () => number) => U, fallback?: () => U,
): () => U[];
export function each<T, U>(
  items: () => readonly T[], render: (item: T, index: () => number) => U, fallback?: () => U,
): () => U[];
export function inputs(key: unknown): any;
export function rerun<T, U>(read: () => T, display: (value: T, previous: T | undefined) => U): () => U;
export function lookup<T>(value: Record<string, T> | ArrayLike<T> | null | false | undefined, key: string): T;
export function fromMap<K, V>(value: Map<K, V> | null | false | undefined, key: K): V;

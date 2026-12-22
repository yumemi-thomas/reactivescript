import type { Refreshable, Store } from "solid-js";
export function missing(x: unknown): boolean;
export function middle(low: number, high: number): number;
export function resolve<T>(input: T | (() => T)): T;
export function arrange<T>(items: T[], dirty: boolean, compare: (left: T, right: T) => number): T[];
export type Entry<T> = { value: T; index: () => number };
export function positions<T>(items: () => T[]): () => Entry<T>[];
export function projection<T extends object>(read: () => T[], key: string | ((item: T) => unknown)): Refreshable<Store<T[]>>;

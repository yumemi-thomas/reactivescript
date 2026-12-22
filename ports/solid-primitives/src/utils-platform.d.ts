import type { Signal, SignalOptions } from "solid-js";
export const server: boolean;
export const development: boolean;
export function instance(value: unknown, ctor: abstract new (...args: any) => any): boolean;
export function array(value: unknown): value is any[];
export const identical: typeof Object.is;
export function pairs<T extends object>(object: T): [keyof T, T[keyof T]][];
export function objectKeys<T extends object>(object: T): (keyof T)[];
export function decode<T>(raw: string): T;
export function numeric(value: string): number;
export function accessor<T>(value: T): () => T extends () => infer U ? U : T;
export function invoke<T>(fn: T, args: unknown[]): T extends (...args: any[]) => infer U ? U : T;
export function chainOf<A extends any[]>(callbacks: Iterable<((...args: A) => any) | undefined>, reverse: boolean): (...args: A) => void;
export function guard<T>(fn: (value: string) => T, fallback?: T): (value: string) => T | undefined;
export function shared<T>(key: string, factory: () => T): T;
export function hostOf(element: HTMLElement): HTMLElement | null;
export function generator(): () => string;
export function cleanup(fn: VoidFunction): VoidFunction;
export function stack<A, B, C, D>(): {
  clear(): void; execute(a: A, b: B, c: C, d: D): void;
  push(...callbacks: ((a: A, b: B, c: C, d: D) => void)[]): void;
};
export function coalesce<A extends any[]>(fn: (...args: A) => void): (...args: A) => void;
export function frame(fn: VoidFunction, count: number): void;
export function deferred<S, T>(read: () => S, fn: (input: S, last: S, previous: T | undefined) => T, initial?: T):
  (previous?: T) => T | undefined;
export function writable<T>(value: T, options?: SignalOptions<T>): Signal<T>;
export function hydrating(): boolean;
export function signal<T>(initial: T, update: (() => T) | undefined, options?: SignalOptions<T>): Signal<T>;

type Breakpoints = Record<string, string>;
export type Matches<T extends Breakpoints> = {
  readonly [K in keyof T]: K extends "key" ? never : boolean;
} & { readonly key: keyof T | undefined };
export type BreakpointOptions<T extends Breakpoints> = {
  watchChange?: boolean;
  fallbackState?: { [K in keyof T]: boolean };
  mediaFeature?: string;
};
export type Query = { token: string; query: string };
export function pairs(points: Breakpoints): [string, string][];
export function record(points: [string, string][]): Breakpoints;
export function width(x: string): number;
export function listen(query: string | MediaQueryList, change: (event: MediaQueryListEvent) => void): VoidFunction;
export function match(query: string, initial: boolean, shared: boolean): () => boolean;
export function matchAll<T extends Breakpoints>(
  points: T, queries: Query[], defaults: BreakpointOptions<T>["fallbackState"], watch: boolean,
  select: (matches: Record<string, boolean>, available: boolean, last: string | undefined) => string | undefined,
): Matches<T>;

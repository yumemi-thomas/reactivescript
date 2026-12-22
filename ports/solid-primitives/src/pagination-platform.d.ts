import type { Setter } from "solid-js";
import type { JSX } from "@solidjs/web";
export function access<T>(value: T | (() => T)): T;
export function show(value: boolean | ((page: number, count: number) => boolean) | undefined,
  page: number, count: number): boolean | undefined;
export function numeric(value: number | string): value is number;
export function range(size: number): number[];
export function half(size: number): number;
type Button = {
  "aria-current"?: "page"; "aria-label"?: string; disabled?: boolean; inert?: boolean;
  onClick?: JSX.EventHandlerUnion<HTMLButtonElement, MouseEvent>;
  onKeyUp?: JSX.EventHandlerUnion<HTMLButtonElement, KeyboardEvent>;
  children: JSX.Element; readonly page?: number;
};
export type Controls = { current(): number; setPage: Setter<number>; button(token: string | number): Button };
export function buttons<T extends { pages: number }>(initial: number, options: () => T,
  clamp: (page: number, count: number) => number, describe: (token: string | number, page: number, options: T) => object,
  command: (key: string, page: number, target: number, pages: number) => number | undefined,
): Controls;
export const defaultCount: number;
export type Page<T> = { content(): T[]; fetching(): boolean; error(): unknown; retry(): void };
export function scrolling<T>(
  fetcher: (page: number) => Promise<T[]>, initial: number, keys: (count: number, revision: number) => string[],
  settled: (page: number, length: number, count: number) => string,
  advance: (intersecting: boolean, end: boolean, last: Page<T> | undefined) => boolean,
): [() => Page<T>[], (element: Element) => void | VoidFunction,
  { pageCount(): number; setPageCount: Setter<number>; end(): boolean; reset(): void }];

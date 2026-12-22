import type { Signal, Store, StoreSetter } from "solid-js";

export type SyncStore<O = undefined> = {
  getItem(key: string, options?: O): string | null;
  setItem(key: string, value: string, options?: O): void;
  removeItem(key: string, options?: O): void;
  [key: string]: any;
};
export type AsyncStore<O = undefined> = {
  getItem(key: string, options?: O): Promise<string | null>;
  setItem(key: string, value: string, options?: O): Promise<unknown>;
  removeItem(key: string, options?: O): Promise<void>;
  [key: string]: any;
};
export type SyncData = {
  key: string; newValue: string | null | undefined; timeStamp: number; url?: string;
};
export type SyncAPI = [
  (subscriber: (data: SyncData) => void) => void | VoidFunction,
  (key: string, value: string | null | undefined) => void,
];
export type Pair = Signal<any> | [Store<any>, StoreSetter<any>];
export type Initial = Promise<string | null> | string | null;
export type Cookie = {
  getRequestHeaders?: () => Headers;
  getResponseHeaders?: () => Headers;
  domain?: string; path?: string; expires?: Date | number | string;
  secure?: boolean; httpOnly?: boolean; maxAge?: number; sameSite?: "None" | "Lax" | "Strict";
};
export function array(x: unknown): x is any[];
export function own(x: object, key: string): boolean;
export function pairs(x: object): [string, any][];
export function object(pairs: readonly (readonly [string, any])[]): Record<string, any>;
export function plain(value: unknown): value is Record<string, any>;
export function dateText(value: unknown): string;
export function clearable<S extends object>(storage: S): S & { clear(): void };
export function configurable<S extends object>(storage: S, methods: string[]): S & { withOptions(options: object): S };
export function fromObject(data: Record<string, string>): SyncStore & { clear(): void };
export function storageGroup<S extends (AsyncStore | SyncStore)[]>(
  storages: S, choose: (value: unknown) => boolean, max: (lengths: (number | undefined)[]) => number,
): Extract<S[number], AsyncStore> extends never ? SyncStore : AsyncStore;
export function cookies(serialize: (options?: Cookie) => string): SyncStore<Cookie>;
export function seed<T>(initial: T): Signal<T>;
export function managed<T>(pair: [...Signal<T>, Initial, VoidFunction]):
  { current: () => T; set: Signal<T>[1]; dispose: VoidFunction };
export function channel(kind: string, target: Window | BroadcastChannel | WebSocket | undefined, warn: boolean | undefined,
  url: string | undefined, valid: (input: any) => boolean): SyncAPI;
export function syncGroup(channels: SyncAPI[]): SyncAPI;
export function persisted<S extends Pair>(pair: S, options: object, policy: object): [...S, Initial, VoidFunction];

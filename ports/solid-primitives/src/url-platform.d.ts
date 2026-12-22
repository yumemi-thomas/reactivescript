import type { createLocationState, LocationFallbackInit, LocationState, SearchParamsRecord, URLSetter } from "./contracts/url/index.js";
export type API = typeof import("./contracts/url/index.js");
export function historyScope(listen: Function, cleanup: Function, fields: Function): {
  initial(fallback?: LocationFallbackInit): LocationState;
  listen(listener: VoidFunction): void;
  setLocationFallback: API["setLocationFallback"];
  updateLocation: API["updateLocation"];
};
export function shared<T>(root: Function, make: Function, ...args: unknown[]): () => T;
export function locationFor(useShared: boolean, shared: Function, make: Function): ReturnType<typeof createLocationState>;
export function paramStore(read: () => Record<string, string | string[]>): SearchParamsRecord;
export function params(search?: string): URLSearchParams;
export function pairs(search: string | URLSearchParams, append: Function): Record<string, string | string[]>;
export function urlInstance(url: string | URL, base?: string | URL): URL;
export function currentURL(): URL;
export function assign(url: URL, key: string, value: string): void;
export function untracked(set: URLSetter): URLSetter;
export function classes(trigger: Function, record: Function): Pick<API, "ReactiveURL" | "ReactiveSearchParams" | "createSearchParams" | "createURL">;
export { instantiate as startCreateSearchParams, instantiate as startCreateURL } from "./instantiate.js";

export function constructors(changes: (had: boolean, before: unknown, after: unknown, deleting: boolean) => {
  key: boolean; value: boolean; entries: boolean
}): { strong: MapConstructor; weak: WeakMapConstructor };
export function callable<K,V>(ctor: MapConstructor, entries?: [K,V][]): (() => [K,V][]) & Map<K,V>;
export function weak<K extends object,V>(ctor: WeakMapConstructor, entries?: [K,V][]): WeakMap<K,V>;

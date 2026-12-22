export type Write<T extends object> = { (change: Partial<T> | ((previous: T) => Partial<T>)): T; <K extends keyof T>(key: K, value: T[K] | ((previous: T[K]) => T[K])): T; };
export function hydrating(): boolean;
export function sourceStore<T extends object>(initial: T, hydrate: (() => T) | undefined, multi: (key: unknown) => boolean): [T, Write<T>];
export function derived<T extends object>(compute: (previous: T | undefined) => T): T;

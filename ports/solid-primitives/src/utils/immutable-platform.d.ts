export function set<T, K extends PropertyKey, V>(copy: T, key: K, value: V): T & Record<K, V>;
export function mutate<T>(copy: T, write: (value: T) => void): T;
export function spliced<T>(copy: T[], start: number, count: number, items: T[]): T[];
export function present<T extends object>(obj: T, key: keyof T): boolean;
export function fields<T extends object>(value: T): (keyof T)[];
export function from(entries: unknown[]): any;
export function array(value: unknown): value is any[];
export function callable(value: unknown): value is (...args: any[]) => any;
export function pow(base: number, exponent: number): number;

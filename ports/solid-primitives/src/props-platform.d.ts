export const traps: ProxyHandler<{ get: (key: PropertyKey) => any; has: (key: PropertyKey) => boolean; keys: () => string[] }>;
export function view<T>(get: (key: PropertyKey) => any, has: (key: keyof T) => boolean, keys: () => PropertyKey[]): T;
export function merged(sources: object[]): any;
export function memo<T>(compute: () => T): () => T;
export function dictionary(keys?: PropertyKey[]): Record<PropertyKey, any>;
export function bind(callback: Function, arg: unknown): Function;
export function enumerableKeys(obj: object): string[];
export function trailingName(text: string): string;
export function stripHyphens(name: string): string;

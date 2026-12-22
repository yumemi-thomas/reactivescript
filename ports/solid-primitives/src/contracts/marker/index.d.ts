import { type Accessor } from "solid-js";
export declare function makeSearchRegex(search: string): RegExp;
export declare function createMarker<T>(mapMatch: (match: Accessor<string>) => T, options?: {
    cacheSize?: number;
}): (string: string, regex: RegExp) => (string | T)[];

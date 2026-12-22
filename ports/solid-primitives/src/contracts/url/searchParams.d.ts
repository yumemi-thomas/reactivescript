import { createSingletonRoot } from "../../rootless.js";
import { type Store } from "solid-js";
import type { SetterValue } from "./common.js";
export type SearchParamsRecord = Store<Record<string, string | string[]>>;
export type SearchParamsSetter = {
    (record: SetterValue<SearchParamsRecord>): void;
    (name: string, value?: SetterValue<string | string[] | undefined>): void;
};
export type ReactiveSearchParamsInit = string | string[][] | Record<string, string> | URLSearchParams | ReactiveSearchParams;
export declare function getSearchParamsRecord(searchParams: URLSearchParams | string): Record<string, string | string[]>;
export declare function createLocationSearchParams(options?: {
    useSharedState?: boolean;
}): [
    state: SearchParamsRecord,
    setters: {
        push: SearchParamsSetter;
        replace: SearchParamsSetter;
        navigate: SearchParamsSetter;
    }
];
export declare const useSharedLocationSearchParams: ReturnType<typeof createSingletonRoot<ReturnType<typeof createLocationSearchParams>>>;
export declare function createSearchParams(init?: ReactiveSearchParamsInit): ReactiveSearchParams;
export declare class ReactiveSearchParams extends URLSearchParams {
    #private;
    constructor(init: ReactiveSearchParamsInit, onChange?: VoidFunction);
    append(name: string, value: string): void;
    delete(name: string): void;
    set(name: string, value: string): void;
    sort(): void;
    get(name: string): string | null;
    getAll(name: string): string[];
    has(name: string): boolean;
    toString(): string;
    keys(): ReturnType<URLSearchParams["keys"]>;
    entries(): ReturnType<URLSearchParams["entries"]>;
    values(): ReturnType<URLSearchParams["values"]>;
    forEach(callbackfn: (value: string, key: string, parent: URLSearchParams) => void): void;
    [Symbol.iterator](): ReturnType<URLSearchParams["entries"]>;
}

import { type Accessor, type Element } from "solid-js";
export type Maybe<T> = T | void | null | undefined | false;
export declare function List<T extends readonly any[], U extends Element>(props: {
    each: T | undefined | null | false;
    fallback?: Element;
    keyed?: true;
    recycle?: false;
    children: (item: T[number], index: Accessor<number>) => U;
}): Element;
export declare function List<T extends readonly any[], U extends Element>(props: {
    each: T | undefined | null | false;
    fallback?: Element;
    keyed?: true;
    recycle: true;
    children: (item: Accessor<T[number]>, index: Accessor<number>) => U;
}): Element;
export declare function List<T extends readonly any[], U extends Element>(props: {
    each: T | undefined | null | false;
    fallback?: Element;
    keyed: false;
    recycle?: boolean;
    children: (item: Accessor<T[number]>, index: number) => U;
}): Element;
export declare function List<T extends readonly any[], U extends Element>(props: {
    each: T | undefined | null | false;
    fallback?: Element;
    keyed: (item: T[number]) => any;
    recycle?: boolean;
    children: (item: Accessor<T[number]>, index: Accessor<number>) => U;
}): Element;
export declare function listArray<Item, MappedItem>(list: Accessor<Maybe<readonly Item[]>>, map: (value: Item, index: Accessor<number>) => MappedItem, options?: {
    keyed?: true;
    recycle?: false;
    fallback?: Accessor<any>;
    name?: string;
}): Accessor<MappedItem[]>;
export declare function listArray<Item, MappedItem>(list: Accessor<Maybe<readonly Item[]>>, map: (value: Accessor<Item>, index: Accessor<number>) => MappedItem, options?: {
    keyed?: true;
    recycle: true;
    fallback?: Accessor<any>;
    name?: string;
}): Accessor<MappedItem[]>;
export declare function listArray<Item, MappedItem>(list: Accessor<Maybe<readonly Item[]>>, map: (value: Accessor<Item>, index: number) => MappedItem, options: {
    keyed: false;
    recycle?: boolean;
    fallback?: Accessor<any>;
    name?: string;
}): Accessor<MappedItem[]>;
export declare function listArray<Item, MappedItem>(list: Accessor<Maybe<readonly Item[]>>, map: (value: Accessor<Item>, index: Accessor<number>) => MappedItem, options: {
    keyed: (item: Item) => any;
    recycle?: boolean;
    fallback?: Accessor<any>;
    name?: string;
}): Accessor<MappedItem[]>;

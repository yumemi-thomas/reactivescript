import { type Accessor } from "solid-js";
import { type JSX } from "@solidjs/web";
export type Ref<T> = T | ((el: T) => void) | undefined;
export interface RefProps<T> {
    ref?: Ref<T>;
}
export declare function mergeRefs<T>(...refs: Ref<T>[]): (el: T) => void;
export declare const defaultElementPredicate: (item: JSX.Element | Element) => item is Element;
export declare function getResolvedElements<T extends object>(value: JSX.Element, predicate: (item: JSX.Element | T) => item is T): T | T[] | null;
export type ResolveChildrenReturn<T extends object> = Accessor<T | T[] | null> & {
    toArray: () => T[];
};
export declare function resolveElements(fn: Accessor<JSX.Element>): ResolveChildrenReturn<Element>;
export declare function resolveElements<T extends object & JSX.Element>(fn: Accessor<JSX.Element>, predicate: (item: JSX.Element) => item is T, serverPredicate?: (item: JSX.Element) => item is T): ResolveChildrenReturn<T>;
export declare function resolveElements<T extends object>(fn: Accessor<JSX.Element>, predicate: (item: JSX.Element | T) => item is T, serverPredicate?: (item: JSX.Element | T) => item is T): ResolveChildrenReturn<T>;
export declare function getFirstChild<T extends object>(value: JSX.Element, predicate: (item: JSX.Element | T) => item is T): T | null;
export declare function resolveFirst(fn: Accessor<JSX.Element>): Accessor<Element | null>;
export declare function resolveFirst<T extends object & JSX.Element>(fn: Accessor<JSX.Element>, predicate: (item: JSX.Element) => item is T, serverPredicate?: (item: JSX.Element) => item is T): Accessor<T | null>;
export declare function resolveFirst<T extends object>(fn: Accessor<JSX.Element>, predicate: (item: JSX.Element | T) => item is T, serverPredicate?: (item: JSX.Element | T) => item is T): Accessor<T | null>;
export declare function Refs(props: {
    ref: Ref<Element[]>;
    children: JSX.Element;
}): JSX.Element;
export declare function Ref(props: {
    ref: Ref<Element | undefined>;
    children: JSX.Element;
}): JSX.Element;

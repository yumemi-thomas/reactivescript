import { type Accessor, type MemoOptions } from "solid-js";
import { type MaybeAccessor, type AnyObject, type Values, type AnyFunction } from "../../utils.js";
type ReactiveSource = [] | any[] | AnyObject;
export type DestructureOptions<T extends ReactiveSource> = MemoOptions<Values<T>> & {
    memo?: boolean;
    lazy?: boolean;
    deep?: boolean;
};
export type Spread<T extends ReactiveSource> = {
    readonly [K in keyof T]: Accessor<T[K]>;
};
export type DeepSpread<T extends ReactiveSource> = {
    readonly [K in keyof T]: T[K] extends ReactiveSource ? T[K] extends AnyFunction ? Accessor<T[K]> : DeepSpread<T[K]> : Accessor<T[K]>;
};
export type Destructure<T extends ReactiveSource> = {
    readonly [K in keyof T]-?: Accessor<T[K]>;
};
export type DeepDestructure<T extends ReactiveSource> = {
    readonly [K in keyof T]-?: T[K] extends ReactiveSource ? T[K] extends AnyFunction ? Accessor<T[K]> : DeepDestructure<T[K]> : Accessor<T[K]>;
};
export declare function destructure<T extends ReactiveSource, O extends DestructureOptions<T>>(source: MaybeAccessor<T>, options?: O): O extends {
    lazy: true;
    deep: true;
} ? DeepDestructure<T> : O["lazy"] extends true ? Destructure<T> : O["deep"] extends true ? DeepSpread<T> : Spread<T>;
export {};

export type { ReactiveSource };

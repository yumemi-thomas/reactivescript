import type { MaybeAccessor, MaybeAccessorValue } from "../../utils.js";
import type { Accessor } from "solid-js";
export type RangeProps = {
    start?: number;
    to: number;
    step?: number;
} | [start: MaybeAccessor<number>, to: MaybeAccessor<number>, step?: MaybeAccessor<number>];
export declare const abs: typeof Math.abs;
export declare const sign: typeof Math.sign;
export declare const min: typeof Math.min;
export declare const ceil: typeof Math.ceil;
export declare const floor: typeof Math.floor;
export declare const accessor: <T extends MaybeAccessor<unknown>>(a: Accessor<T>) => Accessor<MaybeAccessorValue<T>>;
export declare const toFunction: <T, A extends [] | any[]>(a: Accessor<T | ((...args: A) => T)>) => (...args: A) => any;

import { type Accessor } from "solid-js";
import { type JSX } from "@solidjs/web";
import { type RangeProps } from "./common.js";
export declare function indexRange<T>(getStart: Accessor<number>, getTo: Accessor<number>, getStep: Accessor<number>, mapFn: (n: Accessor<number>) => T, options?: {
    fallback?: Accessor<T>;
}): Accessor<T[]>;
export declare function IndexRange<T>(props: RangeProps & {
    fallback?: T;
    children: ((number: Accessor<number>) => T) | T;
}): JSX.Element;

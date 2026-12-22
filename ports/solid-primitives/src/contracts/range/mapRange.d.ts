import { type Accessor } from "solid-js";
import { type JSX } from "@solidjs/web";
import { type RangeProps } from "./common.js";
export declare function mapRange<T>(getStart: Accessor<number>, getTo: Accessor<number>, getStep: Accessor<number>, mapFn: (n: number) => T, options?: {
    fallback?: Accessor<T>;
}): Accessor<T[]>;
export declare function Range<T>(props: RangeProps & {
    fallback?: T;
    children: ((number: number) => T) | T;
}): JSX.Element;

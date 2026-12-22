import { type Accessor } from "solid-js";
import { type JSX } from "@solidjs/web";
export declare function repeat<T>(times: Accessor<number>, mapFn: (i: number) => T, options?: {
    fallback?: Accessor<T>;
}): Accessor<T[]>;
export declare function Repeat<T>(props: {
    times: number;
    fallback?: T;
    children: ((index: number) => T) | T;
}): JSX.Element;

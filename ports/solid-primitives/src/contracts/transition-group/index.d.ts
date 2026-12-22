import { type Accessor } from "solid-js";
import type { ListTransitionOptions, SwitchTransitionOptions } from "./types.js";
export type * from "./types.js";
export declare function createSwitchTransition<T>(source: Accessor<T>, options: SwitchTransitionOptions<NonNullable<T>>): Accessor<NonNullable<T>[]>;
export declare function createListTransition<T extends object>(source: Accessor<readonly T[]>, options: ListTransitionOptions<T>): Accessor<T[]>;

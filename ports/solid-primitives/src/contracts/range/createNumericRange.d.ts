import type { Accessor } from "solid-js";
import type { MaybeAccessor } from "../../utils.js";
export declare function createNumericRange(startOrTo: MaybeAccessor<number>, to?: MaybeAccessor<number>, step?: MaybeAccessor<number>): Accessor<number[]>;

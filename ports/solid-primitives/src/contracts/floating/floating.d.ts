import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
import { type AutoUpdateOptions } from "./autoUpdate.js";
import type { Boundary, FlipOptions, MiddlewareData, OffsetOptions, Placement, ReferenceElement, RootBoundary, ShiftOptions, SizeOptions, Strategy } from "./types.js";
export type FloatingStyles = {
    position: Strategy;
    top: string;
    left: string;
    transform?: string;
};
export type CreateFloatingOptions = {
    reference: MaybeAccessor<ReferenceElement | null | undefined>;
    floating: MaybeAccessor<HTMLElement | null | undefined>;
    placement?: MaybeAccessor<Placement | undefined>;
    strategy?: MaybeAccessor<Strategy | undefined>;
    rtl?: MaybeAccessor<boolean | undefined>;
    offset?: MaybeAccessor<OffsetOptions | undefined>;
    flip?: MaybeAccessor<boolean | FlipOptions | undefined>;
    shift?: MaybeAccessor<boolean | ShiftOptions | undefined>;
    size?: MaybeAccessor<SizeOptions | undefined>;
    arrow?: MaybeAccessor<{
        element: MaybeAccessor<Element | null | undefined>;
        padding?: number;
    } | undefined>;
    boundary?: MaybeAccessor<Boundary | undefined>;
    rootBoundary?: MaybeAccessor<RootBoundary | undefined>;
    transform?: MaybeAccessor<boolean | undefined>;
    whileElementsMounted?: (reference: ReferenceElement, floating: HTMLElement, update: () => void) => VoidFunction | void;
    autoUpdate?: MaybeAccessor<boolean | AutoUpdateOptions | undefined>;
};
export type FloatingReturn = {
    x: Accessor<number>;
    y: Accessor<number>;
    placement: Accessor<Placement>;
    strategy: Accessor<Strategy>;
    middlewareData: Accessor<MiddlewareData | undefined>;
    isPositioned: Accessor<boolean>;
    styles: Accessor<FloatingStyles>;
    update: () => void;
};
export declare function createFloating(options: CreateFloatingOptions): FloatingReturn;

import { type FalsyValue } from "../../utils.js";
import { type Accessor } from "solid-js";
export type Bounds = {
    top: number;
    left: number;
    bottom: number;
    right: number;
    width: number;
    height: number;
};
export type NullableBounds = Record<keyof Bounds, number | null>;
export type UpdateGuard = <Args extends unknown[]>(update: (...args: Args) => void) => (...args: Args) => void;
export type Options = {
    trackScroll?: boolean | UpdateGuard;
    trackMutation?: boolean | UpdateGuard;
    trackResize?: boolean | UpdateGuard;
};
export declare function getElementBounds(element: Element): Bounds;
export declare function getElementBounds(element: Element | FalsyValue): NullableBounds;
export declare function createElementBounds(target: Accessor<Element | FalsyValue> | Element, { trackMutation, trackResize, trackScroll }?: Options): Readonly<NullableBounds>;

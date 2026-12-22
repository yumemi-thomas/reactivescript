import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
type ScrollAxis = "block" | "inline" | "x" | "y";
export type ViewAnimationOptions = Omit<KeyframeAnimationOptions, "timeline"> & {
    subject?: Element;
    axis?: ScrollAxis;
    inset?: string | string[];
    rangeStart?: string;
    rangeEnd?: string;
};
export declare function makeViewAnimation(el: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: ViewAnimationOptions): Animation;
export declare function createViewAnimation(target: Accessor<Element | null | undefined>, keyframes: MaybeAccessor<Keyframe[] | PropertyIndexedKeyframes | null>, options?: MaybeAccessor<ViewAnimationOptions>): Accessor<Animation | undefined>;
export {};

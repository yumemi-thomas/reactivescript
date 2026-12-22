import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
type ScrollAxis = "block" | "inline" | "x" | "y";
export type ScrollAnimationOptions = Omit<KeyframeAnimationOptions, "timeline"> & {
    source?: Element;
    axis?: ScrollAxis;
};
export declare function makeScrollAnimation(el: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: ScrollAnimationOptions): Animation;
export declare function createScrollAnimation(target: Accessor<Element | null | undefined>, keyframes: MaybeAccessor<Keyframe[] | PropertyIndexedKeyframes | null>, options?: MaybeAccessor<ScrollAnimationOptions>): Accessor<Animation | undefined>;
export {};

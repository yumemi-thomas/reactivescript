import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
export declare function makeAnimate(el: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: KeyframeAnimationOptions): Animation;
export declare function createAnimate(target: Accessor<Element | null | undefined>, keyframes: MaybeAccessor<Keyframe[] | PropertyIndexedKeyframes | null>, options?: MaybeAccessor<KeyframeAnimationOptions>): Accessor<Animation | undefined>;

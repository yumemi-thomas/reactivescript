import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
export type PresenceAnimationOptions = {
    enter: Keyframe[] | PropertyIndexedKeyframes | null;
    exit?: Keyframe[] | PropertyIndexedKeyframes | null;
    enterOptions?: KeyframeAnimationOptions;
    exitOptions?: KeyframeAnimationOptions;
    initialEnter?: boolean;
};
export declare function createPresenceAnimation(target: Accessor<HTMLElement | null | undefined>, show: MaybeAccessor<boolean>, options: PresenceAnimationOptions): {
    isMounted: Accessor<boolean>;
};

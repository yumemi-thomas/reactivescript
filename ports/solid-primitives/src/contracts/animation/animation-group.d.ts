import { type Accessor } from "solid-js";
export type AnimationGroupControls = {
    play: () => void;
    pause: () => void;
    cancel: () => void;
    reverse: () => void;
    finish: () => void;
};
export declare function makeAnimationGroup(animations: (Animation | null | undefined)[]): AnimationGroupControls;
export declare function createAnimationGroup(animations: Accessor<(Animation | null | undefined)[]>): AnimationGroupControls;

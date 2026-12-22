import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
export type MotionPathOptions = KeyframeAnimationOptions & {
    rotate?: string;
    anchor?: string;
};
export declare function makeMotionPath(el: HTMLElement, path: string, options?: MotionPathOptions): Animation;
export declare function createMotionPath(target: Accessor<HTMLElement | null | undefined>, path: MaybeAccessor<string>, options?: MaybeAccessor<MotionPathOptions>): Accessor<Animation | undefined>;

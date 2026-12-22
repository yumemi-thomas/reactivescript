import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
export type StaggerOptions = KeyframeAnimationOptions & {
    stagger?: number;
};
export declare function makeStagger(els: Element[], keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: StaggerOptions): Animation[];
export declare function createStagger(targets: Accessor<(Element | null | undefined)[]>, keyframes: MaybeAccessor<Keyframe[] | PropertyIndexedKeyframes | null>, options?: MaybeAccessor<StaggerOptions>): Accessor<Animation[]>;

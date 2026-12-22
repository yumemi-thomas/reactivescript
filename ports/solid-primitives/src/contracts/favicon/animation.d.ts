import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
import type { FaviconOptions } from "./link.js";
export type FaviconAnimationOptions = {
    interval?: number;
    autoplay?: boolean;
    loop?: boolean;
} & FaviconOptions;
export type FaviconAnimationController = {
    readonly href: string;
    readonly frame: number;
    readonly playing: boolean;
    play: () => void;
    pause: () => void;
    dispose: () => void;
};
export declare function makeFaviconAnimation(frames: readonly string[], options?: FaviconAnimationOptions): FaviconAnimationController;
export declare function createFaviconAnimation(frames: MaybeAccessor<readonly string[]>, options?: FaviconAnimationOptions): {
    frame: Accessor<number>;
    playing: Accessor<boolean>;
    play: () => void;
    pause: () => void;
};

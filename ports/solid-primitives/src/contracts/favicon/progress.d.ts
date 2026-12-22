import type { Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
import type { FaviconController, FaviconOptions } from "./link.js";
export type FaviconProgressOptions = {
    trackColor?: string;
    color?: string;
    thickness?: number;
} & FaviconOptions;
export declare function makeFaviconProgress(href: string, progress: number | undefined, options?: FaviconProgressOptions): FaviconController;
export declare function createFaviconProgress(href: MaybeAccessor<string>, progress: MaybeAccessor<number | undefined>, options?: FaviconProgressOptions): Accessor<string>;

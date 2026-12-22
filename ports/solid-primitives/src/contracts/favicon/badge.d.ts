import type { Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
import type { FaviconController, FaviconOptions } from "./link.js";
export type FaviconBadgeValue = number | string | boolean | undefined;
export type FaviconBadgePosition = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type FaviconBadgeOptions = {
    color?: string;
    textColor?: string;
    position?: FaviconBadgePosition;
    max?: number;
    scale?: number;
} & FaviconOptions;
export declare function makeFaviconBadge(href: string, value: FaviconBadgeValue, options?: FaviconBadgeOptions): FaviconController;
export declare function createFaviconBadge(href: MaybeAccessor<string>, value: MaybeAccessor<FaviconBadgeValue>, options?: FaviconBadgeOptions): Accessor<string>;

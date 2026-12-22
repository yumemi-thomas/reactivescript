import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
import { type FaviconController, type FaviconOptions } from "./link.js";
export type FaviconColorScheme = "light" | "dark";
export type FaviconSchemeIcons = {
    light: string;
    dark: string;
};
export type FaviconSchemeController = FaviconController & {
    readonly scheme: FaviconColorScheme;
};
export declare function makeFaviconScheme(icons: FaviconSchemeIcons, options?: FaviconOptions): FaviconSchemeController;
export declare function createFaviconScheme(icons: MaybeAccessor<FaviconSchemeIcons>, options?: FaviconOptions): {
    href: Accessor<string>;
    scheme: Accessor<FaviconColorScheme>;
};

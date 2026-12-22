import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
import { type FaviconController, type FaviconOptions } from "./link.js";
export declare function makeFavicon(href: string, options?: FaviconOptions): FaviconController;
export declare function createFavicon(href: MaybeAccessor<string>, options?: FaviconOptions): Accessor<string>;

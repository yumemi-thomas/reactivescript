import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
import type { FaviconController, FaviconOptions } from "./link.js";
export declare function loadImage(src: string): Promise<HTMLImageElement>;
export declare function drawBaseIcon(href: string): Promise<{
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    size: number;
} | undefined>;
export declare function guardAsyncRender(favicon: FaviconController, render: Promise<string>): FaviconController;
export declare function createCanvasFavicon<Value, Options extends FaviconOptions>(href: MaybeAccessor<string>, value: MaybeAccessor<Value>, options: Options, render: (href: string, value: Value, options: Options) => Promise<string>): Accessor<string>;

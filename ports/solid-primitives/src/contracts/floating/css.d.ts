import type { MiddlewareData } from "./types.js";
export declare function getSizeCssVars(data: Pick<MiddlewareData, "availableWidth" | "availableHeight" | "transformOrigin">): Record<"--available-width" | "--available-height" | "--transform-origin", string>;
export declare function applySizeCssVars(element: HTMLElement, data: Pick<MiddlewareData, "availableWidth" | "availableHeight" | "transformOrigin">): void;

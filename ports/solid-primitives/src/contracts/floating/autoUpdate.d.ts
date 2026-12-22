import type { ReferenceElement } from "./types.js";
export type AutoUpdateOptions = {
    ancestorScroll?: boolean;
    ancestorResize?: boolean;
    elementResize?: boolean;
    animationFrame?: boolean;
};
export declare function makeAutoUpdate(reference: ReferenceElement, floating: HTMLElement, update: () => void, options?: AutoUpdateOptions): VoidFunction;
export declare const autoUpdate: typeof makeAutoUpdate;

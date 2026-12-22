import type { CreateDroppableOptions, CreateNativeDroppableOptions, DroppableReturn, MakeDroppableOptions, MakeNativeDroppableOptions, NativeDroppableReturn } from "./types.js";
export declare function makeDroppable(el: HTMLElement, options?: MakeDroppableOptions): VoidFunction;
export declare function createDroppable<T = unknown>(id: string | number, data?: T, options?: CreateDroppableOptions): DroppableReturn<T>;
export declare function makeNativeDroppable(el: HTMLElement, options?: MakeNativeDroppableOptions): VoidFunction;
export declare function createNativeDroppable(options?: CreateNativeDroppableOptions): NativeDroppableReturn;

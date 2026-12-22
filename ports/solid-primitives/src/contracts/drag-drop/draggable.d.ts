import type { CreateDraggableOptions, DraggableReturn, MakeDraggableOptions } from "./types.js";
export declare function makeDraggable<T = unknown>(el: HTMLElement, options?: MakeDraggableOptions<T>): VoidFunction;
export declare function createDraggable<T = unknown>(id: string | number, data?: T, options?: CreateDraggableOptions): DraggableReturn<T>;

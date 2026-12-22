import type { SortableReturn } from "./types.js";
export declare function arrayMove<T>(array: readonly T[], from: number, to: number): T[];
export declare function createSortable<T = unknown>(id: string | number, data?: T): SortableReturn<T>;

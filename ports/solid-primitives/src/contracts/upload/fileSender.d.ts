import type { SendFunction } from "./types.js";
export type FileSenderOptions = {
    fieldName?: string;
    headers?: Record<string, string>;
};
export declare function fileSender(url: string, options?: FileSenderOptions): SendFunction;

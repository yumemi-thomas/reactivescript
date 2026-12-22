import type { Dropzone, DropzoneOptions } from "./types.js";
declare function createDropzone<T extends HTMLElement = HTMLElement>(options?: DropzoneOptions): Dropzone<T>;
declare function dropzone<T extends HTMLElement = HTMLElement>(options?: DropzoneOptions): Dropzone<T>["ref"] & Omit<Dropzone<T>, "ref">;
export { createDropzone, dropzone };

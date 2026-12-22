import { type FilePickerOptions, type UploadFile } from "./types.js";
export declare function createInputComponent({ multiple, accept, }: FilePickerOptions): HTMLInputElement;
export declare function transformFiles(files: FileList | null): UploadFile[];

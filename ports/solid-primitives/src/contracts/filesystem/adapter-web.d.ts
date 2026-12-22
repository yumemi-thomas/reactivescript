import type { AsyncFileSystemAdapter } from "./types.js";
export declare const makeWebAccessFileSystem: (options?: DirectoryPickerOptions | {
    webkitEntry: FileSystemDirectoryHandle;
} | undefined) => Promise<AsyncFileSystemAdapter | null>;
export interface DirectoryPickerOptions {
    id?: string;
    mode?: "read" | "readwrite";
    startIn?: FileSystemHandle | "desktop" | "documents" | "downloads" | "music" | "pictures" | "videos";
}

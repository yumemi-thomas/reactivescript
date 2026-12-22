import type { SyncFileSystemAdapter } from "./types.js";
export type ObjectFileSystem = {
    [id: string]: string | ObjectFileSystem;
};
export type ObjectFileSystemItem = ObjectFileSystem | string | undefined;
export declare const makeVirtualFileSystem: (initial?: ObjectFileSystem, storage?: Storage, key?: string) => SyncFileSystemAdapter;

import type { SyncFileSystemAdapter, AsyncFileSystemAdapter } from "./types.js";
export declare const makeNoFileSystem: () => SyncFileSystemAdapter;
export declare const makeNoAsyncFileSystem: () => AsyncFileSystemAdapter;

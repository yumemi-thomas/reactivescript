import type { AsyncFileSystem, SyncFileSystem, FileSystemAdapter } from "./types.js";
export declare const getParentDir: (path: string) => string;
export declare const getItemName: (path: string) => string | undefined;
export declare const limitPath: (basePath: string) => (path: string) => string;
export declare const toPromise: <T>(command: () => T | undefined) => Promise<T>;
export declare const rsync: (fs1: SyncFileSystem | AsyncFileSystem | FileSystemAdapter, src: string, fs2: SyncFileSystem | AsyncFileSystem | FileSystemAdapter, dest: string) => Promise<void>;

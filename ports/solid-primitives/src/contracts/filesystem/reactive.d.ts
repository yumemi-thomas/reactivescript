import type { SyncFileSystem, AsyncFileSystem, SyncFileSystemAdapter, AsyncFileSystemAdapter, Watcher } from "./types.js";
export declare const createSyncFileSystem: (adapter: SyncFileSystemAdapter, watcher?: Watcher) => SyncFileSystem;
export declare const createAsyncFileSystem: (adapter: AsyncFileSystemAdapter, watcher?: Watcher) => AsyncFileSystem;
export declare function createFileSystem(fs: SyncFileSystemAdapter, watcher?: Watcher): SyncFileSystem;
export declare function createFileSystem(fs: AsyncFileSystemAdapter, watcher?: Watcher): AsyncFileSystem;
export declare function createFileSystem(fs: Promise<AsyncFileSystemAdapter>, watcher?: Watcher): Promise<AsyncFileSystem>;

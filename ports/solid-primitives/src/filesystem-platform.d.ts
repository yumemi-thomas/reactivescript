export function connect(bindings: object): Omit<typeof import("./contracts/filesystem/index.js"), "getItemName" | "getParentDir" | "limitPath" | "rsync" | "createAsyncFileSystem" | "createFileSystem" | "createSyncFileSystem" | "makeVirtualFileSystem" | "makeNoFileSystem" | "makeNoAsyncFileSystem">;

export { instantiate as startMakeChokidarWatcher } from "./instantiate.js";
import type { Watcher, createFileSystem } from "./contracts/filesystem/index.js";
export function cache<T>(load: (path: string) => T | Promise<T>, async: boolean): {
  read(path: string, force?: true): T | undefined;
  keys(): string[];
  update(path: string, value: T | ((prev: T | undefined) => T)): void;
  refresh(path: string, create?: boolean): void;
  drop(path: string): void;
};
export function subscribe(watcher: Watcher | undefined, listener: Parameters<Watcher>[0]): void;
export type Move<T> = (from: string, to: string) => T;
export function recursiveMove<T>(run: (move: Move<T>, from: string, to: string) => T): Move<T>;
export function invalidMove(message: string): never;
export function selectFactory(sync: Function, async: Function): typeof createFileSystem;
import type { ObjectFileSystem, ObjectFileSystemItem, SyncFileSystemAdapter } from "./contracts/filesystem/index.js";
export function virtualTree(initial: ObjectFileSystem | undefined, storage: Storage | undefined, key: string): {
  root(): ObjectFileSystem;
  save(): void;
  asMap(fs: SyncFileSystemAdapter, parent: (path: string) => string): Map<string, string>;
};
export function child(dir: ObjectFileSystem, name: string): ObjectFileSystemItem;
export function put<T extends string | ObjectFileSystem>(dir: ObjectFileSystem, name: string, data: T): T;
export function erase(dir: ObjectFileSystem, name: string): void;
export function names(dir: ObjectFileSystem): string[];
export function resolved<T = void>(value?: T): Promise<T>;
import type { rsync, toPromise } from "./contracts/filesystem/index.js";
export function recursiveCopy(run: (copy: typeof rsync, ...args: Parameters<typeof rsync>) => Promise<void>): typeof rsync;
export function readEntry<T>(fs: object, read: () => T | Promise<T> | undefined, wait: typeof toPromise): Promise<T>;

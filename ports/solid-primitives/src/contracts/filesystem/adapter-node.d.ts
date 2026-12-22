import type { AsyncFileSystemAdapter } from "./types.js";
export declare const makeNodeFileSystem: ((basePath?: string) => Promise<AsyncFileSystemAdapter>) | (() => Promise<null>);

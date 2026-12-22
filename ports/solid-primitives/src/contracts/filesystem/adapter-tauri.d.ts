import type { FsDirOptions } from "@tauri-apps/api/fs";
import type { AsyncFileSystemAdapter } from "./types.js";
export declare const makeTauriFileSystem: (options?: FsDirOptions) => AsyncFileSystemAdapter | null;

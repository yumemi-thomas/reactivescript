import type { UploadFile, UploadProgress } from "@solid-primitives/upload"
export declare function fakeSend(file: UploadFile, onProgress: (p: UploadProgress) => void, signal: AbortSignal): Promise<unknown>
export declare function dropTwo(el: HTMLElement): void

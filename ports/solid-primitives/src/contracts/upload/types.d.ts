import { type Accessor, type Setter } from "solid-js";
export type UploadFile = {
    source: string;
    name: string;
    size: number;
    file: File;
};
export type FilePickerOptions = {
    accept?: string;
    multiple?: boolean;
};
export type UserCallback = (files: UploadFile[]) => void | Promise<void>;
export type DragEventCallback = (event: DragEvent) => void | Promise<void>;
export interface FilePicker {
    files: Accessor<UploadFile[]>;
    error: Accessor<unknown>;
    isLoading: Accessor<boolean>;
    selectFiles: (callback?: (files: UploadFile[]) => void | Promise<void>) => void;
    removeFile: (fileName: string) => void;
    clearFiles: () => void;
}
export type FileUploaderDirective = {
    userCallback: (files: UploadFile[]) => void | Promise<void>;
    setFiles: Setter<UploadFile[]>;
    onError?: (error: unknown) => void;
};
export interface Dropzone<T extends HTMLElement = HTMLElement> {
    ref: (el: T) => void;
    files: Accessor<UploadFile[]>;
    error: Accessor<unknown>;
    isLoading: Accessor<boolean>;
    isDragging: Accessor<boolean>;
    removeFile: (fileName: string) => void;
    clearFiles: () => void;
}
export interface DropzoneOptions {
    onDrop?: UserCallback;
    onDragEnter?: DragEventCallback;
    onDragLeave?: DragEventCallback;
    onDragOver?: DragEventCallback;
}
export type UploadStatus = "idle" | "uploading" | "success" | "error" | "aborted";
export type UploadProgress = {
    loaded: number;
    total: number;
    percentage: number;
};
export type SendFunction = (file: UploadFile, onProgress: (progress: UploadProgress) => void, signal: AbortSignal) => Promise<unknown>;
export type FileUploadEntry = {
    file: UploadFile;
    progress: UploadProgress;
    status: UploadStatus;
    error: unknown;
    response: unknown;
};
export interface FileUploader {
    upload: (files: UploadFile[]) => Promise<unknown[]>;
    files: readonly FileUploadEntry[];
    progress: Accessor<UploadProgress>;
    status: Accessor<UploadStatus>;
    abort: () => void;
    removeFile: (fileName: string) => void;
    clearFiles: () => void;
}

import { type MaybeAccessor } from "../../utils.js";
import { type Accessor } from "solid-js";
export type ClipboardSetter = (data: string | ClipboardItem[]) => Promise<void>;
export type NewClipboardItem = (type: string, data: string | Blob | PromiseLike<string | Blob>) => ClipboardItem;
export type HighlightModifier = (el: any) => void;
export type Highlighter = (start?: number, end?: number) => HighlightModifier;
export type CopyToClipboardOptions = {
    value?: any;
    setter?: ClipboardSetter;
    highlight?: HighlightModifier;
};
export type ClipboardResourceItem = {
    readonly type: string;
    readonly text: string | undefined;
    readonly blob: Blob;
};
export declare const writeClipboard: ClipboardSetter;
export declare function readClipboard(): Promise<ClipboardItem[]>;
export declare const makeClipboard: () => [writeClipboard: ClipboardSetter, readClipboard: () => Promise<ClipboardItems | undefined>, newClipboardItem: NewClipboardItem];
export declare const createClipboard: (data?: Accessor<string | ClipboardItem[]>, deferInitial?: boolean) => [clipboardItems: Accessor<ClipboardResourceItem[]>, refetch: VoidFunction, write: ClipboardSetter];
export declare const copyToClipboard: (options?: MaybeAccessor<CopyToClipboardOptions>) => ((el: HTMLElement) => void);
export type CopyStatus = "idle" | "copied" | "error";
export type CreateCopyToClipboardOptions = {
    resetAfter?: number;
    onCopied?: (data: string | ClipboardItem[]) => void;
    onError?: (error: unknown) => void;
};
export type CopyToClipboardReturn = {
    copy: (data: string | ClipboardItem[]) => Promise<boolean>;
    status: Accessor<CopyStatus>;
    copied: Accessor<boolean>;
    error: Accessor<unknown>;
    reset: VoidFunction;
};
export declare function createCopyToClipboard(options?: CreateCopyToClipboardOptions): CopyToClipboardReturn;
export declare const newClipboardItem: NewClipboardItem;
export declare const newItem: NewClipboardItem;
export declare const element: Highlighter;
export declare const input: Highlighter;

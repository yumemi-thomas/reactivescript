import type { Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
export declare const SSEReadyState: {
    readonly CONNECTING: 0;
    readonly OPEN: 1;
    readonly CLOSED: 2;
};
export type SSEReadyStateValue = (typeof SSEReadyState)[keyof typeof SSEReadyState];
export type SSEOptions = {
    withCredentials?: boolean;
    onOpen?: (event: Event) => void;
    onMessage?: (event: MessageEvent) => void;
    onError?: (event: Event) => void;
    events?: Record<string, (event: MessageEvent) => void>;
};
export type SSEReconnectOptions = {
    retries?: number;
    delay?: number;
};
export type SSESourceHandle = EventTarget & {
    readonly readyState: number;
    close(): void;
};
export type SSESourceFn = (url: string, options: SSEOptions) => [source: SSESourceHandle, cleanup: VoidFunction];
export type CreateSSEOptions<T> = SSEOptions & {
    initialValue?: T;
    transform?: (raw: string) => T;
    reconnect?: boolean | SSEReconnectOptions;
    source?: SSESourceFn;
};
export type SSEReturn<T> = {
    source: Accessor<SSESourceHandle | undefined>;
    data: Accessor<T>;
    readyState: Accessor<SSEReadyStateValue>;
    close: VoidFunction;
    reconnect: VoidFunction;
};
export declare const makeSSE: (url: string | URL, options?: SSEOptions) => [source: EventSource, cleanup: VoidFunction];
export declare const createSSE: <T = string>(url: MaybeAccessor<string>, options?: CreateSSEOptions<T>) => SSEReturn<T>;
export type CreateSSEStreamOptions<T> = SSEOptions & {
    transform?: (raw: string) => T;
    source?: SSESourceFn;
};
export declare const makeSSEAsyncIterable: <T = string>(url: string | URL, options?: CreateSSEStreamOptions<T>) => AsyncIterable<T>;
export declare const createSSEStream: <T = string>(url: MaybeAccessor<string>, options?: CreateSSEStreamOptions<T>) => Accessor<T>;

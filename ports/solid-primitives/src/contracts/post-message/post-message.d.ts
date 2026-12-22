import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
export type PostMessageTarget = Window | HTMLIFrameElement | MessagePort;
export type PostMessageListener<T> = (data: T, event: MessageEvent) => void;
export type PostMessageBaseOptions<TIn = unknown> = {
    validate?: (data: unknown) => data is TIn;
    channel?: string;
    receiver?: Pick<Window, "addEventListener" | "removeEventListener">;
};
export type PostMessageWindowOptions<TIn = unknown> = PostMessageBaseOptions<TIn> & {
    allowedOrigins: readonly string[];
    targetOrigin: string;
};
export type PostMessagePortOptions<TIn = unknown> = PostMessageBaseOptions<TIn>;
export type PostMessageHandle<TIn = unknown, TOut = unknown> = {
    send: (data: TOut, transfer?: Transferable[]) => boolean;
    onMessage: (listener: PostMessageListener<TIn>) => () => void;
    close: () => void;
};
export type PostMessageReturn<TIn = unknown, TOut = unknown> = PostMessageHandle<TIn, TOut> & {
    message: Accessor<TIn | undefined>;
};
export declare function makePostMessage<TIn = unknown, TOut = unknown>(target: MessagePort, options?: PostMessagePortOptions<TIn>): PostMessageHandle<TIn, TOut>;
export declare function makePostMessage<TIn = unknown, TOut = unknown>(target: Window | HTMLIFrameElement, options: PostMessageWindowOptions<TIn>): PostMessageHandle<TIn, TOut>;
export type CreatePostMessagePortOptions<TIn = unknown> = PostMessagePortOptions<TIn> & {
    target: MaybeAccessor<MessagePort | null | undefined>;
};
export type CreatePostMessageWindowOptions<TIn = unknown> = PostMessageWindowOptions<TIn> & {
    target: MaybeAccessor<Window | HTMLIFrameElement | null | undefined>;
};
export declare function createPostMessage<TIn = unknown, TOut = unknown>(options: CreatePostMessagePortOptions<TIn>): PostMessageReturn<TIn, TOut>;
export declare function createPostMessage<TIn = unknown, TOut = unknown>(options: CreatePostMessageWindowOptions<TIn>): PostMessageReturn<TIn, TOut>;

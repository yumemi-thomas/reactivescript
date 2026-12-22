import { type SSEReadyStateValue, type SSESourceFn } from "./sse.js";
export type SSEWorkerMessage = {
    type: "connect";
    id: string;
    url: string;
    withCredentials?: boolean;
    events?: string[];
} | {
    type: "disconnect";
    id: string;
} | {
    type: "open";
    id: string;
} | {
    type: "message";
    id: string;
    data: string;
    eventType: string;
} | {
    type: "error";
    id: string;
    readyState: SSEReadyStateValue;
};
export type SSEWorkerTarget = {
    postMessage(data: SSEWorkerMessage): void;
    addEventListener(type: "message", listener: (e: MessageEvent<SSEWorkerMessage>) => void): void;
    removeEventListener(type: "message", listener: (e: MessageEvent<SSEWorkerMessage>) => void): void;
};
export declare function makeSSEWorker(target: SSEWorkerTarget): SSESourceFn;

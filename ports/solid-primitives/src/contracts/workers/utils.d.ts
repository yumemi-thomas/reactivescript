import type { WorkerCallbacks } from "./types.js";
export declare const RPC: number;
export declare function setup(ctx: Worker, rpcMethods: {
    [key: string]: Function;
}, callbacks: WorkerCallbacks): () => void;
export declare function buildWorkerCode(fns: Record<string, Function>, exports: Set<string>): string;

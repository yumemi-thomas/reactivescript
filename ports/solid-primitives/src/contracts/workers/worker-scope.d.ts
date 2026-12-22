import { type StoreSetter } from "solid-js";
export type WorkerScopeResult<I extends Record<string, unknown>, O extends Record<string, unknown>> = {
    inputs: I;
    setOutputs: StoreSetter<O>;
};
export declare function workerScope<I extends Record<string, unknown> = Record<string, unknown>, O extends Record<string, unknown> = Record<string, unknown>>(setup?: (scope: WorkerScopeResult<I, O>) => void): Promise<WorkerScopeResult<I, O>>;

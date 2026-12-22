export type Edit<O> = {
    id: number;
    op: O;
};
export type FailedEdit<O> = {
    id: number;
    op: O;
    error: string;
};
export declare function createEdits<K, T, O>(options: {
    key: K;
    read: (key: K) => Promise<T>;
    save: (op: O) => Promise<unknown>;
    apply: (value: T, op: O, key: K) => T;
}): Readonly<{
    value: T;
    running: {
        id: number;
        op: O;
    }[];
    failed: FailedEdit<O>[];
    refreshError: string;
    run: (op: O) => Promise<boolean>;
    reload: () => Promise<void>;
    dismiss: (id: number) => Promise<void>;
}>;
/** The module factory ABI (G9): what this module's JavaScript default-exports, called with the app's runtime. */
declare const __rx_module: (rt: unknown) => {
    readonly "createEdits": { <K, T, O>(options: import("./__rx_prelude.js").RxRef<{
    key: K;
    read: (key: K) => Promise<T>;
    save: (op: O) => Promise<unknown>;
    apply: (value: T, op: O, key: K) => T;
}>): () => (Readonly<{
    value: T;
    running: {
        id: number;
        op: O;
    }[];
    failed: FailedEdit<O>[];
    refreshError: string;
    run: (op: O) => Promise<boolean>;
    reload: () => Promise<void>;
    dismiss: (id: number) => Promise<void>;
}>) };
};
export default __rx_module;

type Static<T = unknown> = {
    [K in number | string]: T;
} | T[];
export type AllNestedObjects<T> = T extends Static<infer U> ? AllNestedObjects<U> | T : never;
export type NestedUpdate<T> = {
    path: (string | number)[];
    value: AllNestedObjects<T>;
};
export declare function captureStoreUpdates<T extends Static>(store: T): () => NestedUpdate<T>[];
export {};

export type { Static };

type MutableNode = Record<PropertyKey, any>;
export type MutableOptions = Record<string, never>;
export declare function createMutable<T extends MutableNode>(state: T, _options?: MutableOptions): T;
export declare function modifyMutable<T>(state: T, modifier: (state: T) => void): void;
export {};

export type { MutableNode };

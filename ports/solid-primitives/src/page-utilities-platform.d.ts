export function observe(singleton: boolean, read: () => boolean): () => boolean;
export function prevent(target: Window | undefined): VoidFunction;
export function block(target: Window | undefined, enabled: boolean | (() => boolean)): void;

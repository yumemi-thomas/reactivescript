export function output(read: () => number): () => number;
export function frames(tick: (elapsed: number, resume: VoidFunction) => void): VoidFunction;

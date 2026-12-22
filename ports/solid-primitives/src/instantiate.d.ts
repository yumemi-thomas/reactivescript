export function instantiate<F extends (...args: any[]) => any>(factory: F, args: Parameters<F>): ReturnType<F>;
export const evaluate: typeof instantiate;

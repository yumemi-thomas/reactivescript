export function handler<F extends (...args: any[]) => any>(callback: F): F;
export function recurring(callback: (resume: VoidFunction) => void): VoidFunction;

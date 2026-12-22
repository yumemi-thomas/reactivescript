export function invoke(callback) { queueMicrotask(callback); return 1 }

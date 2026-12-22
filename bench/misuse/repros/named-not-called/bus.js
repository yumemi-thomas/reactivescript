const listeners = new Set();
export function listen(f) { listeners.add(f); return () => listeners.delete(f); }
export function count() { return listeners.size; }

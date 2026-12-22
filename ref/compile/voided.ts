// EF-7c. Registration, inspection and removal must all see the same callback,
// including when a host returns the function that was registered.
const twins = new WeakMap<Function, Function>();

export function voided(value: unknown): unknown {
  if (typeof value !== "function") return value;
  const existing = twins.get(value);
  if (existing) return existing;
  const twin = function (this: unknown, ...args: unknown[]) {
    Reflect.apply(value, this, args);
  };
  twins.set(value, twin);
  twins.set(twin, twin);
  return twin;
}

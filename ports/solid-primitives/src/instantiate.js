// Start the host operation inside the caller's Solid owner.
export function instantiate(factory, args) {
  return factory(...args);
}
export const evaluate = instantiate;

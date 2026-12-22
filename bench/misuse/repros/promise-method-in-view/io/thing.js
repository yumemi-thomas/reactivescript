// A hook whose result has a command returning a promise (as TanStack Query 6's `mutation.mutate` does) and one returning
// nothing; both record each call.
export const calls = [];
export function useThing() { return { run: x => { calls.push(x); return Promise.resolve(x); }, fire: x => { calls.push(x); } }; }
